import { expect, setDefaultTimeout, test } from "bun:test";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApiServer } from "../src/api.ts";
import { agentActor, submitPlanToolName } from "../src/core/coding/agent/index.ts";
import type { GitHubFetch } from "../src/core/coding/github.ts";
import { mcpOps } from "../src/mcp/server.ts";

setDefaultTimeout(30_000);

const ownerToken = "local-operator-agent-test";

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
  await git(dir, ["init", "-b", "main"]);
  await git(dir, ["config", "user.name", "Test User"]);
  await git(dir, ["config", "user.email", "test@example.com"]);
  await git(dir, ["remote", "add", "origin", "https://github.com/acme/demo.git"]);
  await writeFile(join(dir, "src", "app.ts"), "export const value = 1;\n");
  await writeFile(join(dir, "src", "other.ts"), "export const other = 'a';\n");
  await git(dir, ["add", "."]);
  await git(dir, ["commit", "-m", "Initial commit"]);
}

function apiClient(base: string) {
  const request = (path: string, data?: unknown, token: string | null = ownerToken) => fetch(
    new URL("api/coding" + path, base),
    {
      method: data === undefined ? "GET" : "POST",
      headers: {
        ...(data === undefined ? {} : { "content-type": "application/json" }),
        ...(token === ownerToken ? { "x-okb-token": token } : token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: data === undefined ? undefined : JSON.stringify(data),
    },
  );
  const call = async <T>(path: string, data?: unknown, token: string | null = ownerToken): Promise<T> => {
    const res = await request(path, data, token);
    const body = await res.json() as { error?: string; result: T };
    if (!res.ok) throw new Error(body.error ?? String(res.status));
    return body.result;
  };
  return { request, call };
}

interface SseFrame {
  event: string;
  data: unknown;
}

async function readSseUntil(
  url: URL,
  headers: Record<string, string>,
  predicate: (frames: SseFrame[]) => boolean,
  timeoutMs = 8000,
): Promise<{ frames: SseFrame[]; rawText: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const frames: SseFrame[] = [];
  let rawText = "";
  try {
    const response = await fetch(url, { headers, signal: controller.signal });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = decoder.decode(value, { stream: true });
      rawText += chunk;
      buffer += chunk;
      let boundary = buffer.indexOf("\n\n");
      while (boundary !== -1) {
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        let event = "message";
        const dataLines: string[] = [];
        for (const line of block.split("\n")) {
          if (line.startsWith("event:")) event = line.slice(6).trim();
          else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
        }
        if (dataLines.length > 0) {
          frames.push({ event, data: JSON.parse(dataLines.join("\n")) });
        }
        boundary = buffer.indexOf("\n\n");
      }
      if (predicate(frames)) {
        controller.abort();
        break;
      }
    }
    reader.releaseLock();
  } catch (error) {
    if (!(error instanceof Error && error.name === "AbortError")) throw error;
  } finally {
    clearTimeout(timer);
  }
  return { frames, rawText };
}

test("owner-only agent routes, live SSE watchEvents stream, approval, diff, discard, apply, publish, archive, delete, and team/MCP refusal", async () => {
  const root = await mkdtemp(join(tmpdir(), "okb-api-agent-"));
  const workspace = join(root, "repo");
  const bundle = join(root, "bundle");
  await mkdir(bundle, { recursive: true });
  await initRepo(workspace);

  const models = createModels();
  const faux = fauxProvider({ provider: "openai", models: [{ id: "api-agent-model" }] });
  models.setProvider(faux.provider);

  const githubCalls: { method: string; url: string; auth: string | null }[] = [];
  const blobSha = (content: string) => {
    const bytes = Buffer.from(content);
    return createHash("sha1").update(`blob ${bytes.byteLength}\0`).update(bytes).digest("hex");
  };
  const beforeApp = "export const value = 1;\n";
  const afterApp = "export const value = 2;\n";
  const beforeAppSha = blobSha(beforeApp);
  const afterAppSha = blobSha(afterApp);
  const baseSha = "1".repeat(40);
  const baseTree = "2".repeat(40);
  const srcTree = "3".repeat(40);
  const newSrcTree = "4".repeat(40);
  const createdTree = "5".repeat(40);
  const createdCommit = "6".repeat(40);
  let branchCreated = false;
  const githubFetch: GitHubFetch = async (input, init) => {
    const req = input instanceof Request ? input : new Request(String(input), init);
    const url = new URL(req.url);
    githubCalls.push({ method: req.method, url: url.pathname, auth: req.headers.get("authorization") });
    if (req.method === "GET" && url.pathname === "/repos/acme/demo/git/ref/heads/main") {
      return Response.json({ ref: "refs/heads/main", object: { type: "commit", sha: baseSha } });
    }
    if (req.method === "GET" && url.pathname.startsWith("/repos/acme/demo/git/ref/heads/okb/")) {
      const refName = "refs/" + url.pathname.slice("/repos/acme/demo/git/ref/".length);
      return branchCreated
        ? Response.json({ ref: refName, object: { type: "commit", sha: createdCommit } })
        : new Response("Not Found", { status: 404 });
    }
    if (req.method === "GET" && url.pathname === `/repos/acme/demo/git/commits/${baseSha}`) {
      return Response.json({ sha: baseSha, tree: { sha: baseTree } });
    }
    if (req.method === "GET" && url.pathname === `/repos/acme/demo/git/trees/${baseTree}`) {
      return Response.json({
        sha: baseTree,
        truncated: false,
        tree: [{ path: "src", mode: "040000", type: "tree", sha: srcTree }],
      });
    }
    if (req.method === "GET" && url.pathname === `/repos/acme/demo/git/trees/${srcTree}`) {
      return Response.json({
        sha: srcTree,
        truncated: false,
        tree: [
          { path: "app.ts", mode: "100644", type: "blob", sha: beforeAppSha, size: Buffer.byteLength(beforeApp) },
          { path: "other.ts", mode: "100644", type: "blob", sha: blobSha("export const other = 'a';\n"), size: 25 },
        ],
      });
    }
    if (req.method === "GET" && url.pathname === `/repos/acme/demo/git/trees/${createdTree}`) {
      return Response.json({
        sha: createdTree,
        truncated: false,
        tree: [{ path: "src", mode: "040000", type: "tree", sha: newSrcTree }],
      });
    }
    if (req.method === "GET" && url.pathname === `/repos/acme/demo/git/trees/${newSrcTree}`) {
      return Response.json({
        sha: newSrcTree,
        truncated: false,
        tree: [
          { path: "app.ts", mode: "100644", type: "blob", sha: afterAppSha, size: Buffer.byteLength(afterApp) },
          { path: "other.ts", mode: "100644", type: "blob", sha: blobSha("export const other = 'a';\n"), size: 25 },
        ],
      });
    }
    if (req.method === "GET" && url.pathname === `/repos/acme/demo/git/blobs/${beforeAppSha}`) {
      return Response.json({ sha: beforeAppSha, size: Buffer.byteLength(beforeApp), encoding: "base64", content: Buffer.from(beforeApp).toString("base64") });
    }
    if (req.method === "POST" && url.pathname === "/repos/acme/demo/git/blobs") {
      return Response.json({ sha: afterAppSha }, { status: 201 });
    }
    if (req.method === "POST" && url.pathname === "/repos/acme/demo/git/trees") {
      return Response.json({ sha: createdTree }, { status: 201 });
    }
    if (req.method === "POST" && url.pathname === "/repos/acme/demo/git/commits") {
      const payload = await req.json() as { message: string; parents: string[]; tree: string };
      return Response.json({
        sha: createdCommit,
        tree: { sha: payload.tree },
        parents: payload.parents.map((sha) => ({ sha })),
        message: payload.message,
      }, { status: 201 });
    }
    if (req.method === "POST" && url.pathname === "/repos/acme/demo/git/refs") {
      const payload = await req.json() as { ref: string };
      branchCreated = true;
      return Response.json({ ref: payload.ref, object: { type: "commit", sha: createdCommit } }, { status: 201 });
    }
    if (req.method === "GET" && url.pathname === "/repos/acme/demo/pulls") {
      return Response.json([]);
    }
    if (req.method === "POST" && url.pathname === "/repos/acme/demo/pulls") {
      const payload = await req.json() as { title: string; body: string; head: string; base: string; draft: boolean };
      return Response.json({
        id: 999,
        number: 42,
        title: payload.title,
        body: payload.body,
        draft: payload.draft,
        head: { ref: payload.head, repo: { full_name: "acme/demo" } },
        base: { ref: payload.base, repo: { full_name: "acme/demo" } },
      }, { status: 201 });
    }
    return new Response(`Unhandled GitHub stub: ${req.method} ${url.pathname}`, { status: 404 });
  };

  const api = createApiServer({
    bundle,
    port: 0,
    token: ownerToken,
    coding: { stateDir: join(root, "projects"), models, githubFetch },
  });
  const readonlyApi = createApiServer({
    bundle,
    readonly: true,
    port: 0,
    token: ownerToken,
    coding: { stateDir: join(root, "projects-ro"), models },
  });

  try {
    const client = apiClient(api.url);

    // 1. /api/ops and /api/op/code_agent and MCP never expose code_agent
    const opsRes = await fetch(new URL("api/ops", api.url), { headers: { "x-okb-token": ownerToken } });
    const opsJson = await opsRes.json() as { ops: { name: string }[] };
    expect(opsJson.ops.some((op) => op.name === "code_agent")).toBe(false);
    const directOpRes = await fetch(new URL("api/op/code_agent", api.url), {
      method: "POST",
      headers: { "x-okb-token": ownerToken, "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(directOpRes.status).toBe(404);
    expect(mcpOps(false).some((op) => op.name === "code_agent")).toBe(false);
    expect(mcpOps(true).some((op) => op.name === "code_agent")).toBe(false);

    // 2. Register project + team member token
    const project = await client.call<{ id: string }>("/projects", {
      title: "Demo",
      workspace,
      scopes: ["src"],
      provider: "openai",
      model: "api-agent-model",
    });
    const member = await client.call<{ token: string }>(`/projects/${project.id}/members`, {
      name: "teammate",
    });

    // 3. Team tokens are refused with 403 on EVERY /agent/* route (including SSE!)
    const teamChecks: Array<[string, unknown?]> = [
      [`/projects/${project.id}/agent/consent`],
      [`/projects/${project.id}/agent/consent`, { consented: true }],
      [`/projects/${project.id}/agent/sessions`],
      [`/projects/${project.id}/agent/start`, { prompt: "Hi" }],
      [`/projects/${project.id}/agent/message`, { session: "s1", prompt: "Hi" }],
      [`/projects/${project.id}/agent/approval`, { session: "s1", toolCallId: "t1", decision: "allow_once" }],
      [`/projects/${project.id}/agent/abort`, { session: "s1" }],
      [`/projects/${project.id}/agent/status?session=s1`],
      [`/projects/${project.id}/agent/diff?session=s1`],
      [`/projects/${project.id}/agent/discard`, { session: "s1" }],
      [`/projects/${project.id}/agent/apply`, { session: "s1" }],
      [`/projects/${project.id}/agent/publish`, { session: "s1", step: "branch-preview" }],
      [`/projects/${project.id}/agent/session`, { session: "s1", action: "archive" }],
      [`/projects/${project.id}/agent/events?session=s1`],
    ];
    for (const [path, data] of teamChecks) {
      const res = await client.request(path, data, member.token);
      expect(res.status, `team token must be refused on ${path}`).toBe(403);
    }

    // 4. Consent enforcement: start refused before consent, automatic refused without Docker
    const preConsent = await client.call<{ consentCheck: { required: boolean; reasons: string[] }; dockerAvailable: boolean }>(
      `/projects/${project.id}/agent/consent`,
    );
    expect(preConsent.consentCheck.required).toBe(true);
    expect(preConsent.dockerAvailable).toBe(false);

    const unconsentedStart = await client.request(`/projects/${project.id}/agent/start`, { prompt: "Edit app" });
    expect(unconsentedStart.status).toBe(409);

    const autoRes = await client.request(`/projects/${project.id}/agent/consent`, { commandPolicy: "automatic", consented: true });
    expect(autoRes.status).toBe(409);

    // Grant consent with allow_approved, then tighten to ask without re-consent, then verify loosening requires consent
    const consented1 = await client.call<{ consentCheck: { required: boolean }; commandPolicy: string }>(
      `/projects/${project.id}/agent/consent`,
      { commandPolicy: "allow_approved", consented: true },
    );
    expect(consented1.consentCheck.required).toBe(false);
    expect(consented1.commandPolicy).toBe("allow_approved");

    const tightened = await client.call<{ consentCheck: { required: boolean }; commandPolicy: string }>(
      `/projects/${project.id}/agent/consent`,
      { commandPolicy: "ask" },
    );
    expect(tightened.commandPolicy).toBe("ask");
    expect(tightened.consentCheck.required).toBe(false);

    const loosened = await client.call<{ consentCheck: { required: boolean; reasons: string[] } }>(
      `/projects/${project.id}/agent/consent`,
      { commandPolicy: "allow_approved" },
    );
    expect(loosened.consentCheck.required).toBe(true);
    expect(loosened.consentCheck.reasons).toContain("command_policy");

    // Re-consent with ask policy for live approval test
    await client.call(`/projects/${project.id}/agent/consent`, { commandPolicy: "ask", consented: true });

    // 5. Start agent session that edits 2 files and runs a test command requiring approval
    faux.setResponses([
      () => fauxAssistantMessage([
        fauxToolCall("edit", {
          path: "src/app.ts",
          edits: [{ oldText: "export const value = 1;", newText: "export const value = 2;" }],
        }, { id: "api-e1" }),
        fauxToolCall("edit", {
          path: "src/other.ts",
          edits: [{ oldText: "export const other = 'a';", newText: "export const other = 'b';" }],
        }, { id: "api-e2" }),
        fauxToolCall("bash", { command: "echo test-suite-passed" }, { id: "api-cmd-1" }),
      ], { stopReason: "toolUse" }),
      () => fauxAssistantMessage("Updated src/app.ts and verified with echo test-suite-passed."),
    ]);

    const started = await client.call<{ session: string; branch: string; worktreePath: string; requestId: string }>(
      `/projects/${project.id}/agent/start`,
      { session: "live-sse", prompt: "Update value to 2 and test" },
    );
    expect(started.session).toBe("live-sse");
    expect(started.branch).toMatch(/^okb\/update-value-to-2-and-test-[0-9a-f]{4}$/);

    // 6. Connect SSE stream, observe snapshot + approval event, approve, observe live events until run_end!
    let approvedSent = false;
    const ssePromise = readSseUntil(
      new URL(`api/coding/projects/${project.id}/agent/events?session=live-sse`, api.url),
      { "x-okb-token": ownerToken },
      (frames) => {
        if (!approvedSent) {
          const hasPending = frames.some((frame) => {
            if (frame.event === "snapshot") {
              const s = frame.data as { session?: { pendingApprovals?: { toolCallId: string }[] } };
              return Boolean(s.session?.pendingApprovals?.some((p) => p.toolCallId === "api-cmd-1"));
            }
            if (frame.event === "approvals") {
              const a = frame.data as { pending?: { toolCallId: string }[] };
              return Boolean(a.pending?.some((p) => p.toolCallId === "api-cmd-1"));
            }
            return false;
          });
          if (hasPending) {
            approvedSent = true;
            void client.call(`/projects/${project.id}/agent/approval`, {
              session: "live-sse",
              toolCallId: "api-cmd-1",
              decision: "allow_always",
            });
          }
        }
        return frames.some(
          (frame) => frame.event === "events"
            && ((frame.data as { events?: { type: string }[] }).events ?? []).some((ev) => ev.type === "run_end"),
        );
      },
    );

    const { frames, rawText } = await ssePromise;
    expect(frames[0]?.event).toBe("snapshot");
    expect(approvedSent).toBe(true);
    expect(frames.some((f) => f.event === "events")).toBe(true);
    // No heartbeat comments or ping events on local SSE stream
    expect(rawText).not.toContain(": heartbeat");
    expect(frames.some((f) => f.event === "ping" || f.event === "heartbeat")).toBe(false);

    // Reconnect sends a fresh snapshot with committed entries
    const reconnect = await readSseUntil(
      new URL(`api/coding/projects/${project.id}/agent/events?session=live-sse`, api.url),
      { "x-okb-token": ownerToken },
      (recFrames) => recFrames.length >= 1,
    );
    expect(reconnect.frames[0]?.event).toBe("snapshot");
    const snapData = reconnect.frames[0]?.data as { snapshot: { entries: unknown[] }; session: { status: string; checks: { actor: string }[] } };
    expect(snapData.snapshot.entries.length).toBeGreaterThanOrEqual(4);
    expect(snapData.session.status).toBe("ready_for_review");
    expect(snapData.session.checks.some((c) => c.actor === agentActor)).toBe(true);

    // Always-allow persisted exact command in project consent settings
    const afterConsent = await client.call<{ approvedCommands: string[] }>(`/projects/${project.id}/agent/consent`);
    expect(afterConsent.approvedCommands).toContain("echo test-suite-passed");

    // 7. Diff & single-file discard (user checkout still untouched!)
    const diffBefore = await client.call<{ hasChanges: boolean; files: { path: string }[]; diff: string }>(
      `/projects/${project.id}/agent/diff?session=live-sse`,
    );
    expect(diffBefore.files.map((f) => f.path).sort()).toEqual(["src/app.ts", "src/other.ts"]);
    expect(await readFile(join(workspace, "src", "app.ts"), "utf8")).toBe("export const value = 1;\n");

    const diffAfterDiscard = await client.call<{ files: { path: string }[] }>(
      `/projects/${project.id}/agent/discard`,
      { session: "live-sse", path: "src/other.ts" },
    );
    expect(diffAfterDiscard.files.map((f) => f.path)).toEqual(["src/app.ts"]);

    // 8. Apply (preview -> approve) reuses approved-patch.ts and leaves uncommitted changes in user's checkout!
    const headBeforeApply = await git(workspace, ["rev-parse", "HEAD"]);
    const previewApply = await client.call<{ previewId: string; files: { path: string }[]; applied: string | null }>(
      `/projects/${project.id}/agent/apply`,
      { session: "live-sse", approved: false },
    );
    expect(previewApply.applied).toBeNull();
    expect(previewApply.files.map((f) => f.path)).toEqual(["src/app.ts"]);

    const applied = await client.call<{ previewId: string; applied: string | null }>(
      `/projects/${project.id}/agent/apply`,
      { session: "live-sse", approved: true, previewId: previewApply.previewId },
    );
    expect(applied.applied).toBeTruthy();
    expect(await readFile(join(workspace, "src", "app.ts"), "utf8")).toBe("export const value = 2;\n");
    // Must NOT commit!
    expect(await git(workspace, ["rev-parse", "HEAD"])).toBe(headBeforeApply);

    // 9. Publish (reusing GitHub connection + separate branch & PR tokens + approvals)
    await client.call(`/projects/${project.id}/github-connect`, { remote: "origin", repository: "acme/demo" });
    await client.call(`/projects/${project.id}/github-branch-credential`, { token: "github_pat_branch_token_1234567890abcdef" });
    await client.call(`/projects/${project.id}/github-pr-credential`, { token: "github_pat_pr_token_1234567890abcdef1234" });

    const branchPreview = await client.call<{ approval: string; head: string }>(
      `/projects/${project.id}/agent/publish`,
      { session: "live-sse", step: "branch-preview", base: "main", head: started.branch, message: "Update value to 2" },
    );
    const branchPublished = await client.call<{ commitSha: string; head: string }>(
      `/projects/${project.id}/agent/publish`,
      {
        session: "live-sse",
        step: "branch-publish",
        base: "main",
        head: started.branch,
        message: "Update value to 2",
        approved: true,
        approval: branchPreview.approval,
      },
    );
    expect(branchPublished.commitSha).toBe(createdCommit);

    const prPreview = await client.call<{ approval: string; body: string }>(
      `/projects/${project.id}/agent/publish`,
      {
        session: "live-sse",
        step: "pr-preview",
        base: "main",
        head: started.branch,
        title: "Update value to 2",
        body: "Changes verified by agent.",
        draft: false,
      },
    );
    const prPublished = await client.call<{ pullNumber: number; pullUrl: string }>(
      `/projects/${project.id}/agent/publish`,
      {
        session: "live-sse",
        step: "pr-publish",
        base: "main",
        head: started.branch,
        title: "Update value to 2",
        body: "Changes verified by agent.",
        draft: false,
        approved: true,
        approval: prPreview.approval,
      },
    );
    expect(prPublished.pullNumber).toBe(42);
    expect(prPublished.pullUrl).toBe("https://github.com/acme/demo/pull/42");
    expect(githubCalls.some((c) => c.auth === "Bearer github_pat_branch_token_1234567890abcdef")).toBe(true);
    expect(githubCalls.some((c) => c.auth === "Bearer github_pat_pr_token_1234567890abcdef1234")).toBe(true);

    // 10. Rename, archive (keeps worktree), unarchive, delete (removes worktree & branch)
    await client.call(`/projects/${project.id}/agent/session`, { session: "live-sse", action: "rename", title: "Renamed title" });
    await client.call(`/projects/${project.id}/agent/session`, { session: "live-sse", action: "archive" });
    expect((await client.call<unknown[]>(`/projects/${project.id}/agent/sessions`)).length).toBe(0);
    expect((await client.call<unknown[]>(`/projects/${project.id}/agent/sessions?includeArchived=true`)).length).toBe(1);
    expect((await stat(started.worktreePath)).isDirectory()).toBe(true);

    const badDelete = await client.request(`/projects/${project.id}/agent/session`, { session: "live-sse", action: "delete" });
    expect(badDelete.status).toBe(400);

    await client.call(`/projects/${project.id}/agent/session`, { session: "live-sse", action: "delete", confirm: true });
    expect(await stat(started.worktreePath).then(() => true, () => false)).toBe(false);
    expect(await git(workspace, ["branch", "--list", started.branch])).toBe("");

    // 11. Read-only brain refuses mutating agent endpoints
    const roClient = apiClient(readonlyApi.url);
    const roRes = await roClient.request("/projects", {
      title: "Ro", workspace, scopes: ["src"], provider: "openai", model: "api-agent-model",
    });
    expect(roRes.status).toBe(403);
  } finally {
    await api.stop();
    await readonlyApi.stop();
    await rm(root, { recursive: true, force: true });
  }
});

test("HTTP plan mode approval and abort endpoints work cleanly", async () => {
  const root = await mkdtemp(join(tmpdir(), "okb-api-agent-plan-"));
  const workspace = join(root, "repo");
  const bundle = join(root, "bundle");
  await mkdir(bundle, { recursive: true });
  await initRepo(workspace);

  const models = createModels();
  const faux = fauxProvider({ provider: "openai", models: [{ id: "api-plan-model" }] });
  models.setProvider(faux.provider);

  const api = createApiServer({
    bundle,
    port: 0,
    token: ownerToken,
    coding: { stateDir: join(root, "projects"), models },
  });

  try {
    const client = apiClient(api.url);
    const project = await client.call<{ id: string }>("/projects", {
      title: "Plan Demo",
      workspace,
      scopes: ["src"],
      provider: "openai",
      model: "api-plan-model",
    });
    await client.call(`/projects/${project.id}/agent/consent`, { consented: true });

    faux.setResponses([
      () => fauxAssistantMessage(
        fauxToolCall(submitPlanToolName, {
          title: "Bump value",
          summary: "Change value from 1 to 9.",
          steps: ["Edit src/app.ts"],
          files: ["src/app.ts"],
        }, { id: "http-plan-1" }),
        { stopReason: "toolUse" },
      ),
      () => fauxAssistantMessage(
        fauxToolCall("edit", {
          path: "src/app.ts",
          edits: [{ oldText: "export const value = 1;", newText: "export const value = 9;" }],
        }, { id: "http-edit-1" }),
        { stopReason: "toolUse" },
      ),
      () => fauxAssistantMessage("Implemented approved plan."),
    ]);

    const started = await client.call<{ session: string; status: string }>(
      `/projects/${project.id}/agent/start`,
      { session: "plan-http", mode: "plan", prompt: "Plan bumping value", wait: true },
    );
    expect(started.status).toBe("needs_approval");

    const approved = await client.call<{ mode: string; status: string }>(
      `/projects/${project.id}/agent/message`,
      { session: "plan-http", action: "approve_plan", wait: true },
    );
    expect(approved.mode).toBe("agent");
    expect(approved.status).toBe("ready_for_review");

    // Abort an active turn cleanly
    const startedTurn = Promise.withResolvers<void>();
    faux.setResponses([
      (_input, options) => new Promise((resolve) => {
        startedTurn.resolve();
        const cancel = () => resolve(fauxAssistantMessage("Aborted", { stopReason: "aborted" }));
        if (options?.signal?.aborted) cancel();
        else options?.signal?.addEventListener("abort", cancel, { once: true });
      }),
    ]);
    await client.call(`/projects/${project.id}/agent/message`, {
      session: "plan-http",
      prompt: "Long running message",
    });
    await startedTurn.promise;
    const aborted = await client.call<{ status: string }>(
      `/projects/${project.id}/agent/abort`,
      { session: "plan-http" },
    );
    expect(["ready_for_review", "interrupted"]).toContain(aborted.status);
  } finally {
    await api.stop();
    await rm(root, { recursive: true, force: true });
  }
});
