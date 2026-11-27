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
| T10 | Repair Figma fixture wiring in demo-ds | T09 | todo |
| T11 | Tokens → native `Theme` emitter | T02, T09 | todo |
| T12 | React Native example app | T11 | todo |
| T13 | SwiftUI codegen (user-requested, independent track) | T02, T06, T07 | done |
| T14 | SwiftUI component composition (user-requested) | T13 | done |
| T15 | SwiftUI symbol isolation (user-requested) | T14 | done |
| T16 | SwiftUI package reuse (user-requested) | T15 | done |
| T17 | SwiftUI string literal fidelity (user-requested) | T16 | done |

T10–T12 come from `docs/REVIEW-2026-10.md` (post-T09 review: what blocks first real use).

T01–T02 (tokens) and T03–T04 (primitives) are independent tracks after T00 and may be done in either order.

## Task file template (for adding tasks)

`Goal` · `Read` (spec files only) · `Create/Modify` (exact paths) · `Spec` (precise behavior) · `Acceptance` (commands + named tests) · `Out of scope` · `Done when`.

Keep each task under ~100 lines. If it needs more, split it.
