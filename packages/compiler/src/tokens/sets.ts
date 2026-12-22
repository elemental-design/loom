import { existsSync } from "node:fs"
import { dirname, isAbsolute, join, resolve } from "node:path"
import { asObject, fields, invalid, own, pointerParts, string, type Documents, type ObjectMap } from "./paths.js"
import type { Layer } from "./dtcg.js"

export type Context = Record<string, string>
export interface Axis { name: string; options: string[]; default?: string }
export type Status = "source" | "enabled" | "disabled"
export interface Plan {
  axes: Axis[]
  sources: Layer[]
  layers: (input: Context) => Layer[]
}

function local(at: string, name: string) {
  if (isAbsolute(name) || /[:?#\\]/.test(name)) invalid("Expected a relative token file", name)
  return join(dirname(at), name)
}

function ref(target: ObjectMap, where: string) {
  fields(target, ["$ref"], where)
  return string(target.$ref, where)
}

export function resolverPlan(docs: Documents, file: string, data: ObjectMap): Plan {
  if (data.version !== "2025.10") invalid("Expected resolver version 2025.10", file)
  fields(data, ["$schema", "$defs", "version", "name", "description", "sets", "modifiers",
    "resolutionOrder", "$extensions", "extensions"], file)
  if (!Array.isArray(data.resolutionOrder) || !data.resolutionOrder.length)
    invalid("Expected a non-empty resolutionOrder", file)
  const sets = asObject(data.sets ?? {}, file)
  const modifiers = asObject(data.modifiers ?? {}, file)
  const axes: Axis[] = []
  const sources: Layer[] = []
  const busy = new Set<string>()
  const resolved = new Map<string, Layer[]>()
  function set(name: string) {
    if (busy.has(name)) invalid("Circular set " + [...busy, name].join(" → "), file, "LOOM021")
    const cached = resolved.get(name)
    if (cached) return cached
    busy.add(name)
    const result = expand(asObject(own(sets, name), "sets." + name).sources, name)
    resolved.set(name, result)
    busy.delete(name)
    return result
  }
  function expand(values: unknown, name: string): Layer[] {
    if (!Array.isArray(values)) invalid("Expected an array of token sources", name)
    return values.flatMap((source, i): Layer[] => {
      const obj = asObject(source, name)
      let layer: Layer
      if (Object.hasOwn(obj, "$ref")) {
        const path = ref(obj, name)
        if (path.startsWith("#")) {
          const parts = pointerParts(path, name)
          if (parts.length !== 2 || parts[0] !== "sets") invalid("Only named sets can be used as local sources", name)
          return set(parts[1]!)
        }
        const input = docs.read(local(file, path))
        layer = { set: name, file: input.file, data: input.data, editable: true }
      } else layer = { set: name, file, data: obj, editable: true, ...(values.length > 1 && { slot: i }) }
      sources.push(layer)
      return [layer]
    })
  }
  const names = new Set<string>()
  const steps = data.resolutionOrder.map((raw, index) => {
    const where = "resolutionOrder." + index
    let node = asObject(raw, where)
    let name: string
    let kind: string
    let named = false
    if (Object.hasOwn(node, "$ref")) {
      const parts = pointerParts(ref(node, where), where)
      if (parts.length !== 2 || !["sets", "modifiers"].includes(parts[0]!)) invalid("Expected a named set or modifier", where)
      name = string(parts[1], where)
      kind = parts[0] === "sets" ? "set" : "modifier"
      node = asObject(own(kind === "set" ? sets : modifiers, name), where + "." + name)
      named = true
    } else {
      name = string(node.name, where)
      kind = string(node.type, where)
    }
    if (names.has(name)) invalid("Duplicate resolutionOrder name " + name, where)
    names.add(name)
    if (kind === "set") {
      const layers = named ? set(name) : expand(node.sources, name)
      return (_input: Context) => layers
    }
    if (kind !== "modifier") invalid("Unknown resolution step " + kind, where)
    const contexts = asObject(node.contexts, name)
    const options = Object.keys(contexts).map(value => string(value, name))
    if (!options.length) invalid("Empty context list", name)
    const fallback = node.default === undefined ? undefined : string(node.default, name)
    if (fallback !== undefined && !options.includes(fallback)) invalid("Invalid default " + fallback, name)
    axes.push({ name, options, default: fallback })
    const variants = new Map(options.map(option => [option, expand(contexts[option], name + "=" + option)]))
    return (input: Context) => variants.get(input[name]!)!
  })
  return { axes, sources, layers: input => steps.flatMap(step => step(input)) }
}

function studioTheme(value: unknown, known: Set<string>) {
  const item = asObject(value, "$themes")
  const name = string(item.name, "$themes")
  const group = item.group === undefined || item.group === "" ? "theme" : string(item.group, name)
  const states = new Map<string, Status>()
  for (const [set, status] of Object.entries(asObject(item.selectedTokenSets, name))) {
    if (!known.has(set)) invalid("Theme refers to unknown set " + set, name)
    if (status !== "disabled" && status !== "source" && status !== "enabled") invalid("Unknown set status", name + "." + set)
    states.set(set, status)
  }
  return { name, group, states }
}

// Single-file bundles carry $themes and $metadata. In a split export the
// metadata file is the entry point, with set names relative to that file.
export function studioPlan(docs: Documents, file: string, input: ObjectMap, split: boolean): Plan {
  const metadata = split ? input : asObject(input.$metadata ?? {}, "$metadata")
  const keys = Object.keys(input).filter(k => !k.startsWith("$"))
  const order = metadata.tokenSetOrder ?? (split ? undefined : keys)
  if (!Array.isArray(order) || order.some(k => typeof k !== "string" || !k.trim() || k.startsWith("$")) ||
      new Set(order).size !== order.length) invalid("Invalid tokenSetOrder", file)
  if (!split && (order.some(name => !keys.includes(name)) || keys.some(k => !order.includes(k))))
    invalid("tokenSetOrder must list every set exactly once", file)
  if (!order.length) invalid("Expected at least one set", file)
  const sources: Layer[] = order.map((name: string) => {
    if (!split) return { set: name, file, data: asObject(input[name], name), studio: true, editable: true }
    const source = docs.read(local(file, name + ".json"))
    return { set: name, file: source.file, data: source.data, studio: true, editable: true }
  })
  const themeFile = local(file, "$themes.json")
  const themes = split ? (existsSync(resolve(docs.root, themeFile)) ? docs.read(themeFile, "$themes").data.$themes : [])
    : input.$themes ?? []
  if (!Array.isArray(themes)) invalid("Expected a theme array", file)
  const groups = new Map<string, Map<string, Map<string, Status>>>()
  const known = new Set<string>(order)
  for (const raw of themes) {
    const { name, group, states } = studioTheme(raw, known)
    const options = groups.get(group) ?? new Map()
    if (options.has(name)) invalid("Duplicate theme " + name, group)
    options.set(name, states)
    groups.set(group, options)
  }
  const axes = [...groups].map(([name, choices]) => ({
    name, options: [...choices.keys()], default: [...choices.keys()][0],
  }))
  function layers(input: Context) {
    if (!groups.size) return sources
    const enabled = new Set<string>()
    const source = new Set<string>()
    for (const [group, choices] of groups) {
      for (const [name, status] of choices.get(input[group]!)!) {
        if (status === "enabled") enabled.add(name)
        if (status === "source") source.add(name)
      }
    }
    const visible = sources.filter(s => enabled.has(s.set))
    const reference = sources.filter(s => !enabled.has(s.set) && source.has(s.set))
    return [...reference.map(s => ({ ...s, sourceOnly: true })), ...visible]
  }
  return { axes, sources, layers }
}
