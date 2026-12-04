// Agent sessions run Pi Durable's agent loop in an isolated copy of a
// project. Each session has its own worktree and branch, its own transcript,
// and a harness whose tools reach only the confined environment. The CLI
// opens a session for one command; the local server keeps sessions open
// while the app watches them.
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { AssistantMessage, ModelThinkingLevel } from "@earendil-works/pi-ai";
import { getSupportedThinkingLevels, type Models } from "@earendil-works/pi-ai/models";
import {
  AssistantEntry, createRegistry, defineExtension, Harness, ROOT_CONVERSATION_ID, watchEvents,
  type AgentEvent, type Conversation, type SubmissionRecord, type ToolRegistration,
} from "@earendil-works/pi-durable";
import { SqliteStorage } from "@earendil-works/pi-durable/storage/sqlite";
import type { Database } from "bun:sqlite";
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { lstat, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { gatewayEnvironment } from "../../ai/local-keys.ts";
import { resolveActor } from "../../config.ts";
import { savedUserGitHubToken } from "../../github-token.ts";
import { ApprovedPatchError, approvedPatchFileBytes, approvedPatchFileLimit, isApprovedPatchPath, patchDigest, withPreparedPatch, type ApprovedPatchFile, type PatchFileReceipt } from "../approved-patch.ts";
import { githubBranch, githubCreatePull, githubFindPull, githubPullBody, githubPullDraft, GitHubError, githubRemotes, githubUrl, type GitHubFetch } from "../github.ts";
import { githubBranchRef, githubCreatePatchCommit, githubCreatePatchRef, githubPreparePatchBranch } from "../github-branch.ts";
import type { AtlasLocation } from "../atlas/store.ts";
import type { DockerWorkerConfig } from "../docker-worker.ts";
import {
  acquireSession, apiKeyModels, canonicalWorkspace, codingProviderLabel, codingProviders, CodingSessionBusyError, listCodingModels, type CodingProvider,
} from "../durable.ts";
import { openDurableDatabase } from "../sqlite.ts";
import { ConfinedEnv, Confinement, normaliseFolders, PathRefusedError, scrubbedShellEnvironment } from "./confined-env.ts";
import { AgentChecksDoc, answerApproval, ApprovalsDoc, maxDenialNote, policyExtension, publishingCommand, stopPendingApprovals, type AgentCheckRecord, type CommandApproval } from "./policy.ts";
import {
  AgentConsentError, AgentError, AgentRequestStartedError, AgentSessionBusyError, AgentSessionMissingError, agentModes, agentSessionPattern, approvalDecisions,
  commandPolicies, consentChanges,
  localProjectId, prepareProjectPaths, privateDirectory, projectPaths, ProjectStore,
  type AgentApplyReceipt, type AgentConsent, type AgentMode, type AgentPullRequestRecord, type AgentSessionRecord, type ApprovalDecision, type CommandPolicy, type ProjectPaths,
} from "./state.ts";
import {
  agentPromptExtension, approvedCheckKinds, bashTool, editTool, mapTools, modeInstructions, modeTools, PlanDoc, readTool, recordedChecks,
  submitPlanTool, writeTool, type PlanState,
} from "./tools.ts";
import {
  branchSlug, createIsolatedCopy, discardAllIsolatedCopyChanges, discardIsolatedCopyFile, hasUncommittedChanges, isolatedCopyChanges, lineEndingSettings, removeIsolatedCopy, git, type CopyChanges,
} from "./worktree.ts";

const context = BACKGROUND_CONTEXT;
const providerKeys: Record<CodingProvider, string> = {
  openai: "OPENAI_API_KEY", anthropic: "ANTHROPIC_API_KEY", google: "GEMINI_API_KEY", openrouter: "OPENROUTER_API_KEY",
};
const maxMessageBytes = 64 * 1024;
const requestIdPattern = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/u;

export interface AgentRuntimeOptions {
  /** Agent state root. Defaults to per-user application data. */
  stateDir?: string;
  /** Where repository maps are kept. */
  atlas?: AtlasLocation;
  /** Model access to use instead of the provider catalog with saved keys. */
  models?: Models;
  /** Provider keys by environment variable name. Defaults to okbrain's saved keys over the environment. */
  keys?: () => Record<string, string | undefined>;
  /** The environment commands are scrubbed from. Defaults to this process's environment. */
  sourceEnv?: NodeJS.ProcessEnv;
  shellPath?: string;
  dockerWorker?: DockerWorkerConfig;
  githubFetch?: GitHubFetch;
  projectGitHubTokens?: (workspace: string) => { repository: string | null; contentsToken: string | null; pullToken: string | null } | null;
}

export type AgentSessionStatus = "working" | "needs-approval" | "ready-for-review" | "interrupted" | "done";

export interface AgentSessionSummary {
  workspace: string;
  session: string;
  title: string;
  branch: string;
  base: string;
  /** The isolated copy's folder. */
  worktree: string;
  provider: CodingProvider;
  model: string;
  thinking: string | null;
  mode: AgentMode;
  created: string;
  archived: string | null;
  status: AgentSessionStatus;
  /** Approvals waiting for an answer. */
  approvals: CommandApproval[];
  plan: PlanState | null;
  /** Checks the agent ran in this session, recorded under its own actor. */
  checks?: AgentCheckRecord[];
  /** Whether the isolated copy differs from its base commit. */
  changed: boolean;
  request: string | null;
  contextWindow: number | null;
  applyReceipt?: AgentApplyReceipt | null;
  pullRequest?: AgentPullRequestRecord | null;
  /** Why the session could not be opened. */
  error?: string;
}

export interface AgentRunResult extends AgentSessionSummary {
  outcome: "done" | "needs-approval" | "stopped" | "failed" | "working";
  /** The run's final answer, or the last text it wrote. */
  text: string;
  error?: string;
  /** The checkout had uncommitted changes, which the isolated copy does not include. */
  uncommittedLeftOut?: boolean;
}

export interface AgentStartInput {
  workspace: string;
  message: string;
  provider?: CodingProvider;
  model?: string;
  thinking?: ModelThinkingLevel;
  folders?: string[];
  policy?: CommandPolicy;
  mode?: AgentMode;
  /** The caller has shown the user these settings and the user agreed. */
  consent?: boolean;
  requestId?: string;
}

export interface AgentMessageInput {
  workspace: string;
  session: string;
  message: string;
  requestId?: string;
  whenBusy?: "steer" | "followUp";
  mode?: AgentMode;
}

export interface DriveOptions {
  /** Wait for the run to end or to need an answer. Otherwise return once the input is admitted. */
  wait?: boolean;
  onEvent?: (event: AgentEvent) => void;
  signal?: AbortSignal;
}

type Project = { id: string; checkout: string; paths: ProjectPaths; store: ProjectStore };

/** One client's view of a session: a snapshot, then events until it stops or the session closes. */
export interface AgentAttachment {
  snapshot: Record<string, unknown>;
  start(send: (event: "events" | "session" | "approvals" | "plan" | "checks", data: unknown) => void): void;
  closed: Promise<void>;
  stop(): Promise<void>;
}

class OpenSession {
  #closing: Promise<void> | undefined;
  constructor(
    readonly project: Project,
    public record: AgentSessionRecord,
    readonly harness: Harness,
    readonly conversation: Conversation,
    readonly storage: SqliteStorage,
    readonly lease: Database,
    readonly map: ToolRegistration[],
  ) {}
  /** Whether this process has started the session's scheduler. A driven session stays open until the runtime closes. */
  driving = false;
  /** Calls and event streams using the session now. */
  uses = 0;
  close(): Promise<void> {
    this.#closing ??= (async () => {
      try { await this.harness.close(context); }
      finally { this.lease.close(); }
    })();
    return this.#closing;
  }
}

function validMode(value: unknown): AgentMode {
  if (agentModes.includes(value as AgentMode)) return value as AgentMode;
  throw new AgentError("Choose agent, plan, or ask as the mode.");
}

function validPolicy(value: unknown, dockerWorker?: DockerWorkerConfig): CommandPolicy {
  if (!commandPolicies.includes(value as CommandPolicy)) throw new AgentError("Choose ask or approved as the command policy.");
  if (value === "automatic" && !dockerWorker)
    throw new AgentError("Automatic commands need the container worker, which is not available yet. Choose Ask before commands or Allow approved commands.");
  return value as CommandPolicy;
}

function validMessage(message: unknown): string {
  if (typeof message !== "string" || !message.trim()) throw new AgentError("Write a message for the agent.");
  if (Buffer.byteLength(message) > maxMessageBytes) throw new AgentError("The message is longer than 64 KiB.");
  return message;
}

function validRequestId(requestId: string | undefined): string {
  if (requestId === undefined) return `msg-${randomUUID()}`;
  if (!requestIdPattern.test(requestId))
    throw new AgentError("Use a request ID of 1–128 letters, digits, dots, underscores or hyphens, starting with a letter or digit.");
  return requestId;
}

/** Each permitted folder must be a real folder of the copy. A refusal is the user's to fix, so it reads as an agent error. */
function verifyFolders(confinement: Confinement) {
  try { confinement.verifyFolders(); }
  catch (error) {
    if (error instanceof PathRefusedError) throw new AgentError(error.message);
    throw error;
  }
}

/** The first line of the first message, at most 60 characters, names the session. */
export function sessionTitle(message: string): string {
  const line = message.trim().split(/\r?\n/u)[0]!.trim();
  return line.length > 60 ? `${line.slice(0, 59).trimEnd()}…` : line;
}

function answerText(message: AssistantMessage | undefined): string {
  return message?.content.flatMap((block) => block.type === "text" ? [block.text] : []).join("") ?? "";
}

export class AgentRuntime {
  readonly #options: AgentRuntimeOptions;
  readonly #open = new Map<string, Promise<OpenSession>>();
  #closed = false;

  constructor(options: AgentRuntimeOptions = {}) {
    this.#options = options;
  }

  async #project(workspace: string): Promise<Project> {
    if (typeof workspace !== "string" || !workspace.trim()) throw new AgentError("Choose the project's folder.");
    const checkout = await canonicalWorkspace(workspace);
    const id = localProjectId(checkout);
    const paths = projectPaths(id, this.#options.stateDir);
    if (!existsSync(join(paths.directory, "project.sqlite"))) prepareProjectPaths(paths);
    else if (!existsSync(paths.gitConfig)) prepareProjectPaths(paths);
    const store = new ProjectStore(paths, checkout);
    store.bind();
    return { id, checkout, paths, store };
  }

  #key(provider: CodingProvider): string | undefined {
    return (this.#options.keys ?? gatewayEnvironment)()[providerKeys[provider]]?.trim() || undefined;
  }

  /** Fail early, before a run starts, when the provider has no key. */
  #requireKey(provider: CodingProvider) {
    if (!this.#options.models && !this.#key(provider))
      throw new AgentError(`Add an API key for ${codingProviderLabel(provider)} in Settings, or set ${providerKeys[provider]}.`);
  }

  /**
   * Model access for one session. Only the session's provider gets a key, read
   * at each request, so opening a session to read it needs no key and a key
   * added later is used without reopening.
   */
  #models(provider: CodingProvider): Models {
    return this.#options.models ?? apiKeyModels(provider, () => this.#key(provider));
  }

  /** The project's consent, and what a requested change would ask again. */
  async consent(workspace: string, requested?: Partial<AgentConsent>) {
    const project = await this.#project(workspace);
    const saved = project.store.consent();
    const full = requested && Object.keys(requested).length ? this.#requestedConsent(saved, requested) : undefined;
    const folders = full?.folders ?? saved?.folders ?? ["."];
    const [checks, uncommittedChanges] = await Promise.all([
      recordedChecks(project.checkout, folders, this.#options.atlas ?? {}).catch(() => []),
      hasUncommittedChanges(project.checkout, project.paths.hooks).catch(() => false),
    ]);
    return {
      workspace: project.checkout,
      consent: saved ?? null,
      changes: full ? consentChanges(saved, full) : [],
      approvedCommands: project.store.approvedCommands(),
      recordedChecks: checks.filter(({ kind }) => approvedCheckKinds.has(kind)).map(({ command, kind, source }) => ({ command, kind, source })),
      dockerAvailable: Boolean(this.#options.dockerWorker),
      uncommittedChanges,
    };
  }

  /** Update the project's consent directly. Stricter policy applies immediately; looser or changed settings require agreed=true. */
  async updateConsent(workspace: string, requested: Partial<AgentConsent>, agreed: boolean) {
    const project = await this.#project(workspace);
    const saved = project.store.consent();
    const full = this.#requestedConsent(saved, requested);
    this.#checkConsent(project, full, agreed);
    return this.consent(workspace);
  }

  #requestedConsent(saved: AgentConsent | undefined, requested: Partial<AgentConsent>): AgentConsent {
    const provider = requested.provider ?? saved?.provider;
    const model = requested.model ?? saved?.model;
    if (!provider || !codingProviders.includes(provider)) throw new AgentError("Choose openai, anthropic, google, or openrouter as the provider.");
    if (!model?.trim()) throw new AgentError("Choose a model for the agent.");
    let folders: string[];
    try { folders = normaliseFolders(requested.folders ?? saved?.folders ?? ["."]); }
    catch (error) {
      if (error instanceof PathRefusedError) throw new AgentError(error.message);
      throw error;
    }
    return { provider, model: model.trim(), folders, policy: validPolicy(requested.policy ?? saved?.policy ?? "ask", this.#options.dockerWorker) };
  }

  /** Check the request against the project's consent, recording it when the user agreed. A stricter policy applies at once. */
  #checkConsent(project: Project, requested: AgentConsent, agreed: boolean): AgentConsent {
    const saved = project.store.consent();
    const changes = consentChanges(saved, requested);
    if (changes.length && !agreed) {
      const where = `${codingProviderLabel(requested.provider)} (${requested.model})`;
      const folders = requested.folders.includes(".") ? "the whole repository" : requested.folders.join(", ");
      const commands = requested.policy === "ask"
        ? "each command waits for your answer"
        : "commands you saved and the recorded tests, type checks, and lint checks run without asking, on this computer";
      throw new AgentConsentError(changes[0] === "first run"
        ? `Before the agent works on this project, confirm what it may use. Files it reads and your messages go to ${where}. It may read and change ${folders} in an isolated copy. ${commands[0]!.toUpperCase()}${commands.slice(1)}.`
        : `The agent's settings changed (${changes.join(", ")}). Confirm them before the agent continues: ${where}; ${folders}; ${commands}.`,
      changes, requested);
    }
    if (changes.length || !saved || saved.policy !== requested.policy) project.store.recordConsent(requested);
    return requested;
  }

  #sessionKey(project: Project, session: string) { return `${project.id}\0${session}`; }

  async #session(workspace: string, session: string): Promise<OpenSession> {
    if (this.#closed) throw new AgentError("The agent runtime is closed.");
    if (!agentSessionPattern.test(session)) throw new AgentError("The session name is invalid.");
    const project = await this.#project(workspace);
    const key = this.#sessionKey(project, session);
    let opening = this.#open.get(key);
    if (!opening) {
      const record = project.store.session(session);
      if (!record) throw new AgentSessionMissingError(`No agent session ${session} exists for this project.`);
      opening = this.#openSession(project, record, false);
      this.#open.set(key, opening);
      opening.catch(() => { if (this.#open.get(key) === opening) this.#open.delete(key); });
    }
    return opening;
  }

  async #openSession(project: Project, record: AgentSessionRecord, create: boolean): Promise<OpenSession> {
    const directory = join(project.paths.sessions, record.name);
    if (create) privateDirectory(directory);
    else if (!existsSync(directory)) throw new AgentSessionMissingError(`Agent session ${record.name} has no transcript.`);
    let lease: Database;
    try { lease = acquireSession(directory, record.name); }
    catch (error) {
      if (error instanceof CodingSessionBusyError) throw new AgentSessionBusyError(`Agent session ${record.name} is open in another okbrain process.`);
      throw error;
    }
    let harness: Harness | undefined;
    try {
      if (!existsSync(record.worktree)) throw new AgentError(`The isolated copy of ${record.name} is missing. Delete the session and start again.`);
      if (!project.store.consent()) throw new AgentError("This project has no agent consent. Start a new task to give it.");
      const scratch = privateDirectory(join(project.paths.tmp, record.name));
      // An open session follows the project's consent as it is now: folders, policy, and the
      // provider and model it covers are read at every call, so a change applies at once.
      const folders = () => {
        const consent = project.store.consent();
        if (!consent) throw new PathRefusedError("folder", "okbrain refused the call: this project no longer has the user's consent.", "");
        return consent.folders;
      };
      const confinement = new Confinement(record.worktree, folders, { readable: [scratch] });
      verifyFolders(confinement);
      const lineEndings = await lineEndingSettings(project.checkout, project.paths.hooks);
      const shellEnv = scrubbedShellEnvironment({ home: project.paths.home, tmp: scratch, gitConfig: project.paths.gitConfig, lineEndings },
        this.#options.sourceEnv);
      const policy = () => project.store.consent()?.policy ?? "ask";
      const covered = () => {
        const consent = project.store.consent();
        return consent !== undefined && consentChanges(consent, { ...consent, provider: record.provider, model: record.model }).length === 0;
      };
      let checks: { folders: string; commands: Promise<Set<string>> } | undefined;
      const approvedChecks = (permitted: readonly string[]) => {
        const key = permitted.join("\n");
        if (checks?.folders !== key) checks = { folders: key, commands: this.#approvedChecks(project, permitted) };
        return checks.commands;
      };
      const approved = async (command: string) => project.store.isApproved(command)
        || (policy() === "approved" && (await approvedChecks(confinement.folders)).has(command));
      const map = mapTools({
        checkout: project.checkout, atlas: this.#options.atlas ?? {}, confinement, base: record.base, hooks: project.paths.hooks,
        runsWithoutAsking: approved,
      });
      const registry = createRegistry();
      registry.install(agentPromptExtension(record.branch));
      registry.install(defineExtension({ name: "okbrain-agent-tools", tools: [readTool, writeTool, editTool, bashTool, ...map, submitPlanTool] }));
      registry.install(policyExtension({ session: () => harness!, confinement, policy, covered, approved, folder: record.branch, ...(this.#options.dockerWorker ? { dockerWorker: this.#options.dockerWorker } : {}) }));
      const database = openDurableDatabase(join(directory, "transcript.sqlite"), create);
      let storage: SqliteStorage;
      try { storage = await SqliteStorage.open(database); }
      catch (error) { await database.close(); throw error; }
      try {
        harness = await Harness.open(storage, {
          models: this.#models(record.provider),
          registry,
          env: () => new ConfinedEnv({ confinement, scratch, shellEnv, policy, ...(this.#options.dockerWorker ? { dockerWorker: this.#options.dockerWorker } : {}), ...(this.#options.shellPath ? { shellPath: this.#options.shellPath } : {}) }),
          conversationCreated: async (tx, conversation) => {
            await tx.doc(ApprovalsDoc, conversation.id);
            await tx.doc(PlanDoc, conversation.id);
            await tx.doc(AgentChecksDoc, conversation.id);
          },
        }, context);
      } catch (error) { await storage.close(context); throw error; }
      let conversation = await harness.conversation(ROOT_CONVERSATION_ID, context);
      if (!conversation) {
        if (!create) throw new AgentError(`Agent session ${record.name} has no conversation.`);
        conversation = await harness.root(context, {
          agent: {
            model: { provider: record.provider, modelId: record.model }, cwd: record.worktree,
            tools: modeTools(record.mode, map), instructions: modeInstructions[record.mode],
            ...(record.thinking ? { thinkingLevel: record.thinking as ModelThinkingLevel } : {}),
          },
        });
      } else {
        const agent = await conversation.agent(context);
        if (agent.cwd !== record.worktree || agent.model?.provider !== record.provider || agent.model.modelId !== record.model)
          throw new AgentError(`Agent session ${record.name} belongs to a different copy or model.`);
      }
      return new OpenSession(project, record, harness, conversation, storage, lease, map);
    } catch (error) {
      try { if (harness) await harness.close(context); }
      finally { lease.close(); }
      throw error;
    }
  }

  async #approvedChecks(project: Project, folders: readonly string[]): Promise<Set<string>> {
    try {
      const checks = await recordedChecks(project.checkout, folders, this.#options.atlas ?? {});
      return new Set(checks.filter(({ kind }) => approvedCheckKinds.has(kind)).map(({ command }) => command));
    } catch { return new Set(); }
  }

  /** Start a task: consent, an isolated copy on a new branch, a new transcript, and the first message. */
  async start(input: AgentStartInput, drive: DriveOptions = {}): Promise<AgentRunResult> {
    const message = validMessage(input.message);
    const requestId = validRequestId(input.requestId);
    const mode = validMode(input.mode ?? "agent");
    const project = await this.#project(input.workspace);
    const digest = createHash("sha256").update(message).digest("hex");
    // A start retried with the same request ID continues the session it began, with no second copy or run.
    const earlier = project.store.sessionByRequest(requestId);
    if (earlier) return this.#retryStart(project, earlier, input, digest, message, requestId, drive);
    const consent = this.#checkConsent(project, this.#requestedConsent(project.store.consent(), {
      ...(input.provider ? { provider: input.provider } : {}), ...(input.model ? { model: input.model } : {}),
      ...(input.folders ? { folders: input.folders } : {}), ...(input.policy ? { policy: input.policy } : {}),
    }), input.consent === true);
    this.#requireKey(consent.provider);
    const model = this.#models(consent.provider).getModel(consent.provider, consent.model);
    if (!model) throw new AgentError(`${codingProviderLabel(consent.provider)} has no model ${consent.model} in Pi's catalog.`);
    if (input.thinking !== undefined && !getSupportedThinkingLevels(model).includes(input.thinking))
      throw new AgentError("The selected model does not support this reasoning level.");
    const uncommitted = await hasUncommittedChanges(project.checkout, project.paths.hooks);
    const title = sessionTitle(message);
    const copy = await createIsolatedCopy(project.checkout, project.paths.worktrees, branchSlug(title), project.paths.hooks,
      (name) => project.store.session(name) !== undefined || existsSync(join(project.paths.sessions, name)));
    const record: AgentSessionRecord = {
      name: copy.name, title, branch: copy.branch, base: copy.base, worktree: copy.path, provider: consent.provider, model: consent.model,
      thinking: input.thinking ?? null, mode, created: new Date().toISOString(), archived: null, request: requestId, requestDigest: digest,
    };
    try {
      verifyFolders(new Confinement(copy.path, consent.folders));
      project.store.addSession(record);
    } catch (error) {
      await removeIsolatedCopy(project.checkout, copy.path, copy.branch, project.paths.hooks);
      // The same request started a session meanwhile, in this process or another: continue that one.
      const winner = error instanceof AgentRequestStartedError ? project.store.sessionByRequest(requestId) : undefined;
      if (winner) return this.#retryStart(project, winner, input, digest, message, requestId, drive);
      throw error;
    }
    const key = this.#sessionKey(project, record.name);
    const opening = this.#openSession(project, record, true);
    this.#open.set(key, opening);
    let open: OpenSession;
    try { open = await opening; }
    catch (error) {
      this.#open.delete(key);
      throw error;
    }
    const result = await this.#holding(open, () => this.#submit(open, message, requestId, "followUp", drive));
    return uncommitted ? { ...result, uncommittedLeftOut: true } : result;
  }

  /** A retried start: the session the request began, refused when the retry asks for a different task or model. */
  async #retryStart(project: Project, earlier: AgentSessionRecord, input: AgentStartInput, digest: string, message: string, requestId: string,
    drive: DriveOptions): Promise<AgentRunResult> {
    if (earlier.requestDigest !== digest || (input.provider && input.provider !== earlier.provider) || (input.model && input.model !== earlier.model))
      throw new AgentError(`The request ID ${requestId} already started session ${earlier.name} for a different task. Use a new request ID.`);
    return this.#use(project.checkout, earlier.name, async (open) => {
      this.#requireConsent(open);
      return this.#submit(open, message, requestId, "followUp", drive);
    });
  }

  /** Send a message to a session: a follow-up, or a steer that joins the running work. */
  async message(input: AgentMessageInput, drive: DriveOptions = {}): Promise<AgentRunResult> {
    const message = validMessage(input.message);
    const requestId = validRequestId(input.requestId);
    const mode = input.mode === undefined ? undefined : validMode(input.mode);
    return this.#use(input.workspace, input.session, async (open) => {
      this.#requireConsent(open);
      if (mode !== undefined && mode !== open.record.mode) await this.#configureMode(open, mode);
      return this.#submit(open, message, requestId, input.whenBusy === "steer" ? "steer" : "followUp", drive);
    });
  }

  /** Continue work a closed or killed process left pending. */
  async resume(workspace: string, session: string, drive: DriveOptions = {}): Promise<AgentRunResult> {
    return this.#use(workspace, session, async (open) => {
      this.#requireConsent(open);
      return this.#drive(open, { ...drive, wait: drive.wait ?? true });
    });
  }

  /** Answer a pending approval. "Always allow" also saves the exact command for the project. */
  async decide(input: { workspace: string; session: string; approval: string; decision: ApprovalDecision; note?: string }, drive: DriveOptions = {}) {
    if (!approvalDecisions.includes(input.decision)) throw new AgentError("Choose allow-once, allow-always, or deny.");
    if (input.note !== undefined && (typeof input.note !== "string" || input.note.length > maxDenialNote))
      throw new AgentError("Keep the note under 2,000 characters.");
    return this.#use(input.workspace, input.session, async (open) => {
      this.#requireConsent(open);
      const saved = (await open.harness.snapshot(ApprovalsDoc, open.conversation.id, context))?.approvals.find(({ id }) => id === input.approval);
      if (!saved) throw new AgentError(`No approval ${input.approval} exists in this session.`);
      if (saved.decision !== null && saved.decision !== input.decision) throw new AgentError("That approval was already answered.");
      if (input.decision === "allow-always") open.project.store.approveCommands([saved.command]);
      await answerApproval(open.harness, open.conversation.id, input.approval, input.decision, input.note ?? null, context);
      return this.#drive(open, drive);
    });
  }

  /** Approve a submitted plan: switch to Agent mode and carry it out. */
  async approvePlan(workspace: string, session: string, drive: DriveOptions = {}): Promise<AgentRunResult> {
    return this.#use(workspace, session, async (open) => {
      this.#requireConsent(open);
      const plan = await open.harness.snapshot(PlanDoc, open.conversation.id, context);
      if (!plan?.plan) throw new AgentError("This session has no plan to approve.");
      if (plan.approved) throw new AgentError("This plan was already approved.");
      await open.harness.commit(async (tx) => { (await tx.doc(PlanDoc, open.conversation.id)).approved = new Date().toISOString(); }, context);
      await this.#configureMode(open, "agent");
      return this.#submit(open, `The user approved this plan. Carry it out step by step, then summarize what changed and what you verified.\n\n${plan.plan}`,
        `plan-${randomUUID()}`, "followUp", drive);
    });
  }

  async setMode(workspace: string, session: string, mode: AgentMode): Promise<AgentSessionSummary> {
    const chosen = validMode(mode);
    return this.#use(workspace, session, async (open) => {
      if (chosen !== open.record.mode) await this.#configureMode(open, chosen);
      return this.#summary(open);
    });
  }

  async #configureMode(open: OpenSession, mode: AgentMode) {
    await open.conversation.configure({ tools: modeTools(mode, open.map), instructions: modeInstructions[mode] }, context);
    open.project.store.setMode(open.record.name, mode);
    open.record = { ...open.record, mode };
  }

  /** Stop the running work, or work a closed process left pending. Pending approvals are marked as stopped. */
  async abort(workspace: string, session: string): Promise<AgentSessionSummary> {
    return this.#use(workspace, session, async (open) => {
      // Aborting first ends a waiting approval without a model request; the record is then marked as stopped.
      await open.conversation.abort(context);
      await stopPendingApprovals(open.harness, open.conversation.id, context);
      return this.#summary(open);
    });
  }

  /** A run may continue only under the project's current consent, with a key for its provider. */
  #requireConsent(open: OpenSession) {
    this.#requireKey(open.record.provider);
    const consent = open.project.store.consent();
    if (!consent) throw new AgentError("This project has no agent consent. Start a new task to give it.");
    const changes = consentChanges(consent, { ...consent, provider: open.record.provider, model: open.record.model });
    if (changes.length)
      throw new AgentConsentError(`This session uses ${codingProviderLabel(open.record.provider)} (${open.record.model}), which the project's consent no longer covers. Start a new task.`,
        changes, { ...consent, provider: open.record.provider, model: open.record.model });
  }

  async #submit(open: OpenSession, content: string, requestId: string, whenBusy: "steer" | "followUp", drive: DriveOptions): Promise<AgentRunResult> {
    const existing = await open.storage.submissionByRequest(open.conversation.id, requestId, context);
    if (!existing) await open.conversation.submit({ type: "input", content, requestId, whenBusy }, context);
    open.driving = true;
    return this.#drive(open, drive, requestId);
  }

  /**
   * Run the session's scheduler and, when asked, wait until the work ends or
   * an approval waits. A CLI caller then closes the session: the waiting hook
   * ends without a write and asks again when the session reopens.
   */
  async #drive(open: OpenSession, drive: DriveOptions, requestId?: string): Promise<AgentRunResult> {
    const stream = drive.onEvent ? await watchEvents(open.harness, open.conversation.id, context) : undefined;
    stream?.start(async (events) => { for (const event of events) drive.onEvent!(event); });
    open.harness.resume();
    open.driving = true;
    if (!drive.wait) {
      await stream?.stop();
      return { ...await this.#summary(open), outcome: "working", text: "" };
    }
    const approvals = await open.harness.watchDoc(ApprovalsDoc, open.conversation.id, context);
    try {
      const pending = new Promise<"approval">((resolve) => {
        const check = (value: Readonly<{ approvals: CommandApproval[] }> | null) => {
          if (value?.approvals.some(({ decision }) => decision === null)) resolve("approval");
        };
        check(approvals?.value ?? null);
        approvals?.start(async (value) => check(value));
      });
      const idle = open.conversation.waitForIdle(context).then(() => "idle" as const);
      idle.catch(() => {});
      const aborted = new Promise<"aborted">((resolve) => {
        if (drive.signal?.aborted) resolve("aborted");
        drive.signal?.addEventListener("abort", () => resolve("aborted"), { once: true });
      });
      const first = await Promise.race([idle, pending, aborted]);
      if (first === "aborted") {
        await open.conversation.abort(context);
        await stopPendingApprovals(open.harness, open.conversation.id, context);
      }
      const summary = await this.#summary(open);
      if (first === "approval") return { ...summary, outcome: "needs-approval", text: await this.#lastText(open) };
      const input = await this.#latestInput(open, requestId);
      if (input?.status === "done") {
        const entry = input.answer === undefined ? undefined : (await open.storage.entry(open.conversation.id, input.answer, context))?.entry;
        const answer = entry && AssistantEntry.is(entry) ? entry.model?.[0] : undefined;
        return { ...summary, outcome: "done", text: answerText(answer?.role === "assistant" ? answer : undefined) };
      }
      const reason = input?.status === "unanswered" ? String(input.reason ?? "") : "";
      const stopped = first === "aborted" || /abort/iu.test(reason);
      return {
        ...summary, outcome: stopped ? "stopped" : "failed", text: await this.#lastText(open),
        ...(stopped ? {} : { error: reason || "The run ended without an answer." }),
      };
    } finally {
      await approvals?.stop();
      await stream?.stop();
    }
  }

  async #latestInput(open: OpenSession, requestId?: string): Promise<SubmissionRecord | undefined> {
    if (requestId) return open.storage.submissionByRequest(open.conversation.id, requestId, context);
    let cursor: Parameters<SqliteStorage["scanSubmissions"]>[2];
    let latest: SubmissionRecord | undefined;
    do {
      const page = await open.storage.scanSubmissions({ conversationId: open.conversation.id }, 200, cursor, context);
      for (const record of page.items) if (record.type === "input") latest = record;
      cursor = page.next;
    } while (cursor);
    return latest;
  }

  async #lastText(open: OpenSession): Promise<string> {
    const page = await open.conversation.entries({}, 20, undefined, context);
    for (const entry of page.items) {
      if (!AssistantEntry.is(entry)) continue;
      const message = entry.model?.[0];
      const text = message?.role === "assistant" ? answerText(message) : "";
      if (text) return text;
    }
    return "";
  }

  async #summary(open: OpenSession): Promise<AgentSessionSummary> {
    const [approvals, plan, checksDoc, inspection, changed] = await Promise.all([
      open.harness.snapshot(ApprovalsDoc, open.conversation.id, context),
      open.harness.snapshot(PlanDoc, open.conversation.id, context),
      open.harness.snapshot(AgentChecksDoc, open.conversation.id, context),
      open.harness.inspect(context),
      this.#changed(open.project, open.record),
    ]);
    const pending = (approvals?.approvals ?? []).filter(({ decision }) => decision === null).map((approval) => ({ ...approval }));
    const active = inspection.tasks.some(({ record }) => record.conversationId === open.conversation.id)
      || inspection.submissions.some((submission) => submission.conversationId === open.conversation.id && submission.type === "input");
    const planWaiting = Boolean(plan?.plan && !plan.approved && open.record.mode === "plan");
    const applyReceipt = open.project.store.applyReceipt(open.record.name);
    const pullRequest = open.project.store.pullRequest(open.record.name);
    let settled = false;
    if (changed && !active && (applyReceipt || pullRequest?.createdAt)) {
      const currentDiff = await isolatedCopyChanges(open.record.worktree, open.record.base, open.project.paths.hooks).catch(() => null);
      if (currentDiff && currentDiff.diff) {
        const currentHash = patchDigest(currentDiff.diff);
        settled = (applyReceipt?.diffHash === currentHash) || (pullRequest?.createdAt !== null && pullRequest?.diffHash === currentHash);
      }
    }
    let status: AgentSessionStatus;
    if (pending.length || (planWaiting && !active)) status = "needs-approval";
    else if (active) status = open.driving ? "working" : "interrupted";
    else if (changed && !settled) status = "ready-for-review";
    else status = (await this.#latestInput(open))?.status === "unanswered" ? "interrupted" : "done";
    return {
      ...this.#recordView(open.project, open.record),
      status, approvals: pending, plan: plan ? { ...plan } : null,
      ...(checksDoc?.records.length ? { checks: checksDoc.records.map((entry) => ({ ...entry })) } : {}),
      changed,
      applyReceipt,
      pullRequest,
    };
  }

  #contextWindow(provider: CodingProvider, modelId: string): number | null {
    const entry = listCodingModels(this.#options.models).find((item) => item.provider === provider);
    const found = entry?.models.find((item) => item.id === modelId);
    return typeof found?.contextWindow === "number" ? found.contextWindow : null;
  }

  #recordView(project: Project, record: AgentSessionRecord) {
    return {
      workspace: project.checkout, session: record.name, title: record.title, branch: record.branch, base: record.base, worktree: record.worktree,
      provider: record.provider, model: record.model, thinking: record.thinking, mode: record.mode, created: record.created, archived: record.archived,
      request: record.request, contextWindow: this.#contextWindow(record.provider, record.model),
    };
  }

  async #changed(project: Project, record: AgentSessionRecord): Promise<boolean> {
    if (!existsSync(record.worktree)) return false;
    const [status, head] = await Promise.all([
      git(record.worktree, ["status", "--porcelain", "--untracked-files=normal"], { hooks: project.paths.hooks, maxBytes: 4096 }),
      git(record.worktree, ["rev-parse", "--verify", "--quiet", "HEAD"], { hooks: project.paths.hooks }),
    ]);
    return status.stdout.trim() !== "" || (head.status === 0 && head.stdout.trim() !== record.base);
  }

  /**
   * Use a session for one call. The session closes again when nothing else
   * uses it and its scheduler was not started, so reading a summary leaves no
   * work running and no transcript open.
   */
  async #use<T>(workspace: string, session: string, use: (open: OpenSession) => Promise<T>): Promise<T> {
    const open = await this.#session(workspace, session);
    return this.#holding(open, () => use(open));
  }

  async #holding<T>(open: OpenSession, use: () => Promise<T>): Promise<T> {
    open.uses++;
    try { return await use(); }
    finally { await this.#putBack(open); }
  }

  async #putBack(open: OpenSession): Promise<void> {
    open.uses--;
    if (open.uses > 0 || open.driving) return;
    const key = this.#sessionKey(open.project, open.record.name);
    const current = this.#open.get(key);
    if (current && await current.catch(() => undefined) === open && open.uses === 0 && !open.driving) {
      this.#open.delete(key);
      await open.close();
    }
  }

  /** Summaries of the project's sessions, newest first. A session open in another process shows as working. */
  async sessions(workspace: string): Promise<AgentSessionSummary[]> {
    const project = await this.#project(workspace);
    const summaries: AgentSessionSummary[] = [];
    for (const record of project.store.sessions()) {
      try {
        summaries.push(await this.#use(project.checkout, record.name, (open) => this.#summary(open)));
      } catch (error) {
        if (!(error instanceof AgentError)) throw error;
        // Another process running the session is working on it; any other failure leaves it interrupted, with the reason.
        const busy = error instanceof AgentSessionBusyError;
        summaries.push({
          ...this.#recordView(project, record), status: busy ? "working" : "interrupted", approvals: [], plan: null,
          changed: await this.#changed(project, record).catch(() => false), ...(busy ? {} : { error: error.message }),
        });
      }
    }
    return summaries;
  }

  async summary(workspace: string, session: string): Promise<AgentSessionSummary> {
    return this.#use(workspace, session, (open) => this.#summary(open));
  }

  /** Everything the agent changed in its copy, against the base commit. */
  async changes(workspace: string, session: string): Promise<CopyChanges & { session: string; branch: string }> {
    const project = await this.#project(workspace);
    const record = project.store.session(session);
    if (!record) throw new AgentSessionMissingError(`No agent session ${session} exists for this project.`);
    return { session, branch: record.branch, ...await isolatedCopyChanges(record.worktree, record.base, project.paths.hooks) };
  }

  /** Discard one file or all unapplied changes in the isolated copy back to its base commit. */
  async discard(workspace: string, session: string, filePath?: string): Promise<CopyChanges & { session: string; branch: string }> {
    return this.#use(workspace, session, async (open) => {
      const inspection = await open.harness.inspect(context);
      const active = inspection.tasks.some(({ record }) => record.conversationId === open.conversation.id);
      if (active) throw new AgentSessionBusyError("Stop the running task before discarding changes in the isolated copy.");
      if (filePath !== undefined) {
        await discardIsolatedCopyFile(open.record.worktree, open.record.base, filePath, open.project.paths.hooks);
      } else {
        await discardAllIsolatedCopyChanges(open.record.worktree, open.record.base, open.project.paths.hooks);
      }
      return { session, branch: open.record.branch, ...await isolatedCopyChanges(open.record.worktree, open.record.base, open.project.paths.hooks) };
    });
  }

  /** Rename a session without changing its branch, isolated copy, or transcript. */
  async rename(workspace: string, session: string, title: string): Promise<AgentSessionSummary> {
    const cleaned = title.trim().replace(/\s+/gu, " ").slice(0, 80);
    if (!cleaned) throw new AgentError("Enter a non-empty session title.");
    const project = await this.#project(workspace);
    if (!project.store.session(session)) throw new AgentSessionMissingError(`No agent session ${session} exists for this project.`);
    project.store.setTitle(session, cleaned);
    return this.#use(workspace, session, async (open) => {
      open.record = project.store.session(session)!;
      return this.#summary(open);
    });
  }

  /**
   * Preview or apply the isolated copy's reviewed diff into the user's checkout
   * using `approved-patch.ts`. Leaves uncommitted changes and never commits.
   */
  async apply(
    workspace: string,
    session: string,
    options: { approved?: boolean; previewId?: string } = {},
  ): Promise<{ previewId: string; files: PatchFileReceipt[]; diff: string; applied: string | null }> {
    return this.#use(workspace, session, async (open) => {
      const inspection = await open.harness.inspect(context);
      const active = inspection.tasks.some(({ record }) => record.conversationId === open.conversation.id);
      if (active) throw new AgentSessionBusyError("Stop the running task before applying changes to your checkout.");
      const consent = open.project.store.consent();
      if (!consent) throw new AgentError("This project has no agent consent.");
      const changes = await isolatedCopyChanges(open.record.worktree, open.record.base, open.project.paths.hooks);
      if (!changes.diff) throw new AgentError("There are no unapplied changes in this session's isolated copy.");
      const diffHash = patchDigest(changes.diff);
      try {
        return await withPreparedPatch(open.project.checkout, [...consent.folders], changes.diff, async (prepared) => {
          const previewId = createHash("sha256")
            .update(JSON.stringify([1, open.project.id, open.record.name, open.record.base, diffHash, prepared.files]))
            .digest("hex");
          if (options.approved !== true) {
            return { previewId, files: prepared.files, diff: changes.diff, applied: null };
          }
          if (options.previewId !== previewId) {
            throw new AgentError("The diff or checkout changed. Preview the changes again before applying.");
          }
          await prepared.apply();
          const appliedAt = new Date().toISOString();
          open.project.store.recordApplyReceipt(open.record.name, { diffHash, appliedAt, files: prepared.files });
          return { previewId, files: prepared.files, diff: changes.diff, applied: appliedAt };
        });
      } catch (error) {
        if (error instanceof ApprovedPatchError) throw new AgentError(error.message);
        throw error;
      }
    });
  }

  /** Preview, publish, inspect, or recover a GitHub pull request for the session's isolated copy diff. */
  async publish(
    workspace: string,
    session: string,
    input: {
      action: "inspect" | "preview" | "publish" | "recover";
      repository?: string;
      base?: string;
      head?: string;
      title?: string;
      body?: string;
      commitMessage?: string;
      draft?: boolean;
      approval?: string;
      approved?: boolean;
    },
  ): Promise<unknown> {
    return this.#use(workspace, session, async (open) => {
      const remotes = await githubRemotes(open.project.checkout).catch(() => []);
      const projectTokens = this.#options.projectGitHubTokens?.(open.project.checkout) ?? null;
      const userToken = savedUserGitHubToken();
      const contentsToken = projectTokens?.contentsToken ?? userToken?.token ?? null;
      const pullToken = projectTokens?.pullToken ?? userToken?.token ?? null;
      const tokenSource = projectTokens?.contentsToken || projectTokens?.pullToken ? "project" : userToken ? "user" : "none";
      const defaultRepo = projectTokens?.repository ?? remotes.find((item) => item.remote === "origin")?.repository ?? remotes[0]?.repository ?? null;
      const repository = input.repository?.trim() || defaultRepo;
      const headBranchRef = await git(open.project.checkout, ["symbolic-ref", "--short", "HEAD"], { hooks: open.project.paths.hooks, maxBytes: 256 }).catch(() => null);
      const defaultBase = headBranchRef?.status === 0 && headBranchRef.stdout.trim() ? headBranchRef.stdout.trim() : "main";
      const saved = open.project.store.pullRequest(open.record.name);

      if (input.action === "inspect") {
        return {
          repository,
          remotes,
          defaultBase,
          head: open.record.branch,
          hasToken: Boolean(contentsToken && pullToken),
          tokenSource,
          publication: saved,
        };
      }

      const fetchImpl: GitHubFetch = this.#options.githubFetch ?? fetch;
      if (!repository) throw new AgentError("This checkout has no GitHub remote to publish to.");
      if (!contentsToken || !pullToken) {
        throw new AgentError("Add a fine-grained GitHub token in Settings -> Connections (or project GitHub tokens) before creating a pull request.");
      }

      if (input.action === "recover") {
        if (!saved) throw new AgentError("Preview and approve a pull request before recovering it.");
        if (saved.pullNumber !== null) return { publication: saved };
        const found = await githubFindPull(saved.repository, saved.base, saved.head, saved.approval, pullToken, fetchImpl, saved.commitSha ?? undefined);
        if (found.pull) {
          const updated: AgentPullRequestRecord = {
            ...saved,
            pullId: found.pull.id,
            pullNumber: found.pull.number,
            draft: found.pull.draft,
            url: githubUrl(saved.repository) + "/pull/" + found.pull.number,
            createdAt: new Date().toISOString(),
          };
          open.project.store.recordPullRequest(open.record.name, updated);
          return { publication: updated };
        }
        return { publication: saved };
      }

      const inspection = await open.harness.inspect(context);
      const active = inspection.tasks.some(({ record }) => record.conversationId === open.conversation.id);
      if (active) throw new AgentSessionBusyError("Stop the running task before publishing changes.");

      const changes = await isolatedCopyChanges(open.record.worktree, open.record.base, open.project.paths.hooks);
      if (!changes.diff || !changes.files.length) throw new AgentError("There are no changes in this session's isolated copy to publish.");
      if (changes.files.length > approvedPatchFileLimit) {
        throw new AgentError("GitHub branch publishing supports up to " + approvedPatchFileLimit + " files per pull request. Apply locally to push larger diffs.");
      }

      const files: ApprovedPatchFile[] = [];
      for (const item of changes.files) {
        if (!isApprovedPatchPath(item.path)) {
          throw new AgentError("Path " + item.path + " cannot be published through the GitHub branch flow.");
        }
        // The branch commit only overlays files onto the base tree, so it
        // cannot remove the old side of a rename. Refuse it like a deletion
        // rather than publish both paths.
        if (item.previousPath !== undefined) {
          throw new AgentError("File " + item.previousPath + " was renamed to " + item.path + ". Apply locally to push renames and deletions.");
        }
        const fullPath = join(open.record.worktree, item.path);
        const statInfo = await lstat(fullPath).catch(() => null);
        if (!statInfo || !statInfo.isFile()) {
          throw new AgentError("File " + item.path + " was deleted or is not a regular file. Apply locally to push deletions.");
        }
        const afterBytes = new Uint8Array(await readFile(fullPath));
        if (afterBytes.byteLength > approvedPatchFileBytes) {
          throw new AgentError("File " + item.path + " exceeds the 256 KiB GitHub branch publish limit.");
        }
        const beforeCheck = await git(open.record.worktree, ["cat-file", "-e", open.record.base + ":" + item.path], { hooks: open.project.paths.hooks, maxBytes: 128 });
        let before: string | null = null;
        if (beforeCheck.status === 0) {
          const child = Bun.spawn(["git", "-c", "core.fsmonitor=false", "-c", "core.hooksPath=" + open.project.paths.hooks, "show", open.record.base + ":" + item.path], {
            cwd: open.record.worktree, stdin: "ignore", stdout: "pipe", stderr: "pipe",
          });
          const beforeBuf = new Uint8Array(await new Response(child.stdout).arrayBuffer());
          const exited = await child.exited;
          if (exited !== 0) throw new AgentError("Git could not read base file " + item.path + ".");
          before = patchDigest(beforeBuf);
        }
        const mode: ApprovedPatchFile["mode"] = process.platform !== "win32" && (statInfo.mode & 0o111) !== 0 ? "100755" : "100644";
        files.push({ path: item.path, mode, before, after: patchDigest(afterBytes), bytes: afterBytes });
      }

      let base: string;
      let head: string;
      let draftFields: { title: string; body: string; base: string; head: string; draft: boolean };
      try {
        base = githubBranch(input.base ?? defaultBase);
        head = githubBranch(input.head ?? open.record.branch);
        if (base === head) throw new AgentError("Choose a head branch with a different name from the base branch.");
        draftFields = githubPullDraft({
          title: input.title ?? open.record.title,
          body: input.body ?? "",
          base,
          head,
          draft: input.draft === true,
        });
      } catch (error) {
        if (error instanceof GitHubError) throw new AgentError(error.message);
        throw error;
      }

      const commitMessage = (input.commitMessage ?? draftFields.title).trim();
      if (!commitMessage || /[\x00-\x1f\x7f]/u.test(commitMessage) || commitMessage.length > 512) {
        throw new AgentError("Enter a single-line commit message up to 512 characters.");
      }

      const diffHash = patchDigest(changes.diff);
      try {
        const { baseSha, baseTree } = await githubPreparePatchBranch(repository, base, files, contentsToken, fetchImpl);
        const approval = createHash("sha256").update(JSON.stringify([
          1, open.project.id, open.record.name, open.record.base, diffHash, repository, base, head,
          draftFields.title, draftFields.body, commitMessage, draftFields.draft, baseSha, baseTree,
        ])).digest("hex");

        if (input.action === "preview") {
          return {
            approval,
            repository,
            base,
            head,
            title: draftFields.title,
            body: draftFields.body,
            commitMessage,
            draft: draftFields.draft,
            baseSha,
            files: files.map(({ bytes: _bytes, ...rest }) => rest),
          };
        }

        if (input.approved !== true || input.approval !== approval) {
          throw new AgentError("The diff, branch, or pull request details changed. Preview again before creating the pull request.");
        }

        if (saved && saved.approval === approval && saved.pullNumber !== null) {
          return { approval, repository, base, head, title: saved.title, publication: saved };
        }

        const existingHead = await githubBranchRef(repository, head, contentsToken, fetchImpl);
        let commitSha = saved && saved.approval === approval ? saved.commitSha : null;
        if (existingHead && existingHead !== commitSha) {
          throw new AgentError("Branch " + head + " already exists on GitHub. Choose a new branch name.");
        }

        const approvedAt = saved?.approval === approval ? saved.approvedAt : new Date().toISOString();
        if (!commitSha) {
          open.project.store.recordPullRequest(open.record.name, {
            approval, diffHash, repository, base, head, title: draftFields.title,
            baseSha, baseTree, commitSha: null, pullId: null, pullNumber: null, draft: draftFields.draft,
            url: null, approvedAt, createdAt: null,
          });
          commitSha = await githubCreatePatchCommit(repository, { baseSha, baseTree, message: commitMessage, files }, contentsToken, fetchImpl);
          open.project.store.recordPullRequest(open.record.name, {
            approval, diffHash, repository, base, head, title: draftFields.title,
            baseSha, baseTree, commitSha, pullId: null, pullNumber: null, draft: draftFields.draft,
            url: null, approvedAt, createdAt: null,
          });
        }

        if (!existingHead) {
          await githubCreatePatchRef(repository, head, commitSha, contentsToken, fetchImpl);
        }

        const existingPull = await githubFindPull(repository, base, head, approval, pullToken, fetchImpl, commitSha);
        const pull = existingPull.pull ?? await githubCreatePull(
          repository,
          { ...draftFields, body: githubPullBody(draftFields.body, approval) },
          pullToken,
          fetchImpl,
          commitSha,
        );
        const createdAt = new Date().toISOString();
        const record: AgentPullRequestRecord = {
          approval, diffHash, repository, base, head, title: draftFields.title,
          baseSha, baseTree, commitSha, pullId: pull.id, pullNumber: pull.number, draft: pull.draft,
          url: githubUrl(repository) + "/pull/" + pull.number, approvedAt, createdAt,
        };
        open.project.store.recordPullRequest(open.record.name, record);
        return { approval, repository, base, head, title: draftFields.title, publication: record };
      } catch (error) {
        if (error instanceof GitHubError) throw new AgentError(error.message);
        throw error;
      }
    });
  }

  /** Run the project's recorded checks inside the isolated copy under the local human actor. */
  async runChecks(workspace: string, session: string, singleCommand?: string): Promise<{ checks: AgentCheckRecord[] }> {
    return this.#use(workspace, session, async (open) => {
      const consent = open.project.store.consent();
      if (!consent) throw new AgentError("This project has no agent consent.");
      const recorded = await recordedChecks(open.project.checkout, consent.folders, this.#options.atlas ?? {});
      const allowed = new Set([
        ...recorded.filter(({ kind }) => approvedCheckKinds.has(kind)).map(({ command }) => command),
        ...open.project.store.approvedCommands(),
      ]);
      const targets = singleCommand
        ? (allowed.has(singleCommand) ? [singleCommand] : (() => { throw new AgentError("Only recorded checks or approved project commands can be run here."); })())
        : recorded.filter(({ kind }) => approvedCheckKinds.has(kind)).map(({ command }) => command);
      if (!targets.length) throw new AgentError("No recorded checks are available for this project. Import the code map first.");
      const lineEndings = await lineEndingSettings(open.project.checkout, open.project.paths.hooks);
      const scratch = privateDirectory(join(open.project.paths.tmp, open.record.name));
      const shellEnv = scrubbedShellEnvironment({ home: open.project.paths.home, tmp: scratch, gitConfig: open.project.paths.gitConfig, lineEndings },
        this.#options.sourceEnv);
      const shell = this.#options.shellPath ?? (process.platform === "win32" ? "cmd.exe" : "/bin/sh");
      const actor = resolveActor();
      for (const command of targets) {
        if (publishingCommand(command)) continue;
        const startedAt = performance.now();
        const argv = process.platform === "win32" ? [shell, "/d", "/s", "/c", command] : [shell, "-c", command];
        const child = Bun.spawn(argv, {
          cwd: open.record.worktree,
          env: shellEnv,
          stdin: "ignore",
          stdout: "pipe",
          stderr: "pipe",
        });
        const timeout = setTimeout(() => child.kill(), 120_000);
        let stdoutText = "";
        let stderrText = "";
        let exitCode = -1;
        try {
          [stdoutText, stderrText, exitCode] = await Promise.all([
            new Response(child.stdout).text(),
            new Response(child.stderr).text(),
            child.exited,
          ]);
        } finally {
          clearTimeout(timeout);
        }
        const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
        const combined = [stdoutText, stderrText].filter(Boolean).join("\n").split("\n").slice(-200).join("\n");
        const outputTail = Buffer.byteLength(combined) <= 16_384 ? combined : combined.slice(-16_384);
        const checkRecord: AgentCheckRecord = {
          id: randomUUID().slice(0, 16),
          callId: "user-" + randomUUID().slice(0, 12),
          command,
          status: exitCode === 0 ? "passed" : "failed",
          exitCode,
          durationMs,
          outputTail,
          actor,
          recordedAt: new Date().toISOString(),
        };
        await open.harness.commit(async (tx) => {
          const doc = await tx.doc(AgentChecksDoc, open.conversation.id);
          doc.records.push(checkRecord);
          if (doc.records.length > 50) doc.records = doc.records.slice(-50);
        }, context);
      }
      const checksDoc = await open.harness.snapshot(AgentChecksDoc, open.conversation.id, context);
      return { checks: checksDoc?.records.map((entry) => ({ ...entry })) ?? [] };
    });
  }

  /** Compact older conversation context. */
  async compact(workspace: string, session: string, instructions?: string): Promise<AgentSessionSummary> {
    return this.#use(workspace, session, async (open) => {
      this.#requireConsent(open);
      await open.conversation.compact(instructions, context);
      open.harness.resume();
      return this.#summary(open);
    });
  }

  /** Reset conversation context with an optional handoff note. */
  async reset(workspace: string, session: string, handoff?: string): Promise<AgentSessionSummary> {
    return this.#use(workspace, session, async (open) => {
      await open.conversation.reset(handoff, context);
      return this.#summary(open);
    });
  }

  /** Remove a queued follow-up or steer submission before it is placed. */
  async cancelQueued(workspace: string, session: string, submissionId: string): Promise<{ outcome: string; session: AgentSessionSummary }> {
    return this.#use(workspace, session, async (open) => {
      const outcome = await open.harness.abortSubmission(submissionId as never, context, open.conversation.id);
      return { outcome, session: await this.#summary(open) };
    });
  }

  async archive(workspace: string, session: string, archived: boolean): Promise<AgentSessionSummary> {
    const project = await this.#project(workspace);
    if (!project.store.session(session)) throw new AgentSessionMissingError(`No agent session ${session} exists for this project.`);
    project.store.setArchived(session, archived);
    return this.#use(workspace, session, async (open) => {
      open.record = project.store.session(session)!;
      return this.#summary(open);
    });
  }

  /** Delete a session: its transcript, its isolated copy, and its branch. */
  async remove(workspace: string, session: string): Promise<{ session: string; deleted: true }> {
    const project = await this.#project(workspace);
    const record = project.store.session(session);
    if (!record) throw new AgentSessionMissingError(`No agent session ${session} exists for this project.`);
    const open = await this.#session(workspace, session).catch((error: unknown) => {
      if (error instanceof AgentSessionMissingError) return undefined;
      throw error;
    });
    if (open) {
      // Stop the work, then close the session even if a stream is attached; the stream ends.
      await open.conversation.abort(context).catch(() => {});
      await this.#release(project, session);
    }
    await removeIsolatedCopy(project.checkout, record.worktree, record.branch, project.paths.hooks);
    await rm(join(project.paths.sessions, session), { recursive: true, force: true });
    await rm(join(project.paths.tmp, session), { recursive: true, force: true });
    project.store.removeSession(session);
    return { session, deleted: true };
  }

  /**
   * Attach to one session's events: a snapshot of the transcript, the live
   * run, the session's status, approvals, and plan, then Pi's event batches.
   * Every attachment starts with a fresh snapshot, so a client that reconnects
   * needs nothing else. Opening errors come before anything is sent.
   */
  async attach(workspace: string, session: string): Promise<AgentAttachment> {
    const open = await this.#session(workspace, session);
    open.uses++;
    const handles: { stop(): Promise<unknown> }[] = [];
    let released = false;
    const release = async () => {
      if (released) return;
      released = true;
      await Promise.allSettled(handles.map((handle) => handle.stop()));
      await this.#putBack(open);
    };
    try {
      const stream = await watchEvents(open.harness, open.conversation.id, context);
      handles.push(stream);
      const approvals = await open.harness.watchDoc(ApprovalsDoc, open.conversation.id, context);
      if (approvals) handles.push(approvals);
      const plan = await open.harness.watchDoc(PlanDoc, open.conversation.id, context);
      if (plan) handles.push(plan);
      const checksDoc = await open.harness.watchDoc(AgentChecksDoc, open.conversation.id, context);
      if (checksDoc) handles.push(checksDoc);
      const snapshot = {
        ...stream.snapshot, session: await this.#summary(open),
        approvals: approvals?.value?.approvals ?? [], plan: plan?.value ?? null,
        checks: checksDoc?.value?.records ?? [],
      };
      return {
        snapshot,
        start: (send) => {
          const status = async () => { if (!released) send("session", await this.#summary(open)); };
          stream.start(async (events) => {
            send("events", events);
            if (events.some(({ type }) => type === "run_start" || type === "run_end" || type === "snapshot" || type === "tool_execution_end")) await status();
          });
          approvals?.start(async (value) => { send("approvals", value?.approvals ?? []); await status(); });
          plan?.start(async (value) => { send("plan", value); await status(); });
          checksDoc?.start(async (value) => { send("checks", value?.records ?? []); await status(); });
        },
        closed: stream.closed.then(() => undefined),
        stop: release,
      };
    } catch (error) {
      await release();
      throw error;
    }
  }

  async #release(project: Project, session: string): Promise<void> {
    const key = this.#sessionKey(project, session);
    const opening = this.#open.get(key);
    if (!opening) return;
    this.#open.delete(key);
    await (await opening.catch(() => undefined))?.close();
  }

  /** Close one session, if this runtime has it open. Pending work resumes when it opens again. */
  async closeSession(workspace: string, session: string): Promise<void> {
    await this.#release(await this.#project(workspace), session);
  }

  async close(): Promise<void> {
    this.#closed = true;
    const sessions = [...this.#open.values()];
    this.#open.clear();
    await Promise.allSettled(sessions.map(async (opening) => (await opening).close()));
  }
}
