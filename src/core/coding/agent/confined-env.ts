// The agent's file tools reach the isolated copy only through this
// environment. Every path is canonicalised and checked before use: it must
// stay inside the copy and its permitted folders, follow no link out of
// them, and match nothing that `excludedPath` keeps from coding requests.
// Commands run with an allowlisted environment that holds no credentials.
import type { Context } from "@earendil-works/chord";
import {
  err, ExecutionError, FileError, type ExecutionEnv, type FileInfo, type Result, type ShellExecOptions, type ShellExecResult,
  type TextLineReader,
} from "@earendil-works/pi-durable/env";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { realpathSync, statSync } from "node:fs";
import { lstat, mkdtemp, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { excludedPath } from "../repository-context.ts";
import type { DockerWorkerConfig } from "../docker-worker.ts";
import { execInDockerWorker } from "./docker-command.ts";
import { CheckOutput, isCheckCommand } from "./check-output.ts";
import type { CommandPolicy } from "./state.ts";
import type { LineEndings } from "./worktree.ts";

export type PathAccess = "read" | "write";

/** A refused path. It is a `FileError`, so a tool reports it as an ordinary error result. */
export class PathRefusedError extends FileError {
  constructor(readonly rule: "outside" | "home" | "link" | "git" | "folder" | "excluded" | "root", message: string, path: string) {
    super("permission_denied", message, path);
  }
}

export interface ConfinedPath {
  /** The absolute path, before links are resolved. */
  absolute: string;
  /** The absolute path with every existing link resolved. */
  canonical: string;
  /** The canonical path relative to the copy, with `/` separators. */
  relative: string;
}

const caseInsensitivePlatform = process.platform === "darwin" || process.platform === "win32";
const portable = (path: string) => path.split(sep).join("/");

function inside(parent: string, child: string, fold: boolean): boolean {
  const rel = fold ? relative(parent.toLowerCase(), child.toLowerCase()) : relative(parent, child);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

/** The folders a session may use and the checks every tool path passes. */
export class Confinement {
  readonly root: string;
  readonly #folders: () => readonly string[];
  readonly #readable: readonly string[];
  readonly #fold: boolean;

  /**
   * @param root the isolated copy, already canonical
   * @param folders copy-relative folders the user permitted; `.` is the whole copy. A function is read at
   *   every check, so a session follows the project's consent as it is now.
   * @param readable extra canonical folders the agent may read, such as the session's full command output
   */
  constructor(root: string, folders: readonly string[] | (() => readonly string[]),
    options: { readable?: readonly string[]; caseInsensitive?: boolean } = {}) {
    this.root = root;
    this.#fold = options.caseInsensitive ?? caseInsensitivePlatform;
    this.#readable = options.readable ?? [];
    if (typeof folders === "function") this.#folders = () => normaliseFolders(folders());
    else {
      const fixed = normaliseFolders(folders);
      this.#folders = () => fixed;
    }
  }

  /** The folders permitted now. */
  get folders(): readonly string[] { return this.#folders(); }

  /** This confinement fixed to the folders permitted now, for checking many paths at once. */
  current(): Confinement {
    return new Confinement(this.root, this.folders, { readable: this.#readable, caseInsensitive: this.#fold });
  }

  /** Check that each permitted folder is a real folder of the copy, reached without links. */
  verifyFolders(): void {
    for (const folder of this.folders) {
      if (folder === ".") continue;
      const path = join(this.root, ...folder.split("/"));
      let canonical: string;
      try {
        canonical = realpathSync(path);
        if (!statSync(canonical).isDirectory()) throw new Error();
      } catch {
        throw new PathRefusedError("folder", `The folder ${folder} is not in the isolated copy. Choose folders that exist in the current commit.`, folder);
      }
      if (!inside(this.root, canonical, this.#fold) || portable(relative(this.root, canonical)).toLowerCase() !== folder.toLowerCase())
        throw new PathRefusedError("link", `The folder ${folder} is reached through a link. Choose the folder it points to instead.`, folder);
    }
  }

  /** Resolve a tool path against the copy without touching the disk, refusing what can be refused from the text alone. */
  lexical(path: string, access: PathAccess): string {
    return this.#lexical(path, access, this.folders);
  }

  #lexical(path: string, access: PathAccess, folders: readonly string[]): string {
    if (path.includes("\0")) throw new PathRefusedError("outside", "okbrain refused a path with a NUL character.", path);
    if (path === "~" || path.startsWith("~/") || path.startsWith("~\\"))
      throw new PathRefusedError("home", `okbrain refused ${path}: the agent can use only files in its isolated copy, not your home folder.`, path);
    if (/^file:/iu.test(path))
      throw new PathRefusedError("outside", `okbrain refused ${path}: use a path inside the isolated copy instead of a file address.`, path);
    const absolute = isAbsolute(path) ? resolve(path) : resolve(this.root, path);
    this.#checkPlace(absolute, path, access, folders);
    return absolute;
  }

  /** Resolve and check a tool path, following links on disk. */
  async check(path: string, access: PathAccess): Promise<ConfinedPath> {
    const folders = this.folders;
    const absolute = this.#lexical(path, access, folders);
    const canonical = await canonicalise(absolute, path);
    const relativePath = this.#checkPlace(canonical, path, access, folders);
    return { absolute, canonical, relative: relativePath };
  }

  /** Whether a listed entry may be shown to the agent. To check many entries, call it on `current()`. */
  visible(path: string): boolean {
    try { this.#checkPlace(path, path, "read", this.folders); return true; }
    catch { return false; }
  }

  #checkPlace(candidate: string, shown: string, access: PathAccess, folders: readonly string[]): string {
    if (!inside(this.root, candidate, this.#fold)) {
      if (access === "read" && this.#readable.some((folder) => inside(folder, candidate, this.#fold) && candidate !== folder)) return "";
      throw new PathRefusedError("outside", `okbrain refused ${shown}: the agent can use only files in its isolated copy.`, shown);
    }
    const rel = portable(relative(this.root, candidate));
    if (rel === "" && access === "write")
      throw new PathRefusedError("root", "okbrain refused a change to the isolated copy's own folder.", shown);
    const parts = rel.split("/");
    if (parts.some((part) => part.toLowerCase() === ".git"))
      throw new PathRefusedError("git", `okbrain refused ${shown}: Git metadata is not available to the agent.`, shown);
    if (rel !== "" && !folders.includes(".")
      && !folders.some((folder) => this.#fold
        ? rel.toLowerCase() === folder.toLowerCase() || rel.toLowerCase().startsWith(`${folder.toLowerCase()}/`)
        : rel === folder || rel.startsWith(`${folder}/`)))
      throw new PathRefusedError("folder", `okbrain refused ${shown}: this project allows the agent to use only ${folders.join(", ")}.`, shown);
    if (rel !== "" && excludedPath(rel))
      throw new PathRefusedError("excluded", `okbrain refused ${shown}: secrets, keys, lock files, dependencies, and build output are kept from the agent.`, shown);
    return rel;
  }
}

export function normaliseFolders(folders: readonly string[]): string[] {
  if (!folders.length) throw new PathRefusedError("folder", "Choose at least one folder the agent can use.", "");
  const result = new Set<string>();
  for (const folder of folders) {
    const path = folder.trim().replaceAll("\\", "/");
    if (!path || path.startsWith("/"))
      throw new PathRefusedError("folder", "Choose a folder inside the project, or enter . for the whole project.", folder);
    const value = path.replace(/^\.\/+/u, "").replace(/\/+$/u, "") || ".";
    if (value !== "." && (/^[a-z]:/iu.test(value) || value.split("/").some((part) => part === "" || part === "." || part === "..")))
      throw new PathRefusedError("folder", `The folder ${folder} must be a path inside the project, such as src or packages/web.`, folder);
    result.add(value);
  }
  return result.has(".") ? ["."] : [...result].sort();
}

/**
 * The path with every existing link resolved. For a path that does not exist
 * yet, its nearest existing parent is resolved and the rest appended, so a
 * new file under a linked folder is checked where it would really land. A
 * dangling link is refused: writing through it would create its target.
 */
async function canonicalise(path: string, shown: string): Promise<string> {
  const missing: string[] = [];
  let current = path;
  for (;;) {
    try {
      return join(await realpath(current), ...missing.reverse());
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOENT" && code !== "ENOTDIR") throw new PathRefusedError("outside", `okbrain could not check ${shown}.`, shown);
    }
    const info = await lstat(current).catch(() => undefined);
    if (info?.isSymbolicLink())
      throw new PathRefusedError("link", `okbrain refused ${shown}: it goes through a link to a missing location.`, shown);
    const parent = dirname(current);
    if (parent === current) throw new PathRefusedError("outside", `okbrain could not check ${shown}.`, shown);
    missing.push(basename(current));
    current = parent;
  }
}

/** A local environment whose temporary files, such as full command output, stay in the session's own folder. */
class SessionNodeEnv extends NodeExecutionEnv {
  readonly #scratch: string;
  constructor(cwd: string, scratch: string, shellPath?: string) {
    super({ cwd, ...(shellPath ? { shellPath } : {}) });
    this.#scratch = scratch;
  }
  override async createTempDir(prefix: string | undefined, context: Context): Promise<Result<string, FileError>> {
    if (context.abortSignal?.aborted) return err(new FileError("aborted", "aborted"));
    try { return { ok: true, value: await mkdtemp(join(this.#scratch, prefix ?? "tmp-")) }; }
    catch (error) { return err(new FileError("unknown", (error as Error).message, this.#scratch)); }
  }
}

export interface ConfinedEnvOptions {
  confinement: Confinement;
  /** The session's temporary folder. Full command output is kept here, and the agent may read it. */
  scratch: string;
  /** The complete environment commands run with. Nothing else from okbrain's own environment reaches them. */
  shellEnv: Record<string, string>;
  shellPath?: string;
  policy?: () => CommandPolicy;
  dockerWorker?: DockerWorkerConfig;
}

/** An `ExecutionEnv` confined to one isolated copy. */
export class ConfinedEnv implements ExecutionEnv {
  readonly id: string;
  cwd: string;
  readonly confinement: Confinement;
  readonly #inner: SessionNodeEnv;
  readonly #scratch: string;
  readonly #shellEnv: Record<string, string>;
  readonly #policy: (() => CommandPolicy) | undefined;
  readonly #dockerWorker: DockerWorkerConfig | undefined;

  constructor(options: ConfinedEnvOptions) {
    this.confinement = options.confinement;
    this.cwd = options.confinement.root;
    this.#inner = new SessionNodeEnv(this.cwd, options.scratch, options.shellPath);
    this.#scratch = options.scratch;
    this.id = this.#inner.id;
    this.#shellEnv = { ...options.shellEnv };
    this.#policy = options.policy;
    this.#dockerWorker = options.dockerWorker;
  }

  async #path(path: string, access: PathAccess): Promise<Result<string, FileError>> {
    try { return { ok: true, value: (await this.confinement.check(path, access)).canonical }; }
    catch (error) { return err(error instanceof FileError ? error : new FileError("unknown", (error as Error).message, path)); }
  }

  async #with<T>(path: string, access: PathAccess, use: (canonical: string) => Promise<Result<T, FileError>>): Promise<Result<T, FileError>> {
    const checked = await this.#path(path, access);
    return checked.ok ? use(checked.value) : checked;
  }

  async absolutePath(path: string, _context: Context): Promise<Result<string, FileError>> {
    try { return { ok: true, value: this.confinement.lexical(path, "read") }; }
    catch (error) { return err(error as FileError); }
  }

  joinPath(parts: string[], context: Context): Promise<Result<string, FileError>> { return this.#inner.joinPath(parts, context); }
  readTextFile(path: string, context: Context) { return this.#with(path, "read", (p) => this.#inner.readTextFile(p, context)); }
  openTextLineReader(path: string, context: Context): Promise<Result<TextLineReader, FileError>> {
    return this.#with(path, "read", (p) => this.#inner.openTextLineReader(p, context));
  }
  readTextLines(path: string, options: { maxLines?: number } | undefined, context: Context) {
    return this.#with(path, "read", (p) => this.#inner.readTextLines(p, options, context));
  }
  readBinaryFile(path: string, context: Context) { return this.#with(path, "read", (p) => this.#inner.readBinaryFile(p, context)); }
  writeFile(path: string, content: string | Uint8Array, context: Context) {
    return this.#with(path, "write", (p) => this.#inner.writeFile(p, content, context));
  }
  appendFile(path: string, content: string | Uint8Array, context: Context) {
    return this.#with(path, "write", (p) => this.#inner.appendFile(p, content, context));
  }
  truncateFile(path: string, size: number, context: Context) { return this.#with(path, "write", (p) => this.#inner.truncateFile(p, size, context)); }
  flushFile(path: string, context: Context) { return this.#with(path, "write", (p) => this.#inner.flushFile(p, context)); }
  async renameFile(sourcePath: string, destinationPath: string, context: Context): Promise<Result<void, FileError>> {
    const source = await this.#path(sourcePath, "write");
    if (!source.ok) return source;
    return this.#with(destinationPath, "write", (destination) => this.#inner.renameFile(source.value, destination, context));
  }
  fileInfo(path: string, context: Context): Promise<Result<FileInfo, FileError>> { return this.#with(path, "read", (p) => this.#inner.fileInfo(p, context)); }
  async listDir(path: string, context: Context): Promise<Result<FileInfo[], FileError>> {
    const listed = await this.#with(path, "read", (p) => this.#inner.listDir(p, context));
    if (!listed.ok) return listed;
    let view: Confinement;
    try { view = this.confinement.current(); }
    catch (error) { return err(error instanceof FileError ? error : new FileError("unknown", (error as Error).message, path)); }
    return { ok: true, value: listed.value.filter((entry) => view.visible(entry.path)) };
  }
  canonicalPath(path: string, context: Context) { return this.#with(path, "read", (p) => this.#inner.canonicalPath(p, context)); }
  exists(path: string, context: Context) { return this.#with(path, "read", (p) => this.#inner.exists(p, context)); }
  createDir(path: string, options: { recursive?: boolean } | undefined, context: Context) {
    return this.#with(path, "write", (p) => this.#inner.createDir(p, options, context));
  }
  remove(path: string, options: { recursive?: boolean; force?: boolean } | undefined, context: Context) {
    return this.#with(path, "write", (p) => this.#inner.remove(p, options, context));
  }
  createTempDir(prefix: string | undefined, context: Context) { return this.#inner.createTempDir(prefix, context); }
  createTempFile(options: { prefix?: string; suffix?: string } | undefined, context: Context) { return this.#inner.createTempFile(options, context); }

  /** Run a command in the copy with only the allowlisted environment, whatever the caller asked for. */
  async exec(command: string, options: ShellExecOptions | undefined, context: Context): Promise<Result<ShellExecResult, ExecutionError>> {
    let cwd = this.cwd;
    if (options?.cwd !== undefined) {
      const checked = await this.#path(options.cwd, "read");
      if (!checked.ok) return err(new ExecutionError("spawn_error", checked.error.message));
      cwd = checked.value;
    }
    const automatic = this.#policy?.() === "automatic";
    if (automatic && !this.#dockerWorker)
      return err(new ExecutionError("spawn_error", "Automatic commands need the container worker, which is not set up."));
    const run = (opts: ShellExecOptions | undefined) => automatic
      ? execInDockerWorker(this.#dockerWorker!, cwd, command, opts, context)
      : this.#inner.exec(command, { ...opts, cwd, env: { ...this.#shellEnv }, inheritEnv: false }, context);
    if (!options?.onOutput || !isCheckCommand(command)) return run(options);

    const output = new CheckOutput(this.#scratch);
    let failed = true;
    try {
      const result = await run({ ...options, spill: undefined, onOutput: (text) => output.push(text) });
      failed = !result.ok || result.value.exitCode !== 0;
      return result;
    } finally {
      options.onOutput(output.finish(failed), context);
    }
  }

  cleanup(context: Context): Promise<void> { return this.#inner.cleanup(context); }
}

export interface ShellPaths {
  home: string;
  tmp: string;
  gitConfig: string;
  /** The user's line-ending settings, so the agent's Git reads the copy as the user's Git checked it out. */
  lineEndings?: LineEndings;
}

const sharedNames = ["PATH", "LANG", "LANGUAGE", "SHELL", "USER", "LOGNAME", "TZ"];
const windowsNames = ["SystemRoot", "SystemDrive", "ComSpec", "PATHEXT", "WINDIR", "OS", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE"];

/**
 * The whole environment a command sees: locale and search path from the
 * user's environment, a home folder of the project's own, and a temporary
 * folder of the session's own. Provider keys, GitHub tokens, the SSH agent,
 * cloud credentials, and okbrain's own token are never copied.
 */
export function scrubbedShellEnvironment(paths: ShellPaths, source: NodeJS.ProcessEnv = process.env, platform = process.platform): Record<string, string> {
  const byName = new Map<string, string>();
  for (const [name, value] of Object.entries(source)) {
    if (value !== undefined) byName.set(platform === "win32" ? name.toUpperCase() : name, value);
  }
  const env: Record<string, string> = {};
  for (const name of platform === "win32" ? [...sharedNames, ...windowsNames] : sharedNames) {
    const value = byName.get(platform === "win32" ? name.toUpperCase() : name);
    if (value !== undefined && value !== "") env[name] = value;
  }
  for (const [name, value] of byName) if (/^LC_[A-Z]+$/u.test(name)) env[name] = value;
  Object.assign(env, {
    HOME: paths.home,
    TMPDIR: paths.tmp,
    TERM: "dumb",
    NO_COLOR: "1",
    GIT_TERMINAL_PROMPT: "0",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: paths.gitConfig,
  });
  // Command-line strength: a repository's own credential helper is reset too.
  const settings: [string, string][] = [["credential.helper", ""]];
  if (paths.lineEndings?.autocrlf) settings.push(["core.autocrlf", paths.lineEndings.autocrlf]);
  if (paths.lineEndings?.eol) settings.push(["core.eol", paths.lineEndings.eol]);
  env.GIT_CONFIG_COUNT = String(settings.length);
  settings.forEach(([key, value], index) => {
    env[`GIT_CONFIG_KEY_${index}`] = key;
    env[`GIT_CONFIG_VALUE_${index}`] = value;
  });
  if (platform === "win32") Object.assign(env, { USERPROFILE: paths.home, TMP: paths.tmp, TEMP: paths.tmp });
  return env;
}
