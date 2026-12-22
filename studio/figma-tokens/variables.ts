// Deliberately small surface of the Figma Plugin API, also used by the local
// test host. This file must stay free of Node APIs and project imports at runtime.
import type { FigmaVariable, figmaPlan } from "../../packages/compiler/src/tokens/figma.js"

export type Plan = ReturnType<typeof figmaPlan>
type Kind = FigmaVariable["type"] | "BOOLEAN" | "EASING" | "TIMING"
type Alias = { type: "VARIABLE_ALIAS"; id: string }
type RGBA = { r: number; g: number; b: number; a?: number }
type StoredValue = string | number | boolean | RGBA | Alias | { type: string } | { color: RGBA | Alias; opacity: number | Alias }
interface Owned {
  id: string
  name: string
  getPluginData(key: string): string
  setPluginData(key: string, value: string): void
  remove(): void
}
export interface Collection extends Owned {
  readonly modes: readonly { modeId: string; name: string }[]
  readonly defaultModeId: string
  addMode(name: string): string
  removeMode(id: string): void
  renameMode(id: string, name: string): void
}
export interface Variable extends Owned {
  readonly variableCollectionId: string
  readonly resolvedType: Kind
  readonly valuesByMode: Readonly<Record<string, StoredValue>>
  description: string
  setValueForMode(mode: string, value: StoredValue): void
}
export interface Host {
  getLocalVariableCollectionsAsync(): Promise<Collection[]>
  getLocalVariablesAsync(): Promise<Variable[]>
  createVariableCollection(name: string): Collection
  createVariable(name: string, collection: Collection, kind: Kind): Variable
  createVariableAlias(variable: Variable): Alias
}

const tag = "loomTokensV1"
const own = (obj: object, key: string) => Object.prototype.hasOwnProperty.call(obj, key)
const text = (value: unknown) => typeof value === "string" && value.length > 0 && value === value.trim()
const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n)
const channel = (n: unknown) => finite(n) && n >= 0 && n <= 1
function check(value: unknown, detail: string): asserts value {
  if (!value) throw new Error(detail)
}
function segments(path: string) {
  check(text(path) && path.length < 2048, "Invalid token name")
  const parts = path.split(".")
  check(parts.length <= 100 && parts.every((k, i) =>
    text(k) && k !== "__proto__" && !/[{}\/\\\u0000-\u001f]/.test(k) &&
      (!k.includes("$") || k === "$root" && i === parts.length - 1)), "Invalid token path " + path)
  return parts
}
function validate(plan: Plan) {
  check(plan && plan.version === 1 && text(plan.collection), "Expected Loom Figma plan version 1")
  check(Array.isArray(plan.variables) && plan.variables.length, "No variables to publish")
  check(Array.isArray(plan.modes) && plan.modes.length && plan.modes.every(m => text(m.name)) &&
    new Set(plan.modes.map(m => m.name)).size === plan.modes.length, "Expected unique mode names")
  const byPath = new Map<string, FigmaVariable>()
  const names = new Set<string>()
  const kinds = new Map([["color", "COLOR"], ["dimension", "FLOAT"], ["number", "FLOAT"], ["fontWeight", "FLOAT"], ["fontFamily", "STRING"]])
  for (const row of plan.variables) {
    const parts = segments(row.path)
    if (parts[parts.length - 1] === "$root") parts.pop()
    check(text(row.name) && row.name === parts.join("/") && !names.has(row.name), "Conflicting Figma name " + row.name)
    check(typeof row.description === "string" && kinds.get(row.tokenType) === row.type && kinds.has(row.tokenType) &&
      Array.isArray(row.values) && row.values.length === plan.modes.length, "Invalid variable " + row.name)
    byPath.set(row.path, row)
    names.add(row.name)
  }
  // Apply dependencies first. The graph can differ between modes.
  return plan.modes.map((mode, index) => {
    const complete = new Set<string>()
    const pending = new Set<string>()
    const order: FigmaVariable[] = []
    function visit(row: FigmaVariable) {
      if (complete.has(row.path)) return
      check(!pending.has(row.path) && pending.size < 512, "Circular or too-deep alias at " + row.path)
      pending.add(row.path)
      const value = row.values[index]
      if (value && typeof value === "object" && "alias" in value) {
        const target = byPath.get(value.alias)
        check(target && target.type === row.type && target.tokenType === row.tokenType, "Invalid alias at " + row.path)
        visit(target)
      } else {
        const valid = row.type === "COLOR" ? value && typeof value === "object" &&
          [value.r, value.g, value.b, value.a].every(channel) : row.type === "FLOAT" ? finite(value) : text(value)
        check(valid, "Invalid " + row.type + " value for " + row.path + " in " + mode.name)
      }
      pending.delete(row.path)
      complete.add(row.path)
      order.push(row)
    }
    for (const row of plan.variables) visit(row)
    return order
  })
}

function comparable(value: StoredValue | undefined) {
  if (typeof value === "object" && "id" in value) return ["alias", value.id]
  if (typeof value === "object" && "r" in value) return ["rgba", value.r, value.g, value.b, value.a ?? 1].map(round)
  return round(value)
}
function round(v: unknown) { return finite(v) ? Math.round(v * 1e6) / 1e6 : v }
function snapshot(v: Variable) {
  return JSON.stringify([v.name, v.resolvedType, v.description,
    Object.keys(v.valuesByMode).sort().map(k => [k, comparable(v.valuesByMode[k])])])
}
function marker(v: Variable): { path: string; tokenType: string; state: string } | undefined {
  const value = v.getPluginData(tag)
  return value ? JSON.parse(value) : undefined
}

async function prepare(host: Host, plan: Plan) {
  const order = validate(plan)
  const [collections, variables] = await Promise.all([host.getLocalVariableCollectionsAsync(), host.getLocalVariablesAsync()])
  const possible = collections.filter(c => c.name === plan.collection)
  check(possible.length <= 1, "Ambiguous collection. Use a unique collection name.")
  const existing = possible[0]
  const local = variables.filter(v => v.variableCollectionId === existing?.id)
  const indexed = new Map(local.map(v => [v.name, v]))
  check(indexed.size === local.length, "Local variables have duplicate names")
  const modes = new Map(existing?.modes.map(m => [m.name, m.modeId]))
  const expected = new Set(plan.modes.map(m => m.name))
  if (existing) {
    check(existing.getPluginData(tag) === JSON.stringify([existing.name, existing.modes.map(m => [m.name, m.modeId])]),
      "Unmanaged collection or locally edited modes. Choose another collection or reconcile first.")
    check(existing.modes.every(m => expected.has(m.name)), "The plan would omit existing modes. Export all modes.")
  }
  const created: string[] = [], updated: string[] = [], unchanged: string[] = []
  const retained = new Set(indexed.keys())
  const addedModes = plan.modes.filter(m => !modes.has(m.name)).map(m => m.name)
  const paths = new Map<string, Variable>()
  const variablesByPath = new Map(plan.variables.map(row => [row.path, row]))
  for (const v of local) {
    const info = marker(v)
    if (info && variablesByPath.has(info.path))
      check(variablesByPath.get(info.path)?.name === v.name, "Local name changed for " + info.path)
  }
  for (const row of plan.variables) {
    const v = indexed.get(row.name)
    if (!v) { created.push(row.name); continue }
    retained.delete(v.name)
    const info = marker(v)
    check(info && info.path === row.path && info.tokenType === row.tokenType && v.resolvedType === row.type,
      "Cannot adopt or change the type of " + row.name)
    check(info.state === snapshot(v), "Local edits detected on " + row.name + ". Export and reconcile them first.")
    paths.set(row.path, v)
    const changed = v.description !== row.description || row.values.some((value, i) => {
      const modeId = modes.get(plan.modes[i]!.name)
      if (!modeId) return true
      const old = v.valuesByMode[modeId]
      if (typeof value === "object" && "alias" in value) {
        const target = indexed.get(variablesByPath.get(value.alias)!.name)
        return !target || !old || typeof old !== "object" || !("id" in old) || old.id !== target.id
      }
      return JSON.stringify(comparable(value)) !== JSON.stringify(comparable(old))
    })
    if (changed) updated.push(row.name)
    else unchanged.push(row.name)
  }
  check(!existing || !addedModes.length || !retained.size, "Adding modes would affect variables outside the plan.")
  const review = { collection: plan.collection, newCollection: !existing, addedModes, created, updated, unchanged,
    retained: [...retained], issues: plan.issues, styles: plan.styles.map(s => s.name) }
  const state = JSON.stringify([plan, existing?.id, existing?.getPluginData(tag), local.map(v => [v.id, snapshot(v)]).sort(), review])
  return { order, existing, paths, modes, review, state }
}

export async function preview(host: Host, plan: Plan) {
  const { review, state } = await prepare(host, plan)
  return { review, state }
}

export async function publish(host: Host, plan: Plan, reviewedState: string) {
  const draft = await prepare(host, plan)
  check(draft.state === reviewedState, "Figma changed since the preview. Review again.")
  const { paths, modes, existing, order, review } = draft
  if (existing && !review.created.length && !review.updated.length && !review.addedModes.length) return review
  const created: Variable[] = [], added: string[] = []
  const backups = new Map<Variable, { values: Record<string, StoredValue>; description: string; data: string }>()
  const collection = existing ?? host.createVariableCollection(plan.collection)
  const prior = collection.getPluginData(tag)
  try {
    if (!existing) {
      const first = plan.modes[0]!.name
      collection.renameMode(collection.defaultModeId, first)
      modes.set(first, collection.defaultModeId)
    }
    for (const v of paths.values()) {
      backups.set(v, { values: { ...v.valuesByMode }, description: v.description, data: v.getPluginData(tag) })
    }
    for (const { name } of plan.modes) if (!modes.has(name)) {
      const id = collection.addMode(name)
      added.push(id)
      modes.set(name, id)
    }
    const changed = new Set([...review.created, ...review.updated])
    for (const row of plan.variables) {
      if (paths.has(row.path)) continue
      const v = host.createVariable(row.name, collection, row.type)
      created.push(v)
      paths.set(row.path, v)
    }
    order.forEach((rows, i) => {
      const id = modes.get(plan.modes[i]!.name)!
      for (const row of rows) {
        if (!changed.has(row.name)) continue
        const value = row.values[i]!
        paths.get(row.path)!.setValueForMode(id, typeof value === "object" && "alias" in value
          ? host.createVariableAlias(paths.get(value.alias)!) : value)
      }
    })
    for (const row of plan.variables) {
      if (!changed.has(row.name)) continue
      const v = paths.get(row.path)!
      v.description = row.description
      v.setPluginData(tag, JSON.stringify({ path: row.path, tokenType: row.tokenType, state: snapshot(v) }))
    }
    collection.setPluginData(tag, JSON.stringify([collection.name, collection.modes.map(m => [m.name, m.modeId])]))
    return review
  } catch (error) {
    try {
      if (!existing) collection.remove()
      else {
        for (const [v, backup] of backups) {
          for (const [id, value] of Object.entries(backup.values)) v.setValueForMode(id, value)
          v.description = backup.description
          v.setPluginData(tag, backup.data)
        }
        for (const variable of created.reverse()) variable.remove()
        for (const id of added.reverse()) collection.removeMode(id)
        collection.setPluginData(tag, prior)
      }
    } catch {
      throw new Error("Figma could not fully roll back the edit. Use Undo and inspect the collection.")
    }
    throw error
  }
}

// Import structured local data only. Unlabelled floats are ambiguous, so the
// operator chooses the interpretation. Omit an entire variable if any mode fails.
export async function exportCollection(host: Host, id: string, floats: "number" | "dimension") {
  const collection = (await host.getLocalVariableCollectionsAsync()).find(c => c.id === id)
  check(collection, "Select a local collection")
  check(floats === "dimension" || floats === "number", "Choose how to read untagged floats")
  const local = (await host.getLocalVariablesAsync()).filter(v => v.variableCollectionId === id)
  const byId = new Map(local.map(v => [v.id, v]))
  const paths = new Map<string, string>()
  const types = new Map<string, string>()
  const issues = new Map<string, string>()
  const seen = new Set<string>()
  const parents = new Set<string>()
  for (const v of local) {
    const info = marker(v)
    const path = info?.path ?? v.name.replace(/\//g, ".")
    if (!info && v.name.includes(".")) { issues.set(v.id, "Ambiguous literal dot in name"); continue }
    try { segments(path) } catch { issues.set(v.id, "Invalid token name"); continue }
    check(!seen.has(path), "Two variables export to the same path " + path)
    seen.add(path)
    const type = info?.tokenType ?? (v.resolvedType === "COLOR" ? "color" : v.resolvedType === "FLOAT" ? floats : undefined)
    if (!type) { issues.set(v.id, "No standard DTCG mapping for untyped " + v.resolvedType); continue }
    paths.set(v.id, path)
    types.set(v.id, type)
    const parts = path.split(".")
    while (parts.length > 1) { parts.pop(); parents.add(parts.join(".")) }
  }
  for (const [id, path] of paths) if (parents.has(path)) paths.set(id, path + ".$root")
  const valid = new Map<string, unknown[]>()
  function resolve(v: Variable, i: number, stack: Set<string>): unknown {
    if (valid.get(v.id)?.[i] !== undefined) return valid.get(v.id)![i]
    check(!stack.has(v.id) && stack.size < 512, "Circular alias")
    check(paths.has(v.id), "Unsupported reference")
    stack.add(v.id)
    const val = v.valuesByMode[collection!.modes[i]!.modeId]
    const type = types.get(v.id)
    let converted: unknown
    if (val && typeof val === "object" && "id" in val) {
      const target = byId.get(val.id)
      check(target && types.get(target.id) === type, "Cross-collection or cross-type alias")
      resolve(target, i, stack)
      converted = "{" + paths.get(target.id) + "}"
    } else if (val && typeof val === "object" && "r" in val) {
      check([val.r, val.g, val.b, val.a ?? 1].every(channel), "Invalid sRGB channels")
      converted = { colorSpace: "srgb", components: [val.r, val.g, val.b], alpha: val.a ?? 1 }
    } else if (finite(val)) converted = type === "dimension" ? { value: val, unit: "px" } : val
    else if (typeof val === "string" && type === "fontFamily" && text(val)) converted = val
    else throw new Error("Missing or unsupported value")
    const row = valid.get(v.id) ?? []
    row[i] = converted
    valid.set(v.id, row)
    stack.delete(v.id)
    return converted
  }
  for (const v of local) if (paths.has(v.id)) {
    try { collection.modes.forEach((_, i) => resolve(v, i, new Set())) }
    catch (error) { issues.set(v.id, (error as Error).message) }
  }
  // An alias target may have failed in a different mode.
  let dirty = true
  while (dirty) {
    dirty = false
    for (const v of local) if (!issues.has(v.id)) for (const value of Object.values(v.valuesByMode)) {
      if (typeof value === "object" && "id" in value && issues.has(value.id)) {
        issues.set(v.id, "Alias target is incomplete")
        dirty = true
      }
    }
  }
  const contexts: Record<string, unknown[]> = Object.create(null)
  const emitted = new Set<string>()
  const rows = local.filter(v => !issues.has(v.id)).sort((a, b) => a.name < b.name ? -1 : a.name === b.name ? 0 : 1)
  check(rows.length, "No portable tokens in this collection")
  for (const [i, mode] of collection.modes.entries()) {
    check(text(mode.name) && !own(contexts, mode.name), "Expected distinct mode names")
    const root: Record<string, unknown> = Object.create(null)
    for (const v of rows) {
      const path = paths.get(v.id)!
      let parent = root
      const parts = segments(path)
      const key = parts.pop()!
      for (const part of parts) {
        if (!own(parent, part)) parent[part] = Object.create(null)
        parent = parent[part] as Record<string, unknown>
        check(!own(parent, "$value"), "Conflicting group " + path)
      }
      check(!own(parent, key), "Conflicting token " + path)
      parent[key] = { $type: types.get(v.id), $value: valid.get(v.id)![i], $description: v.description,
        $extensions: { "dev.loom.figma": { variableId: v.id, collectionId: id } } }
      emitted.add(path)
    }
    contexts[mode.name] = [root]
  }
  const fallback = collection.modes.find(m => m.modeId === collection.defaultModeId)!.name
  return { count: emitted.size, issues: [...issues].map(([key, reason]) => ({ name: byId.get(key)!.name, reason })),
    resolver: { version: "2025.10", modifiers: { mode: { contexts, default: fallback } },
      resolutionOrder: [{ $ref: "#/modifiers/mode" }] } }
}
