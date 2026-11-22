# T11 — Tokens → native `Theme` emitter

**Goal:** `loom tokens build` also writes `generated/theme.ts`, a typed `Theme` object consumable by `@loom/primitives/native` `ThemeProvider`, so no consumer hand-copies palette values.

**Read:** `docs/spec/01-tokens.md` (Emitted files, determinism), `packages/primitives/src/native/theme.ts` (the `Theme` type is normative), `docs/REVIEW-2026-10.md` §2.

## Create / modify
- `packages/compiler/src/tokens/emit-theme.ts` — pure `(def, palette) => string`.
- `packages/compiler/src/tokens/build.ts` — write `theme.ts` with the others; same all-or-nothing rule on error diagnostics.
- `examples/demo-ds/generated/theme.ts` — commit output.
- `examples/demo-ds/components/fixtures.test.tsx` — import `theme` from `../generated/theme` and delete the inline copy.
- Tests: extend `packages/compiler/src/tokens/emit.test.ts`.

## Spec
- Header line identical to `tokens.ts`.
- `import type { Theme } from "@loom/primitives/native"` then `export const theme: Theme = { color, space, radius, typography } as const`.
- `color`: every role as lowercase hex, plus `transparent: "transparent"`; definition order.
- `space`: `{ [key]: px }` from `spacing`. `radius`: `{ [name]: px }`.
- `typography`: `{ fontSize: size, lineHeight: line, fontWeight: String(weight) }` per name (RN wants `fontWeight` as a string). Include `fontFamily`/`letterSpacing` only if the token source has them (it does not today; do not add fields to `defineTokens`).
- Deterministic: no timestamps; two builds yield identical bytes.
- Optional, same task: `generated/tokens.dtcg.json` in W3C DTCG format (`$type`/`$value`) for colors, spacing (`dimension`), radius, typography. Only if it stays under ~40 lines of emitter code; otherwise log it in OPEN_QUESTIONS and skip.

## Acceptance
- `pnpm --filter @loom/compiler test`: `theme.ts` matches a file snapshot for the demo tokens; `theme.color.accent === palette.colors.accent`; `fontWeight` values are strings; build twice → identical bytes.
- `pnpm --filter demo-ds exec loom tokens build` produces no git diff after the first commit.
- `pnpm -r typecheck` passes with `fixtures.test.tsx` importing the generated theme.

## Out of scope
Dark mode. Figma Variables export. Changing `Theme` in primitives. Style Dictionary.

## Done when
Acceptance passes, README lists T11 as `done`, commit `T11: theme emitter`.
