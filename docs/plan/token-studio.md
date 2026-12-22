# Token libraries and design review

[T33](../tasks/T33-token-studio.md) brings two independent experiments into the compiler and macOS Studio. Start with the [reading card](../../examples/token-library/). It covers two brands, two appearances and two densities with one component and one interaction contract.

**Adoption recommendation.** Pilot one product area in a branch. Keep the resolver, source sets, components, fixtures and review briefs together. Derive platform files and design guides from that revision. Nominate a design system owner to review changes to semantic roles and ask the owning product team to review changes to its components. A library passing these checks can still need visual and native accessibility review.

## Turn on only the experiments you need

Existing TypeScript token projects keep the seed, tone, collection and color theme workflow. Set `experiments.tokenStudio: true` in `loom.config.ts` to add library exports to that workflow. For an editable JSON library, change `tokens` to a project-relative file and supply options as needed. This example shows the relevant fields only.

```ts
{
  tokens: "./loom.resolver.json",
  experiments: {
    tokenStudio: {
      context: { brand: "tide", mode: "light", density: "regular" },
      rootFontSize: 16,
      primary: "action.fill",
      contrast: [["action.label", "action.fill", 4.5]],
      runtimeThemes: true,
      appearance: { axis: "mode", light: "light", dark: "dark" },
    },
    designReview: { brief: "review/card.brief.json", flow: "loom.flow.json" },
  },
}
```

`LOOM_TOKEN_STUDIO=1` and `LOOM_DESIGN_REVIEW=1` enable the corresponding tools for a process. Values such as the root font size and theme defaults belong in project config. To opt out, return `tokens` to the previous TypeScript entry, remove the experiment settings and unset those variables. No automatic migration runs.

**Trust boundary.** Use `loom tokens validate path/to/library.json --all` to read local data without executing project code. Other project commands and Studio load the project's TypeScript configuration and may load code. Only open projects you trust. Local references must point to real JSON files inside the project. Network URLs, symlinks, duplicate keys and invalid paths fail validation.

## Names that survive round trips

Use a dotted path in Studio, CLI commands and aliases. The portable file has one object key per segment. The [DTCG Format module](https://www.designtokens.org/tr/2025.10/format/) reserves literal dots and braces in names and a leading `$` for format properties. Tokens Studio input can use flat dotted keys. Loom rejects ambiguous duplicates, including sibling names that are equivalent under Unicode normalization.

```json
{
  "scale": {
    "$type": "dimension",
    "medium": { "$value": { "value": 16, "unit": "px" } }
  },
  "spacing": {
    "card": {
      "gap": { "$value": "{scale.medium}", "$description": "Between story elements." }
    }
  }
}
```

| Surface | One identity |
| --- | --- |
| Source and alias | `spacing` → `card` → `gap` and `{spacing.card.gap}` |
| Studio and CLI | `spacing.card.gap` |
| TSX | `<VStack gap="card.gap">` |
| CSS | `var(--loom-space-card-gap)` |
| SwiftUI default | `LoomTokens.Spacing.sCardGap` |
| Figma variable | `spacing/card/gap` |

A group with its own value uses `$root` as a child token. Reference it explicitly, for example `{color.brand.$root}`. The app binding drops the trailing `.$root`. A DESIGN.md export reports a conflict when the same path would need to be both a scalar and a group. Rename that role or use a distinct leaf for the guide.

## Supported interchange profile

- **Format.** Nested groups, inherited `$type` and `$deprecated`, `$description`, `$extensions`, `$root`, group `$extends`, local group `$ref`, whole-token aliases and local JSON pointers into `$value`. Example pointer `#/color/brand/$value/components/0`. Source links distinguish an inherited value from the definition that owns it. A snapshot expands group inheritance. Unsupported properties, cyclic references and invalid types fail with a diagnostic.
- **Values.** The library validates color, dimension, fontFamily, fontWeight, duration, cubicBezier, number, strokeStyle, border, transition, shadow, gradient and typography. Structured colors follow the [Color module](https://www.designtokens.org/tr/2025.10/color/). Components drive the value. Hex is an optional fallback. A library can preserve a wide-gamut color or composite value even when an app target cannot use it.
- **Resolver.** The [2025.10 Resolver module](https://www.designtokens.org/tr/2025.10/resolver/) defines sets, modifiers and ordered sources. Loom supports named and inline steps, ordered local files, inline token documents and local references to sets. It chooses the requested context or an explicit default, combines sources in order, then resolves references. A later override can change an earlier alias. Missing required choices are errors. Remote sources and arbitrary JSON Schema resolution are outside this profile.
- **Tokens Studio.** Open a single bundle with `$metadata` and `$themes` or point the project at split `$metadata.json`, next to `$themes.json` and the set files. Set `format: "tokens-studio-set"` for a standalone set. Both `type`/`value` and `$type`/`$value` are recognized in this adapter. Each theme group supplies one choice. Enabled sets take precedence over source-only sets. A set enabled by any chosen group stays enabled. Preserve order within each tier. With no theme definitions, all sets are enabled. The first theme in each group is the fallback unless config selects a different one.
- **Expressions.** The adapter converts common scale, opacity, font and shadow values and supports parentheses, whole references and arithmetic with compatible units. Use the [supported modifiers](#linked-outputs-and-modifiers) for color adjustments. Unsupported math, vendor types and color spaces for transforms fail explicitly. Materialized expressions retain provenance in `$extensions["dev.loom.tokens"]`. Reference-only tokens stay available to aliases and remain excluded from published app roles and Figma variables.

This is a tested local profile of the specifications. Use the original source sets for editing. A single-context DTCG snapshot cannot reconstruct all layer ordering, inheritance and theme choices.

## Application bindings

Loom maps `color` or `colors`, `spacing`, `radius` and `typography` to app roles. Change a prefix with `bindings: { colors: "semantic.paint", spacing: "layout.gaps" }`. Unbound tokens remain available to aliases and interchange. Use `tokens inspect` to see omitted roles, source files, notes and components. Naming checks catch collisions in generated CSS and native identifiers. Portable app segments start with a lowercase ASCII letter or digit and may continue with letters, digits, underscores or hyphens.

App colors use in-gamut sRGB rounded to eight bits per channel, including alpha. CSS and React Native use `#RRGGBBAA`. SwiftUI carries opacity in assets and runtime colors. Compose uses `0xAARRGGBB`. A declared contrast pair requires an opaque background. For a translucent foreground, the check composites it over that background. Dimensions use px or rem with an explicit positive `rootFontSize`. App spacing and radii must be nonnegative. Legacy TypeScript spacing retains its numeric scale. JSON libraries accept zero and named scales. Typography uses a dimension for size and tracking, a unitless line-height multiple, and the first family in a fallback list. Native font availability and line metrics need host verification. SwiftUI generation requires a supported system weight and line height at least as large as font size.

Set `runtimeThemes` to opt into emitting all combinations. App keys must then agree in every context. CSS and React Native use overrides, SwiftUI gets an environment value, and Studio generates a Compose provider. `appearance` connects the configured light context to dark color assets. That pair can only vary color. A canvas preview selects a whole context without changing the saved defaults. Source edits regenerate the configured defaults. Strict DOM snapshots currently capture the configured values. See [runtime keys and examples](../../examples/token-library/README.md#follow-one-value).

## Native editing

**Explore.** Choose **Tokens** and browse nested groups, search a dotted name or value with ⌘F, or filter by set, team, type, inheritance, modifier, override, alias, deprecation and usage. Multiple search terms narrow the result together. Down Arrow or Return focuses the table. Use ↑ and ↓ to move, Return to edit, ⌘C to copy the name, and ⇧⌘C to copy the value. In a JSON library, Space opens the focused graph. In a legacy group it marks a row for bulk editing.

**Pick from the canvas.** The role picker uses the same search and keyboard navigation. Apply the selected role or choose **Inspect** to reveal its source. Properties bound to code remain linked to the composition inputs.

**Ownership.** The optional Loom convention `$extensions["dev.loom.ownership"].team` labels a group or a token. The nearest assignment wins. Open **Edit → Team** to assign an individual token or clear it to inherit. The supplied library uses `Reader experience`. Search that name or choose it under **Team**. `tokens inspect PATH` reports teams reachable through aliases and inherited values. Review lists the teams affected by actual changes across contexts. Team labels do not grant editing or approval rights.

**Trace.** The inspector distinguishes the active definition, overridden sets, source-only values, resolved value, source expression, app binding and issues. Follow references to the input, use **Graph** to explore direct consumers, then open a component at the matching fixture layer if one is available. The dependency view focuses on one token, draws up to three connections per side, and lists the whole direct neighborhood below. Following an edge changes the focus. Alias cycles, group cycles and missing references have compiler diagnostics.

**Edit.** Use fields or source JSON. New tokens have templates for all 13 standard types. Pick a reference of the expected type, detach it to a value from the active context, or replace a property inside a composite. Color controls support hex, sRGB and opacity. Numeric components in other spaces can be edited without changing spaces. JSON is useful for property pointers, unusual expressions and vendor spellings. Modifier and composite editors preview resolved values in the active context. Studio draws the stop positions of a horizontal gradient, layered shadows, common border and stroke patterns, and the timing curve of a transition. A gradient token provides no angle. These are inspection samples. Verify typography, gradient geometry, timing and shadows on the actual host.

**Refactor.** Use a folder's context menu to add a token inside it or rename the group under its current parent. Group renames preserve nesting, inherited defaults, unrelated metadata and compatible dotted set keys. Token renames can specify a new path. Both update aliases, supported modifier inputs and local pointers across sources. Group renames also update group references. Retain deprecated aliases while app consumers migrate. A refactor does not rewrite arbitrary TSX, external documents or private plugin metadata. Missing app roles and destination collisions must be reconciled before applying. A whole group move between parents needs an explicit choice about inherited types and ownership.

**Organize.** Use **Sets → Manage** to inspect and reorder the resolver, add a set when the source format permits it and edit, copy or remove supported contexts. Inspect the sources of a mode before changing their precedence. For a DTCG resolver, choose **New modifier**, enter an axis name and one context per line. The first is the default. Select a context, then choose **Edit → Override** on an existing token. The editor offers later active sources and copies the expression into the chosen one. In Tokens Studio projects, an enabled set can provide app values. A source set contributes reference inputs. A disabled set is inactive. A shared file can affect several modes. Inline or inherited definitions may require editing the original source.

**Review.** Review checks every reachable resolver combination before offering Apply. Select a changed context to inspect the effective before and after values. Expand a row for the full expression, metadata and source. The file and component summary lists affected files, teams and known TSX consumers. The breaking change count deduplicates paths across contexts. The same operation can span files and is recorded as one Studio undo step. Saving rechecks the approved revision and bytes. A concurrent change invalidates the proposal. Writes preflight all paths and attempt rollback on failure. This does not provide a distributed lock or a crash-proof multi-file transaction.

## Linked outputs and modifiers

Three concepts have different jobs.

| Mechanism | Example | Stored in |
| --- | --- | --- |
| Resolver modifier | Choose dark mode, Ember brand and compact density | `modifiers` and `resolutionOrder` in a DTCG resolver |
| Color modifier | Mix an accent with a surface using a number token | `$extensions["studio.tokens"].modify` |
| Linked output | Multiply a dimension or derive an HCT tone from a palette | `$extensions["dev.loom.tokens"].derive` |

A [Tokens Studio color modification](https://docs.tokens.studio/manage-tokens/token-types/color/modified) can lighten, darken, set alpha or mix. Loom supports sRGB, HSL, Display P3 and CIE LCH operations on concrete in-gamut sRGB inputs. Choose an amount from 0 to 1, or use a unitless arithmetic expression. A mix color accepts a hex string or token reference. Alpha sets the final opacity. HSL and LCH mixes follow the shorter hue arc. A neutral has no preferred hue. P3 and LCH results use [CSS Color 4 gamut mapping](https://www.w3.org/TR/css-color-4/#css-gamut-mapping) when they exceed sRGB. The source format field is preserved. The computed representation uses sRGB. Intermediate precision can produce a one-step difference in an 8-bit channel relative to [sd-transforms](https://github.com/tokens-studio/sd-transforms).

In **Graph → Generate**, choose a modifier or generate a tone palette or numeric scale. Every step has its own output name and amount. The preview uses the compiler's active graph. Review evaluates all contexts. An operation produces regular, individually editable tokens with live links to the input. Outputs can feed a later operation. A tone is an integer from 0 through 100 on an opaque seed. Scaling preserves the unit of a number, duration or dimension. A single generation can add up to 256 outputs and refuses existing paths. Edit a generated token's modifier in **Edit**. Choosing **None** returns to the underlying source expression.

Extensions are executable only in the sense of these enumerated calculations. No embedded scripts run. A reader that ignores the extensions sees the input alias in the original project file. For other tools, use `tokens export-dtcg`. It materializes calculated leaves and carries inert provenance under `dev.loom.tokens`, so reading the snapshot again cannot apply an operation twice. Other compatible aliases remain linked. Use `--resolved` to materialize every alias. The Figma plan reports calculated values that must be written as literals. `export-studio --all` retains an original Tokens Studio bundle when applicable. Generated resolver combinations become separate sets and themes in an interchange bundle.

### Branching graphs

Open **Graph → Build graph** on a color, number, dimension or duration. Select an output to edit its formula. Add an output to branch from the selection. Drag the circular connector onto a card to change its primary input, or use the **Input** menu. A mix can use a separate output as its second input. Dashed lines show these links. You can rename an output without disconnecting its consumers. Reconnect any dependents before deleting an output.

**Copy recipe** copies versioned JSON with the formulas and links. **Paste** previews a replacement draft on the current input. It keeps the destination group and file under the recipient's control. Use this template on a color.

```json
{
  "version": 1,
  "nodes": [
    { "name": "hover", "operation": "lighten", "space": "srgb", "value": "0.12" },
    { "name": "pressed", "operation": "darken", "space": "srgb", "value": "0.22" },
    { "name": "midpoint", "from": "hover", "operation": "mix", "space": "srgb", "value": "0.5", "mixWith": "pressed" }
  ]
}
```

An omitted `from` uses the selected input. Otherwise `from` and `mixWith` name nodes in the same graph. A mix can use `color` in place of `mixWith` for an external color or an alias. Node order is independent of evaluation order. The compiler checks types and detects cycles on either input. It validates every theme and reviews all outputs together. Apply creates ordinary tokens whose references keep working after the editor closes. Reopen an output and choose **Graph → Edit graph** to change its formula, reconnect inputs or add a branch. Studio reconstructs eligible groups directly from the saved expressions. Each immediate sibling must be a linked output of the same type with a common root and one editable source. Mixed groups, inherited or overridden outputs and groups with unrelated values keep individual editing. Existing names stay locked during graph editing. Use a library rename or delete to review those changes separately. Keep the template to reuse the graph with a different input.

The [Tokens Studio Graph Engine](https://documentation.tokens.studio/graph-engine/introduction) is a reference for procedural authoring. Loom uses a typed graph with automatic placement, a single root input and up to 256 named outputs. There is no arbitrary script execution, free placement or import of third-party graph projects.

## CLI and CI workflow

All project commands below assume an opted-in project and the `loom` binary on PATH. The [example README](../../examples/token-library/README.md) gives the equivalent workspace commands.

```sh
loom tokens validate loom.resolver.json --all
loom tokens check --all
loom tokens inspect color.action --context brand=ember --context mode=dark
loom tokens export-dtcg > library.tokens.json
loom tokens export-dtcg --resolved > resolved.tokens.json
loom tokens export-studio --all > sets.json
loom tokens export-figma --all > loom.figma.json
loom tokens export-design --primary action.fill > DESIGN.md
loom tokens export-design --primary action.fill --check DESIGN.md
loom tokens diff baseline/loom.resolver.json --all --fail-breaking
```

Keep the baseline and its relative JSON files under the project root. Compare corresponding contexts from two resolvers. A single flat baseline applies to every selected context. CI can reject removed contexts, removed public tokens, changes to reference-only status and changes of type. Look at value, alias and metadata changes as part of review. A passing compatibility check cannot tell whether the result still feels like the product.

Use a JSON proposal for mechanical changes. For example, save this as `changes.json` in the sample project.

```json
{
  "edits": [
    {
      "action": "generate",
      "path": "color.action.fill",
      "operation": "tone",
      "to": "palette.fillSteps",
      "file": "tokens/foundation.tokens.json",
      "set": "foundation",
      "steps": [
        { "name": "ink", "value": 20 },
        { "name": "mid", "value": 55 },
        { "name": "wash", "value": 95 }
      ]
    }
  ]
}
```

Run `loom tokens edit changes.json` for a read-only review. Inspect `files`, `components`, `teams`, `breaking` and `changed` before using `loom tokens edit changes.json --apply REVIEW_ID`. Replace `REVIEW_ID` with the exact returned `id`. After applying, run the checks and ordinary target generation. An agent should return the proposal and evidence to the reviewer before requesting a write.

| Action | Key fields |
| --- | --- |
| `create` | `path`, `type`, `value`, target `set` and `file`, optional `description`, `team` and `modifier` |
| `update` | `path`, optional `value`, `description`, `team`, `deprecated` and `modifier`. Set `team` to `null` to inherit. Set `modifier` to `null` to remove it. |
| `rename` or `renameGroup` | `path`, `to`, optional `keepAlias` |
| `delete` | `path` and optional explicit `file` and `set`. Removing a layer may reveal an earlier definition. |
| `generate` | One input and a named group of outputs, reviewed separately. Use `operation: "scale"` for multiplication. Color operations also take `space` and mix takes `color`. |
| `graph` | The [recipe template](#branching-graphs) with `action: "graph"`, input `path`, output group `to`, and destination `set`, `file` and optional `slot`. Review the graph on its own. To revise one, start from a `graphs` entry in `tokens inspect` and retain `revise: true`, its destination, input and every saved node name. |
| `order`, `addSet`, `addModifier`, `theme` | See the [structure edit contract](../../packages/compiler/src/tokens/organization.ts). |

If several inline sources share a set and a file, use the zero-based `slot` returned by `tokens inspect` to identify the intended source. A batch accepts up to 256 edits. Reviews enumerate at most 512 resolver combinations. Split a very large matrix into smaller resolvers or verify a particular selection with `tokens validate`. Explicitly record untested contexts in release notes.

## Keep the guide, agent input and checks separate

Use [Google's DESIGN.md format](https://github.com/google-labs-code/design.md/blob/main/docs/spec.md) for a generated handoff. The source of design decisions stays in the token library. `export-design` can add a primary alias pointing to an existing semantic color. It rejects ambiguous names. A committed guide can be checked for drift with `--check`. Importing free-form prose as a lossless design system would require a proposal and review step.

Give an agent the smallest relevant catalog, a pinned brief and the allowed actions. From `examples/token-library`, run the following commands.

```sh
node ../../packages/compiler/bin/loom.mjs review context --all
node ../../packages/compiler/bin/loom.mjs review verify --all --expect BASELINE --strict
```

Replace `BASELINE` with the digest in the first response. The baseline pins the brief, catalog, fixture information, vocabulary and guide hashes while allowing work on the candidate flow. Studio exposes the same context and verification in **Design review**. Agents can use the JSON operations directly. A future MCP adapter can expose these same calls and preserve the review boundary.

A practical agent brief asks for a candidate flow using only the supplied component IDs, fixtures, token vocabulary and actions. Specify visible blocks, allowed transitions, exact button labels, relevant states and one question for a human reviewer. Ask the agent to produce a proposal, a verification result and a list of unresolved questions. Protect the brief separately from the candidate so a change cannot satisfy the check by weakening its own requirements.

The verifier visits reachable states in both the source and the compiled bundle, with bounds of 512 states and 4,096 transitions. It checks ordered visible blocks, fixtures, active actions, specified labels and resulting state. It measures text and icon colors against identifiable backgrounds in the scene. The check composites translucent fills in sRGB over enclosing surfaces, including a page role if the brief supplies `background`. A translucent stack with no opaque base stays unmeasured. The project thresholds are 4.5 for text and 3 for icons. Overlap, disabled controls and unknown backgrounds can remain unmeasured. `--strict` fails for an unmeasured or failing pair. Pixel coverage, platform defaults, motion, typography, focus order, layout under localization and design quality still need target review.

For the journal regression, use `examples/media-apps` and the independent [three-screen brief](../../examples/media-apps/review/journal.brief.json).

```sh
LOOM_DESIGN_REVIEW=1 node ../../packages/compiler/bin/loom.mjs review verify \
  --brief review/journal.brief.json --flow review/loom.flow.json --primary accent --strict
```

The expected source and bundle results are 12 reachable states and 34 transitions each. The saved-action regression checks the actual label and its background. A palette-only check would miss a valid role used on the wrong surface.

## Capability review

Use [Tokens Studio for Figma](https://docs.tokens.studio/) as a workflow reference. The following is a scope and release assessment. Passing a row's checks establishes the described Loom behavior, without a claim about a competitor's performance.

| Workflow | Available in this experiment | Remaining work |
| --- | --- | --- |
| Names and values | Typed nested libraries, dotted search, 13 types, root values, aliases, pointers, groups, deprecation, source view | Broader conformance fixtures, host-specific composite previews, wider app value coverage |
| [Sets](https://docs.tokens.studio/manage-tokens/token-sets/) and [themes](https://docs.tokens.studio/manage-themes/themes-overview/) | Single-file and split local storage, order, enabled, source and disabled states, live multi-axis previews and matrix checks | More complex theme combinations, large-matrix partitioning, bulk migration and remote provider management |
| Computations | Unit-aware arithmetic, sRGB, HSL, P3 and LCH color operations, linked tone and scale outputs, dependency explorer, branching graphs and reusable recipes | More spaces and operations, multiple root inputs and third-party graph interchange |
| Review and change control | Read-only previews, affected teams and components, bulk CLI edits, stale-change protection, group rename, undo, local Git checkpoints | Cross-project consumer inventory, multi-writer merge UI, approval roles, release and rollback history |
| Figma | [Local development plugin](../../studio/figma-tokens/README.md) with variable and mode preview, aliases, text and effect style snapshots, selected layer bindings, local collection export | Live document qualification, remote libraries, broader style and layer exchange, shared governance |
| App delivery | Semantic token bindings, theme-aware CSS and native data, SwiftUI generation and Compose snapshots | Broader target parity, Android runtime tests, packaging and adoption in external codebases |
| Agent work | Versioned context, scoped fixtures, deterministic proposal reviews, playback, contrast evidence, guide hashes | A permissioned MCP adapter, host screenshots and preference evaluation with product teams |

**Suggested rollout**

1. Pilot one owned card or feature across two brands and appearances. Review the generated diff, native accessibility and realistic content in each. Measure the cold open, first result, filter tail latency, undo and a representative multi-context change on the team's machines.
2. Round-trip a copy of the team's Figma collection. Compare names, types, descriptions, mappings, mode counts and selected layer bindings. Reconcile retained values explicitly. Keep the existing publishing path until the discrepancies are understood.
3. Put drift checks and an approved resolver baseline in CI. Review removals with consumer owners and deprecate a role before migrating it. Run the independent brief against the proposed revision.
4. Expand only after testing representative library sizes, overlapping changes, rollback, access controls and release provenance. Treat provider sync, shared publish permissions and a freeform graph editor as separate decisions.

## Reproduce the checks

Run these commands at the repository root on a Mac with the workspace toolchain.

```sh
pnpm --filter @loom/compiler typecheck
VITEST_MAX_WORKERS=2 pnpm --filter @loom/compiler test
pnpm --filter @loom/primitives typecheck
pnpm --filter @loom/primitives test
pnpm studio:build
node studio/check-token-library.mjs
node studio/check-token-ui.mjs --release
node studio/check-token-scale.mjs
```

The packaged check creates a throwaway copy of the sample. It uses the shipped worker, native decoder, real canvas layout and generated Swift. It verifies all eight contexts, linked generation, branching graphs, rename, undo, redo, stale-source rejection and exports.

For a cross-platform check, run `node studio/check-token-library.mjs --web` after building Studio. It uses the workspace demo’s React and Tailwind dependencies to render the generated component and checks both action labels. A temporary WebKit view then measures the 390-wide reading card in each of the eight contexts. The test compares layout and computed colors with the macOS canvas and checks the corresponding generated SwiftUI theme values. Expect a card height of 244 in regular density and 204 in compact with the supplied fixture. This covers one card and width. Line wrapping, input behavior and accessibility still need review on the intended platforms.

The UI check writes light, dark, minimum-width, editor and composite sample snapshots to a temporary directory. It validates native templates and graph links against the compiler. The 10,000-token fixture measures pipe response assembly, decoding, indexing, search, usage sorting, scrolling and selection changes with the inspector open. It verifies that every selection reaches the inspector, and counts live rows to check reuse. The separate scale check times resolution, inspection, live field previews, matrix validation and proposed edits on synthetic data. Pass `30000` to that script to test a larger library. Hidden-window timings measure local CPU and layout work. Measure sustained frame rates, first usable results and real project sizes separately before comparing editors.

`node studio/check-token-modifiers.mjs PATH_TO_TEMP_INSTALL` optionally compares color operations with a separate installation of `@tokens-studio/sd-transforms@2.0.3`. Add `--extended` to that command for a second deterministic set of 11,232 comparisons. For neutral HSL mixes that yield an undefined hue in the reference implementation, the default check independently verifies equal channels and lightness. Studio itself has no dependency on that package.

`node studio/check-strict-dom-figma.mjs` requires the optional sibling `react-strict-dom-figma` build. The current Button and Badge comparison allows only identified layer-name differences and one Button `itemSpacing` field. The adapter implements gaps with child margins and the single visible child carries no gap. `--strict` flags these differences. This comparison checks two JSON fixtures. It does not certify Figma fidelity, keyboard behavior or native interaction quality.
