// Owner-only routes for agent sessions in the local app. `api.ts` checks the
// local app token before calling this and refuses project tokens, the team
// listener, and MCP. Runs started here keep going while the server runs, and
// the event stream relays them.
import { isAbsolute } from "node:path";
import { codingProviders, type CodingProvider } from "../durable.ts";
import { AgentRuntime, type AgentAttachment, type AgentRuntimeOptions } from "./runtime.ts";
import {
  AgentConsentError, AgentError, AgentSessionBusyError, AgentSessionMissingError, agentModes, approvalDecisions, commandPolicies,
  type AgentMode, type ApprovalDecision, type CommandPolicy,
} from "./state.ts";
import type { ModelThinkingLevel } from "@earendil-works/pi-ai";

type Input = Record<string, unknown>;

export class AgentControlError extends Error {
  constructor(message: string, readonly status = 400, readonly details: Record<string, unknown> = {}) { super(message); }
}

const thinkingLevels = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
const postRoutes = new Set(["/start", "/message", "/resume", "/approve", "/plan", "/mode", "/stop", "/discard", "/rename", "/apply", "/archive", "/delete"]);

function text(input: Input, key: string, limit: number, required = true): string | undefined {
  const value = input[key];
  if (value === undefined && !required) return undefined;
  if (typeof value !== "string" || !value.trim() || Buffer.byteLength(value) > limit) throw new AgentControlError(`Enter a valid ${key}.`);
  return value;
}

function workspaceOf(input: Input): string {
  const workspace = text(input, "workspace", 4096)!;
  if (!isAbsolute(workspace)) throw new AgentControlError("Enter the absolute path of the project folder.");
  return workspace;
}

function sessionOf(input: Input): string {
  return text(input, "session", 64)!;
}

function choice<T extends string>(input: Input, key: string, allowed: readonly T[]): T | undefined {
  const value = input[key];
  if (value === undefined) return undefined;
  if (!allowed.includes(value as T)) throw new AgentControlError(`Choose ${allowed.join(", ")} for ${key}.`);
  return value as T;
}

function foldersOf(input: Input): string[] | undefined {
  const value = input.folders;
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length === 0 || value.length > 32 || value.some((folder) => typeof folder !== "string" || folder.length > 1024))
    throw new AgentControlError("Choose up to 32 folders.");
  return value as string[];
}

function controlError(error: unknown): unknown {
  if (error instanceof AgentControlError) return error;
  if (error instanceof AgentConsentError)
    return new AgentControlError(error.message, 409, { code: error.code, changes: error.changes, requested: error.requested });
  if (error instanceof AgentSessionMissingError) return new AgentControlError(error.message, 404);
  if (error instanceof AgentSessionBusyError) return new AgentControlError(error.message, 409, { code: "session_busy" });
  if (error instanceof AgentError) return new AgentControlError(error.message, 409);
  return error;
}

export class AgentControl {
  readonly #runtime: AgentRuntime;
  #closed = false;

  constructor(options: AgentRuntimeOptions = {}) {
    this.#runtime = new AgentRuntime(options);
  }

  async dispatch(method: "GET" | "POST", path: string, input: Input, canWrite: () => boolean): Promise<unknown> {
    try { return await this.#dispatch(method, path, input, canWrite); }
    catch (error) { throw controlError(error); }
  }

  /** Attach a client to one session's events. Errors come before the stream starts. */
  async attach(input: Input): Promise<AgentAttachment> {
    if (this.#closed) throw new AgentControlError("okbrain is closing.", 503);
    try { return await this.#runtime.attach(workspaceOf(input), sessionOf(input)); }
    catch (error) { throw controlError(error); }
  }

  async #dispatch(method: "GET" | "POST", path: string, input: Input, canWrite: () => boolean): Promise<unknown> {
    if (method === "GET") {
      if (path === "/sessions") return { sessions: await this.#runtime.sessions(workspaceOf(input)) };
      if (path === "/session") return this.#runtime.summary(workspaceOf(input), sessionOf(input));
      if (path === "/changes") return this.#runtime.changes(workspaceOf(input), sessionOf(input));
      if (path === "/consent") return this.#runtime.consent(workspaceOf(input));
      throw new AgentControlError("Agent route not found.", 404);
    }
    if (!postRoutes.has(path)) throw new AgentControlError("Agent route not found.", 404);
    if (this.#closed || !canWrite()) throw new AgentControlError("Open a writable brain to change local coding sessions.", 403);
    const workspace = workspaceOf(input);
    const background = { wait: false };
    if (path === "/start") {
      const thinking = choice(input, "thinking", thinkingLevels) as ModelThinkingLevel | undefined;
      const provider = choice(input, "provider", codingProviders) as CodingProvider | undefined;
      const policy = choice(input, "policy", commandPolicies) as CommandPolicy | undefined;
      const mode = choice(input, "mode", agentModes) as AgentMode | undefined;
      const folders = foldersOf(input);
      const model = text(input, "model", 256, false);
      const requestId = text(input, "requestId", 128, false);
      return this.#runtime.start({
        workspace, message: text(input, "message", 64 * 1024)!,
        ...(provider ? { provider } : {}), ...(model ? { model } : {}), ...(thinking ? { thinking } : {}),
        ...(folders ? { folders } : {}), ...(policy ? { policy } : {}), ...(mode ? { mode } : {}),
        ...(requestId ? { requestId } : {}), consent: input.consent === true,
      }, background);
    }
    const session = sessionOf(input);
    if (path === "/message") {
      const mode = choice(input, "mode", agentModes) as AgentMode | undefined;
      const whenBusy = choice(input, "whenBusy", ["steer", "followUp"] as const);
      const requestId = text(input, "requestId", 128, false);
      return this.#runtime.message({
        workspace, session, message: text(input, "message", 64 * 1024)!,
        ...(requestId ? { requestId } : {}), ...(whenBusy ? { whenBusy } : {}), ...(mode ? { mode } : {}),
      }, background);
    }
    if (path === "/resume") return this.#runtime.resume(workspace, session, background);
    if (path === "/approve") {
      const decision = choice(input, "decision", approvalDecisions) as ApprovalDecision | undefined;
      if (!decision) throw new AgentControlError("Choose allow-once, allow-always, or deny.");
      const note = text(input, "note", 8 * 1024, false);
      return this.#runtime.decide({ workspace, session, approval: text(input, "approval", 64)!, decision, ...(note ? { note } : {}) }, background);
    }
    if (path === "/plan") return this.#runtime.approvePlan(workspace, session, background);
    if (path === "/mode") {
      const mode = choice(input, "mode", agentModes) as AgentMode | undefined;
      if (!mode) throw new AgentControlError("Choose agent, plan, or ask.");
      return this.#runtime.setMode(workspace, session, mode);
    }
    if (path === "/stop") return this.#runtime.abort(workspace, session);
    if (path === "/discard") {
      const filePath = text(input, "path", 1024, false);
      return this.#runtime.discard(workspace, session, filePath);
    }
    if (path === "/rename") return this.#runtime.rename(workspace, session, text(input, "title", 80)!);
    if (path === "/apply") {
      const previewId = text(input, "previewId", 64, false);
      return this.#runtime.apply(workspace, session, { approved: input.approved === true, ...(previewId ? { previewId } : {}) });
    }
    if (path === "/archive") return this.#runtime.archive(workspace, session, input.archived !== false);
    return this.#runtime.remove(workspace, session);
  }

  async close(): Promise<void> {
    this.#closed = true;
    await this.#runtime.close();
  }
}
