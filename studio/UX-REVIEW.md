# Studio workflow review · November 2026

## Product decision

Keep the Loom compiler, fixture evaluator, source edits with undo, Taffy layout and native board. Redesign the authoring shell through small experiments that use those same services. The strongest reason to choose Loom is that a sketch can become a typed component, receive real content and actions, and ship to several targets. That promise depends on how easily a designer can carry one selection through the whole trip.

This review walked the six workspaces in the running macOS media example and inspected their implementations. It is an expert walkthrough. A timed comparison with designers using Figma, Penpot and pen.dev is still needed.

| Task | Observed friction | Product change and success condition |
| --- | --- | --- |
| Start from a blank project | The empty Design view leads with component creation. A designer thinking about a screen has to discover Sketch or Pages and understand how a screen differs from a page. | Offer “Sketch an idea”, “Compose a page” and “Create a component” at the point of creation. A first-time user should reach an editable canvas in one choice after opening the project. |
| Find an asset and edit its layers | The component list had a 148-point height cap. Nine components and the layer tree shared one narrow column. | Implemented full-height Layers and Assets tabs with independent search. Next, allow a designer to drag a fixture from Assets onto the current board and see the insertion slot. |
| Move from sketch to production | Sketch and Design have separate toolbars, documents and undo histories. Promotion already previews source and suggests tokens, but edits have different consequences on either side. | Preview the promoted instance beside its sketch. Let the designer inspect text overflow, offsets and token substitutions, follow the new definition, and undo the conversion. |
| Assemble a page | The slash runner supports a real insertion preview. Opening it from Design changes workspaces. Pages lists block IDs while Design lists layer titles. | Keep the destination page and parent visible while choosing a fixture. Implemented component and fixture labels in the page list with block IDs available on hover. |
| Try the result | Play has real actions, back/forward, deep links and hotspot hints. Device selection was visible but changing a theme meant leaving the page. | Implemented the same preview-theme control in Pages, Play, Design and Tokens. Next, let a reviewer bookmark a starting fixture and test a short task such as saving one post and finding it in Saved. |
| Work on a design system | A role’s base definition, theme overrides and canvas preview were in separate places. Collections group references, while themes currently override semantic colors. | Implemented theme-aware swatches, seed filtering and inspection alongside the base definition and GUI export of resolved, nested DTCG colors. Next, model independent brand and density axes with explicit precedence and a per-value source inspector. |
| Work with content | Composition fixtures are useful for stress cases, but editing JSON obscures what a content author is changing. | Prototype a local Markdown collection with stable item IDs, front matter, and an explicit field-to-prop mapping. Prove it with empty, long-title, missing-photo and reordered feeds, then reuse the same mapping in generation. |
| Inspect, collaborate and ship | Code exposes per-target output, while diagnostics live in a separate sheet. Live sessions support shared source editing, but Pages and Play are disabled for guests. | Link a diagnostic to the responsible layer, source range and affected target. Extend shared page editing after replay, conflict and undo behavior can be tested against the same flow. |
| Understand a graph | The node surface, page connections and graph preview describe different relationships. | Open a graph from a selected action, token dependency or layout node with its purpose already set. Selecting a graph item should reveal the same object in the canvas or inspector. |

## Three experiments in delivery order

1. **Compose one working screen.** Use the existing page runner and board. A reviewer starts blank, places two cards, reorders them, connects one to Details, plays it, returns to the same card and undoes its move. Record completion, wrong destinations, mode switches and time to first interactive screen. Run the identical task in the comparison tools.
2. **Theme one screen across targets.** Use the existing token source and Compare fixtures. Change brand while retaining dark mode, apply compact spacing, and trace an effective value to its defining set. Verify the same role and dimension in Studio, React, SwiftUI and Compose. Include overlapping overrides and a missing reference before stabilizing the schema.
3. **Bind one real collection.** Use a local Markdown PhotoFeed and the same component schema for preview and output. Editing a title should update the board and generated fixture. Moving a file should preserve item selection through its stable ID. Two records with the same ID should yield an actionable diagnostic.

## Performance evidence to collect

The native media check on this machine measured 2,570 layers in the 160-post PhotoFeed. Cold layout took 77.52 ms, cached layout 10.75 ms, first populated draw 43.39 ms, and warm draw p95 6.43 ms. At most 29 layers and two photos were painted in a sampled viewport. These are individual benchmark phases, not end-to-end interaction timings.

Measure cold first populated draw separately from warm scrolling. Keep the current photo-heavy 160-post fixture, thumbnail-size checks and cache checks. Add pointer-to-preview latency while dragging a complex component, time from click to committed source, dropped frames during zoom, and peak memory with multiple boards. Compare release builds on the same machine with the same image sizes and viewports. A fast warm draw alone cannot establish editor responsiveness or justify replacing the renderer.

## Reference decisions

- Keep a predictable canvas, navigator and selection inspector. Penpot's ability to apply flex to a selection is particularly relevant to the sketch-to-component transition. [Penpot flexible layouts](https://help.penpot.app/user-guide/designing/flexible-layouts/) · [pen.dev interface and design system documentation](https://docs.pencil.dev/)
- Keep low-fidelity work quick and make a wireflow testable before styling it. A useful test is whether another person can finish a task with the prototype. [Balsamiq wireflows](https://balsamiq.com/blog/wireflows/) · [Wireframe Skills](https://github.com/jpoindexter/wireframe-skills) · [Quant-UX](https://quant-ux.com/)
- Model content as records with field bindings to reusable components. Templates and agent suggestions can produce ordinary editable Loom objects through the same insertion mechanism. [Framer collection lists](https://www.framer.com/academy/lessons/creating-cms-collection-lists) · [OpenDesign](https://open-design.ai/)
- Separate collection membership, theme selection and per-platform naming. A Loom path such as `text.primary` becomes nested JSON keys `text` and `primary`; the DTCG format reserves periods in individual names and supports `$root` when a group also has a value. Tokens Studio's independently switchable groups provide a reference for the next theme experiment. [DTCG format](https://www.designtokens.org/tr/2025.10/format/) · [Tokens Studio switching guide](https://docs.tokens.studio/manage-themes/simple-switch-guide)
