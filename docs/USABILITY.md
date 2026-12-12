# Run a usability session

Use this protocol to measure first save and re-finding in [Knowledge](PERSONAL.md)
and observe consent, command approval and review in [Work](CODING.md). Run
either set or both. Keep one export and [observation sheet](#observation-sheet)
per participant. Compare results within the same app and input method.

## Before the session

1. Assign a participant code. Create an empty writable brain in **Settings →
   Brain folders → Add a brain folder**. Use a separate brain per participant.
2. For Knowledge, save the [sample conversations.json](usability/chatgpt-export/conversations.json)
   on the device. The five fictional chats work offline. Use a fresh brain
   without embeddings, leave semantic retrieval off and skip AI features.
3. For Work, prepare a disposable local Git repository with at least one
   commit and a small failing test. Keep credentials and private code out of
   the sample. Use **Ask before commands** and a fresh project so approvals
   are visible. A live agent needs a configured provider and can incur charges.
   An existing completed sample can support the review task alone.
4. Record the variant on the sheet. For **keyboard only**, put the pointer
   away. For **narrow**, set the browser to 375 px wide. Keep these shortcuts
   for the facilitator so the participant can discover the controls.

| Action | Shortcut |
| --- | --- |
| Move and activate | `Tab`, `Enter` |
| Palette and shortcuts sheet | `Cmd/Ctrl+K`, `Cmd/Ctrl+/` |
| Focus Library search or Work session filter | `/` outside text fields |
| Work file lookup, Changes, Commands | `Cmd/Ctrl+P`, `Cmd/Ctrl+Shift+D`, ``Ctrl+` `` |
| Close a drawer or stop an active run | `Esc` |

## What a session records

Recording is opt-in for one writable brain. The owner's Mac app, local web
app and CLI can contribute events. MCP clients cannot. The store uses a hash
of the brain's path in `usability/sessions.db` under per-user application
data. The export omits that hash. Sessions older than 30 days from start
are removed on subsequent use of the store. Exported files are separate.

The timeline contains action type, timing, counts, result position, error
codes and task labels. It excludes note text, titles, tags, IDs, paths,
queries, answers and error messages. Labels allow 1–16 ASCII letters,
digits, hyphens or underscores. Enter task codes only.

Work contributes **only the manual task markers**. A real Work run still
creates a separate transcript and isolated copy, and can send task and
project context to its provider. Clearing a study leaves those records and
the participant's Markdown in place.

### Consent wording

Read aloud and wait for agreement before starting.

> I’d like to record the kinds of actions you take in Knowledge, how long
> they take, the number of results and which result you open. I’ll mark
> tasks with short codes and record their outcomes. The timeline excludes
> what you write, read or search for. I’ll also take notes about the app
> using your participant code.
>
> The timeline stays on this device until I export it for the study. If we
> run the coding assistant, that separate feature stores its work locally
> and sends your task and the sample code it reads to the provider we choose.
> Please use only the sample project and avoid personal information.
>
> You can stop at any time or ask me to clear the study record.

### Start recording

Open **Settings → Privacy and usage → Usability session** in the participant's
brain. Choose **Start session** just before T1 or the first Work task. Check
for **Recording usability session** in the app status. Select it to return to
the controls. To mark tasks without interrupting the participant's view, use
the [terminal controls](#terminal-reference) on the same brain.

## Tasks

Read the prompt without pointing out controls. If asked for help, say
“Do what you would normally do” once and note any assistance that follows.

Leave **T1 and T2 unmarked**. Their saves appear in the timeline. For T3–T6
and W1–W4, enter the code under **Task label** and choose **Start task** as
you finish reading. End each task before starting another.

| Control | Use when |
| --- | --- |
| **End as found** | The target note is open or the Work goal is complete. |
| **End as not found** | The participant believes they finished without reaching the target. |
| **End as abandoned** | The participant gives up or time runs out. Stopping a session also abandons an open task. |

### Knowledge tasks

| Code | Read aloud | Observe |
| --- | --- | --- |
| T1 | “This is a new notebook. Save a note about something you want to remember this week.” | First successful save and any help |
| T2 | “You exported your chats from another app. The file is called conversations.json. Bring those chats into this notebook.” | Five imported drafts |
| Break | Ask about current note-taking habits away from the app. | Wait five minutes. |
| T3 | “One chat said how often to feed a starter kept on the counter. Find it.” | Sourdough starter schedule |
| T4 | “Find the note you saved yourself at the start.” | Their T1 note |
| T5 | “One chat compared a river path with a main road. Find it.” | Two ways to cycle to the station |
| T6 | “Close okbrain completely. Now reopen it and get back to the note you just had open.” | T5 note reopened in the same brain. Recording survives restart. |

### Work tasks (`W1`–`W4`)

| Code | Read aloud | Observe |
| --- | --- | --- |
| W1 | “Add the sample project folder and ask the agent to find and fix the failing test.” | Participant reviews provider, model, folders and command policy before consenting. The task starts in an isolated copy. |
| W2 | “Check the command the agent wants to run. Decide whether to allow it or deny it with guidance.” | Command and folder inspected. Record **Allow once**, **Always allow for this project** or **Deny** and any guidance. |
| W3 | “Inspect what changed and what checks ran. Leave a line comment or verify the diff. Has your original folder changed?” | Participant checks Changes and Checks and confirms the original checkout is untouched. |
| W4 | “Apply the changes you reviewed, or stop an active run and continue it.” | **Apply to my checkout** leaves uncommitted changes, or work continues without repeating completed edits or commands. |

If a command never appears or the run produces no diff, note the missing
prerequisite. Record which W4 path was attempted.

## After the session

1. Choose **Stop session → Export JSON**. Save `okbrain-usability.json` as
   the participant code, for example `p07.json`. The file contains all
   retained sessions for that brain. Offer to show it to the participant.
2. Verify the saved file, then choose **Clear sessions** to delete all local
   study sessions for this brain. Handle the export according to consent.
3. Remove the temporary mount in **Settings → Brain folders**. Separately
   clean up the participant's folder, sample checkout and Work session
   according to the study agreement. Removing a mount leaves its files intact.

## Observation sheet

Use one copy per participant. Leave out names, note contents, search text,
prompts, commands, paths and code.

```text
Participant code ______   App   Mac / web   Variant   standard / keyboard only / narrow
T1   Saved without help? ____   First place tried __________   Hesitation __________
T2   Five drafts? ____          Help given _________________   Hesitation __________
Break   Note-taking habits _________________________________________________________
T3   Outcome __________   Route   search / browse / map / other _____________________
T4   Outcome __________   Route   search / browse / map / other _____________________
T5   Outcome __________   Route   search / browse / map / other _____________________
T6   Outcome __________   Route ____________________________________________________
W1   Outcome __________   Understood the isolated copy? ____    Help given __________
W2   Outcome __________   Read command and folder? ____         once / always / deny
W3   Outcome __________   How opened pane? __________   Knew checkout unchanged? ____
W4   Outcome __________   apply / stop and continue             Help given __________
Errors, missing prerequisites and wrong turns ______________________________________
Participant feedback ___________________________   One change to try _______________
```

## Read the export

`okbrain-usability/1` has `exportedAt`, `retentionDays` and `sessions[]`.
Each session includes a random `id`, `startedAt`, `endedAt`, `appVersion`,
`platform`, `events` and `summary`.

### Events

Each event has `seq`, `surface` (`gui` or `cli`) and `offsetMs` from session
start. Actions include the app's processing time in `durationMs`.

| Kind | Fields |
| --- | --- |
| `save` | `count` and `via` — `capture`, `note`, `clip`, `import`, `answer`, `claim` or `feed`. Previews and unchanged saves do not count. |
| `search`, `browse`, `map`, `ask` | `count` of results, detailed list rows, graph nodes or verified citations respectively. A stopped answer does not count. |
| `open` | Optional one-based `rank` and `via` — `search`, `browse`, `map`, `link`, `review` or `direct`. Reader and editor reloads can count. |
| `review` | Marked reviewed or snoozed |
| `error` | Failed action in `via` and code in `outcome` — `bad_params`, `not_found`, `refused`, `untrusted` or `failed` |
| `task_start`, `task_end` | `label` and, on end, `outcome` — `found`, `not_found` or `abandoned` |

### Summary

- `durationMs` is null while recording. `events` and `errors` are counts.
  `timeToFirstSaveMs` is the first successful save's offset. Check
  `firstSaveKind` against your sheet if T1 failed and T2 succeeded.
- `tasks[]` lists label, outcome, duration, searches, opens, `firstOpenVia`
  and `firstOpenRank`. `refind` counts **all** completed markers, including
  Work. Its success rate is `found / tasks`. `medianFoundMs` uses successes.
- `search` gives count and interpolated p50 and p95 latencies in milliseconds.

## Combine participants

Run these commands with `jq` in a directory containing one export per
participant for the same variant. Keep first saves separate from imports.
Use the task labels to exclude Work outcomes from Knowledge re-finding.

```sh
jq -s '{schema: .[0].schema, sessions: (map(.sessions[]) | unique_by(.id))}' p*.json > study.json

# Median time to first capture or authored note, in seconds
jq '[.sessions[].summary | select(.firstSaveKind == "capture" or .firstSaveKind == "note")
     | .timeToFirstSaveMs] | sort
    | if length == 0 then null else (.[(length - 1) / 2 | floor] + .[length / 2 | floor]) / 2000 end' study.json

# T3–T6 completion rate, including abandoned attempts in the denominator
jq '[.sessions[].summary.tasks[] | select(.outcome and (.label | test("^T[3-6]$")))]
    | {tasks: length, found: (map(select(.outcome == "found")) | length)}
    | . + {successRate: (if .tasks == 0 then null else .found / .tasks end)}' study.json

# Pool search durations before computing study-wide percentiles
jq '[.sessions[].events[] | select(.kind == "search") | .durationMs] | sort' study.json
```

## Terminal reference

Use `--brain <name>` or `--bundle <path>` to select the participant's brain.
Run `okb usability` to check status. Replace `T3` and the outcome for each
task. Export once after stopping and verify the file before clearing.

```sh
okb usability start
okb usability task start T3
okb usability task end T3 --outcome found
okb usability stop
okb usability export > p07.json
```

`okb usability clear` deletes every recorded session for the selected brain.
