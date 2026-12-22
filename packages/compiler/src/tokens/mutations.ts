import { isDeepStrictEqual } from "node:util"
import { basename, resolve } from "node:path"
import { ts } from "ts-morph"
import type { LintInput } from "../lint/lint.js"
import { changeStructure, management, type StructureEdit } from "./organization.js"
import type { Layer } from "./dtcg.js"
import { openLibrary, type Library } from "./library.js"
import { expandRecipe, type GraphRecipe, type Recipe } from "./recipes.js"
import { asObject, compare, fields, hash, invalid, json, pointerParts, putPath, record, splitPath, string, type ObjectMap } from "./paths.js"
import type { ActiveLibrary } from "./project.js"
import { checkMatrix, differences, type Usage } from "./report.js"
import { tokenType } from "./values.js"
import { modifierOf, parseModifier, setModifier, type Modifier } from "./modifiers.js"

type Location = { path: string; set?: string; file?: string; slot?: number }
export type LibraryEdit = StructureEdit | TokenEdit | Recipe | GraphRecipe
type TokenEdit =
  | (Location & { action: "create"; type: string; value: unknown; description?: string; team?: string; modifier?: Modifier })
  | (Location & { action: "update"; value?: unknown; description?: string; deprecated?: boolean | string; team?: string | null; modifier?: Modifier | null })
  | (Location & { action: "delete" })
  | { action: "rename"; path: string; to: string; keepAlias?: boolean }
  | { action: "renameGroup"; path: string; to: string; keepAlias?: boolean }

interface Leaf { parent: ObjectMap; key: string; token: ObjectMap; value: "$value" | "value"; path: string }
function leaves(layer: Layer) {
  const tokens: Leaf[] = []
  function walk(parent: ObjectMap, prefix: string) {
    for (const [key, token] of Object.entries(parent)) {
      if (key.startsWith("$") && key !== "$root" || !record(token)) continue
      const path = prefix + key
      if (Object.hasOwn(token, "$value")) tokens.push({ parent, key, path, token, value: "$value" })
      else if (layer.studio && Object.hasOwn(token, "value") && (typeof token.type === "string" || typeof token.$type === "string"))
        tokens.push({ parent, key, path, token, value: "value" })
      else walk(token, path + ".")
    }
  }
  walk(layer.data, "")
  return tokens
}

function rewrite(value: unknown, from: string, to: string, group = false): unknown {
  function moved(path: string) {
    return path === from || group && path.startsWith(from + ".") ? to + path.slice(from.length) : path
  }
  if (typeof value === "string")
    return value.replace(/\{([^{}]+)\}/g, (_, name: string) => "{" + moved(name) + "}")
  if (Array.isArray(value)) return value.map(v => rewrite(v, from, to, group))
  if (!record(value)) return value
  if (typeof value.$ref === "string") {
    const parts = pointerParts(value.$ref, from)
    const i = parts.indexOf("$value")
    if (i < 0 && !group) return value
    const name = parts.slice(0, i < 0 ? parts.length : i).join(".")
    const next = moved(name)
    if (next === name) return value
    const path = [...splitPath(next), ...(i < 0 ? [] : parts.slice(i))].map(part =>
      encodeURIComponent(part.replaceAll("~", "~0").replaceAll("/", "~1")).replaceAll("%24", "$"))
    return { ...value, $ref: "#/" + path.join("/") }
  }
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, rewrite(v, from, to, group)]))
}

function retarget(layer: Layer, tokens: Leaf[], from: string, to: string, group = false) {
  for (const leaf of tokens) {
    const v = leaf.token[leaf.value]
    const next = rewrite(v, from, to, group)
    const mod = modifierOf((leaf.token.$extensions ?? leaf.token.extensions) as ObjectMap | undefined, leaf.path)
    const modified = mod && rewrite(mod, from, to, group)
    if (isDeepStrictEqual(next, v) && isDeepStrictEqual(mod, modified)) continue
    if (!layer.editable) invalid("Edit the inline reference in the resolver first", leaf.path)
    if (modified) setModifier(leaf.token, parseModifier(modified, leaf.path), leaf.path)
    leaf.token[leaf.value] = next
  }
}

function renameGroup(lib: Library, edit: Extract<TokenEdit, { action: "renameGroup" }>, layers: Layer[]) {
  fields(edit, ["action", "path", "to", "keepAlias"], edit.path)
  const { path: from, to, keepAlias } = edit
  const source = splitPath(from), target = splitPath(to)
  if (keepAlias !== undefined && typeof keepAlias !== "boolean") invalid("keepAlias must be a boolean", from)
  if (from === to || source.at(-1) === "$root" || target.at(-1) === "$root" ||
      source.slice(0, -1).join(".") !== target.slice(0, -1).join("."))
    invalid("Choose a different group name under the same parent", from)

  const matches = (id: string, prefix: string) => id === prefix || id.startsWith(prefix + ".")
  for (const context of lib.combinations()) {
    for (const name of lib.resolve(context).tokens.keys())
      if (matches(name, to)) invalid("Destination already exists", to)
  }
  let changed = 0
  for (const layer of layers) {
    const entries = leaves(layer)
    const byToken = new Map(entries.map(t => [t.token, t]))
    retarget(layer, entries, from, to, true)

    function compatible(node: ObjectMap, path: string): ObjectMap {
      const t = byToken.get(node)
      if (t) {
        const key = t.value === "value" && t.token.type !== undefined ? "type" : "$type"
        return { ...(t.token[key] !== undefined && { [key]: t.token[key] }), [t.value]: "{" + path + "}",
          $deprecated: "Use " + path }
      }
      if (node.$extends !== undefined || node.$ref !== undefined)
        return { $extends: "{" + path + "}", $deprecated: "Use " + path }
      const group: ObjectMap = Object.create(null)
      for (const [k, v] of Object.entries(node)) {
        if ((!k.startsWith("$") || k === "$root") && record(v)) group[k] = compatible(v, path + "." + k)
      }
      return group
    }

    function walk(parent: ObjectMap, prefix: string) {
      for (const key of ["$extends", "$ref"]) {
        const v = parent[key]
        if (typeof v !== "string") continue
        const next = v.startsWith("#/") ? (rewrite({ $ref: v }, from, to, true) as ObjectMap).$ref : rewrite(v, from, to, true)
        if (v !== next) {
          if (!layer.editable) invalid("Inline group references are read only", prefix)
          parent[key] = next
        }
      }
      for (const [key, node] of Object.entries(parent)) {
        if (key.startsWith("$") || !record(node)) continue
        const path = prefix + key
        const token = byToken.has(node)
        if (matches(path, to)) invalid("Destination already exists", to)
        if (path === from && token) invalid("Choose a group, not a token", from)
        if (!token) walk(node, path + ".")
        // A Tokens Studio key may contain several segments. Rename exactly
        // the key containing the requested segment, retaining its spelling.
        if (matches(path, from) && prefix.length <= from.length) {
          if (!layer.editable) invalid("Inline resolver values are read only", path)
          const next = to + path.slice(from.length)
          const name = next.slice(prefix.length)
          if (Object.hasOwn(parent, name)) invalid("Destination already exists", next)
          parent[name] = node
          if (keepAlias) parent[key] = compatible(node, next)
          else delete parent[key]
          changed++
        }
      }
    }
    walk(layer.data, "")
  }
  if (!changed) invalid("No editable definition for this group", from)
}

function rename(lib: Library, edit: Extract<LibraryEdit, { action: "rename" }>, layers: Layer[]) {
  fields(edit, ["action", "path", "to", "keepAlias"], edit.path)
  splitPath(edit.to)
  if (edit.keepAlias !== undefined && typeof edit.keepAlias !== "boolean") invalid("keepAlias must be a boolean", edit.path)
  if (edit.path === edit.to) invalid("Choose a new token name", edit.path)
  const sources = layers.map(layer => ({ layer, tokens: leaves(layer) }))
  const matches = sources.flatMap(({ layer, tokens }) => tokens.filter(t => t.path === edit.path).map(t => ({ layer, t })))
  if (!matches.length) invalid("No editable definition for this path", edit.path)
  if (sources.some(({ tokens }) => tokens.some(t => t.path === edit.to))) invalid("Destination already exists", edit.to)
  const types = new Set<string>()
  for (const context of lib.combinations()) {
    const graph = lib.resolve(context)
    if (graph.tokens.has(edit.to)) invalid("Destination already exists", edit.to)
    const token = graph.tokens.get(edit.path)
    if (token) types.add(token.type)
  }
  if (types.size !== 1) invalid("Rename needs one consistent type across contexts", edit.path)
  const [type] = types
  for (const { layer, tokens } of sources) retarget(layer, tokens, edit.path, edit.to)
  for (const { layer, t } of matches) {
    if (!layer.editable) invalid("Inline resolver values are read only", t.path)
    const kind = t.value === "$value" ? "$type" : "type"
    if (t.token[kind] === undefined) t.token[kind] = type
    if (edit.keepAlias) t.parent[t.key] = { [kind]: t.token[kind], [t.value]: "{" + edit.to + "}",
      $deprecated: "Use " + edit.to }
    else delete t.parent[t.key]
    putPath(layer.data, edit.to, t.token)
  }
}

// A batch of outputs or field edits can touch one source hundreds of times.
// Only refactors and structural changes need to rebuild its path index.
class DraftIndex {
  private cache = new WeakMap<ObjectMap, { paths: Map<string, Leaf>; legacy: number }>()

  get(layer: Layer) {
    let active = this.cache.get(layer.data)
    if (!active) {
      const entries = leaves(layer)
      active = { paths: new Map(entries.map(t => [t.path, t])), legacy: entries.filter(t => t.value === "value").length }
      this.cache.set(layer.data, active)
    }
    return active
  }

  clear() { this.cache = new WeakMap() }
}

function setTeam(token: ObjectMap, team: string | null, path: string) {
  const key = token.extensions !== undefined && token.$extensions === undefined ? "extensions" : "$extensions"
  const namespace = "dev.loom.ownership"
  const ext = asObject(token[key] ?? {}, path)
  const data = ext[namespace] === undefined ? {} : asObject(ext[namespace], path)
  if (team === null) delete data.team
  else data.team = string(team, path)
  if (Object.keys(data).length) ext[namespace] = data
  else delete ext[namespace]
  if (Object.keys(ext).length) token[key] = ext
  else delete token[key]
}

function apply(lib: Library, edit: TokenEdit, input: ActiveLibrary, index: DraftIndex) {
  asObject(edit, "edit")
  splitPath(edit.path)
  if (edit.action === "rename" || edit.action === "renameGroup") {
    index.clear()
    const layers = [...new Map(lib.sources.map(layer => [layer.data, layer])).values()]
    return edit.action === "rename" ? rename(lib, edit, layers) : renameGroup(lib, edit, layers)
  }
  const scope = ["action", "path", "set", "file", "slot"]
  const source = input.graph.tokens.get(edit.path)
  const set = edit.set ?? (edit.file ? undefined : source?.layer.set)
  const file = edit.file ?? (edit.set ? undefined : source?.layer.file)
  const slot = edit.slot ?? (!edit.file && !edit.set ? source?.layer.slot : undefined)
  if (slot !== undefined && (!Number.isSafeInteger(slot) || slot < 0)) invalid("Invalid source slot", edit.path)
  const candidates = lib.sources.filter(s => (set === undefined || s.set === set) && (file === undefined || file === s.file)
    && (slot === undefined || s.slot === slot))
  const matching = [...new Map(candidates.map(layer => [layer.data, layer])).values()]
  if (matching.length !== 1 || !matching[0]!.editable) invalid("Choose one editable file and set", edit.path)
  const layer = matching[0]!
  const tokens = index.get(layer)
  const found = tokens.paths.get(edit.path)
  if (edit.action === "create") {
    fields(edit, [...scope, "type", "value", "description", "team", "modifier"], edit.path)
    if (found) invalid("Token already exists", edit.path)
    if (!Object.hasOwn(edit, "value")) invalid("Expected a token value", edit.path)
    const legacy = layer.studio && tokens.legacy > 0
    const type = legacy ? string(edit.type, edit.path) : tokenType(edit.type, edit.path)
    const token = { [legacy ? "type" : "$type"]: type, [legacy ? "value" : "$value"]: edit.value,
      ...(edit.description !== undefined && { [legacy ? "description" : "$description"]: edit.description }) }
    if (edit.team !== undefined) setTeam(token, string(edit.team, edit.path), edit.path)
    if (edit.modifier !== undefined) setModifier(token, parseModifier(edit.modifier, edit.path), edit.path)
    const location = putPath(layer.data, edit.path, token)
    if (legacy) tokens.legacy++
    tokens.paths.set(edit.path, { ...location, token, value: legacy ? "value" : "$value", path: edit.path })
    return
  }
  if (!found) invalid("No definition in the selected source. Choose the inherited token's origin.", edit.path)
  if (edit.action === "delete") {
    fields(edit, scope, edit.path)
    delete found.parent[found.key]
    if (found.value === "value") tokens.legacy--
    tokens.paths.delete(edit.path)
    return
  }
  if (edit.action !== "update") invalid("Unknown edit action", "edit")
  fields(edit, [...scope, "value", "description", "team", "deprecated", "modifier"], edit.path)
  if (edit.team !== undefined) setTeam(found.token, edit.team, edit.path)
  if (edit.modifier !== undefined) setModifier(found.token, edit.modifier === null ? null : parseModifier(edit.modifier, edit.path), edit.path)
  if (Object.hasOwn(edit, "value")) found.token[found.value] = edit.value
  if (edit.description !== undefined) found.token[found.value === "$value" ? "$description" : "description"] = edit.description
  if (edit.deprecated !== undefined) found.token.$deprecated = edit.deprecated
}

// Replace only the smallest changed JSON subtrees. A one-value change must
// not reformat an entire, designer-owned file or reorder unrelated keys.
function updatedText(file: string, before: string, data: unknown) {
  const ast = ts.parseJsonText(file, before)
  const stmt = ast.statements[0]
  if (!stmt || !ts.isExpressionStatement(stmt)) invalid("Expected a JSON document", file)
  const edits: { start: number; end: number; text: string }[] = []
  const indent = before.match(/\n([ \t]+)"/)?.[1] ?? "  "
  const eol = before.includes("\r\n") ? "\r\n" : "\n"
  function walk(node: ts.Expression, value: unknown) {
    const start = node.getStart(ast), end = node.getEnd()
    if (ts.isObjectLiteralExpression(node) && record(value)) {
      const pairs = node.properties.flatMap(p => ts.isPropertyAssignment(p) && ts.isStringLiteral(p.name)
        ? [[p.name.text, p.initializer] as const] : [])
      if (pairs.length === Object.keys(value).length && pairs.every(([k]) => Object.hasOwn(value, k))) {
        for (const [key, child] of pairs) walk(child, value[key])
        return
      }
    } else if (ts.isArrayLiteralExpression(node) && Array.isArray(value) && value.length === node.elements.length) {
      node.elements.forEach((v, i) => walk(v, value[i]))
      return
    }
    const original = before.slice(start, end)
    if (json(JSON.parse(original)) === json(value)) return
    const leading = before.slice(before.lastIndexOf("\n", start - 1) + 1, start).match(/^\s*/)?.[0] ?? ""
    const text = JSON.stringify(value, null, original.includes("\n") ? indent : undefined).replaceAll("\n", eol + leading)
    edits.push({ start, end, text })
  }
  walk(stmt.expression, data)
  let after = before
  for (const edit of edits.reverse()) after = after.slice(0, edit.start) + edit.text + after.slice(edit.end)
  if (json(JSON.parse(after)) !== json(data)) invalid("Could not preserve JSON formatting", file)
  return after
}

export function previewEdits(active: ActiveLibrary, edits: LibraryEdit[], inputs: LintInput[] = [], usage: Usage = {}) {
  const { lib } = active
  if (!Array.isArray(edits) || !edits.length || edits.length > 256) invalid("Supply between 1 and 256 token edits")
  const root = lib.documents.root
  let working = openLibrary(root, lib.file, lib.options)
  if (lib.digest !== working.digest) invalid("Token sources changed on disk. Review again.", lib.file)
  const drafts = new Map<string, string>()
  const index = new DraftIndex()
  function updateDrafts() {
    for (const [file, { data }] of working.documents.files) {
      const before = lib.documents.files.get(file)
      if (!before || isDeepStrictEqual(before.data, data)) { drafts.delete(file); continue }
      const array = working.format === "tokens-studio" && basename(lib.file) === "$metadata.json" && basename(file) === "$themes.json"
      drafts.set(file, updatedText(file, before.text, array ? data.$themes : data))
    }
  }
  for (const edit of edits) {
    asObject(edit, "edit")
    if (edit.action === "generate" || edit.action === "graph") {
      if (edits.length !== 1) invalid("Review one generated group at a time", "recipe")
      const occupied = new Set(working.sources.map(layer => index.get(layer).paths))
      const generated = expandRecipe(active.graph, edit)
      for (const { edit: create, existing } of generated) {
        if (existing) {
          const { type: _type, ...update } = create
          apply(working, { ...update, action: "update" }, active, index)
          continue
        }
        for (const paths of occupied) if (paths.has(create.path)) invalid("Output exists in another set", create.path)
        apply(working, create, active, index)
      }
      continue
    }
    if (edit.action === "theme" || edit.action === "order" || edit.action === "addSet" || edit.action === "addModifier") {
      changeStructure(working, edit)
      updateDrafts()
      working = openLibrary(root, lib.file, lib.options, drafts)
      index.clear()
    } else apply(working, edit, active, index)
  }
  updateDrafts()
  const changes = [...drafts].map(([file, after]) => ({
    path: resolve(root, file), before: lib.documents.files.get(file)!.text, after,
  }))
  if (!changes.length) invalid("The proposed edits do not change any token files", lib.file)
  const next = openLibrary(root, lib.file, lib.options, drafts)
  next.context()
  const contexts = next.combinations()
  const owners = new Set<string>()
  const teams = new Set<string>()
  const changed: { context: Record<string, string>; changes: { path: string; kind: string; before: unknown; after: unknown; breaking: boolean }[] }[] = []
  const old = management(lib)
  const current = management(next)
  if (json(old) !== json(current)) {
    changed.push({ context: {}, changes: [{ path: "Theme and set configuration", kind: "structure",
      before: old, after: current, breaking: lib.size > next.size }] })
  }
  const check = checkMatrix(next, contexts, inputs, (after, bindings) => {
    const { context } = after
    // When a modifier is added, each new combination inherits the previous
    // values of its existing axes, not the editor's one visible combination.
    const earlier = Object.fromEntries(lib.axes.map(axis => [axis.name,
      axis.options.includes(context[axis.name]!) ? context[axis.name]! : active.graph.context[axis.name]!]))
    const before = isDeepStrictEqual(earlier, active.graph.context) ? active.graph : lib.resolve(earlier)
    const rows = differences(before, after)
    if (!rows.length) return
    for (const row of rows) {
      if (row.before?.team) teams.add(row.before.team)
      if (row.after?.team) teams.add(row.after.team)
      for (const owner of usage[bindings.get(row.path) ?? active.bindings.get(row.path) ?? ""] ?? []) owners.add(owner)
    }
    changed.push({ context, changes: rows })
  })
  if (!changed.length) invalid("No active theme reflects this edit. Check set status and precedence.", lib.file)
  const breaking = new Set(changed.flatMap(c => c.changes.filter(r => r.breaking).map(r => r.path))).size
  const review = { before: lib.digest, after: next.digest, checked: check.checked, files: [...drafts.keys()].sort(compare),
    components: [...owners].sort(compare), teams: [...teams].sort(compare), breaking, changed }
  return { changes, review: { ...review, id: hash(json([active.digest, review, edits])) } }
}
