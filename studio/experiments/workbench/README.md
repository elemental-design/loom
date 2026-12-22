# Field Office · Studio workbench experiment

An editable Loom prototype of Studio. Open this folder as a Loom project and select **Workbench** for four compositions. Choose **Desktop** to inspect the shell. Use **Play** to navigate the screens with shared fixture state.

## What to try

Start on Canvas. Use **Browse assets**, apply the desert template, then insert the photo credit. Open **Preview** and switch the viewport. Return to **Pages**, open Home in Preview, and go back to Canvas. The template, inserted credit and viewport persist throughout that trial. Restart Play or reload the standalone browser preview to reset.

Canvas exposes the layer outline and inspector. Pages shows the route and entry point into Play. Assets changes the layout or inserts the example component on the current page. Preview removes the sidebars. The working controls are the buttons; the layer tree and property readouts are wireframes. The viewport toggle tests a 300-point board and flexible desktop width. Both layouts use the same FieldGuide component.

## Why try this direction

Framer gives Pages, Layers and Assets different jobs on a shared canvas. It also makes exploration canvases distinct from routable pages and supports reusable page layouts. The attached reference keeps a named board, layer selection and inspector visible simultaneously. In Loom the equivalents are a routed composition, its selected primitive or component instance, and its typed inputs. Project-wide CMS records and tokens can have dedicated workspaces. Preview should restore the page the designer was editing. [Framer interface](https://www.framer.com/academy/lessons/framer-interface) · [Framer page types](https://www.framer.com/help/articles/how-to-use-pages/) · [Framer layout templates](https://www.framer.com/help/articles/using-layout-templates/)

The prototype tests switching the navigator while preserving the board. Its template switch reorders the photograph and headline and changes the bound content. The credit control toggles a single example instance. A production template needs explicit insertion, duplication and update semantics. Test whether people expect applying a template to copy a page, replace its contents, or link it to future template changes before implementing those operations.

**Review task.** Give a designer the starting canvas and ask them to make a desert cover with a photo credit, check the phone layout, and return to the page. Observe the first navigation choice, mistaken edits to a component definition, and whether they can identify what the template replaced. Then run the same task in current Studio. Capture wrong turns and completion time. This experiment has functional checks; it has yet to be tested with designers. [Wireframe feedback reference](https://github.com/jpoindexter/wireframe-skills/tree/main/skills/wireframe-feedback)

## Other renderers

Run these from this folder with the Loom workspace dependencies installed.

    node build-preview.mjs
    node build-figma.mjs

Open `dist/workbench.html` locally for the interactive web version. Images, fonts from the system stack, React, and CSS work offline. The browser renders the authored Loom components and reads the same fixtures and action map as Studio.

The Figma build renders those components into four native board trees with embedded photographs, editable text and stable artboard IDs. It writes `dist/workbench.live.json`. For a connected disposable Figma Draft, the sibling react-designapp live renderer accepts this folder's `live.ts` as its entry. From its `tools/figma-live` directory run `npm run hot -- /absolute/path/to/workbench/live.ts` with the registered development plugin already connected. Re-run the Figma build after changing a component to refresh the snapshot. The Figma boards show fixture states; the working actions are available in Studio and the browser.

Ridge photograph by Artan and dune photograph by Fernando Paredes Murillo. These reduced images come from the media example. [Alpine photograph](https://unsplash.com/photos/6Pqzhg69Grk) · [Desert photograph](https://unsplash.com/photos/Xc6gtOwSMSA)
