// Phase 1 of the agent loop: Pi Durable's tools run in an isolated Git
// worktree, behind a confined environment, a command policy, and a scrubbed
// shell. These tests drive the real harness with a scripted faux provider:
// in-process for the runtime and the local API, and through the CLI with a
// Bun preload for the restart and kill cases.
import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, type Models, type TranscriptContext } from "@earendil-works/pi-ai";
import type { EntryRecord } from "@earendil-works/pi-durable";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createApiServer, type ApiServer } from "../src/api.ts";
import { scrubbedShellEnvironment } from "../src/core/coding/agent/confined-env.ts";
import { publishingCommand } from "../src/core/coding/agent/policy.ts";
import { AgentRuntime, type AgentRunResult, type AgentRuntimeOptions } from "../src/core/coding/agent/runtime.ts";
import { AgentConsentError, AgentError } from "../src/core/coding/agent/state.ts";
import { operations } from "../src/core/operations.ts";
import { createMcpServer } from "../src/mcp/server.ts";

setDefaultTimeout(60_000);

type Call = { tool: string; args: Record<string, unknown>; id?: string };
type Step = { text: string; echo?: boolean } | Call | { tools: Call[] };
type Script = (Step | ((context: TranscriptContext) => Step | Promise<Step>))[];

const repoRoot = resolve(import.meta.dir, "..");
const ownerToken = "agent-owner-test-token";
const original = "export const zone = \"local\";\n";

let root: string;
let checkout: string;
let stateDir: string;

function git(cwd: string, ...args: string[]): string {
  const result = Bun.spawnSync(["git", "-c", "user.name=okbrain test", "-c", "user.email=test@okbrain.invalid", "-c", "commit.gpgsign=false", ...args],
    { cwd, stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr.toString()}`);
  return result.stdout.toString();
}

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "okb-agent-")));
  checkout = join(root, "repo");
  stateDir = join(root, "state");
  await mkdir(join(checkout, "src"), { recursive: true });
  await mkdir(join(checkout, "config"));
  await writeFile(join(checkout, "src", "date.ts"), original);
  await writeFile(join(checkout, "config", "secrets.json"), "{\"token\":\"never-share\"}\n");
  await writeFile(join(checkout, ".env.example"), "TOKEN=never-share\n");
  await writeFile(join(root, "outside.txt"), "outside the copy\n");
  git(checkout, "init", "--quiet");
  if (process.platform !== "win32") await symlink(root, join(checkout, "src", "out"));
  git(checkout, "add", "--all");
  git(checkout, "commit", "--quiet", "-m", "First commit");
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
});

function lastToolResult(context: TranscriptContext): string {
  for (let index = context.messages.length - 1; index >= 0; index--) {
    const message = context.messages[index]!;
    if (message.role === "toolResult") return message.content.flatMap((block) => block.type === "text" ? [block.text] : []).join("\n");
  }
  return "";
}

/** A faux provider that answers request N with step N, counting the assistant messages already in the context. */
function scripted(script: Script): { models: Models; calls: () => number } {
  const models = createModels();
  const faux = fauxProvider({ provider: "openai", models: [
    { id: "faux-model", contextWindow: 200_000, maxTokens: 8_192 },
    { id: "faux-model-2", contextWindow: 200_000, maxTokens: 8_192 },
  ] });
  models.setProvider(faux.provider);
  const respond = async (context: TranscriptContext) => {
    const index = context.messages.filter((message) => message.role === "assistant").length;
    const entry = script[index] ?? { text: "Done." };
    const step = typeof entry === "function" ? await entry(context) : entry;
    if ("text" in step) return fauxAssistantMessage(step.echo ? `${step.text}\n${lastToolResult(context)}` : step.text);
    const calls = "tools" in step ? step.tools : [step];
    return fauxAssistantMessage(calls.map((call, position) => fauxToolCall(call.tool, call.args as never, { id: call.id ?? `call-${index}-${position}` })),
      { stopReason: "toolUse" });
  };
  faux.setResponses(Array.from({ length: 200 }, () => respond));
  return { models, calls: () => faux.state.callCount };
}

/** A file Git checked out into the copy. The copy follows the user's line-ending settings, so a Windows runner writes CRLF. */
async function checkedOut(path: string): Promise<string> {
  return (await readFile(path, "utf8")).replaceAll("\r\n", "\n");
}

function runtime(models: Models, options: Partial<AgentRuntimeOptions> = {}) {
  return new AgentRuntime({ stateDir, models, sourceEnv: { PATH: process.env.PATH ?? "" }, ...options });
}

function start(agent: AgentRuntime, message: string, options: Partial<Parameters<AgentRuntime["start"]>[0]> = {}) {
  return agent.start({ workspace: checkout, message, provider: "openai", model: "faux-model", consent: true, ...options }, { wait: true });
}

type ToolResult = { tool: string; error: boolean; text: string };

async function toolResults(agent: AgentRuntime, session: string): Promise<ToolResult[]> {
  const attachment = await agent.attach(checkout, session);
  try {
    return (attachment.snapshot.entries as EntryRecord[]).flatMap((entry) => {
      const message = entry.model?.[0];
      if (message?.role !== "toolResult") return [];
      return [{ tool: message.toolName, error: message.isError, text: message.content.flatMap((block) => block.type === "text" ? [block.text] : []).join("\n") }];
    });
  } finally {
    await attachment.stop();
  }
}

test("the agent edits an isolated copy on its own branch and leaves the checkout untouched", async () => {
  const { models } = scripted([
    { tool: "read", args: { path: "src/date.ts" } },
    { tool: "edit", args: { path: "src/date.ts", edits: [{ oldText: "\"local\"", newText: "\"UTC\"" }] } },
    { tool: "write", args: { path: "src/zone.test.ts", content: "export const checked = true;\n" } },
    { text: "Dates now read as UTC." },
  ]);
  const agent = runtime(models);
  try {
    const branchBefore = git(checkout, "rev-parse", "--abbrev-ref", "HEAD");
    const result = await start(agent, "Fix the date zone\nIt should be UTC.");
    expect(result).toMatchObject({ outcome: "done", text: "Dates now read as UTC.", status: "ready-for-review", changed: true, title: "Fix the date zone" });
    expect(result.session).toMatch(/^fix-the-date-zone-[0-9a-f]{4}$/u);
    expect(result.branch).toBe(`okb/${result.session}`);
    expect(result.worktree.startsWith(join(stateDir, ""))).toBe(true);
    expect(await checkedOut(join(result.worktree, "src", "date.ts"))).toBe("export const zone = \"UTC\";\n");
    expect(await readFile(join(checkout, "src", "date.ts"), "utf8")).toBe(original);
    expect(git(checkout, "status", "--porcelain")).toBe("");
    expect(git(checkout, "rev-parse", "--abbrev-ref", "HEAD")).toBe(branchBefore);

    const changes = await agent.changes(checkout, result.session);
    expect(changes.files.map(({ path }) => path).sort()).toEqual(["src/date.ts", "src/zone.test.ts"]);
    expect(changes).toMatchObject({ insertions: 2, deletions: 1, truncated: false, branch: result.branch });
    expect(changes.diff).toContain("+export const zone = \"UTC\";");

    expect((await agent.sessions(checkout)).map(({ session, status }) => ({ session, status })))
      .toEqual([{ session: result.session, status: "ready-for-review" }]);
    await agent.remove(checkout, result.session);
    expect(existsSync(result.worktree)).toBe(false);
    expect(git(checkout, "branch", "--list", "okb/*").trim()).toBe("");
    expect(await agent.sessions(checkout)).toEqual([]);
  } finally {
    await agent.close();
  }
});

test("a repository needs a first commit before the agent can copy it", async () => {
  const empty = join(root, "empty");
  await mkdir(empty);
  git(empty, "init", "--quiet");
  const agent = runtime(scripted([]).models);
  try {
    await expect(agent.start({ workspace: empty, message: "Do something", provider: "openai", model: "faux-model", consent: true }))
      .rejects.toThrow(/first commit/u);
  } finally {
    await agent.close();
  }
});

test("file tools refuse paths outside the copy, kept files, Git metadata, home paths, and links that leave the copy", async () => {
  const reads = [
    "../../../../../../../../../../outside.txt", join(root, "outside.txt"), join(checkout, "src", "date.ts"),
    "config/secrets.json", "~/.ssh/id_rsa", "file:///etc/hostname", ...(process.platform === "win32" ? [] : ["src/out/outside.txt"]),
  ];
  const { models } = scripted([
    { tools: [
      ...reads.map((path) => ({ tool: "read", args: { path } })),
      { tool: "edit", args: { path: ".env.example", edits: [{ oldText: "never-share", newText: "changed" }] } },
      { tool: "write", args: { path: ".git/config", content: "[core]\n" } },
      { tool: "write", args: { path: join(root, "planted.txt"), content: "planted\n" } },
    ] },
    { text: "Checked." },
  ]);
  const agent = runtime(models);
  try {
    const result = await start(agent, "Look around");
    expect(result.outcome).toBe("done");
    const results = await toolResults(agent, result.session);
    expect(results).toHaveLength(reads.length + 3);
    for (const { error, text } of results) {
      expect(error).toBe(true);
      expect(text).toContain("okbrain refused");
      expect(text).not.toContain("never-share");
      expect(text).not.toContain("outside the copy");
    }
    expect(results.map(({ text }) => text).join("\n")).toMatch(/secrets, keys, lock files/u);
    expect(results.map(({ text }) => text).join("\n")).toMatch(/Git metadata is not available/u);
    expect(existsSync(join(root, "planted.txt"))).toBe(false);
    expect(await checkedOut(join(result.worktree, ".env.example"))).toBe("TOKEN=never-share\n");
    expect(git(result.worktree, "status", "--porcelain")).toBe("");
  } finally {
    await agent.close();
  }
});

test("the last commit tool shows only files the agent may read, whatever their names", async () => {
  await writeFile(join(checkout, "config", "secrets.json"), "{\"token\":\"rotated-never-share\"}\n");
  await writeFile(join(checkout, "src", "café.ts"), "export const cafe = true;\n");
  // Git would read this name as a pathspec matching every file. Windows does not allow it.
  if (process.platform !== "win32") await writeFile(join(checkout, ":(glob)**"), "a name that looks like a pathspec\n");
  git(checkout, "add", "--all");
  git(checkout, "commit", "--quiet", "-m", "Rotate the token");
  const { models } = scripted([{ tool: "last_commit", args: {} }, { text: "The last commit:", echo: true }]);
  const agent = runtime(models);
  try {
    const result = await start(agent, "Review my last commit", { mode: "ask" });
    expect(result.outcome).toBe("done");
    expect(result.text).toContain("Rotate the token");
    expect(result.text).toContain("src/café.ts");
    expect(result.text).toContain("export const cafe = true;");
    if (process.platform !== "win32") expect(result.text).toContain("a name that looks like a pathspec");
    expect(result.text).toContain("1 changed file is outside what the agent may read.");
    expect(result.text).not.toContain("never-share");
  } finally {
    await agent.close();
  }
});

test("an unapproved command waits for the user, and a denied command never runs", async () => {
  const { models } = scripted([
    { tool: "bash", args: { command: "touch ran.txt", reason: "Record that the command ran." } },
    { text: "The command was answered.", echo: true },
  ]);
  const agent = runtime(models);
  try {
    const waiting = await start(agent, "Run the marker command");
    expect(waiting).toMatchObject({ outcome: "needs-approval", status: "needs-approval" });
    expect(waiting.approvals).toHaveLength(1);
    expect(waiting.approvals[0]).toMatchObject({ command: "touch ran.txt", reason: "Record that the command ran.", decision: null });
    expect(existsSync(join(waiting.worktree, "ran.txt"))).toBe(false);

    const denied = await agent.decide({ workspace: checkout, session: waiting.session, approval: waiting.approvals[0]!.id, decision: "deny",
      note: "Edit the file instead." }, { wait: true });
    expect(denied.outcome).toBe("done");
    expect(denied.text).toContain("The user denied this command: Edit the file instead.");
    expect(existsSync(join(waiting.worktree, "ran.txt"))).toBe(false);
    expect((await agent.summary(checkout, waiting.session)).approvals).toEqual([]);
    await expect(agent.decide({ workspace: checkout, session: waiting.session, approval: waiting.approvals[0]!.id, decision: "allow-once" }))
      .rejects.toThrow(/already answered/u);
  } finally {
    await agent.close();
  }
});

test("every command call needs its own answer, even when the provider reuses call IDs", async () => {
  const { models } = scripted([
    { tool: "bash", args: { command: "touch first.txt" }, id: "call-reused" },
    { text: "The first command ran." },
    { tool: "bash", args: { command: "touch second.txt" }, id: "call-reused" },
    { text: "The second command was answered." },
  ]);
  const agent = runtime(models);
  try {
    const first = await start(agent, "Run the first command");
    expect(first.outcome).toBe("needs-approval");
    const approved = await agent.decide({ workspace: checkout, session: first.session, approval: first.approvals[0]!.id, decision: "allow-once" },
      { wait: true });
    expect(approved.outcome).toBe("done");
    expect(existsSync(join(first.worktree, "first.txt"))).toBe(true);

    const second = await agent.message({ workspace: checkout, session: first.session, message: "Run the second command" }, { wait: true });
    expect(second.outcome).toBe("needs-approval");
    expect(second.approvals).toHaveLength(1);
    expect(second.approvals[0]).toMatchObject({ command: "touch second.txt", decision: null });
    expect(second.approvals[0]!.id).not.toBe(first.approvals[0]!.id);
    expect(existsSync(join(first.worktree, "second.txt"))).toBe(false);
  } finally {
    await agent.close();
  }
});

test("publishing commands are refused in every mode, and automatic commands need the container worker", async () => {
  const { models } = scripted([
    { tool: "bash", args: { command: "git push origin HEAD" } },
    { tool: "bash", args: { command: "FOO=1 sh -c 'npm publish --tag next'" } },
    { text: "Could not publish.", echo: true },
  ]);
  const agent = runtime(models);
  try {
    await expect(start(agent, "Ship it", { policy: "automatic" })).rejects.toThrow(/container worker/u);
    const result = await start(agent, "Ship it", { policy: "approved" });
    expect(result).toMatchObject({ outcome: "done", approvals: [] });
    const results = await toolResults(agent, result.session);
    expect(results.map(({ error }) => error)).toEqual([true, true]);
    expect(results[0]!.text).toContain("okbrain never lets the agent publish (git push)");
    expect(results[1]!.text).toContain("okbrain never lets the agent publish (npm publish)");
  } finally {
    await agent.close();
  }
});

test("publishing detection sees through wrappers, shells, and Git options but allows reading", () => {
  const refused = [
    "git push", "git -C repo push --force", "cd x && git push origin main", "env GIT_DIR=x git push", "sudo -u me git push",
    "bash -lc \"git push\"", "eval 'git push'", "gh pr create --fill", "gh release create v1", "npm publish", "pnpm publish",
    "bunx npm publish", "cargo publish", "twine upload dist/*", "docker push image", "vsce publish", "git send-email x.patch",
    "timeout 30 git push", "echo ok; git push", "$(git push)",
  ];
  for (const command of refused) expect(publishingCommand(command), command).toBeDefined();
  const allowed = ["git status", "git log --oneline -5", "gh pr view 12", "gh run list", "npm test", "bun run build", "cargo test",
    "docker build .", "echo push", "grep -r publish src"];
  for (const command of allowed) expect(publishingCommand(command), command).toBeUndefined();
});

test("the shell sees no credential, no inherited environment, and no Git credential helper", async () => {
  const secrets: Record<string, string> = {
    OPENAI_API_KEY: "sk-fixture-openai", ANTHROPIC_API_KEY: "sk-fixture-anthropic", GEMINI_API_KEY: "fixture-gemini",
    OPENROUTER_API_KEY: "fixture-openrouter", GITHUB_TOKEN: "ghp_fixture", GH_TOKEN: "gho_fixture", SSH_AUTH_SOCK: join(root, "agent.sock"),
    AWS_SECRET_ACCESS_KEY: "fixture-aws", NPM_TOKEN: "npm_fixture", OKB_TOKEN: "okb-fixture", GOOGLE_APPLICATION_CREDENTIALS: join(root, "gcp.json"),
  };
  const saved = Object.fromEntries(Object.keys(secrets).map((name) => [name, process.env[name]]));
  Object.assign(process.env, secrets);
  const { models } = scripted([
    { tool: "bash", args: { command: "env; echo \"helper=[$(git config --get credential.helper)]\"", reason: "Inspect the shell." } },
    { text: "Environment:", echo: true },
  ]);
  const agent = new AgentRuntime({ stateDir, models });
  try {
    const waiting = await start(agent, "Inspect the shell");
    expect(waiting.outcome).toBe("needs-approval");
    const result = await agent.decide({ workspace: checkout, session: waiting.session, approval: waiting.approvals[0]!.id, decision: "allow-once" },
      { wait: true });
    expect(result.outcome).toBe("done");
    for (const [name, value] of Object.entries(secrets)) {
      expect(result.text).not.toContain(`${name}=`);
      expect(result.text).not.toContain(value);
    }
    expect(result.text).toContain("helper=[]");
    expect(result.text).toContain("GIT_TERMINAL_PROMPT=0");
    expect(result.text).not.toMatch(new RegExp(`^HOME=${process.env.HOME?.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}$`, "mu"));
  } finally {
    await agent.close();
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

test("the scrubbed shell environment keeps only an allowlist, on POSIX and Windows", () => {
  const paths = { home: "/agent/home", tmp: "/agent/tmp", gitConfig: "/agent/gitconfig" };
  const source = { PATH: "/usr/bin", LANG: "C.UTF-8", LC_ALL: "C", OPENAI_API_KEY: "sk", GITHUB_TOKEN: "ghp", SSH_AUTH_SOCK: "/s", HOME: "/home/me" };
  const posix = scrubbedShellEnvironment(paths, source, "linux");
  expect(posix).toMatchObject({ PATH: "/usr/bin", LANG: "C.UTF-8", LC_ALL: "C", HOME: "/agent/home", TMPDIR: "/agent/tmp",
    GIT_CONFIG_GLOBAL: "/agent/gitconfig", GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0" });
  for (const name of ["OPENAI_API_KEY", "GITHUB_TOKEN", "SSH_AUTH_SOCK"]) expect(posix[name]).toBeUndefined();
  const windows = scrubbedShellEnvironment(paths, { Path: "C:\\Windows", SystemRoot: "C:\\Windows", USERPROFILE: "C:\\Users\\me", GH_TOKEN: "x" }, "win32");
  expect(windows).toMatchObject({ PATH: "C:\\Windows", SystemRoot: "C:\\Windows", USERPROFILE: "/agent/home", TEMP: "/agent/tmp", TMP: "/agent/tmp" });
  expect(Object.keys(windows).some((name) => name.toUpperCase() === "GH_TOKEN")).toBe(false);
  expect(posix).toMatchObject({ GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "credential.helper", GIT_CONFIG_VALUE_0: "" });
  const crlf = scrubbedShellEnvironment({ ...paths, lineEndings: { autocrlf: "true", eol: "crlf" } }, source, "win32");
  expect(crlf).toMatchObject({ GIT_CONFIG_COUNT: "3", GIT_CONFIG_KEY_0: "credential.helper", GIT_CONFIG_VALUE_0: "",
    GIT_CONFIG_KEY_1: "core.autocrlf", GIT_CONFIG_VALUE_1: "true", GIT_CONFIG_KEY_2: "core.eol", GIT_CONFIG_VALUE_2: "crlf" });
});

test("the agent's Git reads line endings as the user's Git checked the copy out", async () => {
  // A user-level setting, as Git for Windows sets core.autocrlf system-wide. The agent's Git reads neither level.
  const userConfig = join(root, "user.gitconfig");
  await writeFile(userConfig, "[core]\n\tautocrlf = true\n");
  const saved = process.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_GLOBAL = userConfig;
  const { models } = scripted([
    { tool: "bash", args: { command: "git status --porcelain" } },
    { text: "Status:", echo: true },
  ]);
  const agent = runtime(models);
  try {
    const waiting = await start(agent, "Show the status");
    expect(waiting.outcome).toBe("needs-approval");
    expect(await readFile(join(waiting.worktree, "src", "date.ts"), "utf8")).toBe(original.replace("\n", "\r\n"));
    const result = await agent.decide({ workspace: checkout, session: waiting.session, approval: waiting.approvals[0]!.id, decision: "allow-once" },
      { wait: true });
    expect(result.outcome).toBe("done");
    for (const file of ["src/date.ts", ".env.example", "config/secrets.json"]) expect(result.text).not.toContain(file);
  } finally {
    await agent.close();
    if (saved === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = saved;
  }
});

test("a waiting approval survives a restart, and Always allow saves the exact command for the project", async () => {
  const { models } = scripted([
    { tool: "bash", args: { command: "echo run >> runs.txt", reason: "Count runs." } },
    { text: "First run finished." },
    { tool: "bash", args: { command: "echo run >> runs.txt" } },
    { tool: "bash", args: { command: "echo other >> runs.txt" } },
    { text: "Second run finished." },
  ]);
  const first = runtime(models);
  let session: string;
  let worktree: string;
  let approval: string;
  try {
    const waiting = await start(first, "Count the runs");
    expect(waiting.outcome).toBe("needs-approval");
    ({ session, worktree } = waiting);
    approval = waiting.approvals[0]!.id;
  } finally {
    await first.close();
  }
  const second = runtime(models);
  try {
    const reopened = await second.summary(checkout, session);
    expect(reopened.status).toBe("needs-approval");
    expect(reopened.approvals.map(({ id }) => id)).toEqual([approval]);
    const done = await second.decide({ workspace: checkout, session, approval, decision: "allow-always" }, { wait: true });
    expect(done).toMatchObject({ outcome: "done", text: "First run finished." });
    expect(await readFile(join(worktree, "runs.txt"), "utf8")).toBe("run\n");

    // The saved command runs without asking; a different one still asks.
    const next = await second.message({ workspace: checkout, session, message: "Again" }, { wait: true });
    expect(next.outcome).toBe("needs-approval");
    expect(next.approvals.map(({ command }) => command)).toEqual(["echo other >> runs.txt"]);
    expect(await readFile(join(worktree, "runs.txt"), "utf8")).toBe("run\nrun\n");
    await second.abort(checkout, session);
    const stopped = await second.summary(checkout, session);
    expect(stopped.approvals).toEqual([]);
    expect(await readFile(join(worktree, "runs.txt"), "utf8")).toBe("run\nrun\n");
  } finally {
    await second.close();
  }
});

test("a denial on recovery wins over another session's later project-wide approval", async () => {
  const { models } = scripted([
    { tool: "bash", args: { command: "echo ran > marker.txt" } },
    { text: "Result:", echo: true },
  ]);
  const first = runtime(models);
  let waiting: AgentRunResult;
  try {
    waiting = await start(first, "Run the first command");
    expect(waiting.outcome).toBe("needs-approval");
  } finally {
    await first.close();
  }

  const second = runtime(models);
  try {
    const other = await start(second, "Run the same command in another copy");
    const allowed = await second.decide({ workspace: checkout, session: other.session,
      approval: other.approvals[0]!.id, decision: "allow-always" }, { wait: true });
    expect(allowed.outcome).toBe("done");
    expect(existsSync(join(other.worktree, "marker.txt"))).toBe(true);

    const denied = await second.decide({ workspace: checkout, session: waiting.session,
      approval: waiting.approvals[0]!.id, decision: "deny" }, { wait: true });
    expect(existsSync(join(waiting.worktree, "marker.txt"))).toBe(false);
    expect(denied.text).toContain("The user denied this command.");
  } finally {
    await second.close();
  }
});

test("consent is asked on first use and again when the provider, model, folders, or a looser policy change", async () => {
  const { models } = scripted([]);
  const agent = runtime(models);
  try {
    const consentFor = async (input: Partial<Parameters<AgentRuntime["start"]>[0]>) => {
      try {
        await agent.start({ workspace: checkout, message: "Inspect", provider: "openai", model: "faux-model", mode: "ask", ...input }, { wait: true });
        return [];
      } catch (error) {
        if (error instanceof AgentConsentError) return error.changes;
        throw error;
      }
    };
    expect(await consentFor({})).toEqual(["first run"]);
    expect(await consentFor({ consent: true })).toEqual([]);
    expect(await consentFor({})).toEqual([]);
    expect(await consentFor({ policy: "approved" })).toEqual(["command policy"]);
    expect(await consentFor({ policy: "approved", consent: true })).toEqual([]);
    // A stricter policy applies at once.
    expect(await consentFor({ policy: "ask" })).toEqual([]);
    expect((await agent.consent(checkout)).consent?.policy).toBe("ask");
    expect(await consentFor({ folders: ["src"] })).toEqual(["folders"]);
    expect(await consentFor({ model: "faux-model-2" })).toEqual(["model"]);
    await expect(agent.start({ workspace: checkout, message: "Inspect", folders: ["../outside"], consent: true })).rejects.toThrow(AgentError);
    await agent.updateConsent(checkout, { folders: ["src"] }, true);
    for (const folder of ["", "  ", "/", "\\"]) {
      await expect(agent.updateConsent(checkout, { folders: ["src", folder] }, true)).rejects.toThrow(AgentError);
    }
    expect((await agent.consent(checkout)).consent?.folders).toEqual(["src"]);
    await agent.updateConsent(checkout, { folders: ["./"] }, true);
    expect((await agent.consent(checkout)).consent?.folders).toEqual(["."]);
  } finally {
    await agent.close();
  }
});

test("folders limit what the agent may read and change", async () => {
  await mkdir(join(checkout, "docs"));
  await writeFile(join(checkout, "docs", "guide.md"), "# Guide\n");
  git(checkout, "add", "--all");
  git(checkout, "commit", "--quiet", "-m", "Add docs");
  const { models } = scripted([
    { tools: [{ tool: "read", args: { path: "docs/guide.md" } }, { tool: "read", args: { path: "src/date.ts" } }] },
    { text: "Read." },
  ]);
  const agent = runtime(models);
  try {
    const result = await start(agent, "Read the guide", { folders: ["src"] });
    const [docs, source] = await toolResults(agent, result.session);
    expect(docs).toMatchObject({ error: true });
    expect(docs!.text).toContain("this project allows the agent to use only src");
    expect(source).toMatchObject({ error: false });
    expect(source!.text).toContain("export const zone");
  } finally {
    await agent.close();
  }
});

test("narrowing the project's folders applies at once to sessions that are already open", async () => {
  await mkdir(join(checkout, "docs"));
  await writeFile(join(checkout, "docs", "guide.md"), "Outside the narrowed folders.\n");
  git(checkout, "add", "--all");
  git(checkout, "commit", "--quiet", "-m", "Add docs");
  const { models } = scripted([
    { text: "Ready." },
    { tool: "read", args: { path: "docs/guide.md" } },
    { text: "Read:", echo: true },
  ]);
  // One runtime, as in the local server, where a session stays open after its run.
  const agent = runtime(models);
  try {
    const wide = await start(agent, "Wait for the next message");
    expect(wide.outcome).toBe("done");
    await expect(start(agent, "Work in src only", { folders: ["src"], consent: false })).rejects.toBeInstanceOf(AgentConsentError);
    expect((await start(agent, "Work in src only", { folders: ["src"] })).outcome).toBe("done");

    const after = await agent.message({ workspace: checkout, session: wide.session, message: "Read the guide" }, { wait: true });
    expect(after.outcome).toBe("done");
    expect(after.text).toContain("this project allows the agent to use only src");
    expect(after.text).not.toContain("Outside the narrowed folders.");
  } finally {
    await agent.close();
  }
});

test("a running session stops using tools once the project's consent moves to another model", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const asked = (context: TranscriptContext, text: string) => context.messages.some((message) => message.role === "user"
    && (typeof message.content === "string" ? message.content : message.content.map((block) => block.type === "text" ? block.text : "").join("")).includes(text));
  const { models } = scripted([
    async (context) => {
      if (!asked(context, "long task")) return { text: "Ready." };
      await gate;
      return { tool: "read", args: { path: "src/date.ts" } };
    },
    { text: "Read:", echo: true },
  ]);
  const agent = runtime(models);
  try {
    const running = await agent.start({ workspace: checkout, message: "Run the long task", provider: "openai", model: "faux-model", consent: true },
      { wait: false });
    expect(running.outcome).toBe("working");
    // Another task moves the project's consent to a different model while the first run waits on its model.
    expect((await start(agent, "Another task", { model: "faux-model-2" })).outcome).toBe("done");
    release();
    for (let attempt = 0; attempt < 200 && (await agent.summary(checkout, running.session)).status === "working"; attempt++) await Bun.sleep(50);

    const results = await toolResults(agent, running.session);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ tool: "read", error: true });
    expect(results[0]!.text).toContain("no longer covers this session's provider and model");
    expect(results[0]!.text).not.toContain("export const zone");
  } finally {
    release();
    await agent.close();
  }
});

test("a start retried with the same request ID continues its session instead of copying the project again", async () => {
  const { models, calls } = scripted([{ text: "Started once." }]);
  let session = "";
  const agent = runtime(models);
  try {
    const first = await start(agent, "Fix the date test", { requestId: "start-1" });
    expect(first).toMatchObject({ outcome: "done", text: "Started once." });
    session = first.session;
    const requests = calls();
    const retry = await start(agent, "Fix the date test", { requestId: "start-1" });
    expect(retry).toMatchObject({ session, outcome: "done", text: "Started once." });
    expect(calls()).toBe(requests);
    await expect(start(agent, "Fix a different test", { requestId: "start-1" })).rejects.toThrow(/already started session .* for a different task/u);
  } finally {
    await agent.close();
  }

  // A restarted server, or a second CLI run, finds the same session.
  const restarted = runtime(models);
  try {
    expect((await start(restarted, "Fix the date test", { requestId: "start-1" })).session).toBe(session);
    expect((await restarted.sessions(checkout)).map((summary) => summary.session)).toEqual([session]);
    expect(git(checkout, "worktree", "list", "--porcelain").match(/^worktree /gmu)).toHaveLength(2);
  } finally {
    await restarted.close();
  }
});

test("Plan mode submits a plan, and approving it runs the plan in Agent mode", async () => {
  const { models } = scripted([
    { tool: "submit_plan", args: { plan: "1. Change the zone to UTC.\n2. Run the tests." } },
    { tool: "edit", args: { path: "src/date.ts", edits: [{ oldText: "\"local\"", newText: "\"UTC\"" }] } },
    { text: "Plan carried out." },
  ]);
  const agent = runtime(models);
  try {
    const planned = await start(agent, "Plan the zone fix", { mode: "plan" });
    expect(planned).toMatchObject({ outcome: "done", status: "needs-approval", mode: "plan", changed: false });
    expect(planned.plan?.plan).toBe("1. Change the zone to UTC.\n2. Run the tests.");
    const ran = await agent.approvePlan(checkout, planned.session, { wait: true });
    expect(ran).toMatchObject({ outcome: "done", text: "Plan carried out.", mode: "agent", status: "ready-for-review" });
    expect(ran.plan?.approved).toBeString();
    await expect(agent.approvePlan(checkout, planned.session, { wait: true })).rejects.toThrow(/already approved/u);
  } finally {
    await agent.close();
  }
});

// The CLI runs in a child process so a test can kill it. The preload swaps
// Pi's OpenAI provider for the scripted faux provider.
async function cli(args: string[], script: Step[], extraEnv: Record<string, string> = {}) {
  const scriptPath = join(root, `script-${Bun.hash(JSON.stringify(script)).toString(16)}.json`);
  await writeFile(scriptPath, JSON.stringify({ steps: script }));
  const env: Record<string, string> = {
    ...Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)),
    XDG_DATA_HOME: join(root, "data"), LOCALAPPDATA: join(root, "data"), OPENAI_API_KEY: "sk-fixture-cli", OKB_TEST_AGENT_SCRIPT: scriptPath,
    ...extraEnv,
  };
  return Bun.spawn([process.execPath, "--preload", join(repoRoot, "tests", "fixtures", "agent-faux.ts"), join(repoRoot, "src", "cli.ts"), ...args],
    { cwd: root, env, stdout: "pipe", stderr: "pipe", stdin: "ignore" });
}

async function finished(child: ReturnType<typeof Bun.spawn>) {
  const [code, stdout, stderr] = await Promise.all([
    child.exited, new Response(child.stdout as ReadableStream).text(), new Response(child.stderr as ReadableStream).text(),
  ]);
  return { code, stdout, stderr };
}

test("okb code agent asks for consent, waits for approvals, and reports status and changes from the CLI", async () => {
  const script: Step[] = [
    { tool: "edit", args: { path: "src/date.ts", edits: [{ oldText: "\"local\"", newText: "\"UTC\"" }] } },
    { tool: "bash", args: { command: "git diff --stat", reason: "Show the change." } },
    { text: "Changed the zone.", echo: true },
  ];
  const base = ["code", "agent", "--workspace", checkout];
  const refused = await finished(await cli([...base, "--provider", "openai", "--model", "faux-model", "Fix the zone"], script));
  expect(refused.code).toBe(1);
  expect(refused.stderr).toContain("Before the agent works on this project");
  expect(refused.stderr).toContain("--consent");

  const waiting = await finished(await cli([...base, "--provider", "openai", "--model", "faux-model", "--consent", "--stream", "Fix the zone"], script));
  expect(waiting.code).toBe(3);
  expect(waiting.stdout).toContain("› Edit src/date.ts");
  expect(waiting.stdout).toContain("The agent is waiting for approval to run:\n  git diff --stat");
  const session = /--session (\S+)/u.exec(waiting.stdout)![1]!;
  const approval = /--approval ([0-9a-f]+)/u.exec(waiting.stdout)![1]!;

  const status = await finished(await cli([...base.slice(0, 2), "status", "--workspace", checkout], script));
  expect(status.code).toBe(0);
  expect(status.stdout).toContain(`${session}  ! Needs approval  Fix the zone`);

  const approved = await finished(await cli(["code", "agent", "approve", "--workspace", checkout, "--session", session, "--approval", approval,
    "--decision", "allow-once", "--json"], script));
  expect(approved.code).toBe(0);
  const result = JSON.parse(approved.stdout) as AgentRunResult;
  expect(result).toMatchObject({ outcome: "done", status: "ready-for-review", changed: true });
  expect(result.text).toContain("src/date.ts | 2 +-");

  const diff = await finished(await cli(["code", "agent", "diff", "--workspace", checkout, "--session", session], script));
  expect(diff.code).toBe(0);
  expect(diff.stdout).toContain("1 file changed on okb/");
  expect(diff.stdout).toContain("+export const zone = \"UTC\";");

  const kept = await finished(await cli(["code", "agent", "delete", "--workspace", checkout, "--session", session], script));
  expect(kept.code).toBe(2);
  const deleted = await finished(await cli(["code", "agent", "delete", "--workspace", checkout, "--session", session, "--confirm-destructive"], script));
  expect(deleted.code).toBe(0);
  expect(git(checkout, "branch", "--list", "okb/*").trim()).toBe("");
});

test("a process killed during a command resumes without running the command again", async () => {
  const script: Step[] = [
    { tool: "bash", args: { command: "echo run >> runs.txt && sleep 3", reason: "Count runs, then wait." } },
    { text: "Resumed.", echo: true },
  ];
  const base = ["code", "agent", "--workspace", checkout];
  const waiting = await finished(await cli([...base, "--provider", "openai", "--model", "faux-model", "--consent", "Count the runs"], script));
  expect(waiting.code).toBe(3);
  const session = /--session (\S+)/u.exec(waiting.stdout)![1]!;
  const approval = /--approval ([0-9a-f]+)/u.exec(waiting.stdout)![1]!;
  const status = JSON.parse((await finished(await cli([...base.slice(0, 2), "status", "--workspace", checkout, "--session", session, "--json"], script))).stdout) as
    { sessions: { worktree: string }[] };
  const counter = join(status.sessions[0]!.worktree, "runs.txt");

  const running = await cli(["code", "agent", "approve", "--workspace", checkout, "--session", session, "--approval", approval, "--decision", "allow-once"], script);
  const deadline = Date.now() + 30_000;
  while (!existsSync(counter) || !(await readFile(counter, "utf8")).includes("run")) {
    if (Date.now() > deadline) throw new Error(`The command never started: ${(await finished(running)).stderr}`);
    await Bun.sleep(20);
  }
  running.kill("SIGKILL");
  await running.exited;

  const resumed = await finished(await cli([...base, "--session", session, "--json"], script));
  expect(resumed.code).toBe(0);
  const result = JSON.parse(resumed.stdout) as AgentRunResult;
  expect(result.outcome).toBe("done");
  expect(result.text).toContain("Resumed.");
  expect(result.text).toMatch(/interrupted/iu);
  await Bun.sleep(3500);
  expect(await readFile(counter, "utf8")).toBe("run\n");
});

async function json<T>(response: Response): Promise<T> {
  return await response.json() as T;
}

test("agent routes are owner-only: project tokens, the team listener, MCP, and the op routes cannot start a run", async () => {
  const { models, calls } = scripted([{ text: "Should not run." }]);
  const server = createApiServer({ bundle: checkout, port: 0, token: ownerToken, coding: { stateDir: join(root, "coding"), models },
    agentCoding: { stateDir, models } });
  const body = JSON.stringify({ workspace: checkout, message: "Start", provider: "openai", model: "faux-model", consent: true });
  const post = (url: string | URL, headers: Record<string, string>) => fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body });
  try {
    const startUrl = new URL("api/coding/agent/start", server.url);
    expect((await post(startUrl, {})).status).toBe(401);
    expect((await post(startUrl, { authorization: `Bearer okbp_${"a".repeat(43)}` })).status).toBe(403);
    expect((await post(startUrl, { authorization: `Bearer ${ownerToken}` })).status).toBe(403);
    expect((await post(new URL("api/op/code_agent", server.url), { "x-okb-token": ownerToken })).status).toBe(404);
    const ops = await json<{ ops: { name: string }[] } | { name: string }[]>(await fetch(new URL("api/ops", server.url), { headers: { "x-okb-token": ownerToken } }));
    const names = (Array.isArray(ops) ? ops : ops.ops).map(({ name }) => name);
    expect(names.some((name) => name.startsWith("code_agent"))).toBe(false);

    // The team listener serves project tokens only.
    const owner = (path: string, data: unknown) => fetch(new URL("api/coding" + path, server.url), {
      method: "POST", headers: { "content-type": "application/json", "x-okb-token": ownerToken }, body: JSON.stringify(data),
    });
    const project = (await json<{ result: { id: string } }>(await owner("/projects", {
      title: "Agent boundary", workspace: checkout, scopes: ["src"], provider: "openai", model: "faux-model", apiKey: "fixture-key",
    }))).result;
    const member = (await json<{ result: { token: string } }>(await owner(`/projects/${project.id}/members`, { name: "reviewer" }))).result;
    const team = (await json<{ result: { url: string } }>(await owner("/team", { action: "start", port: 0 }))).result;
    const teamStart = await post(new URL("api/coding/agent/start", team.url), { authorization: `Bearer ${member.token}` });
    expect(teamStart.status).toBe(403);
    const teamOwner = await post(new URL("api/coding/agent/start", team.url), { "x-okb-token": ownerToken });
    expect([401, 403]).toContain(teamOwner.status);
    const teamEvents = await fetch(new URL(`api/coding/agent/events?workspace=${encodeURIComponent(checkout)}&session=x`, team.url),
      { headers: { authorization: `Bearer ${member.token}` } });
    expect(teamEvents.status).toBe(403);
    await owner("/team", { action: "stop" });

    // MCP lists no agent tool, even when trusted, and refuses one by name.
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await createMcpServer({ bundle: checkout, trusted: true }).connect(serverTransport);
    const client = new Client({ name: "agent-boundary", version: "0.0.0" });
    await client.connect(clientTransport);
    try {
      const tools = (await client.listTools()).tools.map(({ name }) => name);
      expect(tools.some((name) => name.startsWith("code_"))).toBe(false);
      const called = await client.callTool({ name: "code_agent", arguments: { workspace: checkout, message: "Start" } }).catch((error: unknown) => error);
      expect(called instanceof Error || (called as { isError?: boolean }).isError === true).toBe(true);
    } finally {
      await client.close();
    }
    expect(operations.filter(({ name }) => name.startsWith("code_agent")).every(({ localOnly }) => localOnly === true)).toBe(true);
    expect(calls()).toBe(0);
    expect(existsSync(join(stateDir))).toBe(false);
  } finally {
    await server.stop();
  }
});

/** Read server-sent events until `until` returns true for the events so far. */
async function readEvents(response: Response, until: (events: { event: string; data: any }[]) => boolean, timeoutMs = 20_000) {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  const events: { event: string; data: any }[] = [];
  let buffer = "";
  const deadline = Date.now() + timeoutMs;
  try {
    while (!until(events)) {
      if (Date.now() > deadline) throw new Error(`Timed out after events: ${events.map(({ event }) => event).join(", ")}`);
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let end: number;
      while ((end = buffer.indexOf("\n\n")) !== -1) {
        const block = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const event = /^event: (.+)$/mu.exec(block)?.[1];
        const data = /^data: (.+)$/mu.exec(block)?.[1];
        if (event && data) events.push({ event, data: JSON.parse(data) });
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return events;
}

test("the event stream relays a run from a snapshot and starts again from a fresh snapshot on reconnect", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const { models } = scripted([
    async () => { await gate; return { tool: "read", args: { path: "src/date.ts" } }; },
    { text: "Streamed answer." },
  ]);
  const server: ApiServer = createApiServer({ bundle: checkout, port: 0, token: ownerToken, coding: { stateDir: join(root, "coding") },
    agentCoding: { stateDir, models } });
  const headers = { "x-okb-token": ownerToken };
  const call = async <T>(path: string, data?: unknown) => {
    const response = await fetch(new URL("api/coding/agent" + path, server.url), data === undefined ? { headers } : {
      method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(data),
    });
    const payload = await response.json() as { result: T; error?: string; code?: string };
    if (!response.ok) throw Object.assign(new Error(payload.error), { status: response.status, payload });
    return payload.result;
  };
  try {
    const refusal = await call("/start", { workspace: checkout, message: "Stream a run", provider: "openai", model: "faux-model" })
      .catch((error: { status: number; payload: { code: string; changes: string[] } }) => error);
    expect(refusal).toMatchObject({ status: 409, payload: { code: "consent_required", changes: ["first run"] } });
    const started = await call<AgentRunResult>("/start", { workspace: checkout, message: "Stream a run", provider: "openai", model: "faux-model", consent: true });
    expect(started).toMatchObject({ outcome: "working", status: "working" });
    const query = `workspace=${encodeURIComponent(checkout)}&session=${started.session}`;
    expect((await fetch(new URL(`api/coding/agent/events?${query}`, server.url))).status).toBe(401);
    const missing = await fetch(new URL(`api/coding/agent/events?workspace=${encodeURIComponent(checkout)}&session=missing-0000`, server.url), { headers });
    expect(missing.status).toBe(404);

    const first = await fetch(new URL(`api/coding/agent/events?${query}`, server.url), { headers });
    expect(first.headers.get("content-type")).toBe("text/event-stream");
    let released = false;
    const events = await readEvents(first, (seen) => {
      if (!released && seen.some(({ event }) => event === "snapshot")) { released = true; release(); }
      return seen.some(({ event, data }) => event === "session" && data.status === "done");
    });
    expect(events[0]).toMatchObject({ event: "snapshot", data: { type: "snapshot", run: {}, session: { session: started.session, status: "working" } } });
    const relayed = events.filter(({ event }) => event === "events").flatMap(({ data }) => data as { type: string; toolName?: string }[]);
    expect(relayed.some(({ type, toolName }) => type === "tool_execution_start" && toolName === "read")).toBe(true);
    expect(relayed.some(({ type }) => type === "run_end")).toBe(true);

    const second = await fetch(new URL(`api/coding/agent/events?${query}`, server.url), { headers });
    const again = await readEvents(second, (seen) => seen.length > 0);
    expect(again[0]!.event).toBe("snapshot");
    expect(again[0]!.data.run).toBeUndefined();
    expect(again[0]!.data.session.status).toBe("done");
    const texts = (again[0]!.data.entries as EntryRecord[]).flatMap((entry) => entry.model ?? [])
      .flatMap((message) => message.role === "assistant" ? message.content : []).flatMap((block) => block.type === "text" ? [block.text] : []);
    expect(texts).toContain("Streamed answer.");

    expect((await call<{ sessions: { session: string }[] }>(`/sessions?workspace=${encodeURIComponent(checkout)}`)).sessions.map(({ session }) => session))
      .toEqual([started.session]);
    expect((await call<{ files: unknown[] }>(`/changes?${query}`)).files).toEqual([]);
    expect(await call("/delete", { workspace: checkout, session: started.session })).toEqual({ session: started.session, deleted: true });
  } finally {
    release();
    await server.stop();
  }
});

test("a read-only brain mount refuses agent changes from the local app", async () => {
  const { models, calls } = scripted([{ text: "Should not run." }]);
  const server = createApiServer({ bundle: checkout, port: 0, token: ownerToken, readonly: true, coding: { stateDir: join(root, "coding") },
    agentCoding: { stateDir, models } });
  try {
    const response = await fetch(new URL("api/coding/agent/start", server.url), {
      method: "POST", headers: { "content-type": "application/json", "x-okb-token": ownerToken },
      body: JSON.stringify({ workspace: checkout, message: "Start", provider: "openai", model: "faux-model", consent: true }),
    });
    expect(response.status).toBe(403);
    expect(calls()).toBe(0);
  } finally {
    await server.stop();
  }
});

test("read_ranges merges aliases and overlaps, rechecks edits and forgets ranges removed by reset", async () => {
  await writeFile(join(checkout, "src", "days.txt"), "one\ntwo\nthree\nfour\n");
  git(checkout, "add", "--all");
  git(checkout, "commit", "--quiet", "-m", "Days");
  const batch = { tool: "read_ranges", args: { ranges: [
    { path: "src/days.txt", startLine: 2, endLine: 3 },
    { path: "./src/days.txt", startLine: 1, endLine: 2 },
    { path: "src/date.ts", startLine: 1, endLine: 10 },
  ] } };
  const repeat = { ...batch, args: { ranges: [batch.args.ranges[0]!] } };
  const { models } = scripted([batch, { text: "Read." }, repeat, { text: "Repeated." }, batch, { text: "Changed." }]);
  const agent = runtime(models);
  try {
    const { session, worktree } = await start(agent, "Read dates", { folders: ["src"], mode: "ask" });
    const latest = async () => (await toolResults(agent, session)).at(-1)!.text;
    const initial = await latest();
    expect(initial).toContain("src/days.txt:1-3\none\ntwo\nthree\n");
    expect(initial).toContain(original);
    expect(initial).not.toContain("four");
    expect(initial.match(/two/g)).toHaveLength(1);
    await agent.closeSession(checkout, session);
    const again = () => agent.message({ workspace: checkout, session, message: "Read again" }, { wait: true });
    await again();
    expect(await latest()).toContain("unchanged, already in context");
    expect(await latest()).not.toContain("two");
    await writeFile(join(worktree, "src", "days.txt"), "one\nsecond\nthree\nfour\n");
    await again();
    expect(await latest()).toContain("one\nsecond\nthree");
    expect(await latest()).not.toContain(original);
    await agent.reset(checkout, session);
    await again();
    expect(await latest()).toContain("one\nsecond\nthree");
    expect(await latest()).toContain(original);
  } finally {
    await agent.close();
  }
});

test("read_ranges checks every path before exposing source and bounds multiline output", async () => {
  await writeFile(join(checkout, "src", "large.txt"), "Ω".repeat(15_000));
  git(checkout, "add", "--all");
  git(checkout, "commit", "--quiet", "-m", "Large");
  const paths = ["../outside.txt", "config/secrets.json", ".env.example", ".git/HEAD"];
  if (process.platform !== "win32") paths.push("src/out/outside.txt");
  const range = (path: string) => ({ path, startLine: 1, endLine: 1 });
  const { models } = scripted([
    ...paths.map((path) => ({ tool: "read_ranges", args: { ranges: [range("src/date.ts"), range(path)] } })),
    { tool: "read_ranges", args: { ranges: [range("src/large.txt")] } },
    { text: "Done." },
  ]);
  const agent = runtime(models);
  try {
    const { session } = await start(agent, "Try ranges", { mode: "plan", folders: ["src"] });
    const results = await toolResults(agent, session);
    expect(results).toHaveLength(paths.length + 1);
    for (const result of results.slice(0, -1)) {
      expect(result.error).toBe(true);
      expect(result.text).not.toContain("export const zone");
      expect(result.text).not.toContain("never-share");
      expect(result.text).not.toContain("outside the copy");
    }
    expect(results.at(-1)!.text).toContain("Remaining ranges omitted");
    expect(Buffer.byteLength(results.at(-1)!.text)).toBeLessThan(12 * 1024);
  } finally {
    await agent.close();
  }
});

test("noisy test failures retain early assertions in the transcript and a readable complete local log", async () => {
  const command = "echo 'FAIL test example'; echo 'Expected: three'; echo 'Received: four'; echo 'at test line 99'; echo 'details'; echo 'only-in-full-log'; printf '%70000s' ' '; echo 'suite finished'; exit 7";
  const { models } = scripted([
    { tool: "bash", args: { command } },
    (ctx) => {
      const log = /Full local log \(use read\): (.+)/u.exec(lastToolResult(ctx))?.[1] ?? "missing";
      return { tool: "read", args: { path: log, offset: 6, limit: 1 } };
    },
    { text: "Inspected." },
  ]);
  const agent = runtime(models);
  try {
    const { session, approvals } = await start(agent, "Run the tests");
    const result = await agent.decide({ workspace: checkout, session, approval: approvals[0]!.id, decision: "allow-once" }, { wait: true });
    const [testResult, logRead] = await toolResults(agent, session);
    expect(testResult!.error).toBe(true);
    expect(testResult!.text).toContain("Expected: three");
    expect(testResult!.text).toContain("Received: four");
    expect(testResult!.text).toContain("suite finished");
    expect(testResult!.text).not.toContain("only-in-full-log");
    expect(testResult!.text.length).toBeLessThan(4096);
    expect(logRead!.text).toContain("only-in-full-log");
    expect(result.checks?.at(-1)).toMatchObject({ status: "failed", exitCode: 7 });
    const output = result.checks!.at(-1)!.outputTail;
    const path = /Full local log \(use read\): (.+)/u.exec(output)![1]!;
    const logged = await readFile(path, "utf8");
    expect(logged.length).toBeGreaterThan(70_000);
    expect(logged).toContain("FAIL test example");
    expect(logged).toContain("suite finished");
    await agent.remove(checkout, session);
    expect(existsSync(path)).toBe(false);
  } finally {
    await agent.close();
  }
});
