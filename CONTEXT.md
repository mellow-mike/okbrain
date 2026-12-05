# CONTEXT.md

This is the design reference for [AGENTS.md](AGENTS.md). See [the roadmap](ROADMAP.md)
for delivery status and [the product plan](docs/PRODUCT-PLAN.md) for both workflows.
The Decisions Log records the evolution of the design.

## Product boundaries

The local browser and Mac app share one responsive shell (`src/gui/shell.js`, `src/gui/shell.css`) with a **Knowledge | Work** workspace switch, a collapsible 260 px sidebar (drawer below 800 px), a brain switcher menu under the switch, a five-item Knowledge sidebar (**New note**, **Home**, **Ask**, **Library**, **Add**) with a **Recent** conversations list plus a **More** popover, an offline status bar, a Settings sidebar mode, a command palette popover combobox (`Cmd/Ctrl+K`), a resizable right pane that hosts the keyboard shortcuts sheet (`Cmd/Ctrl+/`) and overlays at 800–1199 px or opens as a full-screen sheet below 800 px, a single SVG icon helper (`src/gui/icons.js`), and an on-demand route loader (`src/gui/loader.js`). A five-step full-window setup flow at `#setup` (`src/gui/setup.js`) uses owner-only `GET/POST /api/setup`, `GET /api/setup/folders`, and `/api/github-token` routes alongside `/api/brains`, `/api/provider-keys`, `/api/plan/*`, and `/api/coding/projects`. The per-user fine-grained GitHub token lives in a private SQLite store (`dataDir()/github/token.sqlite`, 0600 on Unix), is never echoed back to callers or passed to coding agents, and is also manageable in **Settings → Connections** (per-project tokens keep precedence). On macOS, brand-new launches default to `~/okbrain` and open `#setup`, while existing saved folders and legacy `Application Support/okbrain/Brain` bundles keep opening. `scripts/measure-interface.ts` measures static and runtime Chromium budgets against the compiled `bin/okb`.

The personal brain stores canonical knowledge in open Markdown and YAML. OKF
v0.2 remains the interchange baseline and its reference bundle verifies
compatibility. Product-specific fields and concepts can evolve alongside it.
The personal product prioritizes source capture, user-directed memory,
configurable retrieval, and inspectable links. The Knowledge interface
(`src/gui/knowledge.js` eager for Home, shared **Ask | Note** composer, and
sidebar Recent; `src/gui/knowledge-views.js` on demand for Library, Note, Ask,
and unified Add + Sources) mounts into the shared shell and uses the shell
right pane for Ask **Citations** and Note **Links and provenance**. Saving a
first note or private import from the local app automatically builds the local
keyword and graph index offline without any provider calls (while CLI writes
keep their explicit `okb index` contract, and Settings → Search and cache keeps
the explicit index controls). `list_concepts --detail` includes derived
`private` and `source` fields for Library filters.
Both Ask routes can copy a completed answer as Markdown with the submitted
question and a separate list of verified bundle-root citation links.
Clipboard fallback keeps the copy visible and selectable in the current app.
The Knowledge sidebar lists saved Ask conversations for the active brain.
Completed exchanges for writable brains live in `knowledge/conversations.sqlite`
under per-user application data. The browser can include a bounded previous
exchange only after showing its contents and receiving explicit approval.
The plan route binds that choice into its source preview. Stable conversation
and turn IDs support retry and keep concurrent edits from replacing history.
The local app can explicitly save a completed result as a canonical private
Markdown draft. A short-lived server signature binds the exact question,
answer, provider, model, verified citations, and mounted brain. Successful
saves are create-only, keep their original generator and source metadata, and
refresh the local search index. The approval lives in the current server
instance and retrying it preserves edits or reports a removed draft.
The local app can save the machine-readable graph as a JSON file with the
`graph_data` schema. `export_graph` leaves private notes out unless a trusted
caller of a writable brain includes them, and the app asks for that approval
on every private export. The page hands the file to the browser's download
flow, which the Mac app answers with a save panel.

The coding workflow keeps operational state in Pi Durable storage in the
user's application data. Each named session binds to a canonical workspace
and a provider/model pair. Requests carry stable IDs and return answers for
human review. Source context can be attached explicitly or selected from
tracked files under caller-chosen Git project directories. Selection reports
file and line ranges, an estimated excerpt budget, scan limits, and a digest
of the selected bytes. Admission checks the digest and saves the exact
selection. Recovery reads the saved input. When the operator opts in, Pi can
look up bounded line ranges in the current request's saved selection. OpenAI,
Anthropic, Google Gemini, and OpenRouter use Pi's model catalogs and explicit
credentials.

Agent sessions (`okb code agent`, `src/core/coding/agent/`) run Pi Durable's
agent loop on a project. Each session has its own Git worktree and `okb/`
branch under `coding/agent/<project>/` in per-user application data, its own
transcript, and a harness whose file tools see only a confined environment:
the copy's permitted folders, never `excludedPath`, Git metadata, `~`, or a
link that leaves the copy. A `beforeTool` hook applies the project's command
policy, keeps pending approvals in a durable document, and refuses publishing
commands. Commands run with an allowlisted environment that holds no provider
keys or tokens. The user consents per checkout to the provider, model,
folders, and policy. Agent operations are `localOnly`, and the local app
reaches them only through owner-only `/api/coding/agent/` routes. Read-only map tools (`map_search`, `map_facts`, `map_checks`, `last_commit`) stay bounded and follow live confinement. Check commands the agent runs are recorded under `okb-agent/<version>` in `AgentChecksDoc`. Owner-only `/api/coding/agent/` routes also cover per-file or full `discard`, `rename`, reviewed `apply` via `approved-patch.ts`, reviewed GitHub `publish` (reusing branch/PR approvals with per-project tokens taking precedence over the owner's saved per-user fine-grained GitHub token; the branch commit only overlays files, so a deleted or renamed file is refused and applied locally instead), user-triggered recorded `checks`, direct `consent` updates, `compact`, `reset`, `cancel-queued`, and cross-project `sessions` listing, while `automatic` command execution routes through the hardened Docker worker when configured. Durable apply and pull-request receipts live in `ProjectStore` (`apply_receipts`, `pull_requests`). The local owner falls back to saved per-user provider keys (`gatewayEnvironment()`) for coding projects while team project tokens remain strictly isolated (`allowEnvKey: false`). Project registration defaults `title`, `scopes`, and `provider`/`model` from the repository and available owner credentials, and managed GitHub checkouts support `useSavedToken: true` for the owner. The Work interface (`src/gui/work.js`, `src/gui/work-more.js`, `src/gui/work.css`) loads on demand inside the shared shell with a project-grouped sidebar, 100 ms-batched SSE streaming thread, composer with `@`/`/` menus and control popovers, inline command/plan approvals, a four-tab right pane (**Changes** with custom unified diff and line comments, **Checks**, **Commands**, **Context**), New project / Consent / Delete dialogs, and lazy Work **More** right-pane views; `coding-team.html` stays on `coding.js` without agent assets or controls. Both the team page and Work **More → Manual context** render previews through `src/gui/coding-preview.js`, so approval always shows the excerpts, map lines, facts, deferred excerpts, and work orders with their model routes. A started session's model menu is read-only because the session stays bound to its provider, model, and reasoning level. One fetch-SSE stream per open Work view (`/api/coding/agent/events`, `/api/coding/stream`, `/api/coding/standalone/events`) replaces all Work run, map import, evaluation, and standalone polling loops. Orchestrated work orders can also run in per-order isolated copies with confined tool sets through `AgentWorkOrderEnvDoc`.
The app, editor, and CLI report the active context estimate and model limits
from Pi session status. Run history shows recorded usage for the selected
request and the full session, including main and child conversation totals.
For a saved request, the controller supplies a versioned run report with
identity, status, usage, and relative references from the admitted source.
Orchestrated reports include per-call models and usage. Atlas reports include
approved deferred source ranges.
Completed opt-in requests report the ranges served by Pi's durable lookup
results and counts of refused or incomplete calls. The receipt matches the
request's own conversation and admitted source. It omits tool arguments,
result text, and paths from refused calls.
The app and editor copy that report to the clipboard on request. Task text,
response text, source bodies, and credentials are outside the report schema.
Each source preview also returns a versioned source manifest. It repeats the
preview ID that an approved send must match and lists the selected paths,
line ranges or sizes, and digests. A plan manifest includes the work orders'
scopes, model configurations, and provider preferences. Copied map and plan
manifests omit the search text because the map can use the task as its query.
A scoped repository manifest is the one the CLI prints. The apps and editor
copy it from the preview they already hold, so copying makes no request and
leaves the approval unchanged.
Run inspection projects Pi Durable's live task graph to bounded counts for
the selected request and its descendants. The control plane forwards those
counts through the worker pipe and the authenticated inspection route.
Standalone transcripts share per-user storage between the CLI and the local
Mac and web apps. Only the local operator can inspect their saved prompts and
source or start, resume, and cancel requests. The app recovers the workspace
and model binding from Pi's stored agent configuration.
Owners can explicitly delete a standalone transcript under its SQLite lease.
A deletion marker prevents opening the transcript after an interrupted erase.
The app can retry deletion while keeping the ownership file stable.
Compaction reduces active context while preserving the original transcript.
Local owners can also approve manual compaction on idle sessions. Approval is
bound to the active context revision. Pi persists the local recap task and its
result or no-op, so the owner can recover an interruption or reread a settled
result without a provider call. New requests wait for pending maintenance.
Local owners can explicitly start fresh context in an idle project or
standalone session. An approved revision appends a passive Pi Durable reset
entry under the session lease. The approval can include a short owner-authored
handoff whose exact text is bound to the revision and becomes the first user
message in the fresh context. The reset uses no provider calls. Older requests
remain in the transcript for inspection and review. Retrying the same approved
revision reads its reset receipt and leaves any later context intact.
Local owners can create a native Pi alternative review branch from the latest
accepted ordinary answer in an idle project transcript. The operator reviews
the visible provider-bound history, including inherited source and tool
messages. The app discloses provider-managed reasoning or signatures when
present. Branch creation binds the exact parent answer, active history, and
agent to the approval. The Pi fork and its recovery receipt commit together
without a provider call. The project catalog records the pending approval so
the owner can finish creation after an interruption.
New branch requests bind a fresh scoped source preview and the current branch
history digest. They have their own request and review records and their own
Pi usage totals. The project admits work through the original transcript
lease and treats the parent and branches as a single retention and deletion
unit. Authorized project members can inspect, compare and review branch runs.
A comparison loads the exact fork anchor and alternative answer under one
transcript lease and returns saved task, review, source references, and request
usage. Branches cover ordinary file and repository reviews. Independent
package reviews, evaluations, and manual context maintenance use regular
project sessions. The local owner can apply and publish a reviewed branch
patch through the usual approvals. Its pull request binds the exact branch
publication receipt and checks the recorded GitHub head. Published patch links
use both recorded commits. A prepared patch on any branch keeps the shared
transcript eligible for recovery. Transcript deletion clears the local run
records for the whole conversation family and drops the alternatives’ patch
and publication records.
The project control plane scopes credentials, members, worker runs, and
review decisions to registered projects. The selected run exposes its private
review notes with authenticated reviewer identities. New clients submit a
stable review ID and the last observed decision ID. A retry acknowledges the
same review without changing the latest decision, which still governs patch
and publication approval. Review notes share the run's deletion policy.
The Mac, web, and editor apps can inspect a retained project request by exact
session and request ID, independently of the 200-row recent list.
Owners can save named task, query,
and repository profile presets in the project catalog. Project members can
load them in the team web app or editor. The editor stores the team token,
HTTPS origin, and project identity together in SecretStorage and uses the
member route for repository previews and run review. Each request requires
approval of a new preview of the current source. The editor can also build a
one-off scoped repository request for an open local project. Its repository
and active-file approvals render in read-only documents and remain bound to
the reviewed project and source. Independent package review uses Pi Durable
child conversations with explicit package previews and combined usage.
A repository can be imported once into a repository map, a derived SQLite
index of packages, units, declarations, import and test links, change
coupling, and the check commands the project declares. The import reads
tracked files under the same exclusions as previews, executes nothing, and
calls no model. Scoped package discovery may check for known tracked root
markers while keeping their contents outside the import scope. It also writes
an OKF bundle of package cards and draft skills in application data that a
person can read and edit. A request can
select its source from the map inside one token budget that covers excerpts,
a short navigation map, and facts. The map decides where to look. Excerpts
come from the current worktree after Git confirms they are still tracked.
File-backed facts and map lines use the same scope and tracking rules.
Admission saves the approved bytes, and recovery reads them. Excerpts that
did not fit can be approved for lookup and served from the saved selection.
Reviews update a separate learned state that holds no source, prompt, or
answer text. It can be forgotten per session, rolled back, or reset. Skill
measurements stay in learned state, independently of the operator's Markdown.
Project transcript deletion keeps its recovery marker until the session's
learned episodes have been removed.
An orchestrated request is a previewed plan of scoped work orders. Each runs
in its own Pi Durable conversation with only its source, and one further call
combines the reports. The plan, including every model, its reasoning level,
and any OpenRouter preferences, is approved and saved before the first call.
Work orders inherit the request's selected directories. A routing policy lists
the models a role may use, and planning binds each choice into the approval.
Retries of submitted requests resolve by their existing plan ID. A project
keeps its own map, bundle, and learned state under its project directory,
imports only its permitted directories, and routes within its own provider.
The control plane prepares map and plan input, so workers never open the map.
The local app’s standalone sessions use the same map location as the CLI,
with any other routed provider limited to its own available credential.
An explicit owner preference can restore the team loopback listener's fixed
port and HTTPS origin after a writable server restart from the same catalog.
The saved port is reserved from the owner listener. Bind failures stay visible
in Coding until the operator retries or clears the preference.
Project reviewers can explicitly reopen a selected request's saved task and
source from Pi admission records, including package excerpts, repository map
facts and deferred excerpts, and orchestrated work orders.
Evaluation groups count approved source, independently verified citations,
and recorded usage by strategy and provider origin. An operator can load the
saved task and rubric for a fresh evaluation session in the app. Each trial
requires a new source preview and approval.
The benchmark CLI and app share the six pinned Vite tasks and evidence
locations. Reserved app study IDs bind the task, citation targets, retrieval
recipe, clean Git revision, and timed preview to each new trial.
The owner can prepare a matching shallow checkout from the project form. Its
fixed tag must resolve to the pinned commit. The app checks the detached
worktree before use and preserves tracked symlink entries as link text.
The evaluation queue derives readiness from the authenticated member and the
saved run and review states. Provider origin remains visible on each attempt.
The Mac and web source benchmark use the same measurement code as the Vite
benchmark script. The owner launches one local study at a time against the
registered project and its permitted paths. Progress and the latest reports
live in the running controller. Cancellation binds to the selected job ID.
Reports contain timings, sizes, and pinned evidence metrics without source
excerpts or any Coding request.
GitHub activity and compare handoff use a bound project remote.
The local operator can prepare one shallow GitHub branch checkout in private
Coding app data before registering a project. A transient Contents-read
credential authenticates only an explicitly approved fetch. The saved local
copy can reopen by repository and branch, including across server restarts.
An explicitly selected issue is read from that remote and displayed as text.
Using it in Coding fills an editable draft in a fresh session and clears
prior source approval. The normal preview and approval bind the later send.
Branch publication binds exact applied patch bytes to a verified GitHub base
commit. A separate Contents write credential creates a commit and a new ref.
The catalog saves the commit SHA before exposing the ref so receipt recovery
can verify the exact remote branch after a lost response.
The local patch workflow can open exact diff proposals from an accepted Pi
receipt in the Mac app, web app, or editor handoff. Applying a proposal requires
a separate preview and approval. A disposable Git index checks file bytes and
new path absence before edits and additions. The project audit records approval
and application without copying the patch into the audit.
Linux deployments can select a pinned worker image. The host verifies the
preview before sending the exact approved data to a container with a single
session mount. Project retention uses the recovery ledger to expire inactive
terminal sessions while preserving audit records and refusing expired IDs.
The Mac and web project settings summarize deployment configuration for the
local operator. An explicit offline check uses the production launch plan
with a disposable session and the `none` network, and reports observed worker
controls without exposing credentials or transcripts.
The local operator can also approve a provider metadata lookup from the
configured worker. It uses the project's selected model and effective key,
with a disposable working directory and no source or transcript access.
An opaque approval value binds the confirmed configuration and credential.
The control plane rechecks mount policy at worker launch.
The worker issues a single GET to the installed provider's model endpoint.
The result contains a normalized outcome and optional HTTP status.

---

## Glossary

- **Bundle** — a user's brain: a directory tree of OKF markdown files in git.
  The canonical store.
- **Concept** — one unit of knowledge = one markdown file with YAML frontmatter.
- **Concept id** — the file path within the bundle minus `.md`
  (`notes/foo.md` → `notes/foo`).
- **Frontmatter** — the YAML block delimited by `---` at the top of a concept.
- **Body** — everything after the frontmatter (standard markdown).
- **Link / edge** — a markdown link from one concept to another; a directed,
  (on-disk) untyped graph edge.
- **Backlink** — the reverse of an edge ("Cited by").
- **Typed edge** — a relationship label (`joins-with`, `cites`, …) derived in
  the DB from link context; never written into the markdown.
- **Engine** — the derived store (SQLite + sqlite-vec + FTS5 by default) behind
  a swappable interface.
- **Op** — an entry in the operations contract (`core/operations.ts`) with a
  scope (`read|write|admin`) and trust flag; the unit every surface calls.
- **Skill** — a fat markdown procedure under `skills/` encoding judgment/process.
- **Gateway / recipe** — the provider-agnostic AI interface and its per-provider
  implementations (local or API).
- **Brain-first** — consult the brain (search op) before answering.
- **System of record** — the bundle; the DB is a derived, rebuildable cache.
- **Actor** — who did something, in OKF's convention (§7): `human:<id>`,
  `process:<id>`, or `<producer>/<version>` for tools and agents. Every
  local write is attributed to the configured actor (`okb init --actor`).
- **Generated / verified** — OKF v0.2 trust family: `generated: { by, at }`
  records the last content change; `verified: [{ by, at }]` records who
  confirmed the content. Trust tier is derived: unverified →
  machine-confirmed → human-reviewed. A confirmed local CSV attestation
  records a process event scoped to the contract, source, and receipt hashes.
  Doctor reports format conformance without creating trust events.
- **Sources** — OKF v0.2 provenance: `sources: [{ id, resource, title,
  author, last_modified, usage_count }]`; body claims cite them with `[^id]`
  footnotes. If the owner enables local usage, the note view separately shows
  `usage_count` and `usage_window` derived from note opens and verified Ask
  citations over 30 days. Daily aggregates stay in per-user application data.
- **Status / stale_after** — OKF v0.2 lifecycle: `draft | stable |
  deprecated` and the instant after which content is stale.

---

## Architecture

The entry points share operations and dedicated local controllers:

```
 Surfaces (thin):   CLI        macOS and web          MCP server
                      └──────────────┴──────────────────┘
 Ops contract:        core/operations.ts  (read/write/admin + trust)
                      ┌──────────┬──────────────┬──────────────┐
 Store (canonical):   OKF-compatible bundle (Markdown + YAML) │
 Engine (derived):    SQLite or local PostgreSQL + pgvector  ◄─┘ rebuildable
 AI gateway:          embed | chat | rerank   (local | API)
 ChatGPT plan:        per-user sign-in + reviewed source excerpts + Responses API
 Coding:              Pi Durable 1.0 + private SQLite + editor integrations
 Repository map:      derived SQLite + FTS5 index, OKF knowledge bundle, learned state
 Skills + jobs:       fat markdown + thin resolver + cron worker
```

The CLI and the generic API use the same operations. Dedicated local
controllers handle account consent, selected file uploads, and coding
admission. Knowledge writes update the portable store and any active cache.
`okb rebuild` can reconstruct the local search and graph data from the bundle.

---

## Storage & OKF conformance

### Format (OKF v0.2)
A bundle is a directory of UTF-8 markdown files. Reserved filenames at any
level: `index.md` (directory listing / progressive disclosure) and `log.md`
(update history). All other `.md` files are concepts. Relationships beyond
the directory tree are plain markdown links; bundle-absolute links
(`/dir/x.md`) are preferred for stability. The OKF v0.2 baseline adds optional frontmatter
families that make an agent-maintained corpus self-describing: provenance
(`sources` + `usage_window`), trust (`generated`, `verified`), lifecycle
(`status`, `stale_after`), the actor convention, and the `Attested
Computation` concept type. Two v0.1 conventions are superseded: `timestamp`
(now `generated.at`) and a `# Citations` body list (now `sources`). External
sources may still be mirrored as first-class concepts under `references/`.

### Frontmatter contract
- **On write:** always emit `type`, `title`, `description`, and
  `generated: { by: <actor>, at: <ISO instant> }`; include `resource` and
  `tags` when applicable, `status` when not the default, `stale_after`,
  `verified` and `sources` when set. Canonical key order: type, title,
  description, resource, tags, status, generated, verified, stale_after,
  sources, then unknown keys verbatim. This satisfies the spec (only `type`
  is required) and makes index/search/trust output good.
- **On read/consume:** require only `type` + parseable YAML. Tolerate unknown
  `type` values, unknown extra keys, and broken links. Preserve unknown keys
  on round-trip. A bare `verified` mapping is a one-element list; a missing
  `status` is `stable`; `stale_after` without an explicit offset (a bare
  date) is ignored rather than guessed at; a v0.1 `timestamp` is read as the
  last-change instant when `generated` is absent, and okbrain's own legacy
  `last_reviewed` counts as a review when no human `verified` event exists.
  This is the permissive consumer OKF mandates, so bundles authored by other
  tools (see `bundles/acme_retail/`) open cleanly.
- **Type vocabulary:** free-form. The starter templates suggest lowercase
  types (`note`, `source`, `project`, `decision`, `guide`), and nothing
  enforces a set. Upstream Title Case types stay conformant.

### Writer guarantees (`core/okf/write.ts` over `document.ts`)
Every write produces a conformant bundle (`writeConcept`, exposed as the
`write_concept` op / `okb write`):
- Valid delimited YAML; body preserved where possible; unknown frontmatter keys
  preserved verbatim on edit (canonical scaffold keys first, unknowns after).
- Full scaffold present: create requires `type`/`title`/`description`.
- **`generated` is the change record.** A content write records
  `{ by: <actor>, at: now }` — the actor is the caller's (`OpContext.actor()`:
  the configured human for CLI/GUI, `okb/<version>` for content the tool
  produces such as clips/feeds/imports, `okb-enrich/<model>` for the
  enrichment agent, `<client>/<version>` over MCP). A metadata-only write
  (verification stamps, inbox-tag clears) keeps `generated` untouched.
  Imports and upgrades may pass an explicit `generated` event.
- **`verified` events are per actor.** `verify: { by, at }` replaces an
  earlier event by the same actor and appends otherwise, so "how recently"
  is always the latest `at` and the list never balloons.
- **`status`, `stale_after`, `sources` are validated**, not just carried:
  status ∈ draft|stable|deprecated, `stale_after` an ISO instant with
  explicit offset, every source has a `resource`; missing source `id`s are
  assigned (host name, file name, or `source`, made unique) so footnotes can
  cite them. Empty values clear the key.
- **Legacy keys are superseded in place.** A content write that records
  `generated` drops a v0.1 `timestamp`; writing a `verified` event drops
  `last_reviewed`. Nothing else touches them — `okb upgrade` is the bulk
  path.
- **No-op writes are skipped.** An update whose serialized output would match
  the on-disk bytes but for the refreshed `generated` event is a no-op: no
  rewrite, no bump, no `log.md` entry, no index regeneration.
  `WriteResult.noop` marks it. Non-canonical existing files (CRLF, a v0.1
  `timestamp`) never match, so they are normalized on the next write.
- Links normalized to bundle-absolute form (`#anchors` and `"title"` suffixes
  survive; destinations with spaces/parens get `<…>` wrapped).
- Reserved ids (`index`, `log` basenames) are refused; a concept whose
  frontmatter won't parse is never overwritten (fix by hand, per doctor).
  Mutations use the exact filesystem spelling of each component and reject
  case-only or Unicode-normalization aliases. Doctor reports portable-path
  conflicts in older bundles while their notes remain readable.
- **Links are never followed.** okbrain reads and writes regular files in
  real folders below the brain's root. A symbolic link can point anywhere on
  the computer, and a shared Git repository can deliver one, so
  `assertBundleFile` (`core/okf/paths.ts`) checks every part of a path with
  `lstat` before it is opened. It guards note reads and writes by ID, the
  generated `index.md` and `log.md` files, `viz.html`, the upgrade's root
  index, and the `.gitignore` and `.gitattributes` that sync seeds. A note
  write checks its own file, each `index.md` above it, and the logs beside
  them before any byte is written, so a refused write leaves no half-saved
  note. The bundle walk already skips links, a link in a subfolder's
  `index.md` place is treated as absent when its parent index is built, and
  `okb doctor` reports each link with the `link` check (B23).
- `index.md` regenerated for the touched directory and every ancestor
  (`core/okf/indexmd.ts`): each index keeps a human-editable head (H1 +
  intro paragraphs before the first `##`, preserved on regeneration) above
  regenerated sections — `## Directories` (immediate subdirs that have an
  `index.md`, described by the first intro line) and one `## <type>` section
  per concept type (rows `- [Title](/id.md) — Description`, title-sorted).
  Missing intros get a deterministic placeholder. `okf_version: "0.2"` is
  maintained in the root `index.md` frontmatter (the only `index.md` where
  frontmatter is allowed; unknown root keys are preserved; an existing
  declaration is kept until `okb upgrade` bumps it). The optional reference
  format uses H1 groups and relative links, selected in the root manifest
  with `okbrain_index_style: reference`.
- Root `log.md` appended per write (`core/okf/logmd.ts`): `## YYYY-MM-DD`
  headings (UTC, matching `generated.at`), newest first; entries are
  `**Creation**`/`**Update**`/`**Deprecation**`/`**Deletion**`:
  `[Title](/id.md) — summary`, same-day entries sharing one section. A regular
  `log.md` in a public subfolder also records future changes within that folder.
  `okb log create` enables one without backfilling. Private branches are excluded.

### Authoring ops (`okb new` / `okb capture` / `okb import` / `okb rm`)
All are thin front-ends over `writeConcept`:
- **`new <type> <title> <description>`** — creates at
  `<slug(type)>s/<slugify(title)>` (naive plural matches OKF reference
  layouts: `notes/`, `references/`, `attested-computations/`; `--id`
  overrides for irregular cases; `--status` for drafts). Create-only: an
  existing id is refused (`okb write` is the update path).
- **`capture [text]`** — zero-metadata capture; reads piped stdin when no
  argument (declared via `stdinFallback` on the param spec, filled generically
  by the CLI adapter). Type `note`, id `inbox/<YYYY-MM-DD>-<slug(title)>` with
  a numeric suffix on collision; title/description derived from the first line
  (leading `#` stripped, clipped at 80/120 chars).
- **`import <path>`** (`core/ingest/import.ts`) — maps a markdown file or tree
  onto concepts: ids mirror the source's relative layout with each segment
  slugified (optionally under `--dest`); scaffold keys come from source
  frontmatter when present, else are derived (first H1 → title, first prose
  line → description, `--type` default `note`); well-formed v0.2 families
  ride along (`status`, `stale_after`, `sources`, `verified`, and a foreign
  `generated` is kept as the source's own provenance — otherwise the import
  is attributed to `okb/<version>`); unknown source keys are carried via the
  writer's `extra` input; reserved files are skipped, unparseable frontmatter
  becomes body. Dedupe is by id: existing concepts are skipped unless
  `--overwrite`, and when two sources slugify to one id the first (sorted)
  wins.
- **`rm <id>`** (`delete_concept`) — removes the file, prunes directories
  left with nothing but their generated `index.md`, regenerates the
  surviving index chain, appends a `**Deletion**` log entry, and drops the
  concept from the keyword index and vector store. Deletion is a write op
  (gated for untrusted callers and read-only mounts); git history keeps the
  file when the bundle is synced.

### Upgrade (`okb upgrade`, `core/okf/upgrade.ts`)
The v0.1 → v0.2 migration the spec describes in §13, as a deterministic,
idempotent, representation-only rewrite: `timestamp` → `generated: { by:
<actor>, at: timestamp }` (the actor is stated, `--by`, default yours —
never invented), `last_reviewed` → a human `verified` event, a `# Citations`
bullet list → `sources` entries (links, bare URLs, ` — byline` suffixes),
clip's v0.1 `author`/`published` extras → the page source's `author` /
`last_modified`, and the root `index.md` declaration → `"0.2"`. Writes are
metadata-only (no new `generated` event, no per-concept log lines) with one
summary `**Update**` log entry; `--dry-run` reports without writing;
unparseable concepts are skipped and named. `okb doctor` points at it
whenever it finds v0.1 leftovers.

### Conformance checklist (`okb doctor` asserts)
`core/okf/doctor.ts` walks every `.md` file and reports findings at two
severities. **Errors** (conformance violations, §11; CLI exits 1):
unparseable YAML frontmatter; missing/empty `type` on a concept; frontmatter
in a non-root `index.md`; a `log.md` heading that isn't `## YYYY-MM-DD`.
**Warnings** (what a permissive consumer must tolerate anyway — flagged,
never fatal): missing recommended keys (`title`/`description`); broken
internal links; a `sources[].resource` that names a concept which doesn't
exist (`broken-source`); root `index.md` without `okf_version`, or declaring
a version other than the one okb writes; `log.md` dates not newest-first; a
directory with concepts (or the root) lacking `index.md`; v0.1 leftovers
(`legacy-timestamp`, `legacy-citations`); malformed v0.2 families
(`generated` without a `by` actor or with a non-ISO `at`, `verified` entries
without `by`, non-actor `by` values, `status` outside draft|stable|deprecated,
`stale_after` without an explicit offset, `sources` entries without
`resource` or with a non-ISO `last_modified`); an `Attested Computation`
without `runtime`; a symbolic link anywhere below the root (`link`), which
okbrain never reads, writes, or follows. Links to reserved files (`/index.md`, `/notes/log.md`) are
valid targets. The report also carries **signals** — counts by trust tier and
status, concepts past `stale_after`, and concepts still on v0.1 — so the walk
doubles as the health report the GUI's Home shows. The consumer itself never
rejects on any warning class — doctor is the only strict surface.

### System of record, sync, rebuild
- The bundle is a git repo; multi-device "sync" IS git (the other machine
  rebuilds its index on open). `okb sync` = ensure repo (init + `main` via
  `symbolic-ref`; a bundle nested inside another repository is refused —
  nested `git init` would corrupt the outer repo's view), ensure seed lines,
  commit everything (`--message` or a timestamped default), then, when an
  `origin` remote is configured, `pull --rebase` + `push` (upstream set on
  first push). `okb sync --status` reports repo/branch/dirty/remote/
  ahead/behind without side effects. Git is spawned by argv only, with
  `GIT_TERMINAL_PROMPT=0`. Git uses the user's credential helper.
- The owner’s Git sync panel manages the standalone brain repository’s
  identity and can connect, replace, or disconnect an HTTPS origin. Replacing
  or disconnecting requires previewing the effective fetch and push destinations.
  The approval binds the exact change to its brain and current Git configuration.
  Its signing key stays in private per-user data. Publish the configuration
  atomically under the Git config lock after rechecking mount policy.
  Clear the old origin’s upstream and push bindings while retaining local files,
  commits, and refs. Configuration is local and separate from sending commits.
  The owner can inspect each active rebase conflict and stage a reviewed
  resolution against its current Git state.
  Explicit continue or abort leaves publication to the next sync. Completed
  sync and rebase operations reconcile the existing keyword and graph cache.
- An optional GitHub credential is stored in per-user app data for an exact
  brain and app-managed origin. Direct local sync passes it to the Git fetch
  and push subprocesses with HTTPS verification and redirects disabled.
  The browser reads only its saved status and repository binding. An origin
  change leaves the old token inactive and available for separate removal.
- The owner can restore a shared GitHub branch as a new local brain folder.
  The app fetches into a fresh repository, validates the tracked tree and
  bundle, sets its upstream, and registers the checkout. Local indexing runs
  after registration. Retaining a private-repository token for later sync
  requires the owner to select that option during restore.
- Seeding is append-only "ensure these lines exist" (user lines are never
  rewritten): `.gitignore` gets `.okb/`, `/viz.html`, `db_only/`;
  `.gitattributes` gets `* text=auto eol=lf` — Windows `autocrlf` must never
  rewrite bundle bytes, or diffs churn and Stage-2 embedding content-hashes
  silently invalidate.
- The DB is never the backup. `okb rebuild --confirm-destructive` wipes the
  index and regenerates it from the bundle.
- Privacy: any directory named `db_only/` keeps its concepts on disk + in the
  index but out of git — gitignored by sync **and** invisible to the committed
  surfaces: root `log.md` entries are skipped and parent `index.md` listings
  omit the directory (its own `index.md`, inside the ignored dir, still lists
  its concepts for local browsing). Scope is "under a `db_only/` directory"
  (`inDbOnlyDir`), matching git's directory-pattern semantics. Static HTML
  excludes those concepts by default. Remote sync also checks Git history
  for `db_only/` directories that were deleted from the current checkout.
  Local retrieval, the live GUI, and
  MCP clients attached to that brain can read them. A note may also declare
  `db_only: true`. The writer omits that note from generated public index and
  log entries. Git sync excludes its precise path from staging and adds it to
  the local `info/exclude`. Owner privacy changes refuse tracked or historical
  note paths. Shared exports, provider retrieval and focused maps omit private
  notes by default, with explicit inclusion controls on those surfaces.
  The local Review queue includes private notes. Optional AI annotations use
  public queue and recent-note metadata from the bundle.
  Clip tag suggestions use a bounded vocabulary from current public Markdown.
  Saving a Review decision updates metadata without refreshing vectors.

### Conversation exports

`okb import-conversations` reads a local extracted ChatGPT or Claude JSON
file and writes text transcripts as OKF drafts under `db_only/conversations/`.
The provider and its source ID identify the note. The import keeps the
selected ChatGPT branch, copies visible user and assistant text into fenced
blocks, and records provenance. Preview lists planned IDs and skipped rows.
Imports are create-only. After a batch, manifests refresh once and an
existing FTS and graph index catches up without invoking a model.

---

## Knowledge graph

### Node / edge model
- **Nodes** = concepts. Attributes: `id`, `type`, `title`, `description`,
  `tags`, `resource`, body size (for node sizing in the viewer).
- **Edges (primary)** = markdown links between concepts. Extraction: match
  `](….md)` links, resolve relative/absolute against the bundle root, drop
  external (`://`) and unresolved targets, dedupe. Fenced code stays out of
  body link extraction and rewriting. Links are directed and (on disk)
  untyped, per OKF — relationship meaning lives in the prose.
- **Provenance edges** = `sources[].resource` entries that name another
  concept (OKF v0.2 §5.1: "the derivation edge already exists in the bundle
  graph"). Path-valued frontmatter fields (`resolvePathField`) follow the
  link rules plus the convention the spec's own examples use: a bare
  relative path that resolves to nothing next to the concept is retried
  from the bundle root (`policies/x.md` written in `metrics/y.md`). URLs,
  scope descriptors, and non-`.md` artifacts (`attesters/x.py`) are not
  edges. A body link to the same target wins the dedupe.
- **Backlinks** = reverse edges → "Cited by".
- **Tags** = facets for filtering and a synthesized tag-browse view.

### Derived typed edges (OKF-safe, 4.3)
OKF keeps links untyped on disk on purpose. We type edges **only in the DB**
(`core/graph/typed-edges.ts`) so relational retrieval works without breaking
the format: classification is deterministic and local — the clause directly
before the link wins ("depends on [X]" → `depends-on`), else the nearest
preceding heading (`# Citations` → `cites`, `# Joins` → `joins-with`; an
unknown heading means untyped, it does not inherit an earlier one), else
null. Provenance edges from `sources` are typed `cites`. One shared
`REL_VOCAB` phrase table drives both the classifier and the relational
query detector. The markdown file stays a plain OKF link; okbrain just
knows more. The "cache" is the index itself: rels are recomputed by every
index build and per-concept write refresh.

### Storage & queries
SQLite tables: `nodes(id, type, title, description, resource, timestamp,
last_reviewed, status, stale_after, trust, body_len, content_hash)` (schema
v4 — `timestamp` is `generated.at` with the v0.1 key as fallback,
`last_reviewed` the latest human `verified.at` (or the legacy stamp),
`status`/`stale_after`/`trust` the derived v0.2 signals), `edges(src, dst,
rel)` (`rel` nullable, derived — see typed edges above), `tags(node_id, tag)`,
`review_state(node_id, snooze_until)` (Resurface's DB-only snooze), and an
FTS5 table sharing `nodes.rowid`. The index lives at `<bundle>/.okb/index.db`
— inside the bundle so it travels with context but gitignored and always
disposable (`okb rebuild`). Concurrent first opens wait briefly while a process
switches the journal to WAL or creates the schema. Schema creation and its
version commit together, as do explicit rebuilds. On a schema version
mismatch every data method fails with "run `okb rebuild`", and `wipe()` —
what rebuild calls — drops and recreates the current schema, so rebuild works
against any old index file and no read can half-answer from a stale shape. **Edges are
stored as extracted, dangling targets included**; every edge-reading query
resolves against `nodes`, so a link to a not-yet-written concept is invisible
until that concept exists — at which point its backlinks appear with no
rebuild. That is what makes the **incremental update on write** sound: every
write op refreshes just the written concept (node + its outgoing edges) via
`updateIndexFor` when an index already exists (a write never *creates* the
index — a fresh partial index would silently truncate search). Neighborhoods
use a depth-bounded recursive CTE (undirected: links + backlinks, never
stepping through dangling targets); `okb graph` tags depth-1 rows `→` links-to
/ `←` cited-by / `↔` both from the materialized edge set. Shortest paths
(`okb path`, per-hop direction arrows) and orphan detection (`okb orphans`)
are pure BFS in `core/graph/queries.ts` over `listEdges()` — engine-agnostic,
and path reconstruction wants parent tracking anyway. Keyword search is BM25
with column weights title 10 / tags 5 / body 1; query terms are quoted so FTS5
operators in user input are inert. Index builds hash file content to skip
unchanged concepts, and still index a concept whose frontmatter won't parse
(empty metadata, raw text as body) — search never loses it; `okb doctor`
flags it.

Link suggestions fetch candidate titles and matching tags in one ordered
engine query. The single-concept refresh checks only the candidate targets
needed for provenance path fallback. A full build re-resolves provenance
across the full bundle, including ambiguous relative paths in unchanged
notes whose possible targets were added or removed.

### Viewer (live + static)
Adapted from OKF's self-contained `viz.html` (Cytoscape.js graph + marked.js
body rendering): type-colored nodes, directed edges, node hover tooltips
(title/type/description), detail panel with rendered body and rewired internal
links, "Links to" + "Cited by" lists, search over title/id/tags (dims
non-matches), type filter with per-type counts, switchable layouts (cose /
concentric / breadth-first / circle / grid), fit-to-view. OKF v0.2 signals
render as badges (status / trust tier / stale) and in the detail panel
(`generated`, `verified`, `sources` with credibility signals); stale nodes get
a dashed border, deprecated ones fade. Body rendering is shared with the
GUI through `core/viz/render.js` (one source, embedded in both): markdown
through `core/viz/safe-markdown.js` (raw HTML escaped to source text, unsafe
URL schemes dropped — a clipped page can never run script) → `[^id]`
footnote attribution, swapped in after rendering so it never bypasses the
sanitizer → internal-link resolution (`#concept:` anchors, bundle-absolute,
or relative to the concept). Look and theming come from the design system
(§Surfaces → Look & feel): **dark default**, light an explicit persisted
choice. Both surfaces share `core/viz/tokens.css`, the `window.Okb` helpers
(`core/viz/okb.js`), and the canvas, filters, and inspector in
`core/viz/graph-view.js`. The Cytoscape styles take the current
theme's concrete token values (`Okb.graphPalette()`, `Okb.token()`),
re-read when the theme flips. Types take the slots `graph-1…8` in sorted
order (a validated CVD-safe palette per theme); a ninth type onward folds
into `graph-other`, and every node keeps a visible Literata label so identity
is never colour-alone. Stale nodes get a dashed `danger` ring, deprecated
ones fade to `opacity-deprecated`, the selected one takes a 2px `accent`
ring, and hovering a node dims everything outside its neighbourhood.
- **Live (GUI):** the local API builds graph data from the bundle directly,
  with click-through to the editor.
- **Static export:** `okb export-viz` writes the single HTML file to the fixed
  path `<bundle>/viz.html` — no backend, shareable, committable next to the
  bundle. Built straight from a bundle walk (works without an index).
  `--include-private` lets a trusted caller explicitly add `db_only/` notes.
  Cytoscape
  and marked are vendored minified builds (`core/viz/vendor/`), inlined into
  the page together with okbrain's own `safe-markdown.js` + `render.js` +
  `tokens.css` + `okb.js` and embedded in the compiled binary via Bun text
  imports. By default the viewer uses local system font fallbacks. Pass
  `--fonts` to embed its Recursive and Literata faces. Internal
  `.md` links in bodies are rewired to `#concept:<encoded-id>` anchors the
  viewer intercepts to focus the target node; external/broken links pass
  through untouched (external ones open in a new tab). The op is scope `read`
  despite writing a file: the output is derived, and the fixed path leaves no
  caller-chosen destination to abuse.
- **JSON export:** `okb export-graph` and **Settings → Graph JSON export**
  return the `graph_data` nodes and edges for use in other tools, built from
  the same bundle walk. Private notes are left out by the rule the HTML
  export uses. `--include-private`, or the app's approval, adds them for a
  trusted caller of a writable brain. The op writes nothing: the CLI prints
  the JSON and the app saves it through the browser's download flow. The
  local API serves the route only to the app's own token header and marks the
  response `no-store`.

---

## Resurface — review queue

The default fate of a PKM is write-only memory. Resurface makes stored
knowledge come back on its own: a small daily queue of concepts worth another
look, each with a stated human-readable reason — the reasons are the UX.
Deterministic, zero new dependencies, works with zero AI providers configured.

### Scoring (deterministic)
Computed on demand from data the engine already holds (nodes + resolved
edges + tags):

| Signal | Trigger | Default weight |
|---|---|---|
| staleness | `min(days_since_timestamp, 365)/365` | 1.0 |
| orphan | degree == 0 | 2.0 |
| stale hub | in-degree ≥ 3 and stale > 90d | 1.5 |
| neighbor activity | a neighbor changed ≤ 7d, self stale > 30d | 1.0 |
| inbox | has `inbox` tag (Clip synergy) | 1.5 |
| anniversary | last change ≈ n·365d ago (±1d) | 0.5 |
| expired | past `stale_after` (OKF v0.2 §5.5) | 2.0 |
| draft | `status: draft` (§5.4) | 1.0 |

Exclusions: `status: deprecated` (kept for links and history, never
queued), a human verification within the cooldown (default 30d), or an
active snooze. Queue size defaults to 5. Ordering is fully deterministic:
score desc, then older last change, then id. Staleness and anniversary use
`generated.at` (last content change, with the v0.1 `timestamp` as fallback)
— creation dates aren't tracked in frontmatter. Weights, cooldown, and queue
size come from `review.*` in config. A signal only adds its reason string
when it contributes.

### State — what survives a rebuild
- **"I reviewed this" is a `verified` event** (OKF v0.2 §5.2): `okb review
  done` writes `verified: [{ by: <your actor>, at: now }]` through the
  conformance writer in **metadata-only mode** — `generated` is *not*
  refreshed (it means content change) and no `log.md` entry is appended
  (less churn). One event per actor is kept (the latest `at`), so the trust
  tier of a reviewed concept is exactly the spec's *human-reviewed*, and an
  agent marking review over MCP yields *machine-confirmed*, never a human
  claim. okbrain's pre-v0.2 `last_reviewed` key is still read as a review
  and retired by the next verification (or by `okb upgrade`).
- **Snooze** is an ephemeral scheduling preference → DB-only (`review_state`
  table), lost on `okb rebuild` by design.
- The queue itself is recomputed on every call; no cache table at CLI scale.

### Ops & surfaces
`review_queue` (read) → top-N with scores + reasons; `review_done` (write:
the verification stamp) / `review_snooze` (write). CLI: `okb review`,
`okb review done <id|n>`,
`okb review snooze <id|n> [--days 7]` — `n` is a 1-based queue position;
a pure-integer argument within queue range is read as a position, otherwise
as an id. GUI card stack lands with 3.2, cron recompute with 4.5, the
daily-note section with 4.6.

**Garnish (opt-in AI extra):** `okb review --garnish` makes one chat call
annotating queue items with a ≤25-word line connecting each to notes changed
in the last 7 days (newest 10, queue members excluded) — when a genuine
connection exists. The model only annotates: unknown ids and "no connection"
lines are dropped. Gated by the retrieval profile's `extras` switch (off in
`lean`); any failure (no provider, chat error) warns and returns the plain
deterministic queue.

Non-goals (v1): no spaced repetition (SM-2), no flashcards, no archive action
(moving files rewrites inbound links — future Gardener territory).

---

## Clip — web clipper & reading inbox

The fastest path from "I'm reading this page" into the bundle: one command →
fetch, extract the readable article, dedupe, write a conformant
`references/<slug>` concept tagged `inbox`. Works with zero AI providers and
with or without an index; offline it fails fast (no queue in v1).

### Pipeline (`clip` op, scope `write`)
1. **Fetch** through `core/ingest/fetch-guard.ts`, shared by Clip, RSS, and
   enrichment. For each redirect the guard applies URL policy, checks every
   DNS answer, and gives Fetch a checked numeric destination. HTTP authority
   and HTTPS server identity remain tied to the original URL. Proxy selection
   uses the original origin. Configured HTTPS routes use numeric CONNECT and
   keep TLS hostname checks. One deadline covers DNS, redirects, and the
   response body, whose decoded bytes count toward the size cap.
2. **Extract** readable article + metadata (title, byline, published,
   canonical URL, description) with `linkedom` + `@mozilla/readability`,
   HTML→markdown via `turndown`.
3. **Dedupe** by normalized canonical URL — strip fragment + tracking params
   (`utm_*`, `fbclid`, `gclid`, …), lowercase scheme/host, drop default
   ports, sort remaining params — compared (both sides normalized) against
   every concept's `resource`. Existing concept → append the new
   quote/note under `# Highlights` and refresh `timestamp`; no new file. An
   input URL that is already stored short-circuits *before* any fetch, so
   re-clipping known pages also works offline.
4. **Write** via the conformance writer: `references/<slug(title)>` (numeric
   suffix when a different URL collides on slug), `type: reference`,
   `resource:` canonical URL, description from page metadata, tags = user
   tags + `inbox` (`--read` skips it), body = extracted markdown capped at
   100KB (truncation noted in the body), and OKF v0.2 provenance instead of
   a body citation list: `sources: [{ id: <host slug>, resource: <canonical
   URL>, title, author: <byline>, last_modified: <published, as an ISO
   instant> }]`. The clip is attributed to `okb/<version>` (`generated.by`
   — the tool produced the content); a highlight appended by a re-clip is a
   content change by the caller's actor.
5. Hooks that ride along without changing clip: embedding (2.2, on write),
   **autoTag** (F-B.8, `--auto-tag` flag or `clip.autoTag` config): one chat
   call suggests ≤5 kebab-case topic tags for a *new* clip, offered the
   bundle's existing tag vocabulary (`Engine.listTags()`) so the tag space
   doesn't fragment; the reserved `inbox` tag is filtered. Off in `lean`
   (`extras`); failures warn and tag nothing — AI never blocks a clip.
   Link-suggest lands with 4.4.

### Reading inbox
Read-state is user knowledge → it lives in the bundle as the `inbox` **tag**
(OKF-optional frontmatter; no format extension), so it survives `okb rebuild`.
The inbox is just the tag query: `okb inbox` lists, `okb inbox read <id>`
clears the tag through the writer. Resurface scores `inbox` as a signal.

### Bookmarklet (built with 3.1)
Any web page can fire requests at localhost, so a naive clip endpoint is a
CSRF hole into the brain. The `/clip` endpoint demands a secret, and
tokenless requests are rejected. The bookmarklet itself is a top-level
`window.open` GET navigation to `/clip?token=…&url=…` (+ the current
selection as `quote`) — navigations bypass CORS, mixed-content, and
private-network-access rules that would break a cross-origin `fetch` from an
HTTPS page, so it works from any site with zero server relaxations. The
confirmation page auto-closes on success.

A bookmarklet runs inside the page being clipped, and that page can read the
address it opens (for example by replacing `window.open`). So the address
carries a **clip token**, an HMAC-SHA256 of the per-install serve token
(`core/serve-token.ts` — minted at first use, mode 0600 beside config.json).
`/clip` accepts the clip token and no other route does. The serve token
gates the `/api` surface and travels in a request header only. A page that
captures the clip token can ask for more clips, which the fetch guard still
vets, and nothing else. Bookmarklets saved before the clip token existed
carry the serve token. They still clip, their result window asks the person
to replace them, and the token they expose no longer opens `/api` from a
page (B22).

### RSS ingest (`okb rss`, Stage 4.1)
Feeds are the second ingest source (after import/capture/clip): `okb rss
[url]` pulls one feed, or — with no URL — every entry in config `rss.feeds`
(what the jobs worker runs). `core/ingest/rss.ts` parses RSS 2.0 / RSS 1.0
(RDF) / Atom with linkedom's XML parser (no new deps) and writes each new
item as a conformant `references/<slug>` concept: type `reference`, tags
`inbox` + `rss`, entry content/summary converted to markdown, and two
`sources` entries — the feed (`id: feed`) and the article itself with the
entry's author and publication instant as credibility signals. Dedupe is
clip's exact rule — normalized item URL against every concept's normalized
`resource` (plus in-run) — so a feed entry and a hand-clipped article of the
same page can never duplicate, and re-pulls are idempotent. Entries keep the
feed's own content; fetching the full page stays clip's (or the enrich
pass's) job. A per-pull `limit` (default 10, config `rss.maxItems`) paces
first pulls of deep feeds; the rest arrive on later runs. Multi-feed pulls
record per-feed errors instead of failing (one dead feed must not block a
cron pull); a single explicit URL fails loudly. Zero AI, works with or
without an index.

### Config (`clip.*`)
`maxBodyBytes` 100KB, `stripParams` (utm_* etc.), `defaultTags` [],
`autoTag` false (true = suggest tags on every clip; still off in `lean`).

---

## Calibration — takes vs facts

Opinions and predictions ("takes") are knowledge too, but they must not
masquerade as settled facts. The separation is a concept type: `type: claim`
(`core/claims.ts`), living under `claims/` per the `<type>s/` scheme, with
okbrain extension keys — `confidence` (0–100), optional `resolve_by`
(YYYY-MM-DD), and on settlement `outcome` + `resolved`. All OKF-safe:
consumers tolerate and preserve unknown keys, and claims are ordinary
concepts to search/graph/review.

- **`okb take <statement> --confidence 70 [--resolve-by …]`** — stakes a
  claim at `claims/<slug>` through the conformance writer (numeric suffix on
  collision, statement = title, optional `--body` for the reasoning).
- **`okb resolve <id> correct|incorrect|void`** — settles exactly once
  (re-judging means editing frontmatter by hand — deliberate friction);
  `true`/`false` accepted as aliases but the stored value is a word, never a
  YAML boolean (a bare `outcome: true` would round-trip as a boolean and
  complicate every consumer). A resolution is a content change: `timestamp`
  refreshes and `log.md` gets an entry.
- **`okb calibrate`** — deterministic, zero-AI report from a bundle scan (no
  index required): open claims with overdue flags (`resolve_by` past), the
  Brier score (mean `(confidence/100 − outcome)²` over correct/incorrect;
  void counts but never scores), and per-decade calibration buckets (stated
  confidence vs actual hit rate).

---

## AI integration

### ChatGPT plan usage

`core/ai/chatgpt-plan.ts` implements OpenAI's local sign-in flow with a
loopback callback, state, nonce, and PKCE. It verifies identity and granted
scope before activation and keeps registrations per labeled account. A local
SQLite transaction serializes refresh token rotation. Disconnect attempts
revocation before clearing the grant. Commands that manage the account use
per-user storage and are independent of the selected bundle.

`okb ask-plan` and the browser plan preview use local FTS and graph expansion.
They pack context with the same citation pipeline and use the selected
ChatGPT plan for the Responses API. Inference succeeds when the stream completes. Embedding,
reranking, and API-key usage keep their existing routes. See the [personal
guide](docs/PERSONAL.md) for account and privacy behavior.

The local app uses dedicated header-authenticated routes for account consent and
answer preview. Confirmation sends the short-lived reviewed snapshot under the
selected account and model. Private drafts require explicit inclusion in that
preview. Secrets and account actions stay outside generic operation discovery.

### Gateway (`core/ai/gateway.ts` + `recipes.ts`)
One interface, three capabilities: `chat(messages)`, `embed(texts)`,
`rerank(query, docs)` — plain `fetch`, no provider SDKs. Three HTTP dialects
cover every recipe (openai-compatible / anthropic / gemini):
- **Local (no keys):** Ollama, llama.cpp / `llama-server`, LM Studio — all one
  OpenAI-compatible dialect; `local` is an alias for ollama. Defaults:
  `llama3.2` chat, `nomic-embed-text` embed.
- **API:** Anthropic / OpenAI / Gemini / OpenRouter for chat; OpenAI / Voyage /
  Gemini for embeddings; Voyage for rerank (the only rerank recipe in v1).
  Keys come from environment variables (`ANTHROPIC_API_KEY`, …) or the
  per-user provider credential database. Environment variables take precedence.
- **Resolution (per capability, per call):** per-call override →
  `OKB_CHAT_/EMBED_/RERANK_PROVIDER|MODEL|BASE_URL` (generic
  `OKB_AI_PROVIDER` only wins capabilities it has) → `config.json` → key
  detection. Detection is **API-first** when a key is present, local
  otherwise; a chat-only provider (anthropic) can never hijack the embed
  slot. Fully-offline (local, no keys) is first-class and is the tested path
  (stub local server in CI).

### User config (`config.json`, written by `okb init`)
Lives in the per-user config dir (`core/config.ts`; XDG / %APPDATA%). `okb
init` is non-interactive: it detects providers from present keys (API-first),
persists the choice explicitly, records the current bundle as
`defaultBundle` (bundle resolution: explicit → `$OKB_BUNDLE` → config → cwd;
skip with `--no-default-bundle`), and validates `--provider`/`--embed-provider`
against the recipe table. Unknown config keys are preserved on rewrite.
`review.*` (queueSize, cooldownDays, weights), `clip.*` (maxBodyBytes,
defaultTags, stripParams), and `retrieval.profile` are read from here by their
ops; ops receive config via `OpContext.config()`. Tests are hermetic: a bun-test preload pins the
config dir to a temp directory and strips provider keys from the env.

### Retrieval profiles (cost knobs)
`core/retrieval/profiles.ts` — a profile sets each arm's depth and the budget:
`lean` (vec/fts depth 8, no graph expansion, no rerank, 6 KB ask context),
`balanced` (default; 16/16, 1-hop expansion of the top 4, rerank when
configured, 12 KB), `max` (32/32, top-8 expansion, rerank, 2 chat-generated
extra query phrasings in `okb ask`, 24 KB). A profile also carries `extras`
(false in `lean`): whether opt-in AI garnish features (review garnish, clip
autoTag) may run when asked for. Selection: `--profile` → config
`retrieval.profile` → `balanced`. `lean` keeps a local model comfortable.

### Embeddings & vector index
Chunk concept bodies (~400 tokens ≈ 1600 chars, no tokenizer dep —
`core/retrieval/chunk.ts`), embed via the gateway, store in a `sqlite-vec`
vec0 table (cosine metric) in **its own DB file** `.okb/vectors.db`
(`core/engine/vectors.ts`, behind the `VectorStore` interface) — separate
from the keyword index so `okb rebuild` never discards paid-for embeddings
and machines without extension support keep a fully working keyword index.
The store's cache key is `(provider, model, dim)`: `okb embed` resets the
whole store when the key changes; otherwise it re-embeds only concepts whose
hash changed and drops vanished ones. The hash covers exactly what feeds the
embedding — title, description, body — so metadata-only stamps
(`last_reviewed`, inbox tag clears) never re-embed. Each chunk embeds as
`title\n\nchunk`; an empty body falls back to description/title. `okb embed
[--limit n]` paces spend; interrupted runs resume (whole concepts commit
atomically). Write ops refresh their own vectors when a store exists
(embed-on-write hook), best-effort — a failure warns and never fails the
write, and the hook never resets the cache key. Extension loading: Linux and
Windows Bun load `vec0` natively; on macOS `bun:sqlite` links Apple's SQLite
(no extensions), so `core/engine/custom-sqlite.ts` swaps in a real
libsqlite3 (`$OKB_SQLITE_LIB` → Homebrew → MacPorts) via
`Database.setCustomSQLite()` before any DB opens. A compiled binary can't
self-locate the extension yet — `$OKB_SQLITE_VEC` points at it (Backlog:
embed it).

### Retrieval pipeline (brain-first)
`core/retrieval/hybrid.ts`, behind the `search` and `ask` ops:
1. Keyword recall (FTS5/BM25) + vector recall (sqlite-vec), fused with
   Reciprocal Rank Fusion (k=60). Queries embed under the vector store's own
   cache key — the documents' space — never the currently configured
   embedder. The vector arm is optional: any failure (no store, unreachable
   provider, dimension drift) degrades to keyword-only with a warning, so
   `okb search` always works; vector rows whose node left the keyword index
   are dropped as stale cache.
2. Graph expansion: 1-hop neighbors/backlinks of the top fused hits join the
   pool with a damped share (×0.25) of their parent's score, tagged `graph`.
   The relational arm (`relational.ts`, 4.3) adds one more ranking when the
   query names a known relation ("what cites X"): anchor found via FTS with
   question stop-words stripped, then in+out neighbors over that relation,
   tagged `relational` — direction is recall, fusion ranks. Always on; a
   strict no-op for every other query.
3. Optional rerank (`core/retrieval/rerank.ts`) reorders the head by
   cross-encoder relevance — only when the profile asks AND a rerank
   provider is explicitly configured (config/env); key detection never
   triggers it, and failures fall back to the fused order.
4. `okb ask` (`core/retrieval/ask.ts`): packs the pool score-first into
   `[id] title\ntext` blocks under the profile budget (vector-arm chunk when
   present, else the body capped at one chunk), synthesizes with a system
   prompt confined to those concepts, and post-verifies citations against
   the packed ids — invented ids never reach `citations` (the answer text is
   verbatim). An empty pool short-circuits before the model. `max` first
   asks chat for alternate query phrasings and fuses all rankings.

### Enrichment agent (generalized from OKF's two passes)
- **Source pass (pluralized):** filesystem import, quick capture, clip,
  RSS/feeds (4.1), a browser grab (later email/calendar) — each
  produces/updates OKF concepts.
- **Web pass (`okb enrich`, `core/ingest/web.ts`):** the LLM acts as a
  guarded crawler driving a JSON-action loop over the plain-text chat
  gateway (`list_concepts` / `read_concept` / `fetch_url` / `write_concept`
  / `done` — one JSON object per model turn). It may enrich an existing
  concept, mint a `references/<slug>` doc (new ids are confined there by the
  tool), or skip; citations go under `# Citations`. Every guardrail lives
  inside the tools, never the prompt: `--no-web`, the **frontier rule**
  (only seeds and links discovered on fetched pages are fetchable — an
  invented URL is refused with zero packets sent), `--web-max-depth`,
  host allowlist (defaults to the seeds' hosts, subdomains included), path
  allow/deny prefixes, `--web-max-pages` (checked last so a policy refusal
  reports its real reason), and a step cap so a chatty run always ends.
  The host and path rules apply before opening each redirect destination.
  Guard refusals and bad writes come back as error observations the model
  can correct; two unparseable replies abort. `guardedFetch` (clip's SSRF
  guard) sits underneath. **Provenance is frontmatter, enforced in the
  tool:** `write_concept` takes `sources` (entries or bare URLs); on an
  existing concept they merge onto what it already cites (never shrink), a
  minted reference must cite at least one, the prompt asks for `[^id]`
  footnotes on specific claims, and every write is attributed to
  `okb-enrich/<chat model>` (`generated.by`, the spec's producer/version
  form) — so agent writes are distinguishable from yours forever. Writes
  flow through the conformance writer and the standard reindex hook (index
  + vectors), which is why the sketched `embed_doc` tool doesn't exist;
  `link_suggest` joins the toolset with 4.4.

### MCP server (`okb mcp`, `src/mcp/server.ts`)
External agents (Claude, etc.) use the brain as a tool. Tools and their JSON
schemas are generated from the ops registry — the same param specs as the
CLI and local API, so surfaces can't drift. Trust is fail-closed in three
layers: connections are **untrusted by default** (read ops only — write
tools are hidden from `tools/list`, refused by name if called anyway, and
`runOp` re-gates scope underneath); `okb mcp --trusted` deliberately exposes
write ops for clients the user fully trusts; admin, `localOnly`, and
`ownerOnly` ops never appear on this surface at all. `ownerOnly` marks an op
that takes a path anywhere on this computer (`import`): the owner may name
one from the CLI or the local app, and an agent works inside the brain it
was given. Transports: stdio (default — stdout carries
only protocol JSON, logs go to stderr) and Streamable HTTP via `--http`
(stateless server-per-request, binds 127.0.0.1, Host-checked like the local
API). Filesystem confinement is the ops' own: concept ids reject traversal
segments before any path is built, and no reader or writer follows a
symbolic link below the brain's root (Writer guarantees). Writes over MCP are attributed to the
connected client — `<client name>/<client version>` from the MCP initialize
handshake (`mcp-client/unknown` when it withholds them) — so an agent's
edits and review stamps read as machine-confirmed, never as a human's.

---

## Surfaces

### Contract-first ops (`core/operations.ts`)
Every operation is declared once as data: name, typed param specs, handler,
`scope: read|write|admin` (plus, for the CLI surface, `cliName` and a human
`render`; `localOnly` for ops that only make sense on the host). `runOp`
validates trust (fail-closed: untrusted ⇒ read-scope only), the read-only
mount policy, and params before any handler runs; the `OpContext` also
carries the caller's `actor()` so every write is attributed. Three adapters
are generated: the CLI, the GUI's local HTTP API, and the MCP server. The
adapter filters operations by scope, `localOnly`, and `ownerOnly` (an op that
takes a host path stays off MCP). The registry also marks account and coding
commands that operate independently of a selected brain.

### CLI surface

`okb help` lists commands generated from the registry. `okb help <command>`
shows parameters, types, and any defaults described in those declarations. `--brain`
selects a named mount and `--bundle` selects a path. Use one selector per
invocation. `--json` selects serialized results, and `--version` reports the
installed build. See the [personal guide](docs/PERSONAL.md) and [coding guide](docs/CODING.md)
for CLI and app walkthroughs.

### Local API (`src/api.ts`, started by `okb serve`)
The GUI's backend and the bookmarklet's target — a thin adapter generated
over the registry, trusted like the CLI but defended like a network surface:
- **Routes:** `GET /api/ops` (public op descriptors), `POST /api/op/<name>`
  (JSON params → `runOp` → `{ result }`), `GET` or `POST /api/ask/stream` (SSE via the
  generic `Operation.stream` hook: `context` → zero or more `delta` events
  → `answer` → `done`, or `error`). The browser posts the question with
  local authorization headers and can cancel the synthesis request.
  `GET /clip` (bookmarklet), `GET /` + `/gui/*` (the app and its
  vendored assets). Dedicated routes include `GET /api/status`
  (version, OKF version, active bundle path, brain, read-only, default folder status,
  retrieval profile, index/vector presence, actor, port, and whether a
  usability session is recording), `GET /api/brains`
  (mount names, policy, retrieval preference, and provider/model defaults), `GET /api/local/commands` for CLI-named operation descriptors in Advanced
  operations, `GET /api/bookmarklet`, and `POST /api/conversations/upload`. The upload accepts browser-selected JSON
  bytes, checks the write policy, and binds confirmation to the bytes,
  provider, and active brain. Additional source routes accept file and folder
  selections, and account, provider key, and coding routes keep sensitive
  settings out of generic operation discovery.
- **Brain scoping:** a request may name a configured mount with the
  `x-okb-brain` header (or `?brain=` for SSE); the request then runs against
  that bundle with its read-only policy, so the GUI's brain switcher never
  re-opens a read-only brain. Unknown names are a 400.
- **Security (fail-closed):** binds 127.0.0.1 only; the Host header must be
  the server's own `127.0.0.1/localhost/[::1]:port` (defeats DNS rebinding);
  every `/api` request must present the per-install token in a header
  (`x-okb-token` or `Authorization: Bearer`; constant-time compare). The
  token is never read from the address. A page on another origin cannot set
  either header without a preflight, and preflights from other origins are
  403, so a token that leaked into a page could not act as the owner. `/clip`
  alone accepts a token in the address, and that token is the clip-only one
  (Bookmarklet, below). Every request that is not a `GET` is refused when it
  carries another site's `Origin`. CORS reflects only the server's own
  localhost origins — everything else gets no CORS headers. Responses send
  `Referrer-Policy: no-referrer`, so a site linked from a note, or a remote
  image in one, does not learn the app's address and port.
  HTTP errors map from `OpError` codes (bad_params 400, not_found 404,
  untrusted/refused 403; anything else 500).
- Each request runs in a fresh `OpContext` (shared `core/context.ts`, also
  the CLI's) — engines open lazily per request and close after, so the
  server never holds the index hostage from a concurrent CLI.

### GUI (local web app, `okb serve`)

The bundled single-page app is HTML, CSS, and browser JavaScript in `src/gui/`.
Bun text and file imports embed the assets in the compiled runtime. The Mac
app embeds the local runtime in AppKit and WebKit. Native menus open brain or
workspace folders, open external links in the system browser, and save app
downloads through a native panel. The team listener serves the Work interface
with a project-scoped token.

- **Knowledge** opens the brain and its capture, search, and review entry
  points. The workspace navigation opens Ask, Library, Sources, Search,
  Graph, Focused map, Review, Inbox, Add, and Claims. Ask includes saved
  conversations and a citations inspector. Library and links in answers or
  maps open the shared note reader. Notes show saved Markdown,
  provenance, status, graph links, and the permitted edit and review actions.
- **Work** opens registered projects and standalone Pi Durable sessions. It
  ties the task and source composer to repository and session navigation and
  run inspection. The docked composer opens context selection and approval
  before sending. The inspector shows proposed diffs, author-attributed check
  results, and approved context. Repository commands are references. Project
  tools hold credentials, repository map controls, deployment, retention,
  and team access.
- **Activity** opens the brain’s statistics and path checks. **Settings**
  opens local status and routes to brain folders, AI providers, Git sync,
  search and cache, maintenance, exports, connections, privacy and usage,
  and advanced operations. Only the active section mounts its forms and
  subscriptions. Advanced operations uses owner-authenticated command
  descriptors and the existing operations API. Dedicated host controls
  keep their existing authorization and approvals. Terminal process and
  output controls belong to the CLI adapter.

Hash routes retain existing note, project, run, review, and usability deep
links. On a narrow window the compact rail gives access to navigation and the work panels
can be opened from the selected workspace. The active route sets the title and
remains keyboard-reachable. The graph fills the available app area.

Rendered Markdown passes through the shared `render.js` and
`safe-markdown.js`, which escape raw HTML, gate URLs, and route local note links.
While a usability session records, the app status links back to its controls.
The app refreshes that state on focus. Lists label the kind of list and row
position for local observation. Neither notes nor queries are copied to the
usability store.

### Look & feel (the design systems)

The live app builds on the graphite surfaces, blue selection/focus accent, and
Inter / JetBrains Mono typography introduced from R30, refined in Phases 2–5
(`docs/plans/2026-12-04-interface.md`) into one responsive three-column shell
with a collapsible sidebar, **Knowledge | Work** switch, command palette
(`Cmd/Ctrl+K`), keyboard shortcuts pane (`Cmd/Ctrl+/`), and resizable right
pane. Notes retain Literata; Home loads `Inter-Latin.woff2` only. The live
stylesheets enforce at most 3 surface levels (`--code-bg` aliases `--plane`),
zero gradients, zero decorative `box-shadow` rules, token-scale font sizes,
at most 1 visible primary button per screen, `>= 24 px` targets (`44 px` on
coarse pointers), full light/dark theme parity, keyboard focus traps on narrow
drawers/sheets, and `prefers-reduced-motion: reduce`. Shared coding helpers
live in `src/gui/coding-preview.js` so Quick sessions (`#coding/standalone`)
and the dedicated team page (`coding-team.html`, backed by team-only
`src/gui/coding.js`) stay self-contained without loading legacy owner code.
Work streams thread updates incrementally (`threadItemKey`, fingerprinted
header and composer) so typing during a 500-step stream and scrolling a
500-step thread keep frames well under 50 ms, while remaining Settings refresh
loops pause while `document.hidden`. See the [reference registry](docs/context/REFERENCES.md).

The original ink-based system (R5) remains the design reference for static
HTML exports. Its shared `core/viz/tokens.css`, `core/viz/okb.js`, and graph
palette are also available to the app. The token tests cover variable
resolution and both viewer themes. Vendored font licenses are recorded
in [the font directory](src/gui/fonts/README.md).

### Trust boundary
Each op call carries a trust flag and an actor. CLI + local GUI are trusted
and attributed to the configured human actor; MCP/remote is untrusted unless
explicitly local and attributed to the connecting client. Not-strictly-trusted
⇒ untrusted (fail-closed). Untrusted callers get read ops; write/admin are
gated and filesystem confinement tightens.

Each adapter also names itself on the `OpContext` (`surface`: `gui`, `cli`,
or `mcp`). The opt-in usability sessions (`core/usability.ts`,
[protocol](docs/USABILITY.md)) use it as a second gate. Only a trusted call
from the local app or the CLI, acting for the owner on a writable brain, can
start a session or add to one. An MCP caller is refused by the session ops
and never generates an event, even with `--trusted`. `runOp` reports each
settled op to the recorder, which keeps an explicit allowlist of op names and
returns after one `existsSync` until a first session creates the store.

The store is `usability/sessions.db` under the per-user data directory
(folder mode `0700`), outside every bundle and outside Git. It holds a random
session ID, a SHA-256 of the brain's real path, timestamps, the app version
and platform, and events made of an enumerated kind, surface, outcome, and
source, whole-number offsets, durations, counts, and ranks, and a task label
limited to 16 letters, digits, hyphens, or underscores. `CHECK` constraints
enforce every one of those, so note IDs, titles, paths, tags, bodies, query
text, model output, and error messages have no column to reach. A failed op
keeps its `OpError` code and drops the message. Sessions expire after 30
days: a session past that no longer records, and the owner's next use of an
existing store deletes it with its events. That is any recorded kind of
action in the app or the CLI, or the app's status check, so a finished study
does not wait for someone to reopen the controls. **Clear** deletes a
brain's sessions at once with `secure_delete` on, and the export leaves out
the brain key.

### Multi-brain mounts (Stage 5)
The gbrain "brains" axis: config `brains` maps a name to a bundle path
(string form) or `{ path, readonly }` (policy form) — `~` expands, paths
must otherwise be absolute (a config file resolving against cwd would be a
footgun). Selection is `okb --brain <name>` / `$OKB_BRAIN` (mutually
exclusive with `--bundle`), the app's brain picker (per-request
`x-okb-brain`), and `okb brains` lists mounts (`localOnly` — mount paths are
host filesystem topology and never belong on a network surface; the GUI
route returns names and policy only). The **read-only policy is a third gate
in the ops layer**, distinct from trust: `checkOpCall` refuses write/admin on
a readonly context before any handler runs, and the flag is threaded through
every adapter (CLI, each local-API request, MCP even with `--trusted`), so
serving a read-only brain cannot re-open it. Each mount is its own repo +
its own `.okb/` index — nothing is shared between brains.

The local Settings page can register an existing folder, create an empty
OKF bundle, and update or remove a named mount. Its dedicated route requires
the local app header and a writable context. Renaming and removing a mount
only change the per-user registry. If a saved browser selection disappears,
the app opens the served folder and rebuilds the picker.

---

## Tech stack

- **Runtime:** TypeScript on Bun for the CLI, backend, and MCP. The GUI uses
  browser JavaScript, HTML, and CSS. Bun compiles native CLI binaries.
- **Engine (default):** SQLite + `sqlite-vec` (vectors) + FTS5 (keyword) —
  embedded, file-based, zero-config, cross-platform.
- **Graph:** Derived edge tables with engine-independent graph queries.
- **Viewer:** Cytoscape.js + marked.js (from OKF's viewer), rendered through
  okbrain's `safe-markdown.js` (escape raw HTML, gate URL schemes) and one
  shared `render.js`, bundled into the static export and reused live in the
  GUI.
- **MCP:** the MCP TypeScript SDK.
- **AI:** HTTP clients per recipe (OpenAI-compatible for most local + several
  API providers), and an explicit ChatGPT plan integration using OpenAI OAuth
  and streamed Responses.
- **Coding:** Pi Durable, Pi AI, and Chord at 1.0.0 over a Bun SQLite adapter.
  The repository map uses Bun SQLite with FTS5 and flat vector files, and
  needs no extension or embedding model.
  See the [coding guide](docs/CODING.md) for session semantics and operations.
- **GUI build:** none — vanilla JS/CSS/HTML served as-is and embedded via Bun
  text imports; Bun's compiler is the only "bundler" (decided at 3.2).

### Packaging & distribution (Stage 5)
`okb` and the sqlite-vec `vec0` extension always travel **side by side**:
the extension lookup is `$OKB_SQLITE_VEC` → next to the okb executable → the
npm package (dev path). Embedding vec0 *inside* the compiled binary was
rejected — SQLite loads extensions via dlopen, which can't read Bun's
compiled-in virtual files, so extraction would be needed anyway; shipping
the pair beats hidden temp-file extraction. `bun run build` copies the
platform vec0 into `bin/`; `scripts/package-release.ts` (driven by
`.github/workflows/release.yml` on `v*` tags) cross-compiles all five
targets from one Linux runner and pairs each with its platform vec0 from
the npm registry (tar.gz/zip + SHA256SUMS.txt), and `bun run package`
(`--local`) builds the same archive for the host machine with the vec0
already in `node_modules`. The archive includes the binary with CLI, local
API, embedded GUI, MCP and Pi Durable, the extension, and the user guides.
CI and the release workflow pin the Bun version (a floating
`latest` once broke Windows CI, B6). Homebrew/Scoop manifest templates live
in `packaging/`; artifacts stay unsigned until org certificates exist (hook
points documented in `packaging/README.md`).
CI assembles the five standalone archives, both Mac app archives, and the
VSIX using the same manifest checks as the release workflow. The release
workflow binds the tag to `package.json` and verifies the assets before
its publishing job runs.

### Local search and graph caches

SQLite is the default. An owner can select PostgreSQL with pgvector for a
physical brain folder from Settings or `okb cache-settings`. Each brain gets
an isolated schema, and the connection URL stays in per-user application
data. The PostgreSQL connection uses loopback to preserve local retrieval.
The index includes private draft text for local browsing. The existing
context and export rules continue to control when that text is shared.

Run Index after switching caches and Embed if you use vector search.
Markdown and YAML remain authoritative. A dedicated Linux CI job checks both
caches against the same bundle and exercises PostgreSQL with installed
pgvector. The three-OS suite uses SQLite.

---

## Repo layout

```
okbrain/
├── src/
│   ├── core/
│   │   ├── operations.ts        # the ONE contract (scope + trust + readonly + actor)
│   │   ├── config.ts            # bundle path, config/data dirs, actor, brain mounts
│   │   ├── version.ts           # okbrain's version + the tool actor (okb/<version>)
│   │   ├── claims.ts            # calibration: takes vs facts (Brier, buckets)
│   │   ├── stats.ts             # okb stats: counts, status/trust, orphans, freshness
│   │   ├── usability.ts         # opt-in local usability sessions: store, events, export
│   │   ├── browser.ts           # `okb serve --open` (per-OS opener, argv spawn)
│   │   ├── log.ts               # structured logger
│   │   ├── okf/                 # document (v0.2 readers), paths, bundle, write,
│   │   │                        #   indexmd, logmd, doctor, upgrade (v0.1 → v0.2)
│   │   ├── engine/              # interface, sqlite (schema v4), index-build
│   │   ├── graph/               # links (+ path fields, provenance), typed-edges, queries
│   │   ├── ai/                  # gateway, recipes
│   │   ├── coding/              # Pi Durable sessions, project control plane, workers,
│   │   │   │                    #   previews, router, orchestrator, review outcomes
│   │   │   ├── agent/           # agent loop: worktrees, confined env, command policy,
│   │   │   │                    #   tools, runtime, owner-only routes, CLI rendering
│   │   │   └── atlas/           # repository map: scan, structure, packages, store,
│   │   │                        #   import, readout, knowledge, learn, skills
│   │   ├── retrieval/           # chunk, hybrid (rrf), relational, rerank, profiles
│   │   ├── ingest/              # import, capture, clip, rss, web (crawler pass)
│   │   ├── viz/                 # export (viz.html), vendor/; shared with the GUI:
│   │   │                        #   render.js, tokens.css + okb.js (design system)
│   │   └── sync.ts              # git
│   ├── cli.ts                   # generated from operations.ts (trusted)
│   ├── api.ts                   # local HTTP for the GUI (trusted; brain scoping)
│   ├── mcp/server.ts            # MCP server (untrusted-by-default; client actor)
│   └── gui/                     # the app: index.html + app.js + style.css + fonts/
├── skills/                      # fat markdown procedures
│   ├── RESOLVER.md              # thin router: intent → which skill
│   ├── capture/SKILL.md
│   ├── enrich/SKILL.md
│   ├── ingest/SKILL.md
│   ├── query/SKILL.md
│   ├── daily-note/SKILL.md
│   └── link-suggest/SKILL.md
├── bundles/example/             # tiny OKF v0.2 bundle written by okbrain (tests/demos)
├── bundles/acme_retail/         # upstream OKF v0.2 sample, read-only conformance fixture
├── scripts/                     # build/release helpers (copy-vec0, package-release)
├── packaging/                   # Homebrew/Scoop templates + release/signing docs
├── docs/
│   └── context/                 # user-dropped reference material
│       └── REFERENCES.md        # registry of that material (see below)
└── tests/                       # conformance, graph, retrieval, surfaces
```

---

## Skills & jobs

"Thin harness, fat skills": capabilities needing judgment are markdown
procedures the agent reads, parameterized like method calls. The first set
shipped with 4.6 under `skills/`: `RESOLVER.md` routes intent to one of
capture, ingest, enrich, query (brain-first retrieval recipe), daily-note
(embeds the review queue's "worth revisiting" section, reasons verbatim),
and link-suggest. Every skill has an explicit Parameters block and grounds
its deterministic steps in `okb` CLI calls (`--json`) — the skill carries
only the judgment. Decision rule: lookup/list/status → CLI command
(deterministic); needs to think/adapt → skill. Operating discipline worth
keeping: do a task manually 3–10×, codify it into a skill, then put it on
cron.

Jobs/cron (`core/jobs/worker.ts`, `okb jobs`): one sequential maintenance
run under `.okb/jobs.lock` — exclusive create, stale locks (dead pid,
unreadable, >24 h) reclaimed once, SIGINT/SIGTERM finish the current job
then stop, per-job failures captured so later jobs still run. The job list:
index refresh (regenerates edges/backlinks), embed backfill (only when a
vector store already exists), rss pull (`rss.feeds`), review-queue
recompute (surfaced in the run report — the queue itself is on-demand),
doctor. Nothing in the list spends AI implicitly; enrich-stale is
deliberately not a job — `okb enrich` is always an explicit decision.
The Mac and local web apps keep per-brain maintenance schedules in private
application data. An open app server claims at most one overdue occurrence
per brain and runs the same maintenance under the bundle's jobs lock. A
schedule binds to a writable folder and its named mount when present. RSS
approval binds to the configured feeds and limit. Scheduled embedding binds
to the configured provider, model, and endpoint, with a cap of 100 public
notes and an existing vector store. Job receipts contain timing and outcomes.
External schedulers can still invoke `okb jobs` for a one-time pass.

---

## Reference materials convention (`docs/context/`)

The user adds extra context — links to repos, PDFs, markdown — over time. How
the agent handles it:
- Material is dropped into `docs/context/` (files) and/or registered as links.
- `docs/context/REFERENCES.md` is the registry. Suggested row format:

  | id | source (path or URL) | type | informs | status | notes |
  |----|----------------------|------|---------|--------|-------|
  | R1 | docs/context/foo.pdf | pdf | retrieval | applied | one-line takeaway |

  Status flow: `unread` → `read` → `applied` (or `needs-fetch` if a URL can't be
  retrieved in-agent yet, so the user can paste the content).
- On startup the agent reads `REFERENCES.md`; before working in an area it reads
  any material that `informs` that area; when new material appears it adds a row,
  reads it, and records the takeaway (and updates this file if design changes).

---

## Decisions Log

Append-only record of decisions and resolved questions (newest first). Keep the
sections above as current truth; this log says *why/when*.

- 2026-12-04 — **Phase 5 finish: accessibility, dead-code removal, incremental Work streaming, and final interface budgets.** Completed keyboard, 375 px, light/dark theme, and reduced-motion passes across all 31 screens. Added `Tab`/`Shift+Tab` focus traps for narrow mobile drawers and full-screen right-pane sheets, arrow/Home/End menu navigation across brain/more/Work popovers, and a shared `okbShell.browseFolders` helper across Setup and Work. Extracted shared coding helpers into `src/gui/coding-preview.js` and stripped 125 KB of unreachable owner-only code from `src/gui/coding.js` (now team-workspace-only), removed dead Ask helpers from `app.js`, paused Settings polling loops when `document.hidden`, and eliminated all CSS gradients, decorative shadows, extra surface levels (`--code-bg: var(--plane)`), and raw `px` font sizes. Switched `src/gui/work.js` to keyed incremental thread diffing (`threadItemKey`), `content-visibility: auto` on activity rows, and a fingerprinted composer bar so live typing stays intact (`0 ms` max long task) during a 500-step faux stream and 500-step scripted scrolling stays at `18 ms` max frame (`0` long tasks) while keeping open `@` file autocomplete intact across background refreshes. Fixed PR #37 findings (Ask abort on navigation/brain switch, route-arg + brain binding on right panes, `RssPullResult[]` rendering, composer edit preservation during streaming), Note right-pane `sources:` (`R.sourceNoteCandidates` / `R.sourcesList`), `#coding/standalone` self-contained mount, Ask clipboard fallback, 50-row conversation export pagination, 375 px tag select overflow, and `packaging/macos/Okbrain.swift` smoke selectors. Added Work usability tasks (`W1`–`W4`) to `docs/USABILITY.md` using existing `okbrain-usability/1` labels and event kinds. Final measured budgets against compiled `bin/okb`: Home startup scripts `283,050 B` (`<= 400 KB`), own JS `718,478 B` (`<= 740,562 B`), own CSS `85,865 B` (`<= 86,202 B`), Home fonts `48,256 B` (`Inter-Latin.woff2`), Home TTI `66 ms` (`4x` CPU `224 ms`), route change `10 ms` median (`14 ms` max), `0` `setInterval`, `0` idle requests/long tasks, `0` overflows/unnamed/<24 px targets/gradients/shadows/page errors/5xx/external requests, max `1` primary button, and Work 1-project render `18 ms` / `340` DOM nodes.
- 2026-12-04 — **Phase 4 Knowledge interface, on-demand Knowledge views, and offline first-save auto-index.** Knowledge Home drops the manual "Enable search and review" step and static Health/tiles sections in favor of an empty-brain Note starter or filled Review/Inbox cards, Recently changed, conditional Health (shown only when a problem exists), and one shared **Ask | Note** composer (with a model menu that switches into connected ChatGPT plan models). On the first writable GUI save (`ctx.surface === "gui"`), `ensureOrUpdateIndex` builds the full local keyword/graph index offline via `buildIndex` with zero provider calls so Search, Review, Graph, and Note backlinks work immediately while CLI writes retain their non-creating contract. Non-Home Knowledge routes (**Library** with `/` search, **List | Graph | Focused map** switch, and **Type / Source / Privacy / Changed / Tag** filters; **Note** reader + **Links and provenance** right pane; **Ask** / **Ask with ChatGPT** + **Citations** right pane; unified **Add** + **Sources**) load on demand via `src/gui/knowledge-views.js`, keeping Home startup scripts at 337.6 KB (down from 362 KB, well under the 400 KB budget) and Home TTI at 74 ms median. All 20 hash routes, 10 Settings sections, and `data-via` / `data-rank` usability hooks stay intact.
- 2026-12-04 — **Phase 3 Work interface, lazy More views, owner saved-key fallback, and unified SSE.** The local Work route (`#coding`) now mounts `src/gui/work.js` + `src/gui/work.css` on demand instead of parsing the 312 KB legacy bundle up front, cutting one-project Work render time from 98 ms to 24 ms, DOM nodes from 856 to 338, and visible primary buttons from 3 to 1. Secondary Work panels (**Manual context**, **Presets**, **Profiles**, **Code map**, **Learned state**, **Routing**, **Evaluation**, **GitHub**, **Team access**, **Retention**, **Deployment**, **Audit events**, **Project settings**, **Alternative reviews**) and Quick sessions (`#coding/standalone`) load lazily via `work-more` into the shell's right pane with a `← More` back action, while `coding-team.html` continues loading `coding.js` with zero agent controls or assets. Agent GitHub PR publishing reuses `github-branch.ts` / `github.ts` approvals in the host process (per-project tokens first, then the owner's saved fine-grained token; tokens never reach the agent or shell). Work run, code-map import, retrieval-benchmark evaluation, and standalone progress all moved off `setTimeout` polling onto fetch-based SSE streams using `x-okb-token` / Bearer headers.
- 2026-12-04 — **Shared shell, non-blocking route transitions, eager `marked.js`, and owner-only `#setup`.** Phase 2 replaces the separate 52 px workspace rail with one collapsible sidebar containing the **Knowledge | Work** switch, five primary Knowledge items, a **More** popover, and Settings/Theme controls at the bottom, plus a popover combobox palette (`Cmd/Ctrl+K`) and a resizable right pane for shortcuts (`Cmd/Ctrl+/`). Route switches dropped `document.startViewTransition` in favor of a 150 ms non-blocking CSS fade (cut from 453 ms median to 15 ms median with zero swallowed input). On-demand loading defers Cytoscape, Work, Sources, Accounts, MCP/Advanced Settings, Focused Map, Computation, and Setup; `marked.js` stays eager because measured Home startup scripts are 354 KB (well under the 400 KB budget) and eager Markdown avoids loading flicker on notes and Ask. Replacing chrome Unicode symbols with `src/gui/icons.js` eliminated the 76.6 KB `RecursiveSans-VF.woff2` fallback download on Home. `GET /api/setup` sets `shouldOpen` only when setup is `in_progress` or no brain directory exists, so unfinished setups resume across restarts while explicit `okb serve --bundle` invocations still open Home directly.
- 2026-12-04 — **The agent core runs from the CLI first, and approvals wait
  inside the tool hook.** Phase 1 builds the agent with no interface. A
  pending approval is a record in the session's transcript, and the
  `beforeTool` hook waits for its answer. Closing the harness while it waits
  ends that attempt without a write, so the CLI exits with status 3 and the
  next process runs the hook again, finds the answer, and continues. An
  approval matches one exact command string. **Always allow** saves it for the
  project, and a saved command runs without asking under Ask before commands
  and Allow approved commands. Allow approved commands also runs the tests,
  type checks, and lint checks the map import recorded. Consent belongs to
  the checkout and is asked again when the provider, model, or folders
  change or the policy gets looser; a stricter policy applies at once. Open
  sessions read the project's consent at every tool call, so a change of
  folders or policy reaches running sessions too, and a session whose
  provider and model the consent no longer covers has its tool calls
  refused. A session records the request ID that started it, so a retried
  start returns that session instead of copying the project again.
  Publishing commands are refused under every policy, and Automatic is
  refused until the container worker is connected. Agent runs use Pi's own
  compaction instead of the 32K budget of previewed requests, because the
  agent reads files as it goes. The local app gets owner-only routes under
  `/api/coding/agent/` and a server-sent event stream that starts each
  connection from a fresh snapshot, with no heartbeat on the local
  connection. Tests swap Pi's OpenAI provider for a scripted one through a
  Bun preload, so the shipped binary has no provider switch.
- 2026-12-04 — **New brains default to `~/okbrain`, and GitHub setup uses a
  fine-grained token.** The maintainer chose `~/okbrain` because it is
  visible, the same on every platform, and outside the folders that cloud
  services sync, where syncing the open SQLite index can damage it. Setup
  saves it as `defaultBundle`, and existing brains stay where they are. There
  is no GitHub OAuth App or GitHub App client ID yet, so setup asks for one
  fine-grained token per user, stored in per-user application data. **Sign in
  with GitHub** can replace that step once a GitHub App client ID with device
  flow exists. [The interface plan](docs/plans/2026-12-04-interface.md#1-maintainer-answers)
  compares the options.
- 2026-12-04 — **Work runs Pi's agent loop in an isolated copy, and review
  is the main safeguard.** Pi Durable 1.0.0 ships the coding tools, an
  execution environment per tool call, tool hooks, subagents, and live views.
  Work installed none of them, so the model could only look up lines inside
  source the operator had previewed. The agent now reads the project itself.
  The user consents once per project to the provider, model, readable
  directories, and command policy. Each session runs on its own branch in a
  Git worktree under per-user application data, and every file path is
  canonicalised and kept inside the permitted directories and outside
  `excludedPath`. Imports still never run the commands they record. The agent
  may run commands under the project policy, which asks before each command
  by default and runs them automatically only in the Docker worker. The shell
  gets no provider keys or GitHub tokens, and the agent never pushes. The
  human review boundary is unchanged and now carries the weight: nothing
  reaches the user's checkout or GitHub until they review the diff and
  choose Apply or Publish. Team tokens, MCP, and the editor extension keep
  the previewed flow as Manual context. Coding sessions stay separate from
  personal bundles, credentials stay in per-user application data, the
  repository map still only decides where to look, and learned state still
  changes only on accepted reviews. The audit, wireframes, and budget
  baselines are in [the interface plan](docs/plans/2026-12-04-interface.md).
- 2026-11-27 — **Knowledge and Work share the Figma workspace shell.**
  The maintainer’s design export informs both live workspaces. Knowledge
  keeps portable notes and source controls. Work puts durable task activity
  and approved source together. Existing deep links and operation boundaries
  carry forward. Static exports keep their independent offline viewer.
- 2026-11-26 — **Large repositories are read through an imported map with a
  fixed-budget readout.** The scoped preview reads at most 256 files per
  request, so a monorepo had to be scoped by hand. The repository map adapts
  Memorilla's persistent store and fixed set of query-conditioned slots to
  text for hosted models: the store is built once, and each request reads it
  into role and directory slots that share one token budget. The slots emit
  real source from the current worktree, never a summary, because the paper
  reports that latent memory loses fine detail and that its union with
  retrieval answers more than either alone. Longer input lowers model
  accuracy even with perfect retrieval, so the budget is fixed and never
  padded. Sources are in [the reference registry](docs/context/REFERENCES.md).
- 2026-11-26 — **The import is deterministic and needs no model or parser
  dependency.** Declarations come from line patterns per language, and
  vectors from a hashed term sketch with corpus term statistics. An import is
  offline, reproducible across the three CI platforms, and gives a preview ID
  that a later run can reproduce. The cost is weak recall for a task that
  shares no words with its answer. Reviews repair that case by attaching task
  vocabulary to declarations, which the benchmark measures.
- 2026-11-26 — **The harness delivers facts, and measures everything else.**
  Test links and check commands are sent as facts with the file and line that
  declares them, and the import never runs a command. Published results show
  procedural instructions can raise regressions, that agents rarely use
  memory tools on their own, and that most skills add nothing. A draft skill
  or lesson is therefore sent on a fixed draw for about half of the requests
  it applies to and is kept or retired on review outcomes, not on its own
  claims.
- 2026-11-26 — **Learned state is small, separate, and gated.** Reviews
  update bounded numeric parameters, per-declaration vocabulary, slot
  budgets, and counters in `learning.sqlite`, apart from the derived index
  and free of source, prompt, and answer text. No model writes memory. A
  parameter update is kept only if a replay of earlier accepted requests
  ranks no worse, vocabulary needs a second accepted request, and one session
  can be forgotten. The design follows work on incremental context updates,
  validation-gated changes, and lessons that carry chance.
- 2026-11-26 — **Orchestration is planned by the harness and approved as one
  plan.** Multi-agent variants degrade sequential tasks and multiply tokens
  in published measurements, so a plan uses one worker unless the task's
  evidence falls in separate areas and one selection cannot hold it. Workers
  are separate Pi Durable conversations that see only their own source and
  exchange nothing. One coordinator combines written reports, and the harness
  reports overlapping and out-of-scope changes. Planning is local and
  deterministic, so the plan, its source, and its models are previewed,
  bound to one ID, saved at admission, and replayed on recovery.
- 2026-11-26 — **Models are chosen before generation, beside a fixed
  baseline.** A routing policy lists a role's models, and the router picks at
  planning time on price and learned acceptance. The other models are tried
  only when a provider fails. Published benchmarks show routers often fail to
  beat the best single model, so every choice records the fixed first model
  next to it and learning is one setting. OpenRouter is a Pi provider like
  the others. Its data preferences fail closed, and a project routes only
  within the provider it holds a key for.
- 2026-11-26 — **Each project keeps its own map, and a later import applies
  as a whole.** Two projects on one checkout can permit different
  directories, and one project's reviews must not steer another's
  selections, so the map, bundle, and learned state live under the project
  directory. A first import commits as it goes and resumes after an
  interruption. Once a map is published, an import commits in one transaction
  with its new vector generation, so a reader sees the previous map or the
  new one. An interrupted import that had already replaced a changed file's
  units otherwise left that file invisible to selection until the next
  import finished.
- 2026-11-23 — **v0.1.0 waits for the usability sessions.** The maintainer chose
  to tag `v0.1.0` only after both the signed release workflow and the opt-in,
  local-only usability sessions have landed and a signed dry run has passed.
- 2026-11-23 — **v0.1.0 carries release-integrity signatures, not publisher
  signatures.** The maintainer chose to sign before tagging. The release
  workflow signs `SHA256SUMS.txt` with a dedicated release GPG key (a detached,
  armored `SHA256SUMS.txt.asc`) and adds GitHub build provenance attestations
  for every release asset. The key and its passphrase live in a protected
  `release` GitHub environment that needs maintainer approval. macOS Developer
  ID signing with notarization and Windows Authenticode stay deferred beyond
  v0.1.0. The local packagers keep supporting them, the Mac apps stay ad hoc
  signed, and the CLI archives carry no publisher signature. Tag `v0.1.0` only
  after a signed dry run of the release workflow passes.
- 2026-11-23 — **GitHub Releases is the only v0.1.0 distribution channel.** The
  Homebrew tap, Scoop bucket, VS Code Marketplace, and Open VSX remain
  candidates for 1.0. Each release keeps attaching the VSIX for
  **Install from VSIX** in VS Code and Cursor.
- 2026-11-23 — **Live provider evaluation and intended-host verification are
  deferred and do not block v0.1.0.** Both stay blocked until an approved
  provider account and an independent reviewer, and access to the intended
  host, are available. The offline 36-trial rehearsal and the Linux Docker
  drills remain the published evidence.
- 2026-11-23 — **Usability sessions use opt-in, local-only measurement.** The
  product plan's time to first saved item and re-finding success are recorded
  only while a person starts a session for a brain from Settings or the CLI.
  Event kinds, timings, counts, and result ranks go to per-user application
  data. Note content, IDs, titles, paths, tags, and query text are never
  recorded. MCP callers never generate events. A facilitator exports a JSON
  summary on request, and a written protocol in `docs/USABILITY.md` defines the
  tasks.
- 2026-11-23 — **What a usability session counts.** The recorder keeps an
  explicit map from op names to event kinds. A `save` is a capture, a new or
  edited note, a clip, a confirmed import, a saved answer draft, a claim, or
  an RSS pull that added notes, so the first-save measure cannot miss a
  person's first item. Previews and unchanged saves are left out. `review`
  is the act of marking a note reviewed or snoozed, and `browse` is a note
  listing with details, because Home loads the review queue and plain ID
  lists on its own and would bury a participant's actions. A failed attempt
  becomes an `error` event that names the activity and the `OpError` code.
  Browser uploads, the answer draft, the Ask stream, and plan answers run
  outside `runOp`, so they report through `observeActivity` and
  `runOpStream`. The session controls take the local app header, origin, and
  JSON like the other owner actions. Stopping a session ends an open task as
  abandoned, so every marked task has a result. The re-find measures cover
  every marked task, and the protocol marks only the tasks that end as found
  or not found.
- 2026-11-23 — **Concept types stay free-form.** okbrain enforces no type
  vocabulary. The starter templates suggest lowercase types (`note`, `source`,
  `project`, `decision`, `guide`), and readers keep tolerating any value,
  including upstream Title Case. This resolves the open question about a
  default type set.
- 2026-11-22 — **Patch approval compares file modes the way Git does.** Check
  the owner-executable bit and refuse set-ID and sticky bits, for tracked and
  new files alike. Requiring exactly `0644` or `0755` refused every tracked
  file in a checkout made under a umask other than `022`.
- 2026-11-22 — **Build the source manifest once, on the server.** Previews
  return it so the Mac app, web app, team workspace, and editor copy the same
  JSON without hashing or filtering in each client. A repository manifest is
  the CLI's `manifest` unchanged, including the directories and query that
  its ID binds. Run reports continue to leave the query out.
- 2026-11-22 — **Graph JSON export reuses `graph_data` and the browser's save
  flow.** A separate `export_graph` op gives exports a public default while
  the live graph view keeps showing private notes. Saving through a download
  needs no server-side destination, and the Mac app answers local blob
  downloads with `NSSavePanel` through `WKDownloadDelegate`. Private notes
  follow the rule the HTML and Markdown exports and Git sync already use: a
  `db_only/` folder or a readable `db_only: true` flag.
- 2026-11-22 — **Preview scoped coding context before admission.** Keep the
  Git scan bounded and reveal its selected source and limits before sending
  a request. Persist the selected text for durable recovery. Use Pi's native
  compaction with a local recap and read its persisted usage ledger. Personal
  onboarding starts with capture or offline source import before AI setup.
- 2026-11-22 — **Two product workflows.** Preserve the open bundle and OKF
  compatibility for personal knowledge. Add explicit ChatGPT plan usage,
  local conversation imports, and more efficient mapping. Use Pi Durable
  for supervised coding with a separate, local operational store.
- 2026-09-26 — **The GUI and the viewer wear the okbrain design system
  (R5).** Dark-first ink on a ground replaces the blue accent; three faces
  say whose words are on screen (Literata for the bundle, Recursive for
  okbrain); motion only where something changed. Kept vanilla: the system's
  own stylesheet and `window.Okb` helpers drop into the no-build GUI, so a
  component framework (HeroUI v3 would need React 19 + Tailwind 4 and a
  build step) was not adopted — it would break the 3.2 "no build" decision
  for no gain. The four fonts (366 KB) ride inside the binary rather than a
  CDN (offline invariant); `viz.html` omits them to stay the size of its
  libraries. The graph palette's slot order now follows the system's tokens
  (blue, orange, aqua first: distinct for every colour-vision type), so a
  type may change colour once.

- 2026-09-03 — **OKF v0.2 adopted end to end; v0.1 keys are superseded,
  not duplicated.** The spec moved to its own repository
  (`GoogleCloudPlatform/open-knowledge-format`; the `knowledge-catalog`
  copy is a frozen snapshot with the same SPEC.md) and its v0.2 makes
  provenance/trust/lifecycle first-class. okbrain maps its existing
  semantics onto the spec instead of adding parallel keys: `timestamp` →
  `generated.at` (with the change's actor as `generated.by`), the
  Resurface `last_reviewed` stamp → a human `verified` event, clip/RSS/
  enrich `# Citations` lists → `sources` entries with credibility signals,
  and `status`/`stale_after` become writer inputs, doctor checks, index
  columns, review signals, and GUI badges. A content write drops a legacy
  `timestamp` rather than carrying both (two "last changed" values would
  drift); metadata-only writes leave legacy keys alone because no actor can
  honestly be invented for them — that is `okb upgrade`'s job, with a stated
  `--by`. Readers stay permissive with explicit fallbacks (§13.1), so v0.1
  bundles keep working untouched.
- 2026-09-03 — **Reviewing is verifying.** `okb review done` records a
  `verified` event by the caller's actor rather than a private
  `last_reviewed` key: the spec's trust tier *human-reviewed* is exactly
  what a human looking at a concept again means, and it makes okbrain's
  review data legible to every other OKF consumer. One event per actor is
  kept (latest wins) so a daily habit does not grow an unbounded list; the
  cooldown uses the latest *human* verification so a nightly process
  confirming content never silences the human queue.
- 2026-09-03 — **Every write has an actor; tools and agents are never
  humans.** `OpContext.actor()` is resolved per surface: the configured
  `actor` (`okb init --actor`, default `human:<os user>`) for CLI/GUI,
  `okb/<version>` for content the tool itself extracts (clips, feeds,
  imports without their own provenance), `okb-enrich/<model>` for the
  enrichment agent, and `<client>/<version>` from the MCP handshake. The
  writer validates the actor convention. Getting this wrong would poison
  trust tiers (an agent's write reading as human-reviewed), so it is
  enforced in the writer, not left to callers.
- 2026-09-03 — **Provenance is graph.** `sources[].resource` entries that
  name concepts become `cites` edges in the index (§5.1 says the derivation
  edge "already exists in the bundle graph"), and path-valued fields resolve
  with a root-relative fallback because the spec's own examples write
  `policies/x.md` from `metrics/y.md`. Body links keep priority in the
  dedupe. The static viewer and `graph_data` share the same edge builder,
  so all three graph surfaces agree.
- 2026-09-03 — **The enrichment agent must cite in frontmatter, and the
  tool enforces it.** `write_concept` merges `sources` (never shrinks — the
  reference agent's augmentation guard, minus its BigQuery specifics),
  refuses a minted reference with zero sources, and stamps the agent actor.
  Prompts are advice; tools are law, as with the fetch guardrails.
- 2026-09-03 — **GUI refresh: same three static files, now a full product
  surface.** Views were added for the gaps a real user hits (Home, Browse,
  a Concept reader, delete, jobs, upgrade, the v0.2 fields in the editor)
  and the `localOnly` ops got dedicated GUI affordances (brain switcher
  over `x-okb-brain`, status footer, bookmarklet, MCP snippet) rather than
  being exposed as ops. The framework-free decision stands: three files
  embedded in the binary keep `bun build --compile` the entire build.
  Rendered markdown goes through one shared `render.js` (GUI + static
  viewer) on top of the 2026-07-30 `safe-markdown.js` renderer, so the
  v0.2 footnote attribution and link routing never add a second HTML path
  around the sanitizer. A registry-derived test replaced the hand-maintained
  op list that had let `jobs` ship without a GUI home.
- 2026-09-03 — **`okb rm` exists.** Deleting a concept was the one everyday
  action the product had no path for except editing the filesystem; the op
  deletes the file, prunes emptied directories, regenerates indexes, logs a
  `**Deletion**`, and drops the caches. No confirm flag on the CLI (`rm`
  semantics are understood and git keeps history); the GUI confirms.
- 2026-09-03 — **The upstream sample is the conformance fixture.** The
  Stage-0 acceptance item "round-trip an OKF sample bundle" was blocked on a
  user-supplied sample; the reference project's `acme_retail` bundle (v0.2
  throughout, agent-style indexes, a `log.md` with frontmatter, non-md
  artifacts) is vendored under Apache-2.0 and driven read-only through
  doctor/index/graph/search/stats/export. `bundles/example` stays the tiny
  writer-authored bundle.
- 2026-09-03 — **Production packaging: pinned Bun, offline local package.**
  CI and releases pin Bun 1.3.14 (B6 was a `latest` drift), and
  `bun run package` builds the host's archive with the vec0 already in
  `node_modules` — no registry fetch — so the "fully offline local package"
  is a one-command build, not only a release-runner artifact.
- 2026-07-30 — **The viewers render markdown, not HTML: raw HTML in a concept
  body is escaped to source text.** Concept bodies are untrusted input — `okb
  clip` takes arbitrary web pages, `okb rss` arbitrary feeds, `okb import`
  arbitrary files, and a git-synced bundle carries whatever a collaborator's
  device wrote. Markdown permits inline HTML by spec and marked has shipped no
  sanitizer since v5, so `marked.parse(body) → innerHTML` executed that HTML in
  both viewers: in `viz.html` (which holds every body in `G`, and is meant to be
  committed and shared) and in the GUI, whose page also holds the serve token
  and so grants every write/admin op. Rejected pulling in DOMPurify — a
  sanitizer is a large dependency in the compiled binary, and *allowing* HTML
  was never a feature we wanted. Instead `core/viz/safe-markdown.js` (shared by
  both surfaces, loaded after marked) overrides the `html` renderer to escape,
  and `link`/`image` to drop any scheme outside http/https/mailto/ftp —
  scheme-less hrefs (relative links, the viewer's `#concept:` anchors) still
  work, and escaping `&` is what stops an entity-encoded `javascript:` from
  being reassembled by the browser. Markdown rendering is otherwise unchanged.
  Consequence: a body that deliberately embeds HTML now displays that HTML as
  text. That is the correct default for a bundle whose contents arrive from the
  open web; if a trusted-HTML mode is ever wanted it must be opt-in per bundle.

- 2026-07-30 — **Address guards classify expanded IPv6, never the literal.**
  `isPrivateIp` matched IPv6 with regexes over the un-expanded string, which
  only ever catches one spelling: `::ffff:127.0.0.1` was refused while
  `::ffff:7f00:1`, `0:0:0:0:0:0:0:1` and `::127.0.0.1` sailed through to the
  same destinations. Every check now runs on the eight expanded 16-bit groups,
  IPv4-mapped/compatible addresses are classified by their embedded v4 address,
  and anything that fails to parse is refused rather than assumed public.

- 2026-07-22 — **The GUI is a full surface over the ops contract, not a
  curated subset.** Stage 3.2 shipped the GUI with the everyday views, but
  a dozen non-`localOnly` ops (`search`, `graph_path`, `orphans`, `stats`,
  `capture`, `import`, `export_viz`, `rebuild`, `clip`, `rss`, `take`,
  `resolve`, `calibrate`) had no GUI home and were reachable only from the
  CLI/MCP — a drift the ops-contract invariant (2) exists to prevent. Wired
  them all in with three new views (Search, Add, Claims, Stats) plus two
  maintenance buttons, so every capability the local API exposes now has a
  GUI affordance. A regression test asserts each op literal is present in
  the served `app.js` (and `ask` via its SSE endpoint), so a new
  network-facing op can't be added without a GUI wiring or a deliberate
  choice to leave it out. `new_concept` is the one intentional omission:
  the Editor already creates via `write_concept` with an explicit id, so a
  second create path would be redundant chrome. Forms that need typed
  inputs (claim confidence/date) use plain inputs rather than the generic
  `field()` helper, whose ids are `ed`-prefixed for the Editor/Settings
  forms.
- 2026-07-22 — **Writer no-op detection compares bytes, not fields.** The
  guard reserializes the candidate concept with the *existing* timestamp and
  compares to the on-disk bytes; only an exact match is a no-op. Comparing
  bytes rather than a field-by-field semantic diff is deliberately
  conservative: it can only ever *skip* a write that would have produced an
  identical file (minus the timestamp bump), so it never risks dropping a real
  change, and it correctly treats a canonicalization (CRLF→LF, adding a missing
  timestamp, reordering keys) as the real write it is. The alternative — a
  semantic equality check — would have to re-encode the notion of "conformant
  bytes" a second time and could disagree with the serializer. The no-op path
  also skips `index.md`/`log.md` regeneration: an unchanged concept's index row
  is already correct, and a spurious `**Update**` log line for a byte-identical
  file is exactly the git churn this removes.
- 2026-07-22 — **`okb stats` is code, not a skill, and needs an index.** A
  brain-wide snapshot (counts, orphans, freshness) is a deterministic
  aggregate, so by the thin-harness rule it is a read op (`core/stats.ts`
  pure `computeStats` over engine rows/edges/`tagCounts()`), not agent
  judgment. It reads through the engine like `search`/`graph`/`orphans`, so it
  fails loudly on a never-indexed bundle (B3) rather than silently creating an
  empty index. Freshness takes an injected `now` and a `staleDays` window so
  the aggregation is testable and the "stale" line is meaningful without a
  magic constant buried in a query.
- 2026-07-20 — **Packaging (5.1): vec0 ships beside the binary, never
  embedded in it.** SQLite loads extensions with dlopen, which cannot read
  the virtual files Bun compiles into an executable — an embedded vec0
  would need extraction to a real path on every start, trading a visible
  file for hidden temp-dir state. So the contract is "okb and vec0 sit in
  the same directory": the lookup is `$OKB_SQLITE_VEC` → executable's dir →
  npm package (dev), `bun run build` copies the pair, and every release
  archive, the Homebrew formula (libexec + symlink), and the Scoop manifest
  preserve it. Releases cross-compile all five bun targets from one Linux
  runner (`scripts/package-release.ts`, verified end-to-end) with the
  matching sqlite-vec platform tarball pulled from the npm registry at the
  repo's pinned version. Signing/notarization stays a documented hook, not
  a workflow step, until certificates exist — a release process that lies
  about signing is worse than one that says "unsigned".
- 2026-07-20 — **Multi-brain (5.2): read-only is a third ops-layer gate,
  not a trust level.** A readonly mount is a *policy* on a trusted caller —
  reusing `trusted=false` would have conflated it with the MCP boundary and
  produced misleading errors, so `OpContext.readonly` is its own fail-closed
  check in `checkOpCall` (write/admin refused before any handler) and every
  adapter threads it: the CLI at resolution, the local API into each
  per-request context, MCP even under `--trusted`. Brain paths must be
  absolute (after `~` expansion) because a config file resolving relative
  paths against whatever cwd happens to be would silently target the wrong
  directory; `okb brains` is `localOnly` because mount paths are host
  topology no network surface needs. Per-brain provider/profile settings
  are Backlog until wanted.
- 2026-07-20 — **Calibration (5.3): claims are a concept type, outcomes are
  words, resolution settles once.** "Takes vs facts" needs no new storage:
  `type: claim` + extension keys (`confidence`, `resolve_by`, `outcome`,
  `resolved`) keep claims ordinary OKF concepts that search/graph/review
  already handle. Outcomes are `correct|incorrect|void` — storing `true`
  would round-trip as a YAML boolean and force every consumer to handle
  both shapes (CLI still accepts true/false as aliases). `okb resolve`
  refuses a second judgment (re-judging = hand-editing frontmatter,
  deliberate friction against score-polishing), and a resolution is a
  content change (timestamp + log). Scoring is a bundle scan, not an engine
  query: claim keys aren't indexed columns, scans are laptop-cheap, and
  `okb calibrate` stays index-free like clip. Brier + per-decade buckets
  because both are deterministic, explainable, and need zero AI.
- 2026-07-20 — **Postgres engine and desktop wrapper deferred (5.4).** The
  North Star says most-well-tested, and the 3-OS CI matrix has no Postgres
  service — an engine that ships without CI-green tests on every platform
  would violate the bar it exists to meet; SQLite has no observed scale
  problem to justify the infrastructure. The engine interface remains the
  seam (rebuild-parity test lands with the engine when it earns its way
  in). Tauri/Electron likewise: `okb serve` already gives a cross-platform
  GUI, and a wrapper would be the repo's heaviest dependency for window
  chrome. Both stay on the roadmap as `[!]` with this rationale.
- 2026-07-19 — **Jobs (4.5): the OS schedules, okb runs once under a lock,
  and no job spends AI implicitly.** A daemon would violate the lightweight
  core for zero gain — every platform already ships a scheduler, so
  `okb jobs` is a single idempotent pass (cron/launchd/Task Scheduler owns
  the cadence) guarded by an exclusively-created `.okb/jobs.lock`; stale
  locks (dead pid / unreadable / >24 h) are reclaimed exactly once so a
  crash can't wedge the nightly run, while a live lock always wins. The
  roadmap's "enrich stale" job was dropped from the list on the
  no-silent-spend rule (rerank/garnish precedent): embed only backfills a
  store the user explicitly created, rss/index/doctor/review are zero-AI,
  and enrichment stays a deliberate `okb enrich`. Job failures are data
  (captured per job, run continues, exit 1 at the end) — a broken feed must
  not cancel doctor.
- 2026-07-19 — **Link suggestion (4.4): always through review, never
  auto-insert.** Resolves the open question: a suggested link that writes
  itself would put derived guesses into canonical markdown, so `link_suggest`
  is a read op (deterministic scoring with stated reasons — title mention
  with word boundaries strongest, per-word FTS similarity because
  engine.search is AND-semantics, shared tags) and `link_accept` is the only
  writer: it appends a normalized `[Title](/id.md)` under `# Related` via
  the conformance writer, so accepts are content changes (timestamp + log,
  correctly). Already-connected concepts in either direction are never
  suggested — the queue self-cleans as you accept. The GUI keeps the same
  split: Review/Inbox buttons accept (write ops), while the Editor's button
  only inserts into the textarea — nothing becomes real until Save. The
  enrich agent gets the same engine via a `link_suggest` action rather than
  a separate implementation.
- 2026-07-19 — **Typed edges (4.3): sentence beats heading, unknown headings
  don't inherit, and the DB is the cache.** Classification must be
  deterministic (it reruns on every index build), so it's a fixed phrase
  vocabulary, not a model call: the clause ending at the link is the most
  local signal and wins; otherwise the nearest preceding heading — and an
  *unknown* nearest heading yields untyped rather than letting an earlier
  `# Citations` bleed across sections. Rels live in the edges table (schema
  v3, nullable `rel`), never in markdown — OKF stays untyped on disk. No
  separate cache table: rels recompute with the content-hash-skipped index
  build and the per-write refresh, exactly as cheap as link extraction.
  The relational arm is always on (no profile knob): detection over the
  same vocabulary makes it a strict no-op for non-relational queries, and
  it returns in+out neighbors (grammar-blind) because the arm's job is
  recall — RRF fusion does the ranking. Consumers that ignore rel
  (path/orphans/review scorer) now type against `LinkEdge`.
- 2026-07-19 — **Web pass (4.2): guardrails live in the tools; the frontier
  rule replaces URL trust.** The crawler's chat protocol is one JSON action
  per turn over the existing plain-text gateway (no SDK tool-calling — the
  gateway stays three dialects of plain fetch). Prompts are advice; the
  tools are law: fetch_url refuses anything not in the frontier map (seeds
  at depth 0, links discovered on fetched pages at parent+1), so a
  hallucinated URL never costs a packet, and depth/host/path/page caps are
  re-checked on every call with the SSRF guard underneath. New concept ids
  are confined to references/ by write_concept (existing concepts may be
  enriched in place) — the same enrich/mint/skip triad OKF's pass used.
  Failures the model can fix (guard refusal, missing scaffold field, 404)
  return as error observations; only provider/system errors abort. The
  sketched read_existing_doc/embed_doc tools were dropped: one raw read
  suffices, and the standard write-reindex hook already refreshes vectors.
- 2026-07-19 — **RSS ingest (4.1) stores the feed's own content and shares
  clip's dedupe.** A feed pull does not fetch item pages: the entry's
  content/summary is the body (converted to markdown), and getting the full
  article is clip's or the enrich pass's job — pulls stay cheap, cron-safe,
  and zero-AI. Dedupe reuses clip's normalized-resource rule on both sides,
  so `okb rss` and `okb clip` can never create duplicates of the same page
  and re-pulls are idempotent. Configured multi-feed pulls capture per-feed
  errors in the result instead of throwing (a dead feed must not block the
  nightly pull); an explicitly given single URL still fails loudly. Feed
  parsing uses linkedom's XML DOMParser (already a dep) over direct-child
  lookups — querySelector would cross item boundaries.
- 2026-07-17 — **MCP (3.3): read-only by default, write is an explicit local
  opt-in, admin never.** The MCP surface is the trust boundary made
  concrete: a default connection gets read tools only, and the gate is
  triple-layered (hidden from `tools/list` + refused by name on call +
  `runOp`'s own fail-closed scope check), so no single bug re-opens it.
  Write access is `--trusted` — a flag the user passes when wiring their own
  agent, never negotiated by the client. Admin ops (index/rebuild/embed/
  init) are excluded outright: an agent that can wipe the derived index or
  rewrite provider config is a footgun with no agent-shaped use case; and
  localOnly ops (serve/bookmarklet/mcp) can't start servers from a server.
  Tool schemas are generated from the registry's param specs, keeping the
  contract single-sourced. HTTP mode is stateless (fresh server+transport
  per request — no session table to manage or leak) on 127.0.0.1 with the
  same Host check as the local API; no token, because the default surface
  is read-only and write requires the local `--trusted` decision. The MCP
  TS SDK is Stage 3's one new dependency (pure JS, compiles into the
  binary — verified end-to-end through the compiled binary).
- 2026-07-17 — **GUI (3.2): vanilla JS, zero build step; editor is a form,
  not an IDE.** A framework + bundler would add the project's heaviest dev
  dependency for six views of forms and lists — instead the GUI is three
  static files served by api.ts and embedded into the binary with Bun text
  imports (exactly how the viz vendor libs already ship), so `bun build
  --compile` remains the entire build. All data access goes through
  `/api/op/*`; the app holds no logic the ops don't provide. The graph view
  gets its data from a new `graph_data` read op (the viz exporter's
  `buildVizGraph` behind the contract) rather than a bespoke endpoint, so
  the same JSON is available to the CLI (`okb graph-data --json`) and MCP.
  This resolves the "GUI editor scope" open question: a scaffold-field +
  textarea editor that saves through the conformance writer — the bundle is
  plain markdown and Obsidian/VS Code stay first-class editors, so okbrain
  competes on conformance (every save normalized + indexed), not on editing
  chrome. Settings persist through `init` (which gained
  `--retrieval-profile`) instead of a new config op. Verified end-to-end in
  Chromium: every view driven, zero page errors, zero external requests.
- 2026-07-17 — **Local API (3.1): one token gates everything; the
  bookmarklet navigates instead of fetching.** The per-install serve token
  is required on every `/api` and `/clip` request, not just clip: CORS only
  protects response *reads*, so an untokened POST from a hostile page would
  still execute a write op. Defense layers: 127.0.0.1 bind → Host-header
  check (DNS rebinding lets a remote origin become "same-origin" with
  localhost; matching the server's own host:port kills it) → token
  (constant-time compare) → CORS reflection only for the server's own
  localhost origins. `GET /` stays tokenless — it's the GUI bootstrap; local
  processes can read the token file anyway and remote pages can't read the
  response. The bookmarklet is a top-level GET navigation (`window.open`)
  rather than a `fetch`, because HTTPS→http://127.0.0.1 fetches trip
  mixed-content/PNA rules in real browsers; the token in the URL is
  accepted for a localhost-only, per-install secret. Streaming ask is a
  generic `Operation.stream(ctx, params, emit)` hook on the registry —
  adapters stay generated, nothing bypasses the ops layer — emitting phased
  events (`context`/`answer`/`done`); token-level streaming waits for
  gateway SSE support (Backlog). `serve`/`bookmarklet` are `localOnly` ops:
  in the registry (the CLI stays 100% generated) but invisible to network
  adapters — a server must not be able to start servers. operations.ts ⇄
  api.ts is a deliberate lazy ESM cycle (the `serve` op needs the server,
  the server needs the registry); neither dereferences the other at module
  top level.
- 2026-07-17 — **AI extras are opt-in per call, profile-gated, fail-soft
  (F-B.8).** Review garnish and clip autoTag never run implicitly: garnish
  needs `--garnish` on each invocation, autoTag needs the `--auto-tag` flag
  or an explicit `clip.autoTag: true` in config — the same no-silent-spend
  rule as rerank. Both consult the retrieval profile's new `extras` switch
  (false in `lean`, whose whole point is keeping a local model comfortable),
  and both are one chat call that can only *decorate* the deterministic
  result: garnish lines are keyed to known queue ids (invented ids dropped),
  suggested tags are normalized to kebab-case with the reserved `inbox` tag
  filtered, and any AI failure warns and yields the un-garnished queue /
  untagged clip. autoTag runs only for newly created clips (a dedupe append
  never re-tags) and feeds the model the bundle's existing tag vocabulary
  (`Engine.listTags()`) so tagging converges instead of fragmenting.
- 2026-07-17 — **Hybrid retrieval ships fail-soft and spend-safe (2.3).**
  Query vectors must live in the documents' space, so the vector arm embeds
  queries under the store's recorded (provider, model) cache key — not the
  currently configured embedder — and any vector-arm failure degrades to
  keyword-only with a warning: search must never break because an optional
  arm can't run. Rerank runs only when a provider is explicitly configured
  (config `ai.rerankProvider` / `$OKB_RERANK_PROVIDER`), never via key
  detection — a merely-exported `VOYAGE_API_KEY` must not make every search
  spend credits. `okb ask` never presents an unverified source: citations
  are post-checked against the packed context ids, and an empty retrieval
  pool returns a stock "nothing found" without calling the model (asking
  with nothing to cite invites fabrication). Multi-query expansion is
  `max`-only; a chat failure there just narrows recall instead of erroring.
- 2026-07-13 — **Vectors live in their own DB file, keyed by
  (provider, model, dim) (2.2).** Two forcing facts: a vec0 virtual table
  can't even be `DROP`ped without the extension loaded, so putting it in
  `index.db` would break `okb rebuild` on any machine where sqlite-vec can't
  load (notably stock macOS); and embeddings cost real money/time, so the
  rebuild escape hatch must not discard them. Hence `.okb/vectors.db` behind
  a small `VectorStore` interface (Postgres later implements both it and
  `Engine`). Skip logic hashes title+description+body — not the raw file —
  so Resurface's metadata-only stamps don't trigger paid re-embeds. The
  embed-on-write hook only refreshes under a matching cache key and never
  resets it (resets are `okb embed`'s job, visibly reported); hook failures
  warn and never fail the write. A vector-store schema change auto-discards
  (it's a cache of a cache; the next `okb embed` reports the full re-embed),
  unlike `index.db` which refuses and demands a rebuild — the difference is
  that a stale keyword index silently truncates *reads*, while an empty
  vector store just means re-embedding. macOS CI installs Homebrew sqlite;
  `custom-sqlite.ts` must run before *any* Database opens, so both engine
  and vector store call it first.
- 2026-07-11 — **Gateway (2.1): three dialects, per-capability slots, no
  SDKs.** All providers speak one of three HTTP dialects (openai-compatible /
  anthropic / gemini), so recipes are data rows, not classes, and the binary
  gains zero SDK weight. Resolution runs per capability with the rule that a
  provider only wins a slot it can serve — configuring anthropic for chat
  must not break embeddings (they fall through to detection → local). API
  keys are env-only, never persisted, and the missing-key error names the
  var. Rerank ships with a single recipe (Voyage); local/chat-based rerank is
  a 2.3 concern. `okb init` is deliberately non-interactive (flags +
  detection persisted explicitly) — the CLI has no prompt infrastructure and
  scripted setup should behave identically to manual setup. It also persists
  `defaultBundle`, completing the Stage-0 promise ("cwd until okb init");
  test hermeticity comes from a bun-test preload pinning the config dir and
  stripping provider keys, so a developer's real config/keys can't sway CI
  or local runs. Zero-weighted review signals now also drop their reason
  string — a config-disabled signal disappears from the UX entirely.
- 2026-07-11 — **Clip extraction trio verified on Bun — no swaps (F-A.2).**
  linkedom (parse), @mozilla/readability (article isolation), turndown
  (HTML→md, `remove(["script","style","noscript"])`) all run clean on Bun;
  all pure JS, so they compile into the single binary. Readability's content
  HTML is re-parsed once to absolutize `a[href]`/`img[src]` against the page
  URL (serialize via `document.toString()` — linkedom's `document.body` is
  unreliable for wrapped fragments). When Readability returns null (thin
  pages), the whole `<body>` is converted and the description falls back to
  "Clipped from <host>". The fetch guard exposes `allowPrivate` (default
  off, never set by the CLI) so tests can exercise mechanics against a
  127.0.0.1 stub and a future config could permit intranet wikis.
- 2026-07-11 — **Engine schema migrations are rebuilds (v2 for Resurface).**
  The DB is a disposable cache, so v1→v2 doesn't get ALTER-TABLE migrations
  (backfilling new columns would defeat the content-hash skip and reproduce
  the truncation risk). Instead: a version mismatch flips the engine into a
  refuse state where every data method throws "run `okb rebuild`", and
  `wipe()` — the first thing rebuild calls — drops and recreates the current
  schema unconditionally. Rebuild therefore works against any old index file,
  and nothing can half-answer from a stale shape. Review-queue positions
  (`review done 3`) resolve against the unlimited ranking, so numbering from
  any `--limit` listing stays valid; two-word CLI commands (`review done`)
  are a generic adapter feature over `cliName`, keeping the ops contract
  surface-neutral.
- 2026-07-11 — **Feature interlude order + scope guard (decided).** After
  Stage 1: Resurface (F-B) then Clip (F-A), then Stage 2.1. Both features ship
  CLI-first and must run with zero AI providers configured; their GUI pieces
  fold into 3.2, the clip bookmarklet + token endpoint into 3.1 (an endpoint
  without the local API would be dead code), cron into 4.5, AI garnish/autoTag
  into Stage 2. No Stage 3/4 work starts early.
- 2026-07-11 — **Resurface state split: reviewed → bundle, snooze → DB.**
  "I reviewed this" is user knowledge, so `review done` stamps a
  `last_reviewed` frontmatter key (okbrain extension; OKF-safe since consumers
  tolerate + preserve unknown keys) and survives `okb rebuild`. A snooze is a
  scheduling preference, so it lives only in the engine's `review_state` table
  and dies on rebuild — documented, acceptable. The stamp goes through the
  conformance writer in a new **metadata-only mode** that skips the `timestamp`
  refresh and the `log.md` entry: `timestamp` means *content* change, and a
  daily review of 5 items must not churn the log (resolves the framework's
  open question: frontmatter key only). This is the single exception to the
  1.1 "timestamp always refreshed" rule, available only to internal callers —
  the `write` op's surface is unchanged. Queue determinism: score desc → older
  `timestamp` → id; anniversary is computed on `timestamp` because creation
  dates aren't tracked in frontmatter.
- 2026-07-11 — **Clip conventions.** Type is lowercase `reference` (the
  codebase's type convention — capture writes `note`), landing at
  `references/<slug>` per the `<type>s/` scheme. Inbox = the `inbox` tag, not
  a new frontmatter key: read-state is user knowledge and must survive
  rebuild, and a tag is already OKF-optional vocabulary. Dedupe compares
  *normalized* canonical URLs on both sides (stored `resource` values may be
  hand-written), so the engine exposes id+resource pairs and normalization
  stays in TS; without an index clip falls back to a bundle scan — clip never
  requires an index. Slug collisions between different URLs get numeric
  suffixes (capture's pattern). `fetch-guard.ts` is extracted before Stage 4
  on purpose: one SSRF/size/timeout guard, two callers (clip now, crawler
  later); redirects are re-checked per hop; the DNS-rebinding TOCTOU residual
  is accepted for v1 and revisited with the crawler.
- 2026-07-11 — **Sync (1.5): bundle repos are self-contained; seed files are
  append-only.** `okb sync` manages the bundle as its own repo and refuses a
  bundle nested inside another repository (a nested `git init` would leave the
  outer repo seeing a broken gitlink). Initial branch is `main` via
  `symbolic-ref` (portable below git 2.28). Seeding means "ensure these lines
  exist", so user entries in `.gitignore`/`.gitattributes` survive every sync.
  `* text=auto eol=lf` is seeded because a Windows `autocrlf` checkout that
  rewrites LF would churn every diff and silently invalidate Stage-2 embedding
  content-hashes. Git spawns by argv with `GIT_TERMINAL_PROMPT=0`; push/pull
  are CI-tested against a local bare remote, so no network is ever needed.
- 2026-07-11 — **db_only privacy is enforced by the generators, not only by
  gitignore (1.5).** Ignoring `db_only/` alone still leaked private titles and
  descriptions into the *committed* root `log.md` and parent `index.md`.
  Writes under a `db_only/` directory now skip the root log entry, and parent
  indexes omit the directory row; the directory's own (never-committed)
  `index.md` still lists its concepts. A root concept literally named
  `db_only.md` stays public (`inDbOnlyDir` checks directory segments only),
  matching git's `db_only/` pattern semantics.
- 2026-07-11 — **Engine access can't implicitly create an index (B3).**
  `OpContext.engine()` takes `createIfMissing`, passed only by
  `index`/`rebuild`. Any other engine-backed op on a never-indexed bundle now
  fails with "run `okb index` first" instead of opening an empty DB that
  `hasIndex()` would forever after treat as real — the same silent-truncation
  failure mode the 1.4 write-refresh decision guards against.
- 2026-07-08 — **Write-aware graph (1.4): store dangling edges, resolve at
  query time.** The alternative — only storing resolved edges — makes
  incremental updates wrong: concept A links to not-yet-written X; writing X
  can't recover the A→X edge without rescanning every body. Storing all
  extracted edges and joining `nodes` in every edge query keeps
  `updateIndexFor` a strict single-concept operation (upsert node + replace
  its out-edges) while backlinks to new concepts appear by themselves.
  `IndexStats.edges` and `listEdges()` keep reporting *resolved* edges, so
  nothing user-visible counts phantoms. Write ops refresh an *existing* index
  only — never create one, since a one-concept index would silently truncate
  search until the next `okb index`. Paths/orphans are pure BFS over the
  resolved edge list (`core/graph/queries.ts`) rather than SQL CTEs: engine-
  agnostic for the Postgres drop-in, and BFS needs parent tracking anyway.
- 2026-07-08 — **Authoring conventions (1.3).** `okb new` derives ids as
  `<type>s/<slug>` (naive plural, `--id` escape hatch) rather than asking for a
  directory; `okb capture` always lands in `inbox/` (triage later, by design);
  `okb import` dedupes by id with first-wins + `--overwrite`, and the writer
  gained an `extra` input so imports can round-trip unknown frontmatter keys.
  Stdin support is a generic `stdinFallback` flag on param specs, kept in the
  CLI adapter so the ops contract stays surface-neutral.
- 2026-07-08 — **Canonical OKF reference corrected.** The OKF links previously
  in the repo (openknowledge.foundation, a deepset-ai repo) were hallucinated;
  the real source is `github.com/GoogleCloudPlatform/knowledge-catalog/tree/main/okf`
  (registered as R1 in `docs/context/REFERENCES.md`). Its SPEC.md confirms the
  existing design: only `type` required, recommended keys as we emit them,
  bundle-absolute links recommended, reserved `index.md`/`log.md` without
  frontmatter, permissive readers. No design change needed.
- 2026-07-07 — **index.md/log.md generation is deterministic, with a preserved
  human head.** No AI in the generators: an `index.md`'s H1 + pre-`##` intro
  is the user's (preserved verbatim and reused as the directory's description
  in its parent's listing); everything from the first `##` down is owned and
  regenerated by okbrain. A missing intro gets a placeholder rather than an
  AI synthesis (revisit post-Stage 2 if wanted). An `index.md` with
  unparseable frontmatter is rebuilt, not refused — unlike concepts, its
  structure is derived. Parent `## Directories` lists only subdirs that have
  an `index.md`, so generated links always resolve; log dates are UTC to
  match `timestamp`.
- 2026-07-05 — **Viewer theming: dark default, CSS-variable token bridge,
  per-mode validated palettes.** The static viewer defaults to dark with a
  persisted light toggle. All chrome colors are defined once as CSS custom
  properties per theme; Cytoscape styles use function values that read the
  vars via `getComputedStyle`, so a theme switch is set-attribute +
  `cy.style().update()` — no duplicated color tables in JS. Node colors come
  from two 8-slot categorical palettes (one per surface, fixed CVD-safe order,
  validated for contrast/CVD separation); types beyond 8 share a muted
  overflow gray rather than cycling hues.
- 2026-07-05 — **Writer semantics (`core/okf/write.ts`).** `timestamp` is
  ISO-8601 UTC at second precision and is always refreshed on write (no
  caller override). Canonical frontmatter key order: type, title,
  description, timestamp, resource?, tags?, then unknown keys verbatim in
  original order. Create requires type/title/description (the full scaffold —
  conformant-on-write is strict even though reads stay permissive); updates
  may set any subset. Reserved ids (`index`, `*/log`) are refused — those
  files belong to the generators (1.2). A concept whose existing frontmatter
  won't parse is never overwritten. Link normalization preserves `#anchors`
  and `"title"` suffixes and `<...>`-wraps destinations containing
  spaces/parens. `tags: []` clears tags; index/log regeneration and
  incremental DB update land with 1.2/1.4.
- 2026-07-05 — **Viz export: vendored libs, fixed output path, `#concept:`
  rewiring.** Cytoscape/marked are vendored files (their npm `exports` maps
  don't expose the browser builds to import), inlined so `viz.html` makes zero
  network requests. `export_viz` stays scope `read` per the surfaces table by
  taking no parameters and always writing `<bundle>/viz.html`. Link rewiring
  happens in the exported graph JSON (never on disk), turning resolvable
  internal links into URI-encoded `#concept:` anchors so in-body navigation
  survives markdown parsing even for ids with spaces.
- 2026-07-03 — **Doctor severities: error = violation, warning = tolerated.**
  `okb doctor` maps the permissive-consumer mandate onto two levels: only what
  the OKF read contract actually requires (parseable YAML, non-empty `type`,
  index/log structure) is an error; everything a consumer must tolerate (broken
  links, missing recommended keys, missing `index.md`) is a warning. Ops can
  now map a successful-but-unhealthy result to a CLI exit status via an
  optional `exitCode(result)` on the registry entry — doctor exits 1 on errors
  so it works as a CI gate; warnings alone exit 0.
- 2026-07-02 — **The op registry carries CLI presentation (`cliName` +
  `render`).** Keeping the human rendering beside each op declaration lets the
  CLI stay 100% generated (zero per-command code, so surfaces can't drift);
  `--json` bypasses `render`, and non-CLI adapters ignore it.
- 2026-07-02 — **`OpContext.engine()` is lazy and adapter-owned.** Ops that only
  read the bundle (`read`, `list`) never open — or create — `.okb/index.db`;
  the adapter opens on first use and owns close. Keeps bundle-only commands
  side-effect-free on foreign bundles.
- 2026-07-02 — **Derived index lives at `<bundle>/.okb/index.db`.** Dot-dirs are
  invisible to the bundle walker, so the DB can't be mistaken for content;
  keeping it in the bundle needs no cross-bundle keying in the data dir and dies
  with the bundle. `okb sync` (Stage 1.5) must gitignore `.okb/`.
- 2026-07-02 — **Search ranking: BM25 with column weights title 10 / tags 5 /
  body 1**, user query terms individually quoted (FTS5 syntax can't error or
  inject). Unweighted BM25 let a tiny tags-only doc outrank a real title match.
- 2026-07-02 — **Index build is tolerant where doctor is strict.** A concept
  with unparseable frontmatter is indexed with empty metadata and its raw text
  as body (warn-logged) instead of failing the build — the index must never be
  the thing that hides a note; conformance complaints belong to `okb doctor`.
- 2026-06-28 — **Frontmatter serialization uses the `yaml` package, not
  `Bun.YAML`.** `Bun.YAML.parse` is fine and used for reads, but
  `Bun.YAML.stringify` emits flow style (`{type: note,…}`), which is unfit for a
  human-editable, git-diffable store. `core/okf/document.ts` uses `yaml` for both
  parse and serialize (block style, `lineWidth: 0` to avoid folding long
  values). One small pure-JS dep; correctness of the canonical format wins.
- 2026-06-28 — **Default bundle path = cwd until `okb init`.** `resolveBundlePath`
  is explicit-arg → `$OKB_BUNDLE` → cwd. Convention: run `okb` inside your brain.
  Stage 1's `okb init` will persist a default into config.
- 2026-06-28 — **AI posture: API-first default, easy switch to local.** `okb
  init` defaults to a hosted API provider when a key is present; switching to a
  local model (Ollama/llama.cpp/LM Studio) is one setting. Offline stays a
  supported, tested config. Resolves the open question previously listed below.
- 2026-06-28 — **Language fixed: TypeScript on Bun.** Best fit for single-binary
  CLI + web GUI + MCP in one language; mirrors gbrain; OKF viewer is already JS.
- 2026-06-28 — **OKF required-keys reconciliation.** Write `type/title/
  description/timestamp`; consume requiring only `type`. Satisfies spec +
  reference implementation; stays a permissive consumer.
- 2026-06-28 — **Default engine: SQLite + sqlite-vec + FTS5.** Lightweight
  embedded analog of gbrain's PGLite; Postgres/pgvector is the documented
  upgrade behind the engine interface.

### Open questions (decide as they come up; record the answer here)
- None open. The concept type vocabulary question was resolved on 2026-11-23:
  types stay free-form, with lowercase starter suggestions.

### Format decisions

- Bundle owners can choose grouped H2 indexes with bundle-absolute links or
  reference-style H1 indexes with relative links. Both preserve the written
  title and introduction.
- Attested Computations (§10) display every runtime contract. The built-in
  CSV runtime supports approved local execution and independent receipt
  recomputation. The process verification records evidence for those specific
  inputs and that result. Other runtimes and the Acme fixture remain readable.
