import { BACKGROUND_CONTEXT, withAbortSignal } from "@earendil-works/chord/context";
import type { ModelThinkingLevel } from "@earendil-works/pi-ai";
import type { Models } from "@earendil-works/pi-ai/models";
import { ROOT_CONVERSATION_ID, watchEvents, type AgentEventStream } from "@earendil-works/pi-durable";
import type { Database, SQLQueryBindings } from "bun:sqlite";
import { createHash, randomBytes } from "node:crypto";
import { realpath } from "node:fs/promises";
import type { AtlasLocation } from "../atlas/store.ts";
import {
  ApprovedPatchError,
  approvedPatchFiles,
  approvedPatchState,
  patchDigest,
  withPreparedPatch,
  type ApprovedPatchFile,
  type PatchFileReceipt,
} from "../approved-patch.ts";
import type { DockerWorkerConfig } from "../docker-worker.ts";
import type { CodingProvider } from "../durable.ts";
import {
  GitHubError,
  githubBranch,
  githubComparison,
  githubCreatePull,
  githubFindPull,
  githubPullBody,
  githubPullDraft,
  githubUrl,
  type GitHubFetch,
} from "../github.ts";
import {
  githubBranchRef,
  githubCreatePatchCommit,
  githubCreatePatchRef,
  githubPreparePatchBranch,
} from "../github-branch.ts";
import {
  evaluateConsent,
  isStricterPolicy,
  normalizeAgentScopes,
  requireCommandPolicy,
  requireDockerForAutomatic,
  type ConsentRecord,
} from "./consent.ts";
import { loadRecordedChecks } from "./policy.ts";
import {
  deleteAgentSession,
  openAgentHandle,
  type AgentSessionInspection,
  type OpenAgentHandle,
} from "./runner.ts";
import {
  AgentApprovalDoc,
  AgentError,
  AgentPlanDoc,
  AgentSessionDoc,
  isAgentMode,
  isApprovalDecisionKind,
  type AgentMode,
  type CommandPolicyMode,
  type WorktreeDiffResult,
} from "./types.ts";
import {
  diffWorktree,
  hasUncommittedChanges,
  sessionTitleFromPrompt,
  validateAgentSessionName,
} from "./worktree.ts";

const backgroundContext = BACKGROUND_CONTEXT;

export interface AgentProjectDescriptor {
  id: string;
  title: string;
  workspace: string;
  scopes: string[];
  provider: CodingProvider;
  model: string;
  thinking: ModelThinkingLevel | null;
  apiKey: string | null;
}

export interface AgentGitHubBinding {
  remote: string;
  repository: string;
  token: string | null;
}

export interface AgentControllerHost {
  readonly db: Database;
  readonly stateDir: string;
  readonly models?: Models;
  readonly dockerWorker?: DockerWorkerConfig;
  readonly githubFetch: GitHubFetch;
  atlasForProject(projectId: string): AtlasLocation;
  audit(projectId: string, kind: string, actor: string, session?: string, requestId?: string): void;
  githubBinding(projectId: string): AgentGitHubBinding | null;
  githubContentsToken(projectId: string): string | null;
  githubPublishToken(projectId: string): string | null;
  verifyGitHubRemote(project: AgentProjectDescriptor, bound: AgentGitHubBinding): Promise<void>;
  verifyBranchConnection(project: AgentProjectDescriptor, bound: AgentGitHubBinding, token: string): Promise<void>;
  canonicalWorkspace(project: AgentProjectDescriptor): Promise<string>;
}

interface AgentSettingsRow {
  project: string;
  command_policy: CommandPolicyMode;
  approved_commands: string;
  consented_provider: string | null;
  consented_model: string | null;
  consented_scopes: string | null;
  consented_policy: CommandPolicyMode | null;
  consented_at: string | null;
  consented_actor: string | null;
}

interface AgentSessionRow {
  project: string;
  session: string;
  title: string;
  worktree_path: string;
  branch: string;
  base_commit: string;
  mode: AgentMode;
  archived: number;
  created: string;
  updated: string;
}

interface AgentAppliedPatchRow {
  project: string;
  session: string;
  preview_id: string;
  diff_hash: string;
  files: string;
  status: "prepared" | "applied";
  applied: string | null;
}

interface AgentPublicationRow {
  project: string;
  session: string;
  kind: "branch" | "pr";
  approval: string;
  repository: string;
  base: string;
  head: string;
  base_sha: string | null;
  base_tree: string | null;
  commit_sha: string | null;
  pull_number: number | null;
  pull_url: string | null;
  published: string | null;
}

interface LiveSlot {
  readonly key: string;
  readonly projectId: string;
  readonly session: string;
  readonly handle: OpenAgentHandle;
  readonly activeRuns: Set<Promise<unknown>>;
  readonly subscribers: Set<() => void>;
  borrows: number;
}

const nowIso = () => new Date().toISOString();
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

function stringField(body: Record<string, unknown>, key: string, maxBytes: number): string {
  const value = body[key];
  if (typeof value !== "string" || !value.trim() || Buffer.byteLength(value, "utf8") > maxBytes) {
    throw new AgentError(`Provide a valid ${key} (up to ${maxBytes} bytes).`, 400);
  }
  return value.trim();
}

function optionalStringField(body: Record<string, unknown>, key: string, maxBytes: number): string | undefined {
  const value = body[key];
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string" || Buffer.byteLength(value, "utf8") > maxBytes) {
    throw new AgentError(`Provide a valid ${key} (up to ${maxBytes} bytes).`, 400);
  }
  return value.trim();
}

function generateSessionName(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, 32)
    .replace(/-+$/gu, "") || "session";
  return `${slug}-${randomBytes(4).toString("hex")}`;
}

export function initAgentTables(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS project_agent_settings(
      project TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
      command_policy TEXT NOT NULL DEFAULT 'ask' CHECK(command_policy IN ('ask','allow_approved','automatic')),
      approved_commands TEXT NOT NULL DEFAULT '[]',
      consented_provider TEXT,
      consented_model TEXT,
      consented_scopes TEXT,
      consented_policy TEXT CHECK(consented_policy IS NULL OR consented_policy IN ('ask','allow_approved','automatic')),
      consented_at TEXT,
      consented_actor TEXT
    );
    CREATE TABLE IF NOT EXISTS agent_sessions(
      project TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      session TEXT NOT NULL,
      title TEXT NOT NULL,
      worktree_path TEXT NOT NULL,
      branch TEXT NOT NULL,
      base_commit TEXT NOT NULL,
      mode TEXT NOT NULL CHECK(mode IN ('agent','plan','ask')),
      archived INTEGER NOT NULL DEFAULT 0,
      created TEXT NOT NULL,
      updated TEXT NOT NULL,
      PRIMARY KEY(project, session)
    );
    CREATE INDEX IF NOT EXISTS agent_sessions_project_updated ON agent_sessions(project, updated DESC);
    CREATE TABLE IF NOT EXISTS agent_applied_patches(
      project TEXT NOT NULL,
      session TEXT NOT NULL,
      preview_id TEXT NOT NULL,
      diff_hash TEXT NOT NULL,
      files TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('prepared','applied')),
      applied TEXT,
      PRIMARY KEY(project, session),
      FOREIGN KEY(project, session) REFERENCES agent_sessions(project, session) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS agent_github_publications(
      project TEXT NOT NULL,
      session TEXT NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN ('branch','pr')),
      approval TEXT NOT NULL,
      repository TEXT NOT NULL,
      base TEXT NOT NULL,
      head TEXT NOT NULL,
      base_sha TEXT,
      base_tree TEXT,
      commit_sha TEXT,
      pull_number INTEGER,
      pull_url TEXT,
      published TEXT,
      PRIMARY KEY(project, session, kind),
      FOREIGN KEY(project, session) REFERENCES agent_sessions(project, session) ON DELETE CASCADE
    );
  `);
}

export class AgentController {
  readonly #host: AgentControllerHost;
  readonly #slots = new Map<string, LiveSlot>();
  readonly #gates = new Map<string, Promise<void>>();
  #closing = false;

  constructor(host: AgentControllerHost) {
    this.#host = host;
    initAgentTables(host.db);
  }

  #get<T>(sql: string, ...bindings: SQLQueryBindings[]): T | null {
    using stmt = this.#host.db.prepare<T, SQLQueryBindings[]>(sql);
    return stmt.get(...bindings);
  }

  #all<T>(sql: string, ...bindings: SQLQueryBindings[]): T[] {
    using stmt = this.#host.db.prepare<T, SQLQueryBindings[]>(sql);
    return stmt.all(...bindings);
  }

  #write(sql: string, ...bindings: SQLQueryBindings[]): void {
    using stmt = this.#host.db.prepare(sql);
    stmt.run(...bindings);
  }

  #slotKey(projectId: string, session: string): string {
    return `${projectId}\0${session}`;
  }

  async #withGate<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.#gates.get(key) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => gate);
    this.#gates.set(key, tail);
    await previous;
    try {
      return await fn();
    } finally {
      release();
      if (this.#gates.get(key) === tail) this.#gates.delete(key);
    }
  }

  #settingsRow(projectId: string): AgentSettingsRow {
    const existing = this.#get<AgentSettingsRow>("SELECT * FROM project_agent_settings WHERE project = ?", projectId);
    if (existing) return existing;
    return {
      project: projectId,
      command_policy: "ask",
      approved_commands: "[]",
      consented_provider: null,
      consented_model: null,
      consented_scopes: null,
      consented_policy: null,
      consented_at: null,
      consented_actor: null,
    };
  }

  #approvedCommandsList(projectId: string): string[] {
    try {
      const parsed = JSON.parse(this.#settingsRow(projectId).approved_commands) as unknown;
      return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string" && item.length > 0) : [];
    } catch {
      return [];
    }
  }

  #saveAlwaysAllowCommand(projectId: string, command: string): void {
    if (!command) return;
    const row = this.#settingsRow(projectId);
    const list = new Set(this.#approvedCommandsList(projectId));
    list.add(command);
    const serialized = JSON.stringify([...list].sort());
    this.#write(
      `INSERT INTO project_agent_settings(
        project, command_policy, approved_commands,
        consented_provider, consented_model, consented_scopes, consented_policy, consented_at, consented_actor
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(project) DO UPDATE SET approved_commands = excluded.approved_commands`,
      projectId,
      row.command_policy,
      serialized,
      row.consented_provider,
      row.consented_model,
      row.consented_scopes,
      row.consented_policy,
      row.consented_at,
      row.consented_actor,
    );
  }

  #savedConsent(row: AgentSettingsRow): ConsentRecord | null {
    if (!row.consented_at || !row.consented_provider || !row.consented_model || !row.consented_scopes || !row.consented_policy) {
      return null;
    }
    try {
      const scopes = JSON.parse(row.consented_scopes) as string[];
      return {
        provider: row.consented_provider,
        model: row.consented_model,
        scopes,
        commandPolicy: row.consented_policy,
        consentedAt: row.consented_at,
        actor: row.consented_actor ?? "owner",
      };
    } catch {
      return null;
    }
  }

  #consentSnapshot(project: AgentProjectDescriptor, row: AgentSettingsRow) {
    return {
      provider: project.provider,
      model: project.model,
      scopes: normalizeAgentScopes(project.scopes),
      commandPolicy: row.command_policy,
    };
  }

  #requireConsented(project: AgentProjectDescriptor): AgentSettingsRow {
    const row = this.#settingsRow(project.id);
    requireDockerForAutomatic(row.command_policy, this.#host.dockerWorker);
    const check = evaluateConsent(this.#consentSnapshot(project, row), this.#savedConsent(row));
    if (check.required) {
      throw new AgentError(
        `Project consent is required before running the coding agent (${check.reasons.join(", ")}).`,
        409,
        "CONSENT_REQUIRED",
      );
    }
    return row;
  }

  #readSessionRow(projectId: string, session: string): AgentSessionRow {
    validateAgentSessionName(session);
    const row = this.#get<AgentSessionRow>("SELECT * FROM agent_sessions WHERE project = ? AND session = ?", projectId, session);
    if (!row) throw new AgentError(`Coding agent session ${session} not found.`, 404, "SESSION_MISSING");
    return row;
  }

  async #openSlot(
    project: AgentProjectDescriptor,
    session: string,
    options: { create: boolean; mode?: AgentMode; title?: string; policy?: CommandPolicyMode },
  ): Promise<LiveSlot> {
    if (this.#closing) throw new AgentError("The coding server is shutting down.", 409);
    const key = this.#slotKey(project.id, session);
    return this.#withGate(key, async () => {
      const existing = this.#slots.get(key);
      if (existing) {
        existing.borrows++;
        return existing;
      }
      const workspace = await this.#host.canonicalWorkspace(project);
      const settings = this.#settingsRow(project.id);
      const policy = options.policy ?? settings.command_policy;
      const handle = await openAgentHandle(
        {
          workspace,
          projectKey: `project-${project.id}`,
          session,
          provider: project.provider,
          model: project.model,
          thinkingLevel: project.thinking ?? undefined,
          mode: options.mode ?? "agent",
          scopes: normalizeAgentScopes(project.scopes),
          commandPolicy: policy,
          title: options.title,
        },
        {
          stateDir: this.#host.stateDir,
          models: this.#host.models,
          atlas: this.#host.atlasForProject(project.id),
          apiKey: project.apiKey ?? undefined,
          allowEnvKey: true,
          dockerWorker: this.#host.dockerWorker,
          approvedCommands: () => new Set(this.#approvedCommandsList(project.id)),
          onAlwaysAllow: (command) => {
            this.#saveAlwaysAllowCommand(project.id, command);
          },
        },
        options.create,
      );
      const slot: LiveSlot = {
        key,
        projectId: project.id,
        session,
        handle,
        activeRuns: new Set(),
        subscribers: new Set(),
        borrows: 1,
      };
      this.#slots.set(key, slot);
      return slot;
    });
  }

  async #releaseBorrow(slot: LiveSlot): Promise<void> {
    slot.borrows = Math.max(0, slot.borrows - 1);
    await this.#maybeReleaseSlot(slot);
  }

  async #maybeReleaseSlot(slot: LiveSlot): Promise<void> {
    await this.#withGate(slot.key, async () => {
      if (this.#slots.get(slot.key) !== slot) return;
      if (slot.borrows > 0 || slot.activeRuns.size > 0 || slot.subscribers.size > 0) return;
      this.#slots.delete(slot.key);
      await slot.handle.close().catch(() => {});
    });
  }

  async #forceCloseSlot(projectId: string, session: string): Promise<void> {
    const key = this.#slotKey(projectId, session);
    await this.#withGate(key, async () => {
      const slot = this.#slots.get(key);
      if (!slot) return;
      for (const closeSub of [...slot.subscribers]) {
        try { closeSub(); } catch { /* ignore */ }
      }
      slot.subscribers.clear();
      await slot.handle.abort().catch(() => {});
      await Promise.allSettled([...slot.activeRuns]);
      this.#slots.delete(key);
      await slot.handle.close().catch(() => {});
    });
  }

  #trackRun(slot: LiveSlot, promise: Promise<unknown>): void {
    const tracked = promise.catch(() => {}).finally(() => {
      slot.activeRuns.delete(tracked);
      if (this.#slots.get(slot.key) === slot) {
        this.#write("UPDATE agent_sessions SET updated = ? WHERE project = ? AND session = ?", nowIso(), slot.projectId, slot.session);
      }
      void this.#maybeReleaseSlot(slot);
    });
    slot.activeRuns.add(tracked);
  }

  async getConsent(project: AgentProjectDescriptor) {
    const row = this.#settingsRow(project.id);
    const workspace = await this.#host.canonicalWorkspace(project).catch(() => project.workspace);
    const current = this.#consentSnapshot(project, row);
    const saved = this.#savedConsent(row);
    const check = evaluateConsent(current, saved);
    const [recordedChecks, dirty] = await Promise.all([
      loadRecordedChecks(workspace, current.scopes, this.#host.atlasForProject(project.id)).catch(() => []),
      hasUncommittedChanges(workspace).catch(() => ({ dirty: false, files: [] })),
    ]);
    return {
      commandPolicy: row.command_policy,
      approvedCommands: this.#approvedCommandsList(project.id),
      consent: saved,
      consentCheck: check,
      dockerAvailable: Boolean(this.#host.dockerWorker),
      recordedChecks,
      dirtyCheckout: dirty.dirty,
      dirtyFiles: dirty.files,
    };
  }

  async updateConsent(
    project: AgentProjectDescriptor,
    body: Record<string, unknown>,
    actor: string,
    canWrite: () => boolean,
  ) {
    if (!canWrite()) throw new AgentError("Open a writable brain to update agent consent settings.", 403);
    const currentRow = this.#settingsRow(project.id);
    const nextPolicy = body.commandPolicy !== undefined
      ? requireCommandPolicy(body.commandPolicy)
      : currentRow.command_policy;
    requireDockerForAutomatic(nextPolicy, this.#host.dockerWorker);

    let nextApproved = this.#approvedCommandsList(project.id);
    if (body.approvedCommands !== undefined) {
      if (!Array.isArray(body.approvedCommands) || body.approvedCommands.length > 200
        || body.approvedCommands.some((item) => typeof item !== "string" || !item.trim() || Buffer.byteLength(item, "utf8") > 2048)) {
        throw new AgentError("Provide up to 200 valid approved command strings.", 400);
      }
      nextApproved = [...new Set(body.approvedCommands.map((item: string) => item))];
    }

    const scopes = normalizeAgentScopes(project.scopes);
    const saved = this.#savedConsent(currentRow);
    let consentedProvider = currentRow.consented_provider;
    let consentedModel = currentRow.consented_model;
    let consentedScopes = currentRow.consented_scopes;
    let consentedPolicy = currentRow.consented_policy;
    let consentedAt = currentRow.consented_at;
    let consentedActor = currentRow.consented_actor;

    if (body.consented === true) {
      consentedProvider = project.provider;
      consentedModel = project.model;
      consentedScopes = JSON.stringify(scopes);
      consentedPolicy = nextPolicy;
      consentedAt = nowIso();
      consentedActor = actor;
    } else if (saved && isStricterPolicy(nextPolicy, saved.commandPolicy)) {
      consentedPolicy = nextPolicy;
    }

    this.#write(
      `INSERT INTO project_agent_settings(
        project, command_policy, approved_commands,
        consented_provider, consented_model, consented_scopes, consented_policy, consented_at, consented_actor
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(project) DO UPDATE SET
        command_policy = excluded.command_policy,
        approved_commands = excluded.approved_commands,
        consented_provider = excluded.consented_provider,
        consented_model = excluded.consented_model,
        consented_scopes = excluded.consented_scopes,
        consented_policy = excluded.consented_policy,
        consented_at = excluded.consented_at,
        consented_actor = excluded.consented_actor`,
      project.id,
      nextPolicy,
      JSON.stringify(nextApproved.sort()),
      consentedProvider,
      consentedModel,
      consentedScopes,
      consentedPolicy,
      consentedAt,
      consentedActor,
    );

    for (const slot of this.#slots.values()) {
      if (slot.projectId === project.id) {
        await slot.handle.setPolicy(nextPolicy).catch(() => {});
      }
    }

    this.#host.audit(project.id, body.consented === true ? "agent_consented" : "agent_policy_updated", actor);
    return this.getConsent(project);
  }

  async listSessions(project: AgentProjectDescriptor, includeArchived = false) {
    const rows = includeArchived
      ? this.#all<AgentSessionRow>("SELECT * FROM agent_sessions WHERE project = ? ORDER BY updated DESC LIMIT 200", project.id)
      : this.#all<AgentSessionRow>("SELECT * FROM agent_sessions WHERE project = ? AND archived = 0 ORDER BY updated DESC LIMIT 200", project.id);
    return rows.map((row) => ({
      session: row.session,
      title: row.title,
      worktreePath: row.worktree_path,
      branch: row.branch,
      baseCommit: row.base_commit,
      mode: row.mode,
      archived: Boolean(row.archived),
      created: row.created,
      updated: row.updated,
      active: this.#slots.has(this.#slotKey(project.id, row.session)),
    }));
  }

  async startSession(
    project: AgentProjectDescriptor,
    body: Record<string, unknown>,
    actor: string,
    canWrite: () => boolean,
  ) {
    if (!canWrite()) throw new AgentError("Open a writable brain to start a coding agent session.", 403);
    const settings = this.#requireConsented(project);
    const prompt = stringField(body, "prompt", 32 * 1024);
    const mode: AgentMode = body.mode === undefined ? "agent" : isAgentMode(body.mode)
      ? body.mode
      : (() => { throw new AgentError("Choose agent, plan, or ask mode.", 400); })();
    const title = optionalStringField(body, "title", 80) ?? sessionTitleFromPrompt(prompt);
    const session = optionalStringField(body, "session", 64)
      ? validateAgentSessionName(body.session as string)
      : generateSessionName(title);
    const requestId = optionalStringField(body, "requestId", 128) ?? `req-${randomBytes(6).toString("hex")}`;

    if (this.#get("SELECT 1 FROM agent_sessions WHERE project = ? AND session = ?", project.id, session)) {
      throw new AgentError(`Coding agent session ${session} already exists. Use message to continue it.`, 409, "SESSION_EXISTS");
    }

    const slot = await this.#openSlot(project, session, {
      create: true,
      mode,
      title,
      policy: settings.command_policy,
    });

    const timestamp = nowIso();
    this.#write(
      `INSERT INTO agent_sessions(project, session, title, worktree_path, branch, base_commit, mode, archived, created, updated)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      project.id,
      session,
      title,
      slot.handle.worktreePath,
      slot.handle.branch,
      slot.handle.baseCommit,
      mode,
      timestamp,
      timestamp,
    );
    this.#host.audit(project.id, "agent_session_started", actor, session, requestId);

    try {
      const submitted = await slot.handle.submitMessage({ requestId, prompt, whenBusy: "reject" });
      const waitPromise = submitted.wait();
      this.#trackRun(slot, waitPromise);
      if (body.wait === true) {
        await waitPromise;
      }
      const inspection = await slot.handle.inspect();
      return {
        session,
        requestId,
        title,
        branch: slot.handle.branch,
        baseCommit: slot.handle.baseCommit,
        worktreePath: slot.handle.worktreePath,
        mode,
        status: inspection.status,
        dirtyCheckout: inspection.dirtyCheckout,
      };
    } finally {
      await this.#releaseBorrow(slot);
    }
  }

  async sendMessage(
    project: AgentProjectDescriptor,
    body: Record<string, unknown>,
    actor: string,
    canWrite: () => boolean,
  ) {
    if (!canWrite()) throw new AgentError("Open a writable brain to message a coding agent session.", 403);
    const settings = this.#requireConsented(project);
    const session = validateAgentSessionName(stringField(body, "session", 64));
    this.#readSessionRow(project.id, session);
    const slot = await this.#openSlot(project, session, { create: false, policy: settings.command_policy });
    try {
    const action = optionalStringField(body, "action", 32) ?? "message";

    if (body.mode !== undefined) {
      if (!isAgentMode(body.mode)) throw new AgentError("Choose agent, plan, or ask mode.", 400);
      await slot.handle.setMode(body.mode);
      this.#write("UPDATE agent_sessions SET mode = ?, updated = ? WHERE project = ? AND session = ?", body.mode, nowIso(), project.id, session);
    }

    if (action === "approve_plan" || action === "reject_plan") {
      const requestId = optionalStringField(body, "requestId", 128) ?? `plan-${randomBytes(6).toString("hex")}`;
      const note = optionalStringField(body, "note", 4096);
      const decided = await slot.handle.decidePlan(action === "approve_plan" ? "approve" : "reject", note, requestId);
      if (decided.switchedToAgent) {
        this.#write("UPDATE agent_sessions SET mode = 'agent', updated = ? WHERE project = ? AND session = ?", nowIso(), project.id, session);
      }
      const resumePromise = slot.handle.resumePending(requestId);
      this.#trackRun(slot, resumePromise);
      if (body.wait === true) await resumePromise;
      this.#host.audit(project.id, action === "approve_plan" ? "agent_plan_approved" : "agent_plan_rejected", actor, session, requestId);
      const inspection = await slot.handle.inspect();
      return { session, requestId, plan: decided.plan, mode: inspection.mode, status: inspection.status };
    }

    if (action === "resume") {
      const requestId = optionalStringField(body, "requestId", 128);
      const resumePromise = slot.handle.resumePending(requestId);
      this.#trackRun(slot, resumePromise);
      if (body.wait === true) await resumePromise;
      this.#host.audit(project.id, "agent_session_resumed", actor, session, requestId);
      return await slot.handle.inspect();
    }

    const prompt = stringField(body, "prompt", 32 * 1024);
    const requestId = optionalStringField(body, "requestId", 128) ?? `req-${randomBytes(6).toString("hex")}`;
    const whenBusy = body.whenBusy === "followUp" || body.whenBusy === "reject" || body.whenBusy === "steer"
      ? body.whenBusy
      : "steer";

    const submitted = await slot.handle.submitMessage({ requestId, prompt, whenBusy });
    const waitPromise = submitted.wait();
    this.#trackRun(slot, waitPromise);
    if (body.wait === true) await waitPromise;
    this.#write("UPDATE agent_sessions SET updated = ? WHERE project = ? AND session = ?", nowIso(), project.id, session);
    this.#host.audit(project.id, "agent_message_sent", actor, session, requestId);
    const inspection = await slot.handle.inspect();
    return { session, requestId, status: inspection.status, mode: inspection.mode };
    } finally {
      await this.#releaseBorrow(slot);
    }
  }

  async submitApproval(
    project: AgentProjectDescriptor,
    body: Record<string, unknown>,
    actor: string,
    canWrite: () => boolean,
  ) {
    if (!canWrite()) throw new AgentError("Open a writable brain to approve or deny commands.", 403);
    const session = validateAgentSessionName(stringField(body, "session", 64));
    this.#readSessionRow(project.id, session);
    const toolCallId = stringField(body, "toolCallId", 256);
    if (!isApprovalDecisionKind(body.decision)) {
      throw new AgentError("Choose allow_once, allow_always, or deny.", 400);
    }
    const decision = body.decision;
    const note = optionalStringField(body, "note", 2048);

    const settings = this.#settingsRow(project.id);
    const slot = await this.#openSlot(project, session, { create: false, policy: settings.command_policy });
    try {
    const pending = await slot.handle.decideApproval(toolCallId, decision, note);
    if (decision === "allow_always" && pending?.command) {
      this.#saveAlwaysAllowCommand(project.id, pending.command);
    }
    if (slot.activeRuns.size === 0) {
      const resumePromise = slot.handle.resumePending();
      this.#trackRun(slot, resumePromise);
    }
    this.#host.audit(
      project.id,
      decision === "deny" ? "agent_command_denied" : "agent_command_approved",
      actor,
      session,
      toolCallId,
    );
    const inspection = await slot.handle.inspect();
    return {
      session,
      toolCallId,
      decision,
      status: inspection.status,
      pendingApprovals: inspection.pendingApprovals,
      approvedCommands: this.#approvedCommandsList(project.id),
    };
    } finally {
      await this.#releaseBorrow(slot);
    }
  }

  async abortSession(project: AgentProjectDescriptor, body: Record<string, unknown>, actor: string) {
    const session = validateAgentSessionName(stringField(body, "session", 64));
    this.#readSessionRow(project.id, session);
    const key = this.#slotKey(project.id, session);
    const slot = this.#slots.get(key);
    if (slot) {
      slot.borrows++;
      try {
        await slot.handle.abort();
        this.#host.audit(project.id, "agent_run_aborted", actor, session);
        return await slot.handle.inspect();
      } finally {
        await this.#releaseBorrow(slot);
      }
    }
    return this.getStatus(project, session);
  }

  async getStatus(project: AgentProjectDescriptor, session: string): Promise<AgentSessionInspection & {
    appliedPatch: { previewId: string; files: PatchFileReceipt[]; applied: string | null } | null;
    publications: { branch: AgentPublicationRow | null; pr: AgentPublicationRow | null };
  }> {
    this.#readSessionRow(project.id, session);
    const settings = this.#settingsRow(project.id);
    const slot = await this.#openSlot(project, session, { create: false, policy: settings.command_policy });
    try {
      const inspection = await slot.handle.inspect();
      const patch = this.#get<AgentAppliedPatchRow>(
        "SELECT * FROM agent_applied_patches WHERE project = ? AND session = ?",
        project.id,
        session,
      );
      const branchPub = this.#get<AgentPublicationRow>(
        "SELECT * FROM agent_github_publications WHERE project = ? AND session = ? AND kind = 'branch'",
        project.id,
        session,
      );
      const prPub = this.#get<AgentPublicationRow>(
        "SELECT * FROM agent_github_publications WHERE project = ? AND session = ? AND kind = 'pr'",
        project.id,
        session,
      );
      return {
        ...inspection,
        appliedPatch: patch
          ? { previewId: patch.preview_id, files: JSON.parse(patch.files) as PatchFileReceipt[], applied: patch.applied }
          : null,
        publications: { branch: branchPub, pr: prPub },
      };
    } finally {
      await this.#releaseBorrow(slot);
    }
  }

  async getDiff(project: AgentProjectDescriptor, session: string): Promise<WorktreeDiffResult> {
    const row = this.#readSessionRow(project.id, session);
    return diffWorktree(row.worktree_path, row.base_commit, row.branch, normalizeAgentScopes(project.scopes));
  }

  async discardChanges(
    project: AgentProjectDescriptor,
    body: Record<string, unknown>,
    actor: string,
    canWrite: () => boolean,
  ): Promise<WorktreeDiffResult> {
    if (!canWrite()) throw new AgentError("Open a writable brain to discard worktree changes.", 403);
    const session = validateAgentSessionName(stringField(body, "session", 64));
    this.#readSessionRow(project.id, session);
    const filePath = optionalStringField(body, "path", 1024);
    const settings = this.#settingsRow(project.id);
    const slot = await this.#openSlot(project, session, { create: false, policy: settings.command_policy });
    try {
      const updated = await slot.handle.discard(filePath);
      this.#write("DELETE FROM agent_applied_patches WHERE project = ? AND session = ? AND status = 'prepared'", project.id, session);
      this.#write("UPDATE agent_sessions SET updated = ? WHERE project = ? AND session = ?", nowIso(), project.id, session);
      this.#host.audit(project.id, "agent_changes_discarded", actor, session);
      return updated;
    } finally {
      await this.#releaseBorrow(slot);
    }
  }

  async applyChanges(
    project: AgentProjectDescriptor,
    body: Record<string, unknown>,
    actor: string,
    canWrite: () => boolean,
  ) {
    if (!canWrite()) throw new AgentError("Open a writable brain to apply agent changes.", 403);
    const session = validateAgentSessionName(stringField(body, "session", 64));
    const row = this.#readSessionRow(project.id, session);
    const active = this.#slots.get(this.#slotKey(project.id, session));
    if (active && active.activeRuns.size > 0) {
      throw new AgentError("Wait for the active coding agent run to stop before applying changes.", 409, "SESSION_BUSY");
    }

    const apply = body.approved === true;
    const approval = apply ? stringField(body, "previewId", 64) : undefined;
    const scopes = normalizeAgentScopes(project.scopes);
    const worktreeDiff = await diffWorktree(row.worktree_path, row.base_commit, row.branch, scopes);
    if (!worktreeDiff.hasChanges || !worktreeDiff.diff) {
      throw new AgentError("There are no unapplied changes in this session's isolated copy.", 409, "NO_CHANGES");
    }
    const diff = worktreeDiff.diff;
    const diffHash = patchDigest(diff);
    const workspace = await this.#host.canonicalWorkspace(project);

    const prior = this.#get<AgentAppliedPatchRow>(
      "SELECT * FROM agent_applied_patches WHERE project = ? AND session = ?",
      project.id,
      session,
    );
    if (prior?.status === "applied" && prior.diff_hash === diffHash && (approval === undefined || prior.preview_id === approval)) {
      return {
        previewId: prior.preview_id,
        files: JSON.parse(prior.files) as PatchFileReceipt[],
        applied: prior.applied,
        reused: true,
      };
    }

    try {
      if (prior && prior.diff_hash === diffHash) {
        const files = JSON.parse(prior.files) as PatchFileReceipt[];
        const state = await approvedPatchState(workspace, scopes, files);
        if (state === "after" && apply && prior.preview_id === approval) {
          const appliedAt = nowIso();
          this.#write(
            "UPDATE agent_applied_patches SET status = 'applied', applied = ? WHERE project = ? AND session = ?",
            appliedAt,
            project.id,
            session,
          );
          this.#host.audit(project.id, "agent_patch_applied", actor, session);
          return { previewId: prior.preview_id, files, applied: appliedAt, reused: true };
        }
      }

      return await withPreparedPatch(workspace, scopes, diff, async (prepared) => {
        const files = prepared.files;
        const previewId = sha256(JSON.stringify([1, project.id, session, row.base_commit, diffHash, files]));
        if (!apply) {
          return { previewId, files, diff, applied: null, reused: false };
        }
        if (previewId !== approval) {
          throw new AgentError("The diff or checkout changed. Preview the changes again before applying.", 409, "PREVIEW_STALE");
        }
        if (!canWrite()) throw new AgentError("Open a writable brain to apply agent changes.", 403);
        this.#host.db.transaction(() => {
          this.#write(
            `INSERT INTO agent_applied_patches(project, session, preview_id, diff_hash, files, status, applied)
             VALUES (?, ?, ?, ?, ?, 'prepared', NULL)
             ON CONFLICT(project, session) DO UPDATE SET
               preview_id = excluded.preview_id, diff_hash = excluded.diff_hash, files = excluded.files, status = 'prepared', applied = NULL`,
            project.id,
            session,
            previewId,
            diffHash,
            JSON.stringify(files),
          );
          this.#host.audit(project.id, "agent_patch_approved", actor, session);
        })();
        await prepared.apply();
        const appliedAt = nowIso();
        this.#host.db.transaction(() => {
          this.#write(
            "UPDATE agent_applied_patches SET status = 'applied', applied = ? WHERE project = ? AND session = ?",
            appliedAt,
            project.id,
            session,
          );
          this.#write("UPDATE agent_sessions SET updated = ? WHERE project = ? AND session = ?", appliedAt, project.id, session);
          this.#host.audit(project.id, "agent_patch_applied", actor, session);
        })();
        return { previewId, files, applied: appliedAt, reused: false };
      });
    } catch (error) {
      if (error instanceof ApprovedPatchError) throw new AgentError(error.message, 409, "PATCH_FAILED");
      throw error;
    }
  }

  async publishChanges(
    project: AgentProjectDescriptor,
    body: Record<string, unknown>,
    actor: string,
    canWrite: () => boolean,
  ) {
    if (!canWrite()) throw new AgentError("Open a writable brain to publish to GitHub.", 403);
    const session = validateAgentSessionName(stringField(body, "session", 64));
    const row = this.#readSessionRow(project.id, session);
    const bound = this.#host.githubBinding(project.id);
    if (!bound) throw new AgentError("Connect a GitHub repository in project settings before publishing.", 409, "GITHUB_UNCONNECTED");

    const step = stringField(body, "step", 32);
    const transport = this.#host.githubFetch;
    const scopes = normalizeAgentScopes(project.scopes);

    try {
      if (step === "branch-preview" || step === "branch-publish") {
        const token = this.#host.githubContentsToken(project.id);
        if (!token) throw new AgentError("Set a separate GitHub branch publishing token first.", 409, "GITHUB_TOKEN_MISSING");
        const base = githubBranch(body.base);
        const head = githubBranch(body.head ?? row.branch);
        if (base === head) throw new AgentError("Choose a new branch name different from the base branch.", 400);
        const message = stringField(body, "message", 512);
        if (/[\x00-\x1f\x7f]/u.test(message)) throw new AgentError("Enter a single-line commit message.", 400);

        const applied = this.#get<AgentAppliedPatchRow>(
          "SELECT * FROM agent_applied_patches WHERE project = ? AND session = ? AND status = 'applied'",
          project.id,
          session,
        );
        const workspace = await this.#host.canonicalWorkspace(project);
        let files: ApprovedPatchFile[];
        if (applied) {
          files = await approvedPatchFiles(workspace, scopes, JSON.parse(applied.files) as PatchFileReceipt[]);
        } else {
          const worktreeDiff = await diffWorktree(row.worktree_path, row.base_commit, row.branch, scopes);
          if (!worktreeDiff.hasChanges || !worktreeDiff.diff) {
            throw new AgentError("There are no changes to publish from this session.", 409, "NO_CHANGES");
          }
          const canonicalWorktree = await realpath(row.worktree_path);
          files = await withPreparedPatch(workspace, scopes, worktreeDiff.diff, async (prepared) => {
            return approvedPatchFiles(canonicalWorktree, scopes, prepared.files);
          });
        }

        const { baseSha, baseTree } = await githubPreparePatchBranch(bound.repository, base, files, token, transport);
        const fileReceipts = files.map(({ bytes: _bytes, ...rest }) => rest);
        const approval = sha256(JSON.stringify([1, project.id, bound.repository, session, base, head, message, baseSha, baseTree, fileReceipts]));
        const existingRef = await githubBranchRef(bound.repository, head, token, transport);
        if (existingRef) {
          throw new AgentError(`GitHub branch ${head} already exists. Choose a new branch name.`, 409, "BRANCH_EXISTS");
        }
        if (step === "branch-preview") {
          return {
            approval,
            repository: bound.repository,
            base,
            head,
            baseSha,
            message,
            files: files.map(({ bytes, ...meta }) => ({
              ...meta,
              content: new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes),
            })),
          };
        }
        if (body.approved !== true || body.approval !== approval) {
          throw new AgentError("Review the exact branch preview and confirm publication again.", 409, "APPROVAL_MISMATCH");
        }
        await this.#host.verifyBranchConnection(project, bound, token);
        const commitSha = await githubCreatePatchCommit(bound.repository, { baseSha, baseTree, message, files }, token, transport);
        await githubCreatePatchRef(bound.repository, head, commitSha, token, transport);
        const publishedAt = nowIso();
        this.#write(
          `INSERT INTO agent_github_publications(project, session, kind, approval, repository, base, head, base_sha, base_tree, commit_sha, pull_number, pull_url, published)
           VALUES (?, ?, 'branch', ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?)
           ON CONFLICT(project, session, kind) DO UPDATE SET
             approval = excluded.approval, repository = excluded.repository, base = excluded.base, head = excluded.head,
             base_sha = excluded.base_sha, base_tree = excluded.base_tree, commit_sha = excluded.commit_sha, published = excluded.published`,
          project.id,
          session,
          approval,
          bound.repository,
          base,
          head,
          baseSha,
          baseTree,
          commitSha,
          publishedAt,
        );
        this.#host.audit(project.id, "agent_branch_published", actor, session);
        return { approval, repository: bound.repository, base, head, baseSha, commitSha, published: publishedAt };
      }

      if (step === "pr-preview" || step === "pr-publish") {
        const token = this.#host.githubPublishToken(project.id);
        if (!token) throw new AgentError("Set a separate GitHub pull request publishing token first.", 409, "GITHUB_TOKEN_MISSING");
        const draft = githubPullDraft({ ...body, head: body.head ?? row.branch });
        const approval = sha256(JSON.stringify([1, project.id, bound.repository, session, row.base_commit, draft]));
        const approvedDraft = { ...draft, body: githubPullBody(draft.body, approval) };
        if (step === "pr-preview") {
          return {
            approval,
            repository: bound.repository,
            ...approvedDraft,
            comparison: githubComparison(bound.repository, draft.base, draft.head),
          };
        }
        if (body.approved !== true || body.approval !== approval) {
          throw new AgentError("Review the exact pull request preview and confirm publication again.", 409, "APPROVAL_MISMATCH");
        }
        const found = await githubFindPull(bound.repository, draft.base, draft.head, approval, token, transport);
        if (found.existing && !found.pull) {
          throw new AgentError("An open pull request already uses those branches. Review it on GitHub.", 409, "PR_EXISTS");
        }
        await this.#host.verifyGitHubRemote(project, bound);
        const pull = found.pull ?? await githubCreatePull(bound.repository, approvedDraft, token, transport);
        const pullUrl = `${githubUrl(bound.repository)}/pull/${pull.number}`;
        const publishedAt = nowIso();
        this.#write(
          `INSERT INTO agent_github_publications(project, session, kind, approval, repository, base, head, base_sha, base_tree, commit_sha, pull_number, pull_url, published)
           VALUES (?, ?, 'pr', ?, ?, ?, ?, NULL, NULL, NULL, ?, ?, ?)
           ON CONFLICT(project, session, kind) DO UPDATE SET
             approval = excluded.approval, pull_number = excluded.pull_number, pull_url = excluded.pull_url, published = excluded.published`,
          project.id,
          session,
          approval,
          bound.repository,
          draft.base,
          draft.head,
          pull.number,
          pullUrl,
          publishedAt,
        );
        this.#host.audit(project.id, "agent_pr_published", actor, session);
        return {
          approval,
          repository: bound.repository,
          base: draft.base,
          head: draft.head,
          pullNumber: pull.number,
          pullUrl,
          published: publishedAt,
        };
      }

      throw new AgentError("Choose publish step: branch-preview, branch-publish, pr-preview, or pr-publish.", 400);
    } catch (error) {
      if (error instanceof ApprovedPatchError) throw new AgentError(error.message, 409, "PATCH_FAILED");
      if (error instanceof GitHubError) throw new AgentError(error.message, error.status, "GITHUB_FAILED");
      throw error;
    }
  }

  async manageSession(
    project: AgentProjectDescriptor,
    body: Record<string, unknown>,
    actor: string,
    canWrite: () => boolean,
  ) {
    if (!canWrite()) throw new AgentError("Open a writable brain to modify a coding agent session.", 403);
    const session = validateAgentSessionName(stringField(body, "session", 64));
    const row = this.#readSessionRow(project.id, session);
    const action = stringField(body, "action", 32);

    if (action === "rename") {
      const title = stringField(body, "title", 80);
      const live = this.#slots.get(this.#slotKey(project.id, session));
      if (live) await live.handle.setTitle(title);
      this.#write("UPDATE agent_sessions SET title = ?, updated = ? WHERE project = ? AND session = ?", title, nowIso(), project.id, session);
      this.#host.audit(project.id, "agent_session_renamed", actor, session);
      return { session, title };
    }

    if (action === "archive" || action === "unarchive") {
      const archived = action === "archive";
      const live = this.#slots.get(this.#slotKey(project.id, session));
      if (live) await live.handle.setArchived(archived);
      this.#write("UPDATE agent_sessions SET archived = ?, updated = ? WHERE project = ? AND session = ?", archived ? 1 : 0, nowIso(), project.id, session);
      this.#host.audit(project.id, archived ? "agent_session_archived" : "agent_session_unarchived", actor, session);
      return { session, archived };
    }

    if (action === "delete") {
      if (body.confirm !== true) {
        throw new AgentError("Confirm deletion before removing the session transcript, isolated worktree, and branch.", 400);
      }
      await this.#forceCloseSlot(project.id, session);
      const workspace = await this.#host.canonicalWorkspace(project).catch(() => project.workspace);
      await deleteAgentSession({
        workspace,
        projectKey: `project-${project.id}`,
        session,
        stateDir: this.#host.stateDir,
        worktreePath: row.worktree_path,
        branch: row.branch,
      });
      this.#write("DELETE FROM agent_sessions WHERE project = ? AND session = ?", project.id, session);
      this.#host.audit(project.id, "agent_session_deleted", actor, session);
      return { deleted: true, session };
    }

    throw new AgentError("Choose session action: rename, archive, unarchive, or delete.", 400);
  }

  /**
   * Owner-only SSE stream relaying Pi Durable `watchEvents` batches plus
   * durable approval/plan/session document updates. No polling, no heartbeat.
   */
  async openEventStream(
    project: AgentProjectDescriptor,
    session: string,
    request: Request,
    headers: Record<string, string>,
  ): Promise<Response> {
    this.#readSessionRow(project.id, session);
    const settings = this.#settingsRow(project.id);
    const slot = await this.#openSlot(project, session, { create: false, policy: settings.command_policy });

    const encoder = new TextEncoder();
    const detached = new AbortController();
    const disconnect = AbortSignal.any([request.signal, detached.signal]);
    const watchContext = withAbortSignal(disconnect, backgroundContext);

    let eventStream: AgentEventStream;
    let initialInspection: AgentSessionInspection;
    try {
      [eventStream, initialInspection] = await Promise.all([
        watchEvents(slot.handle.harness, ROOT_CONVERSATION_ID, watchContext),
        slot.handle.inspect(),
      ]);
    } catch (error) {
      await this.#releaseBorrow(slot);
      throw error;
    }

    const approvalState = await slot.handle.harness.documentState(AgentApprovalDoc, ROOT_CONVERSATION_ID, watchContext).catch(() => undefined);
    const planState = await slot.handle.harness.documentState(AgentPlanDoc, ROOT_CONVERSATION_ID, watchContext).catch(() => undefined);
    const sessionDocState = await slot.handle.harness.documentState(AgentSessionDoc, ROOT_CONVERSATION_ID, watchContext).catch(() => undefined);

    const stream = new ReadableStream<Uint8Array>({
      start: (controller) => {
        let closed = false;
        const send = (event: string, data: unknown) => {
          if (closed || disconnect.aborted) return;
          try {
            controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
          } catch {
            cleanup();
          }
        };

        const unsubscribers: Array<() => void> = [];
        const cleanup = () => {
          if (closed) return;
          closed = true;
          slot.subscribers.delete(cleanup);
          for (const unsub of unsubscribers) {
            try { unsub(); } catch { /* ignore */ }
          }
          approvalState?.dispose();
          planState?.dispose();
          sessionDocState?.dispose();
          void eventStream.stop().catch(() => {});
          try { controller.close(); } catch { /* ignore */ }
          void this.#maybeReleaseSlot(slot);
        };

        slot.subscribers.add(cleanup);
        slot.borrows = Math.max(0, slot.borrows - 1);
        disconnect.addEventListener("abort", cleanup, { once: true });

        send("snapshot", {
          snapshot: eventStream.snapshot,
          session: initialInspection,
        });

        if (approvalState) {
          unsubscribers.push(
            approvalState.subscribe((value) => {
              if (!value) return;
              send("approvals", {
                pending: Object.values(value.pending),
                decisions: value.decisions,
              });
            }),
          );
        }
        if (planState) {
          unsubscribers.push(
            planState.subscribe((value) => {
              if (!value) return;
              send("plan", { plan: value });
            }),
          );
        }
        if (sessionDocState) {
          unsubscribers.push(
            sessionDocState.subscribe((value) => {
              if (!value) return;
              send("session", { session: value });
            }),
          );
        }

        eventStream.start(async (events) => {
          if (closed || disconnect.aborted) return;
          if (events.length === 1 && events[0]?.type === "snapshot") {
            const refreshed = await slot.handle.inspect().catch(() => undefined);
            send("snapshot", { snapshot: events[0], ...(refreshed ? { session: refreshed } : {}) });
            return;
          }
          send("events", { events });
        });

        void eventStream.closed.then(() => cleanup(), () => cleanup());
      },
      cancel: () => {
        detached.abort();
      },
    });

    return new Response(stream, {
      headers: {
        ...headers,
        "content-type": "text/event-stream",
        "cache-control": "no-store",
      },
    });
  }

  async close(): Promise<void> {
    this.#closing = true;
    const keys = [...this.#slots.values()].map((slot) => ({ projectId: slot.projectId, session: slot.session }));
    await Promise.allSettled(keys.map(({ projectId, session }) => this.#forceCloseSlot(projectId, session)));
  }
}
