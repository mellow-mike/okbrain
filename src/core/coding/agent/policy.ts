// The command policy. A hook on Pi's tool task checks every call before its
// intent is recorded: that the project's consent still covers the session,
// file tool paths against the confinement, and commands against the project's
// policy, each as it is now. A command that needs an answer waits, with a
// pending approval in the conversation's own document, until the user decides
// or the run stops. A restart runs the hook again, which finds the same
// approval and waits for the same answer, so nothing runs without one.
import type { Context } from "@earendil-works/chord";
import type { ToolCall } from "@earendil-works/pi-ai";
import { defineDoc, defineExtension, hook, ToolTask, type ConversationId, type HookApi, type Session, type TaskId, type ToolExecutionResult } from "@earendil-works/pi-durable";
import { VERSION } from "../../version.ts";
import type { DockerWorkerConfig } from "../docker-worker.ts";
import { createHash } from "node:crypto";
import { PathRefusedError, type Confinement, type PathAccess } from "./confined-env.ts";
import type { ApprovalDecision, CommandPolicy } from "./state.ts";

export type CommandApproval = {
  id: string;
  callId: string;
  command: string;
  /** The model's own one-line reason, when it gave one. */
  reason: string | null;
  /** Where the command runs: the isolated copy's branch. */
  folder: string;
  requested: string;
  /** `stopped`: the run ended before anyone answered. */
  decision: ApprovalDecision | "stopped" | null;
  note: string | null;
  decided: string | null;
};
export type ApprovalState = { approvals: CommandApproval[] };

export const agentActor = `okb-agent/${VERSION}`;

export type AgentCheckRecord = {
  id: string;
  callId: string;
  command: string;
  status: "passed" | "failed" | "interrupted";
  exitCode: number | null;
  durationMs: number | null;
  outputTail: string;
  actor: string;
  recordedAt: string;
};
export type AgentChecksState = { records: AgentCheckRecord[] };

/** Checks the agent ran in this conversation, recorded under its own actor. */
export const AgentChecksDoc = defineDoc<AgentChecksState>({
  kind: "okb.agent.checks",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ records: [] }),
});

/** Command approvals of one conversation, pending and answered. */
export const ApprovalsDoc = defineDoc<ApprovalState>({
  kind: "okb.approvals",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ approvals: [] }),
});

const keptAnswers = 100;
export const maxDenialNote = 2000;

/**
 * One approval per tool task. The task survives a restart, so the ID does
 * too, and every call gets its own task, so a provider that reuses call IDs
 * across turns cannot run a new command under an earlier answer.
 */
export function approvalId(conversationId: ConversationId, taskId: TaskId, callId: string): string {
  return createHash("sha256").update(`${conversationId}\0${taskId}\0${callId}`).digest("hex").slice(0, 16);
}

export interface PolicyOptions {
  /** The session the conversation lives in, for recording and watching approvals. */
  session: () => Session;
  confinement: Confinement;
  /** Optional per-conversation confinement resolver (used by orchestrated work orders). */
  confinementFor?: (conversationId: ConversationId, context: Context) => Confinement | Promise<Confinement>;
  /** Configured hardened Docker worker for Automatic command execution. */
  dockerWorker?: DockerWorkerConfig;
  /** The project's policy as it is now, so a stricter choice applies at once. */
  policy: () => CommandPolicy;
  /** Whether the project's consent as it is now still covers this session's provider and model. */
  covered: () => boolean;
  /** Whether this exact command may run without asking. */
  approved: (command: string) => boolean | Promise<boolean>;
  /** The isolated copy's branch, shown with each approval. */
  folder: string;
  now?: () => Date;
}

const unicodeSpaces = /[  -   　]/gu;
/** Pi's own tool path normalisation, so the hook checks the path the tool will use. */
const toolPath = (path: string) => {
  const normalized = path.replace(unicodeSpaces, " ");
  return normalized.startsWith("@") ? normalized.slice(1) : normalized;
};

function outputTailFromResult(result: ToolExecutionResult): string {
  const combined = (result.content ?? [])
    .flatMap((item) => (item.type === "text" && item.text ? [item.text] : []))
    .join("\n");
  const tail = combined.split("\n").slice(-200).join("\n");
  return Buffer.byteLength(tail) <= 16_384 ? tail : tail.slice(-16_384);
}

function exitCodeFromResult(result: ToolExecutionResult): number | null {
  if (!result.isError) return 0;
  for (const diag of result.diagnostics ?? []) {
    const match = /Command exited with code (\d+)/u.exec(diag.message);
    if (match) return Number.parseInt(match[1]!, 10);
  }
  return null;
}

export function policyExtension(options: PolicyOptions) {
  const startedAt = new Map<string, number>();
  return defineExtension({
    name: "okbrain-agent-policy",
    hooks: [hook(ToolTask, {
      beforeTool: async (call, api, context) => {
        const decision = await checkCall(call, api, context, options);
        if (decision === undefined && call.name === "bash") startedAt.set(call.id, Date.now());
        return decision;
      },
      afterTool: async (call, result, api, context) => {
        if (call.name !== "bash") return undefined;
        const command = typeof call.arguments.command === "string" ? call.arguments.command : "";
        const begin = startedAt.get(call.id);
        startedAt.delete(call.id);
        const isCheck = /\b(test|typecheck|lint|check|build|tsc|pytest|vitest|jest)\b/u.test(command);
        if (!isCheck) return undefined;
        const record: AgentCheckRecord = {
          id: `cmd:${call.id}`,
          callId: call.id,
          command,
          status: result.isError ? "failed" : "passed",
          exitCode: exitCodeFromResult(result),
          durationMs: begin !== undefined ? Math.max(0, Date.now() - begin) : null,
          outputTail: outputTailFromResult(result),
          actor: agentActor,
          recordedAt: (options.now?.() ?? new Date()).toISOString(),
        };
        await options.session().commit(async (tx) => {
          const doc = await tx.doc(AgentChecksDoc, api.conversationId);
          const idx = doc.records.findIndex((item) => item.callId === call.id);
          if (idx >= 0) doc.records[idx] = record;
          else doc.records.push(record);
          if (doc.records.length > 100) doc.records.splice(0, doc.records.length - 100);
        }, context).catch(() => {});
        return undefined;
      },
    })],
  });
}

async function checkCall(call: ToolCall, api: HookApi, context: Context, options: PolicyOptions) {
  if (!options.covered())
    return { block: "okbrain stopped this call: the project's consent no longer covers this session's provider and model. The user can start a new task." };
  const access: PathAccess | undefined = call.name === "read" ? "read" : call.name === "write" || call.name === "edit" ? "write" : undefined;
  if (access) {
    const path = call.arguments.path;
    if (typeof path !== "string") return undefined;
    const activeConfinement = options.confinementFor ? await options.confinementFor(api.conversationId, context) : options.confinement;
    try { await activeConfinement.check(toolPath(path), access); }
    catch (error) {
      if (error instanceof PathRefusedError) return { block: error.message };
      throw error;
    }
    return undefined;
  }
  if (call.name !== "bash") return undefined;
  const command = typeof call.arguments.command === "string" ? call.arguments.command : "";
  const publishing = publishingCommand(command);
  if (publishing)
    return { block: `okbrain never lets the agent publish (${publishing}). The user reviews the diff and publishes it from okbrain.` };
  const policy = options.policy();
  if (policy === "automatic") {
    if (!options.dockerWorker)
      return { block: "Automatic commands need the container worker, which is not set up. Ask the user to choose Ask before commands." };
    return undefined;
  }
  if (await options.approved(command)) return undefined;
  const reason = typeof call.arguments.reason === "string" ? call.arguments.reason.trim().slice(0, 300) || null : null;
  const approval = await awaitApproval(api, call.id, command, reason, context, options);
  if (approval.decision === "allow-once" || approval.decision === "allow-always") return undefined;
  if (approval.decision === "stopped") return { block: "The run stopped before the user answered." };
  return { block: approval.note ? `The user denied this command: ${approval.note}` : "The user denied this command." };
}

const detached = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** Record a pending approval for this call, unless one exists, and wait for its answer. */
async function awaitApproval(
  api: HookApi, callId: string, command: string, reason: string | null, context: Context, options: PolicyOptions,
): Promise<CommandApproval> {
  const session = options.session();
  const { conversationId } = api;
  const id = approvalId(conversationId, api.taskId, callId);
  const saved = (await session.snapshot(ApprovalsDoc, conversationId, context))?.approvals.find((approval) => approval.id === id);
  // A task's call never changes, so a different command means the record is not this call's. A throw blocks the call.
  if (saved && saved.command !== command) throw new Error("okbrain refused a command that does not match its approval record.");
  const approval = saved ? detached(saved) : await session.commit(async (tx) => {
    const doc = await tx.doc(ApprovalsDoc, conversationId);
    const existing = doc.approvals.find((each) => each.id === id);
    if (existing) return detached(existing);
    const record: CommandApproval = {
      id, callId, command, reason, folder: options.folder, requested: (options.now?.() ?? new Date()).toISOString(),
      decision: null, note: null, decided: null,
    };
    doc.approvals.push(record);
    const answered = doc.approvals.filter((each) => each.decision !== null);
    if (answered.length > keptAnswers) {
      const drop = new Set(answered.slice(0, answered.length - keptAnswers).map((each) => each.id));
      doc.approvals = doc.approvals.filter((each) => !drop.has(each.id));
    }
    return record;
  }, context);
  if (approval.decision !== null) return approval;
  return waitForAnswer(session, conversationId, id, context);
}

async function waitForAnswer(session: Session, conversationId: ConversationId, id: string, context: Context): Promise<CommandApproval> {
  const watch = await session.watchDoc(ApprovalsDoc, conversationId, context);
  if (!watch) throw new Error("The approval record is missing.");
  return new Promise<CommandApproval>((resolve, reject) => {
    let settled = false;
    const finish = (action: () => void) => {
      if (settled) return;
      settled = true;
      context.abortSignal?.removeEventListener("abort", onAbort);
      void watch.stop();
      action();
    };
    const check = (value: Readonly<ApprovalState> | null) => {
      const approval = value?.approvals.find((each) => each.id === id);
      if (approval && approval.decision !== null) finish(() => resolve(detached(approval)));
    };
    const onAbort = () => finish(() => reject(context.abortSignal?.reason ?? new Error("aborted")));
    if (context.abortSignal?.aborted) return onAbort();
    context.abortSignal?.addEventListener("abort", onAbort, { once: true });
    check(watch.value);
    watch.start(async (value) => check(value));
    void watch.closed.then((end) => finish(() => reject(new Error(`The approval wait ended (${end.reason}).`))));
  });
}

/** Answer a pending approval. Returns the record, or undefined when none is pending under that ID. */
export async function answerApproval(
  session: Session, conversationId: ConversationId, id: string, decision: ApprovalDecision | "stopped", note: string | null, context: Context,
  now = new Date(),
): Promise<CommandApproval | undefined> {
  return session.commit(async (tx) => {
    const doc = await tx.doc(ApprovalsDoc, conversationId);
    const approval = doc.approvals.find((each) => each.id === id);
    if (!approval) return undefined;
    if (approval.decision !== null) return detached(approval);
    approval.decision = decision;
    approval.note = note?.trim().slice(0, maxDenialNote) || null;
    approval.decided = now.toISOString();
    return detached(approval);
  }, context);
}

/** Mark every pending approval as stopped, after a run ends without answers. */
export async function stopPendingApprovals(session: Session, conversationId: ConversationId, context: Context, now = new Date()): Promise<number> {
  return session.commit(async (tx) => {
    const doc = await tx.doc(ApprovalsDoc, conversationId);
    let stopped = 0;
    for (const approval of doc.approvals) {
      if (approval.decision !== null) continue;
      approval.decision = "stopped";
      approval.decided = now.toISOString();
      stopped++;
    }
    return stopped;
  }, context);
}

// ---------------------------------------------------------------------------
// Publishing commands. The agent never pushes or publishes, whatever the
// policy, approvals included. The shell also has no credentials to do it.

/** Words that run the rest of a command line as another command. */
const wrappers = new Set(["sudo", "doas", "env", "command", "exec", "nohup", "time", "nice", "ionice", "xargs", "timeout", "stdbuf", "caffeinate"]);
const shells = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish", "pwsh", "powershell", "cmd", "cmd.exe"]);
const gitOptionsWithValue = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path", "--config-env"]);
const packagePublishers = new Set(["npm", "pnpm", "yarn", "bun", "npx", "bunx"]);
const readOnlyGh = new Map<string, Set<string>>([
  ["pr", new Set(["view", "list", "diff", "status", "checks"])],
  ["issue", new Set(["view", "list", "status"])],
  ["repo", new Set(["view"])],
  ["run", new Set(["view", "list", "watch"])],
  ["search", new Set(["code", "commits", "issues", "prs", "repos"])],
]);

/** Split a command line into simple commands on control operators, with quotes respected. */
function simpleCommands(line: string): string[][] {
  const commands: string[][] = [];
  let words: string[] = [];
  let word = "";
  let started = false;
  let quote: "'" | "\"" | undefined;
  const endWord = () => {
    if (started) words.push(word);
    word = "";
    started = false;
  };
  const endCommand = () => {
    endWord();
    if (words.length) commands.push(words);
    words = [];
  };
  for (let index = 0; index < line.length; index++) {
    const char = line[index]!;
    if (quote) {
      if (char === quote) quote = undefined;
      else if (char === "\\" && quote === "\"" && index + 1 < line.length) word += line[++index];
      else word += char;
      continue;
    }
    if (char === "'" || char === "\"") { quote = char; started = true; continue; }
    if (char === "\\" && index + 1 < line.length) { word += line[++index]; started = true; continue; }
    if (/\s/u.test(char)) {
      if (char === "\n") endCommand();
      else endWord();
      continue;
    }
    if (";&|()`{}".includes(char) || (char === "$" && line[index + 1] === "(")) {
      endCommand();
      if (char === "$") index++;
      continue;
    }
    word += char;
    started = true;
  }
  endCommand();
  return commands;
}

function stripPrefix(words: string[]): string[] {
  let index = 0;
  for (;;) {
    const word = words[index];
    if (word === undefined) return [];
    if (/^[A-Za-z_][A-Za-z0-9_]*=/u.test(word)) { index++; continue; }
    const name = word.split(/[\\/]/u).at(-1)!;
    if (wrappers.has(name)) {
      index++;
      // Skip the wrapper's own options, such as `timeout 30` or `env -i`.
      while (words[index]?.startsWith("-") || /^\d+[smhd]?$/u.test(words[index] ?? "")) index++;
      continue;
    }
    return words.slice(index);
  }
}

function publishingIn(words: string[], depth: number): string | undefined {
  const command = stripPrefix(words);
  if (!command.length) return undefined;
  const name = command[0]!.split(/[\\/]/u).at(-1)!.toLowerCase().replace(/\.exe$/u, "");
  const rest = command.slice(1);
  if (shells.has(name) && depth < 3) {
    const flag = rest.findIndex((word) => ["-c", "-lc", "/c", "-command"].includes(word.toLowerCase()));
    const script = flag >= 0 ? rest[flag + 1] : undefined;
    if (script !== undefined) return publishingCommand(script, depth + 1);
  }
  if (name === "eval" && depth < 3) return publishingCommand(rest.join(" "), depth + 1);
  if (name === "git") {
    let index = 0;
    while (index < rest.length && rest[index]!.startsWith("-")) index += gitOptionsWithValue.has(rest[index]!) ? 2 : 1;
    const subcommand = rest[index];
    if (subcommand === "push" || subcommand === "send-email" || rest.slice(index).includes("push")) return "git push";
    return undefined;
  }
  if (name === "gh") {
    const [group, action] = rest;
    if (group === undefined || group.startsWith("-") || group === "help" || group === "status" || group === "version") return undefined;
    return readOnlyGh.get(group)?.has(action ?? "") ? undefined : `gh ${group}${action ? ` ${action}` : ""}`;
  }
  if (packagePublishers.has(name) && rest.some((word) => ["publish", "unpublish", "dist-tag", "deprecate", "owner"].includes(word))) return `${name} publish`;
  const first = rest.find((word) => !word.startsWith("-"));
  const pairs: Record<string, string[]> = {
    cargo: ["publish", "yank", "owner", "login"], twine: ["upload"], gem: ["push", "yank", "owner"], poetry: ["publish"], uv: ["publish"],
    flit: ["publish"], hatch: ["publish"], docker: ["push"], podman: ["push"], buildah: ["push"], helm: ["push"], vsce: ["publish"],
    ovsx: ["publish"], nuget: ["push"], mvn: ["deploy"], gradle: ["publish"], gradlew: ["publish"], wrangler: ["deploy", "publish"],
    vercel: ["deploy"], netlify: ["deploy"], fly: ["deploy"], flyctl: ["deploy"], firebase: ["deploy"],
  };
  if (name === "dotnet" && rest.includes("push")) return "dotnet nuget push";
  if (first !== undefined && pairs[name]?.includes(first)) return `${name} ${first}`;
  if ((name === "gradle" || name === "gradlew") && rest.some((word) => /^publish/u.test(word))) return `${name} publish`;
  return undefined;
}

/**
 * The publishing action a command line would take, or undefined. It reads
 * each simple command, through wrappers such as `env` and `sh -c`, and
 * errs on the side of refusing.
 */
export function publishingCommand(line: string, depth = 0): string | undefined {
  for (const words of simpleCommands(line)) {
    const found = publishingIn(words, depth);
    if (found) return found;
  }
  // A last check on the raw text catches forms the word splitter cannot see, such as a quoted script.
  if (/\bgit\b[^;&|\n]*\bpush\b/u.test(line)) return "git push";
  return undefined;
}
