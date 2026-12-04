// Per-user state for agent sessions. Each project keeps its consent, its
// approved commands, and its sessions in one SQLite file. Pending approvals
// live in each session's transcript. Its isolated copies, shell home, and temporary folders sit beside it,
// all under per-user application data and never inside the project.
import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { chmodSync, lstatSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dataDir } from "../../config.ts";
import { ensureExtensionCapableSqlite } from "../../engine/custom-sqlite.ts";
import { CodingError, type CodingProvider } from "../durable.ts";

export class AgentError extends CodingError {}
/** The project's consent is missing, or its provider, model, or folders changed, or its policy got looser. */
export class AgentConsentError extends AgentError {
  readonly code = "consent_required";
  constructor(message: string, readonly changes: string[], readonly requested: AgentConsent) { super(message); }
}
export class AgentSessionMissingError extends AgentError {}
/** Another okbrain process has the session open. */
export class AgentSessionBusyError extends AgentError {}
/** A session already exists for this start request. */
export class AgentRequestStartedError extends AgentError {}

export type CommandPolicy = "ask" | "approved" | "automatic";
export type AgentMode = "agent" | "plan" | "ask";
export type ApprovalDecision = "allow-once" | "allow-always" | "deny";

export const commandPolicies: readonly CommandPolicy[] = ["ask", "approved", "automatic"];
export const agentModes: readonly AgentMode[] = ["agent", "plan", "ask"];
export const approvalDecisions: readonly ApprovalDecision[] = ["allow-once", "allow-always", "deny"];
export const agentSessionPattern = /^[a-z0-9][a-z0-9_-]{0,63}$/u;

/** What the user agreed to for one project. A change asks again, except a stricter policy. */
export interface AgentConsent {
  provider: CodingProvider;
  model: string;
  /** Repository-relative folders the agent may use, `.` for the whole repository. */
  folders: string[];
  policy: CommandPolicy;
}

export interface AgentApplyReceipt {
  diffHash: string;
  appliedAt: string;
  files: Array<{ path: string; before: string | null; after: string; mode: string }>;
}

export interface AgentPullRequestRecord {
  approval: string;
  diffHash: string;
  repository: string;
  base: string;
  head: string;
  title: string;
  baseSha: string;
  baseTree: string;
  commitSha: string | null;
  pullId: number | null;
  pullNumber: number | null;
  draft: boolean;
  url: string | null;
  approvedAt: string;
  createdAt: string | null;
}

export interface AgentSessionRecord {
  name: string;
  title: string;
  branch: string;
  base: string;
  worktree: string;
  provider: CodingProvider;
  model: string;
  thinking: string | null;
  mode: AgentMode;
  created: string;
  archived: string | null;
  /** The request ID that started the session, so a retried start finds it again. */
  request: string | null;
  /** SHA-256 of the first message, to refuse a reused request ID with a different task. */
  requestDigest: string | null;
}


export function agentStateRoot(stateDir?: string): string {
  return stateDir ?? join(dataDir(), "coding", "agent");
}

/** A project bound by its checkout path, for runs started from the CLI or a standalone owner request. */
export function localProjectId(checkout: string): string {
  return `local-${createHash("sha256").update(checkout).digest("hex").slice(0, 20)}`;
}

export function privateDirectory(path: string): string {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  const info = lstatSync(path);
  if (!info.isDirectory()) throw new AgentError("Agent state must be a local directory.");
  if (process.platform !== "win32" && (info.mode & 0o077) !== 0) chmodSync(path, 0o700);
  return path;
}

export interface ProjectPaths {
  directory: string;
  database: string;
  sessions: string;
  worktrees: string;
  home: string;
  tmp: string;
  gitConfig: string;
  hooks: string;
}

export function projectPaths(projectId: string, stateDir?: string): ProjectPaths {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/u.test(projectId)) throw new AgentError("The project ID is invalid.");
  const directory = join(agentStateRoot(stateDir), projectId);
  return {
    directory,
    database: join(directory, "project.sqlite"),
    sessions: join(directory, "sessions"),
    worktrees: join(directory, "worktrees"),
    home: join(directory, "home"),
    tmp: join(directory, "tmp"),
    gitConfig: join(directory, "gitconfig"),
    hooks: join(directory, "no-hooks"),
  };
}

/** Create the project's private folders, its shell home, and a Git config without credential helpers. */
export function prepareProjectPaths(paths: ProjectPaths): ProjectPaths {
  privateDirectory(agentStateRootOf(paths));
  for (const path of [paths.directory, paths.sessions, paths.worktrees, paths.home, paths.tmp, paths.hooks]) privateDirectory(path);
  // Commands get this file as their global Git config. It names the agent as
  // the author and clears every credential helper, so Git has nothing to send.
  writeFileSync(paths.gitConfig, [
    "[user]", "\tname = okbrain agent", "\temail = agent@okbrain.invalid",
    "[credential]", "\thelper =",
    "[core]", "\tfsmonitor = false", `\thooksPath = ${paths.hooks.replaceAll("\\", "/")}`,
    "",
  ].join("\n"), { mode: 0o600 });
  return paths;
}

function agentStateRootOf(paths: ProjectPaths): string {
  return join(paths.directory, "..");
}

const schema = `
  CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS consent(
    id INTEGER PRIMARY KEY CHECK (id = 1), provider TEXT NOT NULL, model TEXT NOT NULL,
    folders TEXT NOT NULL, policy TEXT NOT NULL, consented TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS approved_commands(command TEXT PRIMARY KEY, added TEXT NOT NULL) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS sessions(
    name TEXT PRIMARY KEY, title TEXT NOT NULL, branch TEXT NOT NULL, base TEXT NOT NULL, worktree TEXT NOT NULL,
    provider TEXT NOT NULL, model TEXT NOT NULL, thinking TEXT, mode TEXT NOT NULL, created TEXT NOT NULL, archived TEXT,
    request TEXT, request_digest TEXT
  ) WITHOUT ROWID;
  CREATE UNIQUE INDEX IF NOT EXISTS sessions_by_request ON sessions(request) WHERE request IS NOT NULL;
  CREATE TABLE IF NOT EXISTS apply_receipts(
    session TEXT PRIMARY KEY, diff_hash TEXT NOT NULL, applied_at TEXT NOT NULL, files TEXT NOT NULL
  ) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS pull_requests(
    session TEXT PRIMARY KEY, approval TEXT NOT NULL, diff_hash TEXT NOT NULL, repository TEXT NOT NULL,
    base TEXT NOT NULL, head TEXT NOT NULL, title TEXT NOT NULL, base_sha TEXT NOT NULL, base_tree TEXT NOT NULL,
    commit_sha TEXT, pull_id INTEGER, pull_number INTEGER, draft INTEGER NOT NULL DEFAULT 0, url TEXT,
    approved_at TEXT NOT NULL, created_at TEXT
  ) WITHOUT ROWID;
`;

type Row = Record<string, string | number | null>;

/**
 * One project's agent records. Connections are short-lived so that the CLI and
 * the local server can each open the file, and Windows can delete a project.
 */
export class ProjectStore {
  constructor(readonly paths: ProjectPaths, readonly checkout: string) {}

  #use<T>(write: boolean, action: (database: Database) => T): T {
    ensureExtensionCapableSqlite();
    privateDirectory(this.paths.directory);
    const database = new Database(this.paths.database, { create: true, readwrite: true, strict: true });
    try {
      database.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL");
      database.exec(schema);
      if (!write) return action(database);
      database.exec("BEGIN IMMEDIATE");
      try {
        const result = action(database);
        database.exec("COMMIT");
        return result;
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    } finally {
      database.close(false);
    }
  }

  #get(database: Database, sql: string, ...params: (string | number | null)[]): Row | undefined {
    using statement = database.prepare<Row, (string | number | null)[]>(sql);
    return statement.get(...params) ?? undefined;
  }

  #all(database: Database, sql: string, ...params: (string | number | null)[]): Row[] {
    using statement = database.prepare<Row, (string | number | null)[]>(sql);
    return statement.all(...params);
  }

  #run(database: Database, sql: string, ...params: (string | number | null)[]): number {
    using statement = database.prepare<Row, (string | number | null)[]>(sql);
    return statement.run(...params).changes;
  }

  /** Bind the project directory to its checkout, so a reused ID never moves to another folder. */
  bind(): void {
    this.#use(true, (database) => {
      const saved = this.#get(database, "SELECT value FROM meta WHERE key = 'checkout'")?.value;
      if (saved === undefined) this.#run(database, "INSERT INTO meta(key, value) VALUES ('checkout', ?)", this.checkout);
      else if (saved !== this.checkout) throw new AgentError("This agent project belongs to a different checkout.");
    });
  }

  consent(): AgentConsent | undefined {
    return this.#use(false, (database) => {
      const row = this.#get(database, "SELECT provider, model, folders, policy FROM consent WHERE id = 1");
      return row ? {
        provider: row.provider as CodingProvider, model: String(row.model),
        folders: JSON.parse(String(row.folders)) as string[], policy: row.policy as CommandPolicy,
      } : undefined;
    });
  }

  recordConsent(consent: AgentConsent, at = new Date().toISOString()): void {
    this.#use(true, (database) => {
      this.#run(database, `INSERT INTO consent(id, provider, model, folders, policy, consented) VALUES (1, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET provider = excluded.provider, model = excluded.model, folders = excluded.folders,
        policy = excluded.policy, consented = excluded.consented`,
      consent.provider, consent.model, JSON.stringify(consent.folders), consent.policy, at);
    });
  }

  approvedCommands(): string[] {
    return this.#use(false, (database) => this.#all(database, "SELECT command FROM approved_commands ORDER BY command").map((row) => String(row.command)));
  }

  isApproved(command: string): boolean {
    return this.#use(false, (database) => this.#get(database, "SELECT 1 AS found FROM approved_commands WHERE command = ?", command) !== undefined);
  }

  approveCommands(commands: string[], at = new Date().toISOString()): void {
    this.#use(true, (database) => {
      for (const command of commands) this.#run(database, "INSERT OR IGNORE INTO approved_commands(command, added) VALUES (?, ?)", command, at);
    });
  }

  session(name: string): AgentSessionRecord | undefined {
    return this.#use(false, (database) => {
      const row = this.#get(database, "SELECT * FROM sessions WHERE name = ?", name);
      return row ? sessionRecord(row) : undefined;
    });
  }

  sessions(): AgentSessionRecord[] {
    return this.#use(false, (database) => this.#all(database, "SELECT * FROM sessions ORDER BY created DESC, name").map(sessionRecord));
  }

  /** The session a start request created, if any. */
  sessionByRequest(request: string): AgentSessionRecord | undefined {
    return this.#use(false, (database) => {
      const row = this.#get(database, "SELECT * FROM sessions WHERE request = ?", request);
      return row ? sessionRecord(row) : undefined;
    });
  }

  addSession(record: AgentSessionRecord): void {
    this.#use(true, (database) => {
      if (this.#get(database, "SELECT 1 AS found FROM sessions WHERE name = ?", record.name))
        throw new AgentError(`Agent session ${record.name} already exists.`);
      // Checked in the same write transaction, so another process cannot take the request ID in between.
      if (record.request !== null && this.#get(database, "SELECT 1 AS found FROM sessions WHERE request = ?", record.request))
        throw new AgentRequestStartedError(`The request ${record.request} already started a session.`);
      this.#run(database, `INSERT INTO sessions(name, title, branch, base, worktree, provider, model, thinking, mode, created, archived, request, request_digest)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`, record.name, record.title, record.branch, record.base, record.worktree,
      record.provider, record.model, record.thinking, record.mode, record.created, record.request, record.requestDigest);
    });
  }

  setTitle(name: string, title: string): void {
    this.#use(true, (database) => { this.#run(database, "UPDATE sessions SET title = ? WHERE name = ?", title, name); });
  }

  setMode(name: string, mode: AgentMode): void {
    this.#use(true, (database) => { this.#run(database, "UPDATE sessions SET mode = ? WHERE name = ?", mode, name); });
  }

  setArchived(name: string, archived: boolean): void {
    this.#use(true, (database) => {
      this.#run(database, "UPDATE sessions SET archived = ? WHERE name = ?", archived ? new Date().toISOString() : null, name);
    });
  }

  applyReceipt(name: string): AgentApplyReceipt | null {
    return this.#use(false, (database) => {
      const row = this.#get(database, "SELECT diff_hash, applied_at, files FROM apply_receipts WHERE session = ?", name);
      if (!row) return null;
      return {
        diffHash: String(row.diff_hash),
        appliedAt: String(row.applied_at),
        files: JSON.parse(String(row.files)) as AgentApplyReceipt["files"],
      };
    });
  }

  recordApplyReceipt(name: string, receipt: AgentApplyReceipt): void {
    this.#use(true, (database) => {
      this.#run(database, `INSERT INTO apply_receipts(session, diff_hash, applied_at, files)
        VALUES (?, ?, ?, ?) ON CONFLICT(session) DO UPDATE SET
          diff_hash = excluded.diff_hash, applied_at = excluded.applied_at, files = excluded.files`,
      name, receipt.diffHash, receipt.appliedAt, JSON.stringify(receipt.files));
    });
  }

  pullRequest(name: string): AgentPullRequestRecord | null {
    return this.#use(false, (database) => {
      const row = this.#get(database, "SELECT * FROM pull_requests WHERE session = ?", name);
      if (!row) return null;
      return {
        approval: String(row.approval),
        diffHash: String(row.diff_hash),
        repository: String(row.repository),
        base: String(row.base),
        head: String(row.head),
        title: String(row.title),
        baseSha: String(row.base_sha),
        baseTree: String(row.base_tree),
        commitSha: row.commit_sha === null ? null : String(row.commit_sha),
        pullId: row.pull_id === null ? null : Number(row.pull_id),
        pullNumber: row.pull_number === null ? null : Number(row.pull_number),
        draft: Boolean(row.draft),
        url: row.url === null ? null : String(row.url),
        approvedAt: String(row.approved_at),
        createdAt: row.created_at === null ? null : String(row.created_at),
      };
    });
  }

  recordPullRequest(name: string, record: AgentPullRequestRecord): void {
    this.#use(true, (database) => {
      this.#run(database, `INSERT INTO pull_requests(
          session, approval, diff_hash, repository, base, head, title, base_sha, base_tree,
          commit_sha, pull_id, pull_number, draft, url, approved_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(session) DO UPDATE SET
          approval = excluded.approval, diff_hash = excluded.diff_hash, repository = excluded.repository,
          base = excluded.base, head = excluded.head, title = excluded.title, base_sha = excluded.base_sha,
          base_tree = excluded.base_tree, commit_sha = excluded.commit_sha, pull_id = excluded.pull_id,
          pull_number = excluded.pull_number, draft = excluded.draft, url = excluded.url,
          approved_at = excluded.approved_at, created_at = excluded.created_at`,
      name, record.approval, record.diffHash, record.repository, record.base, record.head, record.title,
      record.baseSha, record.baseTree, record.commitSha, record.pullId, record.pullNumber,
      record.draft ? 1 : 0, record.url, record.approvedAt, record.createdAt);
    });
  }

  removeSession(name: string): void {
    this.#use(true, (database) => {
      this.#run(database, "DELETE FROM apply_receipts WHERE session = ?", name);
      this.#run(database, "DELETE FROM pull_requests WHERE session = ?", name);
      this.#run(database, "DELETE FROM sessions WHERE name = ?", name);
    });
  }

}

function sessionRecord(row: Row): AgentSessionRecord {
  return {
    name: String(row.name), title: String(row.title), branch: String(row.branch), base: String(row.base),
    worktree: String(row.worktree), provider: row.provider as CodingProvider, model: String(row.model),
    thinking: row.thinking === null ? null : String(row.thinking), mode: row.mode as AgentMode,
    created: String(row.created), archived: row.archived === null ? null : String(row.archived),
    request: row.request === null || row.request === undefined ? null : String(row.request),
    requestDigest: row.request_digest === null || row.request_digest === undefined ? null : String(row.request_digest),
  };
}


/** How loose each command policy is. A stricter policy applies at once; a looser one needs consent. */
const policyLooseness: Record<CommandPolicy, number> = { ask: 0, approved: 1, automatic: 2 };

/**
 * What changed since the project's consent. A new provider, model, or folder
 * list, or a looser command policy, needs consent again; a stricter policy
 * does not.
 */
export function consentChanges(saved: AgentConsent | undefined, requested: AgentConsent): string[] {
  if (!saved) return ["first run"];
  const changes: string[] = [];
  if (saved.provider !== requested.provider) changes.push("provider");
  if (saved.model !== requested.model) changes.push("model");
  if (JSON.stringify([...saved.folders].sort()) !== JSON.stringify([...requested.folders].sort())) changes.push("folders");
  if (policyLooseness[requested.policy] > policyLooseness[saved.policy]) changes.push("command policy");
  return changes;
}
