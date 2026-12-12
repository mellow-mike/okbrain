# Sample bundles

From the repository root, try the four linked notes in [example](example/index.md).

```sh
okb list --bundle bundles/example --detail
okb index --bundle bundles/example
okb doctor --bundle bundles/example
okb serve --bundle bundles/example --open
```

Indexing creates a local `.okb/` cache. The app can edit this folder.
Work on a copy if you want to experiment with writes.

[Acme Retail](acme_retail/index.md) is a read-only OKF v0.2 compatibility
fixture for [the Acme tests](../tests/e2e.acme.test.ts). It includes an
attested computation, source metadata and reference-style manifests.
Use a copy for commands that write files, including indexing and HTML export.
The [upstream sample](https://github.com/GoogleCloudPlatform/open-knowledge-format)
is distributed under [Apache-2.0](acme_retail/LICENSE) without its generated
viewer.
