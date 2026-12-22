import { describe, expect, it } from "vitest"
import { fileURLToPath } from "node:url"
import { loadConfig } from "../config.js"
import { emitCss } from "./emit-css.js"
import { emitDesign } from "./emit-design.js"
import { emitTs } from "./emit-ts.js"
import { nativeTheme } from "./emit-theme.js"
import { exchange, fromLegacy, asStudio } from "./exchange.js"
import { figmaLibrary, figmaPlan } from "./figma.js"
import { contrastOn, contrastRatio, luminance } from "./contrast.js"
import { emitColorTokens } from "./emit-json.js"
import { emitComposeThemes } from "../studio/compose.js"
import { forTargets, loadProjectTokens, project, projectLibrary, selectLibrary, verifyDef } from "./project.js"
import { resolveTokens } from "./references.js"
import { differences, checkMatrix } from "./report.js"
import { srgb } from "./values.js"
import { json, type ObjectMap } from "./paths.js"
import type { TokensDef } from "./define.js"
import { emitSwiftUITokens } from "../gen-swiftui/emit-tokens.js"
import { studioPlan } from "./sets.js"

const root = fileURLToPath(new URL("../../../../examples/token-library/", import.meta.url))
const config = await loadConfig(root)
const library = projectLibrary(root, config)
const selected = selectLibrary(library)
const { def } = selected
const palette = verifyDef(def)
const graph = (data: ObjectMap, studio = false) => resolveTokens([{ set: "base", file: "x.json", data, studio }])
const dtcg = (data: ObjectMap) => ({ ...graph(data), context: {} })
const ref = ($value: string) => ({ $value })
const legacy: TokensDef = {
  seeds: { base: "#445566" }, colors: { accent: { from: "base", tone: 35, comment: "Highlight" },
    "accent.dim": { from: "base", tone: 25, comment: "Dimmed" }, paper: { from: "base", tone: 100, comment: "Page" } },
  spacing: { 1: 4 }, radius: { md: 8 }, typography: { body: { size: 16, weight: 400, line: 24 } },
  contrast: [["accent", "paper", 4.5]],
}

describe("project bindings", () => {
  it("requires a project opt-in, carries named keys into all targets and isolates variants", async () => {
    if (!process.env.LOOM_TOKEN_STUDIO) await expect(loadProjectTokens(root, { ...config, experiments: undefined })).rejects.toThrow(/Enable/)
    const night = selectLibrary(library, { mode: "dark", brand: "ember", density: "compact" })
    expect(checkMatrix(library, library.combinations()).checked).toBe(8)
    expect(def.spacing).toMatchObject({ "card.inset": 24, "card.gap": 16 })
    expect(night.def.spacing["card.inset"]).toBe(16)
    expect(night.digest).not.toBe(selected.digest)
    expect(verifyDef(night.def).colors["action.fill"]).not.toBe(palette.colors["action.fill"])
    expect(def.typography.body).toMatchObject({ size: 16, line: 24, weight: 400 })
    expect(emitCss(def, palette, "sample")).toContain("--loom-space-card-gap: 16px")
    expect(emitTs(def, palette, "sample")).toContain('"card.gap": "card.gap"')
    expect(nativeTheme(def, palette).space["card.gap"]).toBe(16)
    expect(emitSwiftUITokens(def, {}).get("LoomTokens.swift")).toContain("sCardGap")
    expect(emitDesign("Press", def, "action.fill")).toContain('"primary": "{colors.action.fill}"')
    expect(() => emitDesign("Press", def, "oops")).toThrow(/Unknown primary/)
    expect(selected.notes).toContainEqual({ path: "motion.enter", message: expect.stringMatching(/Library only/) })
  })

  it("keeps the same alpha bytes in app roles, appearances, generated code and portable color data", () => {
    const targets = forTargets(selected)
    expect(palette.colors.highlight).toBe("#0f1c241f")
    expect(targets.darkAppearance!.highlight).toBe("#fffcf61f")
    expect(emitCss(targets, palette, "sample")).toContain("--loom-color-highlight: #0f1c241f")
    expect(nativeTheme(def, palette).color).toMatchObject({ highlight: "#0f1c241f" })
    expect(emitDesign("Press", def)).toContain('"highlight": "#0f1c241f"')
    expect(JSON.parse(emitColorTokens(def, palette)).color.highlight.$value).toEqual(srgb("#0f1c241f"))
    const swift = emitSwiftUITokens(targets, {})
    const colors = JSON.parse(swift.get("LoomColors.xcassets/Loom_highlight.colorset/Contents.json")!).colors
    expect(colors).toHaveLength(2)
    for (const asset of colors) expect(Number(asset.color.components.alpha)).toBeCloseTo(31 / 255, 6)
    expect(swift.get("LoomTokens.swift")).toContain("opacity: " + 31 / 255)
    expect(emitComposeThemes(targets)).toContain("Color(0x1FFFFCF6)")
    const plan = figmaLibrary("Reader", library, [selected.graph.context])
    expect(plan.variables.find(v => v.name === "color/highlight")?.values[0]).toMatchObject({ a: 0.12 })
  })

  it("composites sRGB layers before checking contrast, and needs a real backdrop", () => {
    expect(contrastRatio("#00000000", "#ffffff")).toBe(1)
    expect(contrastRatio("#00000080", "#ffffff")).toBeCloseTo(contrastRatio("#7f7f7f", "#fffFFF"), 7)
    expect(contrastRatio("#000000", "#ffffff80", "#000000")).toBeCloseTo(contrastRatio("#000000", "#808080"), 7)
    expect(luminance("#ffffff00", "#000000")).toBe(0)
    expect(() => luminance("#ffffff00")).toThrow(/opaque/)
    expect(contrastOn("#000000", ["#ffffff80", undefined])).toBeUndefined()
    expect(contrastOn("#000000", ["#ffffff", undefined])).toBe(21)
    expect(() => verifyDef({ ...def, contrast: [["highlight", "surface", 3]] })).toThrow(/LOOM010/)
    expect(() => verifyDef({ ...def, contrast: [["textPrimary", "highlight", 3]] })).toThrow(/opaque background/)
  })

  it("checks rem policies, group roots, collisions, gamut, alias types and contrast references", () => {
    const color = { $type: "color", $value: srgb("#005457") }
    const lib = { ...library, options: {} }
    expect(() => project(lib, selected.graph)).toThrow(/rootFontSize/)
    const map = (data: ObjectMap) => project(lib, dtcg(data)).def
    expect(map({ color: { one: { $root: color, two: color } } }).colors).toHaveProperty("one.hex", "#005457")
    expect(() => map({ colors: { one: color }, color: { one: color } })).toThrow(/Multiple/)
    expect(() => verifyDef(map({ color: { oneTwo: color, one: { two: color } } }))).toThrow(/collide/)
    expect(() => map({ color: { one: { $type: "number", $value: 1 } } })).toThrow(/Expected color/)
    expect(() => map({ color: { one: { ...color, $value: { ...srgb("#123456"), colorSpace: "display-p3" } } } })).toThrow(/in-gamut sRGB/)
    expect(() => verifyDef({ ...def, contrast: [["missing", "surface", 3]] })).toThrow(/LOOM011/)
    expect(() => verifyDef({ ...def, contrast: [["action.fill", "surface", 20]] })).toThrow(/LOOM010/)
  })
})

describe("exchange and review", () => {
  it("round trips all standard values, aliases, metadata, roots, and legacy contrast contracts", () => {
    const file = exchange(selected.graph)
    expect(file).toMatchObject({ color: { action: { fill: { $value: "{palette.brand.strong}" } } } })
    const restored = dtcg(JSON.parse(json(file)))
    expect(project(library, restored).def).toEqual(def)
    expect(exchange(restored)).toEqual(file)
    expect(exchange(selected.graph, true)).toMatchObject({ color: { action: { fill: { $value: { colorSpace: "srgb" } } } } })
    const old = dtcg(JSON.parse(json(exchange(fromLegacy(legacy)))))
    const imported = project({ ...library, options: {} }, old).def
    expect(verifyDef(imported).colors).toEqual(verifyDef(legacy).colors)
    expect(imported.contrast).toEqual(legacy.contrast)
    expect(old.tokens.get("color.accent.$root")?.extensions).toMatchObject({ "dev.loom.tokens": { tone: 35 } })
    expect(old.tokens.get("typography.body")?.value).toMatchObject({ lineHeight: 1.5 })
    expect(json(exchange(fromLegacy(legacy)))).toEqual(json(exchange(fromLegacy(legacy))))
  })

  it("preserves source expressions for materialized arithmetic, follows nested pointers, and round trips a studio matrix", () => {
    const result = exchange(graph({ base: { type: "sizing", value: 4 },
      "space.double": { type: "spacing", value: "{base} * 2", description: "Double" } }, true))
    expect(result).toMatchObject({ space: { double: { $value: { unit: "px", value: 8 },
      $extensions: { "dev.loom.tokens": { original: "{base} * 2" } } } } })
    expect(graph(result).tokens.get("space.double")?.description).toBe("Double")
    const output = asStudio(library, selected.graph, true)
    const plan = studioPlan(library.documents, "sample.json", output, false)
    expect(plan.axes[0]!.options).toHaveLength(8)
    const last = resolveTokens(plan.layers({ Loom: plan.axes[0]!.options.at(-1)! }))
    expect(last.tokens.get("color.action.fill")?.value).toEqual(
      library.resolve({ brand: "ember", mode: "dark", density: "compact" }).tokens.get("color.action.fill")?.value)
  })

  it("keeps Figma aliases, uses slashes, reports unsupported values and never creates source-only variables", () => {
    const plan = figmaLibrary("Reader", library, library.combinations())
    const fill = plan.variables.find(v => v.name === "color/action/fill")!
    expect(fill.values[0]).toEqual({ alias: "palette.brand.strong" })
    expect(fill.values[2]).toEqual({ alias: "palette.brand.bright" })
    expect(plan.styles.map(s => s.path)).toContain("typography.body")
    expect(plan.issues.some(i => i.path === "motion.enter")).toBe(true)
    const data = resolveTokens([{ set: "ref", file: "a", sourceOnly: true, data: { x: { $type: "number", $value: 1 } } },
      { set: "primary", file: "b", data: { y: ref("{x}") } }])
    const snapshot = figmaPlan("x", [{ name: "Base", context: {}, graph: data }])
    expect(snapshot.variables).toMatchObject([{ path: "y", values: [1] }])
    expect(snapshot.issues[0]?.reason).toMatch(/literal/)
    expect(differences(data, graph({})).filter(row => row.breaking).map(r => r.path)).toEqual(["y"])
  })
})
