# Roadmap

See the [product plan](docs/PRODUCT-PLAN.md) for priorities and
[architecture](CONTEXT.md) for the shipped design. Git history retains past
milestones, bug reports and measurements.

## Current focus

The [interface review](docs/interface/README.md) covers local setup, capture,
finding a note again and reviewing an isolated coding session. Use the
[usability protocol](docs/USABILITY.md) and opt-in recording to check first
save, return to a filtered list and understanding of each approval. The
[personal](docs/PERSONAL.md) and [coding](docs/CODING.md) guides describe
each workflow.

## v0.1.0 release

Distribution starts with GitHub Releases. The maintainer has chosen to wait
for signing before tagging. [Packaging](packaging/README.md) covers the
current verification steps and signing prerequisites.

- [ ] Set up a dedicated GPG signing key in the protected `release` environment.
      Sign `SHA256SUMS.txt` and verify it against a pinned public key.
- [ ] Create GitHub provenance attestations for each release asset.
- [ ] Exercise both checks in a dry run that publishes nothing.
- [ ] Document signature checks and first launch without a native publisher signature.
- [ ] Have the maintainer push `v0.1.0` after a successful signed dry run.

Developer ID signing and notarization on macOS and Authenticode on Windows
depend on publisher credentials. Homebrew, Scoop, VS Code Marketplace and
Open VSX are candidates for 1.0.

## Coding evaluation and deployment

The [pinned Vite comparison](docs/CODING.md#measure-repository-previews-on-vite)
now covers Atlas. The [embedding experiment](docs/CODING.md#try-local-embeddings-on-weak-matches)
improved synthetic recall at a cost in tokens and latency.

- [ ] Run paired cross-package fixes with the same model under cold and warm
      cache conditions. Compare the shared budget, batched reads and local
      embeddings separately. Require lower tokens and dollars per accepted
      fix without a drop in evidence recall, check pass rate or independent
      acceptance before claiming savings.
- [ ] Measure recall and latency across languages on representative
      monorepos before choosing additional parsers.
- [ ] Compare each routed choice against its fixed baseline on live
      projects, including OpenRouter.
- [ ] Verify failure recovery, access, egress, worker isolation, retention
      and backups on the intended deployment host.
- [ ] Add map and plan submission to the editor extension. The app and CLI
      can submit these requests today.

Live evaluation needs an approved provider account and an independent human
reviewer. Deployment verification needs access to that host. Both are
deferred independently of the v0.1.0 release.
