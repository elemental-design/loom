# Loom Tokens for Figma

This experimental development plugin reads and edits local variables, styles and selected layers in the open Figma design file. It has no network access, publishing step or stored credentials. A preview is required for every write. Use a disposable file for the first run.

## Build locally

1. Install the Loom workspace dependencies with `pnpm install` and Node 22 or newer.
2. Run `node studio/figma-tokens/build.mjs` at the repository root. This produces the script, UI and `studio/build/figma-tokens/manifest.template.json`.
3. Create a development plugin in Figma to obtain your own numeric plugin ID. Run `node studio/figma-tokens/build.mjs YOUR_NUMERIC_ID`. Import `studio/build/figma-tokens/manifest.json` in the desktop app. The ID comes from Figma. See the [manifest reference](https://developers.figma.com/docs/plugins/manifest/).

Using the same ID on later runs lets the plugin read its private ownership markers. Changing IDs or copying variables between files may require a new import and manual reconciliation.

## From Loom to Figma

In a project with `experiments.tokenStudio` enabled, use **Tokens → Export → Figma · all modes**. Or run the following command from [the example](../../examples/token-library/).

```sh
node ../../packages/compiler/bin/loom.mjs tokens export-figma --all > loom.figma.json
```

Open **Loom to Figma**, choose the file and preview **Variables in all modes**. Read the additions, updates, retained entries and issues. Apply only if the preview matches the intended changes. Repeating an unchanged import should leave the collection alone. If a plan omits existing modes, export all modes. If the file cannot accommodate the mode count, start with a smaller plan and a separate collection.

| Plan data | Figma result |
| --- | --- |
| sRGB including alpha | COLOR |
| Number, font weight, dimension | FLOAT. Dimensions are converted to px using the explicit root size when needed. |
| Single font family | STRING |
| Alias with compatible visible target | Local variable alias, per mode |
| Unsupported expression, source-only target or computed operation | Resolved value and a reported limitation where applicable |
| Typography or shadow | Separate, mode-specific style operation |
| Gradient or unrepresentable type | Reported for manual mapping |

One resolver combination becomes one collection mode. The [Figma variables API](https://developers.figma.com/docs/plugins/working-with-variables/) uses collections and modes. A flattened combination does not retain independent resolver axes.

For **Text and shadow styles**, choose one snapshot mode. Explicitly map `system-ui` to an installed font family. The plugin checks the requested font and weight. Missing fonts, unsupported mappings and gradients without a direction need review. Styles use resolved values and do not follow later variable changes. Repeat the preview and apply step to refresh them.

### Protect existing work

The plugin records the paths, types and last applied state of the variables and styles it manages. It refuses to adopt unrelated same-name data or overwrite detected local changes. It rechecks the approved state before applying. Renaming a Loom path can leave the previous Figma variable in place. Review retained variables and migrate consumers before deleting anything. Host errors trigger a rollback attempt. If rollback fails, use Figma Undo and inspect the file.

## From Figma to Loom

Choose **Figma to Loom**, a local collection and an interpretation for untagged floats. Select **Read variables**, inspect the issues and save the resolver inside a scratch project. Run `loom tokens validate saved.resolver.json --all` before adopting it. A tagged dimension returns as px. Review units, aliases and semantic names against the original sources before merging. The export can recover local variable modes and same-collection aliases. It cannot reconstruct arbitrary recipes, cross-collection references, platform behavior or a product's original resolver topology.

## Bind selected layers

Choose **Bind layers**, a compatible local variable and a property. Preview the intended layer names and values. Apply after inspecting the selection. Supported properties include a single solid unstyled fill or stroke, auto-layout spacing, all four padding edges and a uniform corner radius. Mixed or unsupported properties, locked layers and stale selections are rejected. This is a separate, explicit [layer binding](https://developers.figma.com/docs/plugins/api/properties/nodes-setboundvariable/) step.

## Verification

Run `pnpm --filter @loom/compiler exec vitest run src/tokens/figma-plugin.test.ts` from the repository root. The suite uses a local test host for repeated imports, mode and alias handling, local-edit conflicts, style snapshots, binding review and rollback. A sandboxed test host cannot establish behavior in a particular Figma account or document. A release still needs a live-file round trip using a real development ID.

`node studio/check-strict-dom-figma.mjs` is independent. It compares rendered component fixtures using the optional sibling adapter. Neither the fixture comparison nor this plugin grants access to a user's Figma files from Studio.
