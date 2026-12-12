# Coding sessions

Choose **Work** in the desktop or local web app. Coding projects and
transcripts stay separate from personal knowledge bundles. Coding uses
provider API keys and their billing accounts.

| Goal | Start here | What the model can see |
|---|---|---|
| Have Pi investigate, edit and run checks | [Agent](#work-in-the-app) · [CLI](#give-the-coding-agent-a-task) | Messages, tool results and files read in an isolated Git worktree |
| Review specific evidence before sending | [Manual context](#manual-context) · [CLI](#start-a-request-in-the-cli) | Your task, approved source and active session history |
| Find evidence across a monorepo | [Atlas](#work-in-a-large-repository) · [Orchestration](#split-a-task-across-packages) | Selected excerpts and map facts, scoped by work order when split |
| Review with colleagues | [Team access](#give-a-team-member-access) · [Editor](../integrations/vscode/README.md) | Previewed requests only |

See also [recovery](#resume-or-follow-up), [GitHub](#review-a-project-on-github),
[evaluation](#measure-repository-previews-on-vite) and [deployment](#runtime-and-storage).

## Work in the app

1. Add an existing Git checkout with **Choose a folder** or use **New project → From GitHub**.
   Review the provider, model and folders. The owner can use a key saved in
   **Settings → AI providers** or the provider's environment variable.
   **More → Project settings** lets you override it with a project key.
2. Describe a task. Type `@` to reference a tracked file. Pick **Ask** for
   read-only answers, **Plan** to approve steps before editing, or **Agent**
   for edits and checks. Review the consent dialog before starting.
3. Watch the thread in **Normal** or **Detailed** view. Review commands
   inline. During generation, press Enter to steer, Alt+Enter to queue a
   follow-up, or Esc to stop. Start a new session to switch models.
4. Open **Changes** (Cmd/Ctrl+Shift+D) and review the diff. Comment on lines
   and send the comments together, or discard unwanted changes in the copy.
   **Checks** identifies who ran each check. **Commands** shows the log and
   **Context** shows files read, map facts and session details.
5. **Apply to my checkout** previews a local change and leaves it uncommitted.
   **Create pull request** separately previews a remote commit and PR.
   Review and approve the action you want. Publishing supports added and
   modified files only. Handle renames and deletions in your own Git workflow.

A session starts on a new `okb/` branch from the current commit. The repository
needs at least one commit. Uncommitted changes stay out of the copy. The
provider and model, folders and command policy are approved per project.
Changing the provider, model or folders, or loosening the policy, requires
fresh consent. A stricter policy applies immediately. Tools stop if the
project's current consent no longer covers the session model.

### Start from GitHub

Save a fine-grained GitHub token in **Settings → Connections** or **Setup**
to browse repositories and branches. For private checkouts grant **Contents**
read access to the selected repository. You can also enter a public GitHub.com
HTTPS URL. Confirm the repository and branch before preparing the checkout.

The host needs Git. okbrain keeps the shallow checkout in private application
data. Reopening the same repository and branch preserves local edits. Register
a local checkout for symlinks, submodules or branches beyond 10,000 regular
files, 16 MiB per file or 256 MiB total.

## Give the coding agent a task

Set the [provider key](#start-a-request-in-the-cli), then try a task.

```sh
okb code agent --workspace ./my-project --provider openai --model gpt-5-mini --stream \
  'Fix the flaky date test and run it'
```

Review the requested access and repeat with `--consent` to confirm.
Use `--folders src,docs` to narrow the default whole repository. Choose
`--mode ask`, `--mode plan` or `--mode agent` (default). For a repeatable
start, supply `--request-id`. Retrying that ID returns the original session.
A different task needs a new ID.

| Command policy | Behavior |
|---|---|
| `ask` (default) | Ask before commands unless you saved that exact command |
| `approved` | Also allow test, typecheck and lint commands recorded by the map |
| `automatic` | Requires a configured [Docker worker](#run-isolated-workers-on-linux) on the agent host |

A waiting command or plan exits with status 3. Use the printed session and
approval IDs. Choose `allow-once`, `allow-always` to save the exact command,
or `deny` with an optional `--note`. Approve a plan with `--plan` in place of
the approval ID and decision, or send a revision request.

```sh
okb code agent approve --workspace ./my-project --session fix-the-flaky-date-test-3fa2 \
  --approval 9c1e0b7a2d4f6e81 --decision allow-once
```

File tools resolve paths inside permitted folders and reject escapes,
Git metadata, credentials, dependencies and other excluded paths. Commands
run with a private home and temporary directory, limited environment and no
provider keys, GitHub tokens or Git credential helper. The command policy
rejects push and publish operations. **Read commands carefully.** A local
command runs with your OS access and can execute project code the agent edited.

Use `okb code agent status --workspace ./my-project` to list sessions. Add
`--session <name>` to `code agent` to resume, or include a new message to
follow up. Use `--steer` to guide a running task. The `diff`, `stop` and
`delete` subcommands take the same workspace and session. Deleting requires
`--confirm-destructive` and removes the transcript, copy and branch.

Pending approvals survive restarts. Reads can replay. Interrupted writes,
edits and commands surface as interrupted, so inspect their effects before
proceeding. Use `--json` for a session summary. Other exit codes are 0 for
completion, 1 for failure or stop, and 2 for usage errors.

## Manual context

Open **Work → More → Manual context** or type `/manual`. Choose tracked
excerpts, explicit files, a code map, a package review or an orchestrated
plan. Enter the task and search terms. Check **Scope and budget** and choose
**Preview context**. Review each excerpt, map line, fact, deferred excerpt
and proposed work order before approving and sending. If the source or options
change, preview again. Normal requests also carry active conversation history.

The preview uses the current working tree, including local edits. Tracked
selection skips symlinks, binary files, common generated and credential
paths and `db_only/`. Check for sensitive text in ordinary source files too.

Where available, **Copy source manifest** copies the preview ID, relative paths,
ranges or sizes and SHA-256 digests. Repository and package manifests include
queries. Map and orchestration manifests omit the query. Source text stays
out of the manifest. **View saved request source** in the team or editor
inspector reads the admitted bytes even after the checkout changes.

An approved lookup can retrieve up to 24 consecutive lines from one saved
file or excerpt in this request. It can trigger another provider call. The
lookup receipt shows returned ranges and refused or incomplete calls.

### Reuse a request preset

Owners can save a shared prompt and query under **More → Presets**. Load
one in **Manual context**, the team workspace or the editor, check the scope
and preview current source. Removing a preset leaves previous requests intact.

### Open a standalone session

**Quick sessions** (`#coding/standalone`) opens the local workspace used by
`okb code run` without registering a project. Use **Repository map settings**
to import, refresh, record a lesson or manage learned state. **Run history**
shows the selected task, source, response and usage. To remove a transcript,
finish or cancel active work and confirm its name in **Delete standalone
session**. Use **Retry deletion** after interruption.

## Start a request in the CLI

Choose a provider and exact model ID from the installed Pi catalog.

| `--provider` | Environment variable | Example `--model` |
|---|---|---|
| `openai` | `OPENAI_API_KEY` | `gpt-5-mini` |
| `anthropic` | `ANTHROPIC_API_KEY` | `claude-sonnet-4-6` |
| `google` | `GEMINI_API_KEY` | `gemini-3.5-flash-lite` |
| [`openrouter`](#use-openrouter) | `OPENROUTER_API_KEY` | `anthropic/claude-sonnet-4.6` |

```sh
okb code run --workspace ./my-project --session app-review --request-id review-1 \
  --provider openai --model gpt-5-mini \
  --prompt 'Review the startup flow and propose a patch for any error handling gaps.' \
  --files src/app.ts,src/example.ts
```

`--files` takes a comma-separated list of workspace-relative UTF-8 text files. Each file must resolve inside the workspace. A request can attach up to 12 files, with a maximum of 32 KiB per file and 64 KiB combined. The prompt can be up to 16 KiB. Review the returned text before applying any suggested changes.

## Scope context in a monorepo

Choose the owning package and the shared packages the task actually needs. Query for a function name, path, or distinctive term. The preview runs locally and needs no model or credentials. This preview scans the directories you name on each request. When the repository is too large to scope by hand, use the [repository map](#work-in-a-large-repository).

```sh
okb code context --workspace ./my-project --projects apps/web,packages/auth \
  --query 'refreshSession auth/session' --context-tokens 2500 --show-content
```

Check the paths, inclusive line ranges, estimated tokens and limits reached.
With `--json`, the default result contains `manifest` and `--show-content`
adds `excerpts`. Submit the context ID with the same selection options.

```sh
okb code run --workspace ./my-project --session auth-review --request-id auth-1 \
  --provider openai --model gpt-5-mini \
  --projects apps/web,packages/auth --query 'refreshSession auth/session' \
  --context-tokens 2500 --context-id '<ID from the preview>' \
  --prompt 'Review refreshSession and cite the relevant paths and lines.'
```

Choose up to eight directories or use `.` for the root. The lexical preview
ranks tracked paths, reads up to 64 KiB each from up to 256 eligible files
and selects up to 12 excerpts. Narrow the search when you hit a limit.
A budget of 1–16,384 estimated tokens (default 4,096) counts one token per
two UTF-8 bytes of serialized excerpts including paths and line numbers.
Instructions, task and history also count toward the full model input.

### Reuse a project profile

A version 1 profile sets primary directories, optional shared imports,
literal file or directory exclusions, optional guidance and the excerpt
budget. The provider receives any guidance alongside the selected source.

```json
{
  "version": 1,
  "name": "Customer web app",
  "projects": ["apps/web"],
  "sharedProjects": ["packages/contracts"],
  "exclude": ["apps/web/fixtures"],
  "guidance": "Cite affected routes and tests.",
  "tokenBudget": 2500
}
```

Pass that JSON as `--profile-json` instead of `--projects` at preview and
submission. The private profile index covers up to 4,096 paths. It ranks
matching paths, symbols and headings, and can add up to six direct JavaScript
or TypeScript imports. Shared directories are reached through imports. Remove
the derived `coding/context-index/` to rebuild on the next preview.

### Review independent packages

Choose **Package review** to name two or three directories yourself. Each
child receives the task and its own approved excerpts with no workspace tools
or parent history. The combined result includes summaries, references and
usage. Cancellation stops outstanding work. Resume uses the saved selections.

## Work in a large repository

Atlas is the local code map. It helps the agent find where to read and lets
Manual context users approve a bounded selection. Import, preview and
planning run locally without model calls.

### Import a repository

```sh
okb code import --workspace ./my-monorepo
okb code map --workspace ./my-monorepo
```

For a registered project, open **More → Code map** and select **Import code
map**, **Update code map** or **Rebuild full map**. Each project has its own
map and learned state. **Quick sessions** and the CLI share a separate map
for the canonical workspace.

- Import reads up to 400,000 eligible files from one million tracked paths
  and analyzes up to 512 KiB and 6,000 lines per file. Narrow a CLI import
  with `--projects` (up to 32 directories). A tracked root marker can signal
  the repository layout without importing its contents.
- `--history-commits` controls change coupling (default 2,000, maximum
  20,000, zero to skip). Commits touching over 40 files are ignored.
- Refresh reuses unchanged files. `--full` rebuilds analysis and term
  statistics. One import can run per map. Interrupted first imports can
  reuse completed work. Later imports leave the previous generation
  available until the replacement is published.
- Atlas indexes packages, declarations, links, tests and hashed vectors.
  It records package scripts, Makefile and justfile targets and simple CI
  commands with their source locations. Import never executes them.
- The project-local Markdown bundle contains package cards and draft skills.
  Keep edits under `## Notes` or change `generated.by` to take over the
  whole card. Find its path with `okb code map` and check it with
  `okb doctor --bundle <path>`. Back up personal edits and learned state
  separately from the rebuildable index.

### Preview what a task would send

```sh
okb code recall --workspace ./my-monorepo \
  --query 'refreshSession rotates the token twice' --context-tokens 2500 --show-content
```

Use `--show-content` to review the source, map, facts and any deferred
excerpts. `--explain` shows candidate scores. `--projects` and `--exclude`
accept up to eight paths each, including exact files. In Manual context,
choose **Code map**. A changed selection needs fresh approval.

Atlas scores units of up to 120 lines using rare words, exact identifiers
and paths, definition and test links, hashed similarity above the noise
threshold, and evidence from similar accepted reviews. Named matches go
first. Up to 16 slots share the remaining budget by role and directory.

A selection includes up to 32 excerpts from 24 files. Of the 4,096 estimated
tokens by default (range 1–16,384), up to 15% pay for map lines and 10% for
facts. Atlas rechecks Git tracking and reads current bytes for excerpts.
Refresh after moving declarations or changing dependencies.

### Send a request from the map

```sh
okb code run --workspace ./my-monorepo --session auth --request-id auth-1 \
  --provider openai --model gpt-5-mini --atlas --context-tokens 2500 \
  --query 'refreshSession rotates the token twice' --context-id '<ID from the preview>' \
  --prompt 'refreshSession rotates the token twice. Find the cause and propose a fix.'
```

Use the same preview ID and selection options. Without `--query`, the prompt
becomes the query. Include `--deferred` on both commands to approve up to 16
additional excerpts. The initial request names their paths and ranges. Pi
can retrieve their saved content on demand.

### Let reviews improve the selection

Use the review controls on a completed map request or record a CLI outcome.

```sh
okb code learn --workspace ./my-monorepo --session auth --request-id auth-1 \
  --provider openai --model gpt-5-mini --outcome accepted --used packages/auth/src/token.ts
```

Accepted outcomes teach retrieval through citations, proposed or applied
changes, and explicit `--used` paths. Similar tasks can recall useful units.
Two accepted examples can associate a term with a declaration. Weight
changes are tested against up to 200 earlier accepted requests. A later
decision on the same request updates the record without recounting trials.

Save a project lesson in **More → Learned state** or use the CLI.

```sh
okb code lesson --workspace ./my-monorepo --anchors packages/auth \
  --text 'Session tokens are rotated on every refresh. Never cache one across requests.'
okb code skills --workspace ./my-monorepo
```

Draft skills and lessons reach roughly half of eligible selections. After
at least four reviews in each group, a 90% probability of better or worse
acceptance establishes or retires the skill. Use `code skills --disable <id>`
to stop delivery or `--enable <id>` to restart the trial. Markdown status
`stable` or `deprecated` overrides the measured state.

```sh
okb code forget --workspace ./my-monorepo --session auth   # what was recorded from one session
okb code forget --workspace ./my-monorepo --rollback       # return to the best parameter snapshot
okb code forget --workspace ./my-monorepo --everything     # all learned state for this repository
```

Finish or cancel imports before resetting. Session deletion removes episodes.
Learned vocabulary and parameter changes can persist. Rollback restores the
best parameters. A full reset clears learned state while preserving Markdown.

### Split a task across packages

For a task that spans several packages, preview a plan. Planning is local and makes no model call.

```sh
okb code plan --workspace ./my-monorepo --provider openai --model gpt-5 \
  --prompt 'Add a currency field to the invoice payload and update every publisher.' --show-content
```

Choose **Orchestrated plan** in Manual context or run the command above.
Review the scope, links between packages, excerpts, map, facts, model,
reasoning, fallbacks and provider preferences for each work order.
`--workers auto` uses one worker unless substantial evidence spans at least
two areas and a single selection runs out of space. Request 2–4 workers
when the evidence supports them. `--context-tokens` applies to each worker.

```sh
okb code run --workspace ./my-monorepo --session invoices --request-id inv-1 \
  --provider openai --model gpt-5 --orchestrate --plan-id '<ID from the plan>' \
  --prompt 'Add a currency field to the invoice payload and update every publisher.'
```

Approval covers all planned calls. Each worker gets a private conversation
with its own approved source and no parent history. One call combines multiple
reports. If it fails, inspect the original reports. Check overlapping or
out-of-scope changes before applying anything.

Work orders and synthesis use IDs derived from the request ID. Recovery
reuses the saved plan and completed orders. Cancelling stops outstanding
orders. Follow-ups omit these separate conversations.

### Choose models by role

Without a routing policy, every call uses the session's model. A policy lists up to four models for each role. The first model is the role's baseline.

```json
{
  "version": 1,
  "roles": {
    "worker": [
      { "provider": "openrouter", "model": "deepseek/deepseek-v3.2" },
      { "provider": "openrouter", "model": "anthropic/claude-sonnet-4.6" }
    ],
    "orchestrator": [{ "provider": "openrouter", "model": "anthropic/claude-sonnet-4.6" }]
  },
  "reviewCost": 0.5,
  "openRouter": { "dataCollection": "deny" }
}
```

Pass the policy with `--routing-json` to `okb code plan` and `okb code run --orchestrate`. In a project, the owner saves it under **More → Routing**. In a **Quick session** (`#coding/standalone`), paste it into **Routing policy (optional JSON)** before previewing the plan.

The router estimates the price of the expected tokens and the risk of
rejection, including review time (`reviewCost` in USD) and a baseline retry.
It uses review outcomes by role and request size. The draw is fixed for a
plan. Set `"learn": false` for the first model. Fallbacks cover provider
failures and empty answers. Re-preview if routing changes before submission.

### Use OpenRouter

Standalone policies may span providers with available keys. Registered
projects stay within their provider. OpenRouter lets a project route across
vendors with one key. The policy's `openRouter` object accepts
`dataCollection`, `zdr`, `order`, `allowFallbacks` and `sort` (price,
throughput or latency). Preview rejects unsupported model preferences.
See [OpenRouter provider selection](https://openrouter.ai/docs/guides/routing/provider-selection.md).

### Measure the repository map

`bun run scripts/benchmark-coding-atlas.ts` generates TypeScript monorepos of increasing size and reports import time, the time and size of one request's selection, and whether the selection holds each task's evidence. `--scales 400,4000,20000` sets the background file counts, `--budget` the token budget, and `--json` prints the full result. It is local and deterministic and calls no model.

The fixture has eleven packages and six tasks with known evidence. It
covers an exact declaration, a cross-package contract, a function shared by
two apps, a natural-language search, a function and its tests, and a request
whose wording shares no terms with the relevant code. The following local
run used macOS arm64 and Bun 1.4.3 with
`--scales 400,4000,20000,100000`. Other verification jobs were active, so
these timings describe this run and are sensitive to system load.

| Files | Units | Full import | Import with nothing changed | Import after 10 edits | On disk |
|---:|---:|---:|---:|---:|---:|
| 435 | 1,239 | 0.33 s | 74.3 ms | 120.1 ms | 2.2 MB |
| 4,035 | 12,039 | 3.54 s | 239.5 ms | 263.8 ms | 18.2 MB |
| 20,035 | 60,039 | 7.97 s | 993.6 ms | 668.3 ms | 89.9 MB |
| 100,035 | 300,039 | 129.17 s | 5.73 s | 7.19 s | 452 MB |

The map stays within the 2,000-token budget at every size. The lexical
preview uses the entire workspace as its scope and scans up to 256 files.

| Files | Map p50 / p95 | Map tokens, mean / max | Map evidence recall | Lexical preview p50 | Lexical evidence recall |
|---:|---:|---:|---:|---:|---:|
| 435 | 35.3 / 46.8 ms | 791 / 1,712 | 83% | 63.4 ms | 100% |
| 4,035 | 36.3 / 47.8 ms | 785 / 1,712 | 83% | 64.5 ms | 42% |
| 20,035 | 43.4 / 52.6 ms | 829 / 1,712 | 83% | 84.4 ms | 42% |
| 100,035 | 178.8 / 297.6 ms | 918 / 1,712 | 83% | 191.1 ms | 17% |

The map finds all the evidence for five of six tasks at every size. The share
of selected files containing task evidence goes from 54.2% at 435 files to
41.4% at 100,035 files. The lexical preview goes from 37.6% to 2.4%. This
measure counts linked files without labeled evidence as other context.

The map initially misses the task whose wording shares no terms with the
answer. After two accepted reviews using the relevant file, a differently
worded third request finds it at every size. The other five tasks retain full
recall. Recording a review takes 14.6 to 125.5 ms in this run.

These measurements cover source selection on a generated fixture. Use
[independent evaluation](#evaluate-provider-runs-with-independent-review)
with **Repository map** as the source to measure reviewed outcomes on your
repository.

### Measure repository previews on Vite

Use **More → Evaluation → Source retrieval benchmark** on a registered clean
checkout of [Vite v7.0.0](https://github.com/vitejs/vite/tree/b85f32275b443bf6b647572a9209f1e078b5b4dd).
To download the pinned revision, choose **Prepare pinned Vite benchmark
checkout** and register the resulting directory with access to
`packages,docs,playground`. The benchmark verifies the commit and evidence,
creates no coding requests and executes no project scripts.

From this repository, run the default package study or narrow the scope.
Add `--workspace /path/to/vite` to reuse a clean checkout.

```sh
bun run scripts/benchmark-coding-vite.ts
bun run scripts/benchmark-coding-vite.ts --narrow --token-budget 12288
```

Six cases cover dynamic imports, scaffolding, legacy builds, HMR, split CSS
and dependency scans. File recall counts expected paths. Evidence recall
requires the labeled text. Explicit files are a reference with advance
knowledge. Indexed profiles can miss documentation and tests in shared
folders without a direct import.

The first baseline run used Linux x64, Bun 1.3.14, an Intel i7-1260P, and eight repetitions per task. Each row summarizes 48 previews with 120 expected evidence targets.

| Settings | Strategy | File recall | Evidence recall | p50 / p95 preview | Mean context |
|---|---|---:|---:|---:|---:|
| Package, 4,096 tokens | Explicit known files | 100% | 100% | 0.65 / 1.58 ms | 31.1 KB |
| Package, 4,096 tokens | Lexical | 66.7% | 33.3% | 242.02 / 277.02 ms | 8.2 KB |
| Package, 4,096 tokens | Indexed | 66.7% | 20.0% | 295.97 / 336.82 ms | 7.8 KB |
| Subsystem, 12,288 tokens | Explicit known files | 100% | 100% | 0.56 / 1.54 ms | 31.1 KB |
| Subsystem, 12,288 tokens | Lexical | 100% | 60.0% | 60.01 / 108.13 ms | 11.5 KB |
| Subsystem, 12,288 tokens | Indexed | 66.7% | 20.0% | 30.43 / 87.92 ms | 8.0 KB |

After a ranking update, indexed evidence recall rose from 24 to 64 of 120
targets in both studies with unchanged file recall.

| Settings | Strategy | Evidence recall | p50 / p95 preview | Mean context |
|---|---|---:|---:|---:|
| Package, 4,096 tokens | Lexical | 33.3% | 249.14 / 300.95 ms | 8.2 KB |
| Package, 4,096 tokens | Updated indexed | 53.3% | 312.92 / 387.94 ms | 8.1 KB |
| Subsystem, 12,288 tokens | Lexical | 60.0% | 55.35 / 109.85 ms | 11.5 KB |
| Subsystem, 12,288 tokens | Updated indexed | 53.3% | 34.18 / 86.69 ms | 8.0 KB |

For a local comparison on a generated 1,024-file repository, run
`bun run scripts/benchmark-coding-context.ts`. Its citation acceptance and
Pi usage are simulated. Copy benchmark JSON to preserve per-case results.

### Evaluate provider runs with independent review

1. Fix the revision, task, provider, model and expected citations, such as
   `src/client.ts:12-18`. Use a fresh session per trial and record cache reuse.
2. In the team request form, enable **Independent evaluation** before
   previewing. Enter the series, task ID and expected citations, then choose
   the source strategy. The provider sees the ordinary approved input.
3. Preview and approve. A different authenticated project member opens
   **Evaluation results → Ready to review**, compares the saved answer to
   the admitted source and verifies each citation. Acceptance requires all
   expected citations. This decision does not authorize a patch.
4. Export the aggregate JSON. Compare preview p50/p95, verified citations,
   approved bytes and provider input, output and cache counters. Tokens per
   acceptance include reviewed rejections and require complete recorded usage
   for the reviewed group. Check failures and unrecorded attempts separately.
   Fixture providers are reported separately. Session deletion removes its
   evaluation records.

### Load a pinned Vite benchmark case

In **Independent evaluation → Pinned Vite benchmark**, select a study, case
and strategy. **Use pinned case** fills a fresh session with the published
task, target citations and recipe. Preview and approve as usual. The server
checks the pinned commit and clean tracked files at preview and send.
**Use evaluation case** on a finished attempt repeats the same rubric with a
fresh session and request ID. Live trials require provider credentials and
an independent reviewer.

## Resume or follow up

Reuse the workspace, session, provider, model, and request ID. Omit the prompt and source-selection flags to resume an admitted request with its saved source snapshot.

```sh
okb code run --workspace ./my-project --session app-review --request-id review-1 \
  --provider openai --model gpt-5-mini
```

A completed request returns the saved response. An interrupted provider
attempt may be billed again. Before admission, retry the original command.
For a follow-up or an unanswered result, supply a fresh ID and prompt. Change
sessions to change workspace, provider or model.

With `--json`, `done` includes `text`, `stopReason` and `usage`. An
`unanswered` result includes `reason` and exits with code 1. A saved
`repositoryContext` identifies the selection. Errors go to stderr.

### Start fresh context

For an idle Quick session or a local project in the editor, select **Start
fresh context**. Confirm the optional handoff (up to 2,048 UTF-8 bytes).
The next request includes the handoff and omits earlier turns. Reset runs
locally and preserves saved requests and review records.

### Compact context locally

Use `/compact` in an agent session or **Compact context locally** for a
Quick session or local project in the editor. Pi keeps recent turns and
recaps older ones locally. Reattach important lines that a recap could miss.
If interrupted, finish compaction before sending another request.

## Inspect context and usage

```sh
okb code status --workspace ./my-project --session auth-review --request-id auth-1 \
  --provider openai --model gpt-5-mini --json
```

This reads the transcript locally. Estimated context describes capacity.
Manual requests allow up to 32,768 estimated input tokens and 8,192 output
tokens, reduced for smaller model windows. Provider usage counts input,
output (including reasoning) and cache tokens. Session totals include main
and child conversations and failed attempts when Pi recorded usage. An
interruption may leave charges unrecorded.

**Copy run report** in the editor or team inspector copies IDs, model,
status, review, context estimates, usage and source references. Task text,
answers and source contents remain in the inspector. Review paths and IDs
before sharing a report.

## Give a team member access

1. Save a project key under **More → Project settings**. **More → Team access → Create token** issues a single-project token valid for seven
   days. Copy it immediately. Revoke it from the same panel.
2. Start the separate team listener on `127.0.0.1`. For remote access, set
   the public HTTPS origin and forward only that origin through a TLS proxy.
   Set the upstream Host header to `127.0.0.1:<team port>`. Keep the local
   operator listener private.
3. Share the team URL (`coding-team.html`) and project token securely.
   Members can approve previewed requests, inspect saved source and results,
   cancel, resume and review. Agent runs, credentials, project settings and
   transcript deletion stay with the owner.

The local owner API can persist a fixed port using `POST /api/coding/team`
with `action: "start"`, `port`, `publicOrigin` and `startOnLaunch: true`.
Use `/api/coding/team/preferences` to enable startup on the current binding,
disable it while leaving the listener running, or retry after freeing a busy
port. Stopping the listener clears startup. The saved port stays reserved
from the operator app.

### Connect from VS Code or Cursor

Install the [editor extension](../integrations/vscode/README.md). A team
connection uses the server's checkout. A local project uses your trusted
workspace. Both support read-only previews and review of retained results.

### Record review feedback

Select a completed run in the team workspace or editor. Choose **Accept
result** or **Request changes** and optionally add a note. The latest 20
decisions appear in review history. Refresh if another reviewer submits
first. Feedback is visible to project reviewers and expires with the
transcript. The audit retains action and actor metadata.

### Record checks on a completed request

Local project routes below are relative to `/api/coding/projects/<id>/`.
Authenticate with the owner app's `X-OKB-Token` and use a writable mount.
Identify a run by `session` and `requestId`.

After running checks yourself, POST the run identity to `record-check`
with `title`, `status` (`passed`, `failed` or `skipped`), optional
`durationMs` and `note`. POST to `inspect` to read recorded checks and
review history. Up to 24 distinct checks fit per request.

### Branch for an alternative review

To fork an accepted ordinary answer in an idle session, POST its identity
to `branches-preview`. Review the model, inherited instructions, messages,
source, tool results and provider continuity records. Confirm by posting
the identity and `previewId` to `branches`. Retry the same approval if
interrupted. Forking is local. Preview the inherited context together with
each new selection before sending.

Use **Compare with original** in the editor to compare exact saved answers.
The parent and alternatives share a transcript lock and retention policy.
Use ordinary project sessions for package reviews, evaluations and context
reset or compaction.

## Apply a reviewed patch locally

For agent sessions, use [Changes](#work-in-the-app). For an accepted Manual
context result, the local owner can POST the run identity to
`patch-proposals`, then POST the identity and selected Git unified `diff`
to `patch-preview`. Review the diff and files before sending the same fields
with `approved: true` and the returned `id` as `previewId` to `patch-apply`.

The patch supports up to eight files and 48 KiB of unified diff. Use portable,
unquoted paths in scope. New regular UTF-8 files remain untracked. Modified
files remain unstaged. Changed bytes or a changed diff require a new preview.
Retry the same approval after interruption. If the checkout matches neither
recorded state, inspect the affected files before proceeding.

## Review a project on GitHub

For an agent session use **Changes → Create pull request**. The agent never
receives your GitHub token. Project tokens take precedence over saved user
tokens. The following steps cover the separate **More → GitHub** workflow
for accepted project requests.

Use **Detect GitHub remotes** and connect the matching GitHub.com repository.
For private repositories use a fine-grained token with **Issues** and
**Pull requests** read access. Refresh activity to inspect issue titles,
descriptions and pull requests. Check any issue text before using it in a
new task. Disconnect removes the local binding and credential.

### Publish an applied patch as a new branch

Save a separate branch token with **Contents** write permission in
**Connection settings**. Workflow files may also need **Workflows** write.
Select the accepted and applied patch in **Prepare GitHub review**. Enter
an existing base branch, unused head name and commit message.

**Preview branch** checks original bytes and modes against the remote base
and verifies the applied files. Review the base commit and full file contents
before confirming **Publish branch**. This creates one commit and a new
remote ref. Re-preview changed files or base. After a lost response,
**Find or recover branch** verifies the intended commit.

### Open a pull request

For existing remote branches, **Prepare comparison** opens GitHub's review
page. To publish directly, save a separate **Pull request publishing token**
with **Pull requests** write permission. Preview the branches, title,
Markdown and draft choice before confirming **Publish to GitHub**. The
Markdown includes a receipt marker for **Find or recover pull request**.
Check for an existing open PR before retrying a different approval.

## Runtime and storage

Keep state on a local filesystem. Linux and macOS use
`$XDG_DATA_HOME/okbrain` (default `~/.local/share/okbrain`). Windows uses
`%LOCALAPPDATA%\okbrain`. Protect these directories and backups as source
code. Transcripts contain tasks, files, tool output and answers.

| Relative path | Contents |
|---|---|
| `coding/session-<name>/` | Standalone SQLite transcript and ownership lock. The lock file survives deletion. |
| `coding/agent/<project>/` | Consent, commands, session transcripts, pending approvals, worktrees, shell home and temporary files |
| `coding/atlas/<id>/` | Workspace index, vectors, editable `knowledge/` and `learning.sqlite` |
| `coding-projects/` | Project catalog, hashed member tokens, saved credentials, audit, transcripts and per-project maps |

The index includes declarations, comment excerpts and distinctive terms.
Learned state contains up to 2,000 reviewed episodes with outcome, hashed
query features, paths, symbols, scores and individual vocabulary terms.
It excludes full prompts, source text and answers. Rebuilding the map
cannot recover deleted lessons or learning.

### Run isolated workers on Linux

Manual project requests normally use a process under the server account.
For Docker, build from the same checkout as the host. The non-root service
account needs access to the local Docker socket at `/var/run/docker.sock`.
Set the image ID in that account's environment.

```sh
docker build --file packaging/coding-worker/Dockerfile --tag okbrain-coding-worker:local .
export OKB_CODING_WORKER_IMAGE=$(docker image inspect --format '{{.Id}}' okbrain-coding-worker:local)
```

The controller verifies the preview and sends approved bytes to the worker.
The container has a read-only root, non-root identity and private session
mount. It receives no Docker socket, checkout or project catalog. An
unavailable image interrupts the request. Set `OKB_CODING_WORKER_NETWORK`
to the deployment bridge (default `bridge`) or `none` for offline testing.
Run the disposable isolation, recovery and restore drill without live keys.

```sh
bun run packaging/coding-worker/smoke.ts "$OKB_CODING_WORKER_IMAGE"
```

### Check a deployment from the app

Use **More → Deployment → Run offline worker check** on a writable mount to
test a disposable, network-disabled container. For provider access, inspect
the project API's `GET deployment-check` response. Verify the model, worker
and credential source. POST `approved: true` and the `providerCheckBinding`
value as `binding` to `provider-check`. This requests model metadata or
OpenRouter key details. Verify generation separately with an approved run.
Test HTTPS access and backup restoration on the intended host.

### Limit transcript retention

**More → Retention** sets days of inactivity. Leave blank to retain until
manual deletion. Checks run on save, startup and hourly, processing up to
24 expired sessions per check. Active or interrupted runs and pending
approved patches protect their transcript.

Expiry removes the session and alternative branches together. Audit records,
original GitHub publication receipts and expired IDs remain. Retrying an
expired ID reports expiration. GitHub branches and PRs remain on GitHub.
Apply retention separately to backups.
