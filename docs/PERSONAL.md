# Knowledge guide

A brain is a folder of Markdown files with YAML metadata. The app calls each
note a *concept*. Its ID is the path without `.md`, so `notes/garden.md` has
the ID `notes/garden`. You can capture, search, map and review notes offline.

[Start](#start-on-macos-or-in-a-browser) · [Privacy](#keep-a-note-private) ·
[Import](#import-conversations) · [Web and RSS](#clip-web-pages-and-manage-the-reading-inbox) ·
[Review](#revisit-notes-with-the-review-queue) · [Ask](#ask-and-revisit-conversations) ·
[Settings](#navigate-settings) · [Export and sync](#open-and-share-a-brain) ·
[CSV](#verify-a-local-csv-computation) · [MCP](#connect-an-mcp-client)

## Start on macOS or in a browser

1. [Install okbrain](../packaging/README.md). Open **okbrain.app**, or run
   `okb --bundle /path/to/brain serve --open` with an existing directory.
   In **Setup**, create `~/okbrain` or open a folder. On the AI step, select
   **Finish setup and open Knowledge** to skip AI, GitHub and [Work](CODING.md).
   The Mac app remembers your last folder and still opens existing brains
   in Application Support.
2. In **Knowledge → Home**, check the active brain above the text field.
   Type a sentence and choose **Save note** or press `Cmd/Ctrl+Enter`.
   This saves to Inbox. For a structured note, use **New note**. Set its ID,
   privacy and **Sources and properties**. **Preview** shows the Markdown
   locally. **Write** returns to the draft. An ID in use leaves the original
   untouched, so you can choose another ID and save again.
   A first save in a writable app builds the local keyword and graph index
   from all notes in the folder. This index needs no provider.
3. Press `/` outside a text field to search **Library**. Type part of the
   title, or press Enter to search inside notes. Open a result and select
   **Links** to see its sources, backlinks, review status and privacy.
4. In the note menu (`…`), choose **View Markdown source** to see the saved
   YAML and body. **Edit** lets you clear **Resource (URI)** independently of
   the citations in **Sources**.

Choose **Jump to…** or press `Cmd/Ctrl+K` for notes, commands and sessions.
Type `#` followed by part of a tag to open a filtered Library. The palette
loads up to 200 notes. Use Library to search the whole collection. Use
`Cmd/Ctrl+/` to see shortcuts. On macOS, the **File** menu offers **Open Brain Folder…**,
**Knowledge** (`⌘1`), **Work** (`⌘2`) and **Open in Browser** (`⌘B`).

### Try the CLI

The commands below assume `okb` is on your path and the intended brain is
selected. Use `--brain <name>` for a registered folder or `--bundle <path>`
for an explicit directory. A saved default or environment override can take
precedence over the working directory.

```sh
okb capture 'Plant basil after the last frost.' --tags garden
okb index
okb search basil --keyword-only
okb list --tag garden --detail
```

For an empty brain, **Home → Start with a template** creates an editable
`start-here.md` with suggested types and tags. See `okb brain-templates`, then
use `okb init --template personal` or `okb init --template projects`. Add
`--no-default-bundle` to leave your default unchanged.

### Find notes and follow links

- **Library → List** works even without an index. Filter by type, source,
  privacy, change date or exact tag. A note's tag opens the filtered list.
  Use the arrow keys to move through results. After opening a result, Back
  restores the search, filters, sort order and selected row in this tab.
- **Search** lets you set a profile and result limit. Leave **Use configured
  semantic retrieval** off for local search. The CLI equivalent is
  `okb search 'garden plans' --keyword-only`. For an unindexed writable
  brain, choose **Build index and search**.
- **Graph** shows the whole network. Filter by type or find a title, ID or
  tag. Press Enter to inspect the first match or Down to choose from the list.
  Choose **Results** to go back to your matches.
- For a question or a single note, use **Focused map**. Choose source and date filters, opt into private
  drafts if needed and select **Build map** or **Build index and map**. Each
  row shows which note links to the other. Choose **Focus** to follow it.
- In a note's **Links → Details**, set **Neighborhood depth** and select
  **Show links**. **More → Activity → Path between two concepts** finds a
  shortest path within **Max path hops**. Use **Suggest links** on a note
  to inspect suggested relationships before accepting one.

### Keep a note private

In **New note**, give the note an explicit ID and select **Keep this note
private**. For an existing unpublished note, use **Edit → Note privacy →
Keep note private**. Either action writes `db_only: true` in YAML. A
`db_only/` directory anywhere in the path also makes its contents private.

```sh
okb write notes/personal --type note --title "Personal" --description "Local draft" --private
okb keep-private notes/another-unpublished-note
```

| Where | What privacy covers |
| --- | --- |
| This device | The Markdown stays readable. Local search, the full graph, Review and authorized MCP clients can see private notes. |
| Git | okbrain excludes private notes from staging and shared indexes and logs. Per-note Git exclusions live in `.git/info/exclude`. A tracked or previously committed note cannot be made private this way. Existing history and copies remain visible. |
| Exports | Markdown, graph JSON and HTML omit private notes by default. Check the public notes themselves for links, titles or text you copied from private material. |
| AI | Ask and embeddings require an explicit option for private notes. ChatGPT source preview and focused maps also default to shared notes. Web enrichment excludes private notes. Check the actual question and any previous exchange you choose to send. |

## Import conversations

[Export ChatGPT](https://help.openai.com/en/articles/7260999-exporting-your-chatgpt-history-and-data)
or [Claude](https://support.claude.com/en/articles/9450526-export-your-claude-data)
data and extract the archive locally. Account sign-in is separate from import.

1. Switch to the destination brain and open **Add → Sources → Conversation
   exports → Import**. The `#sources` route jumps to Sources.
2. Choose the provider and one JSON file up to 128 MiB. Select **Preview
   import**. Review draft titles, message counts and skipped rows. Reports
   page in groups of 50.
3. Select **Import drafts**. Repeat for any other JSON files in the export.

Each `conversation` draft under `db_only/conversations/<provider>/` keeps
source information and user and assistant text from the selected ChatGPT
branch or Claude message list. Attachments and hidden messages stay in the
export. Reimport skips an existing conversation, even if it gained turns.

```sh
okb import-conversations ~/Downloads/chatgpt/conversations.json --provider chatgpt --dry-run
okb import-conversations ~/Downloads/chatgpt/conversations.json --provider chatgpt
okb index
okb list --type conversation --status draft --detail
okb search 'spaced repetition' --keyword-only
```

For Claude, change the file path and use `--provider claude`.

## Import files and Notion pages

**Add → Upload files** and **Upload a folder** open the Markdown picker.
For other formats choose a row under **Add → Sources**. Name the source,
choose files and select **Preview files**. Review new, changed, saved and
skipped items, then choose **Import selected drafts**. These are private
snapshots. For ordinary Markdown notes, use **Import from server path** or
`okb import /path/to/notes`. That route can overwrite existing notes if you
explicitly choose `--overwrite`.

| Format | What to select | What the draft keeps |
| --- | --- | --- |
| [Browser bookmarks](https://support.mozilla.org/en-US/kb/export-firefox-bookmarks-to-backup-or-transfer) | Bookmarks HTML export, up to 2,000 items | Folder names and web addresses |
| Markdown | Files or a folder to preserve relative paths | Text and source paths. Links between selected notes point to their drafts. |
| [Notion export](https://www.notion.com/help/export-your-content) | Extract the Markdown & CSV archive and select its Markdown or folder | Page text. CSV tables and attachments appear as skipped items. |

Select up to 500 files and 24 MiB total. For another import, reuse the
source name and relative paths. A Notion page ID in a filename can identify
a renamed page. Changed content can become a separate draft. Earlier drafts
retain local edits, including when absent from the new selection.

**Connected and recent imports** lists saved drafts and offers **Import
from this source again**. `okb source history` also reads the history from
draft provenance. It follows the bundle. Deleting a draft or removing its
source can remove that history. Older conversation drafts may lack dates.

### Import email and calendar files

Under **Email and calendar**, use the same preview and selection steps.
Offline imports accept 2 MiB per file, 2,000 preview items and 128 KiB of
readable text per draft, within the file selection limits above.

- **Email (.eml)** keeps the subject, sender, date and readable text.
  HTML becomes plain text. Attachments, including attached forwards, are
  skipped. Message-ID identifies repeat imports, falling back to the path.
- **Calendar (.ics)** keeps event times, supplied time zones, summary,
  location and description. A recurring series stays one draft with its
  rule. Exceptions get separate drafts. The importer uses calendar UIDs,
  ignores attachments and alarms and schedules nothing.

In the terminal, preview with `okb source import ~/Downloads/schedule.ics
--kind calendar --name "Calendar export"`. Repeat with
`--preview <receipt> --selected 1,3` to save rows 1 and 3. Use `--kind email`
for email. A directory selects matching files at its top level.

### Connect selected Notion pages

Open **Sources → Notion export → Import → Live Notion pages**. Give an
[internal connection](https://developers.notion.com/docs/authorization#internal-connection-auth-flow-set-up)
read access to the pages you select. Enter its token in okbrain and confirm
the access. Enter a shared URL or page ID and choose **Preview page**.

Inspect the [Markdown response](https://developers.notion.com/reference/retrieve-page-markdown)
and any warnings about omitted or truncated blocks. **Save private draft**
keeps the reviewed text and page link. Embedded media and meeting transcripts
are excluded. Use **Disconnect Notion** to remove the local token.

### Preview an item from Drive, Slack, or Linear

Use **Sources → Live sources → Connect**. Authorize the selected service,
save its credential and choose **Preview item** to check access.

| Service | Credential | Item |
| --- | --- | --- |
| [Google Drive](https://developers.google.com/oauthplayground/) | OAuth access token with `https://www.googleapis.com/auth/drive.readonly` | Google Doc, Markdown or UTF-8 text by link or ID |
| [Slack](https://docs.slack.dev/reference/methods/conversations.history/) | Bot or user token with channel access and `channels:history` or `groups:history` | One copied message link |
| [Linear](https://linear.app/docs/api-and-webhooks) | Personal API key with read access | Issue title and description by link, key or UUID |

**Save private draft** saves the reviewed snapshot with provenance. For
changed text, save a new draft to retain previous edits. Connector tokens
stay in per-user app data. Disconnecting removes the local credential and
keeps imported notes. Revoke remote grants with the service itself.

## Clip web pages and manage the reading inbox

Paste a single URL into **Add** to switch **Save to inbox** to **Clip page**. Under
**Options**, add a quote or tags, mark it read, or opt into AI tag
suggestions. A clip creates a reference with the normalized URL and available
title, byline and date. Another clip of the same URL appends quotes and notes
under **Highlights**. Matching ignores fragments and configured tracking
parameters.

```sh
okb clip 'https://example.com/' --tags research --note 'Revisit the examples.'
okb index
okb inbox
```

- **Bookmarklet** in **Add** or **Settings → Connections** sends a URL and
  selected text to the running local server. Check its port, then drag the
  link to the bookmarks bar. Keep the embedded clip-only token private.
  Replace old bookmarklets when prompted. `okb bookmarklet` prints one.
- **Add → Pull RSS feeds** accepts a feed URL or pulls all saved feeds when
  blank. Set a per-feed limit and use **Manage saved feeds** to edit the
  device-wide list, one URL per line. `okb rss settings` lists saved feeds.
- **Inbox** lists notes tagged `inbox`, newest first. Mark read
  (`okb inbox read <id>`) to remove the tag without changing the content date.
  Use `--read` when clipping to skip the inbox or `--quote` for a passage.
- On an unread capture, select **File note**, enter an unused ID outside
  the inbox such as `projects/garden` and confirm the preview. Keep the same
  privacy scope. The filed copy retains provenance. A forwarding note at the
  old ID preserves links, including a separate graph edge. Old heading links
  land on the forwarding note. If interrupted after copying, preview the
  unchanged destination again. In the CLI, run `okb inbox file <inbox-id>
  <destination-id>` and repeat with `--confirm <preview-id>`.

AI tag suggestions (`--auto-tag`) send the article title, description, a
short excerpt and public tag vocabulary to the chat model. `lean` disables
this extra. In `config.json`, `clip.maxBodyBytes` caps extracted text,
`clip.defaultTags` supplies tags and `clip.stripParams` removes additional
URL parameters.

Clip, RSS and enrichment check addresses on redirects. For hostname-based
sites through `HTTP_PROXY`, `HTTPS_PROXY` or `ALL_PROXY`, use HTTPS URLs.
`NO_PROXY` matches the original source address.

## Revisit notes with the review queue

**Home** shows the queue count. Open **Review** to see why a note is due.
Use **Read Markdown** to read it in place before marking it reviewed or
snoozing it. In **Queue settings** you can change the queue size and retrieval
profile. If there is no local index, choose **Build index** or browse the
notes directly. The queue ranks up to five notes by default. Ties
favor older content, then concept ID. Deprecated and actively snoozed notes
stay out. The default 30-day cooldown after review can be overridden by an
overdue claim that has yet to be reviewed after its deadline.

| Signal | Default weight |
| --- | ---: |
| Open overdue claim | 3 |
| No links or backlinks | 2 |
| Past `stale_after` | 2 |
| At least three backlinks and unchanged for over 90 days | 1.5 |
| Tagged `inbox` | 1.5 |
| Draft | 1 |
| Over 30 days old with a neighbor changed within seven days | 1 |
| Time since content changed, scaled to one year | 0–1 |
| Within one day of a 365-day anniversary | 0.5 |

Set `review.queueSize`, `review.cooldownDays` or `review.weights` in
`config.json`. Use **Resolve claim** for an overdue prediction. **More →
Claims** records predictions with confidence and compares resolved outcomes.
The equivalent commands are `okb take`, `okb resolve` and `okb calibrate`.

```sh
okb review --limit 10
okb review done notes/spaced-repetition
okb review snooze notes/evergreen-notes --days 7
```

Replace the sample IDs with your own. A position starting at 1 also works
for the current queue. Prefer IDs if the order may have changed. For optional
AI annotations, select the review model option and **Update queue**, or run
`okb review --garnish`. Only public IDs, titles and descriptions from the
queue and recent notes go to the model. Empty public sets and `lean` skip
the call. For a maintenance report, use `okb jobs --only review` or the
[daily note skill](../skills/daily-note/SKILL.md).

### What survives a rebuild

**Reviewed** adds a `verified` event with actor and time to the Markdown.
The body and content date stay intact. Cooldown uses the latest human
verification, falling back to legacy `last_reviewed`. Snoozes live in the
index and disappear with `okb rebuild --confirm-destructive`.

## Ask and revisit conversations

From **Home → Ask** or **Ask**, choose a model and write a question.
The default route uses your [API or local model](#ai-defaults). A connected
ChatGPT plan model opens [a source preview](#ask-questions-with-your-chatgpt-plan).
Each turn retrieves context again. **Include previous exchange** adds the
displayed question and answer to the next request. Check that preview for
sensitive information even when private retrieval is off.

- **Stop** cancels a streaming answer. For terminal output, run
  `okb ask --stream 'When should I plant basil?'`. Use `--json` for one
  completed result.
- **Citations** opens excerpts and note links. Verification checks that a
  cited ID appeared in the context. Read the note to check the claim.
- **Copy** copies Markdown with the question, answer and verified links.
  If clipboard access fails, copy the selected text manually.
- **Save as note → Save private draft** creates a Markdown note under
  `db_only/answers/` with the question, answer, model attribution and verified
  sources. The save approval lasts 30 minutes on the same running server.
  Retrying opens the same draft and preserves edits.
- The app keeps completed threads for writable brains in local per-user
  data. Reopen them from **Recent**. Use the header menu to rename or
  delete a thread or start a new conversation.

## Ask questions with your ChatGPT plan

1. In **Settings → AI providers → Manage ChatGPT accounts**, label an
   eligible account. Choose **Start ChatGPT sign-in**, then **Continue with
   ChatGPT**. Complete sign-in and grant plan access in the browser.
2. Open **Ask with ChatGPT**, verify the account and model, type a question
   and choose **Preview sources**. Retrieval uses the local keyword index
   and graph. Private drafts are excluded by default.
3. Review the exact excerpts and any previous exchange. **Send question and
   excerpts** sends that context, including note IDs and titles, to OpenAI.
   An empty result ends before inference. Refresh an expired preview.
4. Switch accounts or **Sign out** in **Accounts**. Signing out removes
   local credentials and attempts remote revocation. Check
   [ChatGPT connection and usage controls](https://chatgpt.com/settings/usage)
   if revocation fails.

Plan requests use the selected account's allowance or credits. Failure
stays on that route. In the terminal, `ask-plan` sends the selected context
directly, without the app's preview step.

```sh
okb chatgpt connect --account personal
okb chatgpt status
okb chatgpt models
okb index
okb ask-plan 'What did I conclude about spacing my reviews?'
```

The account label is local. Without `--account`, sign-in uses the selected
label or creates `default`. Use `okb chatgpt use personal` to switch and
`okb chatgpt disconnect` to sign out. For `ask-plan`, `--model <slug>`
selects a listed model, `--include-private` permits private excerpts and
`--json` lists the notes provided as context.

## Navigate settings

**Settings → Overview** shows the active brain, cache status, profile,
actor and local port. Select **Run setup again** to revisit initial choices.
Each Settings section has a bookmarkable address.

### Manage brain folders

**Brain folders → Add a brain folder** creates an OKF index in a new or
empty folder or registers an existing absolute path. Select a writable
brain to manage named folders, change read-only access or **Use as default
brain**. Removing a mount leaves the files intact. The Mac File menu
remembers its last folder separately.

- **Folder change log** (`okb log create notes/projects`) records subsequent
  changes in a public folder and its descendants. The root log covers the
  brain. Both omit private drafts.
- **Markdown indexes** switches between grouped indexes and OKF reference
  headings with relative links. The choice travels in the root `index.md`.
  To revert, use `okb manifests style grouped`.
- **Privacy and usage → Local note usage** can count explicit opens and
  verified Ask citations for the last 30 days, including counts for internal
  sources. Counts stay in per-user data, survive rebuilds and exclude MCP.
  Use **Turn off and clear counts** to delete them. In the CLI, enable
  `okb usage settings on` and inspect `localUsage` in `okb read <id> --json`.

### AI defaults

Use **AI providers** to set chat and embedding providers, models and
endpoints independently. A local model needs no API key. Save remote keys
under **Provider API keys** or supply environment variables. Saved keys
stay in per-user app data. Environment keys take precedence. Use the
**Restore default** option for either endpoint, then save to remove a
custom URL.

Named folders can override provider, model and retrieval profile in
**Brain folders**. Choose **Use app default** to inherit settings.
A blank model inherits the configured model for that provider or its
default. A custom endpoint follows its provider. Explicit command options
and provider environment settings take priority over folder defaults.

| Profile | Use |
| --- | --- |
| `lean` | Small context, no graph expansion, reranking or optional AI extras |
| `balanced` | Default with graph expansion and explicitly configured reranking |
| `max` | More candidates and up to two extra query variations via chat for Ask |

Once a vector cache exists, saving changed public notes can send their text
to the matching embedding provider. Semantic search and ordinary CLI search
can send the query for embedding. An explicitly configured reranker receives
the query and current public titles with matching snippets or descriptions.
Even `lean` can use vectors. Use `--keyword-only` to skip provider calls
during search.

### Choose a search cache

SQLite works out of the box. For edits in another app, use **Search and
cache → Watch brain folder → Start watching** or `okb watch`. Watching
refreshes keyword search and graph links until stopped, the app closes or
the watched mount changes path or write permission.

For PostgreSQL, install pgvector and allow schema creation. In **Change cache
backend**, enter a URL with a user, database and `127.0.0.1` or `[::1]`.
Each brain gets a schema. The database can contain private note text,
graph data and embeddings. The URL stays in per-user data. To use the CLI,
set `OKB_CACHE_URL` locally and run `okb cache-settings postgres
--connection-env OKB_CACHE_URL`.

After switching, run **Maintenance → Re-index**. Search order may differ
between backends. **Use SQLite** (`okb cache-settings sqlite`) removes the
saved URL and leaves old PostgreSQL tables intact. `okb cache-settings`
shows the active backend.

**Search and cache → Embeddings** refreshes vectors separately. Limit
the number of notes per run with **Max notes this run** or `okb embed
--limit 100`. Provider and model overrides apply to one run. Changing the
pair rebuilds the vector cache.

### Schedule maintenance

Under **Maintenance**, inspect the selected jobs before choosing **Run
jobs**. To repeat jobs every six hours, daily or weekly, open **Schedule
maintenance**. The schedule and latest results stay local to each brain.
The app or server runs at most one missed pass when it reopens. Pausing or
removing a schedule lets work already running finish.

Re-index, Review and Doctor work offline. Scheduled RSS needs approval of
the saved feeds. Embedding backfill needs an existing store and approval
of the provider, model and endpoint. It processes up to 100 public notes
per pass and preserves private vectors. If these settings change, review
and save the schedule again.

For old bundles, **OKF v0.2 migration → Preview upgrade** shows how legacy
timestamps, reviews and citations will change. Set **Actor to credit** as
needed before choosing **Upgrade bundle**. Use **Doctor** to check the result.

### Use advanced operations

In **Advanced operations**, choose an operation by CLI name, enter options,
then select **Run operation**. Try `list` with `--type note` and `--limit 10`.
Use **Send an empty value** when a blank clears an option. Inspect or save
the JSON. Read-only brains offer read operations only. Use dedicated controls
for account consent and file picking. See `okb help` for terminal commands.

**Enrichment** allows model-driven reads and writes. Limit web access with
comma-separated hosts and allowed or denied path prefixes. Denials win,
including on redirects. `okb enrich --no-web` disables web fetching while
still using the configured chat provider.

## Open and share a brain

Use **Settings → Exports** to create a snapshot. Each export omits private
notes unless you explicitly include them. Review retained links, copied
excerpts and source metadata before sharing.

| Output | CLI | Contents |
| --- | --- | --- |
| Offline graph viewer | `okb export-viz` | `viz.html` in the brain. Add `--fonts` to embed the app typefaces. |
| Graph JSON | `okb export-graph --json > ../graph.json` | Nodes and edges, including body text, tags, status, trust and sources. A read-only brain can export its shared graph. |
| [Markdown](#export-notes-to-markdown-or-obsidian) | `okb export-markdown /absolute/path/to/new-vault` | Note folders, YAML and relative links between exported notes |

Use `--include-private` for a complete export. The separate `graph-data`
operation returns **all** nodes, including private drafts.

### Export notes to Markdown or Obsidian

In a writable brain choose **Markdown and Obsidian export**. Enter an
absolute path to a new folder outside the brain with an existing parent.
Choose **Export Markdown** and open the folder in your editor or as an
Obsidian vault. The export retains custom fields and omits generated
indexes, logs, attachments and caches. Limits are 10,000 notes, 16 MiB per
source note and 256 MiB total.

### Set up Git sync

1. In **Settings → Git sync**, set your commit name and email. This creates
   a repository if necessary. **Sync now** commits locally with your message
   or a timestamp. Inspect state with `okb sync --status`.
2. For remote sync, add an empty repository's HTTPS URL as `origin`. Keep
   credentials out of the URL. Review fetch and push destinations. Saving
   configures the local repository. **Sync now** contacts the remote to
   fetch, rebase and push. A failed push leaves the local commit for retry.
3. Use a [Git credential helper](https://git-scm.com/docs/gitcredentials)
   or, for a GitHub.com origin connected through Settings, **GitHub
   credentials**. Enter a login and a [fine-grained token](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens)
   scoped to this repository with **Contents** read and write access.
   Saving stores the token locally for **Sync now** and `okb sync`.
   **Remove GitHub credential** clears the local copy. Revoke access
   separately in GitHub.

**Private history.** Sync stops if Git tracks a private path. Remote sync
also refuses a `db_only/` directory in Git history, even after deletion.
Keep an independent backup of private notes.

**Conflicts.** For a paused rebase, preview each conflict in **Git sync**.
Compare local and upstream versions. Choose a version or merge regular UTF-8
files up to 256 KiB. Continue when all conflicts are resolved. Aborting
restores the original branch and discards resolution edits. Check the result
before publishing with **Sync now**.

**Change destination.** Finish or abort any rebase first. Use **Manage
origin** to preview replacement or disconnection. Confirm the destinations.
Both choices clear tracking and push bindings for the old origin and retain
local files, commits and refs. A saved credential for another repository
becomes inactive. You can remove it separately. Inherited settings or URL
rewrites may need changes to your [Git configuration](https://git-scm.com/docs/git-config).

### Restore a brain from GitHub

On another device, open **Settings → Brain folders → Restore from GitHub**
from a writable brain. Supply a mount name, existing parent directory,
repository HTTPS URL and branch. A private repository needs a login and
token with **Contents** read access. If you save it for future pushes, it
also needs write access.

okbrain checks the new checkout for an OKF bundle and rebuilds local
search and graph data. Select **Open restored brain**. The checkout tracks
the selected branch. Restore only brings back material shared on GitHub.

## Verify a local CSV computation

Create an **Attested Computation** concept in a writable brain and put a
CSV in that brain. Open **Configure CSV computation** on the note. This
contract counts rows whose integer `year` matches a parameter.

```json
{
  "parameters": [{ "name": "year", "type": "integer", "required": true }],
  "executor": {
    "source": "data/revenue.csv",
    "operation": "count",
    "filters": [{ "column": "year", "parameter": "year" }]
  }
}
```

Use `"operation": "sum"` and a `column` for integer sums. Use whole units
such as cents. The local runtime accepts UTF-8 CSV with a header, up to
256 KiB, 10,000 data rows, 32 columns and four equality filters. Parameters
may be strings, integers or booleans. Data under `db_only/` requires a
private computation concept.

1. Choose **Save CSV contract**, enter `2025` in **year (integer)** and
   select **Preview computation**. Review the contract and exact source
   text. Approve and select **Run approved computation**.
2. Keep the receipt with its result, parameters and hashes. **Verify
   receipt** recomputes from the current source and contract. Changes to
   either or to the claimed result require a matching receipt.
3. Separately approve **Record process verification** to save a
   `process:okbrain-csv-aggregate-v1` event and hashes for this result.

Use `okb computation` with `configure`, `preview`, `run`, `verify` or `attest`.
Run needs the preview's `--approval` digest. Attest needs the verification
digest and `--confirm`. External contracts such as the Acme examples remain
available for reading.

## Connect an MCP client

**Read-only access includes private notes.** A client may pass tool output
to its model. Use a separate brain if you want to share a subset. Enable
trusted writes only for a client that should edit a writable brain.

### Streamable HTTP

In **Settings → Connections → MCP agent access**, select any write access
before choosing **Start MCP HTTP**. Copy the loopback URL and Authorization
header from **Connection details** into your client. Keep the token private.
The listener stays bound to the selected brain. Stop it and restart after
changing the mount's path or write access. Each start issues a new token.

### Claude Desktop and stdio clients

Open **Settings → Connections → MCP stdio client configuration**. Select
write access if needed, then choose **Copy stdio configuration**. Merge
the server entry into your [local client's configuration](https://modelcontextprotocol.io/docs/develop/connect-local-servers)
and restart it. For a client without your shell path, use absolute paths.

```json
{
  "mcpServers": {
    "okbrain": {
      "command": "/absolute/path/to/okb",
      "args": ["--bundle", "/absolute/path/to/brain", "mcp"]
    }
  }
}
```

[Claude Desktop](https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop)
launches this command as a tool server. Direct Anthropic requests from
`okb ask` use the API route and an Anthropic key separately.

## Run a usability session

For facilitated studies, **Settings → Privacy and usage → Usability session**
records local action timings, counts and task codes for one writable brain.
See the [facilitator protocol](USABILITY.md) for consent, tasks, retention,
export and analysis.
