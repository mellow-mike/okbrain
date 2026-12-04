import { afterEach, beforeEach, expect, test } from "bun:test";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApiServer } from "../src/api.ts";
import { setProviderKey } from "../src/core/ai/local-keys.ts";
import { setUserGitHubToken } from "../src/core/github-token.ts";
import { importRepository } from "../src/core/coding/atlas/import.ts";
import { agentActor } from "../src/core/coding/agent/policy.ts";
import type { GitHubFetch } from "../src/core/coding/github.ts";

let root: string;
let checkout: string;
let bundle: string;
let prevDataHome: string | undefined;

async function git(cwd: string, args: string[]): Promise<string> {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.toUpperCase().startsWith("GIT_")) delete env[key];
  }
  const child = Bun.spawn(["git", ...args], {
    cwd,
    env: { ...env, GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_NOSYSTEM: "1" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, status] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (status !== 0) throw new Error(`git ${args.join(" ")} failed (${status}): ${stderr}`);
  return stdout.trim();
}

function gitBlobSha(bytes: Uint8Array): string {
  return createHash("sha1").update(`blob ${bytes.byteLength}\0`).update(bytes).digest("hex");
}

function makeStubGitHub(initialFiles: Record<string, string>) {
  const baseSha = "a".repeat(40);
  const baseTreeSha = "b".repeat(40);
  const srcTreeSha = "e".repeat(40);
  const newTreeSha = "c".repeat(40);
  const newSrcTreeSha = "f".repeat(40);
  const newCommitSha = "d".repeat(40);
  const blobs = new Map<string, Buffer>();
  const rootEntries: Array<{ path: string; mode: string; type: string; sha: string }> = [];
  const srcEntries: Array<{ path: string; mode: string; type: string; sha: string }> = [];
  for (const [path, content] of Object.entries(initialFiles)) {
    const buf = Buffer.from(content, "utf8");
    const sha = gitBlobSha(buf);
    blobs.set(sha, buf);
    if (path.startsWith("src/")) srcEntries.push({ path: path.slice(4), mode: "100644", type: "blob", sha });
    else rootEntries.push({ path, mode: "100644", type: "blob", sha });
  }
  if (srcEntries.length) rootEntries.push({ path: "src", mode: "040000", type: "tree", sha: srcTreeSha });
  const refs = new Map<string, string>([["heads/main", baseSha]]);
  const trees = new Map<string, Array<{ path: string; mode: string; type: string; sha: string }>>([
    [baseTreeSha, rootEntries],
    [srcTreeSha, srcEntries],
  ]);
  const pulls: Array<{ id: number; number: number; title: string; body: string; base: string; head: string; draft: boolean; sha: string }> = [];
  const authHeadersSeen: string[] = [];

  const fetchImpl: GitHubFetch = async (url, init) => {
    const u = new URL(String(url));
    const method = (init?.method ?? "GET").toUpperCase();
    const auth = new Headers(init?.headers).get("authorization");
    if (auth) authHeadersSeen.push(auth);
    const pathname = u.pathname;

    if (method === "GET" && pathname.includes("/git/ref/")) {
      const refName = decodeURIComponent(pathname.split("/git/ref/")[1]!);
      const sha = refs.get(refName);
      if (!sha) return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
      return Response.json({ ref: "refs/" + refName, object: { sha, type: "commit" } });
    }
    if (method === "GET" && pathname.endsWith(`/git/commits/${baseSha}`)) {
      return Response.json({ sha: baseSha, tree: { sha: baseTreeSha } });
    }
    if (method === "GET" && pathname.includes("/git/trees/")) {
      const sha = pathname.split("/git/trees/")[1]!;
      const entries = trees.get(sha);
      if (!entries) return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
      return Response.json({ sha, truncated: false, tree: entries });
    }
    if (method === "GET" && pathname.includes("/git/blobs/")) {
      const sha = pathname.split("/git/blobs/")[1]!;
      const buf = blobs.get(sha);
      if (!buf) return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
      return Response.json({ sha, encoding: "base64", size: buf.byteLength, content: buf.toString("base64") });
    }
    if (method === "POST" && pathname.endsWith("/git/blobs")) {
      const body = JSON.parse(String(init?.body ?? "{}")) as { content: string };
      const buf = Buffer.from(body.content, "base64");
      const sha = gitBlobSha(buf);
      blobs.set(sha, buf);
      return Response.json({ sha }, { status: 201 });
    }
    if (method === "POST" && pathname.endsWith("/git/trees")) {
      const body = JSON.parse(String(init?.body ?? "{}")) as { base_tree: string; tree: Array<{ path: string; mode: string; type: string; sha: string }> };
      const nextRoot = new Map((trees.get(body.base_tree) ?? []).map((item) => [item.path, item]));
      const nextSrc = new Map((trees.get(srcTreeSha) ?? []).map((item) => [item.path, item]));
      for (const item of body.tree) {
        if (item.path.startsWith("src/")) nextSrc.set(item.path.slice(4), { ...item, path: item.path.slice(4) });
        else nextRoot.set(item.path, item);
      }
      trees.set(newSrcTreeSha, [...nextSrc.values()]);
      nextRoot.set("src", { path: "src", mode: "040000", type: "tree", sha: newSrcTreeSha });
      trees.set(newTreeSha, [...nextRoot.values()]);
      return Response.json({ sha: newTreeSha }, { status: 201 });
    }
    if (method === "POST" && pathname.endsWith("/git/commits")) {
      const body = JSON.parse(String(init?.body ?? "{}")) as { message: string; tree: string; parents: string[] };
      return Response.json({ sha: newCommitSha, message: body.message, tree: { sha: body.tree }, parents: body.parents.map((sha) => ({ sha })) }, { status: 201 });
    }
    if (method === "POST" && pathname.endsWith("/git/refs")) {
      const body = JSON.parse(String(init?.body ?? "{}")) as { ref: string; sha: string };
      const refName = body.ref.replace(/^refs\//, "");
      refs.set(refName, body.sha);
      return Response.json({ ref: body.ref, object: { sha: body.sha, type: "commit" } }, { status: 201 });
    }
    if (method === "GET" && pathname.endsWith("/pulls")) {
      const head = u.searchParams.get("head") ?? "";
      const branch = head.includes(":") ? head.split(":")[1]! : head;
      const matched = pulls.filter((p) => p.head === branch);
      return Response.json(matched.map((p) => ({
        id: p.id, number: p.number, title: p.title, body: p.body, draft: p.draft,
        base: { ref: p.base, repo: { full_name: "acme/demo-app" } }, head: { ref: p.head, sha: p.sha, repo: { full_name: "acme/demo-app" } },
      })));
    }
    if (method === "POST" && pathname.endsWith("/pulls")) {
      const body = JSON.parse(String(init?.body ?? "{}")) as { title: string; body: string; base: string; head: string; draft?: boolean };
      const num = pulls.length + 42;
      const pull = { id: 1000 + num, number: num, title: body.title, body: body.body, base: body.base, head: body.head, draft: Boolean(body.draft), sha: newCommitSha };
      pulls.push(pull);
      return Response.json({
        id: pull.id, number: pull.number, title: pull.title, body: pull.body, draft: pull.draft,
        base: { ref: pull.base, repo: { full_name: "acme/demo-app" } }, head: { ref: pull.head, sha: pull.sha, repo: { full_name: "acme/demo-app" } },
      }, { status: 201, headers: { "x-github-request-id": "req-phase3" } });
    }
    return new Response(JSON.stringify({ message: `Unhandled ${method} ${pathname}` }), { status: 404 });
  };

  return { fetchImpl, refs, pulls, authHeadersSeen };
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "okb-phase3-"));
  prevDataHome = process.env.XDG_DATA_HOME;
  process.env.XDG_DATA_HOME = join(root, "xdg-data");
  bundle = join(root, "bundle");
  checkout = join(root, "demo-app");
  await mkdir(bundle, { recursive: true });
  await mkdir(join(checkout, "src"), { recursive: true });
  await git(checkout, ["init", "-b", "main"]);
  await git(checkout, ["config", "user.name", "Test User"]);
  await git(checkout, ["config", "user.email", "test@example.com"]);
  await git(checkout, ["remote", "add", "origin", "https://github.com/acme/demo-app.git"]);
  await writeFile(join(checkout, "package.json"), JSON.stringify({ name: "demo-app", scripts: { test: "echo demo-tests-ok" } }, null, 2) + "\n");
  await writeFile(join(checkout, "bun.lock"), "{}\n");
  await writeFile(join(checkout, "src", "date.ts"), "export function parseDate(value: string) {\n  return value.trim();\n}\n");
  await git(checkout, ["add", "."]);
  await git(checkout, ["commit", "-m", "Initial commit"]);
});

afterEach(async () => {
  if (prevDataHome === undefined) delete process.env.XDG_DATA_HOME;
  else process.env.XDG_DATA_HOME = prevDataHome;
  await rm(root, { recursive: true, force: true });
});

test("owner falls back to saved per-user provider key while team tokens stay isolated, and project creation defaults title/folders/model", async () => {
  setProviderKey("openai", "sk-owner-saved-test-key");
  const ownerToken = "phase3-owner-token-1";
  const api = createApiServer({
    bundle,
    port: 0,
    token: ownerToken,
    coding: { stateDir: join(root, "projects") },
    agentCoding: { stateDir: join(root, "agent") },
  });
  try {
    const req = (path: string, data?: unknown, token = ownerToken) => fetch(new URL(`api/coding${path}`, api.url), {
      method: data !== undefined ? "POST" : "GET",
      headers: {
        ...(data !== undefined ? { "content-type": "application/json" } : {}),
        ...(token === ownerToken ? { "x-okb-token": token } : { authorization: `Bearer ${token}` }),
      },
      ...(data !== undefined ? { body: JSON.stringify(data) } : {}),
    });

    // Register with ONLY workspace -> title, scopes, provider, and model default automatically!
    const createdRes = await req("/projects", { workspace: checkout });
    expect(createdRes.status).toBe(200);
    const created = ((await createdRes.json()) as { result: { id: string; title: string; scopes: string[]; provider: string; model: string; credential: string } }).result;
    expect(created.title).toBe("demo-app");
    expect(created.scopes).toEqual(["."]);
    expect(created.provider).toBe("openai");
    expect(created.model.length).toBeGreaterThan(0);
    expect(created.credential).toBe("environment");

    // Team member never inherits the owner's saved per-user provider key
    const memberRes = await req(`/projects/${created.id}/members`, { name: "teammate" });
    const memberToken = ((await memberRes.json()) as { result: { token: string } }).result.token;
    const teamProjectsRes = await req("/projects", undefined, memberToken);
    expect(teamProjectsRes.status).toBe(200);
    const teamProjects = ((await teamProjectsRes.json()) as { result: Array<{ credential: string }> }).result;
    expect(teamProjects[0]!.credential).toBe("missing");

    // Saved-token GitHub checkout requires a saved per-user token and refuses team tokens
    const deniedTeamCheckout = await req("/github-checkouts", { url: "https://github.com/acme/demo-app", branch: "main", useSavedToken: true, approved: true }, memberToken);
    expect(deniedTeamCheckout.status).toBe(403);
    const noSavedTok = await req("/github-checkouts", { url: "https://github.com/acme/demo-app", branch: "main", useSavedToken: true, approved: true });
    expect(noSavedTok.status).toBe(409);

    // GUI serves Work assets to local owner, never exposes Work assets on the team listener
    const workJsRes = await fetch(new URL("gui/work.js", api.url));
    expect(workJsRes.status).toBe(200);
    const teamStart = await req("/team", { action: "start", port: 0 });
    expect(teamStart.status).toBe(200);
    const teamUrl = ((await teamStart.json()) as { result: { url: string } }).result.url;
    expect((await fetch(new URL("gui/work.js", teamUrl))).status).toBe(404);
    expect((await fetch(new URL("gui/work-more.js", teamUrl))).status).toBe(404);
    expect((await fetch(new URL("gui/work.css", teamUrl))).status).toBe(404);
    // The team page's coding.js renders previews through the shared module.
    const teamPage = await (await fetch(teamUrl)).text();
    expect(teamPage.indexOf("/gui/coding-preview.js")).toBeGreaterThan(-1);
    expect(teamPage.indexOf("/gui/coding-preview.js")).toBeLessThan(teamPage.indexOf("/gui/coding.js"));
    expect((await fetch(new URL("gui/coding-preview.js", teamUrl))).status).toBe(200);
    await req("/team", { action: "stop" });
  } finally {
    await api.stop();
  }
});

test("agent publish uses saved per-user GitHub token with reviewed approval, user checks record under human actor, and consent/SSE routes enforce boundaries", async () => {
  const models = createModels();
  const faux = fauxProvider({ provider: "openai", models: [{ id: "phase3-model" }] });
  models.setProvider(faux.provider);
  faux.setResponses([
    () => fauxAssistantMessage([
      fauxToolCall("edit", {
        path: "src/date.ts",
        edits: [{ oldText: "return value.trim();", newText: "return value.trim().toLowerCase();" }],
      }, { id: "e1" }),
    ], { stopReason: "toolUse" }),
    () => fauxAssistantMessage("Normalized date parsing."),
  ]);

  const atlasDir = join(root, "atlas");
  await importRepository({ workspace: checkout }, { stateDir: atlasDir });

  const stubGh = makeStubGitHub({
    "package.json": JSON.stringify({ name: "demo-app", scripts: { test: "echo demo-tests-ok" } }, null, 2) + "\n",
    "src/date.ts": "export function parseDate(value: string) {\n  return value.trim();\n}\n",
  });
  const savedGhToken = "github_pat_phase3testtoken_1234567890";
  setUserGitHubToken(savedGhToken, "octocat");

  const ownerToken = "phase3-owner-token-2";
  const api = createApiServer({
    bundle,
    port: 0,
    token: ownerToken,
    coding: { stateDir: join(root, "projects"), models, githubFetch: stubGh.fetchImpl },
    agentCoding: { stateDir: join(root, "agent"), atlas: { stateDir: atlasDir }, models, githubFetch: stubGh.fetchImpl },
  });

  try {
    const req = (path: string, data?: unknown, token = ownerToken) => fetch(new URL(`api/coding${path}`, api.url), {
      method: data !== undefined ? "POST" : "GET",
      headers: {
        ...(data !== undefined ? { "content-type": "application/json" } : {}),
        ...(token === ownerToken ? { "x-okb-token": token } : { authorization: `Bearer ${token}` }),
      },
      ...(data !== undefined ? { body: JSON.stringify(data) } : {}),
    });

    const project = ((await (await req("/projects", { workspace: checkout })).json()) as { result: { id: string } }).result;
    const memberToken = ((await (await req(`/projects/${project.id}/members`, { name: "alice" })).json()) as { result: { token: string } }).result.token;

    // Team token refused on agent publish, consent, checks, compact, reset, and standalone events
    for (const route of ["/agent/publish", "/agent/consent", "/agent/checks", "/agent/compact", "/agent/reset"]) {
      expect((await req(route, { workspace: checkout, session: "s1", action: "inspect" }, memberToken)).status).toBe(403);
    }
    expect((await req("/standalone/events", undefined, memberToken)).status).toBe(403);

    // Start agent session
    const started = ((await (await req("/agent/start", {
      workspace: checkout,
      message: "Normalize dates",
      provider: "openai",
      model: "phase3-model",
      policy: "approved",
      consent: true,
    })).json()) as { result: { session: string; branch: string } }).result;

    // Wait for edit to finish
    let summary: { status: string; checks?: Array<{ actor: string; command: string; status: string }>; pullRequest?: { pullNumber: number | null; url: string | null } | null } = { status: "working" };
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline && summary.status === "working") {
      summary = ((await (await req(`/agent/session?workspace=${encodeURIComponent(checkout)}&session=${encodeURIComponent(started.session)}`)).json()) as { result: typeof summary }).result;
      if (summary.status === "working") await Bun.sleep(25);
    }
    expect(summary.status).toBe("ready-for-review");

    // Cross-project GET /agent/sessions without workspace returns sessions with project info
    const allSessions = ((await (await req("/agent/sessions")).json()) as { result: { sessions: Array<{ session: string; project: string; projectTitle: string }> } }).result.sessions;
    expect(allSessions.some((s) => s.session === started.session && s.project === project.id && s.projectTitle === "demo-app")).toBe(true);

    // Consent policy: stricter (approved -> ask) applies immediately; looser (ask -> approved) requires consent: true
    const stricter = await req("/agent/consent", { workspace: checkout, policy: "ask", consent: false });
    expect(stricter.status).toBe(200);
    const looserDenied = await req("/agent/consent", { workspace: checkout, policy: "approved", consent: false });
    expect(looserDenied.status).toBe(409);
    const looserAllowed = await req("/agent/consent", { workspace: checkout, policy: "approved", consent: true });
    expect(looserAllowed.status).toBe(200);

    // Run recorded checks as the local human actor
    const checksRes = await req("/agent/checks", { workspace: checkout, session: started.session });
    expect(checksRes.status).toBe(200);
    const checks = ((await checksRes.json()) as { result: { checks: Array<{ actor: string; command: string; status: string }> } }).result.checks;
    expect(checks.length).toBeGreaterThan(0);
    expect(checks[0]!.actor).not.toBe(agentActor);
    expect(checks[0]!.status).toBe("passed");
    expect((await req("/agent/checks", { workspace: checkout, session: started.session, command: "echo arbitrary" })).status).toBe(409);

    // Inspect -> Preview -> Reject stale approval -> Publish PR using saved user GitHub token
    const inspect = ((await (await req("/agent/publish", { workspace: checkout, session: started.session, action: "inspect" })).json()) as {
      result: { repository: string; hasToken: boolean; tokenSource: string };
    }).result;
    expect(inspect.repository).toBe("acme/demo-app");
    expect(inspect.hasToken).toBe(true);
    expect(inspect.tokenSource).toBe("user");

    const preview = ((await (await req("/agent/publish", {
      workspace: checkout,
      session: started.session,
      action: "preview",
      title: "Normalize date parsing",
      body: "Summary of change",
      commitMessage: "Normalize date parsing",
    })).json()) as { result: { approval: string; files: Array<{ path: string }> } }).result;
    expect(preview.files.map((f) => f.path)).toEqual(["src/date.ts"]);

    const badApproval = await req("/agent/publish", {
      workspace: checkout,
      session: started.session,
      action: "publish",
      title: "Normalize date parsing",
      body: "Summary of change",
      commitMessage: "Normalize date parsing",
      approval: "0".repeat(64),
      approved: true,
    });
    expect(badApproval.status).toBe(409);

    const publishedRes = await req("/agent/publish", {
      workspace: checkout,
      session: started.session,
      action: "publish",
      title: "Normalize date parsing",
      body: "Summary of change",
      commitMessage: "Normalize date parsing",
      approval: preview.approval,
      approved: true,
    });
    const pubJson = await publishedRes.json();
    if (publishedRes.status !== 200) throw new Error("publish failed " + publishedRes.status + ": " + JSON.stringify(pubJson));
    const published = (pubJson as { result: { publication: { pullNumber: number; url: string } } }).result;
    expect(published.publication.pullNumber).toBe(42);
    expect(published.publication.url).toBe("https://github.com/acme/demo-app/pull/42");
    expect(stubGh.authHeadersSeen.every((h) => h === `Bearer ${savedGhToken}`)).toBe(true);

    // After publishing, session status transitions to done and retains durable PR receipt
    const afterPub = ((await (await req(`/agent/session?workspace=${encodeURIComponent(checkout)}&session=${encodeURIComponent(started.session)}`)).json()) as {
      result: typeof summary;
    }).result;
    expect(afterPub.status).toBe("done");
    expect(afterPub.pullRequest?.pullNumber).toBe(42);

    // Unified SSE stream relays project import events over /api/coding/agent/events?project=...
    const ac = new AbortController();
    const sseRes = await fetch(new URL(`api/coding/agent/events?project=${encodeURIComponent(project.id)}`, api.url), {
      headers: { "x-okb-token": ownerToken, accept: "text/event-stream" },
      signal: ac.signal,
    });
    expect(sseRes.status).toBe(200);
    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();
    let seenImportEvent = false;
    const readLoop = (async () => {
      let buf = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        if (buf.includes("event: project_import")) {
          seenImportEvent = true;
          ac.abort();
          break;
        }
      }
    })().catch(() => {});
    await req(`/projects/${project.id}/import`, {});
    await Promise.race([readLoop, Bun.sleep(3000)]);
    ac.abort();
    expect(seenImportEvent).toBe(true);
  } finally {
    await api.stop();
  }
});

test("agent publish refuses a renamed file instead of publishing both paths", async () => {
  const models = createModels();
  const faux = fauxProvider({ provider: "openai", models: [{ id: "phase3-model" }] });
  models.setProvider(faux.provider);
  faux.setResponses([
    () => fauxAssistantMessage([
      fauxToolCall("edit", {
        path: "src/date.ts",
        edits: [{ oldText: "return value.trim();", newText: "return value.trim().toLowerCase();" }],
      }, { id: "e1" }),
    ], { stopReason: "toolUse" }),
    () => fauxAssistantMessage("Normalized date parsing."),
  ]);

  const atlasDir = join(root, "atlas");
  await importRepository({ workspace: checkout }, { stateDir: atlasDir });
  const stubGh = makeStubGitHub({
    "package.json": JSON.stringify({ name: "demo-app", scripts: { test: "echo demo-tests-ok" } }, null, 2) + "\n",
    "src/date.ts": "export function parseDate(value: string) {\n  return value.trim();\n}\n",
  });
  setUserGitHubToken("github_pat_phase3renametoken_1234567890", "octocat");

  const ownerToken = "phase3-owner-token-rename";
  const api = createApiServer({
    bundle,
    port: 0,
    token: ownerToken,
    coding: { stateDir: join(root, "projects"), models, githubFetch: stubGh.fetchImpl },
    agentCoding: { stateDir: join(root, "agent"), atlas: { stateDir: atlasDir }, models, githubFetch: stubGh.fetchImpl },
  });

  try {
    const req = (path: string, data?: unknown) => fetch(new URL(`api/coding${path}`, api.url), {
      method: data !== undefined ? "POST" : "GET",
      headers: { ...(data !== undefined ? { "content-type": "application/json" } : {}), "x-okb-token": ownerToken },
      ...(data !== undefined ? { body: JSON.stringify(data) } : {}),
    });
    await req("/projects", { workspace: checkout });
    const started = ((await (await req("/agent/start", {
      workspace: checkout, message: "Normalize dates", provider: "openai", model: "phase3-model", policy: "approved", consent: true,
    })).json()) as { result: { session: string } }).result;

    const sessionUrl = `/agent/session?workspace=${encodeURIComponent(checkout)}&session=${encodeURIComponent(started.session)}`;
    let summary: { status: string; worktree?: string } = { status: "working" };
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline && summary.status === "working") {
      summary = ((await (await req(sessionUrl)).json()) as { result: typeof summary }).result;
      if (summary.status === "working") await Bun.sleep(25);
    }
    expect(summary.status).toBe("ready-for-review");
    expect(summary.worktree).toBeTruthy();

    // The session also moves a tracked file, as a shell command would.
    await git(summary.worktree!, ["mv", "package.json", "package.renamed.json"]);

    const changes = ((await (await req(`/agent/changes?workspace=${encodeURIComponent(checkout)}&session=${encodeURIComponent(started.session)}`)).json()) as {
      result: { files: Array<{ path: string; previousPath?: string }> };
    }).result;
    expect(changes.files).toContainEqual(expect.objectContaining({ path: "package.renamed.json", previousPath: "package.json" }));

    for (const action of ["preview", "publish"]) {
      const res = await req("/agent/publish", {
        workspace: checkout, session: started.session, action,
        title: "Normalize date parsing", commitMessage: "Normalize date parsing",
        approval: "0".repeat(64), approved: true,
      });
      expect(res.status).toBe(409);
      expect(((await res.json()) as { error: string }).error).toContain("package.json was renamed to package.renamed.json");
    }
    expect(stubGh.pulls).toHaveLength(0);
    expect(stubGh.refs.size).toBe(1);
  } finally {
    await api.stop();
  }
});
