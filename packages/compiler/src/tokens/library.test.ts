import { afterEach, describe, expect, it } from "vitest"
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { asStudio, exchange } from "./exchange.js"
import { selectLibrary } from "./project.js"
import { compareLibraries } from "./report.js"
import { previewEdits } from "./mutations.js"
import { commitChanges } from "../studio/edits.js"
import { openLibrary } from "./library.js"
import { affected, resolveTokens } from "./references.js"
import { parseDocument, type ObjectMap } from "./paths.js"
import { asHex, srgb } from "./values.js"

const work: string[] = []
function files(input: ObjectMap) {
  const root = mkdtempSync(join(tmpdir(), "loom-library-"))
  work.push(root)
  for (const [file, value] of Object.entries(input)) {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), JSON.stringify(value))
  }
  return root
}
afterEach(() => { for (const dir of work.splice(0)) rmSync(dir, { recursive: true, force: true }) })

const graph = (data: ObjectMap, studio = false) => resolveTokens([{ set: "base", file: "base.json", data, studio }])
const dim = (value: number) => ({ value, unit: "px" })
const numeric = (value: number) => ({ $type: "number", $value: value })
const alias = (id: string) => ({ $value: "{" + id + "}" })
const ref = ($ref: string) => ({ $ref })
const blue = srgb("#2266ee")
const red = srgb("#ff0000")

describe("DTCG 2025.10", () => {
  it("preserves group metadata, inherited members, references and impact paths", () => {
    const data = {
      ink: { $type: "color", $root: { $value: blue }, soft: { $value: red } },
      button: { $deprecated: "Use action", $description: "Button roles",
        text: { ...alias("ink.$root"), $extensions: { "test.org": { note: 2 } } }, bg: alias("ink.soft") },
      secondary: { $extends: "{button}", text: { $deprecated: false, ...alias("ink.soft") } },
      action: { ...ref("#/secondary"), $deprecated: false },
      channel: { $type: "number", $value: ref("#/action/text/$value/components/0") },
      clone: { $value: ref("#/action/text/$value") },
    }
    const result = graph(data)
    expect(result.tokens.get("button.text")).toMatchObject({
      type: "color", deprecated: "Use action", value: blue, extensions: { "test.org": { note: 2 } },
    })
    expect(result.tokens.get("action.bg")).toMatchObject({ origin: "button.bg", value: red, deprecated: false })
    expect(result.tokens.get("channel")!.value).toBe(1)
    expect(result.tokens.get("clone")!.type).toBe("color")
    expect(affected(result, "ink.soft")).toContain("channel")
    expect(affected(result, "button.bg")).toEqual(["action.bg", "button.bg", "secondary.bg"])
    expect(affected(result, "button.text")).toEqual(["button.text"])
    expect(affected(result, "secondary.text")).toEqual(["action.text", "channel", "clone", "secondary.text"])
    expect(result.tokens.get("action.bg")?.references).toEqual(["ink.soft"])
    expect(result.tree).toHaveProperty("secondary.$description", "Button roles")
    expect(data.secondary.$extends).toBe("{button}")
  })

  it("detects canonically equivalent group names even when merged from separate files", () => {
    expect(() => resolveTokens([
      { file: "a.json", set: "base", data: { café: { dark: numeric(1) } } },
      { file: "b.json", set: "brand", data: { "cafe\u0301": { light: numeric(2) } } },
    ])).toThrow(/Unicode normalization/)
  })

  it("checks all standard types including nested aliases, arrays and structured time", () => {
    const data = {
      foreground: { $type: "color", $value: blue }, size: { $type: "dimension", $value: dim(12) },
      family: { $type: "fontFamily", $value: ["Inter", "system-ui"] },
      weight: { $type: "fontWeight", $value: "semi-bold" }, ratio: numeric(1.5),
      body: { $type: "typography", $value: { fontFamily: "{family}", fontSize: "{size}", fontWeight: "{weight}",
        letterSpacing: dim(1), lineHeight: "{ratio}" } },
      fast: { $type: "duration", $value: { value: 100, unit: "ms" } },
      ease: { $type: "cubicBezier", $value: [0.2, 0, 0, 1] },
      hover: { $type: "transition", $value: { duration: "{fast}", delay: "{fast}", timingFunction: "{ease}" } },
      dash: { $type: "strokeStyle", $value: { dashArray: ["{size}", dim(1)], lineCap: "round" } },
      line: { $type: "border", $value: { style: "{dash}", width: dim(1), color: "{foreground}" } },
      depth: { $type: "shadow", $value: [{ color: "{foreground}", blur: dim(2), spread: dim(1),
        offsetX: dim(1), offsetY: dim(1), inset: false }] },
      fade: { $type: "gradient", $value: [{ color: "{foreground}", position: -1 }, { color: red, position: 1 }] },
    }
    const { tokens } = graph(data)
    expect(tokens.get("body")!.value).toMatchObject({ fontSize: dim(12), lineHeight: 1.5 })
    expect(tokens.get("line")!.expression).toEqual(data.line.$value)
    expect(tokens.get("fade")!.value).toMatchObject([{ position: 0 }, { position: 1 }])
    expect(data.fade.$value[0]!.position).toBe(-1)
    expect(new Set([...tokens.values()].map(t => t.type)).size).toBe(13)
  })

  it.each([
    [{ a: { $type: "cubicBezier", $value: [-0.01, 0.1, 0.8, 1.5] } }, /X coordinates/],
    [{ "a.b": numeric(1) }, /Invalid token segment/],
    [{ a: { $value: 2 } }, /Missing \$type/],
    [{ a: { ...numeric(1), b: numeric(2) } }, /Unsupported properties/],
    [{ a: alias("b"), b: alias("a") }, /a → b → a/],
    [{ a: { $extends: "{b}" }, b: { $extends: "{a}" } }, /Circular group/],
    [{ a: alias("b"), b: { $root: numeric(1) } }, /b\.\$root/],
    [{ a: { $value: ref("#/b/$value/01"), $type: "number" }, b: numeric(1) }, /Unknown path/],
    [{ a: { ...alias("b"), $type: "fontWeight" }, b: numeric(400) }, /Expected fontWeight/],
    [{ a: { $type: "dimension", $value: "2px" } }, /Expected an object/],
    [{ a: { $type: "color", $value: { ...blue, alpha: -0.5 } } }, /Alpha/],
    [{ x: { $type: "string", $value: "hello" } }, /Unsupported token type/],
  ] as const)("rejects an invalid document %#", (data, error) => expect(() => graph(data)).toThrow(error))

  it("detects repeated and escaped keys before JSON can shadow them", () => {
    expect(() => parseDocument('{"a":1,"\\u0061":2}', "a.json")).toThrow(/Duplicate key/)
    expect(parseDocument('{"label":"{a}","a":[{"a":1},{"a":2}]}', "a.json").a).toHaveLength(2)
  })
})

const resolver = {
  version: "2025.10",
  sets: { base: { sources: [ref("base.json"), { primary: alias("ink") }] }, dark: { sources: [ref("dark.json")] } },
  modifiers: { mode: { contexts: { day: [], night: [ref("#/sets/dark")] }, default: "day" } },
  resolutionOrder: [ref("#/sets/base"), ref("#/modifiers/mode"),
    { name: "brand", type: "modifier", contexts: { shop: [], news: [{ count: numeric(2) }] } }],
}
const inputs = { "base.json": { ink: { $type: "color", $value: blue } }, "dark.json": { ink: { $type: "color", $value: red } } }
describe("local resolution", () => {
  it("orders files and inlines before binding aliases and includes inactive files in the digest", () => {
    const root = files({ "tokens/resolver.json": resolver, "tokens/base.json": inputs["base.json"], "tokens/dark.json": inputs["dark.json"] })
    const lib = openLibrary(root, "tokens/resolver.json")
    expect(lib.size).toBe(4)
    expect(lib.combinations().map(c => asHex(lib.resolve(c).tokens.get("primary")!.value)))
      .toEqual(["#2266ee", "#2266ee", "#ff0000", "#ff0000"])
    expect(lib.resolve({ mode: "night", brand: "news" }).tokens.get("ink")).toMatchObject({ overrides: ["base"], layer: { set: "dark" } })
    expect(() => lib.combinations(2)).toThrow(/exceed/)
    expect(() => lib.resolve()).toThrow(/brand/)
    expect(() => lib.resolve({ foo: "day" })).toThrow(/Unknown theme axis/)
    expect(() => lib.resolve({ mode: "dark" })).toThrow(/Select/)
    writeFileSync(join(root, "tokens/dark.json"), "{}")
    expect(openLibrary(root, "tokens/resolver.json").digest).not.toBe(lib.digest)
  })

  it("compares the union of contexts and detects breaking releases and added modes", () => {
    const reduced = structuredClone(resolver)
    const mode = reduced.modifiers.mode.contexts as ObjectMap
    delete mode.night
    mode.evening = [ref("#/sets/dark")]
    const root = files({ ...inputs, "before.json": resolver, "after.json": reduced })
    const before = openLibrary(root, "before.json"), after = openLibrary(root, "after.json")
    const report = compareLibraries(before, after)
    expect(report.breaking).toBe(true)
    expect(report.results.filter(r => r.kind === "removed").map(r => r.context.mode)).toEqual(["night", "night"])
    expect(report.results.filter(r => r.kind === "added").map(r => r.context.mode)).toEqual(["evening", "evening"])
    expect(report.results.filter(r => r.kind === "compared").flatMap(r => r.changes)).toEqual([])
    expect(compareLibraries(before, after, { brand: "shop" }).breaking).toBe(false)
    expect(compareLibraries(openLibrary(root, "base.json"), after).results.every(r => r.kind === "compared")).toBe(true)
  })

  it("rejects recursive sets, paths outside the project, URLs, scripts and symlinks", () => {
    const root = files({ ...inputs, "malicious.json": { version: "2025.10", sets: {
      base: { sources: [ref("#/sets/base")] } }, resolutionOrder: [ref("#/sets/base")] } })
    expect(() => openLibrary(root, "malicious.json")).toThrow(/Circular set/)
    symlinkSync(join(root, "base.json"), join(root, "link.json"))
    for (const path of ["https://example.com/data.json", "x.ts", "../other.json", "link.json"]) {
      writeFileSync(join(root, "bad.json"), JSON.stringify({ version: "2025.10",
        resolutionOrder: [{ name: "bad", type: "set", sources: [ref(path)] }] }))
      expect(() => openLibrary(root, "bad.json")).toThrow(/local JSON|relative token/)
    }
  })
})

describe("Tokens Studio", () => {
  const brand = { "color.brand": { type: "color", value: "#1A1" }, base: { type: "spacing", value: "4px" } }
  const semantic = { colors: { accent: { type: "color", value: "{color.brand}", description: "Primary action" } },
    "space.card": { type: "spacing", value: "({base} + 2px) * 2" }, disabled: { type: "opacity", value: "60%" } }
  const sets = { "core/base": brand, semantic, dark: { "colors.accent": { type: "color", value: "#fff" } } }
  const $metadata = { tokenSetOrder: Object.keys(sets) }
  const $themes = ["Light", "Dark"].map(name => ({ name, group: "Mode",
    selectedTokenSets: { "core/base": "source", semantic: "enabled", dark: name === "Dark" ? "enabled" : "disabled" } }))
  it("has the same result in split and single-file representations", () => {
    const root = files({ "single.json": { ...sets, $metadata, $themes }, "$metadata.json": $metadata, "$themes.json": $themes,
      "core/base.json": brand, "semantic.json": semantic, "dark.json": sets.dark })
    for (const entry of ["single.json", "$metadata.json"]) {
      const library = openLibrary(root, entry)
      const light = library.resolve()
      expect(light.tokens.get("color.brand")!.layer.sourceOnly).toBe(true)
      const imported = graph(JSON.parse(JSON.stringify(exchange(light))))
      expect(imported.tokens.get("color.brand")!.layer.sourceOnly).toBe(true)
      expect(exchange(imported)).toEqual(exchange(light))
      expect(light.tokens.get("colors.accent")).toMatchObject({ description: "Primary action", references: ["color.brand"] })
      expect(asHex(light.tokens.get("colors.accent")!.value)).toBe("#11aa11")
      expect(asHex(library.resolve({ Mode: "Dark" }).tokens.get("colors.accent")!.value)).toBe("#ffffff")
      expect(light.tokens.get("space.card")!.value).toEqual(dim(12))
      expect(light.tokens.get("disabled")!.value).toBe(0.6)
    }
  })
  it("updates split or bundled themes without losing opaque mapping and set metadata", () => {
    const themes = $themes.map((t, i) => ({ ...t, id: "original-" + i, $figmaVariableReferences: { ink: "preserve" } }))
    const metadata = { ...$metadata, note: "release" }
    const root = files({ "single.json": { ...sets, $metadata: metadata, $themes: themes },
      "$metadata.json": metadata, "$themes.json": themes, "core/base.json": brand, "semantic.json": semantic, "dark.json": sets.dark })
    for (const entry of ["single.json", "$metadata.json"]) {
      const current = () => selectLibrary(openLibrary(root, entry))
      const start = current()
      const change = previewEdits(start, [{ action: "theme", axis: "Mode", name: "Light", operation: "update",
        states: { dark: "enabled" } }])
      expect(change.review.files).toEqual([entry === "single.json" ? entry : "$themes.json"])
      commitChanges(start.lib.documents.root, change.changes)
      expect(current().def.colors.accent?.hex).toBe("#ffffff")
      const copy = previewEdits(current(), [{ action: "theme", axis: "Mode", name: "Print", operation: "create",
        copyFrom: "Light", states: { dark: "disabled" } }])
      commitChanges(start.lib.documents.root, copy.changes)
      const active = current()
      const exported = asStudio(active.lib, active.graph, true)
      expect(exported.$metadata).toEqual(metadata)
      expect(exported.$themes).toHaveLength(3)
      expect((exported.$themes as ObjectMap[])[0]).toMatchObject({ id: "original-0", $figmaVariableReferences: { ink: "preserve" } })
      expect((exported.$themes as ObjectMap[])[2]).not.toHaveProperty("$figmaVariableReferences")
      expect(asHex(active.lib.resolve({ Mode: "Print" }).tokens.get("colors.accent")!.value)).toBe("#11aa11")
      expect(() => previewEdits(active, [{ action: "theme", axis: "Mode", name: "Print", operation: "update",
        states: { "core/base": "disabled" } }])).toThrow(/Unknown token/)
    }
  })

  it("never substitutes a base color when a Tokens Studio transform would alter it", () => {
    const modified = { ...brand["color.brand"], $extensions: { "studio.tokens": { modify: { type: "lighten" } } } }
    expect(() => graph({ bright: modified }, true)).toThrow(/modifiers/)
    expect(() => graph({ bright: { ...modified, $extensions: { "other.example": { keep: true } } } }, true))
      .not.toThrow()
  })

  it("rejects conflicting spellings and unsupported arithmetic", () => {
    const leaf = { type: "number", value: "2" }
    expect(() => graph({ "a.b": leaf, a: { b: leaf } }, true)).toThrow(/Conflicting/)
    for (const value of ["1 / 0", "1rem + 4px", "process.exit()", "4px * 4px"]) {
      expect(() => graph({ unit: { type: "spacing", value } }, true)).toThrow(/arithmetic/)
    }
  })
})
