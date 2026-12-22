import { afterEach, describe, expect, it } from "vitest"
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { commitChanges } from "../studio/edits.js"
import { exchange } from "./exchange.js"
import { figmaPlan } from "./figma.js"
import { openLibrary } from "./library.js"
import { previewEdits, type LibraryEdit } from "./mutations.js"
import type { ObjectMap } from "./paths.js"
import { selectLibrary } from "./project.js"
import { expandRecipe, savedGraphs, type GraphRecipe, type Recipe } from "./recipes.js"
import { affected, previewValue, resolveTokens } from "./references.js"
import { asHex, srgb } from "./values.js"

const paint = (hex: string) => ({ $type: "color", $value: srgb(hex) })
const graph = (data: ObjectMap, studio = false) => resolveTokens([{ data, studio, file: "a.json", set: "base" }])
const source = { base: paint("#336699"), other: paint("#ffd48a"), amount: { $type: "number", $value: 0.33 } }
function modified(type: string, value: unknown, space = "srgb", color?: string) {
  return { $value: "{base}", $extensions: {
    "studio.tokens": { modify: { type, value, space, ...(color && { color }) }, tracking: "keep" },
    "org.example": { owner: "App" },
  } }
}

const temp: string[] = []
function files(input: ObjectMap) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "loom-recipe-")))
  temp.push(root)
  for (const [file, value] of Object.entries(input)) writeFileSync(join(root, file), JSON.stringify(value, null, 2))
  return root
}
afterEach(() => { for (const path of temp.splice(0)) rmSync(path, { recursive: true, force: true }) })

describe("Tokens Studio modifiers", () => {
  it.each([
    ["lighten", "srgb", "#7698bb"], ["darken", "srgb", "#224467"],
    ["mix", "srgb", "#768a94"], ["alpha", "srgb", "#33669954"],
    ["lighten", "hsl", "#6598cc"], ["darken", "hsl", "#224467"],
    ["mix", "hsl", "#34d68e"], ["alpha", "hsl", "#33669954"],
    ["lighten", "lch", "#7a96ba"], ["darken", "lch", "#274464"],
    ["mix", "lch", "#aa76b2"], ["alpha", "lch", "#33669954"],
    ["lighten", "p3", "#7899bb"], ["darken", "p3", "#224467"],
    ["mix", "p3", "#798b96"], ["alpha", "p3", "#33669954"],
  ])("converts %s in %s with deferred numeric inputs", (type, space, expected) => {
    const token = modified(type, "({amount} * 2) / 2", space, type === "mix" ? "{other}" : undefined)
    const result = graph({ ...source, result: token, nested: { $value: "{result}" } })
    expect(asHex(result.tokens.get("result")!.value)).toBe(expected)
    expect(affected(result, "amount")).toEqual(["amount", "nested", "result"])
    if (type === "mix") expect(result.tokens.get("result")!.references).toEqual(["amount", "base", "other"])
    const snapshot = exchange(result)
    expect(snapshot.result).toMatchObject({ $extensions: {
      "org.example": { owner: "App" },
      "studio.tokens": { tracking: "keep" },
      "dev.loom.tokens": { original: "{base}", materialized: { type, space } },
    } })
    expect(graph(snapshot).tokens.get("result")!.modifier).toBeUndefined()
    expect(asHex(graph(snapshot).tokens.get("nested")!.value)).toBe(expected)
    expect((exchange(result, true).nested as ObjectMap).$value).toEqual(result.tokens.get("result")!.value)
    const figma = figmaPlan("App", [{ graph: result, context: {}, name: "Base" }])
    expect(figma.variables.find(v => v.path === "nested")?.values[0]).toEqual({ alias: "result" })
    expect(figma.variables.find(v => v.path === "result")?.values[0]).not.toHaveProperty("alias")
    expect(figma.issues).toContainEqual({ path: "result", reason: "Materialized " + type + " in Base" })
  })

  it("previews compound and modified values against a resolved graph without changing it", () => {
    const current = graph({ ...source, a: { $value: "{base}" }, b: { $value: "{a}" } })
    const draft = { path: "tint", type: "color", value: "{a}",
      modifier: { type: "mix", space: "p3", value: "{amount}", color: "{other}" } } as const
    const preview = previewValue(current, draft)
    expect(preview.hex).toBe("#798b96")
    expect(current.tokens.has("tint")).toBe(false)
    expect(previewValue(current, { path: "paint", type: "gradient",
      value: [{ color: "{a}", position: -1 }, { color: "{other}", position: "{amount}" }] }).value)
      .toEqual([{ color: source.base.$value, position: 0 }, { color: source.other.$value, position: 0.33 }])
    expect(() => previewValue(current, { ...draft, path: "base", value: "{b}" })).toThrow(/Circular/)
    expect(() => previewValue(current, { ...draft, path: "amount" })).toThrow(/Circular/)
    expect(() => previewValue(current, { ...draft, value: "{missing}" })).toThrow(/Unknown token/)
    expect(() => previewValue(current, { ...draft, value: "{amount}" })).toThrow(/Expected color/)
    expect(previewValue(graph(source, true), { ...draft, value: "#369" })).toEqual(preview)
    expect(current.tokens.get("base")?.value).toEqual(source.base.$value)
  })

  it("supports legacy input and avoids undefined hues in an achromatic HSL mix", () => {
    const data = { base: { type: "color", value: "#000" },
      color: { type: "color", value: "{base}", extensions: modified("mix", "0.5", "hsl", "#fff").$extensions } }
    const result = graph(data, true)
    expect(asHex(result.tokens.get("color")!.value)).toBe("#808080")
    expect(asHex(graph(exchange(result)).tokens.get("color")!.value)).toBe("#808080")
  })

  it("rejects malformed, ambiguous, unsupported and cyclic expressions", () => {
    const test = (t: ObjectMap) => () => graph({ ...source, test: t })
    expect(test(modified("mix", 0.5, "srgb", "{test}"))).toThrow(/Circular/)
    expect(test(modified("alpha", "{test}"))).toThrow(/Circular/)
    expect(test(modified("alpha", "{other}"))).toThrow(/reference numbers/)
    expect(test(modified("mix", 0.5, "srgb", "{amount}"))).toThrow(/two colors/)
    expect(test(modified("darken", "0.5px"))).toThrow(/unitless/)
    expect(test(modified("darken", "1.1"))).toThrow(/0 to 1/)
    expect(test(modified("lighten", 0.3, "xyz"))).toThrow(/Supported spaces/)
    expect(test(modified("tone", 0.3))).toThrow()
    expect(test({ $value: "{base}", $extensions: {
      ...modified("darken", 0.5).$extensions, "dev.loom.tokens": { derive: { type: "tone", value: 40 } },
    } })).toThrow(/one modifier/)
  })

  it("renames references inside modifiers and detaches without losing private metadata", () => {
    const root = files({ "tokens.json": { ...source, result: modified("mix", "{amount}", "srgb", "{other}") } })
    const active = () => selectLibrary(openLibrary(root, "tokens.json"))
    function save(edit: LibraryEdit) {
      const draft = previewEdits(active(), [edit])
      commitChanges(root, draft.changes)
    }
    save({ action: "rename", path: "amount", to: "weights.opacity" })
    save({ action: "rename", path: "other", to: "palette.second" })
    const result = () => active().graph.tokens.get("result")!
    expect(result().references).toEqual(["base", "palette.second", "weights.opacity"])
    expect(asHex(result().value)).toBe("#768a94")
    save({ action: "update", path: "result", modifier: null })
    expect(result().extensions).toEqual({ "org.example": { owner: "App" }, "studio.tokens": { tracking: "keep" } })
    expect(result().value).toEqual(source.base.$value)
    save({ action: "update", path: "result", modifier: { type: "tone", value: 0 } })
    expect(asHex(result().value)).toBe("#000000")
  })
})

describe("linked palette and scale generators", () => {
  const entry = "resolver.json"
  const base = { ...source, unit: { $type: "dimension", $value: { value: 4, unit: "px" } } }
  const plan = {
    version: "2025.10", sets: { core: { sources: [{ $ref: "core.json" }] } },
    modifiers: { mode: { contexts: { day: [], night: [{ $ref: "night.json" }] }, default: "day" } },
    resolutionOrder: [{ $ref: "#/sets/core" }, { $ref: "#/modifiers/mode" }],
  }
  const tones: Recipe = { action: "generate", path: "base", to: "palette.ink", operation: "tone",
    file: "core.json", set: "core", steps: [{ name: "dark", value: 0 }, { name: "mid", value: 45 }, { name: "light", value: 100 }] }
  const setup = () => {
    const root = files({ [entry]: plan, "core.json": base, "night.json": {
      base: paint("#ff0088"), unit: { $type: "dimension", $value: { value: 8, unit: "px" } },
      reserved: { existing: paint("#ffffff") },
    } })
    const active = () => selectLibrary(openLibrary(root, entry))
    return { root, active }
  }

  it("previews in memory, then creates linked outputs which follow context and edit changes", () => {
    const { root, active } = setup()
    const preview = expandRecipe(active().graph, tones)
    expect(preview[0]!.preview.hex).toBe("#000000")
    expect(preview[2]!.preview.hex).toBe("#ffffff")
    const first = previewEdits(active(), [tones])
    expect(first.review.checked).toBe(2)
    expect(first.review.changed).toHaveLength(2)
    expect(readFileSync(join(root, "core.json"), "utf8")).not.toContain("palette")
    commitChanges(root, first.changes)
    const night = () => active().lib.resolve({ mode: "night" })
    const day = () => active().graph.tokens
    expect(day().get("palette.ink.mid")!.value).toEqual(preview[1]!.preview.value)
    expect(night().tokens.get("palette.ink.mid")!.value).not.toEqual(preview[1]!.preview.value)
    const scale: Recipe = { ...tones, operation: "scale", path: "unit", to: "spacing.rhythm",
      steps: [{ name: "compact", value: 1.5 }, { name: "wide", value: 6 }] }
    commitChanges(root, previewEdits(active(), [scale]).changes)
    expect(active().def.spacing["rhythm.compact"]).toBe(6)
    expect(night().tokens.get("spacing.rhythm.wide")!.value).toEqual({ value: 48, unit: "px" })
    const linked: Recipe = { ...tones, operation: "mix", path: "palette.ink.mid", space: "srgb",
      color: "{base}", to: "palette.tint", steps: [{ name: "subtle", value: "{amount}" }] }
    commitChanges(root, previewEdits(active(), [linked]).changes)
    expect(day().get("palette.tint.subtle")!.references).toEqual(["amount", "base", "palette.ink.mid"])
    const before = day().get("palette.tint.subtle")!.value
    commitChanges(root, previewEdits(active(), [{ action: "update", path: "base", value: srgb("#ff0000") }]).changes)
    expect(day().get("palette.tint.subtle")!.value).not.toEqual(before)
    expect(graph(exchange(active().graph)).tokens.get("palette.tint.subtle")!.value).toEqual(day().get("palette.tint.subtle")!.value)
  })

  const program: GraphRecipe = {
    action: "graph", version: 1, path: "base", to: "palette.states", file: "core.json", set: "core",
    nodes: [
      { name: "inactive", from: "hover", operation: "mix", mixWith: "pressed", space: "srgb", value: "{amount}" },
      { name: "normal", operation: "tone", value: 42 },
      { name: "hover", from: "normal", operation: "lighten", value: 0.1, space: "hsl" },
      { name: "pressed", from: "normal", operation: "darken", value: 0.14, space: "srgb" },
    ],
  }

  it("reviews a branching graph in one edit, permits forward edges and keeps every node linked", () => {
    const { root, active } = setup()
    const steps = expandRecipe(active().graph, program)
    expect(steps.map(t => t.preview.path)).toEqual(program.nodes.map(row => "palette.states." + row.name))
    const result = previewEdits(active(), [program])
    expect(result.review.changed.map(v => v.changes.length)).toEqual([4, 4])
    expect(result.changes).toHaveLength(1)
    commitChanges(root, result.changes)
    const current = active()
    const tokens = current.graph.tokens
    for (const { preview } of steps) expect(tokens.get(preview.path)?.value).toEqual(preview.value)
    const last = "palette.states.inactive"
    expect(tokens.get(last)?.references).toEqual(["amount", "palette.states.hover", "palette.states.pressed"])
    expect(affected(current.graph, "base")).toContain(last)
    expect(current.lib.resolve({ mode: "night" }).tokens.get(last)?.value).not.toEqual(tokens.get(last)?.value)
    const second = { ...program, to: "another.states", path: "other" }
    const another = expandRecipe(current.graph, second)
    expect(another[0]!.edit.modifier.color).toBe("{another.states.pressed}")
    expect(another[0]!.preview.value).not.toEqual(steps[0]!.preview.value)
    expect(() => previewEdits(current, [program])).toThrow(/already exists/)
    const rename = previewEdits(current, [{ action: "renameGroup", path: "palette.states", to: "palette.buttons" }])
    commitChanges(root, rename.changes)
    const updated = active().graph.tokens.get("palette.buttons.inactive")!
    expect(updated.references).toEqual(["amount", "palette.buttons.hover", "palette.buttons.pressed"])
    expect(updated.value).toEqual(steps[0]!.preview.value)
  })

  it("reopens the actual formulas and updates existing outputs without touching other token fields", () => {
    const { root, active } = setup()
    commitChanges(root, previewEdits(active(), [program]).changes)
    commitChanges(root, previewEdits(active(), [{ action: "update", path: "palette.states.hover", description: "Mouse over", team: "Web" }]).changes)
    const current = active()
    const saved = savedGraphs(current.graph).get(program.to)!
    expect(saved).toMatchObject({ version: 1, revise: true, path: program.path, set: program.set, file: program.file })
    expect(saved.nodes.find(n => n.name === "inactive")?.mixWith).toBe("pressed")
    expect(() => previewEdits(current, [saved])).toThrow(/do not change/)
    const draft: GraphRecipe = { ...saved, nodes: saved.nodes.map(node => ({ ...node, value: String(node.value) })) }
    expect(() => previewEdits(current, [draft])).toThrow(/do not change/)
    for (const value of ["0x2a", [42]]) {
      const wrong = { ...draft, nodes: draft.nodes.map(row => row.name === "normal" ? { ...row, value } : row) }
      expect(() => expandRecipe(current.graph, wrong as GraphRecipe)).toThrow(/arithmetic|amount/)
    }
    draft.nodes.find(n => n.name === "hover")!.value = "0.4"
    draft.nodes.push({ name: "bright", from: "hover", operation: "lighten", space: "p3", value: 0.3 })
    const preview = expandRecipe(current.graph, draft)
    const proposal = previewEdits(current, [draft])
    expect(proposal.review.teams).toEqual(["Web"])
    expect(proposal.review.changed[0]?.changes.map(c => c.path)).toEqual([
      "palette.states.bright", "palette.states.hover", "palette.states.inactive",
    ])
    commitChanges(root, proposal.changes)
    const next = active()
    for (const { preview: row } of preview) expect(next.graph.tokens.get(row.path)?.value).toEqual(row.value)
    expect(next.graph.tokens.get("palette.states.hover")).toMatchObject({ team: "Web", description: "Mouse over" })
    expect(savedGraphs(next.graph).get(program.to)?.nodes).toHaveLength(5)
    expect(() => previewEdits(next, [draft, draft])).toThrow(/one generated/)
    expect(() => previewEdits(next, [saved])).toThrow(/Keep existing output/)
    expect(() => previewEdits(next, [{ ...draft, to: "other" }])).toThrow(/existing graph/)
    expect(() => previewEdits(next, [{ ...draft, path: "other" }])).toThrow(/existing graph/)
    expect(() => previewEdits(next, [{ ...draft, set: "night" }])).toThrow(/existing graph/)
    expect(() => previewEdits(next, [{ ...draft, nodes: [...draft.nodes, { name: "collision", operation: "mix", space: "p3", color: "{palette.states.bright}", value: 0.2 }] }])).toThrow(/graph connection/)
    commitChanges(root, previewEdits(next, [{ action: "create", file: "core.json", set: "core", path: "palette.states.unrelated", type: "color", value: srgb("#cccccc") }]).changes)
    expect(savedGraphs(active().graph).has(program.to)).toBe(false)
    expect(() => previewEdits(active(), [draft])).toThrow(/existing graph/)
  })

  it("diagnoses malformed graphs and circular edges on both mix inputs before writing", () => {
    const { root, active } = setup()
    const before = readFileSync(join(root, "core.json"), "utf8")
    const test = (spec: Partial<GraphRecipe>) => () => previewEdits(active(), [{ ...program, ...spec }])
    expect(test({ version: 2 as 1 })).toThrow(/version/)
    expect(test({ nodes: [] })).toThrow(/between/)
    const [mix, normal, hover, pressed] = program.nodes
    expect(test({ nodes: [hover!] })).toThrow(/Unknown graph node normal/)
    expect(test({ nodes: [mix!, hover!, pressed!, { ...normal!, from: "inactive" }] })).toThrow(/Circular graph/)
    expect(test({ nodes: [normal!, hover!, { ...mix!, mixWith: "inactive" }] })).toThrow(/Circular graph/)
    expect(test({ nodes: [{ ...mix!, color: "{base}" }] })).toThrow(/only one second input/)
    expect(test({ nodes: [{ ...normal!, mixWith: "inactive" }] })).toThrow(/Unsupported properties/)
    expect(test({ nodes: [normal!, normal!] })).toThrow(/already exists/)
    expect(test({ nodes: [{ ...normal!, name: "bad.name" }] })).toThrow(/Invalid token/)
    expect(test({ path: "unit" })).toThrow(/Expected a color/)
    expect(test({ nodes: [{ ...normal!, value: 140 }] })).toThrow(/tone/)
    expect(test({ nodes: [{ ...normal!, value: "{missing}" }] })).toThrow(/Unknown input/)
    expect(test({ slot: -1 })).toThrow(/slot/)
    expect(readFileSync(join(root, "core.json"), "utf8")).toEqual(before)
  })

  it("propagates dimension units along every branch in different themes", () => {
    const { root, active } = setup()
    const sizes: GraphRecipe = { ...program, path: "unit", to: "spacing.rhythm",
      nodes: [{ name: "base", operation: "scale", value: "2" }, { name: "large", from: "base", operation: "scale", value: "1.5" }] }
    const result = previewEdits(active(), [sizes])
    commitChanges(root, result.changes)
    const current = active()
    expect(current.def.spacing["rhythm.large"]).toBe(12)
    expect(current.lib.resolve({ mode: "night" }).tokens.get("spacing.rhythm.large")!.value).toEqual({ value: 24, unit: "px" })
  })

  it("rejects unreviewable output groups and collisions even in other contexts", () => {
    const { active } = setup()
    const test = (diff: Partial<Recipe>) => () => previewEdits(active(), [{ ...tones, ...diff }])
    expect(test({ steps: [] })).toThrow(/between/)
    expect(test({ steps: [{ name: "bad.name", value: 0 }] })).toThrow(/Invalid token/)
    expect(test({ steps: [{ name: "bad", value: -1 }] })).toThrow(/tone/)
    expect(test({ operation: "scale" })).toThrow(/Scale requires/)
    expect(test({ path: "unit" })).toThrow(/Expected a color/)
    expect(test({ steps: [tones.steps[0]!, tones.steps[0]!] })).toThrow(/already exists/)
    expect(test({ to: "reserved", steps: [{ name: "existing", value: 1 }] })).toThrow(/another set/)
  })
})

describe("reviewed group refactors", () => {
  it("preserves group metadata, $root, aliases, pointers, mix inputs and group inheritance", () => {
    const group = {
      $type: "color", $extensions: { "test.org": { note: "{palette.brand.ink}" } },
      $root: { $value: srgb("#2266ee") },
      ink: { $value: srgb("#112233") },
      accent: { $value: "{palette.brand.$root}" },
    }
    const root = files({ "tokens.json": {
      ...source, palette: { brand: group, brandish: { ink: paint("#bbccdd") } },
      copy: { $extends: "{palette.brand}" }, otherCopy: { $ref: "#/palette/brand" },
      text: { $value: "{palette.brand.ink}", $description: "{palette.brand.ink}" },
      unrelated: { $value: "{palette.brandish.ink}" },
      low: { $type: "number", $value: { $ref: "#/palette/brand/ink/$value/components/0" } },
      mixed: modified("mix", "0.5", "srgb", "{palette.brand.accent}"),
    } })
    const active = () => selectLibrary(openLibrary(root, "tokens.json"))
    const initial = active().graph.tokens
    const changes = previewEdits(active(), [{ action: "renameGroup", path: "palette.brand", to: "palette.product", keepAlias: true }])
    commitChanges(root, changes.changes)
    const result = active().graph.tokens
    for (const [path, before] of initial) expect(result.get(path)!.value).toEqual(before.value)
    expect(result.get("palette.brand.$root")!.deprecated).toContain("product")
    expect(result.get("palette.product.accent")!.references).toEqual(["palette.product.$root"])
    expect(result.get("copy.ink")!.origin).toBe("palette.product.ink")
    expect(result.get("otherCopy.ink")!.origin).toBe("palette.product.ink")
    expect(result.get("text")!.references).toEqual(["palette.product.ink"])
    expect(result.get("text")!.description).toBe("{palette.brand.ink}")
    expect(result.get("low")!.references).toEqual(["palette.product.ink"])
    expect(result.get("mixed")!.references).toEqual(["base", "palette.product.accent"])
    const json = JSON.parse(readFileSync(join(root, "tokens.json"), "utf8"))
    expect(json.palette.product.$extensions).toEqual(group.$extensions)
    expect(json.unrelated.$value).toBe("{palette.brandish.ink}")
  })

  it("handles mixed flat and nested set names, arithmetic and disabled layers", () => {
    const root = files({ "tokens.json": {
      base: { "unit.size.small": { type: "spacing", value: "2px" }, unit: { size: { large: { type: "spacing", value: "{unit.size.small} * 4" } } } },
      dark: { "unit.size.small": { type: "spacing", value: "3px" } },
      disabled: { "unit.size.small": { type: "spacing", value: "4px" } },
      $metadata: { tokenSetOrder: ["base", "dark", "disabled"] },
      $themes: [
        { group: "mode", name: "day", selectedTokenSets: { base: "enabled" } },
        { group: "mode", name: "night", selectedTokenSets: { base: "enabled", dark: "enabled" } },
      ],
    } })
    const library = () => openLibrary(root, "tokens.json")
    const initial = selectLibrary(library())
    const patch = previewEdits(initial, [{ action: "renameGroup", path: "unit.size", to: "unit.step" }])
    expect(patch.review.checked).toBe(2)
    commitChanges(root, patch.changes)
    const doc = JSON.parse(readFileSync(join(root, "tokens.json"), "utf8"))
    expect(doc.base["unit.step.small"].value).toBe("2px")
    expect(doc.base.unit.step.large.value).toBe("{unit.step.small} * 4")
    expect(doc.disabled["unit.step.small"].value).toBe("4px")
    expect(library().resolve({ mode: "night" }).tokens.get("unit.step.large")!.value).toEqual({ value: 12, unit: "px" })
    expect(library().resolve().tokens.has("unit.size.small")).toBe(false)
  })

  it("rejects destination collisions, cross-parent moves and leaf paths", () => {
    const root = files({ "tokens.json": { a: { x: { y: paint("#000000") }, z: { a: paint("#ffffff") } } } })
    const input = selectLibrary(openLibrary(root, "tokens.json"))
    const change = (path: string, to: string) => () => previewEdits(input, [{ action: "renameGroup", path, to }])
    expect(change("a.x", "a.z")).toThrow(/already exists/)
    expect(change("a.x", "b.c")).toThrow(/same parent/)
    expect(change("a.x.y", "a.x.ink")).toThrow(/group/)
    expect(change("a.missing", "a.y")).toThrow(/No editable/)
  })
})

describe("modifier axes and overrides", () => {
  const sources = { $ref: "base.json" }
  const plan = {
    version: "2025.10", sets: { core: { sources: [sources] } },
    modifiers: { mode: { contexts: { day: [], night: [{ $ref: "night.json" }] }, default: "day" } },
    resolutionOrder: [{ $ref: "#/sets/core" }, { $ref: "#/modifiers/mode" }],
  }
  it("adds a DTCG modifier and changes only the chosen layer across matching contexts", () => {
    const root = files({ "tokens.json": plan, "base.json": source, "night.json": { base: paint("#ffffff") } })
    const lib = () => openLibrary(root, "tokens.json")
    const original = selectLibrary(lib(), { mode: "night" })
    const modifier: LibraryEdit = { action: "addModifier", name: "contrast", contexts: ["regular", "high"], default: "regular" }
    const change = previewEdits(original, [modifier])
    expect(change.review.checked).toBe(4)
    expect(change.review.changed).toHaveLength(1)
    expect(change.review.changed[0]!.changes.map(row => row.kind)).toEqual(["structure"])
    commitChanges(root, change.changes)
    expect(lib().context()).toEqual({ mode: "day", contrast: "regular" })
    const selected = selectLibrary(lib(), { contrast: "high" })
    const override = previewEdits(selected, [{ action: "create", file: "tokens.json", set: "contrast=high",
      path: "base", type: "color", value: srgb("#0077bb") }])
    expect(override.review.changed.map(row => row.context)).toEqual([
      { mode: "day", contrast: "high" }, { mode: "night", contrast: "high" },
    ])
    commitChanges(root, override.changes)
    expect(asHex(lib().resolve().tokens.get("base")!.value)).toBe("#336699")
    expect(asHex(lib().resolve({ contrast: "high" }).tokens.get("base")!.value)).toBe("#0077bb")
    expect(() => previewEdits(selectLibrary(lib()), [modifier])).toThrow(/already exists/)
    expect(() => previewEdits(selectLibrary(lib()), [{ ...modifier, name: "foo", contexts: ["high", "high"] }])).toThrow(/distinct/)
    expect(() => previewEdits(selectLibrary(lib()), [{ ...modifier, name: "foo", default: "wrong" }])).toThrow(/default/)
  })

  it("disambiguates inline sources and shared external files without mutating unrelated entries", () => {
    const root = files({ "base.json": source, "tokens.json": {
      ...plan, sets: { core: { sources: [sources, { inline: paint("#555555") }, { second: paint("#777777") }] } },
      modifiers: { mode: { contexts: { day: [], night: [sources] }, default: "day" } },
    } })
    const lib = () => openLibrary(root, "tokens.json")
    const before = selectLibrary(lib())
    const update: LibraryEdit = { action: "update", file: "tokens.json", set: "core", path: "inline", value: srgb("#ffff00") }
    expect(() => previewEdits(before, [update])).toThrow(/one editable/)
    const patch = previewEdits(before, [{ ...update, slot: 1 }, { action: "update", path: "other",
      file: "base.json", set: "core", description: "Shared file" }])
    commitChanges(root, patch.changes)
    const result = lib().resolve().tokens
    expect(asHex(result.get("inline")!.value)).toBe("#ffff00")
    expect(asHex(result.get("second")!.value)).toBe("#777777")
    expect(result.get("other")!.description).toBe("Shared file")
  })
})

describe("team ownership and bulk edits", () => {
  const name = "dev.loom.ownership"
  const base = {
    palette: { $extensions: { [name]: { team: "Design" } },
      ink: { ...paint("#223344"), $extensions: { [name]: { reviewer: "QA" }, "com.example": { retain: true } } },
      soft: paint("#223344") },
    text: { $value: "{palette.ink}", $extensions: { [name]: { team: "Reader" } } },
  }
  it("inherits the nearest team, reviews changed owners and preserves independent extensions", () => {
    const root = files({ "tokens.json": base })
    const active = () => selectLibrary(openLibrary(root, "tokens.json"))
    expect(active().graph.tokens.get("palette.ink")?.team).toBe("Design")
    const assign = previewEdits(active(), [{ action: "update", path: "palette.ink", team: "Brand" }])
    expect(assign.review.teams).toEqual(["Brand", "Design"])
    commitChanges(root, assign.changes)
    expect(active().graph.tokens.get("palette.ink")?.team).toBe("Brand")
    const change = previewEdits(active(), [{ action: "update", path: "palette.ink", value: srgb("#445566") }])
    expect(change.review.teams).toEqual(["Brand", "Reader"])
    const remove = previewEdits(active(), [{ action: "update", path: "palette.ink", team: null }])
    commitChanges(root, remove.changes)
    expect(active().graph.tokens.get("palette.ink")?.team).toBe("Design")
    expect(JSON.parse(readFileSync(join(root, "tokens.json"), "utf8"))).toEqual(base)
  })
  it("indexes a batch once and refreshes the index after a rename, deletion or replacement", () => {
    const root = files({ "tokens.json": base })
    const active = selectLibrary(openLibrary(root, "tokens.json"))
    const create = { action: "create", path: "palette.ink", type: "color", value: srgb("#000000"), team: "Reader" } as const
    const edit = previewEdits(active, [
      { action: "update", path: "palette.ink", description: "Primary" },
      { action: "rename", path: "palette.ink", to: "palette.text" },
      { action: "update", path: "palette.text", team: "Mobile" },
      create, { action: "delete", path: create.path }, create, { action: "update", path: create.path, description: "New" },
    ])
    const next = JSON.parse(edit.changes[0]!.after)
    expect(next.palette.text.$extensions[name]).toEqual({ reviewer: "QA", team: "Mobile" })
    expect(next.palette.ink.$description).toBe("New")
    expect(next.text.$value).toBe("{palette.text}")
    expect(() => previewEdits(active, [{ ...create, path: "new" }, { ...create, path: "new" }])).toThrow(/already exists/)
  })
})
