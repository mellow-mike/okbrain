# Working on okbrain

okbrain has two workflows. The personal brain helps people capture, map, and revisit
portable knowledge with the AI accounts or models they choose. The coding workflow runs
the Pi Durable agent loop in an isolated copy of a project and holds every change for
human review. Read [the product plan](docs/PRODUCT-PLAN.md) and
[the roadmap](ROADMAP.md) before changing scope.

## Keep the data portable

- The Markdown and YAML bundle is the source of truth for knowledge. The FTS, vector,
  and graph stores are derived. Keep rebuilding from the bundle possible and keep the
  bundle readable in an ordinary editor.
- Use `src/core/okf/write.ts` for concept writes. Preserve unknown frontmatter and
  permissive reads, including legacy OKF. Retain the OKF v0.2 interchange baseline and
  the read-only Acme fixture. The product can add portable fields and types when a
  workflow needs them.
- Stamp generated content with its actual actor. Keep review and source provenance
  legible. Keep `db_only/` notes out of shared Git manifests and exclude them by default
  from static HTML exports.

## Preserve the trust boundaries

- Declare commands in `src/core/operations.ts` and keep CLI, local API, and MCP adapters
  thin. Check caller trust and brain mount policy before writing. `localOnly` commands
  stay out of API and MCP discovery and dispatch.
- Keep sign-in and subscription use explicit. Account credentials belong in per-user
  application data. The personal plan route uses local retrieval and sends only the
  selected context to its provider. Preserve the existing API-key and local-model
  gateway behavior.
- Keep coding sessions separate from personal bundles, with no bridge between a brain
  and a coding project. Treat transcripts and their per-user application data as
  sensitive. Preserve stable request IDs and workspace and model binding. Nothing
  reaches the user's checkout or GitHub until the user reviews the diff and chooses
  Apply or Publish, each with its own approval.

## Run a coding agent

- The agent reads the project itself with Pi's coding tools. Agent runs belong to the
  local owner. The user consents once per project to the provider, model, readable
  directories, and command policy, and consents again when any of them changes.
- Run each session on a new branch in its own Git worktree under per-user application
  data, created from a commit. Canonicalise every tool path, and refuse anything outside
  the permitted directories or matched by `excludedPath`.
- Enforce the command policy in a `beforeTool` hook backed by an approval record that
  survives a restart. Run commands with a scrubbed environment that holds no provider
  keys or GitHub tokens, and never let the agent push.
- Read-only tools may replay on recovery. An interrupted write, edit, or command
  surfaces as interrupted and never runs twice.

## Preview sources and plans

- Team tokens, MCP, and the editor extension keep the previewed flow, which the app also
  offers as Manual context. It accepts explicit files or operator-previewed excerpts,
  read from the current worktree and only from files Git still tracks.
- Show the excerpts, map lines, facts, deferred excerpts, work orders, models, reasoning
  levels, and provider preferences before approval. Confirm the selection before
  admission, and bind all of them to the approved ID. Save what was approved, use saved
  source bytes on recovery, and plan nothing again.
- The repository map only decides where to look. Keep the map derived and rebuildable.
  Give each project its own map and learned state, keep learned state free of source
  text, prompts, and answers, and change it only on accepted reviews.
- An import records the commands it finds and never runs them. The agent may run
  commands only under the project's command policy. Keep a routing policy inside the
  providers the caller holds keys for.

## Implement and verify changes

- Use cross-platform path handling and argument-array subprocess calls. If code opens
  Bun SQLite, use the shared macOS SQLite setup before the first connection.

Run `bun install --frozen-lockfile`, `bun run typecheck`, `bun test`, and
`bun run build` as appropriate. Check the real exit status when capturing output. CI runs the
test suite on Linux, macOS, and Windows. Exercise the normal CLI, API, or MCP entry
point for behavior changes.

Keep [CONTEXT.md](CONTEXT.md), [ROADMAP.md](ROADMAP.md), and user guides consistent with
code. Use [the personal guide](docs/PERSONAL.md) for subscription and import workflows,
[the coding guide](docs/CODING.md) for Pi Durable, the repository map, orchestration,
and routing, and [the reference registry](docs/context/REFERENCES.md) for upstream
material. When a change affects selection or import speed, run
`bun run scripts/benchmark-coding-atlas.ts` and update the numbers in the coding guide. Record a
regression test when a change fixes behavior that existing tests did not cover.
