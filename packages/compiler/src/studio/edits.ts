import { existsSync, realpathSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs"
import { dirname, relative } from "node:path"
import { randomUUID } from "node:crypto"
import { Node, SyntaxKind, type SourceFile } from "ts-morph"
import { validateArgument, writeExample } from "./fixtures.js"
import { compositionPath, type Component } from "./model.js"
import { PROP_KINDS } from "../lint/style-props.js"
import type { IRNode, PrimitiveName } from "../ir/types.js"
import type { TokensDef } from "../tokens/define.js"
import type { Value } from "../ir/eval.js"

export type Edit =
  | { op: "variation"; index: number; name: string }
  | { op: "property"; node: string; key: string; value: string | number | boolean }
  | { op: "instance"; node: string; component: string }
  | { op: "insert"; node: string; type: PrimitiveName }
  | {
      op: "draw"
      node: string
      tool: "Frame" | "Rectangle" | "Text" | "Button"
      width: number
      height: number
      beforeNode?: string
    }
  | { op: "move"; node: string; parent: string; beforeNode?: string }
  | { op: "resize"; node: string; width?: number; height?: number }
  | { op: "axis"; node: string; value: "horizontal" | "vertical" }
  | { op: "action"; node: string; key: string }
  | { op: "remove" | "earlier" | "later"; node: string }
  | { op: "argument"; index: number; key: string; value: Value }
export interface Change {
  path: string
  before: string | null
  after: string | null
}
export function inverse(change: Change): Change {
  return { path: change.path, before: change.after, after: change.before }
}

// Check every source before the first write. Each file is replaced atomically.
// On failure restore only files still containing our exact replacement.
export function commitChanges(root: string, changes: Change[]) {
  const written: Change[] = []
  function check(change: Change) {
    const folder = realpathSync(dirname(change.path))
    if (folder !== root && !folder.startsWith(root + "/") || folder !== dirname(change.path) ||
        existsSync(change.path) && realpathSync(change.path) !== change.path)
      throw new Error("Refusing symlinked source or source outside project")
    if ((existsSync(change.path) ? readFileSync(change.path, "utf8") : null) !== change.before)
      throw new Error("Source changed on disk. Reload before editing.")
  }
  if (new Set(changes.map(c => c.path)).size !== changes.length) throw new Error("Duplicate source change")
  changes.forEach(check)
  try {
    for (const change of changes) {
      check(change)
      commit(change)
      written.push(change)
    }
  } catch (error) {
    const conflicts = []
    for (const change of written.reverse().map(inverse)) {
      try { check(change); commit(change) } catch { conflicts.push(change.path) }
    }
    if (conflicts.length) throw new Error("Concurrent edits prevent rollback of " + conflicts.join(", "), { cause: error })
    throw error
  }
}
export function commit(change: Change) {
  const actual = existsSync(change.path) ? readFileSync(change.path, "utf8") : null
  if (actual !== change.before) throw new Error("Source changed on disk. Reload before editing.")
  if (change.after === null) {
    unlinkSync(change.path)
    return
  }
  const tmp = change.path + "." + randomUUID() + ".tmp"
  try {
    writeFileSync(tmp, change.after, {
      flag: "wx",
      mode: actual === null ? 0o644 : statSync(change.path).mode,
    })
    renameSync(tmp, change.path)
  } finally {
    if (existsSync(tmp)) unlinkSync(tmp)
  }
}

function findNode(n: IRNode, id: string): IRNode | undefined {
  if (n.id === id) return n
  if (n.kind !== "component")
    for (const child of n.children) {
      const match = findNode(child, id)
      if (match) return match
    }
}
function sourceElement(c: Component, id: string) {
  const pos = c.positions.get(id)
  if (!pos) throw new Error("Layer moved in source")
  const sf = c.sf
  const offset = sf.compilerNode.getPositionOfLineAndCharacter(pos.line - 1, pos.col - 1)
  const node = sf.getDescendantAtPos(offset)
  const el = node?.getFirstAncestor(n =>
    (Node.isJsxElement(n) || Node.isJsxSelfClosingElement(n)) && n.getStart() === offset)
  if (!el || !(Node.isJsxElement(el) || Node.isJsxSelfClosingElement(el))) throw new Error("Layer moved in source")
  return el
}
function replace(sf: SourceFile, start: number, end: number, text: string) {
  const source = sf.getFullText()
  return source.slice(0, start) + text + source.slice(end)
}
function compositionEdit(c: Component, edit: Extract<Edit, { op: "argument" }>): Change {
  const sample = c.compositions[edit.index]
  const p = c.ir.params.find((p) => p.name === edit.key)
  if (!sample || !p || ["action", "child"].includes(p.type))
    throw new Error("This composition field is managed in code")
  const v = edit.value
  validateArgument(p, v)
  if (sample.fixture) {
    const { file, index } = sample.fixture
    return writeExample(file.path, file.source, (entries) => {
      const example = entries[index]!
      example.params = { ...example.params, [p.name]: v }
    })
  }
  const sf = c.compositionFile
  const before = sf?.getFullText() ?? null
  const path = compositionPath(c)
  if (!sample.object) {
    const args = { ...sample.props, [p.name]: v }
    const props = Object.entries(args).map(
      ([k, x]) =>
        `${k}: ${c.ir.params.find((p) => p.name === k)?.type === "action" ? "() => {}" : JSON.stringify(x)}`,
    )
    const entry = `{ name: "Default", props: { ${props.join(", ")} } }`
    if (!sf) return { path, before, after: `export const compositions = [\n  ${entry},\n]\n` }
    const array = sf
      .getVariableDeclarationOrThrow("compositions")
      .getFirstDescendantByKindOrThrow(SyntaxKind.ArrayLiteralExpression)
    const at = array.getStart() + 1
    return { path, before, after: replace(sf, at, at, "\n  " + entry + ",") }
  }
  const initializer = sample.object
    .getProperty(p.name)
    ?.asKindOrThrow(SyntaxKind.PropertyAssignment)
    .getInitializerOrThrow()
  const at = sample.object.getStart() + 1
  const after = initializer
    ? replace(sf!, initializer.getStart(), initializer.getEnd(), JSON.stringify(v))
    : replace(sf!, at, at, ` ${p.name}: ${JSON.stringify(v)}, `)
  return { path, before, after }
}

export function prepareEdit(c: Component, edit: Edit, tokens: TokensDef, library: Component[]): Change {
  if (edit.op === "variation") {
    const name = edit.name.trim()
    const original = c.compositions[edit.index]
    if (!name || !original) throw new Error("Choose a composition and enter a variation name")
    if (c.compositions.some((comp) => comp.name === name)) throw new Error("This variation already exists")
    const path = c.sf.getFilePath().replace(/\.loom\.tsx$/, ".compositions.json")
    const file = c.fixtures.find((f) => f.path === path)
    const params = Object.fromEntries(
      Object.entries(original.props).filter(([key]) =>
        c.ir.params.some((p) => p.name === key && !["action", "child"].includes(p.type)),
      ),
    )
    for (const p of c.ir.params) {
      if (p.name in params) validateArgument(p, params[p.name]!)
      else if (p.required && p.default === undefined && !["action", "child"].includes(p.type))
        throw new Error(`Missing ${p.name}`)
    }
    return writeExample(path, file?.source ?? null, (entries) => {
      if (!original.fixture && !original.object) entries.push({ name: original.name, params: { ...params } })
      entries.push({ name, params })
    })
  }
  if (edit.op === "argument") return compositionEdit(c, edit)
  const ir = findNode(c.ir.root, edit.node)
  if (!ir || ir.kind === "repeat") throw new Error("Select a primitive layer")
  const sf = c.sf
  const before = sf.getFullText()
  const el = sourceElement(c, edit.node)
  if (edit.op === "move") {
    const parentIR = findNode(c.ir.root, edit.parent)
    if (parentIR?.kind !== "primitive" || !["VStack", "HStack", "Pressable"].includes(parentIR.type))
      throw new Error("Drop into a flex stack")
    const target = sourceElement(c, edit.parent)
    const anchor = edit.beforeNode ? sourceElement(c, edit.beforeNode) : undefined
    const current = el.getParent()
    if (!Node.isJsxElement(current) || !c.directChildren.has(edit.node) ||
        (anchor && anchor.getParent() !== target) || target === el || target.getAncestors().includes(el))
      throw new Error("Choose a direct child and a slot outside its subtree")
    // Crossing a JSX expression boundary can change the scope of props or loop variables.
    const scope = (n: Node) => n.getFirstAncestorByKind(SyntaxKind.JsxExpression)
    if (scope(current) !== scope(target)) throw new Error("Move layers within the same expression scope")
    const siblings = current.getJsxChildren().filter(n => !Node.isJsxText(n) || n.getText().trim())
    if (current === target && (anchor === el || siblings[siblings.indexOf(el) + 1] === anchor))
      return { path: sf.getFilePath(), before, after: before }
    const indentAt = (pos: number) => before.slice(before.lastIndexOf("\n", pos - 1) + 1, pos).match(/^[ \t]*/)?.[0] ?? ""
    const from = el.getStart(), end = el.getEnd()
    const lineStart = before.lastIndexOf("\n", from - 1) + 1
    const alone = /^[ \t]*$/.test(before.slice(lineStart, from)) && /^[ \t]*\r?\n/.test(before.slice(end))
    const removeStart = alone ? lineStart : from
    const removeEnd = alone ? before.indexOf("\n", end) + 1 : end
    let at: number, until: number, insertion: string
    const newline = before.includes("\r\n") ? "\r\n" : "\n"
    const indent = indentAt(target.getStart())
    if (Node.isJsxSelfClosingElement(target)) {
      at = target.getStart()
      until = target.getEnd()
      insertion = target.getText().replace(/\s*\/>$/, ">") + newline + indent + "  " + el.getText() +
        newline + indent + "</" + target.getTagNameNode().getText() + ">"
    } else if (anchor) {
      at = until = anchor.getStart()
      insertion = el.getText() + newline + indentAt(at)
    } else {
      const closing = target.getClosingElement().getStart()
      const lineStart = before.lastIndexOf("\n", closing - 1) + 1
      if (/^[ \t]*$/.test(before.slice(lineStart, closing))) {
        at = until = lineStart
        insertion = indent + "  " + el.getText() + newline
      } else {
        at = until = closing
        insertion = newline + indent + "  " + el.getText() + newline + indent
      }
    }
    const edits = [[removeStart, removeEnd, ""], [at, until, insertion]] as const
    let after = before
    for (const [start, stop, text] of [...edits].sort((a,b) => b[0] - a[0]))
      after = after.slice(0, start) + text + after.slice(stop)
    return { path: sf.getFilePath(), before, after }
  }
  const opening = Node.isJsxElement(el) ? el.getOpeningElement() : el
  let after: string
  if (ir.kind === "component" && !["remove", "earlier", "later"].includes(edit.op))
    throw new Error("Select the instance definition to edit its properties")
  if (edit.op === "property" && ir.kind === "primitive") {
    const { key, value } = edit
    if (!Object.hasOwn(PROP_KINDS[ir.type], key) || key === "onPress")
      throw new Error("Unsupported layer property")
    const current = ir.props[key]
    if (current && !("lit" in current))
      throw new Error("This value is bound to code. Edit its composition input.")
    const expr = "{" + JSON.stringify(value) + "}"
    if (key === "content" && Node.isJsxElement(el)) {
      after = replace(sf, opening.getEnd(), el.getClosingElement().getStart(), expr)
    } else if (key === "content") {
      after = replace(
        sf,
        el.getStart(),
        el.getEnd(),
        opening.getText().replace(/\s*\/>$/, ">") + expr + "</" + opening.getTagNameNode().getText() + ">",
      )
    } else {
      const attr = opening.getAttribute(key)
      if (attr) after = replace(sf, attr.getStart(), attr.getEnd(), key + "=" + expr)
      else
        after = replace(
          sf,
          opening.getTagNameNode().getEnd(),
          opening.getTagNameNode().getEnd(),
          " " + key + "=" + expr,
        )
    }
  } else if (edit.op === "resize" && ir.kind === "primitive") {
    if (!Object.hasOwn(PROP_KINDS[ir.type], "width")) throw new Error("This layer has intrinsic dimensions")
    for (const key of ["width", "height"] as const) {
      const val = edit[key]
      if (val === undefined) continue
      const expr = ir.props[key]
      if (!Number.isFinite(val) || val < 1 || val > 100000 || (expr && !("lit" in expr)))
        throw new Error("This dimension is bound or outside the supported range")
      const attr = opening.getAttribute(key)
      const init = "{" + Math.round(val) + "}"
      if (attr) attr.asKindOrThrow(SyntaxKind.JsxAttribute).setInitializer(init)
      else opening.addAttribute({ name: key, initializer: init })
    }
    after = sf.getFullText()
  } else if (edit.op === "axis" && ir.kind === "primitive") {
    if (!["VStack", "HStack"].includes(ir.type)) throw new Error("Select a stack to change its direction")
    const name = edit.value === "horizontal" ? "HStack" : "VStack"
    const imports = sf
      .getImportDeclarations()
      .filter((i) => i.getModuleSpecifierValue() === "@loom/primitives" && !i.isTypeOnly())
      .flatMap((i) => i.getNamedImports())
    const existing = imports.find((n) => n.getName() === name && !n.isTypeOnly())
    let tag = existing?.getAliasNode()?.getText() ?? name
    if (!existing)
      while (sf.getDescendantsOfKind(SyntaxKind.Identifier).some((n) => n.getText() === tag))
        tag = "Loom" + tag
    // Build both replacements from the same snapshot. Parsing between them leaves an unmatched JSX tag.
    const first = opening.getTagNameNode()
    const closing = Node.isJsxElement(el) ? el.getClosingElement().getTagNameNode() : undefined
    const tail = closing
      ? before.slice(first.getEnd(), closing.getStart()) + tag + before.slice(closing.getEnd())
      : before.slice(first.getEnd())
    const addedImport = existing
      ? ""
      : `import { ${tag === name ? name : name + " as " + tag} } from "@loom/primitives"\n`
    after = addedImport + before.slice(0, first.getStart()) + tag + tail
  } else if (edit.op === "action" && ir.kind === "primitive") {
    const declared = c.ir.params.find((p) => p.name === edit.key)
    if (ir.type !== "Pressable" || (!declared && !/^on[A-Z][A-Za-z0-9]*$/.test(edit.key)))
      throw new Error("Use a callback name such as onContinue")
    if (declared && declared.type !== "action")
      throw new Error("That prop already exists with a different type")
    const fn = sf.getFunctionOrThrow(c.ir.name)
    const parameter = fn.getParameters()[0]
    const target = opening.getAttribute("onPress")
    if (target) target.asKindOrThrow(SyntaxKind.JsxAttribute).setInitializer("{" + edit.key + "}")
    else opening.addAttribute({ name: "onPress", initializer: "{" + edit.key + "}" })
    if (parameter) {
      const iface = sf.getInterfaceOrThrow(parameter.getTypeNodeOrThrow().getText())
      if (!declared) iface.addProperty({ name: edit.key, hasQuestionToken: true, type: "() => void" })
      const binding = parameter.getNameNode().asKindOrThrow(SyntaxKind.ObjectBindingPattern)
      if (!binding.getElements().some((e) => e.getName() === edit.key)) {
        const first = binding.getStart() + 1
        sf.insertText(first, " " + edit.key + (binding.getElements().length ? "," : " "))
      }
    } else {
      const name = c.ir.name + "Props"
      if (sf.getInterface(name))
        throw new Error("An unused props interface already exists. Bind it to the component in source first.")
      fn.addParameter({ name: "{ " + edit.key + " }", type: name, initializer: "{}" })
      sf.insertInterface(sf.getStatements().indexOf(fn), {
        name,
        isExported: true,
        properties: [{ name: edit.key, hasQuestionToken: true, type: "() => void" }],
      })
    }
    after = sf.getFullText()
  } else if (
    (edit.op === "insert" || edit.op === "draw" || edit.op === "instance") &&
    ir.kind === "primitive"
  ) {
    if (!["VStack", "HStack", "ZStack", "Pressable"].includes(ir.type))
      throw new Error("Select a frame to insert a layer")
    const imported = sf
      .getImportDeclarations()
      .filter((i) => i.getModuleSpecifierValue() === "@loom/primitives" && !i.isTypeOnly())
      .flatMap((i) => i.getNamedImports())
    const additions = new Map<string, string>()
    function tag(name: string, preferred = name): string {
      const existing = imported.find(
        (n) =>
          !n.isTypeOnly() &&
          n.getName() === name &&
          (preferred === name || n.getAliasNode()?.getText() === preferred),
      )
      if (existing) return existing.getAliasNode()?.getText() ?? name
      let local = preferred
      while (sf.getDescendantsOfKind(SyntaxKind.Identifier).some((n) => n.getText() === local))
        local = "Loom" + local
      additions.set(name, local)
      return local
    }
    let inner: string
    let componentImport = ""
    if (edit.op === "instance") {
      const target = library.find((item) => item.ir.id === edit.component)
      if (!target || target === c) throw new Error("Choose another component to insert")
      let specifier = relative(sf.getDirectoryPath(), target.sf.getFilePath()).replace(/\.tsx$/, "")
      if (!specifier.startsWith(".")) specifier = "./" + specifier
      const imported = sf
        .getImportDeclarations()
        .filter((d) => !d.isTypeOnly() && d.getModuleSpecifierSourceFile() === target.sf)
        .flatMap((d) => d.getNamedImports())
        .find((n) => !n.isTypeOnly() && n.getName() === target.ir.name)
      let local = imported?.getAliasNode()?.getText() ?? target.ir.name
      if (!imported) {
        const identifiers = new Set(sf.getDescendantsOfKind(SyntaxKind.Identifier).map((n) => n.getText()))
        while (identifiers.has(local)) local = "Loom" + local
        componentImport = `import { ${
          local === target.ir.name ? local : target.ir.name + " as " + local
        } } from ${JSON.stringify(specifier)}\n`
      }
      const attributes = target.ir.params
        .filter((p) => p.required && p.default === undefined)
        .map((p) => {
          const value = target.compositions[0]?.props[p.name]
          if (["string", "number", "boolean"].includes(typeof value))
            return ` ${p.name}={${JSON.stringify(value)}}`
          throw new Error(`Bind ${target.ir.name}.${p.name} in Loom source to insert this component.`)
        })
      inner = `<${local}${attributes.join("")} />`
    } else if (edit.op === "draw") {
      const { width, height, tool } = edit
      if (![width, height].every((v) => Number.isFinite(v) && v > 0 && v <= 100000))
        throw new Error("Invalid layer dimensions")
      const size = `width={${Math.round(width)}} height={${Math.round(height)}}`
      const paint = (name: string, role: string) =>
        Object.hasOwn(tokens.colors, role) ? ` ${name}="${role}"` : ""
      if (tool === "Text") {
        const text = tag("Text")
        inner = `<${text}>Text</${text}>`
      } else if (tool === "Button") {
        const button = tag("Button"),
          text = tag("Text")
        const radius = Object.hasOwn(tokens.radius, "md") ? ' cornerRadius="md"' : ""
        inner = `<${button} label="Button" ${size} align="center" justify="center"${paint(
          "background",
          "accent",
        )}${radius}><${text}${paint("color", "onAccent")}>Button</${text}></${button}>`
      } else if (tool === "Frame" || tool === "Rectangle") {
        const view = tag("View", tool)
        inner = `<${view} ${size}${paint("background", tool === "Frame" ? "surfaceRaised" : "accent")} />`
      } else throw new Error("Unknown drawing tool")
    } else {
      if (!Object.hasOwn(PROP_KINDS, edit.type)) throw new Error("Unknown primitive")
      const type = tag(edit.type)
      if (edit.type === "Text") inner = `<${type}>Text</${type}>`
      else if (edit.type === "Image") inner = `<${type} src="/image.png" width={48} height={48} />`
      else if (edit.type === "Icon") inner = `<${type} name="circle" />`
      else if (edit.type === "Pressable") {
        const text = tag("Text")
        inner = `<${type} label="Button"><${text}>Button</${text}></${type}>`
      } else if (["VStack", "HStack", "ZStack"].includes(edit.type)) {
        const fill = Object.hasOwn(tokens.colors, "surfaceRaised") ? ' background="surfaceRaised"' : ""
        inner = `<${type} width={160} height={96}${fill} />`
      } else inner = `<${type} />`
    }
    const indent =
      before.slice(before.lastIndexOf("\n", el.getStart() - 1) + 1, el.getStart()).match(/^\s*/)?.[0] ?? ""
    const children = "\n" + indent + "  " + inner + "\n" + indent
    const beforeNode = edit.op === "draw" && edit.beforeNode ? c.positions.get(edit.beforeNode) : undefined
    const sibling =
      beforeNode && Node.isJsxElement(el)
        ? el.getJsxChildren().find((n) => {
            const pos = sf.getLineAndColumnAtPos(n.getStart())
            return (
              (Node.isJsxElement(n) || Node.isJsxSelfClosingElement(n)) &&
              pos.line === beforeNode.line &&
              pos.column === beforeNode.col
            )
          })
        : undefined
    if (sibling) after = replace(sf, sibling.getStart(), sibling.getStart(), inner + "\n" + indent + "  ")
    else if (Node.isJsxElement(el)) {
      const end = el.getClosingElement().getStart()
      const last = el
        .getJsxChildren()
        .filter((n) => !Node.isJsxText(n) || n.getFullText().trim())
        .at(-1)
      after = replace(sf, last?.getEnd() ?? opening.getEnd(), end, children)
    } else {
      after = replace(
        sf,
        el.getStart(),
        el.getEnd(),
        opening.getText().replace(/\s*\/>$/, ">") + children + `</${opening.getTagNameNode().getText()}>`,
      )
    }
    after = componentImport + after
    if (additions.size)
      after =
        `import { ${[...additions]
          .map(([name, local]) => (local === name ? name : name + " as " + local))
          .join(", ")} } from "@loom/primitives"\n` + after
  } else {
    const parent = el.getParent()
    if (!Node.isJsxElement(parent)) throw new Error("Structural edits require a direct child of a stack")
    if (edit.op === "remove") after = replace(sf, el.getStart(), el.getEnd(), "")
    else {
      const siblings = parent.getJsxChildren().filter((n) => !(Node.isJsxText(n) && !n.getFullText().trim()))
      const other = siblings[siblings.indexOf(el) + (edit.op === "earlier" ? -1 : 1)]
      if (!other || !(Node.isJsxElement(other) || Node.isJsxSelfClosingElement(other)))
        throw new Error("No adjacent literal layer in that direction")
      const [a, b] = el.getStart() < other.getStart() ? [el, other] : [other, el]
      after = replace(
        sf,
        a.getStart(),
        b.getEnd(),
        b.getText() + before.slice(a.getEnd(), b.getStart()) + a.getText(),
      )
    }
  }
  return { path: sf.getFilePath(), before, after }
}
