# T12 — React Native example app

**Goal:** prove the `react-native` export condition of `@loom/primitives` end to end: an Expo app in `examples/demo-rn` renders the demo-ds `Button`, `Badge`, and `Catalog` compositions under `ThemeProvider` with the generated theme.

**Read:** `docs/tasks/T09-native-primitives.md` (Design, Mapping), `docs/REVIEW-2026-10.md` §2, `docs/spec/02-primitives.md` (Semantics).

**Depends:** T11.

## Create / modify
- `examples/demo-rn/` — minimal Expo (managed) app: `package.json`, `app.json`, `App.tsx`, `tsconfig.json`, `metro.config.js` (watch the pnpm workspace; `unstable_enablePackageExports: true` so the `react-native` condition resolves).
- `App.tsx` imports components from `../demo-ds/components/*/*.loom` and `theme` from `../demo-ds/generated/theme`; renders each composition in a `ScrollView` with a caption.
- `packages/primitives/src/native/host.ts` — add an optional `Icon?: ComponentType<{ name: string; size: number; color: string }>` host slot. `create.tsx` uses it when present, otherwise keeps the LOOM303 placeholder.
- `packages/primitives/src/native/rn.ts` — if `lucide-react-native` resolves, bind it as `host.Icon` (kebab → PascalCase, same as web). Declare it as an optional peer. Add a stub to `host-shim.d.ts`.
- Tests: `packages/primitives/src/native/create.test.tsx` — a host with `Icon` renders it and emits no LOOM303 warning.
- Root `pnpm-workspace.yaml`: include `examples/demo-rn`.

## Acceptance
- `pnpm -r typecheck && pnpm -r test` passes (the RN app is typechecked, not run in CI).
- `pnpm --filter demo-rn exec expo export --platform ios` (or `web`) completes without resolution errors — this is the proof that the `react-native` condition and Metro config work. Document the exact command in `examples/demo-rn/README.md`.
- Manual: `expo start` shows Button (all intents), Badge, Catalog. Record a one-line note of what did not match web (expected: ZStack sizing, icon glyph) in OPEN_QUESTIONS.

## Out of scope
Animations. Dark mode. Native ZStack auto-sizing. Publishing. Sketch/Figma changes.

## Done when
Acceptance passes, README lists T12 as `done`, commit `T12: react native example`.
