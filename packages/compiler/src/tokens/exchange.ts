import type { TokensDef } from "./define.js"
import { setModifier } from "./modifiers.js"
import type { Library, Selection } from "./library.js"
import { asObject, atPath, compare, invalid, json, record, putPath, splitPath, type ObjectMap } from "./paths.js"
import { verifyDef } from "./project.js"
import { resolveTokens, type Graph } from "./references.js"
import { srgb } from "./values.js"

const namespace = "dev.loom.tokens"
const length = (value: number) => ({ value, unit: "px" })

// An interchange snapshot keeps the original seed/tone design decisions alongside
// portable values. A resolved palette alone cannot reconstruct an HCT design.
export function fromLegacy(def: TokensDef): Graph {
  const palette = verifyDef(def)
  const data: ObjectMap = {
    $extensions: { [namespace]: {
      source: "loom.tokens.ts", seeds: def.seeds, contrast: def.contrast,
      collections: def.collections, themes: def.themes,
    } },
  }
  function group(name: string, type: string, source: ObjectMap, convert: (key: string) => ObjectMap) {
    const keys = Object.keys(source).sort(compare)
    if (!keys.length) return
    const parent: ObjectMap = { $type: type }
    const ancestors = new Set<string>()
    for (const key of keys) {
      const parts = splitPath(key)
      while (parts.length > 1) {
        parts.pop()
        ancestors.add(parts.join("."))
      }
    }
    for (const key of keys) putPath(parent, ancestors.has(key) ? key + ".$root" : key, convert(key))
    data[name] = parent
  }
  group("color", "color", def.colors, key => {
    const role = def.colors[key]!
    return { $value: srgb(palette.colors[key]!), $description: role.comment,
      $extensions: { [namespace]: { from: role.from, tone: role.tone } } }
  })
  for (const name of ["spacing", "radius"] as const) {
    group(name, "dimension", def[name], key => ({ $value: length(def[name][key]!) }))
  }
  group("typography", "typography", def.typography, key => {
    const style = def.typography[key]!
    return { $value: { fontFamily: style.fontFamily ?? "system-ui", fontSize: length(style.size),
      fontWeight: style.weight, lineHeight: style.line / style.size, letterSpacing: length(style.letterSpacing ?? 0) } }
  })
  return resolveTokens([{ set: "base", file: "loom.tokens.ts", data }])
}

// Group inheritance and the selected files are baked into a single portable
// document. Leave source-only tokens in DTCG so their aliases remain usable.
export function exchange(graph: Graph, resolved = false): ObjectMap {
  const data = JSON.parse(JSON.stringify(graph.tree)) as ObjectMap
  for (const [path, token] of graph.tokens) {
    const leaf = asObject(atPath(data, splitPath(path), path), path)
    leaf.$value = resolved ? token.value : token.expression
    leaf.$type = token.type
    if (token.modifier) setModifier(leaf, null, path)
    if (token.modifier || token.layer.studio && (token.originalType && token.type !== token.originalType ||
        json(token.expression) !== json(token.raw)) || token.layer.sourceOnly) {
      const ext = asObject(leaf.$extensions ?? {}, path)
      const existing = ext[namespace]
      if (!token.modifier && record(existing) && existing.sourceOnly === true && token.layer.sourceOnly) continue
      if (existing !== undefined && (!record(existing) || ["original", "originalType", "materialized", "set"].some(k => Object.hasOwn(existing, k))))
        invalid("Token has conflicting " + namespace + " metadata", path)
      leaf.$extensions = { ...ext, [namespace]: {
        ...(record(existing) ? existing : {}),
        original: token.raw, originalType: token.originalType, sourceOnly: token.layer.sourceOnly, set: token.layer.set,
        ...(token.modifier && { materialized: token.modifier }),
      } }
    }
  }
  return data
}

export function asStudio(library: Library, selection: Selection, all: boolean): ObjectMap {
  if (library.format === "tokens-studio" && all) {
    const original = library.documents.files.get(library.file)!.data
    if (library.file.split("/").at(-1) !== "$metadata.json") return original
    const themes = [...library.documents.files.entries()].find(([name]) => name.split("/").at(-1) === "$themes.json")
    return { ...Object.fromEntries(library.sources.map(s => [s.set, s.data])),
      $metadata: original, $themes: themes?.[1].data.$themes ?? [] }
  }
  const sources: ObjectMap = Object.create(null)
  const themes = []
  const names: string[] = []
  for (const input of all ? library.combinations() : [selection.context]) {
    const graph = all ? library.resolve(input) : selection
    const label = Object.entries(graph.context).map(([k, v]) => k + "=" + v).join(", ") || "base"
    const name = "loom/" + (names.length + 1)
    names.push(name)
    sources[name] = exchange(graph)
    themes.push({ id: "loom-" + names.length, name: label, group: "Loom", selectedTokenSets: { [name]: "enabled" } })
  }
  return { ...sources, $metadata: { tokenSetOrder: names }, $themes: themes }
}
