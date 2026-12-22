# T32 · Preview copying one control into an application

**Goal** — From a new or existing project, review the effect of copying a single local React, SwiftUI or Jetpack Compose source file. Do no installation in this increment.

**Read** — [Overview](../spec/00-overview.md) and [Web codegen](../spec/05-web-codegen.md).

**Create/Modify**

- `packages/compiler/src/cli.ts`
- `packages/compiler/src/library/preview.ts`
- `packages/compiler/src/library/preview.test.ts`

**Spec**

- Add `loom library preview <item>` alongside `library catalog`. The argument is a local JSON file supplied by the user. The destination root is the current directory. Require no Loom config, package manifest or prior installation. Never execute configuration, install dependencies, access a registry or write a file.
- Limit support to the single, inline `registry:file` shape demonstrated in the three read-only example inputs under `docs/plan/examples/` named `save-action-react.json`, `save-action-swiftui.json` and `save-action-compose.json`. Validate the required fields, Loom ID, version, target, ownership `copy`, source content, destination, matching extension and listed requirements. Reject ambiguous items, additional files, unsupported operations and remote references.
- Treat the item’s target path as untrusted. Reject absolute or escaping paths, symbolic links including dangling ancestors, hard links and non-regular destinations. Do not follow another file to fetch source. An existing Loom-managed output is a conflict even when a template requests the same path.
- Emit deterministic JSON with item identity, framework, ownership, project-relative destination, source digest, requirements, existing digest when present and result `create`, `identical` or `conflict`. Explain the conflict. Omit local source bodies, absolute project paths and timestamps. Report requirements as unverified. A valid plan gives no assurance of target membership, dependencies, compilation or interaction behavior.
- Exit successfully for create and identical. Exit nonzero for conflict or invalid input with actionable, structured diagnostics. Keep the existing catalog and flow commands intact. Use existing dependencies.

**Acceptance** — From the repository root run

```sh
pnpm --filter @loom/compiler exec vitest run src/library/preview.test.ts src/studio/flow.test.ts
pnpm --filter @loom/compiler typecheck
pnpm --filter @loom/compiler test
```

Run each item against empty, matching and customized temporary projects. Compare bytes and directory entries before and after each preview. Include a config that fails if executed, traversal attempts, a linked parent, a hand-written collision, a managed output and a second run with identical JSON.

**Out of scope** — Applying the plan, network discovery, dependency resolution, editing project files, binding to an existing API, full shadcn registry compatibility and runtime code generation.

**Done when** — A developer can see exactly which control would land where and which requirements remain unverified, with no side effects on the project.
