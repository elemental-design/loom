# SwiftUI generation

Loom can generate native SwiftUI views from extracted component IR. This is an explicit supported subset, not a full replacement for a SwiftUI application shell. Target iOS 17+ or macOS 14+.

```ts
export default defineConfig({
  // Existing tokens, components, out, and web configuration…
  swiftui: {
    out: './native/Generated',
    // Optional. Supply every semantic color role when enabling dark assets.
    darkColors: {
      surface: '#14171c',
      textPrimary: '#edf0f5',
      separator: '#343b47',
      accent: { seed: 'accent', step: '400' },
    },
  },
})
```

```sh
loom tokens build
loom extract
loom lint
loom gen swiftui
loom gen swiftui --check
```

Add the generated Swift files and `LoomColors.xcassets` to your application target. By default, color assets use the application's bundle and generated symbols are internal to the target. Swift package consumers can opt into module resources and public APIs as described below. Generation does not choose an appearance; the app may follow the system or set `.preferredColorScheme(.dark)`.

`generateSwiftUI(irs, tokens, options)` returns `{ files, diagnostics }` without writing. `runGenSwiftUI(cwd, { check })` loads the project config and writes/checks output. All files are generated before any write; an unsupported component produces no partial output. Swift sources have a generated header and asset JSON has a generated `info.author` marker. Existing hand-written collisions and symlink output paths are rejected. Only files carrying this generator's ownership marker are pruned. Empty owned asset folders are removed after pruning; unrelated files remain untouched.

## Reusing components in a Swift package

Set these options in `loom.config.ts`, keeping your existing token, component and dark palette configuration:

```ts
swiftui: {
  out: './DesignKit/Sources/DesignKit/Generated',
  accessLevel: 'public',
  resourceBundle: 'module',
  // darkColors: { ...all semantic roles... },
}
```

The two options are independent. `accessLevel` defaults to `internal`; `public` exposes view types, explicit initializers, nested parameter enums, `body`, and the token/typography APIs (`LoomTokens`, its scales, `LoomTypography`, and `LoomTypeStyle`). Stored view properties and typography implementation details remain internal/private. `resourceBundle` defaults to `main`; `module` emits `Color(..., bundle: .module)`, using SwiftPM's generated resource accessor. Invalid values fail with `LOOM400` before any output is written. These options also participate in `--check` drift detection.

Create `DesignKit/Package.swift` yourself; Loom does not generate or overwrite the manifest:

```swift
// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "DesignKit",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [.library(name: "DesignKit", targets: ["DesignKit"])],
    targets: [
        .target(
            name: "DesignKit",
            resources: [.process("Generated/LoomColors.xcassets")]
        )
    ]
)
```

Generate with `loom gen swiftui`, then add the local package product to the app target in Xcode. Import `DesignKit` in the native shell to initialize generated views and use tokens, for example `Text("Hello").foregroundStyle(LoomTokens.textPrimary).modifier(LoomTypeStyle(.body))`. If an authored component shares a SwiftUI name, qualify it with its module (`DesignKit.Button` or `SwiftUI.Button`).

Keep generated Swift and its asset catalog in the same package target. The `.module` accessor exists only when SwiftPM processes target resources; use the default `main` option for ordinary app-target generation. Xcode processes the catalog for the target platform, preserving its light and dark appearances. This follows Apple's [Swift package resource guidance](https://developer.apple.com/documentation/Xcode/bundling-resources-with-a-swift-package) and Swift's [public API access rules](https://docs.swift.org/latest/documentation/the-swift-programming-language/accesscontrol/).

In `module` mode, component names `Bundle`, `Foundation`, `BundleFinder`, `URL` and `ProcessInfo` are additionally reserved because they collide with SwiftPM/Xcode's generated resource accessor. Loom reports these conflicts before writing. Ordinary app-target generation keeps its existing naming rules.

The same options are accepted by `generateSwiftUI`. The low-level `emitSwiftUIComponent(ir, tokens, components, options)` takes them as a fourth argument, preserving the existing component-map argument.

## Supported authoring

- HStack, VStack and ZStack, scalar token padding, gap, background, corner radius and clipping.
- `start`/`center`/`end` cross alignment and main justification; default cross-axis stretch. Explicit main-axis size/fill retains the requested content alignment. ZStack supports all nine logical alignments.
- Literal numeric, `fill`, and `hugging` width/height. Percentages are rejected.
- Text content, typography/color tokens, logical text alignment, positive line limits, accessibility headers and labels. Empty text does not occupy a stack gap.
- Spacer inside HStack/VStack; Divider with a literal horizontal/vertical axis, color and token inset.
- Pressable becomes a native Button with an action callback, disabled state and authored stack styling. Native input, menus, navigation, hover/press styling and app state remain in the shell.
- String, finite-number, boolean and enum parameters; literal defaults and optional actions. Enums generate nested Swift enums with stable `v0`, `v1`, … cases and original raw values. Defaults use explicit initializers so callers can override them.
- String literals preserve Unicode scalars, including multilingual text, combining marks and emoji. Control characters use Swift-compatible escapes; authored backslashes and interpolation-like text remain literal. Isolated UTF-16 surrogates fail with `LOOM400` before writing because Swift strings cannot represent them. This applies to text, accessibility labels, defaults and enum raw values.
- References to other Loom components, resolved by `loom.id`, with typed scalar/enum arguments, action forwarding, conditional visibility and child defaults. Missing references, recursive component graphs, unknown/missing props and incompatible types fail before writing.
- Conditional visibility (including string/number truthiness), typed comparisons, boolean logic, ternaries, same-type addition/concatenation. Optional values require explicit defaults when compared or concatenated; the generator refuses to approximate JavaScript `undefined` semantics.
- Token styles resolved over one required/defaulted boolean or enum parameter. Dynamic open styles, shape-changing layout variants, and compound variants are errors.

Images, icon names, child slots, repeats, `String(...)`, object/array padding, percentage sizing and `spaceBetween` are currently unsupported and fail with `LOOM400`. The compiler does not silently omit these nodes or props. IR has no source positions, so codegen diagnostics identify the source component at line/column 1, as the web generator does.

## Composing components

Import a Loom component and pass its props as usual. For example, Lilt's cloze prompt reuses its practice prompt on both web and native:

```tsx
import { PracticePrompt } from './PracticePrompt.loom'
export interface ClozePromptProps { sentence: string; translation: string }
export const loom = { id: 'cmp_lilt_cloze_prompt', version: '1.0.0' } as const
export function ClozePrompt({ sentence, translation }: ClozePromptProps) {
  return <PracticePrompt source={sentence} scaffold={translation} instruction="Type the missing word." />
}
```

The generated `ClozePrompt` calls the generated `PracticePrompt` view. Components are emitted once, rather than expanding their trees at every use. Include all referenced components in the extraction glob (or in the IR array passed to `generateSwiftUI`). The low-level `emitSwiftUIComponent` API accepts an optional third argument, a map from Loom IDs to component IR; use the project-level API to validate and emit the whole graph.

Omitted props use the child's initializer defaults. Forwarding an absent optional scalar to a defaulted child prop uses the child's default; forwarding to an optional prop without a default preserves `nil`. An optional value cannot supply a required prop without a default. Actions are passed as closures, preserving optional callbacks. Enum forwarding requires every source value to exist in the child's enum and maps by its original string value, so declaration order may differ. Open strings cannot supply typed enum props. Child slots and arrays remain unsupported.

## Swift names

Authored component names are preserved. Names such as `Button`, `Text`, `Color`, `Font` and `String` are supported: generated framework references are qualified (`SwiftUI.Button`, `SwiftUI.Text`, `Swift.String`, etc.), including in typography and color helpers. Component references still call your authored views.

`Swift`, `SwiftUI`, `CoreGraphics`, `UIKit`, `AppKit`, `LoomTokens`, `LoomTypography`, `LoomTypeStyle` and `Self` remain reserved component names (case-insensitive, like duplicate filename checks). Props cannot shadow framework namespaces, `LoomTokens`, `LoomTypeStyle`, `body`, `self`, `Self`, their generated enum types, or directly referenced component names. These conflicts produce `LOOM400` before writing output. Both the project generator and the standalone component emitter validate reserved component names.

## Typography and color

Token names become escaped Swift identifiers; kebab/snake names become camel case and collisions are rejected. Color role names remain intact in the asset catalog. Dark palettes can use explicit hex values or existing seed ramp steps; all declared contrast pairs are validated in both appearances.

Font sizes and line targets scale with Dynamic Type. Native system font metrics determine the additional interline spacing needed for the token's line target. Native leading is never compressed; single-line glyph metrics remain platform-native. This follows Apple's [ScaledMetric](https://developer.apple.com/documentation/swiftui/scaledmetric) and [lineSpacing](https://developer.apple.com/documentation/swiftui/view/linespacing(_:)) APIs rather than equating SwiftUI line spacing with CSS line height.

## Verification

String regressions include all ASCII control characters, literal escape sequences, combining marks and supplementary Unicode scalars. The Apple checks compile these in generated views against both SDKs and execute a native scalar-by-scalar round trip. Malformed Unicode tests also verify that failed generation leaves existing files untouched.

From `packages/compiler` with the installed dependencies:

```sh
node node_modules/typescript/bin/tsc --noEmit
NODE_OPTIONS='--import tsx' node node_modules/vitest/vitest.mjs run src/gen-swiftui/gen.test.ts
LOOM_SWIFT_TYPECHECK=1 NODE_OPTIONS='--import tsx' \
  DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer \
  node node_modules/vitest/vitest.mjs run src/gen-swiftui/gen.test.ts
```

TSX is needed by the currently installed Material color utilities package's extensionless ESM imports. The optional Apple tests compile generated controls, conditional text, layouts, accessibility modifiers, tokens and framework-name collision fixtures with `swiftc` against both macOS and iOS Simulator SDKs. They also build a real Swift package with resources and compile a separate importing consumer against both SDKs, using SwiftPM's actual resource accessor. This requires full Xcode with both SDKs; ordinary tests remain portable. Package compilation checks resource wiring and public API access; it does not replace visual verification of the consuming app's light/dark appearance.

On this checkout, the broader compiler suite has an existing `Button matches committed IR` failure: the stored `.loom/Button.ir.json` includes `width/height="hugging"` absent from the current source. The normal workspace pnpm bootstrap also references the missing local path `../react-sketchapp2/packages/react-designapp`. Neither issue is changed by this backend.
