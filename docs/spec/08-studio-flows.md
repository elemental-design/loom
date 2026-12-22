# 08 — Studio workflows and server-driven screens

## Decisions

1. A designer can rearrange a production screen after a mobile app ships. The delivery unit is a versioned, declarative composition of components and actions already available in that client.
2. Libraries have independent releases across repositories. A consuming app pins its libraries when building a binary and records the component capabilities it actually ships.
3. Studio prototypes and native hosts share action and state semantics. A press can navigate, follow a registered deep link, or change state that other screens observe.

The first implementation runs in local macOS Studio. The CLI exports library catalogs and fixture-resolved screen bundles. Production delivery and native flow interpreters are subsequent milestones.

## Authoring and playback v1

The [JSON Schema](loom-flow-v1.schema.json) describes the file structure. Loom also checks project-specific references, types and capabilities.

A project may add `loom.flow.json` beside `loom.config.ts`. Components own layout, styling, accessibility and named callbacks. A flow owns screen order, instance content and action wiring. A composition fixture supplies sample or seed data. Playback state belongs to one run. Restart recreates it from the source defaults.

| Field | Contract |
| --- | --- |
| `version`, `entry` | Format version 1 and the ID of the starting screen. |
| `requires` | Map from component ID to the exact `loom.version` expected by the author. Bundling includes nested component dependencies. |
| `state` | Named boolean values and their initial values. |
| `screens[]` | Each screen has a unique `id`, a `title`, an optional unique absolute `url`, and an ordered `components` array rendered as a vertical stack. |
| `components[].id`, `type` | Persistent instance ID within the screen and registered component ID. Reordering preserves these IDs. |
| `fixture`, `content` | Optional stable ID of an example in the component's `.compositions.json`, and literal props that override its params. Existing fixtures without IDs remain usable in Design. |
| `bindings`, `visibleWhen` | Map boolean prop names to state keys. A binding overrides the fixture or literal value. A false visibility key hides its block. |
| `actions` | Map declared callback names to typed action objects. `navigate` takes a screen ID, `deepLink` takes an exact registered URL, and `toggle` takes a boolean state key. |

For example, this instance uses the real PhotoPost Save control. The same binding on the Saved screen displays its current state.

```json
{
  "id": "canal",
  "type": "cmp_photo_post",
  "fixture": "canal",
  "bindings": { "saved": "savedCanal" },
  "actions": { "onSave": { "kind": "toggle", "key": "savedCanal" } }
}
```

The authoring file accepts inline content, fixture references, or both. The bundle resolves fixtures to ordinary JSON content before delivery. Validation covers all screens, including hidden blocks. Unknown routes, callbacks, keys, versions, and malformed content produce errors. Studio resolves deep links inside the player. The player activates callbacks on enabled, visible controls, and never invokes application code from a fixture. The example exercises both navigation and shared state. [Complete two-screen flow](../../examples/media-apps/loom.flow.json)

## Studio workflow

| Stage | Available in Studio | Next increment |
| --- | --- | --- |
| Sketch | Freeform drawing with nested groups, a searchable layer tree, greyscale display, and source preview for promotion to Loom stacks or buttons. Original shapes retain their authored colors. | Select repeated tiles, extract one component, and map differences to image, caption and action props. Offer to preserve an exact one-off paint as a scoped token during promotion. |
| Design | Source layers, component instances, responsive screen sizes, fixture inputs, flex insertion and reordering. | Fill named slots and bind callbacks visually. Pin screen/fixture/viewport/theme combinations side by side. Slides order those references for review. |
| Pages | Set a starting page, edit page titles and deep links, search library components with the slash command, select a composition and preview its flexbox insertion at the pointer, drag to reorder, duplicate or copy blocks between pages, edit content and callback connections, and author shared boolean state, input bindings and conditional visibility. These source edits support undo and redo and reject stale file digests. | Preview a proposed screen release against a locked client catalog. |
| Play | Reveal clickable regions, activate real controls, follow registered links and inspect the running state and connections. | Extend the connection editor with drag-to-connect gestures and reusable action sequences. |
| Tokens | Browse shared collections, inspect resolved roles, seed references, contrast and component usage, and retarget multiple roles in one edit. | Add inherited theme axes and preview affected screens before a library upgrade. |
| Code | Inspect the component and generated targets. | Compare a proposed release against the locked catalogs of supported app versions. |

At promotion, suggest reuse and token matches. The designer chooses which differences carry meaning. A gallery might keep an asymmetric arrangement while sharing one accessible tile. Each level has a concrete API: semantic control, composed tile, gallery, screen, then populated example. The component catalog supplies the content and callback inventory for a future library browser.

## Release and client contract

Run `loom library catalog` in the library's source checkout to emit package identity, release version, and each component's ID, version, source hash and typed parameters. Store that JSON alongside the immutable library release. In the page project, `loom flow bundle --catalog <catalog-a.json> <catalog-b.json>` checks the referenced components against that client inventory. Duplicate IDs, missing components and mismatched versions or source hashes fail the build. A plain `loom flow bundle` validates locally and emits a deterministic payload. Both commands write JSON to stdout. Current authoring requires the component sources to be available to the project's component glob.

For production, an app build will assemble a capability manifest from its locked library releases and target adapters. A screen release will carry its content digest, compatible capabilities and a fallback revision. The server selects an eligible release for the requesting app. The client validates the entire payload before replacing its active screen, keeps the last compatible bundle, and has a bundled default for a first offline launch. Rollback changes the active release pointer. Adding a new native control or host action requires a capable client build. These publishing, fallback and rollback operations remain to be built.

SwiftUI hosts will bind declared callbacks to closures, state to observable values and navigation to the app's route handler. Compose hosts will bind callbacks to lambdas, state to observable Compose state and destinations to its navigation host. React Strict DOM hosts will dispatch through semantic controls and the app router. External deep links enter through an app-owned resolver. The next native acceptance test is the same on each platform: save the post, deep-link to Saved, remove it, navigate back, and inspect its accessible state. Current Studio generation of component callbacks is separate from loading these flow bundles in deployed apps.

An experiment associates variant IDs with eligible screen revisions. Preview both variants using identical data, device and theme. Production assignment remains sticky per experiment subject, with an exposure recorded when the chosen screen is shown. The app or its experimentation provider owns assignment, outcome events and rollout. Library release versions and experiment variants can evolve independently.

### Component graph and sketch recipes

A component’s Nodes view projects the rendered Loom layer hierarchy. Each visible edge means containment. Selecting a child moves the same selection used by the inspector and canvas. Inserting into a frame or stack edits its owning component through the existing source command. A recipe expands to ordinary editable nodes in one history entry. References, navigation and token derivation have different semantics and should have distinct ports if shown together.

The UX review identified three points of friction. Prototype reserved inspector width even with nothing selected. The inspector now opens on selection. Finding the right insert command depended on the active view. Canvas and Nodes now use the same insert menu, including component instances. Comparing components required switching away from one preview to see another. Compare requests scenes for selected component and fixture pairs, including multiple fixtures of one component. A board opens its displayed fixture in Design. Comparing scenes leaves project files untouched.

In Studio, **Nodes → Open graph window** opens the current composition in the Rust editor. petgraph stores parent–child relationships and checks proposed moves for cycles. egui-snarl displays the focused layer and its direct children. Port colors identify primitive families. A miniature diagram shows the order and stacking direction of the first five children. Drag cards to arrange the view, follow the child count to drill down, or use the breadcrumb to return.

In the macOS window, connect a container’s output to a sibling’s input to reparent that layer. In either Nodes view, the context menu moves a source-backed child one position earlier or later within its flex container. The command uses adjacent siblings in source order, including siblings outside the filtered view. Repeated occurrences that share a source anchor cannot be individually reordered. Inspect and move commands return to Studio, which checks the source revision before applying them. Card positions are local to the current view. The same editor compiles for WebAssembly with a JavaScript command callback. The iOS entry point reads a bundled composition snapshot for exploration. Token recipes and action graphs have different edge semantics and remain separate from this containment view.
