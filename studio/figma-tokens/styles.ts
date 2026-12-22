import type { Plan } from "./variables.js"

type Font = { family: string; style: string }
type Length = { unit: "PIXELS" | "PERCENT"; value: number }
type Text = {
  fontSize: number
  fontName: Font
  letterSpacing: Length
  lineHeight: Length | { unit: "AUTO" }
}
type Effects = { effects: readonly unknown[] }
interface Style {
  id: string
  name: string
  description: string
  readonly boundVariables?: object
  getPluginData(key: string): string
  setPluginData(key: string, value: string): void
  remove(): void
}
export type TextStyle = Style & Text & { type: "TEXT" }
export type EffectStyle = Style & Effects & { type: "EFFECT" }
type Local = TextStyle | EffectStyle
export interface StyleHost {
  getLocalTextStylesAsync(): Promise<TextStyle[]>
  getLocalEffectStylesAsync(): Promise<EffectStyle[]>
  listAvailableFontsAsync(): Promise<{ fontName: Font }[]>
  loadFontAsync(font: Font): Promise<void>
  createTextStyle(): TextStyle
  createEffectStyle(): EffectStyle
}

const tag = "loomStyleV1"
const weights: Record<number, string[]> = {
  100: ["thin", "hairline"], 200: ["extralight", "ultralight"], 300: ["light"],
  400: ["regular", "normal", "book"], 500: ["medium"], 600: ["semibold", "demibold"], 700: ["bold"],
  800: ["extrabold", "ultrabold"], 900: ["black", "heavy"], 950: ["extrablack", "ultrablack"],
}
const normal = (name: string) => name.toLowerCase().replace(/[\s_-]+/g, "")
function text(value: unknown): value is string {
  return typeof value === "string" && !!value.trim() && value.trim() === value
}
function matchFont(fonts: Font[], family: string, weight: number) {
  const names = weights[weight]
  if (!names) return
  const matching = fonts.filter(f => f.family.toLowerCase() === family.toLowerCase() && names.includes(normal(f.style)))
  return matching.length === 1 ? matching[0] : undefined
}

function current(style: Local): Text | Effects {
  if (style.type === "EFFECT") return { effects: style.effects }
  return { fontName: style.fontName, fontSize: style.fontSize, letterSpacing: style.letterSpacing, lineHeight: style.lineHeight }
}

function set(style: Local, value: Text | Effects) {
  if (style.type === "EFFECT" && "effects" in value) {
    style.effects = value.effects
  } else if (style.type === "TEXT" && "fontName" in value) {
    style.fontName = value.fontName
    style.fontSize = value.fontSize
    style.letterSpacing = value.letterSpacing
    style.lineHeight = value.lineHeight
  } else throw new Error("Style kind changed for " + style.name)
}

function snapshot(style: Local) {
  return JSON.stringify([style.id, style.type, style.name, style.description, current(style), style.boundVariables])
}

type Change = { name: string; identity: string; description: string; value: Text | Effects; previous?: Local }
const fingerprint = (change: Change) => JSON.stringify([change.name, change.description, change.value])

// Styles are static snapshots of one mode. Keep them independent of variable
// operations so missing fonts cannot interrupt a variable update.
export async function syncStyles(host: StyleHost, plan: Plan, mode: number, systemFont: string, approved?: string) {
  if (plan?.version !== 1 || !text(plan.collection) || !Array.isArray(plan.styles) || !plan.styles.length ||
    !Number.isInteger(mode) || !text(plan.modes?.[mode]?.name)) throw new Error("Select a plan with styles and a valid mode.")
  const group = plan.modes[mode]!.name
  const prefix = plan.collection + "/" + group + "/"
  const fonts = plan.styles.some(row => row.type === "typography")
    ? (await host.listAvailableFontsAsync()).map(f => f.fontName) : []
  const required = new Map<string, Font>()
  const issues: string[] = []
  const seen = new Set<string>()
  const desired: Change[] = []
  for (const row of plan.styles) {
    if (!text(row.path) || !text(row.name) || row.name !== row.path.replace(/\.\$root$/, "").replace(/\./g, "/") ||
        seen.has(row.name)) throw new Error("Ambiguous style name")
    seen.add(row.name)
    const target = row.mappings?.[mode]
    if (!target || typeof target === "string") {
      issues.push(row.path + " · " + (target || "Regenerate this plan to include style mappings"))
      continue
    }
    const name = prefix + row.name
    const identity = JSON.stringify([plan.collection, group, row.path])
    const description = row.descriptions[mode]
    if (typeof description !== "string") throw new Error("Invalid description for " + name)
    let value: Text | Effects
    if (target.type === "TEXT" && row.type === "typography") {
      if (!text(target.family) || ![target.fontSize, target.weight, target.lineHeight, target.letterSpacing].every(Number.isFinite) ||
          target.fontSize <= 0 || target.lineHeight <= 0) throw new Error("Invalid text metrics for " + name)
      const family = target.family === "system-ui" ? systemFont : target.family
      const fontName = text(family) && matchFont(fonts, family, target.weight)
      if (!fontName) {
        issues.push(row.path + " · Choose one installed font matching " + (family || "system-ui") + " " + target.weight)
        continue
      }
      required.set(JSON.stringify(fontName), fontName)
      value = { fontName, fontSize: target.fontSize,
        lineHeight: { value: target.lineHeight, unit: "PERCENT" }, letterSpacing: { value: target.letterSpacing, unit: "PIXELS" } }
    } else if (target.type === "EFFECT" && row.type === "shadow") {
      if (!Array.isArray(target.effects) || !target.effects.length) throw new Error("Expected shadows for " + name)
      value = { effects: target.effects.map(effect => {
        const { type, color: { r, g, b, a }, radius, spread, offset: { x, y } } = effect
        if (!["INNER_SHADOW", "DROP_SHADOW"].includes(type) || ![radius, spread, x, y].every(Number.isFinite)
          || radius < 0 || ![r,g,b,a].every(n => Number.isFinite(n) && n >= 0 && n <= 1))
          throw new Error("Invalid shadow for " + name)
        return { type, radius, spread, offset: { x, y }, color: { r, g, b, a }, visible: true, blendMode: "NORMAL" }
      }) }
    } else throw new Error("Unsupported style mapping " + name)
    desired.push({ name, description, identity, value })
  }
  for (const font of required.values()) await host.loadFontAsync(font)
  const [texts, effects] = await Promise.all([host.getLocalTextStylesAsync(), host.getLocalEffectStylesAsync()])
  const local: Local[] = [...texts, ...effects]
  const byName = new Map<string, Local>()
  const identities = new Map(desired.map(d => [d.identity, d.name]))
  const expected = new Set(identities.values())
  for (const style of local) {
    const data = style.getPluginData(tag)
    const owned = data && JSON.parse(data)
    if (owned && identities.has(owned.identity) && style.name !== identities.get(owned.identity))
      throw new Error("Local style renamed. Reconcile " + style.name)
    if (!expected.has(style.name)) continue
    if (byName.has(style.name)) throw new Error("Ambiguous local style " + style.name)
    byName.set(style.name, style)
  }
  const created: string[] = [], updated: string[] = [], unchanged: string[] = []
  const changes: Change[] = []
  for (const change of desired) {
    const { name, identity } = change
    const previous = byName.get(name)
    if (!previous) created.push(name)
    else {
      const stamp = previous.getPluginData(tag)
      const owned = stamp && JSON.parse(stamp)
      if (!owned || owned.identity !== identity || (previous.type === "TEXT") !== ("fontName" in change.value))
        throw new Error("Cannot replace an unmanaged or different style " + name)
      if (owned.snapshot !== snapshot(previous)) throw new Error("Local style edits detected on " + name)
      if (owned.fingerprint === fingerprint(change)) { unchanged.push(name); continue }
      updated.push(name)
    }
    changes.push({ ...change, previous })
  }
  const state = JSON.stringify([desired.map(fingerprint), [...byName.values()].map(snapshot).sort(), issues])
  const review = { prefix, created, updated, unchanged, issues, fonts: [...required.values()] }
  if (approved === undefined) return { state, review }
  if (state !== approved) throw new Error("Styles changed since preview. Review again.")
  const undo: (() => void)[] = []
  try {
    for (const change of changes) {
      const style = change.previous ?? ("fontName" in change.value ? host.createTextStyle() : host.createEffectStyle())
      if (!change.previous) undo.push(() => style.remove())
      else {
        const value = current(style), description = style.description, marker = style.getPluginData(tag)
        undo.push(() => { set(style, value); style.description = description; style.setPluginData(tag, marker) })
      }
      if (!change.previous) style.name = change.name
      set(style, change.value)
      style.description = change.description
      style.setPluginData(tag, JSON.stringify({ identity: change.identity, snapshot: snapshot(style), fingerprint: fingerprint(change) }))
    }
  } catch (error) {
    let failed = false
    for (const restore of undo.reverse()) { try { restore() } catch { failed = true } }
    if (failed) throw new Error("Incomplete rollback. Use Undo and inspect the local styles.")
    throw error
  }
  return { state, review }
}
