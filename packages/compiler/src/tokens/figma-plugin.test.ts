import { expect, it } from "vitest"
import { fileURLToPath } from "node:url"
import { loadConfig } from "../config.js"
import { bindSelection, type Layer, type BindingHost } from "../../../../studio/figma-tokens/bindings.js"
import { syncStyles, type StyleHost, type TextStyle, type EffectStyle } from "../../../../studio/figma-tokens/styles.js"
import { figmaLibrary, figmaPlan } from "./figma.js"
import { projectLibrary } from "./project.js"
import { resolveTokens } from "./references.js"
import { resolverPlan } from "./sets.js"
import { asHex } from "./values.js"
import {
  exportCollection, preview, publish, type Collection, type Host, type Plan, type Variable,
} from "../../../../studio/figma-tokens/variables.js"

const root = fileURLToPath(new URL("../../../../examples/token-library/", import.meta.url))
const lib = projectLibrary(root, await loadConfig(root))
function matrix() { return figmaLibrary("Reader", lib, lib.combinations()) }
function mock() {
  let seq = 0
  const files: Collection[] = []
  const variables: Variable[] = []
  const data = () => {
    const values = new Map<string,string>()
    return { getPluginData: (key: string) => values.get(key) ?? "",
      setPluginData: (key: string, value: string) => { values.set(key, value) } }
  }
  const limits = { modes: 99, failOnce: "" }
  let writes = 0
  const host: Host = {
    async getLocalVariableCollectionsAsync() { return files },
    async getLocalVariablesAsync() { return variables },
    createVariableCollection(name) {
      const modes = [{ modeId: "initial", name: "Default" }]
      const c: Collection = {
        ...data(), name, modes, defaultModeId: "initial", id: "c" + ++seq,
        renameMode(id, name) { modes.find(m => m.modeId === id)!.name = name },
        addMode(name) {
          if (modes.length === limits.modes) throw new Error("mode limit")
          const modeId = "m" + ++seq
          modes.push({ name, modeId })
          return modeId
        },
        removeMode(id) {
          modes.splice(modes.findIndex(m => m.modeId === id), 1)
          for (const v of variables) delete (v.valuesByMode as Record<string, unknown>)[id]
        },
        remove() {
          files.splice(files.indexOf(c), 1)
          for (const v of [...variables]) if (v.variableCollectionId === c.id) v.remove()
        },
      }
      files.push(c)
      return c
    },
    createVariable(name, c, resolvedType) {
      const valuesByMode: Record<string, Variable["valuesByMode"][string]> = {}
      const v: Variable = { ...data(), name, variableCollectionId: c.id, id: "v" + ++seq, description: "", resolvedType, valuesByMode,
        setValueForMode(id, value) {
          if (limits.failOnce === v.name) { limits.failOnce = ""; throw new Error("host failure") }
          valuesByMode[id] = value
          writes++
        },
        remove() { variables.splice(variables.indexOf(v), 1) },
      }
      variables.push(v)
      return v
    },
    createVariableAlias(v) { return { type: "VARIABLE_ALIAS", id: v.id } },
  }
  const apply = async (plan: Plan) => publish(host, plan, (await preview(host, plan)).state)
  return { host, variables, files, apply, limits, writes: () => writes }
}

it("previews all modes without writing, preserves alias identities, is idempotent and exports valid DTCG", async () => {
  const m = mock()
  const plan = matrix()
  const { state, review } = await preview(m.host, plan)
  expect(m.variables).toHaveLength(0)
  expect(m.files).toHaveLength(0)
  expect(review.addedModes).toHaveLength(8)
  await publish(m.host, plan, state)
  const writes = m.writes()
  const file = m.files[0]!
  const variable = (name: string) => m.variables.find(v => v.name === name)!
  const alias = variable("color/action/fill")
  expect(alias.valuesByMode[file.defaultModeId]).toEqual({ type: "VARIABLE_ALIAS", id: variable("palette/brand/strong").id })
  const repeat = await m.apply(matrix())
  expect(repeat.unchanged.length).toBe(plan.variables.length)
  expect(m.writes()).toBe(writes)
  const result = await exportCollection(m.host, file.id, "number")
  expect(result.issues).toEqual([])
  expect(result.count).toBe(plan.variables.length)
  const exported = resolverPlan(lib.documents, "figma.json", result.resolver)
  for (const mode of plan.modes) {
    const graph = resolveTokens(exported.layers({ mode: mode.name }))
    expect(asHex(graph.tokens.get("color.action.fill")?.value)).toBe(asHex(lib.resolve(mode.context).tokens.get("color.action.fill")?.value))
    expect(graph.tokens.get("spacing.card.inset")?.value).toMatchObject({ unit: "px" })
  }
})

it("detects unowned data, locally modified values, stale plans, cycles and bad alias types before applying", async () => {
  const m = mock()
  const plan = matrix()
  const existing = m.host.createVariableCollection(plan.collection)
  await expect(preview(m.host, plan)).rejects.toThrow(/Unmanaged/)
  existing.remove()
  const old = await preview(m.host, plan)
  const changed = matrix()
  changed.variables[0]!.description = "Different"
  await expect(publish(m.host, changed, old.state)).rejects.toThrow(/changed/)
  const invalid = matrix()
  const first = invalid.variables[0]!
  first.values[0] = { alias: first.path }
  await expect(preview(m.host, invalid)).rejects.toThrow(/Circular/)
  first.values[0] = { alias: "scale.medium" }
  await expect(preview(m.host, invalid)).rejects.toThrow(/Invalid alias/)
  await m.apply(plan)
  const edits = m.writes()
  m.variables[0]!.description = "Owned locally"
  await expect(m.apply(plan)).rejects.toThrow(/Local edits/)
  expect(m.writes()).toBe(edits)
})

it("rolls back a rejected mode and restores a partially applied update", async () => {
  const m = mock()
  m.limits.modes = 2
  await expect(m.apply(matrix())).rejects.toThrow(/mode limit/)
  expect(m.files).toHaveLength(0)
  m.limits.modes = 10
  await m.apply(matrix())
  const before = JSON.stringify(m.variables)
  const updated = matrix()
  updated.variables.find(v => v.path === "palette.paper")!.values[0] = { r: 0.9, g: 0.9, b: 0.9, a: 1 }
  updated.variables.find(v => v.path === "scale.small")!.values[0] = 9
  m.limits.failOnce = "scale/small"
  await expect(m.apply(updated)).rejects.toThrow(/host failure/)
  expect(JSON.stringify(m.variables)).toBe(before)
  expect((await m.apply(updated)).updated).toHaveLength(2)
})

it("converts grouped unmanaged Figma floats into root tokens and reports unsupported strings", async () => {
  const m = mock()
  const c = m.host.createVariableCollection("Local")
  const base = m.host.createVariable("size", c, "FLOAT")
  const child = m.host.createVariable("size/small", c, "FLOAT")
  base.setValueForMode(c.defaultModeId, 8)
  child.setValueForMode(c.defaultModeId, m.host.createVariableAlias(base))
  m.host.createVariable("label", c, "STRING").setValueForMode(c.defaultModeId, "Copy")
  const result = await exportCollection(m.host, c.id, "dimension")
  expect(result.issues).toHaveLength(1)
  const exported = resolverPlan(lib.documents, "figma.json", result.resolver)
  const graph = resolveTokens(exported.layers({ mode: "Default" }))
  expect(graph.tokens.get("size.small")).toMatchObject({ references: ["size.$root"], value: { unit: "px", value: 8 } })
})

it("binds only a reviewed selection and refuses mixed or styled paints", async () => {
  const m = mock()
  const file = m.host.createVariableCollection("Local")
  const color = m.host.createVariable("color", file, "COLOR")
  const space = m.host.createVariable("space", file, "FLOAT")
  const host: BindingHost = { ...m.host, setBoundVariableForPaint: (p, _, v) => ({
    ...p, boundVariables: { color: v ? { id: v.id } : undefined },
  }) }
  const bound: Record<string, { id: string }> = {}
  const layer: Layer & { itemSpacing: number } = {
    id: "n1", name: "Article", fills: [{ type: "SOLID" }], layoutMode: "VERTICAL", itemSpacing: 12, boundVariables: bound,
    setBoundVariable(field, variable) { if (variable) bound[field] = { id: variable.id }; else delete bound[field] },
  }
  const plan = await bindSelection(host, () => [layer], color.id, "fills")
  expect(layer.fills).toEqual([{ type: "SOLID" }])
  await expect(bindSelection(host, () => [{ ...layer, id: "n2" }], color.id, "fills", plan.state)).rejects.toThrow(/changed/)
  await expect(bindSelection(host, () => [{ ...layer, fillStyleId: "style" }], color.id, "fills")).rejects.toThrow(/unstyled/)
  await bindSelection(host, () => [layer], color.id, "fills", plan.state)
  expect(layer.fills).toMatchObject([{ boundVariables: { color: { id: color.id } } }])
  const spacing = await bindSelection(host, () => [layer], space.id, "itemSpacing")
  await bindSelection(host, () => [layer], space.id, "itemSpacing", spacing.state)
  expect(bound.itemSpacing?.id).toBe(space.id)
  await expect(bindSelection(host, () => [layer], space.id, "fills")).rejects.toThrow(/compatible/)
})

function styleHost() {
  const texts: TextStyle[] = [], effects: EffectStyle[] = []
  const settings = { fail: false }
  let count = 0
  function common(remove: () => void) {
    const data = new Map<string, string>()
    return { name: "", description: "", id: String(++count), remove,
      getPluginData: (key: string) => data.get(key) ?? "",
      setPluginData: (key: string, value: string) => {
        if (settings.fail) { settings.fail = false; throw new Error("Style write failed") }
        data.set(key, value)
      } }
  }
  const host: StyleHost = {
    async listAvailableFontsAsync() {
      return ["Regular", "Semi Bold", "Bold", "Bold Italic"].map(style => ({ fontName: { family: "Test", style } }))
    },
    async loadFontAsync(font) { expect(font.family).toBe("Test") },
    async getLocalTextStylesAsync() { return texts },
    async getLocalEffectStylesAsync() { return effects },
    createTextStyle() {
      const row: TextStyle = { ...common(() => texts.splice(texts.indexOf(row), 1)), type: "TEXT",
        fontName: { family: "Test", style: "Regular" }, fontSize: 13,
        lineHeight: { unit: "AUTO" }, letterSpacing: { unit: "PIXELS", value: 0 } }
      texts.push(row)
      return row
    },
    createEffectStyle() {
      const row: EffectStyle = { ...common(() => effects.splice(effects.indexOf(row), 1)), type: "EFFECT", effects: [] }
      effects.push(row)
      return row
    },
  }
  return { host, texts, effects, settings }
}

it("reviews one style context, requires a real font mapping and preserves existing style owners", async () => {
  const { host, texts, effects, settings } = styleHost()
  const plan = matrix()
  const missing = (await syncStyles(host, plan, 0, "")).review.issues
  expect(missing.filter(issue => issue.includes("system-ui"))).toHaveLength(3)
  expect(missing.filter(issue => issue.includes("geometry"))).toHaveLength(1)
  const initial = await syncStyles(host, plan, 0, "Test")
  expect(texts).toHaveLength(0)
  expect(effects).toHaveLength(0)
  expect(initial.review.created).toHaveLength(4)
  expect(initial.review.issues).toEqual([expect.stringMatching(/effects.banner.*geometry/)])
  await expect(syncStyles(host, plan, 1, "Test", initial.state)).rejects.toThrow(/changed/)
  await syncStyles(host, plan, 0, "Test", initial.state)
  expect(texts).toHaveLength(3)
  expect(effects).toHaveLength(1)
  expect(effects[0]?.effects).toMatchObject([
    { type: "DROP_SHADOW", radius: 18, spread: 2, offset: { x: 0, y: 6 } },
    { type: "DROP_SHADOW", radius: 4, spread: 0, offset: { x: 0, y: 2 } },
  ])
  const body = texts.find(t => t.name.endsWith("/body"))!
  expect(body).toMatchObject({ fontSize: 16, fontName: { family: "Test", style: "Regular" },
    lineHeight: { value: 150, unit: "PERCENT" }, letterSpacing: { value: 0, unit: "PIXELS" } })
  expect((await syncStyles(host, plan, 0, "Test")).review.unchanged).toHaveLength(4)
  plan.styles.find(r => r.path === "typography.body")!.descriptions[0] = "New description"
  const modified = await syncStyles(host, plan, 0, "Test")
  expect(modified.review.updated).toEqual([body.name])
  settings.fail = true
  const previous = body.description
  await expect(syncStyles(host, plan, 0, "Test", modified.state)).rejects.toThrow(/write failed/)
  expect(body.description).toBe(previous)
  await syncStyles(host, plan, 0, "Test", modified.state)
  expect(body.description).toBe("New description")
  body.fontSize = 400
  await expect(syncStyles(host, plan, 0, "Test")).rejects.toThrow(/Local style edits/)
  const fresh = styleHost()
  fresh.host.createTextStyle().name = body.name
  await expect(syncStyles(fresh.host, plan, 0, "Test")).rejects.toThrow(/unmanaged/)
})

it("maps multi-effect shadows, keeps gradients for review and rolls back a failed creation", async () => {
  const { host, effects, settings } = styleHost()
  const px = (value: number) => ({ value, unit: "px" })
  const color = { colorSpace: "srgb", components: [0, 0, 0], alpha: 0.3 }
  const shadow = { color, offsetX: px(-1), offsetY: px(2), blur: px(16), spread: px(4) }
  const graph = resolveTokens([{ file: "levels.json", set: "levels", data: {
    layer: { $type: "shadow", $value: [shadow, { ...shadow, inset: true }] },
    fade: { $type: "gradient", $value: [{ color, position: 0 }, { color, position: 1 }] },
  } }])
  const plan = figmaPlan("Demo", [{ name: "Base", context: {}, graph }])
  const preview = await syncStyles(host, plan, 0, "")
  expect(preview.review.issues.join("")).toMatch(/geometry/)
  settings.fail = true
  await expect(syncStyles(host, plan, 0, "", preview.state)).rejects.toThrow(/write failed/)
  expect(effects).toHaveLength(0)
  await syncStyles(host, plan, 0, "", preview.state)
  expect(effects[0]?.effects).toMatchObject([{ type: "DROP_SHADOW", radius: 16, color: { a: 0.3 } },
    { type: "INNER_SHADOW", spread: 4, offset: { x: -1, y: 2 } }])
})
