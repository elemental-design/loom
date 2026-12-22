import { expect, it } from "vitest"
import { readFileSync, realpathSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { join } from "node:path"
import { readComponents, type Scene } from "./model.js"
import { FlowPlayer, loadFlow, preparePage, type Flow } from "./flow.js"
import { checkCatalogs, libraryCatalog } from "./catalog.js"

const root = realpathSync(fileURLToPath(new URL("../../../../examples/media-apps", import.meta.url)))
const library = readComponents(root, "components/**/*.loom.tsx")
const source = (): Flow => JSON.parse(readFileSync(join(root, "loom.flow.json"), "utf8"))
function actions(scene: Scene): string[] {
  return [...(scene.action ? [scene.action] : []), ...scene.children.flatMap(actions)]
}

it("plays the authored feed, keeps saved state across routes and rejects stale or unknown actions", () => {
  const player = loadFlow(root, library)
  const start = player.view()
  expect(actions(start.scene)).toContain("feed:canal:onSave")
  expect(player.open("loom://journal/saved").scene.children).toHaveLength(1)
  expect(() => player.press("feed:canal:onSave")).toThrow("unavailable")
  player.press("saved:navigation:onOpen")
  expect(player.press("feed:canal:onSave").state.savedCanal).toBe(true)
  const saved = player.press("feed:navigation:onOpen")
  expect(saved.screen).toBe("saved")
  expect(actions(saved.scene)).toContain("saved:canal:onSave")
  expect(player.press("saved:canal:onSave").scene.children).toHaveLength(1)
  expect(() => player.open("https://example.org")).toThrow("Unregistered")
  expect(loadFlow(root, library).view().state.savedCanal).toBe(false)
})

it("rejects invalid content, binding, action, route, version and fixture before playback", () => {
  const check = (change: (flow: Flow) => void, error: RegExp) => {
    const flow = source()
    change(flow)
    expect(() => new FlowPlayer(flow, library)).toThrow(error)
  }
  check(f => { f.requires.cmp_photo_post = "2.0.0" }, /version/)
  check(f => { f.screens[0]!.components[1]!.fixture = "gone" }, /fixture/)
  check(f => { f.screens[0]!.components[1]!.content = { saved: "true" } }, /boolean/)
  check(f => { f.screens[0]!.components[1]!.bindings = { saved: "gone" } }, /state key/)
  check(f => { f.screens[0]!.components[0]!.actions = { nope: { kind: "toggle", key: "savedCanal" } } }, /callback/)
  check(f => { f.screens[0]!.components[0]!.actions!.onOpen = { kind: "navigate", screen: "gone" } }, /destination/)
})

it("bundles fixture content and checks independently exported catalogs", () => {
  const player = loadFlow(root, library)
  const bundle = player.bundle()
  expect(bundle.screens[0]!.components[1]).not.toHaveProperty("fixture")
  expect(new FlowPlayer(bundle, library).view().scene).toEqual(player.view().scene)
  const catalog = libraryCatalog({ name: "@journal/ui", version: "2.1.0" }, library)
  const otherCatalog = { ...catalog, library: { name: "@journal/posts", version: "1.0.0" },
    components: catalog.components.filter(c => c.id === "cmp_photo_post") }
  catalog.components = catalog.components.filter(c => c.id !== "cmp_photo_post")
  expect(() => checkCatalogs(bundle, library, [catalog, otherCatalog])).not.toThrow()
  expect(() => checkCatalogs(bundle, library, [catalog])).toThrow("cmp_photo_post")
  expect(() => checkCatalogs(bundle, library, [otherCatalog, otherCatalog])).toThrow("Ambiguous")
  otherCatalog.components[0]!.hash = "stale"
  expect(() => checkCatalogs(bundle, library, [catalog, otherCatalog])).toThrow("cmp_photo_post")
})

it("preserves stable bindings after reordering page blocks", () => {
  const flow = source()
  flow.screens[0]!.components.reverse()
  const player = new FlowPlayer(flow, library)
  expect(player.view().scene.children[0]?.owner).toBe("cmp_photo_post")
  expect(player.press("feed:canal:onSave").state.savedCanal).toBe(true)
})

it("previews both addressable and anonymous compositions without changing the page source", () => {
  const before = readFileSync(join(root, "loom.flow.json"), "utf8")
  const frame = loadFlow(root, library).view()
  for (const type of ["cmp_photo_post", "cmp_photo_feed"]) {
    const component = library.find(c => c.ir.id === type)!
    const sample = component.compositions.findIndex(c => c.fixture?.file.path.endsWith(".compositions.json"))
    const draft = preparePage(root, library, frame.digest, "feed", {
      kind: "insert", type, sample, destination: "saved", before: "canal",
    })
    const flow: Flow = JSON.parse(draft.change.after)
    const block = flow.screens[0]!.components[1]!
    const fixture = component.compositions[sample]!.fixture!
    const id = fixture.file.entries[fixture.index]!.id
    if (id) expect(block.fixture).toBe(id)
    else expect(block.content).toEqual(component.compositions[sample]!.props)
    expect(new FlowPlayer(flow, library).view().scene.children[1]).toEqual(draft.candidate)
  }
  expect(readFileSync(join(root, "loom.flow.json"), "utf8")).toBe(before)
})

it("routes callbacks on the same inserted block to independent pages", () => {
  const frame = loadFlow(root, library).view()
  const edit = { kind: "insert" as const, type: "cmp_photo_post", sample: 0 }
  const preview = (destinations: Record<string, string>) =>
    preparePage(root, library, frame.digest, "feed", { ...edit, destinations })
  const draft = preview({ onLike: "feed", onSave: "saved" })
  const flow: Flow = JSON.parse(draft.change.after)
  const block = flow.screens.find(page => page.id === "feed")!.components.at(-1)!
  expect(Object.keys(block.actions!).sort()).toEqual(["onLike", "onSave"])
  const player = new FlowPlayer(flow, library)
  expect(actions(player.selectScreen("feed").scene)).toContain("feed:" + block.id + ":onLike")
  expect(player.press("feed:" + block.id + ":onLike").screen).toBe("feed")
  expect(player.press("feed:" + block.id + ":onSave").screen).toBe("saved")
  expect(() => preview({ invalid: "feed" })).toThrow("Unknown callback")
  expect(() => preview({ onLike: "missing" })).toThrow("Unknown destination")
})
