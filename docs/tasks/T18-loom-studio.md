# T18 — Native Loom Studio

**Goal** — Provide a standalone macOS WYSIWYG editor for Loom-authored application components and compositions.

**Create/modify** — `studio/`, `packages/compiler/src/studio/`, the extractor's primitive resolution, SwiftUI asset emission, shared React prop type emission, public primitive aliases, the build command, README and task index. Refresh stale generated demo artifacts using the compiler.

**Scope** — Native viewport with Rust/Taffy layout, indexed drawing and hit testing, image downsampling, frame/rectangle/text/button drawing, token and composition inspectors, source-preserving edits, external changes and regeneration. Support React, React Strict DOM, SwiftUI, Compose and Figma-host code. Support a project-local freeform prototype canvas with selection-to-component promotion and reviewed design tokens, named JSON compositions, Lona inline example inputs and device previews for composed screens. Add project token management, flexbox reordering, disposable layout caches, source branches and an opt-in host for concurrent Studio and API clients. Keep the compiler and source files authoritative for implementation.

**Acceptance** — Build and launch the macOS app. Run the compiler and primitives suites, the Rust release benchmark, the native drawing and ImageIO checks, and exercise packaged-worker source edits, disk watching and target regeneration. See `studio/README.md` for the commands.

**Out of scope** — Arbitrary Figma vector editing, managed cloud hosting and pushing changes into a remote design document.
