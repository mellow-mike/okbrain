import { Database } from "bun:sqlite";
import { closeSync, existsSync, lstatSync, mkdirSync, openSync } from "node:fs";
import { dirname, join } from "node:path";
import { dataDir } from "./config.ts";
import { ensureExtensionCapableSqlite } from "./engine/custom-sqlite.ts";

export class UserGitHubTokenError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export interface UserGitHubTokenStatus {
  saved: boolean;
  login: string | null;
}

export interface UserGitHubRepo {
  fullName: string;
  defaultBranch: string;
  pushedAt: string | null;
  private: boolean;
}

export interface UserGitHubCheckResult {
  login: string;
  repositoryCount: number;
  repositories: UserGitHubRepo[];
}

export type SetupFetch = (input: string | URL, init?: RequestInit) => Promise<Response>;

const TOKEN_PATTERN = /^github_pat_[a-zA-Z0-9_]{20,256}$/;
const LOGIN_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i;
const REPO_NAME_PATTERN = /^[a-z0-9_.-]{1,100}$/i;
const API_ORIGIN = "https://api.github.com";
const TIMEOUT_MS = 8000;
const MAX_RESPONSE_BYTES = 512 * 1024;

const storePath = () => join(dataDir(), "github", "token.sqlite");

function openStore(path: string, write: boolean): Database {
  if (write) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    try {
      closeSync(openSync(path, "wx", 0o600));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
  const stat = lstatSync(path);
  if (!stat.isFile() || (process.platform !== "win32" && (stat.mode & 0o077) !== 0))
    throw new UserGitHubTokenError("GitHub token storage requires a private local database (0600 on Unix).", 409);
  ensureExtensionCapableSqlite();
  const db = new Database(path, write ? undefined : { readonly: true });
  try {
    db.exec("PRAGMA busy_timeout = 1000;");
    if (write) {
      db.exec(`PRAGMA secure_delete = ON;
        CREATE TABLE IF NOT EXISTS github_token (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          token TEXT NOT NULL,
          login TEXT,
          updated_at TEXT NOT NULL
        )`);
    }
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export function validateFineGrainedGitHubToken(value: unknown): string {
  if (typeof value !== "string" || !TOKEN_PATTERN.test(value.trim()))
    throw new UserGitHubTokenError("Enter a fine-grained GitHub personal access token (starts with github_pat_).");
  return value.trim();
}

export function validateGitHubRepositorySlug(value: unknown): string {
  if (typeof value !== "string") throw new UserGitHubTokenError("Choose a valid GitHub repository.");
  const trimmed = value.trim();
  const parts = trimmed.split("/");
  if (
    parts.length !== 2 ||
    !parts[0] ||
    !parts[1] ||
    !LOGIN_PATTERN.test(parts[0]) ||
    !REPO_NAME_PATTERN.test(parts[1]) ||
    parts[1] === "." ||
    parts[1] === ".."
  ) {
    throw new UserGitHubTokenError("Choose a valid GitHub repository.");
  }
  return `${parts[0]}/${parts[1]}`;
}

export function savedUserGitHubToken(): { token: string; login: string | null } | null {
  const path = storePath();
  if (!existsSync(path)) return null;
  const db = openStore(path, false);
  try {
    const row = db
      .query<{ token: string; login: string | null }, []>("SELECT token, login FROM github_token WHERE id = 1")
      .get();
    return row ? { token: row.token, login: row.login } : null;
  } finally {
    db.close();
  }
}

export function userGitHubTokenStatus(): UserGitHubTokenStatus {
  const saved = savedUserGitHubToken();
  return { saved: Boolean(saved), login: saved?.login ?? null };
}

export function setUserGitHubToken(token: unknown, login?: unknown): UserGitHubTokenStatus {
  const path = storePath();
  if (token === null) {
    if (!existsSync(path)) return { saved: false, login: null };
    const db = openStore(path, true);
    try {
      db.query("DELETE FROM github_token WHERE id = 1").run();
      return { saved: false, login: null };
    } finally {
      db.close();
    }
  }
  const validated = validateFineGrainedGitHubToken(token);
  const cleanLogin = typeof login === "string" && LOGIN_PATTERN.test(login.trim()) ? login.trim() : null;
  const db = openStore(path, true);
  try {
    db.query(
      `INSERT INTO github_token(id, token, login, updated_at) VALUES (1, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET token = excluded.token, login = excluded.login, updated_at = excluded.updated_at`,
    ).run(validated, cleanLogin, new Date().toISOString());
    return { saved: true, login: cleanLogin };
  } finally {
    db.close();
  }
}

async function readBoundedJson(response: Response, signal: AbortSignal): Promise<unknown> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_RESPONSE_BYTES) {
    await response.body?.cancel().catch(() => {});
    throw new UserGitHubTokenError("GitHub returned an unexpectedly large response.", 502);
  }
  const reader = response.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_RESPONSE_BYTES) {
        await reader.cancel().catch(() => {});
        throw new UserGitHubTokenError("GitHub returned an unexpectedly large response.", 502);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  try {
    return JSON.parse(Buffer.concat(chunks, total).toString("utf8"));
  } catch {
    throw new UserGitHubTokenError("GitHub returned an unreadable response.", 502);
  }
}

async function githubApiGet(path: string, token: string | null, fetchImpl: SetupFetch = fetch): Promise<unknown> {
  const url = new URL(path, API_ORIGIN);
  if (url.origin !== API_ORIGIN) throw new UserGitHubTokenError("Invalid GitHub API path.", 400);
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const headers: Record<string, string> = {
    accept: "application/vnd.github+json",
    "user-agent": "okbrain",
    "x-github-api-version": "2022-11-28",
  };
  if (token) headers.authorization = `Bearer ${token}`;
  let response: Response;
  try {
    response = await fetchImpl(url, { method: "GET", headers, redirect: "error", signal });
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    throw new UserGitHubTokenError(
      timedOut ? "GitHub did not respond in time. Try again." : "Could not reach GitHub. Check your connection and try again.",
      502,
    );
  }
  if (response.status === 401 || response.status === 403) {
    await response.body?.cancel().catch(() => {});
    throw new UserGitHubTokenError("GitHub refused that token. Check its value and repository permissions.", 401);
  }
  if (response.status === 404) {
    await response.body?.cancel().catch(() => {});
    throw new UserGitHubTokenError("That repository was not found or is not granted to this token.", 404);
  }
  if (response.status === 429) {
    await response.body?.cancel().catch(() => {});
    throw new UserGitHubTokenError("GitHub rate limit reached. Wait a moment and try again.", 429);
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new UserGitHubTokenError(`GitHub returned HTTP ${response.status}. Try again.`, 502);
  }
  return readBoundedJson(response, signal);
}

function parseRepositories(payload: unknown): UserGitHubRepo[] {
  if (!Array.isArray(payload)) return [];
  const results: UserGitHubRepo[] = [];
  for (const item of payload) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const row = item as Record<string, unknown>;
    if (typeof row.full_name !== "string") continue;
    let fullName: string;
    try {
      fullName = validateGitHubRepositorySlug(row.full_name);
    } catch {
      continue;
    }
    const defaultBranch = typeof row.default_branch === "string" && row.default_branch.trim() ? row.default_branch.trim() : "main";
    const pushedAt = typeof row.pushed_at === "string" ? row.pushed_at : null;
    results.push({ fullName, defaultBranch, pushedAt, private: row.private === true });
  }
  return results;
}

export async function checkUserGitHubToken(rawToken: unknown, fetchImpl: SetupFetch = fetch): Promise<UserGitHubCheckResult> {
  const token = validateFineGrainedGitHubToken(rawToken);
  const user = await githubApiGet("/user", token, fetchImpl);
  if (!user || typeof user !== "object" || Array.isArray(user) || typeof (user as Record<string, unknown>).login !== "string") {
    throw new UserGitHubTokenError("GitHub did not return an account login for this token.", 502);
  }
  const login = ((user as Record<string, unknown>).login as string).trim();
  if (!LOGIN_PATTERN.test(login))
    throw new UserGitHubTokenError("GitHub returned an unexpected account login.", 502);
  const reposPayload = await githubApiGet("/user/repos?per_page=100&sort=pushed&direction=desc", token, fetchImpl);
  const repositories = parseRepositories(reposPayload);
  return { login, repositoryCount: repositories.length, repositories };
}

export async function listUserGitHubRepos(fetchImpl: SetupFetch = fetch): Promise<{ login: string | null; repositories: UserGitHubRepo[] }> {
  const saved = savedUserGitHubToken();
  if (!saved) throw new UserGitHubTokenError("Add a GitHub token first.", 404);
  const reposPayload = await githubApiGet("/user/repos?per_page=100&sort=pushed&direction=desc", saved.token, fetchImpl);
  return { login: saved.login, repositories: parseRepositories(reposPayload) };
}

export async function listUserGitHubBranches(rawRepository: unknown, fetchImpl: SetupFetch = fetch): Promise<{ repository: string; branches: string[] }> {
  const repository = validateGitHubRepositorySlug(rawRepository);
  const saved = savedUserGitHubToken();
  const payload = await githubApiGet(`/repos/${repository}/branches?per_page=100`, saved?.token ?? null, fetchImpl);
  const branches = Array.isArray(payload)
    ? payload
        .map((item) => (item && typeof item === "object" && typeof (item as Record<string, unknown>).name === "string"
          ? ((item as Record<string, unknown>).name as string).trim()
          : ""))
        .filter(Boolean)
    : [];
  return { repository, branches };
}
