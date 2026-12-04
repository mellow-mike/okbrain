# Interface and agent loop plan (2026-12-04)

Phase 0 of the redesign holds the decision record, the audit, the design, and
the baselines. It adds no product code, and phase 1 starts only after the
maintainer signs it off. Line numbers refer to commit `e8c6f80`.

The goal has four parts. Work becomes a coding agent on the Pi Durable tool
loop. Knowledge keeps every feature behind a smaller interface. One setup flow
configures the brain, AI access, GitHub, and a first project. Both workspaces
share one clean, light shell that users of the Codex app or Claude Code
desktop recognise within a minute.

**Contents.** [Answers](#1-maintainer-answers) ·
[Decisions](#2-decision-record) · [Defaults](#3-defaults-for-sign-off) ·
[Audit](#4-audit) · [Glossary](#5-copy-glossary) ·
[Wireframes](#6-wireframes) · [States](#7-states) ·
[Agent core](#8-agent-core-and-safety-model) · [Loading](#9-loading-plan) ·
[Baselines](#10-baselines) · [Phases](#11-phases-and-checks) ·
[Sources](#12-sources)

## 1. Maintainer answers

The maintainer answered both open questions on 2026-12-04.

**New brains go in `~/okbrain`.** Setup offers it on step 1 and saves it as
`defaultBundle`, so the app and the CLI open the same brain. A brain the user
already has stays where it is, and step 1 can open it instead. Today the Mac
app falls back to `~/Library/Application Support/okbrain/Brain`
(`packaging/macos/Okbrain.swift` L66). The CLI uses `--bundle`, then
`$OKB_BUNDLE`, then the `defaultBundle` setting, then the current directory
(`src/core/config.ts` L160–175). Phase 2 moved the Mac app's first-launch
fallback to `~/okbrain`. A brain that already exists in the old folder keeps
opening.

| Option | For | Against |
| --- | --- | --- |
| `~/okbrain` (chosen) | Visible and short, and the same on macOS, Linux, and Windows. It sits outside synced folders, so the derived `.okb/index.db` is not synced while it is open. | Adds a folder to the home directory. |
| `~/Documents/okbrain` | Familiar on macOS and Windows. | iCloud Drive and OneDrive often sync Documents. Syncing the open SQLite index can corrupt it or leave conflict copies. |
| Keep today's paths | No change. | The Mac default is hidden, which works against a bundle that is easy to open in an ordinary editor. The CLI default depends on where it starts. |

**GitHub setup uses a fine-grained token for now.** There is no OAuth App or
GitHub App client ID yet. Step 3 links to
`https://github.com/settings/personal-access-tokens/new` and lists the
permissions to set for the selected repositories: **Contents** read and
write, **Pull requests** read and write, and **Metadata** read, which GitHub
adds itself. **Issues** read is optional and fills the issue list.
**Workflows** read and write is needed only to publish changes under
`.github/workflows`. okbrain stores one token per user in per-user
application data. The existing per-project tokens keep working and take
precedence.

Once a GitHub App client ID with device flow exists, step 3 can offer
**Sign in with GitHub** instead, and nothing else changes. The device flow
needs no client secret in the app: the user enters a short code at
github.com/login/device. A GitHub App fits better than an OAuth App, because
its user tokens reach only the repositories where it is installed.

## 2. Decision record

The pinned `@earendil-works/pi-durable` 1.0.0 already ships the loop: the
`read`, `write`, `edit`, and `bash` coding tools, an `ExecutionEnv` per tool
call, tool hooks, subagents, and live views. okbrain installs neither the
tools nor an environment today. The model's only tool looks up lines inside
pre-approved source (`src/core/coding/durable.ts` L1349).

| Was | Now |
| --- | --- |
| The runner accepts only files or excerpts the operator previewed. | The agent reads the project itself. The user consents once per project to the provider, model, readable directories, and command policy. |
| Imported commands are recorded and never run. | The import still never runs them. The agent may run commands under the project's command policy. |
| The human review boundary. | Unchanged, and now the main safeguard: nothing reaches the user's checkout or GitHub before they review the diff. |

These rules stay. Coding sessions are separate from personal bundles.
Credentials live in per-user application data. The repository map only
decides where to look. Learned state changes only on accepted reviews.

This pull request records the decision in four places: the coding bullets of
[AGENTS.md](../../AGENTS.md), the Work section of
[the product plan](../PRODUCT-PLAN.md), the 2026-12-04 entry of
[the Decisions Log](../../CONTEXT.md#decisions-log), and the phases in
[the roadmap](../../ROADMAP.md#interface-and-agent-loop). The current-state
sections of CONTEXT.md and the guides change when the code does.

## 3. Defaults for sign-off

With both questions answered, the plan rests on these defaults. Each can
still change at sign-off.

1. **The isolated copy starts from the checkout's current commit.** Uncommitted
   changes stay out of it. Before the first message, the composer says so when
   the checkout has uncommitted changes.
2. **Approvals match exact commands.** **Always allow for this project** stores
   the whole command string. A command matches only itself, never a prefix,
   so a compound command (`&&`, `;`, `|`, redirection, or substitution) needs
   its own approval. **Allow approved commands** starts from the checks the
   map import recorded.
3. **Commands run on the host unless the policy is Automatic.** The shell gets
   an allowlisted environment, a per-project `HOME`, and a per-session
   `TMPDIR`, but it still has the user's file access. An approved command such
   as `bun test` runs the project's own code, which the agent can change, so an
   approval is not a sandbox. That is why the default asks before every
   command, why the consent screen says so, and why Automatic exists only in
   the container.
4. **Publishing commands are refused in every mode.** The policy hook refuses
   `git push` and similar commands even under Automatic, on top of the missing
   credentials.
5. **Apply leaves uncommitted changes.** Apply writes the reviewed diff into
   the user's checkout after the reviewed-patch checks and does not commit.
   **Create pull request** reuses the existing GitHub publication flow, with
   its commit message preview and approvals. The agent never holds the token.
6. **Session status follows from state.** Working: a run is active. Needs
   approval: a run waits for a command or plan decision. Ready for review: no
   run is active and the isolated copy has unapplied changes. Interrupted: the
   last run stopped early (a stop, a provider error, or a restart during a
   change) and left nothing to review. Done: the last run finished, and its
   changes, if any, are applied, published, or discarded.
7. **Quick sessions keep the previewed flow.** An agent run needs a project's
   consent, so a quick session stays a Manual context session.
8. **Titles come from the first message.** The first line, at most 60
   characters, names the session. Renaming changes the title only. The branch
   is `okb/` plus a slug of the title and four hex characters.
9. **Archive only hides.** Archive keeps the transcript, the isolated copy, and
   any unapplied changes. Delete removes all three after a confirmation dialog.
   The retention setting can prune archived copies.
10. **Consent waits for the first task.** Setup does not show the consent
    screen. A new provider, model, or folder list, or a looser command policy,
    shows it again with the change marked. A stricter policy applies at once.
    Every session follows the project's consent as it is now, including a
    running one.
11. **"Review my last change" needs no command.** The read-only map tools
    gain one more: the last commit's summary and patch, read with an
    argument-array `git` call and a bounded output.
12. **The Mac menu follows the new names.** Personal Brain (⌘1) becomes
    Knowledge, Coding Workspace (⌘2) becomes Work, and Add Coding Project…
    becomes New Project…. New Session (⌘N) is added.
13. **Knowledge Home drops its index step.** "Enable search and review"
    disappears because the index builds after the first save (phase 4). The
    explicit control stays in Settings → Search and cache.

## 4. Audit

Nothing is removed. Every entry point stays reachable through its route, the
sidebar, More, the command palette, or Settings. Each workspace keeps at most
five primary navigation items.

### 4.1 Hash routes

All 20 routes keep their paths and arguments (`src/gui/app.js` L291–298).
Phase 2 adds `#setup`.

| Route | Today | New place | Also reached from |
| --- | --- | --- | --- |
| `#home` | Capture form, Worth another look, Inbox, Recently changed, Health, Get started | Knowledge → Home. Ask or Note composer, Review and Inbox cards, Recently changed | Switch, palette |
| `#ask`, `#ask/<id>`, `#ask/new` | Ask with saved conversations and a citations inspector | Knowledge → Ask. Conversations listed under Recent in the sidebar, citations in the right pane | Home composer in Ask mode |
| `#ask-plan`, `#ask-plan/<id>`, `#ask-plan/new` | Ask through the ChatGPT plan | Unchanged routes. Chosen from the Ask composer's model menu when the plan is connected | Settings → AI providers, palette |
| `#browse`, `#browse?…` | Library list with filters | Knowledge → Library | Palette |
| `#concept/<id>` | Note reader | Main column, with links and provenance in the right pane | Library, citations, links |
| `#edit`, `#edit/<id>` | New concept and edit forms | **New note** at the top of the sidebar opens `#edit`. The note's **Edit** opens `#edit/<id>` | Palette |
| `#editor` | Alias of `#edit` | Unchanged alias | — |
| `#graph`, `#graph/<id>` | Graph | Library view switch and the note menu. Loads the graph library on demand | More, palette |
| `#map`, `#map/<id>` | Focused map | Library view switch and the note menu | More, palette |
| `#search` | Search page with modes | Library search box (`/`), with the full page kept for modes | More, palette |
| `#add` | Capture and upload forms | Knowledge → Add | Home empty state |
| `#sources` | Source imports and connections | The Sources section of Add. The route opens Add there | Setup, palette |
| `#review` | Review queue | Home card **Start review** | More, palette |
| `#inbox` | Reading inbox | Home card **Open inbox** | More, palette |
| `#inbox-file/<id>` | File one inbox item | Unchanged, from Inbox rows | — |
| `#claims` | Claims | More → Claims | Palette |
| `#stats` | Statistics and path checks | More → Activity | Settings → Overview, palette |
| `#settings`, `#settings/<section>` | Ten sections | Settings at the bottom of the sidebar. The sidebar lists the sections | Palette lists each section |
| `#accounts` | Provider keys and the ChatGPT plan | Settings → AI providers links to it | More, palette |
| `#coding`, `#coding/<project>` | Work view with project tools | Work. The project's sessions in the sidebar, the thread in the main column | Switch, palette |
| `#coding/<project>?session=&request=` | Opens a saved run | Opens the session and scrolls to that request | — |
| `#coding/<project>/github/<session>/<request>` | GitHub publication for a run | Opens the session with the publish approval in the Changes pane | — |
| `#coding/<project>/patch/<session>/<request>` | Reviewed patch apply for a run | Opens the session with the apply approval in the Changes pane | — |
| `#coding/workspace=<path>` | Mac **Add Coding Project…** | Opens **New project** with the folder selected | Mac **New Project…** |
| `#coding/standalone` | Standalone sessions | **Quick sessions** in the Work sidebar | Palette |

### 4.2 Navigation links

`src/gui/index.html` has a five-item rail (L16–23), 16 links (L32–49), a quick
search form (L29), and the theme button (L52).

| Link today | New place |
| --- | --- |
| Rail **ok** mark (`#home`) | Removed as chrome. Knowledge → Home is in the sidebar |
| Rail **Knowledge** | **Knowledge** side of the switch at the top of the sidebar |
| Rail **Work** | **Work** side of the switch |
| Rail **Activity** (`#stats`) | More → Activity, Settings → Overview, palette |
| Rail **Settings** | **Settings** at the bottom of the sidebar |
| Rail menu button | The sidebar collapse control («), and ≡ below 800 px |
| Home | Sidebar |
| Ask | Sidebar |
| Library | Sidebar |
| Sources | Add → Sources |
| Search | Library search box, `/`, More, palette |
| Graph | Library view switch, note menu, More, palette |
| Focused map | Library view switch, note menu, More, palette |
| Review | Home card, More, palette |
| Inbox | Home card, More, palette |
| Add | Sidebar |
| New concept | **New note** button in the sidebar |
| Claims | More, palette |
| Coding | Work side of the switch |
| Stats | More → Activity, palette |
| Settings | Bottom of the sidebar |
| Accounts | Settings → AI providers, More, palette |
| Quick search form | Library search box. `/` focuses it from anywhere in Knowledge |
| Brain name | The brain menu under the switch, with Settings → Brain folders |
| Theme button | Bottom of the sidebar |

The Knowledge sidebar keeps five primary items: New note, Home, Ask, Library,
and Add. Work keeps New session above its session list.

### 4.3 Settings sections

All ten sections keep their `#settings/<section>` links and contents
(`src/gui/app.js` L3676). Settings opens in the main column and lists its
sections in the sidebar, with a way back to the workspace.

| Section | Change |
| --- | --- |
| Overview | Adds **Run setup again** |
| Brain folders | Unchanged. Setup step 1 uses the same brain operations |
| AI providers | Unchanged. Setup step 2 reuses provider keys and the plan sign-in |
| Git sync | Unchanged |
| Search and cache | Unchanged. Keeps the explicit index control after phase 4 |
| Maintenance | Unchanged |
| Exports | Unchanged. Also opened from Knowledge → More → Export |
| Connections | Adds the per-user GitHub token next to MCP and the bookmarklet |
| Privacy and usage | Unchanged |
| Advanced operations | Unchanged |

### 4.4 Knowledge panels

| Panel today | New place |
| --- | --- |
| Home capture form | The Home composer in Note mode |
| Home **Worth another look** | Review card |
| Home Inbox list | Inbox card |
| Home Recently changed | Stays on Home |
| Home Health with Check conformance, Stats, and Settings | Shown only when there is a problem, with one recovery action. Activity has the rest |
| Home Get started | Home's empty-brain state: a Note composer, Import notes, and Open another brain |
| Ask conversation list and filter | Recent in the sidebar, filtered by the sidebar's filter |
| Ask previous-exchange reveal | Stays inline above the composer, with its state in the right pane |
| Ask citations inspector | Right pane |
| Knowledge sidebar Spaces with Current brain and Manage | The brain menu under the switch |
| Note actions: edit, review, graph, focused map | **Edit** in the note header. The rest in the note menu |
| Note provenance, status, and links | Right pane: Links and provenance |
| Library filters | Filter menus above the list |
| Add forms | Add, top section |
| Sources: conversation exports, bookmarks, Notion, live sources, email, and calendar | Add, Sources section |
| Claims, Stats, Accounts, Inbox filing | Unchanged views, reached from More and the palette |

### 4.5 Work panels

The Work view mounts 21 visible headings, 73 buttons, and 83 inputs for one
project today (see [Baselines](#10-baselines)). Each panel's new place:

| Panel today (`src/gui/…`) | New place |
| --- | --- |
| Coding workspace header (`coding.js` L3447) | Removed. The thread header names the session |
| Project switcher and Projects dialog (L3561) | Project groups in the sidebar. **New project** is the only Work dialog |
| Add a project form (L413) | New project → Local folder, with title, folders, and model defaulted. Folders and model can change on the consent screen |
| Prepare GitHub checkout (L258) | New project → From GitHub, listing repositories and branches with the saved token |
| Prepare Vite benchmark checkout (L336) | More → Evaluation |
| Manage projects and team access (L3500) | The project's menu in the sidebar, and More → Team access |
| Workspace details (L3525) | More → Project settings |
| Repository tree with Refresh tracked files (L1999) | The `@` file menu, opened with `@` or `Cmd/Ctrl+P`. The tree stays in Manual context |
| Recent sessions (L2318) | Sessions under the project in the sidebar |
| Find saved request (L2320) | The sidebar filter, which also matches request IDs, and the palette |
| New request and Start a request (L3537, L2326) | The composer |
| Composer Session and Request ID fields (L893) | Hidden. Sessions start from **New session**. IDs show under Details |
| Composer Source select: repository, map, files, package review, orchestrated plan (L895) | Agent mode chooses context itself. The five sources move to More → Manual context |
| Run presets (L899) | More → Presets |
| Search source, Scope and budget, Project profile (L900–905) | More → Manual context. Directories become "Folders the agent can use" on the consent screen. Profiles are in More → Profiles |
| Explicit files (L907) | `@` mentions |
| Package review fieldsets (L910–914) | More → Manual context |
| Map search, directories, budget, exclusions, workers, deferred excerpts (L915–922) | More → Manual context. Workers are in More → Routing for orchestration |
| Approved source lookup checkbox (L923) | More → Manual context |
| Preview source and the approval checkbox (L924–927) | More → Manual context |
| Evaluation options (L926) | More → Evaluation |
| Send request (L928) | Enter in the composer. Manual context keeps its own **Send request** |
| Task mode Agent, Plan, Ask (L953) | Mode menu in the composer's control row |
| Add context (L952) | `@` for files. Manual context is in More and under `/manual` |
| Model label (L953) | Model and reasoning menu in the control row |
| Compaction and branch notices (L929–930) | Inline status above the composer |
| Session bar | Thread header: title, status, Isolated copy and branch, the diff chip, the view toggle, and the session menu |
| Activity timeline (L2314) | The thread |
| Approved source lookups (L109) | Thread rows, with detail in the Context pane |
| Session usage (L207) | The context ring's menu |
| Handoff note, Reset context, Compact context (L1365–1376) | Session menu, `/compact`, and `/reset` |
| Alternative review branches (L1586) | Session menu → Alternative reviews |
| Compare review results dialog (L1757) | Alternative reviews in the right pane. No dialog |
| Review history (L1853) | **History** in the Changes pane header |
| Source references (L2434) | Context pane |
| Inspector tabs Changes, Checks, Context, and Review changes (L2089) | Right pane tabs Changes, Checks, Commands, and Context. **Apply to my checkout** and **Create pull request** replace Review changes |
| Project tools group (L3598) | More, for the selected project |
| Evaluation results, review queue, metrics, pinned Vite benchmark (`coding-evaluation.js` L28–178) | More → Evaluation |
| Source retrieval benchmark (`coding-evaluation.js` L468) | More → Evaluation |
| Project settings (L2898) | More → Project settings |
| Provider credentials (L2899) | The consent screen's provider, and More → Project settings. Falls back to the owner's saved key |
| Team access (L2902) | More → Team access |
| Transcript retention (L2905) | More → Retention |
| Repository map import, Stop import, routing policy (L2913–2925) | More → Code map and More → Routing |
| Learned state (`coding-standalone.js` L111) | More → Learned state |
| Audit events (L2929) | More → Audit events |
| Delete session and transcript (L2912) | Session menu → Delete…, with a confirmation dialog |
| Deployment checks and Offline worker check (L2681–2690) | More → Deployment |
| GitHub connection settings and tokens (`github.js` L20–106) | More → GitHub, with the per-user token in Settings → Connections |
| Create branch from applied patch, Prepare GitHub review, Create a pull request (`github.js` L110–130) | **Create pull request** in the Changes pane. Manual context runs keep these steps in More → GitHub |
| Recent open issues and pull requests (`github.js` L215–218) | More → GitHub |
| Apply a reviewed patch with Preview patch (L3244) | **Apply to my checkout** in the Changes pane, for agent sessions and Manual context runs |
| Team browser access with Retry startup and Stop listener (L3080) | More → Team access |
| Connect VS Code or Cursor (L3093) | More → Team access |
| Standalone sessions page (`coding-standalone.js` L311) | Quick sessions in the sidebar. Its Run history becomes the thread |
| Standalone repository map settings (`coding-standalone.js` L97) | More → Code map |
| Delete standalone session (`coding-standalone.js` L361) | Session menu → Delete… |
| File filter `Cmd/Ctrl+P` (L3625) | Opens the `@` file menu |

The team page (`src/gui/coding-team.html`) keeps loading `coding.js` with its
current Manual context view. It never shows agent controls.

### 4.6 Keyboard and native menus

| Today | Change |
| --- | --- |
| `/` focuses search (`app.js` L280) | Kept. In Work it focuses the session filter. At the start of the composer it opens commands |
| Esc closes the expanded navigation (`app.js` L276) | Kept. Esc closes the topmost menu first, then stops a run if the composer or thread has focus, then closes an overlaying pane |
| `Cmd/Ctrl+Enter` sends in Ask and Work | Kept as a second way to send |
| `Cmd/Ctrl+P` file filter | Kept. Opens the `@` file menu |
| Mac File menu: Open Brain Folder… (⌘O), Personal Brain (⌘1), Coding Workspace (⌘2), Add Coding Project…, Open in Browser (⌘B) | Open Brain Folder… (⌘O), Knowledge (⌘1), Work (⌘2), New Session (⌘N), New Project…, Open in Browser (⌘B) |

## 5. Copy glossary

Buttons use sentence case and start with a verb. The primary interface uses
the plain term. Details, inspectors, More pages, the CLI, and the guides keep
the exact term.

| Internal term | Primary interface |
| --- | --- |
| Permitted directories | Folders the agent can use |
| Repository map, atlas | Code map |
| Worktree | Isolated copy |
| Standalone session | Quick session |
| Request ID, admission | Hidden, shown under Details |
| Coding workspace, Coding | Work |
| Concept, New concept | Note, New note |
| Bundle | Brain |
| Approved source, previewed excerpts | Manual context |
| Source preview | Preview context (Manual context only) |
| Command policy | Permissions: Ask before commands, Allow approved commands, Automatic |
| Task mode | Mode: Agent, Plan, Ask |
| Thinking level | Reasoning: Low, Medium, High |
| `excludedPath` | Files the agent never sees |
| Docker worker | Container (More → Deployment keeps "Docker worker") |
| Steer, follow-up | Enter sends now. Alt+Enter queues. Queued messages show as chips |
| Abort | Stop |
| Patch apply, receipt | Apply to my checkout. The receipt is under Details |
| Publish, branch publication | Create pull request |
| Alternative review branch | Alternative review. "Branch" means a Git branch only |
| Context reset, compaction | Reset context, Compact context |
| Actor | by agent, by you |
| Transcript retention | Retention |
| Run, request | Task in the thread. Run and request stay in Details |

Session statuses always pair an icon with text: Working, Needs approval, Ready
for review, Interrupted, Done.

## 6. Wireframes

Legend: `[Button]` is a button and `[Button]*` the screen's one primary.
`▾` opens a menu. `▸` is a collapsed row and `▾` at a row's start an expanded
one. `(•)` and `( )` are radio buttons, `[x]` a checkbox, and `‹model›` the
model name. `...` is a menu button. Status icons are `~` Working,
`!` Needs approval, `±` Ready for review, `‖` Interrupted, and `✓` Done. The
real icons come from one SVG helper. Widths are compressed: a 1440 px window
is about 110 characters here.

### 6.1 Shell

Three columns at 1200 px and above: the sidebar (about 260 px, collapsible),
the main column, and an optional right pane (resizable and closed by default).
The sidebar starts with the **Knowledge | Work** switch, then **New**, then the
workspace list. Settings, More, and the theme toggle sit at the bottom. Route
changes inside a workspace use a CSS transition of at most 150 ms, with none
under reduced motion, and never block input.

```text
┌──────────────────────────┬──────────────────────────────────────────────────┬──────────────────────────────────────┐
│ Knowledge [Work]       « │ Fix the flaky date test              ~ Working   │ [Changes] Checks  Commands  Context ×│
│ + New session            │ Isolated copy · okb/fix-date-3f2a  [+12 −1]  ... │ 3 files  +12 −1                      │
│ [Filter sessions      ]  │ ──────────────────────────────────────────────── │ [Apply to my checkout]*              │
│                          │ You                                              │ [Create pull request]                │
│ web-app              ... │ The date test fails on Windows. Fix it and run   │ ──────────────────────────────────── │
│   Fix the flaky date te… │ the tests.                                       │ src/date.ts                 +3 −1    │
│   ~ Working · now        │                                                  │ tests/date-utc.test.ts      +9       │
│   Add retry to the sync  │ ▸ Explored 6 files                               │ docs/CODING.md              +0 −0    │
│   ! Needs approval       │ ▸ Ran bun test tests/date.test.ts · exit 1 · 4 s │ ──────────────────────────────────── │
│   Explain the router     │ The test builds dates in local time, so the      │ src/date.ts               [Discard]  │
│   ✓ Done · 2 h           │ Windows runner sees the previous day.            │  41 41   export function parseDat…   │
│ api                  ... │ ▸ Edited src/date.ts +3 −1                       │  42    −   return new Date(s);       │
│   Bump the parser        │ ▸ Created tests/date-utc.test.ts +9              │     42 +   const zone = /Z|[+-]\d…   │
│   ± Ready for review     │   Plan                                           │     43 +   return new Date(zone.t…   │
│   Rename the user model  │   ✓ Reproduce the failure                        │     44 +     ? s : s + "Z");         │
│   ‖ Interrupted · Mon    │   ✓ Read ISO dates without an offset as UTC      │  43 45   }                           │
│ Quick sessions           │   ○ Run the full suite                           │                                      │
│   Summarise CODING.md    │ ▸ Running bun test · 6 s                         │ tests/date-utc.test.ts    [Discard]  │
│   ✓ Done · Mon           │ ┌──────────────────────────────────────────────┐ │      1 + import { parseDate } fr…    │
│                          │ │ Steer with Enter, or queue with Alt+Enter    │ │      2 + test("keeps the calendar…   │
│                          │ │                                              │ │  …                                   │
│                          │ │ web-app · okb/fix-date-3f2a ▾   Agent ▾      │ │                                      │
│                          │ │ Ask before commands ▾   ‹model› · Medium ▾   │ │                                      │
│                          │ │                               18%   [■ Stop] │ │                                      │
│ Settings  More  Theme    │ └──────────────────────────────────────────────┘ │                                      │
└──────────────────────────┴──────────────────────────────────────────────────┴──────────────────────────────────────┘
1440 px: sidebar 260 px, main column, right pane (resizable, closed by default).
```

```text
┌──────────────────────────┬────────────────────────┬──────────────────────────────────────┐
│ Knowledge [Work]       « │ Fix the flaky date te… │ ░ Pane overlays the main column      │
│ + New session            │ Isolated copy · okb/f… │ [Changes] Checks  Commands  Context ×│
│ [Filter sessions      ]  │ ────────────────────── │ 3 files  +12 −1                      │
│                          │ You                    │ [Apply to my checkout]*              │
│ web-app              ... │ The date test fails on │ [Create pull request]                │
│   Fix the flaky date te… │ Windows. Fix it and run│ ──────────────────────────────────── │
│   ~ Working · now        │ the tests.             │ src/date.ts                 +3 −1    │
│   Add retry to the sync  │                        │ tests/date-utc.test.ts      +9       │
│   ! Needs approval       │ ▸ Explored 6 files     │ docs/CODING.md              +0 −0    │
│   Explain the router     │ ▸ Ran bun test tests/… │ ──────────────────────────────────── │
│   ✓ Done · 2 h           │ The test builds dates… │ src/date.ts               [Discard]  │
│ api                  ... │ ▸ Edited src/date.ts … │  41 41   export function parseDat…   │
│   Bump the parser        │                        │  42    −   return new Date(s);       │
│   ± Ready for review     │                        │     42 +   const zone = /Z|[+-]\d…   │
│   Rename the user model  │                        │     43 +   return new Date(zone.t…   │
│   ‖ Interrupted · Mon    │                        │     44 +     ? s : s + "Z");         │
│ Quick sessions           │                        │  43 45   }                           │
│   Summarise CODING.md    │                        │                                      │
│   ✓ Done · Mon           │                        │ tests/date-utc.test.ts    [Discard]  │
│                          │ ┌────────────────────… │      1 + import { parseDate } fr…    │
│                          │ │ Steer with Enter, or…│      2 + test("keeps the calendar…   │
│                          │ │ web-app · okb/fix-d… │  …                                   │
│                          │ └────────────────────… │                                      │
│                          │                        │                                      │
│                          │                        │                                      │
│ Settings  More  Theme    │                        │                                      │
└──────────────────────────┴────────────────────────┴──────────────────────────────────────┘
800–1199 px: the right pane overlays the main column; the main column keeps its width underneath.
```

```text
┌─ Main ───────────────────────────────────┐ ┌─ Drawer open ────────┬──────────────────┐
│ ≡  Fix the flaky date test  ~  Pane      │ │ Knowledge [Work]    ×│░░░░░░░░░░░░░░░░░░│
│ Isolated copy · okb/fix-date-3f2a        │ │ + New session        │░░░░░░░░░░░░░░░░░░│
│ ──────────────────────────────────────── │ │ [Filter sessions   ] │░░░░░░░░░░░░░░░░░░│
│ You                                      │ │ web-app          ... │░░░░░░░░░░░░░░░░░░│
│ The date test fails on Windows. Fix it   │ │   Fix the flaky da…  │░░░░░░░░░░░░░░░░░░│
│ and run the tests.                       │ │   ~ Working · now    │░░░░░░░░░░░░░░░░░░│
│                                          │ │   Add retry to the…  │░░░░░░░░░░░░░░░░░░│
│ ▸ Explored 6 files                       │ │   ! Needs approval   │░░░░░░░░░░░░░░░░░░│
│ ▸ Ran bun test tests/date.test.ts        │ │ api              ... │░░░░░░░░░░░░░░░░░░│
│   exit 1 · 4 s                           │ │   Bump the parser    │░░░░░░░░░░░░░░░░░░│
│ The test builds dates in local time, so  │ │   ± Ready for review │░░░░░░░░░░░░░░░░░░│
│ the Windows runner sees the previous     │ │ Quick sessions       │░░░░░░░░░░░░░░░░░░│
│ day.                                     │ │   Summarise CODING…  │░░░░░░░░░░░░░░░░░░│
│ ▸ Edited src/date.ts +3 −1               │ │                      │░░░░░░░░░░░░░░░░░░│
│                                          │ │                      │░░░░░░░░░░░░░░░░░░│
│ [+12 −1 · 3 files]                       │ │                      │░░░░░░░░░░░░░░░░░░│
│                                          │ │                      │░░░░░░░░░░░░░░░░░░│
│ ┌──────────────────────────────────────┐ │ │                      │░░░░░░░░░░░░░░░░░░│
│ │ Steer with Enter                     │ │ │                      │░░░░░░░░░░░░░░░░░░│
│ │ Agent ▾  Ask before… ▾  ‹model› ▾    │ │ │                      │░░░░░░░░░░░░░░░░░░│
│ │                       18%  [■ Stop]  │ │ │ Settings More Theme  │░░░░░░░░░░░░░░░░░░│
│ └──────────────────────────────────────┘ │ └──────────────────────┴──────────────────┘
└──────────────────────────────────────────┘

┌─ Pane as a full-screen sheet ────────────┐
│ ← Back      Changes ▾                    │
│ 3 files  +12 −1                          │
│ [Apply to my checkout]*                  │
│ [Create pull request]                    │
│ ──────────────────────────────────────── │
│ src/date.ts            +3 −1  [Discard]  │
│  41 41   export function parseDate(s)    │
│  42    −   return new Date(s);           │
│     42 +   const zone = /Z|[+-]\d\d…     │
│     43 +   return new Date(zone.test(…   │
│  43 45   }                               │
│ tests/date-utc.test.ts +9     [Discard]  │
│      1 + import { parseDate } from …     │
└──────────────────────────────────────────┘
Below 800 px: ≡ opens the sidebar as a drawer; Pane or the diff chip opens the pane as a sheet.
```

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ »  Fix the flaky date test                   ~ Working                       │
│    Isolated copy · okb/fix-date-3f2a   [+12 −1]   Pane  ...                  │
│ ──────────────────────────────────────────────────────────────────────────── │
│                You                                                           │
│                The date test fails on Windows. Fix it and                    │
│                run the tests.                                                │
│                                                                              │
│                ▸ Explored 6 files                                            │
│                ▸ Ran bun test tests/date.test.ts · exit 1 · 4 s              │
│                ...                                                           │
└──────────────────────────────────────────────────────────────────────────────┘
Sidebar collapsed (« in the sidebar, » to reopen). The thread keeps a ~72-character measure.
```

### 6.2 Work

**No project.** One card with two choices (principle 2).

```text
┌─ Work · no project ──────────────────────────────────────────────────────────┐
│                                                                              │
│                                                                              │
│                     Start with a project                                     │
│                                                                              │
│   ┌────────────────────────────────┐  ┌────────────────────────────────┐     │
│   │ From GitHub                    │  │ Local folder                   │     │
│   │ Pick one of your repositories. │  │ Use a folder on this computer. │     │
│   │ okbrain keeps a private copy.  │  │ Your folder changes only when  │     │
│   │                                │  │ you apply a reviewed diff.     │     │
│   │ [Choose a repository]*         │  │ [Choose a folder]              │     │
│   └────────────────────────────────┘  └────────────────────────────────┘     │
│                                                                              │
│   Manual context, quick sessions and team access are under More.             │
│                                                                              │
└──────────────────────────────────────────────────────────────────────────────┘
```

**New project.** The only Work dialog besides consent and destructive
confirmations.

```text
┌─ New project ────────────────────────────────┐  ┌─ New project ────────────────────────────────┐
│ [From GitHub]  Local folder                  │  │ From GitHub  [Local folder]                  │
│                                              │  │                                              │
│ [Search your repositories     ]              │  │ ~/code                         [Up]          │
│ (•) acme/web-app     pushed 2 h ago          │  │ ▸ api            Git repository              │
│ ( ) acme/api         pushed 3 d ago          │  │ ▸ web-app        Git repository              │
│ ( ) acme/docs        pushed in May           │  │ ▸ scratch                                    │
│ Branch  [main ▾]                             │  │ Selected  ~/code/web-app                     │
│                                              │  │                                              │
│ Public repository? Paste its URL             │  │ On macOS: [Choose folder…] opens             │
│                                              │  │ the system panel instead.                    │
│             [Cancel]  [Add project]*         │  │             [Cancel]  [Add project]*         │
└──────────────────────────────────────────────┘  └──────────────────────────────────────────────┘
Title, folders and model default from the repository and the saved key. No path is typed.
```

**Consent.** In plain language, with one primary button.

```text
┌─ Before the agent works on web-app ──────────────────────────┐
│                                                              │
│ Where your code goes                                         │
│   Files the agent reads, and your messages, go to            │
│   OpenAI (‹model›) with the key saved in okbrain.            │
│                                               [Change]       │
│ Folders the agent can use                                    │
│   The whole repository                        [Change]       │
│ Files the agent never sees                                   │
│   .env files, private keys, credential files, lock           │
│   files, build output and vendored code   [See list]         │
│ Commands                                                     │
│   (•) Ask before commands                                    │
│       Every command waits for your answer.                   │
│   ( ) Allow approved commands                                │
│       bun test and bun run typecheck run without             │
│       asking. They run project code that the agent           │
│       can change. Other commands wait for you.               │
│   Automatic runs commands in a container without             │
│   asking. It needs the container worker. [Set it up]         │
│                                                              │
│ The agent works in an isolated copy. Your folder and         │
│ GitHub change only when you apply or publish.                │
│                                                              │
│                       [Cancel]  [Allow and start]*           │
└──────────────────────────────────────────────────────────────┘
Shown once per project, and again when the provider, model or folders change, or commands get looser.
```

**Project with no session.** The composer and three suggestions.

```text
┌─ Work · project with no session ─────────────────────────────────────────────┐
│ web-app                                                                      │
│                                                                              │
│                                                                              │
│                                                                              │
│     ┌────────────────────────────────────────────────────────────────┐       │
│     │ Ask for a change, an investigation or a review                 │       │
│     │                                                                │       │
│     │                                                                │       │
│     │ web-app · new branch ▾   Agent ▾   Ask before commands ▾       │       │
│     │ ‹model› · Medium ▾                          0%   [↑ Send]*     │       │
│     └────────────────────────────────────────────────────────────────┘       │
│     [Explain this codebase]  [Fix a failing test]                            │
│     [Review my last change]                                                  │
│                                                                              │
│     Your checkout has uncommitted changes. They are not in the               │
│     isolated copy.                                                           │
│                                                                              │
└──────────────────────────────────────────────────────────────────────────────┘
```

**Thread views.** Consecutive tool rows group into one line. The Normal and
Detailed toggle sets how much activity shows.

```text
┌─ View: Normal ───────────────────────┐  ┌─ View: Detailed ─────────────────────┐
│ ▸ Explored 6 files                   │  │ ▸ Searched the code map for "dates"  │
│ ▸ Ran 2 commands · 1 failed          │  │ ▸ Read src/date.ts                   │
│ The test builds dates in local time. │  │ ▸ Read tests/date.test.ts L1–40      │
│ ▸ Edited 2 files +12 −1              │  │ ▸ Read package.json                  │
│                                      │  │ ▸ Looked up recorded checks          │
│                                      │  │ ▸ Read src/format.ts                 │
│                                      │  │ ▸ Read docs/CODING.md L501–528       │
│                                      │  │ ▸ Ran bun test tests/date.test.ts    │
│                                      │  │   exit 1 · 4 s                       │
│                                      │  │ ▸ Ran bun test · exit 0 · 12 s       │
│                                      │  │ · Thought for 8 s                    │
│                                      │  │ The test builds dates in local time. │
│                                      │  │ ▸ Edited src/date.ts +3 −1           │
│                                      │  │ ▸ Created tests/date-utc.test.ts +9  │
└──────────────────────────────────────┘  └──────────────────────────────────────┘
The toggle sits in the thread header. Both views keep every row collapsed to one line.
```

**Expanded rows.** A row's detail is built when it opens. Command output shows
its last 200 lines, and earlier lines load on request.

```text
┌─ Expanded rows (detail is built on expand) ──────────────────────────────────┐
│ ▾ Read src/date.ts · 80 lines                                                │
│     1  export function parseDate(s: string): Date {                          │
│     2    return new Date(s);                                                 │
│    …  78 more lines   [Show all]                                             │
│ ▾ Edited src/date.ts +3 −1                                                   │
│    42 −   return new Date(s);                                                │
│    42 +   const zone = /Z|[+-]\d\d:?\d\d$/;                                  │
│    43 +   return new Date(zone.test(s) ? s : s + "Z");                       │
│ ▾ Ran bun test tests/date.test.ts · exit 1 · 4 s                             │
│    Folder  Isolated copy · allowed once by you                               │
│    … 1,180 earlier lines   [Show earlier output]                             │
│    ✗ parseDate > keeps the calendar day                                      │
│      Expected "2026-12-04", received "2026-12-03"                            │
│    (the last 200 lines are shown)                                            │
│ ▸ Refused to read ~/.ssh/config · outside the folders the agent can use      │
│ ▸ Refused git push · the agent never pushes                                  │
└──────────────────────────────────────────────────────────────────────────────┘
```

**Composer control row and its menus.** Each control is a menu with a
one-line description per option.

```text
┌─ Mode ───────────────────────────────┐  ┌─ Permissions ────────────────────────┐
│ Agent                       ✓        │  │ Ask before commands         ✓        │
│   Reads, edits and runs commands     │  │   Edits stay in the isolated         │
│   in the isolated copy.              │  │   copy. Every command waits.         │
│ Plan                                 │  │ Allow approved commands              │
│   Reads and proposes a plan.         │  │   Commands you approved run          │
│   Changes nothing until you          │  │   without asking, on this computer.  │
│   approve it.                        │  │ Automatic                            │
│ Ask                                  │  │   Commands run in a container        │
│   Reads and answers. Changes         │  │   without asking.                    │
│   nothing.                           │  │   Needs the container worker.        │
└──────────────────────────────────────┘  └──────────────────────────────────────┘

┌─ Model and reasoning ────────────────┐  ┌─ Context ring ───────────────────────┐
│ ‹model a›                   ✓        │  │ 18% of the context window            │
│ ‹model b›                            │  │ Estimated  72,400 tokens             │
│ ‹model c›                            │  │ Recorded this session                │
│ Reasoning                            │  │   input 52,310  output 6,104         │
│   Low     Faster and cheaper         │  │   cache 40,960                       │
│   Medium  Balanced          ✓        │  │                                      │
│   High    Slower, more careful       │  │ [Compact context]                    │
│ Changing the model asks for          │  │                                      │
│ consent again.                       │  │                                      │
└──────────────────────────────────────┘  └──────────────────────────────────────┘

┌─ Control row at ≥ 1200 px ─────────────────────────────────────────────────────────────┐
│ web-app · okb/fix-date-3f2a ▾   Agent ▾   Ask before commands ▾   ‹model› · Medium ▾   │
│ Isolated copy based on e8c6f80                                       18%   [↑ Send]*   │
└────────────────────────────────────────────────────────────────────────────────────────┘
Each control is a menu; every option has a one-line description. The chip menu shows the isolated
copy's path, base commit and a note when the checkout has uncommitted changes.
```

**`@`, `/`, steering, and queueing.**

```text
┌─ @ adds a file ──────────────────────────┐  ┌─ / opens commands ───────────────────────┐
│ Fix @src/da                              │  │ /                                        │
│ ┌──────────────────────────────────────┐ │  │ ┌──────────────────────────────────────┐ │
│ │ src/date.ts                          │ │  │ │ /plan     Propose before changing    │ │
│ │ src/date-format.ts                   │ │  │ │ /ask      Answer without changes     │ │
│ │ tests/date.test.ts                   │ │  │ │ /compact  Summarise older context    │ │
│ └──────────────────────────────────────┘ │  │ │ /review   Review my last change      │ │
│ Tracked files, filtered as you type.     │  │ │ /manual   Open Manual context        │ │
│ Enter adds @path. Cmd/Ctrl+P opens it    │  │ └──────────────────────────────────────┘ │
│ from anywhere in Work.                   │  │                                          │
└──────────────────────────────────────────┘  └──────────────────────────────────────────┘

┌─ While a run works ──────────────────────────────────────────────────────────────────────────┐
│ Queued  [Also update docs/CODING.md ×]  [Then run typecheck ×]                               │
│ ┌──────────────────────────────────────────────────────────────────────────────────────────┐ │
│ │ Steer with Enter, or queue with Alt+Enter                                                │ │
│ │ web-app · okb/fix-date-3f2a ▾   Agent ▾   Ask before commands ▾   ‹model› ▾   [■ Stop]   │ │
│ └──────────────────────────────────────────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────────────────────────────────────┘
Enter steers the running turn. Alt+Enter queues a follow-up, shown as a removable chip.
Esc or Stop interrupts. Send becomes Stop while a run is active.
```

**Approval.** Inline at the bottom of the thread. It takes focus and is
announced. It shows the exact command, the folder, and the agent's reason.

```text
┌─ Approval (takes focus) ─────────────────────────┐  ┌─ After Deny ───────────────────────────────┐
│ ▸ Edited src/date.ts +3 −1                       │  │                                            │
│                                                  │  │                                            │
│┌──────────────────────────────────────────────┐  │  │┌────────────────────────────────────────┐  │
││ ! Needs approval                             │  │  ││ ! Deny bun test?                       │  │
││ Run this command?                            │  │  ││ Tell the agent why (optional)          │  │
││ $ bun test tests/date.test.ts                │  │  ││ [Use the existing helper in   ]        │  │
││ Folder  Isolated copy                        │  │  ││ [src/time.ts instead          ]        │  │
││         okb/fix-date-3f2a                    │  │  ││                                        │  │
││ Reason  "Reproduce the failure first."       │  │  ││ [Deny and send note]  [Back]           │  │
││                                              │  │  │└────────────────────────────────────────┘  │
││ [Allow once]*                                │  │  │                                            │
││ [Always allow for this project]              │  │  │ Enter denies; the note becomes the         │
││ [Deny]                                       │  │  │ tool result the agent reads.               │
│└──────────────────────────────────────────────┘  │  │                                            │
│ Composer stays below; Stop is not primary.       │  │                                            │
└──────────────────────────────────────────────────┘  └────────────────────────────────────────────┘
The sidebar row shows "! Needs approval" and the window title becomes
"Needs approval · Fix the flaky date test — okbrain". The prompt is announced when it takes focus.
```

**Plan mode.**

```text
┌─ Plan mode ──────────────────────────────────────────────────────────────────┐
│ You                                                                          │
│ The date test fails on Windows. Plan a fix.                                  │
│ ▸ Explored 9 files                                                           │
│                                                                              │
│ ┌────────────────────────────────────────────────────────────────────────┐   │
│ │ Proposed plan                                                          │   │
│ │ 1. Reproduce the failure with TZ=America/Los_Angeles                   │   │
│ │ 2. Read ISO dates without an offset as UTC in src/date.ts              │   │
│ │ 3. Add a regression test for 23:30 UTC                                 │   │
│ │ 4. Run bun test and bun run typecheck                                  │   │
│ │                                                                        │   │
│ │ [Approve plan and run]*    Or reply below to change the plan           │   │
│ └────────────────────────────────────────────────────────────────────────┘   │
│ Approving switches to Agent mode and turns the plan into the checklist.      │
└──────────────────────────────────────────────────────────────────────────────┘
```

**Run finished.** A summary and the diff chip that opens Changes.

```text
┌─ Run finished ───────────────────────────────────────────────────────────────┐
│ ▸ Ran bun test · exit 0 · 12 s                                               │
│ ▸ Ran bun run typecheck · exit 0 · 9 s                                       │
│                                                                              │
│ Done. ISO dates without an offset are now read as UTC, which keeps the       │
│ calendar day on Windows. I added a regression test. Both checks pass.        │
│                                                                              │
│ [+12 −1 · 3 files]   ± Ready for review                                      │
│                                                                              │
└──────────────────────────────────────────────────────────────────────────────┘
```

**Changes.** A file list with counts, a unified diff from okbrain's own small
renderer, line comments, and per-file Discard.

```text
┌─ Changes pane ───────────────────────────────────────────────┐
│ [Changes] Checks  Commands  Context        History ▾  ×      │
│ 3 files  +12 −1                                              │
│ [Apply to my checkout]*   [Create pull request]              │
│ ──────────────────────────────────────────────────────────── │
│ src/date.ts                                   +3 −1          │
│ tests/date-utc.test.ts                        +9             │
│ docs/CODING.md                                +0 −0          │
│ ──────────────────────────────────────────────────────────── │
│ src/date.ts                                 [Discard]        │
│  40 40    // Parses user input and stored values.            │
│  41 41    export function parseDate(s: string): Date {       │
│  42    −    return new Date(s);                              │
│     42 +    const zone = /Z|[+-]\d\d:?\d\d$/;                │
│     43 +    return new Date(zone.test(s) ? s : s + "Z");     │
│+ 43 44    }                                                  │
│    ┌──────────────────────────────────────────────────────┐  │
│    │ Comment on line 43                                   │  │
│    │ Keep the pattern in a named constant beside the      │  │
│    │ other date patterns.                                 │  │
│    │ Enter adds the comment.                              │  │
│    └──────────────────────────────────────────────────────┘  │
│ ──────────────────────────────────────────────────────────── │
│ 1 comment          [Send comments]*   Cmd/Ctrl+Enter         │
└──────────────────────────────────────────────────────────────┘
With a pending comment, Send comments is the one primary and Apply becomes secondary.
```

**Apply and publish.** Each has its own approval inside the pane.

```text
┌─ Apply (inline in the pane) ─────────────────┐  ┌─ Publish (inline in the pane) ───────────────┐
│ Apply to your checkout?                      │  │ Create pull request                          │
│ Folder   ~/code/web-app (main)               │  │ Repository  acme/web-app · base main         │
│ Changes  3 files, +12 −1                     │  │ Branch      okb/fix-date-3f2a                │
│ Check    applies cleanly                     │  │ Title  [Read offset-less dates as UTC]       │
│ Your uncommitted changes in 2 other          │  │ Description                                  │
│ files stay as they are.                      │  │ [Summary, checks and changed files   ]       │
│                                              │  │ [from the run                        ]       │
│ [Apply]*   [Cancel]                          │  │ Commit message  [Preview]                    │
│                                              │  │ [Create pull request]*   [Cancel]            │
│ After: Applied to ~/code/web-app at          │  │                                              │
│ 14:02. Receipt under Details.                │  │ After: Pull request #42 opened. Open         │
└──────────────────────────────────────────────┘  └──────────────────────────────────────────────┘
Each action has its own approval. The agent never holds the GitHub token.
```

**Checks, Commands, and Context.** There is no interactive terminal. Terminal
control stays with the CLI.

```text
┌─ Checks ───────────────────────────────────┐  ┌─ Commands ─────────────────────────────────┐
│ Checks                                     │  │ Commands (read-only log)                   │
│ ✓ bun test        by agent · 12 s          │  │ $ bun test tests/date.test.ts              │
│                   exit 0                   │  │   exit 1 · 4 s · allowed once by you       │
│ ✗ bun run typecheck  by agent · 9 s        │  │   … 1,180 earlier lines  [Show]            │
│   exit 2 · src/date.ts(43,7) TS2345        │  │   ✗ parseDate > keeps the calendar day     │
│   [Output]                                 │  │ $ bun test                                 │
│ ✓ bun test        by you · 11 s            │  │   exit 0 · 12 s · approved command         │
│                   exit 0                   │  │ $ git push                                 │
│                                            │  │   refused · the agent never pushes         │
│ [Run recorded checks]                      │  │                                            │
│                                            │  │ No terminal here. Use the CLI for          │
│                                            │  │ interactive work.                          │
└────────────────────────────────────────────┘  └────────────────────────────────────────────┘

┌─ Context ────────────────────────────────────────────────────────────────────────────────┐
│ Context                                                                                  │
│ Read by the agent       src/date.ts · tests/date.test.ts L1–40 · package.json · 3 more   │
│ Code map facts used     test command: bun test (package.json L12)                        │
│                         check: bun run typecheck (package.json L14)                      │
│ Folders the agent can use   the whole repository                                         │
│ Files the agent never sees  .env files, keys, credential files, lock files … [List]      │
│ ▸ Details   request 7c1e2f, base commit e8c6f80, isolated copy path, provider, model,    │
│             reasoning, input 52,310 · output 6,104 · cache 40,960 tokens                 │
└──────────────────────────────────────────────────────────────────────────────────────────┘
```

**More.** Existing and advanced features stay one step away (principle 6).

```text
┌─ Thread header ... ──────────────┐  ┌─ More (sidebar, for this project) ───────┐
│ This session                     │  │ Context                                  │
│   Rename                         │  │   Manual context                         │
│   Archive                        │  │   Presets                                │
│   Alternative reviews            │  │   Profiles                               │
│   Compact context                │  │   Code map                               │
│   Reset context                  │  │   Learned state                          │
│   Details                        │  │ Models                                   │
│   Delete…                        │  │   Routing                                │
│                                  │  │   Evaluation                             │
│                                  │  │ Project                                  │
│                                  │  │   GitHub                                 │
│                                  │  │   Team access                            │
│                                  │  │   Retention                              │
│                                  │  │   Deployment                             │
│                                  │  │   Audit events                           │
│                                  │  │   Project settings                       │
└──────────────────────────────────┘  └──────────────────────────────────────────┘
Each item opens in the right pane with ← Back. Delete opens a confirmation dialog.
```

```text
┌─ More → Manual context (right pane) ─────────────────────────┐
│ ← More     Manual context                                    │
│ For team tokens, MCP, the editor extension and quick         │
│ sessions. You choose the source; nothing is sent             │
│ before you approve the preview.                              │
│ Source  [Tracked repository excerpts ▾]                      │
│         Code map · Explicit files · Package review ·         │
│         Orchestrated plan                                    │
│ Search  [Identifier, path or terms        ]                  │
│ ▸ Scope and budget   ▸ Map options   ▸ Presets               │
│ [Preview context]                                            │
│ ──────────────────────────────────────────────────────────── │
│ 12 excerpts · 3,980 of 4,096 estimated tokens                │
│ src/date.ts L1–80 · tests/date.test.ts L1–40 · …             │
│ [x] I approve this context        ▸ Details                  │
│ [Send request]*                                              │
└──────────────────────────────────────────────────────────────┘
```

**Sidebar.** Grouped by project, newest first, with a filter, inline rename,
and archive.

```text
┌─ Work sidebar ───────────────┐
│ Knowledge [Work]           « │
│ + New session                │
│ [Filter sessions          ]  │
│ web-app                  ... │
│   Fix the flaky date test    │
│   ~ Working · now            │
│   Add retry to the sync      │
│   ! Needs approval           │
│  [Bump the parser________]   │
│   ± Ready for review         │
│   Rename the user model      │
│   ‖ Interrupted     Archive  │
│   Explain the router         │
│   ✓ Done · 2 h               │
│ Quick sessions               │
│   Summarise CODING.md        │
│   ✓ Done · Mon               │
│ Show archived                │
└──────────────────────────────┘
Renaming happens in place (the field on the third session). Archive replaces the time on hover or focus.
```

### 6.3 Knowledge

```text
┌──────────────────────────┬─ Knowledge · Home ───────────────────────────────────────────────────┐
│ [Knowledge] Work      «  │ Personal brain                                                       │
│ Personal brain ▾         │                                                                      │
│ + New note               │ ┌──────────────────────────────┐  ┌──────────────────────────────┐   │
│ Home                     │ │ Review                       │  │ Inbox                        │   │
│ Ask                      │ │ 4 notes are worth another    │  │ 2 clips to file.             │   │
│ Library                  │ │ look.                        │  │                              │   │
│ Add                      │ │ [Start review]               │  │ [Open inbox]                 │   │
│                          │ └──────────────────────────────┘  └──────────────────────────────┘   │
│ Recent                   │                                                                      │
│   Which notes cite Ahre… │ Recently changed                                                     │
│   Plan the reading list  │   Zettelkasten                      edited 2 h ago                   │
│   What did I clip about… │   Spaced repetition                 added yesterday                  │
│                          │   Reading list 2026                 edited Mon                       │
│                          │                                                                      │
│                          │ ┌────────────────────────────────────────────────────────────────┐   │
│                          │ │ Ask your brain, or write a note                                │   │
│                          │ │                                                                │   │
│                          │ │ [Ask] Note    ‹model› ▾                          [↑]*          │   │
│                          │ └────────────────────────────────────────────────────────────────┘   │
│ Settings  More  Theme    │                                                                      │
└──────────────────────────┴──────────────────────────────────────────────────────────────────────┘
Review and Inbox are cards. Health shows only when there is a problem, with one action.
```

```text
┌──────────────────────────┬─ Knowledge · Home, empty brain ──────────────────────────────────────┐
│ [Knowledge] Work      «  │ Personal brain                                                       │
│ Personal brain ▾         │                                                                      │
│ + New note               │ Your brain is empty. Write a first note, or bring in notes           │
│ Home                     │ you already have.                                                    │
│ Ask                      │                                                                      │
│ Library                  │ ┌────────────────────────────────────────────────────────────────┐   │
│ Add                      │ │ Write a note                                                   │   │
│                          │ │                                                                │   │
│                          │ │ Ask [Note]                                    [Save]*          │   │
│                          │ └────────────────────────────────────────────────────────────────┘   │
│                          │                                                                      │
│                          │ ┌──────────────────────────────┐  ┌──────────────────────────────┐   │
│                          │ │ Import notes                 │  │ Open another brain           │   │
│                          │ │ ChatGPT, Claude, Notion,     │  │ Use a folder you already     │   │
│                          │ │ Markdown or bookmarks.       │  │ have.                        │   │
│                          │ │ [Import]                     │  │ [Open folder]                │   │
│                          │ └──────────────────────────────┘  └──────────────────────────────┘   │
│                          │                                                                      │
│                          │                                                                      │
│ Settings  More  Theme    │                                                                      │
└──────────────────────────┴──────────────────────────────────────────────────────────────────────┘
```

```text
┌──────────────────────────┬─ Ask ────────────────────────────────────────┬─ Right pane ───────────────────────┐
│ [Knowledge] Work      «  │ What did I note about spaced repetition?     │ Citations                    ×     │
│ Personal brain ▾         │ ──────────────────────────────────────────── │ [1] Spaced repetition              │
│ + New note               │ You review a card just before you would      │     notes/spaced-repetition.md     │
│ Home                     │ forget it, so intervals grow [1]. Your       │     "Each review pushes the        │
│ Ask                      │ reading list pairs it with retrieval         │     next one further out…"         │
│ Library                  │ practice [2].                                │     [Open note]                    │
│ Add                      │ Citations   Copy   Save as note              │ [2] Reading list 2026              │
│                          │                                              │     notes/reading-list-2026.md     │
│ Recent                   │                                              │     [Open note]                    │
│   Which notes cite Ahre… │                                              │                                    │
│   Plan the reading list  │ ┌──────────────────────────────────────────┐ │ Previous exchange included:        │
│   What did I clip about… │ │ Ask a follow-up                          │ │ no   [Include]                     │
│                          │ │ [Ask] Note   ‹model› ▾             [↑]*  │ │                                    │
│                          │ └──────────────────────────────────────────┘ │                                    │
│                          │                                              │                                    │
│                          │                                              │                                    │
│                          │                                              │                                    │
│                          │                                              │                                    │
│                          │                                              │                                    │
│ Settings  More  Theme    │                                              │                                    │
└──────────────────────────┴──────────────────────────────────────────────┴────────────────────────────────────┘
```

```text
┌──────────────────────────┬─ Note ───────────────────────────────────────┬─ Right pane ───────────────────────┐
│ [Knowledge] Work      «  │ Zettelkasten          [Edit]*  ...           │ Links and provenance         ×     │
│ Personal brain ▾         │ notes/zettelkasten.md · note                 │ Links to       3                   │
│ + New note               │ ──────────────────────────────────────────── │   Spaced repetition                │
│ Home                     │ A slip-box keeps one idea per note and       │   Evergreen notes · 1 more         │
│ Ask                      │ links notes to each other, so a              │ Linked from    5                   │
│ Library                  │ question can start anywhere and find its     │   Reading list 2026 · 4 more       │
│ Add                      │ way through the links.                       │ Source   clipped from a web page   │
│                          │                                              │          on 2026-11-02             │
│ Recent                   │ ... (reading font, about 72 characters       │ Created  by you                    │
│   Which notes cite Ahre… │ per line at full width)                      │ Reviewed 2026-11-20 · keep         │
│   Plan the reading list  │                                              │ Privacy  shared                    │
│   What did I clip about… │ ... menu: Open in graph · Focused map ·      │ ▸ Details (path, OKF fields)       │
│                          │ Review now · Copy link · Move to Inbox       │                                    │
│                          │                                              │                                    │
│                          │                                              │                                    │
│                          │                                              │                                    │
│                          │                                              │                                    │
│                          │                                              │                                    │
│                          │                                              │                                    │
│ Settings  More  Theme    │                                              │                                    │
└──────────────────────────┴──────────────────────────────────────────────┴────────────────────────────────────┘
```

```text
┌──────────────────────────┬─ Library ────────────────────────────────────────────────────────────┐
│ [Knowledge] Work      «  │ Library            [Search notes  ( / )        ]                     │
│ Personal brain ▾         │ [List]  Graph  Focused map                                           │
│ + New note               │ Type ▾  Source ▾  Privacy ▾  Changed ▾  Tag ▾                        │
│ Home                     │ ──────────────────────────────────────────────────────────────────── │
│ Ask                      │ Zettelkasten                note · web clip · 2 h ago                │
│ Library                  │ Spaced repetition           note · 1 d ago                           │
│ Add                      │ Reading list 2026           note · Mon                               │
│                          │ Ahrens 2017                 source · ChatGPT export                  │
│ Recent                   │ …                                                                    │
│   Which notes cite Ahre… │                                                                      │
│   Plan the reading list  │ Graph loads the graph library on first open.                         │
│   What did I clip about… │                                                                      │
│ Settings  More  Theme    │                                                                      │
└──────────────────────────┴──────────────────────────────────────────────────────────────────────┘
```

```text
┌──────────────────────────┬─ Add ────────────────────────────────────────────────────────────────┐
│ [Knowledge] Work      «  │ Add                                                                  │
│ Personal brain ▾         │ [Paste text or a link                         ]                      │
│ + New note               │ [Upload files]  [Upload a folder]                                    │
│ Home                     │ ──────────────────────────────────────────────────────────────────── │
│ Ask                      │ Sources                                                              │
│ Library                  │ Conversation exports    ChatGPT, Claude          [Import]            │
│ Add                      │ Bookmarks and Markdown                           [Import]            │
│                          │ Notion export                                    [Import]            │
│ Recent                   │ Live sources   Google Drive, Slack, Linear       [Connect]           │
│   Which notes cite Ahre… │ Email and calendar                               [Import]            │
│   Plan the reading list  │ Connected                                                            │
│   What did I clip about… │   Google Drive · 12 items · checked 1 h ago      [Review]            │
│                          │ #sources opens this page at Sources.                                 │
│ Settings  More  Theme    │                                                                      │
└──────────────────────────┴──────────────────────────────────────────────────────────────────────┘
```

```text
┌─ More (Knowledge) ─────────────────┐  ┌─ Notes ──────────────────────────────────┐
│ Review                             │  │ Every item is also in the palette.       │
│ Inbox                              │  │ Search, Graph and Focused map also open  │
│ Search                             │  │ from Library and from a note. Review and │
│ Graph                              │  │ Inbox are Home cards. Activity is the    │
│ Focused map                        │  │ old Stats page. Export opens Settings →  │
│ Claims                             │  │ Exports.                                 │
│ Activity                           │  │                                          │
│ Accounts                           │  │                                          │
│ Export                             │  │                                          │
└────────────────────────────────────┘  └──────────────────────────────────────────┘
```

### 6.4 Settings

```text
┌──────────────────────────┬─ Settings → Overview ────────────────────────────────────────────────┐
│ ← Back to Knowledge      │ This server                                                          │
│ Settings                 │ Active brain, local service and cache status.                        │
│ [Overview]               │                                                                      │
│ Brain folders            │ Brain      Personal brain · ~/okbrain                                │
│ AI providers             │ Service    running · port 6590                                       │
│ Git sync                 │ Index      up to date · 412 notes                                    │
│ Search and cache         │                                                                      │
│ Maintenance              │ [Run setup again]                                                    │
│ Exports                  │                                                                      │
│ Connections              │ Sections keep their #settings/<section> links. Only the              │
│ Privacy and usage        │ active section mounts its forms.                                     │
│ Advanced operations      │                                                                      │
│                          │                                                                      │
│ Theme                    │                                                                      │
└──────────────────────────┴──────────────────────────────────────────────────────────────────────┘
```

### 6.5 Setup

A full-window stepper at `#setup`, with one decision per screen, visible
progress, and Back and Skip on every step. It opens when the app has no brain
or setup is unfinished, and from Settings → Overview → **Run setup again**. It
takes five screens and at most two typed values.

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ okbrain setup                                                  1 of 5  ●○○○○ │
│                                                                              │
│ Where should your notes live?                                                │
│ A brain is a folder of Markdown files you can open in any editor.            │
│                                                                              │
│ (•) Create a new brain in ~/okbrain                       [Change…]          │
│ ( ) Open a brain folder I already have…                                      │
│                                                                              │
│                                                                              │
│ [Back]  [Skip]                                                   [Continue]* │
└──────────────────────────────────────────────────────────────────────────────┘
Back is disabled on the first step. ~/okbrain is the maintainer's choice. A brain the user already has stays where it is.
```

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ okbrain setup                                                  2 of 5  ●●○○○ │
│                                                                              │
│ How should okbrain reach an AI model?                                        │
│ Notes and search work without one. Ask and Work need one.                    │
│                                                                              │
│ (•) Paste an API key                                                         │
│     Provider [OpenAI ▾]   Key [••••••••••••••••••]    [Check key]            │
│     ✓ The key works. 14 models are available.                                │
│ ( ) Use my ChatGPT plan        Sign in with your ChatGPT account             │
│ ( ) Use a local model          [Look for a local server]                     │
│ ( ) Skip for now                                                             │
│                                                                              │
│ [Back]  [Skip]                                                   [Continue]* │
└──────────────────────────────────────────────────────────────────────────────┘
Typed value 1 of at most 2. The check uses the existing provider check and shows its result inline.
```

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ okbrain setup                                                  3 of 5  ●●●○○ │
│                                                                              │
│ Connect GitHub (optional)                                                    │
│ okbrain lists your repositories and opens pull requests for you.             │
│ The agent never receives the token.                                          │
│                                                                              │
│ 1. [Open the GitHub token page]                                              │
│ 2. Choose "Only select repositories", then set:                              │
│      Contents        Read and write                                          │
│      Pull requests   Read and write                                          │
│      Metadata        Read (GitHub adds it)                                   │
│      Issues          Read (optional, for the issue list)                     │
│      Workflows       Read and write (only for .github/workflows)             │
│ 3. Paste the token  [••••••••••••••••••]               [Check token]         │
│    ✓ Signed in as @you. 14 repositories.                                     │
│                                                                              │
│ [Back]  [Skip]                                                   [Continue]* │
└──────────────────────────────────────────────────────────────────────────────┘
No client ID exists yet, so step 3 asks for a fine-grained token. Typed value 2 of at most 2.
One token per user, stored in per-user application data.
```

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ okbrain setup                                                  3 of 5  ●●●○○ │
│                                                                              │
│ Connect GitHub (optional)                                                    │
│ okbrain lists your repositories and opens pull requests for you.             │
│ The agent never receives the token.                                          │
│                                                                              │
│ [Sign in with GitHub]*                                                       │
│ Then enter this code at github.com/login/device:   WDJB-MJHT  [Copy]         │
│ Waiting for GitHub…                                                          │
│                                                                              │
│ [Back]  [Skip]                                                    [Continue] │
└──────────────────────────────────────────────────────────────────────────────┘
Later, once okbrain has a GitHub App client ID with device flow. Nothing is typed, and only this step changes.
```

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ okbrain setup                                                  4 of 5  ●●●●○ │
│                                                                              │
│ Pick a first project (optional)                                              │
│ [From GitHub]  Local folder                                                  │
│ [Search your repositories                  ]                                 │
│ (•) acme/web-app     pushed 2 h ago                                          │
│ ( ) acme/api         pushed 3 d ago                                          │
│ Branch [main ▾]                                                              │
│                                                                              │
│ The agent asks for consent before its first task in this project.            │
│                                                                              │
│ [Back]  [Skip]                                                   [Continue]* │
└──────────────────────────────────────────────────────────────────────────────┘
```

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ okbrain setup                                                  5 of 5  ●●●●● │
│                                                                              │
│ You're ready                                                                 │
│                                                                              │
│ ┌────────────────────────────────┐  ┌────────────────────────────────┐       │
│ │ Save a note                    │  │ Start a coding task            │       │
│ │ Write a first note in          │  │ Ask the agent to change        │       │
│ │ Personal brain.                │  │ acme/web-app.                  │       │
│ │                                │  │                                │       │
│ │ [Save a note]                  │  │ [Start a coding task]          │       │
│ └────────────────────────────────┘  └────────────────────────────────┘       │
│                                                                              │
│ Brain ~/okbrain · AI OpenAI · GitHub @you · Project acme/web-app             │
│ Change any of these in Settings. Run setup again from Settings → Overview.   │
│                                                                              │
│ [Back]  [Skip]                                                               │
└──────────────────────────────────────────────────────────────────────────────┘
Back and Skip on every step. Progress is saved after each step, so setup resumes after a restart.
```

### 6.6 Palette and shortcuts

```text
┌─ Command palette · Cmd/Ctrl+K ───────────────────────────────────────┐
│ > new                                                                │
│ ──────────────────────────────────────────────────────────────────── │
│ Actions                                                              │
│   New session                       Work        Cmd+N (Mac app)      │
│   New note                          Knowledge                        │
│   New project…                      Work                             │
│ Go to                                                                │
│   Settings → AI providers                                            │
│   Library                                                            │
│ Sessions                                                             │
│   Fix the flaky date test           web-app · ~ Working              │
│ Notes                                                                │
│   New ideas for the reading list    edited Mon                       │
└──────────────────────────────────────────────────────────────────────┘
A popover combobox, not a dialog. It lists actions, every route and settings section, More items, sessions and notes.
```

```text
┌─ Right pane · Cmd/Ctrl+/ ──────────────────────────────────┐
│ Keyboard shortcuts                                 ×       │
│ Send                   Enter · Cmd/Ctrl+Enter              │
│ New line               Shift+Enter                         │
│ Queue while working    Alt+Enter                           │
│ Stop                   Esc                                 │
│ New session            Cmd/Ctrl+N (Mac app) · palette      │
│ Command palette        Cmd/Ctrl+K                          │
│ Toggle Changes         Cmd/Ctrl+Shift+D                    │
│ Toggle Commands        Ctrl+`                              │
│ Focus file filter      Cmd/Ctrl+P                          │
│ Search notes           /                                   │
│ Shortcuts              Cmd/Ctrl+/                          │
│ Close the right pane   Esc (when it has focus)             │
└────────────────────────────────────────────────────────────┘
```

## 7. States

Every error names one recovery action. Status appears beside the control that
caused it. A dash means the state cannot occur on that screen.

| Screen | Empty | Loading | Streaming | Needs approval | Interrupted | Error | Offline | No key | Read-only |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Work sidebar | "No sessions yet" under the project | Last list, then refresh | Row shows ~ Working | Row shows ! Needs approval, and the window title too | Row shows ‖ Interrupted | Row keeps its status. The thread shows the error | Status line at the bottom: **Retry now** | — | Rows open read-only |
| Thread and composer | Composer and suggestions | "Loading the session…" | Batched rows and text | Approval prompt takes focus | Interrupted row: **Continue** | Error row: **Retry** | Status above the composer: **Retry now**. Text stays | Composer replaced: **Add key** | Composer replaced: **Open Settings** |
| Changes | "No changes yet" | "Loading changes…" | Updates after each edit | Apply and publish wait | Partial diff stays reviewable | Apply check failed: names the file, **Check again** | Actions disabled with the reason | — | View only |
| Checks | "No checks yet" with **Run recorded checks** | "Loading checks…" | A running check shows its time | A check command can need approval | Interrupted check row | Failed check: **Output** | Disabled with the reason | — | View only |
| Commands | "No commands yet" | "Loading commands…" | Output tail updates | Waiting command shown | "It was not run again" | Exit code and output | Disabled with the reason | — | View only |
| Context | "Nothing read yet" | "Loading context…" | Grows as the agent reads | — | Keeps what was read | Map unavailable: **Import code map** | Last known | — | View only |
| Consent | — | "Checking the project…" | — | — | — | Provider check failed: **Change** | **Retry now** | **Add key** | Not shown |
| New project | No token: **Add a GitHub token**, or a URL field | "Loading repositories…" | Clone progress | — | Clone resumes or restarts | Clone failed: **Try again** | **Retry now** | — | Not shown |
| Knowledge Home | Empty-brain state | Cards say "Loading…" | — | — | — | Card error: **Try again** | Status line: **Retry now** | Ask mode: **Add key**. Note mode works | Note mode disabled: **Open another brain** |
| Ask | "Ask about your notes once you have some": **Add notes** | "Loading the conversation…" | Answer streams, citations at the end | — | Partial answer: **Ask again** | Provider error: **Retry** | **Retry now** | **Add key**, or search instead | Ask works. Saving an answer is disabled |
| Library | "No notes yet": **Write a note** | "Loading notes…" | — | — | — | Index error: **Rebuild index** | **Retry now** | — | Read works |
| Note | — | "Loading the note…" | — | — | — | Missing note: **Back to Library** | **Retry now** | — | **Edit** hidden with the reason |
| Add and Sources | — | "Loading sources…" | Import progress | Importing a source needs review, as today | Import resumes | Import failed: **Show skipped items** | **Retry now** | — | Disabled: **Open another brain** |
| Setup | — | "Checking…" | Clone progress on step 4 | — | Resumes at the saved step | Inline check result: **Check again** | **Retry now** | Step 2 offers Skip | Step 1 offers **Open a brain folder** |
| Palette | "No matches" | — | — | — | — | — | Local items only | — | Write actions hidden |
| Settings | — | Section says "Loading…" | Job progress | — | — | Inline error: one action | **Retry now** | AI providers: **Add key** | Read-only notice, as today |

```text
┌─ Empty · project, no sessions ─────────────────────────────────────┐
│ Sidebar: web-app with no rows and "No sessions yet".               │
│ Main: the composer and three suggestion chips (above).             │
└────────────────────────────────────────────────────────────────────┘

┌─ Loading ──────────────────────────────────────────────────────────┐
│ Fix the flaky date test                                            │
│ Loading the session…                                               │
│ The sidebar and composer stay usable; nothing blocks input.        │
└────────────────────────────────────────────────────────────────────┘

┌─ Streaming ────────────────────────────────────────────────────────┐
│ ▸ Running bun test · 6 s                                           │
│ The test builds dates in local time, so the Windows runner…▌       │
│ Text arrives in batches of at most every 100 ms.                   │
└────────────────────────────────────────────────────────────────────┘

┌─ Needs approval ───────────────────────────────────────────────────┐
│ ! Needs approval · Run this command?  (prompt shown above)         │
│ Window title: Needs approval · Fix the flaky date test — okbrain   │
└────────────────────────────────────────────────────────────────────┘

┌─ Interrupted ──────────────────────────────────────────────────────┐
│ ‖ okbrain restarted while this command ran:                        │
│   $ bun test                                                       │
│   It was not run again.                          [Continue]        │
└────────────────────────────────────────────────────────────────────┘

┌─ Error ────────────────────────────────────────────────────────────┐
│ ! The provider refused the request: rate limit reached (429).      │
│   Nothing was lost.                                 [Retry]        │
└────────────────────────────────────────────────────────────────────┘

┌─ Offline ──────────────────────────────────────────────────────────┐
│ Lost the connection to okbrain. Reconnecting…   [Retry now]        │
│ Send waits for the connection; your text stays in the composer.    │
└────────────────────────────────────────────────────────────────────┘

┌─ No key ───────────────────────────────────────────────────────────┐
│ Add an AI key to start a task.                    [Add key]        │
│ Replaces the composer. Opens Settings → AI providers inline.       │
└────────────────────────────────────────────────────────────────────┘

┌─ Read-only ────────────────────────────────────────────────────────┐
│ This server is read-only, so tasks can't start here.               │
│ You can read sessions and diffs.          [Open Settings]          │
└────────────────────────────────────────────────────────────────────┘
```

```text
┌─ Empty ────────────────────────────────────────────────────────────┐
│ Library: "No notes yet."                   [Write a note]          │
│ Ask: "Ask about your notes once you have some." [Add notes]        │
└────────────────────────────────────────────────────────────────────┘

┌─ Loading ──────────────────────────────────────────────────────────┐
│ Library: "Loading notes…" in place of the list.                    │
└────────────────────────────────────────────────────────────────────┘

┌─ Streaming ────────────────────────────────────────────────────────┐
│ Ask: the answer streams; citations fill the pane at the end.       │
└────────────────────────────────────────────────────────────────────┘

┌─ No key ───────────────────────────────────────────────────────────┐
│ Ask: "Add an AI key, or search your notes."     [Add key]          │
│ Note mode keeps working.                                           │
└────────────────────────────────────────────────────────────────────┘

┌─ Error ────────────────────────────────────────────────────────────┐
│ Note: "Couldn't save. The brain folder is not writable."           │
│                                              [Open folder]         │
└────────────────────────────────────────────────────────────────────┘

┌─ Offline ──────────────────────────────────────────────────────────┐
│ "Lost the connection to okbrain. Reconnecting…" [Retry now]        │
└────────────────────────────────────────────────────────────────────┘

┌─ Read-only ────────────────────────────────────────────────────────┐
│ "This brain is read-only."          [Open another brain]           │
│ Note mode is disabled with that reason; Ask still works.           │
└────────────────────────────────────────────────────────────────────┘
```

## 8. Agent core and safety model

Phase 1 builds this with no interface, in new files under
`src/core/coding/agent/`. It follows upstream examples 26 (coding agent), 27
(plan mode), and 29 (sandbox per conversation).

**Isolated copies.** Each session runs `git worktree add -b okb/<slug>` from
the checkout's current commit into per-user application data
(`coding/agent/<project>/worktrees/<session>`), and that folder is the
conversation's `cwd`. The session records its base commit. Changes come from
the worktree's own index, so the user's index is untouched. Archive keeps the
worktree. Delete removes the worktree and its branch.

**Confined environment.** An okbrain `ExecutionEnv` wraps `NodeExecutionEnv`.
Every path is canonicalised before use: `~` and absolute paths outside the
copy are refused, `..` cannot escape, and symlinks are resolved with
`realpath` (the parent's, for a new file) and checked again. A path must fall
inside the permitted directories and must not match `excludedPath`
(`repository-context.ts` L107). Comparisons are case-insensitive on macOS and
Windows. A refusal returns a tool error that names the rule, and the thread
shows it as a refused row. File tools therefore cannot read or write lock
files, `node_modules`, build output, or secrets. A command the user approves
can still change them, and the diff shows it.

**Command policy.** A `hook(ToolTask, { beforeTool })` on `bash` applies the
project's policy.

- Ask before commands, the default: the hook writes a pending approval with
  the command, folder, reason, and tool call ID to a durable document in the
  conversation, as example 27 keeps `app.plan`. It then waits for the
  decision. The approval is keyed to Pi's tool task, which survives a
  restart, so a provider that reuses call IDs cannot run a new command under
  an earlier answer. **Allow once** runs it. **Always allow for this project** also
  saves the exact command in the project's settings, and a saved command runs
  without asking under this policy and the next. **Deny** returns the note as
  the tool result.
- Allow approved commands: a saved command, or a test, type check, or lint
  check the map import recorded, runs on an exact match. Anything else asks.
  An approved check still runs project code that the agent can edit, on the
  host, and the consent screen says so.
- Automatic: offered only when the Docker worker is configured. Each command
  runs in the worker image with only this worktree mounted read-write, plus
  the existing hardening flags (`docker-worker.ts` L45–51: read-only root,
  dropped capabilities, no new privileges, process, CPU, and memory limits,
  and the configured network).
- In every mode the hook refuses publishing commands such as `git push`.

Edits need no approval, because they land only in the isolated copy. A
restart re-runs the hook, which finds the pending record and shows the same
prompt again. Phase 1 confirmed that a hook may wait for a long time. Closing
the harness while the hook waits ends that attempt without a write, so the
CLI exits with the approval pending, and the next process runs the hook
again, finds the answered record, and continues. Until the container worker
is connected, the Automatic policy is refused with that reason.

**Scrubbed shell.** `bash` runs with `inheritEnv: false` and an allowlisted
environment: `PATH`, `LANG` and `LC_*`, `TERM`, `SHELL`, `USER`, `LOGNAME`, a
per-project `HOME`, a per-session `TMPDIR`, `GIT_TERMINAL_PROMPT=0`,
`GIT_CONFIG_NOSYSTEM=1`, and a `GIT_CONFIG_GLOBAL` file without credential
helpers. Provider keys, GitHub tokens, `SSH_AUTH_SOCK`, cloud credentials,
and the okbrain server token never reach it. A test asserts that the shell
sees none of them.

**Modes and tools.** Agent gets `read`, `write`, `edit`, and `bash`, plus the
read-only map tools. Plan gets `read`, the map tools, and `submit_plan`, which
ends the turn as in example 27. **Approve plan and run** switches the session
to Agent with the plan as its checklist. Ask gets `read` and the map tools.
The map tools are modelled on `approved-source-tool.ts`: search within the
fixed budget, facts, recorded checks, and the last commit, each with bounded
output and `replay: "safe"`.

**Recovery.** `read` and the map tools are wrapped with `replay: "safe"`. An
interrupted `write`, `edit`, or `bash` call surfaces as interrupted and never
runs twice. A test kills the process during a command and checks that the
resumed run does not repeat it.

**Scope and entry points.** A new `code_agent` operation sits beside
`code_run` in `src/core/operations.ts` (L1278). Like `code_run` it is
`localOnly`, so MCP and API discovery never list it. The CLI drives it, and
tests drive it with the faux provider through a Bun preload, so the shipped
binary has no provider switch. The app uses new owner-only project routes for
start, message, approval, abort, diff, discard, apply, and publish. Phase 1
adds every route but apply and publish under `/api/coding/agent/`, which
needs the `x-okb-token` header. Apply and publish come with the Work
interface. Team tokens and MCP callers are refused, and tests cover both.

**Event stream.** An owner-only `GET` route relays `watchEvents` batches as
server-sent events for one open session. On reconnect it sends a fresh
snapshot, as `watchEvents` does when a client falls more than 100 events
behind. The browser opens one stream at a time, with no polling and no
heartbeat on the local connection. The Work run, import, and evaluation
polling loops move to this stream in phase 3.

**Apply and publish.** Changes come from `git diff` against the base commit
in the worktree. Apply reuses `approved-patch.ts` (L334–402) to check and
apply the reviewed diff to the user's checkout and writes its receipt.
Publish reuses the GitHub approvals. Checks the agent runs are recorded under
the agent's actor.

**Orchestration.** Each work order in `orchestrator.ts` gets its own confined
worktree and tool set. Fan-out stays the exception, as the map's evidence
rules already require.

**Knowledge.** A Pi extension gives a multi-step Ask tools that call existing
read operations through `runOp` with an untrusted, read-only context, on
providers Pi supports. The gateway, local models, and the ChatGPT plan route
are unchanged. There is no bridge between brains and coding projects.

## 9. Loading plan

`index.html` loads 19 scripts (1,123,723 bytes) before Knowledge Home is
interactive. Phase 2 adds a loader that injects a group's scripts the first
time its route opens and shows the route's loading state meanwhile. A failed
load shows "Couldn't load this view" with **Try again**.

| Group | Scripts | Bytes | Loads on |
| --- | --- | ---: | --- |
| Startup | `okb.js`, `safe-markdown.js`, `render.js`, `knowledge.js`, `app.js`, plus the new shell and loader | 264,682 + shell | First paint |
| Markdown | `marked.js` | 42,883 | First rendered note or answer |
| Graph | `cytoscape.js`, `graph-view.js` | 444,689 | `#graph` |
| Work | `coding.js`, `coding-standalone.js`, `coding-evaluation.js`, `github.js`, new Work files | 312,917 + new | `#coding` |
| Sources | `notion.js`, `live-sources.js` | 17,173 | Add → Sources, `#sources` |
| Accounts | `accounts.js` | 14,362 | `#accounts`, `#ask-plan`, Settings → AI providers |
| Settings-only | `mcp-settings.js`, `advanced-settings.js` | 12,156 | Settings → Connections, Settings → Advanced operations |
| Focused map | `focused-map.js` | 5,880 | `#map` |
| Computation | `computation.js` | 8,981 | A computation note |
| Setup | new setup files | new | `#setup` |

The startup group is about 265 KB plus the shell, against the 400 KB budget,
so `marked.js` could stay eager if measurement favours it. Three details
need care:

- `app.js` reads `renderFocusedMap`, `renderAccounts`, and `renderPlanAsk` when
  it builds the route table, and calls `mapHref` and `renderProviderKeys`.
  Phase 2 moves `mapHref` into the startup set and wraps those routes in the
  loader.
- `tests/api.test.ts` L166 expects `advanced-settings.js` in the page. It will
  check that `GUI_ASSETS` serves the file instead.
- The team page keeps loading its own scripts through `teamAssets`.

Glyphs such as ✓ and → in the current markup make Home download the 76.6 KB
Recursive font as a fallback. Icons from the SVG helper avoid that download.

**Built in phase 2.** `shell.js` holds the loader (`okbLoad`). The startup
set is eight scripts, 346,880 B: `okb.js`, `icons.js`, `marked.js`,
`safe-markdown.js`, `render.js`, `knowledge.js`, `shell.js`, and `app.js`.
`marked.js` stayed eager, because the set fits the budget and a note renders
without a second request. First use loads Work in 312,302 B, Graph 444,689
B, Sources 17,173 B, Accounts 14,362 B, Settings-only 12,156 B, Focused map
5,822 B, Computation 8,981 B, and Setup 44,969 B with its stylesheet.
`mapHref` moved into `app.js`, so the route table builds map links without
`focused-map.js`. The asset test reads the loader's list, checks that every
file in it is served, and checks that no deferred file is in the page. Home
still downloads the Recursive fallback for the text glyphs left in the views,
which phases 3 to 5 replace.

## 10. Baselines

Measured on 2026-12-04 at `e8c6f80` with the compiled `bin/okb` serving a copy
of `bundles/example`, in Playwright's Chromium on Linux. Load figures are
medians of seven cold loads of Knowledge Home. The sweep covers 31 screens at
1440, 900, and 375 px. The throttled figure uses 4× CPU slowdown. The phase 0 scripts stayed out of
that pull request. Phase 2 added `scripts/measure-interface.ts`, which
measures the Lightweight budgets the same way and exits non-zero when one is
missed, so every interface pull request reports the same figures. Its
Phase 2 column below was measured on 2026-12-04 on the phase 2 branch.

**Lightweight**

| Budget | Baseline | Phase 2 | Target |
| --- | --- | --- | --- |
| Script requested before Knowledge Home is interactive | 1,123,723 B in 19 requests | 346,880 B in 8 requests | ≤ 400,000 B |
| Own interface JavaScript (`src/gui/*.js`) | 617,135 B | 694,849 B | ≤ 740,562 B (+20%) |
| Own interface CSS (`src/gui/*.css` and `tokens.css`) | 71,835 B | 83,865 B | ≤ 86,202 B (+20%) |
| Shared viz helpers in `src/core/viz/` (`okb.js`, `render.js`, `safe-markdown.js`, `graph-view.js`) | 28,377 B | 28,377 B | Reported, not budgeted |
| CSS served to Home | 86,335 B | 92,468 B | Reported |
| Fonts downloaded on Home | 272,868 B, including the Recursive fallback | 272,868 B, still with the fallback | Reported. Drop the fallback |
| Time to interactive, Knowledge Home | 138 ms median (DOMContentLoaded 111 ms) | 101 ms median (DOMContentLoaded 74 ms) | ≤ 500 ms |
| Time to interactive, 4× CPU slowdown | 512 ms median | 410 ms median | Reported, aiming under 500 ms |
| Server ready after launch | 358 ms | 347 ms | Reported |
| Longest main-thread task during load | 0 ms (no task over 50 ms) | 0 ms | ≤ 50 ms |
| Route change inside a workspace | 453 ms median, 555 ms max at 1440 px. Input is swallowed during the transition | 28 ms median, 40 ms max, no task over 50 ms. No view transition, so input is never blocked | ≤ 150 ms, CSS only, input never blocked |
| Typing in the composer while a run streams | Not measurable: no live stream today | Not measurable until the thread streams in phase 3 | No input delay or task over 50 ms during a 500-step faux run |
| Thread update rate | Not applicable: Work polls every 1–1.2 s during a run | Not applicable until phase 3 | At most every 100 ms |
| 500-step thread scroll | Not measurable | Not measurable until phase 3 | No frame over 50 ms during a scripted scroll |
| `setInterval` in `src/gui` | 0 | 0 | 0 |
| Requests and long tasks while idle for 15 s, Home and Work | 0 and 0 | 0 and 0 | 0 and 0 |
| Polling loops while work is active | 7 `setTimeout` loops: Work runs (`coding.js` L2546, `coding-standalone.js` L256 and L808), map import (`coding.js` L2832), evaluation (`coding-evaluation.js` L557), maintenance jobs (`app.js` L2858), and a 15 s refresh of an open Settings panel (`app.js` L3612). The ChatGPT sign-in also waits in a 1 s loop (`accounts.js` L138) | Unchanged. Setup’s ChatGPT sign-in waits in the same 1 s loop as `accounts.js` | Work, import, and evaluation move to the one stream. The others are reviewed in phase 5 |

**Clean**

| Rule | Baseline | Target |
| --- | --- | --- |
| Primary buttons per screen | 0–2 across the 31 Knowledge and Settings screens (2 on Sources and Brain folders). Work with a project: 3 at 1440 px, 2 at 900 and 375 px | At most 1 |
| Accent colours | 1 (`--accent`, blue in both themes) | 1 |
| Surface levels | 4 (`--surface`, `--plane`, `--raised`, `--code-bg`) | ≤ 3 |
| Gradients | 1 (`style.css` L95) | 0 |
| Decorative shadows | 4 `box-shadow` rules (`style.css` L220, L314, L385, L425) | 0 |
| Distinct font sizes | 18 rendered. 20 distinct `font-size` values in CSS | Token scale only, two sizes in a thread |
| Hard-coded values in CSS | 23 hex colours, 559 `px` values, and every `font-size` | Tokens only, apart from hairlines |
| Dialogs | 3: Projects (`coding.js` L3561), Compare review results (L1757), the narrow Knowledge sidebar (`knowledge.js` L118) | New project, consent, and destructive confirmations only |
| Icons | 14 (9 from `workspaceIcon` and 5 inline rail SVGs), plus text glyphs | ≤ about 30, all from one helper |
| Badges and counters | Tab counts in the Work inspector (`.work-count`) | Session status only |
| Primary navigation items | 16 links and a 5-item rail | ≤ 5 per workspace |
| Controls without an accessible name | 0 on all 31 screens at 3 widths | 0 |
| Targets under 24 px | Up to 15 per screen (Sources at 1440 px) | 0, and 44 px on touch |
| Horizontal overflow at 375 px | 0 | 0 |

Phase 2 changed the shell, not the views, so phase 5 re-measures these rules
on every screen. In the shell, the sidebar shows four Knowledge links or two
Work links, with the rest under **More**. The rail and its inline SVGs are
gone, and the shell's icons come from `icons.js`. The palette is a popover
and setup's folder list is inline, so phase 2 adds no dialog. The 96
screenshots of the changed screens, at 1440, 900, and 375 px in both themes,
show no control without an accessible name and no horizontal overflow.

**Work view with one project** (the screen phase 3 replaces)

| Measure | 1440 px | 900 px | 375 px |
| --- | ---: | ---: | ---: |
| Time to render | 98 ms | 103 ms | 111 ms |
| DOM nodes | 856 | 856 | 856 |
| Buttons in the DOM, visible | 73, 32 | 73, 30 | 73, 22 |
| Inputs in the DOM, visible | 83, 24 | 83, 24 | 83, 21 |
| `details` elements | 23 | 23 | 23 |
| Visible primary buttons | 3 | 2 | 2 |
| Visible headings and summaries | 21 | 21 | 16 |

Work with no project mounts in 34 ms (median) and shows the registration form
with a typed absolute path. All runs had zero page errors, zero 5xx
responses, and no requests outside the local server.

## 11. Phases and checks

One pull request per phase. New interface code goes in new files, registered
in `GUI_ASSETS` (`src/api.ts` L116) and `src/gui/assets.d.ts`, and in
`teamAssets` (L1090) when the team page needs it. A file goes in `index.html`
only if the first screen needs it.

1. **Agent core, no interface.** Worktree manager, confined environment,
   command policy, scrubbed shell, map tools, recovery, `code_agent`, and the
   event stream. Tests modelled on `tests/coding.durable.test.ts`: a path
   outside the copy, an excluded file, and an unapproved command are refused;
   the shell sees no credential; a run killed mid-command resumes without
   repeating it; team and MCP callers cannot start a run.
2. **Shell and setup.** The shared shell, switch, palette, shortcuts sheet,
   icon helper, breakpoints, loader, and `#setup` with an owner-only
   `GET /api/setup` that reports readiness. Setup reuses `/api/brains`,
   `/api/provider-keys`, `/api/plan/*`, and `/api/coding/projects`. Existing
   views render inside the shell unchanged.
3. **Work interface.** The screens above, New project (GitHub list with the
   saved token and `createCodingGitHubCheckout`, or the macOS panel and an
   owner-only folder picker in a browser), defaults for title, folders, and
   model, and the owner's fallback to the saved per-user provider key under
   the rule at `project-control.ts` L580.
4. **Knowledge interface.** Five sidebar items, the Ask and Note composer, the
   right pane, and an index built after the first save without any provider
   call. All 20 routes, the ten settings sections, and the `data-via` and
   `data-rank` attributes stay.
5. **Finish.** Keyboard, 375 px, theme, and reduced-motion passes. Delete
   unused styles and code, re-measure, and add Work tasks to
   `docs/USABILITY.md` with the existing labels and event kinds. Update
   README, both guides, CONTEXT.md, and ROADMAP.md.

Every interface pull request runs `bun install --frozen-lockfile`,
`bun run typecheck`, `bun test`, and `bun run build`, and drives the compiled
`bin/okb` in Chromium as `.claude/skills/verify/SKILL.md` describes. It
attaches screenshots of each changed screen at 1440, 900, and 375 px in both
themes, runs a keyboard-only pass, checks the accessibility snapshot for
unnamed controls, confirms zero page errors and 5xx responses, and reports the
budgets in [Baselines](#10-baselines).

## 12. Sources

- Pi Durable 1.0.0: `README.md` L124–306 and L351–444, `dist/env/index.d.ts`,
  `dist/tools/bash.d.ts`, `dist/harness/types.d.ts` L515–545, and upstream
  examples 26, 27, and 29 at tag `v1.0.0`.
- [Claude Code desktop](https://code.claude.com/docs/en/desktop.md), read in
  part: the **+ New** session button, Esc to stop, Enter to steer a running
  turn, line comments sent with `Cmd/Ctrl+Enter`, `Cmd/Ctrl+Shift+D` for the
  diff pane, ``Ctrl+` `` for a pane, and `Cmd/Ctrl+/` for shortcuts.
- [Codex app features](https://developers.openai.com/codex/app/features)
  could not be reached from the environment that wrote this plan. The Codex
  conventions follow the maintainer's table.
- [WCAG 2.1](https://www.w3.org/TR/WCAG21/) at level AA.
