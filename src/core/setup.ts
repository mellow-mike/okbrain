// The app's setup flow (#setup): readiness, saved progress, the brain choice
// on step 1, the key check on step 2, and the folder list a browser uses in
// place of a native folder panel. Everything here reads or writes per-user
// state on this computer. The report never contains a key or token.

import { existsSync, mkdirSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { RECIPES } from "./ai/recipes.ts";
import { gatewayEnvironment } from "./ai/local-keys.ts";
import { BrainMountError, changeBrainMount, createIndex, folderPath } from "./brain-mounts.ts";
import { ConfigError, listBrains, loadConfig, saveConfig, type OkbConfig } from "./config.ts";
import { codingProviders, listCodingModels, type CodingProvider } from "./coding/durable.ts";
import { checkProviderModel, type ProviderCheckOutcome } from "./coding/provider-check.ts";
import { sameDir } from "./sync.ts";

export const SETUP_STEPS = 5;
const folderLimit = 500;

/** What setup needs to know about one folder, read from its top level only. */
export interface FolderState {
  path: string;
  exists: boolean;
  /** The folder has an OKF `index.md`. */
  brain: boolean;
  /** The folder has no visible entries. */
  empty: boolean;
}

export function folderState(path: string): FolderState {
  try {
    const entries = readdirSync(path, { withFileTypes: true });
    return {
      path, exists: true,
      brain: entries.some((entry) => entry.name === "index.md" && entry.isFile()),
      empty: !entries.some((entry) => !entry.name.startsWith(".")),
    };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    const missing = code === "ENOENT" || code === "ENOTDIR";
    return { path, exists: !missing, brain: false, empty: missing };
  }
}

export interface SetupProgress { step: number; finished: boolean }

export function setupProgress(cfg: OkbConfig = loadConfig()): SetupProgress {
  const saved: Record<string, unknown> = cfg.setup && typeof cfg.setup === "object" && !Array.isArray(cfg.setup) ? cfg.setup : {};
  const step = typeof saved.step === "number" && Number.isInteger(saved.step) && saved.step >= 1 && saved.step <= SETUP_STEPS
    ? saved.step : 1;
  return { step, finished: saved.finished === true };
}

/** Save the step to resume at, or that setup finished. Finishing is final until the user runs setup again. */
export function saveSetupProgress(input: Record<string, unknown>): SetupProgress {
  const { step, finished } = input;
  if (step !== undefined && (typeof step !== "number" || !Number.isInteger(step) || step < 1 || step > SETUP_STEPS))
    throw new ConfigError(`Choose a setup step from 1 to ${SETUP_STEPS}.`);
  if (finished !== undefined && typeof finished !== "boolean") throw new ConfigError("Send whether setup finished as true or false.");
  const cfg = loadConfig();
  const current = setupProgress(cfg);
  const next = { step: step ?? current.step, finished: finished ?? current.finished };
  saveConfig({ ...cfg, setup: { ...(cfg.setup && typeof cfg.setup === "object" ? cfg.setup : {}), ...next } });
  return next;
}

/** The suggested folder for a new brain (the maintainer's choice, 2026-12-04). */
export const suggestedBrain = (home: string = homedir()) => join(home, "okbrain");

export interface BrainReadiness extends FolderState {
  readonly: boolean;
  /** `defaultBundle` names this folder, so the CLI opens it too. */
  isDefault: boolean;
  suggested: FolderState & { served: boolean };
}

export function brainReadiness(bundle: string, readonly: boolean, home: string = homedir(), cfg: OkbConfig = loadConfig()): BrainReadiness {
  const suggested = folderState(suggestedBrain(home));
  return {
    ...folderState(bundle), readonly,
    isDefault: typeof cfg.defaultBundle === "string" && sameDir(cfg.defaultBundle, bundle),
    suggested: { ...suggested, served: sameDir(suggested.path, bundle) },
  };
}

/**
 * Open setup at start when the app has no brain or the user left setup
 * part-way. A user with a brain who never started setup is not interrupted,
 * and a read-only server cannot save setup's choices.
 */
export function setupOpensAtStart(brain: BrainReadiness, progress: SetupProgress): boolean {
  return !brain.readonly && !progress.finished && (!brain.brain || progress.step > 1);
}

const checkable = { openai: "openai", anthropic: "anthropic", gemini: "google", openrouter: "openrouter" } as const satisfies
  Partial<Record<keyof typeof RECIPES, CodingProvider>>;

/** The provider and model a first project starts with: the first provider with a key, else the first in Pi's list. */
export function projectDefaults(): { provider: CodingProvider; model: string } | null {
  const env = gatewayEnvironment();
  const catalog = listCodingModels();
  const keyed = Object.entries(checkable).find(([recipe]) => {
    const variable = RECIPES[recipe]?.apiKeyEnv;
    return variable !== undefined && Boolean(env[variable]);
  });
  const order: CodingProvider[] = keyed ? [keyed[1], ...codingProviders] : [...codingProviders];
  for (const provider of order) {
    const models = catalog.find((entry) => entry.provider === provider)?.models ?? [];
    const recipe = Object.entries(checkable).find(([, value]) => value === provider)?.[0];
    const preferred = recipe ? RECIPES[recipe]?.chat?.defaultModel : undefined;
    const model = models.find((entry) => entry.id === preferred)?.id ?? models[0]?.id;
    if (model) return { provider, model };
  }
  return null;
}

/** Check a pasted key with the provider check used by coding projects. Makes one fixed-origin request; saves nothing. */
export async function checkSetupKey(
  input: Record<string, unknown>, signal: AbortSignal, transport: typeof fetch = fetch,
): Promise<ProviderCheckOutcome & { model?: string }> {
  const { provider, key } = input;
  if (typeof provider !== "string" || !Object.hasOwn(checkable, provider))
    throw new TypeError("Choose OpenAI, Anthropic, Gemini, or OpenRouter to check a key.");
  if (typeof key !== "string" || !key.trim() || key.length > 4096) throw new TypeError("Paste an API key up to 4,096 characters.");
  const coding = checkable[provider as keyof typeof checkable];
  const models = listCodingModels().find((entry) => entry.provider === coding)?.models ?? [];
  const preferred = RECIPES[provider]?.chat?.defaultModel;
  const model = models.find((entry) => entry.id === preferred)?.id ?? models[0]?.id;
  if (!model) return { code: "model-unavailable" };
  return { ...await checkProviderModel({ provider: coding, model, apiKey: key }, signal, transport), model };
}

const localServers = [
  { provider: "ollama", label: "Ollama", models: "http://127.0.0.1:11434/v1/models" },
  { provider: "lmstudio", label: "LM Studio", models: "http://127.0.0.1:1234/v1/models" },
  { provider: "llamacpp", label: "llama.cpp", models: "http://127.0.0.1:8080/v1/models" },
] as const;

/** Look for a local model server on its usual port. Each request goes to 127.0.0.1 and gives up after 1.5 s. */
export async function findLocalModels(transport: typeof fetch = fetch) {
  const found = await Promise.all(localServers.map(async ({ provider, label, models }) => {
    try {
      const response = await transport(models, { redirect: "error", signal: AbortSignal.timeout(1500) });
      if (!response.ok) return null;
      const text = await response.text();
      if (text.length > 256 * 1024) return null;
      const data = (JSON.parse(text) as { data?: unknown }).data;
      const ids = Array.isArray(data)
        ? data.flatMap((row) => row && typeof row === "object" && typeof (row as { id?: unknown }).id === "string"
          ? [(row as { id: string }).id.slice(0, 256)] : []).slice(0, 50)
        : [];
      return { provider, label, models: ids };
    } catch { return null; }
  }));
  return found.filter((server) => server !== null);
}

function mountNameFor(path: string): string {
  const base = (basename(path) || "brain").replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^[^a-zA-Z0-9]+/, "").slice(0, 56) || "brain";
  const taken = new Set(listBrains().map((mount) => mount.name));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

export interface BrainChoice {
  /** The folder the app and the CLI now open. */
  bundle: string;
  /** The named mount the app should select, or null for the served folder. */
  brain: string | null;
  created: boolean;
}

/**
 * Step 1. Keep the served folder, create a brain (in `~/okbrain` unless the
 * user picked another folder), or open an existing folder. The chosen folder
 * becomes `defaultBundle`. A browser reaches a folder other than the served
 * one through a named mount; the Mac app reopens the folder itself instead.
 */
export function chooseSetupBrain(
  input: Record<string, unknown>,
  options: { served: string; current: string; currentBrain: string | null; desktop: boolean; home?: string },
): BrainChoice {
  const { choice } = input;
  if (choice !== "keep" && choice !== "create" && choice !== "open")
    throw new ConfigError("Choose Keep this brain, Create a new brain, or Open a brain folder.");
  const { served, current, desktop } = options;
  const path = choice === "keep" ? current
    : input.path === undefined && choice === "create" ? suggestedBrain(options.home) : folderPath(input.path);
  const state = folderState(path);
  if (choice === "open" && !state.exists) throw new BrainMountError("This folder was not found. Choose another folder.", 404);
  if (state.exists && !statSync(path).isDirectory()) throw new BrainMountError("The selected path is a file. Choose a folder.", 409);
  if (choice === "create" && state.exists && !state.brain && !state.empty)
    throw new BrainMountError("This folder already contains files. Choose Open a brain folder to use it, or pick an empty folder.", 409);

  let created = false;
  if (!state.brain && state.empty) {
    mkdirSync(path, { recursive: true });
    createIndex(path);
    created = true;
  }
  let brain: string | null = null;
  if (choice === "keep") brain = options.currentBrain;
  else if (!desktop && !sameDir(path, served)) {
    brain = listBrains().find((mount) => sameDir(mount.path, path))?.name
      ?? changeBrainMount({ action: "register", name: mountNameFor(path), path, readonly: false }).name;
  }
  const bundle = realpathSync(path);
  const cfg = loadConfig();
  saveConfig({ ...cfg, defaultBundle: bundle });
  return { bundle, brain, created };
}

/**
 * The folders inside one folder, for choosing a brain or project folder in a
 * browser. Lists names only, skips hidden folders, and stops at 500.
 */
export function listFolders(value: unknown, home: string = homedir()) {
  const requested = value === undefined || value === null || value === "" ? home : folderPath(value);
  let path: string;
  try { path = realpathSync(requested); }
  catch { throw new BrainMountError("This folder was not found.", 404); }
  if (!statSync(path).isDirectory()) throw new BrainMountError("The selected path is a file. Choose a folder.", 409);
  let names: string[];
  try {
    names = readdirSync(path, { withFileTypes: true }).filter((entry) => {
      if (entry.name.startsWith(".")) return false;
      if (entry.isDirectory()) return true;
      if (!entry.isSymbolicLink()) return false;
      try { return statSync(join(path, entry.name)).isDirectory(); } catch { return false; }
    }).map((entry) => entry.name).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  } catch { throw new BrainMountError("okbrain cannot read this folder.", 403); }
  const parent = dirname(path);
  return {
    path,
    parent: parent === path ? null : parent,
    home,
    brain: existsSync(join(path, "index.md")),
    truncated: names.length > folderLimit,
    folders: names.slice(0, folderLimit).map((name) => ({ name, path: join(path, name), brain: existsSync(join(path, name, "index.md")) })),
  };
}
