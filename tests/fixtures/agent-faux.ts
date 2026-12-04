// Test-only Bun preload. It replaces Pi's OpenAI provider with a scripted faux
// provider, so CLI tests drive the real agent loop with no network call and
// the shipped binary needs no provider switch.
//
// OKB_TEST_AGENT_SCRIPT names a JSON file: { "steps": Step[] }, where a step is
//   { "text": "..." }                      a final answer
//   { "text": "...", "echo": true }        a final answer followed by the last tool result's text
//   { "tool": "bash", "args": {...} }      one tool call
//   { "tools": [{ "tool", "args" }, ...] } several tool calls in one turn
// The step for a request is the number of assistant messages already in the
// context, so a process that reopens a transcript continues the script where
// the last one stopped. Steps past the end answer "Done.".
import { plugin } from "bun";
import { readFileSync } from "node:fs";
import { fauxAssistantMessage, fauxProvider, fauxToolCall, type TranscriptContext } from "@earendil-works/pi-ai";

type Call = { tool: string; args: Record<string, unknown>; id?: string };
type Step = { text: string; echo?: boolean } | Call | { tools: Call[] };

const scriptPath = process.env.OKB_TEST_AGENT_SCRIPT;
if (!scriptPath) throw new Error("agent-faux.ts needs OKB_TEST_AGENT_SCRIPT.");
const { steps } = JSON.parse(readFileSync(scriptPath, "utf8")) as { steps: Step[] };

function lastToolResult(context: TranscriptContext): string {
  for (let index = context.messages.length - 1; index >= 0; index--) {
    const message = context.messages[index]!;
    if (message.role === "toolResult")
      return message.content.flatMap((block) => block.type === "text" ? [block.text] : []).join("\n");
  }
  return "";
}

function respond(context: TranscriptContext) {
  const index = context.messages.filter((message) => message.role === "assistant").length;
  const step = steps[index] ?? { text: "Done." };
  if ("text" in step) return fauxAssistantMessage(step.echo ? `${step.text}\n${lastToolResult(context)}` : step.text);
  const calls = "tools" in step ? step.tools : [step];
  return fauxAssistantMessage(calls.map((call, position) => fauxToolCall(call.tool, call.args as never, { id: call.id ?? `call-${index}-${position}` })),
    { stopReason: "toolUse" });
}

const faux = fauxProvider({ provider: "openai", models: [{ id: "faux-model", contextWindow: 200_000, maxTokens: 8_192 }] });
faux.setResponses(Array.from({ length: 1000 }, () => respond));

plugin({
  name: "okbrain-test-faux-openai",
  setup(build) {
    build.module("@earendil-works/pi-ai/providers/openai", () => ({ exports: { openaiProvider: () => faux.provider }, loader: "object" }));
  },
});
