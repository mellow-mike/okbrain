// Confined worktrees and tool sets for orchestrated work orders. Each work
// order runs in its own isolated copy and conversation environment, resolved
// through `AgentWorkOrderEnvDoc` in `HarnessOptions.env`.
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { budgetedModels, codingBudget, type RequestRouting } from "../history.ts";
import { taskBudgetExtension } from "../task-budget.ts";
import type { Models } from "@earendil-works/pi-ai/models";
import {
  createRegistry,
  defineExtension,
  Harness,
  MemoryStorage,
} from "@earendil-works/pi-durable";
import { basename, join } from "node:path";
import type { AtlasLocation } from "../atlas/store.ts";
import type { DockerWorkerConfig } from "../docker-worker.ts";
import {
  AgentWorkOrderEnvDoc,
  createOrchestration,
  orchestrationExtension,
  orchestrationReceipt,
  type AgentWorkOrderEnvState,
  type OrchestrationInput,
  type OrchestrationResult,
  type WorkOrderAgentScope,
} from "../orchestrator.ts";
export { AgentWorkOrderEnvDoc, type AgentWorkOrderEnvState };
import { ConfinedEnv, Confinement, normaliseFolders, scrubbedShellEnvironment } from "./confined-env.ts";
import { policyExtension } from "./policy.ts";
import {
  localProjectId,
  prepareProjectPaths,
  privateDirectory,
  projectPaths,
  type AgentMode,
  type CommandPolicy,
} from "./state.ts";
import { bashTool, editTool, mapTools, readTool, writeTool } from "./tools.ts";
import {
  branchSlug,
  createIsolatedCopy,
  isolatedCopyChanges,
  lineEndingSettings,
  removeIsolatedCopy,
  type CopyChanges,
} from "./worktree.ts";

const backgroundContext = BACKGROUND_CONTEXT;

export interface PreparedAgentWorkOrder {
  orderId: string;
  scope: string;
  agentScope: WorkOrderAgentScope;
}

export interface PreparedAgentOrchestration {
  workspace: string;
  hooks: string;
  input: OrchestrationInput;
  workOrders: PreparedAgentWorkOrder[];
  diffs: () => Promise<Record<string, CopyChanges>>;
  cleanup: () => Promise<void>;
}

const workOrderToolsByMode: Record<AgentMode, string[]> = {
  agent: ["read", "write", "edit", "bash", "map_search", "read_ranges", "map_facts", "map_checks", "last_commit"],
  plan: ["read", "map_search", "read_ranges", "map_facts", "map_checks", "last_commit"],
  ask: ["read", "map_search", "read_ranges", "map_facts", "map_checks", "last_commit"],
};

function inside(path: string, parent: string): boolean {
  return parent === "." || path === parent || path.startsWith(`${parent}/`);
}

/** Give each planned work order its own isolated Git worktree and confined tool set. */
export async function prepareAgentOrchestration(options: {
  workspace: string;
  session: string;
  stateDir?: string;
  input: OrchestrationInput;
  mode?: AgentMode;
  permittedFolders?: readonly string[];
}): Promise<PreparedAgentOrchestration> {
  const mode = options.mode ?? "agent";
  const tools = [...workOrderToolsByMode[mode]];
  const permitted = normaliseFolders(options.permittedFolders ?? ["."]);
  const paths = projectPaths(localProjectId(options.workspace), options.stateDir);
  prepareProjectPaths(paths);

  const taken = new Set<string>();
  const workOrders: PreparedAgentWorkOrder[] = [];
  const createdCopies: { path: string; branch: string }[] = [];

  try {
    const orders = [];
    for (const order of options.input.orders) {
      const scope = normaliseFolders([order.scope])[0]!;
      const folders = order.manifest.projects.length
        ? normaliseFolders(order.manifest.projects)
        : scope === "." ? permitted : [scope];
      // The order already contains its excerpts. Refuse it before dispatch if
      // its scope exceeds consent, since narrowing only the tools would be too late.
      if (folders.some((folder) => !inside(folder, scope) || !permitted.some((parent) => inside(folder, parent)))
        || [...order.sources, ...order.manifest.files].some(({ path }) => !folders.some((folder) => inside(path, folder))))
        throw new Error(`Work order ${order.id} exceeds its permitted folders. Plan it again with the selected folders.`);

      const slug = branchSlug(`${options.session}-${order.id}`);
      const copy = await createIsolatedCopy(
        options.workspace,
        paths.worktrees,
        slug,
        paths.hooks,
        (name) => taken.has(name),
      );
      taken.add(copy.name);
      createdCopies.push({ path: copy.path, branch: copy.branch });

      new Confinement(copy.path, folders).verifyFolders();

      const agentScope: WorkOrderAgentScope = {
        worktreePath: copy.path,
        branch: copy.branch,
        baseCommit: copy.base,
        scopes: folders,
        mode,
        tools,
      };
      workOrders.push({ orderId: order.id, scope: order.scope, agentScope });
      orders.push({ ...order, agentScope });
    }

    return {
      workspace: options.workspace,
      hooks: paths.hooks,
      input: { ...options.input, orders },
      workOrders,
      async diffs() {
        const result: Record<string, CopyChanges> = {};
        for (const item of workOrders) {
          result[item.orderId] = await isolatedCopyChanges(
            item.agentScope.worktreePath,
            item.agentScope.baseCommit,
            paths.hooks,
          );
        }
        return result;
      },
      async cleanup() {
        for (const copy of createdCopies) {
          await removeIsolatedCopy(options.workspace, copy.path, copy.branch, paths.hooks);
        }
      },
    };
  } catch (error) {
    for (const copy of createdCopies) {
      await removeIsolatedCopy(options.workspace, copy.path, copy.branch, paths.hooks).catch(() => {});
    }
    throw error;
  }
}

/** Run prepared work orders on a Pi Durable harness where each worker gets its own confined `ConfinedEnv`. */
export async function runAgentOrchestration(options: {
  prepared: PreparedAgentOrchestration;
  models: Models;
  provider: string;
  model: string;
  stateDir?: string;
  atlas?: AtlasLocation;
  policy?: CommandPolicy;
  dockerWorker?: DockerWorkerConfig;
  sourceEnv?: NodeJS.ProcessEnv;
  shellPath?: string;
}): Promise<{
  receipt: ReturnType<typeof orchestrationReceipt>;
  diffs: Record<string, CopyChanges>;
  orchestration?: OrchestrationResult;
}> {
  const { prepared } = options;
  const paths = projectPaths(localProjectId(prepared.workspace), options.stateDir);
  prepareProjectPaths(paths);
  const lineEndings = await lineEndingSettings(prepared.workspace, paths.hooks);
  const policy: CommandPolicy = options.policy ?? "ask";

  const orderByWorktree = new Map(prepared.workOrders.map((item) => [item.agentScope.worktreePath, item]));
  const envCache = new Map<string, ConfinedEnv>();
  const orderFor = (worktreePath: string) => {
    const order = orderByWorktree.get(worktreePath);
    if (!order) throw new Error("No work order owns this isolated copy.");
    return order;
  };
  const getOrderEnv = (worktreePath: string) => {
    let cached = envCache.get(worktreePath);
    if (!cached) {
      const { scopes } = orderFor(worktreePath).agentScope;
      const scratch = privateDirectory(join(paths.tmp, basename(worktreePath)));
      const shellEnv = scrubbedShellEnvironment(
        { home: paths.home, tmp: scratch, gitConfig: paths.gitConfig, lineEndings },
        options.sourceEnv,
      );
      const confinement = new Confinement(worktreePath, scopes, { readable: [scratch] });
      cached = new ConfinedEnv({
        confinement,
        scratch,
        shellEnv,
        policy: () => policy,
        ...(options.dockerWorker ? { dockerWorker: options.dockerWorker } : {}),
        ...(options.shellPath ? { shellPath: options.shellPath } : {}),
      });
      envCache.set(worktreePath, cached);
    }
    return cached;
  };

  let harness!: Harness;
  const map = mapTools({
    harness: () => harness,
    checkout: prepared.workspace,
    atlas: options.atlas ?? {},
    base: (root) => orderFor(root).agentScope.baseCommit,
    hooks: paths.hooks,
    runsWithoutAsking: () => false,
  });

  const registry = createRegistry();
  registry.install(orchestrationExtension);
  const routing: RequestRouting = { openRouter: prepared.input.openRouter };
  if (prepared.input.budget) routing.taskRequestId = prepared.input.requestId;
  const model = options.models.getModel(options.provider, options.model);
  if (!model) throw new Error("The agent orchestration model is unavailable.");
  const budget = codingBudget(model);
  registry.install(taskBudgetExtension(() => harness, routing, options.models, budget));
  registry.install(defineExtension({
    name: "okbrain-agent-workorder-tools",
    tools: [readTool, writeTool, editTool, bashTool, ...map],
  }));
  registry.install(policyExtension({
    session: () => harness,
    confinement: async (conversationId, ctx) => {
      const doc = await harness.snapshot(AgentWorkOrderEnvDoc, conversationId, ctx);
      if (!doc?.worktreePath) throw new Error("No isolated copy for this work order.");
      return getOrderEnv(doc.worktreePath).confinement;
    },
    policy: () => policy,
    covered: () => true,
    approved: () => false,
    folder: "orchestration",
    ...(options.dockerWorker ? { dockerWorker: options.dockerWorker } : {}),
  }));

  const storage = new MemoryStorage();
  harness = await Harness.open(
    storage,
    {
      models: budgetedModels(options.models, budget, prepared.input.requestId, routing),
      settings: routing.taskRequestId ? { retry: { enabled: false } } : undefined,
      registry,
      env: async (target, envContext) => {
        const doc = await target.read.snapshot(AgentWorkOrderEnvDoc, target.conversationId, envContext);
        if (doc?.worktreePath) return getOrderEnv(doc.worktreePath);
        return undefined;
      },
    },
    backgroundContext,
  );

  try {
    const root = await harness.root(backgroundContext, {
      agent: { model: { provider: options.provider, modelId: options.model }, tools: [] },
    });
    const taskId = await createOrchestration(root, prepared.input, backgroundContext);
    const settled = await harness.waitForTask(taskId, backgroundContext);
    const receipt = orchestrationReceipt(settled.state.outcome);
    const diffs = await prepared.diffs();
    return { receipt, diffs, orchestration: receipt.orchestration };
  } finally {
    await harness.close(backgroundContext);
  }
}
