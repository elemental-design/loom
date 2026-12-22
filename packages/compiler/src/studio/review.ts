import { basename } from "node:path"
import type { IRNode } from "../ir/types.js"
import { libraryCatalog, checkCatalogs } from "./catalog.js"
import { FlowPlayer, type Flow } from "./flow.js"
import type { Scene } from "./model.js"
import type { StudioSession } from "./session.js"
import { contrastOn } from "../tokens/contrast.js"
import { withColorTheme } from "../tokens/define.js"
import { emitDesign } from "../tokens/emit-design.js"
import { asObject, compare, Documents, fields, hash, invalid, json, string, type ObjectMap } from "../tokens/paths.js"
import { experiments, selectLibrary, verifyDef } from "../tokens/project.js"

interface Goal { toggle?: string; screen?: string; label?: string; labels?: [string, string] }
interface ExpectedBlock {
  id: string
  type: string
  fixture?: string
  matches?: { component: string; fixture: string; fields: string[] }
  visibleWhen?: string
  actions?: Record<string, Goal>
}
interface Brief {
  version: 1
  goal: string
  entry: string
  initial: Record<string, boolean>
  screens: Record<string, ExpectedBlock[]>
  background?: string
  review?: ObjectMap
}

export interface ReviewOptions {
  brief?: string
  flow?: string
  primary?: string
  expect?: string
  all?: boolean
}

function requireThat(condition: unknown, detail: string, where = "brief"): asserts condition {
  if (!condition) invalid(detail, where, "LOOM026")
}

function parseBrief(data: ObjectMap): Brief {
  fields(data, ["version", "goal", "entry", "initial", "screens", "background", "review"], "brief")
  requireThat(data.version === 1, "Expected brief version 1")
  string(data.goal, "goal")
  if (data.background !== undefined) string(data.background, "background")
  if (data.review !== undefined) asObject(data.review, "review")
  const initial = asObject(data.initial, "initial")
  for (const [k,v] of Object.entries(initial)) requireThat(typeof v === "boolean", "Expected a boolean", k)
  const screens = asObject(data.screens, "screens")
  requireThat(Object.hasOwn(screens, string(data.entry, "entry")), "Missing entry screen")
  for (const [screen, expected] of Object.entries(screens)) {
    requireThat(Array.isArray(expected), "Expected a list of blocks", screen)
    const ids = new Set<string>()
    for (const block of expected) {
      const row = asObject(block, screen)
      fields(row, ["id", "type", "fixture", "visibleWhen", "actions", "matches"], screen)
      const id = string(row.id, screen)
      requireThat(!ids.has(id), "Duplicate block " + id, screen)
      ids.add(id)
      string(row.type, id)
      if (row.fixture !== undefined) string(row.fixture, id)
      if (row.visibleWhen !== undefined) requireThat(Object.hasOwn(initial, string(row.visibleWhen, id)), "Unknown visibility key", id)
      if (row.matches !== undefined) {
        const match = asObject(row.matches, id)
        fields(match, ["component", "fixture", "fields"], id)
        string(match.component, id)
        string(match.fixture, id)
        requireThat(Array.isArray(match.fields) && match.fields.length && match.fields.every(k => typeof k === "string"), "Select fixture fields", id)
      }
      for (const [event, value] of Object.entries(asObject(row.actions ?? {}, id))) {
        const target = asObject(value, event)
        fields(target, ["toggle", "screen", "labels", "label"], event)
        requireThat((target.toggle !== undefined) !== (target.screen !== undefined), "Choose a toggle or destination", event)
        if (target.screen !== undefined) requireThat(Object.hasOwn(screens, string(target.screen, event)), "Unknown destination", event)
        if (target.toggle !== undefined) requireThat(Object.hasOwn(initial, string(target.toggle, event)), "Unknown toggle key", event)
        if (target.label !== undefined) string(target.label, event)
        if (target.labels !== undefined) requireThat(target.toggle && !target.label &&
          Array.isArray(target.labels) && target.labels.length === 2 &&
          target.labels.every(l => typeof l === "string" && l.trim()), "Use two toggle labels", event)
      }
    }
  }
  return data as unknown as Brief
}

function prepare(session: StudioSession, options: ReviewOptions) {
  requireThat(experiments(session.config).designReview, "Enable experiments.designReview or LOOM_DESIGN_REVIEW=1")
  const setting = session.config.experiments?.designReview
  const defaults = typeof setting === "object" ? setting : {}
  const docs = new Documents(session.root)
  const briefPath = options.brief ?? defaults.brief
  const source = briefPath ? docs.read(briefPath) : undefined
  const brief = source ? parseBrief(source.data) : undefined
  const pkg = docs.read("package.json").data
  const selected = new Set<string>()
  const fixtures = new Map<string, Map<string, ObjectMap>>()
  function fixture(component: string, id: string) {
    const example = session.components.find(c => c.ir.id === component)?.fixtures
      .flatMap(file => file.entries).find(e => e.id === id)
    requireThat(example, "Unknown fixture " + component + "/" + id)
    const set = fixtures.get(component) ?? new Map<string, ObjectMap>()
    set.set(id, example.params ?? {})
    fixtures.set(component, set)
    selected.add(component)
    return example.params ?? {}
  }
  if (brief) for (const blocks of Object.values(brief.screens)) for (const block of blocks) {
    selected.add(block.type)
    if (block.fixture) fixture(block.type, block.fixture)
    if (block.matches) fixture(block.matches.component, block.matches.fixture)
  } else for (const c of session.components) selected.add(c.ir.id)
  for (const id of selected) {
    const c = session.components.find(c => c.ir.id === id)
    requireThat(c, "Missing component " + id)
    function include(node: IRNode) {
      if (node.kind === "component") selected.add(node.ref)
      else node.children.forEach(include)
    }
    include(c.ir.root)
  }
  const components = session.components.filter(c => selected.has(c.ir.id))
  const catalog = libraryCatalog({ name: string(pkg.name, "package.name"), version: string(pkg.version, "package.version") }, components)
  const primary = options.primary ?? defaults.primary ?? session.active?.lib.options.primary
  const def = session.def
  const guides = []
  const palettes = []
  const targets = session.active
    ? (options.all ? session.active.lib.combinations() : [session.active.graph.context]).map(input => {
        const chosen = selectLibrary(session.active!.lib, input)
        return { theme: Object.entries(input).map(([k,v]) => k + "=" + v).join(", ") || "base", def: chosen.def }
      })
    : [{ theme: "base", def }, ...Object.keys(def.themes ?? {}).sort(compare).map(theme => ({ theme, def: withColorTheme(def, theme) }))]
  for (const { theme, def } of targets) {
    const guide = emitDesign(basename(session.root), def, primary)
    guides.push({ theme, sha256: hash(guide) })
    palettes.push({ theme, colors: verifyDef(def).colors })
  }
  const context = {
    version: 1, flowVersion: 1, edit: options.flow ?? defaults.flow ?? "loom.flow.json",
    catalog, fixtures: Object.fromEntries([...fixtures].map(([key, set]) => [key, Object.fromEntries(set)])),
    fixtureIds: Object.fromEntries(components.map(c => [c.ir.id, c.fixtures.flatMap(f => f.entries.flatMap(e => e.id ? [e.id] : []))])),
    vocabulary: Object.fromEntries(["colors", "typography", "spacing", "radius"].map(name =>
      [name, Object.keys(def[name as "colors" | "typography" | "spacing" | "radius"]).sort(compare)])),
    primary, guides, brief, actions: ["navigate", "toggle", "deepLink"],
    library: session.active && { digest: session.active.lib.digest, context: session.active.graph.context },
    limits: { states: 512, transitions: 4096 },
  }
  // Pin independently specified intent, catalog hashes and presentation inputs.
  // Leave the candidate flow outside this digest so agents can iterate on it.
  const baseline = hash(json([context, source && hash(source.text), "loom-review-v1"]))
  if (options.expect !== undefined) requireThat(options.expect === baseline, "Review baseline changed")
  return { context: { ...context, baseline }, fixture, palettes, components, docs }
}

export function reviewContext(session: StudioSession, options: ReviewOptions = {}) {
  return prepare(session, options).context
}

interface Pair {
  owner: string
  node: string
  kind: "Text" | "Icon"
  foreground: string
  background?: string
  surfaces: string[]
  minimum: number
  reason?: string
}

// This checks scene semantics. Overlapping siblings and unknown backgrounds
// need a rendered review and must never be reported as a passing measurement.
function collectPairs(scene: Scene, pairs: Map<string, Pair>, parent: string[], uncertain?: string) {
  const bg = scene.props.background
  const surfaces = typeof bg === "string" && bg !== "transparent" ? [bg, ...parent] : parent
  const reason = scene.props.disabled ? "Disabled control" : scene.type === "ZStack" ? "Overlapping layers" : uncertain
  if (scene.type === "Text" || scene.type === "Icon") {
    const pair = { owner: scene.owner, node: scene.node, kind: scene.type, foreground: String(scene.props.color ?? "textPrimary"),
      background: surfaces[0], surfaces, minimum: scene.type === "Text" ? 4.5 : 3, reason } as const
    pairs.set(json(pair), pair)
  }
  for (const child of scene.children) collectPairs(child, pairs, surfaces, reason)
}

function explore(flow: Flow, brief: Brief, components: StudioSession["components"], pairs?: Map<string, Pair>) {
  interface Expected { screen: string; state: Record<string, boolean>; steps: string[] }
  const queue: Expected[] = [{ screen: brief.entry, state: brief.initial, steps: [] }]
  const seen = new Set<string>()
  const screens = new Set<string>()
  const reached = new Set<string>()
  let transitions = 0

  function replay(steps: string[]) {
    const player = new FlowPlayer(flow, components)
    let view = player.view()
    for (const event of steps) view = player.press(event)
    return view
  }
  function check({ screen, state, steps }: Expected) {
    const view = replay(steps)
    const where = steps.join(" → ") || "start"
    requireThat(view.screen === screen, "Unexpected screen after " + where + ". Expected " + screen, "playback")
    requireThat(json(view.state) === json(state), "Unexpected state after " + where + ". Expected " + JSON.stringify(state), "playback")
    const blocks = brief.screens[screen]!.filter(b => !b.visibleWhen || state[b.visibleWhen])
    requireThat(json(view.visibleIds) === json(blocks.map(b => b.id)), "Unexpected visible blocks after " + where, "playback")
    const actual = new Map<string, unknown>()
    function readActions(scene: Scene) {
      if (scene.action) {
        requireThat(!actual.has(scene.action), "Duplicate active action " + scene.action, "playback")
        actual.set(scene.action, scene.props.label)
      }
      scene.children.forEach(readActions)
    }
    readActions(view.scene)
    const next: Expected[] = []
    const expected: string[] = []
    for (const block of blocks) {
      reached.add(screen + ":" + block.id)
      for (const [event, rule] of Object.entries(block.actions ?? {})) {
        const id = [screen, block.id, event].join(":")
        expected.push(id)
        const label = rule.labels && rule.toggle ? rule.labels[Number(state[rule.toggle])] : rule.label
        if (label !== undefined) requireThat(actual.get(id) === label, "Expected " + label + " on " + id + " after " + where, "playback")
        next.push({ screen: rule.screen ?? screen, state: rule.toggle ? { ...state, [rule.toggle]: !state[rule.toggle] } : state,
          steps: [...steps, id] })
      }
    }
    requireThat(json([...actual.keys()].sort(compare)) === json(expected.sort(compare)), "Unexpected active controls after " + where, "playback")
    if (pairs) collectPairs(view.scene, pairs, brief.background ? [brief.background] : [])
    return next
  }

  for (let cursor = 0; cursor < queue.length; cursor++) {
    const current = queue[cursor]!
    const key = json([current.screen, current.state])
    if (seen.has(key)) continue
    seen.add(key)
    screens.add(current.screen)
    requireThat(seen.size <= 512, "Review exceeds 512 states", "playback")
    for (const candidate of check(current)) {
      requireThat(++transitions <= 4096, "Review exceeds 4096 transitions", "playback")
      // Even if this state was reached elsewhere, this edge can be incorrectly wired.
      check(candidate)
      queue.push(candidate)
    }
  }
  for (const [name, blocks] of Object.entries(brief.screens)) {
    requireThat(screens.has(name), "Unreachable screen " + name)
    for (const block of blocks) requireThat(reached.has(name + ":" + block.id), "Unreachable block " + block.id, name)
  }
  return { states: seen.size, transitions }
}

export function verifyReview(session: StudioSession, options: ReviewOptions = {}) {
  const { context, fixture, components, docs, palettes } = prepare(session, options)
  const { brief, baseline } = context
  requireThat(brief, "Choose an independent --brief JSON file")
  const file = docs.read(context.edit)
  const flow = file.data as unknown as Flow
  const app = new FlowPlayer(flow, components)
  const bundle = app.bundle()
  checkCatalogs(bundle, components, [context.catalog])
  requireThat(json(flow.screens.map(s => s.id).sort(compare)) === json(Object.keys(brief.screens).sort(compare)), "Screen inventory changed")
  for (const screen of bundle.screens) {
    const blocks = brief.screens[screen.id]!
    const original = flow.screens.find(s => s.id === screen.id)!
    requireThat(json(screen.components.map(b => [b.id, b.type])) === json(blocks.map(b => [b.id, b.type])), "Unexpected blocks", screen.id)
    blocks.forEach((b, i) => {
      const content = screen.components[i]!.content ?? {}
      if (b.fixture) {
        requireThat(original.components[i]!.fixture === b.fixture, "Expected fixture " + b.fixture, b.id)
        for (const [k, v] of Object.entries(fixture(b.type, b.fixture)))
          requireThat(json(content[k]) === json(v), "Fixture field changed " + k, b.id)
      }
      if (b.matches) {
        const reference = fixture(b.matches.component, b.matches.fixture)
        for (const key of b.matches.fields)
          requireThat(Object.hasOwn(reference, key) && json(reference[key]) === json(content[key]), "Mismatch for fixture field " + key, b.id)
      }
    })
  }
  const pairs = new Map<string, Pair>()
  const source = explore(flow, brief, components, pairs)
  const bundled = explore(bundle, brief, components)
  requireThat(json(source) === json(bundled), "Source and bundled playback disagree")
  const contrast = palettes.flatMap(({ theme, colors }) => [...pairs.values()].map(pair => {
    const fg = colors[pair.foreground], bg = pair.background && colors[pair.background]
    if (pair.reason || !fg || !bg)
      return { theme, ...pair, reason: pair.reason ?? "Unresolved foreground or background", passed: null }
    const ratio = contrastOn(fg, pair.surfaces.map(role => colors[role]))
    if (ratio === undefined)
      return { theme, ...pair, reason: "Translucent background has no known opaque surface", passed: null }
    return { theme, ...pair, ratio: Number(ratio.toFixed(2)), passed: ratio >= pair.minimum }
  }))
  const failed = contrast.filter(c => c.passed === false).length
  const unknown = contrast.filter(c => c.passed === null).length
  return { version: 1, baseline, flow: hash(file.text), bundle: hash(json(bundle)), playback: { source, bundle: bundled },
    contrast, failed, unknown, status: failed || unknown ? "review" : "passed", review: brief.review }
}
