import type { Context } from "@earendil-works/chord";
import {
  ExecutionError,
  FileError,
  err,
  ok,
  type ExecutionEnv,
  type FileInfo,
  type Result,
  type ShellExecOptions,
  type ShellExecResult,
  type TextLineReader,
} from "@earendil-works/pi-durable/env";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { randomUUID } from "node:crypto";
import { lstat, mkdir, mkdtemp, realpath, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { DockerWorkerConfig } from "../docker-worker.ts";
import { excludedPath } from "../repository-context.ts";
import { normalizeAgentScopes } from "./consent.ts";
import { execInDockerWorker, prepareScrubbedShellEnv } from "./shell.ts";
import type { CommandPolicyMode } from "./types.ts";

const caseInsensitive = process.platform === "darwin" || process.platform === "win32";
const controlCharsPattern = /[\x00-\x1f\x7f]/u;

function comparable(filePath: string): string {
  const normalized = resolve(filePath);
  return caseInsensitive ? normalized.toLowerCase() : normalized;
}

export function isWithinDirectory(candidate: string, root: string): boolean {
  const normalizedRoot = comparable(root);
  const normalizedCandidate = comparable(candidate);
  if (normalizedCandidate === normalizedRoot) return true;
  const prefix = normalizedRoot.endsWith(sep) ? normalizedRoot : `${normalizedRoot}${sep}`;
  return normalizedCandidate.startsWith(prefix);
}

function toRelativePosix(root: string, target: string): string {
  const rel = relative(root, target);
  if (!rel || rel === ".") return ".";
  return rel.split(sep).join("/");
}

function matchesScope(relativePosix: string, scopes: readonly string[]): boolean {
  const folded = caseInsensitive ? relativePosix.toLowerCase() : relativePosix;
  return scopes.some((scope) => {
    if (scope === ".") return true;
    const normalizedScope = caseInsensitive ? scope.toLowerCase() : scope;
    return folded === normalizedScope || folded.startsWith(`${normalizedScope}/`);
  });
}

function isExcludedRelative(relativePosix: string, extraExcluded: readonly string[]): boolean {
  if (relativePosix === ".") return false;
  if (excludedPath(relativePosix) || excludedPath(`${relativePosix}/_`)) return true;
  if (extraExcluded.length > 0 && matchesScope(relativePosix, extraExcluded)) return true;
  return false;
}

export interface ConfinedExecutionEnvOptions {
  worktreeRoot: string;
  permittedScopes: readonly string[];
  extraExcludedScopes?: readonly string[];
  scrubbedEnv: Record<string, string>;
  sessionTmpDir: string;
  commandPolicy: CommandPolicyMode;
  dockerWorker?: DockerWorkerConfig;
  shellPath?: string;
}

export class ConfinedExecutionEnv implements ExecutionEnv {
  readonly id: string;
  readonly #worktreeRoot: string;
  readonly #permittedScopes: string[];
  readonly #extraExcludedScopes: string[];
  readonly #scrubbedEnv: Record<string, string>;
  readonly #sessionTmpDir: string;
  readonly #commandPolicy: CommandPolicyMode;
  readonly #dockerWorker: DockerWorkerConfig | undefined;
  readonly #node: NodeExecutionEnv;

  constructor(options: ConfinedExecutionEnvOptions) {
    this.#worktreeRoot = resolve(options.worktreeRoot);
    this.#permittedScopes = normalizeAgentScopes(options.permittedScopes);
    this.#extraExcludedScopes = options.extraExcludedScopes?.length
      ? normalizeAgentScopes(options.extraExcludedScopes)
      : [];
    this.#scrubbedEnv = { ...options.scrubbedEnv };
    this.#sessionTmpDir = resolve(options.sessionTmpDir);
    this.#commandPolicy = options.commandPolicy;
    this.#dockerWorker = options.dockerWorker;
    this.id = `okb-confined:${this.#worktreeRoot}`;
    this.#node = new NodeExecutionEnv({
      cwd: this.#worktreeRoot,
      ...(options.shellPath ? { shellPath: options.shellPath } : {}),
    });
  }

  get cwd(): string {
    return this.#worktreeRoot;
  }

  set cwd(_next: string) {
    // Worktree root is fixed for the life of the confined environment.
  }

  get permittedScopes(): readonly string[] {
    return this.#permittedScopes;
  }

  get commandPolicy(): CommandPolicyMode {
    return this.#commandPolicy;
  }

  async resolveConfinedPath(
    rawPath: string,
    options: { allowRootDir?: boolean } = {},
  ): Promise<Result<{ absolute: string; relative: string }, FileError>> {
    if (typeof rawPath !== "string" || rawPath.length === 0) {
      return err(new FileError("permission_denied", "Refused by path confinement rule: empty path is not permitted.", rawPath));
    }
    if (controlCharsPattern.test(rawPath)) {
      return err(new FileError("permission_denied", `Refused by path confinement rule: control characters in path "${rawPath}" are not permitted.`, rawPath));
    }
    if (/^file:/iu.test(rawPath)) {
      return err(new FileError("permission_denied", `Refused by path confinement rule: file URL "${rawPath}" is not permitted.`, rawPath));
    }
    if (rawPath === "~" || rawPath.startsWith("~/") || rawPath.startsWith("~\\")) {
      return err(new FileError("permission_denied", `Refused by path confinement rule: tilde path "${rawPath}" is outside the isolated copy.`, rawPath));
    }

    const candidate = isAbsolute(rawPath) ? resolve(rawPath) : resolve(this.#worktreeRoot, rawPath);
    if (!isWithinDirectory(candidate, this.#worktreeRoot)) {
      return err(
        new FileError(
          "permission_denied",
          `Refused by path confinement rule: "${rawPath}" is outside the isolated copy.`,
          rawPath,
        ),
      );
    }

    let resolved: string;
    try {
      resolved = await realpath(candidate);
      if (!isWithinDirectory(resolved, this.#worktreeRoot)) {
        return err(
          new FileError(
            "permission_denied",
            `Refused by symlink confinement rule: "${rawPath}" resolves outside the isolated copy.`,
            rawPath,
          ),
        );
      }
    } catch (error) {
      const nodeError = error as NodeJS.ErrnoException;
      if (nodeError.code === "ENOENT") {
        const linkStat = await lstat(candidate).catch(() => undefined);
        if (linkStat?.isSymbolicLink()) {
          return err(
            new FileError(
              "permission_denied",
              `Refused by symlink confinement rule: "${rawPath}" is a dangling symlink.`,
              rawPath,
            ),
          );
        }
      }
      const suffixSegments: string[] = [];
      let cursor = candidate;
      let existingReal: string | undefined;
      while (true) {
        const parent = dirname(cursor);
        const segment = cursor.slice(parent.length).replace(/^[/\\]+/u, "");
        if (segment) suffixSegments.unshift(segment);
        if (parent === cursor) break;
        if (!isWithinDirectory(parent, this.#worktreeRoot)) {
          return err(
            new FileError(
              "permission_denied",
              `Refused by path confinement rule: "${rawPath}" escapes the isolated copy.`,
              rawPath,
            ),
          );
        }
        try {
          existingReal = await realpath(parent);
          break;
        } catch {
          const parentLink = await lstat(parent).catch(() => undefined);
          if (parentLink?.isSymbolicLink()) {
            return err(
              new FileError(
                "permission_denied",
                `Refused by symlink confinement rule: "${rawPath}" traverses a dangling symlink.`,
                rawPath,
              ),
            );
          }
          cursor = parent;
        }
      }
      if (!existingReal || !isWithinDirectory(existingReal, this.#worktreeRoot)) {
        return err(
          new FileError(
            "permission_denied",
            `Refused by symlink confinement rule: "${rawPath}" traverses a symlink outside the isolated copy.`,
            rawPath,
          ),
        );
      }
      resolved = resolve(existingReal, ...suffixSegments);
      if (!isWithinDirectory(resolved, this.#worktreeRoot)) {
        return err(
          new FileError(
            "permission_denied",
            `Refused by path confinement rule: "${rawPath}" resolves outside the isolated copy.`,
            rawPath,
          ),
        );
      }
    }

    const rel = toRelativePosix(this.#worktreeRoot, resolved);
    if (rel.includes(":")) {
      return err(
        new FileError(
          "permission_denied",
          `Refused by path confinement rule: "${rawPath}" contains a disallowed colon character.`,
          rawPath,
        ),
      );
    }
    if (rel.startsWith("../") || rel === "..") {
      return err(
        new FileError(
          "permission_denied",
          `Refused by path confinement rule: "${rawPath}" is outside the isolated copy.`,
          rawPath,
        ),
      );
    }
    if (isExcludedRelative(rel, this.#extraExcludedScopes)) {
      return err(
        new FileError(
          "permission_denied",
          `Refused by excludedPath rule: "${rel}" is excluded from file tools.`,
          rawPath,
        ),
      );
    }
    if (rel === ".") {
      if (!options.allowRootDir && !this.#permittedScopes.includes(".")) {
        return err(
          new FileError(
            "permission_denied",
            `Refused by permitted directories rule: "." is outside permitted directories (${this.#permittedScopes.join(", ")}).`,
            rawPath,
          ),
        );
      }
    } else if (!matchesScope(rel, this.#permittedScopes)) {
      return err(
        new FileError(
          "permission_denied",
          `Refused by permitted directories rule: "${rel}" is outside permitted directories (${this.#permittedScopes.join(", ")}).`,
          rawPath,
        ),
      );
    }

    return ok({ absolute: resolved, relative: rel });
  }

  async absolutePath(path: string, _context: Context): Promise<Result<string, FileError>> {
    const checked = await this.resolveConfinedPath(path);
    return checked.ok ? ok(checked.value.absolute) : checked;
  }

  async joinPath(parts: string[], _context: Context): Promise<Result<string, FileError>> {
    if (parts.some((part) => controlCharsPattern.test(part) || /^file:/iu.test(part))) {
      return err(new FileError("permission_denied", "Refused by path confinement rule: invalid path segment."));
    }
    const joined = join(...parts);
    const checked = await this.resolveConfinedPath(joined);
    return checked.ok ? ok(checked.value.absolute) : checked;
  }

  async readTextFile(path: string, context: Context): Promise<Result<string, FileError>> {
    const checked = await this.resolveConfinedPath(path);
    if (!checked.ok) return checked;
    return this.#node.readTextFile(checked.value.absolute, context);
  }

  async openTextLineReader(path: string, context: Context): Promise<Result<TextLineReader, FileError>> {
    const checked = await this.resolveConfinedPath(path);
    if (!checked.ok) return checked;
    return this.#node.openTextLineReader(checked.value.absolute, context);
  }

  async readTextLines(
    path: string,
    options: { maxLines?: number } | undefined,
    context: Context,
  ): Promise<Result<string[], FileError>> {
    const checked = await this.resolveConfinedPath(path);
    if (!checked.ok) return checked;
    return this.#node.readTextLines(checked.value.absolute, options, context);
  }

  async readBinaryFile(path: string, context: Context): Promise<Result<Uint8Array, FileError>> {
    const checked = await this.resolveConfinedPath(path);
    if (!checked.ok) return checked;
    return this.#node.readBinaryFile(checked.value.absolute, context);
  }

  async writeFile(path: string, content: string | Uint8Array, context: Context): Promise<Result<void, FileError>> {
    const checked = await this.resolveConfinedPath(path);
    if (!checked.ok) return checked;
    return this.#node.writeFile(checked.value.absolute, content, context);
  }

  async appendFile(path: string, content: string | Uint8Array, context: Context): Promise<Result<void, FileError>> {
    const checked = await this.resolveConfinedPath(path);
    if (!checked.ok) return checked;
    return this.#node.appendFile(checked.value.absolute, content, context);
  }

  async truncateFile(path: string, size: number, context: Context): Promise<Result<void, FileError>> {
    const checked = await this.resolveConfinedPath(path);
    if (!checked.ok) return checked;
    return this.#node.truncateFile(checked.value.absolute, size, context);
  }

  async flushFile(path: string, context: Context): Promise<Result<void, FileError>> {
    const checked = await this.resolveConfinedPath(path);
    if (!checked.ok) return checked;
    return this.#node.flushFile(checked.value.absolute, context);
  }

  async renameFile(sourcePath: string, destinationPath: string, context: Context): Promise<Result<void, FileError>> {
    const source = await this.resolveConfinedPath(sourcePath);
    if (!source.ok) return source;
    const destination = await this.resolveConfinedPath(destinationPath);
    if (!destination.ok) return destination;
    return this.#node.renameFile(source.value.absolute, destination.value.absolute, context);
  }

  async fileInfo(path: string, context: Context): Promise<Result<FileInfo, FileError>> {
    const checked = await this.resolveConfinedPath(path);
    if (!checked.ok) return checked;
    return this.#node.fileInfo(checked.value.absolute, context);
  }

  async listDir(path: string, context: Context): Promise<Result<FileInfo[], FileError>> {
    const checked = await this.resolveConfinedPath(path, { allowRootDir: true });
    if (!checked.ok) return checked;
    const listed = await this.#node.listDir(checked.value.absolute, context);
    if (!listed.ok) return listed;
    const visible: FileInfo[] = [];
    for (const entry of listed.value) {
      const entryCheck = await this.resolveConfinedPath(entry.path);
      if (entryCheck.ok) visible.push(entry);
    }
    return ok(visible);
  }

  async canonicalPath(path: string, context: Context): Promise<Result<string, FileError>> {
    const checked = await this.resolveConfinedPath(path);
    if (!checked.ok) return checked;
    return this.#node.canonicalPath(checked.value.absolute, context);
  }

  async exists(path: string, context: Context): Promise<Result<boolean, FileError>> {
    const checked = await this.resolveConfinedPath(path);
    if (!checked.ok) return checked;
    return this.#node.exists(checked.value.absolute, context);
  }

  async createDir(
    path: string,
    options: { recursive?: boolean } | undefined,
    context: Context,
  ): Promise<Result<void, FileError>> {
    const checked = await this.resolveConfinedPath(path);
    if (!checked.ok) return checked;
    return this.#node.createDir(checked.value.absolute, options, context);
  }

  async remove(
    path: string,
    options: { recursive?: boolean; force?: boolean } | undefined,
    context: Context,
  ): Promise<Result<void, FileError>> {
    const checked = await this.resolveConfinedPath(path);
    if (!checked.ok) return checked;
    return this.#node.remove(checked.value.absolute, options, context);
  }

  async createTempDir(prefix: string | undefined, context: Context): Promise<Result<string, FileError>> {
    if (context.abortSignal?.aborted) return err(new FileError("aborted", "aborted"));
    try {
      await mkdir(this.#sessionTmpDir, { recursive: true, mode: 0o700 });
      const created = await mkdtemp(join(this.#sessionTmpDir, prefix ?? "tmp-"));
      return ok(created);
    } catch (error) {
      return err(new FileError("unknown", error instanceof Error ? error.message : String(error)));
    }
  }

  async createTempFile(
    options: { prefix?: string; suffix?: string } | undefined,
    context: Context,
  ): Promise<Result<string, FileError>> {
    const dir = await this.createTempDir("tmp-", context);
    if (!dir.ok) return dir;
    const filePath = join(dir.value, `${options?.prefix ?? ""}${randomUUID()}${options?.suffix ?? ""}`);
    try {
      await writeFile(filePath, "", { mode: 0o600 });
      return ok(filePath);
    } catch (error) {
      return err(new FileError("unknown", error instanceof Error ? error.message : String(error), filePath));
    }
  }

  async exec(
    command: string,
    options: ShellExecOptions | undefined,
    context: Context,
  ): Promise<Result<ShellExecResult, ExecutionError>> {
    let targetCwd = this.#worktreeRoot;
    if (options?.cwd !== undefined && options.cwd !== this.#worktreeRoot) {
      const checkedCwd = await this.resolveConfinedPath(options.cwd, { allowRootDir: true });
      if (!checkedCwd.ok) {
        return err(new ExecutionError("spawn_error", checkedCwd.error.message, checkedCwd.error));
      }
      targetCwd = checkedCwd.value.absolute;
    }

    if (this.#commandPolicy === "automatic") {
      if (!this.#dockerWorker) {
        return err(
          new ExecutionError(
            "spawn_error",
            "Automatic command execution requires a configured hardened Docker worker.",
          ),
        );
      }
      return execInDockerWorker(this.#dockerWorker, this.#worktreeRoot, command, options, context);
    }

    return this.#node.exec(
      command,
      {
        ...options,
        cwd: targetCwd,
        env: { ...this.#scrubbedEnv },
        inheritEnv: false,
      },
      context,
    );
  }

  async cleanup(context: Context): Promise<void> {
    await this.#node.cleanup(context);
  }
}

export async function createConfinedExecutionEnv(options: {
  worktreeRoot: string;
  permittedScopes: readonly string[];
  extraExcludedScopes?: readonly string[];
  projectHomeDir: string;
  sessionTmpDir: string;
  commandPolicy: CommandPolicyMode;
  dockerWorker?: DockerWorkerConfig;
  sourceEnv?: NodeJS.ProcessEnv;
  shellPath?: string;
}): Promise<{ env: ConfinedExecutionEnv; scrubbedEnv: Record<string, string> }> {
  const canonicalWorktree = await realpath(options.worktreeRoot);
  const scrubbedEnv = await prepareScrubbedShellEnv({
    projectHomeDir: options.projectHomeDir,
    sessionTmpDir: options.sessionTmpDir,
    sourceEnv: options.sourceEnv,
  });
  const env = new ConfinedExecutionEnv({
    worktreeRoot: canonicalWorktree,
    permittedScopes: options.permittedScopes,
    extraExcludedScopes: options.extraExcludedScopes,
    scrubbedEnv,
    sessionTmpDir: options.sessionTmpDir,
    commandPolicy: options.commandPolicy,
    dockerWorker: options.dockerWorker,
    shellPath: options.shellPath,
  });
  return { env, scrubbedEnv };
}
