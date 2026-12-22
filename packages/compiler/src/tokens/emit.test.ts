import { describe, expect, test } from "vitest"
import { cpSync, mkdtempSync, readFileSync, readdirSync, writeFileSync, existsSync, mkdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { buildPalette } from "./palette.js"
import { emitCss } from "./emit-css.js"
import { validateTokens } from "./validate.js"
import { emitSwiftUITokens } from "../gen-swiftui/emit-tokens.js"
import { emitDesign } from "./emit-design.js"
import { emitColorTokens, emitJson } from "./emit-json.js"
import { emitTheme, nativeTheme } from "./emit-theme.js"
import { emitTs } from "./emit-ts.js"
import { buildTokens } from "./build.js"
import { loadTsModule } from "../config.js"
import type { TokensDef } from "./define.js"

const demo = resolve(fileURLToPath(import.meta.url), "../../../../../examples/demo-ds")
const load = () => loadTsModule<TokensDef>(join(demo, "loom.tokens.ts"))

describe("emitters", () => {
  test("tokens.css snapshot", async () => {
    const def = await load()
    const css = emitCss(def, buildPalette(def), "000000000000")
    await expect(css).toMatchFileSnapshot("__snapshots__/tokens.css")
  })

  test("--primary aliases accent", async () => {
    const def = await load()
    const css = emitCss(def, buildPalette(def), "h")
    expect(css).toContain("--primary: var(--loom-color-accent);")
  })

  test("every role has both var forms", async () => {
    const def = await load()
    const css = emitCss(def, buildPalette(def), "h")
    for (const role of [...Object.keys(def.colors), "transparent"]) {
      const k = role.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)
      expect(css).toContain(`--loom-color-${k}:`)
      expect(css).toContain(`--color-loom-${k}:`)
    }
  })

  test("JSON keys sorted", async () => {
    const def = await load()
    const json = emitJson(def, buildPalette(def))
    const parsed = JSON.parse(json)
    expect(Object.keys(parsed)).toEqual(["colors", "ramps"])
    const colorKeys = Object.keys(parsed.colors)
    expect(colorKeys).toEqual([...colorKeys].sort())
    expect(Object.keys(parsed.ramps)).toEqual(["accent", "danger", "neutral"])
    expect(json.endsWith("}\n")).toBe(true)
  })

  test("theme.ts matches the native theme for the demo tokens", async () => {
    const def = await load()
    const palette = buildPalette(def)
    const theme = nativeTheme(def, palette)
    expect(theme.color).toEqual({ ...palette.colors, transparent: "transparent" })
    expect(theme.typography.body?.fontWeight).toBe(String(def.typography.body!.weight))
    await expect(emitTheme(def, palette, "000000000000")).toMatchFileSnapshot("__snapshots__/theme.ts.txt")
  })

  test("preserves authored native font settings", async () => {
    const def = await load()
    const caption = { size: 12, line: 16, weight: 500, fontFamily: "Inter", letterSpacing: 0 }
    const theme = nativeTheme({ ...def, typography: { caption } }, buildPalette(def))
    expect(theme.typography.caption).toEqual({
      fontSize: 12, lineHeight: 16, fontWeight: "500", fontFamily: "Inter", letterSpacing: 0,
    })
  })

  test("tokens.ts has augmentation", async () => {
    const def = await load()
    const ts = emitTs(def, buildPalette(def), "h")
    expect(ts).toContain("interface LoomTokens")
    expect(ts).toContain("spacing: 1 | 2 | 3 | 4 | 6 | 8")
  })
})

describe("buildTokens", () => {
  const scratch = () => {
    const dir = mkdtempSync(join(tmpdir(), "loom-"))
    cpSync(join(demo, "loom.config.ts"), join(dir, "loom.config.ts"))
    cpSync(join(demo, "loom.tokens.ts"), join(dir, "loom.tokens.ts"))
    // resolve @loom/compiler from the scratch dir
    mkdirSync(join(dir, "node_modules"), { recursive: true })
    cpSync(join(demo, "node_modules/@loom"), join(dir, "node_modules/@loom"), { recursive: true, dereference: false })
    return dir
  }
  const read = (dir: string) =>
    ["palette.json", "tokens.css", "tokens.ts", "theme.ts"].map((f) => readFileSync(join(dir, "generated", f), "utf8"))

  test("deterministic across runs and matches committed output", async () => {
    const dir = scratch()
    try {
      expect(await buildTokens(dir)).toEqual([])
      const first = read(dir)
      await buildTokens(dir)
      expect(read(dir)).toEqual(first)
      expect(first).toEqual(read(demo))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test("failing contrast writes nothing", async () => {
    const dir = scratch()
    try {
      const src = readFileSync(join(dir, "loom.tokens.ts"), "utf8").replace(
        'textMuted: { from: "neutral", tone: 40',
        'textMuted: { from: "neutral", tone: 80',
      )
      writeFileSync(join(dir, "loom.tokens.ts"), src)
      const diags = await buildTokens(dir)
      expect(diags.some((d) => d.code === "LOOM010")).toBe(true)
      expect(existsSync(join(dir, "generated"))).toBe(false)
      expect(readdirSync(dir)).not.toContain("generated")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

test("dotted roles retain source identity across palettes and target names", async () => {
  const base = await load()
  const role = { from: "brand.ink", tone: 48, comment: "Journal text" }
  const def = { ...base, seeds: { ...base.seeds, "brand.ink": "#384ACB" },
    colors: { ...base.colors, "text.default": role, "text.default.quiet": role, "brand.ink.600": role } }
  expect(validateTokens(def)).toEqual([])
  const palette = buildPalette(def)
  const css = emitCss(def, palette, "test")
  expect(css).toContain("--loom-color-text-default:")
  expect(css.match(/--color-loom-brand-ink-600:/g)).toHaveLength(1)
  expect(css).toContain("--loom-ramp-brand-ink-600:")
  expect(nativeTheme(def, palette).color).toHaveProperty(["text.default"], palette.colors["text.default"])
  expect(() => emitDesign("Journal", def)).toThrow("distinct group and token paths")
  const guide = emitDesign("Journal", { ...def, colors: { "text.default": role }, contrast: [] })
  expect(guide).toContain('colors:\n  "text":\n    "default": "' + palette.colors["text.default"] + '"')
  expect(guide).toContain("Journal text")
  expect(guide).toContain('rounded:\n')
  const nested = JSON.parse(emitColorTokens(def, palette)).color.text.default
  expect(nested.$root.$value.hex).toBe(palette.colors["text.default"])
  expect(nested.quiet.$description).toBe("Journal text")
  const swift = emitSwiftUITokens(def, {})
  expect(swift.get("LoomTokens.swift")).toContain('static let `textDefault` = SwiftUI.Color("Loom_text-default"')
  expect(swift.has("LoomColors.xcassets/Loom_text-default.colorset/Contents.json")).toBe(true)
  expect(validateTokens({ ...def, colors: { ...def.colors, textDefault: role } })[0]?.message).toContain("collide")
})
