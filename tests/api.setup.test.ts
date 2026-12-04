// Setup (#setup): the owner-only readiness report, saved progress, the step 1
// brain choice, the folder list a browser uses, the step 2 key check, and the
// per-user GitHub token. No request leaves this computer: GitHub and the
// providers are fakes.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, realpathSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApiServer, type ApiServer } from "../src/api.ts";
import { loadConfig, saveConfig, type OkbConfig } from "../src/core/config.ts";
import { removeGitHubAccount } from "../src/core/github-account.ts";

const TOKEN = "setup-test-token-0123456789";
const PAT = "github_pat_setup_fixture_0123456789abcdef";

let root: string;
let home: string;
let served: string;
let original: OkbConfig;
let api: ApiServer;
const githubRequests: { path: string; auth: string | null }[] = [];
let githubStatus = 200;

const githubFetch = async (url: URL, options: RequestInit) => {
  const auth = new Headers(options.headers).get("authorization");
  githubRequests.push({ path: url.pathname + url.search, auth });
  if (githubStatus !== 200) return new Response("{}", { status: githubStatus });
  if (url.pathname === "/user") return Response.json({ login: "setup-user" });
  if (url.pathname === "/user/repos") return Response.json([
    { full_name: "setup-user/web-app", private: true, default_branch: "main", pushed_at: "2026-12-03T10:00:00Z" },
    { full_name: "setup-user/../escape", default_branch: "main" },
    { full_name: "setup-user/api", private: false, default_branch: "trunk" },
  ]);
  if (url.pathname === "/repos/setup-user/web-app/branches") return Response.json([{ name: "main" }, { name: "feature/x" }, { name: "-bad" }]);
  return new Response("{}", { status: 404 });
};

const providerRequests: string[] = [];
const setupFetch = (async (input: string | URL | Request) => {
  const url = String(input instanceof Request ? input.url : input);
  providerRequests.push(url);
  if (url.startsWith("http://127.0.0.1:11434/")) return Response.json({ data: [{ id: "llama3.2" }, { id: 7 }] });
  if (url.startsWith("https://api.openai.com/v1/models/")) {
    const model = decodeURIComponent(url.slice("https://api.openai.com/v1/models/".length));
    return Response.json({ object: "model", id: model });
  }
  if (url.startsWith("https://api.anthropic.com/")) return new Response("{}", { status: 401 });
  throw new TypeError("connection refused");
}) as typeof fetch;

const call = (path: string, init: RequestInit & { brain?: string } = {}, token: string | null = TOKEN) =>
  fetch(api.url + path, {
    ...init,
    headers: {
      ...(token === null ? {} : { "x-okb-token": token }),
      ...(init.brain ? { "x-okb-brain": init.brain } : {}),
      ...(init.body ? { "content-type": "application/json" } : {}),
      ...init.headers,
    },
  });
const post = (path: string, body: unknown, init: RequestInit & { brain?: string } = {}) =>
  call(path, { ...init, method: "POST", body: JSON.stringify(body) });
const result = async <T = Record<string, unknown>>(response: Response): Promise<T> => {
  const text = await response.text();
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${text}`);
  return JSON.parse(text).result as T;
};

beforeAll(async () => {
  original = loadConfig();
  root = realpathSync(await mkdtemp(join(tmpdir(), "okb-setup-")));
  home = join(root, "home");
  served = join(root, "served");
  await mkdir(home);
  await mkdir(served);
  await mkdir(join(served, ".okb"));
  api = createApiServer({ bundle: served, port: 0, token: TOKEN, setup: { home, fetch: setupFetch, github: githubFetch },
    coding: { stateDir: join(root, "coding") } });
});

afterAll(async () => {
  await api.stop();
  removeGitHubAccount();
  saveConfig(original);
  await rm(root, { recursive: true, force: true });
});

describe("setup routes", () => {
  test("are owner-only and come from the local app", async () => {
    expect((await call("api/setup", {}, null)).status).toBe(401);
    expect((await call("api/setup", { headers: { authorization: `Bearer ${TOKEN}` } }, null)).status).toBe(401);
    expect((await call("api/setup", { headers: { origin: "https://untrusted.example" } })).status).toBe(403);
    expect((await call("api/setup/folders", {}, null)).status).toBe(401);
    expect((await call("api/github/account", {}, null)).status).toBe(401);
    expect((await call("api/setup", { method: "POST", body: "{}", headers: { "content-type": "text/plain" } })).status).toBe(415);
    expect((await post("api/setup", { action: "unknown" })).status).toBe(400);
    expect((await call("api/setup", { method: "DELETE" })).status).toBe(405);
    expect((await call("api/setup")).headers.get("cache-control")).toBe("no-store");
  });

  test("report readiness for a folder that is not a brain yet", async () => {
    const report = await result<{
      progress: { step: number; finished: boolean }; opensAtStart: boolean; desktop: boolean;
      brain: { path: string; brain: boolean; empty: boolean; readonly: boolean; isDefault: boolean; suggested: { path: string; exists: boolean; served: boolean } };
      ai: { keys: { provider: string; saved: boolean }[]; plan: unknown; chat: unknown };
      github: { saved: boolean; login: string | null };
      projects: { count: number | null; defaults: { provider: string; model: string } | null };
    }>(await call("api/setup"));
    expect(report.progress).toEqual({ step: 1, finished: false });
    expect(report.opensAtStart).toBe(true);
    expect(report.desktop).toBe(false);
    // A hidden cache folder does not make a folder a brain.
    expect(report.brain).toMatchObject({ path: served, brain: false, empty: true, readonly: false, isDefault: false });
    expect(report.brain.suggested).toMatchObject({ path: join(home, "okbrain"), exists: false, served: false });
    expect(report.ai.keys.some((row) => row.provider === "openai")).toBe(true);
    expect(report.github).toEqual({ saved: false, login: null });
    expect(report.projects.count).toBe(0);
    expect(report.projects.defaults).toMatchObject({ provider: expect.any(String), model: expect.any(String) });
  });

  test("save progress, and finishing stops setup opening at start", async () => {
    expect((await post("api/setup", { action: "progress", step: 9 })).status).toBe(400);
    expect((await post("api/setup", { action: "progress", step: 2.5 })).status).toBe(400);
    expect((await post("api/setup", { action: "progress", finished: "yes" })).status).toBe(400);
    expect(await result(await post("api/setup", { action: "progress", step: 3 }))).toEqual({ step: 3, finished: false });
    expect(loadConfig().setup).toEqual({ step: 3, finished: false });
    expect((await result<{ opensAtStart: boolean }>(await call("api/setup"))).opensAtStart).toBe(true);
    expect(await result(await post("api/setup", { action: "progress", finished: true }))).toEqual({ step: 3, finished: true });
    expect((await result<{ opensAtStart: boolean }>(await call("api/setup"))).opensAtStart).toBe(false);
    saveConfig({ ...loadConfig(), setup: { step: 1, finished: false } });
  });

  test("create a brain in ~/okbrain and reach it through a named mount", async () => {
    const created = await result(await post("api/setup", { action: "brain", choice: "create" }));
    const path = join(home, "okbrain");
    expect(created).toEqual({ bundle: path, brain: "okbrain", created: true });
    expect(await readFile(join(path, "index.md"), "utf8")).toContain("okf_version");
    expect(loadConfig().defaultBundle).toBe(path);
    expect(loadConfig().brains?.okbrain).toMatchObject({ path, readonly: false });
    // Choosing it again reuses the brain and its mount.
    expect(await result(await post("api/setup", { action: "brain", choice: "create" }))).toEqual({ bundle: path, brain: "okbrain", created: false });
    const report = await result<{ brain: { suggested: { exists: boolean; brain: boolean } } }>(await call("api/setup"));
    expect(report.brain.suggested).toMatchObject({ exists: true, brain: true });
    // The mounted brain counts as a brain, so setup would not open by itself there.
    expect((await result<{ brain: { brain: boolean; name: string } }>(await call("api/setup", { brain: "okbrain" }))).brain)
      .toMatchObject({ brain: true, name: "okbrain" });
  });

  test("refuse to create a brain in a folder that already has files, and open it instead", async () => {
    const notes = join(home, "notes");
    await mkdir(notes);
    await writeFile(join(notes, "draft.md"), "# Draft\n");
    const refused = await post("api/setup", { action: "brain", choice: "create", path: notes });
    expect(refused.status).toBe(409);
    expect(existsSync(join(notes, "index.md"))).toBe(false);
    expect((await post("api/setup", { action: "brain", choice: "open", path: join(home, "missing") })).status).toBe(404);
    expect((await post("api/setup", { action: "brain", choice: "open", path: "relative/notes" })).status).toBe(400);
    const opened = await result(await post("api/setup", { action: "brain", choice: "open", path: notes }));
    expect(opened).toEqual({ bundle: notes, brain: "notes", created: false });
    expect(existsSync(join(notes, "index.md"))).toBe(false);
    expect(loadConfig().defaultBundle).toBe(notes);
  });

  test("keep the served folder, writing its index only when it is empty", async () => {
    const kept = await result(await post("api/setup", { action: "brain", choice: "keep" }));
    expect(kept).toEqual({ bundle: served, brain: null, created: true });
    expect(existsSync(join(served, "index.md"))).toBe(true);
    expect(loadConfig().defaultBundle).toBe(served);
    const report = await result<{ brain: { brain: boolean; isDefault: boolean }; opensAtStart: boolean }>(await call("api/setup"));
    expect(report.brain).toMatchObject({ brain: true, isDefault: true });
    expect(report.opensAtStart).toBe(false);
  });

  test("refuse changes from a read-only brain", async () => {
    saveConfig({ ...loadConfig(), brains: { ...loadConfig().brains, "setup-readonly": { path: served, readonly: true } } });
    const before = loadConfig().setup;
    expect((await post("api/setup", { action: "progress", step: 4 }, { brain: "setup-readonly" })).status).toBe(403);
    expect((await post("api/github/account", { token: PAT }, { brain: "setup-readonly" })).status).toBe(403);
    expect(loadConfig().setup).toEqual(before);
    const report = await result<{ brain: { readonly: boolean }; opensAtStart: boolean }>(await call("api/setup", { brain: "setup-readonly" }));
    expect(report.brain.readonly).toBe(true);
    expect(report.opensAtStart).toBe(false);
  });

  test("list folders by name for the browser's folder picker", async () => {
    await mkdir(join(home, ".hidden"));
    await mkdir(join(home, "Projects"));
    await writeFile(join(home, "file.txt"), "not a folder");
    const listed = await result<{ path: string; parent: string | null; brain: boolean; folders: { name: string; path: string; brain: boolean }[] }>(
      await call("api/setup/folders"));
    expect(listed.path).toBe(home);
    expect(listed.parent).toBe(root);
    expect(listed.folders.map((folder) => folder.name)).toEqual(["notes", "okbrain", "Projects"]);
    expect(listed.folders.find((folder) => folder.name === "okbrain")).toEqual({ name: "okbrain", path: join(home, "okbrain"), brain: true });
    const inside = await result<{ path: string; brain: boolean }>(await call(`api/setup/folders?path=${encodeURIComponent(join(home, "okbrain"))}`));
    expect(inside).toMatchObject({ path: join(home, "okbrain"), brain: true });
    expect((await call(`api/setup/folders?path=${encodeURIComponent(join(home, "missing"))}`)).status).toBe(404);
    expect((await call("api/setup/folders?path=relative")).status).toBe(400);
    expect((await call(`api/setup/folders?path=${encodeURIComponent(join(home, "file.txt"))}`)).status).toBe(409);
  });

  test("check a pasted key with the provider check, saving nothing", async () => {
    const ready = await result<{ code: string; model: string }>(await post("api/setup", { action: "check-key", provider: "openai", key: "sk-setup-check" }));
    expect(ready.code).toBe("ready");
    expect(providerRequests.at(-1)).toBe(`https://api.openai.com/v1/models/${encodeURIComponent(ready.model)}`);
    const denied = await result<{ code: string }>(await post("api/setup", { action: "check-key", provider: "anthropic", key: "sk-ant-wrong" }));
    expect(denied.code).toBe("denied");
    expect((await post("api/setup", { action: "check-key", provider: "voyage", key: "k" })).status).toBe(400);
    expect((await post("api/setup", { action: "check-key", provider: "openai", key: "" })).status).toBe(400);
    const keys = await result<{ provider: string; saved: boolean }[]>(await call("api/provider-keys"));
    expect(keys.every((row) => !row.saved)).toBe(true);
  });

  test("look for a local model server on 127.0.0.1", async () => {
    providerRequests.length = 0;
    const found = await result<{ provider: string; label: string; models: string[] }[]>(await post("api/setup", { action: "find-local" }));
    expect(found).toEqual([{ provider: "ollama", label: "Ollama", models: ["llama3.2"] }]);
    expect(providerRequests.every((url) => url.startsWith("http://127.0.0.1:"))).toBe(true);
  });
});

describe("per-user GitHub token", () => {
  test("is checked against GitHub, saved locally, and never returned", async () => {
    expect((await post("api/github/account", { token: "ghp_classic_token_0123456789" })).status).toBe(400);
    expect(githubRequests).toEqual([]);
    expect((await call("api/github/repositories")).status).toBe(409);
    githubStatus = 401;
    // GitHub's refusal is an upstream error, so the app never mistakes it for its own token.
    const rejected = await post("api/github/account", { token: PAT });
    expect(rejected.status).toBe(502);
    expect(await rejected.text()).toContain("rejected the access token");
    githubStatus = 200;
    const saved = await post("api/github/account", { token: PAT });
    const text = await saved.text();
    expect(saved.status).toBe(200);
    expect(text).not.toContain(PAT);
    expect(JSON.parse(text).result).toEqual({ saved: true, login: "setup-user", repositories: 2 });
    expect(githubRequests.every((row) => row.auth === `Bearer ${PAT}`)).toBe(true);
    expect(await result(await call("api/github/account"))).toEqual({ saved: true, login: "setup-user" });
    expect((await result<{ github: unknown }>(await call("api/setup"))).github).toEqual({ saved: true, login: "setup-user" });
  });

  test("lists repositories and branches with the saved token", async () => {
    const repositories = await call("api/github/repositories");
    expect(await repositories.clone().text()).not.toContain(PAT);
    expect(await result<unknown[]>(repositories)).toEqual([
      { repository: "setup-user/web-app", private: true, defaultBranch: "main", pushedAt: "2026-12-03T10:00:00Z" },
      { repository: "setup-user/api", private: false, defaultBranch: "trunk" },
    ]);
    expect(await result<string[]>(await call("api/github/branches?repository=setup-user%2Fweb-app"))).toEqual(["main", "feature/x"]);
    expect((await call("api/github/branches?repository=..%2Fescape")).status).toBe(400);
    expect((await call("api/github/branches")).status).toBe(400);
  });

  test("can be removed", async () => {
    expect(await result(await post("api/github/account", { action: "remove" }))).toEqual({ saved: false, login: null });
    expect(await result(await call("api/github/account"))).toEqual({ saved: false, login: null });
    expect((await call("api/github/repositories")).status).toBe(409);
  });
});

describe("setup in the Mac app", () => {
  test("creates the brain folder without a mount, because the app reopens the folder itself", async () => {
    const desktopHome = join(root, "desktop-home");
    const desktopServed = join(root, "desktop-served");
    await mkdir(desktopHome);
    await mkdir(desktopServed);
    const desktop = createApiServer({ bundle: desktopServed, port: 0, token: TOKEN, desktop: true, setup: { home: desktopHome } });
    try {
      const request = (path: string, body?: unknown) => fetch(desktop.url + path, body === undefined ? { headers: { "x-okb-token": TOKEN } } : {
        method: "POST", headers: { "x-okb-token": TOKEN, "content-type": "application/json" }, body: JSON.stringify(body),
      });
      expect((await result<{ desktop: boolean }>(await request("api/setup"))).desktop).toBe(true);
      const mounts = Object.keys(loadConfig().brains ?? {});
      const created = await result(await request("api/setup", { action: "brain", choice: "create" }));
      expect(created).toEqual({ bundle: join(desktopHome, "okbrain"), brain: null, created: true });
      expect(Object.keys(loadConfig().brains ?? {})).toEqual(mounts);
      expect(loadConfig().defaultBundle).toBe(join(desktopHome, "okbrain"));
    } finally {
      await desktop.stop();
    }
  });
});
