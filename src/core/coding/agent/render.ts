// Plain-text views of agent sessions for the CLI. Everything the model or a
// command wrote passes through `terminalText`, so output cannot carry
// terminal control sequences. Type-only imports keep this module free of Pi.
import { stripVTControlCharacters } from "node:util";
import type { AgentEvent } from "@earendil-works/pi-durable";
import type { AgentRunResult, AgentSessionStatus, AgentSessionSummary } from "./runtime.ts";
import type { CopyChanges } from "./worktree.ts";

const controls = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/gu;

export function terminalText(text: string): string {
  return stripVTControlCharacters(text).replace(controls, "");
}

function oneLine(text: string, limit = 200): string {
  const line = terminalText(text).replace(/\s+/gu, " ").trim();
  return line.length > limit ? `${line.slice(0, limit - 1)}…` : line;
}

/** Quote a word for a POSIX shell when it needs quoting. */
export function shellWord(word: string): string {
  return /^[A-Za-z0-9_@%+=:,./-]+$/u.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`;
}

const statusLabels: Record<AgentSessionStatus, string> = {
  "working": "~ Working",
  "needs-approval": "! Needs approval",
  "ready-for-review": "± Ready for review",
  "interrupted": "‖ Interrupted",
  "done": "✓ Done",
};

function toolLine(name: string, args: Record<string, unknown>): string {
  const text = (key: string) => typeof args[key] === "string" ? args[key] as string : "";
  if (name === "bash") return `Run ${oneLine(text("command"))}`;
  if (name === "read") return `Read ${oneLine(text("path"))}`;
  if (name === "read_ranges" && Array.isArray(args.ranges)) return `Read ${args.ranges.length} source ranges`;
  if (name === "write") return `Write ${oneLine(text("path"))}`;
  if (name === "edit") return `Edit ${oneLine(text("path"))}`;
  if (name === "map_search") return `Search the map for ${oneLine(text("query"), 120)}`;
  if (name === "map_checks") return "List recorded checks";
  if (name === "last_commit") return "Read the last commit";
  if (name === "submit_plan") return "Submit the plan";
  return oneLine(name);
}

type ToolResultShape = {
  model?: { role?: string; isError?: boolean; content?: { type: string; text?: string }[] }[];
  data?: { diagnostics?: { severity?: string; message?: string }[] };
};

/** The first error a failed or refused tool call reported, on one line. */
function toolProblem(entry: unknown): string | undefined {
  const record = entry as ToolResultShape | undefined;
  const message = record?.model?.[0];
  if (message?.role !== "toolResult" || !message.isError) return undefined;
  const diagnostic = record?.data?.diagnostics?.find(({ severity, message }) => severity === "error" && message)?.message;
  if (diagnostic) return oneLine(diagnostic, 300);
  const text = message.content?.find((block) => block.type === "text")?.text ?? "";
  const first = text.split("\n").map((line) => line.trim()).find((line) => line && !/^<\/?harness>$/u.test(line));
  return first ? oneLine(first, 300) : "The tool failed.";
}

/**
 * Turn agent events into terminal text: the model's words as they arrive,
 * one line per tool call, and a line for a refusal or failure.
 */
export function agentStreamPrinter(write: (text: string) => void): (event: AgentEvent) => void {
  let atLineStart = true;
  const out = (text: string) => {
    const clean = terminalText(text.replace(/\r\n?/gu, "\n"));
    if (!clean) return;
    write(clean);
    atLineStart = clean.endsWith("\n");
  };
  const line = (text: string) => out(`${atLineStart ? "" : "\n"}${text}\n`);
  // Characters already printed per text block of the message being written.
  // A provider may stream deltas, whole blocks, or only the finished message.
  let printed = new Map<number, number>();
  const started = new Set<string>();
  const rest = (index: number, text: string) => {
    const done = printed.get(index) ?? 0;
    if (text.length <= done) return;
    out(text.slice(done));
    printed.set(index, text.length);
  };
  const finish = (content: readonly { type: string; text?: string }[]) => {
    content.forEach((block, index) => { if (block.type === "text" && block.text) rest(index, block.text); });
  };
  return (event) => {
    if (event.type === "message_start") printed = new Map();
    else if (event.type === "message_update") {
      for (const change of event.changes) {
        if (change.type === "text_delta") {
          out(change.delta);
          printed.set(change.contentIndex, (printed.get(change.contentIndex) ?? 0) + change.delta.length);
        } else if ((change.type === "text_start" || change.type === "block") && change.block.type === "text") rest(change.contentIndex, change.block.text);
        else if (change.type === "message") finish(change.message.content);
      }
    } else if (event.type === "message_end") {
      const message = event.entry.model?.[0];
      if (message?.role === "assistant") finish(message.content);
      printed = new Map();
    } else if (event.type === "tool_execution_start") {
      started.add(event.toolCallId);
      line(`› ${toolLine(event.toolName, event.args)}`);
    } else if (event.type === "tool_execution_end") {
      // A refused call never starts, so it gets its own line here.
      if (!started.delete(event.toolCallId)) line(`› ${oneLine(event.toolName)}`);
      const problem = toolProblem(event.entry);
      if (problem) line(`  ${problem}`);
    } else if (event.type === "auto_retry_start") line(`! ${oneLine(event.errorMessage)} Retrying (attempt ${event.attempt}).`);
    else if (event.type === "task_failed") line(`! ${oneLine(event.message)}`);
  };
}

function sessionFlags(result: Pick<AgentSessionSummary, "workspace" | "session">): string {
  return `--workspace ${shellWord(result.workspace)} --session ${shellWord(result.session)}`;
}

/** What to do next, after the run's text. */
export function agentRunFooter(result: AgentRunResult): string {
  const lines: string[] = [];
  const flags = sessionFlags(result);
  if (result.outcome === "needs-approval") {
    for (const approval of result.approvals) {
      lines.push("The agent is waiting for approval to run:", `  ${oneLine(approval.command, 2000)}`);
      if (approval.reason) lines.push(`Reason: ${oneLine(approval.reason, 300)}`);
      lines.push(`Answer with: okb code agent approve ${flags} --approval ${approval.id} --decision allow-once|allow-always|deny`);
    }
    if (!result.approvals.length && result.plan?.plan) {
      lines.push("The agent submitted a plan:", "", terminalText(result.plan.plan), "",
        `Approve and run it with: okb code agent approve ${flags} --plan`,
        `Or reply with changes: okb code agent ${flags} "<message>"`);
    }
  } else if (result.outcome === "stopped") lines.push("The run stopped.");
  else if (result.outcome === "failed") lines.push(`The run failed: ${oneLine(result.error ?? "no answer", 500)}`, `Continue with: okb code agent ${flags}`);
  lines.push(`Session ${result.session} · ${statusLabels[result.status]} · branch ${result.branch}`);
  if (result.changed) lines.push(`Review the changes with: okb code agent diff ${flags}`);
  if (result.uncommittedLeftOut) lines.push("Your folder has uncommitted changes. The isolated copy starts from the last commit and does not include them.");
  return lines.join("\n");
}

export function renderAgentRun(result: AgentRunResult): string {
  const text = terminalText(result.text).trim();
  return [text, agentRunFooter(result)].filter(Boolean).join("\n\n");
}

export function agentRunExitCode(result: AgentRunResult): number {
  if (result.outcome === "done" || result.outcome === "working") return 0;
  return result.outcome === "needs-approval" ? 3 : 1;
}

export function renderAgentSessions(result: { workspace: string; sessions: AgentSessionSummary[] }): string {
  if (!result.sessions.length) return "No agent sessions yet. Start one with: okb code agent --workspace <folder> \"<task>\"";
  return result.sessions.map((session) => {
    const lines = [
      `${session.session}  ${statusLabels[session.status]}${session.archived ? " · archived" : ""}  ${oneLine(session.title, 60)}`,
      `  branch ${session.branch} · ${session.provider}/${oneLine(session.model, 80)} · ${session.mode} mode · started ${session.created}`,
    ];
    for (const approval of session.approvals) lines.push(`  waiting to run: ${oneLine(approval.command)} (approval ${approval.id})`);
    return lines.join("\n");
  }).join("\n");
}

export function renderAgentChanges(result: CopyChanges & { session: string; branch: string }): string {
  if (!result.files.length) return `Session ${result.session} has no changes on ${result.branch}.`;
  const count = (value: number | null) => value === null ? "binary" : String(value);
  return [
    `${result.files.length} file${result.files.length === 1 ? "" : "s"} changed on ${result.branch}, +${result.insertions} −${result.deletions}`,
    ...result.files.map((file) => `  ${oneLine(file.path, 300)}  +${count(file.insertions)} −${count(file.deletions)}`),
    "",
    terminalText(result.diff).trimEnd(),
    ...(result.truncated ? ["… (diff shortened)"] : []),
  ].join("\n");
}
