# T25 — Token usage across component variants

**Goal** — Show which components reference a token even when their current fixtures omit the corresponding state.

**Read** — Token dependencies in `docs/spec/01-tokens.md`.

**Scope** — Combine rendered scene usage with statically resolved primitive style values across all components. Keep the fixture index separate for coverage filtering. Use the full component index for seed impact and token deletion checks.

**Acceptance** — Add a boolean component variant that uses a role absent from every fixture. Find the component in source and seed impact, show that it lacks fixture coverage for this role, and reject deleting the referenced role. Build Studio and typecheck.

**Out of scope** — Inferring runtime values for unresolved expressions and tracking usage in external repositories.
