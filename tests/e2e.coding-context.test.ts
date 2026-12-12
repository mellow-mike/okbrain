import { expect, test } from "bun:test";
import { createModels, fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runCodingSession } from "../src/core/coding/durable.ts";
import type { OrchestrationPlan } from "../src/core/coding/orchestrator.ts";
import type { RepositoryContextSelection } from "../src/core/coding/repository-context.ts";
import { mcpOps } from "../src/mcp/server.ts";
import { buildMonorepo } from "./fixtures/monorepo.ts";
import { okb } from "./helpers.ts";

test("preview, recoverable repository receipt, and CLI status share one confirmed selection", async () => {
  const root = await mkdtemp(join(tmpdir(), "okb-coding-e2e-"));
  const workspace = join(root, "workspace");
  const project = join(workspace, "packages", "auth");
  const data = join(root, "data");
  const session = { workspace, session: "auth", provider: "openai", model: "gpt-5-mini", requestId: "auth-review" };
  const stateDir = join(data, "okbrain", "coding");
  const cli = async (...args: string[]) => {
    const command = Bun.spawn([process.execPath, resolve(import.meta.dir, "../src/cli.ts"), ...args], {
      env: { ...process.env, XDG_DATA_HOME: data, LOCALAPPDATA: data, OPENAI_API_KEY: "" },
      stdout: "pipe", stderr: "pipe",
    });
    const [code, stdout, stderr] = await Promise.all([command.exited, command.stdout.text(), command.stderr.text()]);
    return { code, stdout, stderr };
  };

  try {
    const source = join(project, "session.ts");
    await mkdir(project, { recursive: true });
    await writeFile(source, "export const refreshSession = 'original';\n");
    for (const args of [["init", "--quiet"], ["add", "--", "."]]) {
      const result = Bun.spawnSync(["git", ...args], { cwd: workspace });
      expect(result.exitCode, result.stderr.toString()).toBe(0);
    }
    const selection = ["--workspace", workspace, "--projects", "packages/auth", "--query", "refreshSession", "--context-tokens", "300"];
    const defaultPreview = await cli("code", "context", ...selection, "--json");
    expect(defaultPreview.code, defaultPreview.stderr).toBe(0);
    const { manifest } = JSON.parse(defaultPreview.stdout) as RepositoryContextSelection;
    expect(defaultPreview.stdout).not.toContain("'original'");
    expect(manifest.files).toMatchObject([{ path: "packages/auth/session.ts", startLine: 1, endLine: 1 }]);
    const fullPreview = await cli("code", "context", ...selection, "--show-content", "--json");
    expect(fullPreview.code, fullPreview.stderr).toBe(0);
    const { excerpts } = JSON.parse(fullPreview.stdout) as RepositoryContextSelection;

    const models = createModels();
    const faux = fauxProvider({ provider: session.provider, models: [{ id: session.model }] });
    models.setProvider(faux.provider);
    const request = { ...session, prompt: "Review refreshSession", repository: {
      projects: ["packages/auth"], query: "refreshSession", tokenBudget: 300, id: manifest.id,
    } };
    await writeFile(source, "export const refreshSession = 'edited';\n");
    await expect(runCodingSession(request, { stateDir, models })).rejects.toThrow("Repository context changed");
    expect(faux.state.callCount).toBe(0);
    const missingId = await cli("code", "run", ...selection, "--session", session.session, "--request-id", session.requestId,
      "--provider", session.provider, "--model", session.model, "--prompt", request.prompt);
    expect(missingId.stderr).toContain("Use --projects, --query, and --context-id together");

    await writeFile(source, "export const refreshSession = 'original';\n");
    faux.setResponses([(input) => {
      const message = input.messages.findLast((candidate) => candidate.role === "user");
      expect(message?.content).toBe(JSON.stringify({ task: request.prompt, excerpts }));
      return fauxAssistantMessage("See packages/auth/session.ts:1.");
    }]);
    const receipt = await runCodingSession(request, { stateDir, models });
    expect(receipt).toMatchObject({ status: "done", repositoryContext: manifest });
    await rm(source);
    expect(await runCodingSession(session, { stateDir, models })).toEqual(receipt);
    expect(faux.state.callCount).toBe(1);

    const saved = await cli("code", "status", "--workspace", workspace, "--session", session.session,
      "--request-id", session.requestId, "--provider", session.provider, "--model", session.model, "--json");
    expect(saved.code, saved.stderr).toBe(0);
    expect(JSON.parse(saved.stdout)).toMatchObject({ pendingRequestIds: [], request: { status: "done", repositoryContext: manifest } });
    expect(saved.stdout).not.toContain("'original'");

    await writeFile(source, "export const refreshSession = 'profiled';\n");
    const profile = { version: 1, name: "Auth", projects: ["packages/auth"], guidance: "Cite the session source." } as const;
    const profileArguments = ["--workspace", workspace, "--profile-json", JSON.stringify(profile), "--query", "refreshSession"];
    const hiddenGuide = await cli("code", "context", ...profileArguments, "--json");
    expect(hiddenGuide.code, hiddenGuide.stderr).toBe(0);
    expect(hiddenGuide.stdout).not.toContain(profile.guidance);
    const shownGuide = await cli("code", "context", ...profileArguments, "--show-content", "--json");
    expect(shownGuide.code, shownGuide.stderr).toBe(0);
    const profiled = JSON.parse(shownGuide.stdout) as RepositoryContextSelection;
    expect(profiled.guidance).toBe(profile.guidance);
    expect(profiled.manifest.profile).toMatchObject({ version: 1, name: "Auth" });
    const repository = { profile: { ...profile, projects: [...profile.projects] }, query: "refreshSession", id: profiled.manifest.id };
    const profiledRequest = { ...session, requestId: "profiled-review", prompt: "Review the updated source", repository };
    await expect(runCodingSession({ ...profiledRequest, repository: { ...repository, profile: { ...repository.profile, guidance: "New guidance" } } }, { stateDir, models }))
      .rejects.toThrow("Repository context changed");
    faux.setResponses([(input) => {
      const message = input.messages.findLast((candidate) => candidate.role === "user");
      expect(message?.content).toBe(JSON.stringify({ guidance: profile.guidance, task: profiledRequest.prompt, excerpts: profiled.excerpts }));
      return fauxAssistantMessage("Updated source reviewed.");
    }]);
    expect(await runCodingSession(profiledRequest, { stateDir, models })).toMatchObject({ status: "done", repositoryContext: profiled.manifest });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 15_000);

test("code plan explains the shared input budget and conditional synthesis before approval", async () => {
  const root = await mkdtemp(join(tmpdir(), "okb-budget-cli-"));
  try {
    const { workspace } = await buildMonorepo(join(root, "repo"), 0);
    const imported = await okb(["code", "import", "--workspace", workspace, "--history-commits", "0"]);
    expect(imported.code, imported.stderr).toBe(0);
    const args = ["code", "plan", "--workspace", workspace, "--provider", "openai", "--model", "gpt-5-mini",
      "--prompt", "Review refreshSession, endSession and signToken, plus computeTax, publishInvoice and InvoiceSchema."];
    const single = await okb([...args, "--workers", "1"]);
    expect(single.code, single.stderr).toBe(0);
    expect(single.stdout).toContain("Shared task budget — 4096 estimated input tokens");
    expect(single.stdout).not.toContain("Conditional synthesis —");
    const multi = [...args, "--workers", "2", "--context-tokens", "8193"];
    const preview = await okb(multi);
    const json = await okb([...multi, "--json"]);
    expect(preview.code, preview.stderr).toBe(0);
    expect(json.code, json.stderr).toBe(0);
    const { budget, id } = JSON.parse(json.stdout) as OrchestrationPlan;
    expect(preview.stdout).toContain(id);
    expect(preview.stdout).toContain("Shared task budget — 8193 estimated input tokens");
    expect(budget.workerTokens).toHaveLength(2);
    expect([...preview.stdout.matchAll(/Worker share — (\d+) input tokens/gu)].map((m) => Number(m[1]))).toEqual(budget.workerTokens);
    expect(preview.stdout).toContain(`Reserved ${budget.retryTokens} tokens for retries and ${budget.synthesisTokens} for conditional synthesis`);
    expect(preview.stdout).toContain("Independent reports are joined locally");
    expect(preview.stdout).toContain("Conditional synthesis — openai/gpt-5-mini");
    expect(preview.stdout).toContain("Preview and approve a new request");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 15_000);

test("trusted MCP discovery excludes coding operations", () => {
  expect(mcpOps(true).filter((op) => op.name.startsWith("code_"))).toEqual([]);
});
