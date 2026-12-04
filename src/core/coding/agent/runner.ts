import { BACKGROUND_CONTEXT, withAbortSignal } from "@earendil-works/chord/context";
import type { AssistantMessage, ModelThinkingLevel, Usage } from "@earendil-works/pi-ai";
import { getSupportedThinkingLevels, type Models } from "@earendil-works/pi-ai/models";
import {
  AssistantEntry,
  createRegistry,
  Harness,
  LiveDoc,
  ROOT_CONVERSATION_ID,
  ToolResultEntry,
  UsageDoc,
  type Conversation,
  type EntryRecord,
  type HarnessInspection,
  type SettledSubmissionRecord,
  type SubmissionRecord,
  type UsageState,
} from "@earendil-works/pi-durable";
import { SqliteStorage } from "@earendil-works/pi-durable/storage/sqlite";
import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { chmod, lstat, mkdir, readFile, realpath, rm, stat, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { resolveActor } from "../../config.ts";
import { ensureExtensionCapableSqlite } from "../../engine/custom-sqlite.ts";
import type { AtlasLocation } from "../atlas/store.ts";
import type { DockerWorkerConfig } from "../docker-worker.ts";
import { codingProviders, type CodingProvider } from "../durable.ts";
import { budgetedModels, codingBudget, codingHistory, compactionPolicy, type CodingBudget, type RequestRouting } from "../history.ts";
import { orchestrationExtension } from "../orchestrator.ts";
import { openDurableDatabase } from "../sqlite.ts";
import {
  evaluateConsent,
  normalizeAgentScopes,
  requireCommandPolicy,
  requireDockerForAutomatic,
  type ConsentCheckResult,
  type ConsentRecord,
} from "./consent.ts";
import { ConfinedExecutionEnv, createConfinedExecutionEnv } from "./env.ts";
import { createMapTools } from "./map-tools.ts";
import { agentProviderKeyEnv, createAgentModels, resolveAgentCredential } from "./models.ts";
import { createPlanExtension, decideAgentPlan } from "./plan.ts";
import {
  createCommandPolicyExtension,
  loadRecordedChecks,
  recordApprovalDecision,
  type RecordedCheck,
} from "./policy.ts";
import { createAgentToolBundle, toolsForAgentMode } from "./tools.ts";
import {
  agentActor,
  AgentApprovalDoc,
  AgentChecksDoc,
  AgentCommandsDoc,
  AgentError,
  AgentPlanDoc,
  AgentSessionDoc,
  AgentWorkOrderEnvDoc,
  isAgentMode,
  type AgentApprovalState,
  type AgentCheckRecord,
  type AgentCommandRecord,
  type AgentMode,
  type AgentPlanState,
  type AgentSessionDocState,
  type AgentSessionStatus,
  type ApprovalDecisionKind,
  type CommandPolicyMode,
  type PendingCommandApproval,
  type WorktreeDiffResult,
} from "./types.ts";
import {
  agentStateRoot,
  createSessionWorktree,
  diffWorktree,
  discardAllWorktreeChanges,
  discardWorktreeFile,
  ensureSessionWorktree,
  projectHomePathFor,
  removeSessionWorktree,
  sessionTitleFromPrompt,
  sessionTmpPathFor,
  sessionTranscriptDirFor,
  validateAgentSessionName,
  workspaceProjectKey,
  worktreePathFor,
} from "./worktree.ts";

const backgroundContext = BACKGROUND_CONTEXT;
const requestIdPattern = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;

function isCodingProvider(value: string): value is CodingProvider {
  return (codingProviders as readonly string[]).includes(value);
}

function validateRequestId(requestId: string): string {
  if (!requestIdPattern.test(requestId)) {
    throw new AgentError("Use a request ID with letters, digits, dots, hyphens, or underscores (up to 128 characters).", 400, "INVALID_REQUEST_ID");
  }
  return requestId;
}

async function ensurePrivateDir(directory: string): Promise<void> {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const info = await lstat(directory);
  if (!info.isDirectory()) throw new AgentError("Agent storage path must be a directory.", 409);
  if (process.platform !== "win32" && (info.mode & 0o077) !== 0) {
    await chmod(directory, 0o700);
  }
}

function sqliteFiles(base: string): string[] {
  return [base, `${base}-wal`, `${base}-shm`, `${base}-journal`];
}

function acquireSessionLease(directory: string, session: string): Database {
  ensureExtensionCapableSqlite();
  const lease = new Database(join(directory, "owner.sqlite"));
  try {
    lease.exec("PRAGMA busy_timeout = 0; BEGIN IMMEDIATE");
    return lease;
  } catch (error) {
    lease.close();
    if ((error as { code?: string }).code === "SQLITE_BUSY") {
      throw new AgentError(`Agent session ${session} is already open in another process or request.`, 409, "SESSION_BUSY", { cause: error });
    }
    throw error;
  }
}

export interface WorkspaceConsentFile {
  consent: ConsentRecord | null;
  approvedCommands: string[];
}

function consentFilePath(stateDir: string | undefined, projectKey: string): string {
  return join(agentStateRoot(stateDir), projectKey, "consent.json");
}

export async function readWorkspaceConsent(stateDir: string | undefined, projectKey: string): Promise<WorkspaceConsentFile> {
  const path = consentFilePath(stateDir, projectKey);
  try {
    const raw = await readFile(path, "utf8");
    const parsed = JSON.parse(raw) as Partial<WorkspaceConsentFile>;
    return {
      consent: parsed.consent ?? null,
      approvedCommands: Array.isArray(parsed.approvedCommands)
        ? parsed.approvedCommands.filter((item): item is string => typeof item === "string" && item.length > 0)
        : [],
    };
  } catch {
    return { consent: null, approvedCommands: [] };
  }
}

export async function writeWorkspaceConsent(
  stateDir: string | undefined,
  projectKey: string,
  data: WorkspaceConsentFile,
): Promise<void> {
  const path = consentFilePath(stateDir, projectKey);
  await ensurePrivateDir(join(agentStateRoot(stateDir), projectKey));
  await writeFile(path, JSON.stringify(data, null, 2) + "\n", { mode: 0o600 });
  if (process.platform !== "win32") await chmod(path, 0o600);
}

export interface AgentSessionOptions {
  workspace: string;
  projectKey?: string;
  session: string;
  provider: string;
  model: string;
  thinkingLevel?: ModelThinkingLevel;
  mode?: AgentMode;
  scopes?: string[];
  commandPolicy?: CommandPolicyMode;
  title?: string;
}

export interface AgentDependencies {
  stateDir?: string;
  models?: Models;
  atlas?: AtlasLocation;
  apiKey?: string;
  routeKeys?: Partial<Record<CodingProvider, string | undefined>>;
  allowEnvKey?: boolean;
  dockerWorker?: DockerWorkerConfig;
  approvedCommands?: () => ReadonlySet<string>;
  onAlwaysAllow?: (command: string) => void | Promise<void>;
  onApprovalRequested?: (approval: PendingCommandApproval) => void | Promise<void>;
  onCommandCompleted?: (record: AgentCommandRecord, check?: AgentCheckRecord) => void | Promise<void>;
  shellPath?: string;
  sourceEnv?: NodeJS.ProcessEnv;
}

export interface AgentSessionInspection {
  session: string;
  projectKey: string;
  workspace: string;
  worktreePath: string;
  branch: string;
  baseCommit: string;
  title: string;
  mode: AgentMode;
  scopes: string[];
  commandPolicy: CommandPolicyMode;
  archived: boolean;
  dirtyCheckout: boolean;
  createdAt: string;
  updatedAt: string;
  status: AgentSessionStatus;
  provider: string;
  model: string;
  usage: UsageState;
  pendingApprovals: PendingCommandApproval[];
  plan: AgentPlanState;
  commands: AgentCommandRecord[];
  checks: AgentCheckRecord[];
  hasChanges: boolean;
  changedFiles: number;
}

export interface OpenAgentHandle {
  readonly session: string;
  readonly projectKey: string;
  readonly workspace: string;
  readonly worktreePath: string;
  readonly branch: string;
  readonly baseCommit: string;
  readonly provider: CodingProvider;
  readonly model: string;
  readonly harness: Harness;
  readonly storage: SqliteStorage;
  readonly conversation: Conversation;
  readonly env: ConfinedExecutionEnv;
  getSessionState(): Promise<AgentSessionDocState>;
  setMode(mode: AgentMode): Promise<void>;
  setPolicy(policy: CommandPolicyMode): Promise<void>;
  setTitle(title: string): Promise<void>;
  setArchived(archived: boolean): Promise<void>;
  submitMessage(input: {
    requestId: string;
    prompt: string;
    whenBusy?: "steer" | "followUp" | "reject";
  }): Promise<{ submissionId: number; requestId: string; wait: () => Promise<SettledSubmissionRecord> }>;
  resumePending(requestId?: string): Promise<SettledSubmissionRecord | undefined>;
  decideApproval(toolCallId: string, decision: ApprovalDecisionKind, note?: string): Promise<PendingCommandApproval | undefined>;
  decidePlan(decision: "approve" | "reject", note?: string, followUpRequestId?: string): Promise<{ plan: AgentPlanState; switchedToAgent: boolean; requestId?: string }>;
  abort(): Promise<void>;
  diff(): Promise<WorktreeDiffResult>;
  discard(filePath?: string): Promise<WorktreeDiffResult>;
  inspect(): Promise<AgentSessionInspection>;
  close(): Promise<void>;
}

function interruptedToolCallsFromEntries(entries: readonly EntryRecord[]): Set<string> {
  const interrupted = new Set<string>();
  for (const entry of entries) {
    if (!ToolResultEntry.is(entry)) continue;
    const message = entry.model?.[0];
    if (!message || message.role !== "toolResult" || !message.isError) continue;
    const diagnostics = (entry.data as { diagnostics?: { code?: string }[] } | undefined)?.diagnostics ?? [];
    if (diagnostics.some((diag) => diag.code === "interrupted")) {
      interrupted.add(message.toolCallId);
    }
  }
  return interrupted;
}

function mergeInterruptedState(
  commands: readonly AgentCommandRecord[],
  checks: readonly AgentCheckRecord[],
  entries: readonly EntryRecord[],
): { commands: AgentCommandRecord[]; checks: AgentCheckRecord[]; hasInterruptedTool: boolean } {
  const interruptedCalls = interruptedToolCallsFromEntries(entries);
  const mergedCommands = commands.map((entry) =>
    interruptedCalls.has(entry.toolCallId) && entry.status !== "interrupted"
      ? {
          ...entry,
          status: "interrupted" as const,
          reason: "Interrupted before completion. It was not run again.",
        }
      : { ...entry },
  );
  const mergedChecks = checks.map((record) =>
    interruptedCalls.has(record.toolCallId)
      ? { ...record, status: "interrupted" as const }
      : { ...record },
  );
  for (const callId of interruptedCalls) {
    const command = mergedCommands.find((item) => item.toolCallId === callId);
    if (command && !mergedChecks.some((item) => item.toolCallId === callId)) {
      if (/\b(test|typecheck|lint|check|build|tsc|pytest|vitest|jest)\b/u.test(command.command)) {
        mergedChecks.push({
          id: `cmd:${callId}`,
          toolCallId: callId,
          command: command.command,
          status: "interrupted",
          exitCode: null,
          durationMs: null,
          outputTail: command.outputTail,
          actor: agentActor,
          recordedAt: new Date().toISOString(),
        });
      }
    }
  }
  return {
    commands: mergedCommands,
    checks: mergedChecks,
    hasInterruptedTool: interruptedCalls.size > 0,
  };
}

export function deriveSessionStatus(input: {
  inspection: HarnessInspection;
  approvals: AgentApprovalState;
  plan: AgentPlanState;
  hasChanges: boolean;
  lastSubmission?: SubmissionRecord;
  hasInterruptedTool: boolean;
}): AgentSessionStatus {
  const pendingCount = Object.keys(input.approvals.pending).length;
  const activeWork = input.inspection.tasks.length > 0
    || input.inspection.submissions.some((submission) => submission.status === "queued" || submission.status === "placed");
  if (activeWork) {
    return pendingCount > 0 ? "needs_approval" : "working";
  }
  if (pendingCount > 0 || input.plan.status === "proposed") {
    return "needs_approval";
  }
  if (input.hasChanges) {
    return "ready_for_review";
  }
  if (input.lastSubmission?.status === "unanswered" || input.hasInterruptedTool) {
    return "interrupted";
  }
  return "done";
}

function extractAnswerText(entries: readonly EntryRecord[], answerId: number | undefined): {
  text: string;
  usage?: Usage;
  stopReason?: AssistantMessage["stopReason"];
} {
  if (answerId === undefined) return { text: "" };
  const entry = entries.find((candidate) => candidate.id === answerId);
  const message = entry && AssistantEntry.is(entry) ? entry.model?.[0] : undefined;
  if (!message || message.role !== "assistant") return { text: "" };
  const text = message.content
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("");
  return { text, usage: message.usage, stopReason: message.stopReason };
}

export async function openAgentHandle(
  options: AgentSessionOptions,
  dependencies: AgentDependencies = {},
  create = true,
): Promise<OpenAgentHandle> {
  validateAgentSessionName(options.session);
  if (!isCodingProvider(options.provider)) {
    throw new AgentError(`Unsupported coding provider: ${options.provider}.`, 400, "INVALID_PROVIDER");
  }
  const provider: CodingProvider = options.provider;
  const mode: AgentMode = options.mode ?? "agent";
  if (!isAgentMode(mode)) {
    throw new AgentError("Choose a valid agent mode: agent, plan, or ask.", 400, "INVALID_MODE");
  }
  const requestedPolicy = requireCommandPolicy(options.commandPolicy ?? "ask");
  requireDockerForAutomatic(requestedPolicy, dependencies.dockerWorker);
  const requestedScopes = normalizeAgentScopes(options.scopes);

  const canonicalWorkspace = await realpath(options.workspace).catch((error) => {
    throw new AgentError("The coding workspace path could not be opened.", 409, "WORKSPACE_MISSING", { cause: error });
  });
  const projectKey = options.projectKey ?? workspaceProjectKey(canonicalWorkspace);
  const transcriptDir = sessionTranscriptDirFor(dependencies.stateDir, projectKey, options.session);
  const transcriptFile = join(transcriptDir, "transcript.sqlite");
  const deletingMarker = join(transcriptDir, "deleting");

  if (create) {
    await ensurePrivateDir(transcriptDir);
  } else {
    const info = await stat(transcriptDir).catch(() => undefined);
    if (!info?.isDirectory()) {
      throw new AgentError(`Coding agent session ${options.session} does not exist.`, 404, "SESSION_MISSING");
    }
  }

  const lease = acquireSessionLease(transcriptDir, options.session);
  let database: ReturnType<typeof openDurableDatabase> | undefined;
  let storage: SqliteStorage | undefined;
  let harness: Harness | undefined;
  let confinedEnv: ConfinedExecutionEnv | undefined;
  let closed = false;

  const cleanupOnError = async () => {
    try { await harness?.close(backgroundContext); } catch { /* ignore */ }
    try { await storage?.close(backgroundContext); } catch { /* ignore */ }
    try { await database?.close(); } catch { /* ignore */ }
    try { await confinedEnv?.cleanup(backgroundContext); } catch { /* ignore */ }
    lease.close();
  };

  try {
    const markedDeleting = await stat(deletingMarker).then(() => true, () => false);
    if (markedDeleting) {
      throw new AgentError(`Finish deleting agent session ${options.session} before opening it.`, 409, "SESSION_DELETING");
    }
    const hasTranscript = await stat(transcriptFile).then(() => true, () => false);
    if (!hasTranscript && !create) {
      throw new AgentError(`Coding agent session ${options.session} does not exist.`, 404, "SESSION_MISSING");
    }

    database = openDurableDatabase(transcriptFile, create);
    storage = await SqliteStorage.open(database);

    const models = dependencies.models ?? createAgentModels(provider, {
      apiKey: dependencies.apiKey,
      allowEnvKey: dependencies.allowEnvKey,
      routeKeys: dependencies.routeKeys,
    });
    const modelInfo = models.getModel(provider, options.model);
    if (!modelInfo) {
      throw new AgentError(`Pi 1.0 does not list model ${options.model} for ${provider}.`, 400, "UNKNOWN_MODEL");
    }
    if (options.thinkingLevel !== undefined && !getSupportedThinkingLevels(modelInfo).includes(options.thinkingLevel)) {
      throw new AgentError("The selected model does not support this reasoning level.", 400, "INVALID_THINKING");
    }
    const budget: CodingBudget = codingBudget(modelInfo);
    const history = codingHistory(budget);
    const routing: RequestRouting = {};
    const affinity = createHash("sha256")
      .update(JSON.stringify([canonicalWorkspace, projectKey, options.session, provider, options.model]))
      .digest("hex");

    let activeWorktreePath = "";
    let activeBaseCommit = "";
    let activeBranch = "";
    let activeScopes = [...requestedScopes];
    let activePolicy: CommandPolicyMode = requestedPolicy;
    let activeScrubbedEnv: Record<string, string> = {};
    let activeRecordedChecks: RecordedCheck[] = [];

    const existingRoot = await storage.conversation(ROOT_CONVERSATION_ID, backgroundContext);
    let initialSessionDoc: AgentSessionDocState | undefined;

    if (!existingRoot) {
      if (!create) {
        throw new AgentError(`Coding agent session ${options.session} does not exist.`, 404, "SESSION_MISSING");
      }
      const title = options.title?.trim() || sessionTitleFromPrompt(options.session);
      const targetWorktreePath = worktreePathFor(dependencies.stateDir, projectKey, options.session);
      const createdWorktree = await createSessionWorktree({
        workspace: canonicalWorkspace,
        worktreePath: targetWorktreePath,
        title,
      });
      activeWorktreePath = createdWorktree.worktreePath;
      activeBaseCommit = createdWorktree.baseCommit;
      activeBranch = createdWorktree.branch;
      const now = new Date().toISOString();
      initialSessionDoc = {
        workspace: canonicalWorkspace,
        worktreePath: activeWorktreePath,
        branch: activeBranch,
        baseCommit: activeBaseCommit,
        title,
        mode,
        scopes: activeScopes,
        commandPolicy: activePolicy,
        createdAt: now,
        updatedAt: now,
        archived: false,
        dirtyCheckout: createdWorktree.dirtyCheckout,
      };
    }

    const projectHomeDir = projectHomePathFor(dependencies.stateDir, projectKey);
    const sessionTmpDir = sessionTmpPathFor(dependencies.stateDir, projectKey, options.session);

    const buildEnv = async (worktreeRoot: string, scopes: readonly string[], policy: CommandPolicyMode) => {
      return createConfinedExecutionEnv({
        worktreeRoot,
        permittedScopes: scopes,
        projectHomeDir,
        sessionTmpDir,
        commandPolicy: policy,
        dockerWorker: dependencies.dockerWorker,
        sourceEnv: dependencies.sourceEnv,
        shellPath: dependencies.shellPath,
      });
    };

    const toolBundle = createAgentToolBundle({
      getScrubbedEnv: () => activeScrubbedEnv,
      getWorktreePath: () => activeWorktreePath,
    });
    const mapTools = createMapTools({
      workspace: canonicalWorkspace,
      getWorktreePath: () => activeWorktreePath,
      getBaseCommit: () => activeBaseCommit,
      getScopes: () => activeScopes,
      atlas: dependencies.atlas,
    });
    const planExt = createPlanExtension();
    const policyExt = createCommandPolicyExtension({
      getHarness: () => {
        if (!harness) throw new AgentError("Agent harness is not open.", 409);
        return harness;
      },
      getPolicy: () => activePolicy,
      getApprovedCommands: () => dependencies.approvedCommands?.() ?? new Set<string>(),
      getRecordedChecks: () => activeRecordedChecks,
      getWorktreePath: () => activeWorktreePath,
      dockerWorker: dependencies.dockerWorker,
      onAlwaysAllow: dependencies.onAlwaysAllow,
      onApprovalRequested: dependencies.onApprovalRequested,
      onCommandCompleted: dependencies.onCommandCompleted,
    });

    const registry = createRegistry();
    registry.install(history);
    registry.install(toolBundle.codingToolsExtension);
    registry.install(toolBundle.agentCoreExtension);
    registry.install(mapTools.extension);
    registry.install(planExt.extension);
    registry.install(policyExt);
    registry.install(orchestrationExtension);

    const workOrderEnvs = new Map<string, ConfinedExecutionEnv>();

    harness = await Harness.open(
      storage,
      {
        models: budgetedModels(models, budget, affinity, routing),
        registry,
        settings: { compaction: compactionPolicy(budget), toolExecution: "sequential" },
        env: async (target, envContext) => {
          const workOrder = await target.read.snapshot(AgentWorkOrderEnvDoc, target.conversationId, envContext);
          if (workOrder?.worktreePath) {
            const key = `${workOrder.worktreePath}\0${workOrder.scopes.join(",")}\0${activePolicy}`;
            let cached = workOrderEnvs.get(key);
            if (!cached) {
              const built = await buildEnv(workOrder.worktreePath, workOrder.scopes, activePolicy);
              cached = built.env;
              workOrderEnvs.set(key, cached);
            }
            return cached;
          }
          return confinedEnv;
        },
      },
      backgroundContext,
    );

    let conversation: Conversation;
    if (existingRoot) {
      conversation = (await harness.conversation(ROOT_CONVERSATION_ID, backgroundContext))!;
      const savedDoc = await harness.snapshot(AgentSessionDoc, conversation.id, backgroundContext);
      if (!savedDoc || !savedDoc.worktreePath) {
        throw new AgentError(`Session ${options.session} is not a coding agent session.`, 409, "INVALID_AGENT_SESSION");
      }
      if (savedDoc.workspace !== canonicalWorkspace) {
        throw new AgentError(`Coding agent session ${options.session} belongs to a different workspace.`, 409, "WORKSPACE_MISMATCH");
      }
      const agent = await conversation.agent(backgroundContext);
      if (agent.model?.provider !== provider || agent.model.modelId !== options.model) {
        throw new AgentError(`Coding agent session ${options.session} belongs to a different provider or model.`, 409, "MODEL_MISMATCH");
      }
      activeWorktreePath = await ensureSessionWorktree({
        worktreePath: savedDoc.worktreePath,
        baseCommit: savedDoc.baseCommit,
      });
      activeBaseCommit = savedDoc.baseCommit;
      activeBranch = savedDoc.branch;
      activeScopes = options.scopes ? [...requestedScopes] : normalizeAgentScopes(savedDoc.scopes);
      activePolicy = options.commandPolicy ?? savedDoc.commandPolicy;
      requireDockerForAutomatic(activePolicy, dependencies.dockerWorker);
    } else {
      const extensions = [
        history,
        toolBundle.codingToolsExtension,
        toolBundle.agentCoreExtension,
        mapTools.extension,
        planExt.extension,
        policyExt,
      ];
      const tools = toolsForAgentMode(mode, toolBundle, mapTools.tools, planExt.submitPlan);
      conversation = await harness.root(backgroundContext, {
        agent: {
          model: { provider, modelId: options.model },
          cwd: activeWorktreePath,
          ...(options.thinkingLevel !== undefined ? { thinkingLevel: options.thinkingLevel } : {}),
          extensions,
          tools,
        },
        init: async (tx, id) => {
          const doc = await tx.doc(AgentSessionDoc, id);
          Object.assign(doc, initialSessionDoc!);
        },
      });
    }

    const builtRootEnv = await buildEnv(activeWorktreePath, activeScopes, activePolicy);
    confinedEnv = builtRootEnv.env;
    activeScrubbedEnv = builtRootEnv.scrubbedEnv;
    activeRecordedChecks = await loadRecordedChecks(canonicalWorkspace, activeScopes, dependencies.atlas).catch(() => []);

    const rebuildRootEnv = async () => {
      const rebuilt = await buildEnv(activeWorktreePath, activeScopes, activePolicy);
      const previous = confinedEnv;
      confinedEnv = rebuilt.env;
      activeScrubbedEnv = rebuilt.scrubbedEnv;
      await previous?.cleanup(backgroundContext).catch(() => {});
    };

    const getSessionState = async (): Promise<AgentSessionDocState> => {
      const snap = await harness!.snapshot(AgentSessionDoc, conversation.id, backgroundContext);
      if (!snap) throw new AgentError("Agent session metadata is unavailable.", 409);
      return snap;
    };

    const setMode = async (nextMode: AgentMode): Promise<void> => {
      if (!isAgentMode(nextMode)) throw new AgentError("Invalid agent mode.", 400);
      const tools = toolsForAgentMode(nextMode, toolBundle, mapTools.tools, planExt.submitPlan);
      await conversation.configure({ tools }, backgroundContext);
      await harness!.commit(async (tx) => {
        const doc = await tx.doc(AgentSessionDoc, conversation.id);
        doc.mode = nextMode;
        doc.updatedAt = new Date().toISOString();
      }, backgroundContext);
    };

    const setPolicy = async (nextPolicy: CommandPolicyMode): Promise<void> => {
      requireDockerForAutomatic(nextPolicy, dependencies.dockerWorker);
      activePolicy = nextPolicy;
      await rebuildRootEnv();
      await harness!.commit(async (tx) => {
        const doc = await tx.doc(AgentSessionDoc, conversation.id);
        doc.commandPolicy = nextPolicy;
        doc.updatedAt = new Date().toISOString();
      }, backgroundContext);
    };

    const setTitle = async (title: string): Promise<void> => {
      const cleaned = title.trim().replace(/\s+/gu, " ").slice(0, 80);
      if (!cleaned) throw new AgentError("Enter a non-empty session title.", 400);
      await harness!.commit(async (tx) => {
        const doc = await tx.doc(AgentSessionDoc, conversation.id);
        doc.title = cleaned;
        doc.updatedAt = new Date().toISOString();
      }, backgroundContext);
    };

    const setArchived = async (archived: boolean): Promise<void> => {
      await harness!.commit(async (tx) => {
        const doc = await tx.doc(AgentSessionDoc, conversation.id);
        doc.archived = archived;
        doc.updatedAt = new Date().toISOString();
      }, backgroundContext);
    };

    const submitMessage = async (input: {
      requestId: string;
      prompt: string;
      whenBusy?: "steer" | "followUp" | "reject";
    }) => {
      const requestId = validateRequestId(input.requestId);
      const prompt = input.prompt.trim();
      if (!prompt) throw new AgentError("Enter a task or message.", 400);
      if (Buffer.byteLength(prompt, "utf8") > 32 * 1024) {
        throw new AgentError("Message exceeds the 32 KiB limit.", 400);
      }
      if (!dependencies.models && !resolveAgentCredential(provider, dependencies)) {
        throw new AgentError(
          dependencies.allowEnvKey === false
            ? `Set a project API key to use ${provider} with the coding agent.`
            : `Set ${agentProviderKeyEnv(provider)} to use ${provider} with the coding agent.`,
          409,
          "MISSING_CREDENTIAL",
        );
      }
      const existingSubmission = await storage!.submissionByRequest(conversation.id, requestId, backgroundContext);
      if (existingSubmission) {
        const sub = await harness!.submission(existingSubmission.id, backgroundContext);
        if (!sub) throw new AgentError(`Saved request ${requestId} could not be reopened.`, 409);
        return {
          submissionId: existingSubmission.id,
          requestId,
          wait: () => sub.wait(backgroundContext),
        };
      }
      const submission = await conversation.submit(
        {
          type: "input",
          content: prompt,
          requestId,
          whenBusy: input.whenBusy ?? "steer",
        },
        backgroundContext,
      );
      await harness!.commit(async (tx) => {
        const doc = await tx.doc(AgentSessionDoc, conversation.id);
        doc.updatedAt = new Date().toISOString();
      }, backgroundContext).catch(() => {});
      return {
        submissionId: submission.id,
        requestId,
        wait: () => submission.wait(backgroundContext),
      };
    };

    const resumePending = async (requestId?: string): Promise<SettledSubmissionRecord | undefined> => {
      if (requestId) {
        const existing = await storage!.submissionByRequest(conversation.id, requestId, backgroundContext);
        if (!existing) return undefined;
        if (existing.status === "done" || existing.status === "unanswered") {
          return existing as SettledSubmissionRecord;
        }
        const sub = await harness!.submission(existing.id, backgroundContext);
        if (!sub) return undefined;
        return sub.wait(backgroundContext);
      }
      const inspection = await harness!.inspect(backgroundContext);
      const pendingSub = inspection.submissions.find((sub) => sub.conversationId === conversation.id);
      if (pendingSub) {
        const sub = await harness!.submission(pendingSub.id, backgroundContext);
        if (sub) return sub.wait(backgroundContext);
      }
      if (inspection.tasks.length > 0) {
        harness!.resume();
        await conversation.waitForIdle(backgroundContext);
      }
      return undefined;
    };

    const decideApproval = async (
      toolCallId: string,
      decision: ApprovalDecisionKind,
      note?: string,
    ): Promise<PendingCommandApproval | undefined> => {
      const { pending } = await recordApprovalDecision(
        harness!,
        conversation.id,
        toolCallId,
        decision,
        note,
        backgroundContext,
      );
      if (decision === "allow_always" && pending?.command) {
        await dependencies.onAlwaysAllow?.(pending.command);
      }
      return pending;
    };

    const decidePlan = async (
      decision: "approve" | "reject",
      note?: string,
      followUpRequestId?: string,
    ): Promise<{ plan: AgentPlanState; switchedToAgent: boolean; requestId?: string }> => {
      const updated = await decideAgentPlan(harness!, conversation.id, decision, note, backgroundContext);
      if (decision === "approve") {
        await setMode("agent");
        if (followUpRequestId) {
          const text = note?.trim()
            ? `The plan is approved. Proceed with these notes: ${note.trim()}`
            : "The plan is approved. Implement the checklist in the isolated copy and verify your changes.";
          await submitMessage({ requestId: followUpRequestId, prompt: text, whenBusy: "followUp" });
          return { plan: updated, switchedToAgent: true, requestId: followUpRequestId };
        }
        return { plan: updated, switchedToAgent: true };
      }
      if (followUpRequestId) {
        const text = note?.trim()
          ? `Revise the plan with this feedback: ${note.trim()}`
          : "Revise the plan before making changes.";
        await submitMessage({ requestId: followUpRequestId, prompt: text, whenBusy: "followUp" });
        return { plan: updated, switchedToAgent: false, requestId: followUpRequestId };
      }
      return { plan: updated, switchedToAgent: false };
    };

    const abort = async (): Promise<void> => {
      await conversation.abort(backgroundContext);
    };

    const diff = async (): Promise<WorktreeDiffResult> => {
      return diffWorktree(activeWorktreePath, activeBaseCommit, activeBranch, activeScopes);
    };

    const discard = async (filePath?: string): Promise<WorktreeDiffResult> => {
      const inspection = await harness!.inspect(backgroundContext);
      if (inspection.tasks.length > 0) {
        throw new AgentError("Stop the active run before discarding worktree changes.", 409, "SESSION_BUSY");
      }
      if (filePath) {
        await discardWorktreeFile(activeWorktreePath, activeBaseCommit, filePath);
      } else {
        await discardAllWorktreeChanges(activeWorktreePath, activeBaseCommit);
      }
      await harness!.commit(async (tx) => {
        const doc = await tx.doc(AgentSessionDoc, conversation.id);
        doc.updatedAt = new Date().toISOString();
      }, backgroundContext);
      return diff();
    };

    const inspect = async (): Promise<AgentSessionInspection> => {
      const [sessionDoc, approvals, plan, commandsDoc, checksDoc, usage, inspection, contextView, diffResult] = await Promise.all([
        getSessionState(),
        harness!.snapshot(AgentApprovalDoc, conversation.id, backgroundContext),
        harness!.snapshot(AgentPlanDoc, conversation.id, backgroundContext),
        harness!.snapshot(AgentCommandsDoc, conversation.id, backgroundContext),
        harness!.snapshot(AgentChecksDoc, conversation.id, backgroundContext),
        harness!.usage(backgroundContext),
        harness!.inspect(backgroundContext),
        conversation.context(backgroundContext),
        diff(),
      ]);
      const approvalState: AgentApprovalState = approvals ?? { pending: {}, decisions: {} };
      const planState: AgentPlanState = plan ?? AgentPlanDoc.definition.initial();
      const merged = mergeInterruptedState(
        commandsDoc?.entries ?? [],
        checksDoc?.records ?? [],
        contextView.entries,
      );
      const recentSubs = await storage!.scanSubmissions({ conversationId: conversation.id }, 200, undefined, backgroundContext);
      const lastSubmission = recentSubs.items.at(-1);
      const status = deriveSessionStatus({
        inspection,
        approvals: approvalState,
        plan: planState,
        hasChanges: diffResult.hasChanges,
        lastSubmission,
        hasInterruptedTool: merged.hasInterruptedTool,
      });

      return {
        session: options.session,
        projectKey,
        workspace: sessionDoc.workspace,
        worktreePath: activeWorktreePath,
        branch: sessionDoc.branch,
        baseCommit: sessionDoc.baseCommit,
        title: sessionDoc.title,
        mode: sessionDoc.mode,
        scopes: [...activeScopes],
        commandPolicy: activePolicy,
        archived: sessionDoc.archived,
        dirtyCheckout: sessionDoc.dirtyCheckout,
        createdAt: sessionDoc.createdAt,
        updatedAt: sessionDoc.updatedAt,
        status,
        provider,
        model: options.model,
        usage,
        pendingApprovals: Object.values(approvalState.pending),
        plan: planState,
        commands: merged.commands,
        checks: merged.checks,
        hasChanges: diffResult.hasChanges,
        changedFiles: diffResult.files.length,
      };
    };

    const close = async (): Promise<void> => {
      if (closed) return;
      closed = true;
      try { await harness?.close(backgroundContext); } finally {
        try { await storage?.close(backgroundContext); } finally {
          try { await confinedEnv?.cleanup(backgroundContext); } finally {
            for (const env of workOrderEnvs.values()) {
              await env.cleanup(backgroundContext).catch(() => {});
            }
            lease.close();
          }
        }
      }
    };

    return {
      session: options.session,
      projectKey,
      workspace: canonicalWorkspace,
      worktreePath: activeWorktreePath,
      branch: activeBranch,
      baseCommit: activeBaseCommit,
      provider,
      model: options.model,
      harness,
      storage,
      conversation,
      get env() {
        return confinedEnv!;
      },
      getSessionState,
      setMode,
      setPolicy,
      setTitle,
      setArchived,
      submitMessage,
      resumePending,
      decideApproval,
      decidePlan,
      abort,
      diff,
      discard,
      inspect,
      close,
    };
  } catch (error) {
    await cleanupOnError();
    if (error instanceof AgentError) throw error;
    throw new AgentError(
      error instanceof Error ? error.message : `Could not open coding agent session ${options.session}.`,
      409,
      "SESSION_OPEN_FAILED",
      { cause: error },
    );
  }
}

export interface RunAgentRequestOptions extends AgentSessionOptions {
  requestId: string;
  prompt?: string;
  consent?: boolean;
  approveToolCallId?: string;
  alwaysAllowToolCallId?: string;
  denyToolCallId?: string;
  denyNote?: string;
  approvePlan?: boolean;
  pauseOnApproval?: boolean;
  signal?: AbortSignal;
}

export type RunAgentResult = {
  session: string;
  requestId: string;
  worktreePath: string;
  branch: string;
  baseCommit: string;
  mode: AgentMode;
  status: "done" | "needs_approval" | "unanswered" | "plan_proposed";
  text: string;
  stopReason?: AssistantMessage["stopReason"];
  reason?: string;
  usage: UsageState;
  pendingApprovals: PendingCommandApproval[];
  plan: AgentPlanState;
  diff: WorktreeDiffResult;
  checks: AgentCheckRecord[];
  commands: AgentCommandRecord[];
};

export async function checkOrUpdateWorkspaceConsent(options: {
  stateDir?: string;
  projectKey: string;
  provider: string;
  model: string;
  scopes: string[];
  commandPolicy: CommandPolicyMode;
  consent?: boolean;
}): Promise<{ file: WorkspaceConsentFile; check: ConsentCheckResult }> {
  const saved = await readWorkspaceConsent(options.stateDir, options.projectKey);
  const current = {
    provider: options.provider,
    model: options.model,
    scopes: options.scopes,
    commandPolicy: options.commandPolicy,
  };
  const check = evaluateConsent(current, saved.consent);
  if (check.required) {
    if (!options.consent) {
      throw new AgentError(
        `Consent is required before the agent can work on this repository (${check.reasons.join(", ")}). Pass --consent to confirm provider, model, permitted directories, and command policy.`,
        409,
        "CONSENT_REQUIRED",
      );
    }
    const updated: WorkspaceConsentFile = {
      consent: {
        ...current,
        consentedAt: new Date().toISOString(),
        actor: resolveActor(),
      },
      approvedCommands: saved.approvedCommands,
    };
    await writeWorkspaceConsent(options.stateDir, options.projectKey, updated);
    return { file: updated, check: { required: false, reasons: [], stricterPolicyOnly: false } };
  }
  if (check.stricterPolicyOnly && saved.consent) {
    const updated: WorkspaceConsentFile = {
      consent: { ...saved.consent, commandPolicy: options.commandPolicy },
      approvedCommands: saved.approvedCommands,
    };
    await writeWorkspaceConsent(options.stateDir, options.projectKey, updated);
    return { file: updated, check };
  }
  return { file: saved, check };
}

/** Run or resume a coding agent session from the CLI or programmatic tests. */
export async function runAgentSession(
  options: RunAgentRequestOptions,
  dependencies: AgentDependencies = {},
): Promise<RunAgentResult> {
  validateAgentSessionName(options.session);
  validateRequestId(options.requestId);
  const canonicalWorkspace = await realpath(options.workspace).catch((error) => {
    throw new AgentError("The coding workspace path could not be opened.", 409, "WORKSPACE_MISSING", { cause: error });
  });
  const projectKey = options.projectKey ?? workspaceProjectKey(canonicalWorkspace);
  const scopes = normalizeAgentScopes(options.scopes);
  const commandPolicy = requireCommandPolicy(options.commandPolicy ?? "ask");
  requireDockerForAutomatic(commandPolicy, dependencies.dockerWorker);

  const hasDecision = Boolean(
    options.approveToolCallId || options.alwaysAllowToolCallId || options.denyToolCallId || options.approvePlan,
  );
  const isCreate = options.prompt !== undefined && !hasDecision;

  const checked = await checkOrUpdateWorkspaceConsent({
    stateDir: dependencies.stateDir,
    projectKey,
    provider: options.provider,
    model: options.model,
    scopes,
    commandPolicy,
    consent: options.consent,
  });
  let consentFile: WorkspaceConsentFile = checked.file;
  const approvedSet = new Set<string>(consentFile.approvedCommands);
  const pauseOnApproval = options.pauseOnApproval ?? false;
  let pausedForApproval: PendingCommandApproval | undefined;
  let handleRef: OpenAgentHandle | undefined;

  const handle = await openAgentHandle(
    {
      ...options,
      workspace: canonicalWorkspace,
      projectKey,
      scopes,
      commandPolicy,
      title: options.title ?? (options.prompt ? sessionTitleFromPrompt(options.prompt) : undefined),
    },
    {
      ...dependencies,
      approvedCommands: () => {
        const merged = new Set<string>(approvedSet);
        for (const cmd of dependencies.approvedCommands?.() ?? []) merged.add(cmd);
        return merged;
      },
      onAlwaysAllow: async (command) => {
        approvedSet.add(command);
        if (consentFile) {
          consentFile = {
            ...consentFile,
            approvedCommands: [...approvedSet].sort(),
          };
          await writeWorkspaceConsent(dependencies.stateDir, projectKey, consentFile);
        }
        await dependencies.onAlwaysAllow?.(command);
      },
      onApprovalRequested: async (approval) => {
        await dependencies.onApprovalRequested?.(approval);
        if (pauseOnApproval) {
          pausedForApproval = approval;
          if (handleRef) {
            void handleRef.harness.close(backgroundContext).catch(() => {});
          }
        }
      },
    },
    isCreate,
  );
  handleRef = handle;

  const onAbort = () => {
    void handle.abort().catch(() => {});
  };
  options.signal?.addEventListener("abort", onAbort, { once: true });

  try {
    if (options.approveToolCallId) {
      await handle.decideApproval(options.approveToolCallId, "allow_once");
    } else if (options.alwaysAllowToolCallId) {
      await handle.decideApproval(options.alwaysAllowToolCallId, "allow_always");
    } else if (options.denyToolCallId) {
      await handle.decideApproval(options.denyToolCallId, "deny", options.denyNote);
    }

    if (options.approvePlan) {
      await handle.decidePlan("approve", options.prompt, options.requestId);
    }

    let settled: SettledSubmissionRecord | undefined;
    try {
      if (options.approvePlan) {
        settled = await handle.resumePending(options.requestId);
      } else if (options.prompt !== undefined && !hasDecision) {
        const submitted = await handle.submitMessage({
          requestId: options.requestId,
          prompt: options.prompt,
          whenBusy: "reject",
        });
        settled = await submitted.wait();
      } else {
        settled = await handle.resumePending(options.requestId);
      }
    } catch (error) {
      if (!pausedForApproval) throw error;
    }

    if (pausedForApproval) {
      const diff = await diffWorktree(handle.worktreePath, handle.baseCommit, handle.branch, scopes);
      return {
        session: handle.session,
        requestId: options.requestId,
        worktreePath: handle.worktreePath,
        branch: handle.branch,
        baseCommit: handle.baseCommit,
        mode: options.mode ?? "agent",
        status: "needs_approval",
        text: "",
        usage: UsageDoc.definition.initial(),
        pendingApprovals: [pausedForApproval],
        plan: AgentPlanDoc.definition.initial(),
        diff,
        checks: [],
        commands: [],
      };
    }

    const inspection = await handle.inspect();
    const contextView = await handle.conversation.context(backgroundContext);
    const diff = await handle.diff();

    if (settled?.status === "unanswered") {
      return {
        session: handle.session,
        requestId: options.requestId,
        worktreePath: handle.worktreePath,
        branch: handle.branch,
        baseCommit: handle.baseCommit,
        mode: inspection.mode,
        status: "unanswered",
        text: "",
        reason: settled.reason ?? "The coding agent request did not complete.",
        usage: inspection.usage,
        pendingApprovals: inspection.pendingApprovals,
        plan: inspection.plan,
        diff,
        checks: inspection.checks,
        commands: inspection.commands,
      };
    }

    const answer = extractAnswerText(contextView.entries, settled?.status === "done" ? settled.answer : undefined);
    const finalStatus = inspection.plan.status === "proposed"
      ? "plan_proposed"
      : inspection.pendingApprovals.length > 0
        ? "needs_approval"
        : "done";

    return {
      session: handle.session,
      requestId: options.requestId,
      worktreePath: handle.worktreePath,
      branch: handle.branch,
      baseCommit: handle.baseCommit,
      mode: inspection.mode,
      status: finalStatus,
      text: answer.text,
      stopReason: answer.stopReason,
      usage: inspection.usage,
      pendingApprovals: inspection.pendingApprovals,
      plan: inspection.plan,
      diff,
      checks: inspection.checks,
      commands: inspection.commands,
    };
  } finally {
    options.signal?.removeEventListener("abort", onAbort);
    await handle.close();
  }
}

export async function deleteAgentSession(options: {
  workspace: string;
  projectKey?: string;
  session: string;
  stateDir?: string;
  worktreePath?: string;
  branch?: string;
}): Promise<{ deleted: true; session: string }> {
  validateAgentSessionName(options.session);
  const canonicalWorkspace = await realpath(options.workspace).catch(() => options.workspace);
  const projectKey = options.projectKey ?? workspaceProjectKey(canonicalWorkspace);
  const transcriptDir = sessionTranscriptDirFor(options.stateDir, projectKey, options.session);
  const tmpDir = sessionTmpPathFor(options.stateDir, projectKey, options.session);
  const defaultWorktree = worktreePathFor(options.stateDir, projectKey, options.session);

  let worktreePath = options.worktreePath ?? defaultWorktree;
  let branch = options.branch ?? "";

  const dirExists = await stat(transcriptDir).then((info) => info.isDirectory(), () => false);
  if (dirExists) {
    const lease = acquireSessionLease(transcriptDir, options.session);
    try {
      const deletingMarker = join(transcriptDir, "deleting");
      await writeFile(deletingMarker, new Date().toISOString(), { mode: 0o600 });

      const transcriptFile = join(transcriptDir, "transcript.sqlite");
      if (!branch && (await stat(transcriptFile).then(() => true, () => false))) {
        let db: ReturnType<typeof openDurableDatabase> | undefined;
        let storage: SqliteStorage | undefined;
        try {
          db = openDurableDatabase(transcriptFile, false);
          storage = await SqliteStorage.open(db);
          const harness = await Harness.open(
            storage,
            { models: createAgentModels("openai", { allowEnvKey: false }), registry: createRegistry() },
            backgroundContext,
          );
          try {
            const snap = await harness.snapshot(AgentSessionDoc, ROOT_CONVERSATION_ID, backgroundContext);
            if (snap?.worktreePath) worktreePath = snap.worktreePath;
            if (snap?.branch) branch = snap.branch;
          } finally {
            await harness.close(backgroundContext);
          }
        } catch {
          // Proceed with cleanup even if the transcript was partially written.
        } finally {
          await storage?.close(backgroundContext).catch(() => {});
          await db?.close().catch(() => {});
        }
      }

      await removeSessionWorktree(canonicalWorkspace, worktreePath, branch);
      for (const file of sqliteFiles(transcriptFile)) {
        await unlink(file).catch(() => {});
      }
      await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
      await unlink(deletingMarker).catch(() => {});
    } finally {
      lease.close();
    }
    await rm(transcriptDir, { recursive: true, force: true }).catch(() => {});
  } else {
    await removeSessionWorktree(canonicalWorkspace, worktreePath, branch);
    await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }

  return { deleted: true, session: options.session };
}

export async function waitForAgentLiveReady(
  handle: OpenAgentHandle,
  signal?: AbortSignal,
): Promise<void> {
  const ctx = signal ? withAbortSignal(signal, backgroundContext) : backgroundContext;
  await handle.harness.snapshot(LiveDoc, handle.conversation.id, ctx);
}
