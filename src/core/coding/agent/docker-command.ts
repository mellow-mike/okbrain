import type { Context } from "@earendil-works/chord";
import { ExecutionError, err, ok, toError, type Result, type ShellExecOptions, type ShellExecResult } from "@earendil-works/pi-durable/env";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { realpath } from "node:fs/promises";
import type { DockerWorkerConfig } from "../docker-worker.ts";
import { AgentError } from "./state.ts";

const dockerCommand = ["docker", "--host", "unix:///var/run/docker.sock"] as const;
const maxTimeoutMs = 2_147_483_647;

export interface PlannedDockerCommand {
  name: string;
  argv: string[];
  cleanup: () => Promise<void>;
}

/**
 * Build the hardened `docker run` invocation for one agent command under the
 * `automatic` policy: only the isolated copy is mounted read-write, with the
 * same container hardening flags as `docker-worker.ts`.
 */
export function planDockerAgentCommand(
  config: DockerWorkerConfig,
  realWorktreePath: string,
  command: string,
  ids: { uid?: number; gid?: number } = {},
): PlannedDockerCommand {
  if (/[,"\r\n]/.test(realWorktreePath)) {
    throw new AgentError("The isolated copy path cannot contain commas, quotes, or line breaks for Docker execution.");
  }
  const uid = ids.uid ?? process.getuid?.();
  const gid = ids.gid ?? process.getgid?.();
  if (!uid || !gid) {
    throw new AgentError("Docker command execution requires a non-root Linux service account.");
  }
  const name = `okbrain-agent-cmd-${randomUUID()}`;
  const argv = [
    ...dockerCommand,
    "run",
    "--rm",
    "--interactive",
    "--init",
    "--name",
    name,
    "--label",
    "okbrain.role=coding-agent-command",
    "--pull",
    "never",
    "--log-driver",
    "none",
    "--read-only",
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges",
    "--user",
    `${uid}:${gid}`,
    "--pids-limit",
    "128",
    "--cpus",
    "1",
    "--memory",
    "512m",
    "--memory-swap",
    "512m",
    "--network",
    config.network,
    "--tmpfs",
    "/tmp:rw,noexec,nosuid,nodev,size=64m,mode=1777",
    "--env",
    "HOME=/tmp",
    "--env",
    "TMPDIR=/tmp",
    "--env",
    "GIT_TERMINAL_PROMPT=0",
    "--env",
    "GIT_CONFIG_NOSYSTEM=1",
    "--mount",
    `type=bind,source=${realWorktreePath},target=/workspace,bind-recursive=disabled`,
    "--workdir",
    "/workspace",
    "--entrypoint",
    "/bin/bash",
    config.image,
    "-c",
    command,
  ];
  return {
    name,
    argv,
    async cleanup() {
      const child = Bun.spawn([...dockerCommand, "rm", "--force", name], {
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
      });
      const timer = setTimeout(() => child.kill(), 5000);
      try {
        await child.exited;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

export async function execInDockerWorker(
  config: DockerWorkerConfig,
  worktreePath: string,
  command: string,
  options: ShellExecOptions | undefined,
  context: Context,
): Promise<Result<ShellExecResult, ExecutionError>> {
  const signal = context.abortSignal;
  if (signal?.aborted) return err(new ExecutionError("aborted", "aborted"));

  let timeoutMs: number | undefined;
  if (options?.timeout !== undefined) {
    if (!Number.isFinite(options.timeout) || options.timeout <= 0) {
      return err(new ExecutionError("timeout", "Invalid timeout: must be a finite number of seconds"));
    }
    timeoutMs = options.timeout * 1000;
    if (timeoutMs > maxTimeoutMs) {
      return err(new ExecutionError("timeout", "Invalid timeout: exceeds maximum supported duration"));
    }
  }

  let planned: PlannedDockerCommand;
  try {
    const canonical = await realpath(worktreePath);
    planned = planDockerAgentCommand(config, canonical, command);
  } catch (error) {
    const cause = toError(error);
    return err(new ExecutionError("spawn_error", cause.message, cause));
  }

  return await new Promise<Result<ShellExecResult, ExecutionError>>((resolveResult) => {
    const [binary, ...args] = planned.argv;
    let settled = false;
    let timedOut = false;
    let callbackError: ExecutionError | undefined;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    const child = spawn(binary!, args, { stdio: ["ignore", "pipe", "pipe"] });
    const stdoutDecoder = new TextDecoder();
    const stderrDecoder = new TextDecoder();

    const finish = (result: Result<ShellExecResult, ExecutionError>) => {
      if (settled) return;
      settled = true;
      if (timeoutId) clearTimeout(timeoutId);
      signal?.removeEventListener("abort", onAbort);
      resolveResult(result);
    };

    const killContainer = () => {
      try { child.kill("SIGKILL"); } catch { /* already exited */ }
      void planned.cleanup().catch(() => {});
    };

    const onAbort = () => killContainer();

    const emit = (text: string) => {
      if (settled || !text || !options?.onOutput || callbackError) return;
      try {
        options.onOutput(text, context);
      } catch (error) {
        callbackError = new ExecutionError("callback_error", toError(error).message, toError(error));
        killContainer();
      }
    };

    signal?.addEventListener("abort", onAbort, { once: true });
    if (timeoutMs !== undefined) {
      timeoutId = setTimeout(() => {
        timedOut = true;
        killContainer();
      }, timeoutMs);
    }

    child.stdout?.on("data", (chunk: Buffer) => emit(stdoutDecoder.decode(chunk, { stream: true })));
    child.stderr?.on("data", (chunk: Buffer) => emit(stderrDecoder.decode(chunk, { stream: true })));
    child.once("error", (error) => finish(err(new ExecutionError("spawn_error", error.message, error))));
    child.once("close", (code) => {
      const restOut = stdoutDecoder.decode();
      const restErr = stderrDecoder.decode();
      if (restOut) emit(restOut);
      if (restErr) emit(restErr);
      if (callbackError) return finish(err(callbackError));
      if (signal?.aborted) return finish(err(new ExecutionError("aborted", "aborted")));
      if (timedOut) return finish(err(new ExecutionError("timeout", `Command timed out after ${options?.timeout} seconds`)));
      finish(ok({ exitCode: code ?? 1 }));
    });
  });
}
