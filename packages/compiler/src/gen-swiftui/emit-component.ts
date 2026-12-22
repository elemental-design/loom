import type { IRComponent, IRExpr, IRNode, IRParam } from "../ir/types.js"
import { domainOf, evalExpr, paramsOfExpr, type Value } from "../ir/eval.js"
import type { TokensDef } from "../tokens/define.js"
import { GENERATED_MARK, SwiftUIError, identifier, indent, swiftString, swiftToken, validateComponentName, swiftNamespaces } from "./common.js"
import { validateReferences } from "./references.js"
import { validateSwiftUIOptions, type SwiftUIOptions } from "./options.js"

type Kind = "string" | "boolean" | "number"
const stackProps = ["gap", "padding", "width", "height", "align", "justify", "background", "cornerRadius", "clip", "role", "label"]

export function emitSwiftUIComponent(ir: IRComponent, tokens: TokensDef, components: ReadonlyMap<string, IRComponent> = new Map([[ir.id, ir]]), options: SwiftUIOptions = {}, assetView?: (node: Extract<IRNode, { kind: "primitive" }>) => string): string {
  validateSwiftUIOptions(options)
  const access = options.accessLevel === "public" ? "public " : ""
  if (ir.irVersion !== 1) throw new SwiftUIError("Unsupported IR version")
  validateReferences(ir, components)
  validateComponentName(ir.name)
  // SwiftPM/Xcode generate unqualified references and a helper for resource bundles.
  if (options.resourceBundle === "module" && ["bundle", "foundation", "bundlefinder", "url", "processinfo"].includes(ir.name.toLowerCase())) {
    throw new SwiftUIError(`Component ${ir.name} conflicts with SwiftPM resource symbols; rename it or use resourceBundle: "main"`)
  }
  const params = new Map(ir.params.map(p => [p.name, p]))
  if (params.size !== ir.params.length) throw new SwiftUIError("Duplicate parameter name")
  const reservedProps = new Set([...swiftNamespaces, "LoomTokens", "LoomTypeStyle", "body", "self", "Self"])
  if (tokens.variants) for (const name of ["loomTheme", "_loomTheme", "LoomTypography"]) reservedProps.add(name)
  for (const p of ir.params) if (p.type === "enum") reservedProps.add(p.name + "Value")
  function reserveReferences(node: IRNode): void {
    if (node.kind === "component") reservedProps.add(components.get(node.ref)!.name)
    else for (const child of node.children) reserveReferences(child)
  }
  reserveReferences(ir.root)
  for (const p of ir.params) if (reservedProps.has(p.name)) throw new SwiftUIError(`Parameter ${p.name} conflicts with a generated Swift symbol`)
  function param(name: string): IRParam {
    const value = params.get(name)
    if (!value) throw new SwiftUIError(`Unknown parameter ${name}`)
    return value
  }
  function type(p: IRParam): string {
    identifier(p.name)
    if (["string", "boolean", "number"].includes(p.type)) return { string: "Swift.String", boolean: "Swift.Bool", number: "Swift.Double" }[p.type as Kind] + (!p.required && p.default === undefined ? "?" : "")
    if (p.type === "action") {
      if (p.default !== undefined) throw new SwiftUIError("Action defaults are unsupported")
      return p.required ? "() -> Swift.Void" : "(() -> Swift.Void)?"
    }
    // Enum variants are statically resolved while the public Swift API remains strongly typed.
    if (p.type === "enum" && p.values?.length && new Set(p.values).size === p.values.length) return `${identifier(p.name + "Value")}${!p.required && p.default === undefined ? "?" : ""}`
    throw new SwiftUIError(`Unsupported parameter type ${p.type} (${p.name})`)
  }
  function expression(e: IRExpr, expected: Kind): string {
    if ("lit" in e && typeof e.lit === "number" && !Number.isFinite(e.lit)) throw new SwiftUIError("Non-finite number literal")
    if ("lit" in e && typeof e.lit === expected) return typeof e.lit === "string" ? swiftString(e.lit) : String(e.lit)
    if ("param" in e) {
      const p = param(e.param)
      if (p.type !== expected && !(expected === "string" && p.type === "enum")) throw new SwiftUIError(`Expected ${expected} parameter, got ${p.type}`)
      const optional = !p.required && p.default === undefined
      const value = identifier(p.name) + (p.type === "enum" ? optional ? "?.rawValue" : ".rawValue" : "")
      return optional ? `(${value} ?? ${expected === "string" ? '""' : expected === "boolean" ? "false" : "0"})` : value
    }
    if ("cond" in e) return `(${condition(e.cond)} ? ${expression(e.then, expected)} : ${expression(e.else, expected)})`
    if (expected === "boolean" && "not" in e) return `!(${condition(e.not)})`
    if (expected === "boolean" && "op" in e && ["&&", "||"].includes(e.op)) return `(${condition(e.l)} ${e.op} ${condition(e.r)})`
    if (expected === "boolean" && "op" in e && ["===", "!==", "<", ">", "<=", ">="].includes(e.op)) {
      if ([...paramsOfExpr(e)].some(name => !param(name).required && param(name).default === undefined)) throw new SwiftUIError("Comparisons of optional parameters require an explicit default")
      const kind = infer(e.l)
      if (kind !== infer(e.r) || (!['===', '!=='].includes(e.op) && kind !== 'number')) throw new SwiftUIError("Unsupported comparison types")
      return `(${expression(e.l, kind)} ${e.op === "===" ? "==" : e.op === "!==" ? "!=" : e.op} ${expression(e.r, kind)})`
    }
    if ("op" in e && e.op === "+" && (expected === "string" || expected === "number") && infer(e.l) === expected && infer(e.r) === expected) {
      if ([...paramsOfExpr(e)].some(name => !param(name).required && param(name).default === undefined)) throw new SwiftUIError("Concatenation/addition of optional parameters requires an explicit default")
      return `(${expression(e.l, expected)} + ${expression(e.r, expected)})`
    }
    throw new SwiftUIError(`Unsupported ${expected} expression; use literals, typed parameters, or conditional expressions`)
  }
  function infer(e: IRExpr): Kind {
    if ("cond" in e && infer(e.then) === infer(e.else)) return infer(e.then)
    if ("lit" in e && ["string", "number", "boolean"].includes(typeof e.lit)) return typeof e.lit as Kind
    if ("param" in e) { const t = param(e.param).type; if (t === "enum") return "string"; if (["string", "number", "boolean"].includes(t)) return t as Kind }
    if ("not" in e || ("op" in e && e.op !== "+")) return "boolean"
    if ("op" in e && e.op === "+" && infer(e.l) === infer(e.r) && infer(e.l) !== "boolean") return infer(e.l)
    throw new SwiftUIError("Unsupported expression type")
  }
  function condition(e: IRExpr): string {
    const kind = infer(e)
    if (kind === "string") return `!(${expression(e, "string")}).isEmpty`
    if (kind === "number") return `(${expression(e, "number")} != 0)`
    return expression(e, "boolean")
  }
  function closed(e: IRExpr, map: (value: Value) => string): string {
    const names = [...paramsOfExpr(e)]
    if (names.length > 1) throw new SwiftUIError("Compound style variants are unsupported")
    if (!names.length) {
      try { return map(evalExpr(e, { params: {}, vars: {} })) } catch (error) { throw new SwiftUIError((error as Error).message) }
    }
    const p = param(names[0]!)
    const domain = domainOf(p)
    if (!domain || (!p.required && p.default === undefined)) throw new SwiftUIError(`Style must be statically resolved from a required/defaulted enum or boolean (${p.name})`)
    const values = domain.map(value => {
      try { return map(evalExpr(e, { params: { [p.name]: value }, vars: {} })) } catch (error) { throw new SwiftUIError((error as Error).message) }
    })
    return values.slice(0, -1).reduceRight((rest, value, index) => `(${identifier(p.name)} == ${p.type === "enum" ? `.v${index}` : String(domain[index])} ? ${value} : ${rest})`, values.at(-1)!)
  }
  function token(value: Value, table: Record<string, unknown>, prefix: string): string {
    if ((typeof value !== "string" && typeof value !== "number") || !Object.hasOwn(table, String(value))) throw new SwiftUIError(`Unknown ${prefix} token ${JSON.stringify(value)}`)
    return swiftToken(String(value), prefix, !!tokens.variants)
  }
  const color = (v: Value) => v === "transparent" ? "SwiftUI.Color.clear" : token(v, tokens.colors, "LoomTokens.")
  const space = (v: Value) => token(v, tokens.spacing, "LoomTokens.Spacing.")
  function choice(value: Value, choices: Record<string, string>): string {
    if (typeof value !== "string" || !Object.hasOwn(choices, value)) throw new SwiftUIError(`Unsupported value ${JSON.stringify(value)}`)
    return choices[value]!
  }
  function componentArgument(e: IRExpr, target: IRParam, owner: IRComponent): string {
    const context = `${owner.name}.${target.name}`
    const enumCase = (value: Value): string => {
      const index = typeof value === "string" ? target.values?.indexOf(value) : -1
      if (index === undefined || index < 0) throw new SwiftUIError(`Value ${JSON.stringify(value)} is outside the enum domain of ${context}`)
      return `${identifier(owner.name)}.${identifier(target.name + "Value")}.v${index}`
    }
    const fallback = target.default === undefined ? undefined : target.type === "enum" ? enumCase(target.default) : typeof target.default === "string" ? swiftString(target.default) : String(target.default)
    if ("cond" in e) return `(${condition(e.cond)} ? ${componentArgument(e.then, target, owner)} : ${componentArgument(e.else, target, owner)})`
    if ("param" in e) {
      const source = param(e.param)
      const optional = !source.required && source.default === undefined
      if (source.type !== target.type && !(source.type === "enum" && target.type === "string")) throw new SwiftUIError(`Incompatible parameter ${source.name} (${source.type}) for ${context} (${target.type})`)
      if (optional && target.required && fallback === undefined) throw new SwiftUIError(`Optional parameter ${source.name} cannot supply required ${context} without a default`)
      let value = identifier(source.name)
      if (source.type === "enum" && target.type === "string") value += optional ? "?.rawValue" : ".rawValue"
      else if (target.type === "enum") {
        if (!source.values?.length) throw new SwiftUIError(`Empty enum domain for ${source.name}`)
        const cases = source.values.map(enumCase)
        const mapped = (subject: string) => cases.slice(0, -1).reduceRight((rest, item, i) => `(${subject} == .v${i} ? ${item} : ${rest})`, cases.at(-1)!)
        // Each component owns its enum type. Map by raw value, never by case index.
        value = optional ? `${value}.map { ${mapped("$0")} }` : mapped(value)
      }
      return optional && fallback !== undefined ? `(${value} ?? ${fallback})` : value
    }
    if (target.type === "enum") return closed(e, enumCase)
    if (target.type === "action") throw new SwiftUIError(`Action ${context} must reference an action parameter`)
    if (!["string", "boolean", "number"].includes(target.type)) throw new SwiftUIError(`Unsupported component parameter ${context} (${target.type})`)
    return expression(e, target.type as Kind)
  }
  function emit(node: IRNode, parent?: "HStack" | "VStack"): string {
    if (node.kind === "component") {
      const target = components.get(node.ref)!
      const known = new Set(target.params.map(p => p.name))
      for (const name of Object.keys(node.props)) if (!known.has(name)) throw new SwiftUIError(`Unknown prop ${target.name}.${name} (node ${node.id})`)
      const args = target.params.flatMap(p => {
        const value = node.props[p.name]
        if (!value) {
          if (p.required && p.default === undefined) throw new SwiftUIError(`Missing required prop ${target.name}.${p.name} (node ${node.id})`)
          return []
        }
        return [`${identifier(p.name)}: ${componentArgument(value, p, target)}`]
      })
      const output = `${identifier(target.name)}(${args.join(", ")})`
      return node.when ? `if ${condition(node.when)} {\n${indent(output)}\n}` : output
    }
    if (node.kind !== "primitive") throw new SwiftUIError(`Unsupported node kind ${node.kind}`)
    const p = node.props
    if (assetView && (node.type === "Image" || node.type === "Icon")) return assetView(node)
    const supported: Record<string, string[]> = {
      HStack: stackProps, VStack: stackProps,
      ZStack: ["alignment", "width", "height", "background", "cornerRadius", "clip", "role", "label"],
      Text: ["content", "typography", "color", "align", "lines", "role", "label"],
      Spacer: ["min"], Divider: ["axis", "inset", "color"],
      Pressable: [...stackProps, "direction", "onPress", "disabled"],
    }
    const allowed = supported[node.type]
    if (!allowed) throw new SwiftUIError(`Unsupported node ${node.type}; keep platform images/icons in the native shell`)
    for (const key of Object.keys(p)) if (!allowed.includes(key)) throw new SwiftUIError(`Unsupported ${node.type}.${key}`)
    const style = (name: string, map: (v: Value) => string, fallback: string) => p[name] ? closed(p[name]!, map) : fallback
    let output: string
    const modifiers: string[] = []
    if (node.type === "Text") {
      if (!p.content || node.children.length) throw new SwiftUIError("Text requires content and no node children")
      const content = expression(p.content, "string")
      output = `SwiftUI.Text(verbatim: ${content})`
      modifiers.push(`.modifier(LoomTypeStyle(${style("typography", v => token(v, tokens.typography, "."), token("body", tokens.typography, "."))}${tokens.variants ? ", theme: loomTheme" : ""}))`)
      modifiers.push(`.foregroundStyle(${style("color", color, color("textPrimary"))})`)
      if (p.align) modifiers.push(`.multilineTextAlignment(${closed(p.align, v => choice(v, { start: ".leading", center: ".center", end: ".trailing" }))})`)
      if (p.lines) modifiers.push(`.lineLimit(${closed(p.lines, v => { if (typeof v !== "number" || !Number.isInteger(v) || v < 1) throw new SwiftUIError("Text.lines must be a positive integer"); return String(v) })})`)
      else modifiers.push(".fixedSize(horizontal: false, vertical: true)")
      output += "\n" + modifiers.map(m => "    " + m).join("\n")
      // Empty content occupies no gap on the web, including inside a stack.
      output = `if !(${content}).isEmpty {\n${indent(output)}\n}`
    } else if (node.type === "Spacer") {
      if (node.children.length || !parent) throw new SwiftUIError("Spacer must be a child of HStack/VStack")
      output = `SwiftUI.Spacer(minLength: ${style("min", space, "0")})`
    } else if (node.type === "Divider") {
      if (node.children.length) throw new SwiftUIError("Divider cannot have children")
      const axis = p.axis ? closed(p.axis, v => choice(v, { horizontal: "horizontal", vertical: "vertical" })) : "horizontal"
      if (!["horizontal", "vertical"].includes(axis)) throw new SwiftUIError("Divider axis variants are unsupported")
      output = `SwiftUI.Rectangle().fill(${style("color", color, color("separator"))})\n    .frame(${axis === "horizontal" ? "height" : "width"}: 1)`
      if (p.inset) output += `\n    .padding(.${axis}, ${closed(p.inset, space)})`
      output += "\n    .accessibilityHidden(true)"
    } else {
      let stack: string = node.type
      if (stack === "Pressable") stack = p.direction ? closed(p.direction, v => choice(v, { horizontal: "HStack", vertical: "VStack" })) : "HStack"
      if (!["HStack", "VStack", "ZStack"].includes(stack)) throw new SwiftUIError("Stack direction variants are unsupported")
      let align = ".center"
      if (stack === "ZStack") align = style("alignment", v => choice(v, { topStart: ".topLeading", top: ".top", topEnd: ".topTrailing", start: ".leading", center: ".center", end: ".trailing", bottomStart: ".bottomLeading", bottom: ".bottom", bottomEnd: ".bottomTrailing" }), ".center")
      else align = style("align", v => choice(v, stack === "VStack" ? { start: ".leading", center: ".center", end: ".trailing", stretch: ".leading" } : { start: ".top", center: ".center", end: ".bottom", stretch: ".top" }), stack === "VStack" ? ".leading" : ".top")
      let children = node.children.map(child => emit(child, stack === "HStack" || stack === "VStack" ? stack : undefined))
      // Loom stacks stretch on the cross axis by default. Apply to children, not the stack.
      if (stack !== "ZStack" && (!p.align || ("lit" in p.align && p.align.lit === "stretch"))) children = children.map(child => `SwiftUI.Group {\n${indent(child)}\n}.frame(${stack === "VStack" ? "maxWidth" : "maxHeight"}: .infinity, alignment: ${stack === "VStack" ? ".leading" : ".top"})`)
      else if (p.align && !("lit" in p.align)) throw new SwiftUIError("Cross-axis alignment variants are unsupported")
      const justify = style("justify", v => choice(v, { start: "start", center: "center", end: "end" }), "start")
      if (!["start", "center", "end"].includes(justify)) throw new SwiftUIError("Justification variants are unsupported")
      const cross = align === ".leading" || align === ".top" ? "start" : align === ".trailing" || align === ".bottom" ? "end" : "center"
      const horizontal = stack === "VStack" ? cross : justify
      const vertical = stack === "VStack" ? justify : cross
      const frameAlign = stack === "ZStack" ? align : ({
        start_start: ".topLeading", start_center: ".leading", start_end: ".bottomLeading",
        center_start: ".top", center_center: ".center", center_end: ".bottom",
        end_start: ".topTrailing", end_center: ".trailing", end_end: ".bottomTrailing",
      } as Record<string, string>)[`${horizontal}_${vertical}`]!
      output = `SwiftUI.${stack}(alignment: ${align}${stack === "ZStack" ? "" : `, spacing: ${style("gap", space, "0")}`}) {\n${indent(children.join("\n"))}\n}`
      if (p.padding) output += `\n.padding(${closed(p.padding, space)})`
      for (const axis of ["width", "height"] as const) if (p[axis]) {
        const expr = p[axis]!
        // Shape-changing variants and percentages need an explicit layout implementation.
        if (!("lit" in expr)) throw new SwiftUIError(`${axis} must be literal (percentage sizing is unsupported)`)
        if (expr.lit === "fill") output += `\n.frame(${axis === "width" ? "maxWidth" : "maxHeight"}: .infinity, alignment: ${frameAlign})`
        else if (expr.lit === "hugging") output += `\n.fixedSize(horizontal: ${axis === "width"}, vertical: ${axis === "height"})`
        else if (typeof expr.lit === "number" && Number.isFinite(expr.lit) && expr.lit >= 0) output += `\n.frame(${axis}: ${expr.lit}, alignment: ${frameAlign})`
        else throw new SwiftUIError(`Unsupported ${axis} ${JSON.stringify(expr.lit)}`)
      }
      const radius = style("cornerRadius", v => token(v, tokens.radius, "LoomTokens.Radius."), "0")
      if (p.background) output += `\n.background(${closed(p.background, color)}, in: SwiftUI.RoundedRectangle(cornerRadius: ${radius}))`
      if (p.clip) {
        if (!("lit" in p.clip) || typeof p.clip.lit !== "boolean") throw new SwiftUIError("clip must be a literal boolean")
        if (p.clip.lit) output += `\n.clipShape(SwiftUI.RoundedRectangle(cornerRadius: ${radius}))`
      }
      if (node.type === "Pressable") {
        let action = "{}"
        if (p.onPress) {
          if (!("param" in p.onPress) || param(p.onPress.param).type !== "action") throw new SwiftUIError("onPress must reference an action parameter")
          const actionParam = param(p.onPress.param)
          action = `{ ${identifier(actionParam.name)}${actionParam.required ? "()" : "?()"} }`
        }
        output = `SwiftUI.Button(action: ${action}) {\n${indent(output)}\n}.buttonStyle(.plain)`
        if (p.disabled) output += `\n.disabled(${expression(p.disabled, "boolean")})`
      }
    }
    if (p.role) {
      const role = closed(p.role, v => choice(v, { header: "header", text: "text", none: "none" }))
      if (role === "header") output = `SwiftUI.Group {\n${indent(output)}\n}.accessibilityAddTraits(.isHeader)`
      else if (role !== "text" && role !== "none") throw new SwiftUIError("Role variants are unsupported")
    }
    if (p.label) output = `SwiftUI.Group {\n${indent(output)}\n}.accessibilityLabel(SwiftUI.Text(verbatim: ${expression(p.label, "string")}))`
    if (node.when) output = `if ${condition(node.when)} {\n${indent(output)}\n}`
    return output
  }
  const theme = tokens.variants ? "@SwiftUI.Environment(\\.loomTheme) private var loomTheme" : ""
  const properties = ir.params.map(p => `let ${identifier(p.name)}: ${type(p)}`).join("\n")
  const enums = ir.params.filter(p => p.type === "enum").map(p => `${access}enum ${identifier(p.name + "Value")}: Swift.String {\n${p.values!.map((v, i) => `    case v${i} = ${swiftString(v)}`).join("\n")}\n}`).join("\n")
  const args = ir.params.map(p => {
    let fallback = p.default === undefined ? !p.required ? " = nil" : "" : ` = ${typeof p.default === "string" ? swiftString(p.default) : p.default}`
    if (p.default !== undefined) {
      if (p.type === "enum") { const index = p.values!.indexOf(String(p.default)); if (index < 0) throw new SwiftUIError("Enum default is outside its domain"); fallback = ` = .v${index}` }
      else if (typeof p.default !== p.type) throw new SwiftUIError(`Invalid default for ${p.name}`)
    }
    return `${identifier(p.name)}: ${p.type === "action" && p.required ? "@escaping " : ""}${type(p)}${fallback}`
  }).join(", ")
  const initializer = `${access}init(${args}) {\n${ir.params.map(p => `    self.${identifier(p.name)} = ${identifier(p.name)}`).join("\n")}\n}`
  return `${GENERATED_MARK}. Source: ${ir.source.replace(/[\r\n]/g, " ")} (${ir.hash.replace(/[\r\n]/g, " ")}).\nimport SwiftUI\n\n${access}struct ${identifier(ir.name)}: SwiftUI.View {\n${indent([enums, theme, properties, initializer].filter(Boolean).join("\n\n"))}\n\n    ${access}var body: some SwiftUI.View {\n${indent(emit(ir.root), 8)}\n    }\n}\n`
}
