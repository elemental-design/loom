# T20 — Arrange and reuse page blocks

**Goal** — Let a designer reuse a configured page block and reorder the page in a single edit.

**Read** — `docs/spec/08-studio-flows.md`, authoring and playback v1.

**Create/modify** — The Pages sidebar, compiler flow edits, Studio session tests, and the Studio workflow guide.

**Acceptance** — Drag a block to another position in the Pages sidebar. Duplicate a selected block with Command-D or copy it to another page. Preserve its fixture, content, actions, bindings and visibility. Give each copy a unique ID within its destination page. Verify that stale or malformed edits preserve the source and that undo restores the exact prior file. Build the macOS app and run the Studio session tests.

**Out of scope** — Cross-project copying and production release delivery.
