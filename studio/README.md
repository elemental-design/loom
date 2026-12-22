# Loom Studio for macOS

Loom Studio edits the component and composition files in a Loom project. The app bundles its compiler and Node runtime. Building requires macOS 14 or later, the Apple command line tools, Rust, Node 22 or later, and the installed Loom workspace dependencies.

```sh
pnpm studio:build
open 'studio/build/Loom Studio.app'
```

The first launch opens an editable rail-pass project in Application Support. Use **File → Open Loom Project** to open a directory containing `loom.config.ts`. The config and token modules run with the same permissions as the Loom compiler. **File → New Loom Project** copies the starter into a folder you choose.

Open the [media examples](../examples/media-apps/README.md) to edit a photo feed or video library. After building Studio, run `node studio/check-media.mjs` to benchmark their real images and a 160-post feed.

The [Studio workflow review](UX-REVIEW.md) covers the six workspaces and proposed usability experiments.

## Authoring

Use **File → New Component…** (⇧⌘N) or **New…** in the Components sidebar. An empty project offers the same action. The new component starts as a 360 × 480 frame, opens on the canvas, and has a Default composition. Undo and redo also work for the first component in a project.

Select a component and composition, then click a layer on the canvas or in the tree. The top-left canvas toolbar provides the following tools. Their single-key shortcuts work when the canvas has keyboard focus.

| Tool | Key | Authored element |
| --- | --- | --- |
| Select | V | Select a layer and inspect its source-backed properties |
| Frame | F | `View` imported as `Frame`, with a size and project surface token |
| Rectangle | R | `View` imported as `Rectangle`, with a size and project fill token |
| Text | T | `Text` with editable content |
| Button | B | `Button` with a text child, accessible label and optional action |

Click for the default size or drag to size a frame, rectangle or button. The enclosing stack determines the insertion order and final position. Drawing on the canvas background inserts into the root frame. Drawing over a referenced component inserts into its enclosing frame in the component being edited. A frame can contain other frames and components. **Layout** changes the stack between row and column. Drag the right handle to resize width or the bottom-right handle to resize both dimensions. **Insert layer** in the Design inspector adds stacks, dividers, spacers, images and icons. Choose **Insert layer → Component** to place a reusable instance. Studio initializes required scalar props from its first composition. Components with required callbacks, child slots or arrays need those bindings in source. An instance’s **Edit** button opens its definition, and removing the instance removes the JSX call site.

With Select active, drag a layer to reorder it in a row or column. The blue line marks the insertion slot in the measured Flexbox layout. Drop into another stack in the same component to reparent it. The edge of a sibling frame targets the outer stack. Dragging a referenced component moves its instance as a unit. Release outside the canvas content or press Escape to cancel. A completed drop changes JSX child order in one undo step.

Double-click text to edit a literal or a directly bound string composition input on the canvas.

**Design** edits the component definition in `*.loom.tsx`. Editing a nested component changes its definition across instances. A link in the inspector identifies a value controlled by code. **Composition** edits literal inputs in the matching `*.compositions.ts`. For components without a companion file, Studio previews sample inputs and writes the companion on the first input edit. Press Return or leave a field to apply the edit.

Studio keeps typing and pointer movement in memory. Completing a field edit or gesture atomically saves the affected source file. Target generation runs after 500 ms of idle time and writes changed outputs. **File → Save and Generate** (⌘S) flushes generation immediately. Closing the project drains submitted edits and pending generation. Use your existing Git workflow to review, branch and commit a group of changes.

Select a button and choose **Connect callback** to bind an existing action or declare an optional action prop. The app preserves expressions, helper functions, comments and authored callbacks around edited ranges. Undo and redo restore source edits. An intervening disk edit invalidates a stale write. External source, token and configuration changes refresh the editor and its outputs.

Scroll to pan. Pinch or Command-scroll to zoom around the pointer. Drag the background or hold Space to pan. Escape cancels an insertion.

## Design tokens

Open **Tokens** to browse seed colors, semantic color roles, spacing, corner radii and typography. Search by name, hex, seed, tone or usage description. Select a role to inspect its seed reference, authored tone, resolved hex and configured contrast requirements. Select a seed to see the roles that reference it. The inspector lists components referencing each style token. **Missing preview coverage** finds roles or scale values that a component can use but none of its rendered fixtures currently exercise. An eye-slash marks those components in the inspector. Click a covered component to open its first matching fixture with the layer selected. If the token appears only in a nested instance, Studio opens the containing composition.

Use **New token…**, select a token to edit it, or use **Delete…** in its inspector. Apply writes to the token module named by `loom.config.ts`. Studio checks token references, component vocabulary and contrast before saving. Literal default exports and inline `defineTokens({...})` from `@loom/compiler` are editable. Projects with custom computed token modules can browse the resolved catalog and edit their implementation in source. ⌘Z and ⇧⌘Z undo and redo completed token and layout edits. Text fields use native typing history while editing.

The browser adapts the grouped navigation and authored/resolved values from Tokens Studio to Loom's existing token groups. The project token module supplies all platform outputs, following the reference-and-transform workflow described by Style Dictionary. [Tokens Studio token sets](https://docs.tokens.studio/manage-tokens/token-sets/) · [Token values](https://docs.tokens.studio/manage-tokens/token-values/) · [Style Dictionary tokens](https://styledictionary.com/info/tokens/)

## Branches and live sessions

Open the project menu and choose **Branches and live session…**. A source checkpoint commits Loom components, composition fixtures, tokens, project and package configuration, the prototype drawing and referenced local image assets. An initial checkpoint can initialize a standalone project. Unrelated staged files keep their place in the Git index. **Fork and open** creates a Git branch in a sibling worktree and copies current authored edits into the checkout. The original checkout stays available in **Open worktree**. Checkpoint the branch, return to its parent and choose **Fast-forward** to integrate it. Divergent branches use the project's usual Git merge or PR workflow. Branch switching and checkpoints are explicit local actions. Existing workspace installs may be linked into a new worktree. Before changing dependency versions, replace the worktree’s dependency link with its own installation.

The project files are the reviewed artifact. Worktrees provide branch isolation, including a separate index and checkout. Each checkout rebuilds its own layout cache. The live host serializes semantic edits against that checkout and broadcasts revisions to its participants. [Git worktrees](https://git-scm.com/docs/git-worktree)

Choose **Start live session** and **Copy invitation**. In another Studio process, choose **Join live session…** from the project menu. On the same Mac, `open -n 'studio/build/Loom Studio.app'` opens a second process. On another computer, forward the displayed port to the same local port using SSH, or put an authenticated TLS reverse proxy in front of the host and use its HTTPS origin in the invitation. The host listens on loopback. The invitation grants edit access to the session. Closing the host project or choosing **Stop sharing** revokes it.

Participants have independent component selections, camera positions and undo histories. Committed edits to components, fixtures and tokens, generated code and completed prototype gestures propagate live. Pointer motion stays local. A shape patch checks the previous values of the shapes it touches, so participants can move different shapes concurrently. Source edits can include an observed component version or previous token value to accept a change alongside unrelated edits. A conflicting edit returns the latest state to Studio for review. Source undo checks the file's current contents. A peer editing that same file can therefore make an older undo unavailable. Code generation runs once on the host. Guest previews request project image thumbnails at a zoom-dependent size. Ending a session ends its participant undo histories.

### Automation and AI clients

The v1 API uses JSON commands and Server-Sent Events. Use the invitation origin as the base URL and its fragment as the bearer token. Send the token in the `Authorization: Bearer …` header and a private UUID in `X-Loom-Actor`. Keep the actor ID stable for the session.

| Request | Result |
| --- | --- |
| `GET /v1` and `GET /v1/schema` | Protocol discovery and the machine-readable command schema |
| `POST /v1/comparison` | Fetch rendered fixtures and image metadata for a private comparison. Supply the project revision and a `previews` array of component IDs and composition indices. |
| `GET /v1/seed-impact?revision=REV&name=SEED&hex=%23RRGGBB` | Preview affected roles and contrast pairs across palettes. The host checks the source revision and returns the result to the requesting participant. |
| `GET /v1/state?selected=ID&index=0` | Current source revision, scene node IDs, token catalog and component versions. Add `outputs=1` for generated text or `drawing=1` for the freeform drawing. |
| `GET /v1/events` | An initial notification and a sequence number after changes. Re-read state after connecting or reconnecting. |
| `POST /v1/commands` | Apply an edit, create a component, change a token, patch shapes, save or invoke participant undo/redo. |

For example, a client can read a component's current revision and move one source child to the first slot in a row.

```json
{
  "op": "edit",
  "request": "a-new-request-id",
  "revision": "revision-from-state",
  "owner": "cmp_rail_pass",
  "edit": {"op": "move", "node": "n0.0.2", "parent": "n0.0", "beforeNode": "n0.0.0"}
}
```

Reuse the identical command and request ID for a transport retry. The host retains the latest 1,024 request receipts in memory. A stale source/shape precondition returns HTTP 409. Refresh state and resolve the conflict before issuing a new command. Shape commands carry per-shape `before` and `after` values and an optional stacking order precondition. A shared session is online and host-owned. Offline work belongs in a checkout and can be integrated through Git.

## Workflow stages

Switch between **Sketch**, **Design**, **Pages**, **Play**, **Tokens**, and **Code** in the bottom bar. In Sketch, **Wireframe** previews fills, strokes and text in greyscale. The color inspector keeps the original values. During local promotion, **Preview source…** displays the TSX that Create Component will add.

In **Pages**, choose **New Page** to add a named screen. The first page creates the project's `loom.flow.json` and becomes its entry screen. **Page actions → Duplicate Page** opens an editable copy beside the original. It shares fixture references and state keys, preserves links to other pages, and redirects copied self-links to the new page. The original keeps its registered URL. **Page actions → Page Settings** edits its title, starting-page status, and registered deep link. Changing a link updates incoming connections in this flow. Removing it converts those connections to page navigation. Previously distributed URLs require the old registration to continue working. From **Design** or **Pages**, press **/**, type `insert ProfileCard` (or just a component name), and press **Return**. The first composition is ready on the pointer. Move over the page to preview the actual component and see the green line where it will snap, then click to place. **Shift-click** places a copy and keeps the same component, inputs, and actions on the pointer. **↑/↓** and **Return** place from the keyboard. **Shift-Return** keeps the tool active at the following slot. Each placement has its own undo step. **Esc** cancels. The runner asks for a destination page for each required callback. In **Edit inputs…**, you can also assign separate destinations to optional callbacks. Search by fixture name to place a particular variation directly. For example, `/insert RailPass Cascades` picks the Cascades fixture. You can also choose a different composition in the palette, or use **Edit inputs…** to customize that instance before placement. From Design the shortcut opens the last viewed page, or the starting page on first use. Pointer movement only updates the local Taffy layout. Use **Replace Content from Composition** in a page block’s menu to try another variation in place. This replaces the block’s fixture and local input overrides while retaining its position, callbacks, visibility and state bindings. Undo restores the previous inputs. **Edit Content…** shows the linked fixture ID and state bindings. **Reset overrides** restores fixture values for editable inputs in the draft. Choose **Apply** to save or **Cancel** to discard. Click a block on the Pages canvas to select its sidebar row, or double-click it to edit the instance content. Selecting a visible block in the sidebar brings it into view and outlines it on the canvas. Drag a block on the canvas and release at the green line to change its order. Escape or dropping outside the page cancels the move. Hidden blocks keep their source positions when you reorder visible blocks on the canvas. The sidebar also supports reordering. Select a block and press **⌘D** to duplicate it in place, or choose **Copy to Page** in its menu to append a copy to another screen. Choose **Move to Page** to transfer the block and open its destination. The block keeps its ID unless that page already uses it. One undo restores both pages. Moves and copies keep their content, visibility, bindings and actions. Editing the copy’s content changes only that instance. Page edits support undo and redo.

To build a Save interaction in **Pages → Connections**, add a boolean named `bookmarked` under **Initial state** and leave it off. On a PhotoPost block, bind the `saved` input to `bookmarked` and connect `onSave` to **Toggle state → bookmarked**. Copy that block to a Saved page and set **Visible when** on the copy to `bookmarked`. In Play, saving the original now reveals the copy. From Pages, **Play This Page** starts a fresh run on the selected screen. Restart returns to that launch screen. **Edit This Page** opens the screen currently visible in Play with its authored initial state. The Play workspace tab starts at the project entry. In Play, **Back** (⌘[) and **Forward** (⌘]) revisit pages while preserving run state. Following a new route after going back replaces the forward history. Restart also clears navigation history and restores the authored initial state. Use **Rename State…** beside a state key to update its input bindings, visibility conditions and toggle actions across every page in one undoable edit. Choose **Component value** to disconnect an input and **Always** to clear a visibility condition.

With the media-apps project open locally, choose **Pages** to reorder blocks on Feed or Saved. Each drop updates the flow file. Command-Z undoes the move. Choose **Play** to run it. Click the bookmark on Canal crossing, open **Saved**, then click its bookmark again to remove it. Click anywhere on the Play canvas to briefly reveal its visible hotspots in blue. Turn on **Show interactive controls** in the Play toolbar to keep hotspots visible. With the canvas focused, **?** briefly reveals hotspots, **Tab** and **Shift-Tab** move through controls in layer order, and **Return** or **Space** activates the focused control. The canvas pans to bring an offscreen control into view. An actionable click still activates its control. Reduce Motion uses a steady highlight. Open **Pages → Connections** to connect a block callback to a screen, registered deep link or boolean state key. Each change writes to the flow document and supports undo. **Play → Connections** shows the same wiring and current state during a run. Paste `loom://journal/feed` into the deep-link field to return. **Restart** rereads `loom.flow.json` and resets the run. The device picker uses the same Taffy canvas as Design. Play is local to the open checkout.

Use `loom library catalog` to export a package's component contracts and `loom flow bundle --catalog <path>` to validate a screen bundle against them. [Flow format and production delivery spec](../docs/spec/08-studio-flows.md)

## Prototype canvas

Open **Sketch** to sketch a freeform mockup. Draw rectangles (R), ellipses (O) and text (T). Click for a default size or drag in any direction. Hold Shift while drawing for a square or circle. With Select (V), drag a layer to move it or a corner to resize it. Shift-resizing preserves its aspect ratio. Use the Layers list to select overlapping shapes. The inspector edits dimensions, position, fill, stroke, text and stacking order. Scroll or Space-drag to pan and pinch or Command-scroll to zoom.

Drag from empty space to select layers together, or Shift-click to add and remove layers. Move the selection as a group. Option-drag creates a copy at the pointer, and ⌘D duplicates in place with a small offset. The arrow keys nudge by 1 point, or 10 with Shift. Edges and centers snap to nearby alignments on visible layers with pink guides. Hold Control during a move for exact free placement.

Group selected sibling layers with **⌘G**, rename the group in the inspector, and expand it in Layers. Groups can nest. Click a grouped shape to move the group, or Command-click to select the individual shape. Drag a layer row onto a group to nest it, onto a layer to place it above that layer, or onto **Canvas root** to lift it out. **⇧⌘G** ungroups one level. Find layers by name in Sketch and Design. Grouped drawings use file version 2. Studio also reads the original flat format.

### From sketch to component

1. Sketch several alternatives with free colors, strokes, and overlapping shapes. Use the selection tool to marquee the layers of one alternative.
2. Choose **Create Loom Component…** in the inspector. Review the proposed layout, project colors, typography, radius and spacing. The initial color suggestion uses RGB distance. Choose the semantic role you intend.
3. Choose **HStack**, **VStack**, **ZStack**, or **Button**. An enclosing rectangle can supply the actual stack size and fill. Nested groups become stacks according to the arrangement of their children. A single rectangle can become a Button with a label you provide. A button exposes text and an action. Other text layers also become editable string props. Free offsets, stroke styling and elliptical curvature can differ after conversion. The dialog identifies the relevant translations.
4. Create the component to open its authored TSX on the Design workspace. Insert it from **Insert layer → Component** in a screen and use compositions to explore different inputs. Source undo removes the new component and the sketch stays available to iterate on.

The workflow follows Figma’s [duplicate objects](https://help.figma.com/hc/en-us/articles/4409078832791-Copy-and-paste-objects), [apply auto layout to a selection](https://help.figma.com/hc/en-us/articles/5731482952599-Toggle-on-auto-layout-in-designs), and [main component and linked instance](https://help.figma.com/hc/en-us/articles/360038662654-Guide-to-components-in-Figma/) workflows.

Completed operations save to `loom.prototype.json` in the project root. Pointer drags preview in memory. The prototype has its own undo history and uses the native spatial index for painting and hit testing. An external edit blocks the next write and offers Reload. Prototype drawings are brainstorming artifacts. The Design workspace authors the Loom components that feed code generation.

## Working with a large token catalog

**Tokens → Color themes** manages named overrides of semantic color roles. Check a role to give it a theme-specific seed and tone. Uncheck it to inherit the current base definition. Choose **Overrides** to see explicit values or **Changed** to review this edit, including roles switched back to inheritance. Search by role, effective seed, or description, or select a nested role path. **Set seed** updates all visible roles in the draft while preserving each effective tone. Inherited roles already using that seed keep following the base. In **Overrides**, **Inherit visible** clears just the matching overrides in the draft. **Revert** restores one role to its saved setting while preserving other edits. Use **Save as…** on an existing theme to create a variation with the current draft overrides, including unsaved changes. Inherited roles continue to follow the base palette. Save checks the declared contrast pairs in each theme. The project header previews a saved theme in Design, Pages, Play and Tokens. Inspect a color role in Tokens to see the preview value and its base definition. PhotoFeed includes a dark example.

Export a resolved theme as nested DTCG color tokens with `loom tokens export-colors --theme dark`.

In a web app, set `data-loom-theme="dark"` on the document root. React Native can pass `themes.dark` from the generated `theme.ts` to its theme provider. SwiftUI color assets use the `dark` theme for dark appearance when the project has no explicit SwiftUI dark palette. For Compose, wrap generated screens in `LoomColorTheme("dark") { … }`. Descendants inherit that palette. Figma snapshots accept `renderComposition("dark")` or a `themeName` prop on the exported component. Omitting the theme uses the base palette.

Keep one case-sensitive source path per token. For example, a color role named `text.primary` has the catalog ID `colors.text.primary`, the CSS variable `--loom-color-text-primary`, and nested groups in DESIGN.md. The path menu shows nested groups with counts for the current category or collection. Choose **All in** a parent to include every descendant, or drill down to a narrower group. Selecting a path pre-fills that prefix when creating a token. Numeric spacing keys retain their existing scale convention.

Use **Tokens → Collections** to build named sets of token references across colors, typography, radius and spacing. In the collection editor, choose a nested path and **Select visible** to include its descendants. **Members** shows the current draft membership. **Changed** shows additions and removals before saving. A token can appear in several collections. The optional `collections` field in the token source stores these memberships. The media example includes **Photo journal** and **Screening room**.

Search by token ID, value, seed, description or component name. Filter by fixture coverage or sort by the number of referencing components. Select a row to inspect its resolved value, visit its source seed, follow its contrast partner, or open a component that uses it. Usage counts combine source references and rendered fixtures, counting each owning component once.

Within a category, filter by path or search, select rows or **Select visible**, then choose **Edit selected**. Choose **Set to**, **Add**, or **Multiply by** for numeric properties. For example, multiply the selected spacing values by 1.25 to scale them together. Review the before-and-after values, apply them together, and use ⌘Z to undo the batch. Invalid results are marked per row. Correct the value or deselect those rows to apply the remaining changes. Change a role's seed or tone, a typography field, a dimension or a seed hex. Studio checks the final catalog and its contrast pairs before saving.

Name a color role `text.default` to emit `--loom-color-text-default`. Right-click a token row to inspect, edit, copy, or browse its group. Inspect a seed to copy a generated swatch. In a local project or joined live session, edit its hex value and click **Preview impact** to compare the affected roles, see which components reference them, and check the proposed contrast ratios before applying. The palette picker includes each affected named theme, including themes that introduce a seed reference through an override. In the role editor, click a swatch to adopt its tone or choose the nearest swatch that meets the saved contrast requirements.

In a local project, **Export tokens → Design guide** saves resolved tokens and usage guidance for people and tools. The same export is available through `loom tokens export-design`. Choose **Export tokens → Color tokens (DTCG JSON)** to export the preview palette, or use `loom tokens export-colors` from the command line. [Tokens Studio reference inspection](https://docs.tokens.studio/debug/inspect-tokens)

## Screen and fixture previews

**File → New Screen…** creates a Loom component marked with `kind: "screen"` in its `loom` metadata. Insert reusable components from the Design inspector. Choose Mobile (390 × 844), Tablet (768 × 1024) or Desktop (1440 × 900) to lay out the same screen at each size. The device choice changes the preview only. The starter’s TripScreen composes a RailPass with a heading and forwards fixture inputs into the ticket.

Select a composition, then click the plus beside the picker to create a named variation of its current inputs. The Composition inspector edits the selected sample. Existing `*.compositions.ts` files and their authored callbacks are supported. New variations live beside the component in `Name.compositions.json`. A JSON file may be an array of Lona example entries or an object with an `examples` array.

```json
{
  "examples": [
    { "name": "Outbound", "params": { "origin": "PDX", "destination": "SEA", "departure": "09:42", "seat": "08A" } }
  ]
}
```

In the **Composition** inspector, click an array’s item count to browse its objects. Arrays with more than ten entries show the first five and last five. Click the ellipsis to reveal the middle entries. In a long array, **Find in items** searches field names and values, including nested JSON. Filtered rows keep their original item numbers. Editing or removing a match updates that position in the full array. Expand a row to edit its typed fields, use **+** to append a schema-shaped item, or open a row’s menu to duplicate or remove it. **Duplicate item** opens an adjacent copy with the same content and a fresh top-level string or numeric ID when present. **Array options → Edit JSON…** opens the full array for pasting. Changes update the fixture and support Undo and Redo.

A matching `Name.component` in the same directory can supply Lona inline examples directly to the Loom component. Input names and values must match its Loom props. Studio honors `visible: false`. Changing an input in a Lona example updates that entry in the JSON. Layout and logic continue to come from Loom TSX. Imported URL lists are outside this integration. [Lona component format](https://github.com/Lona/Lona/blob/master/docs/file-formats/component.md)

## Generated code

Open **Code** to inspect source and generated files. Studio refreshes the project's configured IR, tokens, React output and optional reusable SwiftUI output. It also produces the following files in `dist/studio`.

| Directory | Integration |
| --- | --- |
| `react` | React/Tailwind composition using the project's configured `cn` import |
| `strict-dom/components` | Reusable React Strict DOM components with typed props, live expressions, references, repetitions, events and static `css.create` styles |
| `strict-dom` | Named composition wrappers for an application configured with the React Strict DOM preset |
| `swiftui` | Native views for each composition, plus Swift tokens and color assets |
| `compose` | Kotlin composables using Compose UI and Foundation under `loom.studio.generated` |
| `figma` | TSX exporting `renderComposition()` for the `react-figmaapp` renderer and a generated native theme |

Loom's `View` and `Button` are aliases for its vertical stack and pressable primitives. The button emits an HTML button, `html.button`, a SwiftUI button, and a Compose clickable with `Role.Button`. The React Native primitive uses the host's `Pressable`. Compose accepts an action dispatcher. Figma produces a visual document through its host renderer. Updating an open Figma file requires an integration in that host.

The native canvas previews project-local images from `public` or the project root. SwiftUI composition images and Lucide icons use matching named application assets. Compose receives a painter resolver when assets are used. Strict DOM components with icons receive an icon renderer. Compiler diagnostics identify target-specific limitations such as unsupported reusable SwiftUI props or overlaid frames without native dimensions. A failed generation leaves its last successful files available on disk.

## Rendering and verification

The native canvas uses Rust/Taffy for Flexbox and overlay layout, AppKit for text measurement and Quartz drawing, and ImageIO for raster thumbnails. A retained spatial index handles visibility and hit testing in world coordinates. Camera motion reuses the layout. Image requests use visible size, zoom and backing scale, share a bounded cache and cancel obsolete queued work. The compiler runs in a separate process.

Run the compiler and primitive tests from their respective workspaces. The compiler's installed Material utilities require the `tsx` ESM loader on Node 22.

```sh
(cd packages/compiler && NODE_OPTIONS=--import=tsx pnpm test && pnpm typecheck)
(cd packages/primitives && pnpm test && pnpm typecheck)
cargo test --release --locked --manifest-path studio/layout/Cargo.toml -- --nocapture
```

After building Studio, run the native layout, painting and thumbnail checks from the repository root.

```sh
xcrun swiftc -O -D STUDIO_BENCHMARK -module-cache-path studio/build/ModuleCache \
  -import-objc-header studio/layout/loom_layout.h \
  studio/macos/{Canvas,Project,Images,LayoutCache,PrototypeCanvas,PrototypeDocument}.swift \
  studio/check-canvas.swift studio/layout/target/release/libloom_layout.a \
  -o studio/build/check-canvas
studio/build/check-canvas
```

Run `node studio/check-live.mjs` after building to verify the packaged host and guest protocol.

The harness measures initial layout and offscreen CPU drawing separately from spatial queries. Display presentation, compositor scheduling and whole-window frame times require profiling on the target Mac.

### Layout cache format v1

Studio writes disposable layout bounds to `.loom-studio-cache/layout-v1/<slot>.bin` in the project. One file represents a component, composition index and viewport size. Editing that composition replaces the same slot. Pan, zoom, selection and drag preview use memory. The cache is optional in read-only projects. Deleting the directory and reopening a canvas rebuilds it entirely from the project's sources and local assets.

The format takes inspiration from the separately addressable data in Sketch and the versioned data structures in Penpot. The bounds are packed for rapid loading. Little-endian integers and standard IEEE-754 floats can be read with a standard library. [Sketch file format](https://developer.sketch.com/file-format/) · [Penpot file format](https://help.penpot.app/technical-guide/developer/data-model/penpot-file-format/)

| Byte offset | Length | Contents |
| --- | --- | --- |
| 0 | 8 | ASCII magic and version, `LOOMLAY1` |
| 8 | 32 | SHA-256 of layout inputs |
| 40 | 4 | Unsigned little-endian rectangle count |
| 44 | 32 | SHA-256 of the rectangle payload |
| 76 | 16 per rectangle | Four little-endian float32 values in order: x, y, width, height. Coordinates are world points. Entries follow the rendered scene in preorder. |

The filename is a hex SHA-256 digest of the component ID, composition index and viewport dimensions. The input digest includes the slot, source revision (config, tokens, components and composition data), layout engine version, macOS version for text metrics and intrinsic image dimensions. Each digest hashes a compact JSON array of strings. Studio validates the version, input digest, layer count, byte length, payload checksum and geometry before building the in-memory spatial index. A missed or rejected entry falls back to Taffy and receives a new atomic write on a background queue. The authored prototype drawing remains in `loom.prototype.json`.

### Node editing and comparison

In Design, use the view picker beside the composition name. **Nodes** shows the selected layer and its immediate children. Follow a connection to inspect its child, or choose **Parent** to move up. Drag a direct child onto a sibling flex container to reparent it in source. **Insert node** adds frames, rectangles, stacks, buttons and other primitives to the selected container using the normal Loom source edit and undo history.

In a local checkout or joined live session, **Compare** starts with the active composition. Use **Add preview** to put other fixtures of the same component or other components beside it. Use **Devices** to lay out each fixture at additional mobile, tablet, or desktop sizes. Use **Compare themes** to show each fixture in additional palettes alongside the current Canvas theme. Select a board’s title to edit that variation with its displayed device and theme. Returning to Compare keeps the other boards and palettes. Choose **Add preview → Pin current fixture** to keep the active board when switching components. Studio remembers pins per local project across launches. Live guests keep their own pins for the session.

In Prototype, **Pen** (P) draws an open vector stroke. Its points scale with the layer bounds. **Hand** (H) pans. The **+** menu contains **Card** and **Button** recipes. Click for the default size or drag out a frame. Each recipe creates a named group with editable frame and label layers in one undo step. Pen strokes stay in the prototype document and can be moved, resized and recolored.

## Component graph

Choose **Canvas → Nodes** to explore and edit the selected composition inside Studio. Use **Find in branch** to search names, types, layer paths, and content such as a nested photo caption. The graph shows the matching child branches in source order, eight at a time. Open a child and choose **Parent** to return to the same query and page. Use **Open detached graph** in the top-right corner for the Rust graph window. Launching the graph executable on its own opens the bundled PhotoCard example. Follow a child count to open that container, or click a breadcrumb to go back. Drag from a container’s Children port to a layer’s Parent port to move it. **Inspect** selects the layer in Studio. In either Nodes view, right-click an editable child and choose **Move earlier** or **Move later** to swap it with its adjacent sibling in the source. The graph uses the full sibling order even when search hides a neighbor. Studio applies the swap as one undoable edit and selects the moved layer.

Branches with more than six direct children open six at a time. Search by layer name, type, path, or nested content. For example, searching a photo caption reveals its enclosing post. Use the arrows to browse matches in source order or **Show all** to wire layers across pages. Returning through the breadcrumb restores the search and page for that branch.

The same graph has a browser demo. From `studio/graph`, build it with the wasm-bindgen CLI version matching Cargo.lock, then open `http://localhost:8080`. Browser edits last until refresh.

```sh
rustup target add wasm32-unknown-unknown
cargo build --release --locked --lib --target wasm32-unknown-unknown
wasm-bindgen --target web --out-dir web/pkg target/wasm32-unknown-unknown/release/loom_graph.wasm
python3 -m http.server 8080 --directory web
```

On Apple Silicon, launch the graph explorer on a booted iPhone simulator from `studio/graph`. It opens the bundled PhotoCard composition. Pass a different rendered snapshot path to `ios/build-simulator.sh` to explore another component. The iOS viewer supports graph navigation. Source editing is available in the macOS Studio host.

```sh
rustup target add aarch64-apple-ios-sim
ios/build-simulator.sh
xcrun simctl install booted target/aarch64-apple-ios-sim/release/LoomGraph.app
xcrun simctl launch booted dev.loom.studio.graph
```
