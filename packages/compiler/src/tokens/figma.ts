import type { Context } from "./sets.js"
import type { Library } from "./library.js"
import { reference, type Graph, type ResolvedToken } from "./references.js"
import { asObject, compare, invalid, record, splitPath } from "./paths.js"
import { asHex, finite, pixels, weight } from "./values.js"

type VariableType = "COLOR" | "FLOAT" | "STRING"
type Value = number | string | { r: number; g: number; b: number; a: number } | { alias: string }
export interface FigmaVariable {
  path: string
  name: string
  tokenType: string
  type: VariableType
  description: string
  values: Value[]
}

function variable(token: ResolvedToken, rootFontSize?: number): { type: VariableType; value: Value } | undefined {
  const v = token.value
  switch (token.type) {
    case "color": {
      if (!asHex(v)) return
      const color = asObject(v, token.path)
      const channels = color.components as number[]
      return { type: "COLOR", value: { r: channels[0]!, g: channels[1]!, b: channels[2]!,
        a: finite(color.alpha) ? color.alpha : 1 } }
    }
    case "dimension": {
      if (record(v) && v.unit === "rem" && !rootFontSize) return
      return { type: "FLOAT", value: pixels(v, rootFontSize, token.path) }
    }
    case "number": return { type: "FLOAT", value: v as number }
    case "fontWeight": return { type: "FLOAT", value: weight(v) }
    case "fontFamily": if (typeof v === "string") return { type: "STRING", value: v }
  }
}

function styleMapping(token: ResolvedToken, rootFontSize?: number) {
  const size = (v: unknown) => pixels(v, rootFontSize, token.path)
  try {
    if (token.type === "typography") {
      const t = asObject(token.value, token.path)
      if (typeof t.fontFamily !== "string") return "Select a single font family for Figma"
      if (!finite(t.lineHeight) || t.lineHeight <= 0 || size(t.fontSize) <= 0) return "Expected a positive size and line height"
      return { type: "TEXT" as const, family: t.fontFamily, weight: weight(t.fontWeight),
        fontSize: size(t.fontSize), letterSpacing: size(t.letterSpacing), lineHeight: t.lineHeight * 100 }
    }
    if (token.type === "shadow") {
      const values = Array.isArray(token.value) ? token.value : [token.value]
      const effects = values.map(value => {
        const part = asObject(value, token.path)
        const c = asObject(part.color, token.path)
        if (!asHex(c) || size(part.blur) < 0) throw new Error("Shadow needs in-gamut sRGB and non-negative blur")
        const channels = c.components as number[]
        return { type: part.inset ? "INNER_SHADOW" as const : "DROP_SHADOW" as const,
          offset: { x: size(part.offsetX), y: size(part.offsetY) }, radius: size(part.blur), spread: size(part.spread),
          visible: true as const, blendMode: "NORMAL" as const,
          color: { r: channels[0]!, g: channels[1]!, b: channels[2]!, a: finite(c.alpha) ? c.alpha : 1 } }
      })
      return effects.length ? { type: "EFFECT" as const, effects } : "An effect style needs a shadow"
    }
    return "Gradient stops need an explicit direction and geometry"
  } catch (error) {
    return (error as Error).message
  }
}

export function figmaPlan(collection: string, modes: { name: string; context: Context; graph: Graph }[], rootFontSize?: number) {
  if (!modes.length || new Set(modes.map(m => m.name)).size !== modes.length) invalid("Expected distinct Figma modes")
  const issues: { path: string; reason: string }[] = []
  const names = new Map<string, string>()
  const rows = new Map<string, FigmaVariable>()
  const styles = []
  const paths = new Set<string>()
  for (const { graph } of modes) for (const [path, token] of graph.tokens) {
    if (!token.layer.sourceOnly) paths.add(path)
  }
  for (const path of [...paths].sort(compare)) {
    const tokens = modes.map(m => m.graph.tokens.get(path))
    if (tokens.some(t => !t || t.layer.sourceOnly || t.type !== tokens[0]?.type)) {
      issues.push({ path, reason: "Missing, reference-only or type differs across modes" })
      continue
    }
    const first = tokens[0]!
    const parts = splitPath(path)
    if (parts.at(-1) === "$root") parts.pop()
    if (!parts.length || parts.some(p => /[\/\\$]/.test(p))) {
      issues.push({ path, reason: "Unsafe or ambiguous Figma group name" })
      continue
    }
    const name = parts.join("/")
    if (names.has(name)) invalid("Figma name also used by " + names.get(name), path)
    names.set(name, path)
    const type = first.type
    if (type === "typography" || type === "shadow" || type === "gradient") {
      styles.push({ path, name, type, description: first.description,
        values: tokens.map(t => t!.value), references: tokens.map(t => t!.references),
        mappings: tokens.map(t => styleMapping(t!, rootFontSize)), descriptions: tokens.map(t => t!.description ?? "") })
      continue
    }
    const values = tokens.map(t => variable(t!, rootFontSize))
    if (values.some(v => !v)) {
      issues.push({ path, reason: "No lossless variable mapping for " + type + " with these values or units" })
      continue
    }
    rows.set(path, { name, path, tokenType: type, type: values[0]!.type, description: first.description ?? "",
      values: values.map(v => v!.value) })
    if (tokens.some(t => t!.description !== first.description))
      issues.push({ path, reason: "Variable descriptions use the first mode" })
  }
  for (const row of rows.values()) {
    modes.forEach(({ graph, name }, index) => {
      const t = graph.tokens.get(row.path)!
      const ref = reference(t.expression, row.path)
      if (ref && !ref.property.length && rows.get(ref.path)?.type === row.type) row.values[index] = { alias: ref.path }
      else if (t.modifier) issues.push({ path: row.path, reason: "Materialized " + t.modifier.type + " in " + name })
      else if (t.references.length) issues.push({ path: row.path, reason: "Resolved a reference to a literal in " + name })
    })
  }
  return { version: 1, collection, modes: modes.map(({ name, context }) => ({ name, context })),
    variables: [...rows.values()], styles, issues }
}

export function figmaLibrary(name: string, lib: Library, contexts: Context[]) {
  return figmaPlan(name, contexts.map(input => {
    const graph = lib.resolve(input)
    const name = Object.entries(graph.context).map(([k, v]) => k + "=" + v).join(" · ") || "Default"
    return { name, context: graph.context, graph }
  }), lib.options.rootFontSize)
}
