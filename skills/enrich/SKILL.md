# Enrich a public note

Use the requested focus and authoritative seed pages. This command calls a
model and can update notes or create references.

```sh
okb enrich "Check the public note against the documentation" \
  --concept notes/topic --web-seed https://example.org/guide \
  --allow-host example.org --web-max-pages 5 --web-max-depth 1
```

Replace the example ID and URL. Limit paths with `--allow-path` or
`--deny-path`. For a bundle-only pass omit the seed and set `--no-web`.
That disables crawling while retaining model use.

Read each written ID with `okb read <id> --json`. Check claims against
`sources` and match footnotes to source IDs. Keep the generated actor intact.
Flag unsupported claims for review. Run `okb doctor` and report fetched pages,
changes, limits reached and outstanding questions.
