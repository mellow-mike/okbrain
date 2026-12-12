# Reference registry

Use the [architecture guide](../../CONTEXT.md) for implemented behavior.
These links identify upstream formats, platform interfaces and design inputs.
R3 is the interchange baseline. R4 is kept read-only. R5 describes the
static viewer. R30 and R33 cover the live app.

| ID | Area | Source |
| --- | --- | --- |
| R1 | OKF format & conformance | [Original OKF snapshot](https://github.com/GoogleCloudPlatform/knowledge-catalog/tree/main/okf) |
| R2 | KM concepts, feature framing | [Knowledge Management preview](10.4324_9781315715117_previewpdf.pdf) |
| R3 | OKF format & conformance; enrichment agent conventions; viewer | [Open Knowledge Format v0.2](https://github.com/GoogleCloudPlatform/open-knowledge-format/tree/ad30107) |
| R4 | conformance fixture | [Acme Retail fixture](../../bundles/README.md) |
| R5 | Original app system and current static viewer | [Original viewer design](https://claude.ai/code/artifact/878ec54e-7236-4282-b03b-7985cacbc7f4) |
| R6 | Coding sessions | [Pi sessions and context](https://docs.pi.dev/latest/sessions), [Pi Durable design](https://earendil.com/posts/pi-durable/), [v1.0.0 SDK](https://github.com/earendil-works/pi/blob/v1.0.0/packages/durable/README.md), and [durable tool tasks](https://github.com/earendil-works/pi/blob/v1.0.0/packages/durable/src/harness/tool.ts) |
| R7 | Personal second brain | [Meta Muse](https://about.fb.com/news/2026/09/introducing-muse-personal-ai-agent/) |
| R8 | Personal subscription inference | [Sign in with ChatGPT](https://developers.openai.com/siwc/token-sharing-open-source) |
| R9 | Conversation import | [ChatGPT data export](https://help.openai.com/en/articles/7260999-exporting-your-chatgpt-history-and-data) and [Claude data export](https://support.claude.com/en/articles/9450526-export-your-claude-data) |
| R10 | Project setup and run isolation | [Replicas environments](https://replicas.dev/blog/replicas-v1) and [security](https://replicas.dev/security) |
| R11 | Scope, integrations, and handoff | [Indent onboarding](https://docs.indent.com/), [environments](https://docs.indent.com/getting-started/environments/), and [agent swarms](https://docs.indent.com/working-with-indent/agent-swarms/) |
| R12 | Personal source formats | [Firefox bookmark export](https://support.mozilla.org/en-US/kb/export-firefox-bookmarks-to-backup-or-transfer) and [Notion export formats](https://www.notion.com/help/export-your-content) |
| R13 | macOS runtime | [WebKit navigation delegate](https://developer.apple.com/documentation/webkit/wknavigationdelegate) and [SQLite distribution](https://www.sqlite.org/download.html) |
| R14 | Editor integration | [VS Code commands](https://code.visualstudio.com/api/extension-guides/command), [extension manifest](https://code.visualstudio.com/api/references/extension-manifest), and [secret storage](https://code.visualstudio.com/api/extension-capabilities/common-capabilities#data-storage) |
| R15 | Live personal sources | [Notion page Markdown API](https://developers.notion.com/reference/retrieve-page-markdown) |
| R16 | Coding repository handoff | [Git apply](https://git-scm.com/docs/git-apply), [GitHub issues](https://docs.github.com/en/rest/issues/issues#get-an-issue), [pull requests](https://docs.github.com/en/rest/pulls/pulls#create-a-pull-request), [branch comparison](https://docs.github.com/en/pull-requests/committing-changes-to-your-project/viewing-and-comparing-commits/comparing-commits), [Git trees](https://docs.github.com/en/rest/git/trees), and [Git refs](https://docs.github.com/en/rest/git/refs#create-a-reference) |
| R17 | Coding worker isolation | [Docker container runtime controls](https://docs.docker.com/reference/cli/docker/container/run/), [bind mounts](https://docs.docker.com/engine/storage/bind-mounts/), and the [`none` network driver](https://docs.docker.com/engine/network/drivers/none/) |
| R18 | Personal Ask streaming | [OpenAI Chat Completions](https://platform.openai.com/docs/api-reference/chat), [Anthropic Messages streaming](https://platform.claude.com/docs/en/build-with-claude/streaming), and [Gemini content generation](https://ai.google.dev/api/generate-content) |
| R19 | Offline email and calendar imports | [PostalMime parser options](https://postal-mime.postalsys.com/docs/api/options/), [iCalendar (RFC 5545)](https://www.rfc-editor.org/rfc/rfc5545.html), and [ICAL.js](https://github.com/kewisch/ical.js) |
| R20 | Optional local search cache | [Bun SQL](https://bun.com/docs/runtime/sql) and [pgvector](https://github.com/pgvector/pgvector) |
| R21 | Coding project models | [Pi AI Google provider](https://github.com/earendil-works/pi/blob/v1.0.0/packages/ai/src/providers/google.ts) and [Gemini API keys](https://ai.google.dev/gemini-api/docs/api-key) |
| R22 | Native release packaging | [Apple distribution signing](https://developer.apple.com/documentation/xcode/creating-distribution-signed-code-for-the-mac), [Apple notarization](https://developer.apple.com/documentation/security/customizing-the-notarization-workflow), and [Microsoft SignTool](https://learn.microsoft.com/en-us/windows/win32/seccrypto/signtool) |
| R23 | Personal sync setup and recovery | [Git repository configuration](https://git-scm.com/docs/git-config), [command environment options](https://git-scm.com/docs/git), [remotes](https://git-scm.com/docs/git-remote), [rebase](https://git-scm.com/docs/git-rebase), [index conflict stages](https://git-scm.com/docs/git-checkout#Documentation/git-checkout.txt---ours), and [GitHub HTTPS token use](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens#using-a-personal-access-token-on-the-command-line) |
| R24 | Personal web fetching | [Bun 1.4.3 proxy handling](https://bun.com/blog/release-notes/bun-v1.4.3) and [Bun Fetch with a prechecked address](https://bun.com/docs/runtime/networking/fetch#connecting-to-a-specific-address) |
| R25 | Coding deployment diagnostics | [OpenAI model retrieval](https://developers.openai.com/api/reference/resources/models/methods/retrieve), [Claude model retrieval](https://platform.claude.com/docs/en/api/models/retrieve), and [Gemini model retrieval](https://aistudio.google.com/api-reference/models/get-model) |
| R26 | Coding project setup | [Git fetch](https://git-scm.com/docs/git-fetch), [Git checkout](https://git-scm.com/docs/git-checkout), and [GitHub checkout setup](https://docs.github.com/en/repositories/creating-and-managing-repositories/cloning-a-repository) |
| R27 | Coding evaluation setup | [Vite v7.0.0 release](https://github.com/vitejs/vite/releases/tag/v7.0.0) and [Git symlink configuration](https://git-scm.com/docs/git-config#Documentation/git-config.txt-coresymlinks) |
| R28 | Coding repository map | [Memorilla: Latent Semantic Memory for LLMs](https://arxiv.org/html/2610.21375v3) |
| R29 | Coding model routing | [OpenRouter provider selection](https://openrouter.ai/docs/guides/routing/provider-selection.md), [current API key](https://openrouter.ai/docs/api/api-reference/api-keys/get-current-api-key.md), and Pi AI 1.0.0's bundled OpenRouter provider and model catalog (`@earendil-works/pi-ai/providers/openrouter`) |
| R30 | Live Knowledge and Work workspaces | Maintainer’s Enterprise Coding Agent Figma export |
| R31 | Task budgets and batched reads | [Indent spending limits](https://indent.com/changelog/2026-11-17), [Code Mode](https://indent.com/blog/code-mode), [tool ranking](https://indent.com/blog/how-we-built-code-mode) and [Augment’s Pi harness](https://www.augmentcode.com/blog/auggie-cli-harness-rebuild-53-percent-cheaper) |
| R32 | Local indexing and context costs | [Cursor indexing](https://cursor.com/blog/secure-codebase-indexing), [stable prompt prefixes](https://developers.openai.com/api/docs/guides/keep-prefix-unchanged) and [retrieval cost study](https://arxiv.org/abs/2611.22238) |
| R33 | [Interface review](../interface/README.md) | [Bear search](https://bear.app/faq/how-to-search-notes-in-bear/), [Linear search](https://linear.app/docs/search), [Obsidian graph](https://obsidian.md/help/plugins/graph), [GitHub file review](https://docs.github.com/en/pull-requests/how-tos/review-pull-requests/reviewing-proposed-changes-in-a-pull-request) and [W3C modal dialogs](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/) |

## Research references

Background reading for retrieval, orchestration, review and personal knowledge.
Use [the benchmarks](../CODING.md) for measurements specific to okbrain.

- [TDAD: Test-driven agentic development: Reducing code regressions in AI coding agents via graph-based impact analysis](https://doi.org/10.48550/arxiv.2603.17973) (2026)
- [Code isn't memory: A structural codebase index inside a coding agent](https://doi.org/10.48550/arxiv.2606.22417) (2026)
- [Is escalation worth it? On the depth of LLM cascades](https://doi.org/10.48550/arxiv.2605.06350) (2026)
- [Why do multi-agent LLM systems fail?](https://doi.org/10.48550/arxiv.2503.13657) (2025)
- [LocAgent: Graph-guided LLM agents for code localization](https://doi.org/10.18653/v1/2025.acl-long.426) (2025)
- [Repository Intelligence Graph: Deterministic architectural map for LLM code assistants](https://doi.org/10.48550/arxiv.2601.10112) (2026)
- [Context length alone hurts LLM performance despite perfect retrieval](https://doi.org/10.48550/arxiv.2510.05381) (2025)
- [Memorilla: Latent semantic memory for LLMs](https://doi.org/10.48550/arxiv.2610.21375) (2026)
- [The missing complement: State-conditioned minimal sufficient evidence for coding agents](https://doi.org/10.48550/arxiv.2609.20050) (2026)
- [Evaluating AGENTS.md: Are repository-level context files helpful for coding agents?](https://doi.org/10.48550/arXiv.2602.11988) (2026)
- [SWE-Skills-Bench: Do agent skills actually help in real-world software engineering?](https://doi.org/10.48550/arxiv.2603.15401) (2026)
- [Tree navigation without LLM summaries: A matched-cost study of hierarchical retrieval for long-document QA](https://doi.org/10.48550/arxiv.2610.06902) (2026)
- [Keeping found things found on the web](https://doi.org/10.1145/502585.502607) (2001)
- [Towards a science of scaling agent systems](https://doi.org/10.48550/arxiv.2512.08296) (2025)
- [When sub-agents work in parallel: The promises and pitfalls of dynamic concurrency in long-horizon coding tasks](https://doi.org/10.48550/arxiv.2610.10263) (2026)
- [LLMRouterBench: A massive benchmark and unified framework for LLM routing](https://doi.org/10.48550/arxiv.2601.07206) (2026)
- [Lost in the middle: How language models use long contexts](https://doi.org/10.1162/tacl_a_00638) (2024)
- [RepoBench: Benchmarking repository-level code auto-completion systems](https://doi.org/10.48550/arXiv.2306.03091) (2023)
- [Lessons from luck: Do LLM-written lessons carry chance into an agent's next decision?](https://doi.org/10.48550/arxiv.2610.33029) (2026)
- [Reliable memory from unstable growth: Curating self-written agent playbooks with randomized experiments](https://doi.org/10.48550/arxiv.2610.18427) (2026)
- [Delivery, not storage: Cue-anchored working memory as a harness property for coding agents](https://doi.org/10.48550/arxiv.2607.20972) (2026)
- [On the role of fault localization context for LLM-based program repair](https://doi.org/10.48550/arxiv.2604.05481) (2026)
- [The hidden costs of forgetting: A study of trajectory deletion in software engineering agents](https://doi.org/10.48550/arxiv.2610.35496) (2026)
- [Codebase-Memory: Tree-sitter-based knowledge graphs for LLM code exploration via MCP](https://doi.org/10.48550/arxiv.2603.27277) (2026)
- [Certified long-horizon code agent evolution via validation-gated skill optimization](https://doi.org/10.48550/arxiv.2609.32990) (2026)
- [AECP: Artifact-exclusive communication protocol for multi-agent code generation](https://doi.org/10.48550/arxiv.2610.06481) (2026)
- [RepoCoder: Repository-level code completion through iterative retrieval and generation](https://doi.org/10.18653/v1/2023.emnlp-main.151) (2023)
- [Agentic context engineering: Evolving contexts for self-improving language models](https://doi.org/10.48550/arxiv.2510.04618) (2025)
