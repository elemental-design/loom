# A reading card in eight themes

Open this directory in Loom Studio. The [card](components/LibraryCard.loom.tsx) uses the same component, fixture and Save action in every combination of Tide or Ember, light or dark and regular or compact spacing.

## Try it in Studio

1. Open **Tokens**. Search for `color.action.fill`. Follow its reference to `palette.brand.strong`. The inspector shows the owning file, dependencies and component uses. Search for `Reader experience` to find the eight roles owned by that team. Inspect `color.highlight` for a 12% tint of the current text color. It adapts as you change mode.
2. Select **Ember**, **dark** and **compact**. The fill now points to `palette.brand.bright` and resolves to `#ffab6e`. The card gap changes from 16 to 8. The toolbar also offers this preview in Canvas, Pages and Play.
3. In Play, save and remove the story. In the project menu, open **Design review** and check every theme against the [brief](review/card.brief.json).
4. In Tokens, reset to the project defaults. Rename `palette.brand.strong` to `palette.brand.deep` and review the changed references in three files. Cancel to leave the example untouched, or apply and undo once.
5. Select `color.action.fill` and open **Graph**. Follow a reference, open the matching component, or choose **Generate** to try HCT tones. Review the palette across eight contexts. Try **Generate** on `scale.small` for a linked spacing scale. Cancel or undo to keep the original example.
6. Open `states.midpoint` and choose **Graph → Edit graph** to see a saved example. Use **Graph → Build graph** on `color.action.fill` to create a new one. The two states feed a mix. Adjust the hover amount and check the midpoint changes too. Copy the recipe, preview it on another paint, and inspect all contexts before applying.
7. Select `typography.body` and choose **Edit**. The font size link can be replaced without affecting the other fields. Open **JSON** to inspect the exact expression. Right-click a folder to create a nested token or rename a group.
8. Inspect `effects.banner`, `effects.floating`, `effects.dropZone` and `motion.enter`. The compiler resolves each composite’s references before Studio draws the preview. The example includes all 13 standard token types.
9. Under **Sets**, use **Manage** to inspect source order or copy a context. **Check all** revalidates the full matrix. **Export** offers DTCG, Tokens Studio, DESIGN.md and a local Figma plan.

## Try it from the command line

Run `pnpm install` at the repository root with Node 22 or newer. From this directory use the workspace CLI.

```sh
node ../../packages/compiler/bin/loom.mjs tokens validate loom.resolver.json --all
node ../../packages/compiler/bin/loom.mjs tokens check --all
node ../../packages/compiler/bin/loom.mjs tokens inspect color.action.fill --context brand=ember --context mode=dark
node ../../packages/compiler/bin/loom.mjs review context --all
node ../../packages/compiler/bin/loom.mjs review verify --all --strict
pnpm typecheck
node ../../packages/compiler/bin/loom.mjs extract
node ../../packages/compiler/bin/loom.mjs gen web
node ../../packages/compiler/bin/loom.mjs gen swiftui
```

The strict review expects two reachable states and two transitions in both source and bundle, plus measurable contrast across eight palettes. The review question about narrow screens still needs a person to judge the result.

For a measured web and native comparison, run `pnpm studio:build` and `node studio/check-token-library.mjs --web` from the repository root on macOS. The check renders a temporary copy through React, Tailwind and WebKit, exercises the native canvas and compares theme values in generated SwiftUI. The first fixture at width 390 should be 244 high in regular density and 204 high in compact, with a 44-high button in both.

## Follow one value

[Foundation](tokens/foundation.tokens.json) defines the scale. [Semantic roles](tokens/semantic.tokens.json) bind `spacing.card.gap` to `{scale.medium}`. [Compact](tokens/compact.tokens.json) replaces it with `{scale.small}`. The [resolver](loom.resolver.json) orders those inputs and the [configuration](loom.config.ts) chooses the defaults. The component asks for `gap="card.gap"` in both cases.

Use `brand=ember,density=compact,mode=dark` as an explicit runtime key. Find available keys in `generated/theme.ts`. Axis names are sorted and each name and value is URI-encoded.

| Host | Select the same context |
| --- | --- |
| Web | Set `data-loom-theme` on the document root. Import `generated/tokens.css`. |
| React Native | Pass `themes[key]` from `generated/theme.ts` to the primitive theme provider. |
| SwiftUI | Create `LoomTokens.Theme(name: key)`, unwrap the optional and apply `.environment(\.loomTheme, theme)`. The automatic setting follows the system appearance for the configured brand and density. |
| Studio Compose snapshots | Wrap the composition in `LoomTheme(key) { … }`. Use `null` for project defaults. |
| Studio Figma snapshots | Pass the key to `renderComposition`. Use the [local plugin](../../studio/figma-tokens/README.md) for variable exchange. |

The Studio preview is transient. To change the shipped defaults edit `experiments.tokenStudio.context` in the configuration. See the [supported profile and release workflow](../../docs/plan/token-studio.md) for limitations, migration steps and CI commands.
