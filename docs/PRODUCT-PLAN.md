# Product plan

okbrain has two workspaces. **Knowledge** helps people capture, find, and share
portable notes with the sources and AI accounts they choose. **Work** runs a
Pi coding agent in an isolated copy of a project, and engineers review its
diff before applying or publishing it.

## Current foundation

- The Markdown and YAML bundle is the source of truth for knowledge. OKF v0.2
  is the interchange baseline. Keyword, vector, and graph data are derived.
  The read-only Acme bundle checks compatibility with upstream tooling.
- The app and CLI share operations and settings. Task-specific views explain
  consequential choices and show previews before approval. Host administration
  belongs to the local operator. Team and MCP access retain their own scopes.
- Knowledge and Work share one responsive three-column shell with a workspace
  switch, collapsible sidebar, command palette (`Cmd/Ctrl+K`), keyboard
  shortcuts pane (`Cmd/Ctrl+/`), resizable right pane, and first-run **Setup**
  at `#setup`. Knowledge centers **Home**, **Ask**, **Library**, and **Add**
  (with **Sources**). Work centers the streaming agent thread, session
  navigation, and **Changes** / **Checks** / **Commands** / **Context** review
  pane. Both show real state and support keyboard, narrow-window, light/dark
  theme, and reduced-motion use.

## Knowledge

Optimize for the first useful result. A new user can start with a note or an
existing source, find it again, and understand where it came from. Local
capture, search, mapping, and review work without a model. [Personal guide](PERSONAL.md)

1. **First use and return.** Route an empty brain to capture or import and
   then to the saved note, search, or review. Recheck keyboard and narrow
   viewport flows after navigation changes. Measure time to a first saved
   note and successful re-finding with opt-in, local usability sessions.
   [Usability protocol](USABILITY.md), [Jones et al.](https://doi.org/10.1145/502585.502607)
2. **Deliberate source access.** Build on local ChatGPT and Claude exports,
   bookmarks, Markdown, Notion exports and selected live pages, email, and
   calendar imports. Show skipped items, preserve provenance, and make
   repeated imports distinguish saved items from changes. Preserve local
   edits and require review for connecting or importing a source.
   [Source workflows](PERSONAL.md#import-conversations)
3. **Deliberate inference.** Keep the local and API-key routes and the
   explicitly selected ChatGPT plan route. Show the selected account and
   source visibility before sending a plan request. Store credentials in
   per-user application data. Keep plan failures on the selected billing
   route. [ChatGPT plan workflow](PERSONAL.md#ask-questions-with-your-chatgpt-plan)
4. **Inspectable relationships.** Let a user reopen the notes behind a
   question or project, filter by source, privacy, and recency, and see why
   each relationship appears. Keep the representation editable as Markdown.
   [Focused maps](PERSONAL.md#start-on-macos-or-in-a-browser)

## Work

The primary workflow is **task → run → review → apply**. The user picks a
project and states a task. Pi's agent loop reads the code, edits it, and runs
checks in an isolated copy. The user reviews the diff and then applies it to
their checkout or opens a pull request. Nothing reaches the checkout or GitHub
before that review. Show estimated context separately from recorded provider
input, output, and cache usage. [Coding guide](CODING.md)

1. **Consented, isolated agent runs.** The user consents once per project to
   the provider, model, folders the agent can use, and command policy. Each
   session works on its own branch in a Git worktree under per-user
   application data. File tools stay inside the permitted folders and outside
   excluded paths. Commands follow the project policy: ask before commands
   by default, allow approved commands, or run automatically only in the
   configured Docker worker. The shell holds no provider keys or GitHub
   tokens, and the agent never pushes. Agent runs are for the local owner.
   [Pi Durable v1.0.0](https://github.com/earendil-works/pi/blob/v1.0.0/packages/durable/README.md)
2. **Visible, recoverable work.** Every read, edit, command, and output
   appears in the thread and is saved in the transcript. The user can steer,
   queue a follow-up, or stop a run. Plan mode proposes before anything
   changes. Bind each session to its project, request ID, and model. A
   restarted run replays only read-only tools and never repeats an edit or a
   command.
3. **Review before change.** Changes come from the worktree diff, and checks
   the agent ran are recorded under its actor. Line comments return to the
   agent as one follow-up. Apply and Publish reuse the reviewed-patch checks
   and GitHub approvals, and stay separate from generation.
4. **Bounded repository context.** The imported repository map is derived and
   rebuildable, and it only decides where to look. The agent queries it
   through read-only tools under one fixed budget and reads current files
   itself. Imports record project-declared checks without running them, and
   those checks seed the approved commands. Team tokens, MCP, and the editor
   extension keep the previewed request flow, shown as Manual context.
   [Repository map](CODING.md#work-in-a-large-repository)
5. **Scoped orchestration and routing.** Split work across packages only when
   the evidence calls for it, and give each work order its own isolated copy
   and tool set. Show each work order, its model, reasoning, and provider
   preferences. Publish the fixed baseline beside each routed choice. Use
   separate project learned state, change it only on accepted reviews, and
   measure skills before making delivery routine.
   [Orchestration](CODING.md#split-a-task-across-packages), [Model routing](CODING.md#choose-models-by-role)
6. **Evaluation and deployment.** Compare retrieval on pinned and representative
   repositories before adding complexity. Track evidence recall, preview and
   import latency, context size, provider usage, and independent review
   outcomes. Use real provider runs to measure tokens per accepted result and
   verify the configured enterprise host’s isolation, egress, and retention.
   [Evaluation workflow](CODING.md#evaluate-provider-runs-with-independent-review), [Roadmap](../ROADMAP.md#stage-8--enterprise-coding)

The [reference registry](context/REFERENCES.md) records the research and source
material behind these principles. [CONTEXT.md](../CONTEXT.md) describes the
implementation and its decision history.
