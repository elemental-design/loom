# T23 — Hierarchical token paths and tonal palette tools

**Goal** — Author a semantic color once, find it by path, and choose a shade from its actual generated palette.

**Read** — Token naming, palette and emitter contracts in `docs/spec/01-tokens.md`.

**Scope** — Dotted source keys, target naming and collision checks, nested color export, path filtering, token context menus, seed-linked tone selection, atomic bulk token updates and local DESIGN.md export in Studio.

**Acceptance** — Round-trip a dotted source edit and undo it. Verify CSS, native dictionary, SwiftUI asset and DTCG names. Verify that the selectable ramp swatches match the generated role values. Verify bulk rollback, stale revision rejection and undo/redo. Parse exported DESIGN.md front matter independently. Typecheck the workspace and build Studio.

**Out of scope** — Importing DTCG projects, dark theme generation and editing arbitrary alias chains.
