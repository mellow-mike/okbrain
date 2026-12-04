import assert from "node:assert/strict";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import { googleProvider } from "@earendil-works/pi-ai/providers/google";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser, type Locator, type Page, type Request as BrowserRequest } from "playwright";
import { createApiServer } from "../src/api.ts";
import { approvedSourceToolName } from "../src/core/coding/approved-source-tool.ts";
import { runCodingSession } from "../src/core/coding/durable.ts";
import type { CodingRunReport } from "../src/core/coding/run-report.ts";
import type { CodingSourceManifest } from "../src/core/coding/source-manifest.ts";
import { loadConfig } from "../src/core/config.ts";
import { closeCacheClient, createCacheClient, readCacheSettings } from "../src/core/engine/cache-settings.ts";
import { extractTargets } from "../src/core/graph/links.ts";
import { fmGenerated, fmSources, parse, serialize } from "../src/core/okf/document.ts";
import type { AskResult } from "../src/core/retrieval/ask.ts";
import { usabilityStorePath, type UsabilityExport } from "../src/core/usability.ts";
import type { VizGraph } from "../src/core/viz/export.ts";
import { buildMonorepo } from "../tests/fixtures/monorepo.ts";
import { githubBranchBrowserFixture } from "./github-branch-browser-fixture.ts";

const root = await mkdtemp(join(tmpdir(), "okbrain-browser-smoke-"));
process.env.XDG_CONFIG_HOME = join(root, "config");
process.env.XDG_DATA_HOME = join(root, "data");
process.env.APPDATA = join(root, "config");
process.env.LOCALAPPDATA = join(root, "data");
const bundle = join(root, "brain");
const postgresFixture = process.env.OKB_SMOKE_CACHE_URL;
await mkdir(bundle);
const standaloneState = join(root, "standalone-coding");
const standaloneModels = createModels();
const standaloneFaux = fauxProvider({ provider: "openai", models: [{ id: "browser-coding-fixture" }] });
standaloneModels.setProvider(standaloneFaux.provider);
const projectModels = createModels();
const projectFaux = fauxProvider({
  provider: "openai", models: [{ id: "browser-project-fixture", contextWindow: 65_536, maxTokens: 4_096 }],
});
projectModels.setProvider(projectFaux.provider);
projectModels.setProvider(googleProvider());
const branchBefore = "export const sourceMarker = 'approved browser source';\n";
const branchAfter = "export const sourceMarker = \"<script>branch preview stays text</script>\";\n";
const githubFixture = githubBranchBrowserFixture("browser.ts", branchBefore, branchAfter);
const driveId = "smoke_DriveDoc123";
const driveToken = "local.drive-browser-fixture-credential";
const server = createApiServer({
  bundle, port: 0,
  coding: { stateDir: join(root, "coding-projects"), models: projectModels, githubFetch: githubFixture.fetch },
  standaloneCoding: { stateDir: standaloneState, models: standaloneModels },
  liveSources: { directory: join(root, "source-credentials"), fetch: async (url, request) => {
    assert.equal(url.origin, "https://www.googleapis.com");
    assert.equal(new Headers(request.headers).get("Authorization"), `Bearer ${driveToken}`);
    if (url.pathname === `/drive/v3/files/${driveId}/export`) return new Response("Exact source text from the selected Drive document.");
    assert.equal(url.pathname, `/drive/v3/files/${driveId}`);
    return Response.json({ id: driveId, name: "Browser Drive document", mimeType: "application/vnd.google-apps.document", capabilities: { canDownload: true } });
  } },
});
const finishAnswer = Promise.withResolvers<void>();
const finishStandalone = Promise.withResolvers<void>();
const finishProject = Promise.withResolvers<void>();
let answerSource = "";
let modelFixtureCalls = 0;
const localAnswerTail = () => ` [${answerSource}] [unverified/raw-note]\n\n**Raw Markdown**`;
const chatFixture = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) {
  modelFixtureCalls++;
  const input = await req.json() as { stream?: boolean; model?: string; input?: string[] };
  if (new URL(req.url).pathname === "/embeddings") {
    assert.equal(input.model, "fixture-embedding-model");
    return Response.json({ data: input.input?.map(() => ({ embedding: [1, 0, 0, 0] })) });
  }
  assert.equal(input.stream, true);
  const encoder = new TextEncoder();
  function frame(content: string, finish_reason?: string) {
    return encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason }] })}\n\n`);
  }
  return new Response(new ReadableStream({ async start(controller) {
    controller.enqueue(frame("**Local answer**"));
    await finishAnswer.promise;
    controller.enqueue(frame(localAnswerTail(), "stop"));
    controller.close();
  } }), { headers: { "content-type": "text/event-stream" } });
} });
process.env.OKB_CHAT_PROVIDER = "ollama";
process.env.OKB_CHAT_BASE_URL = `http://127.0.0.1:${chatFixture.port}`;
process.env.OKB_EMBED_BASE_URL = `http://127.0.0.1:${chatFixture.port}`;
let browser: Browser | undefined;

async function selectGraphNote(page: Page, id: string) {
  const exists = (note: string) => {
    const { cy } = window as unknown as { cy?: { getElementById(id: string): { length: number; emit(event: string): void } } };
    return Boolean(cy?.getElementById(note).length);
  };
  await page.waitForFunction(exists, id);
  await page.evaluate(({ note }) => {
    const { cy } = window as unknown as { cy: { getElementById(id: string): { emit(event: string): void } } };
    cy.getElementById(note).emit("tap");
  }, { note: id });
}

const MORE_VIEWS = new Set(["Review", "Inbox", "Search", "Graph", "Focused map", "Sources", "Claims", "Activity", "Stats", "Accounts", "Export", "Setup"]);

async function openShellNav(target: Page, label: string) {
  const nav = target.getByRole("navigation", { name: "okbrain", exact: true });
  if (!await nav.isVisible()) {
    await target.getByRole("button", { name: "Open navigation", exact: true }).click();
    await nav.waitFor();
  }
  if (MORE_VIEWS.has(label)) {
    const moreBtn = nav.getByRole("button", { name: "More", exact: true });
    if (await moreBtn.getAttribute("aria-expanded") !== "true") await moreBtn.click();
    const mapped = label === "Stats" ? "Activity" : label;
    await target.locator("#more-menu").getByRole("menuitem", { name: mapped, exact: true }).click();
    return;
  }
  if (label !== "Settings" && await nav.locator("#shell-settings-back").isVisible()) {
    await nav.locator("#shell-settings-back").click();
    await nav.locator("#shell-settings-back").waitFor({ state: "hidden" });
    if (label === "Home") return;
    if (!await nav.isVisible()) {
      await target.getByRole("button", { name: "Open navigation", exact: true }).click();
      await nav.waitFor();
    }
  }
  if (label === "Coding" || label === "Work") {
    await nav.locator(".workspace-switch").getByRole("link", { name: "Work", exact: true }).click();
    return;
  }
  await nav.getByRole("link", { name: label, exact: true }).click();
}

async function openSettingsSection(page: Page, name: string) {
  const section = page.getByRole("navigation", { name: "Settings sections", exact: true });
  const link = section.getByRole("link", { name, exact: true });
  await link.click();
  await link.and(section.locator('[aria-current="page"]')).waitFor();
}

async function smokeAdvancedOperations(page: Page) {
  await openSettingsSection(page, "Advanced operations");
  const advanced = page.locator("#advanced-operations");
  await advanced.getByRole("combobox", { name: "Operation", exact: true }).selectOption("list_concepts");
  await advanced.getByLabel(/^--limit ·/u).fill("1");
  await advanced.getByRole("checkbox", { name: /^--detail ·/u }).check();
  const sent = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/op/list_concepts" &&
    response.request().postDataJSON().limit === 1);
  await advanced.getByRole("button", { name: "Run operation", exact: true }).click();
  const response = await sent;
  assert.ok(response.ok());
  assert.deepEqual(response.request().postDataJSON(), { detail: true, limit: 1 });
  await advanced.getByRole("status").getByText("Operation finished.", { exact: true }).waitFor();
  assert.equal(JSON.parse(await advanced.locator("[data-result]").innerText()).length, 1);
  await advanced.getByRole("combobox", { name: "Operation", exact: true }).selectOption("graph_data");
  assert.equal(await advanced.getByRole("checkbox", { name: /including private notes/u }).isChecked(), false);
  assert.equal(await advanced.getByRole("button", { name: "Save JSON", exact: true }).isVisible(), false);
  await openSettingsSection(page, "Connections");
  assert.equal(await advanced.count(), 0);

  const stdio = page.locator("#mcp-stdio");
  await stdio.getByText("MCP stdio client configuration", { exact: true }).click();
  const trusted = stdio.getByRole("checkbox", { name: /Allow this trusted client/u });
  assert.doesNotMatch(await stdio.locator("pre").innerText(), /--trusted/u);
  await trusted.check();
  assert.match(await stdio.locator("pre").innerText(), /--trusted/u);
  await trusted.uncheck();

  const bookmarklet = page.locator("#bm-out");
  const port = bookmarklet.getByRole("spinbutton", { name: "Local server port", exact: true });
  await port.fill("6377");
  await bookmarklet.getByRole("button", { name: "Update bookmarklet", exact: true }).click();
  await bookmarklet.getByRole("status").getByText(/running on port 6377/u).waitFor();
  const bookmark = await bookmarklet.getByRole("link", { name: "Clip to okbrain", exact: true }).getAttribute("href");
  assert.match(bookmark ?? "", /:6377\/clip\?token=/u);
  assert.ok(!bookmark?.includes(server.token));
}

try {
  browser = await chromium.launch({ executablePath: process.env.OKB_SMOKE_CHROMIUM || undefined });
  const page = await browser.newPage({ viewport: { width: 375, height: 700 }, reducedMotion: "reduce", locale: "en-US" });
  page.setDefaultTimeout(8000);
  const origin = new URL(server.url).origin;
  const errors: string[] = [];
  const outbound: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", async (route) => {
    if (new URL(route.request().url()).origin === origin) {
      await route.continue();
    } else {
      outbound.push(route.request().url());
      await route.abort();
    }
  });

  await page.goto(server.url);
  const nav = page.getByRole("navigation", { name: "okbrain" });
  const enable = page.getByRole("button", { name: "Enable search and review" });
  await enable.waitFor();
  // At phone width the top bar stays compact and the sidebar stays closed as a drawer.
  assert.ok((await page.locator(".shell-bar").boundingBox())!.height < 80);
  assert.equal(await nav.isVisible(), false);
  assert.equal(await page.title(), "Home · okbrain");
  await page.getByRole("heading", { name: "Start with a template" }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Create starter guide" }).isDisabled(), true);
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Skip to content");
  await page.keyboard.press("Enter");
  assert.equal(await page.evaluate(() => document.activeElement?.id), "view");

  await page.getByRole("textbox", { name: "Quick note" }).focus();
  await page.keyboard.type("Offline orchid propagation");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await page.getByRole("link", { name: "Open saved note" }).waitFor();
  answerSource = decodeURIComponent((await page.getByRole("link", { name: "Open saved note" }).getAttribute("href"))!.slice("#concept/".length));
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Open saved note");
  await page.keyboard.press("Enter");
  await page.getByText("Offline orchid propagation", { exact: true }).first().waitFor();
  const brainStatus = async (brain?: string) => {
    const response = await fetch(new URL("api/status", server.url), { headers: {
      "x-okb-token": server.token, ...(brain ? { "x-okb-brain": brain } : {}),
    } });
    if (!response.ok) assert.fail(await response.text());
    return await response.json() as { hasIndex: boolean; readonly: boolean };
  };
  const searchOperations = new Set(["/api/op/index", "/api/op/search"]);
  const firstPosts: string[] = [];
  const captureSearch = (request: BrowserRequest) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === "POST" && searchOperations.has(path)) firstPosts.push(path);
  };
  page.on("request", captureSearch);
  await page.keyboard.press("/");
  assert.equal(await page.evaluate(() => document.activeElement?.id), "qs-in");
  await page.keyboard.type("orchid");
  await page.keyboard.press("Enter");
  const buildSearch = page.getByRole("button", { name: "Build index and search", exact: true });
  await buildSearch.waitFor();
  const searchNotes = page.getByRole("searchbox", { name: "Search notes", exact: true });
  assert.equal(await searchNotes.inputValue(), "orchid");
  assert.equal((await brainStatus()).hasIndex, false);
  assert.deepEqual(firstPosts, []);
  const semantic = page.getByRole("checkbox", { name: "Use configured semantic retrieval" });
  assert.equal(await semantic.isChecked(), false);
  const retrievalProfile = page.getByRole("combobox", { name: "Retrieval profile" });
  await retrievalProfile.selectOption("lean");
  const maximumResults = page.getByRole("spinbutton", { name: "Maximum results", exact: true });
  assert.equal(await maximumResults.inputValue(), "20");
  await maximumResults.fill("35");
  const firstIndex = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/op/index");
  const orchidSearch = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/op/search");
  await buildSearch.focus();
  await page.keyboard.press("Enter");
  const indexed = await firstIndex;
  assert.ok(indexed.ok(), await indexed.text());
  const orchidResults = await orchidSearch;
  assert.ok(orchidResults.ok(), await orchidResults.text());
  assert.deepEqual(orchidResults.request().postDataJSON(), { query: "orchid", limit: 35, profile: "lean", "keyword-only": true });
  assert.deepEqual(firstPosts, ["/api/op/index", "/api/op/search"]);
  page.off("request", captureSearch);
  await page.getByRole("button", { name: "Search", exact: true }).waitFor();
  assert.equal(await searchNotes.inputValue(), "orchid");
  assert.equal(await maximumResults.inputValue(), "35");
  assert.equal(await retrievalProfile.inputValue(), "lean");
  assert.equal((await brainStatus()).hasIndex, true);
  assert.equal(modelFixtureCalls, 0);
  assert.deepEqual(outbound, []);
  const firstSearchHit = page.getByRole("link", { name: "Offline orchid propagation", exact: true });
  await firstSearchHit.waitFor();
  assert.equal(await firstSearchHit.evaluate((link) => link === document.activeElement), true);
  await page.locator("#sout mark", { hasText: "orchid" }).waitFor();
  await page.locator("#sout").getByRole("link", { name: "Focused map" }).click();
  await page.getByText("1 note, 0 links.").waitFor();

  const readonlyBrain = "readonly-search-fixture";
  const readonlyFolder = join(root, readonlyBrain);
  await mkdir(readonlyFolder);
  await writeFile(join(readonlyFolder, "orchids.md"), "---\ntype: note\ntitle: Read-only orchard reference\ngenerated:\n  by: human:smoke\n  at: '2026-01-01T00:00:00.000Z'\n---\nOrchid names.\n");
  const changeMount = (input: Record<string, unknown>) => fetch(new URL("api/brains/mounts", server.url), {
    method: "POST", headers: { "x-okb-token": server.token, "content-type": "application/json" }, body: JSON.stringify(input),
  });
  const mounted = await changeMount({ action: "register", name: readonlyBrain, path: readonlyFolder, readonly: true });
  assert.ok(mounted.ok, await mounted.text());
  const readonlySearch = await browser.newPage({ viewport: { width: 375, height: 700 }, reducedMotion: "reduce" });
  readonlySearch.setDefaultTimeout(8000);
  const indexAndLookupPosts: string[] = [];
  try {
    await readonlySearch.addInitScript((name) => localStorage.setItem("okb-gui-brain", name), readonlyBrain);
    readonlySearch.on("pageerror", (error) => errors.push(error.message));
    await readonlySearch.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) { outbound.push(url.href); return route.abort(); }
      if (searchOperations.has(url.pathname) || url.pathname === "/api/op/focused_map") indexAndLookupPosts.push(url.pathname);
      return route.continue();
    });
    await readonlySearch.goto(server.url + "#search/orchid");
    await readonlySearch.getByText(/This read-only brain has no local search index\./).waitFor();
    assert.equal(await readonlySearch.locator("#brain").inputValue(), readonlyBrain);
    assert.equal(await readonlySearch.getByRole("button", { name: "Build index and search", exact: true }).count(), 0);
    await openShellNav(readonlySearch, "Focused map");
    await readonlySearch.getByRole("heading", { name: "Focused map", exact: true }).waitFor();
    await readonlySearch.getByText(/This read-only brain has no local search index\./).waitFor();
    assert.equal(await readonlySearch.getByRole("button", { name: /Build .*map/ }).count(), 0);
    await readonlySearch.getByRole("link", { name: "Browse its notes", exact: true }).click();
    await readonlySearch.getByRole("link", { name: "Read-only orchard reference", exact: true }).waitFor();
    assert.deepEqual(indexAndLookupPosts, []);
    const status = await brainStatus(readonlyBrain);
    assert.equal(status.hasIndex, false);
    assert.equal(status.readonly, true);

    const unlocked = await changeMount({ action: "update", previous: readonlyBrain, name: readonlyBrain, readonly: false });
    assert.ok(unlocked.ok, await unlocked.text());
    await readonlySearch.goto(server.url + "#map/orchids");
    await readonlySearch.reload();
    const buildMap = readonlySearch.getByRole("button", { name: "Build index and map", exact: true });
    await buildMap.waitFor();
    assert.deepEqual(indexAndLookupPosts, []);
    await readonlySearch.getByRole("link", { name: "Start with search", exact: true }).click();
    const mapQuery = readonlySearch.getByRole("searchbox", { name: "Question or project" });
    await mapQuery.fill("orchid");
    const mapSource = readonlySearch.getByRole("combobox", { name: "Source", exact: true });
    await mapSource.selectOption("notes");
    const mapDate = readonlySearch.getByLabel("Updated since", { exact: true });
    await mapDate.fill("2020-01-01");
    const firstMap = readonlySearch.waitForResponse((response) => new URL(response.url()).pathname === "/api/op/focused_map");
    await buildMap.focus();
    await readonlySearch.keyboard.press("Enter");
    const mapResponse = await firstMap;
    assert.ok(mapResponse.ok(), await mapResponse.text());
    assert.deepEqual(mapResponse.request().postDataJSON(), { query: "orchid", source: "notes", since: "2020-01-01", "include-private": false });
    assert.deepEqual(indexAndLookupPosts, ["/api/op/index", "/api/op/focused_map"]);
    const mappedNote = readonlySearch.locator("#map-result").getByRole("link", { name: "Read-only orchard reference", exact: true });
    await mappedNote.waitFor();
    assert.equal(await mappedNote.evaluate((link) => link === document.activeElement), true);
    assert.equal(await mapQuery.inputValue(), "orchid");
    assert.equal(await mapSource.inputValue(), "notes");
    assert.equal(await mapDate.inputValue(), "2020-01-01");
    assert.equal(modelFixtureCalls, 0);
  } finally {
    await readonlySearch.close();
    const unmounted = await changeMount({ action: "remove", previous: readonlyBrain });
    assert.ok(unmounted.ok, await unmounted.text());
  }
  await openShellNav(page, "Ask");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin });
  const copyAskLabel = "Copy answer with citations";
  const copyAsk = page.getByRole("button", { name: copyAskLabel, exact: true });
  const saveAsk = page.getByRole("button", { name: "Save as private draft", exact: true });
  const confirmAskDraft = page.getByRole("button", { name: "Save private draft", exact: true });
  const openAskDraft = page.getByRole("link", { name: "Open saved draft", exact: true });
  const askDraftRoute = "**/api/ask/private-draft";
  async function verifyAskCopy(expected: string, citations: string[]) {
    await copyAsk.click();
    await page.getByText("Answer Markdown copied.", { exact: true }).waitFor();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    assert.equal(copied, expected);
    assert.deepEqual(extractTargets("db_only/copy-test", copied), citations);
    await verifyClipboardFallback(page, copyAskLabel, "Use your copy shortcut to copy the selected answer Markdown.", "Answer Markdown", expected);
  }
  type SaveAskRequest = Pick<AskResult, "answer" | "citations" | "provider" | "model"> & { receipt: string; question: string };
  const draftRequests: SaveAskRequest[] = [];
  const savedDrafts: { id: string; created: boolean }[] = [];
  let saveAttempts = 0;
  await page.route(askDraftRoute, async (route) => {
    saveAttempts++;
    draftRequests.push(route.request().postDataJSON());
    const response = await route.fetch();
    const payload = await response.json();
    if (!response.ok()) return route.fulfill({ response, json: payload });
    savedDrafts.push(payload.result);
    if (saveAttempts === 1) return route.fulfill({ status: 503, json: { error: "Fixture lost the saved response." } });
    await route.fulfill({ response, json: payload });
  });
  try {
    await page.getByRole("textbox", { name: "Question", exact: true }).fill("orchid");
    await page.getByRole("button", { name: "Ask", exact: true }).click();
    await page.locator("#askout", { hasText: "**Local answer**" }).waitFor();
    await page.getByRole("button", { name: "Stop", exact: true }).waitFor();
    assert.equal(await copyAsk.count(), 0);
    assert.equal(await saveAsk.count(), 0);
    finishAnswer.resolve();
    await page.locator("#askout strong", { hasText: "Local answer" }).waitFor();
    await page.locator("#asksrc").getByRole("link", { name: "Offline orchid propagation", exact: true }).waitFor();
    await page.getByRole("button", { name: "Open source 1, Offline orchid propagation", exact: true }).click();
    const sourceDrawer = page.getByRole("dialog", { name: "Answer sources", exact: true });
    await sourceDrawer.locator(".answer-source details[open]").waitFor();
    await sourceDrawer.getByRole("button", { name: "Close answer sources", exact: true }).click();
    const modelCallsAfterAnswer = modelFixtureCalls;
    await verifyAskCopy("## Question\n\n> orchid\n\n## Verified citations\n\n- [Offline orchid propagation](/" + answerSource + ".md)\n\n" +
      "## Answer\n\n**Local answer**" + localAnswerTail(), [answerSource]);
    await saveAsk.click();
    await page.getByText(/Save the question, answer, and verified citations in .* as a private draft\./).waitFor();
    assert.equal(saveAttempts, 0);
    await page.locator("#ask-copy").getByRole("button", { name: "Cancel", exact: true }).click();
    assert.equal(await confirmAskDraft.count(), 0);
    assert.equal(saveAttempts, 0);
    await saveAsk.press("Enter");
    assert.equal(await confirmAskDraft.evaluate((button) => button === document.activeElement), true);
    await confirmAskDraft.click();
    await page.getByText("Fixture lost the saved response.", { exact: true }).waitFor();
    await confirmAskDraft.click();
    await openAskDraft.waitFor();
    await page.getByText(/Private draft already saved\./).waitFor();
    assert.equal(saveAttempts, 2);
    const localAsk = draftRequests[0]!;
    assert.deepEqual(draftRequests, [localAsk, localAsk]);
    assert.deepEqual(Object.keys(localAsk).sort(), ["answer", "citations", "model", "provider", "question", "receipt"]);
    assert.ok(localAsk.receipt);
    assert.equal(localAsk.question, "orchid");
    assert.equal(localAsk.answer, "**Local answer**" + localAnswerTail());
    assert.deepEqual(localAsk.citations, [{ id: answerSource, title: "Offline orchid propagation" }]);
    const saved = savedDrafts[0]!;
    assert.match(saved.id, /^db_only\//);
    assert.deepEqual(savedDrafts, [{ id: saved.id, created: true }, { id: saved.id, created: false }]);
    assert.equal(await openAskDraft.getAttribute("href"), "#concept/" + encodeURIComponent(saved.id));
    const draft = parse(await Bun.file(join(bundle, ...saved.id.split("/")) + ".md").text());
    assert.equal(draft.frontmatter.status, "draft");
    assert.equal(draft.frontmatter.db_only, true);
    assert.equal(fmGenerated(draft.frontmatter)?.by, localAsk.provider + "/" + localAsk.model);
    assert.deepEqual(fmSources(draft.frontmatter).map(({ resource, title }) => ({ resource, title })),
      [{ resource: "/" + answerSource + ".md", title: "Offline orchid propagation" }]);
    assert.match(draft.body, /## Question[\s\S]*orchid[\s\S]*## Answer/);
    assert.ok(draft.body.includes(localAsk.answer));
    await openAskDraft.click();
    await page.locator(".concept-head").getByRole("heading", { name: String(draft.frontmatter.title), exact: true }).waitFor();
    const removedDraft = await fetch(new URL("api/op/delete_concept", server.url), {
      method: "POST", headers: { "x-okb-token": server.token, "content-type": "application/json" }, body: JSON.stringify({ id: saved.id }),
    });
    assert.ok(removedDraft.ok, await removedDraft.text());
    assert.equal(modelFixtureCalls, modelCallsAfterAnswer);
  } finally { await page.unroute(askDraftRoute); }

  await openShellNav(page, "Ask");
  await page.getByRole("button", { name: "Conversations", exact: true }).click();
  const threadDrawer = page.getByRole("dialog", { name: "Conversations", exact: true });
  await threadDrawer.getByRole("searchbox", { name: "Filter conversations", exact: true }).fill("orchid");
  await threadDrawer.getByRole("link", { name: /^orchid/u }).click();
  await page.getByRole("heading", { name: "orchid", exact: true }).waitFor();
  assert.match(new URL(page.url()).hash, /^#ask\/[0-9a-f-]{36}$/u);
  await page.getByText("Previous exchange", { exact: true }).click();
  await page.getByRole("checkbox", { name: "Include this exchange in the follow-up" }).check();
  await page.getByRole("textbox", { name: "Question", exact: true }).fill("What about drainage?");
  const askFollowUpRequest = page.waitForRequest((request) => new URL(request.url()).pathname === "/api/ask/stream" &&
    request.postDataJSON().question === "What about drainage?");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  assert.equal((await askFollowUpRequest).postDataJSON().conversation.includePrevious, true);
  await page.locator("#askout strong", { hasText: "Local answer" }).waitFor();
  await page.getByText("Conversation options", { exact: true }).click();
  await page.getByRole("textbox", { name: "Conversation title", exact: true }).fill("Orchid research");
  await page.getByRole("button", { name: "Rename", exact: true }).click();
  await page.getByRole("heading", { name: "Orchid research", exact: true }).waitFor();
  await page.setViewportSize({ width: 1440, height: 900 });
  const knowledgeSidebar = nav.locator(".knowledge-navigation");
  await knowledgeSidebar.getByRole("link", { name: /^Orchid research/u }).waitFor();
  const knowledgeColumns = await page.evaluate(() => Array.from(document.querySelectorAll("#nav, .knowledge-main, .answer-inspector"), (panel) => {
    const { x, width } = panel.getBoundingClientRect();
    return { x, width };
  }));
  assert.equal(knowledgeColumns.length, 3);
  assert.equal(knowledgeColumns[0]!.width, 260);
  assert.ok(knowledgeColumns[1]!.width >= 480 && knowledgeColumns[2]!.width >= 310);
  assert.ok(knowledgeColumns.every((panel, index) => index === 0 || panel.x > knowledgeColumns[index - 1]!.x));
  await page.setViewportSize({ width: 375, height: 700 });

  await openShellNav(page, "Review");
  await page.getByRole("button", { name: /Reviewed/ }).first().waitFor();
  // A checkbox keeps its place beside the first line of its label when the words wrap at this width.
  assert.equal(await page.locator("#rgarnish").evaluate((box) => {
    const words = document.createRange();
    words.selectNodeContents(box.nextSibling!);
    const lines = words.getClientRects();
    const first = lines[0]!;
    const edge = box.getBoundingClientRect();
    return lines.length > 1 && first.top < edge.bottom && first.bottom > edge.top && first.left > edge.right;
  }), true);
  await page.getByLabel("Queue size", { exact: true }).fill("1");
  await page.locator("#rprofile").selectOption("lean");
  await page.getByRole("button", { name: "Update queue" }).click();
  await page.locator("#rlist .card").waitFor();
  assert.equal(await page.locator("#rlist .card").count(), 1);
  await page.getByLabel("Snooze days", { exact: true }).fill("3");
  const snoozed = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/op/review_snooze");
  await page.getByRole("button", { name: "Snooze", exact: true }).click();
  assert.equal((await snoozed).request().postDataJSON().days, 3);
  await page.keyboard.press("/");
  assert.equal(await page.evaluate(() => document.activeElement?.id), "qs-in");

  await openShellNav(page, "Add");
  await page.locator("#cap-text").fill("Source notes about a pressed violet.");
  await page.locator("#cap-title").fill("Violet field notes");
  await page.locator("#capf").getByRole("button", { name: "Capture", exact: true }).click();
  await page.locator("#cap-out").getByRole("link", { name: "open", exact: true }).click();
  await page.getByRole("heading", { name: "Violet field notes", exact: true }).waitFor();
  await openShellNav(page, "Add");
  await page.getByText("Highlights and tags", { exact: true }).click();
  await page.locator("#clipf").getByLabel("Quote", { exact: true }).waitFor();
  const markdownFolder = join(root, "garden-library");
  await mkdir(join(markdownFolder, "spring"), { recursive: true });
  const markdown = join(markdownFolder, "spring", "garden-card.md");
  await writeFile(markdown, "# Garden card\n\nFor the spring beds.\n");
  const directImporter = page.getByText("Import directly from a server path", { exact: true });
  await directImporter.click();
  await page.locator("#imp-path").fill(markdown);
  await page.locator("#imp-type").fill("reference");
  await page.locator("#impf").getByRole("button", { name: "Import", exact: true }).click();
  const directResult = page.locator("#imp-out");
  await directResult.getByText(/1 imported, 0 skipped/).waitFor();
  const directCard = Bun.file(join(bundle, "garden-card.md"));
  const directMarkdown = await directCard.text();
  assert.match(directMarkdown, /^type: reference$/m);
  const importedCard = directResult.getByRole("link", { name: "garden-card", exact: true });
  assert.equal(await importedCard.getAttribute("href"), "#concept/garden-card");
  assert.equal(await importedCard.evaluate((link) => link === document.activeElement), true);
  await page.keyboard.press("Enter");
  await page.locator(".concept-head").getByRole("heading", { name: "Garden card", exact: true }).waitFor();
  await openShellNav(page, "Add");
  await directImporter.click();
  await page.locator("#imp-path").fill(markdown);
  await page.locator("#impf").getByRole("button", { name: "Import", exact: true }).click();
  await directResult.getByText(/0 imported, 1 skipped/).waitFor();
  await directResult.getByText(/garden-card\.md.*concept exists: garden-card/).waitFor();
  assert.equal(await directCard.text(), directMarkdown);

  const chooseMarkdown = page.getByRole("link", { name: "Choose Markdown files", exact: true });
  await chooseMarkdown.focus();
  await page.keyboard.press("Enter");
  await page.waitForURL((url) => url.hash === "#sources/markdown");
  const sourceFiles = page.locator("#source-files-form");
  const sourceResult = page.locator("#source-files-result");
  assert.equal(await sourceFiles.getByRole("combobox", { name: /File format/ }).inputValue(), "markdown");
  assert.equal(await sourceFiles.getByLabel("Source name", { exact: true }).inputValue(), "Markdown library");
  const chooseFolder = sourceFiles.getByLabel("Or choose the extracted folder", { exact: true });
  await chooseFolder.setInputFiles(markdownFolder);
  const previewFiles = sourceFiles.getByRole("button", { name: "Preview files", exact: true });
  const saveFiles = sourceResult.getByRole("button", { name: "Import selected drafts", exact: true });
  const sourceUpload = (response: { url(): string }) => {
    const url = new URL(response.url());
    return url.pathname === "/api/personal/sources/upload" && url.searchParams.get("kind") === "markdown";
  };
  const previewUpload = page.waitForResponse(sourceUpload);
  await previewFiles.click();
  const previewed = await previewUpload;
  assert.ok(previewed.ok(), await previewed.text());
  assert.equal((await previewed.request().allHeaders())["x-okb-preview"], undefined);
  const { result: markdownPreview } = await previewed.json() as {
    result: { preview: string; rows: { id: string; path: string; status: string }[] };
  };
  assert.equal(markdownPreview.rows.length, 1);
  const [draft] = markdownPreview.rows;
  assert.ok(draft);
  assert.equal(draft.status, "new");
  assert.equal(draft.path, "spring/garden-card.md");
  assert.match(draft.id, /^db_only\/imports\/markdown-/);
  const draftTarget = `#concept/${encodeURIComponent(draft.id)}`;
  const privatePath = join(bundle, `${draft.id}.md`);
  await sourceResult.getByText(/For the spring beds\./).waitFor();
  assert.equal(await Bun.file(privatePath).exists(), false);

  const confirmedUpload = page.waitForResponse(sourceUpload);
  await saveFiles.click();
  const confirmed = await confirmedUpload;
  assert.ok(confirmed.ok(), await confirmed.text());
  assert.equal((await confirmed.request().allHeaders())["x-okb-preview"], markdownPreview.preview);
  await sourceFiles.getByText("1 private draft saved.", { exact: true }).waitFor();
  const privateLink = sourceResult.getByRole("link", { name: "Garden card", exact: true });
  assert.equal(await privateLink.getAttribute("href"), draftTarget);
  await privateLink.click();
  await page.locator(".concept-head").getByRole("heading", { name: "Garden card", exact: true }).waitFor();
  const privateCard = Bun.file(privatePath);
  const privateMarkdown = await privateCard.text();
  assert.match(privateMarkdown, /For the spring beds\./);

  await openShellNav(page, "Add");
  await chooseMarkdown.click();
  await chooseFolder.setInputFiles(markdownFolder);
  await previewFiles.click();
  await sourceResult.getByText("Already imported and skipped (1)", { exact: true }).waitFor();
  assert.equal(await privateLink.getAttribute("href"), draftTarget);
  assert.equal(await saveFiles.count(), 0);
  await privateLink.click();
  await page.locator(".concept-head").getByRole("heading", { name: "Garden card", exact: true }).waitFor();
  assert.equal(await privateCard.text(), privateMarkdown);
  assert.equal(await directCard.text(), directMarkdown);

  await openShellNav(page, "Accounts");
  await page.getByText("No connected account is selected.").waitFor();
  await page.getByRole("link", { name: "Ask with ChatGPT", exact: true }).click();
  await page.getByText("Connect an eligible account to continue.").waitFor();
  assert.equal(await copyAsk.count(), 0);
  assert.equal(await saveAsk.count(), 0);
  const planRoute = "**/api/plan/*";
  const planCalls: string[] = [];
  const planAnswerStarted = Promise.withResolvers<void>();
  const finishPlanAnswer = Promise.withResolvers<void>();
  let planAnswers = 0;
  const planQuestion = "What did we save?\nKeep the **answer** grounded.";
  const planTitle = "Orchid [field notes] *spring*";
  const planId = "orchids (lab)#%";
  const planNote = join(bundle, planId + ".md");
  await writeFile(planNote, serialize({ frontmatter: { type: "note", title: planTitle }, body: "Local citation fixture.\n" }));
  const planCitation = { id: planId, title: planTitle };
  const planMarkdown = "**Plan answer**\n\n```md\n[literal]\n```\n\n[" + planId + "] [unverified/other-note]";
  await page.route(planRoute, async (route) => {
    const action = new URL(route.request().url()).pathname.split("/").at(-1)!;
    planCalls.push(action);
    let result: unknown;
    switch (action) {
      case "status": result = { connected: true, sharing: true, account: "browser-plan-fixture" }; break;
      case "models": result = [{ slug: "plan-model-fixture", name: "Plan model fixture" }]; break;
      case "preview": result = {
        id: "plan-preview-fixture", account: "browser-plan-fixture", model: "plan-model-fixture",
        sources: [{ ...planCitation, text: "Exact original excerpt." }, { id: "unverified/other-note", title: "Unused", text: "Uncited excerpt." }],
      }; break;
      case "answer":
        planAnswers++;
        planAnswerStarted.resolve();
        await finishPlanAnswer.promise;
        result = {
          answer: planMarkdown, citations: planAnswers === 1 ? [planCitation, { id: "../../unsafe", title: "Unsafe citation" }] : [planCitation],
          context: [planCitation, { id: "unverified/other-note", title: "Unused" }],
          provider: "chatgpt-plan", model: "plan-model-fixture", draftReceipt: "plan-draft-fixture",
        };
        break;
      default: throw new Error("Unexpected plan request " + action);
    }
    await route.fulfill({ json: { result } });
  });
  let planSaves = 0;
  await page.route(askDraftRoute, async (route) => {
    planSaves++;
    assert.deepEqual(route.request().postDataJSON(), {
      receipt: "plan-draft-fixture", question: planQuestion, answer: planMarkdown,
      citations: [planCitation], provider: "chatgpt-plan", model: "plan-model-fixture",
    });
    await route.fulfill({ json: { result: { id: "db_only/answers/plan-draft-fixture", created: true } } });
  });
  try {
    await page.reload();
    const planInput = page.getByRole("textbox", { name: "Question", exact: true });
    await planInput.fill(planQuestion);
    await page.getByRole("button", { name: "Preview sources", exact: true }).click();
    const sendPlan = page.getByRole("button", { name: "Send question and excerpts", exact: true });
    await sendPlan.waitFor();
    assert.equal(await copyAsk.count(), 0);
    assert.equal(await saveAsk.count(), 0);
    await sendPlan.click();
    await planAnswerStarted.promise;
    assert.equal(await copyAsk.count(), 0);
    assert.equal(await saveAsk.count(), 0);
    finishPlanAnswer.resolve();
    await verifyAskCopy("## Question\n\n> What did we save?\n> Keep the **answer** grounded.\n\n## Verified citations\n\n" +
      "- [Orchid \\[field notes\\] \\*spring\\*](/orchids%20%28lab%29%23%25.md)\n\n## Answer\n\n" + planMarkdown, [planId]);
    await saveAsk.click();
    await confirmAskDraft.waitFor();
    await planInput.fill("Another question");
    assert.equal(await copyAsk.count(), 0);
    assert.equal(await confirmAskDraft.count(), 0);
    assert.equal(planSaves, 0);
    await planInput.fill(planQuestion);
    await page.getByRole("button", { name: "Preview sources", exact: true }).click();
    await sendPlan.click();
    await saveAsk.click();
    assert.equal(planSaves, 0);
    await confirmAskDraft.click();
    await openAskDraft.waitFor();
    assert.equal(await openAskDraft.getAttribute("href"), "#concept/db_only%2Fanswers%2Fplan-draft-fixture");
    assert.equal(planSaves, 1);
    assert.deepEqual(planCalls, ["status", "models", "preview", "answer", "preview", "answer"]);
  } finally {
    finishPlanAnswer.resolve();
    await page.unroute(planRoute);
    await page.unroute(askDraftRoute);
    await rm(planNote, { force: true });
  }
  await openShellNav(page, "Settings");
  await page.getByRole("heading", { name: "This server", exact: true }).waitFor();
  assert.equal(await page.locator("#cache-settings, #brain-mount-settings, #advanced-operations").count(), 0);
  await smokeAdvancedOperations(page);
  await openSettingsSection(page, "Search and cache");
  const cacheSettings = page.locator("#cache-settings");
  await cacheSettings.getByText("SQLite", { exact: true }).waitFor();
  await cacheSettings.getByText("Change cache backend", { exact: true }).click();
  const cacheConnection = cacheSettings.getByLabel("Local PostgreSQL connection URL", { exact: true });
  assert.equal(await cacheConnection.getAttribute("type"), "password");
  await cacheConnection.fill("postgresql://user:browser-fixture-secret@example.invalid/brain");
  await cacheSettings.getByRole("button", { name: "Connect and use PostgreSQL" }).click();
  await cacheSettings.getByRole("status").getByText(/loopback address/).waitFor();
  assert.doesNotMatch(await cacheSettings.getByRole("status").innerText(), /browser-fixture-secret/);
  await cacheSettings.getByText("SQLite", { exact: true }).waitFor();
  if (postgresFixture) {
    await cacheConnection.fill(postgresFixture);
    await cacheSettings.getByRole("button", { name: "Connect and use PostgreSQL" }).click();
    await cacheSettings.getByText("PostgreSQL with pgvector", { exact: true }).waitFor();
    assert.equal(await cacheConnection.inputValue(), "");
    await openSettingsSection(page, "Maintenance");
    const indexed = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/op/index");
    await page.getByRole("button", { name: "Re-index", exact: true }).click();
    assert.equal((await indexed).status(), 200);
    await openShellNav(page, "Search");
    await page.getByRole("searchbox", { name: "Search notes", exact: true }).fill("orchid");
    await page.getByRole("searchbox", { name: "Search notes", exact: true }).press("Enter");
    await page.locator("#sout mark", { hasText: "orchid" }).first().waitFor();
    await openShellNav(page, "Settings");
    await openSettingsSection(page, "Search and cache");
    await cacheSettings.getByText("Change cache backend", { exact: true }).click();
    await cacheSettings.getByRole("button", { name: "Use SQLite", exact: true }).click();
    await cacheSettings.getByText("SQLite", { exact: true }).waitFor();
  }
  await cacheSettings.getByText("Change cache backend", { exact: true }).click();
  // A control that does not apply stays hidden, whatever its class displays as (B21).
  assert.equal(await cacheSettings.getByRole("button", { name: "Use SQLite", exact: true }).isVisible(), false);
  await openSettingsSection(page, "Privacy and usage");
  await page.getByText("Local counts are off.", { exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Turn off and clear counts" }).isVisible(), false);
  await page.getByRole("button", { name: "Turn on local counts" }).click();
  await page.getByText("Counting local usage.", { exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Turn on local counts" }).isVisible(), false);
  await page.evaluate((id) => { location.hash = "#concept/" + encodeURIComponent(id); }, answerSource);
  await page.getByText("1 open · 0 Ask citations").waitFor();
  await openShellNav(page, "Settings");
  await openSettingsSection(page, "Privacy and usage");
  await page.getByRole("button", { name: "Turn off and clear counts" }).click();
  await page.getByText("Local counts are off.", { exact: true }).waitFor();
  await openSettingsSection(page, "Brain folders");
  await page.getByLabel("Folder path in this brain", { exact: true }).fill("inbox");
  await page.getByRole("button", { name: "Enable folder log" }).click();
  await page.getByText("inbox/log.md created.", { exact: true }).waitFor();
  assert.equal(await Bun.file(join(bundle, "inbox", "log.md")).text(), "# Log\n");
  await page.getByLabel("Index format", { exact: true }).selectOption("reference");
  await page.getByRole("button", { name: "Update index files" }).click();
  await page.getByText("Markdown index files updated.", { exact: true }).waitFor();
  assert.match(await Bun.file(join(bundle, "inbox", "index.md")).text(), /^# note$/m);
  const policyId = "policies/browser-provenance";
  const policyTitle = "Browser provenance policy";
  const policySource = { id: "policy", resource: `${policyId}.md`, title: "Bundle-root policy source" };
  const policyYaml = `  - id: ${policySource.id}\n    resource: ${policySource.resource}\n    title: ${policySource.title}\n`;
  await mkdir(join(bundle, "policies"), { recursive: true });
  await writeFile(join(bundle, policySource.resource), `---\ntype: note\ntitle: ${policyTitle}\ndescription: A local fixture for a source link.\n---\nThe policy source lives at the bundle root.\n`);
  const orchidPath = join(bundle, `${answerSource}.md`);
  const orchidMarkdown = await Bun.file(orchidPath).text();
  assert.equal(parse(orchidMarkdown).frontmatter.sources, undefined);
  await writeFile(orchidPath, orchidMarkdown.replace(/^---\n/u, "---\nsources:\n" + policyYaml));
  await openSettingsSection(page, "Exports");
  assert.equal(await page.getByRole("checkbox", { name: "Include private drafts in graph export" }).isChecked(), false);
  await page.getByRole("checkbox", { name: "Embed app fonts in graph export" }).check();
  const exported = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/op/export_viz");
  await page.getByRole("button", { name: "Export viz.html" }).click();
  assert.equal((await exported).status(), 200);
  assert.match(await Bun.file(join(bundle, "viz.html")).text(), /data:font\/woff2;base64,/);
  const offlineViewer = await browser.newPage({ viewport: { width: 800, height: 560 }, reducedMotion: "reduce" });
  offlineViewer.on("pageerror", (error) => errors.push(error.message));
  await offlineViewer.route(/^https?:/, async (route) => { outbound.push(route.request().url()); await route.abort(); });
  try {
    await offlineViewer.goto(pathToFileURL(join(bundle, "viz.html")).href);
    await selectGraphNote(offlineViewer, answerSource);
    const detail = offlineViewer.locator("#detail");
    await detail.getByRole("heading", { name: "Offline orchid propagation" }).waitFor();
    const policyLink = detail.locator("dl .sources").getByRole("link", { name: policySource.title, exact: true });
    assert.equal(await policyLink.getAttribute("href"), "#concept:" + encodeURIComponent(policyId));
    await policyLink.click();
    await detail.getByRole("heading", { name: policyTitle, exact: true }).waitFor();
    await offlineViewer.locator("#filters input[data-type=note]").uncheck();
    assert.equal(await offlineViewer.locator("#filters input[data-type=note]").isChecked(), false);
  } finally { await offlineViewer.close(); }
  const graphJson = page.locator("#graph-json-export");
  const graphJsonButton = graphJson.getByRole("button", { name: "Export graph JSON", exact: true });
  const graphJsonPrivate = graphJson.getByRole("checkbox", { name: "Include private drafts in graph JSON", exact: true });
  const graphJsonRequests: unknown[] = [];
  const graphJsonApprovals: string[] = [];
  const recordGraphJson = (request: BrowserRequest) => {
    if (new URL(request.url()).pathname === "/api/op/export_graph") graphJsonRequests.push(request.postDataJSON());
  };
  async function saveGraphJson(name: string) {
    const saving = page.waitForEvent("download");
    await graphJsonButton.click();
    const download = await saving;
    assert.equal(download.suggestedFilename(), name);
    const saved = join(root, name);
    await download.saveAs(saved);
    const text = await Bun.file(saved).text();
    return { text, graph: JSON.parse(text) as VizGraph };
  }
  // One private draft by folder and one by flag, each with text no public note contains.
  const graphDrafts = [
    { id: "db_only/graph-export-folder", text: "Graph export folder marker.", flag: "" },
    { id: "policies/graph-export-flagged", text: "Graph export flag marker.", flag: "db_only: true\n" },
  ];
  await mkdir(join(bundle, "db_only"), { recursive: true });
  for (const { id, text, flag } of graphDrafts)
    await writeFile(join(bundle, `${id}.md`), `---\ntype: note\ntitle: Graph export draft\n${flag}---\n${text} See [policy](/${policyId}.md).\n`);
  page.on("request", recordGraphJson);
  try {
    assert.equal(await graphJsonPrivate.isChecked(), false);
    const shared = await saveGraphJson("okbrain-graph.json");
    await graphJson.getByRole("status").getByText(/^Saving okbrain-graph\.json with \d+ notes and \d+ links?\. Private drafts are left out\.$/).waitFor();
    assert.deepEqual(graphJsonRequests, [{ "include-private": false }]);
    assert.deepEqual(Object.keys(shared.graph).sort(), ["edges", "nodes"]);
    assert.ok(shared.graph.nodes.some((node) => node.id === answerSource && node.title === "Offline orchid propagation"));
    assert.ok(shared.graph.edges.some((edge) => edge.src === answerSource && edge.dst === policyId));
    assert.ok(shared.graph.nodes.every((node) => !node.id.startsWith("db_only/")));
    for (const { id, text } of graphDrafts) {
      assert.ok(shared.graph.nodes.every((node) => node.id !== id));
      assert.ok(shared.graph.edges.every((edge) => edge.src !== id && edge.dst !== id));
      assert.equal(shared.text.includes(text), false);
    }

    // Private drafts need the checkbox and an approval in the dialog for each export.
    await graphJsonPrivate.check();
    page.once("dialog", (dialog) => { graphJsonApprovals.push(dialog.message()); void dialog.dismiss(); });
    await graphJsonButton.click();
    assert.equal(await graphJsonButton.isEnabled(), true);
    assert.equal(graphJsonRequests.length, 1);
    page.once("dialog", (dialog) => { graphJsonApprovals.push(dialog.message()); void dialog.accept(); });
    const complete = await saveGraphJson("okbrain-graph-private.json");
    await graphJson.getByRole("status").getByText(/^Saving okbrain-graph-private\.json with \d+ notes and \d+ links?, including private drafts\.$/).waitFor();
    assert.deepEqual(graphJsonRequests.slice(1), [{ "include-private": true }]);
    assert.deepEqual(graphJsonApprovals, Array(2).fill("The graph JSON will contain private draft text. Export it?"));
    for (const { id, text } of graphDrafts) {
      assert.ok(complete.graph.nodes.find((node) => node.id === id)?.body.includes(text));
      assert.ok(complete.graph.edges.some((edge) => edge.src === id && edge.dst === policyId));
    }
    assert.ok(complete.graph.nodes.some((node) => node.id === draft.id));
    assert.ok(complete.graph.nodes.length >= shared.graph.nodes.length + graphDrafts.length + 1);
    await graphJsonPrivate.uncheck();
  } finally {
    page.off("request", recordGraphJson);
    for (const { id } of graphDrafts) await rm(join(bundle, `${id}.md`), { force: true });
  }
  const markdownExport = page.locator("#markdown-export");
  assert.equal(await markdownExport.getByRole("checkbox", { name: "Include private drafts in Markdown export" }).isChecked(), false);
  const vault = join(root, "exported vault");
  await markdownExport.getByLabel("New export folder (absolute path)").fill(vault);
  await markdownExport.getByRole("button", { name: "Export Markdown" }).click();
  await markdownExport.getByRole("status").getByText(/^Exported [1-9]\d* notes? to /).waitFor();
  assert.match(await Bun.file(join(vault, `${answerSource}.md`)).text(), /Offline orchid propagation/);
  await openSettingsSection(page, "AI providers");
  const keys = page.locator("#provider-keys");
  await keys.getByRole("combobox", { name: "API provider" }).selectOption("openai");
  await keys.getByLabel("API key", { exact: true }).fill("fixture-key-for-browser-smoke");
  await keys.getByRole("button", { name: "Save key" }).click();
  await keys.getByText("Key saved locally.", { exact: false }).waitFor();
  await keys.getByRole("button", { name: "Remove saved key" }).click();
  await keys.getByText("No saved key.", { exact: false }).waitFor();

  const previousAi = loadConfig().ai;
  await openSettingsSection(page, "Brain folders");
  await page.getByRole("button", { name: "Use as default brain" }).click();
  await page.getByText("This folder is the default.", { exact: true }).waitFor();
  assert.equal(loadConfig().defaultBundle, bundle);
  assert.deepEqual(loadConfig().ai, previousAi);
  await openSettingsSection(page, "AI providers");
  const providerForm = page.locator("#setf");
  await providerForm.getByLabel("Chat endpoint (optional)", { exact: true }).fill("http://127.0.0.1:21234/v1");
  await providerForm.getByLabel("Embedding endpoint (optional)", { exact: true }).fill("http://127.0.0.1:21235/v1");
  await providerForm.getByRole("button", { name: "Save", exact: true }).click();
  await page.locator("#set-out .notice").waitFor();
  assert.equal(loadConfig().ai?.baseUrl, "http://127.0.0.1:21234/v1");
  assert.equal(loadConfig().ai?.embedBaseUrl, "http://127.0.0.1:21235/v1");
  await providerForm.getByLabel("Restore default chat endpoint", { exact: true }).check();
  await providerForm.getByLabel("Restore default embedding endpoint", { exact: true }).check();
  await providerForm.getByRole("button", { name: "Save", exact: true }).click();
  await page.locator("#set-out .notice").waitFor();
  assert.equal(loadConfig().ai?.baseUrl, undefined);
  assert.equal(loadConfig().ai?.embedBaseUrl, undefined);

  await openSettingsSection(page, "Brain folders");
  const mounts = page.locator("#brain-mount-settings");
  await mounts.getByText("Add a brain folder", { exact: true }).click();
  await mounts.getByLabel("Mount name").fill("field-notes");
  await mounts.getByLabel("Folder action").selectOption("create");
  await mounts.getByLabel("Absolute folder path").fill(join(root, "field-notes"));
  await mounts.getByLabel("Default retrieval profile").selectOption("lean");
  await mounts.getByText("AI defaults for this brain", { exact: true }).click();
  await mounts.getByLabel("Brain chat provider").selectOption("llamacpp");
  await mounts.getByLabel("Brain chat model").fill("field-chat");
  await mounts.getByLabel("Brain embedding provider").selectOption("ollama");
  await mounts.getByLabel("Brain embedding model").fill("field-embed");
  await mounts.getByRole("button", { name: "Add brain folder" }).click();
  await page.getByRole("heading", { name: "field-notes", exact: true }).waitFor();
  assert.equal(await page.locator("#brain").inputValue(), "field-notes");
  assert.equal(await (await fetch(new URL("api/status", server.url), { headers: {
    "x-okb-token": server.token, "x-okb-brain": "field-notes",
  } })).json().then((data: { retrievalProfile: string }) => data.retrievalProfile), "lean");
  await page.getByLabel("Starter template").selectOption("projects");
  await page.getByText("This adds one editable Markdown guide.", { exact: false }).waitFor();
  await page.getByRole("button", { name: "Create starter guide" }).click();
  await page.getByRole("heading", { name: "Projects and decisions starter guide", exact: true }).waitFor();
  assert.match(await Bun.file(join(root, "field-notes", "start-here.md")).text(), /starter_template: projects/);
  await openShellNav(page, "Settings");

  await openSettingsSection(page, "Git sync");
  const privateSync = page.getByRole("region", { name: "Git sync", exact: true });
  const privateGitHub = privateSync.locator("[data-sync-github]");
  assert.equal(await privateGitHub.isVisible(), false);
  await privateSync.getByLabel("Origin HTTPS URL", { exact: true }).fill("https://github.com/fixture-owner/private-knowledge.git");
  const connectedPrivateOrigin = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/op/sync_settings" &&
    response.request().method() === "POST" && response.request().postDataJSON().action === "origin");
  await privateSync.getByRole("button", { name: "Connect origin", exact: true }).click();
  const privateOriginResponse = await connectedPrivateOrigin;
  assert.ok(privateOriginResponse.ok(), await privateOriginResponse.text());
  await privateGitHub.getByText("GitHub credentials", { exact: true }).click();
  await privateGitHub.getByText("fixture-owner/private-knowledge", { exact: true }).waitFor();
  const login = privateGitHub.getByLabel("GitHub login", { exact: true });
  const tokenInput = privateGitHub.getByLabel("GitHub personal access token", { exact: true });
  const fakeGitHubTokens = ["github_pat_" + "a".repeat(36), "github_pat_" + "b".repeat(36)];
  assert.equal(await tokenInput.getAttribute("type"), "password");
  for (const [index, fakeToken] of fakeGitHubTokens.entries()) {
    await login.fill("fixture-owner");
    await tokenInput.fill(fakeToken);
    const savedCredential = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/brains/sync-github" &&
      response.request().postDataJSON().action === "save");
    await privateGitHub.getByRole("button", { name: index === 0 ? "Save GitHub credential" : "Replace GitHub credential", exact: true }).click();
    const saved = await savedCredential;
    const receipt = await saved.text();
    assert.ok(saved.ok(), "GitHub credential save returned " + saved.status() + " " + receipt.replaceAll(fakeToken, "[credential]"));
    assert.equal(receipt.includes(fakeToken), false);
    await privateGitHub.getByText("GitHub credential saved.", { exact: true }).waitFor();
    assert.equal(await tokenInput.inputValue(), "");
  }
  const fieldBrain = join(root, "field-notes");
  const fieldConfig = await Bun.file(join(fieldBrain, ".git", "config")).text();
  for (const fakeToken of fakeGitHubTokens) assert.equal(fieldConfig.includes(fakeToken), false);
  assert.match(fieldConfig, /url = https:\/\/github\.com\/fixture-owner\/private-knowledge\.git/u);
  {
    const fieldGit = (...args: string[]) => {
      const result = Bun.spawnSync(["git", "-C", fieldBrain, ...args]);
      assert.equal(result.exitCode, 0, result.stderr.toString());
      return result.stdout.toString().trim();
    };
    const originalOrigin = "https://github.com/fixture-owner/private-knowledge.git";
    const noteBeforeOriginChange = await Bun.file(join(fieldBrain, "start-here.md")).text();
    const branchBeforeOriginChange = fieldGit("symbolic-ref", "HEAD");
    let connections = 0;
    const remote = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: {
      open(socket) { connections++; socket.end(); }, data() {},
    } });
    const proxy = `http://127.0.0.1:${remote.port}`;
    const proxySettings = { https_proxy: proxy, HTTPS_PROXY: proxy, no_proxy: "127.0.0.1,localhost", NO_PROXY: "127.0.0.1,localhost" };
    const previous = Object.keys(proxySettings).map((key) => [key, process.env[key]] as const);
    Object.assign(process.env, proxySettings);
    const manage = privateSync.getByText("Manage origin", { exact: true });
    const destination = privateSync.getByLabel("New origin HTTPS URL", { exact: true });
    const previewPanel = privateSync.locator("[data-sync-origin-preview]");
    const replace = previewPanel.getByRole("button", { name: "Replace origin", exact: true });
    const disconnect = previewPanel.getByRole("button", { name: "Disconnect origin", exact: true });
    const endpoint = "/api/op/sync_settings";
    const changes: unknown[] = [];
    const recordOrigin = (request: BrowserRequest) => {
      if (request.method() !== "POST" || new URL(request.url()).pathname !== endpoint) return;
      const body = request.postDataJSON();
      if (body.action === "origin-preview" || body.action === "origin-apply") changes.push(body);
    };
    const originReply = (action: string) => page.waitForResponse((response) => new URL(response.url()).pathname === endpoint &&
      response.request().method() === "POST" && response.request().postDataJSON().action === action);
    const showManage = async () => {
      await manage.waitFor();
      if (!await manage.evaluate((summary) => summary.parentElement instanceof HTMLDetailsElement && summary.parentElement.open)) await manage.click();
    };
    type OriginPreview = { approval: string; current: { origin: string; fetch: string; push: string }; proposed: OriginPreview["current"] | null };
    async function previewOrigin(button: string) {
      const requested = originReply("origin-preview");
      await privateSync.getByRole("button", { name: button, exact: true }).click();
      const response = await requested;
      const text = await response.text();
      assert.ok(response.ok(), text);
      for (const value of fakeGitHubTokens) assert.ok(!text.includes(value));
      return { text, result: (JSON.parse(text) as { result: OriginPreview }).result };
    }
    page.on("request", recordOrigin);
    try {
      const firstUrl = `https://127.0.0.1:${remote.port}/first.git`;
      const secondUrl = `https://127.0.0.1:${remote.port}/second.git`;
      await showManage();
      await destination.fill(firstUrl);
      const first = await previewOrigin("Preview origin change");
      await previewPanel.getByText("Current destination", { exact: true }).waitFor();
      await previewPanel.getByText("New destination", { exact: true }).waitFor();
      assert.deepEqual(first.result.current, { origin: originalOrigin, fetch: originalOrigin, push: originalOrigin });
      assert.deepEqual(first.result.proposed, { origin: firstUrl, fetch: firstUrl, push: firstUrl });
      assert.equal(fieldGit("remote", "get-url", "origin"), originalOrigin);
      await replace.waitFor();
      await destination.fill(secondUrl);
      await replace.waitFor({ state: "hidden" });
      const second = await previewOrigin("Preview origin change");
      await previewPanel.getByRole("button", { name: "Cancel origin change", exact: true }).click();
      await replace.waitFor({ state: "hidden" });
      assert.equal(fieldGit("remote", "get-url", "origin"), originalOrigin);
      assert.deepEqual(changes, [
        { action: "origin-preview", change: "replace", url: firstUrl },
        { action: "origin-preview", change: "replace", url: secondUrl },
      ]);
      assert.notEqual(second.result.approval, first.result.approval);

      await showManage();
      await destination.fill(secondUrl);
      const afterCancel = await previewOrigin("Preview origin change");
      const replacement = originReply("origin-apply");
      await replace.click();
      const replaced = await replacement;
      assert.ok(replaced.ok(), await replaced.text());
      await privateSync.getByText("Origin replaced. Use Sync now when you are ready to connect.", { exact: true }).waitFor();
      assert.deepEqual(changes.at(-1), { action: "origin-apply", change: "replace", url: secondUrl, approval: afterCancel.result.approval });
      assert.equal(fieldGit("remote", "get-url", "origin"), secondUrl);
      assert.equal(fieldGit("remote", "get-url", "--push", "origin"), secondUrl);
      await privateGitHub.getByText("The saved credential for fixture-owner/private-knowledge is inactive.", { exact: true }).waitFor();
      assert.equal(await tokenInput.isVisible(), false);

      const redactedPush = `https://127.0.0.1:${remote.port}/legacy-push.git`;
      const privateParts = ["fixture-inline-user", "fixture-inline-password", "fixture-query-secret", "fixture-hash-secret"];
      fieldGit("config", "--local", "remote.origin.pushurl",
        `https://${privateParts[0]}:${privateParts[1]}@127.0.0.1:${remote.port}/legacy-push.git?token=${privateParts[2]}#${privateParts[3]}`);
      await privateSync.getByRole("button", { name: "Refresh Git status", exact: true }).click();
      await privateSync.getByText(redactedPush, { exact: true }).waitFor();
      await showManage();
      const reviewed = await previewOrigin("Preview disconnection");
      assert.deepEqual(reviewed.result.current, { origin: secondUrl, fetch: secondUrl, push: redactedPush });
      assert.equal(reviewed.result.proposed, null);
      await previewPanel.getByText(redactedPush, { exact: true }).waitFor();
      const visiblePreview = await previewPanel.innerText();
      for (const value of privateParts) {
        assert.ok(!reviewed.text.includes(value));
        assert.ok(!visiblePreview.includes(value));
      }
      assert.ok(fieldGit("remote", "get-url", "--push", "origin").includes(privateParts[1]!));

      const removal = originReply("origin-apply");
      await disconnect.click();
      const removed = await removal;
      assert.ok(removed.ok(), await removed.text());
      await privateSync.getByText("Origin disconnected. Future syncs will commit locally.", { exact: true }).waitFor();
      assert.deepEqual(changes.at(-1), { action: "origin-apply", change: "disconnect", approval: reviewed.result.approval });
      assert.equal(fieldGit("remote"), "");
      assert.equal(fieldGit("symbolic-ref", "HEAD"), branchBeforeOriginChange);
      assert.equal(await Bun.file(join(fieldBrain, "start-here.md")).text(), noteBeforeOriginChange);
      await privateGitHub.getByText("The saved credential for fixture-owner/private-knowledge is inactive.", { exact: true }).waitFor();
      assert.equal(connections, 0);
    } finally {
      page.off("request", recordOrigin);
      for (const [key, value] of previous) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      remote.stop(true);
    }
  }
  await privateGitHub.getByRole("button", { name: "Remove GitHub credential", exact: true }).click();
  await privateGitHub.getByText("GitHub credential removed.", { exact: true }).waitFor();
  assert.equal(await privateGitHub.getByRole("button", { name: "Remove GitHub credential", exact: true }).isVisible(), false);

  await openSettingsSection(page, "Brain folders");
  const restorePanel = mounts.locator("[data-mount-restore-panel]");
  const restoreName = restorePanel.getByLabel("Restored brain name", { exact: true });
  const restoreToken = restorePanel.getByLabel("GitHub personal access token", { exact: true });
  const rememberRestore = restorePanel.getByRole("checkbox", { name: "Save credential for future sync", exact: true });
  const restoreButton = restorePanel.getByRole("button", { name: "Restore brain", exact: true });
  const restoreOrigin = "https://github.com/fixture-owner/backup.git";
  const restoredPath = join(root, "restored-notes");
  const retainedPath = join(root, "retained-notes");
  const restoreCommit = "d".repeat(40);
  const restoreRequest = Promise.withResolvers<void>();
  const releaseRestore = Promise.withResolvers<void>();
  const restores: unknown[] = [];
  const restoreRoute = "**/api/brains";
  await page.route(restoreRoute, async (route) => {
    const request = route.request();
    if (request.method() !== "POST") { await route.continue(); return; }
    const input = request.postDataJSON() as Record<string, unknown>;
    assert.equal(request.headers()["x-okb-brain"], "field-notes");
    restores.push(input);
    if (restores.length === 1) {
      restoreRequest.resolve();
      await releaseRestore.promise;
      await route.fulfill({ status: 409, json: {
        error: `The validated checkout is at ${retainedPath}. Use Register an existing folder to add it after checking the mount settings.`,
      } });
      return;
    }
    await mkdir(restoredPath);
    await writeFile(join(restoredPath, "restored-note.md"), "---\ntype: note\ntitle: Restored note\ndescription: Offline fixture\n---\nRestored source.\n");
    const registered = await fetch(new URL("api/brains/mounts", server.url), {
      method: "POST",
      headers: { "x-okb-token": server.token, "x-okb-brain": "field-notes", "content-type": "application/json" },
      body: JSON.stringify({ action: "register", name: input.name, path: restoredPath, readonly: false }),
    });
    assert.ok(registered.ok, await registered.text());
    await route.fulfill({ json: { result: {
      brain: { name: input.name, path: restoredPath, readonly: false }, path: restoredPath,
      origin: restoreOrigin, branch: input.branch, commit: restoreCommit, credentialSaved: true,
      warning: "Re-index this restored brain to refresh search and graph.",
    } } });
  });
  try {
    await restorePanel.getByText("Restore from GitHub", { exact: true }).click();
    await restoreName.fill("retained-notes");
    await restorePanel.getByLabel("Existing parent folder", { exact: true }).fill(root);
    await restorePanel.getByLabel("GitHub HTTPS URL", { exact: true }).fill(restoreOrigin);
    await restorePanel.getByLabel("Branch", { exact: true }).fill("backup/reviewed");
    await restorePanel.getByText("Private repository", { exact: true }).click();
    assert.equal(await restoreToken.getAttribute("type"), "password");
    assert.equal(await restoreToken.inputValue(), "");
    assert.equal(await rememberRestore.isEnabled(), false);
    await restorePanel.getByLabel("GitHub login", { exact: true }).fill("fixture-owner");
    await restoreToken.fill(fakeGitHubTokens[0]!);
    await restoreButton.click();
    await restoreRequest.promise;
    assert.equal(await restoreToken.inputValue(), "");
    assert.equal(await restoreButton.isEnabled(), false);
    releaseRestore.resolve();
    await restorePanel.getByText(/Use Register an existing folder/).waitFor();
    assert.equal(await restoreName.inputValue(), "retained-notes");
    assert.equal(await restoreToken.inputValue(), "");

    await restoreName.fill("restored-notes");
    await restoreToken.fill(fakeGitHubTokens[1]!);
    await rememberRestore.check();
    await restoreButton.click();
    await mounts.getByText("Restored restored-notes.", { exact: true }).waitFor();
    assert.equal(await mounts.locator("[data-restored-branch]").textContent(), "backup/reviewed");
    assert.equal(await mounts.locator("[data-restored-path]").textContent(), restoredPath);
    assert.equal(await mounts.locator("[data-restored-commit]").textContent(), restoreCommit);
    await mounts.getByText("GitHub credential saved for this brain.", { exact: true }).waitFor();
    await mounts.getByText("Re-index this restored brain to refresh search and graph.", { exact: true }).waitFor();
    assert.equal(await page.locator("#brain").inputValue(), "field-notes");
    assert.deepEqual(restores, [
      { action: "restore", name: "retained-notes", parent: root, url: restoreOrigin, branch: "backup/reviewed",
        login: "fixture-owner", token: fakeGitHubTokens[0], saveCredential: false },
      { action: "restore", name: "restored-notes", parent: root, url: restoreOrigin, branch: "backup/reviewed",
        login: "fixture-owner", token: fakeGitHubTokens[1], saveCredential: true },
    ]);
  } finally {
    releaseRestore.resolve();
    await page.unroute(restoreRoute);
  }
  await mounts.getByRole("button", { name: "Open restored brain", exact: true }).click();
  await page.waitForFunction((name) => document.querySelector("#brain")?.value === name && document.querySelector("[data-settings-brain]")?.textContent === name,
    "restored-notes");
  const restoredCard = mounts.locator("[data-mount]").filter({ hasText: "restored-notes" });
  await restoredCard.getByText("restored-notes", { exact: true }).click();
  await restoredCard.getByRole("button", { name: "Remove mount", exact: true }).click();
  await mounts.getByText("Mount removed. Its files are still in the folder.", { exact: true }).waitFor();
  assert.match(await Bun.file(join(restoredPath, "restored-note.md")).text(), /Restored source/);
  if (!await page.locator("#brain").isVisible()) { await page.getByRole("button", { name: "Open navigation", exact: true }).click(); await page.locator("#brain").waitFor(); }
  await page.locator("#brain").selectOption("field-notes");
  await page.waitForFunction(() => document.querySelector("[data-settings-brain]")?.textContent === "field-notes");

  await openSettingsSection(page, "Connections");
  await page.getByLabel("Local port", { exact: true }).fill("0");
  await page.getByRole("button", { name: "Start MCP HTTP" }).click();
  await page.getByText("MCP HTTP started.", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Stop MCP HTTP" }).click();
  await page.getByText("MCP HTTP stopped.", { exact: true }).waitFor();

  await openSettingsSection(page, "Brain folders");
  await mounts.getByText("field-notes", { exact: true }).click();
  const savedMount = mounts.locator("[data-mount-edit]");
  await savedMount.getByText("AI defaults for this brain", { exact: true }).click();
  assert.equal(await savedMount.getByLabel("Brain chat provider").inputValue(), "llamacpp");
  assert.equal(await savedMount.getByLabel("Brain chat model").inputValue(), "field-chat");
  assert.equal(await savedMount.getByLabel("Brain embedding provider").inputValue(), "ollama");
  assert.equal(await savedMount.getByLabel("Brain embedding model").inputValue(), "field-embed");
  await mounts.getByRole("button", { name: "Remove mount" }).click();
  await mounts.getByText("Mount removed. Its files are still in the folder.", { exact: true }).waitFor();
  assert.equal(await page.locator("#brain").inputValue(), "");

  await openSettingsSection(page, "Search and cache");
  const watcher = page.locator("#bundle-watch");
  await watcher.getByRole("button", { name: "Start watching" }).click();
  await watcher.getByText(/^Watching\. Last refresh/).waitFor();
  const refreshed = page.waitForResponse(async (response) => {
    if (new URL(response.url()).pathname !== "/api/brains/watch" || response.request().method() !== "GET") return false;
    return (await response.json()).result?.stats?.indexed === 1;
  });
  await writeFile(join(bundle, "external.md"), "---\ntype: note\ntitle: Watched field note\n---\nHellebore propagation\n\nSee [Graph waypoint](/graph-waypoint.md).\n");
  await refreshed;
  await watcher.getByRole("button", { name: "Stop watching" }).click();
  await watcher.getByText("Watching is off.", { exact: true }).waitFor();
  await writeFile(join(bundle, "graph-waypoint.md"), "---\ntype: note\ntitle: Graph waypoint\n---\nSee [Graph destination](/graph-destination.md).\n");
  await writeFile(join(bundle, "graph-destination.md"), "---\ntype: note\ntitle: Graph destination\n---\nThe end of the path.\n");
  assert.equal((await fetch(new URL("api/op/index", server.url), { method: "POST", headers: { "x-okb-token": server.token } })).status, 200);
  await openShellNav(page, "Search");
  await page.getByRole("searchbox", { name: "Search notes", exact: true }).fill("hellebore");
  await page.getByRole("searchbox", { name: "Search notes", exact: true }).press("Enter");
  await page.getByRole("link", { name: "Watched field note", exact: true }).waitFor();

  await openShellNav(page, "Graph");
  // Under the top bar the graph and its detail panel end at the bottom of the window, with the hint in sight.
  const hint = page.locator("#gdetail").getByText("Select a node to see its details.", { exact: true });
  await hint.waitFor();
  const windowHeight = page.viewportSize()!.height;
  const graphView = (await page.locator("#view").boundingBox())!;
  const hintBox = (await hint.boundingBox())!;
  assert.ok(Math.round(graphView.y + graphView.height) <= windowHeight);
  assert.ok(hintBox.y + hintBox.height <= windowHeight);
  assert.equal(await page.evaluate(() => document.documentElement.scrollHeight - document.documentElement.clientHeight), 0);
  await selectGraphNote(page, "external");
  await page.locator("#gdetail").getByRole("heading", { name: "Watched field note" }).waitFor();
  await page.locator("#gdetail").getByRole("link", { name: "Open", exact: true }).click();
  await page.locator(".concept-head").getByRole("heading", { name: "Watched field note" }).waitFor();
  await page.waitForFunction(() => !("cy" in window) || !window.cy);
  const neighbors = page.locator("#c-links");
  await neighbors.getByRole("link", { name: "Graph waypoint", exact: true }).waitFor();
  assert.equal(await neighbors.getByRole("link", { name: "Graph destination", exact: true }).count(), 0);
  await neighbors.getByLabel("Neighborhood depth", { exact: true }).fill("2");
  await neighbors.getByRole("button", { name: "Show links", exact: true }).click();
  await neighbors.getByRole("heading", { name: "2 hops away", exact: true }).waitFor();
  await neighbors.getByRole("link", { name: "Graph destination", exact: true }).waitFor();

  const exactTag = `Garden/orchid & Québec? #:% + "double" 'quote' <spring>`;
  await Promise.all([
    { id: "tagged-exact", type: "conversation", title: "Field tag example", tags: [exactTag] },
    { id: "tagged-prefix", type: "conversation", title: "Field tag extension", tags: [exactTag + " extra"] },
    { id: "tagged-title", type: "conversation", title: "Field title with " + exactTag, tags: [] },
    { id: "tagged-reference", type: "reference", title: "Field reference", tags: [exactTag] },
  ].map(({ id, ...frontmatter }) => writeFile(join(bundle, id + ".md"), serialize({ frontmatter, body: "Local tag test.\n" }))));
  await openShellNav(page, "Sources");
  await page.getByRole("link", { name: "Browse conversation drafts", exact: true }).click();
  const browseTag = page.getByRole("combobox", { name: "Tag", exact: true });
  const browseType = page.getByRole("combobox", { name: "Type", exact: true });
  const browseQuery = page.getByRole("searchbox", { name: "Filter title, ID, or tags", exact: true });
  const browseResults = page.locator("#b-out");
  const exactNote = browseResults.getByRole("link", { name: "Field tag example", exact: true });
  const similarTag = browseResults.getByRole("link", { name: "Field tag extension", exact: true });
  const incidentalTitle = browseResults.getByRole("link", { name: "Field title with " + exactTag, exact: true });
  const otherType = browseResults.getByRole("link", { name: "Field reference", exact: true });
  await exactNote.waitFor();
  assert.equal(await browseType.inputValue(), "conversation");
  await browseQuery.click();
  await browseQuery.fill("Field");
  await similarTag.waitFor();
  await incidentalTitle.waitFor();
  await browseTag.selectOption({ label: exactTag });
  assert.equal(await browseQuery.inputValue(), "Field");
  const selectedTagUrl = page.url();
  assert.deepEqual([...new URLSearchParams(new URL(selectedTagUrl).hash.slice("#browse?".length))],
    [["tag", exactTag], ["type", "conversation"]]);
  await exactNote.waitFor();
  assert.equal(await similarTag.count(), 0);
  assert.equal(await incidentalTitle.count(), 0);
  assert.equal(await otherType.count(), 0);
  await exactNote.click();
  const readTag = page.locator(".concept-side").getByRole("link", { name: "Browse notes tagged " + exactTag, exact: true });
  await readTag.waitFor();
  await page.goBack();
  assert.equal(page.url(), selectedTagUrl);
  await exactNote.waitFor();
  assert.equal(await browseTag.inputValue(), exactTag);
  assert.equal(await browseType.inputValue(), "conversation");
  await page.goForward();
  await readTag.waitFor();
  await readTag.press("Enter");
  await otherType.waitFor();
  assert.equal(await browseType.inputValue(), "");
  assert.equal(await browseTag.inputValue(), exactTag);
  assert.equal(await browseTag.evaluate((element) => element === document.activeElement), true);
  const tagBounds = await browseTag.boundingBox();
  assert.ok(tagBounds && tagBounds.x + tagBounds.width <= 375);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375);

  await openShellNav(page, "Stats");
  await page.getByLabel("From concept ID", { exact: true }).fill("external");
  await page.getByLabel("To concept ID", { exact: true }).fill("graph-destination");
  const hops = page.getByLabel("Max path hops", { exact: true });
  const findPath = page.getByRole("button", { name: "Find path", exact: true });
  await hops.fill("1");
  await findPath.click();
  await page.getByText("No path found.", { exact: true }).waitFor();
  await hops.fill("2");
  await findPath.click();
  await page.locator("#p-out").getByRole("link", { name: "Graph destination", exact: true }).waitFor();

  await openShellNav(page, "Settings");
  await openSettingsSection(page, "Advanced operations");
  await page.getByText("Enrichment (guardrailed web pass)", { exact: true }).click();
  const enrichment = page.locator("#enrf");
  await page.route("**/api/op/enrich", async (route) => {
    assert.deepEqual(route.request().postDataJSON(), {
      task: "Review the selected pages", "web-seed": "https://example.invalid/guide", "allow-path": "/guide,/reference", "deny-path": "/admin",
    });
    await route.fulfill({ json: { result: { fetched: [], written: [], summary: "Scope saved", steps: 1 } } });
  });
  await enrichment.getByLabel("Task", { exact: true }).fill("Review the selected pages");
  await enrichment.getByLabel("Seed URLs", { exact: true }).fill("https://example.invalid/guide");
  await enrichment.getByLabel("Allowed path prefixes", { exact: true }).fill("/guide,/reference");
  await enrichment.getByLabel("Denied path prefixes", { exact: true }).fill("/admin");
  await enrichment.getByRole("button", { name: "Run enrich", exact: true }).click();
  await page.locator("#enr-out").getByText(/Scope saved/).waitFor();

  const legacyFile = join(bundle, "legacy-field-note.md");
  await writeFile(legacyFile, "---\ntype: note\ntitle: Legacy field note\ndescription: An earlier capture\ntimestamp: 2026-01-01T00:00:00Z\n---\nRecord the date.\n");
  await openSettingsSection(page, "Maintenance");
  const migration = page.locator("#mx-upgrade-form");
  await migration.getByLabel("Actor to credit (optional)").fill("human:field-editor");
  const previewUpgrade = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/op/upgrade");
  await migration.getByRole("button", { name: "Preview upgrade", exact: true }).click();
  assert.deepEqual((await previewUpgrade).request().postDataJSON(), { "dry-run": true, by: "human:field-editor" });
  await page.locator("#mx-out").getByText(/would upgrade legacy-field-note/).waitFor();
  assert.match(await Bun.file(legacyFile).text(), /^timestamp:/m);
  page.once("dialog", (dialog) => dialog.accept());
  await migration.getByRole("button", { name: "Upgrade bundle", exact: true }).click();
  await page.locator("#mx-out").getByText(/upgraded legacy-field-note/).waitFor();
  assert.match(await Bun.file(legacyFile).text(), /^  by: human:field-editor$/m);

  await openSettingsSection(page, "Search and cache");
  const embed = page.locator("#embedf");
  await embed.getByLabel("Provider override").fill("local");
  await embed.getByLabel("Model override").fill("fixture-embedding-model");
  await embed.getByLabel("Max notes this run").fill("1");
  await embed.getByRole("button", { name: "Embed", exact: true }).click();
  const embedResult = embed.locator(".notice");
  await embedResult.waitFor();
  const stats = JSON.parse((await embedResult.textContent())!);
  assert.equal(stats.provider, "ollama");
  assert.equal(stats.model, "fixture-embedding-model");
  assert.equal(stats.embedded, 1);
  assert.ok(stats.pending > 0);

  await openSettingsSection(page, "Maintenance");
  const scheduler = page.locator("#maintenance-schedule");
  await scheduler.getByText("Schedule maintenance", { exact: true }).click();
  await scheduler.getByText("No maintenance schedule.", { exact: true }).waitFor();
  await scheduler.getByText("No scheduled runs yet.", { exact: true }).waitFor();
  assert.equal(await scheduler.locator("[data-schedule-next]").textContent(), "Unscheduled");
  await scheduler.getByRole("combobox", { name: "Run schedule", exact: true }).selectOption("weekly");
  await scheduler.getByRole("checkbox", { name: "Doctor", exact: true }).uncheck();
  async function changeSchedule(label: string) {
    const reply = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/maintenance" &&
      response.request().method() === "POST");
    await scheduler.getByRole("button", { name: label, exact: true }).click();
    const response = await reply;
    const payload = await response.json();
    assert.ok(response.ok(), payload.error);
    return { input: response.request().postDataJSON(), schedule: payload.result.schedule };
  }
  const scheduled = await changeSchedule("Save schedule");
  assert.deepEqual(scheduled.input, { action: "save", cadence: "weekly", jobs: ["index", "review"] });
  assert.equal(scheduled.schedule.enabled, true);
  assert.ok(scheduled.schedule.nextAt > Date.now());
  await scheduler.getByText("Maintenance schedule active.", { exact: true }).waitFor();
  assert.equal(await scheduler.locator("[data-schedule-next]").textContent(),
    await page.evaluate((value) => new Date(value).toLocaleString(), scheduled.schedule.nextAt));
  assert.equal(await scheduler.locator("[data-schedule-jobs]").textContent(), "Re-index, Review queue");
  const paused = await changeSchedule("Pause schedule");
  assert.deepEqual(paused.input, { action: "pause" });
  assert.equal(paused.schedule.enabled, false);
  await scheduler.getByText("Maintenance schedule paused.", { exact: true }).waitFor();
  assert.equal(await scheduler.locator("[data-schedule-next]").textContent(), "Paused");
  const resumed = await changeSchedule("Resume schedule");
  assert.deepEqual(resumed.input, scheduled.input);
  assert.equal(resumed.schedule.enabled, true);
  const removed = await changeSchedule("Remove schedule");
  assert.deepEqual(removed.input, { action: "remove" });
  assert.equal(removed.schedule, null);
  await scheduler.getByText("Maintenance schedule removed.", { exact: true }).waitFor();
  assert.equal(await scheduler.locator("[data-schedule-next]").textContent(), "Unscheduled");

  async function setScheduledFeeds(feeds: string) {
    const response = await fetch(new URL("api/rss-settings", server.url), {
      method: "POST", headers: { "x-okb-token": server.token, "content-type": "application/json" },
      body: JSON.stringify({ feeds }),
    });
    assert.ok(response.ok, await response.text());
    const current = await fetch(new URL("api/maintenance", server.url), { headers: { "x-okb-token": server.token } });
    assert.ok(current.ok);
    return (await current.json()).result.rss;
  }
  const oldFeed = "https://example.invalid/maintenance.xml";
  const oldRss = await setScheduledFeeds(oldFeed);
  await scheduler.getByText("Schedule maintenance", { exact: true }).click();
  await scheduler.getByText("Schedule maintenance", { exact: true }).click();
  await scheduler.getByText("1 saved feed.", { exact: true }).waitFor();
  const pullScheduledFeeds = scheduler.getByRole("checkbox", { name: "Pull saved RSS feeds", exact: true });
  await pullScheduledFeeds.check();
  const newRss = await setScheduledFeeds(oldFeed + "\nhttps://example.invalid/second-maintenance.xml");
  const staleRss = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/maintenance" &&
    response.request().method() === "POST");
  await scheduler.getByRole("button", { name: "Save schedule", exact: true }).click();
  const staleRssResponse = await staleRss;
  assert.equal(staleRssResponse.status(), 409);
  assert.deepEqual(staleRssResponse.request().postDataJSON().approvals, { rss: oldRss.id });
  await scheduler.getByText("2 saved feeds.", { exact: true }).waitFor();
  assert.equal(await pullScheduledFeeds.isChecked(), false);
  await pullScheduledFeeds.check();
  const freshRss = await changeSchedule("Save schedule");
  assert.deepEqual(freshRss.input.approvals, { rss: newRss.id });
  assert.ok(freshRss.schedule.nextAt > Date.now());
  await changeSchedule("Remove schedule");
  await setScheduledFeeds("");

  await openSettingsSection(page, "Git sync");
  const gitSync = page.getByRole("region", { name: "Git sync", exact: true });
  const git = (...args: string[]) => {
    const result = Bun.spawnSync(["git", "-C", bundle, ...args]);
    assert.equal(result.exitCode, 0, result.stderr.toString());
    return result.stdout.toString().trim();
  };
  await gitSync.getByLabel("Git name", { exact: true }).fill("Browser Smoke");
  await gitSync.getByLabel("Git email", { exact: true }).fill("smoke@example.invalid");
  await gitSync.getByRole("button", { name: "Save Git identity", exact: true }).click();
  await gitSync.getByText("Git identity saved for this brain.", { exact: true }).waitFor();
  assert.equal(git("config", "--local", "user.name"), "Browser Smoke");
  assert.equal(git("config", "--local", "user.email"), "smoke@example.invalid");
  assert.equal(Bun.spawnSync(["git", "-C", bundle, "rev-parse", "--verify", "HEAD"]).exitCode, 128);
  await gitSync.getByLabel("Commit message (optional)").fill("Sync browser notes");
  await gitSync.getByRole("button", { name: "Sync now", exact: true }).click();
  await gitSync.getByText(/Local commit saved/).waitFor();
  assert.equal(git("log", "-1", "--format=%s"), "Sync browser notes");

  let originRequests = 0;
  const originFixture = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: {
    open(socket) { originRequests++; socket.end(); },
    data() {},
  } });
  try {
    const originUrl = `https://127.0.0.1:${originFixture.port}/notes.git`;
    await gitSync.getByLabel("Origin HTTPS URL", { exact: true }).fill(originUrl);
    const originSaved = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/op/sync_settings" &&
      response.request().postDataJSON().action === "origin");
    await gitSync.getByRole("button", { name: "Connect origin", exact: true }).click();
    const saved = await originSaved;
    assert.equal(saved.ok(), true, await saved.text());
    await gitSync.getByText(/Origin saved/).waitFor();
    assert.equal(await gitSync.locator("[data-sync-fetch]").textContent(), originUrl);
    assert.equal(await gitSync.locator("[data-sync-push]").textContent(), originUrl);
    assert.equal(git("remote", "get-url", "origin"), originUrl);
    assert.equal(originRequests, 0);
  } finally { originFixture.stop(true); }

  const mergeOriginal = await Bun.file(legacyFile).text();
  const upstreamText = mergeOriginal.replace("Record the date.", "Record the <script>upstream date</script>.");
  const localText = mergeOriginal.replace("Record the date.", "Record the local date.");
  const gitBranch = git("branch", "--show-current");
  git("checkout", "-b", "browser-upstream");
  await writeFile(legacyFile, upstreamText);
  git("add", "--", "legacy-field-note.md");
  git("commit", "-m", "Change the upstream date");
  git("checkout", gitBranch);
  await writeFile(legacyFile, localText);
  git("add", "--", "legacy-field-note.md");
  git("commit", "-m", "Clarify the local date");
  const startRebase = Bun.spawnSync(["git", "-C", bundle, "rebase", "browser-upstream"]);
  assert.equal(startRebase.exitCode, 1, startRebase.stderr.toString());
  const finishGitRefresh = Promise.withResolvers<void>();
  await page.route("**/api/op/sync", async (route) => {
    await finishGitRefresh.promise;
    await route.continue();
  }, { times: 1 });
  const conflictStatus = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/op/sync_recovery" &&
    response.request().postDataJSON().action === "status");
  const previewConflict = gitSync.getByRole("button", { name: "Preview conflict", exact: true });
  try {
    await gitSync.getByRole("button", { name: "Refresh Git status", exact: true }).click();
    assert.deepEqual((await (await conflictStatus).json()).result?.conflicts, ["legacy-field-note.md"]);
    await gitSync.getByRole("heading", { name: "Resolve sync conflicts", exact: true }).waitFor();
    assert.equal(await previewConflict.isEnabled(), false);
  } finally { finishGitRefresh.resolve(); }
  assert.equal(await gitSync.getByRole("button", { name: "Sync now", exact: true }).isEnabled(), false);
  assert.equal(await gitSync.getByLabel("Conflicting file", { exact: true }).inputValue(), "legacy-field-note.md");
  await previewConflict.click();
  const conflictPreview = gitSync.locator("[data-conflict-preview]");
  await conflictPreview.getByText("Upstream changes", { exact: true }).waitFor();
  assert.equal(await conflictPreview.locator("details[open] pre").nth(0).textContent(), localText);
  assert.equal(await conflictPreview.locator("details[open] pre").nth(1).textContent(), upstreamText);
  assert.equal(await conflictPreview.locator("script").count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375);
  await conflictPreview.getByLabel("Resolution", { exact: true }).selectOption("local");
  await conflictPreview.getByRole("button", { name: "Stage resolution", exact: true }).click();
  await gitSync.getByText("Staged the resolution for legacy-field-note.md.", { exact: true }).waitFor();
  page.once("dialog", (dialog) => dialog.accept());
  await gitSync.getByRole("button", { name: "Continue rebase", exact: true }).click();
  await gitSync.getByText(/Rebase complete/).waitFor();
  assert.equal(await Bun.file(legacyFile).text(), localText);
  assert.equal(git("status", "--porcelain"), "");
  assert.equal(git("log", "-1", "--format=%s"), "Clarify the local date");

  const feedUrl = "https://example.invalid/feed";
  const feedRequests: unknown[] = [];
  await page.route("**/api/op/rss", async (route) => {
    feedRequests.push(route.request().postDataJSON());
    await route.fulfill({ json: { result: [{ url: feedUrl, feed: "Sample feed", added: [], deduped: 0 }] } });
  });
  await openShellNav(page, "Add");
  const savedFeeds = page.locator("#rss-settings");
  const feedUrls = savedFeeds.getByLabel("Feed URLs (one per line)");
  await savedFeeds.getByText("Manage saved feeds", { exact: true }).click();
  await feedUrls.fill(feedUrl);
  await savedFeeds.getByRole("button", { name: "Save feed URLs" }).click();
  await savedFeeds.getByText("Feed URLs saved.", { exact: true }).waitFor();
  assert.deepEqual(feedRequests, []);
  await openShellNav(page, "Home");
  await openShellNav(page, "Add");
  await savedFeeds.getByText("Manage saved feeds", { exact: true }).click();
  await savedFeeds.locator("textarea:enabled").waitFor();
  assert.equal(await feedUrls.inputValue(), feedUrl);
  const rss = page.locator("#rssf");
  await rss.getByLabel("Max new items per feed").fill("2");
  await rss.getByRole("button", { name: "Pull", exact: true }).click();
  await page.getByText("Sample feed: 0 added, 0 known", { exact: true }).waitFor();
  assert.deepEqual(feedRequests, [{ limit: 2 }]);

  await openShellNav(page, "Sources");
  const driveConnection = page.locator("#source-connections > details").filter({ has: page.getByText("Google Drive", { exact: true }) });
  await driveConnection.locator("summary").first().click();
  await driveConnection.getByLabel("OAuth access token", { exact: true }).fill(driveToken);
  await driveConnection.getByLabel("Allow okbrain to read items I select.", { exact: true }).check();
  await driveConnection.getByRole("button", { name: "Connect Google Drive", exact: true }).click();
  await driveConnection.getByLabel("Google Doc or text file link or ID", { exact: true }).fill(driveId);
  await driveConnection.getByRole("button", { name: "Preview item", exact: true }).click();
  await driveConnection.locator("pre").filter({ hasText: "Exact source text from the selected Drive document." }).waitFor();
  await driveConnection.getByRole("button", { name: "Save private draft", exact: true }).waitFor();
  await driveConnection.getByRole("button", { name: "Disconnect", exact: true }).click();
  await driveConnection.getByText("Google Drive disconnected.", { exact: true }).waitFor();
  const conversations = page.locator("#source-form");
  const conversationRows = Array.from({ length: 52 }, (_, i) => ({
    uuid: `browser-conversation-${i + 1}`,
    name: `Browser conversation ${String(i + 1).padStart(2, "0")}`,
    created_at: "2026-01-02T03:04:05Z",
    updated_at: "2026-02-03T04:05:06Z",
    chat_messages: [{ sender: "human", text: "Private synthetic conversation excerpt." }],
  }));
  await conversations.getByLabel("Export provider").selectOption("claude");
  await conversations.getByLabel("Conversations file").setInputFiles({
    name: "conversations.json", mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify([...conversationRows, ...conversationRows])),
  });
  await conversations.getByRole("button", { name: "Preview import", exact: true }).click();
  await conversations.getByText("52 drafts ready to import. 52 skipped.", { exact: true }).waitFor();
  const conversationReport = conversations.locator("#source-result");
  await conversationReport.getByText("Showing draft rows 1–50 of 52.", { exact: true }).waitFor();
  assert.equal(await conversationReport.locator(":scope > ol > li").count(), 50);
  await conversationReport.getByRole("button", { name: "Next draft rows" }).click();
  await conversationReport.getByText("Browser conversation 52", { exact: false }).waitFor();
  assert.equal(await conversationReport.locator(":scope > ol > li").count(), 2);
  await conversationReport.getByRole("button", { name: "Previous draft rows" }).click();
  await conversationReport.getByText("Browser conversation 01", { exact: false }).waitFor();
  const skippedConversations = conversationReport.locator("details");
  await skippedConversations.getByText("Skipped conversations", { exact: true }).click();
  await skippedConversations.getByRole("button", { name: "Next skipped rows" }).click();
  await skippedConversations.getByText("Showing skipped rows 51–52 of 52.", { exact: true }).waitFor();
  assert.equal(await skippedConversations.locator("li[value='104']").count(), 1);
  assert.equal(await conversationReport.getByText("Private synthetic conversation excerpt.", { exact: true }).count(), 0);
  await conversations.getByRole("button", { name: "Import drafts", exact: true }).click();
  await conversations.getByText("52 drafts imported. 52 skipped.", { exact: true }).waitFor();
  await conversationReport.getByRole("button", { name: "Next draft rows" }).click();
  const laterDraft = conversationReport.getByRole("link", { name: "Browser conversation 52", exact: true });
  await laterDraft.waitFor();
  const draftHref = decodeURIComponent(await laterDraft.getAttribute("href") || "");
  assert.match(draftHref, /^#concept\/db_only\/conversations\/claude\//);
  const draftPath = join(bundle, draftHref.slice("#concept/".length) + ".md");
  const draftFile = Bun.file(draftPath);
  const draftResource = "https://archive.example.invalid/original-conversation";
  const draftMarkup = "</textarea><span data-smoke-markdown-injected>Source remains literal</span>";
  const fixtureMarkdown = (await draftFile.text()).replace(/^---\n/u,
    `---\nresource: ${draftResource}\nreader_fixture:\n  label: "Preserve this YAML notation"\n  values: [one, two]\n`)
    .replace(/^sources:\n/mu, "sources:\n" + policyYaml) +
    "\n```html\n" + draftMarkup + "\n```\n";
  await writeFile(draftPath, fixtureMarkdown);
  const initialDraft = parse(fixtureMarkdown);
  const draftSources = initialDraft.frontmatter.sources;
  const conversationSource = {
    id: "export", resource: "claude-export:conversation", conversation_id: "browser-conversation-52",
    created_at: "2026-01-02T03:04:05Z", last_modified: "2026-02-03T04:05:06Z",
  };
  assert.deepEqual(draftSources, [policySource, conversationSource]);
  await laterDraft.click();
  const draftHeading = page.getByRole("heading", { name: "Browser conversation 52", exact: true });
  await draftHeading.waitFor();
  const draftPolicy = page.locator("#c-sources").getByRole("link", { name: policySource.title, exact: true });
  assert.equal(await draftPolicy.getAttribute("href"), "#concept/" + encodeURIComponent(policyId));
  await draftPolicy.click();
  await page.getByRole("heading", { name: policyTitle, exact: true }).waitFor();
  await page.goBack();
  await draftHeading.waitFor();
  async function verifyDraftMarkdown(markdown: string) {
    await page.getByText("View Markdown source", { exact: true }).click();
    const source = page.getByRole("textbox", { name: "Markdown source", exact: true });
    await source.waitFor();
    assert.equal(await source.inputValue(), markdown);
    assert.equal(await source.evaluate((field: HTMLTextAreaElement) => field.readOnly), true);
    assert.equal(await page.locator("[data-smoke-markdown-injected]").count(), 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375);
  }
  assert.equal(await draftFile.text(), fixtureMarkdown);
  await verifyDraftMarkdown(fixtureMarkdown);
  await page.locator("#c-body").getByText(draftMarkup, { exact: true }).waitFor();
  const editDraft = page.locator("#c-actions").getByRole("link", { name: "Edit", exact: true });
  const draftEditor = page.locator("#edf");
  const saveDraft = draftEditor.getByRole("button", { name: "Save", exact: true });
  await editDraft.click();
  const editedText = "This is a local addition to the imported conversation.";
  await draftEditor.getByLabel("Body (markdown; links normalize on save)", { exact: true }).fill(initialDraft.body + "\n" + editedText + "\n");
  const bodySave = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/op/write_concept");
  await saveDraft.click();
  assert.equal(Object.hasOwn((await bodySave).request().postDataJSON(), "sources"), false);
  await page.locator("#c-body").getByText(editedText, { exact: true }).waitFor();
  const editedDraft = parse(await draftFile.text());
  assert.match(editedDraft.body, /This is a local addition to the imported conversation\./);
  assert.deepEqual(editedDraft.frontmatter.sources, draftSources);
  assert.deepEqual(editedDraft.frontmatter.source_import, initialDraft.frontmatter.source_import);
  assert.deepEqual(editedDraft.frontmatter.reader_fixture, initialDraft.frontmatter.reader_fixture);

  await editDraft.click();
  const resource = draftEditor.getByLabel("Resource (URI)", { exact: true });
  assert.equal(await resource.inputValue(), draftResource);
  await resource.fill("");
  const clearResource = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/op/write_concept");
  await saveDraft.click();
  const clearedResource = await clearResource;
  assert.ok(clearedResource.ok(), await clearedResource.text());
  const clearInput = clearedResource.request().postDataJSON();
  assert.equal(clearInput.resource, "");
  assert.equal(Object.hasOwn(clearInput, "sources"), false);
  await draftHeading.waitFor();
  const clearedMarkdown = await draftFile.text();
  const clearedDraft = parse(clearedMarkdown);
  const expectedMetadata: Record<string, unknown> = { ...editedDraft.frontmatter, generated: clearedDraft.frontmatter.generated };
  delete expectedMetadata.resource;
  assert.deepEqual(clearedDraft.frontmatter, expectedMetadata);
  assert.equal(fmGenerated(clearedDraft.frontmatter)?.by, fmGenerated(editedDraft.frontmatter)?.by);
  assert.equal(clearedDraft.body, editedDraft.body);
  await verifyDraftMarkdown(clearedMarkdown);

  await editDraft.click();
  await draftEditor.locator('#ed-sources .srow:has(input[data-k="id"][value="export"])')
    .getByPlaceholder("title", { exact: true }).fill("Original Claude conversation");
  await saveDraft.click();
  await draftHeading.waitFor();
  assert.deepEqual(parse(await draftFile.text()).frontmatter.sources, [policySource, { ...conversationSource, title: "Original Claude conversation" }]);

  const localSourceFiles = [
    { format: "email", name: "field.eml", title: "Trip email", mime: "message/rfc822",
      text: "Subject: Trip email\r\nContent-Type: text/html\r\n\r\n<p>Bring the seed packets</p><img src=\"https://example.invalid/pixel\">\r\n",
      excerpt: "Bring the seed packets" },
    { format: "calendar", name: "field.ics", title: "Field appointment", mime: "text/calendar",
      text: "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:field-appointment\r\nDTSTART;VALUE=DATE:20261122\r\nSUMMARY:Field appointment\r\nDESCRIPTION:Visit the seed bank\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n",
      excerpt: "Visit the seed bank" },
  ];
  for (const source of localSourceFiles) {
    await openShellNav(page, "Sources");
    await page.getByRole("combobox", { name: /File format/ }).selectOption(source.format);
    await page.getByLabel("Export files", { exact: true }).setInputFiles({ name: source.name, mimeType: source.mime, buffer: Buffer.from(source.text) });
    await page.getByRole("button", { name: "Preview files", exact: true }).click();
    await page.getByText(source.excerpt, { exact: true }).waitFor();
    await page.getByRole("button", { name: "Import selected drafts", exact: true }).click();
    await page.getByText("1 private draft saved.", { exact: true }).waitFor();
    await page.locator("#source-files-result").getByRole("link", { name: source.title, exact: true }).click();
    await page.getByRole("heading", { name: source.title, exact: true }).waitFor();
    assert.equal(await page.locator("main img[src*='example.invalid']").count(), 0);
  }

  const localCsv = "year,cents\n2026,100\n2025,10\n2026,25\n";
  await mkdir(join(bundle, "data"), { recursive: true });
  await writeFile(join(bundle, "data", "revenue.csv"), localCsv);
  await page.evaluate(() => { location.hash = "#editor"; });
  await page.getByRole("heading", { name: "New concept", exact: true }).waitFor();
  const noteEditor = page.locator("#edf");
  await noteEditor.getByLabel("Type", { exact: true }).fill("Attested Computation");
  await noteEditor.getByLabel("Title", { exact: true }).fill("Reviewed CSV revenue");
  await noteEditor.getByLabel("Description", { exact: true }).fill("Aggregate the reviewed fixture.");
  await noteEditor.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("heading", { name: "Reviewed CSV revenue", exact: true }).waitFor();
  const computation = page.locator("#c-computation");
  await computation.getByRole("button", { name: "Save CSV contract", exact: true }).click();
  await computation.getByRole("spinbutton", { name: "year (integer)", exact: true }).fill("2026");
  await computation.getByRole("button", { name: "Preview computation", exact: true }).click();
  await computation.getByText("Exact CSV source", { exact: true }).waitFor();
  assert.equal(await computation.locator("[data-csv]").textContent(), localCsv);
  const runComputation = computation.getByRole("button", { name: "Run approved computation", exact: true });
  assert.equal(await runComputation.isEnabled(), false);
  await computation.getByRole("checkbox", { name: "Approve this contract, source, and parameter values", exact: true }).check();
  await runComputation.click();
  await computation.getByText("Computed 125 from 2 matching rows.", { exact: true }).waitFor();
  await computation.getByRole("button", { name: "Verify receipt", exact: true }).click();
  await computation.getByText("Recomputed and verified 125 from the original source.", { exact: true }).waitFor();
  const recordVerification = computation.getByRole("button", { name: "Record process verification", exact: true });
  assert.equal(await recordVerification.isEnabled(), false);
  await computation.getByRole("checkbox", { name: "Approve recording the verified result on this concept", exact: true }).check();
  await recordVerification.click();
  await page.getByText("process:okbrain-csv-aggregate-v1", { exact: true }).waitFor();
  assert.match(await Bun.file(join(bundle, "attested-computations", "reviewed-csv-revenue.md")).text(), /receipt_digest:/);

  await openShellNav(page, "Coding");
  await page.getByText("Add a project", { exact: true }).waitFor();
  {
    const apiPath = "/api/coding/github-checkouts";
    const checkoutRoute = "**" + apiPath;
    const checkout = page.locator("[data-github-checkout]");
    const activate = checkout.getByRole("button", { name: "Prepare checkout", exact: true });
    const consent = checkout.getByRole("checkbox", { name: "Prepare a shallow checkout in private app data", exact: true });
    const urlField = checkout.getByLabel("GitHub repository URL", { exact: true });
    const branchField = checkout.getByLabel("GitHub branch", { exact: true });
    const loginField = checkout.getByLabel("GitHub login (optional)", { exact: true });
    const tokenField = checkout.getByLabel("Contents-read token (optional)", { exact: true });
    const workspaceField = page.getByLabel("Absolute workspace path", { exact: true });
    const titleField = page.getByLabel("Project name", { exact: true });
    const url = "https://github.com/Fixture-Org/fresh-project";
    const branch = "release/alpha";
    const login = "fixture-user";
    const token = "github_pat_checkout_FixtureOnly0123456789";
    const fixtureCheckout = { workspace: join(root, "prepared-checkout"), repository: "fixture-org/fresh-project",
      origin: url + ".git", branch, commit: "a".repeat(40), reused: false };
    const posts: string[] = [];
    const submissions: unknown[] = [];
    const callsBefore = projectFaux.state.callCount;
    const firstReceived = Promise.withResolvers<void>();
    const firstRelease = Promise.withResolvers<void>();
    const secondReceived = Promise.withResolvers<void>();
    const secondRelease = Promise.withResolvers<void>();
    const recordCheckoutPost = (request: BrowserRequest) => {
      const path = new URL(request.url()).pathname;
      if (request.method() === "POST" && path.startsWith("/api/coding/")) posts.push(path);
    };
    page.on("request", recordCheckoutPost);
    await page.route(checkoutRoute, async (route) => {
      const request = route.request();
      assert.equal(request.method(), "POST");
      assert.equal(request.headers()["x-okb-token"], server.token);
      submissions.push(request.postDataJSON());
      const attempt = submissions.length;
      if (attempt === 1) { firstReceived.resolve(); await firstRelease.promise; }
      if (attempt === 2) { secondReceived.resolve(); await secondRelease.promise; }
      await route.fulfill({ json: { result: { ...fixtureCheckout, reused: attempt === 2,
        ...(attempt === 3 ? { branch: "wrong-branch", workspace: join(root, "wrong-checkout") } : {}),
      } } });
    });
    try {
      await checkout.getByText("Prepare GitHub checkout", { exact: true }).click();
      await urlField.fill(url);
      await branchField.fill("main");
      await loginField.fill(login);
      await tokenField.fill(token);
      assert.equal(await tokenField.getAttribute("type"), "password");
      assert.equal(await activate.isEnabled(), false);
      await consent.check();
      await branchField.fill(branch);
      assert.equal(await consent.isChecked(), false);
      assert.equal(await activate.isEnabled(), false);
      await consent.check();
      await activate.click();
      await firstReceived.promise;
      assert.deepEqual(submissions, [{ url, branch, login, token, approved: true }]);
      assert.equal(await loginField.inputValue(), "");
      assert.equal(await tokenField.inputValue(), "");
      assert.equal(await workspaceField.inputValue(), "");
      assert.equal(await activate.isEnabled(), false);
      firstRelease.resolve();
      await checkout.getByText(/GitHub checkout prepared\./).waitFor();
      await checkout.getByText("Imported commit", { exact: true }).waitFor();
      assert.equal(await workspaceField.inputValue(), fixtureCheckout.workspace);
      assert.equal(await titleField.inputValue(), "fresh-project");
      for (const detail of [fixtureCheckout.origin, branch, fixtureCheckout.commit, fixtureCheckout.workspace])
        await checkout.getByText(detail, { exact: true }).waitFor();
      assert.equal(await consent.isChecked(), false);
      assert.equal(await activate.isEnabled(), false);

      await consent.check();
      await activate.click();
      await secondReceived.promise;
      const manualWorkspace = join(root, "manually-chosen-workspace");
      await workspaceField.fill(manualWorkspace);
      await titleField.fill("Chosen project title");
      secondRelease.resolve();
      await checkout.getByText(/Existing checkout reopened\. Your workspace field has changed/).waitFor();
      assert.equal(await workspaceField.inputValue(), manualWorkspace);
      assert.equal(await titleField.inputValue(), "Chosen project title");

      await consent.check();
      await activate.click();
      await checkout.getByText("The checkout receipt did not match the approved repository and branch.", { exact: true }).waitFor();
      assert.equal(await workspaceField.inputValue(), manualWorkspace);
      assert.equal(await checkout.locator("dl").isVisible(), false);
      assert.deepEqual(submissions.slice(1), [{ url, branch, approved: true }, { url, branch, approved: true }]);
      assert.deepEqual(posts, [apiPath, apiPath, apiPath]);
      assert.equal(projectFaux.state.callCount, callsBefore);
      assert.ok(!(await checkout.textContent())?.includes(token));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375);
    } finally {
      firstRelease.resolve();
      secondRelease.resolve();
      page.off("request", recordCheckoutPost);
      await page.unroute(checkoutRoute);
    }
  }
  {
    const apiPath = "/api/coding/benchmark-checkout";
    const checkoutRoute = "**" + apiPath;
    const checkout = page.locator("[data-benchmark-checkout]");
    const descriptor = { origin: "https://github.com/vitejs/vite.git", repository: "vitejs/vite", tag: "v7.0.0",
      commit: "b85f32275b443bf6b647572a9209f1e078b5b4dd" };
    const workspace = join(root, "pinned-benchmark-workspace");
    const activate = checkout.getByRole("button", { name: "Prepare benchmark checkout", exact: true });
    const consent = checkout.getByRole("checkbox", { name: "Use this exact benchmark revision", exact: true });
    const workspaceField = page.getByLabel("Absolute workspace path", { exact: true });
    const titleField = page.getByLabel("Project name", { exact: true });
    const posts: string[] = [];
    const submissions: unknown[] = [];
    const callsBefore = projectFaux.state.callCount;
    const descriptorReceived = Promise.withResolvers<void>();
    const descriptorRelease = Promise.withResolvers<void>();
    const reusedReceived = Promise.withResolvers<void>();
    const reusedRelease = Promise.withResolvers<void>();
    const recordBenchmarkPost = (request: BrowserRequest) => {
      const path = new URL(request.url()).pathname;
      if (request.method() === "POST" && path.startsWith("/api/coding/")) posts.push(path);
    };
    page.on("request", recordBenchmarkPost);
    await page.route(checkoutRoute, async (route) => {
      const request = route.request();
      assert.equal(request.headers()["x-okb-token"], server.token);
      if (request.method() === "GET") {
        descriptorReceived.resolve();
        await descriptorRelease.promise;
        const response = await route.fetch();
        assert.ok(response.ok(), await response.text());
        const body = await response.json();
        assert.deepEqual(body.result, descriptor);
        return route.fulfill({ response, json: body });
      }
      assert.equal(request.method(), "POST");
      submissions.push(request.postDataJSON());
      const attempt = submissions.length;
      if (attempt === 2) { reusedReceived.resolve(); await reusedRelease.promise; }
      return route.fulfill({ json: { result: { ...descriptor, workspace, reused: attempt === 2,
        ...(attempt === 3 ? { commit: "a".repeat(40), workspace: join(root, "unapproved-revision") } : {}),
      } } });
    });
    try {
      await workspaceField.fill("");
      await titleField.fill("");
      await checkout.getByText("Prepare Vite benchmark checkout", { exact: true }).click();
      await descriptorReceived.promise;
      assert.equal(await consent.isEnabled(), false);
      assert.equal(await activate.isEnabled(), false);
      assert.deepEqual(posts, []);
      descriptorRelease.resolve();
      for (const detail of [descriptor.origin, descriptor.tag, descriptor.commit])
        await checkout.locator("[data-benchmark-descriptor]").getByText(detail, { exact: true }).waitFor();
      assert.equal(await activate.isEnabled(), false);
      await consent.check();
      await activate.click();
      await checkout.getByText(/Vite benchmark checkout prepared\./).waitFor();
      await checkout.locator("[data-benchmark-receipt]").getByText(workspace, { exact: true }).waitFor();
      assert.equal(await workspaceField.inputValue(), workspace);
      assert.equal(await titleField.inputValue(), "Vite benchmark");
      assert.equal(await consent.isChecked(), false);
      assert.equal(await activate.isEnabled(), false);

      await consent.check();
      await activate.click();
      await reusedReceived.promise;
      const manualWorkspace = join(root, "manual-benchmark-workspace");
      await workspaceField.fill(manualWorkspace);
      await titleField.fill("Custom study project");
      reusedRelease.resolve();
      await checkout.getByText(/Existing benchmark checkout reopened\. Your workspace field has changed/).waitFor();
      assert.equal(await workspaceField.inputValue(), manualWorkspace);
      assert.equal(await titleField.inputValue(), "Custom study project");

      await consent.check();
      await activate.click();
      await checkout.getByText("The checkout receipt did not match the approved Vite benchmark revision.", { exact: true }).waitFor();
      assert.equal(await workspaceField.inputValue(), manualWorkspace);
      assert.equal(await checkout.locator("[data-benchmark-receipt]").isVisible(), false);
      assert.deepEqual(submissions, Array.from({ length: 3 }, () => ({ approved: true, commit: descriptor.commit })));
      assert.deepEqual(posts, [apiPath, apiPath, apiPath]);
      assert.equal(projectFaux.state.callCount, callsBefore);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375);
    } finally {
      descriptorRelease.resolve();
      reusedRelease.resolve();
      page.off("request", recordBenchmarkPost);
      await page.unroute(checkoutRoute);
    }
  }
  const management = page.getByText("Manage projects and team access", { exact: true });
  if (await management.isVisible()) await management.click();
  const teamAccess = page.locator(".coding-projects details.coding-panel").filter({
    has: page.getByText("Team browser access", { exact: true }),
  });
  await teamAccess.getByText("Team browser access", { exact: true }).click();
  await teamAccess.getByText("okbrain: Connect to Team Workspace", { exact: true }).waitFor();
  const editorTeamOrigin = "https://team.example.invalid";
  await teamAccess.getByLabel("Local port", { exact: true }).fill("0");
  await teamAccess.getByLabel("HTTPS proxy origin (optional)", { exact: true }).fill(editorTeamOrigin);
  const startedTeam = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/coding/team" &&
    response.request().method() === "POST");
  await teamAccess.getByRole("button", { name: "Start team listener", exact: true }).click();
  const teamListener = await startedTeam;
  assert.ok(teamListener.ok());
  const { url: teamPage, port: boundTeamPort } = (await teamListener.json()).result;
  const teamLink = teamAccess.getByRole("link", { name: editorTeamOrigin, exact: true });
  await teamLink.waitFor();
  assert.equal(await teamLink.getAttribute("href"), editorTeamOrigin);
  const landing = await (await fetch(teamPage)).text();
  assert.match(landing, /okbrain: Connect to Team Workspace/);
  assert.equal(landing.includes(server.token), false);
  async function teamStartupChange(label: string, action: string) {
    const request = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/coding/team/preferences" &&
      response.request().method() === "POST" && response.request().postDataJSON().action === action);
    await teamAccess.getByRole("button", { name: label, exact: true }).click();
    const response = await request;
    const payload = await response.json();
    assert.ok(response.ok(), payload.error);
    return { input: response.request().postDataJSON(), preferences: payload.result };
  }
  const enabled = await teamStartupChange("Enable startup", "enable");
  const assignedBinding = { port: boundTeamPort, publicOrigin: editorTeamOrigin };
  assert.deepEqual(enabled.input, { action: "enable", ...assignedBinding });
  assert.deepEqual(enabled.preferences.startup, assignedBinding);
  await teamAccess.getByText(/Startup enabled on local port/).waitFor();
  const disabled = await teamStartupChange("Disable startup", "disable");
  assert.equal(disabled.preferences.startup, null);
  assert.equal(await teamLink.isVisible(), true);
  assert.equal((await fetch(teamPage)).ok, true);
  await teamStartupChange("Enable startup", "enable");
  await teamAccess.getByRole("button", { name: "Stop listener", exact: true }).click();
  await teamLink.waitFor({ state: "hidden" });
  const teamPort = teamAccess.getByLabel("Local port", { exact: true });
  const atLaunch = teamAccess.getByRole("checkbox", { name: "Start on launch", exact: true });
  await teamPort.fill("0");
  await atLaunch.check();
  assert.equal(await teamPort.evaluate((input) => input.checkValidity()), false);
  await teamPort.fill(String(boundTeamPort));
  const fixedStart = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/coding/team" &&
    response.request().method() === "POST" && response.request().postDataJSON().action === "start");
  await teamAccess.getByRole("button", { name: "Start team listener", exact: true }).click();
  const fixedListener = await fixedStart;
  assert.equal(fixedListener.ok(), true);
  assert.deepEqual(fixedListener.request().postDataJSON(), { action: "start", startOnLaunch: true, ...assignedBinding });
  await teamAccess.getByText(/Startup enabled on local port/).waitFor();
  await teamAccess.getByRole("button", { name: "Stop listener", exact: true }).click();
  await teamAccess.getByText("Team listener stopped and startup disabled.", { exact: true }).waitFor();
  const persistedTeamPrefs = await fetch(new URL("api/coding/team/preferences", server.url), {
    headers: { "x-okb-token": server.token },
  });
  assert.ok(persistedTeamPrefs.ok);
  assert.equal((await persistedTeamPrefs.json()).result.startup, null);
  await page.getByRole("combobox", { name: "Provider", exact: true }).selectOption("google");
  assert.equal(await page.getByRole("combobox", { name: "Model", exact: true }).inputValue(), "gemini-3.5-flash-lite");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375);

  process.env.OPENAI_API_KEY = "standalone-browser-fixture-only";
  const workspace = join(root, "coding-workspace");
  await mkdir(workspace);
  const file = join(workspace, "browser.ts");
  const snapshot = "export const sourceMarker = 'original browser fixture';\n";
  await writeFile(file, snapshot);
  const standaloneIdentity = { workspace, session: "existing-cli", provider: "openai", model: "browser-coding-fixture" };
  standaloneFaux.setResponses([fauxAssistantMessage("Saved CLI answer.")]);
  await runCodingSession({
    ...standaloneIdentity, requestId: "cli-complete", prompt: "Saved CLI task.", files: ["browser.ts"],
  }, { stateDir: standaloneState, models: standaloneModels });
  function waitForBudgetInspection(path: string, requestId: string) {
    return page.waitForResponse((response) => new URL(response.url()).pathname === "/api/coding" + path + "/inspect" &&
      response.request().postDataJSON().requestId === requestId);
  }
  async function verifyContextBudget(estimatedTokens: number, expectedLimits: string, compacted = false) {
    assert.ok(Number.isSafeInteger(estimatedTokens) && estimatedTokens >= 0);
    const budget = page.locator("[data-context-budget]");
    const estimate = `Estimated active context · ${estimatedTokens.toLocaleString("en-US")} tokens` +
      (compacted ? " · Older turns compacted" : "");
    await budget.getByText(estimate, { exact: true }).waitFor();
    await budget.getByText(expectedLimits, { exact: true }).waitFor();
    assert.equal(await budget.getByText(/^Request usage ·/).count(), 0);
    assert.equal(await page.locator(".coding-result").getByText(/^Request usage ·/).isVisible(), true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), page.viewportSize()?.width);
  }
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin });
  async function copyRunReport(view: Page, session: string, requestId: string, privateText: string[]) {
    await view.getByRole("button", { name: "Copy run report", exact: true }).click();
    await view.getByText("Run report copied.", { exact: true }).waitFor();
    const json = await view.evaluate(() => navigator.clipboard.readText());
    for (const value of [...privateText, server.token, workspace, "standalone-browser-fixture-only"]) {
      assert.ok(!json.includes(JSON.stringify(value).slice(1, -1)), "Run report included private input or credentials.");
    }
    const report = JSON.parse(json) as CodingRunReport;
    assert.equal(report.version, 1);
    assert.equal(report.session, session);
    assert.equal(report.request.requestId, requestId);
    assert.equal(report.provider, "openai");
    assert.equal(await view.evaluate(() => document.documentElement.scrollWidth), view.viewportSize()?.width);
    return { report, json };
  }
  async function verifyClipboardFallback(view: Page, action: string, message: string, label: string, json: string) {
    await view.evaluate(() => Object.defineProperty(navigator.clipboard, "writeText", {
      configurable: true, value: () => Promise.reject(new Error("Clipboard denied")),
    }));
    try {
      await view.getByRole("button", { name: action, exact: true }).click();
      await view.getByText(message, { exact: true }).waitFor();
      const fallback = view.getByRole("textbox", { name: label, exact: true });
      await fallback.waitFor();
      assert.equal(await fallback.inputValue(), json);
      assert.deepEqual(await fallback.evaluate((element: HTMLTextAreaElement) => [
        element.readOnly, element === document.activeElement, element.selectionStart, element.selectionEnd,
      ]), [true, true, 0, json.length]);
      assert.equal(await view.evaluate(() => document.documentElement.scrollWidth), view.viewportSize()?.width);
    } finally {
      await view.evaluate(() => Reflect.deleteProperty(navigator.clipboard, "writeText"));
    }
  }
  async function copySourceManifest(view: Page, provider: { state: { callCount: number } }) {
    const shown = (await view.locator("[data-preview-content] pre").allTextContents()).filter((text) => text.trim().length >= 12);
    assert.ok(shown.length > 0);
    const providerCalls = provider.state.callCount;
    const requests: string[] = [];
    const record = (request: BrowserRequest) => requests.push(`${request.method()} ${new URL(request.url()).pathname}`);
    view.on("request", record);
    let json: string;
    try {
      await view.getByRole("button", { name: "Copy source manifest", exact: true }).click();
      await view.getByText("Source manifest copied.", { exact: true }).waitFor();
      json = await view.evaluate(() => navigator.clipboard.readText());
    } finally { view.off("request", record); }
    // The copy uses the preview on screen. It sends no request and reaches no provider.
    assert.deepEqual(requests, []);
    assert.equal(provider.state.callCount, providerCalls);
    for (const text of shown) {
      assert.ok(!json.includes(JSON.stringify(text).slice(1, -1)), "Source manifest included previewed text.");
    }
    for (const value of [server.token, "standalone-browser-fixture-only"]) assert.ok(!json.includes(value));
    const manifest = JSON.parse(json) as CodingSourceManifest;
    assert.equal(manifest.version, 1);
    assert.match(manifest.id, /^[a-f0-9]{64}$/u);
    assert.equal(await view.evaluate(() => document.documentElement.scrollWidth), view.viewportSize()?.width);
    return { manifest, json };
  }
  const manifestFallback = ["Copy source manifest", "Copy the selected JSON using your browser or system Copy command.", "Source manifest JSON"] as const;
  const standaloneBudget = waitForBudgetInspection("/standalone", "cli-complete");
  await page.getByRole("link", { name: "Standalone sessions", exact: true }).click();
  await page.getByRole("heading", { name: "Standalone sessions", exact: true }).waitFor();
  await page.getByText("Saved CLI answer.", { exact: true }).waitFor();
  const savedContext = (await (await standaloneBudget).json()).result.pi.context;
  await verifyContextBudget(savedContext.estimatedTokens,
    "Input limit 32,768 tokens · Output reserve 8,192 tokens · Model window 128,000 tokens");
  const standaloneReport = await copyRunReport(page, "existing-cli", "cli-complete", ["Saved CLI task.", "Saved CLI answer.", snapshot.trim()]);
  assert.equal(standaloneReport.report.projectId, undefined);
  assert.equal(standaloneReport.report.model, "browser-coding-fixture");
  assert.equal(standaloneReport.report.runStatus, "done");
  assert.equal(standaloneReport.report.receipt?.status, "done");
  assert.equal(standaloneReport.report.context.estimatedTokens, savedContext.estimatedTokens);
  assert.ok((standaloneReport.report.usage.models["openai/browser-coding-fixture"]?.input ?? 0) > 0);
  assert.deepEqual(standaloneReport.report.request.files, [{ path: "browser.ts" }]);
  await page.getByRole("button", { name: "Copy response", exact: true }).click();
  await page.getByText("Response copied.", { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "Saved CLI answer.");
  await verifyClipboardFallback(page, "Copy run report", "Copy the selected JSON using your browser or system Copy command.",
    "Run report JSON", standaloneReport.json);
  await page.route("**/api/coding/standalone/inspect", async (route) => {
    const response = await route.fetch();
    const payload = await response.json();
    payload.result.pi.context = { estimatedTokens: 0, historyCompacted: true };
    await route.fulfill({ response, json: payload });
  }, { times: 1 });
  await page.getByRole("button", { name: "Refresh sessions", exact: true }).click();
  await verifyContextBudget(0, "Model context budget unavailable", true);
  assert.equal(await page.getByRole("combobox", { name: "Saved session" }).inputValue(), "existing-cli");
  assert.equal(await page.getByRole("combobox", { name: "Model", exact: true }).isDisabled(), true);
  await page.getByText("Saved task and source", { exact: true }).click();
  await page.getByText("Saved CLI task.", { exact: true }).waitFor();
  await page.getByText("browser.ts", { exact: true }).click();
  await page.getByText(snapshot.trim(), { exact: true }).waitFor();

  const contextReset = page.locator("[data-context-controls]");
  const startFresh = contextReset.getByRole("button", { name: "Start fresh context", exact: true });
  const approveFresh = contextReset.getByRole("checkbox", { name: "Clear active context and keep saved run history", exact: true });
  const resetContext = contextReset.getByRole("button", { name: "Reset context", exact: true });
  const handoffInput = contextReset.getByRole("textbox", { name: "Handoff note (optional)", exact: true });
  const startCompaction = contextReset.getByRole("button", { name: "Compact context locally", exact: true });
  const approveCompaction = contextReset.getByRole("checkbox", { name: "Compact older context and keep saved run history", exact: true });
  async function verifyContextCompaction(prefix: string, session: string, { recovering = false, compacted = false } = {}) {
    const check = page.waitForResponse((response) => new URL(response.url()).pathname === prefix + "/compact-context-preview");
    await startCompaction.click();
    const preview = await check;
    assert.ok(preview.ok(), await preview.text());
    assert.deepEqual(preview.request().postDataJSON(), { session });
    const { version, recovering: pending } = (await preview.json()).result;
    assert.match(version, /^[a-f0-9]{64}$/u);
    assert.equal(pending === true, recovering);
    await contextReset.getByText((recovering ? "Finish the interrupted compaction in " : "Compact older context in ") + session +
      ". The recap is generated entirely on this device. Recent turns stay in context and the original runs remain in Run history. Short sessions may have too little history to compact.",
      { exact: true }).waitFor();
    const apply = contextReset.getByRole("button", { name: recovering ? "Finish compaction" : "Compact context", exact: true });
    assert.equal(await approveCompaction.isChecked(), false);
    assert.equal(await apply.isEnabled(), false);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), page.viewportSize()?.width);
    await approveCompaction.check();
    const confirm = page.waitForResponse((response) => new URL(response.url()).pathname === prefix + "/compact-context");
    await apply.click();
    const response = await confirm;
    assert.ok(response.ok(), await response.text());
    assert.deepEqual(response.request().postDataJSON(), { session, version });
    const result = (await response.json()).result;
    assert.equal(result.version, version);
    assert.equal(result.compacted, compacted);
    assert.ok(result.replayed === undefined || result.replayed === true);
    await contextReset.getByText(compacted ? "Older context compacted locally. Saved history is still available."
      : "This session has too little older context to compact.", { exact: true }).waitFor();
  }
  async function verifyContextReset(prefix: string, session: string, expectedHandoff?: string) {
    const input = { session, ...(expectedHandoff === undefined ? {} : { handoff: expectedHandoff }) };
    const check = page.waitForResponse((response) => new URL(response.url()).pathname === prefix + "/reset-context-preview");
    await startFresh.click();
    const preview = await check;
    assert.ok(preview.ok(), await preview.text());
    assert.deepEqual(preview.request().postDataJSON(), input);
    const { version, handoff } = (await preview.json()).result;
    assert.ok(version);
    assert.equal(handoff, expectedHandoff);
    await approveFresh.waitFor();
    const notePreview = contextReset.locator("[data-reset-handoff]");
    assert.equal(await notePreview.isVisible(), expectedHandoff !== undefined);
    if (expectedHandoff !== undefined) {
      assert.equal(await notePreview.textContent(), expectedHandoff);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), page.viewportSize()?.width);
      await contextReset.getByText("The note will accompany the next request in this session to OpenAI.", { exact: true }).waitFor();
    }
    assert.equal(await approveFresh.isChecked(), false);
    assert.equal(await resetContext.isEnabled(), false);
    await approveFresh.check();
    const commit = page.waitForResponse((response) => new URL(response.url()).pathname === prefix + "/reset-context");
    await resetContext.click();
    const result = await commit;
    assert.ok(result.ok(), await result.text());
    assert.deepEqual(result.request().postDataJSON(), { ...input, version });
    assert.equal((await result.json()).result.reset, true);
    await contextReset.getByText("Active context cleared. Saved history is still available.", { exact: true }).waitFor();
    assert.equal(await approveFresh.isVisible(), false);
    assert.equal(await contextReset.locator("[data-reset-note] textarea").inputValue(), "");
  }
  await startFresh.click();
  await approveFresh.check();
  const savedSessionChoice = page.getByRole("combobox", { name: "Saved session" });
  await savedSessionChoice.selectOption("");
  await approveFresh.waitFor({ state: "hidden" });
  await savedSessionChoice.selectOption("existing-cli");
  await page.getByText("Saved CLI answer.", { exact: true }).waitFor();
  await page.getByText("Saved task and source", { exact: true }).click();
  await verifyContextReset("/api/coding/standalone", "existing-cli");
  await page.getByText("Saved CLI answer.", { exact: true }).waitFor();
  await page.getByText("Saved CLI task.", { exact: true }).waitFor();
  const callsBeforeStandaloneCompaction = standaloneFaux.state.callCount;
  await startCompaction.click();
  await approveCompaction.check();
  await contextReset.getByRole("button", { name: "Cancel compaction", exact: true }).click();
  await approveCompaction.waitFor({ state: "hidden" });
  assert.equal(await startCompaction.evaluate((button) => button === document.activeElement), true);
  await verifyContextCompaction("/api/coding/standalone", "existing-cli");
  await page.getByText("Saved CLI answer.", { exact: true }).waitFor();
  await page.getByText("Saved CLI task.", { exact: true }).waitFor();
  assert.equal(standaloneFaux.state.callCount, callsBeforeStandaloneCompaction);

  await page.route("**/api/coding/standalone/inspect", async (route) => {
    const response = await route.fetch();
    const payload = await response.json();
    payload.result.pi.context.compactionPending = true;
    await route.fulfill({ response, json: payload });
  }, { times: 1 });
  await page.getByRole("button", { name: "Refresh sessions", exact: true }).click();
  const sendBlocked = page.getByText("Finish local compaction in Run history before sending in this session.", { exact: true });
  await sendBlocked.waitFor();
  await startFresh.waitFor({ state: "hidden" });
  await page.getByLabel("Task", { exact: true }).fill("Keep this draft pending until compaction finishes.");
  await page.getByRole("button", { name: "Preview source", exact: true }).click();
  const pendingApproval = page.getByRole("checkbox", { name: /Approve sending the task, selected source/ });
  await pendingApproval.check();
  assert.equal(await page.getByRole("button", { name: "Send request", exact: true }).isEnabled(), false);
  await page.route("**/api/coding/standalone/compact-context-preview", async (route) => {
    const response = await route.fetch();
    const payload = await response.json();
    payload.result.recovering = true;
    await route.fulfill({ response, json: payload });
  }, { times: 1 });
  await verifyContextCompaction("/api/coding/standalone", "existing-cli", { recovering: true });
  await sendBlocked.waitFor({ state: "hidden" });
  await pendingApproval.waitFor({ state: "hidden" });
  await startFresh.waitFor();

  const interrupted = Bun.spawn([process.execPath, "-e", `
    import { createModels, fauxProvider } from "@earendil-works/pi-ai";
    import { runCodingSession } from "./src/core/coding/durable.ts";
    const { options, stateDir } = JSON.parse(process.argv.at(-1));
    const models = createModels();
    const faux = fauxProvider({ provider: options.provider, models: [{ id: options.model }] });
    models.setProvider(faux.provider);
    faux.setResponses([() => {
      console.log("request-started");
      return new Promise(() => {});
    }]);
    const keepAlive = setInterval(() => {}, 1000);
    try { await runCodingSession(options, { stateDir, models }); }
    finally { clearInterval(keepAlive); }
  `, "--", JSON.stringify({
    stateDir: standaloneState, options: {
      ...standaloneIdentity, requestId: "cli-interrupted", prompt: "Resume this saved task.", files: ["browser.ts"],
    },
  })], { cwd: join(import.meta.dir, ".."), stdout: "pipe", stderr: "inherit" });
  const startupTimeout = setTimeout(() => interrupted.kill("SIGKILL"), 8000);
  try {
    const reader = interrupted.stdout.getReader();
    const marker = await reader.read();
    reader.releaseLock();
    assert.equal(new TextDecoder().decode(marker.value).trim(), "request-started");
  } finally {
    clearTimeout(startupTimeout);
    interrupted.kill("SIGKILL");
    await interrupted.exited;
  }
  await rm(file);
  await page.getByRole("button", { name: "Refresh sessions", exact: true }).click();
  await page.getByRole("combobox", { name: "Saved request" }).selectOption("cli-interrupted");
  const resume = page.getByRole("button", { name: "Resume request", exact: true });
  await resume.waitFor();
  assert.equal(await resume.isEnabled(), false);
  assert.equal(await startFresh.isVisible(), false);
  await page.getByRole("heading", { name: "Saved Pi task state", exact: true }).waitFor();
  await page.getByText("Model response · 1 pending", { exact: true }).waitFor();
  const interruptedReport = await copyRunReport(page, "existing-cli", "cli-interrupted", ["Resume this saved task.", snapshot.trim()]);
  assert.equal(interruptedReport.report.request.status, "placed");
  assert.equal(interruptedReport.report.receipt, undefined);
  await page.getByText("Saved task and source", { exact: true }).click();
  await page.getByText("Resume this saved task.", { exact: true }).waitFor();
  await page.getByText("browser.ts", { exact: true }).click();
  await page.getByText(snapshot.trim(), { exact: true }).waitFor();
  assert.equal(standaloneFaux.state.callCount, 1);
  standaloneFaux.setResponses([(input) => {
    assert.match(JSON.stringify(input.messages), /original browser fixture/);
    return fauxAssistantMessage("Recovered with saved bytes.");
  }]);
  await page.getByRole("checkbox", { name: /Approve sending the saved task, source, and active history/ }).check();
  await resume.click();
  await page.getByText("Recovered with saved bytes.", { exact: true }).waitFor();
  assert.equal(standaloneFaux.state.callCount, 2);

  const newFile = branchBefore;
  await writeFile(file, newFile);
  for (const args of [["git", "init", "-q"], ["git", "add", "--", "browser.ts"]]) {
    const git = Bun.spawnSync(args, { cwd: workspace });
    assert.equal(git.exitCode, 0, git.stderr.toString());
  }
  await page.getByRole("combobox", { name: "Saved session" }).selectOption("");
  await page.getByLabel("Absolute workspace path").fill(workspace);
  await page.getByLabel("Session name", { exact: true }).fill("from-browser");
  await page.getByRole("combobox", { name: "Source", exact: true }).selectOption("repository");
  await page.getByLabel("Search source").fill("sourceMarker");
  const previewStandalone = page.getByRole("button", { name: "Preview source", exact: true });
  const sendStandalone = page.getByRole("button", { name: "Send request", exact: true });
  const approveStandalone = page.getByRole("checkbox", { name: /Approve sending the task, selected source/ });
  await previewStandalone.click();
  await page.getByText("browser.ts:1–1", { exact: true }).click();
  await page.getByText(newFile.trim(), { exact: true }).waitFor();
  assert.equal(await sendStandalone.isEnabled(), false);
  await page.getByLabel("Task", { exact: true }).fill("Review the tracked source.");
  await previewStandalone.click();
  await approveStandalone.check();
  assert.equal(await sendStandalone.isEnabled(), true);
  await page.getByLabel("Task", { exact: true }).fill("Review only the approved browser source.");
  assert.equal(await sendStandalone.isEnabled(), false);
  await previewStandalone.click();
  await approveStandalone.check();
  assert.equal(standaloneFaux.state.callCount, 2);
  const standaloneManifest = await copySourceManifest(page, standaloneFaux);
  assert.equal(standaloneManifest.manifest.source, "repository");
  assert.ok(standaloneManifest.manifest.source === "repository");
  const copiedSelection = standaloneManifest.manifest.manifest;
  assert.equal(copiedSelection.id, standaloneManifest.manifest.id);
  assert.equal(copiedSelection.query, "sourceMarker");
  assert.deepEqual(copiedSelection.files.map(({ path, startLine, endLine }) => ({ path, startLine, endLine })),
    [{ path: "browser.ts", startLine: 1, endLine: 1 }]);
  // Copying, with or without clipboard access, leaves the reviewed approval in place.
  await verifyClipboardFallback(page, ...manifestFallback, standaloneManifest.json);
  assert.equal(await approveStandalone.isChecked(), true);
  assert.equal(await sendStandalone.isEnabled(), true);
  assert.equal(standaloneFaux.state.callCount, 2);
  standaloneFaux.setResponses([async (input) => {
    const prompt = JSON.stringify(input.messages);
    assert.match(prompt, /approved browser source/);
    assert.match(prompt, /Review only the approved browser source/);
    await finishStandalone.promise;
    return fauxAssistantMessage("Reviewed browser source.");
  }]);
  await sendStandalone.click();
  await page.getByRole("heading", { name: "Current Pi tasks", exact: true }).waitFor();
  await page.getByText("Model response · 1 running", { exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Copy run report", exact: true }).count(), 0);
  const deleteStandalone = page.locator("[data-delete-session]");
  await deleteStandalone.getByText("Delete standalone session", { exact: true }).click();
  assert.equal(await deleteStandalone.getByLabel("Type the session name to confirm", { exact: true }).isEnabled(), false);
  finishStandalone.resolve();
  await page.getByText("Reviewed browser source.", { exact: true }).waitFor();
  assert.equal(await page.getByRole("heading", { name: "Current Pi tasks", exact: true }).count(), 0);
  assert.equal(await page.getByRole("combobox", { name: "Saved session" }).inputValue(), "from-browser");
  assert.equal(standaloneFaux.state.callCount, 3);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), page.viewportSize()?.width);
  const repositoryReport = await copyRunReport(page, "from-browser", await page.getByRole("combobox", { name: "Saved request" }).inputValue(),
    ["Review only the approved browser source.", "Reviewed browser source.", newFile.trim(), "sourceMarker"]);
  const manifest = repositoryReport.report.request.repositoryContext;
  assert.ok(manifest);
  assert.match(manifest.id, /^[a-f0-9]{64}$/u);
  assert.equal(manifest.id, copiedSelection.id);
  assert.deepEqual(manifest.files, copiedSelection.files.map(({ path, startLine, endLine, sha256 }) => ({ path, startLine, endLine, sha256 })));
  assert.deepEqual(manifest.files.map(({ path, startLine, endLine }) =>
    ({ path, startLine, endLine })), [{ path: "browser.ts", startLine: 1, endLine: 1 }]);
  assert.match(manifest.files[0]?.sha256 ?? "", /^[a-f0-9]{64}$/u);

  const standaloneMap = page.locator("[data-standalone-map]");
  await standaloneMap.getByText("Repository map settings", { exact: true }).click();
  await standaloneMap.getByLabel("History commits", { exact: true }).fill("0");
  const importedMap = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/coding/standalone/repository" &&
    response.request().postDataJSON().action === "import");
  await standaloneMap.getByRole("button", { name: "Import repository map", exact: true }).click();
  assert.deepEqual((await importedMap).request().postDataJSON(), { workspace: await realpath(workspace), action: "import", historyCommits: 0 });
  await standaloneMap.getByRole("status").getByText("Repository map imported.", { exact: true }).waitFor();
  const attachBrowserSource = page.getByRole("button", { name: "Attach browser.ts", exact: true });
  await attachBrowserSource.click();
  assert.equal(await page.getByRole("button", { name: "Remove browser.ts", exact: true }).getAttribute("aria-pressed"), "true");
  assert.equal(await page.getByRole("combobox", { name: "Source", exact: true }).inputValue(), "files");
  await page.getByRole("combobox", { name: "Source", exact: true }).selectOption("atlas");
  await page.getByLabel("Task", { exact: true }).fill("");
  await page.getByLabel("Map search text", { exact: true }).fill("sourceMarker");
  await previewStandalone.click();
  await page.getByText("Ranked source candidates", { exact: true }).click();
  await page.getByText(/lexical /u).first().waitFor();
  assert.equal(await sendStandalone.isEnabled(), false);
  assert.equal(standaloneFaux.state.callCount, 3);

  await page.getByRole("combobox", { name: "Source", exact: true }).selectOption("orchestrated");
  await page.getByLabel("Task", { exact: true }).fill("Review sourceMarker in browser.ts.");
  await page.getByRole("combobox", { name: "Workers", exact: true }).selectOption("1");
  await page.getByRole("button", { name: "Preview plan", exact: true }).click();
  const approvePlan = page.getByRole("checkbox", { name: /Approve sending the task and selected source under this plan/u });
  await approvePlan.waitFor();
  assert.equal(standaloneFaux.state.callCount, 3);
  await approvePlan.check();
  standaloneFaux.setResponses([async (input) => {
    assert.match(JSON.stringify(input.messages), /approved browser source/u);
    return fauxAssistantMessage("Reviewed browser.ts with the repository plan.");
  }]);
  await sendStandalone.click();
  await page.getByText("Reviewed browser.ts with the repository plan.", { exact: true }).waitFor();
  await page.getByText("Saved task and source", { exact: true }).click();
  await page.getByText("Review sourceMarker in browser.ts.", { exact: true }).waitFor();
  await page.getByText("Teach the repository map from this review", { exact: true }).click();
  await page.getByLabel("Additional files used (optional)", { exact: true }).fill("browser.ts");
  await page.getByRole("button", { name: "Record review for the repository map", exact: true }).click();
  await page.getByRole("status").getByText(/recorded · lane weights/u).waitFor();

  await page.getByRole("button", { name: "Refresh sessions", exact: true }).click();
  await page.getByRole("combobox", { name: "Saved session" }).selectOption("existing-cli");
  await page.getByRole("combobox", { name: "Saved request" }).selectOption("cli-complete");
  await page.getByText("Saved CLI answer.", { exact: true }).waitFor();
  await page.getByText("Saved task and source", { exact: true }).click();
  await page.getByText("Saved CLI task.", { exact: true }).waitFor();
  const existingCliDirectory = join(standaloneState, "session-existing-cli");
  assert.ok((await readdir(existingCliDirectory)).includes("transcript.sqlite"));
  await deleteStandalone.getByText("Delete standalone session", { exact: true }).click();
  const deleteConfirmation = deleteStandalone.getByLabel("Type the session name to confirm", { exact: true });
  const deleteSession = deleteStandalone.getByRole("button", { name: "Delete session", exact: true });
  await deleteConfirmation.fill("wrong-session");
  assert.equal(await deleteSession.isEnabled(), false);
  await deleteConfirmation.fill("existing-cli");
  const deletionRequested = Promise.withResolvers<void>();
  const releaseDeletion = Promise.withResolvers<void>();
  await page.route("**/api/coding/standalone/delete-session", async (route) => {
    deletionRequested.resolve();
    await releaseDeletion.promise;
    await route.continue();
  }, { times: 1 });
  try {
    const deleted = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/coding/standalone/delete-session");
    await deleteSession.click();
    await deletionRequested.promise;
    assert.equal(await page.getByText("Saved CLI task.", { exact: true }).count(), 0);
    assert.equal(await page.getByText("Saved CLI answer.", { exact: true }).count(), 0);
    releaseDeletion.resolve();
    assert.deepEqual((await (await deleted).json()).result, { session: "existing-cli", deleted: true });
  } finally { releaseDeletion.resolve(); }
  await page.getByText("Deleted standalone session existing-cli.", { exact: true }).waitFor();
  assert.deepEqual(await readdir(existingCliDirectory), ["owner.sqlite"]);
  const savedSessions = page.getByRole("combobox", { name: "Saved session" });
  assert.equal(await savedSessions.locator('option[value="existing-cli"]').count(), 0);
  assert.equal(await savedSessions.locator('option[value="from-browser"]').count(), 1);

  async function codingFixture<T>(path: string, data: unknown): Promise<T> {
    const response = await fetch(new URL("api/coding" + path, server.url), {
      method: "POST", headers: { "x-okb-token": server.token, "content-type": "application/json" },
      body: JSON.stringify(data),
    });
    const payload = await response.json() as { result: T; error?: string };
    assert.ok(response.ok, payload.error);
    return payload.result;
  }
  const project = await codingFixture<{ id: string }>("/projects", {
    title: "Task progress fixture", workspace, scopes: ["."], provider: "openai", model: "browser-project-fixture",
  });
  const projectPath = "/projects/" + project.id;
  const retrievalBenchmarkPath = "/api/coding" + projectPath + "/retrieval-benchmark";
  const projectSource = { source: "files", files: ["browser.ts"] };
  const projectPrompt = "Review <strong>the browser source</strong> in this project.";
  const patchPrefix = "diff --git a/browser.ts b/browser.ts\n--- a/browser.ts\n+++ b/browser.ts\n@@ -1 +1 @@\n-" + branchBefore + "+";
  const proposedPatch = patchPrefix + branchAfter;
  const alternatePatch = patchPrefix + "export const sourceMarker = 'alternate browser patch';\n";
  const projectAnswer = "Project response ready for review.\n\n```diff\n" + proposedPatch + "```\n\n```diff\n" + alternatePatch + "```";
  const sourceRequests: unknown[] = [];
  const proposalRequests: unknown[] = [];
  const retrievalPosts: unknown[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.endsWith(projectPath + "/source-inspect")) sourceRequests.push(request.postDataJSON());
    if (path.endsWith(projectPath + "/patch-proposals")) proposalRequests.push(request.postDataJSON());
    if (path === retrievalBenchmarkPath && request.method() === "POST") retrievalPosts.push(request.postDataJSON());
  });
  const projectPreview = await codingFixture<{ id: string }>(projectPath + "/preview", projectSource);
  projectFaux.setResponses([async () => {
    await finishProject.promise;
    return fauxAssistantMessage(projectAnswer);
  }]);
  await codingFixture(projectPath + "/run", {
    ...projectSource, previewId: projectPreview.id, approved: true, session: "project-browser", requestId: "project-task-progress",
    prompt: projectPrompt,
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate((id) => { location.hash = "#coding/" + id; }, project.id);

  const workLayout = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  const workOutbound: string[] = [];
  await workLayout.route("**/*", async (route) => {
    if (new URL(route.request().url()).origin === origin) await route.continue();
    else { workOutbound.push(route.request().url()); await route.abort(); }
  });
  try {
    await workLayout.goto(new URL("#coding/" + project.id, server.url).toString());
    const workRail = workLayout.getByRole("navigation", { name: "Workspaces" });
    const repository = workLayout.getByRole("complementary", { name: "Repository and sessions", exact: true });
    const inspector = workLayout.getByRole("complementary", { name: "Request inspector", exact: true });
    await workRail.getByRole("link", { name: "Work", exact: true }).waitFor();
    assert.equal(await workRail.getByRole("link", { name: "Work", exact: true }).getAttribute("aria-current"), "true");
    await repository.getByRole("button", { name: "Attach browser.ts", exact: true }).click();
    assert.equal(await workLayout.locator(".coding-composer select[name=source]").inputValue(), "files");
    assert.equal(await repository.getByRole("button", { name: "Remove browser.ts", exact: true }).getAttribute("aria-pressed"), "true");
    await workLayout.getByRole("button", { name: "Remove browser.ts from this request", exact: true }).click();
    assert.equal(await workLayout.getByRole("button", { name: "Add context", exact: true }).getAttribute("aria-expanded"), "false");
    await workLayout.getByRole("combobox", { name: "Task mode", exact: true }).selectOption("plan");
    await workLayout.getByLabel("Task", { exact: true }).fill("Split the retry work into reviewable changes.");
    await workLayout.getByRole("button", { name: "Preview source", exact: true }).click();
    await workLayout.getByText("Task mode instructions", { exact: true }).click();
    await workLayout.getByText(/Return an implementation plan based on the approved context/).waitFor();
    const context = inspector.getByRole("tab", { name: "Context", exact: true });
    await inspector.getByRole("tab", { name: "Changes", exact: true }).focus();
    await workLayout.keyboard.press("End");
    assert.equal(await context.getAttribute("aria-selected"), "true");
    await inspector.getByText("No saved source ranges for this request.", { exact: true }).waitFor();
    for (const width of [1000, 375]) {
      await workLayout.setViewportSize({ width, height: 760 });
      const open = workLayout.getByRole("button", { name: "Inspector", exact: true });
      await open.focus();
      await workLayout.keyboard.press("Enter");
      const drawer = workLayout.getByRole("dialog", { name: "Inspector", exact: true });
      await drawer.getByRole("tab", { name: "Context", exact: true }).waitFor();
      await workLayout.keyboard.press("Escape");
      await drawer.waitFor({ state: "hidden" });
      assert.equal(await open.evaluate((button) => document.activeElement === button), true);
      assert.equal(await workLayout.evaluate(() => document.documentElement.scrollWidth), width);
    }
    assert.equal(await workLayout.getByRole("navigation", { name: "okbrain", exact: true }).isVisible(), false);
    const navigation = workLayout.getByRole("button", { name: "Open navigation", exact: true });
    await navigation.press("Enter");
    await workLayout.getByRole("navigation", { name: "okbrain", exact: true }).waitFor();
    await workLayout.keyboard.press("Escape");
    assert.equal(await navigation.evaluate((button) => document.activeElement === button), true, await workLayout.evaluate(() => JSON.stringify({ tag: document.activeElement?.tagName, id: document.activeElement?.id, text: document.activeElement?.textContent?.slice(0,40), drawer: document.body.classList.contains("drawer-open"), hash: location.hash })));
    assert.deepEqual(workOutbound, []);
  } finally { await workLayout.close(); }

  const deploymentPath = "/api/coding" + projectPath + "/deployment-check";
  const providerCheckPath = "/api/coding" + projectPath + "/provider-check";
  async function openDeployment(view: Page) {
    await view.getByText("Project settings", { exact: true }).click();
    const deployment = view.locator("[data-deployment-checks]");
    const response = view.waitForResponse((reply) => new URL(reply.url()).pathname === deploymentPath && reply.request().method() === "GET");
    await deployment.getByText("Deployment checks", { exact: true }).click();
    const check = await response;
    assert.ok(check.ok(), await check.text());
    return deployment;
  }
  const providerCheckRoute = "**" + providerCheckPath;
  const deploymentRoute = "**" + deploymentPath;
  const originalProviderBinding = "a".repeat(64);
  const refreshedProviderBinding = "b".repeat(64);
  let currentProviderBinding = originalProviderBinding;
  const providerAttempts: string[] = [];
  let providerChecks = 0;
  await page.route(deploymentRoute, async (route) => {
    const response = await route.fetch();
    const payload = await response.json();
    payload.result.providerCheckBinding = currentProviderBinding;
    await route.fulfill({ response, json: payload });
  });
  await page.route(providerCheckRoute, async (route) => {
    const request = route.request();
    assert.equal(request.method(), "POST");
    const body = request.postDataJSON();
    const binding = providerAttempts.length ? refreshedProviderBinding : originalProviderBinding;
    assert.deepEqual(body, { approved: true, binding });
    providerAttempts.push(body.binding);
    if (body.binding !== currentProviderBinding) {
      return route.fulfill({ status: 409, json: {
        error: "The provider settings changed. Reopen Deployment checks and confirm the current settings.",
      } });
    }
    providerChecks++;
    const passed = providerChecks === 2;
    await route.fulfill({ json: { result: {
      provider: "openai", model: "browser-project-fixture", worker: "process", network: null, origin: "fixture",
      status: passed ? "passed" : "failed", code: passed ? "ready" : "denied", httpStatus: passed ? 200 : 401,
      checkedAt: "2026-11-22T00:00:00Z", message: passed ? "Provider metadata lookup succeeded." : "Check the API key for this <model> lookup.",
    } } });
  });
  const deployment = page.locator("[data-deployment-checks]");
  try {
    await openDeployment(page);
    await deployment.getByText("Local process · Server OS account", { exact: true }).waitFor();
    await deployment.getByText("Keep until manually deleted", { exact: true }).waitFor();
    await deployment.getByText("openai / browser-project-fixture", { exact: true }).waitFor();
    await deployment.getByText("Stopped", { exact: true }).waitFor();
    assert.equal(await deployment.getByRole("button", { name: "Run offline worker check", exact: true }).count(), 0);
    const provider = deployment.locator("[data-provider-check]");
    const testProvider = provider.getByRole("button", { name: "Test provider connection", exact: true });
    const runProvider = provider.getByRole("button", { name: "Run provider check", exact: true });
    await testProvider.press("Enter");
    await provider.getByText("Look up model browser-project-fixture at openai over HTTPS. The local worker uses the server environment key to authenticate this single model metadata request.", { exact: true }).waitFor();
    assert.equal(await runProvider.evaluate((button) => button === document.activeElement), true);
    assert.equal(providerChecks, 0);
    await provider.getByRole("button", { name: "Cancel", exact: true }).click();
    await runProvider.waitFor({ state: "hidden" });
    assert.equal(providerChecks, 0);
    await testProvider.click();
    currentProviderBinding = refreshedProviderBinding;
    await runProvider.click();
    await provider.getByText("The provider settings changed. Reopen Deployment checks and confirm the current settings.", { exact: true }).waitFor();
    assert.deepEqual(providerAttempts, [originalProviderBinding]);
    assert.equal(providerChecks, 0);
    const summary = deployment.getByText("Deployment checks", { exact: true });
    await summary.click();
    await summary.click();
    await testProvider.click();
    assert.deepEqual(providerAttempts, [originalProviderBinding]);
    await runProvider.click();
    await provider.getByText(/Check the API key for this <model> lookup\. · HTTP 401 · Checked/).waitFor();
    assert.equal(await provider.locator("model").count(), 0);
    assert.equal(providerChecks, 1);
    await testProvider.click();
    await runProvider.click();
    await provider.getByText(/Provider metadata lookup succeeded\. · Checked/).waitFor();
    assert.deepEqual(providerAttempts, [originalProviderBinding, refreshedProviderBinding, refreshedProviderBinding]);
    assert.equal(providerChecks, 2);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), page.viewportSize()?.width);
    await deployment.getByText("Deployment checks", { exact: true }).click();
    await page.getByText("Project settings", { exact: true }).click();
  } finally {
    await page.unroute(providerCheckRoute);
    await page.unroute(deploymentRoute);
  }

  // The Linux worker smoke exercises Docker itself. Supply its response shape here to exercise the browser action.
  const image = "sha256:" + "a".repeat(64);
  const dockerProviderBinding = "c".repeat(64);
  const workerCheckMessage = "The temporary <state> mount was writable.";
  let workerChecks = 0;
  let dockerNetwork = "none";
  let dockerProviderChecks = 0;
  await page.route(providerCheckRoute, async (route) => {
    assert.deepEqual(route.request().postDataJSON(), { approved: true, binding: dockerProviderBinding });
    dockerProviderChecks++;
    await route.fulfill({ json: { result: {
      provider: "openai", model: "browser-project-fixture", worker: "docker", network: "bridge", origin: "fixture",
      status: "passed", code: "ready", httpStatus: 200, checkedAt: "2026-11-22T00:00:00Z", message: "Docker provider metadata lookup succeeded.",
    } } });
  });
  await page.route(deploymentRoute, async (route) => {
    if (route.request().method() === "POST") {
      workerChecks++;
      assert.deepEqual(route.request().postDataJSON(), {});
      return route.fulfill({ json: { result: {
        isolation: "docker", status: "passed", configuredNetwork: "none", checkedAt: "2026-11-22T00:00:00Z",
        checks: [{ id: "mount", label: "State mount", status: "passed", message: workerCheckMessage }],
      } } });
    }
    const response = await route.fetch();
    const payload = await response.json();
    payload.result.worker = { mode: "docker", image, network: dockerNetwork };
    payload.result.providerCheckBinding = dockerNetwork === "none" ? null : dockerProviderBinding;
    await route.fulfill({ response, json: payload });
  });
  try {
    await openDeployment(page);
    await deployment.getByText(image, { exact: true }).waitFor();
    await deployment.getByText("Testing the provider connection requires a network-enabled worker.", { exact: true }).waitFor();
    assert.equal(await deployment.getByRole("button", { name: "Test provider connection", exact: true }).count(), 0);
    assert.equal(workerChecks, 0);
    assert.equal(dockerProviderChecks, 0);
    await deployment.getByRole("button", { name: "Run offline worker check", exact: true }).click();
    await deployment.getByText("State mount · Passed · " + workerCheckMessage, { exact: true }).waitFor();
    assert.equal(await deployment.locator("state").count(), 0);
    assert.equal(workerChecks, 1);
    const deploymentSummary = deployment.getByText("Deployment checks", { exact: true });
    await deploymentSummary.click();
    dockerNetwork = "bridge";
    await deploymentSummary.click();
    await deployment.getByText("bridge", { exact: true }).waitFor();
    await deployment.getByRole("button", { name: "Test provider connection", exact: true }).click();
    await deployment.getByText(/The Docker worker on network bridge uses the server environment key/).waitFor();
    assert.equal(dockerProviderChecks, 0);
    await deployment.getByRole("button", { name: "Run provider check", exact: true }).click();
    await deployment.getByText(/Docker provider metadata lookup succeeded\. · Checked/).waitFor();
    assert.equal(dockerProviderChecks, 1);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), page.viewportSize()?.width);
    await page.getByText("Project settings", { exact: true }).click();
  } finally {
    await page.unroute(deploymentRoute);
    await page.unroute(providerCheckRoute);
  }

  const readOnlyDeploymentMount = await changeMount({ action: "register", name: readonlyBrain, path: readonlyFolder, readonly: true });
  assert.ok(readOnlyDeploymentMount.ok, await readOnlyDeploymentMount.text());
  const readonlyCoding = await browser.newPage({ viewport: { width: 375, height: 700 }, reducedMotion: "reduce" });
  readonlyCoding.setDefaultTimeout(8000);
  try {
    const deploymentMethods: string[] = [];
    let readonlyProviderChecks = 0;
    let readonlyRetrievalChecks = 0;
    await readonlyCoding.addInitScript((name) => localStorage.setItem("okb-gui-brain", name), readonlyBrain);
    readonlyCoding.on("pageerror", (error) => errors.push(error.message));
    await readonlyCoding.route("**/*", async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== origin) { outbound.push(url.href); return route.abort(); }
      if (url.pathname === providerCheckPath) { readonlyProviderChecks++; return route.abort(); }
      if (url.pathname === retrievalBenchmarkPath) { readonlyRetrievalChecks++; return route.abort(); }
      if (url.pathname !== deploymentPath) return route.continue();
      deploymentMethods.push(req.method());
      assert.equal(req.headers()["x-okb-brain"], readonlyBrain);
      const response = await route.fetch();
      assert.ok(response.ok(), await response.text());
      const payload = await response.json();
      assert.equal(payload.result.worker.mode, "process");
      payload.result.worker = { mode: "docker", image, network: "bridge" };
      await route.fulfill({ response, json: payload });
    });
    await readonlyCoding.goto(server.url + "#coding/" + project.id);
    assert.equal(await readonlyCoding.locator("#brain").inputValue(), readonlyBrain);
    const readonlyDeployment = await openDeployment(readonlyCoding);
    assert.equal(await readonlyCoding.getByText("Prepare GitHub checkout", { exact: true }).count(), 0);
    assert.equal(await readonlyCoding.getByText("Prepare Vite benchmark checkout", { exact: true }).count(), 0);
    assert.equal(await readonlyCoding.getByText("Source retrieval benchmark", { exact: true }).count(), 0);
    await readonlyDeployment.getByText(image, { exact: true }).waitFor();
    await readonlyDeployment.getByText("bridge", { exact: true }).waitFor();
    assert.equal(await readonlyDeployment.getByRole("button", { name: "Run offline worker check", exact: true }).count(), 0);
    assert.equal(await readonlyDeployment.getByRole("button", { name: "Test provider connection", exact: true }).count(), 0);
    assert.equal(readonlyProviderChecks, 0);
    assert.equal(readonlyRetrievalChecks, 0);
    assert.equal(await readonlyCoding.evaluate(() => document.documentElement.scrollWidth), 375);
    assert.deepEqual(deploymentMethods, ["GET"]);
  } finally {
    await readonlyCoding.close();
    const removedReadonlyDeployment = await changeMount({ action: "remove", previous: readonlyBrain });
    assert.ok(removedReadonlyDeployment.ok, await removedReadonlyDeployment.text());
  }
  const projectComposer = page.locator(".coding-composer");
  const openContext = async (view: Page) => {
    const button = view.getByRole("button", { name: "Add context", exact: true });
    if (await button.getAttribute("aria-expanded") === "false") await button.click();
  };
  await openContext(page);
  const presets = projectComposer.locator("[data-run-presets]");
  const presetSelector = presets.getByRole("combobox", { name: "Saved preset", exact: true });
  const presetName = presets.getByLabel("Preset name", { exact: true });
  const presetPrompt = "Summarize the browser source marker.";
  const task = projectComposer.getByLabel("Task", { exact: true });
  const query = projectComposer.locator('[name="query"]');
  await task.fill(presetPrompt);
  await query.fill("sourceMarker");
  const listingStarted = Promise.withResolvers<void>();
  const releaseListing = Promise.withResolvers<void>();
  await page.route("**" + projectPath + "/presets", async (route) => {
    listingStarted.resolve();
    await releaseListing.promise;
    await route.continue();
  }, { times: 1 });
  const saveNewPreset = presets.getByRole("button", { name: "Save new preset", exact: true });
  try {
    await presets.getByText("Run presets", { exact: true }).click();
    await listingStarted.promise;
    await presetName.fill("Review source marker");
    assert.equal(await saveNewPreset.isEnabled(), false);
  } finally { releaseListing.resolve(); }
  const presetCreated = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith(projectPath + "/presets") &&
    response.request().method() === "POST");
  await saveNewPreset.click();
  const presetResponse = await presetCreated;
  assert.ok(presetResponse.ok(), await presetResponse.text());
  await presets.getByText("Preset saved.", { exact: true }).waitFor();
  const savedPresetID = await presetSelector.inputValue();
  assert.ok(savedPresetID);

  const projectLookup = projectComposer.getByRole("checkbox", { name: /Let the model look up line numbers/ });
  const explicitApproval = projectComposer.locator("[data-approve] input");
  const sendProject = projectComposer.getByRole("button", { name: "Send request", exact: true });
  const previewProject = projectComposer.getByRole("button", { name: "Preview source", exact: true });
  await task.fill("A temporary task that must not replace the saved preset.");
  await projectLookup.check();
  await previewProject.click();
  await explicitApproval.check();
  assert.equal(await sendProject.isEnabled(), true);
  await presets.getByRole("button", { name: "Load preset", exact: true }).click();
  assert.equal(await task.inputValue(), presetPrompt);
  assert.equal(await query.inputValue(), "sourceMarker");
  assert.equal(await projectLookup.isChecked(), false);
  assert.equal(await explicitApproval.isChecked(), false);
  assert.equal(await sendProject.isEnabled(), false);
  await projectComposer.getByText("Scope and budget", { exact: true }).click();
  const profileField = projectComposer.getByLabel("Project profile (optional JSON)", { exact: true });
  const expectedProfile = { version: 1, name: "Review source marker", projects: ["."], tokenBudget: 4096 };
  assert.deepEqual(JSON.parse(await profileField.inputValue()), expectedProfile);

  await task.fill("Review source marker and cite the file.");
  await profileField.fill(JSON.stringify({ ...expectedProfile, guidance: "Cite repository paths." }));
  await previewProject.click();
  await explicitApproval.check();
  assert.equal(await sendProject.isEnabled(), true);
  await projectComposer.getByText("Project guidance", { exact: true }).waitFor();
  const projectManifest = await copySourceManifest(page, projectFaux);
  assert.ok(projectManifest.manifest.source === "repository");
  assert.equal(projectManifest.manifest.manifest.profile?.name, expectedProfile.name);
  assert.match(projectManifest.manifest.manifest.profile?.id ?? "", /^[a-f0-9]{64}$/u);
  assert.ok(projectManifest.manifest.manifest.files.length > 0);
  assert.ok(!projectManifest.json.includes("Cite repository paths."));
  assert.ok(!projectManifest.json.includes("Review source marker and cite the file."));
  assert.equal(await explicitApproval.isChecked(), true);
  assert.equal(await sendProject.isEnabled(), true);
  await presetName.fill("Review source with citations");
  const editPreset = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith(projectPath + "/presets") &&
    response.request().method() === "POST");
  await presetName.press("Enter");
  assert.equal((await editPreset).ok(), true);
  await presets.getByText("Preset saved.", { exact: true }).waitFor();
  assert.equal(await presetSelector.inputValue(), savedPresetID);
  assert.equal(await sendProject.isEnabled(), false);
  assert.equal(await explicitApproval.isChecked(), false);
  await presets.getByRole("button", { name: "Load preset", exact: true }).click();
  assert.equal(JSON.parse(await profileField.inputValue()).guidance, "Cite repository paths.");
  assert.equal(await task.inputValue(), "Review source marker and cite the file.");

  const projectMode = projectComposer.getByRole("combobox", { name: "Source", exact: true });
  await projectMode.selectOption("files");
  const manualFiles = projectComposer.getByLabel("Files inside the permitted directories", { exact: true });
  await manualFiles.fill("browser.ts");
  assert.equal(await presets.isVisible(), false);
  await projectMode.selectOption("repository");
  assert.equal(await presetSelector.inputValue(), savedPresetID);
  page.once("dialog", (dialog) => dialog.accept());
  await presets.getByRole("button", { name: "Remove preset", exact: true }).click();
  await presets.getByText("Preset removed.", { exact: true }).waitFor();
  assert.equal(await presetSelector.locator("option").count(), 1);
  await projectMode.selectOption("files");
  assert.equal(await manualFiles.inputValue(), "browser.ts");

  await page.getByRole("button", { name: /project-task-progress/ }).click();
  await page.getByText("Model response · 1 running", { exact: true }).waitFor();
  const savedProjectSource = page.locator("[data-saved-request-source]");
  const viewSavedProjectSource = savedProjectSource.getByRole("button", { name: "View saved request source", exact: true });
  const hideSavedProjectSource = savedProjectSource.getByRole("button", { name: "Hide saved request source", exact: true });
  assert.equal(await viewSavedProjectSource.count(), 0);
  const cancelProject = page.getByRole("button", { name: "Cancel run", exact: true });
  await cancelProject.focus();
  await page.waitForResponse((res) => new URL(res.url()).pathname.endsWith(projectPath + "/inspect"));
  assert.equal(await cancelProject.evaluate((button) => button === document.activeElement), true);
  finishProject.resolve();
  const projectResponse = page.locator(".coding-activity [data-answer]");
  await projectResponse.waitFor();
  assert.equal(await projectResponse.textContent(), projectAnswer);
  const reviewInspector = page.getByRole("complementary", { name: "Request inspector", exact: true });
  await reviewInspector.getByRole("button", { name: /browser\.ts/u }).first().waitFor();
  await reviewInspector.getByRole("button", { name: "Review changes", exact: true }).click();
  await reviewInspector.getByRole("tab", { name: "Checks", exact: true }).click();
  await reviewInspector.getByText("Record check result", { exact: true }).click();
  await reviewInspector.getByLabel("Check name", { exact: true }).fill("Typecheck");
  await reviewInspector.getByLabel("Duration in seconds (optional)", { exact: true }).fill("1.25");
  await reviewInspector.getByRole("button", { name: "Save check result", exact: true }).click();
  await reviewInspector.getByText("Typecheck", { exact: true }).waitFor();
  await reviewInspector.getByText("✓ Passed", { exact: true }).waitFor();
  await reviewInspector.getByRole("tab", { name: "Changes", exact: true }).click();
  const projectBudget = waitForBudgetInspection(projectPath, "project-task-progress");
  await page.locator(".coding-activity").getByRole("button", { name: "Refresh", exact: true }).click();
  const projectContext = (await (await projectBudget).json()).result.pi.context;
  await verifyContextBudget(projectContext.estimatedTokens,
    "Input limit 32,768 tokens · Output reserve 4,096 tokens · Model window 65,536 tokens");
  const reviewPatch = page.getByRole("button", { name: "Review proposed patch", exact: true });
  assert.equal(await reviewPatch.count(), 0);
  const acceptResult = page.getByRole("button", { name: "Accept result", exact: true });
  await acceptResult.waitFor();
  assert.equal(await page.getByRole("heading", { name: "Current Pi tasks", exact: true }).count(), 0);
  const projectReview = page.locator("[data-run-review]");
  const reviewHistory = projectReview.locator("[data-review-history]");
  const reviewNote = projectReview.getByRole("textbox", { name: "Review note (optional)", exact: true });
  const requestChanges = projectReview.getByRole("button", { name: "Request changes", exact: true });
  const changeNote = "Explain why this change is needed.\n<script>plain review text</script>";
  await reviewNote.fill("é".repeat(2049));
  assert.equal(await requestChanges.isEnabled(), false);
  assert.equal(await acceptResult.isEnabled(), false);
  await reviewNote.fill(changeNote);
  const projectReviewRoute = "/api/coding" + projectPath + "/review";
  const waitForReview = (view: Page) => view.waitForResponse((response) => new URL(response.url()).pathname === projectReviewRoute);
  const reviewCommitted = Promise.withResolvers<void>();
  const releaseReview = Promise.withResolvers<void>();
  await page.route("**" + projectReviewRoute, async (route) => {
    const response = await route.fetch();
    reviewCommitted.resolve();
    await releaseReview.promise;
    if (!response.ok()) return route.fulfill({ response });
    await route.fulfill({ status: 503, json: { error: "Fixture lost the saved review response." } });
  }, { times: 1 });
  const lostReview = waitForReview(page);
  try {
    await requestChanges.click();
    await reviewCommitted.promise;
    assert.equal(await acceptResult.isEnabled(), false);
    assert.equal(await requestChanges.isEnabled(), false);
  } finally { releaseReview.resolve(); }
  const lostReviewResponse = await lostReview;
  assert.equal(lostReviewResponse.status(), 503);
  const firstReview = lostReviewResponse.request().postDataJSON();
  assert.deepEqual(firstReview, { session: "project-browser", requestId: "project-task-progress", decision: "changes_requested",
    reviewId: firstReview.reviewId, expectedReviewId: null, note: changeNote });
  assert.match(firstReview.reviewId, /^[a-f0-9]{32}$/);
  await projectReview.getByText(/Use the same decision to retry this review\./).waitFor();
  assert.equal(await reviewNote.inputValue(), changeNote);
  const retriedReview = waitForReview(page);
  await requestChanges.click();
  const retriedReviewResponse = await retriedReview;
  assert.ok(retriedReviewResponse.ok(), await retriedReviewResponse.text());
  assert.deepEqual(retriedReviewResponse.request().postDataJSON(), firstReview);
  const savedReviewNote = reviewHistory.locator(".coding-review-note");
  await savedReviewNote.waitFor();
  assert.equal(await savedReviewNote.textContent(), changeNote);
  assert.equal(await reviewHistory.locator("li").count(), 1);
  assert.equal(await reviewHistory.locator("script").count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), page.viewportSize()?.width);

  const followUp = projectReview.getByRole("button", { name: "Use review note in follow-up", exact: true });
  await previewProject.click();
  await explicitApproval.check();
  const previousTask = await task.inputValue();
  const nextRequestId = projectComposer.getByLabel("Request ID", { exact: true });
  const previousRequestId = await nextRequestId.inputValue();
  const callsBeforeFollowUp = projectFaux.state.callCount;
  page.once("dialog", (dialog) => dialog.dismiss());
  await followUp.click();
  assert.equal(await task.inputValue(), previousTask);
  assert.equal(await explicitApproval.isChecked(), true);
  page.once("dialog", (dialog) => dialog.accept());
  await followUp.click();
  await projectComposer.getByText("Review note loaded. Preview source before sending.", { exact: true }).waitFor();
  assert.equal(await projectComposer.getByLabel("Session", { exact: true }).inputValue(), "project-browser");
  assert.notEqual(await nextRequestId.inputValue(), previousRequestId);
  assert.equal(await task.inputValue(), changeNote);
  assert.equal(await task.evaluate((field) => field === document.activeElement), true);
  assert.equal(await explicitApproval.isChecked(), false);
  assert.equal(await explicitApproval.isVisible(), false);
  assert.equal(await sendProject.isEnabled(), false);
  assert.equal(projectFaux.state.callCount, callsBeforeFollowUp);

  const accepted = page.waitForResponse((res) => new URL(res.url()).pathname.endsWith(projectPath + "/review"));
  await acceptResult.click();
  const acceptedResponse = await accepted;
  assert.ok(acceptedResponse.ok(), await acceptedResponse.text());
  const ownerAcceptance = acceptedResponse.request().postDataJSON();
  assert.equal(ownerAcceptance.expectedReviewId, firstReview.reviewId);
  assert.equal(Object.hasOwn(ownerAcceptance, "note"), false);
  await reviewPatch.waitFor();
  await followUp.waitFor({ state: "hidden" });
  const reportCalls = projectFaux.state.callCount;
  const projectPrivateText = [projectPrompt, "Project response ready for review.", branchBefore.trim(), changeNote];
  const projectReport = await copyRunReport(page, "project-browser", "project-task-progress", projectPrivateText);
  assert.equal(projectReport.report.projectId, project.id);
  assert.equal(projectReport.report.model, "browser-project-fixture");
  assert.equal(projectReport.report.runStatus, "done");
  assert.equal(projectReport.report.review, "accepted");
  assert.equal(projectReport.report.context.limitTokens, 32_768);
  assert.deepEqual(projectReport.report.request.files, [{ path: "browser.ts" }]);
  assert.ok((projectReport.report.rootUsage.models["openai/browser-project-fixture"]?.output ?? 0) > 0);
  assert.deepEqual(sourceRequests, []);
  assert.equal(projectFaux.state.callCount, reportCalls);
  await page.route("**/api/coding" + projectPath + "/inspect", async (route) => {
    const response = await route.fetch();
    const payload = await response.json();
    payload.result.report.runStatus = "cancelled";
    await route.fulfill({ response, json: payload });
  }, { times: 1 });
  const refreshProjectRuns = page.locator(".coding-activity").getByRole("button", { name: "Refresh", exact: true });
  const copyProjectReport = page.getByRole("button", { name: "Copy run report", exact: true });
  await refreshProjectRuns.click();
  await copyProjectReport.waitFor({ state: "hidden" });
  await projectResponse.waitFor();
  await refreshProjectRuns.click();
  await copyProjectReport.waitFor();
  const evaluationKey = "project-browser-evaluation-fixture-only";
  await codingFixture(projectPath + "/credential", { apiKey: evaluationKey });
  const reviewer = await codingFixture<{ token: string; actor: string }>(projectPath + "/members", { name: "evaluation-reviewer" });
  const author = await codingFixture<{ token: string; actor: string }>(projectPath + "/members", { name: "evaluation-author" });
  const team = await codingFixture<{ url: string }>("/team", { action: "start", port: 0 });
  const teamOrigin = new URL(team.url).origin;
  const teamBrowser = browser;
  const teamPages: Page[] = [];
  async function openTeam(token: string) {
    const view = await teamBrowser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce", locale: "en-US" });
    teamPages.push(view);
    await view.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: teamOrigin });
    view.setDefaultTimeout(8000);
    view.on("pageerror", (error) => errors.push(error.message));
    await view.route("**/*", async (route) => {
      if (new URL(route.request().url()).origin === teamOrigin) await route.continue();
      else {
        outbound.push(route.request().url());
        await route.abort();
      }
    });
    await view.goto(team.url);
    await view.getByLabel("Project token", { exact: true }).fill(token);
    await view.getByRole("button", { name: "Open project", exact: true }).click();
    return view;
  }
  try {
    const reviewerPage = await openTeam(reviewer.token);
    await reviewerPage.getByRole("button", { name: /project-task-progress/ }).click();
    assert.equal(await reviewerPage.getByText("Prepare GitHub checkout", { exact: true }).count(), 0);
    assert.equal(await reviewerPage.getByText("Prepare Vite benchmark checkout", { exact: true }).count(), 0);
    assert.equal(await reviewerPage.getByText("Source retrieval benchmark", { exact: true }).count(), 0);
    const copiedByMember = await copyRunReport(reviewerPage, "project-browser", "project-task-progress", [...projectPrivateText, reviewer.token, evaluationKey]);
    assert.deepEqual(copiedByMember.report, projectReport.report);
    const teamReview = reviewerPage.locator("[data-run-review]");
    const teamHistory = teamReview.locator("[data-review-history]");
    assert.equal(await teamHistory.locator(".coding-review-note").textContent(), changeNote);
    const teamReviewNote = teamReview.getByRole("textbox", { name: "Review note (optional)", exact: true });
    const teamAccept = teamReview.getByRole("button", { name: "Accept result", exact: true });
    const latestReviewId = crypto.randomUUID().replaceAll("-", "");
    const memberNote = "Reviewed the saved output and source as a project member.";
    await teamReviewNote.fill(memberNote);
    await codingFixture(projectPath + "/review", { ...ownerAcceptance, reviewId: latestReviewId,
      expectedReviewId: ownerAcceptance.reviewId, note: "Owner decision from a different client." });
    const staleReview = waitForReview(reviewerPage);
    await teamAccept.click();
    const staleReviewResponse = await staleReview;
    assert.equal(staleReviewResponse.status(), 409);
    await teamReview.getByText(/Read the latest decisions and choose again\./).waitFor();
    assert.equal(await teamReviewNote.inputValue(), memberNote);
    await teamHistory.getByText("Owner decision from a different client.", { exact: true }).waitFor();
    const memberReview = waitForReview(reviewerPage);
    await teamAccept.click();
    const memberReviewResponse = await memberReview;
    assert.ok(memberReviewResponse.ok(), await memberReviewResponse.text());
    const memberDecision = memberReviewResponse.request().postDataJSON();
    assert.equal(memberDecision.expectedReviewId, latestReviewId);
    assert.notEqual(memberDecision.reviewId, staleReviewResponse.request().postDataJSON().reviewId);
    await teamHistory.locator("li").first().getByText(memberNote, { exact: true }).waitFor();
    assert.match(await teamHistory.locator("li").first().textContent() ?? "", new RegExp(reviewer.actor));
    assert.equal(projectFaux.state.callCount, reportCalls);

    const authorPage = await openTeam(author.token);
    assert.notEqual(authorPage.context(), reviewerPage.context());
    const series = "browser-measurement";
    const caseId = "verify-marker";
    const caseCaption = series + " / " + caseId;
    const evidence = "browser.ts:1";
    const caseTask = "Check the saved evaluation approval marker and cite browser.ts line 1.";
    const caseAnswer = "The approved marker is in sourceMarker (browser.ts:1).";
    const evalSession = "browser-evaluation";
    const authorComposer = authorPage.locator(".coding-composer");
    await openContext(authorPage);
    const approvalName = "Approve sending the task, selected text, and active session history to OpenAI.";
    const authorSend = authorComposer.getByRole("button", { name: "Send request", exact: true });
    const authorPosts: string[] = [];
    authorPage.on("request", (request) => {
      if (request.method() === "POST") authorPosts.push(new URL(request.url()).pathname);
    });
    await authorComposer.getByLabel("Task", { exact: true }).fill(caseTask);
    await authorComposer.getByLabel("Session", { exact: true }).fill(evalSession);
    const evalRequestId = await authorComposer.getByLabel("Request ID", { exact: true }).inputValue();
    await authorComposer.getByRole("combobox", { name: "Source", exact: true }).selectOption("files");
    await authorComposer.getByLabel("Files inside the permitted directories", { exact: true }).fill("browser.ts");
    await authorComposer.getByText("Independent evaluation", { exact: true }).click();
    await authorComposer.getByRole("checkbox", { name: "Include this request in a measurement series" }).check();
    await authorComposer.getByLabel("Series ID", { exact: true }).fill(series);
    await authorComposer.getByLabel("Task ID", { exact: true }).fill(caseId);
    await authorComposer.getByLabel("Expected citations", { exact: true }).fill(evidence);
    assert.equal(await authorSend.isEnabled(), false);
    const previewCase = authorPage.waitForResponse((response) => new URL(response.url()).pathname === "/api/coding" + projectPath + "/preview");
    await authorComposer.getByRole("button", { name: "Preview source", exact: true }).click();
    const evaluatedPreview = await previewCase;
    assert.ok(evaluatedPreview.ok(), await evaluatedPreview.text());
    assert.deepEqual(evaluatedPreview.request().postDataJSON(), { source: "files", files: ["browser.ts"], measurePreview: true });
    const { id: previewId } = (await evaluatedPreview.json()).result;
    await authorComposer.getByText("browser.ts", { exact: true }).click();
    assert.equal(await authorComposer.locator("[data-preview-content] pre").textContent(), branchBefore);
    assert.equal(await authorSend.isEnabled(), false);
    assert.ok(!authorPosts.includes("/api/coding" + projectPath + "/run"));
    const callsBeforeEvaluation = projectFaux.state.callCount;
    projectFaux.setResponses([(input) => {
      const selected = JSON.stringify(input.messages);
      assert.ok(selected.includes(caseTask) && selected.includes("approved browser source"));
      return fauxAssistantMessage(caseAnswer);
    }]);
    await authorComposer.getByRole("checkbox", { name: approvalName, exact: true }).check();
    const sendCase = authorPage.waitForResponse((response) => new URL(response.url()).pathname === "/api/coding" + projectPath + "/run");
    await authorSend.click();
    const submittedCase = await sendCase;
    assert.ok(submittedCase.ok(), await submittedCase.text());
    assert.equal((await submittedCase.json()).result.actor, author.actor);
    assert.deepEqual(submittedCase.request().postDataJSON(), {
      source: "files", files: ["browser.ts"], previewId, approved: true, prompt: caseTask,
      session: evalSession, requestId: evalRequestId, evaluation: { series, task: caseId, evidence: [evidence] },
    });
    const savedCaseAnswer = authorPage.locator(".coding-activity [data-answer]");
    await savedCaseAnswer.waitFor();
    assert.equal(await savedCaseAnswer.textContent(), caseAnswer);
    assert.equal(projectFaux.state.callCount, callsBeforeEvaluation + 1);

    const authorResults = authorPage.locator(".coding-evaluations");
    await authorResults.getByText("Evaluation results", { exact: true }).click();
    const authorFilter = authorResults.getByRole("combobox", { name: "Evaluation status", exact: true });
    const authorCase = authorResults.getByRole("button", { name: caseCaption });
    await authorResults.getByRole("heading", { name: "Evaluation review queue", exact: true }).waitFor();
    await authorCase.getByText("Awaiting another member", { exact: true }).waitFor();
    assert.equal(await authorFilter.inputValue(), "awaiting");
    assert.deepEqual(await authorFilter.locator("option").allTextContents(), [
      "Ready to review (0)", "Awaiting another member (1)", "Reviewed (0)", "All attempts (1)",
    ]);
    await authorFilter.selectOption("ready");
    await authorResults.getByText("No evaluations are ready for you to review.", { exact: true }).waitFor();
    assert.equal(await authorCase.count(), 0);
    await authorFilter.selectOption("awaiting");
    await authorCase.click();
    await authorResults.getByText("A different authenticated project member can record this evaluation.", { exact: true }).waitFor();
    assert.equal(await authorResults.getByRole("checkbox", { name: evidence, exact: true }).isDisabled(), true);
    assert.equal(await authorResults.getByRole("button", { name: "Save independent evaluation", exact: true }).count(), 0);

    const reviewerPosts: string[] = [];
    reviewerPage.on("request", (request) => {
      if (request.method() === "POST") reviewerPosts.push(new URL(request.url()).pathname);
    });
    const editedSource = "export const sourceMarker = 'workspace edited after evaluation';\n";
    await writeFile(file, editedSource);
    try {
      const results = reviewerPage.locator(".coding-evaluations");
      await results.getByText("Evaluation results", { exact: true }).click();
      const filter = results.getByRole("combobox", { name: "Evaluation status", exact: true });
      const reviewerCase = results.getByRole("button", { name: caseCaption });
      await reviewerCase.getByText("Ready to review", { exact: true }).waitFor();
      assert.equal(await filter.inputValue(), "ready");
      assert.deepEqual(await filter.locator("option").allTextContents(), [
        "Ready to review (1)", "Awaiting another member (0)", "Reviewed (0)", "All attempts (1)",
      ]);
      await reviewerCase.getByText("Explicit files · Injected provider", { exact: true }).waitFor();
      await filter.selectOption("awaiting");
      await results.getByText("No evaluations are awaiting another member.", { exact: true }).waitFor();
      assert.ok(!reviewerPosts.some((path) => path.endsWith("/evaluation-inspect")));
      await filter.selectOption("all");
      await reviewerCase.click();
      const details = results.locator("[data-detail]");
      await details.getByText("Explicit files · Injected provider · Submitted by " + author.actor, { exact: true }).waitFor();
      await filter.selectOption("reviewed");
      await results.getByText("No evaluations have been reviewed.", { exact: true }).waitFor();
      assert.equal(await details.getByRole("heading").count(), 0);
      await filter.selectOption("ready");
      await reviewerCase.click();
      await details.getByText("Task sent to the provider", { exact: true }).click();
      await details.getByText(caseTask, { exact: true }).waitFor();
      await details.getByText("Model response", { exact: true }).click();
      await details.getByText(caseAnswer, { exact: true }).waitFor();
      await details.getByText("Approved source used for this request", { exact: true }).click();
      await details.locator("summary").filter({ hasText: /^browser\.ts:1$/u }).click();
      await details.getByText(branchBefore.trim(), { exact: true }).waitFor();
      assert.equal(await details.getByText(editedSource.trim(), { exact: true }).count(), 0);

      const decision = details.getByRole("combobox", { name: "Evaluation decision", exact: true });
      const accept = decision.locator('option[value="accepted"]');
      const save = details.getByRole("button", { name: "Save independent evaluation", exact: true });
      assert.equal(await accept.isDisabled(), true);
      assert.equal(await save.isEnabled(), false);
      await details.getByRole("checkbox", { name: evidence, exact: true }).check();
      assert.equal(await accept.isEnabled(), true);
      await decision.selectOption("accepted");
      const reviewCase = reviewerPage.waitForResponse((response) => new URL(response.url()).pathname === "/api/coding" + projectPath + "/evaluation-review");
      await save.click();
      const reviewedCase = await reviewCase;
      assert.ok(reviewedCase.ok(), await reviewedCase.text());
      assert.deepEqual(reviewedCase.request().postDataJSON(), { session: evalSession, requestId: evalRequestId, decision: "accepted", verified: [0] });
      await details.getByText("Accepted by " + reviewer.actor, { exact: true }).waitFor();
      assert.equal(await filter.inputValue(), "reviewed");
      assert.deepEqual(await filter.locator("option").allTextContents(), [
        "Ready to review (0)", "Awaiting another member (0)", "Reviewed (1)", "All attempts (1)",
      ]);
      assert.equal(await reviewerCase.getAttribute("aria-pressed"), "true");
      await authorResults.getByRole("button", { name: "Refresh evaluations", exact: true }).click();
      await authorResults.getByText("No evaluations are awaiting another member.", { exact: true }).waitFor();
      await authorFilter.selectOption("reviewed");
      await authorCase.getByText("Accepted", { exact: true }).waitFor();
      await reviewerPage.bringToFront();
      assert.equal(await reviewerPage.evaluate(() => document.documentElement.scrollWidth), 1280);
      const metrics = results.locator("[data-groups] article");
      await metrics.getByText("Injected provider measurements", { exact: true }).waitFor();
      await metrics.getByText("1 attempt · 1 reviewed · 1 accepted", { exact: true }).waitFor();
      await metrics.getByText("1/1 expected citations verified", { exact: true }).waitFor();
      await results.getByRole("button", { name: "Copy metrics as JSON", exact: true }).click();
      await results.getByText("Evaluation metrics copied.", { exact: true }).waitFor();
      const metricsJson = await reviewerPage.evaluate(() => navigator.clipboard.readText());
      for (const privateText of [caseTask, caseAnswer, branchBefore.trim(), editedSource.trim(), author.token, reviewer.token, server.token, evaluationKey, workspace]) {
        assert.ok(!metricsJson.includes(JSON.stringify(privateText).slice(1, -1)), "Evaluation metrics exposed private input or credentials.");
      }
      const metricsReport = JSON.parse(metricsJson);
      assert.deepEqual(Object.keys(metricsReport).sort(), ["groups", "model", "provider", "truncated"]);
      assert.equal(metricsReport.model, "browser-project-fixture");
      assert.equal(metricsReport.provider, "openai");
      assert.equal(metricsReport.groups.length, 1);
      const [group] = metricsReport.groups;
      assert.deepEqual({ series: group.series, strategy: group.strategy, origin: group.origin, attempts: group.attempts, accepted: group.accepted },
        { series, strategy: "files", origin: "injected", attempts: 1, accepted: 1 });
      assert.equal(group.evidenceVerified, 1);
      assert.equal(group.previewCount, 1);
      assert.ok(group.tokensPerAccepted > 0);
      await verifyClipboardFallback(reviewerPage, "Copy metrics as JSON", "Clipboard unavailable. Copy the selected evaluation metrics JSON.",
        "Evaluation metrics JSON", metricsJson);

      const reviewerComposer = reviewerPage.locator(".coding-composer");
      await openContext(reviewerPage);
      const reviewerSend = reviewerComposer.getByRole("button", { name: "Send request", exact: true });
      const reviewerPreview = reviewerComposer.getByRole("button", { name: "Preview source", exact: true });
      const reviewerApproval = reviewerComposer.getByRole("checkbox", { name: approvalName, exact: true });
      const priorSession = await reviewerComposer.getByLabel("Session", { exact: true }).inputValue();
      const priorRequest = await reviewerComposer.getByLabel("Request ID", { exact: true }).inputValue();
      await reviewerComposer.getByRole("combobox", { name: "Source", exact: true }).selectOption("files");
      await reviewerComposer.getByLabel("Task", { exact: true }).fill("An unrelated draft with no files.");
      await reviewerPreview.click();
      await reviewerApproval.check();
      assert.equal(await reviewerSend.isEnabled(), true);
      const postsBeforeReuse = reviewerPosts.length;
      await details.getByRole("button", { name: "Use evaluation case", exact: true }).click();
      await reviewerComposer.getByText("Evaluation case loaded. Preview source again before sending.", { exact: true }).waitFor();
      assert.equal(await reviewerComposer.getByLabel("Task", { exact: true }).inputValue(), caseTask);
      assert.equal(await reviewerComposer.getByLabel("Series ID", { exact: true }).inputValue(), series);
      assert.equal(await reviewerComposer.getByLabel("Task ID", { exact: true }).inputValue(), caseId);
      assert.equal(await reviewerComposer.getByLabel("Expected citations", { exact: true }).inputValue(), evidence);
      const reusedSession = await reviewerComposer.getByLabel("Session", { exact: true }).inputValue();
      const reusedRequest = await reviewerComposer.getByLabel("Request ID", { exact: true }).inputValue();
      assert.ok(reusedSession !== priorSession && reusedSession !== evalSession);
      assert.ok(reusedRequest !== priorRequest && reusedRequest !== evalRequestId);
      assert.equal(await reviewerComposer.getByLabel("Files inside the permitted directories", { exact: true }).inputValue(), "");
      await reviewerApproval.waitFor({ state: "hidden" });
      assert.equal(await reviewerSend.isEnabled(), false);
      assert.equal(reviewerPosts.length, postsBeforeReuse);
      await reviewerComposer.getByLabel("Files inside the permitted directories", { exact: true }).fill("browser.ts");
      const repeatPreview = reviewerPage.waitForResponse((response) => new URL(response.url()).pathname === "/api/coding" + projectPath + "/preview");
      await reviewerPreview.click();
      const repeatedPreview = await repeatPreview;
      assert.ok(repeatedPreview.ok(), await repeatedPreview.text());
      assert.deepEqual(repeatedPreview.request().postDataJSON(), { source: "files", files: ["browser.ts"], measurePreview: true });
      assert.equal((await repeatedPreview.json()).result.files[0].content, editedSource);
      await reviewerApproval.waitFor();
      assert.equal(await reviewerApproval.isChecked(), false);
      assert.equal(await reviewerSend.isEnabled(), false);
      await reviewerApproval.check();
      assert.equal(await reviewerSend.isEnabled(), true);
      await reviewerComposer.getByLabel("Task ID", { exact: true }).fill(caseId + "-edited");
      await reviewerApproval.waitFor({ state: "hidden" });
      assert.equal(await reviewerSend.isEnabled(), false);
      assert.equal(projectFaux.state.callCount, callsBeforeEvaluation + 1);
      assert.ok(!reviewerPosts.some((path) => /\/(?:run|resume)$/u.test(path)));
    } finally {
      await writeFile(file, branchBefore);
    }

    const retainedTeamRun = { session: "project-browser", id: "project-task-progress" };
    await reviewerPage.route("**" + projectPath + "/runs", async (route) => {
      const response = await route.fetch();
      const payload = await response.json() as { result: { id: string; session: string }[] };
      payload.result = payload.result.filter((row) => row.id !== retainedTeamRun.id || row.session !== retainedTeamRun.session);
      await route.fulfill({ response, json: payload });
    });
    const callsBeforeLookup = projectFaux.state.callCount;
    const teamRunRoute = "#coding/" + project.id + "?" + new URLSearchParams({ session: retainedTeamRun.session, request: retainedTeamRun.id });
    await reviewerPage.evaluate((hash) => { location.hash = hash; }, teamRunRoute);
    await reviewerPage.locator(".coding-activity").getByText(projectAnswer, { exact: true }).waitFor();
    assert.equal(await reviewerPage.locator("[data-runs]").getByRole("button", { name: new RegExp(retainedTeamRun.id) }).count(), 0);
    assert.equal(projectFaux.state.callCount, callsBeforeLookup);
  } finally {
    await Promise.all(teamPages.map((view) => view.close()));
    await codingFixture("/team", { action: "stop" });
  }

  {
    // Give the disposable repository a real HEAD so the refusal identifies the required revision.
    await openContext(page);
    const hooks = join(root, "browser-fixture-no-hooks");
    await mkdir(hooks);
    const commit = Bun.spawnSync(["git", "-c", `core.hooksPath=${hooks}`, "-c", "user.name=okbrain browser fixture",
      "-c", "user.email=browser@example.invalid", "-c", "commit.gpgsign=false", "commit", "-qm", "Browser fixture"], { cwd: workspace });
    assert.equal(commit.exitCode, 0, commit.stderr.toString());
    const prefix = "/api/coding" + projectPath;
    const projectPosts: string[] = [];
    const recordProjectPost = (request: BrowserRequest) => {
      const path = new URL(request.url()).pathname;
      if (request.method() === "POST" && path.startsWith(prefix + "/") && /\/(?:preview|run|resume)$/u.test(path))
        projectPosts.push(path.slice(prefix.length));
    };
    page.on("request", recordProjectPost);
    try {
      const callsBeforePinned = projectFaux.state.callCount;
      await projectMode.selectOption("files");
      await manualFiles.fill("browser.ts");
      await task.fill("Review the temporary browser draft.");
      await projectLookup.check();
      await previewProject.click();
      await explicitApproval.check();
      const sourcePreview = projectComposer.locator("[data-preview-content]");
      assert.equal(await sourcePreview.locator("pre").textContent(), branchBefore);
      assert.equal(await sendProject.isEnabled(), true);

      const session = projectComposer.getByLabel("Session", { exact: true });
      const requestID = projectComposer.getByLabel("Request ID", { exact: true });
      const oldSession = await session.inputValue();
      const oldRequest = await requestID.inputValue();
      await projectComposer.getByText("Independent evaluation", { exact: true }).click();
      const getRubric = page.waitForResponse((response) => new URL(response.url()).pathname === prefix + "/evaluation-rubric" &&
        response.request().method() === "GET");
      await projectComposer.getByText("Pinned Vite benchmark", { exact: true }).click();
      const rubricResponse = await getRubric;
      assert.ok(rubricResponse.ok(), await rubricResponse.text());
      const { result: rubric } = await rubricResponse.json();
      const revision = "b85f32275b443bf6b647572a9209f1e078b5b4dd";
      assert.equal(rubric.version, 1);
      assert.equal(rubric.tag, "v7.0.0");
      assert.equal(rubric.revision, revision);
      await projectComposer.getByText(new RegExp("v7\\.0\\.0.*" + revision)).waitFor();

      const studyPicker = projectComposer.getByRole("combobox", { name: "Benchmark study", exact: true });
      const casePicker = projectComposer.getByRole("combobox", { name: "Benchmark case", exact: true });
      const strategyPicker = projectComposer.getByRole("combobox", { name: "Benchmark strategy", exact: true });
      const choosePinned = projectComposer.getByRole("button", { name: "Use pinned case", exact: true });
      await studyPicker.selectOption("subsystem");
      const study = rubric.studies.find(({ id }: { id: string }) => id === "subsystem");
      assert.ok(study);
      assert.deepEqual(await casePicker.locator("option").evaluateAll((options) => options.map((option) =>
        (option as HTMLOptionElement).value).filter(Boolean)), [
        "preload-error", "scaffold-template", "plugin-legacy-target", "hmr-lifecycle", "split-css-manifest", "dependency-scan",
      ]);
      await casePicker.selectOption("hmr-lifecycle");
      const pinned = study.tasks.find(({ id }: { id: string }) => id === "hmr-lifecycle");
      assert.ok(pinned);
      assert.equal(pinned.prompt, "Trace browser HMR before-update events through the shared listener registry. Cite supporting source by file path and line range.");
      assert.deepEqual(pinned.files, ["packages/vite/src/client/client.ts", "packages/vite/src/shared/hmr.ts", "docs/guide/api-hmr.md"]);
      await strategyPicker.selectOption("lexical");
      assert.equal(await explicitApproval.isChecked(), true);
      assert.equal(await projectLookup.isChecked(), true);
      assert.equal(await sendProject.isEnabled(), true);

      await choosePinned.click();
      await projectComposer.getByText("Pinned evaluation case loaded. Preview source before sending.", { exact: true }).waitFor();
      assert.equal(await projectMode.inputValue(), "repository");
      assert.equal(await query.inputValue(), pinned.query);
      assert.equal(await profileField.inputValue(), "");
      assert.equal(await projectComposer.getByLabel("Directories", { exact: true }).inputValue(),
        [...new Set([...pinned.projects, ...pinned.sharedProjects])].join(", "));
      assert.equal(await projectComposer.getByLabel("Estimated excerpt tokens", { exact: true }).first().inputValue(), String(study.tokenBudget));
      const lexicalSession = await session.inputValue();
      const lexicalRequest = await requestID.inputValue();
      assert.ok(lexicalSession && lexicalSession !== oldSession);
      assert.ok(lexicalRequest && lexicalRequest !== oldRequest);
      assert.equal(await projectLookup.isChecked(), false);
      assert.equal(await explicitApproval.isChecked(), false);
      assert.equal(await explicitApproval.isVisible(), false);
      assert.equal(await sourcePreview.textContent(), "");
      assert.equal(await sendProject.isEnabled(), false);

      await strategyPicker.selectOption("files");
      await choosePinned.click();
      assert.equal(await projectMode.inputValue(), "files");
      assert.equal(await manualFiles.inputValue(), pinned.files.join(", "));
      assert.equal(await task.inputValue(), pinned.prompt);
      assert.equal(await projectComposer.getByLabel("Series ID", { exact: true }).inputValue(), study.series);
      assert.equal(await projectComposer.getByLabel("Task ID", { exact: true }).inputValue(), pinned.id);
      assert.equal(await projectComposer.getByLabel("Expected citations", { exact: true }).inputValue(), pinned.evidence.join("\n"));
      const fileSession = await session.inputValue();
      const fileRequest = await requestID.inputValue();
      assert.match(fileSession, /^[a-z0-9][a-z0-9_-]{0,63}$/u);
      assert.match(fileRequest, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u);
      assert.ok(fileSession !== lexicalSession && fileSession !== oldSession);
      assert.ok(fileRequest !== lexicalRequest && fileRequest !== oldRequest);
      assert.deepEqual(projectPosts, ["/preview"]);

      const blockedPreview = page.waitForResponse((response) => new URL(response.url()).pathname === prefix + "/preview" &&
        response.request().method() === "POST");
      await previewProject.click();
      const denied = await blockedPreview;
      assert.equal(denied.status(), 409);
      assert.deepEqual(denied.request().postDataJSON(), {
        source: "files", files: pinned.files, measurePreview: true, prompt: pinned.prompt,
        evaluation: { series: study.series, task: pinned.id, evidence: pinned.evidence },
      });
      const payload = await denied.json();
      assert.equal(payload.result, undefined);
      assert.match(payload.error, /check out/iu);
      assert.ok(payload.error.includes(revision));
      await projectComposer.getByText(payload.error, { exact: true }).waitFor();
      assert.equal(await sourcePreview.textContent(), "");
      assert.equal(await explicitApproval.isVisible(), false);
      assert.equal(await sendProject.isEnabled(), false);
      assert.deepEqual(projectPosts, ["/preview", "/preview"]);
      assert.equal(projectFaux.state.callCount, callsBeforePinned);
    } finally {
      page.off("request", recordProjectPost);
    }
  }

  assert.deepEqual(proposalRequests, []);
  assert.equal(await Bun.file(file).text(), branchBefore);
  const originalBranchRun = { session: "project-browser", requestId: "project-task-progress" };
  const branchQuery = new URLSearchParams({ session: originalBranchRun.session, request: originalBranchRun.requestId });
  const branchHref = "#coding/" + project.id + "?" + branchQuery;
  const branchPanel = page.locator("[data-branch-preview]");
  const startAlternative = branchPanel.getByRole("button", { name: "Preview alternative branch", exact: true });
  const approveAlternative = branchPanel.getByRole("checkbox", { name: "Create a separate session with this inherited context", exact: true });
  const createAlternative = branchPanel.getByRole("button", { name: "Create alternative branch", exact: true });
  const previewBranchPath = "/api/coding" + projectPath + "/branches-preview";
  const branchesPath = "/api/coding" + projectPath + "/branches";
  const branchPosts: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === "POST" && (path === previewBranchPath || path === branchesPath)) branchPosts.push(path);
  });
  const branchSelection = waitForBudgetInspection(projectPath, originalBranchRun.requestId);
  await page.evaluate((hash) => { location.hash = hash; }, branchHref);
  assert.equal((await branchSelection).ok(), true);
  await startAlternative.waitFor();
  assert.deepEqual(branchPosts, []);
  const callsBeforeAlternative = projectFaux.state.callCount;
  const inspectedBranch = page.waitForResponse((response) => new URL(response.url()).pathname === previewBranchPath);
  await startAlternative.click();
  const branchPreviewResponse = await inspectedBranch;
  assert.ok(branchPreviewResponse.ok(), await branchPreviewResponse.text());
  assert.deepEqual(branchPreviewResponse.request().postDataJSON(), originalBranchRun);
  const branchPreview = (await branchPreviewResponse.json()).result;
  assert.match(branchPreview.branchSession, /^alt-[a-f0-9]{60}$/u);
  const inheritedHistory = branchPanel.getByRole("region", { name: "Inherited context", exact: true });
  await inheritedHistory.waitFor();
  assert.ok((await inheritedHistory.textContent())?.includes("Project response ready for review."));
  assert.equal(await approveAlternative.isChecked(), false);
  assert.equal(await createAlternative.isEnabled(), false);
  await approveAlternative.check();
  const branchCreated = page.waitForResponse((response) => new URL(response.url()).pathname === branchesPath && response.request().method() === "POST");
  await createAlternative.click();
  const branchReceipt = await branchCreated;
  assert.ok(branchReceipt.ok(), await branchReceipt.text());
  assert.deepEqual(branchReceipt.request().postDataJSON(), { ...originalBranchRun, previewId: branchPreview.previewId });
  await branchPanel.getByText("Alternative branch created · " + branchPreview.branchSession, { exact: true }).waitFor();
  await branchPanel.getByRole("button", { name: "Use branch session", exact: true }).click();
  assert.equal(await projectComposer.getByLabel("Session", { exact: true }).inputValue(), branchPreview.branchSession);
  assert.equal(projectFaux.state.callCount, callsBeforeAlternative);

  await page.reload();
  const savedBranches = page.locator("[data-saved-branches]");
  await savedBranches.getByText("Alternative review branches", { exact: true }).click();
  await savedBranches.getByText(branchPreview.branchSession, { exact: true }).waitFor();
  await savedBranches.getByRole("button", { name: "Use branch session", exact: true }).click();
  assert.equal(await projectComposer.getByLabel("Session", { exact: true }).inputValue(), branchPreview.branchSession);
  await openContext(page);
  await projectComposer.getByRole("combobox", { name: "Source", exact: true }).selectOption("files");
  const branchPrompt = "Compare <em>a separate alternative</em> against the accepted original.";
  await projectComposer.getByLabel("Task", { exact: true }).fill(branchPrompt);
  const reviewedAlternative = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/coding" + projectPath + "/preview");
  await projectComposer.getByRole("button", { name: "Preview source", exact: true }).click();
  const branchSourcePreview = await reviewedAlternative;
  assert.ok(branchSourcePreview.ok(), await branchSourcePreview.text());
  assert.deepEqual(branchSourcePreview.request().postDataJSON(), { source: "files", files: [], session: branchPreview.branchSession });
  const savedBranchContext = (await branchSourcePreview.json()).result.branchContext;
  const branchHistory = projectComposer.getByRole("region", { name: "Context already in this branch", exact: true });
  await branchHistory.waitFor();
  assert.ok((await branchHistory.textContent())?.includes("Project response ready for review."));
  const branchSend = projectComposer.getByRole("button", { name: "Send request", exact: true });
  assert.equal(await branchSend.isEnabled(), false);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), page.viewportSize()?.width);
  const branchAnswer = "Alternative review response on the separate session.\n\n```diff\n" + alternatePatch + "```";
  projectFaux.setResponses([(input) => {
    assert.match(JSON.stringify(input.messages), /Project response ready for review/);
    return fauxAssistantMessage(branchAnswer);
  }]);
  await projectComposer.getByRole("checkbox", { name: "Approve sending the task, selected text, and reviewed branch context to OpenAI.", exact: true }).check();
  const branchRun = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/coding" + projectPath + "/run");
  await branchSend.click();
  const branchRunResponse = await branchRun;
  assert.ok(branchRunResponse.ok(), await branchRunResponse.text());
  const sentBranchRun = branchRunResponse.request().postDataJSON();
  assert.equal(sentBranchRun.branchContextId, savedBranchContext.id);
  const alternativeRun = { session: branchPreview.branchSession, requestId: sentBranchRun.requestId };
  await projectResponse.filter({ hasText: branchAnswer }).waitFor();
  await page.locator(".coding-activity").getByText("Alternative to project-browser · project-task-progress", { exact: true }).waitFor();
  assert.equal(await startFresh.isVisible(), false);
  const compare = page.getByRole("button", { name: "Compare with original", exact: true });
  const compared = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/coding" + projectPath + "/branch-comparison-inspect");
  await compare.click();
  const comparisonResponse = await compared;
  assert.ok(comparisonResponse.ok(), await comparisonResponse.text());
  assert.deepEqual(comparisonResponse.request().postDataJSON(), alternativeRun);
  const comparison = page.getByRole("dialog", { name: "Compare review results", exact: true });
  const original = comparison.locator('[data-comparison-side="original"]');
  const alternative = comparison.locator('[data-comparison-side="alternative"]');
  assert.equal(await original.locator("[data-comparison-task]").textContent(), projectPrompt);
  assert.equal(await alternative.locator("[data-comparison-task]").textContent(), branchPrompt);
  assert.equal(await original.locator("[data-comparison-answer]").textContent(), projectAnswer);
  assert.equal(await alternative.locator("[data-comparison-answer]").textContent(), branchAnswer);
  assert.equal(await comparison.locator("pre strong, pre em, pre script").count(), 0);
  await original.getByText("Completed · Accepted", { exact: true }).waitFor();
  await alternative.getByText("Completed · Awaiting review", { exact: true }).waitFor();
  await original.getByText("browser.ts", { exact: true }).waitFor();
  await alternative.getByText("No saved source references.", { exact: true }).waitFor();
  assert.match(await alternative.locator("[data-comparison-usage]").textContent() ?? "", /^Request usage · [\d,]+ input · /);
  const comparisonGrid = comparison.locator("[data-comparison-results]");
  await page.setViewportSize({ width: 375, height: 700 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), page.viewportSize()?.width);
  assert.equal(await comparisonGrid.evaluate((grid) => getComputedStyle(grid).gridTemplateColumns.split(" ").length), 1);
  await page.setViewportSize({ width: 1200, height: 800 });
  try {
    assert.equal(await comparisonGrid.evaluate((grid) => getComputedStyle(grid).gridTemplateColumns.split(" ").length), 2);
  } finally { await page.setViewportSize({ width: 1440, height: 900 }); }
  await comparison.getByRole("button", { name: "Open original run", exact: true }).click();
  await comparison.waitFor({ state: "hidden" });
  await projectResponse.filter({ hasText: "Project response ready for review." }).waitFor();
  await compare.waitFor({ state: "hidden" });
  assert.equal(await page.locator("[data-comparison-side]").count(), 0);
  await page.locator(".coding-activity [data-runs]").getByRole("button", { name: new RegExp(alternativeRun.requestId) }).click();
  await projectResponse.filter({ hasText: branchAnswer }).waitFor();
  await page.locator(".coding-activity").getByRole("button", { name: "Accept result", exact: true }).click();
  await reviewPatch.click();
  await page.getByText("Proposed diff loaded for review.", { exact: true }).waitFor();
  assert.equal(await page.getByLabel("Git unified diff", { exact: true }).inputValue(), alternatePatch);
  assert.deepEqual(proposalRequests, [alternativeRun]);
  assert.equal(await Bun.file(file).text(), branchBefore);
  assert.equal(projectFaux.state.callCount, callsBeforeAlternative + 1);
  await page.locator(".coding-activity [data-runs]").getByRole("button", { name: /project-task-progress/ }).click();
  await reviewPatch.waitFor();
  assert.equal(await projectResponse.textContent(), projectAnswer);
  const callsBeforeProjectCompaction = projectFaux.state.callCount;
  await verifyContextCompaction("/api/coding" + projectPath, "project-browser");
  assert.equal(projectFaux.state.callCount, callsBeforeProjectCompaction);
  await startFresh.click();
  await approveFresh.check();
  await contextReset.getByRole("button", { name: "Cancel reset", exact: true }).click();
  assert.equal(await approveFresh.isVisible(), false);
  const callsBeforeHandoff = projectFaux.state.callCount;
  await contextReset.getByText("Add a handoff note", { exact: true }).click();
  await handoffInput.fill("é".repeat(1025));
  assert.equal(await startFresh.isDisabled(), true);
  await handoffInput.fill("Discard this first draft.");
  await page.route("**" + projectPath + "/reset-context-preview", (route) => route.fulfill({
    json: { result: { version: "a".repeat(64) } },
  }), { times: 1 });
  await startFresh.click();
  await contextReset.getByText("The preview did not match your handoff note. Preview this session again before resetting.", { exact: true }).waitFor();
  assert.equal(await approveFresh.isVisible(), false);
  await startFresh.click();
  await approveFresh.check();
  assert.equal(await resetContext.isEnabled(), true);
  const handoff = `  Keep the patch under review.\nVerify café fixture ${"x".repeat(512)} before merging.  `;
  await handoffInput.fill(handoff);
  await approveFresh.waitFor({ state: "hidden" });
  await verifyContextReset("/api/coding" + projectPath, "project-browser", handoff);
  assert.equal(projectFaux.state.callCount, callsBeforeHandoff);
  assert.equal(await projectResponse.textContent(), projectAnswer);
  await reviewPatch.click();
  const proposalChoice = page.getByRole("combobox", { name: "Proposed diff", exact: true });
  await proposalChoice.waitFor();
  const targetPatch = { session: "project-browser", requestId: "project-task-progress" };
  assert.deepEqual(proposalRequests, [alternativeRun, targetPatch]);
  const diffEditor = page.getByLabel("Git unified diff", { exact: true });
  const previewPatch = page.getByRole("button", { name: "Preview patch", exact: true });
  assert.equal(await diffEditor.inputValue(), "");
  assert.equal(await previewPatch.isEnabled(), false);
  assert.deepEqual(JSON.parse(await page.getByRole("combobox", { name: "Accepted result", exact: true }).inputValue()), targetPatch);
  await proposalChoice.selectOption("0");
  assert.equal(await diffEditor.inputValue(), proposedPatch);
  assert.equal(await Bun.file(file).text(), branchBefore);
  await previewPatch.click();
  const applyPatch = page.getByRole("button", { name: "Apply to worktree", exact: true });
  const approvePatch = page.getByRole("checkbox", { name: "Apply this exact diff to the listed files.", exact: true });
  await approvePatch.waitFor();
  assert.equal(await applyPatch.isEnabled(), false);
  const staleFile = "export const sourceMarker = 'worktree changed after patch preview';\n";
  await writeFile(file, staleFile);
  await approvePatch.check();
  const stalePatch = page.waitForResponse((res) => new URL(res.url()).pathname.endsWith(projectPath + "/patch-apply"));
  await applyPatch.click();
  assert.equal((await stalePatch).status(), 409);
  await approvePatch.waitFor({ state: "hidden" });
  assert.equal(await Bun.file(file).text(), staleFile);
  await writeFile(file, branchBefore);
  await previewPatch.click();
  await approvePatch.check();
  await applyPatch.click();
  await page.getByText(/Applied to the local worktree/).waitFor();
  assert.equal(await Bun.file(file).text(), branchAfter);

  await viewSavedProjectSource.waitFor();
  assert.deepEqual(sourceRequests, []);
  assert.equal(await savedProjectSource.locator("pre").count(), 0);
  await viewSavedProjectSource.click();
  await savedProjectSource.getByText(projectPrompt, { exact: true }).waitFor();
  assert.deepEqual(sourceRequests, [{ session: "project-browser", requestId: "project-task-progress" }]);
  assert.equal(await savedProjectSource.locator("pre strong").count(), 0);
  assert.equal(await projectResponse.isVisible(), true);
  await savedProjectSource.getByText("browser.ts", { exact: true }).click();
  assert.equal(await savedProjectSource.locator("details pre").textContent(), branchBefore);
  await hideSavedProjectSource.click();
  assert.equal(await savedProjectSource.locator("pre").count(), 0);

  const secondSource = { source: "files", files: [] };
  const secondPrompt = "Review the second request without attachments.";
  const secondPreview = await codingFixture<{ id: string }>(projectPath + "/preview", secondSource);
  projectFaux.setResponses([fauxAssistantMessage("Second project response.")]);
  await codingFixture(projectPath + "/run", {
    ...secondSource, previewId: secondPreview.id, approved: true, session: "project-browser-other", requestId: "project-prompt-only",
    prompt: secondPrompt,
  });
  await page.locator(".coding-activity").getByRole("button", { name: "Refresh", exact: true }).click();
  const secondRun = page.getByRole("button", { name: /project-prompt-only/ });
  await secondRun.waitFor();
  const heldSource = Promise.withResolvers<void>();
  const releaseSource = Promise.withResolvers<void>();
  await page.route("**" + projectPath + "/source-inspect", async (route) => {
    const response = await route.fetch();
    heldSource.resolve();
    await releaseSource.promise;
    await route.fulfill({ response });
  }, { times: 1 });
  const firstSourceResponse = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith(projectPath + "/source-inspect") &&
    response.request().postDataJSON().requestId === "project-task-progress");
  try {
    await viewSavedProjectSource.click();
    await heldSource.promise;
    await secondRun.click();
    await page.getByText("Second project response.", { exact: true }).waitFor();
    assert.equal(await savedProjectSource.locator("pre").count(), 0);
    await viewSavedProjectSource.click();
    await savedProjectSource.getByText(secondPrompt, { exact: true }).waitFor();
    await savedProjectSource.getByText("No source files were included in this request.", { exact: true }).waitFor();
  } finally {
    releaseSource.resolve();
  }
  const staleSource = await firstSourceResponse;
  assert.equal(staleSource.ok(), true);
  await staleSource.finished();
  assert.equal(await savedProjectSource.locator("pre").textContent(), secondPrompt);

  const hiddenPatchRuns = "**" + projectPath + "/runs";
  await page.route(hiddenPatchRuns, async (route) => {
    const response = await route.fetch();
    const payload = await response.json() as { result: { id: string; session: string }[] };
    payload.result = payload.result.filter((row) => row.id !== targetPatch.requestId || row.session !== targetPatch.session);
    await route.fulfill({ response, json: payload });
  });
  try {
    await page.evaluate((id) => { location.hash = "#coding/" + id + "/patch/project-browser/project-task-progress"; }, project.id);
    await proposalChoice.waitFor();
    assert.deepEqual(proposalRequests, [alternativeRun, targetPatch, targetPatch]);
    assert.deepEqual(JSON.parse(await page.getByRole("combobox", { name: "Accepted result", exact: true }).inputValue()), targetPatch);
  } finally { await page.unroute(hiddenPatchRuns); }

  const remote = Bun.spawnSync(["git", "remote", "add", "origin", `https://github.com/${githubFixture.repository}.git`], { cwd: workspace });
  assert.equal(remote.exitCode, 0, remote.stderr.toString());
  const github = page.locator("[data-coding-github]");
  await github.getByRole("button", { name: "Detect GitHub remotes", exact: true }).click();
  await github.getByLabel("Fine-grained token (optional for public repositories)", { exact: true }).fill(githubFixture.activityToken);
  await github.getByRole("button", { name: "Save connection", exact: true }).click();
  await github.getByText("GitHub connection saved.", { exact: true }).waitFor();
  await github.getByText("Connection settings", { exact: true }).click();
  await github.getByLabel("Branch publishing token", { exact: true }).fill(githubFixture.branchToken);
  await github.getByRole("button", { name: "Save branch publishing token", exact: true }).click();
  await github.getByText("Branch publishing token saved.", { exact: true }).waitFor();
  await github.getByText("Connection settings", { exact: true }).click();
  await github.getByLabel("Pull request publishing token", { exact: true }).fill(githubFixture.pullToken);
  await github.getByRole("button", { name: "Save publishing token", exact: true }).click();
  await github.getByText("Pull request publishing token saved.", { exact: true }).waitFor();
  const githubOlderRunsRoute = "**" + projectPath + "/runs";
  await page.route(githubOlderRunsRoute, async (route) => {
    const response = await route.fetch();
    const { result } = await response.json() as { result: { session: string; id: string }[] };
    const recent = result.filter((run) => run.session !== targetPatch.session || run.id !== targetPatch.requestId);
    await route.fulfill({ response, json: { result: recent } });
  });
  try {
    await page.evaluate(({ id, session, requestId }) => { location.hash = "#coding/" + id + "/github/" + session + "/" + requestId; },
      { id: project.id, ...targetPatch });
    const olderChoice = github.getByRole("combobox", { name: "Accepted request", exact: true }).locator("option:checked");
    await olderChoice.filter({ hasText: "project-browser / project-task-progress" }).waitFor({ state: "attached" });
  } finally {
    await page.unroute(githubOlderRunsRoute);
  }
  await github.getByLabel("Base branch", { exact: true }).fill(githubFixture.base);
  await github.getByLabel("Head branch", { exact: true }).fill(githubFixture.head);
  await github.getByText("Create branch from applied patch", { exact: true }).click();
  const commitMessage = github.getByLabel("Commit message", { exact: true });
  await commitMessage.fill(githubFixture.message);
  const previewBranch = github.getByRole("button", { name: "Preview branch", exact: true });
  const publishBranch = github.getByRole("button", { name: "Publish branch", exact: true });
  const branchConfirm = github.getByRole("checkbox", { name: /Approve sending these exact file contents/ });
  await previewBranch.click();
  await github.getByText(githubFixture.baseSha, { exact: false }).waitFor();
  assert.equal(await publishBranch.isEnabled(), false);
  await github.locator("[data-branch-files]").getByText("browser.ts", { exact: true }).click();
  assert.equal(await github.locator("[data-branch-files] pre").textContent(), branchAfter);
  assert.equal(await github.locator("[data-branch-files] script").count(), 0);
  await branchConfirm.check();
  assert.equal(await publishBranch.isEnabled(), true);
  await commitMessage.fill("A different commit message");
  assert.equal(await publishBranch.count(), 0);
  assert.deepEqual(githubFixture.writes, []);
  await commitMessage.fill(githubFixture.message);
  await previewBranch.click();
  await branchConfirm.check();
  await publishBranch.click();
  const branchLink = github.getByRole("link", { name: "Open branch on GitHub", exact: true });
  await branchLink.waitFor();
  await github.getByText(githubFixture.commitSha, { exact: false }).waitFor();
  assert.equal(await github.getByLabel("Head branch", { exact: true }).inputValue(), githubFixture.head);
  await github.getByLabel("Head branch", { exact: true }).fill("different-branch");
  await github.getByRole("button", { name: "Find or recover branch", exact: true }).click();
  await branchLink.waitFor();
  assert.equal(await github.getByLabel("Head branch", { exact: true }).inputValue(), githubFixture.head);
  await github.getByLabel("Pull request title", { exact: true }).fill("Browser review");
  await github.getByLabel("Pull request Markdown", { exact: true }).fill("Approved branch for review.");
  assert.equal(await branchLink.isVisible(), true);
  await github.getByRole("button", { name: "Preview pull request", exact: true }).click();
  await github.getByRole("checkbox", { name: "Approve this exact title, Markdown and branch comparison", exact: true }).check();
  await github.getByRole("button", { name: "Publish to GitHub", exact: true }).click();
  const pullLink = github.getByRole("link", { name: "Open pull request #22", exact: true });
  await pullLink.waitFor();
  assert.equal(await pullLink.getAttribute("href"), `https://github.com/${githubFixture.repository}/pull/22`);
  assert.deepEqual(githubFixture.writes, ["/git/blobs", "/git/trees", "/git/commits", "/git/refs", "/pulls"]);
  assert.equal(await Bun.file(file).text(), branchAfter);

  {
    const { issue, issueReads } = githubFixture;
    const unsentTask = "Keep this approved request until I replace it.";
    await openContext(page);
    const session = projectComposer.getByLabel("Session", { exact: true });
    const requestID = projectComposer.getByLabel("Request ID", { exact: true });
    const sourcePreview = projectComposer.locator("[data-preview-content]");
    await projectMode.selectOption("files");
    await manualFiles.fill("browser.ts");
    await task.fill(unsentTask);
    await projectLookup.check();
    await previewProject.click();
    await explicitApproval.check();
    assert.equal(await sendProject.isEnabled(), true);
    assert.equal(await sourcePreview.locator("pre").textContent(), branchAfter);
    const previousSession = await session.inputValue();
    const previousRequest = await requestID.inputValue();
    const providerCalls = projectFaux.state.callCount;
    const previousGitHubWrites = githubFixture.writes.slice();
    const projectPosts: { action: string; data: unknown }[] = [];
    const projectApiPath = "/api/coding" + projectPath + "/";
    const recordIssuePosts = (request: BrowserRequest) => {
      const path = new URL(request.url()).pathname;
      if (request.method() === "POST" && path.startsWith(projectApiPath)) {
        projectPosts.push({ action: path.slice(projectApiPath.length), data: request.postDataJSON() });
      }
    };
    page.on("request", recordIssuePosts);
    try {
      await github.getByRole("button", { name: "Refresh GitHub activity", exact: true }).click();
      const previewIssue = github.getByRole("button", { name: `Preview issue #${issue.number}`, exact: true });
      await previewIssue.waitFor();
      const issuePreview = github.locator("[data-github-issue-preview]");
      assert.deepEqual(issueReads, []);
      assert.equal(await issuePreview.locator("pre").count(), 0);
      await previewIssue.click();
      await issuePreview.getByRole("heading", { name: `GitHub issue #${issue.number}`, exact: true }).waitFor();
      await issuePreview.getByText(issue.title, { exact: true }).waitFor();
      assert.equal(await issuePreview.locator("pre").textContent(), issue.body);
      assert.equal(await issuePreview.locator("[data-fixture-issue-markup]").count(), 0);
      assert.equal(await issuePreview.getByRole("link", { name: "Open issue on GitHub", exact: true }).getAttribute("href"), issue.html_url);
      assert.equal(await task.inputValue(), unsentTask);
      assert.equal(await sendProject.isEnabled(), true);

      const useIssue = issuePreview.getByRole("button", { name: "Use issue in new draft", exact: true });
      page.once("dialog", (dialog) => dialog.dismiss());
      await useIssue.click();
      assert.equal(await task.inputValue(), unsentTask);
      assert.equal(await session.inputValue(), previousSession);
      assert.equal(await requestID.inputValue(), previousRequest);
      assert.equal(await explicitApproval.isChecked(), true);
      assert.equal(await sendProject.isEnabled(), true);

      page.once("dialog", (dialog) => dialog.accept());
      await useIssue.click();
      await page.getByText(`Issue #${issue.number} loaded. Preview source before sending.`, { exact: true }).waitFor();
      const issueTask = `GitHub issue #${issue.number} · ${issue.title}\n\n${issue.html_url}\n\n${issue.body}`;
      assert.equal(await task.inputValue(), issueTask);
      assert.match(await session.inputValue(), new RegExp(`^issue-${issue.number}-[0-9a-f-]{36}$`, "u"));
      assert.notEqual(await session.inputValue(), previousSession);
      assert.notEqual(await requestID.inputValue(), previousRequest);
      assert.equal(await projectMode.inputValue(), "repository");
      assert.equal(await query.inputValue(), issue.title);
      assert.equal(await projectLookup.isChecked(), false);
      assert.equal(await explicitApproval.isChecked(), false);
      assert.equal(await explicitApproval.isVisible(), false);
      assert.equal(await sourcePreview.locator("pre").count(), 0);
      assert.equal(await sendProject.isEnabled(), false);
      const editedIssueTask = issueTask + "\n\nReview the selected setting first.";
      await task.fill(editedIssueTask);
      assert.equal(await task.inputValue(), editedIssueTask);
      assert.equal(await sendProject.isEnabled(), false);
      assert.deepEqual(projectPosts, [{ action: "github-issue", data: { number: issue.number } }]);
      assert.deepEqual(issueReads, [issue.number]);
      assert.deepEqual(githubFixture.writes, previousGitHubWrites);
      assert.equal(projectFaux.state.callCount, providerCalls);
      assert.equal(await Bun.file(file).text(), branchAfter);
    } finally {
      page.off("request", recordIssuePosts);
    }
  }

  const lookupIdentity = { session: "browser-source-lookups", requestId: "browser-lookup" };
  projectFaux.setResponses([
    fauxAssistantMessage([
      fauxToolCall(approvedSourceToolName, { path: "browser.ts", startLine: 1, endLine: 1 }, { id: "read-approved" }),
      fauxToolCall(approvedSourceToolName, { path: "outside-project.ts", startLine: 1, endLine: 1 }, { id: "read-outside" }),
    ], { stopReason: "toolUse" }),
    fauxAssistantMessage("Reviewed the line returned from the saved preview."),
  ]);
  const lookupPreview = await codingFixture<{ id: string }>(projectPath + "/preview", projectSource);
  await codingFixture(projectPath + "/run", { ...projectSource, ...lookupIdentity, previewId: lookupPreview.id,
    approved: true, approvedSourceLookup: true, prompt: "Check the exact line from this preview.",
  });
  const lookupRoute = "#coding/" + project.id + "?" + new URLSearchParams({ session: lookupIdentity.session, request: lookupIdentity.requestId });
  await page.evaluate((hash) => { location.hash = hash; }, lookupRoute);
  await page.getByText("Reviewed the line returned from the saved preview.", { exact: true }).waitFor();
  const lookups = page.locator("[data-source-lookup-receipt]");
  await lookups.getByText("Approved source lookups", { exact: true }).click();
  await lookups.getByText("browser.ts:1", { exact: true }).waitFor();
  await lookups.getByText("1 served · 1 refused · 0 incomplete", { exact: true }).waitFor();
  assert.ok(!(await lookups.textContent())?.includes("outside-project.ts"));

  {
    const listRoute = "**" + projectPath + "/runs";
    const inspectRoute = "**" + projectPath + "/inspect";
    const activity = page.locator(".coding-activity");
    const callsBeforeFinder = projectFaux.state.callCount;
    const missingID = "unknown-saved-request";
    const expiredID = "expired-saved-request";
    const inspectedMissing: string[] = [];
    let anotherRunActive = false;
    await page.route(listRoute, async (route) => {
      const response = await route.fetch();
      const payload = await response.json() as { result: { id: string; session: string; status: string }[] };
      payload.result = payload.result.filter((row) => row.id !== lookupIdentity.requestId || row.session !== lookupIdentity.session);
      if (anotherRunActive && payload.result[0]) payload.result[0].status = "running";
      await route.fulfill({ response, json: payload });
    });
    await page.route(inspectRoute, async (route) => {
      const request = route.request().postDataJSON() as typeof lookupIdentity;
      if (request.requestId === missingID) inspectedMissing.push(request.requestId);
      if (request.requestId === expiredID) return route.fulfill({ status: 410, json: { error: "Fixture transcript expired." } });
      return route.continue();
    });
    try {
      await page.evaluate((hash) => { location.hash = hash; }, "#coding/" + project.id);
      const finder = activity.locator("[data-find-saved-run]");
      await finder.getByText("Find saved request", { exact: true }).click();
      await finder.getByLabel("Session name", { exact: true }).fill(lookupIdentity.session);
      const requestID = finder.getByLabel("Request ID", { exact: true });
      await requestID.fill(lookupIdentity.requestId);
      await requestID.press("Enter");
      await activity.getByText("Reviewed the line returned from the saved preview.", { exact: true }).waitFor();
      const selected = activity.getByRole("heading", { name: lookupIdentity.requestId, exact: true });
      assert.equal(await selected.evaluate((heading) => heading === document.activeElement), true);
      assert.equal(await activity.locator("[data-runs]").getByRole("button", { name: new RegExp(lookupIdentity.requestId) }).count(), 0);

      anotherRunActive = true;
      await requestID.fill(missingID);
      await finder.getByRole("button", { name: "Open saved request", exact: true }).click();
      await activity.getByText("No saved request has that session and request ID.", { exact: true }).waitFor();
      assert.equal(await selected.count(), 0);
      await page.waitForResponse((response) => new URL(response.url()).pathname === "/api/coding" + projectPath + "/runs");
      assert.deepEqual(inspectedMissing, [missingID]);

      anotherRunActive = false;
      await requestID.fill(expiredID);
      await requestID.press("Enter");
      await activity.getByText("This saved request expired under the project’s retention policy.", { exact: true }).waitFor();
      assert.equal(projectFaux.state.callCount, callsBeforeFinder);
    } finally {
      await page.unroute(listRoute);
      await page.unroute(inspectRoute);
    }
  }

  {
    const endpoint = "**" + retrievalBenchmarkPath;
    const benchmark = page.locator(".coding-retrieval-benchmark");
    const summary = benchmark.getByText("Source retrieval benchmark", { exact: true });
    const study = benchmark.getByRole("combobox", { name: "Benchmark study", exact: true });
    const repetitions = benchmark.getByLabel("Repetitions", { exact: true });
    const budget = benchmark.getByLabel("Token budget", { exact: true });
    const run = benchmark.getByRole("button", { name: "Run retrieval benchmark", exact: true });
    const cancel = benchmark.getByRole("button", { name: "Cancel benchmark", exact: true });
    const progress = benchmark.getByRole("progressbar", { name: "Benchmark progress", exact: true });
    const copy = benchmark.getByRole("button", { name: "Copy benchmark report", exact: true });
    const revision = "b85f32275b443bf6b647572a9209f1e078b5b4dd";
    const settings = { study: "subsystem", repetitions: 2, tokenBudget: 6400 };
    const start = { action: "start", ...settings };
    const firstId = "0fd85f55-0314-4c9e-96dd-6245104c327b";
    const staleId = "754f666a-2a64-4774-89d3-2d5ee09d9bca";
    const cancelId = "5332ca67-0e49-4328-baf2-74c80699d80f";
    const commonMetrics = { samples: 12, firstPreviewMs: 20, p50PreviewMs: 12.4, p95PreviewMs: 28.6,
      relevantFiles: 30, exactEvidence: 30, expectedEvidence: 30, fileRecall: 1, evidenceRecall: 1, completeTasks: 12,
      meanContextBytes: 4500, meanEstimatedExcerptTokens: 2250, cappedPreviews: 0 };
    const report = { repository: "https://github.com/vitejs/vite.git", tag: "v7.0.0", revision,
      evaluationSeries: "vite-b85f322-subsystem-6400", trackedPaths: 2380, repetitions: settings.repetitions, tokenBudget: settings.tokenBudget,
      scope: "subsystem directories", accounting: "Fixture repository previews with pinned evidence. No model or human acceptance measurements.",
      strategies: {
        explicit: { ...commonMetrics, meanEstimatedExcerptTokens: null },
        lexical: { ...commonMetrics, fileRecall: 0.8, evidenceRecall: 0.5, relevantFiles: 24, exactEvidence: 15, completeTasks: 4 },
        indexed: { ...commonMetrics, evidenceRecall: 0.9, exactEvidence: 27, completeTasks: 10 },
      }, tasks: [],
    };
    const modelCalls = projectFaux.state.callCount;
    const requests: unknown[] = [];
    const projectPosts: string[] = [];
    assert.deepEqual(retrievalPosts, []);
    const recordRetrievalPost = (request: BrowserRequest) => {
      const path = new URL(request.url()).pathname;
      if (request.method() === "POST" && path.startsWith("/api/coding" + projectPath + "/")) projectPosts.push(path);
    };
    const state = (status: string, id: string, completed: number) => ({ status, id, ...settings, completed, total: 36, revision,
      ...(status === "completed" ? { report } : {}) });
    let current = { status: "idle" } as { status: string } | ReturnType<typeof state>;
    let firstCompleted = false;
    let cancelled = false;
    let starts = 0;
    page.on("request", recordRetrievalPost);
    await page.route(endpoint, async (route) => {
      const request = route.request();
      assert.equal(request.headers()["x-okb-token"], server.token);
      if (request.method() === "GET") {
        if (current.status === "running" && starts === 1)
          current = firstCompleted ? state("completed", firstId, 36) : state("running", firstId, 6);
        if (current.status === "cancelling" && cancelled) current = state("cancelled", cancelId, 12);
        return route.fulfill({ json: { result: current } });
      }
      assert.equal(request.method(), "POST");
      const body = request.postDataJSON() as { action: string; id?: string };
      requests.push(body);
      if (body.action === "start") {
        assert.deepEqual(body, start);
        current = ++starts === 1 ? state("running", firstId, 0) : state("running", staleId, 3);
      } else if (body.action === "cancel" && body.id === staleId) {
        current = state("running", cancelId, 12);
        return route.fulfill({ status: 409, json: { error: "The running benchmark changed. Refresh before cancelling." } });
      } else {
        assert.deepEqual(body, { action: "cancel", id: cancelId });
        current = state("cancelling", cancelId, 12);
      }
      return route.fulfill({ json: { result: current } });
    });
    try {
      const idle = page.waitForResponse((response) => new URL(response.url()).pathname === retrievalBenchmarkPath &&
        response.request().method() === "GET");
      await summary.click();
      assert.equal((await idle).ok(), true);
      await run.waitFor();
      assert.deepEqual(requests, []);
      assert.equal(await copy.isVisible(), false);
      await study.selectOption("subsystem");
      assert.equal(await budget.inputValue(), "12288");
      await repetitions.fill(String(settings.repetitions));
      await budget.fill(String(settings.tokenBudget));
      assert.deepEqual(requests, []);
      await run.click();
      await benchmark.getByText("Running retrieval benchmark…", { exact: true }).waitFor();
      await benchmark.getByText("6 of 36 previews", { exact: true }).waitFor();
      assert.equal(await progress.getAttribute("value"), "6");
      assert.equal(await progress.getAttribute("max"), "36");
      assert.equal(await run.isEnabled(), false);
      firstCompleted = true;
      await benchmark.getByText("Benchmark completed.", { exact: true }).waitFor();
      await benchmark.getByText("36 of 36 previews", { exact: true }).waitFor();
      for (const label of ["Explicit files", "Lexical", "Indexed profile"]) await benchmark.getByRole("heading", { name: label, exact: true }).waitFor();
      await benchmark.getByText("Evidence recall 90%", { exact: true }).waitFor();
      await benchmark.getByText("Evidence recall 50%", { exact: true }).waitFor();
      await copy.click();
      await benchmark.getByText("Benchmark report copied.", { exact: true }).waitFor();
      assert.deepEqual(JSON.parse(await page.evaluate(() => navigator.clipboard.readText())), report);
      await verifyClipboardFallback(page, "Copy benchmark report", "Clipboard unavailable. Copy the selected benchmark report JSON.",
        "Benchmark report JSON", JSON.stringify(report, null, 2));

      await run.click();
      await benchmark.getByText("3 of 36 previews", { exact: true }).waitFor();
      assert.equal(await copy.isVisible(), false);
      await cancel.click();
      await benchmark.getByText("12 of 36 previews", { exact: true }).waitFor();
      assert.deepEqual(requests, [start, start, { action: "cancel", id: staleId }]);
      await cancel.click();
      await benchmark.getByText("Cancelling retrieval benchmark…", { exact: true }).waitFor();
      cancelled = true;
      await benchmark.getByText("Benchmark cancelled.", { exact: true }).waitFor();
      assert.equal(await copy.isVisible(), false);
      assert.deepEqual(requests, [start, start, { action: "cancel", id: staleId }, { action: "cancel", id: cancelId }]);
      assert.deepEqual(projectPosts, Array(4).fill(retrievalBenchmarkPath));
      assert.equal(projectFaux.state.callCount, modelCalls);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), page.viewportSize()?.width);
      await summary.click();
    } finally {
      page.off("request", recordRetrievalPost);
      await page.unroute(endpoint);
    }
  }

  // A facilitated usability session, by keyboard: start, mark a task, save two
  // notes, search, open the second result, end the task as found, and export.
  {
    const mapped = await buildMonorepo(join(root, "browser-atlas"), 120);
    const mapProject = await codingFixture<{ id: string }>("/projects", {
      title: "Repository map fixture", workspace: mapped.workspace, scopes: ["packages"], provider: "openai", model: "browser-project-fixture",
    });
    await page.evaluate((id) => { location.hash = "#coding/" + id; }, mapProject.id);
    await page.getByText("Project settings", { exact: true }).click();
    const mapSettings = page.locator("[data-repository-map]");
    await mapSettings.getByText("Repository map", { exact: true }).click();
    await mapSettings.getByRole("button", { name: "Import repository map", exact: true }).click();
    await mapSettings.getByText(/files · .*units · .*packages/).waitFor();
    await page.getByText("Project settings", { exact: true }).click();
    const composer = page.locator(".coding-composer");
    await openContext(page);
    const source = composer.getByRole("combobox", { name: "Source", exact: true });
    const approval = composer.locator("[data-approve] input");
    const send = composer.getByRole("button", { name: "Send request", exact: true });
    const history = page.locator(".coding-activity");
    const preview = composer.locator("[data-preview-content]");
    await source.selectOption("atlas");
    await composer.getByLabel("Task", { exact: true }).fill("Explain refreshSession and its test.");
    await composer.getByRole("button", { name: "Preview source", exact: true }).click();
    await preview.getByText("Map sent with the excerpts", { exact: true }).waitFor();
    assert.equal(await send.isEnabled(), false);
    projectFaux.setResponses([fauxAssistantMessage("Reviewed packages/auth/src/session.ts:6.")]);
    await approval.check();
    await send.click();
    await history.getByText("Reviewed packages/auth/src/session.ts:6.", { exact: true }).waitFor();
    await history.getByRole("button", { name: "View saved request source", exact: true }).click();
    await history.getByText("Saved repository map", { exact: true }).waitFor();

    await openContext(page);
    await source.selectOption("orchestrated");
    await composer.getByLabel("Task", { exact: true }).fill("Trace refreshSession, endSession and signToken, and computeTax with publishInvoice and InvoiceSchema.");
    await composer.getByLabel("Workers", { exact: true }).selectOption("2");
    await composer.getByLabel("Map token budget", { exact: true }).fill("900");
    const planResponse = page.waitForResponse((response) => new URL(response.url()).pathname === `/api/coding/projects/${mapProject.id}/preview`);
    await composer.getByRole("button", { name: "Preview plan", exact: true }).click();
    const { result: plan } = await (await planResponse).json();
    await preview.getByRole("heading", { name: "packages/auth", exact: true }).waitFor();
    const calls = projectFaux.state.callCount;
    await preview.getByRole("button", { name: "Copy source manifest", exact: true }).click();
    await composer.getByText("Source manifest copied.", { exact: true }).waitFor();
    const copied = JSON.parse(await page.evaluate(() => navigator.clipboard.readText())) as CodingSourceManifest;
    assert.equal(copied.source, "orchestrated");
    assert.equal(copied.id, plan.id);
    assert.equal(JSON.stringify(copied).includes("AUTH_REFRESH"), false);
    assert.equal(projectFaux.state.callCount, calls);
    projectFaux.setResponses([
      fauxAssistantMessage("Worker report one."), fauxAssistantMessage("Worker report two."), fauxAssistantMessage("Reviewed the combined plan."),
    ]);
    await approval.check();
    await send.click();
    await history.getByText("Reviewed the combined plan.", { exact: true }).waitFor();
    await history.getByText(/Combining call · openai\/browser-project-fixture/).waitFor();
    await history.getByRole("button", { name: "View saved request source", exact: true }).click();
    await history.getByText("Saved repository facts", { exact: true }).first().waitFor();
  }

  {
    await page.setViewportSize({ width: 375, height: 700 });
    // Everything above was ordinary use, which must not have created the store.
    assert.equal(existsSync(dirname(usabilityStorePath())), false);
    const marker = "zqxsmokeword";
    const pressOn = async (target: Locator, key = "Enter") => {
      await target.focus();
      await page.keyboard.press(key);
    };
    const focused = () => page.evaluate(() => {
      const element = document.activeElement;
      return element?.getAttribute("name") ?? element?.textContent ?? "";
    });
    await page.evaluate(() => { location.hash = "#settings/usability"; });
    const card = page.locator("#usability-session");
    await card.getByText("Not recording.", { exact: true }).waitFor();
    // Each view names the tab, and on a phone the row of links scrolls to keep the current one in sight.
    assert.equal(await page.title(), "Settings · okbrain");
    await page.getByRole("button", { name: "Open navigation", exact: true }).click();
    await nav.waitFor();
    const current = await nav.getByRole("link", { name: "Settings", exact: true }).boundingBox();
    assert.ok(current && current.x >= 0 && current.x + current.width <= 375);
    assert.equal(await nav.getByRole("link", { name: "Settings", exact: true }).getAttribute("aria-current"), "page");
    await page.keyboard.press("Escape");
    assert.equal(await card.getByRole("button", { name: "Stop session", exact: true }).isVisible(), false);
    assert.equal(await card.getByRole("button", { name: "Export JSON", exact: true }).isVisible(), false);
    assert.match(await card.innerText(), /Never recorded\. Note text, titles, IDs, paths, or tags\. Search and question text\. Answers\. Error messages\./);
    const indicator = nav.getByRole("link", { name: "Recording usability session", exact: true });
    assert.equal(await indicator.count(), 0);

    await pressOn(card.getByRole("button", { name: "Start session", exact: true }));
    await card.getByText("Recording started.", { exact: true }).waitFor();
    assert.equal(await focused(), "label");
    await page.keyboard.type("T3");
    await page.keyboard.press("Enter");
    await card.getByText("Task T3 started.", { exact: true }).waitFor();
    assert.match(await focused(), /^Recording since .+\. 1 event so far\.$/);
    await card.getByText("Task T3 is open.", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Open navigation", exact: true }).click();
    await indicator.waitFor();
    await page.keyboard.press("Escape");

    await page.evaluate(() => { location.hash = "#home"; });
    for (const note of ["first", "second"]) {
      const quick = page.getByRole("textbox", { name: "Quick note" });
      await quick.focus();
      await page.keyboard.type(`Usability ${marker} ${note} note`);
      await page.keyboard.press("Tab");
      await page.keyboard.press("Enter");
      await page.getByRole("link", { name: "Open saved note" }).waitFor();
      await page.waitForFunction(() => (document.getElementById("h-cap-text") as HTMLTextAreaElement).value === "");
    }
    await page.getByRole("button", { name: "Open navigation", exact: true }).click();
    await indicator.waitFor();
    await page.keyboard.press("Escape");
    await page.evaluate(() => { location.hash = "#search"; });
    await page.getByRole("searchbox", { name: "Search notes" }).focus();
    await page.keyboard.type(marker);
    await page.keyboard.press("Enter");
    const hits = page.locator("#sout .card");
    await hits.nth(1).waitFor();
    assert.equal(await hits.count(), 2);
    await pressOn(hits.nth(1).locator(".title a"));
    await page.locator(".concept-head h2").getByText(new RegExp(`^Usability ${marker} (first|second) note$`)).waitFor();
    assert.match(await page.title(), new RegExp(`^Usability ${marker} (first|second) note · okbrain$`));

    // The footer link leads back to the controls from any view.
    await page.getByRole("button", { name: "Open navigation", exact: true }).click();
    await pressOn(indicator);
    await page.waitForFunction(() => document.activeElement?.id === "usability-title");
    await card.getByText("Task T3 is open.", { exact: true }).waitFor();
    await pressOn(card.getByRole("button", { name: "End as found", exact: true }));
    await card.getByText("Task T3 ended as found.", { exact: true }).waitFor();
    assert.equal(await focused(), "label");
    const saving = page.waitForEvent("download");
    await pressOn(card.getByRole("button", { name: "Export JSON", exact: true }));
    const download = await saving;
    assert.equal(download.suggestedFilename(), "okbrain-usability.json");
    const saved = join(root, "okbrain-usability.json");
    await download.saveAs(saved);
    const text = await Bun.file(saved).text();
    const exported = JSON.parse(text) as UsabilityExport;
    assert.equal(exported.schema, "okbrain-usability/1");
    assert.equal(exported.sessions.length, 1);
    const [session] = exported.sessions;
    const kinds = session!.events.map(({ kind, via, rank, label, outcome }) =>
      [kind, via, rank, label, outcome].filter((part) => part !== undefined).join(" "));
    // Home lists recent notes on arrival and again after each capture.
    assert.deepEqual(kinds.filter((kind) => !kind.startsWith("browse")), [
      "task_start T3", "save capture", "save capture", "search", "open search 2", "task_end T3 found",
    ]);
    assert.ok(session!.events.every((event) => event.surface === "gui"));
    assert.equal(session!.events.find((event) => event.kind === "search")!.count, 2);
    assert.equal(session!.summary.timeToFirstSaveMs, session!.events.find((event) => event.kind === "save")!.offsetMs);
    assert.equal(session!.summary.firstSaveKind, "capture");
    assert.deepEqual(session!.summary.tasks.map(({ label, outcome, searches, opens, firstOpenRank, firstOpenVia }) =>
      ({ label, outcome, searches, opens, firstOpenRank, firstOpenVia })),
    [{ label: "T3", outcome: "found", searches: 1, opens: 1, firstOpenRank: 2, firstOpenVia: "search" }]);
    assert.deepEqual(session!.summary.refind, { tasks: 1, found: 1, notFound: 0, abandoned: 0, successRate: 1,
      medianFoundMs: session!.summary.tasks[0]!.durationMs });
    for (const content of [marker, "Usability", "inbox/", bundle, root]) assert.equal(text.includes(content), false);
    await card.getByText(/^Saving okbrain-usability\.json with 1 session and \d+ events\.$/).waitFor();

    await pressOn(card.getByRole("button", { name: "Stop session", exact: true }));
    await card.getByText("Recording stopped. Export the session before you clear it.", { exact: true }).waitFor();
    assert.equal(await focused(), "Export JSON");
    assert.equal(await indicator.count(), 0);
    page.once("dialog", (dialog) => dialog.accept());
    await pressOn(card.getByRole("button", { name: "Clear sessions", exact: true }));
    await card.getByText("Stored sessions cleared.", { exact: true }).waitFor();
    assert.equal(await focused(), "Start session");
    await card.getByText("Not recording.", { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375);
  }

  await page.evaluate(() => { location.hash = "#concept/%ZZ"; });
  await page.getByRole("textbox", { name: "Quick note" }).waitFor();
  assert.deepEqual(outbound, []);
  // Phase 2 shell, palette, shortcuts, Settings connections, and #setup regression checks
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => { location.hash = "#home"; });
  await page.locator("#view #h-cap-text").waitFor();
  const modKey = process.platform === "darwin" ? "Meta" : "Control";

  // Regression: palette loads detailed notes (never #concept/undefined) and agent sessions with workspace (no 400s)
  const paletteSessionWorkspaces: string[] = [];
  const paletteBadSessions: number[] = [];
  await page.route("**/api/coding/agent/sessions*", async (route) => {
    const reqUrl = new URL(route.request().url());
    const ws = reqUrl.searchParams.get("workspace") ?? "";
    const callIndex = paletteSessionWorkspaces.push(ws);
    const real = await route.fetch();
    if (real.status() >= 400) paletteBadSessions.push(real.status());
    const body = await real.json();
    if (callIndex === 1 && body?.result && Array.isArray(body.result.sessions)) {
      body.result.sessions.push({
        session: "fix-date-1a2b", title: "Fix the flaky date test", branch: "okb/fix-date-1a2b",
        status: "ready-for-review", created: "2026-12-04T10:00:00Z", archived: null,
      });
    }
    return route.fulfill({ response: real, json: body });
  });
  try {
    await page.keyboard.press(modKey + "+k");
    const paletteInput = page.getByRole("combobox", { name: "Command palette", exact: true });
    await paletteInput.waitFor();
    assert.equal(await page.locator("dialog[open]").count(), 0);
    await paletteInput.fill("Violet field notes");
    const noteOpt = page.locator("#shell-palette-list [role=option]", { hasText: "Violet field notes" }).first();
    await noteOpt.waitFor();
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => location.hash.startsWith("#concept/") && !location.hash.includes("undefined"));
    await page.locator(".concept-head h2", { hasText: "Violet field notes" }).waitFor();
    await page.keyboard.press(modKey + "+k");
    await paletteInput.waitFor();
    await paletteInput.fill("flaky date");
    await page.locator("#shell-palette-list [role=option]", { hasText: "Fix the flaky date test" }).first().waitFor();
    assert.ok(paletteSessionWorkspaces.length > 0 && paletteSessionWorkspaces.every((ws) => ws.startsWith("/") || /^[a-z]:/i.test(ws)));
    assert.deepEqual(paletteBadSessions, []);
    await paletteInput.fill("Run setup");
    await page.keyboard.press("Enter");
  } finally {
    await page.unroute("**/api/coding/agent/sessions*");
  }

  // Regression: Setup step 1 creates a new brain folder and switches the active brain to it
  await page.getByRole("heading", { name: "Where should your notes live?", exact: true }).waitFor();
  const setupBrainDir = join(root, "setup-chosen-brain");
  await page.getByRole("button", { name: "Change…", exact: true }).click();
  await page.locator("#setup-brain-path-input").fill(setupBrainDir);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("heading", { name: "How should okbrain reach an AI model?", exact: true }).waitFor();
  assert.equal(await page.locator("#brain").inputValue(), "setup-chosen-brain");

  // Regression: Setup step 2 polls /api/plan/sign-in via result.state (pending -> done, plus failed)
  let signInPolls = 0;
  let signInConnected = false;
  await page.route("**/api/plan/connect", (route) => route.fulfill({ json: { result: { id: "plan-poll-1", url: "" } } }));
  await page.route("**/api/plan/sign-in", (route) => {
    signInPolls += 1;
    if (signInPolls === 1) return route.fulfill({ json: { result: { state: "pending" } } });
    signInConnected = true;
    return route.fulfill({ json: { result: { state: "done", status: { connected: true, account: "default", email: "setup@example.com", accounts: ["default"], sharing: true } } } });
  });
  await page.route("**/api/setup", async (route) => {
    if (route.request().method() !== "GET" || !signInConnected) return route.continue();
    const res = await route.fetch();
    const data = await res.json();
    data.result.ai.planConnected = true;
    data.result.ai.planAccount = "setup@example.com";
    return route.fulfill({ response: res, json: data });
  });
  try {
    await page.locator("#setup-plan-connect").click();
    await page.locator("#setup-plan-status").getByText("Connected to your ChatGPT plan.", { exact: true }).waitFor();
    assert.ok(signInPolls >= 2);
  } finally {
    await page.unroute("**/api/plan/connect");
    await page.unroute("**/api/plan/sign-in");
    await page.unroute("**/api/setup");
  }

  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.getByRole("heading", { name: "Where should your notes live?", exact: true }).waitFor();
  await page.getByRole("button", { name: "Skip", exact: true }).click();
  await page.getByRole("button", { name: "Skip", exact: true }).click();
  await page.getByRole("button", { name: "Skip", exact: true }).click();
  await page.getByRole("button", { name: "Skip", exact: true }).click();
  await page.getByRole("heading", { name: "You’re ready", exact: true }).waitFor();
  await page.getByRole("button", { name: "Save a note", exact: true }).click();
  await page.getByRole("textbox", { name: "Quick note" }).fill("Saved into setup chosen brain");
  await page.getByRole("button", { name: "Capture", exact: true }).click();
  await page.getByRole("link", { name: "Open saved note" }).waitFor();
  assert.ok(existsSync(join(setupBrainDir, "inbox")));

  await page.evaluate(() => { location.hash = "#settings/overview"; });
  await page.getByRole("link", { name: "Run setup again", exact: true }).waitFor();
  await page.evaluate(() => { location.hash = "#settings/connections"; });
  await page.locator("#user-github-token").getByRole("heading", { name: "GitHub token", exact: true }).waitFor();
  await page.keyboard.press(modKey + "+/");
  await page.getByRole("heading", { name: "Keyboard shortcuts", exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await page.locator("#right-pane[hidden]").waitFor({ state: "attached" });

    assert.deepEqual(errors, []);
  console.log("375px browser smoke passed with keyboard navigation and outbound requests blocked.");
} finally {
  finishAnswer.resolve();
  finishStandalone.resolve();
  finishProject.resolve();
  await chatFixture.stop(true);
  await browser?.close();
  await server.stop();
  const namespace = postgresFixture ? readCacheSettings(bundle)?.namespace : null;
  if (postgresFixture && namespace) {
    const client = createCacheClient(postgresFixture);
    try { await client`DROP SCHEMA IF EXISTS ${client(namespace)} CASCADE`; }
    finally { await closeCacheClient(client); }
  }
  await rm(root, { recursive: true, force: true });
}
