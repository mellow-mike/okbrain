# okbrain Coding for VS Code and Cursor

Install `okbrain-coding.vsix` with **Extensions → Install from VSIX**.
The extension uses previewed project requests. For an agent that reads
files, edits and runs commands in its own worktree, open **Work** in okbrain.

## Connect to a project

| Connection | Command Palette | Setup |
|---|---|---|
| Local | **okbrain: Open Coding Workspace** | Start the macOS app or local web server and register your trusted project folder, allowed paths, model and key. Set `okbrain.server` in user settings for a custom HTTP address on `127.0.0.1`. |
| Team | **okbrain: Connect to Team Workspace** | Enter the HTTPS origin and project token from your operator. The editor stores the connection in secret storage. The server supplies the checkout. |

For browser access choose **okbrain: Open Team Workspace in Browser**.
**okbrain: Disconnect from Team Workspace** clears the editor connection.
The operator can revoke the token in **More → Team access**.
See [team setup](https://github.com/mellow-mike/okbrain/blob/main/docs/CODING.md#give-a-team-member-access).

## Preview a request

Choose one of these commands from the **okbrain** group.

- **Preview Active File for Coding Request** uses the saved file in your
  trusted local workspace. You can also start from the editor context menu.
- **Preview Repository Coding Request** searches permitted directories
  of the registered folder. Enter a task, query and narrower paths if needed.
- **Preview Saved Request Preset** loads a shared draft and project profile
  with fresh source. Manage presets in Work.
- **Preview Team Coding Request** uses a server-side preset or a task,
  query and permitted folders. No local clone is required.

Choose the session and whether to allow line lookups within the approved
source. Read the task and exact text in the read-only preview before
selecting **Send Request**. The project provider also receives the active
session history. If the selection changes, preview again.

**Copy Source Manifest** copies the selection ID, relative paths, sizes or
ranges and SHA-256 digests. Repository manifests include the query. Copying
leaves approval pending and sends nothing to the provider.

## Inspect and review

Choose **okbrain: Inspect and Review Coding Runs** locally or **okbrain:
Inspect and Review Team Coding Runs** for a team project. Use **Find saved
request by ID…** for older retained work.

- **Refresh** shows progress and available output. Cancel or resume regular
  requests from the run inspector. **View saved request source** shows the
  original task and approved bytes, even after the checkout changes.
- **Accept result** or **Request changes** records your decision. Enter
  optional single-line feedback up to 4 KiB. Press Enter on a blank field
  to omit feedback or Esc to cancel. If a review arrives first, **Refresh
  Review** keeps your draft while you read the intervening decision.
- **Compare with original** opens both answers, source references, usage
  and decisions for a finished alternative.
- **Copy run report** includes status, model, context estimates, recorded
  usage and source references. It omits task, answer and source text.

Reviewing a result leaves files and GitHub unchanged. See the
[owner's patch and publishing workflow](https://github.com/mellow-mike/okbrain/blob/main/docs/CODING.md#apply-a-reviewed-patch-locally).

## Manage local context

From an idle local session's finished run, choose **Start fresh context**
to omit previous turns. Review the optional handoff before confirming.
It goes to the provider with the next request.

**Compact context locally** keeps recent turns and creates a local recap of
older turns without calling a provider. Choose **Resume Compaction** if
interrupted. Both actions preserve saved runs, source, reviews and usage.
