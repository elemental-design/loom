# T21 — Author stateful page interactions

**Goal** — Author a Save interaction entirely in Studio, starting with empty pages.

**Read** — The actions, bindings and visibility contract in `docs/spec/08-studio-flows.md`.

**Create/modify** — Flow edit commands, Pages Connections controls, playback snapshot metadata, Studio session tests, and the Studio workflow guide.

**Acceptance** — Create a boolean, bind a block input to it, wire a press to toggle it, and use it to conditionally display a block on another page. Verify the rendered button label, visibility, and restart behavior. Reject duplicate names, unknown keys, invalid input types and removal of a referenced key. Verify undo restores the prior source. Build the macOS app and typecheck the workspace.

**Out of scope** — Non-boolean state, computed expressions, and persistent per-user state.
