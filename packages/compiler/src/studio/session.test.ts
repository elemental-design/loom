import { afterEach, expect, it } from "vitest"
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { resolve } from "node:path"
import { loadFlow, type Flow } from "./flow.js"
import { contrastRatio } from "../tokens/contrast.js"
import { changeToken } from "./token-editor.js"
import { StudioSession } from "./session.js"

const repo = new URL("../../../../", import.meta.url)
const roots: string[] = []
function project(fixture = "studio/starter") {
  const dir = mkdtempSync(resolve(tmpdir(), "loom-studio-test-"))
  roots.push(dir)
  cpSync(new URL(fixture, repo), dir, {
    recursive: true,
    filter: (path) => !/(?:^|\/)(node_modules|dist|generated|\.loom)(?:\/|$)/.test(path),
  })
  if (fixture.includes("demo-ds"))
    symlinkSync(new URL("examples/demo-ds/node_modules", repo), resolve(dir, "node_modules"))
  return new StudioSession(dir)
}
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})
it("writes composition edits through all four targets, preserves expressions and supports undo/redo", async () => {
  const session = project()
  await session.refresh()
  const before = session.state()
  expect(before.errors).toEqual([])
  await session.change(before.revision, before.selected, {
    op: "argument",
    index: 0,
    key: "destination",
    value: "SFO",
  })
  const state = session.state()
  expect(state.errors).toEqual([])
  expect(Object.keys(state.outputs).sort()).toEqual(["Compose", "Figma", "React", "Strict DOM", "SwiftUI"])
  for (const file of Object.values(state.outputs))
    expect(readFileSync(resolve(state.root, file), "utf8")).toContain("SFO")
  expect(state.compositionSource).toContain('"SFO"')
  expect(state.source).toBe(before.source)
  await session.history(false)
  expect(session.state().compositionSource).toBe(before.compositionSource)
  await session.history(true)
  expect(session.state().props.destination).toBe("SFO")
})
it("edits precisely at a JSX node, rejects stale edits and cleans up generated compositions", async () => {
  const s = project()
  await s.refresh()
  const state = s.state(),
    c = state.selected
  await s.change(state.revision, c, { op: "property", node: "n0", key: "width", value: 420 })
  expect(s.state().source).toBe(state.source.replace("width={360}", "width={420}"))
  await s.change(s.revision, c, { op: "insert", node: "n0", type: "Icon" })
  expect(s.state().source).toContain('<Icon name="circle" />')
  await s.change(s.revision, c, { op: "earlier", node: "n0.3" })
  await s.change(s.revision, c, { op: "remove", node: "n0.2" })
  expect(s.state().source).not.toContain('<Icon name="circle" />')
  const path = resolve(s.root, state.path)
  const external = readFileSync(path, "utf8") + "// external edit\n"
  writeFileSync(path, external)
  await expect(
    s.change(s.revision, c, { op: "property", node: "n0", key: "width", value: 640 }),
  ).rejects.toThrow("changed on disk")
  expect(readFileSync(path, "utf8")).toBe(external)
  const newId = await s.addComponent(c, "Station", s.revision)
  const generated = s.state(newId).outputs.Compose!
  expect(existsSync(resolve(s.root, generated))).toBe(true)
  await s.history(false)
  expect(existsSync(resolve(s.root, generated))).toBe(false)
})
it("renders real references, conditionals, repeats and keeps authored callbacks", async () => {
  const s = project("examples/demo-ds")
  await s.refresh()
  const state = s.state("cmp_catalog", 0)
  expect(state.errors).toEqual([])
  const serialized = JSON.stringify(state.scene)
  expect(serialized).toContain("Third item")
  expect(serialized).toContain("cmp_badge")
  expect(serialized).toContain("cmp_button")
  await s.change(s.revision, "cmp_catalog", { op: "argument", index: 0, key: "heading", value: "Inventory" })
  expect(s.state("cmp_catalog").compositionSource).toContain("onLoadMore: () => {}")
  const btn = s.state("cmp_button", 0)
  await expect(
    s.change(s.revision, btn.selected, { op: "property", node: "n0", key: "background", value: "surface" }),
  ).rejects.toThrow("bound to code")
})

it("draws semantic layers into auto layout, resizes in one undo step and generates interactive Strict DOM", async () => {
  const s = project()
  await s.refresh()
  const c = s.state().selected
  await s.change(s.revision, c, {
    op: "draw",
    node: "n0",
    tool: "Frame",
    width: 240,
    height: 160,
    beforeNode: "n0.0",
  })
  expect(s.state().scene.children[0]?.display).toBe("Frame")
  for (const tool of ["Rectangle", "Text", "Button"] as const) {
    await s.change(s.revision, c, { op: "draw", node: "n0.0", tool, width: 80, height: 40 })
  }
  const state = s.state()
  expect(state.errors).toEqual([])
  expect(state.source).toContain("View as Rectangle")
  expect(state.source).toContain('<Button label="Button"')
  expect(state.scene.children[0]!.children.map((n) => n.type)).toEqual(["VStack", "Text", "Pressable"])
  await s.change(s.revision, c, { op: "resize", node: "n0.0.0", width: 120, height: 60 })
  expect(s.state().scene.children[0]!.children[0]!.props).toMatchObject({ width: 120, height: 60 })
  await s.history(false)
  expect(s.state().source).toBe(state.source)
  await s.change(s.revision, c, { op: "axis", node: "n0.0", value: "horizontal" })
  expect(s.state().scene.children[0]!.type).toBe("HStack")
  await s.change(s.revision, c, { op: "action", node: "n0.0.2", key: "onReserve" })
  expect(s.state().errors).toEqual([])
  expect(s.state().source).toContain("onReserve?: () => void")
  expect(s.state().source).toContain("onPress={onReserve}")
  expect(s.state().scene.children[0]!.children[2]!.action).toBe("onReserve")
  const strict = readFileSync(resolve(s.root, "dist/studio/strict-dom/components/RailPass.tsx"), "utf8")
  expect(strict).toContain("<html.button")
  expect(strict).toContain("{destination}")
  expect(strict).toContain("onClick={onReserve}")
  expect(readFileSync(resolve(s.root, state.outputs.React!), "utf8")).toContain('<button type="button"')
  expect(readFileSync(resolve(s.root, state.outputs.SwiftUI!), "utf8")).toContain("SwiftUI.Button(")
  expect(readFileSync(resolve(s.root, state.outputs.Compose!), "utf8")).toContain("role = Role.Button")
})

it("creates the first artboard in an empty project and restores it after undo", async () => {
  const s = project()
  rmSync(resolve(s.root, "components"), { recursive: true })
  await s.refresh()
  expect(s.components).toHaveLength(0)
  const id = await s.addComponent("", "Frame", s.emptyState().revision)
  const state = s.state(id)
  expect(state.errors).toEqual([])
  expect(state.scene.props).toMatchObject({ width: 360, height: 480 })
  expect(state.path).toBe("components/Frame.loom.tsx")
  await expect(s.addComponent(id, "Frame", s.revision)).rejects.toThrow("already exists")
  await s.history(false)
  expect(s.components).toHaveLength(0)
  expect(s.emptyState().redo).toBe(true)
  await s.history(true)
  expect(s.state().source).toBe(state.source)
})

it("inserts visible stacks and reusable instances in order, rejects cycles, and removes the call site", async () => {
  const s = project()
  await s.refresh()
  const parent = s.state().selected
  const card = await s.addComponent(parent, "TicketCard", s.revision)
  await s.change(s.revision, card, { op: "insert", type: "ZStack", node: "n0" })
  expect(s.state(card).scene.children[0]?.props).toMatchObject({ width: 160, height: 96 })
  await s.change(s.revision, parent, { op: "instance", component: card, node: "n0" })
  const before = s.state(parent)
  const instance = before.scene.children.at(-1)!
  expect(instance).toMatchObject({ owner: card, instanceOwner: parent, insertionAnchor: "n0.3" })
  expect(before.errors).toEqual([])
  await s.change(s.revision, parent, {
    op: "draw",
    tool: "Text",
    node: "n0",
    width: 80,
    height: 40,
    beforeNode: instance.insertionAnchor!,
  })
  expect(s.state(parent).scene.children[3]?.type).toBe("Text")
  await expect(s.change(s.revision, card, { op: "instance", component: parent, node: "n0" })).rejects.toThrow(
    /Recursive/,
  )
  const definition = s.state(card).source
  await s.change(s.revision, parent, { op: "remove", node: "n0.4" })
  expect(s.state(card).source).toBe(definition)
  expect(s.state(parent).source).not.toContain("<TicketCard")
})

it("keeps authored edits durable while coalescing generated changes", async () => {
  const s = new StudioSession(project().root, true)
  await s.refresh()
  s.flushTargets()
  const state = s.state()
  const output = resolve(s.root, state.outputs.Compose!)
  const original = readFileSync(output, "utf8")
  for (const value of ["SFO", "SEA"]) {
    await s.change(s.revision, state.selected, { op: "argument", index: 0, key: "destination", value })
    expect(readFileSync(s.components[0]!.compositionFile!.getFilePath(), "utf8")).toContain(value)
    expect(readFileSync(output, "utf8")).toBe(original)
  }
  expect(s.targetsPending).toBe(true)
  s.flushTargets()
  expect(s.targetsPending).toBe(false)
  expect(readFileSync(output, "utf8")).toContain("SEA")
})

it("changes both tags of a nested RailPass stack as a single JSX edit", async () => {
  const s = project()
  await s.refresh()
  const owner = s.state().selected
  await s.change(s.revision, owner, {
    op: "draw",
    tool: "Text",
    width: 80,
    height: 32,
    node: "n0",
    beforeNode: "n0.0",
  })
  const original = s.state()
  const row = original.scene.children[2]!.children[1]!
  expect(row.type).toBe("HStack")
  await s.change(s.revision, owner, { op: "axis", node: row.node, value: "vertical" })
  const changed = s.state()
  expect(changed.errors).toEqual([])
  expect(changed.scene.children[2]!.children[1]!.type).toBe("VStack")
  expect(changed.scene.children[2]!.children[1]!.children).toEqual(row.children)
  await s.change(s.revision, owner, { op: "axis", node: row.node, value: "horizontal" })
  expect(s.state().source).toBe(original.source)
})

it("uses named screen examples to drive the same component instance and regenerate its targets", async () => {
  const s = project()
  await s.refresh()
  const screen = "cmp_trip_screen"
  const original = s.state(screen, 1)
  const pass = s.components.find((c) => c.ir.id === "cmp_rail_pass")!.sf.getFullText()
  expect(original.components.find((c) => c.id === screen)?.screen).toBe(true)
  expect(original.props.title).toBe("Journey home")
  expect(original.scene.children[1]?.owner).toBe("cmp_rail_pass")
  await s.change(s.revision, screen, { op: "variation", index: 1, name: "Evening return" })
  await s.change(s.revision, screen, { op: "argument", index: 2, key: "seat", value: "27B" })
  const state = s.state(screen, 2)
  expect(state.errors).toEqual([])
  expect(JSON.stringify(state.scene)).toContain("27B")
  expect(state.source).toBe(original.source)
  expect(s.state(screen, 1).props.seat).toBe("14C")
  expect(s.state("cmp_rail_pass").source).toBe(pass)
  for (const output of Object.values(state.outputs))
    expect(readFileSync(resolve(s.root, output), "utf8")).toContain("27B")
  await s.history(false)
  await s.history(false)
  expect(s.state(screen, 1).compositionSource).toBe(original.compositionSource)
  const created = await s.addComponent(screen, "Checkout", s.revision, true)
  await s.change(s.revision, created, { op: "instance", component: "cmp_rail_pass", node: "n0" })
  expect(s.state(created).scene.children[0]?.owner).toBe("cmp_rail_pass")
  expect(s.state(created).errors).toEqual([])
  await s.change(s.revision, created, { op: "variation", index: 0, name: "Filled" })
  expect(s.state(created).components.find((c) => c.id === created)?.compositions).toEqual([
    "Default",
    "Filled",
  ])
})

it("reads inline examples from a paired Lona component, preserves its layout, and rejects stale fixture edits", async () => {
  const s = project()
  const file = resolve(s.root, "components/RailPass.component")
  const params = { origin: "SEA", destination: "SFO", departure: "18:10", seat: "07F" }
  const lona = {
    root: { type: "Lona:View", id: "root" },
    examples: [
      { name: "Hidden", visible: false },
      { name: "Evening", type: "entry", params },
    ],
  }
  writeFileSync(file, JSON.stringify(lona))
  await s.refresh()
  const state = s.state("cmp_rail_pass", 2)
  expect(state.props).toEqual(params)
  await s.change(s.revision, state.selected, { op: "argument", index: 2, key: "destination", value: "NYC" })
  expect(JSON.parse(readFileSync(file, "utf8")).root).toEqual(lona.root)
  expect(s.state(state.selected, 2).props.destination).toBe("NYC")
  writeFileSync(file, JSON.stringify(lona))
  await expect(
    s.change(s.revision, state.selected, { op: "argument", index: 2, key: "seat", value: "01A" }),
  ).rejects.toThrow("changed on disk")
  expect(s.state(state.selected, 2).props).toEqual(params)
})

it("promotes sketch layers into a token-bound semantic button with editable copy, five targets and undo", async () => {
  const s = project()
  await s.refresh()
  const parent = s.state().selected
  const layers = [
    {
      kind: "Rectangle" as const,
      x: -28,
      y: 42,
      width: 160,
      height: 48,
      text: "",
      color: "accent",
      radius: "md",
    },
    {
      kind: "Text" as const,
      x: -10,
      y: 52,
      width: 100,
      height: 24,
      text: 'Book "{now}"',
      color: "onAccent",
      typography: "body",
    },
  ]
  const id = await s.addComponent(parent, "BookButton", s.revision, false, { layout: "Button", layers })
  const state = s.state(id)
  expect(state.errors).toEqual([])
  expect(state.scene.type).toBe("Pressable")
  expect(state.scene.props.label).toBe('Book "{now}"')
  expect(state.scene.props.background).toBe("accent")
  expect(state.params.find((p) => p.name === "onPress")?.type).toBe("action")
  expect(Object.keys(state.outputs)).toHaveLength(5)
  expect(state.source).not.toMatch(/#[a-f0-9]{6}/i)
  expect(readFileSync(resolve(s.root, state.outputs.React!), "utf8")).toContain('<button type="button"')
  await s.history(false)
  expect(existsSync(resolve(s.root, state.path))).toBe(false)
  await s.history(true)
  expect(s.state(id).source).toBe(state.source)
  for (const layout of ["Row", "Column", "Overlay"] as const) {
    const child = await s.addComponent(parent, "Review" + layout, s.revision, false, {
      layout,
      gap: "2",
      layers,
    })
    expect(s.state(child).errors).toEqual([])
    expect(s.state(child).scene.children).toHaveLength(2)
  }
  await expect(
    s.addComponent(parent, "InvalidBadge", s.revision, false, {
      layout: "Row",
      layers: [{ ...layers[0]!, color: "missing-token" }],
    }),
  ).rejects.toThrow("project color")
  expect(existsSync(resolve(s.root, "components/InvalidBadge.loom.tsx"))).toBe(false)
})

it("edits authored token values, resolves dependents, regenerates and restores exact source", async () => {
  const s = project()
  const file = resolve(s.root, "loom.tokens.ts")
  const original = readFileSync(file, "utf8").replace('tone: 78, comment: "Rule"', 'tone: 78, /* usage */ comment: "Rule"')
  writeFileSync(file, original)
  await s.refresh()
  expect(s.state().tokens.uses["colors.separator"]).toContain("RailPass")
  const themePath = resolve(s.root, s.config.out.generated, "theme.ts")
  const originalTheme = readFileSync(themePath, "utf8")
  const color = s.colors.separator
  const edit = { action: "update", group: "colors", name: "separator", value: { from: "neutral", tone: 52, comment: "Rule" } } as const
  await s.editToken(s.revision, edit)
  expect(s.colors.separator).not.toBe(color)
  expect(readFileSync(file, "utf8")).toBe(original.replace("78, /* usage */", "52, /* usage */"))
  expect(readFileSync(resolve(s.root, s.config.out.generated, "tokens.css"), "utf8")).toContain(s.colors.separator)
  expect(readFileSync(themePath, "utf8")).toContain(`"separator": "${s.colors.separator}"`)
  await s.history(false)
  expect(readFileSync(file, "utf8")).toBe(original)
  expect(readFileSync(themePath, "utf8")).toBe(originalTheme)
  await s.history(true)
  expect(s.def.colors.separator!.tone).toBe(52)
  await expect(s.editToken(s.revision, { ...edit, name:"onAccent", value: { ...edit.value, from:"ink", tone:22 } })).rejects.toThrow("contrast")
  await expect(s.editToken(s.revision, {action:"delete", group:"seeds", name:"neutral"})).rejects.toThrow("unknown seed")
  await expect(s.editToken(s.revision, {action:"delete", group:"spacing", name:"4"})).rejects.toThrow()
  await s.editToken(s.revision, {action:"create", group:"spacing", name:"9", value:36})
  expect(s.def.spacing["9"]).toBe(36)
  await s.editToken(s.revision, {action:"delete", group:"spacing", name:"9"})
  expect(s.def.spacing["9"]).toBeUndefined()
  const revision = s.revision
  writeFileSync(file, readFileSync(file, "utf8") + "// external\n")
  await expect(s.editToken(revision, edit)).rejects.toThrow("changed on disk")
})

it("reorders distant siblings and moves between flex containers in a single reversible edit", async () => {
  const s = project()
  await s.refresh()
  const c = s.state().selected, original = s.state().source
  await s.change(s.revision, c, {op:"move", node:"n0.0.2", parent:"n0.0", beforeNode:"n0.0.0"})
  expect(s.state().scene.children[0]!.children[0]!.props.content).toBe("BOARDING PASS")
  await s.history(false)
  expect(s.state().source).toBe(original)
  await s.history(true)
  const before = s.state().source
  await s.change(s.revision, c, {op:"move", node:"n0.0.0", parent:"n0.2"})
  expect(s.state().scene.children[2]!.children.at(-1)!.props.content).toBe("BOARDING PASS")
  expect(s.state().scene.children[0]!.children.length).toBe(2)
  await s.history(false)
  expect(s.state().source).toBe(before)
  await expect(s.change(s.revision,c,{op:"move",node:"n0.1",parent:"n0.1.1"})).rejects.toThrow()
  await expect(s.change(s.revision,c,{op:"move",node:"n0.1",parent:"n0",beforeNode:"n0.1.1"})).rejects.toThrow()
})

it("supports defineTokens exports and exposes computed modules for inspection", async () => {
  const s = project("examples/demo-ds")
  await s.refresh()
  expect(s.state().tokens.editable).toBe(true)
  await s.editToken(s.revision, { action: "create", group: "typography", name: "eyebrow", value: { size: 11, line: 14, weight: 600 } })
  expect(s.def.typography.eyebrow?.weight).toBe(600)
  await s.editToken(s.revision, { action: "create", group: "seeds", name: "violet", value: "#753FA1" })
  await s.editToken(s.revision, { action: "create", group: "colors", name: "highlight", value: { from: "violet", tone: 55, comment: "Search results" } })
  expect(s.colors.highlight).toMatch(/^#[0-9a-f]{6}$/)
  await s.editToken(s.revision, { action: "create", group: "radius", name: "pill", value: 32 })
  await expect(s.editToken(s.revision, { action: "create", group: "radius", name: "pill", value: 4 })).rejects.toThrow("already exists")
  const file = resolve(s.root, s.config.tokens)
  const before = readFileSync(file, "utf8").replace("export default defineTokens", "const build = defineTokens\nexport default build")
  writeFileSync(file, before)
  await s.refresh()
  expect(s.state().tokens.editable).toBe(false)
  expect(s.def.radius.pill).toBe(32)
  await expect(s.editToken(s.revision, {action: "update", group: "radius", name: "pill", value: 10})).rejects.toThrow("computed")
  expect(readFileSync(file, "utf8")).toBe(before)
})

it("uses an enclosing rectangle as the real stack and converts a lone rectangle to a labelled button", async () => {
  const s = project()
  await s.refresh()
  const parent = s.state().selected
  const rect = { kind: "Rectangle" as const, x: 0, y: 0, width: 200, height: 80, text: "", color: "accent" }
  const text = { ...rect, kind: "Text" as const, text: "One", typography: "body", width: 40, height: 20, groups: ["pair"] }
  const id = await s.addComponent(parent, "Panel", s.revision, false, { layout: "Row", frame: 0,
    layers: [rect, text, { ...text, y: 30, text: "Two" }] })
  const panel = s.state(id)
  expect(panel.errors).toEqual([])
  expect(panel.scene.type).toBe("HStack")
  expect(panel.scene.props.background).toBe("accent")
  expect(panel.scene.children.map(c => c.type)).toEqual(["VStack"])
  const button = await s.addComponent(parent, "Checkout", s.revision, false, {
    layout: "Button", layers: [rect], label: "Check out" })
  expect(s.state(button).errors).toEqual([])
  expect(s.state(button).scene.props.label).toBe("Check out")
  expect(s.state(button).scene.action).toBe("onPress")
})

it("organizes tokens across types and retargets color roles as one undoable source change", async () => {
  const s = project()
  await s.refresh()
  const group = "collections"
  const name = "Checkout UI"
  await s.editToken(s.revision, { action: "create", group, name, value: ["colors.accentSoft", "spacing.4"] })
  expect(s.state().tokens.collections[name]).toEqual(["colors.accentSoft", "spacing.4"])
  await expect(s.editToken(s.revision, { action: "update", group, name, value: ["spacing.absent"] })).rejects.toThrow()
  const before = readFileSync(resolve(s.root, s.config.tokens), "utf8")
  await s.editToken(s.revision, { action: "retarget", group: "colors", name: "ink", roles: ["accentSoft", "separator"] })
  expect(s.def.colors.accentSoft!.from).toBe("ink")
  expect(s.def.colors.separator!.from).toBe("ink")
  await s.history(false)
  expect(readFileSync(resolve(s.root, s.config.tokens), "utf8")).toBe(before)
  await s.editToken(s.revision, { action: "delete", group, name })
  expect(s.state().tokens.collections[name]).toBeUndefined()
})

it("copies wired blocks across pages and reorders hidden blocks in one undo step", async () => {
  const studio = project("examples/media-apps")
  const path = resolve(studio.root, "loom.flow.json")
  const block = {
    id: "post", type: "cmp_photo_post", fixture: "canal", visibleWhen: "shown",
    content: { title: "Evening" }, bindings: { saved: "saved" },
    actions: { onSave: { kind: "toggle", key: "saved" } as const },
  }
  const flow: Flow = {
    version: 1, entry: "home", requires: { cmp_photo_post: "1.1.0" }, state: { saved: false, shown: false },
    screens: [
      { id: "home", title: "Home", components: [block] },
      { id: "saved", title: "Saved", components: [{ ...block, visibleWhen: undefined }] },
    ],
  }
  writeFileSync(path, JSON.stringify(flow))
  await studio.refresh()
  const view = () => loadFlow(studio.root, studio.components).selectScreen("saved")
  const read = () => readFileSync(path, "utf8")
  const original = read()
  const transfer = (destination: string) => studio.editPage(view().digest, "home",
    { kind: "moveToPage", block: "post", destination }, false)
  for (const invalid of ["home", "missing"]) {
    await expect(transfer(invalid)).rejects.toThrow()
    expect(read()).toBe(original)
  }
  expect((await transfer("saved")).screen).toBe("saved")
  const moved: Flow = JSON.parse(read())
  expect(moved.screens[0]!.components).toEqual([])
  expect(moved.screens[1]!.components[1]).toEqual({ ...block, id: "post2" })
  expect(view().visibleIds).toEqual(["post"])
  await studio.history(false)
  expect(read()).toBe(original)
  await studio.history(true)
  expect(JSON.parse(read())).toEqual(moved)
  await studio.history(false)
  await studio.editPage(view().digest, "home", { kind: "duplicate", block: "post", destination: "saved" }, false)
  const copied: Flow = JSON.parse(read())
  expect(copied.screens[1]!.components[1]).toEqual({ ...block, id: "post2" })
  expect(view().visibleIds).toEqual(["post"])
  await studio.history(false)
  expect(read()).toBe(original)
  await studio.history(true)
  await studio.editPage(view().digest, "saved", { kind: "duplicate", block: "post" }, false)
  expect(view().blocks.map(b => b.id)).toEqual(["post", "post3", "post2"])
  const beforeMove = read(), digest = view().digest
  for (const order of [["post"], ["post", "post", "post3"], ["post", "post3", "missing"]]) {
    await expect(studio.editPage(digest, "saved", { kind: "reorder", order }, false)).rejects.toThrow()
    expect(read()).toBe(beforeMove)
  }
  await studio.editPage(digest, "saved", { kind: "reorder", order: ["post2", "post3", "post"] }, false)
  expect(view().visibleIds).toEqual(["post3", "post"])
  const player = loadFlow(studio.root, studio.components)
  player.selectScreen("saved")
  expect(player.press("saved:post3:onSave").state.saved).toBe(true)
  await expect(studio.editPage(digest, "saved", { kind: "duplicate", block: "post" }, false)).rejects.toThrow(/changed/)
  await studio.history(false)
  expect(read()).toBe(beforeMove)
})

it("authors a shared Save interaction from two empty pages and isolates runtime state", async () => {
  const studio = project("examples/media-apps")
  const path = resolve(studio.root, "loom.flow.json")
  rmSync(path)
  await studio.refresh()
  const load = () => loadFlow(studio.root, studio.components)
  const digest = () => load().view().digest
  const { screen: feed } = await studio.editPage("", "", { kind: "create", title: "Feed" }, false)
  const { screen: saved } = await studio.editPage(digest(), feed, { kind: "create", title: "Saved" }, false)
  const edit = (screen: string, change: Parameters<StudioSession["editPage"]>[2]) =>
    studio.editPage(digest(), screen, change, false, studio.revision)
  await edit(feed, { kind: "createState", key: "bookmarked", value: false })
  await expect(edit(feed, { kind: "createState", key: "bookmarked", value: true })).rejects.toThrow(/already exists/)
  await edit(feed, { kind: "insert", type: "cmp_photo_post", sample: 0 })
  const post = load().view().blocks[0]!.id
  await edit(feed, { kind: "bind", block: post, prop: "saved", key: "bookmarked" })
  await studio.editBlock(digest(), feed, post, {
    kind: "wire", event: "onSave", action: { kind: "toggle", key: "bookmarked" },
  })
  await edit(feed, { kind: "duplicate", block: post, destination: saved })
  await edit(saved, { kind: "visibility", block: post, key: "bookmarked" })
  const source = readFileSync(path, "utf8")
  const rename = (key: string, name: string) => edit(feed, { kind: "renameState", key, name })
  for (const [key, name] of [["bookmarked", "bookmarked"], ["missing", "saved"], ["bookmarked", "bad name"]] as const) {
    await expect(rename(key, name)).rejects.toThrow()
    expect(readFileSync(path, "utf8")).toBe(source)
  }
  await rename("bookmarked", "journal.saved")
  const renamed = load()
  expect(renamed.selectScreen(saved).visibleIds).toEqual([])
  renamed.selectScreen(feed)
  expect(renamed.press(feed + ":" + post + ":onSave").state).toEqual({ "journal.saved": true })
  const visible = renamed.selectScreen(saved)
  expect(visible.visibleIds).toEqual([post])
  expect(visible.blocks[0]!.bindings?.saved).toBe("journal.saved")
  expect(renamed.press(saved + ":" + post + ":onSave").visibleIds).toEqual([])
  await studio.history(false)
  expect(readFileSync(path, "utf8")).toBe(source)
  const player = load()
  expect(player.selectScreen(saved).visibleIds).toEqual([])
  player.selectScreen(feed)
  const toggled = player.press(feed + ":" + post + ":onSave")
  expect(toggled.state.bookmarked).toBe(true)
  expect(JSON.stringify(toggled.scene)).toContain('"label":"Unsave"')
  expect(player.selectScreen(saved).visibleIds).toEqual([post])
  expect(player.press(saved + ":" + post + ":onSave").visibleIds).toEqual([])
  expect(load().view().state.bookmarked).toBe(false)
  await expect(edit(saved, { kind: "removeState", key: "bookmarked" })).rejects.toThrow(/used by Feed/)
  await expect(edit(feed, { kind: "bind", block: post, prop: "title", key: "bookmarked" })).rejects.toThrow(/boolean/)
  await expect(edit(feed, { kind: "visibility", block: post, key: "missing" })).rejects.toThrow(/Unknown state/)
  expect(readFileSync(path, "utf8")).toBe(source)
  await edit(feed, { kind: "setState", key: "bookmarked", value: true })
  expect(load().selectScreen(saved).visibleIds).toEqual([post])
  await studio.history(false)
  expect(readFileSync(path, "utf8")).toBe(source)
  await edit(saved, { kind: "visibility", block: post, key: null })
  expect(load().selectScreen(saved).visibleIds).toEqual([post])
  await edit(saved, { kind: "bind", block: post, prop: "saved", key: null })
  expect(load().selectScreen(saved).blocks[0]!.bindings).toBeUndefined()
  await edit(feed, { kind: "createState", key: "unused", value: true })
  await edit(feed, { kind: "removeState", key: "unused" })
  expect(load().view().state).toEqual({ bookmarked: false })
})

it("edits the entry and registered routes while preserving incoming connections", async () => {
  const studio = project("examples/media-apps")
  const path = resolve(studio.root, "loom.flow.json")
  rmSync(path)
  await studio.refresh()
  const player = () => loadFlow(studio.root, studio.components)
  const digest = () => player().view().digest
  const edit = (page: string, change: Parameters<StudioSession["editPage"]>[2]) =>
    studio.editPage(digest(), page, change, false, studio.revision)
  const { screen: home } = await studio.editPage("", "", { kind: "create", title: "Home", url: "loom://home" }, false)
  const { screen: saved } = await edit(home, { kind: "create", title: "Saved", url: "loom://saved", start: true })
  expect(player().view().screen).toBe(saved)
  await edit(home, { kind: "insert", type: "cmp_journal_bar", sample: 0, destination: saved })
  const bar = player().selectScreen(home).blocks[0]!.id
  await studio.editBlock(digest(), home, bar, { kind: "wire", event: "onOpen", action: { kind: "deepLink", url: "loom://saved" } })
  await edit(home, { kind: "duplicate", block: bar, destination: saved })
  const before = readFileSync(path, "utf8")
  const originalDigest = digest()
  for (const url of ["relative/url", "loom://saved"]) {
    await expect(edit(home, { kind: "settings", title: "Draft", url, start: true })).rejects.toThrow(/deep link/)
    expect(readFileSync(path, "utf8")).toBe(before)
  }
  await edit(saved, { kind: "settings", title: "Bookmarks", url: "loom://bookmarks" })
  const updated = player()
  expect(updated.view().entry).toBe(saved)
  expect(updated.open("loom://bookmarks").title).toBe("Bookmarks")
  expect(() => updated.open("loom://saved")).toThrow(/Unregistered/)
  updated.selectScreen(home)
  expect(updated.press(home + ":" + bar + ":onOpen").screen).toBe(saved)
  expect(updated.view().connections.map(c => c.target)).toEqual(["loom://bookmarks", "loom://bookmarks"])
  await expect(studio.editPage(originalDigest, home, { kind: "settings", title: "Stale", url: "" }, false)).rejects.toThrow(/changed/)
  await edit(saved, { kind: "settings", title: "Bookmarks", url: "" })
  expect(player().view().connections.map(c => [c.kind, c.target])).toEqual([["navigate", saved], ["navigate", saved]])
  await edit(home, { kind: "settings", title: "Home", url: "loom://home", start: true })
  expect(player().view().screen).toBe(home)
  await studio.history(false)
  await studio.history(false)
  await studio.history(false)
  expect(readFileSync(path, "utf8")).toBe(before)
})

it("authors dotted token paths, shares the generated tonal ramp and undoes a role edit", async () => {
  const studio = project("examples/demo-ds")
  await studio.refresh()
  const name = "button.label.default"
  const role = { from: "brand.violet", tone: 48, comment: "Primary button label" }
  await studio.editToken(studio.revision, { action: "create", group: "seeds", name: role.from, value: "#7854AA" })
  await studio.editToken(studio.revision, { action: "create", group: "colors", name, value: role })
  const catalog = studio.state().tokens
  expect(catalog.rampTones["600"]).toBe(role.tone)
  expect(catalog.ramps[role.from]?.["600"]).toBe(studio.colors[name])
  const path = resolve(studio.root, studio.config.tokens)
  const source = readFileSync(path, "utf8")
  expect(source).toContain('"button.label.default"')
  for (const invalid of ["button..label", "buttonLabelDefault"]) {
    await expect(studio.editToken(studio.revision, { action: "create", group: "colors", name: invalid, value: role })).rejects.toThrow()
    expect(readFileSync(path, "utf8")).toBe(source)
  }
  await studio.editToken(studio.revision, { action: "update", group: "colors", name, value: { ...role, tone: 78 } })
  expect(studio.colors[name]).toBe(catalog.ramps[role.from]?.["300"])
  await studio.history(false)
  expect(readFileSync(path, "utf8")).toBe(source)
})

it("applies a multi-token edit as one validated source revision and one undo", async () => {
  const studio = project("examples/demo-ds")
  await studio.refresh()
  const path = resolve(studio.root, studio.config.tokens)
  const before = readFileSync(path, "utf8")
  const revision = studio.revision
  const batch = (updates: {name: string; value: number}[]) =>
    studio.editToken(revision, { action: "batch", group: "radius", updates })
  for (const invalid of [{ name: "unknown", value: 10 }, { name: "md", value: -1 }, { name: "sm", value: 2 }]) {
    await expect(batch([{ name: "sm", value: 12 }, invalid])).rejects.toThrow()
    expect(readFileSync(path, "utf8")).toBe(before)
  }
  await batch([{ name: "sm", value: 12 }, { name: "md", value: 14 }])
  expect(studio.def.radius).toMatchObject({ sm: 12, md: 14 })
  await expect(batch([{ name: "sm", value: 16 }])).rejects.toThrow("changed on disk")
  await studio.history(false)
  expect(readFileSync(path, "utf8")).toBe(before)
  await studio.history(true)
  expect(studio.def.radius).toMatchObject({ sm: 12, md: 14 })
})

it("previews downstream seed changes, usage and contrast without saving", async () => {
  const studio = project()
  await studio.refresh()
  const path = resolve(studio.root, studio.config.tokens)
  const before = readFileSync(path, "utf8")
  const rev = studio.revision
  const draft = await studio.previewSeed(rev, "ink", "#8912ab")
  expect(draft.roles.map(role => role.name)).toEqual(["accent", "textPrimary"])
  expect(draft.roles.find(role => role.name === "textPrimary")!.uses).toContain("RailPass")
  expect(readFileSync(path, "utf8")).toBe(before)
  expect(studio.revision).toBe(rev)
  await studio.editToken(rev, { action: "update", group: "seeds", name: draft.name, value: draft.hex })
  for (const role of draft.roles) expect(studio.colors[role.name]).toBe(role.after)
  expect(studio.state().tokens.contrast).toEqual(draft.pairs)
  await expect(studio.previewSeed(rev, "ink", "#112233")).rejects.toThrow("changed on disk")
})

it("changes original literal spans in a batch with escaped strings and missing fields", () => {
  const source = `export default { seeds: { ink: "#123456" }, colors: {
    "text.a": { from: "ink", tone: (42 as const), /* preserve */ comment: "A" },
    "text.b": { from: "ink", tone: 55 },
  } }`
  const comment = 'Line 1\n"quoted"'
  const a = { name: "text.a", value: { from: "ink", tone: 57, comment } }
  const b = { name: "text.b", value: { from: "ink", tone: 21, comment: "B" } }
  const result = changeToken("loom.tokens.ts", source, { group: "colors", action: "batch", updates: [b, a] })
  expect(result.after).toContain('(57 as const), /* preserve */ comment: ' + JSON.stringify(comment))
  expect(result.def.colors).toEqual({ "text.a": a.value, "text.b": b.value })
  expect(changeToken("loom.tokens.ts", result.after, { group: "colors", action: "batch", updates: [a,b] }).after).toBe(result.after)
})

it("finds token dependencies in unpreviewed component variants and reports fixture coverage separately", async () => {
  const studio = project()
  const path = resolve(studio.root, "components/RailPass.loom.tsx")
  const source = readFileSync(path, "utf8").replace("  origin: string", "  warning?: boolean\n  origin: string")
    .replace("{ origin, destination", "{ warning = false, origin, destination")
    .replace('background="surface"', 'background={warning ? "warningSurface" : "surface"}')
  writeFileSync(path, source)
  const tokens = resolve(studio.root, "loom.tokens.ts")
  writeFileSync(tokens, readFileSync(tokens, "utf8").replace("  colors: {", '  colors: { warningSurface: { from: "ink", tone: 82, comment: "Warning" },'))
  await studio.refresh()
  const catalog = studio.state().tokens
  expect(catalog.uses["colors.warningSurface"]).toEqual(["RailPass"])
  expect(catalog.previewUses["colors.warningSurface"]).toBeUndefined()
  expect(catalog.previewUses["colors.surface"]).toContain("RailPass")
  expect((await studio.previewSeed(studio.revision, "ink", "#113377")).roles
    .find(role => role.name === "warningSurface")?.uses).toEqual(["RailPass"])
  await expect(studio.editToken(studio.revision, { action: "delete", group: "colors", name: "warningSurface" }))
    .rejects.toThrow("Token is used by RailPass")
})

it("locates a token layer in a parent fixture and prefers the owner's matching variation", async () => {
  const studio = project()
  const update = (file: string, transform: (s: string) => string) => {
    const path = resolve(studio.root, "components", file)
    writeFileSync(path, transform(readFileSync(path, "utf8")))
  }
  update("RailPass.loom.tsx", s => s.replace("  origin: string", "  muted?: boolean\n  origin: string")
    .replace("{ origin, destination", "{ muted = false, origin, destination")
    .replace('color="textMuted">PACIFIC', 'color={muted ? "surfaceRaised" : "textMuted"}>PACIFIC'))
  update("TripScreen.loom.tsx", s => s.replace("<RailPass origin", "<RailPass muted={true} origin"))
  async function location() {
    await studio.refresh()
    const target = studio.state().tokens.previewLocations["colors.surfaceRaised"]!.RailPass!
    const frame = studio.state(target.component, target.index)
    let layer = frame.scene
    for (const child of target.path.split(".").slice(1)) layer = layer.children[Number(child)]!
    expect(layer.owner).toBe("cmp_rail_pass")
    expect(layer.props.color).toBe("surfaceRaised")
    return target
  }
  expect(await location()).toMatchObject({ component: "cmp_trip_screen", index: 0 })
  update("RailPass.compositions.ts", s => s.replace('name: "Cascades", props: {', 'name: "Cascades", props: { muted: true,'))
  expect(await location()).toMatchObject({ component: "cmp_rail_pass", index: 1 })
})

it("duplicates a whole page with independent layout, local self-links and shared state", async () => {
  const studio = project("examples/media-apps")
  const path = resolve(studio.root, "loom.flow.json")
  const flow: Flow = {
    version: 1, entry: "home", requires: { cmp_journal_bar: "1.0.0", cmp_photo_post: "1.1.0" },
    state: { saved: false }, screens: [
      { id: "home", title: "Home", url: "loom://home", components: [
        { id: "self", type: "cmp_journal_bar", content: { title: "Home", destination: "Home" },
          actions: { onOpen: { kind: "deepLink", url: "loom://home" } } },
        { id: "reload", type: "cmp_journal_bar", content: { title: "Home", destination: "Home" },
          actions: { onOpen: { kind: "navigate", screen: "home" } } },
        { id: "next", type: "cmp_journal_bar", content: { title: "Home", destination: "Next" },
          actions: { onOpen: { kind: "navigate", screen: "next" } } },
        { id: "post", type: "cmp_photo_post", fixture: "canal", bindings: { saved: "saved" },
          visibleWhen: "saved", actions: { onSave: { kind: "toggle", key: "saved" }, onLike: { kind: "toggle", key: "saved" } } },
      ] }, { id: "next", title: "Next", components: [] },
    ],
  }
  const before = JSON.stringify(flow)
  writeFileSync(path, before)
  await studio.refresh()
  const player = () => loadFlow(studio.root, studio.components)
  const digest = () => player().view().digest
  const copy = (id: string) => studio.editPage(digest(), id, { kind: "duplicatePage" }, false)
  const { screen } = await copy("home")
  const p = player()
  expect(p.view().entry).toBe("home")
  expect(p.view().pages.map(page => page.id)).toEqual(["home", screen, "next"])
  expect(p.selectScreen(screen)).toMatchObject({ title: "Home copy", url: undefined, visibleIds: ["self", "reload", "next"] })
  for (const id of ["self", "reload"]) expect(p.press(screen + ":" + id + ":onOpen").screen).toBe(screen)
  expect(p.press(screen + ":next:onOpen").screen).toBe("next")
  expect(p.open("loom://home").screen).toBe("home")
  const updated: Flow = JSON.parse(readFileSync(path, "utf8"))
  expect(updated.screens[1]!.components[3]).toEqual(flow.screens[0]!.components[3])
  expect(updated.screens[0]).toEqual(flow.screens[0])
  await studio.editPage(digest(), screen, { kind: "remove", block: "self" }, false)
  expect(player().selectScreen(screen).visibleIds).not.toContain("self")
  expect(player().selectScreen("home").visibleIds).toContain("self")
  await studio.history(false)
  const second = await copy("home")
  expect(player().selectScreen(second.screen).title).toBe("Home copy 2")
  await studio.history(false)
  await studio.history(false)
  expect(readFileSync(path, "utf8")).toBe(before)
  await studio.history(true)
  expect(player().selectScreen(screen).title).toBe("Home copy")
})

it("switches a page block between an inline composition and a fixture and restores overrides on undo", async () => {
  const studio = project("examples/media-apps")
  await studio.refresh()
  const path = resolve(studio.root, "loom.flow.json")
  const read = () => readFileSync(path, "utf8")
  const digest = () => loadFlow(studio.root, studio.components).view().digest
  const switchTo = (sample: number, name: string, revision = studio.revision) => studio.editPage(digest(), "feed",
    { kind: "applyComposition", block: "canal", sample, name }, false, revision)
  const samples = studio.components.find(c => c.ir.id === "cmp_photo_post")!.compositions
  const named = samples.findIndex(c => c.fixture?.file.entries[c.fixture.index]?.id === "canal")
  const inline = samples.findIndex(c => !c.fixture?.file.entries[c.fixture.index]?.id)
  await studio.editPage(digest(), "feed", { kind: "content", block: "canal", content: { title: "Custom title" } }, false)
  const original = read()
  await expect(switchTo(inline, samples[inline]!.name, "stale")).rejects.toThrow("Component changed")
  await expect(switchTo(inline, "renamed")).rejects.toThrow("Composition changed")
  expect(read()).toBe(original)
  await switchTo(inline, samples[inline]!.name)
  const expected: Flow = JSON.parse(original)
  const post = expected.screens.find(s => s.id === "feed")!.components.find(b => b.id === "canal")!
  delete post.fixture
  post.content = samples[inline]!.props
  expect(JSON.parse(read())).toEqual(expected)
  const player = loadFlow(studio.root, studio.components)
  player.selectScreen("feed")
  expect(player.press("feed:canal:onSave").state.savedCanal).toBe(true)
  await switchTo(named, samples[named]!.name)
  delete post.content
  post.fixture = "canal"
  expect(JSON.parse(read())).toEqual(expected)
  await studio.history(false)
  await studio.history(false)
  expect(read()).toBe(original)
})

it("exposes inherited fixture values separately and restores them after clearing editable overrides", async () => {
  const studio = project("examples/media-apps")
  await studio.refresh()
  const frame = () => loadFlow(studio.root, studio.components).selectScreen("feed")
  const edit = (content: Record<string, string | boolean>) => studio.editPage(frame().digest, "feed",
    { kind: "content", block: "canal", content }, false)
  const original = frame().blocks.find(b => b.id === "canal")!
  expect(original.fixture).toBe("canal")
  const inherited = original.values!.title
  await edit({ title: "An alternate caption", saved: true })
  const overridden = frame()
  expect(overridden.blocks.find(b => b.id === "canal")).toMatchObject({
    fixture: "canal", content: { title: "An alternate caption", saved: true }, values: { title: inherited },
    bindings: { saved: "savedCanal" },
  })
  expect(JSON.stringify(overridden.scene)).toContain("An alternate caption")
  await edit({ saved: true })
  const reset = frame()
  expect(JSON.stringify(reset.scene)).toContain(JSON.stringify(inherited))
  expect(JSON.stringify(reset.scene)).not.toContain("An alternate caption")
  expect(reset.blocks.find(b => b.id === "canal")?.content).toEqual({ saved: true })
  await studio.history(false)
  expect(frame().blocks).toEqual(overridden.blocks)
})

it("edits sparse color themes, checks their contrast and regenerates outputs on undo", async () => {
  const studio = project()
  await studio.refresh()
  const file = resolve(studio.root, studio.config.tokens)
  const before = readFileSync(file, "utf8")
  const edit = (action: "create" | "update" | "delete", value?: unknown) =>
    studio.editToken(studio.revision, { group: "themes", name: "dark", action, value })
  await expect(edit("create", { unknown: { from: "ink", tone: 20 } })).rejects.toThrow("Invalid color override")
  await expect(edit("create", { surface: { from: "ink", tone: 16 } })).rejects.toThrow("Theme dark: contrast")
  expect(readFileSync(file, "utf8")).toBe(before)
  await edit("create", { surface: { from: "ink", tone: 12 }, textPrimary: { from: "neutral", tone: 95 } })
  const colors = studio.state().tokens.themeColors.dark!
  expect(colors.surface).not.toBe(studio.colors.surface)
  expect(colors.accent).toBe(studio.colors.accent)
  const generated = resolve(studio.root, studio.config.out.generated)
  const css = () => readFileSync(resolve(generated, "tokens.css"), "utf8")
  expect(css()).toContain(':root[data-loom-theme="dark"] {\n  --loom-color-surface: ' + colors.surface)
  expect(readFileSync(resolve(generated, "theme.ts"), "utf8")).toContain('"dark": { ...theme')
  const readOutput = (target: string) => readFileSync(resolve(studio.root, studio.state().outputs[target]!), "utf8")
  const composeTheme = resolve(studio.root, "dist/studio/compose/LoomColorTheme.kt")
  expect(readFileSync(composeTheme, "utf8")).toContain('"surface" to Color(0xFF' + colors.surface!.slice(1).toUpperCase())
  expect(readOutput("Compose")).toContain('LocalLoomColors.current["surface"] ?: Color(')
  expect(readOutput("Figma")).toContain('themeName === undefined ? theme : themes[themeName]')
  await edit("update", {})
  expect(studio.state().tokens.themeColors.dark).toEqual(studio.colors)
  await edit("delete")
  expect(css()).not.toContain("data-loom-theme")
  expect(existsSync(composeTheme)).toBe(false)
  expect(readOutput("Compose")).not.toContain("LocalLoomColors")
  expect(readOutput("Figma")).not.toContain("themeName")
  for (let step = 0; step < 3; step++) await studio.history(false)
  expect(readFileSync(file, "utf8")).toBe(before)
})

it("keeps annotated theme entries intact when another tone changes", () => {
  const source = 'export default {themes:{dark:{colors:{"text.primary":{from:"ink", /* AA */ tone:90}, accent:{from:"ink",tone:72}}}}}'
  const result = changeToken("loom.tokens.ts", source, { action: "update", group: "themes", name: "dark",
    value: { accent: { tone: 72, from: "ink" }, "text.primary": { from: "ink", tone: 94 } } })
  expect(result.after).toBe(source.replace("tone:90", "tone:94"))
})

it("previews a theme-only seed and uses each theme's effective contrast partners", async () => {
  const studio = project()
  await studio.refresh()
  await studio.editToken(studio.revision, { action: "create", group: "seeds", name: "nightInk", value: "#002255" })
  await studio.editToken(studio.revision, { action: "create", group: "themes", name: "night", value: {
    textPrimary: { from: "nightInk", tone: 94 }, surface: { from: "neutral", tone: 10 },
  } })
  const revision = studio.revision
  const before = studio.state().tokens.themeColors.night!
  const source = readFileSync(resolve(studio.root, studio.config.tokens), "utf8")
  const proposed = await studio.previewSeed(revision, "nightInk", "#661122")
  expect(proposed.roles).toEqual([])
  const night = proposed.themes[0]!
  expect(night.name).toBe("night")
  expect(night.roles.map(r => r.name)).toEqual(["textPrimary"])
  expect(night.roles[0]!.before).toBe(before.textPrimary)
  expect(night.pairs[0]!.ratio).toBe(contrastRatio(night.roles[0]!.after, before.surface!))
  const ink = await studio.previewSeed(revision, "ink", "#123322")
  expect(ink.roles.map(r => r.name)).toContain("textPrimary")
  expect(ink.themes[0]!.roles.map(r => r.name)).toEqual(["accent"])
  expect(studio.revision).toBe(revision)
  expect(readFileSync(resolve(studio.root, studio.config.tokens), "utf8")).toBe(source)
  await studio.editToken(revision, { action: "update", group: "seeds", name: "nightInk", value: "#661122" })
  expect(studio.state().tokens.themeColors.night!.textPrimary).toBe(night.roles[0]!.after)
})
