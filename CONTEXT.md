# Architecture

Start with [AGENTS.md](AGENTS.md) for contribution rules. The
[product plan](docs/PRODUCT-PLAN.md) explains what the workflows are for and
the [roadmap](ROADMAP.md) lists outstanding work. This guide maps behavior to
its implementation. Git history holds earlier decisions and experiments.

## Entry points and permissions

[Operations](src/core/operations.ts) declares parameter types, scope,
validation, rendering and handlers. The [CLI](src/cli.ts), [local API](src/api.ts)
and [MCP server](src/mcp/server.ts) share dispatch. Enforce trust at dispatch
even for calls that bypass discovery. Mount policy can further restrict the
caller. Keep `localOnly` out of both discovery and generic remote execution.

- **CLI** resolves a named mount with `--brain` or `OKB_BRAIN`. Otherwise
  folder selection uses `--bundle`, `OKB_BUNDLE`, the configured default,
  then the working directory. Keep paths portable across Windows and Unix.
- **Local app** serves embedded assets on loopback. Check the host, origin
  and local token. `x-okb-brain` selects a mount per request. Dedicated owner
  routes handle host actions such as setup, credentials and agent sessions.
- **MCP** defaults to read access. Trusted mode enables eligible writes.
  Keep administrative operations local. A project token grants only its
  project routes, independent of the local operator's authority.

[Configuration](src/core/config.ts) lives under `okbrain` in
`$XDG_CONFIG_HOME` (default `~/.config`) or Windows `%APPDATA%`. Per-user
data uses `$XDG_DATA_HOME` (default `~/.local/share`) or `%LOCALAPPDATA%`.
Keep provider grants, tokens, transcripts and source-bearing application
state out of bundles. Treat backups of those stores as sensitive.

## Knowledge storage

| Data | Authority and recovery |
| --- | --- |
| Concepts | Markdown body and YAML frontmatter. IDs are bundle-relative paths without `.md`. |
| Manifests and history | Regenerate directory `index.md` listings, preserving written introductions. Preserve root and optional folder `log.md` history. |
| Search and graph | Rebuild from the bundle using `okb index` or a confirmed rebuild. The app builds the first local index on first save. CLI users index explicitly. |
| Embeddings | Derived chunks keyed by provider, model, dimensions and content. Refresh incrementally with `okb embed`. |
| Review | Verification events travel with notes. Snoozes are local cache state. Local usage signals stay separate from source metadata. |
| Conversations | Per-brain history in per-user application data. Explicitly saving an answer creates a private Markdown draft with provenance. |

### Read, write and share

[OKF parsing](src/core/okf/document.ts) supports the
[OKF v0.2 baseline](docs/context/REFERENCES.md) and permissive legacy reads.
Keep the [Acme fixture](bundles/README.md) unchanged. Types are free-form.
The [writer](src/core/okf/write.ts) preserves unknown keys, normalizes
internal links and refuses unsafe paths or malformed overwrites. It checks
the affected manifests and skips byte-identical writes. Use metadata-only
updates for review events. `generated.by` names the actual author or model.
`verified` records a separate review or attestation. Doctor checks format.
The [CSV runtime](src/core/okf/computation.ts) binds explicit approval to a
local input and contract, then permits independent recomputation.

[Privacy](src/core/okf/privacy.ts) covers any `db_only/` directory and
`db_only: true` on individual notes. Private notes remain readable and
searchable locally. Exclude them from shared manifests, Git publication and
default exports. Read the current public snapshot before sending content.
A cached title, snippet or vector may predate a privacy change. An explicit
private export or model request can expose the selected content. Public
prose and past Git commits can still contain information copied there.

[Sync](src/core/sync.ts) uses Git argument arrays and checks the effective
remote. It keeps private path exclusions local and refuses unsafe publication.
[Recovery](src/core/sync-recovery.ts) binds rebase choices to an inspected
state. Review imports before replacing local edits. [Ingest](src/core/ingest/)
handles offline files, selected connector snapshots, and guarded web requests.
Web enrichment constrains seeds, redirects, paths, depth and pages. It can
write notes. The [jobs worker](src/core/jobs/worker.ts) runs once under a lock.
The [local scheduler](src/core/jobs/schedule.ts) manages recurring app jobs.

### Retrieval and inference

The [engine](src/core/engine/) supports SQLite and optional local PostgreSQL
with pgvector. Initialize the shared macOS SQLite setup before opening a
Bun database. Store dangling graph links so adding a missing target can
resolve incoming edges without a rebuild. Typed relationships and scores
are derived.

[Hybrid retrieval](src/core/retrieval/hybrid.ts) fuses lexical, vector and
relationship results, then expands graph neighbors. A vector failure leaves
keyword search available. [Profiles](src/core/retrieval/profiles.ts) set
depth and context size. Reranking needs an explicit provider. Ask packs
bounded text, checks returned citation IDs against that set and can stream
through the [gateway](src/core/ai/gateway.ts). Citation membership alone
does not establish that a claim is true.

[Plan sign-in](src/core/ai/chatgpt-plan.ts) is account-specific. The
[browser preview](src/core/ai/browser-plan.ts) binds locally retrieved
context and any approved previous exchange to the selected account and model.
A failed plan request stays on that route. See [the personal guide](docs/PERSONAL.md)
for sign-in, imports, privacy and MCP setup.

## Work execution

Knowledge bundles never supply context to coding projects. A canonical
workspace, session and provider/model identify a transcript. Reuse stable
request IDs on retry. Pi Durable keeps the admitted input and terminal result.
[Session code](src/core/coding/durable.ts) opens storage under a lease.
[History](src/core/coding/history.ts) estimates active context, strips local
manifests before dispatch and builds local recaps. Compaction and fresh
context retain inspectable history. Alternative conversations share the
parent transcript's retention and deletion boundary.

### Owner agent

[Agent runtime](src/core/coding/agent/runtime.ts) records consent to the
provider, model, permitted folders and command policy. Each session starts
from a commit in a separate [worktree](src/core/coding/agent/worktree.ts)
under application data. [File tools](src/core/coding/agent/tools.ts) use a
[confined environment](src/core/coding/agent/confined-env.ts) to canonicalize
paths and exclude sensitive files. Scope every tool to the calling worker.
[Range reads](src/core/coding/agent/read-ranges.ts) merge overlapping lines
and compare current bytes to results in active context. [Check output](src/core/coding/agent/check-output.ts)
keeps short failure excerpts in the transcript and full logs in session storage.

[Command policy](src/core/coding/agent/policy.ts) checks each command before
execution. A saved answer for that call takes precedence over later project
defaults. Use a scrubbed environment. Automatic execution requires the
configured Docker worker. Shell commands can execute project code, so review
their behavior before authorizing them. Read-only tools may replay after a
restart. Interrupted commands and edits must surface without rerunning.

### Previewed requests

1. Team, MCP, editor and Manual context requests use explicit files or a
   bounded selection of tracked worktree source. The
   [source manifest](src/core/coding/source-manifest.ts) identifies exactly
   what the operator previewed. Revalidate it at admission.
2. [Atlas](src/core/coding/atlas/) imports declarations, links, history and
   declared checks. Import never executes project commands. Use the derived
   map to choose locations, then read current permitted bytes. Isolate maps
   by project. Keep learned state free of raw prompts, answers and source.
   Learn from accepted reviews only.
3. The [planner](src/core/coding/orchestrator.ts) selects work orders locally.
   [Routing](src/core/coding/router.ts) keeps a fixed baseline beside each
   choice. Bind excerpts, facts, map lines, deferred ranges, scopes, model
   order, reasoning, provider preferences and the [shared input budget](src/core/coding/task-budget.ts)
   to approval. Reserve each dispatch in Pi Durable before calling a provider.
   Join independent reports locally and preserve originals when summarizing
   dependencies. Recovery uses saved source, plan and balance. A deferred
   lookup can read only saved ranges.
4. The [project controller](src/core/coding/project-control.ts) scopes
   credentials, worker jobs, review decisions and retention. Inspect recorded
   usage separately from estimates. [Run reports](src/core/coding/run-report.ts)
   deliberately omit prompts, answers and source bodies. [Evaluation](src/core/coding/evaluation.ts)
   includes failed attempts in usage per accepted result and separates cache
   reads, cache writes and independent decisions. The [Vite benchmark](src/core/coding/retrieval-benchmark.ts)
   builds its own temporary Atlas map. The [local embedding experiment](src/core/coding/atlas/semantic.ts)
   requires an explicitly supplied encoder.
5. Review changes against the actual checkout. [Patch checks](src/core/coding/approved-patch.ts)
   and GitHub publication require separate owner approvals. Keep publishing
   credentials out of agent commands. A model response grants no permission
   to apply a patch or push a branch.

See the [coding guide](docs/CODING.md) for examples, benchmarks, team
deployment and interrupted-run recovery.

## Interface and verification

[Shell](src/gui/shell.js) owns navigation, keyboard shortcuts and panes.
[Loader](src/gui/loader.js) loads Settings, Work, secondary Knowledge views and
large libraries on demand. [Shared viewer helpers](src/core/viz/) render
sanitized Markdown for the live graph and standalone HTML. Preserve keyboard
focus, offline operation, light and dark themes, and reduced motion.

Run the [README checks](README.md#develop) and exercise a changed operation
through its normal adapter. For interface work run
`bun run scripts/measure-interface.ts` against the compiled binary. Check
375, 900 and 1440 px layouts, accessible names, idle traffic and the 500-step
Work thread. The [asset limits](scripts/interface-budgets.ts) cap initial
scripts at 220 kB and Home scripts, styles and fonts together at 390 kB.
Target 500 ms to interactive, 150 ms for navigation and no main-thread tasks
over 50 ms. See the [interface review](docs/interface/README.md) for the
baseline and tradeoffs. Use
[usability sessions](docs/USABILITY.md) for human outcomes.
