import { afterEach, expect, it } from "vitest"
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { tsImport } from "tsx/esm/api"
import { verifyReview } from "./review.js"
import { StudioSession } from "./session.js"
import type { LibraryEdit } from "../tokens/mutations.js"
import { srgb } from "../tokens/values.js"

const roots: string[] = []
async function sample(defer = true) {
  const root = mkdtempSync(resolve(tmpdir(), "loom-studio-library-"))
  roots.push(root)
  cpSync(new URL("../../../../examples/token-library/", import.meta.url), root, {
    recursive: true,
    filter: path => !/(?:^|\/)(node_modules|dist|generated|\.loom)(?:\/|$)/.test(path),
  })
  const studio = new StudioSession(root, defer)
  await studio.refresh()
  return studio
}
afterEach(() => { for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true }) })

it("checks translucent surfaces in order and refuses to guess the page color", async () => {
  const s = await sample()
  const file = resolve(s.root, "components/LibraryCard.loom.tsx")
  const source = readFileSync(file, "utf8")
  writeFileSync(file, source.replace('background="action.fill"', 'background="highlight"'))
  await s.refresh()
  const onCard = verifyReview(s)
  expect(onCard.unknown).toBe(0)
  expect(onCard.contrast.find(c => c.background === "highlight")).toMatchObject({
    surfaces: ["highlight", "surface"], passed: false,
  })
  writeFileSync(file, source.replace('background="surface"', 'background="highlight"'))
  await s.refresh()
  const noPage = verifyReview(s)
  expect(noPage.unknown).toBeGreaterThan(0)
  expect(noPage.contrast.find(c => c.background === "highlight")).toMatchObject({
    reason: "Translucent background has no known opaque surface", passed: null,
  })
  expect(noPage.contrast.find(c => c.background === "action.fill")?.passed).toBe(true)
})

it("renders every target, watches all inputs and keeps previews separate from generated files", async () => {
  const s = await sample(false)
  expect(s.errors).toEqual([])
  expect(s.state().tokens.library?.combinations).toBe(8)
  const base = s.colors["action.fill"]
  const css = resolve(s.root, "generated/tokens.css")
  const generated = readFileSync(css, "utf8")
  const source = (name: string) => readFileSync(resolve(s.root, name), "utf8")
  const id = "brand=ember,density=compact,mode=dark"
  expect(generated).toContain(':root[data-loom-theme="' + id + '"]')
  const native = await tsImport(pathToFileURL(resolve(s.root, "generated/theme.ts")).href, import.meta.url)
  expect(native.themes[id]!.space["card.gap"]).toBe(8)
  expect(native.themes[id]!.color["action.fill"]).toBe("#ffab6e")
  expect(native.themes[id]!.color.highlight).toBe("#fffcf61f")
  expect(Object.keys(native.themes)).toHaveLength(8)
  expect(source("dist/swiftui/LibraryCard.swift")).toContain('loomTheme.spacing("card.gap"')
  expect(source("dist/studio/compose/LoomColorTheme.kt")).toContain('"' + id + '" to LoomOverrides(')
  expect(source("dist/studio/compose/LibraryCardComposition1.kt")).toContain('LocalLoomTokens.current.space["card.gap"] ?: 16.dp')
  expect(source("dist/studio/compose/LibraryCardComposition1.kt")).toContain("LocalLoomTokens.current.typography")
  expect(source("dist/studio/react/LibraryCardComposition1.tsx")).toContain("gap-[var(--loom-space-card-gap)]")
  expect(source("dist/studio/figma/LibraryCardComposition1.figma.tsx")).toContain("themes[themeName]")
  const asset = JSON.parse(source("dist/swiftui/LoomColors.xcassets/Loom_action-fill.colorset/Contents.json"))
  expect(asset.colors[1].appearances[0].value).toBe("dark")
  expect(asset.colors[1].color.components.red).toBe("0x5e")
  const previous = s.revision
  expect(s.watches("tokens/dark.tokens.json")).toBe(true)
  expect(s.libraryReport("palette.brand.strong").impact?.components).toEqual(["LibraryCard"])
  expect(s.libraryReport("palette.brand.strong").impact?.teams).toEqual(["Reader experience"])
  expect(s.checkLibrary(true).checked).toEqual(8)
  await s.chooseContext({ mode: "dark", brand: "ember", density: "compact" })
  expect(s.errors).toEqual([])
  expect(s.def.spacing["card.gap"]).toBe(8)
  expect(s.colors["action.fill"]).not.toBe(base)
  expect(s.revision).not.toBe(previous)
  expect(readFileSync(css, "utf8")).toBe(generated)
  const before = s.revision
  await expect(s.chooseContext({ mode: "night" })).rejects.toThrow(/context/)
  expect(s.revision).toBe(before)
  await s.chooseContext({})
  expect(s.colors["action.fill"]).toBe(base)
  const file = resolve(s.root, "tokens/brand.tokens.json")
  writeFileSync(file, readFileSync(file, "utf8") + "\n")
  expect(await s.refresh()).toBe(true)
  expect(s.revision).not.toBe(previous)
})

it("moves an alias target across three files as one reviewed undo and redo with compare-before-write", async () => {
  const s = await sample()
  const edits: LibraryEdit[] = [{ action: "rename", path: "palette.brand.strong", to: "palette.brand.deep" }]
  const revision = s.revision
  const report = await s.editLibrary(revision, edits)
  expect(report.checked).toBe(8)
  expect(report.files).toHaveLength(3)
  expect(report.components).toEqual(["LibraryCard"])
  expect(report.teams).toContain("Reader experience")
  expect(s.revision).toBe(revision)
  await expect(s.editLibrary(revision, edits, "wrong")).rejects.toThrow(/Stale review/)
  const original = s.colors["action.fill"]
  await s.editLibrary(revision, edits, report.id)
  expect(s.colors["action.fill"]).toBe(original)
  expect(s.active!.graph.tokens.get("color.action.fill")?.references).toEqual(["palette.brand.deep"])
  expect(s.state().undo).toBe(true)
  await s.history(false)
  expect(s.revision).toBe(revision)
  await s.history(true)
  expect(s.active!.graph.tokens.has("palette.brand.deep")).toBe(true)
  const last = resolve(s.root, report.files.at(-1)!)
  writeFileSync(last, readFileSync(last, "utf8") + "\n")
  await expect(s.history(false)).rejects.toThrow(/changed on disk/)
  for (const name of report.files) expect(readFileSync(resolve(s.root, name), "utf8")).toContain("deep")
  expect(existsSync(resolve(s.root, "generated"))).toBe(false)
})

it("keeps conflicting, stale, inaccessible and broken alias proposals off disk", async () => {
  const s = await sample()
  const before = s.revision
  const update: LibraryEdit = { action: "update", path: "spacing.card.inset", value: "{scale.medium}" }
  const proposal = await s.editLibrary(before, [update])
  await expect(s.editLibrary(before, [
    { action: "update", path: "palette.brand.bright", value: srgb("#080808") },
  ])).rejects.toThrow(/dark.*LOOM010/)
  await expect(s.editLibrary(before, [{ action: "delete", path: "scale.medium" }])).rejects.toThrow(/Unknown token/)
  await expect(s.editLibrary(before, [{ action: "delete", path: "radius.card" }])).rejects.toThrow(/LOOM204/)
  await expect(s.editLibrary(before, [
    { action: "create", set: "semantic", path: "spacing.card.gap", type: "dimension", value: "{scale.small}" },
  ])).rejects.toThrow(/already exists/)
  await expect(s.editLibrary(before, [
    { action: "update", path: "spacing.card.gap", value: "{spacing.card.gap}" },
  ])).rejects.toThrow(/Circular alias/)
  expect(s.revision).toBe(before)
  const path = resolve(s.root, "tokens/dark.tokens.json")
  writeFileSync(path, readFileSync(path, "utf8") + "\n")
  await expect(s.editLibrary(before, [update], proposal.id)).rejects.toThrow(/changed/)
  expect(s.def.spacing["card.inset"]).toBe(24)
})

it("creates a nested token, edits one value without reformatting, and keeps a deprecation bridge", async () => {
  const s = await sample()
  async function save(...edits: LibraryEdit[]) {
    const { id } = await s.editLibrary(s.revision, edits)
    await s.editLibrary(s.revision, edits, id)
  }
  const file = resolve(s.root, "tokens/semantic.tokens.json")
  const text = readFileSync(file, "utf8")
  await save({ action: "update", path: "spacing.card.inset", value: "{scale.medium}" })
  expect(readFileSync(file, "utf8")).toBe(text.replace("{scale.large}", "{scale.medium}"))
  await save({ action: "create", path: "spacing.toolbar.gap", set: "semantic", type: "dimension", value: "{scale.small}" })
  expect(s.def.spacing["toolbar.gap"]).toBe(8)
  await save({ action: "rename", path: "radius.card", to: "radius.story.inset", keepAlias: true })
  expect(s.def.radius.card).toBe(16)
  expect(s.active!.graph.tokens.get("radius.card")?.deprecated).toBe("Use radius.story.inset")
  await save({ action: "delete", path: "spacing.toolbar.gap" })
  expect(s.def.spacing["toolbar.gap"]).toBeUndefined()
})

it("reviews a new resolver context, set order and inline definitions with the same history", async () => {
  const s = await sample()
  const save = async (...edits: LibraryEdit[]) => {
    const { id } = await s.editLibrary(s.revision, edits)
    return s.editLibrary(s.revision, edits, id)
  }
  const created = await save({ action: "theme", axis: "mode", operation: "create", name: "evening", copyFrom: "dark" })
  expect(created.checked).toBe(12)
  expect(created.files).toEqual(["loom.resolver.json"])
  await s.chooseContext({ mode: "evening" })
  expect(s.active!.graph.tokens.get("color.surface")?.raw).toBe("{palette.ink}")
  await save({ action: "create", path: "spacing.card.gap", set: "mode=evening", file: "loom.resolver.json", type: "dimension",
    value: { value: 12, unit: "px" } })
  expect(s.def.spacing["card.gap"]).toBe(12)
  await s.chooseContext({})
  expect(s.def.spacing["card.gap"]).toBe(16)
  await save({ action: "theme", axis: "mode", operation: "remove", name: "evening" })
  expect(s.active!.lib.size).toBe(8)
  const order = s.libraryReport().management!.order
  await save({ action: "order", order: [...order.slice(0, 3), "density", "mode"] })
  expect(s.libraryReport().management!.order.at(-1)).toBe("mode")
  await expect(s.editLibrary(s.revision, [{ action: "order", order: ["mode"] }])).rejects.toThrow(/exactly once/)
  await save({ action: "addSet", name: "brand/region" }, {
    action: "create", set: "brand/region", path: "radius.cover", type: "dimension", value: "{scale.small}" })
  expect(s.def.radius.cover).toBe(8)
  await s.history(false)
  expect(s.def.radius.cover).toBeUndefined()
})

it("updates the default files after editing from a preview and handles undo of the selected theme", async () => {
  const s = await sample(false)
  const save = async (edit: LibraryEdit) => {
    const { id } = await s.editLibrary(s.revision, [edit])
    await s.editLibrary(s.revision, [edit], id)
  }
  await s.chooseContext({ mode: "dark", density: "compact" })
  await save({ action: "update", path: "spacing.card.gap", value: { value: 10, unit: "px" } })
  expect(s.def.spacing["card.gap"]).toBe(10)
  const css = readFileSync(resolve(s.root, "generated/tokens.css"), "utf8")
  expect(css.split("}")[0]).toContain("--loom-space-card-gap: 16px")
  expect(css).toContain("--loom-space-card-gap: 10px")
  await save({ action: "theme", axis: "mode", operation: "create", name: "night", copyFrom: "dark" })
  await s.chooseContext({ mode: "night", density: "compact" })
  await s.history(false)
  expect(s.active!.graph.context).toMatchObject({ mode: "light", density: "compact" })
})

it("blocks additions in just one runtime context and native appearance overrides that change layout", async () => {
  const s = await sample()
  const create = (path: string) => s.editLibrary(s.revision, [{
    action: "create", set: "mode=dark", file: "tokens/dark.tokens.json", path, type: "dimension",
    value: { value: 12, unit: "px" },
  }])
  await expect(create("radius.night")).rejects.toThrow(/matching app keys/)
  await expect(create("radius.card")).rejects.toThrow(/only vary color/)
})
