# T28 · Protect existing code during web generation

**Goal** — Run `loom gen web` in an existing app without replacing a hand-written control or pruning other files when a destination conflicts.

**Read** — [Web codegen](../spec/05-web-codegen.md) and [IR](../spec/04-ir.md).

**Create/Modify**

- `packages/compiler/src/gen-web/gen.ts`
- `packages/compiler/src/gen-web/outputs.ts`
- `packages/compiler/src/gen-web/gen.test.tsx`
- `docs/OPEN_QUESTIONS.md` (append the v1 ownership and diagnostic question)

**Spec**

- Preflight the complete web batch before creating directories, writing components or pruning orphans. Share the checks between generation and `--check`. Report conflicts as deterministic `LOOM321 path:1:1` errors that explain how to resolve them.
- Reject ambiguous output names, path traversal from an IR name, linked output ancestors (including dangling symlinks), linked or non-regular destinations and hand-written files. Match the web emitter’s header when deciding ownership. A generic Loom prefix is insufficient. Leave unrelated files and links alone.
- Missing, empty or truncated IR must never authorize cleanup. Require enough v1 metadata to recognize the generated file on the next run. Tell the user to run `loom extract` if that information is missing. Keep `LOOM320` for ordinary drift in check mode. Preserve output bytes, skip identical writes and still remove genuine obsolete generated components on a clean run.
- Use only existing dependencies. Exercise real disposable output trees and the public generation functions.

**Acceptance** — From the repository root run

```sh
pnpm --filter @loom/compiler exec vitest run src/gen-web/gen.test.tsx
pnpm --filter @loom/compiler typecheck
pnpm --filter @loom/compiler test
```

Cover a mixed batch with a late collision and an orphan, links and special destinations, missing inputs, normalized name collisions, safe cleanup, idempotence and the existing golden files.

**Out of scope** — Content receipts for edited generated bodies, cross-process transactions, Studio’s separate filesystem writer, other targets, new CLI flags, renderer and language changes.

**Done when** — Both modes report collisions without side effects, normal regeneration and drift checks pass, and the task table is current.
