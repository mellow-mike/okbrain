// Each agent session works in its own Git worktree, on a new branch created
// from the checkout's current commit. The worktree lives in per-user
// application data, so the user's folder, index, and branch stay untouched
// until they apply the reviewed diff.
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { lstat, mkdir, realpath, rm } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { gitEnvironment } from "../repository-context.ts";
import { AgentError } from "./state.ts";

const maxDiffBytes = 4 * 1024 * 1024;
const gitSha = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/u;

export interface GitResult { status: number; stdout: string; stderr: string; truncated: boolean }

/**
 * Run Git with options that keep okbrain's own calls from starting project
 * programs: no hooks, no file system monitor, no external diff or text
 * conversion, and no prompts.
 */
export async function git(cwd: string, args: string[], options: { hooks: string; timeoutMs?: number; maxBytes?: number } ): Promise<GitResult> {
  const child = Bun.spawn(["git", "-c", "core.fsmonitor=false", "-c", `core.hooksPath=${options.hooks}`, ...args], {
    // Literal pathspecs: a file named like `:(glob)**` must name only itself.
    cwd, env: { ...gitEnvironment(), GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0", GIT_LITERAL_PATHSPECS: "1" },
    stdin: "ignore", stdout: "pipe", stderr: "pipe",
  });
  const timeout = setTimeout(() => child.kill(), options.timeoutMs ?? 30_000);
  try {
    const limit = options.maxBytes ?? maxDiffBytes;
    const [stdout, stderr, status] = await Promise.all([readLimited(child.stdout, limit), readLimited(child.stderr, 64 * 1024), child.exited]);
    return { status, stdout: stdout.text, stderr: stderr.text, truncated: stdout.truncated };
  } finally {
    clearTimeout(timeout);
  }
}

export interface LineEndings { autocrlf?: "true" | "false" | "input"; eol?: "lf" | "crlf" | "native" }

/**
 * The line-ending settings Git applies to the user's checkout, from any level
 * of their configuration. okbrain's own Git checks the copy out with them, so
 * the agent's Git, which reads no system configuration, gets them too and sees
 * the copy as the user's Git does.
 */
export async function lineEndingSettings(checkout: string, hooks: string): Promise<LineEndings> {
  const read = async (key: string) => {
    const result = await git(checkout, ["config", "--get", key], { hooks, maxBytes: 1024 });
    return result.status === 0 ? result.stdout.trim().toLowerCase() : "";
  };
  const [autocrlf, eol] = await Promise.all([read("core.autocrlf"), read("core.eol")]);
  const settings: LineEndings = {};
  if (["true", "yes", "on", "1"].includes(autocrlf)) settings.autocrlf = "true";
  else if (["false", "no", "off", "0"].includes(autocrlf)) settings.autocrlf = "false";
  else if (autocrlf === "input") settings.autocrlf = "input";
  if (eol === "lf" || eol === "crlf" || eol === "native") settings.eol = eol;
  return settings;
}

async function readLimited(stream: ReadableStream<Uint8Array>, limit: number): Promise<{ text: string; truncated: boolean }> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let truncated = false;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (truncated) continue;
    if (size + value.length > limit) {
      chunks.push(value.subarray(0, limit - size));
      size = limit;
      truncated = true;
      continue;
    }
    chunks.push(value);
    size += value.length;
  }
  return { text: Buffer.concat(chunks).toString("utf8"), truncated };
}

/** The checkout's current commit, which every new isolated copy starts from. */
export async function currentCommit(checkout: string, hooks: string): Promise<string> {
  const result = await git(checkout, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], { hooks });
  const commit = result.stdout.trim();
  if (result.status !== 0 || !gitSha.test(commit))
    throw new AgentError("The agent works on a copy of the current commit. Make a first commit in this repository, then start a task.");
  return commit;
}

/** Whether the checkout has uncommitted changes, which the isolated copy does not include. */
export async function hasUncommittedChanges(checkout: string, hooks: string): Promise<boolean> {
  const result = await git(checkout, ["status", "--porcelain", "--untracked-files=normal"], { hooks, maxBytes: 4096 });
  return result.status === 0 && result.stdout.trim() !== "";
}

export function branchSlug(text: string): string {
  const slug = text.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/gu, "-").replace(/^-+|-+$/gu, "").slice(0, 40).replace(/-+$/u, "");
  return slug || "task";
}

export interface IsolatedCopy { name: string; path: string; branch: string; base: string }

/**
 * Add a worktree at the checkout's current commit, on a new branch named
 * `okb/` plus the slug and four hex characters. The session takes the same
 * name, so its folder, branch, and transcript line up.
 */
export async function createIsolatedCopy(
  checkout: string, worktrees: string, slug: string, hooks: string, taken: (name: string) => boolean,
): Promise<IsolatedCopy> {
  const base = await currentCommit(checkout, hooks);
  await mkdir(worktrees, { recursive: true, mode: 0o700 });
  for (let attempt = 0; attempt < 8; attempt++) {
    const name = `${slug}-${randomBytes(2).toString("hex")}`;
    const branch = `okb/${name}`;
    const path = join(worktrees, name);
    if (taken(name) || existsSync(path)) continue;
    if ((await git(checkout, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`], { hooks })).status === 0) continue;
    const added = await git(checkout, ["worktree", "add", "--quiet", "-b", branch, path, base], { hooks, timeoutMs: 300_000 });
    if (added.status !== 0)
      throw new AgentError(`Git could not create the isolated copy: ${added.stderr.trim().split("\n").at(-1) ?? "unknown error"}`);
    return { name, path: await realpath(path), branch, base };
  }
  throw new AgentError("Could not choose a free name for the isolated copy.");
}

export interface CopyChanges {
  base: string;
  /** A renamed file keeps its new path in `path` and its old one in `previousPath`. */
  files: { path: string; previousPath?: string; insertions: number | null; deletions: number | null }[];
  insertions: number;
  deletions: number;
  diff: string;
  truncated: boolean;
}

/**
 * Everything the agent changed in its copy since the base commit, new files
 * included. The copy's own index is staged for the comparison; the user's
 * index is never touched.
 */
export async function isolatedCopyChanges(path: string, base: string, hooks: string): Promise<CopyChanges> {
  const staged = await git(path, ["add", "--all", "--", "."], { hooks, timeoutMs: 120_000 });
  if (staged.status !== 0) throw new AgentError(`Git could not read the isolated copy: ${staged.stderr.trim().split("\n").at(-1) ?? "unknown error"}`);
  const numstat = await git(path, ["diff", "--cached", "--no-ext-diff", "--no-textconv", "--numstat", "-z", "-M", base, "--"], { hooks });
  const diff = await git(path, ["diff", "--cached", "--no-ext-diff", "--no-textconv", "--no-color", "-M", base, "--"], { hooks });
  if (numstat.status !== 0 || diff.status !== 0) throw new AgentError("Git could not compare the isolated copy with its base commit.");
  const files: CopyChanges["files"] = [];
  const fields = numstat.stdout.split("\0");
  for (let index = 0; index < fields.length; index++) {
    const field = fields[index]!;
    if (!field) continue;
    const [added, removed, name] = field.split("\t");
    const counts = { insertions: added === "-" ? null : Number(added), deletions: removed === "-" ? null : Number(removed) };
    // A rename prints an empty name followed by the old and the new path.
    if (name === "") {
      const previousPath = fields[index + 1]!;
      index += 2;
      files.push({ path: fields[index]!, previousPath, ...counts });
    } else {
      files.push({ path: name!, ...counts });
    }
  }
  return {
    base, files,
    insertions: files.reduce((sum, file) => sum + (file.insertions ?? 0), 0),
    deletions: files.reduce((sum, file) => sum + (file.deletions ?? 0), 0),
    diff: diff.stdout, truncated: diff.truncated,
  };
}

/** Remove the worktree and its branch. A missing folder is pruned instead. */
export async function removeIsolatedCopy(checkout: string, path: string, branch: string, hooks: string): Promise<void> {
  if (existsSync(path)) {
    const removed = await git(checkout, ["worktree", "remove", "--force", "--force", path], { hooks, timeoutMs: 120_000 });
    if (removed.status !== 0) await rm(path, { recursive: true, force: true });
  }
  await git(checkout, ["worktree", "prune"], { hooks });
  if (branch.startsWith("okb/")) await git(checkout, ["branch", "-D", branch], { hooks });
}

/** Discard changes to one file in the isolated copy back to its base commit state. */
export async function discardIsolatedCopyFile(
  worktreePath: string,
  base: string,
  relativePath: string,
  hooks: string,
): Promise<void> {
  const normalized = relativePath.trim().replaceAll("\\", "/");
  if (!normalized || isAbsolute(normalized) || normalized.startsWith("~") || /[\x00-\x1f\x7f]/u.test(normalized)) {
    throw new AgentError("Enter a valid worktree-relative file path to discard.");
  }
  const parts = normalized.split("/");
  if (parts.some((part) => !part || part === "." || part === ".." || part.toLowerCase() === ".git")) {
    throw new AgentError("Enter a valid worktree-relative file path to discard.");
  }
  const canonical = await realpath(worktreePath);
  const candidate = resolve(canonical, ...parts);
  const rel = relative(canonical, candidate).split(sep).join("/");
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) {
    throw new AgentError("The discard path must stay inside the isolated copy.");
  }
  const existsInBase = await git(canonical, ["cat-file", "-e", `${base}:${rel}`], { hooks });
  if (existsInBase.status === 0) {
    const restored = await git(canonical, ["checkout", base, "--", rel], { hooks });
    if (restored.status !== 0) {
      throw new AgentError(`Git could not restore ${rel}: ${restored.stderr.trim() || "unknown error"}`);
    }
    return;
  }
  const unstage = await git(canonical, ["rm", "--cached", "--ignore-unmatch", "-f", "--", rel], { hooks });
  if (unstage.status !== 0) {
    throw new AgentError(`Git could not unstage ${rel}: ${unstage.stderr.trim() || "unknown error"}`);
  }
  const info = await lstat(candidate).catch(() => undefined);
  if (info) await rm(candidate, { force: true, recursive: info.isDirectory() });
}

/** Discard all unapplied changes in the isolated copy back to its base commit. */
export async function discardAllIsolatedCopyChanges(worktreePath: string, base: string, hooks: string): Promise<void> {
  if (!gitSha.test(base)) throw new AgentError("Invalid base commit recorded for this session.");
  const canonical = await realpath(worktreePath);
  const reset = await git(canonical, ["reset", "--hard", base], { hooks });
  if (reset.status !== 0) {
    throw new AgentError(`Git could not reset the isolated copy: ${reset.stderr.trim() || "unknown error"}`);
  }
  const clean = await git(canonical, ["clean", "-fd"], { hooks });
  if (clean.status !== 0) {
    throw new AgentError(`Git could not clean untracked files in the isolated copy: ${clean.stderr.trim() || "unknown error"}`);
  }
}
