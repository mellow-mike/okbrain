import type { JsonObject } from "@earendil-works/pi-durable";
import { defineDoc } from "@earendil-works/pi-durable";
import { VERSION } from "../../version.ts";

export const agentActor = `okb-agent/${VERSION}`;

export class AgentError extends Error {
  readonly status: number;
  readonly code?: string;
  constructor(message: string, status = 409, code?: string, options?: ErrorOptions) {
    super(message, options);
    this.status = status;
    this.code = code;
  }
}

export type AgentMode = "agent" | "plan" | "ask";
export const agentModes: readonly AgentMode[] = ["agent", "plan", "ask"];

export function isAgentMode(value: unknown): value is AgentMode {
  return value === "agent" || value === "plan" || value === "ask";
}

export type CommandPolicyMode = "ask" | "allow_approved" | "automatic";
export const commandPolicyModes: readonly CommandPolicyMode[] = ["ask", "allow_approved", "automatic"];

export function isCommandPolicyMode(value: unknown): value is CommandPolicyMode {
  return value === "ask" || value === "allow_approved" || value === "automatic";
}

export type AgentSessionStatus = "working" | "needs_approval" | "ready_for_review" | "interrupted" | "done";

export type ApprovalDecisionKind = "allow_once" | "allow_always" | "deny";

export function isApprovalDecisionKind(value: unknown): value is ApprovalDecisionKind {
  return value === "allow_once" || value === "allow_always" || value === "deny";
}

export interface AgentSessionDocState extends JsonObject {
  workspace: string;
  worktreePath: string;
  branch: string;
  baseCommit: string;
  title: string;
  mode: AgentMode;
  scopes: string[];
  commandPolicy: CommandPolicyMode;
  createdAt: string;
  updatedAt: string;
  archived: boolean;
  dirtyCheckout: boolean;
}

export const AgentSessionDoc = defineDoc<AgentSessionDocState>({
  kind: "okb.agent.session",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({
    workspace: "",
    worktreePath: "",
    branch: "",
    baseCommit: "",
    title: "",
    mode: "agent",
    scopes: ["."],
    commandPolicy: "ask",
    createdAt: "",
    updatedAt: "",
    archived: false,
    dirtyCheckout: false,
  }),
});

export interface PendingCommandApproval extends JsonObject {
  toolCallId: string;
  taskId: number;
  command: string;
  cwd: string;
  reason: string;
  requestedAt: string;
}

export interface RecordedApprovalDecision extends JsonObject {
  decision: ApprovalDecisionKind;
  note: string;
  decidedAt: string;
}

export interface AgentApprovalState extends JsonObject {
  pending: Record<string, PendingCommandApproval>;
  decisions: Record<string, RecordedApprovalDecision>;
}

export const AgentApprovalDoc = defineDoc<AgentApprovalState>({
  kind: "okb.agent.approvals",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ pending: {}, decisions: {} }),
});

export interface AgentPlanState extends JsonObject {
  status: "none" | "proposed" | "approved" | "rejected";
  title: string;
  summary: string;
  steps: string[];
  files: string[];
  checks: string[];
  proposedAt: string;
  decidedAt: string;
  note: string;
}

export const AgentPlanDoc = defineDoc<AgentPlanState>({
  kind: "okb.agent.plan",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({
    status: "none",
    title: "",
    summary: "",
    steps: [],
    files: [],
    checks: [],
    proposedAt: "",
    decidedAt: "",
    note: "",
  }),
});

export interface AgentCommandRecord extends JsonObject {
  toolCallId: string;
  command: string;
  cwd: string;
  status: "pending_approval" | "running" | "passed" | "failed" | "denied" | "refused" | "interrupted";
  exitCode: number | null;
  durationMs: number | null;
  outputTail: string;
  reason: string;
  startedAt: string;
  finishedAt: string;
}

export interface AgentCommandsState extends JsonObject {
  entries: AgentCommandRecord[];
}

export const AgentCommandsDoc = defineDoc<AgentCommandsState>({
  kind: "okb.agent.commands",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ entries: [] }),
});

export interface AgentCheckRecord extends JsonObject {
  id: string;
  toolCallId: string;
  command: string;
  status: "passed" | "failed" | "interrupted";
  exitCode: number | null;
  durationMs: number | null;
  outputTail: string;
  actor: string;
  recordedAt: string;
}

export interface AgentChecksState extends JsonObject {
  records: AgentCheckRecord[];
}

export const AgentChecksDoc = defineDoc<AgentChecksState>({
  kind: "okb.agent.checks",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ records: [] }),
});

export interface AgentWorkOrderEnvState extends JsonObject {
  worktreePath: string;
  scopes: string[];
  baseCommit: string;
  branch: string;
  mode: AgentMode;
}

export const AgentWorkOrderEnvDoc = defineDoc<AgentWorkOrderEnvState>({
  kind: "okb.agent.workorder-env",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({
    worktreePath: "",
    scopes: ["."],
    baseCommit: "",
    branch: "",
    mode: "agent",
  }),
});

export interface WorktreeDiffFile {
  path: string;
  status: "added" | "modified" | "deleted";
  additions: number;
  deletions: number;
  excluded: boolean;
  outsideScopes: boolean;
}

export interface WorktreeDiffResult {
  baseCommit: string;
  branch: string;
  hasChanges: boolean;
  files: WorktreeDiffFile[];
  diff: string;
  truncated: boolean;
}
