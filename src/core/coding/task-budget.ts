import type { Models } from "@earendil-works/pi-ai/models";
import type { Message } from "@earendil-works/pi-ai";
import { estimateMessageTokens } from "@earendil-works/pi-ai/utils/estimate";
import { AgentDoc, defineDoc, defineDocFamily, defineExtension, GenerationTask, hook, type Session } from "@earendil-works/pi-durable";
import { codingBudget, estimateCodingContext, outboundCodingMessages, type CodingBudget, type RequestRouting } from "./history.ts";
import { openRouterRouting } from "./router.ts";

export type TaskBudget = {
  limitTokens: number;
  workerTokens: number[];
  retryTokens: number;
  synthesisTokens: number;
};

/** One durable balance for the entire request. Protect each outstanding first call
 * from a sibling's retries, then release any unused part of that reservation. */
export const TaskBalance = defineDocFamily({
  kind: "okb.orchestration.balance", version: 1, scope: "session", family: true,
  initial: (_seed: null): { remaining: number; reserved: number[]; blocked: number } => ({
    remaining: 0, reserved: [], blocked: 0,
  }),
});

export const CallSlot = defineDoc({
  kind: "okb.orchestration.slot", version: 1, scope: "conversation", history: "latest", fork: "initial",
  initial: () => ({ requestId: "", index: -1 }),
});

/** Pi runs this hook on every generation, including tool follow-ups and recovery.
 * Hooks are fail-soft, so only an explicitly authorized message can pass the
 * synchronous provider boundary in budgetedModels. Nothing is added to the prompt. */
export function taskBudgetExtension(session: () => Session, routing: RequestRouting, models: Models, budget: CodingBudget | undefined) {
  return defineExtension({
    name: "okbrain-task-budget",
    hooks: [hook(GenerationTask, {
      async beforeRequest({ messages }, api, context) {
        const requestId = routing.taskRequestId;
        if (!requestId || !messages.length) return;
        const slot = await api.snapshot(CallSlot, api.conversationId, context);
        if (slot?.requestId !== requestId) return;
        // The provider boundary reports local window and routing errors. Leave
        // the balance intact so a different approved model can still run.
        const ref = (await api.snapshot(AgentDoc, api.conversationId, context))?.model;
        const model = ref && models.getModel(ref.provider, ref.modelId);
        if (!model || !budget) return;
        openRouterRouting(model, routing.openRouter);
        const active = model.contextWindow > 0 ? codingBudget(model) : budget;
        if (estimateCodingContext(messages) > active.limitTokens) return;
        const outgoing = outboundCodingMessages(messages);
        const tokens = outgoing.reduce((sum, message) => sum + estimateMessageTokens(message), 0);
        const allowed = await session().commit(async (tx) => {
          const balance = await tx.doc(TaskBalance, requestId, null);
          if (slot.index < 0 || slot.index >= balance.reserved.length) return false;
          const protectedTokens = balance.reserved.reduce((total, value, i) => i === slot.index ? total : total + value, 0);
          if (tokens > balance.remaining - protectedTokens) {
            balance.blocked++;
            return false;
          }
          balance.remaining -= tokens;
          balance.reserved[slot.index] = 0;
          return true;
        }, context);
        if (!allowed) return;
        const first: Message = { ...outgoing[0]! };
        (routing.authorized ??= new WeakSet()).add(first);
        return { messages: [first, ...outgoing.slice(1)] };
      },
    })],
  });
}
