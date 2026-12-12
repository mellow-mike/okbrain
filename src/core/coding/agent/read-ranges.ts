// Read only the lines the agent requested. Every call resolves and reads the
// worktree again. Only complete blocks in Pi's current model context can save
// a repeat, so a restart, edit, reset or compaction needs no cache maintenance.
import { Type } from "@earendil-works/pi-ai";
import { defineTool, type Harness, type ToolRegistration } from "@earendil-works/pi-durable";
import { getOrThrow } from "@earendil-works/pi-durable/env";
import { ConfinedEnv } from "./confined-env.ts";

const maxBytes = 12 * 1024;
const maxFileBytes = 2 * 1024 * 1024;
const maxLines = 512;
type Range = { startLine: number; endLine: number };

function merge(ranges: Range[]): Range[] {
  const merged: Range[] = [];
  for (const range of ranges.sort((a, b) => a.startLine - b.startLine)) {
    const last = merged.at(-1);
    if (last && range.startLine <= last.endLine) last.endLine = Math.max(last.endLine, range.endLine);
    else merged.push({ ...range });
  }
  return merged;
}

export function createReadRangesTool(harness: () => Harness): ToolRegistration {
  return defineTool({
    name: "read_ranges",
    description: "Read up to 16 text ranges from the isolated copy in one call after map_search. Lines are inclusive and start at 1. Overlaps merge. Unchanged ranges in context are skipped. Use read for large files or to force a fresh copy.",
    replay: "safe",
    executionMode: "sequential",
    parameters: Type.Object({
      ranges: Type.Array(Type.Object({
        path: Type.String({ minLength: 1, maxLength: 1024 }),
        startLine: Type.Integer({ minimum: 1, maximum: 1_000_000 }),
        endLine: Type.Integer({ minimum: 1, maximum: 1_000_000 }),
      }, { additionalProperties: false }), { minItems: 1, maxItems: 16 }),
    }, { additionalProperties: false }),
    async execute({ ranges }, api, context) {
      const env = api.env;
      if (!(env instanceof ConfinedEnv)) throw new Error("Reading ranges needs an isolated copy.");
      const files = new Map<string, Range[]>();
      // Check every path before returning any source, including aliases and
      // ranges that would fall beyond the output cap.
      for (const { path, startLine, endLine } of ranges) {
        if (endLine < startLine) throw new Error("endLine must be at least startLine.");
        const checked = await env.confinement.check(path, "read");
        if (!checked.relative || /[\r\n]/u.test(checked.relative)) throw new Error("Choose a text file in the isolated copy.");
        const group = files.get(checked.relative) ?? [];
        group.push({ startLine, endLine });
        files.set(checked.relative, group);
      }

      const conversation = await harness().conversation(api.conversationId, context);
      const view = await conversation?.context(context);
      // Pi retains each complete range in its own text block. Index its line
      // numbers so a narrower repeat can reuse a previously merged range.
      const previous = new Map<string, Map<number, string>>();
      for (const message of view?.messages ?? []) {
        if (message.role !== "toolResult" || message.toolName !== "read_ranges" || message.isError) continue;
        for (const block of message.content) {
          if (block.type !== "text") continue;
          const header = /^([^\r\n]+):(\d+)-(\d+)\n/u.exec(block.text);
          if (!header || !files.has(header[1]!)) continue;
          const lines = block.text.slice(header[0].length, -1).split("\n");
          const start = Number(header[2]);
          if (start + lines.length - 1 !== Number(header[3])) continue;
          const prior = previous.get(header[1]!) ?? new Map<number, string>();
          lines.forEach((line, i) => prior.set(start + i, line));
          previous.set(header[1]!, prior);
        }
      }
      const content: { type: "text"; text: string }[] = [];
      let remaining = maxBytes - 128;
      let linesLeft = maxLines;
      for (const [path, group] of files) {
        const info = getOrThrow(await env.fileInfo(path, context));
        if (info.kind !== "file" || info.size > maxFileBytes) throw new Error(`Choose a text file up to 2 MiB. Use read for larger files: ${path}`);
        const source = getOrThrow(await env.readTextFile(path, context));
        if (source.includes("\0")) throw new Error(`Cannot read binary ranges from ${path}.`);
        const lines = source.split(/\r?\n/u);
        if (lines.at(-1) === "") lines.pop();
        for (const range of merge(group)) {
          const { startLine } = range;
          const endLine = Math.min(range.endLine, lines.length);
          if (startLine > endLine) throw new Error(`${path} has only ${lines.length} lines.`);
          const count = endLine - startLine + 1;
          const label = `${path}:${startLine}-${endLine}`;
          const excerpt = count <= maxLines ? lines.slice(startLine - 1, endLine) : [];
          const prior = previous.get(path);
          const skip = prior && excerpt.every((line, i) => prior.get(startLine + i) === line);
          const text = skip ? `${label} unchanged, already in context.\n` : `${label}\n${excerpt.join("\n")}\n`;
          if (!excerpt.length || (!skip && count > linesLeft) || Buffer.byteLength(text) > remaining) {
            content.push({ type: "text", text: "Remaining ranges omitted. Request smaller ranges or use read with offset and limit." });
            return { content };
          }
          remaining -= Buffer.byteLength(text);
          if (!skip) linesLeft -= count;
          content.push({ type: "text", text });
        }
      }
      return { content };
    },
  }) as ToolRegistration;
}
