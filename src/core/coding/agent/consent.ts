import type { DockerWorkerConfig } from "../docker-worker.ts";
import { excludedPath, invalidPathCharacters } from "../repository-context.ts";
import { AgentError, isCommandPolicyMode, type CommandPolicyMode } from "./types.ts";

export interface ConsentSnapshot {
  provider: string;
  model: string;
  scopes: string[];
  commandPolicy: CommandPolicyMode;
}

export interface ConsentRecord extends ConsentSnapshot {
  consentedAt: string;
  actor: string;
}

export type ConsentReason = "initial" | "provider" | "model" | "scopes" | "command_policy";

export interface ConsentCheckResult {
  required: boolean;
  reasons: ConsentReason[];
  stricterPolicyOnly: boolean;
}

const policyRanks: Record<CommandPolicyMode, number> = {
  ask: 0,
  allow_approved: 1,
  automatic: 2,
};

export function policyRank(policy: CommandPolicyMode): number {
  return policyRanks[policy];
}

export function isLooserPolicy(next: CommandPolicyMode, previous: CommandPolicyMode): boolean {
  return policyRank(next) > policyRank(previous);
}

export function isStricterPolicy(next: CommandPolicyMode, previous: CommandPolicyMode): boolean {
  return policyRank(next) < policyRank(previous);
}

export function requireCommandPolicy(value: unknown): CommandPolicyMode {
  if (!isCommandPolicyMode(value)) {
    throw new AgentError("Choose a valid command policy: ask, allow_approved, or automatic.", 400, "INVALID_POLICY");
  }
  return value;
}

export function requireDockerForAutomatic(policy: CommandPolicyMode, dockerWorker: DockerWorkerConfig | undefined): void {
  if (policy === "automatic" && !dockerWorker) {
    throw new AgentError(
      "Automatic command execution is available only when the hardened Docker worker is configured.",
      409,
      "AUTOMATIC_REQUIRES_DOCKER",
    );
  }
}

export function normalizeAgentScopes(scopes: readonly string[] | undefined): string[] {
  const input = scopes && scopes.length > 0 ? scopes : ["."];
  if (input.length > 8) {
    throw new AgentError("Choose between 1 and 8 workspace-relative directories.", 400, "INVALID_SCOPES");
  }
  const normalized = new Set<string>();
  for (const raw of input) {
    const cleaned = raw.trim().replaceAll("\\", "/");
    if (!cleaned || cleaned.startsWith("/") || cleaned.startsWith("~") || invalidPathCharacters.test(cleaned)) {
      throw new AgentError(`Permitted directory ${JSON.stringify(raw)} must be a workspace-relative path.`, 400, "INVALID_SCOPES");
    }
    const parts = cleaned.split("/").filter((part) => part.length > 0 && part !== ".");
    if (parts.some((part) => part === "..")) {
      throw new AgentError(`Permitted directory ${JSON.stringify(raw)} cannot traverse upward.`, 400, "INVALID_SCOPES");
    }
    const joined = parts.join("/") || ".";
    if (joined !== "." && (excludedPath(joined) || excludedPath(`${joined}/_`))) {
      throw new AgentError(`Permitted directory ${JSON.stringify(joined)} is excluded by repository safety rules.`, 400, "INVALID_SCOPES");
    }
    normalized.add(joined);
  }
  if (normalized.has(".")) return ["."];
  return [...normalized].sort();
}

export function scopesEqual(left: readonly string[], right: readonly string[]): boolean {
  const sortedLeft = normalizeAgentScopes(left);
  const sortedRight = normalizeAgentScopes(right);
  return sortedLeft.length === sortedRight.length && sortedLeft.every((scope, index) => scope === sortedRight[index]);
}

export function evaluateConsent(current: ConsentSnapshot, saved: ConsentRecord | null): ConsentCheckResult {
  if (!saved || !saved.consentedAt) {
    return { required: true, reasons: ["initial"], stricterPolicyOnly: false };
  }
  const reasons: ConsentReason[] = [];
  if (current.provider !== saved.provider) reasons.push("provider");
  if (current.model !== saved.model) reasons.push("model");
  if (!scopesEqual(current.scopes, saved.scopes)) reasons.push("scopes");
  if (isLooserPolicy(current.commandPolicy, saved.commandPolicy)) reasons.push("command_policy");
  const stricterPolicyOnly = reasons.length === 0 && isStricterPolicy(current.commandPolicy, saved.commandPolicy);
  return { required: reasons.length > 0, reasons, stricterPolicyOnly };
}
