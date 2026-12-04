import { existsSync, mkdirSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { gatewayEnvironment, providerKeyStatus } from "./ai/local-keys.ts";
import { RECIPES } from "./ai/recipes.ts";
import { BrainMountError, changeBrainMount } from "./brain-mounts.ts";
import { ConfigError, defaultNewBrainPath, listBrains, loadConfig, saveConfig, type SetupConfig } from "./config.ts";
import { userGitHubTokenStatus, type SetupFetch } from "./github-token.ts";

export class SetupError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export interface SetupOptions {
  fetch?: SetupFetch;
  home?: string;
}

export interface SetupStateInput {
  bundle: string;
  brain: string | null;
  readonly: boolean;
  planStatus?: { connected: boolean; account?: string | null; email?: string | null };
  projects?: Array<{ id: string; title: string }>;
  home?: string;
}

export interface SetupState {
  readonly: boolean;
  status: "not_started" | "in_progress" | "completed" | "skipped";
  step: number;
  shouldOpen: boolean;
  defaultBrainPath: string;
  defaultBrainDisplay: string;
  defaultBrainExists: boolean;
  brain: {
    exists: boolean;
    initialized: boolean;
    name: string | null;
    path: string;
    displayPath: string;
    readonly: boolean;
    hasDefaultBundle: boolean;
  };
  ai: {
    ready: boolean;
    source: "key" | "plan" | "local" | "none";
    provider: string | null;
    model: string | null;
    planConnected: boolean;
    planAccount: string | null;
    keys: Array<{ provider: string; saved: boolean; environment: boolean }>;
  };
  github: {
    connected: boolean;
    login: string | null;
  };
  project: {
    ready: boolean;
    count: number;
    first: { id: string; title: string } | null;
  };
}

export interface ProviderKeyCheckResult {
  ok: boolean;
  code: "ready" | "denied" | "rate-limited" | "unreachable" | "timed-out" | "provider-error";
  modelCount?: number;
  message: string;
}

export interface LocalServerProbe {
  provider: "ollama" | "lmstudio" | "llamacpp";
  label: string;
  baseUrl: string;
  models: string[];
}

export interface FolderEntry {
  name: string;
  path: string;
  displayPath: string;
  isGit: boolean;
  isBrain: boolean;
}

export interface FolderListing {
  path: string;
  displayPath: string;
  parent: string | null;
  isGit: boolean;
  isBrain: boolean;
  folders: FolderEntry[];
}

const KEY_PATTERN = /^[\x21-\x7e]{1,4096}$/;
const MAX_CHECK_BYTES = 512 * 1024;
const CHECK_TIMEOUT_MS = 8000;
const LOCAL_PROBE_TIMEOUT_MS = 1500;
const LOCAL_PROVIDERS = new Set(["ollama", "lmstudio", "llamacpp", "local"]);
const CHECKABLE_PROVIDERS = new Set(["openai", "anthropic", "gemini", "openrouter"]);

export function displayHomePath(path: string, home = homedir()): string {
  const normalizedPath = resolve(path);
  const homes = [resolve(home)];
  try {
    const realHome = realpathSync(home);
    if (!homes.includes(realHome)) homes.push(realHome);
  } catch { /* home may not exist yet */ }
  for (const base of homes) {
    if (normalizedPath === base) return "~";
    const prefix = base.endsWith("/") || base.endsWith("\\") ? base : base + "/";
    const altPrefix = base.endsWith("\\") ? base : base + "\\";
    if (normalizedPath.startsWith(prefix)) return "~/" + normalizedPath.slice(prefix.length).replace(/\\/g, "/");
    if (normalizedPath.startsWith(altPrefix)) return "~/" + normalizedPath.slice(altPrefix.length).replace(/\\/g, "/");
  }
  return normalizedPath;
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function isBrainInitialized(path: string): boolean {
  if (!isDirectory(path)) return false;
  if (existsSync(join(path, "index.md"))) return true;
  try {
    return readdirSync(path).some((entry) => entry.endsWith(".md") && !entry.startsWith("."));
  } catch {
    return false;
  }
}

function clampStep(value: unknown, fallback = 1): number {
  if (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 5) return value;
  return fallback;
}

export function getSetupState(input: SetupStateInput): SetupState {
  const home = input.home ?? homedir();
  const cfg = loadConfig();
  const defaultBrainPath = defaultNewBrainPath({ os: process.platform, env: process.env, home, cwd: process.cwd() });
  const defaultBrainExists = isDirectory(defaultBrainPath);
  const brainExists = isDirectory(input.bundle);
  const brainInitialized = isBrainInitialized(input.bundle);

  const keys = providerKeyStatus();
  const activeKey = keys.find((item) => item.saved || item.environment);
  const planConnected = Boolean(input.planStatus?.connected);
  const configuredProvider = cfg.ai?.provider?.trim() || null;
  const configuredModel = cfg.ai?.model?.trim() || null;
  const localConfigured = Boolean(configuredProvider && LOCAL_PROVIDERS.has(configuredProvider));

  let aiSource: SetupState["ai"]["source"] = "none";
  let aiProvider: string | null = configuredProvider;
  if (activeKey && (!localConfigured || activeKey.provider === configuredProvider)) {
    aiSource = "key";
    aiProvider = configuredProvider && keys.some((item) => item.provider === configuredProvider && (item.saved || item.environment))
      ? configuredProvider
      : activeKey.provider;
  } else if (planConnected) {
    aiSource = "plan";
    aiProvider = "chatgpt-plan";
  } else if (localConfigured) {
    aiSource = "local";
    aiProvider = configuredProvider === "local" ? "ollama" : configuredProvider;
  }

  let github = { connected: false, login: null as string | null };
  try {
    const status = userGitHubTokenStatus();
    github = { connected: status.saved, login: status.login };
  } catch {
    /* Leave GitHub disconnected if the token database cannot be opened. */
  }

  const projects = input.projects ?? [];
  const savedSetup = cfg.setup;
  const status: SetupState["status"] =
    savedSetup?.status === "in_progress" || savedSetup?.status === "completed" || savedSetup?.status === "skipped"
      ? savedSetup.status
      : "not_started";
  const step = clampStep(savedSetup?.step, 1);
  const shouldOpen = status === "in_progress" || !brainExists;

  return {
    readonly: input.readonly,
    status,
    step,
    shouldOpen,
    defaultBrainPath,
    defaultBrainDisplay: displayHomePath(defaultBrainPath, home),
    defaultBrainExists,
    brain: {
      exists: brainExists,
      initialized: brainInitialized,
      name: input.brain ?? (basename(input.bundle) || null),
      path: input.bundle,
      displayPath: displayHomePath(input.bundle, home),
      readonly: input.readonly,
      hasDefaultBundle: Boolean(cfg.defaultBundle),
    },
    ai: {
      ready: aiSource !== "none",
      source: aiSource,
      provider: aiProvider,
      model: configuredModel,
      planConnected,
      planAccount: input.planStatus?.email ?? input.planStatus?.account ?? null,
      keys,
    },
    github,
    project: {
      ready: projects.length > 0,
      count: projects.length,
      first: projects[0] ? { id: projects[0].id, title: projects[0].title } : null,
    },
  };
}

export function saveSetupProgress(input: { status: SetupConfig["status"]; step?: unknown }): SetupConfig {
  if (input.status !== "in_progress" && input.status !== "completed" && input.status !== "skipped")
    throw new SetupError("Choose a valid setup status.");
  const cfg = loadConfig();
  const next: SetupConfig = {
    status: input.status,
    step: clampStep(input.step, input.status === "completed" ? 5 : clampStep(cfg.setup?.step, 1)),
    updatedAt: new Date().toISOString(),
  };
  saveConfig({ ...cfg, setup: next });
  return next;
}

function expandHome(raw: string, home: string): string {
  const trimmed = raw.trim();
  if (trimmed === "~") return resolve(home);
  if (/^~[/\\]/.test(trimmed)) return resolve(join(home, trimmed.slice(2)));
  return resolve(trimmed);
}

function deriveMountName(path: string, existingNames: Set<string>): string {
  const raw = basename(path)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "");
  const base = (raw || "brain").slice(0, 56);
  if (!existingNames.has(base)) return base;
  for (let index = 2; index < 1000; index++) {
    const candidate = `${base}-${index}`;
    if (!existingNames.has(candidate)) return candidate;
  }
  return `${base}-${Date.now().toString(36)}`;
}

export function configureSetupBrain(
  input: { mode: unknown; path?: unknown; name?: unknown },
  home = homedir(),
): { name: string; path: string; displayPath: string; created: boolean; defaultBundle: boolean } {
  const mode = input.mode;
  if (mode !== "create" && mode !== "open") throw new SetupError("Choose create or open for the brain folder.");
  const fallback = defaultNewBrainPath({ os: process.platform, env: process.env, home, cwd: process.cwd() });
  const rawPath = typeof input.path === "string" && input.path.trim() ? input.path.trim() : mode === "create" ? fallback : "";
  if (!rawPath || rawPath.length > 4096 || /[\x00-\x1f\x7f]/u.test(rawPath))
    throw new SetupError("Enter the absolute path of a local brain folder.");
  const target = expandHome(rawPath, home);
  if (!isAbsolute(target)) throw new SetupError("Enter the absolute path of a local brain folder.");

  const mounts = listBrains();
  const existingMount = mounts.find((mount) => {
    if (mount.path === target) return true;
    try {
      return isDirectory(target) && isDirectory(mount.path) && realpathSync(mount.path) === realpathSync(target);
    } catch {
      return false;
    }
  });

  let created = false;
  let mountName = existingMount?.name;
  if (!existingMount) {
    const names = new Set(mounts.map((mount) => mount.name));
    const chosenName = typeof input.name === "string" && input.name.trim() ? input.name.trim() : deriveMountName(target, names);
    const exists = isDirectory(target);
    const effectiveAction = mode === "create" && (!exists || !existsSync(join(target, "index.md"))) ? "create" : "register";
    if (effectiveAction === "register" && !exists)
      throw new SetupError("This folder was not found. Choose an existing folder or create a new brain.", 404);
    try {
      const result = changeBrainMount({ action: effectiveAction, name: chosenName, path: target, readonly: false });
      mountName = result.name;
      created = effectiveAction === "create";
    } catch (error) {
      if (error instanceof BrainMountError) throw new SetupError(error.message, error.status);
      if (error instanceof ConfigError) throw new SetupError(error.message, 400);
      throw error;
    }
  } else if (mode === "create" && !existsSync(join(target, "index.md")) && !isDirectory(target)) {
    mkdirSync(target, { recursive: true });
  }

  const canonical = isDirectory(target) ? realpathSync(target) : target;
  const cfg = loadConfig();
  saveConfig({ ...cfg, defaultBundle: canonical });
  return {
    name: mountName!,
    path: canonical,
    displayPath: displayHomePath(canonical, home),
    created,
    defaultBundle: true,
  };
}

async function readBoundedJsonSafe(response: Response, signal: AbortSignal, limit = MAX_CHECK_BYTES): Promise<unknown> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > limit) {
    await response.body?.cancel().catch(() => {});
    return null;
  }
  const reader = response.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
  try {
    return JSON.parse(Buffer.concat(chunks, total).toString("utf8"));
  } catch {
    return null;
  }
}

export async function checkSetupProviderKey(
  rawProvider: unknown,
  rawKey: unknown,
  fetchImpl: SetupFetch = fetch,
): Promise<ProviderKeyCheckResult> {
  if (typeof rawProvider !== "string" || !CHECKABLE_PROVIDERS.has(rawProvider))
    throw new SetupError("Choose OpenAI, Anthropic, Gemini, or OpenRouter.");
  let apiKey: string | undefined;
  if (typeof rawKey === "string" && rawKey.trim()) {
    if (!KEY_PATTERN.test(rawKey.trim()))
      throw new SetupError("Enter an API key up to 4,096 visible characters.");
    apiKey = rawKey.trim();
  } else {
    const envVar = RECIPES[rawProvider]?.apiKeyEnv;
    apiKey = envVar ? gatewayEnvironment()[envVar] : undefined;
  }
  if (!apiKey) throw new SetupError("Paste an API key to check.");

  const url =
    rawProvider === "openai"
      ? "https://api.openai.com/v1/models"
      : rawProvider === "anthropic"
        ? "https://api.anthropic.com/v1/models"
        : rawProvider === "gemini"
          ? "https://generativelanguage.googleapis.com/v1beta/models"
          : "https://openrouter.ai/api/v1/key";
  const headers: Record<string, string> = { accept: "application/json" };
  if (rawProvider === "gemini") headers["x-goog-api-key"] = apiKey;
  else if (rawProvider === "anthropic") {
    headers["anthropic-version"] = "2023-06-01";
    if (apiKey.includes("sk-ant-oat")) headers.authorization = `Bearer ${apiKey}`;
    else headers["x-api-key"] = apiKey;
  } else {
    headers.authorization = `Bearer ${apiKey}`;
  }

  const signal = AbortSignal.timeout(CHECK_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetchImpl(url, { method: "GET", headers, redirect: "error", signal });
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    return timedOut
      ? { ok: false, code: "timed-out", message: "The provider did not respond in time. Check again." }
      : { ok: false, code: "unreachable", message: "Could not reach the provider. Check your connection and check again." };
  }
  if (response.status === 401 || response.status === 403) {
    await response.body?.cancel().catch(() => {});
    return { ok: false, code: "denied", message: "The provider refused this key. Check the key and check again." };
  }
  if (response.status === 429) {
    await response.body?.cancel().catch(() => {});
    return { ok: false, code: "rate-limited", message: "The provider rate limit was reached. Wait a moment and check again." };
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    return { ok: false, code: "provider-error", message: `The provider returned HTTP ${response.status}. Check again.` };
  }
  const payload = await readBoundedJsonSafe(response, signal);
  const obj = payload && typeof payload === "object" && !Array.isArray(payload) ? (payload as Record<string, unknown>) : null;
  let modelCount: number | undefined;
  if (rawProvider === "openai" || rawProvider === "anthropic") {
    if (Array.isArray(obj?.data)) modelCount = obj.data.length;
  } else if (rawProvider === "gemini") {
    if (Array.isArray(obj?.models)) modelCount = obj.models.length;
  }
  const message =
    typeof modelCount === "number" && modelCount > 0
      ? `The key works. ${modelCount} ${modelCount === 1 ? "model is" : "models are"} available.`
      : "The key works.";
  return { ok: true, code: "ready", ...(modelCount !== undefined ? { modelCount } : {}), message };
}

export async function probeLocalAiServers(fetchImpl: SetupFetch = fetch): Promise<{ servers: LocalServerProbe[] }> {
  const candidates: Array<{ provider: LocalServerProbe["provider"]; label: string; baseUrl: string }> = [
    { provider: "ollama", label: "Ollama", baseUrl: RECIPES.ollama!.chat!.baseUrl },
    { provider: "lmstudio", label: "LM Studio", baseUrl: RECIPES.lmstudio!.chat!.baseUrl },
    { provider: "llamacpp", label: "llama.cpp", baseUrl: RECIPES.llamacpp!.chat!.baseUrl },
  ];
  const results = await Promise.all(
    candidates.map(async (candidate): Promise<LocalServerProbe | null> => {
      const signal = AbortSignal.timeout(LOCAL_PROBE_TIMEOUT_MS);
      try {
        const response = await fetchImpl(`${candidate.baseUrl}/models`, {
          method: "GET",
          headers: { accept: "application/json" },
          redirect: "error",
          signal,
        });
        if (!response.ok) {
          await response.body?.cancel().catch(() => {});
          return null;
        }
        const payload = await readBoundedJsonSafe(response, signal, 256 * 1024);
        const rows = payload && typeof payload === "object" && Array.isArray((payload as { data?: unknown }).data)
          ? ((payload as { data: unknown[] }).data)
          : [];
        const models = rows
          .map((item) => (item && typeof item === "object" && typeof (item as { id?: unknown }).id === "string"
            ? (item as { id: string }).id.trim()
            : ""))
          .filter(Boolean)
          .slice(0, 50);
        return { ...candidate, models };
      } catch {
        return null;
      }
    }),
  );
  return { servers: results.filter((item): item is LocalServerProbe => item !== null) };
}

export function listSetupFolders(rawPath?: string | null, home = homedir()): FolderListing {
  const normalizedHome = resolve(home);
  let target = normalizedHome;
  if (typeof rawPath === "string" && rawPath.trim()) {
    if (rawPath.length > 4096 || /[\x00-\x1f\x7f]/u.test(rawPath))
      throw new SetupError("Enter a valid local folder path.");
    target = expandHome(rawPath, normalizedHome);
  }
  if (!isDirectory(target)) throw new SetupError("That folder could not be opened.", 404);
  const canonical = realpathSync(target);
  const parentDir = dirname(canonical);
  const entries = readdirSync(canonical, { withFileTypes: true });
  const folders: FolderEntry[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const childPath = join(canonical, entry.name);
    let childIsDir = entry.isDirectory();
    if (!childIsDir && entry.isSymbolicLink()) childIsDir = isDirectory(childPath);
    if (!childIsDir) continue;
    folders.push({
      name: entry.name,
      path: childPath,
      displayPath: displayHomePath(childPath, normalizedHome),
      isGit: existsSync(join(childPath, ".git")),
      isBrain: existsSync(join(childPath, "index.md")),
    });
    if (folders.length >= 200) break;
  }
  folders.sort((left, right) => left.name.localeCompare(right.name, undefined, { sensitivity: "base" }));
  return {
    path: canonical,
    displayPath: displayHomePath(canonical, normalizedHome),
    parent: parentDir !== canonical ? parentDir : null,
    isGit: existsSync(join(canonical, ".git")),
    isBrain: existsSync(join(canonical, "index.md")),
    folders,
  };
}
