# okbrain

[![CI](https://github.com/mellow-mike/okbrain/actions/workflows/ci.yml/badge.svg)](https://github.com/mellow-mike/okbrain/actions/workflows/ci.yml)

Use okbrain on macOS, in a local browser, or from the `okb` command line.

- **[Knowledge](docs/PERSONAL.md)** stores notes as Markdown with YAML
  frontmatter. Capture, search, map and review them offline. Choose a local
  model, API key or eligible ChatGPT account for questions with citations.
- **[Work](docs/CODING.md)** gives a coding agent an isolated Git worktree.
  Review what it read, what it ran and what it changed. You decide whether to
  apply the diff or publish it. Project transcripts stay separate from notes.

## Get started

Download the macOS app from a successful [CI run](https://github.com/mellow-mike/okbrain/actions/workflows/ci.yml).
Open **Setup** to create a brain (default `~/okbrain`) or open an existing
folder. You can skip model and GitHub setup. See [packaging](packaging/README.md)
for signing status and [editor setup](integrations/vscode/README.md) for VS
Code and Cursor.

To build the CLI and browser app on Linux, macOS or Windows, install Git and
[Bun](https://bun.com) 1.4.3 or newer. For SQLite extensions on macOS, install
Homebrew SQLite as described in the packaging guide.

```sh
git clone https://github.com/mellow-mike/okbrain.git
cd okbrain
bun install --frozen-lockfile
bun run build
./bin/okb --version
```

Keep the executable (`okb.exe` on Windows) beside the `vec0` library. Add
`bin` to your `PATH` for the examples below.

## Save a note and find it again

In **Knowledge → Home**, type a thought and press `Cmd/Ctrl+Enter` to save
it to Inbox. Press `/` outside the text field to find it in Library. The
app builds the first local search index for you.
Use **Add → Sources** to preview imports. Press `Cmd/Ctrl+K` to jump to a
note, tag, session or command and `Cmd/Ctrl+/` to see shortcuts.

For the same workflow from a terminal, start in a new directory.

```sh
mkdir -p "$HOME/brain"
cd "$HOME/brain"
okb init --actor human:you
okb capture 'Review the trail map before the weekend hike.'
okb index
okb search 'weekend hike' --keyword-only
okb serve --open
```

`init` sets the default brain unless you add `--no-default-bundle`. Select a
different one with `--bundle <path>` or `--brain <name>`. Try the
[sample bundles](bundles/README.md) to explore without using your own data.
[Learn about privacy, sync and export](docs/PERSONAL.md#open-and-share-a-brain)
before sharing a folder.

## Review a coding change

1. In **Work**, add a local Git project with a commit or confirm a GitHub
   checkout. Choose the provider, model, folders and command policy.
2. Describe the task. Follow the thread and approve or deny commands as
   needed. Check **Changes** and **Checks** before applying or publishing.
3. To choose the exact source for a request, use **More → Manual context**.
   You can also preview tracked files from a project directory without a
   provider call.

```sh
okb code context --workspace . --projects . --query configuration --show-content
```

The [coding guide](docs/CODING.md) covers approval IDs, repository maps,
multi-package tasks, team access and GitHub handoff.

## Develop

Run `okb help` or `okb help <command>` for the current options. Use `--json`
for structured results. Exit code 1 means a failure or unhealthy result and
2 means invalid usage.

```sh
bun run typecheck
bun test
bun run build
bunx --bun playwright install --only-shell chromium
bun run smoke:browser
```

See the [contributor rules](AGENTS.md), [architecture](CONTEXT.md),
[product plan](docs/PRODUCT-PLAN.md), [roadmap](ROADMAP.md) and
[usability protocol](docs/USABILITY.md).

## License

[MIT](LICENSE). The [Acme fixture](bundles/acme_retail/LICENSE) uses
Apache-2.0. Dependencies and fonts retain their own notices.
