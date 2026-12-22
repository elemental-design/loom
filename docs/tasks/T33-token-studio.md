# T33 · Token libraries and design review experiments

**Goal** — Give enterprise teams a shared, reviewable token model in the compiler and macOS Studio. Bring in the tested design guide, interaction, contrast and Strict DOM comparison experiments without changing existing projects by default. This independent track takes priority at the user's request. Leave the changes uncommitted.

**Read** — `docs/spec/01-tokens.md`, `02-primitives.md`, `03-authoring-and-lint.md`, `05-web-codegen.md`, `07-fixtures.md`, `08-studio-flows.md`. Reference the published DTCG 2025.10 Format, Color and Resolver modules, DESIGN.md alpha and Tokens Studio documentation.

**Create/Modify** — Paths relative to the repository. Brace lists enumerate the files in a directory.

- `docs/tasks/{README,T33-token-studio}.md`, `docs/plan/{README,token-studio}.md`, `docs/OPEN_QUESTIONS.md`, `README.md`
- `packages/compiler/src/{cli,config,index,diagnostics}.ts`
- `packages/compiler/src/tokens/{define,validate,palette,contrast,build,emit-design,emit-json,emit-css,emit-ts,emit-theme,kebab,paths,dtcg,values,references,organization,sets,library,project,exchange,mutations,commands,figma,figma-plugin.test,modifiers,color-spaces,recipes,recipes.test,math,report,library.test,project.test,commands.test,emit.test}.ts`
- `packages/compiler/src/studio/{branches,promotion,session,worker,watch,protocol,token-editor,targets,edits,live,flow,strict-dom,compose,review,review.test,library.test}.ts`
- `packages/compiler/src/lint/{vocab,lint,rules/props}.ts`, `packages/compiler/src/gen-web/{gen,maps,classes,emit-component}.ts`, `packages/compiler/src/gen-swiftui/{gen,emit-component,emit-tokens,common}.ts`
- `packages/primitives/src/{types,web/style,native/style}.ts`, `studio/macos/{TokenManager,TokenLibrary,TokenSets,TokenBrowser,TokenTable,TokenInspector,TokenGraph,TokenGraphBuilder,TokenRecipes,TokenFields,TokenSamples,PromotionView,Project,StudioView,Canvas,LayoutCache,ComponentNodes}.swift`
- `studio/figma-tokens/{build.mjs,plugin.ts,variables.ts,bindings.ts,styles.ts,ui.html,README.md}` (optional local development plugin for variable, style and layer exchange, offline test host, no publishing)
- `studio/{check-token-library,check-token-ui,check-token-scale,check-token-modifiers,check-strict-dom-figma}.mjs`, `studio/{check-token-library,check-token-ui}.swift`
- `examples/media-apps/{loom.tokens.ts,components/JournalBar.loom.tsx,components/PhotoPost.loom.tsx,review/journal.brief.json,review/loom.flow.json}`
- `examples/token-library/{README.md,.gitignore,tsconfig.json,package.json,loom.config.ts,loom.resolver.json,components/LibraryCard.loom.tsx,components/LibraryCard.compositions.json,tokens/foundation.tokens.json,tokens/semantic.tokens.json,tokens/dark.tokens.json,tokens/compact.tokens.json,tokens/brand.tokens.json,loom.flow.json,review/card.brief.json}`
- `pnpm-lock.yaml` (new example importer only, reusing existing workspace versions)

## Behavior

- Gate experiments, retain legacy authoring and distinguish interchange syntax from Loom paths. Preserve aliases, types, descriptions, extensions and deprecations. Resolve ordered sources and theme choices before binding references. Report unsupported values and lossy target mappings.
- Provide data-only library checks, inspection, safe review and exchange across nested documents, local files and Tokens Studio sets. Expose the same logic to Studio and the CLI. Keep selection, usage, affected aliases, storage and ownership clear.
- Exercise real projects and an opt-in sample. In the optional web comparison use the demo workspace’s existing React, React DOM, TypeScript and Tailwind dependencies and system WebKit. Add repeatable guides, an independent brief with playback checks and contrast checks based on actual rendered pairs. Test the journal fix. Keep Figma JSON comparison separate from native behavior.
- Document the supported DTCG profile and a capability-by-capability parity review, including remaining work. Avoid implicit remote operations, credential handling and unrequested writes to other projects or Figma documents.
- Give the Mac Tokens workspace fast search and selection, adaptive layouts, visual previews, keyboard operation and a clear path from references to their consumers. Use `studio/macos/TokenSamples.swift` for composite previews. Check actual native renders and a large library.
- Support a tested subset of Tokens Studio color modifiers, graph exploration, reviewed palette and scale generation, and safe group changes. Allow branching formulas with a reusable recipe to preview in one edit. Use `studio/macos/TokenGraphBuilder.swift` for the native editor and the existing recipe and worker contracts for validation and application. Keep ordinary DTCG snapshots interoperable and reject unsupported calculations explicitly. Preserve opacity from a color modifier through the canvas, export, generated targets and contrast review.

## Acceptance

- `pnpm --filter @loom/compiler typecheck`, `pnpm --filter @loom/compiler test`, primitive type checks and tests, `pnpm studio:build` and `node studio/check-token-library.mjs`.
- Include positive, negative, regression, multi-theme, drift, round trip and stale edit tests. Verify the optional sibling Figma comparison when available. Run `node studio/check-token-library.mjs --web` to compare React and Tailwind in WebKit with the native canvas and generated SwiftUI theme values. Check the hidden Mac editor with `node studio/check-token-ui.mjs --release` and a synthetic library with `node studio/check-token-scale.mjs`.
- Done when the documented example works through both interfaces and the existing default paths still pass their tests.
