import {
  asObject, atPath, fields, invalid, own, pointerParts, record, segment, splitPath, type ObjectMap,
} from "./paths.js"
import { tokenType, type TokenType } from "./values.js"

export interface Layer {
  set: string
  file: string
  data: ObjectMap
  studio?: boolean
  sourceOnly?: boolean
  editable?: boolean
  slot?: number
}

export interface Definition {
  path: string
  type?: TokenType
  raw: unknown
  description?: string
  team?: string
  deprecated?: boolean | string
  extensions?: ObjectMap
  layer: Layer
  origin: string
  originalType?: string
  overrides: string[]
}

const studioTypes: Record<string, TokenType> = {
  spacing: "dimension", borderRadius: "dimension", sizing: "dimension", borderWidth: "dimension",
  fontSizes: "dimension", letterSpacing: "dimension", paragraphSpacing: "dimension", paragraphIndent: "dimension",
  lineHeights: "number", opacity: "number", fontFamilies: "fontFamily", fontWeights: "fontWeight",
  boxShadow: "shadow", bezier: "cubicBezier",
}

function metadata(node: ObjectMap, path: string) {
  if (node.$description !== undefined && typeof node.$description !== "string")
    invalid("$description must be a string", path)
  if (node.$deprecated !== undefined && typeof node.$deprecated !== "boolean" && typeof node.$deprecated !== "string")
    invalid("$deprecated must be a boolean or replacement guidance", path)
  if (node.$extensions !== undefined) asObject(node.$extensions, path)
}

const metaKeys = ["$type", "$description", "$deprecated", "$extensions"]
const tokenFields = ["$value", ...metaKeys]
const groupFields = [...metaKeys, "$extends", "$ref", "$schema"]
const child = (key: string) => !key.startsWith("$") || key === "$root"
const leaf = (node: ObjectMap) => Object.hasOwn(node, "$value")

// Only this Loom extension participates in team lookup. Other extension
// payloads are passed through as supplied, including on inherited groups.
function owner(node: ObjectMap, inherited?: string) {
  const data = record(node.$extensions) && node.$extensions["dev.loom.ownership"]
  return record(data) && typeof data.team === "string" && data.team.trim() ? data.team.trim() : inherited
}

// Each leaf retains the exact layer that contributed it. A group can contain
// children from different files or inherited groups.
export function collectDefinitions(layers: Layer[]) {
  const sources = new WeakMap<ObjectMap, { layer: Layer; origin: string; originalType?: string }>()
  const histories = new Map<string, string | string[]>()
  let hasInheritance = false
  function normalize(group: ObjectMap, layer: Layer, prefix = "", depth = 0): ObjectMap {
    if (depth > 100) invalid("Token nesting limit exceeded", layer.file)
    const result: ObjectMap = Object.create(null)
    for (const [name, raw] of Object.entries(group)) {
      if (!child(name)) {
        if (!groupFields.includes(name)) invalid("Unsupported group key " + name, prefix || layer.file)
        if (name === "$extends" || name === "$ref") hasInheritance = true
        result[name] = raw
        continue
      }
      const path = prefix ? prefix + "." + name : name
      if (!layer.studio) segment(name, path, true)
      const parts = layer.studio ? splitPath(name) : []
      const key = parts.pop() ?? name
      let parent = result
      for (const part of parts) {
        if (!Object.hasOwn(parent, part)) parent[part] = Object.create(null)
        parent = asObject(parent[part], path)
        if (leaf(parent)) invalid("A token cannot also have children. Use $root", path)
      }
      const node = asObject(raw, path)
      const legacy = layer.studio && Object.hasOwn(node, "value") &&
        (typeof node.type === "string" || typeof node.$type === "string")
      if (leaf(node) || legacy) {
        if (Object.hasOwn(parent, key)) invalid("Duplicate token or group " + path, layer.file)
        if (legacy && leaf(node)) invalid("Ambiguous token value", path)
        const original = layer.studio ? (node.$type ?? node.type) : undefined
        let token = node
        if (layer.studio) {
          const type = typeof original === "string" && Object.hasOwn(studioTypes, original) ? studioTypes[original] : original
          const extra = Object.fromEntries(Object.entries(node).filter(([k]) =>
            ![...metaKeys, "$value", "value", "type", "description", "extensions"].includes(k)))
          const extensions = node.$extensions ?? node.extensions
          if (extensions !== undefined) asObject(extensions, path)
          token = {
            $value: legacy ? node.value : node.$value,
            ...(type !== undefined && { $type: type }),
            ...((node.$description ?? node.description) !== undefined && { $description: node.$description ?? node.description }),
            ...(node.$deprecated !== undefined && { $deprecated: node.$deprecated }),
            ...((extensions || Object.keys(extra).length) && {
              $extensions: { ...asObject(extensions ?? {}, path), ...(Object.keys(extra).length && { "studio.tokens.original": extra }) },
            }),
          }
        }
        fields(token, tokenFields, path)
        metadata(token, path)
        const extensions = token.$extensions as ObjectMap | undefined
        if (extensions?.["studio.tokens.modify"] !== undefined || layer.studio && node.modify !== undefined)
          invalid("Use $extensions[\"studio.tokens\"].modify for color modifiers", path, "LOOM022")
        const loom = extensions?.["dev.loom.tokens"]
        const source = record(loom) && loom.sourceOnly === true ? { ...layer, sourceOnly: true } : layer
        if (token.$type !== undefined) tokenType(token.$type, path)
        sources.set(token, { layer: source, origin: path, ...(typeof original === "string" && { originalType: original }) })
        const history = histories.get(path)
        if (history === undefined) histories.set(path, layer.set)
        else if (typeof history === "string") histories.set(path, [history, layer.set])
        else history.push(layer.set)
        parent[key] = token
      } else {
        if (key === "$root") invalid("$root must be a token", path)
        const group = normalize(node, layer, path, depth + 1)
        if (Object.hasOwn(parent, key)) {
          const existing = asObject(parent[key], path)
          if (leaf(existing)) invalid("A token cannot also have children. Use $root", path)
          merge(existing, group, true)
        } else parent[key] = group
      }
    }
    metadata(result, prefix || layer.file)
    if (result.$type !== undefined) tokenType(result.$type, prefix || layer.file)
    return result
  }

  function merge(target: ObjectMap, override: ObjectMap, strict = false) {
    for (const [key, value] of Object.entries(override)) {
      const current = own(target, key)
      if (child(key) && record(current) && record(value) && !leaf(current) && !leaf(value))
        merge(current, value, strict)
      else if (strict && current !== undefined) invalid("Conflicting token " + key)
      else target[key] = value
    }
    return target
  }
  const combined: ObjectMap = Object.create(null)
  for (const layer of layers) merge(combined, normalize(layer.data, layer))
  const visiting = new Set<ObjectMap>()
  const cache = new Map<ObjectMap, ObjectMap>()
  // Groups are copied on inheritance. Leaf identity is preserved for source links.
  function copy(group: ObjectMap): ObjectMap {
    return Object.fromEntries(Object.entries(group).map(([k, v]) =>
      [k, child(k) && record(v) && !leaf(v) ? copy(v) : v]))
  }
  function expand(node: ObjectMap, name: string): ObjectMap {
    if (visiting.has(node)) invalid("Circular group inheritance at " + name, name, "LOOM021")
    const cached = cache.get(node)
    if (cached) return cached
    visiting.add(node)
    const parent = node.$extends ?? node.$ref
    const here: ObjectMap = Object.create(null)
    if (node.$ref !== undefined && node.$extends !== undefined) invalid("Ambiguous group reference", name)
    for (const [key, v] of Object.entries(node)) {
      if (key === "$extends" || key === "$ref") continue
      here[key] = child(key) && record(v) && !leaf(v) ? expand(v, name + "." + key) : v
    }
    let collected = here
    if (parent !== undefined) {
      if (typeof parent !== "string") invalid("Invalid group reference", name)
      const parts = parent.startsWith("#/") ? pointerParts(parent, name)
        : /^\{[^{}]+\}$/.test(parent) ? splitPath(parent.slice(1, -1)) : invalid("Invalid $extends", name)
      if (parts.some(p => p.startsWith("$"))) invalid("Extend a group, not metadata", name)
      const target = asObject(atPath(combined, parts, name), name)
      if (leaf(target)) invalid("Cannot extend a token " + parent, name)
      collected = merge(copy(expand(target, parts.join("."))), here)
    }
    visiting.delete(node)
    cache.set(node, collected)
    return collected
  }
  const tree = hasInheritance ? expand(combined, "tokens") : combined
  const definitions = new Map<string, Definition>()
  function visit(group: ObjectMap, prefix: string, inherited?: TokenType, deprecated?: boolean | string, ownerTeam?: string) {
    const type = group.$type === undefined ? inherited : tokenType(group.$type, prefix)
    const retired = (group.$deprecated ?? deprecated) as boolean | string | undefined
    const team = owner(group, ownerTeam)
    // Swift strings use canonical equivalence. Catch collisions after merging
    // layers, including differently encoded parts of a dotted path.
    const names = new Set<string>()
    for (const [name, raw] of Object.entries(group)) {
      if (!child(name)) continue
      const path = prefix ? prefix + "." + name : name
      const identity = name.normalize("NFC")
      if (names.has(identity)) invalid("Token names collide after Unicode normalization", path)
      names.add(identity)
      const node = asObject(raw, path)
      if (!leaf(node)) { visit(node, path, type, retired, team); continue }
      const source = sources.get(node)!
      const history = histories.get(path)
      definitions.set(path, {
        ...source, path, raw: node.$value,
        type: node.$type === undefined ? type : tokenType(node.$type, path),
        description: node.$description as string | undefined,
        team: owner(node, team),
        deprecated: (node.$deprecated ?? retired) as boolean | string | undefined,
        extensions: node.$extensions as ObjectMap | undefined,
        overrides: Array.isArray(history) ? history.slice(0, -1) : [],
      })
    }
  }
  visit(tree, "")
  return { tree, definitions }
}
