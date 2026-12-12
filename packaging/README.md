# Packaging and releases

## Build or download

From the repository root, run `bun install --frozen-lockfile` with Bun 1.4.3
(the CI version) or newer.

| Target | Local command | Result |
| --- | --- | --- |
| CLI | `bun run build` | `bin/okb` (`okb.exe` on Windows) and the matching `vec0` library |
| Host archive | `bun run package` | Archive and `SHA256SUMS.txt` in `dist/` using the installed sqlite-vec |
| macOS app | `bun run package:mac --smoke` | ZIP in `dist/` for this Mac’s architecture. Requires Xcode command-line tools and a SQLite download |
| VS Code or Cursor | `bun run package:ide` | `dist/okbrain-coding.vsix`. Use Node.js 22 and Bun |

**Save any existing artifacts before running `bun run package`.** The
unsigned CLI packager clears `dist/`. Its archive includes the local server,
GUI, MCP, Pi runtime, guides, license and [import notices](OFFLINE-IMPORT-NOTICES.md).
Keep `vec0.so`, `vec0.dylib` or `vec0.dll` beside the executable, or set
`OKB_SQLITE_VEC` to its path. For vector search with the standalone macOS CLI,
run `brew install sqlite` or set `OKB_SQLITE_LIB` to an extension-capable
`libsqlite3.dylib`. The app bundles its own SQLite.

The [CI workflow](../.github/workflows/ci.yml) also provides two downloads.

- For Apple silicon, choose `okbrain-macos-15`. For Intel, choose
  `okbrain-macos-15-intel`. Extract the archive and move **okbrain.app** to
  Applications. The ad hoc signature may prompt for first-launch approval
  in **System Settings → Privacy & Security**.
- For the [editor extension](../integrations/vscode/README.md), download
  `okbrain-editor-extension` and install the extracted VSIX.

## Check a build

CI assembles five CLI archives (Linux and macOS on x64 and arm64, Windows
on x64), two Mac app ZIPs and the VSIX. To reproduce the check on Linux
with `tar`, `zip` and network access, run these commands in order.

```sh
bun run scripts/package-release.ts
# Copy both Mac app ZIPs from the same commit into dist/ now.
bun run package:ide
bun run scripts/release-assets.ts assemble
bun run scripts/release-assets.ts verify
```

The [asset checker](../scripts/release-assets.ts) requires exactly those
eight files and the checksum manifest. For an individual download, compare
the matching line in `SHA256SUMS.txt` with `sha256sum FILE` on Linux,
`shasum -a 256 FILE` on macOS or `Get-FileHash FILE -Algorithm SHA256` in
PowerShell. The current [tag workflow](../.github/workflows/release.yml)
checks hashes and publishes directly when a pushed tag matches the version
in `package.json` with a leading `v`. The manifest is unsigned.

## Before tagging v0.1.0

The [release plan](../ROADMAP.md#v010-release) calls for GitHub Releases
only. The following work is pending.

1. The maintainer creates a dedicated Ed25519 key with a certification-only
   primary key and a signing subkey. Commit the armored public key as
   `packaging/okbrain-release-key.asc` and pin its primary fingerprint.
2. Protect the `release` environment with maintainer review and allow
   `main` and `v*` tags. Put only the armored **signing subkey** export
   and passphrase in `OKB_RELEASE_GPG_PRIVATE_KEY` and
   `OKB_RELEASE_GPG_PASSPHRASE`. Keep secret material out of logs and Git.
3. Add detached signing of `SHA256SUMS.txt` as `SHA256SUMS.txt.asc`, verify
   it against the pinned primary fingerprint before publishing, and add
   GitHub build attestations for each asset. Test tampering, wrong keys and
   expired or revoked signatures.
4. Add a signed dry run from `main` that publishes nothing. Verify the
   downloaded signature and checksums before the maintainer tags the
   reviewed commit. Document how to verify each published asset.

## Optional native signing

Native publisher signing requires separate credentials. These local builds
are outside the current tag workflow.

**macOS.** Install the Developer ID Application identity in the build
user’s Keychain and configure a notarytool profile. Set `OKB_MAC_SIGN_IDENTITY`
and `OKB_MAC_NOTARY_PROFILE`, then run `bun run package:mac --sign --smoke`
on each architecture. The packager signs the libraries, executable and app,
runs the smoke test, submits the app to Apple, and checks the stapled ticket.
Test the `-notarized.zip` on another Mac.
[Apple signing](https://developer.apple.com/documentation/xcode/creating-distribution-signed-code-for-the-mac)
and [notarization](https://developer.apple.com/documentation/security/customizing-the-notarization-workflow)

**Windows x64.** Install the Windows SDK with `signtool.exe` on `PATH`.
The build user needs the certificate in the Personal store and access to
its private key. Set `OKB_WINDOWS_SIGN_THUMBPRINT` to its 40 hexadecimal
digits and `OKB_WINDOWS_TIMESTAMP_URL` to the publisher’s HTTPS RFC 3161
endpoint. Run `bun run package --sign` to sign and verify `okb.exe` and
`vec0.dll`, then create the `-signed.zip` and `SHA256SUMS-windows-signed.txt`.
[Microsoft SignTool](https://learn.microsoft.com/en-us/windows/win32/seccrypto/signtool)
