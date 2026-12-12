---
name: verify
description: Verify okbrain changes through the CLI, local app and exported HTML viewer.
---

# Verify okbrain

Run from the repository root with Bun 1.4.3 or newer. Check each exit
status, including when saving logs. Report failures and skipped checks.

```sh
bun install --frozen-lockfile
bun run typecheck
bun test
bun run build
```

## Exercise the CLI

Use a disposable copy of the example bundle and isolated app settings.
Keep `bundles/acme_retail` read-only. Copy it first for compatibility tests.
Use a test environment without provider keys for offline checks.

```sh
(
  set -eu
  scratch=$(mktemp -d)
  trap 'rm -r "$scratch"' EXIT
  export XDG_CONFIG_HOME="$scratch/config" XDG_DATA_HOME="$scratch/data"
  export APPDATA="$scratch/config" LOCALAPPDATA="$scratch/data"
  cp -R bundles/example "$scratch/brain"
  bin/okb --bundle "$scratch/brain" index
  bin/okb --bundle "$scratch/brain" search Zettelkasten --json
  bin/okb --bundle "$scratch/brain" doctor
  bin/okb --bundle "$scratch/brain" export-viz
)
```

Expect a matching note and a clean report. Exercise changed operations
through their usual CLI, API or MCP adapter. For repository selection or
import changes, rerun `bun run scripts/benchmark-coding-atlas.ts` and update
the [coding guide](../../../docs/CODING.md).

## Exercise the interface

```sh
bunx --bun playwright install --only-shell chromium
bun run smoke:browser
bun run scripts/measure-interface.ts --json
```

Set `OKB_SMOKE_CHROMIUM` to use an installed browser instead of downloading
Chromium. The smoke script starts its own local API with fixtures, checks
keyboard flows at 375 px, and opens the exported viewer offline. The
measurement script uses the compiled binary. Pass `--screenshots DIR` to
inspect layout, themes and motion settings.

For a manual check, run `bin/okb --bundle "$scratch/brain" serve --desktop`
inside the disposable environment above. Use the loopback address printed
by that process. Check changed flows for page errors, unexpected network
requests and HTTP failures. Verify that a refused action displays its
reason. Stop only the server you started before deleting the temporary copy.
