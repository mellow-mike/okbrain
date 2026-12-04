// One GitHub token per user, kept in per-user application data like the
// provider keys. okbrain uses it to list repositories and branches for setup
// and New project, and to clone the repository the user picks. The coding
// agent never receives it, and a project's own token takes precedence.

import { Database } from "bun:sqlite";
import { closeSync, existsSync, lstatSync, mkdirSync, openSync } from "node:fs";
import { dirname, join } from "node:path";
import { dataDir } from "./config.ts";
import { ensureExtensionCapableSqlite } from "./engine/custom-sqlite.ts";
import {
  GitHubError, githubBranches, githubRepositories, githubToken, githubViewer, type GitHubFetch, type GitHubRepositoryChoice,
} from "./coding/github.ts";

const pathOf = () => join(dataDir(), "github", "account.sqlite");
const defaultTransport: GitHubFetch = (url, options) => fetch(url, options);

function openStore(path: string, write: boolean): Database {
  if (write) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    try { closeSync(openSync(path, "wx", 0o600)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
  }
  const stat = lstatSync(path);
  if (!stat.isFile() || (process.platform !== "win32" && (stat.mode & 0o077) !== 0))
    throw new GitHubError("The GitHub token needs a private local database (0600 on Unix).", 409);
  ensureExtensionCapableSqlite();
  const db = new Database(path);
  try {
    db.exec("PRAGMA busy_timeout = 1000; PRAGMA secure_delete = ON; " +
      "CREATE TABLE IF NOT EXISTS account (id INTEGER PRIMARY KEY CHECK (id = 1), login TEXT NOT NULL, token TEXT NOT NULL)");
    return db;
  } catch (error) { db.close(); throw error; }
}

/** The saved token and its login, for server-side GitHub calls only. */
export function githubAccount(): { login: string; token: string } | null {
  const path = pathOf();
  if (!existsSync(path)) return null;
  const db = openStore(path, false);
  try {
    return db.query<{ login: string; token: string }, []>("SELECT login, token FROM account WHERE id = 1").get() ?? null;
  } finally { db.close(); }
}

/** What the app may show: never the token itself. */
export function githubAccountStatus(): { saved: boolean; login: string | null } {
  const account = githubAccount();
  return { saved: account !== null, login: account?.login ?? null };
}

/** Check a fine-grained token against GitHub, then save it with the login it belongs to. */
export async function saveGitHubAccount(value: unknown, transport: GitHubFetch = defaultTransport) {
  const token = githubToken(value);
  if (!token) throw new GitHubError("Paste a GitHub fine-grained personal access token.");
  const { login } = await githubViewer(token, transport);
  const repositories = await githubRepositories(token, transport);
  const db = openStore(pathOf(), true);
  try {
    db.query("INSERT OR REPLACE INTO account (id, login, token) VALUES (1, ?, ?)").run(login, token);
  } finally { db.close(); }
  return { saved: true, login, repositories: repositories.length };
}

export function removeGitHubAccount(): { saved: false; login: null } {
  const path = pathOf();
  if (existsSync(path)) {
    const db = openStore(path, true);
    try { db.query("DELETE FROM account").run(); } finally { db.close(); }
  }
  return { saved: false, login: null };
}

function requireAccount() {
  const account = githubAccount();
  if (!account) throw new GitHubError("Add a GitHub token in setup or Settings → Connections first.", 409);
  return account;
}

export async function listGitHubRepositories(transport: GitHubFetch = defaultTransport): Promise<GitHubRepositoryChoice[]> {
  return githubRepositories(requireAccount().token, transport);
}

export async function listGitHubBranches(repository: unknown, transport: GitHubFetch = defaultTransport): Promise<string[]> {
  if (typeof repository !== "string") throw new GitHubError("Choose a GitHub repository as owner/name.");
  return githubBranches(repository, requireAccount().token, transport);
}
