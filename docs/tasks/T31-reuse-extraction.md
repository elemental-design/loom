# T31 · Reuse the current extraction when Studio lints a refresh

**Goal** — Remove one full extraction pass from an ordinary Studio property edit. Keep a clean build as the reference for correctness.

**Read** — [Authoring and lint](../spec/03-authoring-and-lint.md) and [IR](../spec/04-ir.md).

**Create/Modify**

- `packages/compiler/src/lint/lint.ts`
- `packages/compiler/src/lint/lint.test.ts`
- `packages/compiler/src/studio/session.ts`
- `packages/compiler/src/studio/session.test.ts`

**Spec**

- Separate lint rule evaluation from extraction. The new evaluation function accepts the source file, relative path, IR and position map for each component from a single read. Preserve sibling context, diagnostic sort order, locations and all rules.
- Keep `lintFiles` for callers without extracted inputs. Preserve the existing extraction error path and CLI behavior. Evaluate identical inputs through either route and require identical diagnostics.
- `StudioSession.refresh` already has all four inputs from `readComponents`. Reuse those results for its lint step. Keep the candidate validation pass over changed syntax separate. Never pass stale IR from the previous revision when a source file has been mutated.
- Count `extractFile` calls with test instrumentation only. For a warm single `property` edit in an N-component project, allow at most 2N extractions across validation and refresh. A clean refresh should extract each component once. A no-change refresh should extract none.
- Compare diagnostics, positions, generated files and the selected scene with a new session opened on the same resulting sources. Keep invalid drafts out of history and output.

**Acceptance** — From the repository root run

```sh
pnpm --filter @loom/compiler exec vitest run src/lint/lint.test.ts src/studio/session.test.ts
pnpm --filter @loom/compiler typecheck
pnpm --filter @loom/compiler test
```

Cover cross-component references, a bad token at a known position, invalid extraction, a gap edit, undo and an external source change. Use deterministic call counts for the performance assertion. No wall-clock threshold in unit tests.

**Out of scope** — Persistent caches, retaining parsed files across revisions, skipping dependency validation, worker protocol changes, changing generated output or renderer work.

**Done when** — Lint and output match a fresh build and the redundant refresh pass is gone. Track dependency-aware reuse as a separate task.
