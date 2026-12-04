import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { join } from "node:path";
import {
  createOrchestration,
  orchestrationReceipt,
  type OrchestrationInput,
  type OrchestrationResult,
  type WorkOrderAgentScope,
} from "../orchestrator.ts";
import { normalizeAgentScopes } from "./consent.ts";
import {
  gitLastCommitToolName,
  mapChecksToolName,
  mapFactsToolName,
  mapSearchToolName,
} from "./map-tools.ts";
import type { OpenAgentHandle } from "./runner.ts";
import type { AgentMode, WorktreeDiffResult } from "./types.ts";
import {
  agentStateRoot,
  createSessionWorktree,
  diffWorktree,
  removeSessionWorktree,
  worktreeBranchName,
} from "./worktree.ts";

const backgroundContext = BACKGROUND_CONTEXT;

export interface PreparedAgentWorkOrder {
  orderId: string;
  scope: string;
  agentScope: WorkOrderAgentScope;
}

export interface PreparedAgentOrchestration {
  input: OrchestrationInput;
  workOrders: PreparedAgentWorkOrder[];
  diffs: () => Promise<Record<string, WorktreeDiffResult>>;
  cleanup: () => Promise<void>;
}

const defaultWorkOrderTools: Record<AgentMode, string[]> = {
  agent: ["read", "write", "edit", "bash", mapSearchToolName, mapFactsToolName, mapChecksToolName, gitLastCommitToolName],
  plan: ["read", mapSearchToolName, mapFactsToolName, mapChecksToolName, gitLastCommitToolName],
  ask: ["read", mapSearchToolName, mapFactsToolName, mapChecksToolName, gitLastCommitToolName],
};

/**
 * Give each planned work order its own isolated Git worktree and confined tool set.
 * Fan-out stays controlled by `planOrchestration`'s atlas evidence rules.
 */
export async function prepareAgentOrchestration(options: {
  workspace: string;
  projectKey: string;
  session: string;
  stateDir?: string;
  input: OrchestrationInput;
  mode?: AgentMode;
  permittedScopes?: readonly string[];
}): Promise<PreparedAgentOrchestration> {
  const mode = options.mode ?? "agent";
  const allowedTools = [...defaultWorkOrderTools[mode]];
  const workOrders: PreparedAgentWorkOrder[] = [];
  const createdWorktrees: { worktreePath: string; branch: string }[] = [];

  try {
    const orders = [];
    for (const order of options.input.orders) {
      const safeOrderId = order.id.replace(/[^a-z0-9_-]+/giu, "-").toLowerCase() || "order";
      const targetPath = join(
        agentStateRoot(options.stateDir),
        options.projectKey,
        "worktrees",
        `${options.session}-${safeOrderId}`,
      );
      const branch = worktreeBranchName(`${options.session}-${safeOrderId}`);
      const created = await createSessionWorktree({
        workspace: options.workspace,
        worktreePath: targetPath,
        title: `${options.session} ${order.scope}`,
        branch,
      });
      createdWorktrees.push({ worktreePath: created.worktreePath, branch: created.branch });

      const orderScopes = order.manifest.projects.length > 0
        ? normalizeAgentScopes(order.manifest.projects)
        : normalizeAgentScopes(order.scope === "." ? options.permittedScopes : [order.scope]);

      const agentScope: WorkOrderAgentScope = {
        worktreePath: created.worktreePath,
        branch: created.branch,
        baseCommit: created.baseCommit,
        scopes: orderScopes,
        mode,
        tools: allowedTools,
      };
      workOrders.push({ orderId: order.id, scope: order.scope, agentScope });
      orders.push({ ...order, agentScope });
    }

    const input: OrchestrationInput = {
      ...options.input,
      orders,
    };

    return {
      input,
      workOrders,
      async diffs() {
        const results: Record<string, WorktreeDiffResult> = {};
        for (const item of workOrders) {
          results[item.orderId] = await diffWorktree(
            item.agentScope.worktreePath,
            item.agentScope.baseCommit,
            item.agentScope.branch,
            item.agentScope.scopes,
          );
        }
        return results;
      },
      async cleanup() {
        for (const item of createdWorktrees) {
          await removeSessionWorktree(options.workspace, item.worktreePath, item.branch);
        }
      },
    };
  } catch (error) {
    for (const item of createdWorktrees) {
      await removeSessionWorktree(options.workspace, item.worktreePath, item.branch).catch(() => {});
    }
    throw error;
  }
}

export async function runAgentOrchestration(
  handle: OpenAgentHandle,
  prepared: PreparedAgentOrchestration,
): Promise<{
  receipt: ReturnType<typeof orchestrationReceipt>;
  diffs: Record<string, WorktreeDiffResult>;
  orchestration?: OrchestrationResult;
}> {
  const taskId = await createOrchestration(handle.conversation, prepared.input, backgroundContext);
  const settled = await handle.harness.waitForTask(taskId, backgroundContext);
  const receipt = orchestrationReceipt(settled.state.outcome);
  const diffs = await prepared.diffs();
  return { receipt, diffs, orchestration: receipt.orchestration };
}
