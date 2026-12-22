import { parseModifier, transformValue, type Modifier } from "./modifiers.js"
import { asObject, fields, invalid, segment, splitPath, string } from "./paths.js"
import type { Graph, ResolvedToken } from "./references.js"
import { asHex, validateValue } from "./values.js"

export interface Recipe {
  action: "generate"
  path: string
  to: string
  file: string
  slot?: number
  set: string
  operation: Modifier["type"]
  space?: Modifier["space"]
  color?: string
  steps: Array<{ name: string; value: string | number }>
}

export interface RecipeNode {
  name: string
  from?: string
  operation: Modifier["type"]
  value: string | number
  space?: Modifier["space"]
  color?: string
  mixWith?: string
}

export type GraphRecipe = Pick<Recipe, "path" | "to" | "file" | "set" | "slot"> & {
  action: "graph"
  version: 1
  revise?: true
  nodes: RecipeNode[]
}

const options = (op: string) => op === "tone" || op === "scale" ? [] : op === "mix" ? ["space", "color"] : ["space"]
const common = ["action", "path", "to", "file", "set", "slot"]

function nodes(recipe: Recipe | GraphRecipe): RecipeNode[] {
  const input = asObject(recipe, "recipe")
  if (recipe.action === "graph") {
    fields(input, [...common, "version", "nodes", "revise"], "recipe")
    if (recipe.revise !== undefined && recipe.revise !== true) invalid("Expected revise to be true", "recipe")
    if (recipe.version !== 1) invalid("Expected graph version 1", "recipe")
    if (!Array.isArray(recipe.nodes) || recipe.nodes.length < 1 || recipe.nodes.length > 256)
      invalid("Supply between 1 and 256 nodes", "recipe")
    for (const node of recipe.nodes) {
      const row = asObject(node, recipe.to)
      fields(row, ["name", "from", "operation", "value", ...options(node.operation),
        ...(node.operation === "mix" ? ["mixWith"] : [])], recipe.to)
      if (node.mixWith !== undefined && node.color !== undefined) invalid("Choose only one second input", recipe.to)
    }
    return recipe.nodes
  }
  fields(input, [...common, "operation", "steps", ...options(recipe.operation)], "recipe")
  if (recipe.action !== "generate" || !Array.isArray(recipe.steps) || recipe.steps.length < 1 || recipe.steps.length > 256)
    invalid("Generate between 1 and 256 outputs", "recipe")
  return recipe.steps.map(step => {
    fields(asObject(step, recipe.to), ["name", "value"], recipe.to)
    return { ...step, operation: recipe.operation, space: recipe.space, color: recipe.color }
  })
}

// Reconstruct from the actual expressions. A mixed group, inherited leaf,
// partial override or second root cannot safely be treated as one graph.
function reconstruct(graph: Graph, to: string, tokens: ResolvedToken[]): GraphRecipe | undefined {
  const { layer, type } = tokens[0]!
  const names = new Map(tokens.map(t => [t.path, t.path.slice(to.length + 1)]))
  const nodes: RecipeNode[] = []
  let path: string | undefined
  for (const token of tokens) {
    const op = token.modifier
    const name = names.get(token.path)!
    if (!op || token.type !== type || token.origin !== token.path || token.overrides.length ||
        token.layer.data !== layer.data || !token.layer.editable || token.layer.sourceOnly || name === "$root" ||
        typeof token.raw !== "string" || !/^\{[^{}]+\}$/.test(token.raw) ||
        String(op.value).includes("{" + to + ".")) return
    const base = token.raw.slice(1, -1)
    const from = names.get(base)
    if (!from) {
      if (path !== undefined && path !== base) return
      path = base
    }
    const mixWith = op.color?.startsWith("{") && names.get(op.color.slice(1, -1))
    nodes.push({ name, ...(from && { from }), operation: op.type, value: op.value,
      ...(op.space && { space: op.space }), ...(mixWith ? { mixWith } : op.color && { color: op.color }) })
  }
  if (!path || graph.tokens.get(path)?.type !== type) return
  return { action: "graph", version: 1, revise: true, path, to, file: layer.file, set: layer.set,
    ...(layer.slot !== undefined && { slot: layer.slot }), nodes }
}

export function savedGraphs(graph: Graph) {
  const groups = new Map<string, ResolvedToken[]>()
  for (const token of graph.tokens.values()) {
    if (!token.modifier || !token.path.includes(".")) continue
    const to = token.path.slice(0, token.path.lastIndexOf("."))
    if (!groups.has(to)) groups.set(to, [])
  }
  const result = new Map<string, GraphRecipe>()
  if (!groups.size) return result
  for (const t of graph.tokens.values()) {
    const i = t.path.lastIndexOf(".")
    if (i > 0) groups.get(t.path.slice(0, i))?.push(t)
  }
  for (const [to, tokens] of groups) {
    if (!tokens.length || tokens.length > 256) continue
    const recipe = reconstruct(graph, to, tokens)
    if (recipe) result.set(to, recipe)
  }
  return result
}

// A graph is a compact edit, not a second store of design values. Every
// output lowers to an ordinary alias with one modifier. Local names survive
// reuse with a different input token, destination group or selected theme.
export function expandRecipe(graph: Graph, recipe: Recipe | GraphRecipe) {
  const rows = nodes(recipe)
  splitPath(recipe.path)
  splitPath(recipe.to)
  string(recipe.file, "recipe.file")
  string(recipe.set, "recipe.set")
  if (recipe.slot !== undefined && (!Number.isSafeInteger(recipe.slot) || recipe.slot < 0))
    invalid("Invalid source slot", "recipe")
  const source = graph.tokens.get(recipe.path) ?? invalid("Unknown input " + recipe.path, "recipe")
  const output = (name: string) => recipe.to + "." + name
  const existing = new Set<string>()
  if (recipe.action === "graph" && recipe.revise) {
    const current = savedGraphs(graph).get(recipe.to)
    if (!current || current.path !== recipe.path || current.file !== recipe.file || current.set !== recipe.set ||
        current.slot !== recipe.slot) invalid("Choose an existing graph with the same input and destination", recipe.to)
    for (const node of current.nodes) existing.add(node.name)
  }
  const byName = new Map<string, RecipeNode>()
  for (const row of rows) {
    segment(string(row.name, recipe.to), recipe.to)
    const path = output(row.name)
    splitPath(path)
    if (byName.has(row.name) || !existing.has(row.name) && graph.tokens.has(path)) invalid("Output already exists", path)
    byName.set(row.name, row)
  }
  for (const name of existing) if (!byName.has(name)) invalid("Keep existing output " + name, recipe.to)
  const visiting = new Set<string>()
  const results = new Map<string, { value: unknown; modifier: Modifier; base: string }>()
  function lookup(name: string) {
    const node = byName.get(string(name, recipe.to))
    if (!node) invalid("Unknown graph node " + name, recipe.to)
    return node
  }
  function evaluate(node: RecipeNode) {
    const name = node.name
    const cached = results.get(name)
    if (cached) return cached
    const path = output(name)
    if (visiting.has(name)) invalid("Circular graph " + [...visiting, name].join(" → "), path, "LOOM021")
    visiting.add(name)
    const base = node.from === undefined ? recipe.path : output(lookup(node.from).name)
    const value = node.from === undefined ? source.value : evaluate(lookup(node.from)).value
    const local = node.operation === "tone" || node.operation === "scale"
    const color = node.mixWith === undefined ? node.color : "{" + output(lookup(node.mixWith).name) + "}"
    const original = graph.tokens.get(path)?.modifier
    // The Mac editor sends field text. Preserve unchanged numeric values without
    // coercing invalid expressions (hex, booleans, arrays) into legal amounts.
    const amount = typeof original?.value === "number" && typeof node.value === "string" &&
      node.value.trim() === String(original.value) ? original.value : node.value
    const format = original?.space ? original.format : "hex"
    const modifier = parseModifier({ type: node.operation, value: amount,
      ...(!local && { space: node.space, ...(format && { format }) }), ...(node.operation === "mix" && { color }) }, path)
    const transformed = transformValue(value, source.type, modifier, id => {
      if (node.mixWith !== undefined && id === output(node.mixWith))
        return { type: source.type, value: evaluate(lookup(node.mixWith)).value }
      if (id.startsWith(recipe.to + ".") && byName.has(id.slice(recipe.to.length + 1)))
        invalid("Use a graph connection for local outputs", path)
      return graph.tokens.get(id) ?? invalid("Unknown input " + id, path)
    }, path)
    validateValue(source.type, transformed, path)
    const result = { value: transformed, modifier, base }
    visiting.delete(name)
    results.set(name, result)
    return result
  }
  return rows.map(node => {
    const { value, modifier, base } = evaluate(node)
    const path = output(node.name)
    return {
      edit: { action: "create" as const, type: source.type, path, set: recipe.set, file: recipe.file,
        ...(recipe.slot !== undefined && { slot: recipe.slot }), value: "{" + base + "}", modifier },
      preview: { path, value, hex: asHex(value) }, existing: existing.has(node.name),
    }
  })
}
