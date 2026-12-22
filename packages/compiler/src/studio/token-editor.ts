import { Node, Project, SyntaxKind, type ObjectLiteralExpression } from "ts-morph"
import type { TokensDef } from "../tokens/define.js"
import { literal } from "./model.js"

export const tokenGroups = ["seeds", "colors", "spacing", "radius", "typography"] as const
type Group = (typeof tokenGroups)[number]
interface SingleEdit {
  action: "create" | "update" | "delete" | "retarget"
  group: Group | "collections" | "themes"
  name: string
  roles?: string[]
  value?: unknown
}

export type TokenEdit = SingleEdit | {
  action: "batch"; group: Group; updates: { name: string; value: unknown }[]
}

function unwrap(node: Node): Node {
  while (
    Node.isAsExpression(node) ||
    Node.isSatisfiesExpression(node) ||
    Node.isParenthesizedExpression(node)
  )
    node = node.getExpression()
  return node
}
function field(object: ObjectLiteralExpression, key: string) {
  return object
    .getProperties()
    .filter(Node.isPropertyAssignment)
    .find((p) => {
      const n = p.getNameNode()
      return (Node.isStringLiteral(n) ? n.getLiteralValue() : n.getText()) === key
    })
}

// Only literal exports and the compiler's identity helper can be round-tripped as data.
// Projects with custom token builders can still inspect their evaluated catalog.
export function tokenLiteral(path: string, source: string) {
  const file = new Project({ useInMemoryFileSystem: true }).createSourceFile(path, source)
  const expr = file
    .getExportAssignments()
    .find((a) => !a.isExportEquals())
    ?.getExpression()
  if (!expr) return
  let node = unwrap(expr)
  if (Node.isCallExpression(node)) {
    const helpers = file
      .getImportDeclarations()
      .filter((d) => d.getModuleSpecifierValue() === "@loom/compiler")
      .flatMap((d) => d.getNamedImports())
      .filter((n) => n.getName() === "defineTokens")
      .map((n) => n.getAliasNode()?.getText() ?? n.getName())
    if (!helpers.includes(node.getExpression().getText()) || node.getArguments().length !== 1) return
    node = unwrap(node.getArguments()[0]!)
  }
  if (!Node.isObjectLiteralExpression(node)) return
  // Reject duplicate/computed keys and executable expressions rather than shadowing their values.
  for (const obj of [node, ...node.getDescendantsOfKind(SyntaxKind.ObjectLiteralExpression)]) {
    const names = new Set<string>()
    for (const p of obj.getProperties()) {
      if (!Node.isPropertyAssignment(p)) return
      const n = p.getNameNode()
      if (!Node.isStringLiteral(n) && !Node.isNumericLiteral(n) && !Node.isIdentifier(n)) return
      const key = Node.isStringLiteral(n) ? n.getLiteralValue() : n.getText()
      if (names.has(key) || key === "__proto__") return
      names.add(key)
    }
  }
  if (node.getDescendants().some((n) => Node.isArrowFunction(n) || Node.isFunctionExpression(n))) return
  try {
    return { object: node, def: literal(node) as unknown as TokensDef }
  } catch {
    return
  }
}

function checkedValue(def: TokensDef, group: Group, value: unknown) {
  const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v)
  const v = value as Record<string, unknown> | undefined
  switch (group) {
    case "seeds":
      if (typeof value !== "string" || !/^#[0-9a-fA-F]{6}$/.test(value))
        throw new Error("Use a six-digit hex color")
      return value
    case "colors":
      if (
        !v ||
        typeof v.from !== "string" ||
        !Object.hasOwn(def.seeds, v.from) ||
        !finite(v.tone) ||
        !Number.isInteger(v.tone) ||
        v.tone < 0 ||
        v.tone > 100 ||
        typeof v.comment !== "string" ||
        !v.comment.trim()
      )
        throw new Error("Choose a seed, an integer tone from 0 to 100 and a usage description")
      return { from: v.from, tone: v.tone, comment: v.comment }
    case "typography":
      if (
        !v ||
        !finite(v.size) ||
        v.size <= 0 ||
        !finite(v.line) ||
        v.line <= 0 ||
        !finite(v.weight) ||
        !Number.isInteger(v.weight) ||
        v.weight < 1 ||
        v.weight > 1000
      )
        throw new Error("Enter positive font and line sizes and a weight from 1 to 1000")
      return { size: v.size, line: v.line, weight: v.weight }
    default:
      if (!finite(value) || (group === "spacing" ? value <= 0 : value < 0))
        throw new Error("Enter a valid dimension in points")
      return value
  }
}

// All offsets belong to the original source. Rebuilding once avoids reparsing the
// entire TypeScript module after each selected token changes.
function batchSource(parsed: NonNullable<ReturnType<typeof tokenLiteral>>, source: string,
  edit: Extract<TokenEdit, { action: "batch" }>) {
  if (!tokenGroups.includes(edit.group) || !Array.isArray(edit.updates) || !edit.updates.length)
    throw new Error("Choose tokens to update")
  const target = field(parsed.object, edit.group)?.getInitializer()
  if (!target) throw new Error("Choose a literal token group")
  const tokens = unwrap(target).asKindOrThrow(SyntaxKind.ObjectLiteralExpression)
  const initializers = new Map(tokens.getProperties().filter(Node.isPropertyAssignment).map(prop => {
    const key = prop.getNameNode()
    return [Node.isStringLiteral(key) ? key.getLiteralValue() : key.getText(), prop.getInitializerOrThrow()]
  }))
  const names = new Set<string>()
  const changes: { start: number; end: number; text: string }[] = []
  function replace(node: Node, value: string | number) {
    const expression = unwrap(node)
    if (literal(expression) !== value)
      changes.push({ start: expression.getStart(), end: expression.getEnd(), text: JSON.stringify(value) })
  }
  for (const { name, value } of edit.updates) {
    if (names.has(name)) throw new Error("Duplicate token update: " + name)
    names.add(name)
    const initializer = initializers.get(name)
    if (!initializer) throw new Error("Token no longer exists: " + name)
    const next = checkedValue(parsed.def, edit.group, value)
    if (typeof next !== "object") { replace(initializer, next); continue }
    const object = unwrap(initializer).asKindOrThrow(SyntaxKind.ObjectLiteralExpression)
    const missing: string[] = []
    for (const [key, v] of Object.entries(next)) {
      const existing = field(object, key)
      if (existing) replace(existing.getInitializerOrThrow(), v)
      else missing.push(key + ": " + JSON.stringify(v))
    }
    if (missing.length) {
      const start = object.getStart() + 1
      changes.push({ start, end: start, text: " " + missing.join(", ") + ", " })
    }
  }
  if (!changes.length) return { after: source, def: parsed.def }
  const pieces: string[] = []
  let offset = 0
  for (const { start, end, text } of changes.sort((a, b) => a.start - b.start)) {
    pieces.push(source.slice(offset, start), text)
    offset = end
  }
  pieces.push(source.slice(offset))
  const after = pieces.join("")
  const result = tokenLiteral(parsed.object.getSourceFile().getFilePath(), after)
  if (!result) throw new Error("Could not read updated token definitions")
  return { after, def: result.def }
}

export function changeToken(path: string, source: string, edit: TokenEdit) {
  const parsed = tokenLiteral(path, source)
  if (!parsed) throw new Error("This token module is computed. Edit its definition in source.")
  if (edit.action === "batch") return batchSource(parsed, source, edit)
  applyToken(parsed, edit)
  return { after: parsed.object.getSourceFile().getFullText(), def: literal(parsed.object) as unknown as TokensDef }
}

function applyToken(parsed: NonNullable<ReturnType<typeof tokenLiteral>>, edit: SingleEdit) {
  const { group, name, action, value } = edit
  if (group === "themes") {
    if (!/^[a-z][a-z0-9-]*$/.test(name) || name in Object.prototype ||
        !["create", "update", "delete"].includes(action)) throw new Error("Choose a lowercase theme name")
    const exists = Object.hasOwn(parsed.def.themes ?? {}, name)
    if (action === "create" ? exists : !exists) throw new Error(exists ? "Theme already exists" : "Unknown theme")
    if (action !== "delete" && (typeof value !== "object" || !value || Array.isArray(value)))
      throw new Error("Choose color overrides")
    const prop = field(parsed.object, "themes") ?? parsed.object.addPropertyAssignment({ name: "themes", initializer: "{}" })
    const themes = unwrap(prop.getInitializerOrThrow()).asKindOrThrow(SyntaxKind.ObjectLiteralExpression)
    const target = field(themes, name)
    if (action === "delete") target!.remove()
    else if (target) {
      const theme = unwrap(target.getInitializerOrThrow()).asKindOrThrow(SyntaxKind.ObjectLiteralExpression)
      const colors = unwrap(field(theme, "colors")!.getInitializerOrThrow()).asKindOrThrow(SyntaxKind.ObjectLiteralExpression)
      const overrides = value as Record<string, unknown>
      for (const key of Object.keys(parsed.def.themes![name]!.colors)) {
        if (!Object.hasOwn(overrides, key)) field(colors, key)!.remove()
      }
      for (const key of Object.keys(overrides).sort()) {
        const prior = parsed.def.themes![name]!.colors[key]
        const next = overrides[key]
        const property = field(colors, key)
        if (!property) colors.addPropertyAssignment({ name: JSON.stringify(key), initializer: JSON.stringify(next) })
        else if (prior && next && typeof next === "object" && !Array.isArray(next) &&
          Object.keys(next).length === 2 && "from" in next && "tone" in next) {
          const role = unwrap(property.getInitializerOrThrow()).asKindOrThrow(SyntaxKind.ObjectLiteralExpression)
          for (const attr of ["from", "tone"] as const) {
            if (prior[attr] !== next[attr]) field(role, attr)!.setInitializer(JSON.stringify(next[attr]))
          }
        } else property.setInitializer(JSON.stringify(next))
      }
    }
    else themes.addPropertyAssignment({ name: JSON.stringify(name), initializer: JSON.stringify({ colors: value }) })
    return
  }
  if (group === "collections") {
    if (!["create", "update", "delete"].includes(action) || !name.trim() || name !== name.trim() ||
        name in Object.prototype) throw new Error("Choose a valid collection name")
    const exists = Object.hasOwn(parsed.def.collections ?? {}, name)
    if (action === "create" ? exists : !exists) throw new Error(exists ? "Collection already exists" : "Unknown collection")
    let members: string[] = []
    if (action !== "delete") {
      const tokens = new Set(tokenGroups.flatMap(g => Object.keys(parsed.def[g]).map(k => g + "." + k)))
      if (!Array.isArray(value) || !value.every(v => typeof v === "string" && tokens.has(v)))
        throw new Error("Collection contains an unknown token")
      members = [...new Set<string>(value)].sort()
    }
    const collection = field(parsed.object, "collections") ?? parsed.object.addPropertyAssignment({
      name: "collections", initializer: "{}",
    })
    const sets = unwrap(collection.getInitializerOrThrow()).asKindOrThrow(SyntaxKind.ObjectLiteralExpression)
    const target = field(sets, name)
    if (action === "delete") target!.remove()
    else if (target) target.setInitializer(JSON.stringify(members))
    else sets.addPropertyAssignment({ name: JSON.stringify(name), initializer: JSON.stringify(members) })
    return
  }
  if (!tokenGroups.includes(group) || !["create", "update", "delete", "retarget"].includes(action))
    throw new Error("Unknown token operation")
  const collection = field(parsed.object, group)?.getInitializerOrThrow()
  if (!collection || !Node.isObjectLiteralExpression(unwrap(collection)))
    throw new Error("Choose a literal token group")
  const object = unwrap(collection).asKindOrThrow(SyntaxKind.ObjectLiteralExpression)
  if (action === "retarget") {
    if (group !== "colors" || !Object.hasOwn(parsed.def.seeds, name) ||
        !Array.isArray(edit.roles) || !edit.roles.length) throw new Error("Choose color roles and a seed")
    const requested = new Set(edit.roles)
    for (const prop of object.getProperties()) {
      if (!Node.isPropertyAssignment(prop)) continue
      const key = prop.getNameNode()
      if (!requested.delete(Node.isStringLiteral(key) ? key.getLiteralValue() : key.getText())) continue
      const role = unwrap(prop.getInitializerOrThrow()).asKindOrThrow(SyntaxKind.ObjectLiteralExpression)
      const from = field(role, "from")
      if (!from) throw new Error("Color role has no seed reference")
      if (literal(from.getInitializerOrThrow()) !== name) from.setInitializer(JSON.stringify(name))
    }
    if (requested.size) throw new Error("A selected color role no longer exists")
    return
  }
  const property = field(object, name)
  if (action === "create") {
    if (property) throw new Error("A token with this name already exists")
    if (
      !(group === "spacing" ? /^[1-9]\d*$/ : /^[a-z][a-zA-Z0-9]*(?:\.(?:[a-z][a-zA-Z0-9]*|[0-9]+))*$/).test(name) ||
      name in Object.prototype ||
      (group === "colors" && name === "transparent")
    )
      throw new Error(
        group === "spacing" ? "Use a positive integer scale key" : "Use a name such as textPrimary or text.primary",
      )
  } else if (!property) throw new Error("Token no longer exists")

  if (action === "delete") {
    const collections = Object.entries(parsed.def.collections ?? {}).filter(([, members]) => members.includes(group + "." + name))
    if (collections.length) throw new Error("Remove this token from " + collections.map(([name]) => name).join(", ") + " first")
    if (group === "colors" && parsed.def.contrast.some(([fg, bg]) => fg === name || bg === name))
      throw new Error("This color is used in a contrast pair")
    property!.remove()
  } else {
    const nextValue = checkedValue(parsed.def, group, value)
    const fields = typeof nextValue === "object" ? nextValue : undefined
    if (!property) {
      object.addPropertyAssignment({ name: name.includes(".") ? JSON.stringify(name) : name, initializer: JSON.stringify(fields ?? value) })
    } else if (fields) {
      const nested = unwrap(property.getInitializerOrThrow()).asKindOrThrow(
        SyntaxKind.ObjectLiteralExpression,
      )
      for (const [key, next] of Object.entries(fields)) {
        const entry = field(nested, key)
        if (!entry) nested.addPropertyAssignment({ name: key, initializer: JSON.stringify(next) })
        else if (literal(entry.getInitializerOrThrow()) !== next) entry.setInitializer(JSON.stringify(next))
      }
    } else if (literal(property.getInitializerOrThrow()) !== value)
      property.setInitializer(JSON.stringify(value))
  }
}
