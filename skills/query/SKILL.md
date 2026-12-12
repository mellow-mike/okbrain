# Answer from the brain

1. Search with `okb search "<terms>" --keyword-only --json` for local
   keyword recall. Omit `--keyword-only` for hybrid search when the
   configured embedding and reranking routes are appropriate.
2. Read promising hits with `okb read <id>`. For connections, inspect
   `okb graph <id>` or follow a chain with `okb path <from> <to>`.
3. If the user requests model synthesis, use `okb ask "<question>"` with
   the desired retrieval profile. Use `okb ask-plan "<question>"` only for
   an explicitly chosen ChatGPT plan. Both send selected context to the
   chosen model.
4. Cite the IDs you checked. Explain missing evidence or contradictory
   notes. A citation identifies a retrieved note. Verify the claim itself
   against the text before relying on it.
