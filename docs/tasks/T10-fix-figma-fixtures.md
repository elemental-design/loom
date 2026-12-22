# T10 — Repair the Figma fixture wiring in demo-ds

**Goal:** `pnpm -r typecheck && pnpm -r test` is green again, and the Figma rendering path in `demo-ds` uses the `react-sketchapp2` fork as a normal dependency, with no duplicated component source.

**Read:** `docs/REVIEW-2026-10.md` §1, `docs/tasks/T09-native-primitives.md` (Design: consumer files), `docs/spec/00-overview.md` (determinism).

## Create / modify
- `examples/demo-ds/package.json`: add `"react-figmaapp": "link:../../../react-sketchapp2"` (adjust if the fork's package name differs; it must resolve to the fork's `lib/figma.js` entry or an export that exposes `View`, `Text`, `Image`, `StyleSheet`, `renderToJSON`, `Page`). The fork must declare `react: ^19` as a peer and not ship its own React copy.
- Delete `examples/demo-ds/components/fork-primitives.ts`, `examples/demo-ds/vitest.setup.ts`, and `components/Button/Button.figma.tsx`.
- `examples/demo-ds/vitest.config.ts`: remove the `Module._load` setup and the `@loom/primitives/figma` alias; use `import.meta.dirname`; alias `react-figmaapp` only if the link does not resolve.
- `components/Button/Button.loom.tsx`: restore `width="hugging"` and `height="hugging"`.
- `components/fixtures.test.tsx`: import `Button` from `./Button/Button.loom`; render it with primitives bound to the Figma host (alias `@loom/primitives` → `@loom/primitives/figma` inside the Figma test, or pass the host to `createPrimitives` and render via an alias). Pass `autoLayout: true` in both Figma tests.
- Regenerate `.loom/Button.ir.json`, `dist/web/**`, and both `__fixtures__/*.figma.json` (`UPDATE_FIXTURES=1`). Commit them.
- `packages/primitives/src/native/host-shim.d.ts`: drop the `react-figmaapp` stub if the fork ships types that satisfy `Host`.
- `examples/demo-ds/tsconfig.json`: remove the redundant `components/Badge/Badge.*.tsx` entries.

## Acceptance
- `pnpm -r typecheck && pnpm -r test` passes, including `compiler` golden `Button matches committed IR` and both `Renders to Figma JSON*` tests.
- `pnpm --filter demo-ds exec loom gen web --check` reports no drift.
- `grep -rn "Module._load\|fork-primitives" examples` returns nothing.
- `button.figma.json` root frame has `layoutMode` ≠ `"NONE"`.

## Out of scope
Tokens → Theme emitter (T11). RN example (T12). Changes to `docs/spec/`. Fork features beyond what is needed for React 19 + `alignSelf` support.

## Done when
Acceptance passes, README lists T10 as `done`, commit `T10: repair figma fixtures`.

## Local renderer setup

Keep a built `react-designapp` checkout next to `loom`. Its `packages/react-figmaapp` package exposes the Figma renderer at the package root. The pnpm override resolves its internal workspace dependency to `packages/react-designapp` in that same checkout. The fork declares React as a wildcard peer. Installing the packages as file dependencies lets pnpm bind both to the demo’s React 19 and matching test renderer.
