# T30 · Stop stale Play actions after external flow edits

**Goal** — Ensure an external edit to `loom.flow.json` cannot leave the worker applying actions against an older flow. Reuse the current restart and error protocol.

**Read** — [Studio flows](../spec/08-studio-flows.md).

**Create/Modify**

- `packages/compiler/src/studio/flow.ts`
- `packages/compiler/src/studio/watch.ts`
- `packages/compiler/src/studio/session.ts`
- `packages/compiler/src/studio/worker.ts`
- `packages/compiler/src/studio/flow.test.ts`
- `packages/compiler/src/studio/worker.test.ts`

**Spec**

- Bind the player to the exact digest already computed by `flowSource` and the component revision. Before `playPress`, `playLink`, `playBack` or `playForward`, detect mismatched, removed, invalid or redirected flow input even when a watcher event is delayed. Preserve the existing component revision guard.
- Reject stale input before evaluating the action. Discard the old player, send a request-correlated `playError` with restart guidance and send no successful playback for that action. A subsequent `playStart` reads current bytes and resets runtime state. An unchanged file or identical-byte save preserves state.
- Watch the root flow path, including creation, replacement and deletion, in both the native watcher and polling fallback. Report invalidation while idle with the existing Play error channel. Coalesce duplicate notifications. A flow-only change must not force component extraction or target regeneration.
- Preserve the existing page edit and preview digest checks. A successful in-app page edit that installs a fresh player must not invalidate itself on its own delayed watcher event. Play never writes source.

**Acceptance** — From the repository root run

```sh
pnpm --filter @loom/compiler exec vitest run src/studio/flow.test.ts src/studio/worker.test.ts src/studio/session.test.ts
pnpm --filter @loom/compiler typecheck
pnpm --filter @loom/compiler test
```

Run the source worker against a temporary copy of the media project. Change only the title between `playStart` and the next press. Test without a delay, then with watcher delivery. Require a refusal, a fresh title after restart and the save → navigate → unsave → back journey. Cover deletion, invalid JSON, same-byte saves, fallback detection, delayed notifications from local edits and no output changes.

**Out of scope** — Flow schema changes, preserving runtime state across different revisions, new Mac UI, renderer or collaboration protocol changes.

**Done when** — An external flow-only change cannot silently produce stale playback. Restarting Play recovers without restarting Studio.
