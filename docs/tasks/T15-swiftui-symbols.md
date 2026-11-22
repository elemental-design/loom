# T15 — SwiftUI symbol isolation

User-requested upstream improvement; independent of Figma/RN work. Leave changes uncommitted.

**Goal:** Allow ordinary design-system component names such as Button, Text, Color and Font without colliding with native framework symbols.

**Read:** `03-authoring-and-lint.md`, `04-ir.md`.

**Create/Modify:** `packages/compiler/src/gen-swiftui/*`, `docs/swiftui.md`, this task, `docs/tasks/README.md`, `docs/OPEN_QUESTIONS.md`.

**Spec:** Qualify native framework and standard-library symbols in generated views and tokens. Keep authored component names unchanged. Reserve generator-owned and module names, and diagnose prop names that shadow namespaces or referenced components. Continue rejecting duplicate component names before writing. Compile collision fixtures against both Apple platform SDKs.

**Acceptance:** Compiler TypeScript check; SwiftUI regression suite with Apple SDK compilation; broader compiler suite with existing baseline failures recorded.

**Out of scope:** New primitives, padding/layout features, changes to Lilt, RN/Figma work, commits.

**Done when:** Components named after native views and scalar types compile, invalid names fail with LOOM400 and no output, and documentation explains the remaining reserved names.

**Verified:** Compiler TypeScript check; all 51 SwiftUI tests, including generated-code compilation against macOS and iOS Simulator SDKs. Collision fixtures cover 22 native/framework type names, component composition, props named after framework types, and optional/required actions. Broader compiler suite: 135 passed, 1 previously documented Button golden-IR mismatch. No commits made.
