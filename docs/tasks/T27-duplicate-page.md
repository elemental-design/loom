# T27 — Duplicate a page for a design variation

**Goal** — Start an alternative layout from an existing page with its fixtures, state bindings, and interactions intact.

**Read** — Page and action contracts in `docs/spec/08-studio-flows.md`.

**Scope** — Add Duplicate Page to the Pages workspace. Insert the new page directly after its source with a unique ID and title. Keep block IDs scoped to their page. Preserve links to other pages, point copied self-links to the new page, and retain the original page's entry status and registered URL.

**Acceptance** — Verify the page order, visibility, fixtures, bindings, actions, repeated duplication, and exact-source undo/redo. Build Studio and typecheck.

**Out of scope** — Traffic assignment, duplicating state keys and automatic public URL allocation.
