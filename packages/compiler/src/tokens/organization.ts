import { basename, dirname, join } from "node:path"
import type { Library } from "./library.js"
import type { Status } from "./sets.js"
import { asObject, fields, hash, invalid, pointerParts, string, type ObjectMap } from "./paths.js"

export type StructureEdit =
  | { action: "order"; order: string[] }
  | { action: "theme"; axis: string; name: string; operation: "create" | "update" | "remove"
      copyFrom?: string; states?: Record<string, Status>; sources?: string[]; makeDefault?: boolean }
  | { action: "addSet"; name: string }
  | { action: "addModifier"; name: string; contexts: string[]; default: string }

type ThemeEdit = Extract<StructureEdit, { action: "theme" }>
type Theme = { axis: string; name: string; isDefault?: boolean; states?: Record<string, Status>; sources?: string[]; inline?: number }
interface Management {
  order: string[]
  themes: Theme[]
  addSet: boolean
  format: "resolver" | "tokens-studio"
}

function data(lib: Library) {
  return lib.documents.files.get(lib.file)!.data
}

function steps(lib: Library) {
  const root = data(lib)
  return (root.resolutionOrder as ObjectMap[]).map(entry => {
    if (typeof entry.$ref === "string") {
      const [group, name] = pointerParts(entry.$ref, lib.file)
      return { entry, name: name!, node: asObject(asObject(root[group!], lib.file)[name!], name!) }
    }
    return { entry, name: string(entry.name, lib.file), node: entry }
  })
}

function studioParts(lib: Library) {
  const root = data(lib)
  const split = basename(lib.file) === "$metadata.json"
  const file = split ? join(dirname(lib.file), "$themes.json") : lib.file
  const bundle = lib.documents.files.get(file)?.data
  return { file, split, bundle, root }
}

function group(t: ObjectMap) { return t.group || "theme" }

export function management(lib: Library): Management | undefined {
  if (lib.format === "resolver") {
    const ordered = steps(lib)
    const themes: Theme[] = []
    for (const axis of lib.axes) {
      const modifier = ordered.find(step => step.name === axis.name)!.node
      const contexts = asObject(modifier.contexts, axis.name)
      for (const name of axis.options) {
        const entries = contexts[name] as ObjectMap[]
        const sources = entries.flatMap(row => typeof row.$ref === "string" ? [row.$ref] : [])
        themes.push({ axis: axis.name, name, isDefault: axis.default === name, sources, inline: entries.length - sources.length })
      }
    }
    return { order: ordered.map(s => s.name), themes, addSet: true, format: "resolver" }
  }
  if (lib.format !== "tokens-studio") return
  const { split, bundle } = studioParts(lib)
  const themes = ((bundle?.$themes ?? []) as ObjectMap[]).map(t => ({ axis: String(group(t)), name: String(t.name),
    states: t.selectedTokenSets as Record<string, Status> }))
  return { order: lib.sources.map(s => s.set), themes, addSet: !split, format: "tokens-studio" }
}

function newName(name: string) {
  string(name, "name")
  if (name.startsWith("$") || name in Object.prototype || /[\u0000-\u001f]/.test(name))
    invalid("Choose a non-reserved name", name)
}

function resolverTheme(lib: Library, edit: ThemeEdit) {
  if (edit.states) invalid("Resolver contexts use sources", edit.axis)
  const { name, axis, operation } = edit
  const modifier = steps(lib).find(step => step.name === axis)?.node
  if (!modifier?.contexts) invalid("Unknown modifier", axis)
  const contexts = asObject(modifier.contexts, axis)
  const has = (key: string) => Object.hasOwn(contexts, key)
  if (operation === "create" ? has(name) : !has(name)) invalid("Expected a " + (operation === "create" ? "new" : "known") + " context", name)
  if (operation === "remove") {
    if (name === modifier.default) invalid("Choose another default before removing this context", axis)
    delete contexts[name]
    return
  }
  if (edit.copyFrom && !has(edit.copyFrom)) invalid("Unknown source context", edit.copyFrom)
  if (edit.sources !== undefined) {
    if (!Array.isArray(edit.sources)) invalid("Expected an ordered list of source references", name)
    const previous = contexts[name] as ObjectMap[] | undefined
    if (previous?.some(item => typeof item.$ref !== "string"))
      invalid("This context contains inline data. Edit its definitions directly to preserve them.", name)
    contexts[name] = edit.sources.map(value => ({ $ref: string(value, name) }))
  } else if (operation === "create") {
    const source = edit.copyFrom ? structuredClone(contexts[edit.copyFrom]) as ObjectMap[] : []
    // Keep references linked. A final editable layer is where the new mode can
    // override inherited tokens without changing the source context.
    if (!source.some(item => typeof item.$ref !== "string")) source.push({})
    contexts[name] = source
  }
  if (edit.makeDefault) modifier.default = name
}

function studioTheme(lib: Library, edit: ThemeEdit) {
  const { bundle, file } = studioParts(lib)
  if (!bundle) invalid("Create $themes.json before adding split-file themes", file)
  if (edit.sources || edit.makeDefault) invalid("Tokens Studio themes use selected set states", edit.name)
  const themes = (bundle.$themes ??= []) as ObjectMap[]
  const find = (name: string) => themes.findIndex(t => t.name === name && group(t) === edit.axis)
  const index = find(edit.name)
  if (edit.operation === "remove") {
    if (index < 0) invalid("Unknown theme", edit.name)
    themes.splice(index, 1)
    return
  }
  const updates = asObject(edit.states ?? {}, edit.name)
  if (edit.operation === "update") {
    if (index < 0) invalid("Unknown theme", edit.name)
    const theme = themes[index]!
    theme.selectedTokenSets = { ...asObject(theme.selectedTokenSets, edit.name), ...updates }
    return
  }
  if (index !== -1) invalid("Theme already exists", edit.name)
  const other = edit.copyFrom ? themes[find(edit.copyFrom)] : undefined
  if (edit.copyFrom && !other) invalid("Unknown source theme", edit.copyFrom)
  const base = other ? asObject(other.selectedTokenSets, edit.name) : {}
  const id = hash(JSON.stringify([edit.axis, edit.name])).slice(0, 32)
  if (themes.some(t => t.id === id)) invalid("Duplicate theme ID", edit.name)
  // Figma variable IDs belong to the original theme. Never copy those bindings.
  themes.push({ id, name: edit.name, group: edit.axis, selectedTokenSets: { ...base, ...updates } })
}

export function changeStructure(lib: Library, edit: StructureEdit) {
  const plan = management(lib) ?? invalid("Use a resolver or Tokens Studio bundle to manage themes and sets", lib.file)
  const root = data(lib)
  if (edit.action === "theme") {
    fields(edit, ["action", "name", "axis", "operation", "copyFrom", "states", "sources", "makeDefault"], lib.file)
    newName(edit.name)
    newName(edit.axis)
    if (!["create", "update", "remove"].includes(edit.operation)) invalid("Choose create, update or remove")
    if (edit.copyFrom !== undefined && (edit.operation !== "create" || edit.sources !== undefined))
      invalid("Copy a theme when creating one without explicit sources", edit.name)
    if (edit.makeDefault !== undefined && typeof edit.makeDefault !== "boolean") invalid("makeDefault must be a boolean")
    if (edit.operation === "remove" && (edit.makeDefault || edit.states || edit.sources)) invalid("Unexpected removal options", edit.name)
    return plan.format === "resolver" ? resolverTheme(lib, edit) : studioTheme(lib, edit)
  }
  if (edit.action === "addModifier") {
    fields(edit, ["action", "name", "contexts", "default"], lib.file)
    if (plan.format !== "resolver") invalid("Add modifiers to a DTCG resolver", lib.file)
    newName(edit.name)
    const modifiers = asObject(root.modifiers ??= {}, lib.file)
    if (plan.order.includes(edit.name) || Object.hasOwn(modifiers, edit.name) ||
        Object.hasOwn(asObject(root.sets ?? {}, lib.file), edit.name))
      invalid("A step with this name already exists", edit.name)
    if (!Array.isArray(edit.contexts) || !edit.contexts.length || new Set(edit.contexts).size !== edit.contexts.length)
      invalid("Choose distinct contexts for the modifier", edit.name)
    for (const context of edit.contexts) newName(context)
    if (!edit.contexts.includes(edit.default)) invalid("Choose a default from the new contexts", edit.name)
    modifiers[edit.name] = { default: edit.default, contexts: Object.fromEntries(edit.contexts.map(name => [name, [{}]])) }
    const pointer = encodeURIComponent(edit.name.replaceAll("~", "~0").replaceAll("/", "~1"))
    const order = root.resolutionOrder as ObjectMap[]
    order.push({ $ref: "#/modifiers/" + pointer })
    return
  }
  if (edit.action === "addSet") {
    fields(edit, ["action", "name"], lib.file)
    newName(edit.name)
    if (!plan.addSet) invalid("Declare the new set file in $metadata.json", lib.file)
    if (plan.order.includes(edit.name)) invalid("Set already exists", edit.name)
    if (plan.format === "resolver") {
      const sets = asObject(root.sets ??= {}, lib.file)
      if (Object.hasOwn(sets, edit.name) || Object.hasOwn(asObject(root.modifiers ?? {}, lib.file), edit.name))
        invalid("Set or modifier already exists", edit.name)
      sets[edit.name] = { sources: [{}] }
      const pointer = encodeURIComponent(edit.name.replaceAll("~", "~0").replaceAll("/", "~1"))
      const order = root.resolutionOrder as ObjectMap[]
      order.push({ $ref: "#/sets/" + pointer })
    } else {
      root[edit.name] = {}
      const meta = asObject(root.$metadata ??= {}, lib.file)
      meta.tokenSetOrder = [...plan.order, edit.name]
    }
    return
  }
  fields(edit, ["action", "order"], lib.file)
  if (!Array.isArray(edit.order) || edit.order.length !== plan.order.length ||
    new Set(edit.order).size !== plan.order.length || edit.order.some(k => !plan.order.includes(k)))
    invalid("Order must contain each resolution step or set exactly once", lib.file)
  if (plan.format === "resolver") {
    const items = new Map(steps(lib).map(s => [s.name, s.entry]))
    root.resolutionOrder = edit.order.map(key => items.get(key))
  } else {
    const meta = studioParts(lib).split ? root : asObject(root.$metadata ??= {}, lib.file)
    meta.tokenSetOrder = edit.order
  }
}
