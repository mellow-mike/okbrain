import type { Context } from "@earendil-works/chord";
import { ExecutionError, err, ok, toError, type Result, type ShellExecOptions, type ShellExecResult } from "@earendil-works/pi-durable/env";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { chmod, lstat, mkdir, realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { DockerWorkerConfig } from "../docker-worker.ts";
import { AgentError } from "./types.ts";

const dockerCommand = ["docker", "--host", "unix:///var/run/docker.sock"] as const;
const exactAllowlist = new Set(["PATH", "LANG", "TERM", "SHELL", "USER", "LOGNAME"]);
const windowsAllowlist = new Set(["Path", "PATHEXT", "SystemRoot", "ComSpec", "WINDIR"]);
const localeKeyPattern = /^LC_[A-Z0-9_]+$/u;
const maxTimeoutMs = 2_147_483_647;

async function ensurePrivateDir(directory: string): Promise<void> {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const info = await lstat(directory);
  if (!info.isDirectory()) throw new AgentError("Agent shell directory must be a directory.", 409);
  if (process.platform !== "win32" && (info.mode & 0o077) !== 0) {
    await chmod(directory, 0o700);
  }
}

export async function prepareScrubbedShellEnv(options: {
  projectHomeDir: string;
  sessionTmpDir: string;
  sourceEnv?: NodeJS.ProcessEnv;
}): Promise<Record<string, string>> {
  const source = options.sourceEnv ?? process.env;
  await ensurePrivateDir(options.projectHomeDir);
  await ensurePrivateDir(options.sessionTmpDir);

  const gitConfigPath = join(options.projectHomeDir, ".gitconfig");
  const gitConfigContent = "[credential]\n\thelper =\n[core]\n\tfsmonitor = false\n";
  await writeFile(gitConfigPath, gitConfigContent, { mode: 0o600 });
  if (process.platform !== "win32") {
    await chmod(gitConfigPath, 0o600);
  }

  const scrubbed: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    if (typeof value !== "string") continue;
    if (
      exactAllowlist.has(key)
      || localeKeyPattern.test(key)
      || (process.platform === "win32" && windowsAllowlist.has(key))
    ) {
      scrubbed[key] = value;
    }
  }

  if (!scrubbed.TERM) scrubbed.TERM = "dumb";
  scrubbed.HOME = options.projectHomeDir;
  scrubbed.TMPDIR = options.sessionTmpDir;
  if (process.platform === "win32") {
    scrubbed.TMP = options.sessionTmpDir;
    scrubbed.TEMP = options.sessionTmpDir;
  }
  scrubbed.GIT_TERMINAL_PROMPT = "0";
  scrubbed.GIT_CONFIG_NOSYSTEM = "1";
  scrubbed.GIT_CONFIG_GLOBAL = gitConfigPath;
  return scrubbed;
}

export interface PlannedDockerCommand {
  name: string;
  argv: string[];
  cleanup: () => Promise<void>;
}

export function planDockerAgentCommand(
  config: DockerWorkerConfig,
  realWorktreePath: string,
  command: string,
  ids: { uid?: number; gid?: number } = {},
): PlannedDockerCommand {
  if (/[,"\r\n]/.test(realWorktreePath)) {
    throw new AgentError("Worktree path cannot contain commas, quotes, or line breaks for Docker execution.", 409);
  }
  const uid = ids.uid ?? process.getuid?.();
  const gid = ids.gid ?? process.getgid?.();
  if (!uid || !gid) {
    throw new AgentError("Docker command execution requires a non-root Linux service account.", 409);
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
    const child = spawn(binary!, args, {
      stdio: ["ignore", "pipe", "pipe"],
    });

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
      try {
        child.kill("SIGKILL");
      } catch {
        // Process already exited.
      }
      void planned.cleanup().catch(() => {});
    };

    const onAbort = () => {
      killContainer();
    };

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

    child.stdout?.on("data", (chunk: Buffer) => {
      emit(stdoutDecoder.decode(chunk, { stream: true }));
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      emit(stderrDecoder.decode(chunk, { stream: true }));
    });
    child.once("error", (error) => {
      finish(err(new ExecutionError("spawn_error", error.message, error)));
    });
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
