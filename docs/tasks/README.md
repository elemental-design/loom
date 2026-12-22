# Tasks

Do tasks in order. Statuses: `todo` / `done`. One task per session; commit when done: `T03: <title>`.

| ID | Title | Depends | Status |
| --- | --- | --- | --- |
| T00 | Monorepo scaffold | — | done |
| T01 | Palette generation + contrast validation | T00 | done |
| T02 | Token emitters (CSS, shadcn aliases, TS types) | T01 | done |
| T03 | Primitive shared types | T00 | done |
| T04 | Web primitives + primitives.css | T03 | done |
| T05 | demo-ds fixtures + demo app | T02, T04 | done |
| T06 | IR types, evaluator, extractor | T05 | done |
| T07 | Lint rules | T06 | done |
| T08 | Standalone web codegen + drift check | T07 | done |
| T09 | Native primitives (RN, react-sketchapp, react-figmaapp) | T04 | done |
| T10 | Repair Figma fixture wiring in demo-ds | T09 | done |
| T11 | Tokens → native `Theme` emitter | T02, T09 | done |
| T12 | React Native example app | T11 | done |
| T13 | SwiftUI codegen (user-requested, independent track) | T02, T06, T07 | done |
| T14 | SwiftUI component composition (user-requested) | T13 | done |
| T15 | SwiftUI symbol isolation (user-requested) | T14 | done |
| T16 | SwiftUI package reuse (user-requested) | T15 | done |
| T17 | SwiftUI string literal fidelity (user-requested) | T16 | done |
| T18 | Native Loom Studio, canvas authoring and live targets (user-requested) | T08, T09, T17 | done |
| T19 | Photo and video example apps with native image benchmarks (user-requested) | T18 | done |
| T20 | Arrange and reuse page blocks | T18 | done |
| T21 | Author stateful page interactions | T20 | done |
| T22 | Page settings and direct component placement | T21 | done |
| T23 | Hierarchical token paths and tonal palette tools | T18 | done |
| T24 | Preview seed impact and scale bulk edits | T23 | done |
| T25 | Token usage across component variants | T24 | done |
| T26 | Open a token’s matching fixture and layer | T25 | done |
| T27 | Duplicate a page for a design variation | T22 | done |
| [T28](T28-web-output-safety.md) | Protect existing code during web generation | T08 | done |
| [T33](T33-token-studio.md) | Token libraries and design review experiments (user-requested independent track) | T23, T24, T25, T26, T27 | done |
| [T29](T29-web-receipts.md) | Preserve edited web output in Studio and the CLI | T18, T28 | todo |
| [T30](T30-stale-playback.md) | Stop stale Play actions after external flow edits | T21, T27 | todo |
| [T31](T31-reuse-extraction.md) | Reuse the current extraction when Studio lints a refresh | T07, T18 | todo |
| [T32](T32-preview-source-install.md) | Preview copying one React, SwiftUI or Compose control | T29 | todo |

The [Studio roadmap](../plan/README.md) explains the sequence and the release tests. This table tracks implementation status.

T10–T12 come from `docs/REVIEW-2026-10.md` (post-T09 review: what blocks first real use).

T01–T02 (tokens) and T03–T04 (primitives) are independent tracks after T00 and may be done in either order.

## Task file template (for adding tasks)

`Goal` · `Read` (spec files only) · `Create/Modify` (exact paths) · `Spec` (precise behavior) · `Acceptance` (commands + named tests) · `Out of scope` · `Done when`.

Keep each task under ~100 lines. If it needs more, split it.
