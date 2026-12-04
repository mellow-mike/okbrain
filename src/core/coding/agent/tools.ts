import {
  defineExtension,
  section,
  wrapTool,
  type Extension,
  type ToolRegistration,
} from "@earendil-works/pi-durable";
import {
  CodingTools,
  createBashTool,
  createEditTool,
  createReadTool,
  createWriteTool,
} from "@earendil-works/pi-durable/tools";
import { AgentSessionDoc, type AgentMode } from "./types.ts";

const baseRead = createReadTool();
const baseWrite = createWriteTool();
const baseEdit = createEditTool();

export interface AgentToolBundle {
  codingToolsExtension: Extension;
  agentCoreExtension: Extension;
  readTool: ToolRegistration;
  writeTool: ToolRegistration;
  editTool: ToolRegistration;
  bashTool: ToolRegistration;
}

export function createAgentToolBundle(options: {
  getScrubbedEnv: () => Record<string, string>;
  getWorktreePath: () => string;
}): AgentToolBundle {
  const bashTool = createBashTool({
    prepare: (execution) => {
      execution.inheritEnv = false;
      execution.env = { ...options.getScrubbedEnv() };
      execution.cwd = options.getWorktreePath();
    },
  });

  const agentCoreExtension: Extension = defineExtension({
    name: "okbrain-agent-core",
    tools: [bashTool],
    wraps: [
      wrapTool(baseRead, (read) => ({ ...read, replay: "safe" })),
    ],
    sections: [
      section("agent_instructions", async (input, context) => {
        const sessionDoc = await input.read.snapshot(AgentSessionDoc, input.conversationId, context);
        const mode = sessionDoc?.mode ?? "agent";
        const scopes = sessionDoc?.scopes?.length ? sessionDoc.scopes.join(", ") : ".";
        const shared = [
          "You are a coding agent working inside an isolated Git worktree managed by okbrain.",
          `Permitted directories: ${scopes}. Excluded paths (lock files, node_modules, build output, secrets, .git) cannot be read or written by file tools.`,
          "Cite workspace-relative file paths and line numbers for findings, and only describe verification commands that actually ran.",
        ];
        if (mode === "plan") {
          return [
            ...shared,
            "You are in Plan mode: inspect the codebase with read and map tools without editing files or running shell commands. Call submit_plan with a concise, actionable plan when ready.",
          ].join(" ");
        }
        if (mode === "ask") {
          return [
            ...shared,
            "You are in Ask mode: answer the user's question using read and map tools without editing files or running shell commands.",
          ].join(" ");
        }
        return [
          ...shared,
          "You are in Agent mode: inspect the codebase, make focused edits in the isolated copy, and run checks when needed. Never attempt to push or publish changes.",
        ].join(" ");
      }),
    ],
  });

  return {
    codingToolsExtension: CodingTools,
    agentCoreExtension,
    readTool: baseRead,
    writeTool: baseWrite,
    editTool: baseEdit,
    bashTool,
  };
}

export function toolsForAgentMode(
  mode: AgentMode,
  bundle: AgentToolBundle,
  mapTools: readonly ToolRegistration[],
  submitPlan: ToolRegistration,
): ToolRegistration[] {
  if (mode === "plan") {
    return [bundle.readTool, ...mapTools, submitPlan];
  }
  if (mode === "ask") {
    return [bundle.readTool, ...mapTools];
  }
  return [bundle.readTool, bundle.writeTool, bundle.editTool, bundle.bashTool, ...mapTools];
}
