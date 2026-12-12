# Review suggested links

Start from the requested concept ID or pick a few from `okb orphans` and
`okb inbox --json`. Limit a sweep to five accepted links unless the user
specifies a different budget.

1. Run `okb links suggest <id> --json`. Check the title mentions, matching
   text or shared tags behind each suggestion.
2. Open both notes with `okb read <id>`. Explain how following the link would
   help a reader. Keep private references out of public notes.
3. For approved pairs use `okb links accept <id> <target>`. This changes
   the source note under **Related**. If a link belongs in a sentence, use
   the editor instead and preserve the rest of the body.

Report accepted pairs and leave uncertain matches for review.
