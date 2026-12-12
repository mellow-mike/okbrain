import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { selectAtlasContext } from "../src/core/coding/atlas/context.ts";
import { importRepository } from "../src/core/coding/atlas/import.ts";
import type { SemanticEncoder } from "../src/core/coding/atlas/semantic.ts";
import { Atlas } from "../src/core/coding/atlas/store.ts";

let root: string;
let workspace: string;
let location: { stateDir: string };
const query = "explain the lifecycle of a butterfly";
const declaration = [
  "// Prepare a cocoon.",
  "export function startPupa(age: number) {",
  "  return 'BODY_MARKER';",
  "}",
  "",
  "// Grow wings.",
  "export function emerge() {",
  "  return 'WINGS';",
  "}",
].join("\n");

function git(...args: string[]) {
  const result = Bun.spawnSync(["git", ...args], { cwd: workspace, stderr: "pipe" });
  expect(result.exitCode, result.stderr.toString()).toBe(0);
}

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "okb-semantic-")));
  location = { stateDir: join(root, "map") };
  workspace = join(root, "checkout");
  await mkdir(join(workspace, "src"), { recursive: true });
  await writeFile(join(workspace, "src", "events.ts"), declaration);
  git("init", "--quiet");
  git("add", ".");
});

afterEach(async () => { await rm(root, { recursive: true, force: true }); });

test("semantic import caches each signature and comment independently of file edits", async () => {
  const seen: string[] = [];
  const semantic: SemanticEncoder = { model: "test/v1", async embed(texts) {
    seen.push(...texts);
    return texts.map(() => [1, 0]);
  } };
  const refresh = () => importRepository({ workspace, semantic, historyCommits: 0 }, location);
  await importRepository({ workspace, historyCommits: 0 }, location);
  expect((await selectAtlasContext({ workspace, query, semantic }, location)).excerpts).toEqual([]);
  expect(seen).toHaveLength(0);
  expect((await refresh()).semantic).toEqual({ units: 2, embedded: 2 });
  expect(seen[0]).toContain("start pupa");
  expect(seen[0]).toContain("age");
  expect(seen[0]).toContain("Prepare a cocoon.");
  expect(seen.join(" ")).not.toContain("BODY_MARKER");
  expect((await refresh()).semantic?.embedded).toBe(0);
  const file = join(workspace, "src", "events.ts");
  await writeFile(file, declaration.replace("BODY_MARKER", "implementation change"));
  expect((await refresh()).semantic?.embedded).toBe(0);
  await writeFile(file, declaration.replace("Prepare", "Spin"));
  expect((await refresh()).semantic?.embedded).toBe(1);
  expect(seen).toHaveLength(3);
  expect(seen[2]).toContain("Spin a cocoon.");
  expect((await importRepository({ workspace, semantic, full: true }, location)).semantic?.embedded).toBe(0);
  semantic.model = "test/v2";
  expect((await refresh()).semantic?.embedded).toBe(2);

  git("rm", "--cached", "-f", "--", "src/events.ts");
  expect((await refresh()).semantic).toEqual({ units: 0, embedded: 0 });
  using atlas = Atlas.open(workspace, location);
  expect(atlas.get("SELECT count(*) AS n FROM semantic_vectors")).toEqual({ n: 0 });
});

test("only weak selections ask the local encoder, respecting scope, Git tracking and the original budget", async () => {
  // More out-of-scope hits than the shortlist can hold. They must be filtered before ranking.
  for (let i = 0; i < 6; i++) await writeFile(join(workspace, `other-${i}.ts`), "export function candidate() {}");
  git("add", ".");
  let queries = 0;
  const semantic: SemanticEncoder = { model: "test", async embed(texts) {
    return texts.map((text) => {
      if (text === query) { queries++; return [1, 0]; }
      if (text.startsWith("candidate")) return [1, 0];
      if (text.startsWith("start pupa")) return [3, 4];
      return [0, 1];
    });
  } };
  const { semantic: stats } = await importRepository({ workspace, semantic }, location);
  expect(stats).toEqual({ units: 8, embedded: 3 });
  const options = { workspace, query, projects: ["src"], tokenBudget: 180 };
  expect((await selectAtlasContext(options, location)).excerpts).toEqual([]);
  const exact = await selectAtlasContext({ ...options, query: "startPupa", semantic }, location);
  expect(exact.excerpts).toHaveLength(1);
  expect(queries).toBe(0);
  const weak = await selectAtlasContext({ ...options, semantic }, location);
  expect(queries).toBe(1);
  expect(weak.manifest.files).toMatchObject([{ path: "src/events.ts", reason: "Similar signature or comment" }]);
  expect(weak.manifest.estimatedTokens).toBeLessThanOrEqual(180);
  expect(weak.ranked[0]?.semantic).toBeCloseTo(0.6);
  const bounded = await selectAtlasContext({ workspace, query, semantic, tokenBudget: 100 }, location);
  expect(bounded.ranked.filter((unit) => unit.semantic)).toHaveLength(4);
  expect(bounded.excerpts.length).toBeLessThan(4);
  expect(bounded.manifest.estimatedTokens).toBeLessThanOrEqual(100);
  const unrelated = { model: semantic.model, async embed() { return [[-1, -1]]; } };
  expect((await selectAtlasContext({ ...options, semantic: unrelated }, location)).excerpts).toEqual([]);
  const excluded = await selectAtlasContext({ ...options, semantic, exclude: ["src/events.ts"], deferred: true }, location);
  expect([...excluded.excerpts, ...excluded.deferred, ...excluded.ranked]).toEqual([]);
  git("rm", "--cached", "--", "src/events.ts");
  const removed = await selectAtlasContext({ ...options, semantic, deferred: true }, location);
  expect([...removed.excerpts, ...removed.deferred, ...removed.ranked]).toEqual([]);
});

test("a failed local encoder leaves the published generation intact", async () => {
  const semantic: SemanticEncoder = { model: "test", async embed(texts) { return texts.map(() => [1, 0]); } };
  await importRepository({ workspace, semantic }, location);
  const invalid: SemanticEncoder = { model: "broken", async embed(texts) { return texts.map(() => [Number.NaN, 0]); } };
  await expect(importRepository({ workspace, semantic: invalid }, location)).rejects.toThrow("Invalid local embedding");
  const mixed: SemanticEncoder = { model: "mixed", async embed() { return [[0, 1], [0, 0, 1]]; } };
  await expect(importRepository({ workspace, semantic: mixed }, location)).rejects.toThrow("dimensions changed");
  const cancel = new AbortController();
  const interrupted: SemanticEncoder = { model: "new", async embed() { cancel.abort(); return []; } };
  await expect(importRepository({ workspace, semantic: interrupted, signal: cancel.signal }, location)).rejects.toThrow("cancelled");
  const selected = await selectAtlasContext({ workspace, query, semantic }, location);
  expect(selected.manifest.atlas?.generation).toBe(1);
  expect(selected.excerpts.length).toBeGreaterThan(0);
});
