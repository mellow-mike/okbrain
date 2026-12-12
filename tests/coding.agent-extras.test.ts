import { afterEach, beforeEach, expect, test } from "bun:test";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, type TranscriptContext } from "@earendil-works/pi-ai";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApiServer } from "../src/api.ts";
import { planDockerAgentCommand } from "../src/core/coding/agent/docker-command.ts";
import { prepareAgentOrchestration, runAgentOrchestration } from "../src/core/coding/agent/orchestration.ts";
import { agentActor } from "../src/core/coding/agent/policy.ts";
import { AgentRuntime } from "../src/core/coding/agent/runtime.ts";
import { importRepository } from "../src/core/coding/atlas/import.ts";
import { addLesson } from "../src/core/coding/atlas/context.ts";
import { planOrchestration } from "../src/core/coding/orchestrator.ts";

let root: string;
let checkout: string;
let stateDir: string;
let atlasDir: string;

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

async function initRepo(dir: string) {
  await mkdir(join(dir, "src"), { recursive: true });
  await mkdir(join(dir, "tests"), { recursive: true });
  await git(dir, ["init", "-b", "main"]);
  await git(dir, ["config", "user.name", "Test User"]);
  await git(dir, ["config", "user.email", "test@example.com"]);
  await writeFile(join(dir, "package.json"), JSON.stringify({
    name: "demo",
    scripts: { test: "echo tests-passed" },
  }, null, 2) + "\n");
  await writeFile(join(dir, "src", "date.ts"), "export function parseDate(value: string) {\n  return value.trim();\n}\n");
  await writeFile(join(dir, "src", "other.ts"), "export const other = 1;\n");
  await writeFile(join(dir, "tests", "date.test.ts"), "import { parseDate } from '../src/date';\nparseDate('2026-01-01');\n");
  await writeFile(join(dir, ".env"), "SECRET=hidden\n");
  await git(dir, ["add", "package.json", "src/date.ts", "src/other.ts", "tests/date.test.ts"]);
  await git(dir, ["commit", "-m", "Initial commit"]);
}

function makeProvider(model = "extras-model") {
  const models = createModels();
  const faux = fauxProvider({ provider: "openai", models: [{ id: model }] });
  models.setProvider(faux.provider);
  return { models, faux };
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "okb-agent-extras-"));
  checkout = join(root, "repo");
  stateDir = join(root, "state");
  atlasDir = join(root, "atlas");
  await initRepo(checkout);
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

test("map_facts returns bounded test links and lessons while enforcing live confinement and recording checks under agent actor", async () => {
  await importRepository({ workspace: checkout }, { stateDir: atlasDir });
  await addLesson(
    { workspace: checkout, text: "Always normalize dates to UTC before storing.", anchors: ["src/date.ts"], actor: "human:tester" },
    { stateDir: atlasDir },
  );

  const { models, faux } = makeProvider();
  let factsOutput = "";
  let envError = "";

  faux.setResponses([
    () => fauxAssistantMessage([
      fauxToolCall("map_facts", { paths: ["src/date.ts"], query: "date UTC" }, { id: "mf-ok" }),
      fauxToolCall("map_facts", { paths: [".env"] }, { id: "mf-env" }),
      fauxToolCall("bash", { command: "echo test-suite-ok", reason: "Run test check" }, { id: "chk-1" }),
    ], { stopReason: "toolUse" }),
    (ctx) => {
      for (const message of ctx.messages) {
        if (message.role !== "toolResult") continue;
        const text = message.content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join("");
        if (message.toolCallId === "mf-ok") factsOutput = text;
        if (message.toolCallId === "mf-env") envError = text;
      }
      return fauxAssistantMessage("Inspected facts and ran check.");
    },
  ]);

  const runtime = new AgentRuntime({ stateDir, atlas: { stateDir: atlasDir }, models });
  try {
    const waiting = await runtime.start({
      workspace: checkout,
      message: "Check facts and run tests",
      provider: "openai",
      model: "extras-model",
      consent: true,
    }, { wait: true });
    expect(waiting.outcome).toBe("needs-approval");
    expect(waiting.approvals.length).toBe(1);

    const done = await runtime.decide({
      workspace: checkout,
      session: waiting.session,
      approval: waiting.approvals[0]!.id,
      decision: "allow-once",
    }, { wait: true });
    expect(done.outcome).toBe("done");
    expect(factsOutput).toContain("tests/date.test.ts");
    expect(envError).toMatch(/excluded|outside/i);
    expect(done.checks?.some((entry) => entry.actor === agentActor && entry.status === "passed" && entry.command === "echo test-suite-ok")).toBe(true);
  } finally {
    await runtime.close();
  }
});

test("owner-only discard, rename, and reviewed apply routes leave uncommitted checkout changes and refuse team tokens", async () => {
  const bundle = join(root, "bundle");
  await mkdir(bundle, { recursive: true });
  const { models, faux } = makeProvider();
  faux.setResponses([
    () => fauxAssistantMessage([
      fauxToolCall("edit", {
        path: "src/date.ts",
        edits: [{ oldText: "return value.trim();", newText: "return value.trim().toUpperCase();" }],
      }, { id: "e1" }),
      fauxToolCall("edit", {
        path: "src/other.ts",
        edits: [{ oldText: "export const other = 1;", newText: "export const other = 2;" }],
      }, { id: "e2" }),
    ], { stopReason: "toolUse" }),
    () => fauxAssistantMessage("Edited date.ts and other.ts."),
  ]);

  const ownerToken = "owner-agent-extras-token";
  const api = createApiServer({
    bundle,
    port: 0,
    token: ownerToken,
    coding: { stateDir: join(root, "projects"), models },
    agentCoding: { stateDir, models },
  });

  try {
    const post = (path: string, data: unknown, token = ownerToken) => fetch(new URL(`api/coding${path}`, api.url), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(token === ownerToken ? { "x-okb-token": token } : { authorization: `Bearer ${token}` }),
      },
      body: JSON.stringify(data),
    });

    const projectRes = await post("/projects", {
      title: "Extras",
      workspace: checkout,
      scopes: ["src"],
      provider: "openai",
      model: "extras-model",
    });
    const project = (await projectRes.json() as { result: { id: string } }).result;
    const memberRes = await post(`/projects/${project.id}/members`, { name: "teammate" });
    const memberToken = (await memberRes.json() as { result: { token: string } }).result.token;

    // Team tokens refused with 403 on discard, rename, and apply
    for (const route of ["/agent/discard", "/agent/rename", "/agent/apply"]) {
      const denied = await post(route, { workspace: checkout, session: "any", title: "x" }, memberToken);
      expect(denied.status).toBe(403);
    }

    const startRes = await post("/agent/start", {
      workspace: checkout,
      message: "Uppercase date parsing",
      provider: "openai",
      model: "extras-model",
      folders: ["src"],
      consent: true,
    });
    expect(startRes.status).toBe(200);
    const started = (await startRes.json() as { result: { session: string; branch: string } }).result;

    // Wait until session finishes editing
    const deadline = Date.now() + 5000;
    let status = "working";
    while (Date.now() < deadline && status === "working") {
      const sRes = await fetch(
        new URL(`api/coding/agent/session?workspace=${encodeURIComponent(checkout)}&session=${encodeURIComponent(started.session)}`, api.url),
        { headers: { "x-okb-token": ownerToken } },
      );
      status = ((await sRes.json()) as { result: { status: string } }).result.status;
      if (status === "working") await Bun.sleep(25);
    }
    expect(status).toBe("ready-for-review");

    // Rename changes title only
    const renameRes = await post("/agent/rename", {
      workspace: checkout,
      session: started.session,
      title: "Normalize UTC dates",
    });
    expect(renameRes.status).toBe(200);
    const renamed = (await renameRes.json() as { result: { title: string; branch: string } }).result;
    expect(renamed.title).toBe("Normalize UTC dates");
    expect(renamed.branch).toBe(started.branch);

    // Discard single file (src/other.ts)
    const discardRes = await post("/agent/discard", {
      workspace: checkout,
      session: started.session,
      path: "src/other.ts",
    });
    expect(discardRes.status).toBe(200);
    const afterDiscard = (await discardRes.json() as { result: { files: { path: string }[] } }).result;
    expect(afterDiscard.files.map((f) => f.path)).toEqual(["src/date.ts"]);

    // Preview apply -> reject stale previewId -> apply with exact previewId
    const headBefore = await git(checkout, ["rev-parse", "HEAD"]);
    const previewRes = await post("/agent/apply", {
      workspace: checkout,
      session: started.session,
      approved: false,
    });
    expect(previewRes.status).toBe(200);
    const preview = (await previewRes.json() as { result: { previewId: string; files: { path: string }[]; applied: string | null } }).result;
    expect(preview.applied).toBeNull();
    expect(preview.files.map((f) => f.path)).toEqual(["src/date.ts"]);

    const badApply = await post("/agent/apply", {
      workspace: checkout,
      session: started.session,
      approved: true,
      previewId: "0".repeat(64),
    });
    expect(badApply.status).toBe(409);

    const applyRes = await post("/agent/apply", {
      workspace: checkout,
      session: started.session,
      approved: true,
      previewId: preview.previewId,
    });
    expect(applyRes.status).toBe(200);
    const applied = (await applyRes.json() as { result: { applied: string | null } }).result;
    expect(applied.applied).toBeTruthy();

    // Checkout received exact patch as uncommitted changes (HEAD unchanged!)
    expect(await readFile(join(checkout, "src", "date.ts"), "utf8")).toContain("toUpperCase()");
    expect(await readFile(join(checkout, "src", "other.ts"), "utf8")).toBe("export const other = 1;\n");
    expect(await git(checkout, ["rev-parse", "HEAD"])).toBe(headBefore);

    // Discard remaining worktree changes leaves isolated copy clean without reverting user's checkout
    const discardAllRes = await post("/agent/discard", {
      workspace: checkout,
      session: started.session,
    });
    expect(discardAllRes.status).toBe(200);
    expect(((await discardAllRes.json()) as { result: { files: unknown[] } }).result.files).toEqual([]);
    expect(await readFile(join(checkout, "src", "date.ts"), "utf8")).toContain("toUpperCase()");
  } finally {
    await api.stop();
  }
});

test("Docker agent command planner includes every hardening flag from docker-worker.ts", () => {
  const planned = planDockerAgentCommand(
    { image: "sha256:" + "b".repeat(64), network: "none" },
    "/var/lib/okbrain/worktrees/demo",
    "bun test",
    { uid: 1000, gid: 1000 },
  );
  expect(planned.argv).toContain("--read-only");
  expect(planned.argv).toContain("--cap-drop");
  expect(planned.argv).toContain("ALL");
  expect(planned.argv).toContain("no-new-privileges");
  expect(planned.argv).toContain("--pids-limit");
  expect(planned.argv).toContain("128");
  expect(planned.argv).toContain("--cpus");
  expect(planned.argv).toContain("--memory");
  expect(planned.argv).toContain("512m");
  expect(planned.argv).toContain("--network");
  expect(planned.argv).toContain("none");
  expect(planned.argv).toContain("HOME=/tmp");
  expect(planned.argv).toContain("GIT_TERMINAL_PROMPT=0");
  expect(planned.argv).toContain("GIT_CONFIG_NOSYSTEM=1");
  expect(planned.argv).toContain("type=bind,source=/var/lib/okbrain/worktrees/demo,target=/workspace,bind-recursive=disabled");
});

test("confined work-order orchestration runs each worker in its own isolated copy and refuses cross-scope edits", async () => {
  const mono = join(root, "monorepo");
  await mkdir(join(mono, "packages", "alpha"), { recursive: true });
  await mkdir(join(mono, "packages", "beta"), { recursive: true });
  await git(mono, ["init", "-b", "main"]);
  await git(mono, ["config", "user.name", "Test"]);
  await git(mono, ["config", "user.email", "test@example.com"]);
  await writeFile(join(mono, "packages", "alpha", "package.json"), JSON.stringify({ name: "alpha" }));
  await writeFile(join(mono, "packages", "alpha", "auth.ts"), "export function alphaRefreshToken(id: string) { return id + '-a'; }\nexport function validateRefreshToken(id: string) { return id.length > 0; }\n");
  await writeFile(join(mono, "packages", "alpha", "session.ts"), "import { alphaRefreshToken, validateRefreshToken } from './auth';\nexport function refreshTokenSession(id: string) { return validateRefreshToken(id) ? alphaRefreshToken(id) : ''; }\n");
  await writeFile(join(mono, "packages", "beta", "package.json"), JSON.stringify({ name: "beta" }));
  await writeFile(join(mono, "packages", "beta", "cache.ts"), "export function betaRefreshToken(id: string) { return id + '-b'; }\nexport function cacheRefreshToken(id: string) { return id; }\n");
  await writeFile(join(mono, "packages", "beta", "store.ts"), "import { betaRefreshToken, cacheRefreshToken } from './cache';\nexport function refreshTokenStore(id: string) { return cacheRefreshToken(betaRefreshToken(id)); }\n");
  await git(mono, ["add", "."]);
  await git(mono, ["commit", "-m", "Init monorepo"]);

  const monoAtlas = join(root, "mono-atlas");
  await importRepository({ workspace: mono }, { stateDir: monoAtlas });

  const { plan, input } = await planOrchestration(
    mono,
    "Update refreshToken across alphaRefreshToken validateRefreshToken refreshTokenSession betaRefreshToken cacheRefreshToken refreshTokenStore",
    "orch-extras-1",
    { workers: 2, tokenBudget: 16384 },
    {
      session: { provider: "openai", model: "extras-model" },
      prices: () => undefined,
      credentialed: () => true,
    },
    { stateDir: monoAtlas },
  );
  expect(plan.mode).toBe("fan-out");
  expect(plan.orders.length).toBe(2);

  await expect(prepareAgentOrchestration({
    workspace: mono,
    session: "orch-restricted",
    stateDir,
    input,
    permittedFolders: ["packages/alpha"],
  })).rejects.toThrow(/permitted folders/);

  const prepared = await prepareAgentOrchestration({
    workspace: mono,
    session: "orch-sess",
    stateDir,
    input,
    permittedFolders: ["packages"],
  });
  expect(prepared.workOrders.length).toBe(2);
  expect(prepared.workOrders[0]!.agentScope.worktreePath).not.toBe(prepared.workOrders[1]!.agentScope.worktreePath);

  const { models, faux } = makeProvider();
  const refusedErrors: string[] = [];
  const commits = new Map<string, string>();
  const handler = (ctx: TranscriptContext) => {
    const firstUser = ctx.messages.find((m) => m.role === "user");
    const content = typeof firstUser?.content === "string" ? firstUser.content : "";
    let parsed: { workOrder?: { scope?: string; id?: string } } = {};
    try { parsed = JSON.parse(content); } catch { /* synthesis prompt */ }
    if (!parsed.workOrder?.scope) return fauxAssistantMessage("Combined work order summary.");
    const results = ctx.messages.filter((m) => m.role === "toolResult");
    if (results.length === 0) {
      const isAlpha = parsed.workOrder.scope === "packages/alpha";
      const ownFile = isAlpha ? "packages/alpha/auth.ts" : "packages/beta/cache.ts";
      const foreignFile = isAlpha ? "packages/beta/cache.ts" : "packages/alpha/auth.ts";
      return fauxAssistantMessage([
        fauxToolCall("last_commit", {}, { id: `commit-${parsed.workOrder.id}` }),
        fauxToolCall("write", { path: foreignFile, content: "forbidden\n" }, { id: `cross-${parsed.workOrder.id}` }),
        fauxToolCall("write", { path: ownFile, content: `// updated ${ownFile}\n` }, { id: `own-${parsed.workOrder.id}` }),
      ], { stopReason: "toolUse" });
    }
    for (const r of results) {
      const text = r.content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join("");
      if (r.isError) refusedErrors.push(text);
      if (r.toolName === "last_commit") commits.set(parsed.workOrder.scope, text);
    }
    return fauxAssistantMessage(`Completed ${parsed.workOrder.scope}.`);
  };
  faux.setResponses([handler, handler, handler, handler, handler]);

  try {
    const out = await runAgentOrchestration({
      prepared,
      models,
      provider: "openai",
      model: "extras-model",
      stateDir,
      atlas: { stateDir: monoAtlas },
    });
    expect(out.receipt.status).toBe("done");
    expect(refusedErrors.length).toBe(2);
    expect(commits.get("packages/alpha")).toContain("packages/alpha/auth.ts");
    expect(commits.get("packages/alpha")).not.toContain("packages/beta/");
    expect(commits.get("packages/beta")).toContain("packages/beta/cache.ts");
    expect(commits.get("packages/beta")).not.toContain("packages/alpha/");
    expect(refusedErrors.every((msg) => /folder|permitted|refused/i.test(msg))).toBe(true);
    const changedPaths = Object.values(out.diffs).flatMap((d) => d.files.map((f) => f.path)).sort();
    expect(changedPaths).toEqual(["packages/alpha/auth.ts", "packages/beta/cache.ts"]);
    expect(await readFile(join(mono, "packages/alpha/auth.ts"), "utf8")).not.toContain("// updated");
  } finally {
    await prepared.cleanup();
  }
}, 20_000);

test("an oversized batch read stops the next worker call before dispatch", async () => {
  const path = "src/notes.txt";
  await writeFile(join(checkout, path), "Confined output ".repeat(700) + "\n");
  await git(checkout, ["add", path]);
  await git(checkout, ["commit", "-m", "Add range fixture"]);
  const atlas = { stateDir: atlasDir };
  await importRepository({ workspace: checkout }, atlas);
  const session = { provider: "openai", model: "extras-model" };
  const { input } = await planOrchestration(checkout, "Review parseDate", "read-limit", {
    workers: 1, tokenBudget: 3200,
  }, { session, prices: () => undefined, credentialed: () => true }, atlas);
  const prepared = await prepareAgentOrchestration({ workspace: checkout, session: "read-limit", stateDir, input });
  const { models, faux } = makeProvider();
  faux.setResponses([
    fauxAssistantMessage([fauxToolCall("read_ranges", {
      ranges: [{ path, startLine: 1, endLine: 1 }],
    }, { id: "large-range" })], { stopReason: "toolUse" }),
    fauxAssistantMessage("Unexpected follow-up."),
  ]);
  try {
    const { receipt, orchestration } = await runAgentOrchestration({ prepared, models, ...session, stateDir, atlas });
    expect(receipt.status).toBe("unanswered");
    expect(faux.state.callCount).toBe(1);
    expect(orchestration?.budget?.blocked).toBe(1);
    expect(orchestration?.budget?.spentTokens).toBeGreaterThan(0);
    expect(orchestration?.budget?.spentTokens).toBeLessThanOrEqual(3200);
    expect(orchestration?.orders[0]?.reason).toContain("approved task input budget");
  } finally {
    await prepared.cleanup();
  }
}, 20_000);
