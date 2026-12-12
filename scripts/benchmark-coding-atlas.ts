// Measure the repository map on generated monorepos of growing size.
//
//   bun run scripts/benchmark-coding-atlas.ts [--scales 400,4000,20000] [--budget 2000] [--json]
//
// Add --semantic-model <id> [--semantic-port 11434] to compare a local
// OpenAI-compatible embedding service on this generated fixture only.
// The default run calls no model. The script
// reports how long an import takes, how much one request's selection costs as
// the repository grows, whether the selection holds each task's evidence, and
// what two accepted reviews change. It does not measure answer quality.

import { mkdtemp, readdir, realpath, rm, stat, appendFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recordAtlasOutcome, selectAtlasContext } from "../src/core/coding/atlas/context.ts";
import { importRepository } from "../src/core/coding/atlas/import.ts";
import type { SemanticEncoder } from "../src/core/coding/atlas/semantic.ts";
import { atlasDirectory } from "../src/core/coding/atlas/store.ts";
import { selectRepositoryContext } from "../src/core/coding/repository-context.ts";
import { buildMonorepo, evidenceRecall, type FixtureTask } from "../tests/fixtures/monorepo.ts";

const args = process.argv.slice(2);
const flag = (name: string) => { const at = args.indexOf(`--${name}`); return at < 0 ? undefined : args[at + 1]; };
const scales = (flag("scales") ?? "400,4000,20000").split(",").map(Number).filter((value) => Number.isInteger(value) && value > 0);
const budget = Number(flag("budget") ?? 2000);
const asJson = args.includes("--json");
const repeats = 7;
const model = flag("semantic-model");
const port = Number(flag("semantic-port") ?? 11434);
if (args.includes("--semantic-model") && (!model?.trim() || !Number.isInteger(port) || port < 1 || port > 65535))
  throw new Error("Specify --semantic-model <local model ID> with an optional loopback port.");
const semantic: SemanticEncoder | undefined = model ? {
  model,
  async embed(input, signal) {
    const timeout = AbortSignal.timeout(60_000);
    const response = await fetch(`http://127.0.0.1:${port}/v1/embeddings`, {
      method: "POST", proxy: false, redirect: "error", headers: { "content-type": "application/json" },
      body: JSON.stringify({ input, model }), signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!response.ok) throw new Error(`Local encoder returned HTTP ${response.status}.`);
    const { data } = await response.json() as { data: { index: number; embedding: number[] }[] };
    return data.sort((a, b) => a.index - b.index).map(({ index, embedding }, i) => {
      if (index !== i) throw new Error("Missing or duplicate local embedding.");
      return embedding;
    });
  },
} : undefined;
if (!scales.length || !Number.isInteger(budget) || budget < 256) {
  console.error("Use --scales with positive file counts and --budget with a token budget of at least 256.");
  process.exit(2);
}

const round = (value: number, digits = 1) => Number(value.toFixed(digits));
const percentile = (values: number[], share: number) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * share))]!;

async function directoryBytes(directory: string): Promise<number> {
  let total = 0;
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    total += entry.isDirectory() ? await directoryBytes(path) : (await stat(path)).size;
  }
  return total;
}

async function timed<T>(action: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const started = performance.now();
  const value = await action();
  return { value, ms: performance.now() - started };
}

interface TaskResult {
  task: string; kind: FixtureTask["kind"];
  map: number; mapTokens: number; mapFiles: number; mapPrecision: number;
  lexical: number; lexicalTokens: number; lexicalFiles: number; lexicalPrecision: number;
  semantic?: { recall: number; tokens: number; precision: number; p50Ms: number; matches: number };
}

/** Share of the selected files that hold the task's evidence. Linked context a task did not name counts against it. */
function precision(task: FixtureTask, excerpts: readonly { path: string }[]): { files: number; precision: number } {
  const selected = new Set(excerpts.map(({ path }) => path));
  const evidence = new Set(task.evidence.map(({ path }) => path));
  return { files: selected.size, precision: selected.size ? [...selected].filter((path) => evidence.has(path)).length / selected.size : 0 };
}

async function measure(backgroundFiles: number) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "okb-atlas-bench-")));
  try {
    const fixture = await buildMonorepo(join(root, "repo"), backgroundFiles);
    const location = { stateDir: join(root, "atlas") };
    const { workspace } = fixture;

    const full = await timed(() => importRepository({ workspace, semantic }, location));
    const unchanged = await timed(() => importRepository({ workspace, semantic }, location));
    const source = join(workspace, "packages", "search", "src");
    const targets: string[] = [];
    for (const directory of (await readdir(source, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map(({ name }) => name).sort()) {
      const modules = (await readdir(join(source, directory))).filter((name) => name.startsWith("module-")).sort();
      targets.push(...modules.slice(0, 10 - targets.length).map((name) => join(source, directory, name)));
      if (targets.length === 10) break;
    }
    for (const [index, path] of targets.entries()) await appendFile(path, `\nexport const touched${index} = ${index};\n`);
    const edited = await timed(() => importRepository({ workspace, semantic }, location));

    const tasks: TaskResult[] = [];
    const mapMs: number[] = [];
    const semanticMs: number[] = [];
    const lexicalMs: number[] = [];
    for (const task of fixture.tasks) {
      let map = await selectAtlasContext({ workspace, query: task.query, tokenBudget: budget }, location);
      for (let run = 0; run < repeats; run++) {
        const result = await timed(() => selectAtlasContext({ workspace, query: task.query, tokenBudget: budget }, location));
        mapMs.push(result.ms);
        map = result.value;
      }
      let lexical = await selectRepositoryContext({ workspace, projects: ["."], query: task.query, tokenBudget: budget });
      for (let run = 0; run < 3; run++) {
        const result = await timed(() => selectRepositoryContext({ workspace, projects: ["."], query: task.query, tokenBudget: budget }));
        lexicalMs.push(result.ms);
        lexical = result.value;
      }
      const mapPrecision = precision(task, map.excerpts);
      const lexicalPrecision = precision(task, lexical.excerpts);
      let fallback: TaskResult["semantic"];
      if (semantic) {
        const select = () => selectAtlasContext({ workspace, query: task.query, tokenBudget: budget, semantic }, location);
        let context = await select();
        const samples: number[] = [];
        for (let run = 0; run < repeats; run++) {
          const result = await timed(select);
          samples.push(result.ms);
          context = result.value;
        }
        semanticMs.push(...samples);
        fallback = {
          recall: evidenceRecall(task, context.excerpts), tokens: context.manifest.estimatedTokens,
          precision: round(precision(task, context.excerpts).precision, 3), p50Ms: round(percentile(samples, 0.5)),
          matches: context.ranked.filter((unit) => unit.semantic !== undefined).length,
        };
      }
      tasks.push({
        task: task.id, kind: task.kind, map: evidenceRecall(task, map.excerpts), mapTokens: map.manifest.estimatedTokens,
        mapFiles: mapPrecision.files, mapPrecision: round(mapPrecision.precision, 3),
        lexical: evidenceRecall(task, lexical.excerpts), lexicalTokens: lexical.manifest.estimatedTokens,
        lexicalFiles: lexicalPrecision.files, lexicalPrecision: round(lexicalPrecision.precision, 3),
        ...(fallback ? { semantic: fallback } : {}),
      });
    }

    // What two accepted reviews teach. The test query shares no wording with either review's task.
    const paraphrased = fixture.tasks.find(({ kind }) => kind === "paraphrased")!;
    const heldOut = "process a refund for a shopper";
    const before = await selectAtlasContext({ workspace, query: heldOut, tokenBudget: budget }, location);
    const used = [{ path: "packages/billing/src/reversal.ts", lines: [[3, 5]] as [number, number][] }];
    const reviews = [paraphrased.query, "refund money to the shopper who asked for it back"];
    let learnMs = 0;
    for (const [index, query] of reviews.entries()) {
      const manifest = (await selectAtlasContext({ workspace, query, tokenBudget: budget }, location)).manifest;
      learnMs += (await timed(() => recordAtlasOutcome({ workspace, session: "bench", requestId: `r${index}`, outcome: "accepted", used, manifest }, location))).ms;
    }
    const after = await selectAtlasContext({ workspace, query: heldOut, tokenBudget: budget }, location);
    const others = fixture.tasks.filter((task) => task !== paraphrased);
    const kept = await Promise.all(others.map(async (task) => evidenceRecall(task, (await selectAtlasContext({ workspace, query: task.query, tokenBudget: budget }, location)).excerpts)));

    return {
      backgroundFiles, trackedFiles: full.value.trackedPaths, files: full.value.files, units: full.value.units, packages: full.value.packages,
      ...(semantic ? { semantic: {
        model, full: full.value.semantic, unchanged: unchanged.value.semantic, edited: edited.value.semantic,
        p50Ms: round(percentile(semanticMs, 0.5)), p95Ms: round(percentile(semanticMs, 0.95)),
        recall: round(tasks.reduce((sum, entry) => sum + entry.semantic!.recall, 0) / tasks.length, 3),
        precision: round(tasks.reduce((sum, entry) => sum + entry.semantic!.precision, 0) / tasks.length, 3),
        meanTokens: Math.round(tasks.reduce((sum, entry) => sum + entry.semantic!.tokens, 0) / tasks.length),
        maxTokens: Math.max(...tasks.map(({ semantic }) => semantic!.tokens)),
      } } : {}),
      import: {
        fullMs: round(full.ms), filesPerSecond: Math.round(full.value.files / (full.ms / 1000)), unchangedMs: round(unchanged.ms),
        tenEditedMs: round(edited.ms), reread: edited.value.changedFiles, diskBytes: await directoryBytes(atlasDirectory(workspace, location)),
      },
      readout: {
        budget, p50Ms: round(percentile(mapMs, 0.5)), p95Ms: round(percentile(mapMs, 0.95)),
        meanTokens: Math.round(tasks.reduce((sum, { mapTokens }) => sum + mapTokens, 0) / tasks.length),
        maxTokens: Math.max(...tasks.map(({ mapTokens }) => mapTokens)),
        recall: round(tasks.reduce((sum, { map }) => sum + map, 0) / tasks.length, 3),
        precision: round(tasks.reduce((sum, { mapPrecision }) => sum + mapPrecision, 0) / tasks.length, 3),
      },
      lexicalPreview: {
        p50Ms: round(percentile(lexicalMs, 0.5)), p95Ms: round(percentile(lexicalMs, 0.95)),
        meanTokens: Math.round(tasks.reduce((sum, { lexicalTokens }) => sum + lexicalTokens, 0) / tasks.length),
        recall: round(tasks.reduce((sum, { lexical }) => sum + lexical, 0) / tasks.length, 3),
        precision: round(tasks.reduce((sum, { lexicalPrecision }) => sum + lexicalPrecision, 0) / tasks.length, 3),
      },
      tasks,
      learning: {
        heldOutQuery: heldOut, recallBefore: evidenceRecall(paraphrased, before.excerpts), recallAfter: evidenceRecall(paraphrased, after.excerpts),
        reviews: reviews.length, recordMs: round(learnMs / reviews.length),
        otherTasksRecallAfter: round(kept.reduce((sum, value) => sum + value, 0) / kept.length, 3),
      },
    };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

const results = [];
for (const scale of scales) {
  if (!asJson) console.error(`Measuring ${scale.toLocaleString()} background files…`);
  results.push(await measure(scale));
}

if (asJson) {
  console.log(JSON.stringify({ budget, repeats, platform: `${process.platform}-${process.arch}`, bun: Bun.version, results }, null, 2));
} else {
  const megabytes = (bytes: number) => `${round(bytes / (1024 * 1024))} MB`;
  console.log(`\nRepository map benchmark (${process.platform}-${process.arch}, Bun ${Bun.version}). Budget ${budget} tokens per request. ${semantic ? "Local model: " + semantic.model : "No model calls."}\n`);
  if (semantic) for (const result of results) {
    console.log("Semantic fallback before learning", result.files, result.semantic);
    console.table(result.tasks.map(({ task, map, mapTokens, semantic }) => ({ task, map, mapTokens, ...semantic })));
  }
  console.log("Import");
  console.log("| Files | Units | Full import | Files/s | Unchanged | Up to 10 files edited | On disk |");
  console.log("| ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
  for (const { files, units, import: imported } of results)
    console.log(`| ${files.toLocaleString()} | ${units.toLocaleString()} | ${round(imported.fullMs / 1000, 2)} s | ${imported.filesPerSecond.toLocaleString()} | ${imported.unchangedMs} ms | ${imported.tenEditedMs} ms | ${megabytes(imported.diskBytes)} |`);
  console.log("\nOne request's selection");
  console.log("| Files | Map p50 | Map p95 | Map tokens (mean / max) | Map recall | Map precision | Lexical p50 | Lexical tokens (mean) | Lexical recall | Lexical precision |");
  console.log("| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
  for (const { files, readout, lexicalPreview } of results)
    console.log(`| ${files.toLocaleString()} | ${readout.p50Ms} ms | ${readout.p95Ms} ms | ${readout.meanTokens} / ${readout.maxTokens} | ${readout.recall} | ${readout.precision} | ${lexicalPreview.p50Ms} ms | ${lexicalPreview.meanTokens} | ${lexicalPreview.recall} | ${lexicalPreview.precision} |`);
  console.log("\nPrecision is the share of selected files that hold the task's evidence. Linked context the task did not name counts against it.");
  console.log("\nEvidence recall by task (map / lexical preview)");
  console.log(`| Task | ${results.map(({ files }) => `${files.toLocaleString()} files`).join(" | ")} |`);
  console.log(`| --- | ${results.map(() => "---:").join(" | ")} |`);
  for (const [index, { task }] of results[0]!.tasks.entries())
    console.log(`| ${task} | ${results.map(({ tasks }) => `${tasks[index]!.map} / ${tasks[index]!.lexical}`).join(" | ")} |`);
  console.log("\nLearning from two accepted reviews, tested on a query worded differently from both");
  console.log("| Files | Recall before | Recall after | Other tasks after | Time to record a review |");
  console.log("| ---: | ---: | ---: | ---: | ---: |");
  for (const { files, learning } of results)
    console.log(`| ${files.toLocaleString()} | ${learning.recallBefore} | ${learning.recallAfter} | ${learning.otherTasksRecallAfter} | ${learning.recordMs} ms |`);
}
