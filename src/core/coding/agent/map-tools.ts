import { Type } from "@earendil-works/pi-ai";
import { defineExtension, defineTool, type Extension } from "@earendil-works/pi-durable";
import { realpath } from "node:fs/promises";
import { selectAtlasContext } from "../atlas/context.ts";
import { Learning } from "../atlas/learn.ts";
import { createSkillSelector } from "../atlas/skills.ts";
import { Atlas, AtlasMissingError, type AtlasLocation } from "../atlas/store.ts";
import { trackedAmong } from "../atlas/scan.ts";
import { embedBag, terms } from "../atlas/text.ts";
import { excludedPath, gitEnvironment } from "../repository-context.ts";
import { normalizeAgentScopes } from "./consent.ts";
import { loadRecordedChecks } from "./policy.ts";

const defaultMapBudgetTokens = 2048;
const maxMapOutputBytes = 8192;
const defaultCommitOutputBytes = 8192;
const maxCommitOutputBytes = 16384;
const gitCommitTimeoutMs = 10_000;
const caseInsensitive = process.platform === "darwin" || process.platform === "win32";

export const mapSearchToolName = "map_search";
export const mapFactsToolName = "map_facts";
export const mapChecksToolName = "map_checks";
export const gitLastCommitToolName = "git_last_commit";

function withinScopes(path: string, scopes: readonly string[]): boolean {
  const folded = caseInsensitive ? path.toLowerCase() : path;
  return scopes.some((scope) => {
    if (scope === ".") return true;
    const normalized = caseInsensitive ? scope.toLowerCase() : scope;
    return folded === normalized || folded.startsWith(`${normalized}/`);
  });
}

function allowedPath(path: string, scopes: readonly string[]): boolean {
  if (!path || path.startsWith("/") || path.split("/").includes("..")) return false;
  if (excludedPath(path) || excludedPath(`${path}/_`)) return false;
  return withinScopes(path, scopes);
}

function intersectScopes(requested: readonly string[] | undefined, permitted: readonly string[]): string[] {
  if (!requested || requested.length === 0) return [...permitted];
  const normalized = normalizeAgentScopes(requested);
  const filtered = normalized.filter((scope) => scope === "." ? permitted.includes(".") : withinScopes(scope, permitted));
  if (filtered.length === 0) {
    throw new Error(`Requested directories must stay inside the permitted directories (${permitted.join(", ")}).`);
  }
  return filtered;
}

function truncateUtf8(text: string, maxBytes: number): { text: string; truncated: boolean } {
  if (Buffer.byteLength(text, "utf8") <= maxBytes) return { text, truncated: false };
  let end = Math.min(text.length, maxBytes);
  while (end > 0 && Buffer.byteLength(text.slice(0, end), "utf8") > maxBytes) end--;
  return { text: text.slice(0, end).toWellFormed(), truncated: true };
}

function cleanGitEnv(): Record<string, string | undefined> {
  const base = gitEnvironment();
  for (const key of Object.keys(base)) {
    if (key.toUpperCase().startsWith("GIT_")) delete base[key];
  }
  return { ...base, GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_NOSYSTEM: "1" };
}

async function runGitBounded(
  cwd: string,
  args: string[],
  maxBytes: number,
): Promise<{ status: number; stdout: string; truncated: boolean }> {
  const child = Bun.spawn(["git", "-c", "core.fsmonitor=false", ...args], {
    cwd,
    env: cleanGitEnv(),
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
  });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill();
  }, gitCommitTimeoutMs);
  const reader = child.stdout.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const remaining = maxBytes - total;
      if (remaining > 0) {
        const slice = value.subarray(0, remaining);
        chunks.push(slice);
        total += slice.byteLength;
      }
      if (value.byteLength > remaining) {
        truncated = true;
        child.kill();
        break;
      }
    }
    const status = await child.exited;
    if (timedOut) throw new Error("Git timed out reading the last commit.");
    return { status, stdout: Buffer.concat(chunks, total).toString("utf8"), truncated };
  } finally {
    clearTimeout(timer);
    reader.releaseLock();
  }
}

export interface MapToolsOptions {
  workspace: string;
  getWorktreePath: () => string;
  getBaseCommit: () => string;
  getScopes: () => readonly string[];
  atlas?: AtlasLocation;
}

export function createMapTools(options: MapToolsOptions) {
  const mapSearch = defineTool({
    name: mapSearchToolName,
    description: "Search the imported repository map within a fixed budget to locate relevant packages, files, symbols, and line ranges. Use read to inspect current file contents.",
    replay: "safe",
    parameters: Type.Object({
      query: Type.String({ minLength: 1, maxLength: 1024, description: "Identifiers, paths, or terms to locate" }),
      projects: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 512 }), { maxItems: 8 })),
      tokenBudget: Type.Optional(Type.Integer({ minimum: 256, maximum: 8192 })),
    }, { additionalProperties: false }),
    async execute({ query, projects, tokenBudget }) {
      const permitted = normalizeAgentScopes(options.getScopes());
      const scopes = intersectScopes(projects, permitted);
      const workspace = await realpath(options.workspace).catch(() => options.workspace);
      if (!Atlas.exists(workspace, options.atlas)) {
        return {
          content: [{
            type: "text",
            text: JSON.stringify({
              imported: false,
              message: "No repository map is imported for this project yet. Use read to inspect files directly.",
            }),
          }],
        };
      }
      const budget = Math.min(tokenBudget ?? defaultMapBudgetTokens, 8192);
      const context = await selectAtlasContext({
        workspace,
        query,
        projects: scopes,
        tokenBudget: budget,
      }, options.atlas);

      const matches = context.ranked
        .filter((unit) => allowedPath(unit.path, permitted))
        .slice(0, 24)
        .map((unit) => ({
          path: unit.path,
          name: unit.name,
          startLine: unit.startLine,
          endLine: unit.endLine,
          role: unit.role,
          package: unit.package,
          evidence: unit.evidence,
        }));
      const mapLines = context.map.slice(0, 32);
      const payload = {
        imported: true,
        query,
        projects: scopes,
        tokenBudget: budget,
        map: mapLines,
        matches,
      };
      let serialized = JSON.stringify(payload);
      while (Buffer.byteLength(serialized, "utf8") > maxMapOutputBytes && payload.matches.length > 1) {
        payload.matches.pop();
        serialized = JSON.stringify(payload);
      }
      while (Buffer.byteLength(serialized, "utf8") > maxMapOutputBytes && payload.map.length > 0) {
        payload.map.pop();
        serialized = JSON.stringify(payload);
      }
      if (Buffer.byteLength(serialized, "utf8") > maxMapOutputBytes) {
        serialized = truncateUtf8(serialized, maxMapOutputBytes).text;
      }
      return { content: [{ type: "text", text: serialized }] };
    },
  });

  const mapFacts = defineTool({
    name: mapFactsToolName,
    description: "Read repository map facts for files or packages: related test files, change coupling, and established project lessons/skills.",
    replay: "safe",
    parameters: Type.Object({
      paths: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 512 }), { maxItems: 16 })),
      query: Type.Optional(Type.String({ minLength: 1, maxLength: 512 })),
    }, { additionalProperties: false }),
    async execute({ paths, query }) {
      const permitted = normalizeAgentScopes(options.getScopes());
      const workspace = await realpath(options.workspace).catch(() => options.workspace);
      if (!Atlas.exists(workspace, options.atlas)) {
        return {
          content: [{ type: "text", text: JSON.stringify({ imported: false, facts: [], testLinks: [], cochanged: [] }) }],
        };
      }
      const checkedPaths = (paths ?? []).map((item) => item.trim().replaceAll("\\", "/")).filter(Boolean);
      for (const path of checkedPaths) {
        if (!allowedPath(path, permitted)) {
          throw new Error(`Path "${path}" is outside permitted directories or excluded by repository rules.`);
        }
      }

      let atlas: Atlas;
      try {
        atlas = Atlas.open(workspace, options.atlas);
      } catch (error) {
        if (error instanceof AtlasMissingError) {
          return {
            content: [{ type: "text", text: JSON.stringify({ imported: false, facts: [], testLinks: [], cochanged: [] }) }],
          };
        }
        throw error;
      }

      let testLinks: { source: string; test: string }[] = [];
      let cochanged: { fileA: string; fileB: string; weight: number }[] = [];
      let packages: string[] = [];
      try {
        if (checkedPaths.length > 0) {
          const placeholders = checkedPaths.map(() => "?").join(",");
          testLinks = atlas.all<{ source: string; test: string }>(
            `SELECT s.path AS source, t.path AS test FROM file_edges e
             JOIN files t ON t.id = e.src JOIN files s ON s.id = e.dst
             WHERE e.kind = 'test' AND s.path IN (${placeholders})
             ORDER BY s.path, t.path LIMIT 24`,
            ...checkedPaths,
          );
          cochanged = atlas.all<{ fileA: string; fileB: string; weight: number }>(
            `SELECT fa.path AS fileA, fb.path AS fileB, e.weight FROM file_edges e
             JOIN files fa ON fa.id = e.src JOIN files fb ON fb.id = e.dst
             WHERE e.kind = 'cochange' AND (fa.path IN (${placeholders}) OR fb.path IN (${placeholders}))
             ORDER BY e.weight DESC, fa.path, fb.path LIMIT 24`,
            ...checkedPaths,
            ...checkedPaths,
          );
          packages = atlas.all<{ root: string }>(
            `SELECT DISTINCT p.root FROM files f JOIN packages p ON p.id = f.package WHERE f.path IN (${placeholders}) LIMIT 12`,
            ...checkedPaths,
          ).map((row) => row.root);
        } else {
          packages = atlas.all<{ root: string }>("SELECT root FROM packages ORDER BY root LIMIT 12").map((row) => row.root);
        }
      } finally {
        atlas.close();
      }

      const candidatePaths = [...new Set([
        ...testLinks.flatMap(({ source, test }) => [source, test]),
        ...cochanged.flatMap(({ fileA, fileB }) => [fileA, fileB]),
      ])];
      const tracked = candidatePaths.length > 0 ? await trackedAmong(workspace, candidatePaths) : new Set<string>();
      testLinks = testLinks.filter(({ source, test }) =>
        tracked.has(source) && tracked.has(test) && allowedPath(source, permitted) && allowedPath(test, permitted));
      cochanged = cochanged.filter(({ fileA, fileB }) =>
        tracked.has(fileA) && tracked.has(fileB) && allowedPath(fileA, permitted) && allowedPath(fileB, permitted));

      const learning = Learning.open(workspace, options.atlas);
      let facts: { id: string; title: string; text: string }[] = [];
      try {
        const selector = createSkillSelector(workspace, learning?.skillRecords() ?? new Map(), options.atlas);
        const queryText = query ?? checkedPaths.join(" ") ?? "";
        const selected = await selector({
          packages: packages.filter((pkg) => pkg === "." || withinScopes(pkg, permitted)),
          paths: checkedPaths,
          allowsPath: (path) => allowedPath(path, permitted),
          queryVector: embedBag(terms(queryText)),
          query: queryText,
          budgetBytes: 2048,
          seed: `agent-facts:${queryText}`,
        });
        facts = selected.skills.map(({ id, title, text }) => ({ id, title, text }));
      } finally {
        learning?.close();
      }

      const payload = { imported: true, paths: checkedPaths, facts, testLinks, cochanged };
      let serialized = JSON.stringify(payload);
      while (Buffer.byteLength(serialized, "utf8") > maxMapOutputBytes && payload.cochanged.length > 0) {
        payload.cochanged.pop();
        serialized = JSON.stringify(payload);
      }
      while (Buffer.byteLength(serialized, "utf8") > maxMapOutputBytes && payload.facts.length > 0) {
        payload.facts.pop();
        serialized = JSON.stringify(payload);
      }
      if (Buffer.byteLength(serialized, "utf8") > maxMapOutputBytes) {
        serialized = truncateUtf8(serialized, maxMapOutputBytes).text;
      }
      return { content: [{ type: "text", text: serialized }] };
    },
  });

  const mapChecks = defineTool({
    name: mapChecksToolName,
    description: "List project-declared verification commands (test, typecheck, build, lint) recorded when the repository map was imported. Never runs them.",
    replay: "safe",
    parameters: Type.Object({
      kind: Type.Optional(Type.Union([
        Type.Literal("test"),
        Type.Literal("typecheck"),
        Type.Literal("build"),
        Type.Literal("lint"),
        Type.Literal("all"),
      ])),
      projects: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 512 }), { maxItems: 8 })),
    }, { additionalProperties: false }),
    async execute({ kind, projects }) {
      const permitted = normalizeAgentScopes(options.getScopes());
      const scopes = intersectScopes(projects, permitted);
      const workspace = await realpath(options.workspace).catch(() => options.workspace);
      if (!Atlas.exists(workspace, options.atlas)) {
        return { content: [{ type: "text", text: JSON.stringify({ imported: false, checks: [] }) }] };
      }
      const all = await loadRecordedChecks(workspace, scopes, options.atlas);
      const filtered = kind && kind !== "all" ? all.filter((item) => item.kind === kind) : all;
      const payload = {
        imported: true,
        checks: filtered.map(({ id, kind: checkKind, name, package: pkg, cwd, command, source }) => ({
          id,
          kind: checkKind,
          name,
          package: pkg,
          cwd,
          command,
          source,
        })),
      };
      let serialized = JSON.stringify(payload);
      while (Buffer.byteLength(serialized, "utf8") > maxMapOutputBytes && payload.checks.length > 0) {
        payload.checks.pop();
        serialized = JSON.stringify(payload);
      }
      return { content: [{ type: "text", text: serialized }] };
    },
  });

  const gitLastCommit = defineTool({
    name: gitLastCommitToolName,
    description: "Read the last commit's summary and bounded patch from the isolated copy without running a shell command. Excludes sensitive and out-of-scope files.",
    replay: "safe",
    parameters: Type.Object({
      maxBytes: Type.Optional(Type.Integer({ minimum: 512, maximum: maxCommitOutputBytes })),
    }, { additionalProperties: false }),
    async execute({ maxBytes }) {
      const worktreePath = options.getWorktreePath();
      const baseCommit = options.getBaseCommit() || "HEAD";
      const permitted = normalizeAgentScopes(options.getScopes());
      const byteLimit = Math.min(maxBytes ?? defaultCommitOutputBytes, maxCommitOutputBytes);

      const metaResult = await runGitBounded(
        worktreePath,
        ["show", "--no-patch", "--format=%H%n%aI%n%s%n%b", baseCommit],
        4096,
      );
      if (metaResult.status !== 0) {
        throw new Error("Could not read the last commit from the isolated worktree.");
      }
      const [hash = "", date = "", subject = "", ...bodyLines] = metaResult.stdout.split("\n");
      const filesResult = await runGitBounded(
        worktreePath,
        ["diff-tree", "--no-commit-id", "--name-only", "-r", "--root", "-z", baseCommit],
        256 * 1024,
      );
      const allFiles = filesResult.stdout.split("\0").filter((item) => item.length > 0);
      const visibleFiles = allFiles.filter((file) => allowedPath(file, permitted));
      const omittedFiles = allFiles.length - visibleFiles.length;

      let patch = "";
      let truncated = false;
      if (visibleFiles.length > 0) {
        const patchResult = await runGitBounded(
          worktreePath,
          [
            "--literal-pathspecs",
            "show",
            "--format=",
            "--stat",
            "--patch",
            "--no-ext-diff",
            "--no-textconv",
            baseCommit,
            "--",
            ...visibleFiles.slice(0, 128),
          ],
          byteLimit,
        );
        patch = patchResult.stdout;
        truncated = patchResult.truncated || visibleFiles.length > 128;
      }

      const payload = {
        commit: hash.trim(),
        date: date.trim(),
        subject: subject.trim(),
        body: bodyLines.join("\n").trim(),
        files: visibleFiles.slice(0, 128),
        omittedFiles,
        truncated,
        patch,
      };
      const serialized = truncateUtf8(JSON.stringify(payload), byteLimit + 2048).text;
      return { content: [{ type: "text", text: serialized }] };
    },
  });

  const tools = [mapSearch, mapFacts, mapChecks, gitLastCommit] as const;
  const extension: Extension = defineExtension({
    name: "okbrain-agent-map-tools",
    tools: [...tools],
  });
  return {
    mapSearch,
    mapFacts,
    mapChecks,
    gitLastCommit,
    tools,
    extension,
  };
}
