import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApiServer, type ApiServer } from "../src/api.ts";
import { loadConfig, saveConfig } from "../src/core/config.ts";
import { defaultDbPath } from "../src/core/engine/sqlite.ts";

const TOKEN = "phase4-knowledge-test-token";

let root: string;
let prevConfigHome: string | undefined;
let prevDataHome: string | undefined;
let prevAppData: string | undefined;
let prevLocalAppData: string | undefined;
const servers: ApiServer[] = [];

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "okb-phase4-"));
  prevConfigHome = process.env.XDG_CONFIG_HOME;
  prevDataHome = process.env.XDG_DATA_HOME;
  prevAppData = process.env.APPDATA;
  prevLocalAppData = process.env.LOCALAPPDATA;
  process.env.XDG_CONFIG_HOME = join(root, "config");
  process.env.XDG_DATA_HOME = join(root, "data");
  process.env.APPDATA = join(root, "config");
  process.env.LOCALAPPDATA = join(root, "data");
});

afterEach(async () => {
  while (servers.length) {
    await servers.pop()!.stop();
  }
  if (prevConfigHome === undefined) delete process.env.XDG_CONFIG_HOME;
  else process.env.XDG_CONFIG_HOME = prevConfigHome;
  if (prevDataHome === undefined) delete process.env.XDG_DATA_HOME;
  else process.env.XDG_DATA_HOME = prevDataHome;
  if (prevAppData === undefined) delete process.env.APPDATA;
  else process.env.APPDATA = prevAppData;
  if (prevLocalAppData === undefined) delete process.env.LOCALAPPDATA;
  else process.env.LOCALAPPDATA = prevLocalAppData;
  await rm(root, { recursive: true, force: true });
});

function startServer(bundle: string, readonly = false): ApiServer {
  const srv = createApiServer({ bundle, token: TOKEN, port: 0, readonly });
  servers.push(srv);
  return srv;
}

async function postOp<T = unknown>(srv: ApiServer, op: string, params: Record<string, unknown> = {}): Promise<{ status: number; body: { result?: T; error?: string } }> {
  const res = await fetch(new URL("api/op/" + op, srv.url), {
    method: "POST",
    headers: { "x-okb-token": TOKEN, "content-type": "application/json" },
    body: JSON.stringify(params),
  });
  return { status: res.status, body: (await res.json()) as { result?: T; error?: string } };
}

test("first save in the local app builds the search index offline with zero provider calls and includes existing notes", async () => {
  const bundle = join(root, "brain");
  await mkdir(join(bundle, "notes"), { recursive: true });
  await writeFile(join(bundle, "index.md"), '---\nokf_version: "0.2"\n---\n# Brain\n');
  // Pre-existing note on disk before any index exists (must not be lost when first save builds the index).
  await writeFile(
    join(bundle, "notes", "existing.md"),
    '---\ntype: note\ntitle: Existing tide note\ndescription: Already on disk\n---\nAnemones live in tide pools.\n',
  );

  // Configure an unreachable AI baseUrl so any accidental provider call would fail loudly or be caught.
  let providerHits = 0;
  const fakeProvider = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch() {
      providerHits += 1;
      return new Response("unexpected provider call", { status: 500 });
    },
  });
  try {
    const cfg = loadConfig();
    saveConfig({
      ...cfg,
      ai: {
        provider: "openai",
        model: "gpt-4o-mini",
        embedProvider: "openai",
        embedModel: "text-embedding-3-small",
        baseUrl: fakeProvider.url.href,
      },
    });

    const srv = startServer(bundle);
    const before = await (await fetch(new URL("api/status", srv.url), { headers: { "x-okb-token": TOKEN } })).json() as { hasIndex: boolean; hasVectors: boolean };
    expect(before.hasIndex).toBe(false);
    expect(before.hasVectors).toBe(false);
    expect(existsSync(defaultDbPath(bundle))).toBe(false);

    // First save via GUI capture builds the local index automatically.
    const saved = await postOp<{ id: string }>(srv, "capture", {
      text: "First note about [Existing tide note](/notes/existing.md) and kelp forests.",
    });
    expect(saved.status).toBe(200);
    expect(providerHits).toBe(0);
    expect(existsSync(defaultDbPath(bundle))).toBe(true);

    const after = await (await fetch(new URL("api/status", srv.url), { headers: { "x-okb-token": TOKEN } })).json() as { hasIndex: boolean; hasVectors: boolean };
    expect(after.hasIndex).toBe(true);
    expect(after.hasVectors).toBe(false);

    // Both the newly saved note AND the pre-existing note are searchable & linked immediately.
    const kelpHits = await postOp<Array<{ id: string }>>(srv, "search", { query: "kelp", "keyword-only": true });
    expect(kelpHits.status).toBe(200);
    expect(kelpHits.body.result?.some((h) => h.id === saved.body.result?.id)).toBe(true);

    const existingHits = await postOp<Array<{ id: string }>>(srv, "search", { query: "anemones", "keyword-only": true });
    expect(existingHits.status).toBe(200);
    expect(existingHits.body.result?.some((h) => h.id === "notes/existing")).toBe(true);

    const backlinks = await postOp<Array<{ id: string; dir?: string }>>(srv, "graph_neighbors", { id: "notes/existing" });
    expect(backlinks.status).toBe(200);
    expect(backlinks.body.result?.some((n) => n.id === saved.body.result?.id && n.dir === "in")).toBe(true);

    expect(providerHits).toBe(0);
  } finally {
    await fakeProvider.stop(true);
  }
});

test("first private source upload in the local app builds the local index offline", async () => {
  const bundle = join(root, "import-brain");
  await mkdir(bundle, { recursive: true });
  await writeFile(join(bundle, "index.md"), '---\nokf_version: "0.2"\n---\n# Imports\n');

  const srv = startServer(bundle);
  expect(existsSync(defaultDbPath(bundle))).toBe(false);

  const exportJson = JSON.stringify([
    {
      id: "conv-1",
      title: "Spaced repetition study",
      create_time: 1730000000,
      mapping: {
        root: { id: "root", children: ["u1"] },
        u1: { id: "u1", parent: "root", children: ["a1"], message: { author: { role: "user" }, content: { parts: ["How does spaced repetition work?"] } } },
        a1: { id: "a1", parent: "u1", children: [], message: { author: { role: "assistant" }, content: { parts: ["Review right before forgetting."] } } },
      },
    },
  ]);

  const previewRes = await fetch(new URL("api/conversations/upload?provider=chatgpt", srv.url), {
    method: "POST",
    headers: { "x-okb-token": TOKEN, "content-type": "application/json" },
    body: exportJson,
  });
  expect(previewRes.status).toBe(200);
  const preview = (await previewRes.json()) as { result: { preview: string } };
  // Preview does NOT build an index because nothing was saved yet.
  expect(existsSync(defaultDbPath(bundle))).toBe(false);

  const commitRes = await fetch(new URL("api/conversations/upload?provider=chatgpt", srv.url), {
    method: "POST",
    headers: { "x-okb-token": TOKEN, "content-type": "application/json", "x-okb-preview": preview.result.preview },
    body: exportJson,
  });
  expect(commitRes.status).toBe(200);
  expect(existsSync(defaultDbPath(bundle))).toBe(true);

  const status = await (await fetch(new URL("api/status", srv.url), { headers: { "x-okb-token": TOKEN } })).json() as { hasIndex: boolean; hasVectors: boolean };
  expect(status.hasIndex).toBe(true);
  expect(status.hasVectors).toBe(false);

  // list_concepts --detail reports private + source metadata accurately for Library filters.
  const listed = await postOp<Array<{ id: string; private: boolean; source: string | null }>>(srv, "list_concepts", { detail: true });
  expect(listed.status).toBe(200);
  expect(listed.body.result?.some((r) => r.private === true && r.source === "ChatGPT export")).toBe(true);
});

test("the note reader and Library agree on nested private folders and boolean flags", async () => {
  const bundle = join(root, "privacy-brain");
  await mkdir(join(bundle, "projects", "DB_ONLY"), { recursive: true });
  await writeFile(join(bundle, "index.md"), "# Brain\n");
  await writeFile(join(bundle, "projects", "DB_ONLY", "nested.md"), "Folder privacy\n");
  await writeFile(join(bundle, "private.md"), "---\ndb_only: true\n---\nFlagged\n");
  await writeFile(join(bundle, "shared.md"), '---\ndb_only: "false"\n---\nPlain string\n');
  const srv = startServer(bundle);
  const listed = await postOp<Array<{ id: string; private: boolean }>>(srv, "list_concepts", { detail: true });
  for (const [id, expected] of [["projects/DB_ONLY/nested", true], ["private", true], ["shared", false]] as const) {
    const note = await postOp<{ private: boolean }>(srv, "read_concept", { id });
    expect(listed.body.result?.find((row) => row.id === id)?.private).toBe(expected);
    expect(note.body.result?.private).toBe(expected);
  }
});

test("read-only brain refuses writes and never creates an index", async () => {
  const bundle = join(root, "ro-brain");
  await mkdir(bundle, { recursive: true });
  await writeFile(join(bundle, "index.md"), '---\nokf_version: "0.2"\n---\n# Read-only\n');
  await writeFile(join(bundle, "note.md"), '---\ntype: note\ntitle: Static note\ndescription: Read only\n---\nHello.\n');

  const srv = startServer(bundle, true);
  const writeAttempt = await postOp(srv, "capture", { text: "Should fail" });
  expect(writeAttempt.status).toBe(403);
  expect(existsSync(defaultDbPath(bundle))).toBe(false);

  const listed = await postOp<Array<{ id: string; private: boolean; source: string | null }>>(srv, "list_concepts", { detail: true });
  expect(listed.status).toBe(200);
  expect(listed.body.result).toEqual([
    expect.objectContaining({ id: "note", private: false, source: null }),
  ]);
});

test("Phase 4 Knowledge shell, five sidebar items, and lazy knowledge-views asset contracts", async () => {
  const bundle = join(root, "shell-brain");
  await mkdir(bundle, { recursive: true });
  await writeFile(join(bundle, "index.md"), '---\nokf_version: "0.2"\n---\n# Shell\n');

  const srv = startServer(bundle);
  const html = await (await fetch(srv.url)).text();
  expect(html).toContain('id="shell-brain-btn"');
  expect(html).toContain('id="shell-knowledge-nav"');
  expect(html).toContain('id="shell-knowledge-recent"');
  expect(html).toContain('id="shell-offline"');
  expect(html).toContain('New note');
  expect(html).toContain('Home');
  expect(html).toContain('Ask');
  expect(html).toContain('Library');
  expect(html).toContain('Add');
  expect(html).not.toContain('id="qs"');
  expect(html).not.toContain('src="/gui/knowledge-views.js"');

  const viewsRes = await fetch(new URL("gui/knowledge-views.js", srv.url));
  expect(viewsRes.status).toBe(200);
  expect(viewsRes.headers.get("content-type")).toContain("application/javascript");
  const viewsJs = await viewsRes.text();
  expect(viewsJs).toContain("renderLibrary");
  expect(viewsJs).toContain("renderNote");
  expect(viewsJs).toContain("renderAsk");
  expect(viewsJs).toContain("renderAdd");
  expect(viewsJs).toContain("Links and provenance");
  expect(viewsJs).toContain("Citations");
  expect(viewsJs).toContain('data-via="browse"');
  expect(viewsJs).toContain("data-rank=");

  const homeJs = await (await fetch(new URL("gui/knowledge.js", srv.url))).text();
  expect(homeJs).toContain("renderHome");
  expect(homeJs).toContain("mountComposer");
  expect(homeJs).not.toContain("Enable search and review");
});
