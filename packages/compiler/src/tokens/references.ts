import { collectDefinitions, type Definition, type Layer } from "./dtcg.js"
import { calculate } from "./math.js"
import { modifierOf, parseModifier, transformValue, type Modifier } from "./modifiers.js"
import { atPath, compare, fields, invalid, pointerParts, record, splitPath, type ObjectMap } from "./paths.js"
import { asHex, childType, finite, srgb, tokenType, validateValue, type TokenType } from "./values.js"

export interface ResolvedToken extends Definition {
  type: TokenType
  value: unknown
  references: string[]
  dependents: string[]
  // DTCG representation of the expression, retaining aliases in composite fields.
  expression: unknown
  modifier?: Modifier
}

export interface Graph {
  tree: ObjectMap
  tokens: Map<string, ResolvedToken>
  layers: Layer[]
}

export function reference(value: unknown, where: string) {
  if (typeof value === "string" && /^\{[^{}]+\}$/.test(value)) {
    const path = value.slice(1, -1)
    splitPath(path)
    return { path, property: [] as string[] }
  }
  if (record(value) && Object.hasOwn(value, "$ref")) {
    fields(value, ["$ref"], where)
    if (typeof value.$ref !== "string") invalid("Invalid $ref", where)
    const parts = pointerParts(value.$ref, where)
    const i = parts.indexOf("$value")
    if (i < 1) invalid("Value references must target a token's $value", where, "LOOM021")
    const path = parts.slice(0, i).join(".")
    if (splitPath(path).length !== i) invalid("Invalid dotted JSON pointer segment", where)
    return { path, property: parts.slice(i + 1) }
  }
}

function normalizeStudio(v: unknown, type: TokenType | undefined, resolve: (name: string) => unknown, where: string) {
  if (type === "color" && typeof v === "string" && v.startsWith("#")) {
    return srgb(/^#[\da-f]{3,4}$/i.test(v) ? "#" + v.slice(1).replace(/./g, "$&$&") : v)
  }
  if (type === "fontWeight" && typeof v === "string") {
    return /^\d+$/.test(v) ? Number(v) : v.trim().toLowerCase().replace(/ +/g, "-")
  }
  if ((type === "dimension" || type === "duration" || type === "number") && (finite(v) || typeof v === "string")) {
    const q = calculate(String(v), resolve, where)
    if (type === "number") {
      if (q.unit === "%") return q.value / 100
      if (q.unit) invalid("Expected a unitless number", where)
      return q.value
    }
    return { value: q.value, unit: q.unit ?? (type === "dimension" ? "px" : "ms") }
  }
  if (type === "shadow" && record(v) && ("x" in v || "y" in v)) {
    const { x, y, type: style, ...rest } = v
    if (style !== undefined && style !== "dropShadow" && style !== "innerShadow")
      invalid("Unsupported shadow " + String(style), where)
    return { ...rest, offsetX: x, offsetY: y, ...(style === "innerShadow" && { inset: true }) }
  }
  return v
}

interface Pair { value: unknown; expression: unknown }

function evaluateToken(path: string, raw: unknown, type: TokenType | undefined, studio: boolean | undefined,
  modifier: Modifier | undefined, read: (name: string) => ResolvedToken) {
  let wholeAlias = false
  function evaluate(raw: unknown, expected: TokenType | undefined, key: string, depth = 0): Pair {
    if (depth > 100) invalid("Value nesting limit exceeded", key)
    const alias = reference(raw, key)
    if (alias) {
      const target = read(alias.path)
      if (!alias.property.length) {
        if (expected && expected !== target.type)
          invalid("Expected " + expected + ", got " + target.type + " from " + alias.path, key, "LOOM022")
        if (depth === 0) { type = target.type; wholeAlias = true }
        return { value: target.value, expression: raw }
      }
      return { value: atPath(target.value, alias.property, key), expression: raw }
    }
    const node = studio ? normalizeStudio(raw, expected, name => read(name).value, key) : raw
    if (Array.isArray(node)) {
      const items = node.map((item, i) => evaluate(item,
        expected === "shadow" || expected === "gradient" || expected === "dimension" ? expected : childType(expected, String(i)),
        key + "." + i, depth + 1))
      return { value: items.map(p => p.value), expression: items.map(p => p.expression) }
    }
    if (record(node)) {
      const items = Object.entries(node).map(([field, entry]) => [field,
        evaluate(entry, childType(expected, field), key + "." + field, depth + 1)] as const)
      return { value: Object.fromEntries(items.map(([k, p]) => [k, p.value])),
        expression: Object.fromEntries(items.map(([k, p]) => [k, p.expression])) }
    }
    return { value: node, expression: node }
  }

  const result = evaluate(raw, type, path)
  if (!type) invalid("Missing $type. Supply it on the token, a group or a referenced token", path, "LOOM022")
  // A whole-token reference already passed validation for the exact same type.
  if (!wholeAlias) validateValue(type, result.value, path)
  if (modifier) {
    result.value = transformValue(result.value, type, modifier, read, path)
    validateValue(type, result.value, path)
    // DTCG has no arithmetic expression type. A portable snapshot must
    // carry the transformed result instead of a misleading input alias.
    result.expression = result.value
  }
  return { ...result, type }
}

// Live field previews reuse the resolved graph. Visit only upstream inputs
// to detect drafts that would create a new cycle. Review still checks the
// complete source overlay and every context before any write.
export function previewValue(graph: Graph, draft: { path: string; type: string; value: unknown; modifier?: Modifier }) {
  const { path } = draft
  splitPath(path)
  const type = tokenType(draft.type, path)
  const modifier = draft.modifier === undefined ? undefined : parseModifier(draft.modifier, path)
  const checked = new Set<string>()
  const read = (name: string): ResolvedToken => {
    const queue = [name]
    for (const id of queue) {
      if (checked.has(id)) continue
      const token = graph.tokens.get(id)
      if (id === path || token?.origin === path) invalid("Circular alias through " + id, path, "LOOM021")
      if (!token) invalid("Unknown token " + id, path, "LOOM021")
      checked.add(id)
      for (const input of token.references) queue.push(input)
    }
    return graph.tokens.get(name)!
  }
  const { value } = evaluateToken(path, draft.value, type, graph.layers.some(l => l.studio), modifier, read)
  return { path, value, hex: asHex(value) }
}

export function resolveTokens(layers: Layer[]): Graph {
  const { tree, definitions } = collectDefinitions(layers)
  const tokens = new Map<string, ResolvedToken>()
  const pending = new Set<string>()

  function visit(path: string): ResolvedToken {
    const cached = tokens.get(path)
    if (cached) return cached
    const chain = () => [...pending, path].join(" → ")
    if (pending.has(path)) invalid("Circular alias " + chain(), path, "LOOM021")
    if (pending.size > 512) invalid("Alias chain exceeds 512 tokens", path)
    const d = definitions.get(path)
    if (!d) {
      const suggestion = definitions.has(path + ".$root") ? ". Reference {" + path + ".$root} explicitly" : ""
      invalid("Unknown token in " + chain() + suggestion, [...pending].at(-1) ?? path, "LOOM021")
    }
    pending.add(path)
    const refs = new Set<string>()
    function read(name: string) {
      refs.add(name)
      return visit(name)
    }
    const modifier = modifierOf(d.extensions, path)
    const result = evaluateToken(path, d.raw, d.type, d.layer.studio, modifier, read)
    pending.delete(path)
    const token: ResolvedToken = { ...d, ...result, ...(modifier && { modifier }), references: [...refs].sort(compare), dependents: [] }
    tokens.set(path, token)
    return token
  }

  const paths = [...definitions.keys()].sort(compare)
  for (const path of paths) visit(path)
  for (const path of paths) {
    const token = tokens.get(path)!
    for (const ref of token.references) tokens.get(ref)!.dependents.push(path)
    // An inherited leaf is affected by edits to its source. Its raw value
    // is still a copy of that expression, not an alias to the source token.
    if (token.origin !== path && !token.references.includes(token.origin))
      tokens.get(token.origin)?.dependents.push(path)
  }
  return { tree, tokens, layers }
}

export function affected(graph: Graph, path: string | string[]) {
  const found = new Set(typeof path === "string" ? [path] : path)
  for (const id of found) for (const child of graph.tokens.get(id)?.dependents ?? []) found.add(child)
  return [...found].sort(compare)
}
