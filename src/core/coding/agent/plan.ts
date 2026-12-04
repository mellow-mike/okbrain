import type { Context } from "@earendil-works/chord";
import { Type } from "@earendil-works/pi-ai";
import {
  defineExtension,
  defineTool,
  section,
  type ConversationId,
  type Extension,
  type Harness,
} from "@earendil-works/pi-durable";
import { AgentError, AgentPlanDoc, type AgentPlanState } from "./types.ts";

export const submitPlanToolName = "submit_plan";

export function createPlanExtension() {
  const submitPlan = defineTool({
    name: submitPlanToolName,
    description: "Submit a concrete implementation plan for human approval before making edits or running commands. Ends the current turn.",
    replay: "safe",
    parameters: Type.Object({
      title: Type.String({ minLength: 1, maxLength: 160 }),
      summary: Type.String({ minLength: 1, maxLength: 2048 }),
      steps: Type.Array(Type.String({ minLength: 1, maxLength: 512 }), { minItems: 1, maxItems: 32 }),
      files: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 512 }), { maxItems: 64 })),
      checks: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 512 }), { maxItems: 16 })),
    }, { additionalProperties: false }),
    async execute(args, api, context) {
      const proposedAt = new Date().toISOString();
      const next: AgentPlanState = {
        status: "proposed",
        title: args.title.trim(),
        summary: args.summary.trim(),
        steps: args.steps.map((step) => step.trim()),
        files: (args.files ?? []).map((file) => file.trim()),
        checks: (args.checks ?? []).map((check) => check.trim()),
        proposedAt,
        decidedAt: "",
        note: "",
      };
      await api.commit(async (tx) => {
        const doc = await tx.doc(AgentPlanDoc, api.conversationId);
        Object.assign(doc, next);
      }, context);
      return {
        content: [{ type: "text", text: `Plan "${next.title}" submitted for approval.` }],
        details: next,
        control: { terminate: true },
      };
    },
  });

  const planSection = section("approved_plan", async (input, context) => {
    const plan = await input.read.snapshot(AgentPlanDoc, input.conversationId, context);
    if (!plan || plan.status !== "approved" || plan.steps.length === 0) return undefined;
    const lines = [
      `Approved plan: ${plan.title}`,
      plan.summary,
      "Checklist:",
      ...plan.steps.map((step, index) => `${index + 1}. ${step}`),
    ];
    if (plan.files.length > 0) lines.push(`Target files: ${plan.files.join(", ")}`);
    if (plan.checks.length > 0) lines.push(`Verification checks: ${plan.checks.join(", ")}`);
    return lines.join("\n");
  });

  const extension: Extension = defineExtension({
    name: "okbrain-agent-plan",
    tools: [submitPlan],
    sections: [planSection],
  });

  return { submitPlan, extension };
}

export async function decideAgentPlan(
  harness: Harness,
  conversationId: ConversationId,
  decision: "approve" | "reject",
  note: string | undefined,
  context: Context,
): Promise<AgentPlanState> {
  const decidedAt = new Date().toISOString();
  let updated: AgentPlanState | undefined;
  await harness.commit(async (tx) => {
    const doc = await tx.doc(AgentPlanDoc, conversationId);
    if (doc.status !== "proposed") {
      throw new AgentError("There is no proposed plan waiting for a decision.", 409, "NO_PROPOSED_PLAN");
    }
    doc.status = decision === "approve" ? "approved" : "rejected";
    doc.decidedAt = decidedAt;
    doc.note = (note ?? "").trim();
    updated = { ...doc, steps: [...doc.steps], files: [...doc.files], checks: [...doc.checks] };
  }, context);
  return updated!;
}
