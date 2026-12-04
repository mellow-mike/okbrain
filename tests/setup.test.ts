import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createModels, fauxProvider } from "@earendil-works/pi-ai";
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApiServer, type ApiServer } from "../src/api.ts";
import { loadConfig, saveConfig } from "../src/core/config.ts";
import { clipToken } from "../src/core/serve-token.ts";
import type { SetupFetch } from "../src/core/github-token.ts";

const TOKEN = "setup-test-owner-token-1234567890";
const VALID_PAT = "github_pat_11ABCDEFG0123456789_abcdef0123456789ABCD";

describe("Phase 2 setup and per-user GitHub token APIs", () => {
  let root: string;
  let home: string;
  let bundle: string;
  let existingBrain: string;
  let localRepo: string;
  let api: ApiServer;
  let prevXdgConfig: string | undefined;
  let prevXdgData: string | undefined;
  let prevAppData: string | undefined;
  let prevLocalAppData: string | undefined;
  let mockFetchMode: "ok" | "denied" | "rate-limited" | "unreachable" = "ok";

  const stubFetch: SetupFetch = async (input, init) => {
    const url = typeof input === "string" ? new URL(input) : input;
    const headers = new Headers(init?.headers);
    if (mockFetchMode === "unreachable") throw new Error("ECONNREFUSED");
    if (url.origin === "https://api.github.com") {
      expect(headers.get("authorization")).toBe(`Bearer ${VALID_PAT}`);
      if (url.pathname === "/user") {
        if (mockFetchMode === "denied") return new Response("bad credentials", { status: 401 });
        return Response.json({ login: "octocat" });
      }
      if (url.pathname === "/user/repos") {
        return Response.json([
          { full_name: "octocat/web-app", default_branch: "main", pushed_at: "2026-12-04T08:00:00Z", private: true },
          { full_name: "octocat/api", default_branch: "trunk", pushed_at: "2026-12-01T10:00:00Z", private: false },
        ]);
      }
      if (url.pathname === "/repos/octocat/web-app/branches") {
        return Response.json([{ name: "main" }, { name: "release" }]);
      }
      return new Response("not found", { status: 404 });
    }
    if (url.href === "https://api.openai.com/v1/models") {
      if (mockFetchMode === "denied") return new Response("invalid key", { status: 401 });
      if (mockFetchMode === "rate-limited") return new Response("too many requests", { status: 429 });
      return Response.json({ data: [{ id: "gpt-5" }, { id: "gpt-4o-mini" }] });
    }
    if (url.href === "https://api.anthropic.com/v1/models") {
      expect(headers.get("anthropic-version")).toBe("2023-06-01");
      expect(headers.get("x-api-key")).toBe("sk-ant-test-key");
      return Response.json({ data: [{ id: "claude-sonnet-5" }] });
    }
    if (url.href === "https://generativelanguage.googleapis.com/v1beta/models") {
      expect(headers.get("x-goog-api-key")).toBe("gem-test-key");
      return Response.json({ models: [{ name: "models/gemini-2.5-flash" }] });
    }
    if (url.href === "http://127.0.0.1:11434/v1/models") {
      return Response.json({ data: [{ id: "llama3.2" }, { id: "qwen2.5-coder" }] });
    }
    throw new Error("Connection refused");
  };

  const call = (path: string, init: RequestInit = {}, token: string | null = TOKEN) =>
    fetch(api.url + path, {
      ...init,
      headers: {
        ...(token ? { "x-okb-token": token } : {}),
        ...(init.headers as Record<string, string> | undefined),
      },
    });

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "okb-setup-test-"));
    home = join(root, "home");
    bundle = join(root, "served-brain");
    existingBrain = join(home, "existing-brain");
    localRepo = join(home, "code", "demo-repo");
    mkdirSync(home, { recursive: true });
    mkdirSync(bundle, { recursive: true });
    mkdirSync(existingBrain, { recursive: true });
    mkdirSync(join(localRepo, ".git"), { recursive: true });
    mkdirSync(join(home, ".hidden-dir"), { recursive: true });
    writeFileSync(join(existingBrain, "index.md"), "---\nokf_version: 0.2\n---\n# Existing\n", "utf8");
    writeFileSync(join(localRepo, "README.md"), "# Demo repo\n", "utf8");

    prevXdgConfig = process.env.XDG_CONFIG_HOME;
    prevXdgData = process.env.XDG_DATA_HOME;
    prevAppData = process.env.APPDATA;
    prevLocalAppData = process.env.LOCALAPPDATA;
    process.env.XDG_CONFIG_HOME = join(root, "config");
    process.env.XDG_DATA_HOME = join(root, "data");
    process.env.APPDATA = join(root, "config");
    process.env.LOCALAPPDATA = join(root, "data");

    const models = createModels();
    const faux = fauxProvider({ provider: "openai", models: [{ id: "setup-fixture-model" }] });
    models.setProvider(faux.provider);

    api = createApiServer({
      bundle,
      port: 0,
      token: TOKEN,
      coding: { stateDir: join(root, "coding-projects"), models },
      setup: { fetch: stubFetch, home },
    });
  });

  afterAll(async () => {
    await api.stop();
    if (prevXdgConfig === undefined) delete process.env.XDG_CONFIG_HOME; else process.env.XDG_CONFIG_HOME = prevXdgConfig;
    if (prevXdgData === undefined) delete process.env.XDG_DATA_HOME; else process.env.XDG_DATA_HOME = prevXdgData;
    if (prevAppData === undefined) delete process.env.APPDATA; else process.env.APPDATA = prevAppData;
    if (prevLocalAppData === undefined) delete process.env.LOCALAPPDATA; else process.env.LOCALAPPDATA = prevLocalAppData;
    rmSync(root, { recursive: true, force: true });
  });

  test("setup and github-token routes enforce owner-only x-okb-token and same-origin checks", async () => {
    for (const endpoint of ["api/setup", "api/setup/folders", "api/github-token", "api/github-token/repos", "api/github-token/branches?repo=octocat/web-app"]) {
      expect((await call(endpoint, {}, null)).status).toBe(401);
      expect((await call(endpoint, {}, "wrong-token")).status).toBe(401);
      expect((await call(endpoint, { headers: { authorization: `Bearer ${TOKEN}` } }, null)).status).toBe(401);
      expect((await call(endpoint, {}, clipToken(TOKEN))).status).toBe(401);
      expect((await call(endpoint, { headers: { origin: "https://evil.example" } })).status).toBe(403);
    }
    const ok = await call("api/setup");
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("no-store");
  });

  test("GET /api/setup reports initial readiness and resumes unfinished progress", async () => {
    saveConfig({ customKey: { kept: true } });
    const initial = (await (await call("api/setup")).json()) as { result: Record<string, unknown> };
    expect(initial.result).toMatchObject({
      readonly: false,
      status: "not_started",
      step: 1,
      shouldOpen: false,
      defaultBrainPath: join(home, "okbrain"),
      defaultBrainDisplay: "~/okbrain",
      defaultBrainExists: false,
    });

    const prog = await call("api/setup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "progress", status: "in_progress", step: 3 }),
    });
    expect(prog.status).toBe(200);

    const resumed = (await (await call("api/setup")).json()) as { result: Record<string, unknown> };
    expect(resumed.result).toMatchObject({ status: "in_progress", step: 3, shouldOpen: true });
    expect(loadConfig().customKey).toEqual({ kept: true });

    const done = await call("api/setup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "progress", status: "completed", step: 5 }),
    });
    expect(done.status).toBe(200);
    const finished = (await (await call("api/setup")).json()) as { result: Record<string, unknown> };
    expect(finished.result).toMatchObject({ status: "completed", step: 5, shouldOpen: false });
  });

  test("setup step 1 creates ~/okbrain as defaultBundle and opens an existing brain without overwriting it", async () => {
    const createRes = await call("api/setup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "brain", mode: "create", path: "~/okbrain" }),
    });
    expect(createRes.status).toBe(200);
    const created = (await createRes.json()) as { result: { path: string; displayPath: string; created: boolean; defaultBundle: boolean } };
    expect(created.result.created).toBe(true);
    expect(created.result.displayPath).toBe("~/okbrain");
    expect(existsSync(join(home, "okbrain", "index.md"))).toBe(true);
    expect(loadConfig().defaultBundle).toBe(created.result.path);

    const openRes = await call("api/setup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "brain", mode: "open", path: existingBrain }),
    });
    expect(openRes.status).toBe(200);
    const opened = (await openRes.json()) as { result: { path: string; created: boolean } };
    expect(opened.result.created).toBe(false);
    expect(loadConfig().defaultBundle).toBe(opened.result.path);
  });

  test("setup step 2 checks provider keys without leaking secrets and probes local servers", async () => {
    mockFetchMode = "ok";
    const openaiKey = "sk-test-secret-do-not-echo-9999";
    const openai = await call("api/setup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "check-key", provider: "openai", key: openaiKey }),
    });
    expect(openai.status).toBe(200);
    const openaiText = await openai.text();
    expect(openaiText).not.toContain(openaiKey);
    expect(JSON.parse(openaiText).result).toMatchObject({ ok: true, code: "ready", modelCount: 2 });

    const anthropic = await call("api/setup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "check-key", provider: "anthropic", key: "sk-ant-test-key" }),
    });
    expect(((await anthropic.json()) as { result: unknown }).result).toMatchObject({ ok: true, code: "ready", modelCount: 1 });

    const gemini = await call("api/setup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "check-key", provider: "gemini", key: "gem-test-key" }),
    });
    expect(((await gemini.json()) as { result: unknown }).result).toMatchObject({ ok: true, code: "ready", modelCount: 1 });

    mockFetchMode = "denied";
    const denied = await call("api/setup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "check-key", provider: "openai", key: openaiKey }),
    });
    const deniedText = await denied.text();
    expect(deniedText).not.toContain(openaiKey);
    expect(JSON.parse(deniedText).result).toMatchObject({ ok: false, code: "denied" });

    mockFetchMode = "rate-limited";
    const limited = await call("api/setup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "check-key", provider: "openai", key: openaiKey }),
    });
    expect(((await limited.json()) as { result: unknown }).result).toMatchObject({ ok: false, code: "rate-limited" });

    mockFetchMode = "ok";
    const local = await call("api/setup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "probe-local" }),
    });
    expect(local.status).toBe(200);
    expect(((await local.json()) as { result: { servers: unknown[] } }).result.servers).toEqual([
      { provider: "ollama", label: "Ollama", baseUrl: "http://127.0.0.1:11434/v1", models: ["llama3.2", "qwen2.5-coder"] },
    ]);
  });

  test("per-user GitHub token saves privately, never leaks, lists repos/branches, and removes cleanly", async () => {
    mockFetchMode = "ok";
    const invalid = await call("api/github-token", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "save", token: "ghp_classic_token_not_allowed" }),
    });
    expect(invalid.status).toBe(400);

    const savedRes = await call("api/github-token", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "save", token: VALID_PAT }),
    });
    expect(savedRes.status).toBe(200);
    const savedText = await savedRes.text();
    expect(savedText).not.toContain(VALID_PAT);
    expect(JSON.parse(savedText).result).toMatchObject({ saved: true, login: "octocat", repositoryCount: 2 });

    if (process.platform !== "win32") {
      const dbPath = join(root, "data", "okbrain", "github", "token.sqlite");
      expect(statSync(dbPath).mode & 0o077).toBe(0);
    }

    const statusText = await (await call("api/github-token")).text();
    expect(statusText).not.toContain(VALID_PAT);
    expect(JSON.parse(statusText).result).toEqual({ saved: true, login: "octocat" });

    const reposRes = await call("api/github-token/repos");
    expect(reposRes.status).toBe(200);
    expect(((await reposRes.json()) as { result: { repositories: Array<{ fullName: string }> } }).result.repositories.map((r: { fullName: string }) => r.fullName)).toEqual([
      "octocat/web-app", "octocat/api",
    ]);

    const branchesRes = await call("api/github-token/branches?repo=octocat/web-app");
    expect(branchesRes.status).toBe(200);
    expect(((await branchesRes.json()) as { result: unknown }).result).toEqual({ repository: "octocat/web-app", branches: ["main", "release"] });

    const setupState = (await (await call("api/setup")).json()) as { result: { github: { connected: boolean; login: string | null } } };
    expect(setupState.result.github).toEqual({ connected: true, login: "octocat" });

    const removed = await call("api/github-token", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "remove" }),
    });
    expect(removed.status).toBe(200);
    expect(((await removed.json()) as { result: unknown }).result).toEqual({ saved: false, login: null });
  });

  test("folder picker marks Git repositories and okbrain folders and hides dotfiles", async () => {
    const homeList = (await (await call("api/setup/folders")).json()) as { result: { folders: Array<{ name: string; isBrain: boolean; isGit: boolean }> } };
    expect(homeList.result.folders.some((f) => f.name === ".hidden-dir")).toBe(false);
    expect(homeList.result.folders.find((f) => f.name === "existing-brain")).toMatchObject({ isBrain: true, isGit: false });

    const codeList = (await (await call("api/setup/folders?path=" + encodeURIComponent("~/code"))).json()) as {
      result: { folders: Array<{ name: string; isGit: boolean }> };
    };
    expect(codeList.result.folders.find((f) => f.name === "demo-repo")).toMatchObject({ isGit: true });

    expect((await call("api/setup/folders?path=" + encodeURIComponent(join(home, "does-not-exist")))).status).toBe(404);
    expect((await call("api/setup/folders?path=bad%00path")).status).toBe(400);
  });

  test("setup step 4 registers a local project and updates GET /api/setup project readiness", async () => {
    const res = await call("api/setup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "project", source: "local", workspace: localRepo }),
    });
    expect(res.status).toBe(200);
    const created = (await res.json()) as { result: { id: string; title: string } };
    expect(created.result.title).toBe("demo-repo");

    const state = (await (await call("api/setup")).json()) as { result: { project: { ready: boolean; count: number; first: { title: string } | null } } };
    expect(state.result.project.ready).toBe(true);
    expect(state.result.project.count).toBe(1);
    expect(state.result.project.first?.title).toBe("demo-repo");
  });

  test("read-only server refuses setup mutations while reporting readonly readiness", async () => {
    const ro = createApiServer({ bundle, port: 0, token: TOKEN, readonly: true, setup: { fetch: stubFetch, home } });
    try {
      const getRes = await fetch(ro.url + "api/setup", { headers: { "x-okb-token": TOKEN } });
      expect(getRes.status).toBe(200);
      expect(((await getRes.json()) as { result: { readonly: boolean } }).result.readonly).toBe(true);

      const postSetup = await fetch(ro.url + "api/setup", {
        method: "POST",
        headers: { "x-okb-token": TOKEN, "content-type": "application/json" },
        body: JSON.stringify({ action: "progress", status: "in_progress", step: 2 }),
      });
      expect(postSetup.status).toBe(403);

      const postGh = await fetch(ro.url + "api/github-token", {
        method: "POST",
        headers: { "x-okb-token": TOKEN, "content-type": "application/json" },
        body: JSON.stringify({ action: "save", token: VALID_PAT }),
      });
      expect(postGh.status).toBe(403);
    } finally {
      await ro.stop();
    }
  });
});
