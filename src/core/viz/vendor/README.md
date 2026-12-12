# Vendored browser libraries

Bun imports these browser builds as text. The [local API](../../../api.ts)
serves them to the app and the [exporter](../export.ts) embeds them in
`viz.html` for offline use.

| File | npm package | Version | License |
| --- | --- | --- | --- |
| `cytoscape.min.js` | `cytoscape` | 3.34.0 | MIT |
| `marked.umd.js` | `marked` | 18.0.5 | MIT |

To upgrade, copy the upstream browser build verbatim, retain its license
header, and update the table. Run `bun run smoke:browser` to check both
the app and the exported viewer. Keep Markdown sanitization in
[safe-markdown.js](../safe-markdown.js).
