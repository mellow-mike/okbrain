import type { Context } from "@earendil-works/chord";
import {
  defineExtension,
  hook,
  ToolTask,
  type ConversationId,
  type Extension,
  type Harness,
  type ToolExecutionResult,
} from "@earendil-works/pi-durable";
import { basename } from "node:path";
import { Atlas, AtlasMissingError, type AtlasLocation } from "../atlas/store.ts";
import { trackedAmong } from "../atlas/scan.ts";
import type { CommandTool } from "../atlas/packages.ts";
import type { DockerWorkerConfig } from "../docker-worker.ts";
import { excludedPath } from "../repository-context.ts";
import {
  agentActor,
  AgentApprovalDoc,
  AgentChecksDoc,
  AgentCommandsDoc,
  type AgentCheckRecord,
  type AgentCommandRecord,
  type ApprovalDecisionKind,
  type CommandPolicyMode,
  type PendingCommandApproval,
  type RecordedApprovalDecision,
} from "./types.ts";

export interface RecordedCheck {
  id: string;
  package: string;
  kind: CommandTool["kind"];
  name: string;
  cwd: string;
  argv: string[];
  command: string;
  source: { path: string; line: number };
}

const simpleShellToken = /^[a-zA-Z0-9_./:@%+=,-]+$/u;
const gitFlagsWithArg = new Set([
  "-C",
  "-c",
  "--git-dir",
  "--work-tree",
  "--namespace",
  "--super-prefix",
  "--config-env",
  "--exec-path",
]);
const shellBinaries = new Set(["sh", "bash", "zsh", "dash", "ksh", "ash", "fish"]);
const wrapperBinaries = new Set(["command", "builtin", "exec", "nohup", "time", "nice", "sudo", "doas"]);
const envFlagsWithArg = new Set(["-u", "--unset", "-C", "--chdir", "-S", "--split-string"]);

function quoteShellArg(arg: string): string {
  if (arg.length > 0 && simpleShellToken.test(arg)) return arg;
  return `'${arg.replaceAll("'", "'\\''")}'`;
}

export function formatCommandArgv(argv: readonly string[]): string {
  return argv.map(quoteShellArg).join(" ");
}

export function exactCommandMatches(command: string, approved: ReadonlySet<string>): boolean {
  return approved.has(command);
}

interface ParsedSegment {
  tokens: string[];
  nestedPayloads: string[];
}

function splitShellSegments(input: string): ParsedSegment[] {
  const segments: ParsedSegment[] = [];
  let tokens: string[] = [];
  let nestedPayloads: string[] = [];
  let current = "";
  let inToken = false;
  let quote: "'" | '"' | null = null;

  const pushToken = () => {
    if (inToken) {
      tokens.push(current);
      current = "";
      inToken = false;
    }
  };

  const pushSegment = () => {
    pushToken();
    if (tokens.length > 0 || nestedPayloads.length > 0) {
      segments.push({ tokens, nestedPayloads });
      tokens = [];
      nestedPayloads = [];
    }
  };

  for (let index = 0; index < input.length; index++) {
    const ch = input[index]!;
    const next = input[index + 1];

    if (quote === "'") {
      if (ch === "'") {
        quote = null;
      } else {
        current += ch;
        inToken = true;
      }
      continue;
    }

    if (ch === "\\" && next !== undefined) {
      current += next;
      inToken = true;
      index++;
      continue;
    }

    if (ch === "$" && next === "(") {
      let depth = 1;
      let cursor = index + 2;
      let innerQuote: "'" | '"' | null = null;
      while (cursor < input.length && depth > 0) {
        const inner = input[cursor]!;
        if (innerQuote === "'") {
          if (inner === "'") innerQuote = null;
        } else if (innerQuote === '"') {
          if (inner === "\\" && cursor + 1 < input.length) cursor++;
          else if (inner === '"') innerQuote = null;
        } else if (inner === "'" || inner === '"') {
          innerQuote = inner;
        } else if (inner === "\\" && cursor + 1 < input.length) {
          cursor++;
        } else if (inner === "(") {
          depth++;
        } else if (inner === ")") {
          depth--;
        }
        if (depth > 0) cursor++;
      }
      nestedPayloads.push(input.slice(index + 2, cursor));
      inToken = true;
      index = cursor;
      continue;
    }

    if (ch === "`") {
      let cursor = index + 1;
      while (cursor < input.length && input[cursor] !== "`") {
        if (input[cursor] === "\\" && cursor + 1 < input.length) cursor++;
        cursor++;
      }
      nestedPayloads.push(input.slice(index + 1, cursor));
      inToken = true;
      index = cursor;
      continue;
    }

    if (quote === '"') {
      if (ch === '"') {
        quote = null;
      } else {
        current += ch;
        inToken = true;
      }
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      inToken = true;
      continue;
    }

    if (ch === ";" || ch === "\n" || ch === "|" || ch === "&" || ch === "(" || ch === ")") {
      pushSegment();
      if ((ch === "&" && next === "&") || (ch === "|" && (next === "|" || next === "&"))) {
        index++;
      }
      continue;
    }

    if (/\s/u.test(ch)) {
      pushToken();
      continue;
    }

    current += ch;
    inToken = true;
  }

  pushSegment();
  return segments;
}

function normalizedBinary(token: string): string {
  const base = basename(token.replaceAll("\\", "/")).toLowerCase();
  return base.endsWith(".exe") ? base.slice(0, -4) : base;
}

function inspectSimpleCommand(rawTokens: readonly string[], depth: number): { refused: boolean; reason?: string } {
  let index = 0;
  while (index < rawTokens.length) {
    const token = rawTokens[index]!;
    if (/^[a-zA-Z_][a-zA-Z0-9_]*=/u.test(token)) {
      index++;
      continue;
    }
    const bin = normalizedBinary(token);
    if (bin === "env") {
      index++;
      while (index < rawTokens.length) {
        const arg = rawTokens[index]!;
        if (arg === "--") {
          index++;
          break;
        }
        if (envFlagsWithArg.has(arg)) {
          index += 2;
          continue;
        }
        if (arg.startsWith("-") || /^[a-zA-Z_][a-zA-Z0-9_]*=/u.test(arg)) {
          index++;
          continue;
        }
        break;
      }
      continue;
    }
    if (wrapperBinaries.has(bin)) {
      index++;
      while (index < rawTokens.length && rawTokens[index]!.startsWith("-")) {
        if (rawTokens[index] === "--") {
          index++;
          break;
        }
        index++;
      }
      continue;
    }
    if (bin === "xargs") {
      index++;
      while (index < rawTokens.length && rawTokens[index]!.startsWith("-")) {
        const flag = rawTokens[index]!;
        index += ["-I", "-L", "-n", "-P", "-d", "-E", "-s"].includes(flag) ? 2 : 1;
      }
      continue;
    }
    break;
  }

  if (index >= rawTokens.length) return { refused: false };
  const binary = normalizedBinary(rawTokens[index]!);
  const args = rawTokens.slice(index + 1);

  if (shellBinaries.has(binary) && depth < 4) {
    for (let cursor = 0; cursor < args.length; cursor++) {
      const arg = args[cursor]!;
      if (arg === "-c" || /^-[a-zA-Z]*c[a-zA-Z]*$/u.test(arg)) {
        const payload = args[cursor + 1];
        if (payload) {
          const nested = checkPublishingRecursive(payload, depth + 1);
          if (nested.refused) return nested;
        }
      }
    }
  }

  if (binary === "git") {
    let cursor = 0;
    while (cursor < args.length) {
      const arg = args[cursor]!;
      if (arg === "--") {
        cursor++;
        break;
      }
      if (gitFlagsWithArg.has(arg)) {
        cursor += 2;
        continue;
      }
      if (arg.startsWith("-")) {
        cursor++;
        continue;
      }
      break;
    }
    const subcommand = args[cursor]?.toLowerCase();
    if (subcommand === "push" || subcommand === "send-email") {
      return {
        refused: true,
        reason: `Command refused by publishing policy: "git ${subcommand}" is forbidden in every mode. Use okbrain's Publish review flow instead.`,
      };
    }
    return { refused: false };
  }

  if (binary === "gh") {
    const nonFlags = args.filter((arg) => !arg.startsWith("-")).map((arg) => arg.toLowerCase());
    const [group, action] = nonFlags;
    if (
      (group === "pr" && action && ["create", "merge", "edit", "close", "reopen", "review", "comment", "ready"].includes(action))
      || (group === "release" && action && ["create", "upload", "edit", "delete"].includes(action))
      || (group === "issue" && action && ["create", "comment", "close", "edit"].includes(action))
      || (group === "repo" && action && ["create", "delete", "edit", "fork"].includes(action))
      || (group === "gist" && action && ["create", "edit", "delete"].includes(action))
    ) {
      return {
        refused: true,
        reason: `Command refused by publishing policy: "gh ${group} ${action}" is forbidden in every mode. Use okbrain's Publish review flow instead.`,
      };
    }
    return { refused: false };
  }

  const firstSub = args.find((arg) => !arg.startsWith("-"))?.toLowerCase();
  if (["npm", "pnpm", "yarn", "bun"].includes(binary) && firstSub && ["publish", "unpublish", "deprecate", "dist-tag"].includes(firstSub)) {
    return {
      refused: true,
      reason: `Command refused by publishing policy: "${binary} ${firstSub}" is forbidden in every mode.`,
    };
  }
  if (binary === "cargo" && firstSub && ["publish", "yank"].includes(firstSub)) {
    return {
      refused: true,
      reason: `Command refused by publishing policy: "cargo ${firstSub}" is forbidden in every mode.`,
    };
  }
  if (binary === "twine" && firstSub === "upload") {
    return {
      refused: true,
      reason: `Command refused by publishing policy: "twine upload" is forbidden in every mode.`,
    };
  }
  if (["poetry", "uv", "flit", "pdm", "hatch", "helm"].includes(binary) && firstSub === "publish") {
    return {
      refused: true,
      reason: `Command refused by publishing policy: "${binary} publish" is forbidden in every mode.`,
    };
  }
  if (["gem", "docker", "podman", "nerdctl", "helm"].includes(binary) && firstSub === "push") {
    return {
      refused: true,
      reason: `Command refused by publishing policy: "${binary} push" is forbidden in every mode.`,
    };
  }
  if (binary === "dotnet") {
    const nonFlags = args.filter((arg) => !arg.startsWith("-")).map((arg) => arg.toLowerCase());
    if (nonFlags[0] === "nuget" && nonFlags[1] === "push") {
      return {
        refused: true,
        reason: `Command refused by publishing policy: "dotnet nuget push" is forbidden in every mode.`,
      };
    }
  }
  if ((binary === "mvn" || binary === "mvnw") && args.some((arg) => arg.toLowerCase() === "deploy")) {
    return {
      refused: true,
      reason: `Command refused by publishing policy: "${binary} deploy" is forbidden in every mode.`,
    };
  }
  if ((binary === "gradle" || binary === "gradlew") && args.some((arg) => /^publish/iu.test(arg))) {
    return {
      refused: true,
      reason: `Command refused by publishing policy: "${binary} publish" is forbidden in every mode.`,
    };
  }

  return { refused: false };
}

function checkPublishingRecursive(command: string, depth: number): { refused: boolean; reason?: string } {
  if (depth > 4) return { refused: false };
  const segments = splitShellSegments(command);
  for (const segment of segments) {
    for (const payload of segment.nestedPayloads) {
      const nested = checkPublishingRecursive(payload, depth + 1);
      if (nested.refused) return nested;
    }
    const checked = inspectSimpleCommand(segment.tokens, depth);
    if (checked.refused) return checked;
  }
  return { refused: false };
}

export function isPublishingCommand(command: string): { refused: boolean; reason?: string } {
  return checkPublishingRecursive(command, 0);
}

export async function loadRecordedChecks(
  workspace: string,
  scopes: readonly string[],
  location: AtlasLocation = {},
): Promise<RecordedCheck[]> {
  let atlas: Atlas;
  try {
    atlas = Atlas.open(workspace, location);
  } catch (error) {
    if (error instanceof AtlasMissingError) return [];
    throw error;
  }
  const includes = (path: string) => scopes.some((scope) => scope === "." || path === scope || path.startsWith(`${scope}/`));
  const checks: RecordedCheck[] = [];
  try {
    using statement = atlas.prepare<{
      id: string;
      root: string;
      kind: CommandTool["kind"];
      name: string;
      cwd: string;
      argv: string;
      source_path: string;
      source_line: number;
    }>(`SELECT t.id, p.root, t.kind, t.name, t.cwd, t.argv, t.source_path, t.source_line FROM tools t
        JOIN packages p ON p.id = t.package ORDER BY t.source_path, t.source_line, t.id`);
    for (const row of statement.iterate()) {
      if (!includes(row.source_path) || excludedPath(row.source_path)) continue;
      const argv = JSON.parse(row.argv) as string[];
      if (!Array.isArray(argv) || argv.length === 0 || !argv.every((part) => typeof part === "string")) continue;
      checks.push({
        id: row.id,
        package: row.root,
        kind: row.kind,
        name: row.name,
        cwd: row.cwd,
        argv,
        command: formatCommandArgv(argv),
        source: { path: row.source_path, line: row.source_line },
      });
      if (checks.length >= 128) break;
    }
  } finally {
    atlas.close();
  }
  if (checks.length === 0) return checks;
  const tracked = await trackedAmong(workspace, checks.map(({ source }) => source.path));
  return checks.filter(({ source }) => tracked.has(source.path));
}

export async function recordApprovalDecision(
  harness: Harness,
  conversationId: ConversationId,
  toolCallId: string,
  decision: ApprovalDecisionKind,
  note: string | undefined,
  context: Context,
): Promise<{ pending: PendingCommandApproval | undefined; recorded: RecordedApprovalDecision }> {
  const decidedAt = new Date().toISOString();
  const recorded: RecordedApprovalDecision = {
    decision,
    note: (note ?? "").trim(),
    decidedAt,
  };
  let pending: PendingCommandApproval | undefined;
  await harness.commit(async (tx) => {
    const doc = await tx.doc(AgentApprovalDoc, conversationId);
    const existing = doc.pending[toolCallId];
    if (existing) {
      pending = {
        toolCallId: existing.toolCallId,
        taskId: existing.taskId,
        command: existing.command,
        cwd: existing.cwd,
        reason: existing.reason,
        requestedAt: existing.requestedAt,
      };
    }
    delete doc.pending[toolCallId];
    doc.decisions[toolCallId] = recorded;
  }, context);
  return { pending, recorded };
}

async function waitForApprovalDecision(
  harness: Harness,
  conversationId: ConversationId,
  toolCallId: string,
  context: Context,
): Promise<RecordedApprovalDecision> {
  const state = await harness.documentState(AgentApprovalDoc, conversationId, context);
  if (!state) throw new Error("Approval document is unavailable for this conversation.");
  const existing = state.value?.decisions?.[toolCallId];
  if (existing) {
    state.dispose();
    return existing;
  }
  return await new Promise<RecordedApprovalDecision>((resolveDecision, rejectDecision) => {
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      unsubscribe();
      state.dispose();
      context.abortSignal?.removeEventListener("abort", onAbort);
      fn();
    };
    const onAbort = () => {
      const reason = context.abortSignal?.reason ?? new Error("Command approval wait aborted.");
      finish(() => rejectDecision(reason instanceof Error ? reason : new Error(String(reason))));
    };
    const unsubscribe = state.subscribe((value) => {
      const decision = value?.decisions?.[toolCallId];
      if (decision) {
        finish(() => resolveDecision(decision));
      }
    });
    if (context.abortSignal?.aborted) {
      onAbort();
      return;
    }
    context.abortSignal?.addEventListener("abort", onAbort, { once: true });
    const latest = state.value?.decisions?.[toolCallId];
    if (latest) {
      finish(() => resolveDecision(latest));
    }
  });
}

function outputTailFromResult(result: ToolExecutionResult): string {
  const parts: string[] = [];
  for (const item of result.content ?? []) {
    if (item.type === "text" && item.text) parts.push(item.text);
  }
  const combined = parts.join("\n");
  const lines = combined.split("\n");
  const tail = lines.slice(-200).join("\n");
  return Buffer.byteLength(tail) <= 16_384 ? tail : tail.slice(-16_384);
}

function parseExitCode(result: ToolExecutionResult): number | null {
  if (!result.isError) return 0;
  for (const diagnostic of result.diagnostics ?? []) {
    const match = /Command exited with code (\d+)/u.exec(diagnostic.message);
    if (match) return Number.parseInt(match[1]!, 10);
  }
  return null;
}

export interface CommandPolicyExtensionOptions {
  getHarness: () => Harness;
  getPolicy: () => CommandPolicyMode;
  getApprovedCommands: () => ReadonlySet<string>;
  getRecordedChecks: () => readonly RecordedCheck[];
  getWorktreePath: () => string;
  dockerWorker?: DockerWorkerConfig;
  onAlwaysAllow?: (command: string) => void | Promise<void>;
  onApprovalRequested?: (approval: PendingCommandApproval) => void | Promise<void>;
  onCommandCompleted?: (record: AgentCommandRecord, check?: AgentCheckRecord) => void | Promise<void>;
}

export function createCommandPolicyExtension(options: CommandPolicyExtensionOptions): Extension {
  const startTimes = new Map<string, number>();

  const upsertCommandLog = async (
    conversationId: ConversationId,
    entry: AgentCommandRecord,
    context: Context,
  ): Promise<void> => {
    const harness = options.getHarness();
    await harness.commit(async (tx) => {
      const doc = await tx.doc(AgentCommandsDoc, conversationId);
      const index = doc.entries.findIndex((item) => item.toolCallId === entry.toolCallId);
      if (index >= 0) doc.entries[index] = entry;
      else doc.entries.push(entry);
      if (doc.entries.length > 200) doc.entries.splice(0, doc.entries.length - 200);
    }, context).catch(() => {});
  };

  return defineExtension({
    name: "okbrain-agent-command-policy",
    hooks: [
      hook(ToolTask, {
        beforeTool: async (call, api, context) => {
          if (call.name !== "bash") return undefined;
          const command = typeof call.arguments.command === "string" ? call.arguments.command : "";
          const cwd = options.getWorktreePath();
          const now = new Date().toISOString();

          const publishing = isPublishingCommand(command);
          if (publishing.refused) {
            await upsertCommandLog(
              api.conversationId,
              {
                toolCallId: call.id,
                command,
                cwd,
                status: "refused",
                exitCode: null,
                durationMs: 0,
                outputTail: "",
                reason: publishing.reason ?? "Publishing command refused.",
                startedAt: now,
                finishedAt: now,
              },
              context,
            );
            return { block: publishing.reason ?? "Publishing command refused." };
          }

          const policy = options.getPolicy();
          if (policy === "automatic") {
            if (!options.dockerWorker) {
              const reason = "Automatic command execution requires a configured hardened Docker worker.";
              await upsertCommandLog(
                api.conversationId,
                {
                  toolCallId: call.id,
                  command,
                  cwd,
                  status: "refused",
                  exitCode: null,
                  durationMs: 0,
                  outputTail: "",
                  reason,
                  startedAt: now,
                  finishedAt: now,
                },
                context,
              );
              return { block: reason };
            }
            startTimes.set(call.id, Date.now());
            await upsertCommandLog(
              api.conversationId,
              {
                toolCallId: call.id,
                command,
                cwd,
                status: "running",
                exitCode: null,
                durationMs: null,
                outputTail: "",
                reason: "automatic",
                startedAt: now,
                finishedAt: "",
              },
              context,
            );
            return undefined;
          }

          const approvedSet = new Set<string>(options.getApprovedCommands());
          if (policy === "allow_approved") {
            for (const check of options.getRecordedChecks()) {
              if (check.cwd === "." || check.cwd === "") {
                approvedSet.add(check.command);
              }
            }
          }

          if (exactCommandMatches(command, approvedSet)) {
            startTimes.set(call.id, Date.now());
            await upsertCommandLog(
              api.conversationId,
              {
                toolCallId: call.id,
                command,
                cwd,
                status: "running",
                exitCode: null,
                durationMs: null,
                outputTail: "",
                reason: "approved",
                startedAt: now,
                finishedAt: "",
              },
              context,
            );
            return undefined;
          }

          const harness = options.getHarness();
          const currentDoc = await api.snapshot(AgentApprovalDoc, api.conversationId, context);
          let decision = currentDoc?.decisions?.[call.id];
          if (!decision) {
            const existingPending = currentDoc?.pending?.[call.id];
            const pending: PendingCommandApproval = existingPending ?? {
              toolCallId: call.id,
              taskId: api.taskId,
              command,
              cwd,
              reason: policy === "allow_approved"
                ? "Command is not an exact match for an approved project command."
                : "Project policy asks before running commands.",
              requestedAt: now,
            };
            if (!existingPending) {
              await harness.commit(async (tx) => {
                const doc = await tx.doc(AgentApprovalDoc, api.conversationId);
                if (!doc.decisions[call.id] && !doc.pending[call.id]) {
                  doc.pending[call.id] = pending;
                }
              }, context);
            }
            await upsertCommandLog(
              api.conversationId,
              {
                toolCallId: call.id,
                command,
                cwd,
                status: "pending_approval",
                exitCode: null,
                durationMs: null,
                outputTail: "",
                reason: pending.reason,
                startedAt: pending.requestedAt,
                finishedAt: "",
              },
              context,
            );
            await options.onApprovalRequested?.(pending);
            decision = await waitForApprovalDecision(harness, api.conversationId, call.id, context);
          }

          if (decision.decision === "deny") {
            const note = decision.note ? `Denied by user: ${decision.note}` : "Denied by user.";
            await upsertCommandLog(
              api.conversationId,
              {
                toolCallId: call.id,
                command,
                cwd,
                status: "denied",
                exitCode: null,
                durationMs: 0,
                outputTail: "",
                reason: note,
                startedAt: now,
                finishedAt: decision.decidedAt || new Date().toISOString(),
              },
              context,
            );
            return { block: note };
          }

          if (decision.decision === "allow_always") {
            await options.onAlwaysAllow?.(command);
          }

          startTimes.set(call.id, Date.now());
          await upsertCommandLog(
            api.conversationId,
            {
              toolCallId: call.id,
              command,
              cwd,
              status: "running",
              exitCode: null,
              durationMs: null,
              outputTail: "",
              reason: decision.decision,
              startedAt: now,
              finishedAt: "",
            },
            context,
          );
          return undefined;
        },

        afterTool: async (call, result, api, context) => {
          if (call.name !== "bash") return undefined;
          const command = typeof call.arguments.command === "string" ? call.arguments.command : "";
          const cwd = options.getWorktreePath();
          const startedMs = startTimes.get(call.id);
          startTimes.delete(call.id);
          const finishedAt = new Date().toISOString();
          const durationMs = startedMs !== undefined ? Math.max(0, Date.now() - startedMs) : null;
          const exitCode = parseExitCode(result);
          const outputTail = outputTailFromResult(result);
          const passed = !result.isError;

          const commandRecord: AgentCommandRecord = {
            toolCallId: call.id,
            command,
            cwd,
            status: passed ? "passed" : "failed",
            exitCode,
            durationMs,
            outputTail,
            reason: "",
            startedAt: startedMs !== undefined ? new Date(startedMs).toISOString() : finishedAt,
            finishedAt,
          };
          await upsertCommandLog(api.conversationId, commandRecord, context);

          const matchedCheck = options.getRecordedChecks().find((check) => check.command === command);
          const isCheckCommand = Boolean(matchedCheck) || /\b(test|typecheck|lint|check|build|tsc|pytest|vitest|jest)\b/u.test(command);
          let checkRecord: AgentCheckRecord | undefined;
          if (isCheckCommand) {
            checkRecord = {
              id: matchedCheck?.id ?? `cmd:${call.id}`,
              toolCallId: call.id,
              command,
              status: passed ? "passed" : "failed",
              exitCode,
              durationMs,
              outputTail,
              actor: agentActor,
              recordedAt: finishedAt,
            };
            const harness = options.getHarness();
            await harness.commit(async (tx) => {
              const doc = await tx.doc(AgentChecksDoc, api.conversationId);
              const existingIndex = doc.records.findIndex((item) => item.toolCallId === call.id);
              if (existingIndex >= 0) doc.records[existingIndex] = checkRecord!;
              else doc.records.push(checkRecord!);
              if (doc.records.length > 100) doc.records.splice(0, doc.records.length - 100);
            }, context).catch(() => {});
          }
          await options.onCommandCompleted?.(commandRecord, checkRecord);
          return undefined;
        },
      }),
    ],
  });
}
