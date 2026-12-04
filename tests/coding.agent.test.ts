import { afterEach, beforeEach, expect, test } from "bun:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  getCurrentTools,
  type FauxModelDefinition,
  type TranscriptContext,
} from "@earendil-works/pi-ai";
import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  agentActor,
  createConfinedExecutionEnv,
  deleteAgentSession,
  evaluateConsent,
  gitLastCommitToolName,
  isPublishingCommand,
  mapChecksToolName,
  mapFactsToolName,
  mapSearchToolName,
  openAgentHandle,
  planDockerAgentCommand,
  prepareAgentOrchestration,
  prepareScrubbedShellEnv,
  runAgentOrchestration,
  runAgentSession,
  submitPlanToolName,
  type RunAgentResult,
} from "../src/core/coding/agent/index.ts";
import { importRepository } from "../src/core/coding/atlas/import.ts";
import { planOrchestration } from "../src/core/coding/orchestrator.ts";
import { mcpOps } from "../src/mcp/server.ts";

let tempRoot: string;
let workspace: string;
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
  if (status !== 0) {
    throw new Error(`git ${args.join(" ")} failed (${status}): ${stderr}`);
  }
  return stdout.trim();
}

async function initGitRepo(dir: string): Promise<string> {
  await mkdir(dir, { recursive: true });
  await git(dir, ["init", "-b", "main"]);
  await git(dir, ["config", "user.name", "Test User"]);
  await git(dir, ["config", "user.email", "test@example.com"]);
  await mkdir(join(dir, "src"), { recursive: true });
  await mkdir(join(dir, "tests"), { recursive: true });
  await writeFile(join(dir, "README.md"), "# Demo repo\n");
  await writeFile(join(dir, "package.json"), JSON.stringify({
    name: "demo-repo",
    scripts: { test: "echo tests-ok", typecheck: "echo types-ok" },
  }, null, 2) + "\n");
  await writeFile(join(dir, "src", "date.ts"), "export function parseDate(input: string): string {\n  return input.trim();\n}\n");
  await writeFile(join(dir, "tests", "date.test.ts"), "import { parseDate } from '../src/date';\nconsole.log(parseDate('2026-01-01'));\n");
  await writeFile(join(dir, ".env"), "SECRET_TOKEN=super-secret-env-value\n");
  await writeFile(join(dir, "package-lock.json"), "{ \"lockfileVersion\": 3 }\n");
  await mkdir(join(dir, "node_modules", "pkg"), { recursive: true });
  await writeFile(join(dir, "node_modules", "pkg", "index.js"), "module.exports = 1;\n");
  await git(dir, ["add", "README.md", "package.json", "src/date.ts", "tests/date.test.ts", "package-lock.json"]);
  await git(dir, ["commit", "-m", "Initial commit"]);
  return git(dir, ["rev-parse", "HEAD"]);
}

function makeProvider(provider = "openai", model = "agent-test-model", limits: Omit<FauxModelDefinition, "id"> = {}) {
  const models = createModels();
  const faux = fauxProvider({ provider, models: [{ id: model, ...limits }] });
  models.setProvider(faux.provider);
  return { models, faux };
}

beforeEach(async () => {
  tempRoot = await mkdtemp(join(tmpdir(), "okb-agent-test-"));
  workspace = join(tempRoot, "repo");
  stateDir = join(tempRoot, "state");
  atlasDir = join(tempRoot, "atlas");
  await initGitRepo(workspace);
});

afterEach(async () => {
  await rm(tempRoot, { recursive: true, force: true });
});

test("worktree isolation keeps uncommitted checkout edits out and supports diff, discard, archive, and delete", async () => {
  const { models, faux } = makeProvider();
  await writeFile(join(workspace, "src", "date.ts"), "export const dirtyCheckout = true;\n");
  await writeFile(join(workspace, "untracked.txt"), "not committed\n");

  let observedContent = "";
  faux.setResponses([
    () => fauxAssistantMessage(fauxToolCall("read", { path: "src/date.ts" }, { id: "r1" }), { stopReason: "toolUse" }),
    (ctx) => {
      const toolResult = ctx.messages.findLast((m) => m.role === "toolResult");
      observedContent = toolResult && toolResult.role === "toolResult"
        ? toolResult.content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join("")
        : "";
      return fauxAssistantMessage([
        fauxToolCall("edit", {
          path: "src/date.ts",
          edits: [{ oldText: "return input.trim();", newText: "return input.trim().toUpperCase();" }],
        }, { id: "e1" }),
        fauxToolCall("write", { path: "src/helper.ts", content: "export const ok = true;\n" }, { id: "w1" }),
      ], { stopReason: "toolUse" });
    },
    () => fauxAssistantMessage("Updated src/date.ts and added src/helper.ts."),
  ]);

  const result = await runAgentSession(
    {
      workspace,
      session: "fix-date",
      requestId: "req-1",
      provider: "openai",
      model: "agent-test-model",
      prompt: "Fix date parsing\nMake it uppercase",
      consent: true,
    },
    { stateDir, models },
  );

  expect(result.status).toBe("done");
  expect(result.branch).toMatch(/^okb\/fix-date-parsing-[0-9a-f]{4}$/);
  expect(observedContent).toContain("return input.trim();");
  expect(observedContent).not.toContain("dirtyCheckout");
  expect(await readFile(join(workspace, "src", "date.ts"), "utf8")).toBe("export const dirtyCheckout = true;\n");
  expect(result.diff.hasChanges).toBe(true);
  expect(result.diff.files.map((f) => f.path).sort()).toEqual(["src/date.ts", "src/helper.ts"]);
  expect(result.diff.diff).toContain("return input.trim().toUpperCase();");
  expect(result.diff.diff).toContain("new file mode 100644");

  const handle = await openAgentHandle(
    { workspace, session: "fix-date", provider: "openai", model: "agent-test-model" },
    { stateDir, models },
    false,
  );
  try {
    const inspected = await handle.inspect();
    expect(inspected.dirtyCheckout).toBe(true);
    expect(inspected.status).toBe("ready_for_review");
    expect(inspected.title).toBe("Fix date parsing");

    const afterOneDiscard = await handle.discard("src/helper.ts");
    expect(afterOneDiscard.files.map((f) => f.path)).toEqual(["src/date.ts"]);

    await handle.setArchived(true);
    expect((await handle.inspect()).archived).toBe(true);
    expect((await stat(result.worktreePath)).isDirectory()).toBe(true);

    const afterAllDiscard = await handle.discard();
    expect(afterAllDiscard.hasChanges).toBe(false);
    expect((await handle.inspect()).status).toBe("done");
  } finally {
    await handle.close();
  }

  await deleteAgentSession({ workspace, session: "fix-date", stateDir });
  expect(await stat(result.worktreePath).then(() => true, () => false)).toBe(false);
  const branches = await git(workspace, ["branch", "--list", result.branch]);
  expect(branches).toBe("");
});

test("confined environment refuses paths outside the copy, symlinks escaping, out-of-scope paths, and excludedPath files", async () => {
  const outsideFile = join(tempRoot, "outside-secret.txt");
  await writeFile(outsideFile, "top-secret-outside\n");
  const outsideDir = join(tempRoot, "outside-dir");
  await mkdir(outsideDir, { recursive: true });
  await writeFile(join(outsideDir, "file.txt"), "outside-dir-secret\n");

  const wtDir = join(tempRoot, "wt-confined");
  await mkdir(join(wtDir, "src"), { recursive: true });
  await writeFile(join(wtDir, "src", "ok.ts"), "export const ok = 1;\n");
  await writeFile(join(wtDir, "README.md"), "readme\n");
  await writeFile(join(wtDir, ".env"), "KEY=val\n");
  await writeFile(join(wtDir, "package-lock.json"), "{}\n");
  await writeFile(join(wtDir, "src", "secrets.json"), "{}\n");
  await writeFile(join(wtDir, "src", "cert.pem"), "PEM\n");
  await mkdir(join(wtDir, "node_modules", "dep"), { recursive: true });
  await writeFile(join(wtDir, "node_modules", "dep", "a.js"), "1\n");
  if (process.platform !== "win32") {
    await symlink(outsideFile, join(wtDir, "src", "escape-link.txt"));
    await symlink(outsideDir, join(wtDir, "src", "escape-dir"));
    await symlink(join(wtDir, ".env"), join(wtDir, "src", "link-to-env.txt"));
    await symlink(join(wtDir, "README.md"), join(wtDir, "src", "link-to-readme.txt"));
    await symlink(join(tempRoot, "does-not-exist"), join(wtDir, "src", "dangling-link.txt"));
  }

  const { env } = await createConfinedExecutionEnv({
    worktreeRoot: wtDir,
    permittedScopes: ["src"],
    projectHomeDir: join(stateDir, "home"),
    sessionTmpDir: join(stateDir, "tmp"),
    commandPolicy: "ask",
  });

  const refusedCases: Array<[string, RegExp]> = [
    ["~/secret.txt", /path confinement/i],
    ["~", /path confinement/i],
    [outsideFile, /path confinement/i],
    ["../outside-secret.txt", /path confinement/i],
    ["src/../../outside-secret.txt", /path confinement/i],
    [`file://${outsideFile}`, /path confinement/i],
    ["README.md", /permitted directories/i],
    [".env", /excludedPath/i],
    ...(process.platform !== "win32" ? [
      ["src/escape-link.txt", /symlink confinement/i] as [string, RegExp],
      ["src/escape-dir/new-file.txt", /symlink confinement/i] as [string, RegExp],
      ["src/dangling-link.txt", /symlink confinement/i] as [string, RegExp],
      ["src/link-to-readme.txt", /permitted directories/i] as [string, RegExp],
      ["src/link-to-env.txt", /excludedPath/i] as [string, RegExp],
    ] : []),
    ["package-lock.json", /excludedPath/i],
    ["src/secrets.json", /excludedPath/i],
    ["src/cert.pem", /excludedPath/i],
    ["node_modules/dep/a.js", /excludedPath/i],
  ];

  if (process.platform === "darwin" || process.platform === "win32") {
    refusedCases.push([".ENV", /excludedPath/i], ["SRC/SECRETS.JSON", /excludedPath/i]);
  }

  for (const [target, rulePattern] of refusedCases) {
    const readRes = await env.readTextFile(target, BACKGROUND_CONTEXT);
    expect(readRes.ok, `expected read refusal for ${target}`).toBe(false);
    if (!readRes.ok) expect(readRes.error.message).toMatch(rulePattern);

    const writeRes = await env.writeFile(target, "attempt", BACKGROUND_CONTEXT);
    expect(writeRes.ok, `expected write refusal for ${target}`).toBe(false);
    if (!writeRes.ok) expect(writeRes.error.message).toMatch(rulePattern);
  }

  const allowedRead = await env.readTextFile("src/ok.ts", BACKGROUND_CONTEXT);
  expect(allowedRead.ok).toBe(true);
  if (allowedRead.ok) expect(allowedRead.value).toBe("export const ok = 1;\n");

  const allowedWrite = await env.writeFile("src/nested/created.ts", "export const created = 2;\n", BACKGROUND_CONTEXT);
  expect(allowedWrite.ok).toBe(true);
  expect(await readFile(join(wtDir, "src", "nested", "created.ts"), "utf8")).toBe("export const created = 2;\n");

  const { models, faux } = makeProvider();
  const toolErrors: string[] = [];
  faux.setResponses([
    () => fauxAssistantMessage([
      fauxToolCall("read", { path: "../outside-secret.txt" }, { id: "bad-outside" }),
      fauxToolCall("read", { path: "package-lock.json" }, { id: "bad-lock" }),
      fauxToolCall("edit", { path: "package-lock.json", edits: [{ oldText: "3", newText: "4" }] }, { id: "bad-edit" }),
    ], { stopReason: "toolUse" }),
    (ctx) => {
      for (const message of ctx.messages) {
        if (message.role === "toolResult" && message.isError) {
          toolErrors.push(message.content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join(""));
        }
      }
      return fauxAssistantMessage("Refusals observed.");
    },
  ]);

  const run = await runAgentSession(
    {
      workspace,
      session: "confined-tool-check",
      requestId: "req-1",
      provider: "openai",
      model: "agent-test-model",
      prompt: "Attempt forbidden reads",
      scopes: ["src"],
      consent: true,
    },
    { stateDir, models },
  );
  expect(run.status).toBe("done");
  expect(toolErrors.length).toBe(3);
  expect(toolErrors.some((msg) => /path confinement/i.test(msg))).toBe(true);
  expect(toolErrors.filter((msg) => /excludedPath/i.test(msg)).length).toBe(2);
});

test("scrubbed shell strips all credentials, uses per-project HOME and per-session TMPDIR, and disables git credential helpers", async () => {
  const projectHomeDir = join(stateDir, "proj-home");
  const sessionTmpDir = join(stateDir, "sess-tmp");
  const scrubbed = await prepareScrubbedShellEnv({
    projectHomeDir,
    sessionTmpDir,
    sourceEnv: {
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      LANG: "en_US.UTF-8",
      LC_ALL: "en_US.UTF-8",
      TERM: "xterm-256color",
      USER: "tester",
      OPENAI_API_KEY: "sk-openai-secret",
      ANTHROPIC_API_KEY: "sk-ant-secret",
      GEMINI_API_KEY: "gemini-secret",
      OPENROUTER_API_KEY: "or-secret",
      GH_TOKEN: "ghp_secret",
      GITHUB_TOKEN: "github_pat_secret",
      SSH_AUTH_SOCK: "/tmp/ssh-agent.sock",
      AWS_ACCESS_KEY_ID: "AKIASECRET",
      AWS_SECRET_ACCESS_KEY: "aws-secret",
      OKB_SERVE_TOKEN: "okb-server-secret",
      OKB_TOKEN: "okb-token-secret",
    },
  });

  expect(scrubbed.HOME).toBe(projectHomeDir);
  expect(scrubbed.TMPDIR).toBe(sessionTmpDir);
  expect(scrubbed.GIT_TERMINAL_PROMPT).toBe("0");
  expect(scrubbed.GIT_CONFIG_NOSYSTEM).toBe("1");
  expect(scrubbed.GIT_CONFIG_GLOBAL).toBe(join(projectHomeDir, ".gitconfig"));
  for (const forbidden of [
    "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY", "OPENROUTER_API_KEY",
    "GH_TOKEN", "GITHUB_TOKEN", "SSH_AUTH_SOCK", "AWS_ACCESS_KEY_ID",
    "AWS_SECRET_ACCESS_KEY", "OKB_SERVE_TOKEN", "OKB_TOKEN",
  ]) {
    expect(scrubbed[forbidden]).toBeUndefined();
  }

  const { models, faux } = makeProvider();
  let shellOutput = "";
  faux.setResponses([
    () => fauxAssistantMessage(
      fauxToolCall("bash", { command: "env; echo '---GIT---'; git config --global --list" }, { id: "env-check" }),
      { stopReason: "toolUse" },
    ),
    (ctx) => {
      const tr = ctx.messages.findLast((m) => m.role === "toolResult");
      shellOutput = tr && tr.role === "toolResult"
        ? tr.content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join("")
        : "";
      return fauxAssistantMessage("Checked env.");
    },
  ]);

  const approved = new Set(["env; echo '---GIT---'; git config --global --list"]);
  const run = await runAgentSession(
    {
      workspace,
      session: "scrubbed-shell",
      requestId: "req-1",
      provider: "openai",
      model: "agent-test-model",
      prompt: "Inspect shell env",
      commandPolicy: "ask",
      consent: true,
    },
    {
      stateDir,
      models,
      approvedCommands: () => approved,
      sourceEnv: {
        ...process.env,
        OPENAI_API_KEY: "sk-leaked-openai",
        ANTHROPIC_API_KEY: "sk-leaked-anthropic",
        GH_TOKEN: "ghp_leaked_token",
        GITHUB_TOKEN: "ghp_leaked_github",
        SSH_AUTH_SOCK: "/tmp/leaked-ssh.sock",
        AWS_SECRET_ACCESS_KEY: "leaked-aws-secret",
        OKB_SERVE_TOKEN: "leaked-okb-serve-token",
      },
    },
  );

  expect(run.status).toBe("done");
  expect(shellOutput).not.toContain("sk-leaked-openai");
  expect(shellOutput).not.toContain("sk-leaked-anthropic");
  expect(shellOutput).not.toContain("ghp_leaked_token");
  expect(shellOutput).not.toContain("ghp_leaked_github");
  expect(shellOutput).not.toContain("leaked-ssh.sock");
  expect(shellOutput).not.toContain("leaked-aws-secret");
  expect(shellOutput).not.toContain("leaked-okb-serve-token");
  expect(shellOutput).toContain("GIT_TERMINAL_PROMPT=0");
  expect(shellOutput).toContain("GIT_CONFIG_NOSYSTEM=1");
  expect(shellOutput).toContain("credential.helper=");
});

test("command policy enforces exact matching, compound rejection, publishing refusal, long-wait approvals, and Docker automatic checks", async () => {
  // Publishing command checks across every mode and shell form
  for (const cmd of [
    "git push",
    "git push origin main",
    "git -C . push --force",
    "echo ok && git push",
    "bash -c 'git push origin main'",
    "$(git push)",
    "gh pr create --title test",
    "npm publish",
    "bun publish",
    "cargo publish",
    "docker push my/img:latest",
  ]) {
    expect(isPublishingCommand(cmd).refused, `expected refusal for ${cmd}`).toBe(true);
  }
  for (const safe of ["bun test", "git status", "git diff", "echo pushing", "grep push src/date.ts"]) {
    expect(isPublishingCommand(safe).refused, `expected allowed for ${safe}`).toBe(false);
  }

  // Automatic mode refused without Docker worker
  await expect(
    runAgentSession(
      {
        workspace,
        session: "no-docker",
        requestId: "req-1",
        provider: "openai",
        model: "agent-test-model",
        prompt: "Test automatic",
        commandPolicy: "automatic",
        consent: true,
      },
      { stateDir, models: makeProvider().models },
    ),
  ).rejects.toThrow("Docker worker");

  // Docker agent command planner verifies all hardening flags from docker-worker.ts
  const planned = planDockerAgentCommand(
    { image: "sha256:" + "a".repeat(64), network: "none" },
    "/var/lib/okbrain/worktrees/s1",
    "bun test",
    { uid: 1000, gid: 1000 },
  );
  expect(planned.argv).toContain("--read-only");
  expect(planned.argv).toContain("--cap-drop");
  expect(planned.argv).toContain("ALL");
  expect(planned.argv).toContain("no-new-privileges");
  expect(planned.argv).toContain("--pids-limit");
  expect(planned.argv).toContain("--cpus");
  expect(planned.argv).toContain("--memory");
  expect(planned.argv).toContain("--network");
  expect(planned.argv).toContain("none");
  expect(planned.argv).toContain("type=bind,source=/var/lib/okbrain/worktrees/s1,target=/workspace,bind-recursive=disabled");

  // Live long-wait beforeTool approval: allow_once, allow_always (exact match only!), compound rejected without approval, deny with note, and git push refused
  const { models, faux } = makeProvider();
  const approvedSet = new Set<string>();
  const prompted: string[] = [];
  let capturedResults: { id: string; text: string; isError: boolean }[] = [];

  faux.setResponses([
    () => fauxAssistantMessage([
      fauxToolCall("bash", { command: "git push origin main" }, { id: "c-push" }),
      fauxToolCall("bash", { command: "echo first-once" }, { id: "c-once" }),
    ], { stopReason: "toolUse" }),
    () => fauxAssistantMessage([
      fauxToolCall("bash", { command: "echo always-cmd" }, { id: "c-always-1" }),
    ], { stopReason: "toolUse" }),
    () => fauxAssistantMessage([
      fauxToolCall("bash", { command: "echo always-cmd" }, { id: "c-always-2" }),
      fauxToolCall("bash", { command: "echo always-cmd && echo compound" }, { id: "c-compound" }),
    ], { stopReason: "toolUse" }),
    (ctx) => {
      capturedResults = ctx.messages
        .filter((m) => m.role === "toolResult")
        .map((m) => ({
          id: m.toolCallId,
          isError: m.isError,
          text: m.content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join(""),
        }));
      return fauxAssistantMessage("All command policy checks completed.");
    },
  ]);

  let handleRef: Awaited<ReturnType<typeof openAgentHandle>> | undefined;
  handleRef = await openAgentHandle(
    {
      workspace,
      session: "policy-live",
      provider: "openai",
      model: "agent-test-model",
      commandPolicy: "ask",
    },
    {
      stateDir,
      models,
      approvedCommands: () => approvedSet,
      onAlwaysAllow: (cmd) => { approvedSet.add(cmd); },
      onApprovalRequested: (pending) => {
        prompted.push(`${pending.toolCallId}:${pending.command}`);
        // Confirm beforeTool waits cleanly before receiving a delayed async decision
        setTimeout(() => {
          if (pending.toolCallId === "c-once") {
            void handleRef!.decideApproval("c-once", "allow_once");
          } else if (pending.toolCallId === "c-always-1") {
            void handleRef!.decideApproval("c-always-1", "allow_always");
          } else if (pending.toolCallId === "c-compound") {
            void handleRef!.decideApproval("c-compound", "deny", "No compound shell commands");
          }
        }, 60);
      },
    },
    true,
  );

  try {
    const sub = await handleRef.submitMessage({ requestId: "policy-1", prompt: "Test command policy" });
    const settled = await sub.wait();
    expect(settled.status).toBe("done");

    // c-always-2 ran WITHOUT prompting because c-always-1 was saved via allow_always!
    expect(prompted).toEqual([
      "c-once:echo first-once",
      "c-always-1:echo always-cmd",
      "c-compound:echo always-cmd && echo compound",
    ]);
    expect(approvedSet.has("echo always-cmd")).toBe(true);
    expect(approvedSet.has("echo first-once")).toBe(false);

    const byId = new Map(capturedResults.map((r) => [r.id, r]));
    expect(byId.get("c-push")?.isError).toBe(true);
    expect(byId.get("c-push")?.text).toContain("publishing policy");
    expect(byId.get("c-once")?.isError).toBe(false);
    expect(byId.get("c-once")?.text).toContain("first-once");
    expect(byId.get("c-always-1")?.isError).toBe(false);
    expect(byId.get("c-always-2")?.isError).toBe(false);
    expect(byId.get("c-compound")?.isError).toBe(true);
    expect(byId.get("c-compound")?.text).toContain("No compound shell commands");
  } finally {
    await handleRef.close();
  }
});

test("allow_approved policy auto-runs exact recorded checks from the repository map and asks for anything else", async () => {
  await importRepository({ workspace }, { stateDir: atlasDir });
  const { models, faux } = makeProvider();
  const asked: string[] = [];

  faux.setResponses([
    () => fauxAssistantMessage([
      fauxToolCall("map_checks", {}, { id: "mc-1" }),
      fauxToolCall("map_search", { query: "parseDate" }, { id: "ms-1" }),
      fauxToolCall("map_facts", { paths: ["src/date.ts"] }, { id: "mf-1" }),
      fauxToolCall("git_last_commit", {}, { id: "gc-1" }),
    ], { stopReason: "toolUse" }),
    (ctx) => {
      const checksMsg = ctx.messages.find((m) => m.role === "toolResult" && m.toolCallId === "mc-1");
      const checksText = checksMsg && checksMsg.role === "toolResult"
        ? checksMsg.content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join("")
        : "";
      const parsed = JSON.parse(checksText) as { checks: { command: string }[] };
      const recordedTestCmd = parsed.checks.find((c) => c.command.includes("test"))?.command ?? "npm run test";
      return fauxAssistantMessage([
        fauxToolCall("bash", { command: recordedTestCmd }, { id: "run-recorded" }),
        fauxToolCall("bash", { command: `${recordedTestCmd} && echo extra` }, { id: "run-unapproved" }),
      ], { stopReason: "toolUse" });
    },
    () => fauxAssistantMessage("Inspected map and ran checks."),
  ]);

  let handleRef: Awaited<ReturnType<typeof openAgentHandle>> | undefined;
  handleRef = await openAgentHandle(
    {
      workspace,
      session: "atlas-checks",
      provider: "openai",
      model: "agent-test-model",
      commandPolicy: "allow_approved",
    },
    {
      stateDir,
      models,
      atlas: { stateDir: atlasDir },
      onApprovalRequested: (pending) => {
        asked.push(pending.toolCallId);
        setTimeout(() => {
          void handleRef!.decideApproval(pending.toolCallId, "deny", "Compound command not approved");
        }, 20);
      },
    },
    true,
  );

  try {
    const sub = await handleRef.submitMessage({ requestId: "atlas-1", prompt: "Inspect map and run tests" });
    const settled = await sub.wait();
    expect(settled.status).toBe("done");
    expect(asked).toEqual(["run-unapproved"]);

    const view = await handleRef.conversation.context(BACKGROUND_CONTEXT);
    const searchRes = view.entries
      .flatMap((e) => e.model ?? [])
      .find((m) => m.role === "toolResult" && m.toolCallId === "ms-1");
    const searchText = searchRes && searchRes.role === "toolResult"
      ? searchRes.content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join("")
      : "";
    expect(searchText).toContain("src/date.ts");
    expect(searchText).not.toContain(".env");

    const commitRes = view.entries
      .flatMap((e) => e.model ?? [])
      .find((m) => m.role === "toolResult" && m.toolCallId === "gc-1");
    const commitText = commitRes && commitRes.role === "toolResult"
      ? commitRes.content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join("")
      : "";
    expect(commitText).toContain("Initial commit");
    expect(commitText).toContain("src/date.ts");
    expect(commitText).not.toContain("package-lock.json");

    const inspected = await handleRef.inspect();
    expect(inspected.checks.some((c) => c.actor === agentActor && c.toolCallId === "run-recorded")).toBe(true);
  } finally {
    await handleRef.close();
  }
});

test("plan mode terminates on submit_plan and approving switches to agent mode with the plan checklist", async () => {
  const { models, faux } = makeProvider();
  const seenTools: string[][] = [];
  const seenPrompts: string[] = [];

  faux.setResponses([
    (ctx: TranscriptContext) => {
      seenTools.push(getCurrentTools(ctx.messages).map((t) => t.name).sort());
      return fauxAssistantMessage(
        fauxToolCall(submitPlanToolName, {
          title: "Normalize date strings",
          summary: "Trim and uppercase dates in src/date.ts.",
          steps: ["Edit src/date.ts", "Verify output"],
          files: ["src/date.ts"],
          checks: ["echo tests-ok"],
        }, { id: "plan-1" }),
        { stopReason: "toolUse" },
      );
    },
    (ctx: TranscriptContext) => {
      seenTools.push(getCurrentTools(ctx.messages).map((t) => t.name).sort());
      seenPrompts.push(JSON.stringify(ctx.messages));
      return fauxAssistantMessage("Executed the approved plan.");
    },
  ]);

  const handle = await openAgentHandle(
    {
      workspace,
      session: "plan-session",
      provider: "openai",
      model: "agent-test-model",
      mode: "plan",
    },
    { stateDir, models },
    true,
  );

  try {
    const first = await handle.submitMessage({ requestId: "p-1", prompt: "Plan a change to date.ts" });
    const settled1 = await first.wait();
    expect(settled1.status).toBe("done");
    expect(faux.state.callCount).toBe(1);

    // Plan mode has read + map tools + submit_plan, NO write/edit/bash
    expect(seenTools[0]).toEqual([
      gitLastCommitToolName,
      mapChecksToolName,
      mapFactsToolName,
      mapSearchToolName,
      "read",
      submitPlanToolName,
    ].sort());

    const inspected1 = await handle.inspect();
    expect(inspected1.plan.status).toBe("proposed");
    expect(inspected1.status).toBe("needs_approval");

    await handle.decidePlan("approve", "Looks great", "p-2");
    const settled2 = await handle.resumePending("p-2");
    expect(settled2?.status).toBe("done");
    expect(faux.state.callCount).toBe(2);

    // Switched to agent mode with write/edit/bash and approved plan rendered in system prompt
    expect(seenTools[1]).toContain("write");
    expect(seenTools[1]).toContain("edit");
    expect(seenTools[1]).toContain("bash");
    expect(seenTools[1]).not.toContain(submitPlanToolName);
    expect(seenPrompts[0]).toContain("Normalize date strings");
    expect(seenPrompts[0]).toContain("1. Edit src/date.ts");
    expect((await handle.inspect()).plan.status).toBe("approved");
    expect((await handle.inspect()).mode).toBe("agent");
  } finally {
    await handle.close();
  }
});

test("killing the process mid-command resumes without repeating the command, while read replays safely", async () => {
  const counterFile = join(tempRoot, "command-runs.txt");
  const bashCounter = counterFile.replaceAll("\\", "/");
  const script = `
    import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
    import { runAgentSession } from "./src/core/coding/agent/index.ts";
    const { workspace, stateDir, bashCounter } = JSON.parse(process.argv.at(-1));
    const models = createModels();
    const faux = fauxProvider({ provider: "openai", models: [{ id: "agent-test-model" }] });
    models.setProvider(faux.provider);
    const cmd = \`echo ran >> "\${bashCounter}" && echo command-started && sleep 30\`;
    faux.setResponses([
      () => fauxAssistantMessage(fauxToolCall("bash", { command: cmd }, { id: "kill-cmd-1" }), { stopReason: "toolUse" }),
    ]);
    const keepAlive = setInterval(() => {}, 1000);
    try {
      await runAgentSession({
        workspace,
        session: "crash-cmd",
        requestId: "req-crash-1",
        provider: "openai",
        model: "agent-test-model",
        prompt: "Run a slow command",
        consent: true,
      }, {
        stateDir,
        models,
        approvedCommands: () => new Set([cmd]),
      });
    } finally {
      clearInterval(keepAlive);
    }
  `;

  const child = Bun.spawn(
    [process.execPath, "-e", script, "--", JSON.stringify({ workspace, stateDir, bashCounter })],
    { cwd: resolve(import.meta.dir, ".."), stdout: "ignore", stderr: "inherit" },
  );

  // Wait until the bash command has actually executed and written its side-effect line
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const content = await readFile(counterFile, "utf8").catch(() => "");
    if (content.includes("ran")) break;
    await Bun.sleep(40);
  }
  expect((await readFile(counterFile, "utf8")).trim()).toBe("ran");

  child.kill("SIGKILL");
  await child.exited;

  // Resume the session: the interrupted bash tool must surface as interrupted and NEVER run a second time
  const { models, faux } = makeProvider();
  let sawInterruptedResult = false;
  faux.setResponses([
    (ctx) => {
      const toolResult = ctx.messages.find((m) => m.role === "toolResult" && m.toolCallId === "kill-cmd-1");
      const text = toolResult && toolResult.role === "toolResult"
        ? toolResult.content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join("")
        : "";
      sawInterruptedResult = Boolean(toolResult?.role === "toolResult" && toolResult.isError && /interrupted/i.test(text));
      return fauxAssistantMessage("Observed that the command was interrupted and did not re-run.");
    },
  ]);

  const resumed = await runAgentSession(
    {
      workspace,
      session: "crash-cmd",
      requestId: "req-crash-1",
      provider: "openai",
      model: "agent-test-model",
    },
    { stateDir, models },
  );

  expect(resumed.status).toBe("done");
  expect(sawInterruptedResult).toBe(true);
  // Side-effect counter MUST STILL have only 1 line!
  const lines = (await readFile(counterFile, "utf8")).trim().split("\n");
  expect(lines).toEqual(["ran"]);
  expect(resumed.commands.some((c) => c.toolCallId === "kill-cmd-1" && c.status === "interrupted")).toBe(true);
}, 20_000);


test("killing the process mid-read safely replays the read tool on recovery", async () => {
  const readyFile = join(tempRoot, "read-started.txt");
  const script = `
    import { writeFileSync } from "node:fs";
    import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
    import { ConfinedExecutionEnv, runAgentSession } from "./src/core/coding/agent/index.ts";
    const { workspace, stateDir, readyFile } = JSON.parse(process.argv.at(-1));
    const models = createModels();
    const faux = fauxProvider({ provider: "openai", models: [{ id: "agent-test-model" }] });
    models.setProvider(faux.provider);
    faux.setResponses([
      () => fauxAssistantMessage(fauxToolCall("read", { path: "src/date.ts" }, { id: "kill-read-1" }), { stopReason: "toolUse" }),
    ]);
    const originalRead = ConfinedExecutionEnv.prototype.readBinaryFile;
    ConfinedExecutionEnv.prototype.readBinaryFile = async function (path, ctx) {
      if (String(path).endsWith("date.ts")) {
        writeFileSync(readyFile, "reading");
        await new Promise(() => {});
      }
      return originalRead.call(this, path, ctx);
    };
    const keepAlive = setInterval(() => {}, 1000);
    try {
      await runAgentSession({
        workspace,
        session: "crash-read",
        requestId: "req-read-1",
        provider: "openai",
        model: "agent-test-model",
        prompt: "Read src/date.ts",
        consent: true,
      }, { stateDir, models });
    } finally {
      clearInterval(keepAlive);
    }
  `;

  const child = Bun.spawn(
    [process.execPath, "-e", script, "--", JSON.stringify({ workspace, stateDir, readyFile })],
    { cwd: resolve(import.meta.dir, ".."), stdout: "ignore", stderr: "inherit" },
  );

  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const content = await readFile(readyFile, "utf8").catch(() => "");
    if (content === "reading") break;
    await Bun.sleep(40);
  }
  expect(await readFile(readyFile, "utf8")).toBe("reading");

  child.kill("SIGKILL");
  await child.exited;

  const { models, faux } = makeProvider();
  let sawFileContent = false;
  faux.setResponses([
    (ctx) => {
      const tr = ctx.messages.find((m) => m.role === "toolResult" && m.toolCallId === "kill-read-1");
      const text = tr && tr.role === "toolResult"
        ? tr.content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join("")
        : "";
      sawFileContent = Boolean(tr?.role === "toolResult" && !tr.isError && text.includes("export function parseDate"));
      return fauxAssistantMessage("Read replayed cleanly after restart.");
    },
  ]);

  const resumed = await runAgentSession(
    {
      workspace,
      session: "crash-read",
      requestId: "req-read-1",
      provider: "openai",
      model: "agent-test-model",
    },
    { stateDir, models },
  );
  expect(resumed.status).toBe("done");
  expect(sawFileContent).toBe(true);
}, 20_000);

test("restart while waiting for command approval re-prompts the same pending record and runs once approved", async () => {
  const { models, faux } = makeProvider();
  faux.setResponses([
    () => fauxAssistantMessage(fauxToolCall("bash", { command: "echo approved-after-restart" }, { id: "wait-1" }), { stopReason: "toolUse" }),
  ]);

  // First open: hits approval and closes cleanly without aborting the task
  const paused = await runAgentSession(
    {
      workspace,
      session: "restart-approval",
      requestId: "req-1",
      provider: "openai",
      model: "agent-test-model",
      prompt: "Run echo after approval",
      consent: true,
      pauseOnApproval: true,
    },
    { stateDir, models },
  );
  expect(paused.status).toBe("needs_approval");
  expect(paused.pendingApprovals).toHaveLength(1);
  expect(paused.pendingApprovals[0]?.toolCallId).toBe("wait-1");
  expect(paused.pendingApprovals[0]?.command).toBe("echo approved-after-restart");

  // Reopen WITHOUT deciding yet: must surface the exact same pending record without re-calling the model!
  const { models: models2, faux: faux2 } = makeProvider();
  const pausedAgain = await runAgentSession(
    {
      workspace,
      session: "restart-approval",
      requestId: "req-1",
      provider: "openai",
      model: "agent-test-model",
      pauseOnApproval: true,
    },
    { stateDir, models: models2 },
  );
  expect(pausedAgain.status).toBe("needs_approval");
  expect(pausedAgain.pendingApprovals[0]?.toolCallId).toBe("wait-1");
  expect(pausedAgain.pendingApprovals[0]?.requestedAt).toBe(paused.pendingApprovals[0]?.requestedAt);
  expect(faux2.state.callCount).toBe(0);

  // Reopen WITH approval: runs the command and finishes!
  let sawEcho = false;
  faux2.setResponses([
    (ctx) => {
      const tr = ctx.messages.find((m) => m.role === "toolResult" && m.toolCallId === "wait-1");
      const text = tr && tr.role === "toolResult" ? tr.content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join("") : "";
      sawEcho = text.includes("approved-after-restart");
      return fauxAssistantMessage("Command succeeded after restart.");
    },
  ]);

  const completed = await runAgentSession(
    {
      workspace,
      session: "restart-approval",
      requestId: "req-1",
      provider: "openai",
      model: "agent-test-model",
      approveToolCallId: "wait-1",
    },
    { stateDir, models: models2 },
  );
  expect(completed.status).toBe("done");
  expect(sawEcho).toBe(true);
  expect(completed.text).toBe("Command succeeded after restart.");
});

test("code_agent CLI runs end-to-end with the faux provider via Bun preload and stays excluded from MCP", async () => {
  // MCP never lists code_agent (untrusted or trusted)
  expect(mcpOps(false).some((op) => op.name === "code_agent")).toBe(false);
  expect(mcpOps(true).some((op) => op.name === "code_agent")).toBe(false);

  const preloadPath = join(tempRoot, "faux-preload.ts");
  const scriptFile = join(tempRoot, "faux-responses.json");
  await writeFile(scriptFile, JSON.stringify({ step: 0 }));

  await writeFile(preloadPath, `
import { readFileSync, writeFileSync } from "node:fs";
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";

const scriptPath = process.env.TEST_FAUX_STATE;
const faux = fauxProvider({ provider: "openai", models: [{ id: "cli-agent-model" }] });
faux.setResponses([
  () => {
    const state = JSON.parse(readFileSync(scriptPath, "utf8"));
    const step = state.step++;
    writeFileSync(scriptPath, JSON.stringify(state));
    if (step === 0) {
      return fauxAssistantMessage([
        fauxToolCall("edit", {
          path: "src/date.ts",
          edits: [{ oldText: "return input.trim();", newText: "return input.trim() + 'Z';" }],
        }, { id: "cli-edit-1" }),
        fauxToolCall("bash", { command: "echo cli-cmd-ran" }, { id: "cli-bash-1" }),
      ], { stopReason: "toolUse" });
    }
    return fauxAssistantMessage("CLI agent finished after approval.");
  },
  () => fauxAssistantMessage("CLI agent finished after approval."),
]);

Bun.plugin({
  name: "okb-cli-faux-provider",
  setup(build) {
    build.onLoad({ filter: /providers[\\\\/]openai\\.(js|ts)$/ }, () => ({
      contents: "export const openaiProvider = () => globalThis.__okbTestFauxProvider;",
      loader: "js",
    }));
  },
});
(globalThis as Record<string, unknown>).__okbTestFauxProvider = faux.provider;
`);

  const xdgData = join(tempRoot, "cli-xdg-data");
  const xdgConfig = join(tempRoot, "cli-xdg-config");
  const runCli = async (args: string[]) => {
    const child = Bun.spawn(
      [process.execPath, "--preload", preloadPath, "src/cli.ts", ...args],
      {
        cwd: resolve(import.meta.dir, ".."),
        env: {
          ...process.env,
          XDG_DATA_HOME: xdgData,
          XDG_CONFIG_HOME: xdgConfig,
          LOCALAPPDATA: xdgData,
          APPDATA: xdgConfig,
          OPENAI_API_KEY: "test-placeholder-key",
          TEST_FAUX_STATE: scriptFile,
        },
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const [stdout, stderr, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    return { stdout, stderr, code };
  };

  // Without --consent -> refused!
  const noConsent = await runCli([
    "code", "agent",
    "--workspace", workspace,
    "--session", "cli-sess",
    "--request-id", "cli-1",
    "--provider", "openai",
    "--model", "cli-agent-model",
    "--prompt", "Add UTC suffix",
    "--json",
  ]);
  expect(noConsent.code).toBe(1);
  expect(noConsent.stderr).toContain("--consent");

  // With --consent -> edits file and pauses on unapproved bash command
  const firstRun = await runCli([
    "code", "agent",
    "--workspace", workspace,
    "--session", "cli-sess",
    "--request-id", "cli-1",
    "--provider", "openai",
    "--model", "cli-agent-model",
    "--prompt", "Add UTC suffix",
    "--consent",
    "--json",
  ]);
  expect(firstRun.code, firstRun.stderr).toBe(0);
  const firstJson = JSON.parse(firstRun.stdout) as RunAgentResult;
  expect(firstJson.status).toBe("needs_approval");
  expect(firstJson.pendingApprovals[0]?.toolCallId).toBe("cli-bash-1");

  // Approve command and resume via CLI
  const resumedRun = await runCli([
    "code", "agent",
    "--workspace", workspace,
    "--session", "cli-sess",
    "--request-id", "cli-1",
    "--provider", "openai",
    "--model", "cli-agent-model",
    "--approve", "cli-bash-1",
    "--json",
  ]);
  expect(resumedRun.code, resumedRun.stderr).toBe(0);
  const resumedJson = JSON.parse(resumedRun.stdout) as RunAgentResult;
  expect(resumedJson.status).toBe("done");
  expect(resumedJson.text).toBe("CLI agent finished after approval.");
  expect(resumedJson.diff.diff).toContain("return input.trim() + 'Z';");

  // Inspect diff via CLI
  const diffRun = await runCli([
    "code", "agent",
    "--workspace", workspace,
    "--session", "cli-sess",
    "--provider", "openai",
    "--model", "cli-agent-model",
    "--diff",
    "--json",
  ]);
  expect(diffRun.code, diffRun.stderr).toBe(0);
  expect(JSON.parse(diffRun.stdout).diff.hasChanges).toBe(true);

  // User checkout is STILL untouched!
  expect(await readFile(join(workspace, "src", "date.ts"), "utf8")).not.toContain("+ 'Z'");

  // Delete session via CLI
  const deleteRun = await runCli([
    "code", "agent",
    "--workspace", workspace,
    "--session", "cli-sess",
    "--provider", "openai",
    "--model", "cli-agent-model",
    "--delete-session",
    "--json",
  ]);
  expect(deleteRun.code, deleteRun.stderr).toBe(0);
  expect(JSON.parse(deleteRun.stdout)).toEqual({ deleted: true, session: "cli-sess" });
}, 20_000);

test("consent helper requires fresh consent on provider, model, scope, or looser policy changes, while stricter policy applies immediately", () => {
  const base = {
    provider: "openai",
    model: "m1",
    scopes: ["src"],
    commandPolicy: "allow_approved" as const,
    consentedAt: "2026-12-04T00:00:00.000Z",
    actor: "owner",
  };
  expect(evaluateConsent({ provider: "openai", model: "m1", scopes: ["src"], commandPolicy: "allow_approved" }, null))
    .toEqual({ required: true, reasons: ["initial"], stricterPolicyOnly: false });
  expect(evaluateConsent({ provider: "openai", model: "m1", scopes: ["src"], commandPolicy: "allow_approved" }, base))
    .toEqual({ required: false, reasons: [], stricterPolicyOnly: false });
  expect(evaluateConsent({ provider: "openai", model: "m1", scopes: ["src"], commandPolicy: "ask" }, base))
    .toEqual({ required: false, reasons: [], stricterPolicyOnly: true });
  expect(evaluateConsent({ provider: "openai", model: "m1", scopes: ["src"], commandPolicy: "automatic" }, base))
    .toEqual({ required: true, reasons: ["command_policy"], stricterPolicyOnly: false });
  expect(evaluateConsent({ provider: "anthropic", model: "m2", scopes: ["."], commandPolicy: "allow_approved" }, base))
    .toEqual({ required: true, reasons: ["provider", "model", "scopes"], stricterPolicyOnly: false });
});

test("agent orchestration gives each work order its own isolated confined worktree and tool set", async () => {
  const mono = join(tempRoot, "monorepo");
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

  const monoAtlas = join(tempRoot, "mono-atlas");
  await importRepository({ workspace: mono }, { stateDir: monoAtlas });

  const { plan, input } = await planOrchestration(
    mono,
    "Update refreshToken across alphaRefreshToken validateRefreshToken refreshTokenSession betaRefreshToken cacheRefreshToken refreshTokenStore",
    "orch-1",
    { workers: 2, tokenBudget: 1500 },
    {
      session: { provider: "openai", model: "agent-test-model" },
      prices: () => undefined,
      credentialed: () => true,
    },
    { stateDir: monoAtlas },
  );
  expect(plan.mode).toBe("fan-out");
  expect(plan.orders.length).toBe(2);

  const prepared = await prepareAgentOrchestration({
    workspace: mono,
    projectKey: "mono-test",
    session: "orch-sess",
    stateDir,
    input,
  });
  expect(prepared.workOrders.length).toBe(2);
  expect(prepared.workOrders[0]!.agentScope.worktreePath).not.toBe(prepared.workOrders[1]!.agentScope.worktreePath);

  const { models, faux } = makeProvider();
  const crossScopeErrors: string[] = [];

  const handler = (ctx: TranscriptContext) => {
    const firstUser = ctx.messages.find((m) => m.role === "user");
    const content = typeof firstUser?.content === "string" ? firstUser.content : "";
    let parsed: { workOrder?: { scope?: string; id?: string } } = {};
    try { parsed = JSON.parse(content); } catch { /* synthesis prompt is plain text */ }
    if (!parsed.workOrder?.scope) {
      return fauxAssistantMessage("Combined work order report.");
    }
    const toolResults = ctx.messages.filter((m) => m.role === "toolResult");
    if (toolResults.length === 0) {
      const isAlpha = parsed.workOrder.scope === "packages/alpha";
      const ownFile = isAlpha ? "packages/alpha/auth.ts" : "packages/beta/cache.ts";
      const foreignFile = isAlpha ? "packages/beta/cache.ts" : "packages/alpha/auth.ts";
      return fauxAssistantMessage([
        fauxToolCall("write", { path: foreignFile, content: "forbidden\n" }, { id: `cross-${parsed.workOrder.id}` }),
        fauxToolCall("write", { path: ownFile, content: `// updated ${ownFile}\n` }, { id: `own-${parsed.workOrder.id}` }),
      ], { stopReason: "toolUse" });
    }
    for (const m of toolResults) {
      if (m.isError) {
        crossScopeErrors.push(m.content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join(""));
      }
    }
    return fauxAssistantMessage(`Worker report for ${parsed.workOrder.scope} complete.`);
  };
  faux.setResponses([handler, handler, handler, handler, handler]);

  const handle = await openAgentHandle(
    { workspace: mono, projectKey: "mono-test", session: "orch-sess", provider: "openai", model: "agent-test-model" },
    { stateDir, models, atlas: { stateDir: monoAtlas } },
    true,
  );
  try {
    const out = await runAgentOrchestration(handle, prepared);
    expect(out.receipt.status).toBe("done");
    expect(crossScopeErrors.length).toBe(2);
    expect(crossScopeErrors.every((msg) => /permitted directories/i.test(msg))).toBe(true);
    const allChanged = Object.values(out.diffs).flatMap((d) => d.files.map((f) => f.path)).sort();
    expect(allChanged).toEqual(["packages/alpha/auth.ts", "packages/beta/cache.ts"]);
    // User checkout untouched
    expect(await readFile(join(mono, "packages/alpha/auth.ts"), "utf8")).not.toContain("// updated");
  } finally {
    await handle.close();
    await prepared.cleanup();
  }
}, 20_000);
