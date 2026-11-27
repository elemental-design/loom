import { execFileSync } from "node:child_process"
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync, rmSync, symlinkSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, test } from "vitest"
import type { IRComponent, IRExpr, IRNode } from "../ir/types.js"
import type { TokensDef } from "../tokens/define.js"
import { generateSwiftUI, runGenSwiftUI } from "./gen.js"
import { emitSwiftUIComponent } from "./emit-component.js"
import { emitSwiftUITokens, type SwiftUIOptions } from "./emit-tokens.js"
import { GENERATED_MARK, swiftString } from "./common.js"
import { extractProject } from "../extract/extract.js"

const tokens: TokensDef = {
  seeds: { neutral: "#74777c", accent: "#315da8" },
  colors: {
    surface: { from: "neutral", tone: 100, comment: "Card" }, textPrimary: { from: "neutral", tone: 18, comment: "Text" },
    separator: { from: "neutral", tone: 88, comment: "Border" }, accent: { from: "accent", tone: 40, comment: "Action" },
  },
  contrast: [["textPrimary", "surface", 4.5]], spacing: { 1: 4, 2: 8 }, radius: { sm: 4 },
  typography: { body: { size: 16, line: 26, weight: 400 }, "small-label": { size: 12, line: 18, weight: 500 } },
}
const lit = (value: string | number | boolean): IRExpr => ({ lit: value })
const node = (type: Extract<IRNode, { kind: "primitive" }>["type"], props: Record<string, IRExpr> = {}, children: IRNode[] = []): IRNode => ({ kind: "primitive", id: "n0", type, props, children })
const text = (content: IRExpr = { param: "title" }): IRNode => node("Text", { content })
const component = (root: IRNode = text()): IRComponent => ({ irVersion: 1, id: "cmp_example", name: "Example", version: "1", source: "Example.loom.tsx", hash: "abc", params: [{ name: "title", type: "string", required: true }], root })
const emit = (ir = component()) => emitSwiftUIComponent(ir, tokens)
const literalSamples = [
  Array.from({ length: 32 }, (_, i) => String.fromCharCode(i)).join(""),
  'literal \\b \\f \\u0001 \\(title) "quote"',
  "Español · Українська · ქართული · 日本語 · café · cafe\u0301 · 🧑🏽‍💻 · \u{10ffff}",
]
function literalComponent(): IRComponent {
  const value = literalSamples.join("\n")
  return {
    ...component(node("Text", { content: lit(value), label: lit(value) })),
    name: "LiteralProbe", id: "cmp_literal_probe",
    params: [
      { name: "title", type: "string", required: false, default: value },
      { name: "tone", type: "enum", required: false, default: value, values: [value, "ordinary"] },
    ],
  }
}
const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })
function fixture(): string {
  const dir = mkdtempSync(join(tmpdir(), "loom-swiftui-")); dirs.push(dir)
  mkdirSync(join(dir, ".loom"))
  writeFileSync(join(dir, "loom.config.ts"), `export default ${JSON.stringify({ tokens: "./tokens.ts", components: "unused", out: { ir: ".loom", generated: "unused", web: "unused" }, web: { cnImport: "", componentDir: "" }, swiftui: { out: "native" } })}`)
  writeFileSync(join(dir, "tokens.ts"), `export default ${JSON.stringify(tokens)}`)
  writeFileSync(join(dir, ".loom/Example.ir.json"), JSON.stringify(component()))
  return dir
}
function interactive(): IRComponent {
  const ir = component(node("VStack", { align: lit("start"), gap: lit(2), width: lit("fill"), background: { cond: { param: "enabled" }, then: lit("accent"), else: lit("surface") } }, [
    node("Text", { content: { param: "title" }, role: lit("header"), label: lit("Heading"), lines: lit(2) }),
    { ...text(), when: { param: "enabled" } },
    node("HStack", { align: lit("center") }, [text(), node("Spacer", { min: lit(1) }), text(lit("Other"))]),
    node("Divider", { axis: lit("vertical"), inset: lit(1) }),
    node("ZStack", { alignment: lit("bottomEnd"), height: lit(80), width: lit("fill") }, [text()]),
    node("Pressable", { align: lit("center"), onPress: { param: "action" }, disabled: { not: { param: "enabled" } }, padding: lit(2), cornerRadius: lit("sm"), clip: lit(true) }, [text()]),
  ]))
  ir.params.push({ name: "enabled", type: "boolean", required: false, default: true }, { name: "action", type: "action", required: false })
  return ir
}
const reference = (target: IRComponent, props: Record<string, IRExpr> = {}): Extract<IRNode, { kind: "component" }> => ({ kind: "component", id: "n0", ref: target.id, name: target.name, props })
function collisionComponents(): IRComponent[] {
  const names = ["Button", "Text", "Color", "View", "Font", "String", "Bool", "Double", "Void", "CGFloat", "HStack", "VStack", "ZStack", "Spacer", "Divider", "Group", "Rectangle", "RoundedRectangle", "ViewModifier", "ScaledMetric", "UIFont", "NSFont"]
  const children = names.map(name => ({ ...component(text(lit(name))), name, id: `cmp_${name.toLowerCase()}` }))
  const wrapper = component(node("VStack", { align: lit("start"), background: lit("transparent") }, children.map(child => reference(child, { title: lit("Hello") }))))
  wrapper.name = "CollisionCatalog"; wrapper.id = "cmp_catalog"
  const props = component(text({ param: "Text" }))
  props.name = "FrameworkProps"; props.id = "cmp_framework_props"
  props.params = ["Text", "Color", "Button", "Font", "String", "Void"].map(name => ({ name, type: "string", required: true }))
  return [...children, wrapper, props]
}
function composed(): IRComponent[] {
  const child = interactive(); child.name = "Prompt"; child.id = "cmp_prompt"
  child.params[0]!.required = false; child.params[0]!.default = "Default title"
  child.params.push(
    { name: "tone", type: "enum", required: false, default: "plain", values: ["plain", "accent"] },
    { name: "detail", type: "string", required: false },
    { name: "count", type: "number", required: false, default: 3 },
  )
  const wrapper = component(node("VStack", { align: lit("start") }, [
    { ...reference(child, { title: { param: "title" }, tone: { param: "tone" }, action: { param: "action" }, enabled: { param: "enabled" }, detail: { param: "detail" }, count: { param: "count" } }), when: { param: "enabled" } },
    reference(child),
    reference(child, { tone: { cond: { param: "enabled" }, then: lit("accent"), else: lit("plain") }, title: { op: "+", l: { op: "+", l: lit("A"), r: lit("B") }, r: lit("C") } }),
    reference(child, { tone: { param: "requiredTone" }, detail: { param: "tone" } }),
  ]))
  wrapper.params = [
    { name: "title", type: "string", required: false },
    { name: "tone", type: "enum", required: false, values: ["accent", "plain"] },
    { name: "requiredTone", type: "enum", required: true, values: ["accent", "plain"] },
    { name: "action", type: "action", required: false },
    { name: "enabled", type: "boolean", required: false },
    { name: "detail", type: "string", required: false },
    { name: "count", type: "number", required: false },
  ]
  return [wrapper, child]
}

describe("SwiftUI composition", () => {
  test("forwards optionals, child defaults, actions and reordered enum domains", () => {
    const irs = composed()
    const result = generateSwiftUI(irs, tokens)
    expect(result.diagnostics).toEqual([])
    expect([...result.files]).toEqual([...generateSwiftUI([...irs].reverse(), tokens).files])
    const out = result.files.get("Example.swift")!
    expect(out).toContain('`title`: (`title` ?? "Default title")')
    expect(out).toContain('`enabled`: (`enabled` ?? true)')
    expect(out).toContain('`count`: (`count` ?? 3)')
    expect(out).toContain('`action`: `action`')
    expect(out).toContain('`detail`: `detail`')
    expect(out).toContain('`tone`: (`tone`.map { ($0 == .v0 ? `Prompt`.`toneValue`.v1 : `Prompt`.`toneValue`.v0) } ?? `Prompt`.`toneValue`.v0)')
    expect(out).toContain('`Prompt`()')
    expect(out).toContain('`detail`: `tone`?.rawValue')
  })
  test("resolves references by stable ID and keeps optional child values optional", () => {
    const child = component(); child.id = "cmp_child"; child.name = "Child"; child.params[0]!.required = false
    const parent = component({ ...reference(child, { title: { param: "title" } }), name: "ImportedAlias" }); parent.params[0]!.required = false
    const result = generateSwiftUI([parent, child], tokens)
    expect(result.diagnostics).toEqual([])
    expect(result.files.get("Example.swift")).toContain('`Child`(`title`: `title`)')
  })
  test.each([
    [{}, "Missing required prop Child.title"],
    [{ title: lit("Hi"), unknown: lit(true) }, "Unknown prop Child.unknown"],
    [{ title: lit(42) }, "Unsupported string expression"],
    [{ title: { param: "title" } }, "Optional parameter title cannot supply required Child.title"],
  ] as const)("rejects invalid component arguments %j", (props, message) => {
    const child = component(); child.id = "cmp_child"; child.name = "Child"
    const parent = component(reference(child, props)); parent.params[0]!.required = false
    const result = generateSwiftUI([child, parent], tokens)
    expect(result.files.size).toBe(0)
    expect(result.diagnostics).toContainEqual(expect.objectContaining({ code: "LOOM400", file: parent.source, message: expect.stringContaining(message) }))
  })
  test("rejects incompatible enums and optional actions passed to required actions", () => {
    const irs = composed(); irs[0]!.params.find(p => p.name === "tone")!.values!.push("danger")
    expect(generateSwiftUI(irs, tokens).diagnostics[0]?.message).toContain("outside the enum domain")
    const actions = composed(); actions[1]!.params.find(p => p.name === "action")!.required = true
    expect(generateSwiftUI(actions, tokens).diagnostics[0]?.message).toContain("cannot supply required Prompt.action")
  })
  test("rejects absent and cyclic references, including hidden cycles", () => {
    const child = component(); child.id = "cmp_child"; child.name = "Child"
    const parent = component(reference(child, { title: lit("Hi") }))
    expect(generateSwiftUI([parent], tokens).diagnostics[0]?.message).toContain("Unknown component reference cmp_child")
    child.root = { ...reference(parent, { title: lit("Hi") }), when: lit(false) }
    const result = generateSwiftUI([parent, child], tokens)
    expect(result.files.size).toBe(0)
    expect(result.diagnostics[0]?.message).toContain("Child -> Example -> Child")
    const self = component(); self.root = reference(self)
    expect(generateSwiftUI([self], tokens).diagnostics[0]?.message).toContain("Example -> Example")
  })
  test("extracts authored nested components and generates native view calls", () => {
    const dir = fixture()
    writeFileSync(join(dir, "Child.loom.tsx"), `import { Text } from '@loom/primitives'
export const loom = { id: 'cmp_child', version: '1' } as const
export interface ChildProps { title?: string; action?: () => void }
export function Child({ title = 'Hello', action }: ChildProps) { return <Text>{title}</Text> }`)
    writeFileSync(join(dir, "Parent.loom.tsx"), `import { Child as Label } from './Child.loom'
export const loom = { id: 'cmp_parent', version: '1' } as const
export interface ParentProps { name?: string; onPress?: () => void }
export function Parent({ name, onPress }: ParentProps) { return <Label title={name} action={onPress} /> }`)
    const extracted = extractProject(dir, "./*.loom.tsx")
    expect(extracted.diagnostics).toEqual([])
    const generated = generateSwiftUI([...extracted.outputs.values()].map(value => JSON.parse(value) as IRComponent), tokens)
    expect(generated.diagnostics).toEqual([])
    expect(generated.files.get("Parent.swift")).toContain('`Child`(`title`: (`name` ?? "Hello"), `action`: `onPress`)')
  })
})

describe("SwiftUI generation", () => {
  test("package options preserve default output and independently control access and resources", () => {
    const irs = composed()
    const baseline = generateSwiftUI(irs, tokens)
    expect([...generateSwiftUI(irs, tokens, { accessLevel: "internal", resourceBundle: "main" }).files]).toEqual([...baseline.files])
    const publicOutput = generateSwiftUI(irs, tokens, { accessLevel: "public" })
    expect(publicOutput.diagnostics).toEqual([])
    expect(publicOutput.files.get("Prompt.swift")).toContain("public struct `Prompt`: SwiftUI.View")
    expect(publicOutput.files.get("Prompt.swift")).toContain("public enum `toneValue`: Swift.String")
    expect(publicOutput.files.get("Prompt.swift")).toContain("public init(")
    expect(publicOutput.files.get("Prompt.swift")).toContain("public var body: some SwiftUI.View")
    expect(publicOutput.files.get("Prompt.swift")).not.toContain("public let")
    const publicTokens = publicOutput.files.get("LoomTokens.swift")!
    for (const api of ["public enum LoomTokens", "public enum Spacing", "public enum Radius", "public static let s1", "public enum LoomTypography", "public struct LoomTypeStyle", "public init(_ typography", "public func body(content"]) expect(publicTokens).toContain(api)
    expect(publicTokens).not.toContain("bundle: .module")
    const packageOutput = generateSwiftUI(irs, tokens, { resourceBundle: "module" })
    expect(packageOutput.diagnostics).toEqual([])
    expect(packageOutput.files.get("Prompt.swift")).toBe(baseline.files.get("Prompt.swift"))
    expect(packageOutput.files.get("LoomTokens.swift")).toContain('SwiftUI.Color("Loom_accent", bundle: .module)')
    for (const [path, contents] of baseline.files) if (path.endsWith(".json")) expect(packageOutput.files.get(path)).toBe(contents)
    expect(emitSwiftUIComponent(irs[0]!, tokens, new Map(irs.map(ir => [ir.id, ir])), { accessLevel: "public" })).toBe(publicOutput.files.get("Example.swift"))
  })
  test.each([
    { accessLevel: "private" }, { accessLevel: "Public" }, { accessLevel: null },
    { resourceBundle: "custom" }, { resourceBundle: "Bundle.module" }, { resourceBundle: false },
  ])("rejects invalid package configuration before emitting files: %j", invalid => {
    const options = invalid as SwiftUIOptions
    const result = generateSwiftUI([component()], tokens, options)
    expect(result.files.size).toBe(0)
    expect(result.diagnostics).toEqual([expect.objectContaining({ code: "LOOM400", file: "loom.config.ts", message: expect.stringContaining(`swiftui.${Object.keys(invalid)[0]}`) })])
    expect(() => emitSwiftUITokens(tokens, options)).toThrow("swiftui.")
    expect(() => emitSwiftUIComponent(component(), tokens, undefined, options)).toThrow("swiftui.")
  })
  test.each(["Bundle", "Foundation", "BundleFinder", "URL", "ProcessInfo"])("diagnoses package resource symbol %s only in module mode", name => {
    const ir = { ...component(), name }
    expect(generateSwiftUI([ir], tokens).diagnostics).toEqual([])
    const result = generateSwiftUI([ir], tokens, { resourceBundle: "module" })
    expect(result.files.size).toBe(0)
    expect(result.diagnostics[0]).toMatchObject({ code: "LOOM400", file: ir.source, message: expect.stringContaining("conflicts with SwiftPM resource symbols") })
    expect(() => emitSwiftUIComponent(ir, tokens, undefined, { resourceBundle: "module" })).toThrow("conflicts with SwiftPM resource symbols")
  })
  test("isolates framework symbols while preserving authored component names", () => {
    const result = generateSwiftUI(collisionComponents(), tokens)
    expect(result.diagnostics).toEqual([])
    expect(result.files.get("Button.swift")).toContain("struct `Button`: SwiftUI.View")
    expect(result.files.get("Text.swift")).toContain('SwiftUI.Text(verbatim: "Text")')
    expect(result.files.get("CollisionCatalog.swift")).toContain('`Button`(`title`: "Hello")')
    expect(result.files.get("CollisionCatalog.swift")).toContain("SwiftUI.Color.clear")
    expect(result.files.get("LoomTokens.swift")).toContain("SwiftUI.Font.Weight")
    expect(result.files.get("LoomTokens.swift")).toContain("CoreGraphics.CGFloat")
  })
  test.each(["Swift", "SwiftUI", "CoreGraphics", "AppKit", "UIKit", "LoomTokens", "LoomTypography", "LoomTypeStyle", "Self"])("rejects reserved namespace %s in both generator APIs", name => {
    const ir = { ...component(), name }
    const result = generateSwiftUI([ir], tokens)
    expect(result.files.size).toBe(0)
    expect(result.diagnostics[0]).toMatchObject({ code: "LOOM400", file: ir.source, message: expect.stringContaining("Reserved Swift component name") })
    expect(() => emit(ir)).toThrow("Reserved Swift component name")
  })
  test.each(["SwiftUI", "Swift", "LoomTokens", "LoomTypeStyle", "body", "self", "Self", "toneValue", "Child"])("rejects prop %s that shadows generated symbols", name => {
    const child = { ...component(), name: "Child", id: "cmp_child" }
    const parent = component(reference(child, { title: lit("Hi") }))
    parent.params.push({ name, type: "string", required: true }, { name: "tone", type: "enum", required: true, values: ["plain"] })
    const result = generateSwiftUI([parent, child], tokens)
    expect(result.files.size).toBe(0)
    expect(result.diagnostics[0]).toMatchObject({ code: "LOOM400", message: expect.stringContaining(`Parameter ${name} conflicts`) })
  })
  test("deterministic output, token names, Dynamic Type and line metrics", () => {
    const result = generateSwiftUI([component()], tokens)
    expect(result.diagnostics).toEqual([])
    expect([...result.files]).toEqual([...generateSwiftUI([component()], tokens).files])
    expect(result.files.get("Example.swift")).toContain("SwiftUI.Text(verbatim: `title`)")
    expect(result.files.get("LoomTokens.swift")).toContain("case `smallLabel`")
    expect(result.files.get("LoomTokens.swift")).toContain("@SwiftUI.ScaledMetric private var line")
    expect(result.files.get("LoomTokens.swift")).toContain("lineSpacing(extraLeading)")
  })
  test("conditional visibility, native actions, accessibility and layout", () => {
    const out = emit(interactive())
    for (const fragment of ["if `enabled` {", "`enabled`: Swift.Bool = true", "Button(action: { `action`?() })", ".disabled(!(`enabled`))", ".accessibilityAddTraits(.isHeader)", '.accessibilityLabel(SwiftUI.Text(verbatim: "Heading"))', "VStack(alignment: .leading", "ZStack(alignment: .bottomTrailing)", ".frame(width: 1)", ".padding(.vertical, LoomTokens.Spacing.s1)", ".clipShape(SwiftUI.RoundedRectangle(cornerRadius: LoomTokens.Radius.`sm`))"]) expect(out).toContain(fragment)
  })
  test("optional strings and string truthiness", () => {
    const ir = component({ ...text(), when: { param: "title" } }); ir.params[0]!.required = false
    expect(emit(ir)).toContain('`title`: Swift.String? = nil')
    expect(emit(ir)).toContain('if !((`title` ?? "")).isEmpty')
  })
  test("public start/end alignment, unknown alignment rejection", () => {
    expect(emit(component(node("VStack", { align: lit("end"), gap: lit(2) }, [text()])))).toContain("VStack(alignment: .trailing, spacing: LoomTokens.Spacing.s2)")
    expect(() => emit(component(node("VStack", { align: lit("leading") }, [text()])))).toThrow("Unsupported value")
    expect(emit(component(node("Text", { content: lit("Hi"), align: lit("start") })))).toContain(".multilineTextAlignment(.leading)")
    expect(emit(component(node("HStack", { width: lit("fill"), align: lit("end"), justify: lit("start") }, [text()])))).toContain(".frame(maxWidth: .infinity, alignment: .bottomLeading)")
    expect(emit(component(node("VStack", { height: lit(200), align: lit("start"), justify: lit("end") }, [text()])))).toContain(".frame(height: 200, alignment: .bottomLeading)")
  })
  test("enum token variants and typed/defaulted Swift parameters", () => {
    const ir = component(node("VStack", { background: { lookup: { plain: lit("surface"), accent: lit("accent") }, key: { param: "tone" } } }, [text()]))
    ir.params.push({ name: "tone", type: "enum", required: false, default: "plain", values: ["plain", "accent"] })
    const out = emit(ir)
    expect(out).toContain('case v0 = "plain"')
    expect(out).toContain("`tone`: `toneValue` = .v0")
    expect(out).toContain("`tone` == .v0 ? LoomTokens.`surface` : LoomTokens.`accent`")
  })
  test.each([node("Image", { src: lit("photo") }), node("Icon", { name: lit("book") }), node("VStack", { width: lit("50%") }), node("Text", { content: lit("Hi"), lines: lit(-1) }), node("VStack", { gap: { param: "title" } }), node("VStack", { padding: lit(999) }), node("VStack", { justify: lit("spaceBetween") }), node("VStack", { mystery: lit(true) })])("unsupported features return structured errors and zero output", root => {
    const result = generateSwiftUI([component(root)], tokens)
    expect(result.files.size).toBe(0)
    expect(result.diagnostics[0]).toMatchObject({ code: "LOOM400", file: "Example.loom.tsx", line: 1, col: 1 })
  })
  test("rejects repeats, name collisions and invalid defaults", () => {
    expect(generateSwiftUI([component({ kind: "repeat", id: "n0", over: { param: "title" }, as: "row", key: lit("row"), children: [] })], tokens).diagnostics.length).toBeGreaterThan(0)
    expect(generateSwiftUI([component(), { ...component(), id: "cmp_other", name: "example" }], tokens).files.size).toBe(0)
    expect(generateSwiftUI([component()], { ...tokens, radius: { "soft-edge": 4, softEdge: 8 } }).diagnostics[0]?.message).toContain("collide")
    const ir = component(); ir.params[0]!.default = false
    expect(() => emit(ir)).toThrow("Invalid default")
  })
  test("does not silently change optional-value comparison semantics", () => {
    const ir = component({ ...text(), when: { op: "===", l: { param: "title" }, r: lit("") } })
    ir.params[0]!.required = false
    expect(() => emit(ir)).toThrow("explicit default")
  })
  test("escapes literal Swift interpolation and control characters", () => {
    const out = emit(component(text(lit('a\\(danger) "quote"\u0001\n'))))
    expect(out).toContain('a\\\\(danger) \\"quote\\"\\u{0001}\\n')
  })
  test("uses Swift control escapes without rewriting authored backslashes", () => {
    expect(swiftString("\b\f")).toBe('"\\u{0008}\\u{000c}"')
    expect(swiftString("\\b\\f\\u0001\\(title)")).toBe('"\\\\b\\\\f\\\\u0001\\\\(title)"')
    expect(swiftString(literalSamples[2]!)).toBe(JSON.stringify(literalSamples[2]))
    const result = generateSwiftUI([literalComponent()], tokens)
    expect(result.diagnostics).toEqual([])
    expect(result.files.get("LiteralProbe.swift")).toContain("\\u{0008}")
    expect(result.files.get("LiteralProbe.swift")).toContain("\\u{000c}")
  })
  test.each(["\ud800", "\udfff", "a\ud800b", "\udc00\ud800"])("rejects unpaired UTF-16 surrogates %j without output", value => {
    for (const ir of [
      component(text(lit(value))),
      component(node("Text", { content: lit("Text"), label: lit(value) })),
      { ...component(), params: [{ name: "title", type: "string" as const, required: false, default: value }] },
      { ...component(), params: [{ name: "title", type: "enum" as const, required: true, values: [value] }] },
    ]) {
      const result = generateSwiftUI([ir], tokens)
      expect(result.files.size).toBe(0)
      expect(result.diagnostics).toEqual([expect.objectContaining({ code: "LOOM400", file: ir.source, message: expect.stringContaining("unpaired UTF-16 surrogate") })])
    }
  })
  test("dark appearance assets, complete role validation and contrast", () => {
    const darkColors = { surface: "#14171c", textPrimary: "#edf0f5", separator: "#343b47", accent: { seed: "accent", step: "400" } }
    const result = generateSwiftUI([component()], tokens, { darkColors })
    expect(result.diagnostics).toEqual([])
    expect(JSON.parse(result.files.get("LoomColors.xcassets/Loom_surface.colorset/Contents.json")!).colors[1].appearances[0].value).toBe("dark")
    expect(generateSwiftUI([component()], tokens, { darkColors: {} }).diagnostics[0]?.message).toContain("Missing or invalid")
    expect(generateSwiftUI([component()], tokens, { darkColors: { ...darkColors, textPrimary: "#14171c" } }).diagnostics[0]?.message).toContain("contrast")
  })
})

describe("SwiftUI generation on disk", () => {
  test("package configuration participates in drift checks and invalid changes leave output untouched", async () => {
    const dir = fixture()
    expect(await runGenSwiftUI(dir)).toEqual([])
    const configPath = join(dir, "loom.config.ts")
    const config = JSON.parse(readFileSync(configPath, "utf8").replace("export default ", ""))
    config.swiftui.accessLevel = "public"
    config.swiftui.resourceBundle = "module"
    writeFileSync(configPath, `export default ${JSON.stringify(config)}`)
    expect((await runGenSwiftUI(dir, { check: true })).map(d => d.file).sort()).toEqual(["native/Example.swift", "native/LoomTokens.swift"])
    expect(await runGenSwiftUI(dir)).toEqual([])
    expect(await runGenSwiftUI(dir, { check: true })).toEqual([])
    const before = readFileSync(join(dir, "native/LoomTokens.swift"), "utf8")
    expect(before).toContain("public enum LoomTokens")
    expect(before).toContain("bundle: .module")
    config.swiftui.resourceBundle = "typo"
    writeFileSync(configPath, `export default ${JSON.stringify(config)}`)
    expect((await runGenSwiftUI(dir))[0]).toMatchObject({ code: "LOOM400", file: "loom.config.ts" })
    expect(readFileSync(join(dir, "native/LoomTokens.swift"), "utf8")).toBe(before)
  })
  test("check is read-only and catches missing, stale and orphaned output", async () => {
    const dir = fixture()
    expect((await runGenSwiftUI(dir, { check: true }))[0]?.code).toBe("LOOM420")
    expect(existsSync(join(dir, "native"))).toBe(false)
    expect(await runGenSwiftUI(dir)).toEqual([])
    expect(await runGenSwiftUI(dir, { check: true })).toEqual([])
    writeFileSync(join(dir, "native/Old.swift"), GENERATED_MARK + "\n")
    mkdirSync(join(dir, "native/LoomColors.xcassets/Old.colorset"))
    writeFileSync(join(dir, "native/LoomColors.xcassets/Old.colorset/Contents.json"), JSON.stringify({ info: { author: "@generated by loom gen swiftui" } }))
    writeFileSync(join(dir, "native/HandWritten.swift"), "// my view\n")
    const before = readFileSync(join(dir, "native/Example.swift"), "utf8")
    writeFileSync(join(dir, "native/Example.swift"), before + "\n")
    expect((await runGenSwiftUI(dir, { check: true })).map(d => d.file)).toEqual(["native/Example.swift", "native/LoomColors.xcassets/Old.colorset/Contents.json", "native/Old.swift"])
    expect(readFileSync(join(dir, "native/Example.swift"), "utf8")).toBe(before + "\n")
    expect(await runGenSwiftUI(dir)).toEqual([])
    expect(existsSync(join(dir, "native/Old.swift"))).toBe(false)
    expect(existsSync(join(dir, "native/LoomColors.xcassets/Old.colorset"))).toBe(false)
    expect(readFileSync(join(dir, "native/HandWritten.swift"), "utf8")).toBe("// my view\n")
  })
  test("does not overwrite hand-written files or write through symlinks", async () => {
    const dir = fixture(); mkdirSync(join(dir, "native")); writeFileSync(join(dir, "native/Example.swift"), "// hand-written")
    expect((await runGenSwiftUI(dir))[0]?.code).toBe("LOOM421")
    expect(existsSync(join(dir, "native/LoomTokens.swift"))).toBe(false)
    rmSync(join(dir, "native"), { recursive: true }); mkdirSync(join(dir, "other")); symlinkSync(join(dir, "other"), join(dir, "native"))
    expect((await runGenSwiftUI(dir)).some(d => d.code === "LOOM421")).toBe(true)
  })
  test("missing IR does not erase previous output", async () => {
    const dir = fixture(); await runGenSwiftUI(dir); rmSync(join(dir, ".loom/Example.ir.json"))
    expect((await runGenSwiftUI(dir))[0]?.message).toContain("No component IR")
    expect(existsSync(join(dir, "native/Example.swift"))).toBe(true)
  })
  test("invalid references leave all existing output untouched", async () => {
    const dir = fixture(); expect(await runGenSwiftUI(dir)).toEqual([])
    const before = readFileSync(join(dir, "native/Example.swift"), "utf8")
    const ir = component(); ir.root = reference({ ...ir, id: "cmp_missing", name: "Missing" })
    writeFileSync(join(dir, ".loom/Example.ir.json"), JSON.stringify(ir))
    expect((await runGenSwiftUI(dir))[0]?.code).toBe("LOOM400")
    expect(readFileSync(join(dir, "native/Example.swift"), "utf8")).toBe(before)
  })
  test("malformed Unicode neither writes fresh output nor changes existing output", async () => {
    const dir = fixture()
    const invalid = component(text(lit("\ud800")))
    writeFileSync(join(dir, ".loom/Example.ir.json"), JSON.stringify(invalid))
    expect((await runGenSwiftUI(dir))[0]?.code).toBe("LOOM400")
    expect(existsSync(join(dir, "native"))).toBe(false)
    writeFileSync(join(dir, ".loom/Example.ir.json"), JSON.stringify(component()))
    expect(await runGenSwiftUI(dir)).toEqual([])
    const output = join(dir, "native")
    const snapshot = () => readdirSync(output, { recursive: true, withFileTypes: true })
      .filter(entry => entry.isFile())
      .map(entry => [join(entry.parentPath, entry.name), readFileSync(join(entry.parentPath, entry.name), "utf8")])
    const before = snapshot()
    writeFileSync(join(dir, ".loom/Example.ir.json"), JSON.stringify(invalid))
    expect((await runGenSwiftUI(dir))[0]?.code).toBe("LOOM400")
    expect(snapshot()).toEqual(before)
  })
  test("CLI exposes gen swiftui --check", () => {
    const out = execFileSync(process.execPath, ["--import", "tsx", "src/cli.ts", "gen", "swiftui", "--help"], { cwd: process.cwd(), encoding: "utf8" })
    expect(out).toContain("--check"); expect(out).toContain("generate native SwiftUI")
  })
})

test.skipIf(process.env.LOOM_SWIFT_TYPECHECK !== "1")("generated Swift compiles against macOS and iOS Simulator SDKs", () => {
  const dir = fixture()
  const variant = component(node("Text", { content: { param: "title" }, color: { lookup: { plain: lit("textPrimary"), accent: lit("accent") }, key: { param: "tone" } } }))
  variant.name = "VariantLabel"; variant.id = "cmp_variant"
  variant.params[0]!.required = false
  variant.params.push({ name: "tone", type: "enum", required: false, default: "plain", values: ["plain", "accent"] })
  const actionControl = interactive(); actionControl.name = "ActionControl"; actionControl.id = "cmp_action"
  actionControl.params.find(p => p.name === "action")!.required = true
  const result = generateSwiftUI([...composed(), actionControl, variant, literalComponent(), ...collisionComponents()], tokens)
  expect(result.diagnostics).toEqual([])
  const paths: string[] = []
  for (const [file, contents] of result.files) if (file.endsWith(".swift")) { const path = join(dir, file); writeFileSync(path, contents); paths.push(path) }
  const env = { ...process.env, DEVELOPER_DIR: process.env.DEVELOPER_DIR ?? "/Applications/Xcode.app/Contents/Developer" }
  execFileSync("/usr/bin/xcrun", ["swiftc", "-typecheck", ...paths], { env, stdio: "pipe", timeout: 30000 })
  const sdk = execFileSync("/usr/bin/xcrun", ["--sdk", "iphonesimulator", "--show-sdk-path"], { env, encoding: "utf8" }).trim()
  const arch = process.arch === "arm64" ? "arm64" : "x86_64"
  execFileSync("/usr/bin/xcrun", ["swiftc", "-typecheck", "-sdk", sdk, "-target", `${arch}-apple-ios17.0-simulator`, ...paths], { env, stdio: "pipe", timeout: 30000 })
}, 70000)

test.skipIf(process.env.LOOM_SWIFT_TYPECHECK !== "1")("generated string literals preserve every Unicode scalar in a Swift executable", () => {
  const dir = fixture()
  const source = join(dir, "LiteralRoundTrip.swift")
  writeFileSync(source, literalSamples.map(value => {
    const expected = [...value].map(char => char.codePointAt(0)!).join(", ")
    return `precondition(${swiftString(value)}.unicodeScalars.map { $0.value } == [${expected}])`
  }).join("\n") + "\n")
  const executable = join(dir, "LiteralRoundTrip")
  const env = { ...process.env, DEVELOPER_DIR: process.env.DEVELOPER_DIR ?? "/Applications/Xcode.app/Contents/Developer" }
  execFileSync("/usr/bin/xcrun", ["swiftc", source, "-o", executable], { env, stdio: "pipe", timeout: 30000 })
  execFileSync(executable, [], { stdio: "pipe", timeout: 10000 })
}, 45000)

test.skipIf(process.env.LOOM_SWIFT_TYPECHECK !== "1")("public generated package builds with resources and imports on both Apple SDKs", () => {
  const dir = fixture()
  const sourceDir = join(dir, "Sources/DesignKit/Generated")
  const consumerDir = join(dir, "Sources/Consumer")
  mkdirSync(consumerDir, { recursive: true })
  const result = generateSwiftUI([...composed(), ...collisionComponents()], tokens, {
    accessLevel: "public", resourceBundle: "module",
    darkColors: { surface: "#14171c", textPrimary: "#edf0f5", separator: "#343b47", accent: "#9cbcff" },
  })
  expect(result.diagnostics).toEqual([])
  const swiftPaths: string[] = []
  for (const [file, contents] of result.files) {
    const path = join(sourceDir, file)
    mkdirSync(join(path, ".."), { recursive: true })
    writeFileSync(path, contents)
    if (file.endsWith(".swift")) swiftPaths.push(path)
  }
  writeFileSync(join(dir, "Package.swift"), `// swift-tools-version: 5.9
import PackageDescription
let package = Package(
    name: "LoomPackageFixture",
    platforms: [.macOS(.v14), .iOS(.v17)],
    products: [.library(name: "DesignKit", targets: ["DesignKit"])],
    targets: [
        .target(name: "DesignKit", resources: [.process("Generated/LoomColors.xcassets")]),
        .executableTarget(name: "Consumer", dependencies: ["DesignKit"])
    ]
)
`)
  const consumer = join(consumerDir, "main.swift")
  writeFileSync(consumer, `import SwiftUI
import DesignKit

@MainActor func usePublicAPI() {
    let prompt = Prompt(title: "Hello", action: {}, tone: .v1)
    let defaultPrompt = Prompt()
    let example = Example(requiredTone: .v0, action: {})
    let tone = Prompt.toneValue(rawValue: "accent")!
    let label = SwiftUI.Text(tone.rawValue)
        .modifier(LoomTypeStyle(.smallLabel))
        .foregroundStyle(LoomTokens.accent)
        .padding(LoomTokens.Spacing.s1)
        .clipShape(SwiftUI.RoundedRectangle(cornerRadius: LoomTokens.Radius.sm))
    _ = (prompt.body, defaultPrompt.body, example.body, label, LoomTypography.body)
    _ = DesignKit.Button(title: "Button")
}
`)
  const env = { ...process.env, DEVELOPER_DIR: process.env.DEVELOPER_DIR ?? "/Applications/Xcode.app/Contents/Developer" }
  execFileSync("/usr/bin/xcrun", ["swift", "build", "--package-path", dir, "--disable-sandbox"], { env, stdio: "pipe", timeout: 120000 })
  // Use SwiftPM's actual accessor, not a stub that could conceal resource wiring errors.
  const buildDir = join(dir, ".build")
  const accessor = readdirSync(buildDir, { recursive: true, encoding: "utf8" }).find(path => path.endsWith("/resource_bundle_accessor.swift"))
  expect(accessor).toBeDefined()
  swiftPaths.push(join(buildDir, accessor!))
  const arch = process.arch === "arm64" ? "arm64" : "x86_64"
  for (const [sdkName, target] of [["macosx", `${arch}-apple-macosx14.0`], ["iphonesimulator", `${arch}-apple-ios17.0-simulator`]]) {
    const sdk = execFileSync("/usr/bin/xcrun", ["--sdk", sdkName!, "--show-sdk-path"], { env, encoding: "utf8" }).trim()
    const moduleDir = join(dir, sdkName!); mkdirSync(moduleDir)
    const flags = ["-sdk", sdk, "-target", target!, "-D", "SWIFT_PACKAGE"]
    execFileSync("/usr/bin/xcrun", ["swiftc", ...flags, "-parse-as-library", "-emit-module", "-module-name", "DesignKit", "-emit-module-path", join(moduleDir, "DesignKit.swiftmodule"), ...swiftPaths], { env, stdio: "pipe", timeout: 30000 })
    execFileSync("/usr/bin/xcrun", ["swiftc", ...flags, "-typecheck", "-I", moduleDir, consumer], { env, stdio: "pipe", timeout: 30000 })
  }
}, 250000)
