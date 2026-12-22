# T29 · Preserve edited web output in Studio and the CLI

**Goal** — Protect a locally edited generated React component even when its original header is intact. Make the CLI and Studio consult the same last-written bytes.

**Read** — [IR](../spec/04-ir.md) and [Web codegen](../spec/05-web-codegen.md).

**Create/Modify**

- `packages/compiler/src/gen-web/outputs.ts`
- `packages/compiler/src/gen-web/gen.ts`
- `packages/compiler/src/gen-web/gen.test.tsx`
- `packages/compiler/src/studio/targets.ts`
- `packages/compiler/src/studio/session.test.ts`

**Spec**

- Extract T28’s read-only planning step. Use it from both writers for reusable web components. Keep snapshot TSX separate. Preserve Studio’s project boundary and validate every destination before applying changes.
- Use one deterministic, versioned web receipt at `<out.web>/.loom-web-outputs.json`. Record a Loom owner marker, configured component directory, relative file names, component IDs and SHA-256 hashes of emitted bytes. Keep entries sorted and paths portable. Reject malformed, linked, unrelated or escaping records before any writes. Never treat a manifest path as permission to write outside the configured output.
- Safe cases include a new path, the exact desired bytes and an unchanged file from the last successful generation. Replace or prune only verified managed files. A body edit, wrong owner or missing evidence for a changed file blocks the batch. Give the user a path and recovery advice. Preserve local edits and prior receipts.
- A legacy file identical to the desired output may be adopted on successful generation. An intact header alone never proves that different bytes are safe. Use matching entries from the existing Studio manifest for a one-time migration. Retire the corresponding web entries only on success. Studio’s generic cleanup must never delete reusable web files independently.
- Inspect Studio’s old manifest before writes. Publish receipts last. Skip unchanged writes. Failed preflight leaves all outputs untouched. `--check` is read-only and can succeed on identical legacy output without a receipt. Preserve `LOOM320` for ordinary drift. A blocked write reports `LOOM321`. Do not advise regeneration when manual resolution is needed.
- Allow a deliberately empty Studio project to open without authorizing blanket cleanup. Preserve the CLI’s missing-IR guard. No new dependencies.

**Acceptance** — From the repository root run

```sh
pnpm --filter @loom/compiler exec vitest run src/gen-web/gen.test.tsx src/studio/session.test.ts
pnpm --filter @loom/compiler typecheck
pnpm --filter @loom/compiler test
```

Test both writer orders, body edits under intact headers, edited orphans, clean regeneration after a source change, zero-write repeats, legacy adoption, empty projects and a corrupt or redirected receipt blocking the entire batch. Compare the output tree and both receipts before and after each refusal.

**Out of scope** — Other target receipts, automatic adoption of unknown edits, copying source into app modules, arbitrary code import, cross-process locking and crash recovery.

**Done when** — Either writer can follow the other, ordinary source edits regenerate correctly, and both preserve local edits and explain the conflict.
