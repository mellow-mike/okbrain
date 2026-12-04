import { createModels, type Models } from "@earendil-works/pi-ai/models";
import { anthropicProvider } from "@earendil-works/pi-ai/providers/anthropic";
import { googleProvider } from "@earendil-works/pi-ai/providers/google";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";
import { openrouterProvider } from "@earendil-works/pi-ai/providers/openrouter";
import type { CodingProvider } from "../durable.ts";
import { AgentError } from "./types.ts";

const providerRegistry = {
  openai: { key: "OPENAI_API_KEY", create: openaiProvider },
  anthropic: { key: "ANTHROPIC_API_KEY", create: anthropicProvider },
  google: { key: "GEMINI_API_KEY", create: googleProvider },
  openrouter: { key: "OPENROUTER_API_KEY", create: openrouterProvider },
} as const;

export function agentProviderKeyEnv(provider: CodingProvider): string {
  return providerRegistry[provider].key;
}

export function resolveAgentCredential(
  provider: CodingProvider,
  options: { apiKey?: string; allowEnvKey?: boolean } = {},
): string | undefined {
  if (options.apiKey?.trim()) return options.apiKey.trim();
  if (options.allowEnvKey === false) return undefined;
  const envValue = process.env[providerRegistry[provider].key];
  return envValue?.trim() || undefined;
}

export function createAgentModels(
  provider: CodingProvider,
  options: { apiKey?: string; allowEnvKey?: boolean; routeKeys?: Partial<Record<CodingProvider, string | undefined>> } = {},
): Models {
  const entry = providerRegistry[provider];
  if (!entry) {
    throw new AgentError(`Unsupported coding provider: ${provider}.`, 400, "INVALID_PROVIDER");
  }
  const primaryKey = resolveAgentCredential(provider, options);
  const models = createModels({
    authContext: {
      env: async (name) => {
        if (name === entry.key) return primaryKey;
        for (const [candidate, info] of Object.entries(providerRegistry)) {
          if (info.key !== name) continue;
          const explicit = options.routeKeys?.[candidate as CodingProvider]?.trim();
          if (explicit) return explicit;
          if (options.allowEnvKey !== false) return process.env[info.key]?.trim() || undefined;
        }
        return undefined;
      },
      fileExists: async () => false,
    },
  });
  for (const info of Object.values(providerRegistry)) {
    models.setProvider(info.create());
  }
  return models;
}
