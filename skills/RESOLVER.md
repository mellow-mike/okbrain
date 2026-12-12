# Choose a Knowledge workflow

| Request | Workflow |
| --- | --- |
| Save a thought or a page | [Capture](capture/SKILL.md) |
| Import files, conversations or feeds | [Ingest](ingest/SKILL.md) |
| Research or expand an existing note | [Enrich](enrich/SKILL.md) |
| Answer a question from the brain | [Query](query/SKILL.md) |
| Prepare today's journal | [Daily note](daily-note/SKILL.md) |
| Connect related notes | [Link suggestions](link-suggest/SKILL.md) |
| Record and score a prediction | `okb take`, `okb resolve`, `okb calibrate` |
| Check or migrate a bundle | `okb doctor`, then `okb upgrade --dry-run` before `okb upgrade` |

Select the intended brain with `--brain` or `--bundle`. Check current options
with `okb help <command>`. Use the CLI writer to preserve provenance and
the configured actor. Keep private details out of public notes and provider
calls. Leave human verification to the reviewer.

Consult the bundle before answering. Cite IDs, disclose gaps and use paid
or external services only when requested. After a batch of writes, run
`okb doctor`. Sync only when requested, since `okb sync` can push to a remote.
