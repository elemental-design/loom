# T17 — SwiftUI string literal fidelity

User-requested upstream improvement; independent of Figma/RN work. Leave changes uncommitted.

**Goal:** Preserve authored strings in generated Swift without invalid escapes or silent Unicode replacement.

**Read:** `03-authoring-and-lint.md`, `04-ir.md`.

**Create/Modify:** `packages/compiler/src/gen-swiftui/common.ts`, `packages/compiler/src/gen-swiftui/gen.test.ts`, `docs/swiftui.md`, this task, `docs/tasks/README.md`.

**Spec:** Emit valid Swift escapes for all control characters, literal backslashes, quotes, and interpolation-like text. Preserve multilingual text and supplementary Unicode scalars. Reject isolated UTF-16 surrogates with LOOM400 and no generated output because Swift strings cannot represent them. Cover literal content, labels, string defaults, and enum raw values. Preserve existing output for strings already emitted correctly.

**Acceptance:** Compiler TypeScript check; SwiftUI regressions with `LOOM_SWIFT_TYPECHECK=1`, including compilation against macOS/iOS Simulator and an executable scalar round-trip check; broader compiler suite with baseline failures recorded; existing Lilt output passes upstream generation drift check.

**Out of scope:** New primitives, token API changes, app changes, Figma/RN work, commits.

**Done when:** Valid strings round-trip through real Swift exactly, malformed Unicode fails before writing, and existing consumer output stays unchanged.

**Verified:** Compiler TypeScript check; all 72 SwiftUI tests with Apple checks enabled, including both SDKs, Swift package reuse, executable scalar round trips and no-write regressions. Lilt's generated output passes the upstream CLI's `--check` unchanged. Broader portable compiler suite: 153 passed, 3 Apple checks skipped, 1 previously documented Button golden-IR mismatch. No commits made.
