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
2. Describe a task. Templates and `/review` fill an editable draft. Use `@`
   or `Cmd/Ctrl+P` to reference a tracked file. Choose **Ask** for read-only
   answers, **Plan** to approve steps before editing or **Agent** for edits
   and checks. Choose **Send** and review any consent request.
3. Review command requests in the thread. During generation, **Steer**
   (Enter) sends guidance to the active run. **Queue** (Alt+Enter) adds a
   follow-up. Esc stops the run. Switching sessions keeps unsent text with
   each session in this tab's memory. Reloading clears those drafts.
4. Open **Changes** (`Cmd/Ctrl+Shift+D`). Jump to a file, comment on lines
   and send the comments together. **Viewed** tracks your place until the
   diff or session changes. It grants no approval. **Discard** asks before
   changing the isolated copy. **Checks** identifies who ran each check.
   **Commands** shows the log and **Context** shows what the agent read.
5. For a local change, choose **Preview apply**. Check the diff and then
   **Apply to my checkout** to leave the changes uncommitted. To publish,
   choose **Prepare pull request**, check **Preview** and approve **Create
   pull request** separately. Publishing supports additions and modifications.
   Handle renames and deletions in your own Git workflow.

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
HTTPS URL. Select the repository and confirm its branch before preparing
the checkout.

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

After `map_search` identifies locations, the agent can use `read_ranges` to
read up to 16 ranges in one call from the isolated copy. Lines start at 1 and
include both ends. Overlaps merge. Each call rechecks the files and skips
unchanged ranges still visible in the conversation. The response is limited
to 512 lines and 12 KiB. Use `read` for a fresh copy or files over 2 MiB.

Checks return output at completion. Above 4 KiB the agent receives failure
excerpts when available, the output tail and a path to the full local log.
The agent can reopen that log with `read`. Logs may contain sensitive test
data. They live in the session's private temporary folder and are removed
when you delete the session.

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
plan. Enter the task and search terms or list the explicit files in the
form. Check **Scope and budget** and choose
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
when the evidence supports them. The planner reduces the count if the
budget cannot fit source for each order.

**One input budget covers the task.** In an orchestrated request,
`--context-tokens` sets a shared limit of 1–16,384 estimated input tokens.
The default is 4,096. Use the same value for preview and send. A change to
the split or the model settings invalidates the approval.

- Multiple workers reserve a quarter for possible synthesis. With fallback
  models configured for workers, one equal share of the remainder goes to
  retries. Otherwise the planner leaves 10% of the remainder for recovery.
- The workers split the rest. For example, two workers at the default limit
  with no fallback get 1,383 and 1,382 tokens, with 307 for retries and
  1,024 for synthesis. Unused allowances become available after each first
  call. One worker cannot use another's pending reservation.
- Pi estimates each outbound message, including instructions, tool definitions
  and follow-up results. The provider can count tokens differently. Output
  and actual charges appear separately in [usage](#inspect-context-and-usage).

```sh
okb code run --workspace ./my-monorepo --session invoices --request-id inv-1 \
  --provider openai --model gpt-5 --orchestrate --plan-id '<ID from the plan>' \
  --prompt 'Add a currency field to the invoice payload and update every publisher.'
```

Approval covers all planned calls. Each worker gets a private conversation
with its own approved source and no parent history. Independent reports are
joined locally. A cross-package import, a dependency reported under **Needed
from other scopes**, overlapping patches or an out-of-scope change can
trigger the approved synthesis model. It receives up to 6,000 characters
per report to summarize dependencies and flag conflicts. Review the original
reports and reconcile any conflicts yourself.

Each dispatch, including a fallback or a replay after interruption, draws
from the saved balance. If a call would exceed the available amount, it
stops before sending. The receipt shows spent estimates and blocked calls.
Keep the completed reports. To continue with more budget, preview and
approve a new request with a new ID. Retrying the original ID reuses its
saved plan, balance and results. Cancelling stops outstanding orders.
Follow-ups omit the workers' conversations.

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

From the okbrain checkout, run the generated TypeScript monorepo benchmark.
It calls no model by default. The six tasks cover identifiers, cross-package
contracts, ambiguous names, natural language, tests and a paraphrase.
The numbers below use Linux x64, Bun 1.4.3, seven timed Atlas selections
per task and a 2,000-token excerpt budget. Timings depend on system load.

```sh
bun run scripts/benchmark-coding-atlas.ts --scales 400,4000,20000,100000 --budget 2000 --json
```

| Files | Units | Full import | Unchanged | Ten edits | Disk |
|---:|---:|---:|---:|---:|---:|
| 435 | 1,239 | 0.69 s | 117 ms | 141 ms | 2.3 MB |
| 4,035 | 12,039 | 3.57 s | 608 ms | 748 ms | 18.8 MB |
| 20,035 | 60,039 | 27.72 s | 2.07 s | 2.03 s | 93.2 MB |
| 100,035 | 300,039 | 75.20 s | 4.43 s | 5.52 s | 470.9 MB |

| Files | Atlas p50 / p95 | Mean / max tokens | Evidence recall | Lexical p50 | Lexical recall |
|---:|---:|---:|---:|---:|---:|
| 435 | 14.6 / 29.7 ms | 791 / 1,712 | 83% | 59.4 ms | 100% |
| 4,035 | 34.1 / 76.5 ms | 785 / 1,712 | 83% | 91.8 ms | 42% |
| 20,035 | 69.8 / 181.6 ms | 829 / 1,712 | 83% | 229.9 ms | 42% |
| 100,035 | 136.9 / 209.4 ms | 918 / 1,712 | 83% | 168.8 ms | 17% |

Atlas found all evidence for five tasks at every size. The lexical preview
scanned up to 256 files. Atlas initially missed the connection between
“refund” and `reverseSettledCharge`. After two accepted reviews it found the
function for a reworded query and retained the other five matches.

#### Try local embeddings on weak matches

To run the experiment, start a local OpenAI-compatible embeddings server
at `http://127.0.0.1:11434/v1/embeddings`. Supply the model ID it serves.
The script sends generated declaration names, parameters, comment text
and weak queries to that local service. Ordinary app imports and searches
use no embedding service.

```sh
bun run scripts/benchmark-coding-atlas.ts --scales 400,4000 --budget 2000 \
  --semantic-model all-MiniLM-L6-v2 --semantic-port 11434 --json
```

Atlas caches vectors by model ID and content hash. Change the ID when you
change the encoder. If the best ordinary evidence score is below 0.4,
up to four hits with cosine similarity of at least 0.25 compete for the
same excerpt budget. Scope, exclusions and Git tracking still apply.

In a separate paired run, local `all-MiniLM-L6-v2` (quantized AVX2 ONNX,
mean pooling) recovered the sixth task before any reviews. Only the refund
query used the fallback. Both variants peaked at 1,712 tokens.

| Files | Initial vectors | Import with model | Mean tokens, default → local | p95, default → local |
|---:|---:|---:|---:|---:|
| 435 | 1,212 | 8.61 s | 791 → 931 | 27.5 → 44.8 ms |
| 4,035 | 12,012 | 88.23 s | 785 → 927 | 45.9 → 281.8 ms |

Unchanged imports embedded zero units. Ten new declarations required ten
embeddings. The increase in mean tokens and latency keeps this experimental.

### Measure repository previews on Vite

Use **More → Evaluation → Source retrieval benchmark** on a registered clean
checkout of [Vite v7.0.0](https://github.com/vitejs/vite/tree/b85f32275b443bf6b647572a9209f1e078b5b4dd).
Choose **Prepare Vite benchmark checkout** to download it. Register the
directory with access to `packages,docs,playground`. The benchmark checks
the commit and evidence, runs no project scripts and makes no model calls.

From the okbrain checkout, the following commands download the pinned
revision unless you add `--workspace /path/to/vite`. Use `--token-budget`
to override a study's default.

```sh
bun run scripts/benchmark-coding-vite.ts
bun run scripts/benchmark-coding-vite.ts --narrow
```

The six tasks cover dynamic imports, scaffolding, legacy builds, HMR, split
CSS and dependency scans. Eight repetitions per case give 48 previews and
120 evidence targets per row. File recall requires the right path. Evidence
recall requires the labeled text. Explicit files use known evidence paths.
Indexed uses project profiles. Atlas builds a fresh temporary map with no
Git history or project learning. Its size includes map lines and facts.

| Scope and limit | Strategy | File recall | Evidence recall | p50 / p95 | Mean context |
|---|---|---:|---:|---:|---:|
| Package, 4,096 | Known files | 100% | 100% | 0.92 / 7.89 ms | 31.1 kB |
| Package, 4,096 | Lexical | 66.7% | 33.3% | 169.29 / 379.49 ms | 8.2 kB |
| Package, 4,096 | Indexed | 66.7% | 53.3% | 213.95 / 340.12 ms | 8.1 kB |
| Package, 4,096 | Atlas | 73.3% | 60.0% | 60.62 / 164.76 ms | 6.3 kB |
| Subsystem, 12,288 | Known files | 100% | 100% | 0.94 / 4.10 ms | 31.1 kB |
| Subsystem, 12,288 | Lexical | 100% | 60.0% | 48.11 / 85.61 ms | 11.5 kB |
| Subsystem, 12,288 | Indexed | 66.7% | 53.3% | 35.85 / 110.55 ms | 8.0 kB |
| Subsystem, 12,288 | Atlas | 86.7% | 80.0% | 30.14 / 63.42 ms | 12.5 kB |

This run used Linux x64, Bun 1.4.3 and an Intel i7-1260P. Separate Atlas
imports took 2.38 s for 618 files and 1.14 s for 252 files. Both scope and
budget change between studies. Compare strategies within a study. These
figures measure retrieval only.

### Evaluate provider runs with independent review

1. Pick real cross-package fixes. Freeze the revision, task, evidence,
   tests, provider, model and reasoning level. Disable routing changes.
   Compare a baseline with one change at a time. Use a fresh session and
   request ID per attempt. Repeat under cold and warm cache conditions and
   alternate the order to reduce timing bias.
2. In the team request form, enable **Independent evaluation**. Enter a
   series, task ID and expected citations such as `src/client.ts:12-18`.
   Choose a source strategy and approve the preview. Use distinct series
   for different settings. The provider sees the ordinary approved input.
3. [Record checks](#record-checks-on-a-completed-request). A different
   authenticated member opens **Evaluation results → Ready to review**,
   compares the answer to the saved source and verifies each citation.
   Acceptance requires all expected citations. Applying a patch needs
   separate approval.
4. Choose **Copy metrics as JSON**. Compare observed cache reads under
   `byCache.noReads` and `byCache.reused`. A fresh session alone cannot
   guarantee a cache miss. `unknown` keeps unmeasured attempts visible.
   Input, output, cache reads and cache writes have separate token and
   dollar totals. Pi estimates prices from model data. Check invoices
   before drawing conclusions about billed savings.
5. Tokens and dollars per accepted result divide totals across all settled
   attempts, including failures and rejections, by independent acceptances.
   Missing usage or prices make the corresponding totals and ratios
   unavailable. Acceptance rate uses reviewed attempts. Check pass rate
   excludes skipped checks. Reports separate injected providers and cover
   the latest 200 attempts. Export before deletion or truncation.

Adopt a change for cost savings only when both ratios fall without reducing
evidence recall, check pass rate or independent acceptance. Live paired
trials still need an approved provider and an independent reviewer.

### Load a pinned Vite benchmark case

In **Independent evaluation → Pinned Vite benchmark**, select a study, case
and strategy. Choose explicit files, lexical, indexed or Atlas. Import the
project map first for Atlas. **Use pinned case** loads the published task,
citations and settings. The server checks the clean revision at preview
and send. **Use evaluation case** repeats a rubric with a fresh session and
request ID. Use a separate series for custom orchestrated fixes.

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
`unanswered` result includes `reason`, carries `usage` when recorded and
exits with code 1. A saved `repositoryContext` identifies the selection.
Errors go to stderr.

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
Each manual call allows up to 32,768 estimated input tokens and 8,192 output
tokens, reduced for smaller model windows. An orchestrated task also has a
[shared input limit](#split-a-task-across-packages). Provider usage counts input,
output (including reasoning) and cache tokens. Session totals include main
and child conversations and failed attempts when Pi recorded usage. An
interruption may leave charges unrecorded.

**Copy run report** in the editor or team inspector copies IDs, model,
status, review, context estimates, orchestration budget, usage and source
references. Task text, answers and source contents remain in the inspector.
Review paths and IDs before sharing a report.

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

For an agent session use [Changes → Prepare pull request](#work-in-the-app).
The agent never receives your GitHub token. Project tokens take precedence over saved user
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
