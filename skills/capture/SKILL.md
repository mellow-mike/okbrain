# Capture a thought or page

Preserve the original words. Choose a command based on what the user supplied.

- Save a thought with `okb capture "<text>"`. Add `--tags one,two` if useful.
- Save a page with `okb clip "<url>"`. Use `--quote "<selection>"` for a
  highlight. Enable AI tagging only when requested.
- For a named concept, use `okb new <type> "<title>" "<description>" --body "<text>"`.
- For private material, use `okb write <id> --private --type note --title "<title>" --description "<description>" --body "<text>"`.

Return the saved ID. To move an inbox capture, preview
`okb inbox file <id> <destination>` and use the returned confirmation only
after review. `okb inbox read <id>` simply clears the inbox tag.
