import { createHash } from "node:crypto"
import { existsSync, readFileSync, realpathSync } from "node:fs"
import { join } from "node:path"
import type { IRNode } from "../ir/types.js"
import type { Value } from "../ir/eval.js"
import { validateArgument } from "./fixtures.js"
import { renderScene, type Component, type Scene } from "./model.js"

export type FlowAction = { kind: "navigate"; screen: string } | { kind: "toggle"; key: string } | { kind: "deepLink"; url: string }
interface Block {
  id: string
  type: string
  fixture?: string
  content?: Record<string, Value>
  bindings?: Record<string, string>
  visibleWhen?: string
  actions?: Record<string, FlowAction>
}
interface Screen { id: string; title: string; url?: string; components: Block[] }
export interface Flow {
  version: 1
  entry: string
  requires: Record<string, string>
  state: Record<string, boolean>
  screens: Screen[]
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}
function identifier(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z][A-Za-z0-9_.-]*$/.test(value)
}
function fields(value: unknown, allowed: string[]) {
  if (!record(value) || Object.keys(value).some(key => !allowed.includes(key)))
    throw new Error("Unexpected flow field. Expected " + allowed.join(", "))
}
function fail(message: string): never { throw new Error(message) }

function flowSource(root: string) {
  const path = join(root, "loom.flow.json")
  if (realpathSync(path) !== path) throw new Error("Flow file must be inside the project")
  const before = readFileSync(path, "utf8")
  return { path, before, digest: createHash("sha256").update(before).digest("hex") }
}

export function loadFlow(root: string, components: Component[]) {
  const { before, digest } = flowSource(root)
  return new FlowPlayer(JSON.parse(before), components, digest)
}

export type PageEdit =
  | { kind: "create" | "settings"; title: string; url?: string; start?: boolean }
  | { kind: "rename"; title: string }
  | { kind: "duplicatePage" }
  | { kind: "insert"; type: string; sample: number; before?: string; destination?: string; destinations?: Record<string, string>; content?: Record<string, Value> }
  | { kind: "applyComposition"; block: string; sample: number; name: string }
  | { kind: "content"; block: string; content: Record<string, Value> }
  | { kind: "moveToPage"; block: string; destination: string }
  | { kind: "duplicate"; block: string; destination?: string }
  | { kind: "createState" | "setState"; key: string; value: boolean }
  | { kind: "renameState"; key: string; name: string }
  | { kind: "removeState"; key: string }
  | { kind: "bind"; block: string; prop: string; key: string | null }
  | { kind: "visibility"; block: string; key: string | null }
  | { kind: "reorder"; order: string[] }
  | { kind: "remove"; block: string }

function compositionContent(component: Component, index: number): Pick<Block, "fixture" | "content"> {
  const sample = component.compositions[index] ?? fail("Unknown composition")
  const reference = sample.fixture
  const id = reference?.file.path.endsWith(".compositions.json") && reference.file.entries[reference.index]?.id
  if (id) return { fixture: id }
  return { content: Object.fromEntries(Object.entries(sample.props).filter(([key]) =>
    component.ir.params.some(p => p.name === key && p.type !== "action" && p.type !== "child"))) }
}

function uniqueId(name: string, taken: string[]) {
  const base = name.replace(/[^A-Za-z0-9_.-]/g, "").replace(/^[^A-Za-z]+/, "") || "page"
  let id = base
  for (let n = 2; taken.includes(id); n++) id = base + n
  return id
}

export function preparePage(root: string, library: Component[], digest: string, screen: string, edit: PageEdit) {
  const path = join(root, "loom.flow.json")
  const source = existsSync(path) ? flowSource(root) : { path, before: null, digest: "" }
  if (source.digest !== digest) fail("Page changed on disk. Reload the page before editing.")
  if (!source.before && edit.kind !== "create") fail("Create a page first")
  const flow: Flow = source.before === null
    ? { version: 1, entry: "", screens: [], state: {}, requires: {} }
    : JSON.parse(source.before)
  if (edit.kind === "create") {
    screen = uniqueId(edit.title.trim(), flow.screens.map(s => s.id))
    flow.screens.push({ id: screen, title: edit.title.trim(), components: [] })
    if (!flow.entry) flow.entry = screen
  }
  if (edit.kind === "duplicatePage") {
    const index = flow.screens.findIndex(s => s.id === screen)
    const original = flow.screens[index] ?? fail("Unknown page")
    const base = original.title + " copy"
    const titles = new Set(flow.screens.map(s => s.title))
    let title = base
    for (let n = 2; titles.has(title); n++) title = base + " " + n
    screen = uniqueId(title, flow.screens.map(s => s.id))
    const components = structuredClone(original.components)
    for (const block of components) {
      for (const [event, action] of Object.entries(block.actions ?? {})) {
        if ((action.kind === "navigate" && action.screen === original.id) ||
          (action.kind === "deepLink" && action.url === original.url)) {
          block.actions![event] = { kind: "navigate", screen }
        }
      }
    }
    flow.screens.splice(index + 1, 0, { id: screen, title, components })
  }
  const page = flow.screens.find(s => s.id === screen) ?? fail("Unknown page")
  if (edit.kind === "create" || edit.kind === "settings") {
    page.title = edit.title.trim()
    const url = edit.url?.trim() || undefined
    if (page.url && page.url !== url) {
      for (const other of flow.screens) {
        for (const block of other.components) {
          for (const [event, action] of Object.entries(block.actions ?? {})) {
            if (action.kind === "deepLink" && action.url === page.url) {
              block.actions![event] = url ? { kind: "deepLink", url } : { kind: "navigate", screen: page.id }
            }
          }
        }
      }
    }
    if (url) page.url = url
    else delete page.url
    if (edit.start) flow.entry = page.id
  }
  if (edit.kind === "rename") page.title = edit.title.trim()
  if (edit.kind === "applyComposition") {
    const block = page.components.find(b => b.id === edit.block) ?? fail("Unknown block")
    const component = library.find(c => c.ir.id === block.type) ?? fail("Unknown component")
    if (component.compositions[edit.sample]?.name !== edit.name) fail("Composition changed since selection")
    const next = compositionContent(component, edit.sample)
    delete block.fixture
    delete block.content
    Object.assign(block, next)
  }
  if (edit.kind === "content") {
    const block = page.components.find(b => b.id === edit.block) ?? fail("Unknown block")
    block.content = edit.content
  }
  if (edit.kind === "createState" || edit.kind === "setState") {
    if (!identifier(edit.key)) fail("Use a state name beginning with a letter")
    if (Object.hasOwn(flow.state, edit.key) !== (edit.kind === "setState"))
      fail(edit.kind === "createState" ? "State name already exists" : "Unknown state key")
    flow.state[edit.key] = edit.value
  }
  if (edit.kind === "renameState") {
    if (!Object.hasOwn(flow.state, edit.key)) fail("Unknown state key")
    if (!identifier(edit.name)) fail("Use a state name beginning with a letter")
    if (Object.hasOwn(flow.state, edit.name)) fail("State name already exists")
    flow.state[edit.name] = flow.state[edit.key]!
    delete flow.state[edit.key]
    for (const screen of flow.screens) {
      for (const block of screen.components) {
        if (block.visibleWhen === edit.key) block.visibleWhen = edit.name
        for (const [prop, key] of Object.entries(block.bindings ?? {})) {
          if (key === edit.key) block.bindings![prop] = edit.name
        }
        for (const action of Object.values(block.actions ?? {})) {
          if (action.kind === "toggle" && action.key === edit.key) action.key = edit.name
        }
      }
    }
  }
  if (edit.kind === "removeState") {
    if (!Object.hasOwn(flow.state, edit.key)) fail("Unknown state key")
    for (const screen of flow.screens) {
      for (const block of screen.components) {
        if (block.visibleWhen === edit.key || Object.values(block.bindings ?? {}).includes(edit.key) ||
          Object.values(block.actions ?? {}).some(a => a.kind === "toggle" && a.key === edit.key))
          fail("State is used by " + screen.title + " / " + block.id)
      }
    }
    delete flow.state[edit.key]
  }
  if (edit.kind === "bind" || edit.kind === "visibility") {
    const block = page.components.find(b => b.id === edit.block) ?? fail("Unknown block")
    if (edit.kind === "visibility") {
      if (edit.key === null) delete block.visibleWhen
      else block.visibleWhen = edit.key
    } else {
      const component = library.find(c => c.ir.id === block.type)
      if (!component?.ir.params.some(p => p.name === edit.prop && p.type === "boolean")) fail("Expected a boolean input")
      const bindings = { ...block.bindings }
      if (edit.key === null) delete bindings[edit.prop]
      else bindings[edit.prop] = edit.key
      if (Object.keys(bindings).length) block.bindings = bindings
      else delete block.bindings
    }
  }
  if (edit.kind === "duplicate" || edit.kind === "moveToPage") {
    const index = page.components.findIndex(block => block.id === edit.block)
    const block = page.components[index] ?? fail("Unknown block")
    const target = edit.destination === undefined ? page :
      flow.screens.find(s => s.id === edit.destination) ?? fail("Unknown destination page")
    if (edit.kind === "moveToPage") {
      if (target === page) fail("Choose another page")
      page.components.splice(index, 1)
      screen = target.id
    }
    const id = uniqueId(block.id, target.components.map(b => b.id))
    target.components.splice(target === page ? index + 1 : target.components.length, 0, { ...block, id })
  }
  if (edit.kind === "reorder") {
    const byId = new Map(page.components.map(block => [block.id, block]))
    if (!Array.isArray(edit.order) || edit.order.length !== byId.size || new Set(edit.order).size !== byId.size)
      fail("Expected every page block exactly once")
    page.components = edit.order.map(id => byId.get(id) ?? fail("Unknown block"))
  }
  if (edit.kind === "remove") {
    const index = page.components.findIndex(b => b.id === edit.block)
    if (index < 0) fail("Unknown block")
    page.components.splice(index, 1)
  }
  let inserted: Block | undefined
  if (edit.kind === "insert") {
    const component = library.find(c => c.ir.id === edit.type) ?? fail("Unknown component")
    inserted = { id: uniqueId(component.ir.name, page.components.map(b => b.id)), type: edit.type,
      ...compositionContent(component, edit.sample) }
    if (edit.content && Object.keys(edit.content).length) inserted.content = { ...inserted.content, ...edit.content }
    const destinations = new Map(Object.entries(edit.destinations ?? {}))
    for (const event of destinations.keys()) {
      if (!component.ir.params.some(p => p.name === event && p.type === "action")) fail("Unknown callback: " + event)
    }
    for (const p of component.ir.params) {
      if (p.type !== "action") continue
      const target = destinations.get(p.name) ?? (p.required ? edit.destination : undefined)
      if (target) {
        inserted.actions ??= {}
        inserted.actions[p.name] = { kind: "navigate", screen: target }
      } else if (p.required) fail("Choose a destination for " + p.name)
    }
    const index = edit.before === undefined ? page.components.length : page.components.findIndex(b => b.id === edit.before)
    if (index < 0) fail("Insertion point no longer exists")
    page.components.splice(index, 0, inserted)
    flow.requires[edit.type] ??= component.ir.version
  }
  const frame = new FlowPlayer(flow, library).selectScreen(screen)
  const candidate = inserted && frame.scene.children[frame.visibleIds.indexOf(inserted.id)]
  return { screen, candidate, change: { path, before: source.before, after: JSON.stringify(flow, null, 2) + "\n" } }
}

export type BlockEdit = { kind: "move"; offset: number } | { kind: "wire"; event: string; action: FlowAction | null }

export function editFlowBlock(root: string, library: Component[], digest: string, screen: string,
    id: string, edit: BlockEdit) {
  const source = flowSource(root)
  if (source.digest !== digest) fail("Page changed on disk. Reload the page before editing.")
  const flow: Flow = JSON.parse(source.before)
  const blocks = flow.screens.find(s => s.id === screen)?.components ?? fail("Unknown screen")
  const index = blocks.findIndex(block => block.id === id)
  const block = blocks[index] ?? fail("Unknown block")
  if (edit.kind === "move") {
    if (Math.abs(edit.offset) !== 1 || !blocks[index + edit.offset]) fail("Invalid block move")
    blocks.splice(index, 1)
    blocks.splice(index + edit.offset, 0, block)
  } else {
    const component = library.find(c => c.ir.id === block.type)
    if (!component?.ir.params.some(p => p.type === "action" && p.name === edit.event)) fail("Unknown callback")
    const actions = { ...block.actions }
    if (edit.action === null) delete actions[edit.event]
    else actions[edit.event] = edit.action
    if (Object.keys(actions).length) block.actions = actions
    else delete block.actions
  }
  new FlowPlayer(flow, library)
  return { path: source.path, before: source.before, after: JSON.stringify(flow, null, 2) + "\n" }
}

export class FlowPlayer {
  private previous: Screen[] = []
  private upcoming: Screen[] = []
  private screen: Screen
  private state: Record<string, boolean>
  private readonly components: Map<string, Component>
  private readonly fixtures = new Map<Block, Record<string, Value>>()
  private readonly defaults = new Map<Block, Record<string, Value>>()
  private actions = new Map<string, FlowAction>()
  readonly connections: { screen: string; block: string; event: string; kind: string; target: string }[] = []

  constructor(private readonly flow: Flow, private readonly library: Component[], private readonly digest = "") {
    fields(flow, ["version", "entry", "requires", "state", "screens"])
    if (flow.version !== 1 || !Array.isArray(flow.screens) || !flow.screens.length ||
        !record(flow.requires) || !record(flow.state)) fail("Expected a version 1 Loom flow")
    this.components = new Map(library.map(c => [c.ir.id, c]))
    for (const [type, version] of Object.entries(flow.requires)) {
      if (typeof version !== "string" || this.components.get(type)?.ir.version !== version)
        fail("Unavailable component version: " + type + "@" + version)
    }
    for (const [key, value] of Object.entries(flow.state))
      if (!identifier(key) || typeof value !== "boolean") fail("Expected boolean state: " + key)
    this.state = { ...flow.state }
    const routes = new Set<string>(), urls = new Set<string>()
    for (const screen of flow.screens) {
      fields(screen, ["id", "title", "url", "components"])
      if (!identifier(screen.id) || routes.has(screen.id) || typeof screen.title !== "string" ||
          !screen.title.trim() || !Array.isArray(screen.components)) fail("Invalid or duplicate flow screen")
      routes.add(screen.id)
      if (screen.url !== undefined) {
        if (typeof screen.url !== "string" || !URL.canParse(screen.url) || urls.has(screen.url))
          fail("Expected a unique absolute deep link")
        urls.add(screen.url)
      }
    }
    this.screen = flow.screens.find(s => s.id === flow.entry) ?? fail("Unknown entry screen")
    for (const screen of flow.screens) {
      const ids = new Set<string>()
      for (const block of screen.components) {
        fields(block, ["id", "type", "fixture", "content", "actions", "bindings", "visibleWhen"])
        if (!identifier(block.id) || ids.has(block.id)) fail("Invalid or duplicate block ID in " + screen.id)
        ids.add(block.id)
        const component = this.components.get(block.type)
        if (!component || !Object.hasOwn(flow.requires, block.type)) fail("Missing component pin: " + block.type)
        const props: Record<string, Value> = Object.create(null)
        if (block.fixture !== undefined) {
          const fixture = component.compositions.find(c => c.fixture?.file.path.endsWith(".compositions.json") && c.fixture.file.entries[c.fixture.index]?.id === block.fixture)
          if (typeof block.fixture !== "string" || !fixture) fail("Unknown fixture: " + block.fixture)
          this.fixtures.set(block, fixture.props)
          Object.assign(props, fixture.props)
        }
        if (block.visibleWhen !== undefined) this.stateKey(block.visibleWhen)
        for (const part of [block.content, block.bindings, block.actions])
          if (part !== undefined && !record(part)) fail("Expected an object in " + block.id)
        for (const [key, value] of Object.entries(block.content ?? {})) {
          const p = component.ir.params.find(p => p.name === key) ?? fail("Unknown content: " + key)
          validateArgument(p, value)
          props[key] = value
        }
        for (const [key, value] of Object.entries(block.bindings ?? {})) {
          if (!component.ir.params.some(p => p.name === key && p.type === "boolean")) fail("Expected boolean prop: " + key)
          this.stateKey(value)
        }
        for (const [event, action] of Object.entries(block.actions ?? {})) {
          if (!component.ir.params.some(p => p.type === "action" && p.name === event)) fail("Unknown callback: " + event)
          if (!record(action)) fail("Expected a typed action")
          switch (action.kind) {
            case "navigate":
              fields(action, ["kind", "screen"])
              if (!routes.has(action.screen)) fail("Unknown destination: " + action.screen)
              break
            case "deepLink":
              fields(action, ["kind", "url"])
              if (!urls.has(action.url)) fail("Unregistered deep link: " + action.url)
              break
            case "toggle":
              fields(action, ["kind", "key"])
              this.stateKey(action.key)
              break
            default: fail("Unknown flow action")
          }
          this.connections.push({ screen: screen.id, block: block.id, event, kind: action.kind,
            target: action.kind === "navigate" ? action.screen : action.kind === "deepLink" ? action.url : action.key })
        }
        for (const p of component.ir.params) {
          if (p.required && p.default === undefined && !Object.hasOwn(props, p.name) &&
              !Object.hasOwn(block.bindings ?? {}, p.name) && !Object.hasOwn(block.actions ?? {}, p.name))
            fail("Missing required " + block.id + "." + p.name)
        }
        this.defaults.set(block, props)
      }
    }
  }

  bundle(): Flow {
    const requires = { ...this.flow.requires }
    const visited = new Set<string>()
    const include = (type: string) => {
      if (visited.has(type)) return
      visited.add(type)
      const component = this.components.get(type) ?? fail("Missing dependency: " + type)
      requires[type] = component.ir.version
      const visit = (node: IRNode) => {
        if (node.kind === "component") include(node.ref)
        else node.children.forEach(visit)
      }
      visit(component.ir.root)
    }
    Object.keys(requires).forEach(include)
    return {
      ...this.flow,
      requires,
      screens: this.flow.screens.map(screen => ({
        ...screen,
        components: screen.components.map(block => {
          const { fixture, ...instance } = block
          return { ...instance, content: { ...this.defaults.get(block) } }
        }),
      })),
    }
  }

  private stateKey(key: string) {
    if (typeof key !== "string" || !Object.hasOwn(this.state, key)) fail("Unknown state key: " + key)
  }

  hasScreen(id: string) { return this.flow.screens.some(screen => screen.id === id) }

  selectScreen(id: string) {
    this.screen = this.flow.screens.find(screen => screen.id === id) ?? fail("Unknown screen: " + id)
    this.previous = []
    this.upcoming = []
    return this.view()
  }

  private navigate(target: Screen) {
    if (target !== this.screen) {
      this.previous.push(this.screen)
      this.upcoming = []
      this.screen = target
    }
    return this.view()
  }

  travel(direction: "back" | "forward") {
    const back = direction === "back"
    const target = (back ? this.previous : this.upcoming).pop()
    if (target) {
      const other = back ? this.upcoming : this.previous
      other.push(this.screen)
      this.screen = target
    }
    return this.view()
  }

  open(url: string) {
    return this.navigate(this.flow.screens.find(s => s.url === url) ?? fail("Unregistered deep link: " + url))
  }

  press(id: string) {
    const action = this.actions.get(id) ?? fail("Action is unavailable on this screen")
    if (action.kind === "toggle") this.state[action.key] = !this.state[action.key]
    if (action.kind === "navigate") return this.navigate(this.flow.screens.find(s => s.id === action.screen)!)
    if (action.kind === "deepLink") return this.open(action.url)
    return this.view()
  }

  view() {
    this.actions.clear()
    const children: Scene[] = []
    const visibleIds: string[] = []
    for (const block of this.screen.components) {
      if (block.visibleWhen && !this.state[block.visibleWhen]) continue
      const props = { ...this.defaults.get(block) }
      for (const [key, state] of Object.entries(block.bindings ?? {})) props[key] = this.state[state]!
      const scene = renderScene(this.library, this.components.get(block.type)!, props)
      const bind = (node: Scene, disabled: boolean) => {
        disabled ||= node.props.disabled === true
        if (node.action) {
          const callback = node.action
          delete node.action
          const action = Object.hasOwn(block.actions ?? {}, callback) ? block.actions![callback] : undefined
          if (!disabled && action) {
            node.action = this.screen.id + ":" + block.id + ":" + callback
            this.actions.set(node.action, action)
          }
        }
        node.children.forEach(child => bind(child, disabled))
      }
      bind(scene, false)
      children.push(scene)
      visibleIds.push(block.id)
    }
    const scene: Scene = { type: "VStack", owner: this.screen.id, node: "page", props: { width: "fill" }, children }
    const pages = this.flow.screens.map(({ id, title, url }) => ({ id, title, url }))
    const blocks = this.screen.components.map(block => ({
      id: block.id, type: block.type, fixture: block.fixture, content: block.content, bindings: block.bindings, visibleWhen: block.visibleWhen,
      values: this.fixtures.get(block), ports: this.components.get(block.type)!.ir.params.filter(p => p.type === "action")
        .map(({ name, required }) => ({ name, required })),
    }))
    return { canGoBack: this.previous.length > 0, canGoForward: this.upcoming.length > 0, entry: this.flow.entry, visibleIds, digest: this.digest, pages, blocks, screen: this.screen.id, title: this.screen.title, url: this.screen.url, state: { ...this.state }, scene, connections: this.connections }
  }
}
