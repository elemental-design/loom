# T24 — Preview seed impact and scale bulk edits

**Goal** — See the dependent roles, preview components and contrast pairs affected by a seed before applying its new color.

**Read** — Token palette and authoring contracts in `docs/spec/01-tokens.md`.

**Scope** — Evaluate the proposed seed through Loom's palette compiler, display before-and-after role swatches, and preserve an untouched source revision throughout preview. Build bulk source edits from original initializer spans so changing many tokens does not reparse the module for every field.

**Acceptance** — Compare projected colors and contrast to the saved result. Reject stale previews. Check batch edits preserve comments, escaped strings, TypeScript wrappers and missing fields. Measure 50, 250 and 500 selected roles with `node studio/check-token-batch.mjs`. This measures source rewriting independently of validation and generation. Run the Studio session tests, typecheck the workspace, and build the app.

**Out of scope** — Executing arbitrary graph programs and importing Tokens Studio graphs.
