# T22 — Page settings and direct component placement

**Goal** — Let designers configure page identity and place a library composition directly from the keyboard and pointer.

**Read** — The page, entry and action contracts in `docs/spec/08-studio-flows.md`.

**Scope** — Edit titles, registered links and the entry screen. Preserve inbound connections when changing or removing a URL. Open page insertion with slash from Design and Pages, select a composition, and follow the pointer with a local layout preview until placement or cancellation.

**Acceptance** — Exercise route changes, stale edits and undo in the Studio session tests. Build the macOS app and run its media canvas check for insertion order, unchanged-slot layout reuse and preview-to-final geometry.

**Out of scope** — Publishing screen releases, remote URL redirects and inserting into named component slots.
