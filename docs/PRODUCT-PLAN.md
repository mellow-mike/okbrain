# Product plan

okbrain serves two workflows on the same computer. Knowledge helps someone
rediscover a note and understand where it came from. Work helps an engineer
review a proposed change before it reaches a checkout or GitHub. Each has
separate data, permissions and provider choices.

## Knowledge

- **Make the first note useful offline.** A person can save a thought or
  import a source, find it again and follow its links without setting up a
  model. Measure time to first save and successful retrieval with
  [opt-in sessions](USABILITY.md).
- **Keep notes portable.** A Markdown editor should be enough to inspect
  or move a bundle. Preserve OKF v0.2 compatibility, source attribution,
  review history and local edits across imports. Show what will be saved,
  skipped or shared.
- **Make inference deliberate.** Keep local models, API keys and ChatGPT
  plan access distinct. Show the account and selected context for a plan
  request. Link answers back to the notes a reader can inspect.

See the [personal guide](PERSONAL.md) for capture, import, review and sharing.

## Work

- **Start from a task.** Ask for project consent to the model, folders and
  command policy. Let the owner steer or stop the run, inspect commands and
  recover a session without repeating side effects.
- **Keep context reviewable.** Bound repository selection, read current
  source in the permitted copy, and retain explicit source previews for
  team, editor and MCP users. Keep the map rebuildable. Give orchestrated
  work a single input budget and reserve enough for recovery. Measure
  learned facts and routing against a fixed baseline.
- **Make review decisive.** Show the actual diff and checks, preserve
  disagreements between workers, and require separate decisions for applying
  and publishing. Measure complete evidence, recorded provider usage and
  independent acceptance together.

See the [coding guide](CODING.md) for project setup and the
[roadmap](../ROADMAP.md) for open evaluation and release work.

Both workflows should work with a keyboard, on narrow screens, in either
theme and with reduced motion. The [architecture](../CONTEXT.md) describes
the boundaries contributors need to preserve. The [reference registry](context/REFERENCES.md)
records the upstream sources.
