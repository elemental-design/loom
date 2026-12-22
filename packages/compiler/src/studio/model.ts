import { basename, relative, resolve } from "node:path"
import { existsSync, realpathSync } from "node:fs"
import { Node, SyntaxKind, type ObjectLiteralExpression, type SourceFile } from "ts-morph"
import { readFixtures, type FixtureEntry, type FixtureFile } from "./fixtures.js"
import { extractFile } from "../extract/extract.js"
import { loadProject } from "../extract/project.js"
import { formatDiagnostic } from "../diagnostics.js"
import { evalExpr, type Env, type Value } from "../ir/eval.js"
import type { IRComponent, IRNode, PrimitiveName } from "../ir/types.js"

export interface Scene {
  type: PrimitiveName
  owner: string
  instanceOwner?: string
  insertionAnchor?: string
  display?: string
  action?: string
  node: string
  props: Record<string, Value>
  children: Scene[]
}
export interface Composition {
  name: string
  props: Record<string, Value>
  fixture?: FixtureEntry
  entry?: ObjectLiteralExpression
  object?: ObjectLiteralExpression
}
export interface Component {
  ir: IRComponent
  sf: SourceFile
  positions: Map<string, { line: number; col: number }>
  labels: Map<string, string>
  directChildren: Set<string>
  compositions: Composition[]
  fixtures: FixtureFile[]
  screen: boolean
  compositionFile?: SourceFile
}

export function literal(node: Node): Value {
  if (Node.isAsExpression(node) || Node.isSatisfiesExpression(node) || Node.isParenthesizedExpression(node))
    return literal(node.getExpression())
  if (Node.isStringLiteral(node) || Node.isNoSubstitutionTemplateLiteral(node)) return node.getLiteralValue()
  if (Node.isNumericLiteral(node)) return node.getLiteralValue()
  if (node.getKind() === SyntaxKind.TrueKeyword) return true
  if (node.getKind() === SyntaxKind.FalseKeyword) return false
  if (node.getKind() === SyntaxKind.NullKeyword) return null
  if (Node.isPrefixUnaryExpression(node) && node.getOperatorToken() === SyntaxKind.MinusToken)
    return -Number(literal(node.getOperand()))
  if (Node.isArrayLiteralExpression(node)) return node.getElements().map(literal)
  if (Node.isObjectLiteralExpression(node))
    return Object.fromEntries(
      node.getProperties().map((p) => {
        if (!Node.isPropertyAssignment(p)) throw new Error("Composition props require named properties")
        const name = p.getNameNode()
        return [
          Node.isStringLiteral(name) ? name.getLiteralValue() : name.getText(),
          literal(p.getInitializerOrThrow()),
        ]
      }),
    )
  // Callbacks belong to the application. Studio preserves their source and never executes them.
  if (Node.isArrowFunction(node) || Node.isFunctionExpression(node)) return null
  throw new Error(
    `Expected literal composition data at ${node.getSourceFile().getBaseName()}:${node.getStartLineNumber()}`,
  )
}

function objectProp(object: ObjectLiteralExpression, key: string) {
  return object.getPropertyOrThrow(key).asKindOrThrow(SyntaxKind.PropertyAssignment).getInitializerOrThrow()
}
function readCompositions(sf: SourceFile): Composition[] {
  let init = sf.getVariableDeclarationOrThrow("compositions").getInitializerOrThrow()
  while (Node.isAsExpression(init) || Node.isSatisfiesExpression(init)) init = init.getExpression()
  return init
    .asKindOrThrow(SyntaxKind.ArrayLiteralExpression)
    .getElements()
    .map((element) => {
      const entry = element.asKindOrThrow(SyntaxKind.ObjectLiteralExpression)
      const name = literal(objectProp(entry, "name"))
      if (typeof name !== "string" || !name.trim()) throw new Error("A composition needs a name")
      const object = objectProp(entry, "props").asKindOrThrow(SyntaxKind.ObjectLiteralExpression)
      return { name, props: literal(object) as Record<string, Value>, entry, object }
    })
}
export function readComponents(root: string, glob: string): Component[] {
  const project = loadProject(root, glob)
  const ids = new Set<string>()
  const names = new Set<string>()
  return project.getSourceFiles().map((sf) => {
    const path = sf.getFilePath()
    if (!realpathSync(path).startsWith(realpathSync(root) + "/"))
      throw new Error(`Component outside project: ${path}`)
    const result = extractFile(sf, relative(root, path))
    const { ir, positions } = result
    if (!ir || !positions) throw new Error(result.diagnostics.map(formatDiagnostic).join("\n"))
    if (ids.has(ir.id) || names.has(ir.name.toLowerCase()))
      throw new Error(`Duplicate component ${ir.id} / ${ir.name}`)
    ids.add(ir.id)
    names.add(ir.name.toLowerCase())
    const companion = path.replace(/\.loom\.tsx$/, ".compositions.ts")
    if (existsSync(companion) && !realpathSync(companion).startsWith(realpathSync(root) + "/"))
      throw new Error("Composition outside project")
    const compositionFile = existsSync(companion) ? project.addSourceFileAtPath(companion) : undefined
    const compositions = compositionFile ? readCompositions(compositionFile) : []
    const fixtures = readFixtures(root, path, ir)
    for (const file of fixtures)
      file.entries.forEach((entry, index) => {
        if (entry.visible !== false)
          compositions.push({ name: entry.name, props: entry.params ?? {}, fixture: { file, index } })
      })
    const metadata = sf
      .getVariableDeclaration("loom")
      ?.getFirstDescendantByKind(SyntaxKind.ObjectLiteralExpression)
    const kind = metadata?.getProperty("kind")?.asKind(SyntaxKind.PropertyAssignment)?.getInitializer()
    const screen = kind && Node.isStringLiteral(kind) ? kind.getLiteralValue() === "screen" : false
    if (!compositions.length) {
      const props: Record<string, Value> = {}
      for (const p of ir.params)
        if (p.required && p.default === undefined) {
          props[p.name] =
            p.type === "array"
              ? []
              : p.type === "number"
              ? 0
              : p.type === "boolean"
              ? false
              : p.type === "enum"
              ? p.values![0]!
              : p.type === "action"
              ? null
              : p.type === "icon"
              ? "circle"
              : p.name
        }
      compositions.push({ name: "Default", props })
    }
    const directPositions = new Set<string>()
    const sourceTags = new Map<string, string>()
    for (const element of [
      ...sf.getDescendantsOfKind(SyntaxKind.JsxOpeningElement),
      ...sf.getDescendantsOfKind(SyntaxKind.JsxSelfClosingElement),
    ]) {
      const { line, column } = sf.getLineAndColumnAtPos(element.getStart())
      const key = line + ":" + column
      sourceTags.set(key, element.getTagNameNode().getText())
      const jsx = Node.isJsxOpeningElement(element) ? element.getParent() : element
      if (Node.isJsxElement(jsx.getParent())) directPositions.add(key)
    }
    const labels = new Map(
      [...positions].flatMap(([id, p]) => {
        const name = sourceTags.get(p.line + ":" + p.col)
        return name && !id.includes("@") ? [[id, name] as const] : []
      }),
    )
    const directChildren = new Set(
      [...positions]
        .filter(([id, p]) => !id.includes("@") && directPositions.has(p.line + ":" + p.col))
        .map(([id]) => id),
    )
    return { ir, sf, positions, labels, directChildren, compositions, compositionFile, fixtures, screen }
  })
}

export function renderScene(all: Component[], component: Component, props: Record<string, Value>): Scene {
  const byId = new Map(all.map((c) => [c.ir.id, c]))
  function expand(
    c: Component,
    args: Record<string, Value>,
    ancestors: string[],
    actions: Record<string, string>,
  ): Scene {
    if (ancestors.includes(c.ir.id)) throw new Error(`Recursive component ${c.ir.name}`)
    const params: Record<string, Value> = {}
    for (const p of c.ir.params) {
      const value = args[p.name] === undefined ? p.default : args[p.name]
      if (value !== undefined) params[p.name] = value
    }
    function walk(n: IRNode, env: Env): Scene[] {
      if (n.when && !evalExpr(n.when, env)) return []
      if (n.kind === "repeat") {
        const values = evalExpr(n.over, env)
        if (!Array.isArray(values)) throw new Error(`${c.ir.name}: repeat expects an array`)
        return values.flatMap((v) =>
          n.children.flatMap((child) => walk(child, { ...env, vars: { ...env.vars, [n.as]: v } })),
        )
      }
      const values = Object.fromEntries(
        Object.entries(n.props)
          .map(([k, e]) => [k, evalExpr(e, env)])
          .filter(([, v]) => v != null),
      )
      const insertionAnchor = c.directChildren.has(n.id) ? n.id : undefined
      if (n.kind === "component") {
        const target = byId.get(n.ref)
        if (!target) throw new Error(`Unknown component ${n.name}`)
        const forwarded: Record<string, string> = {}
        for (const p of target.ir.params) {
          const expression = n.props[p.name]
          if (p.type === "action" && expression && "param" in expression && actions[expression.param])
            forwarded[p.name] = actions[expression.param]!
        }
        return [
          {
            ...expand(target, values, [...ancestors, c.ir.id], forwarded),
            insertionAnchor,
            instanceOwner: c.ir.id,
          },
        ]
      }
      const action =
        n.props.onPress && "param" in n.props.onPress ? actions[n.props.onPress.param] : undefined
      return [
        {
          type: n.type,
          action,
          insertionAnchor,
          display: c.labels.get(n.id),
          owner: c.ir.id,
          node: n.id,
          props: values,
          children: n.children.flatMap((child) => walk(child, env)),
        },
      ]
    }
    const node = walk(c.ir.root, { params, vars: {} })[0]
    if (!node) throw new Error(`Empty root in ${c.ir.name}`)
    return node
  }
  return expand(
    component,
    props,
    [],
    Object.fromEntries(component.ir.params.filter((p) => p.type === "action").map((p) => [p.name, p.name])),
  )
}

export function compositionPath(c: Component) {
  return resolve(c.sf.getDirectoryPath(), basename(c.ir.source, ".loom.tsx") + ".compositions.ts")
}
