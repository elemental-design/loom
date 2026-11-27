# T14 — SwiftUI component composition

User-requested upstream improvement; independent of Figma/RN work. Leave changes uncommitted.

**Goal:** Reuse authored Loom components inside other components in native SwiftUI output.

**Read:** `03-authoring-and-lint.md`, `04-ir.md`.

**Create/Modify:** `packages/compiler/src/gen-swiftui/*`, `docs/swiftui.md`, this task, `docs/tasks/README.md`, `docs/OPEN_QUESTIONS.md`. Consumer demonstration in Lilt's `ClozePrompt.loom.tsx` and regenerated native output.

**Spec:** Resolve references by Loom ID; emit native view calls with typed scalar, enum, and action arguments. Preserve child defaults and optional values. Validate missing/unknown props, incompatible enum domains, absent references, and recursive component graphs before writing. Output must not depend on input order. Continue rejecting slots, arrays, repeats, and unsupported expressions.

**Acceptance:** TypeScript check; generator regression tests and Apple SDK typecheck; Lilt regeneration/drift check, web tests/build, Swift tests, macOS/iOS builds.

**Out of scope:** New primitives, child slots, repeats, image/icon mapping, RN/Figma changes, commits.

**Done when:** A composed Lilt prompt generates and compiles on both Apple targets, with failures covered by regression tests.

**Verified:** Compiler TypeScript check; 32 generator tests including Apple SDK compilation; Lilt native regeneration/drift check, 70 web tests and 8 Swift integration tests, web/macOS/iOS Simulator builds. Broader compiler suite: 115 passed, 1 skipped Apple opt-in test, 1 existing Button golden-IR mismatch (documented in `docs/swiftui.md`). No commits made.
