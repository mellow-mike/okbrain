# Prepare a daily note

Use the requested ISO date or today's UTC date. Read any existing
`journal/<date>` before writing. Preserve its log and any manual edits.
Check yesterday's open items for carryover.

1. Gather `okb review --json`, `okb inbox --json` and `okb sync --status`.
2. Draft **Focus** from stated priorities, **Worth revisiting** from review
   links with their original reasons, **Inbox** from unread links and a
   count, and **Log** for the day's entries. Omit private references from
   a public journal.
3. Save with `okb write journal/<date> --type note --title "<date>" --description "Daily note" --body "<markdown>"`.
   Return the ID and any unresolved items.

Leave review decisions to the user. `okb review done <id>` records a
verification and `okb review snooze <id>` changes the local queue.
