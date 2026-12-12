# Import sources

| Source | Command |
| --- | --- |
| Markdown file or directory | `okb import <path>` with optional `--dest` and `--type` |
| RSS or Atom | `okb rss "<url>" --limit 10` |
| Individual page | [Capture](../capture/SKILL.md) |
| Extracted conversation JSON | `okb import-conversations <path> --provider chatgpt --dry-run` or use `claude` |
| Email or calendar | See [personal imports](../../docs/PERSONAL.md) for preview and selection |

Use `--overwrite` for Markdown only when replacement was requested.
After reviewing the conversation preview, repeat without `--dry-run` to
create private drafts. Existing drafts keep their edits. For recurring
feeds, review `okb rss settings` and configure a maintenance schedule.

Run `okb index` and `okb doctor`. Report saved, skipped and unexpected
removed items, parse problems and any follow-up needed.
