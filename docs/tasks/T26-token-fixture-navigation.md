# T26 — Open a token's matching fixture and layer

**Goal** — Follow a token usage from the inspector to an example that renders it.

**Read** — Token dependencies in `docs/spec/01-tokens.md`.

**Scope** — Keep one rendered location for each token and owning component. Prefer the first direct fixture that renders the token, otherwise use the first containing composition that renders the child instance. Select the matching scene layer in Design. A source-only reference opens the owner.

**Acceptance** — Verify navigation targets a nested instance when only its parent renders the token, then targets the owner's second fixture when it gains coverage. Resolve both layer paths against the selected scene. Build Studio and typecheck.

**Out of scope** — Generating new fixtures and listing every instance on a screen.
