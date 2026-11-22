# T13 — SwiftUI codegen

User-requested scope, independent of the existing Figma/RN task queue. Leave changes uncommitted.

**Goal:** Provide a first-party SwiftUI generator for the portable UI subset used by Lilt, with explicit diagnostics for unsupported IR.

**Read:** `03-authoring-and-lint.md`, `04-ir.md`.

**Create/Modify:** `packages/compiler/src/gen-swiftui/*`, compiler `config.ts`, `cli.ts`, `index.ts`; `README.md`, `docs/swiftui.md`, this task, `docs/tasks/README.md`, `docs/OPEN_QUESTIONS.md`. Consumer integration lives in the separate Lilt checkout.

**Spec:**
- `loom gen swiftui [--check]`, optional `swiftui` config, public library API.
- Native stacks/text/buttons/spacers/dividers; typed/defaulted props, visibility conditions, closed token variants, scalar token padding, logical alignment, accessibility labels/headers.
- Generated Swift tokens and asset catalogs, complete opt-in dark palettes with declared contrast validation, Dynamic Type and typography leading.
- Deterministic output; error before writing on unsupported syntax; never overwrite hand-written files; prune only owned output; check mode is read-only.
- Source diagnostics use `LOOM400`; drift uses `LOOM420`; write protection uses `LOOM421`.

**Acceptance:**
- Compiler TypeScript check.
- SwiftUI generator tests, including `LOOM_SWIFT_TYPECHECK=1` on macOS to compile representative generated output against the Apple SDK.
- Existing compiler tests: record unrelated baseline failures without rewriting fixtures.
- Lilt: regenerate, check drift, web tests/build, Swift integration tests, macOS and iOS Simulator builds.

**Out of scope:** images/icon mapping, component references, child slots, repeats, percentage layout, spaceBetween, multi-parameter style variants, RN/Figma tasks, spec/decision rewrites, commits.

**Done when:** acceptance passes (or existing failures are documented) and Lilt consumes upstream generation without its private emitter.

**Verified:** 22 generator tests including Apple SDK compilation; compiler typecheck; Lilt 59 TypeScript tests and 8 Swift tests; generator drift check and web/macOS/iOS builds. Existing compiler Button golden-IR mismatch and workspace bootstrap dependency are documented in `docs/swiftui.md`. No commits made.
