import { createHash, randomBytes } from "node:crypto";
import { chmod, lstat, mkdir, mkdtemp, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { dataDir } from "../../config.ts";
import { excludedPath, gitEnvironment, invalidPathCharacters, readRevision } from "../repository-context.ts";
import { AgentError, type WorktreeDiffFile, type WorktreeDiffResult } from "./types.ts";

const maxGitOutputBytes = 4 * 1024 * 1024;
const maxDiffOutputBytes = 512 * 1024;
const gitTimeoutMs = 15_000;
const sessionNamePattern = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const commitPattern = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/u;
const caseInsensitivePlatform = process.platform === "darwin" || process.platform === "win32";

export interface SessionWorktreeInfo {
  workspace: string;
  worktreePath: string;
  branch: string;
  baseCommit: string;
  dirtyCheckout: boolean;
  dirtyFiles: string[];
}

export function agentStateRoot(stateDir?: string): string {
  return stateDir ?? join(dataDir(), "coding");
}

export function workspaceProjectKey(canonicalWorkspacePath: string): string {
  return `ws-${createHash("sha256").update(canonicalWorkspacePath).digest("hex").slice(0, 24)}`;
}

export function validateAgentSessionName(session: string): string {
  if (!sessionNamePattern.test(session)) {
    throw new AgentError("Use a coding session name with lowercase letters, digits, hyphens, or underscores (up to 64 characters).", 400, "INVALID_SESSION");
  }
  return session;
}

export function sessionTitleFromPrompt(prompt: string): string {
  const firstLine = prompt
    .replaceAll("\r\n", "\n")
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.length > 0) ?? "Untitled session";
  const singleSpaced = firstLine.replace(/\s+/gu, " ").trim();
  if (singleSpaced.length <= 60) return singleSpaced;
  return singleSpaced.slice(0, 60).trimEnd();
}

export function worktreeBranchName(title: string, hex?: string): string {
  const suffix = hex && /^[0-9a-f]{4}$/u.test(hex) ? hex : randomBytes(2).toString("hex");
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, 40)
    .replace(/-+$/gu, "") || "session";
  return `okb/${slug}-${suffix}`;
}

export function worktreePathFor(stateDir: string | undefined, projectKey: string, session: string): string {
  validateAgentSessionName(session);
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(projectKey)) {
    throw new AgentError("Invalid project identifier for worktree storage.", 400, "INVALID_PROJECT");
  }
  return join(agentStateRoot(stateDir), projectKey, "worktrees", session);
}

export function projectHomePathFor(stateDir: string | undefined, projectKey: string): string {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(projectKey)) {
    throw new AgentError("Invalid project identifier for agent home.", 400, "INVALID_PROJECT");
  }
  return join(agentStateRoot(stateDir), projectKey, "home");
}

export function sessionTmpPathFor(stateDir: string | undefined, projectKey: string, session: string): string {
  validateAgentSessionName(session);
  return join(agentStateRoot(stateDir), projectKey, "tmp", session);
}

export function sessionTranscriptDirFor(stateDir: string | undefined, projectKey: string, session: string): string {
  validateAgentSessionName(session);
  return join(agentStateRoot(stateDir), projectKey, "sessions", session);
}

async function ensurePrivateDir(directory: string): Promise<void> {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const info = await lstat(directory);
  if (!info.isDirectory()) throw new AgentError("Agent storage path must be a directory.", 409);
  if (process.platform !== "win32" && (info.mode & 0o077) !== 0) {
    await chmod(directory, 0o700);
  }
}

function cleanGitEnv(extra?: Record<string, string>): Record<string, string | undefined> {
  const base = gitEnvironment();
  for (const key of Object.keys(base)) {
    if (key.toUpperCase().startsWith("GIT_")) delete base[key];
  }
  return {
    ...base,
    GIT_TERMINAL_PROMPT: "0",
    GIT_CONFIG_NOSYSTEM: "1",
    ...extra,
  };
}

async function runGit(
  cwd: string,
  args: string[],
  options: { env?: Record<string, string>; allowFailure?: boolean; maxBytes?: number } = {},
): Promise<{ status: number; stdout: string; stderr: string; truncated: boolean }> {
  const limit = options.maxBytes ?? maxGitOutputBytes;
  let child;
  try {
    child = Bun.spawn(["git", "-c", "core.fsmonitor=false", ...args], {
      cwd,
      env: cleanGitEnv(options.env),
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
  } catch (error) {
    throw new AgentError("Git is required for isolated coding agent worktrees.", 409, "GIT_UNAVAILABLE", { cause: error });
  }

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill();
  }, gitTimeoutMs);

  const readBounded = async (stream: ReadableStream<Uint8Array>, max: number): Promise<{ text: string; truncated: boolean }> => {
    const reader = stream.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    let truncated = false;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const remaining = max - total;
        if (remaining > 0) {
          const slice = value.subarray(0, remaining);
          chunks.push(slice);
          total += slice.byteLength;
        }
        if (value.byteLength > remaining) {
          truncated = true;
        }
      }
      return { text: Buffer.concat(chunks, total).toString("utf8"), truncated };
    } finally {
      reader.releaseLock();
    }
  };

  try {
    const [outResult, errResult, status] = await Promise.all([
      readBounded(child.stdout, limit),
      readBounded(child.stderr, 64 * 1024),
      child.exited,
    ]);
    if (timedOut) {
      throw new AgentError("Git timed out while managing the isolated worktree.", 409, "GIT_TIMEOUT");
    }
    if (status !== 0 && !options.allowFailure) {
      const detail = errResult.text.trim() || `exit code ${status}`;
      throw new AgentError(`Git worktree operation failed: ${detail}`, 409, "GIT_FAILED");
    }
    return { status, stdout: outResult.text, stderr: errResult.text, truncated: outResult.truncated };
  } finally {
    clearTimeout(timer);
  }
}

export async function hasUncommittedChanges(workspace: string): Promise<{ dirty: boolean; files: string[] }> {
  const result = await runGit(workspace, ["status", "--porcelain", "-z"], { allowFailure: true });
  if (result.status !== 0) return { dirty: false, files: [] };
  const entries = result.stdout.split("\0").filter((entry) => entry.length >= 4);
  const files: string[] = [];
  for (const entry of entries) {
    const file = entry.slice(3);
    if (file && !excludedPath(file)) files.push(file);
  }
  return { dirty: entries.length > 0, files: files.slice(0, 64) };
}

export async function createSessionWorktree(options: {
  workspace: string;
  worktreePath: string;
  title: string;
  branch?: string;
}): Promise<SessionWorktreeInfo> {
  const canonicalWorkspace = await realpath(options.workspace).catch((error) => {
    throw new AgentError("The coding project folder could not be opened.", 409, "WORKSPACE_MISSING", { cause: error });
  });
  const baseCommit = await readRevision(canonicalWorkspace);
  if (!baseCommit || !commitPattern.test(baseCommit)) {
    throw new AgentError(
      "Coding agent sessions require a Git repository with at least one commit.",
      409,
      "GIT_COMMIT_REQUIRED",
    );
  }
  const { dirty, files } = await hasUncommittedChanges(canonicalWorkspace);
  const parentDir = dirname(options.worktreePath);
  await ensurePrivateDir(parentDir);

  let branch = options.branch ?? worktreeBranchName(options.title);
  let created = false;
  for (let attempt = 0; attempt < 5; attempt++) {
    const result = await runGit(
      canonicalWorkspace,
      ["worktree", "add", "-b", branch, options.worktreePath, baseCommit],
      { allowFailure: true },
    );
    if (result.status === 0) {
      created = true;
      break;
    }
    if (options.branch || !/already exists/i.test(result.stderr)) {
      throw new AgentError(
        `Could not create isolated worktree: ${result.stderr.trim() || `exit code ${result.status}`}`,
        409,
        "WORKTREE_CREATE_FAILED",
      );
    }
    branch = worktreeBranchName(options.title);
  }
  if (!created) {
    throw new AgentError("Could not allocate a unique worktree branch name.", 409, "WORKTREE_CREATE_FAILED");
  }
  const canonicalWorktree = await realpath(options.worktreePath);
  return {
    workspace: canonicalWorkspace,
    worktreePath: canonicalWorktree,
    branch,
    baseCommit,
    dirtyCheckout: dirty,
    dirtyFiles: files,
  };
}

export async function ensureSessionWorktree(saved: {
  worktreePath: string;
  baseCommit: string;
}): Promise<string> {
  if (!saved.worktreePath) {
    throw new AgentError("This session has no isolated worktree recorded.", 409, "WORKTREE_MISSING");
  }
  const info = await stat(saved.worktreePath).catch(() => undefined);
  if (!info?.isDirectory()) {
    throw new AgentError("This session's isolated worktree is missing.", 409, "WORKTREE_MISSING");
  }
  const canonical = await realpath(saved.worktreePath);
  const check = await runGit(canonical, ["rev-parse", "--is-inside-work-tree"], { allowFailure: true });
  if (check.status !== 0 || check.stdout.trim() !== "true") {
    throw new AgentError("This session's isolated worktree is no longer a valid Git checkout.", 409, "WORKTREE_INVALID");
  }
  return canonical;
}

function pathWithinScopes(relativePath: string, scopes: readonly string[]): boolean {
  const target = caseInsensitivePlatform ? relativePath.toLowerCase() : relativePath;
  return scopes.some((scope) => {
    if (scope === ".") return true;
    const normalized = caseInsensitivePlatform ? scope.toLowerCase() : scope;
    return target === normalized || target.startsWith(`${normalized}/`);
  });
}

export async function diffWorktree(
  worktreePath: string,
  baseCommit: string,
  branch: string,
  scopes: readonly string[] = ["."],
): Promise<WorktreeDiffResult> {
  if (!commitPattern.test(baseCommit)) {
    throw new AgentError("Invalid base commit recorded for session worktree.", 409, "INVALID_COMMIT");
  }
  const tempRoot = await mkdtemp(join(tmpdir(), "okb-wt-diff-"));
  const emptyConfig = join(tempRoot, "gitconfig");
  const tempIndex = join(tempRoot, "index");
  try {
    await writeFile(emptyConfig, "[core]\n\tautocrlf = false\n\tfsmonitor = false\n");
    const env = {
      GIT_INDEX_FILE: tempIndex,
      GIT_CONFIG_GLOBAL: emptyConfig,
    };
    await runGit(worktreePath, ["read-tree", baseCommit], { env });
    await runGit(worktreePath, ["add", "-A", "--", "."], { env });

    const [nameStatusResult, numstatResult, diffResult] = await Promise.all([
      runGit(worktreePath, ["diff", "--cached", "--no-renames", "--name-status", "-z", baseCommit], { env }),
      runGit(worktreePath, ["diff", "--cached", "--no-renames", "--numstat", "-z", baseCommit], { env }),
      runGit(
        worktreePath,
        ["-c", "core.autocrlf=false", "diff", "--cached", "--no-renames", "--no-ext-diff", "--no-textconv", baseCommit],
        { env, maxBytes: maxDiffOutputBytes },
      ),
    ]);

    const statusByPath = new Map<string, WorktreeDiffFile["status"]>();
    const statusParts = nameStatusResult.stdout.split("\0");
    for (let index = 0; index + 1 < statusParts.length; index += 2) {
      const code = statusParts[index] ?? "";
      const filePath = statusParts[index + 1] ?? "";
      if (!code || !filePath) continue;
      const status: WorktreeDiffFile["status"] = code.startsWith("A")
        ? "added"
        : code.startsWith("D")
          ? "deleted"
          : "modified";
      statusByPath.set(filePath, status);
    }

    const files: WorktreeDiffFile[] = [];
    for (const token of numstatResult.stdout.split("\0")) {
      if (!token) continue;
      const parts = token.split("\t");
      if (parts.length < 3) continue;
      const filePath = parts.slice(2).join("\t");
      const additions = parts[0] === "-" ? 0 : Number.parseInt(parts[0] ?? "0", 10) || 0;
      const deletions = parts[1] === "-" ? 0 : Number.parseInt(parts[1] ?? "0", 10) || 0;
      const status = statusByPath.get(filePath) ?? "modified";
      files.push({
        path: filePath,
        status,
        additions,
        deletions,
        excluded: excludedPath(filePath) || excludedPath(`${filePath}/_`),
        outsideScopes: !pathWithinScopes(filePath, scopes),
      });
    }

    const diff = diffResult.stdout;
    return {
      baseCommit,
      branch,
      hasChanges: files.length > 0 || diff.length > 0,
      files,
      diff,
      truncated: diffResult.truncated,
    };
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
}

export async function discardWorktreeFile(
  worktreePath: string,
  baseCommit: string,
  relativePath: string,
): Promise<void> {
  const normalized = relativePath.trim().replaceAll("\\", "/");
  if (!normalized || isAbsolute(normalized) || normalized.startsWith("~") || invalidPathCharacters.test(normalized)) {
    throw new AgentError("Provide a valid worktree-relative file path to discard.", 400, "INVALID_PATH");
  }
  const segments = normalized.split("/");
  if (segments.some((part) => !part || part === "." || part === ".." || part.toLowerCase() === ".git")) {
    throw new AgentError("Provide a valid worktree-relative file path to discard.", 400, "INVALID_PATH");
  }
  const canonicalWorktree = await realpath(worktreePath);
  const candidate = resolve(canonicalWorktree, normalized);
  const rel = relative(canonicalWorktree, candidate).split(sep).join("/");
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) {
    throw new AgentError("Discard path must stay inside the isolated worktree.", 403, "PATH_OUTSIDE_WORKTREE");
  }

  const inBase = await runGit(canonicalWorktree, ["cat-file", "-e", `${baseCommit}:${rel}`], { allowFailure: true });
  if (inBase.status === 0) {
    await runGit(canonicalWorktree, ["--literal-pathspecs", "checkout", baseCommit, "--", rel]);
    return;
  }
  const entryInfo = await lstat(candidate).catch(() => undefined);
  if (entryInfo) {
    await rm(candidate, { force: true, recursive: entryInfo.isDirectory() });
  }
}

export async function discardAllWorktreeChanges(worktreePath: string, baseCommit: string): Promise<void> {
  if (!commitPattern.test(baseCommit)) {
    throw new AgentError("Invalid base commit recorded for session worktree.", 409, "INVALID_COMMIT");
  }
  const canonicalWorktree = await realpath(worktreePath);
  await runGit(canonicalWorktree, ["reset", "--hard", baseCommit]);
  await runGit(canonicalWorktree, ["clean", "-fd"]);
}

export async function removeSessionWorktree(
  workspace: string,
  worktreePath: string,
  branch: string,
): Promise<void> {
  const canonicalWorkspace = await realpath(workspace).catch(() => workspace);
  if (worktreePath) {
    const removed = await runGit(
      canonicalWorkspace,
      ["worktree", "remove", "--force", worktreePath],
      { allowFailure: true },
    );
    if (removed.status !== 0) {
      await rm(worktreePath, { recursive: true, force: true }).catch(() => {});
      await runGit(canonicalWorkspace, ["worktree", "prune"], { allowFailure: true }).catch(() => {});
    }
  }
  if (branch && branch.startsWith("okb/")) {
    await runGit(canonicalWorkspace, ["branch", "-D", branch], { allowFailure: true }).catch(() => {});
  }
}
