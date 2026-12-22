// Render Studio's native views with real worker protocol data. No open project
// or Figma document is needed. Snapshots go into a new temporary directory.
import { execFileSync } from "node:child_process"
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join, dirname, relative } from "node:path"
import { fileURLToPath } from "node:url"

const studio = dirname(fileURLToPath(import.meta.url))
const output = mkdtempSync(join(tmpdir(), "loom-token-ui-"))
const repo = dirname(studio)
console.log(output)
const { tsImport } = createRequire(join(repo, "packages/compiler/package.json"))("tsx/esm/api")
const { StudioSession } = await tsImport(new URL("../packages/compiler/src/studio/session.ts", import.meta.url).href, import.meta.url)
const sample = new StudioSession(join(repo, "examples/token-library"), true)
await sample.refresh()
function save(name, value) { writeFileSync(join(output, name + ".json"), JSON.stringify(value)) }
function payload(session) {
  return { state: session.state(), ...(session.active && { libraryReport: { ...session.libraryReport(), revision: session.revision } }) }
}
const base = payload(sample)
save("library", base)
const { expandRecipe } = await tsImport(new URL("../packages/compiler/src/tokens/recipes.ts", import.meta.url).href, import.meta.url)
const recipe = {
  action: "generate", operation: "tone", path: "color.action.fill", to: "palette.fillSteps",
  set: "foundation", file: "tokens/foundation.tokens.json",
  steps: [10, 25, 40, 55, 70, 85, 95].map(n => ({ name: String(n), value: String(n) })),
}
save("generate", { ...base, recipePreview: expandRecipe(sample.active.graph, recipe).map(row => row.preview) })
const graph = { action: "graph", version: 1, path: recipe.path, file: recipe.file, set: recipe.set, to: "palette.fillStates",
  nodes: [
    { name: "hover", operation: "lighten", value: "0.12", space: "srgb" },
    { name: "pressed", operation: "darken", value: "0.22", space: "srgb" },
    { name: "midpoint", from: "hover", operation: "mix", value: "0.5", mixWith: "pressed", space: "srgb" },
  ] }
save("builder", { ...base, recipePreview: expandRecipe(sample.active.graph, graph).map(row => row.preview) })
// Reopen the result from a draft overlay without writing into the example.
const tokens = name => tsImport(new URL("../packages/compiler/src/tokens/" + name + ".ts", import.meta.url).href, import.meta.url)
const { previewEdits } = await tokens("mutations")
const { openLibrary } = await tokens("library")
const { selectLibrary } = await tokens("project")
const { inspect } = await tokens("report")
const changes = previewEdits(sample.active, [graph]).changes
const drafts = new Map(changes.map(c => [relative(sample.root, c.path), c.after]))
const lib = sample.active.lib
const next = selectLibrary(openLibrary(sample.root, lib.file, lib.options, drafts))
const linked = inspect(next)
const saved = linked.graphs.find(g => g.to === graph.to)
save("revise", { ...base, libraryReport: { ...linked, revision: sample.revision },
  recipePreview: expandRecipe(next.graph, saved).map(row => row.preview) })
save("impact", { ...base, tokenReview: await sample.editLibrary(sample.revision, [recipe]) })
const release = process.argv.includes("--release")
if (release) {
  const count = 10_000
  const entries = base.libraryReport.tokens
  const tokens = Array.from({ length: count }, (_, i) => {
    const source = entries[i % entries.length]
    const prefix = "example." + String(Math.floor(i / entries.length)).padStart(3, "0") + "."
    const relabel = path => prefix + path
    return { ...source, path: relabel(source.path), origin: relabel(source.origin),
      binding: source.binding && relabel(source.binding),
      references: source.references.map(relabel), dependents: source.dependents.map(relabel) }
  })
  const large = structuredClone(base)
  large.libraryReport.tokens = tokens
  large.state.tokens.library.count = count
  save("large", large)
}
await sample.chooseContext({ mode: "dark", brand: "ember", density: "compact" })
save("variant", payload(sample))
const legacy = new StudioSession(join(repo, "examples/media-apps"), true)
await legacy.refresh()
save("legacy", payload(legacy))
const binary = join(output, "ui")
execFileSync("xcrun", [
  "swiftc", "-D", "STUDIO_BENCHMARK", "-swift-version", "5", "-j", "6",
  ...release ? ["-O"] : [],
  "-target", process.arch === "arm64" ? "arm64-apple-macos14" : "x86_64-apple-macos14",
  "-module-cache-path", join(studio, "build/ModuleCache"),
  "-import-objc-header", join(studio, "layout/loom_layout.h"),
  ...readdirSync(join(studio, "macos")).filter(name => name.endsWith(".swift") && name !== "Main.swift")
    .map(name => join(studio, "macos", name)),
  join(studio, "check-token-ui.swift"), join(studio, "layout/target/release/libloom_layout.a"), "-o", binary,
], { stdio: "inherit" })
execFileSync(binary, [output, ...release ? ["--release"] : []], { stdio: "inherit" })
const template = JSON.parse(readFileSync(join(output, "recipe.json"), "utf8"))
if (template.version !== 1 || JSON.stringify(expandRecipe(sample.active.graph, { ...graph, ...template })) !==
    JSON.stringify(expandRecipe(sample.active.graph, graph))) throw new Error("Graph template did not match the compiler preview")
console.log("Native graph template and compiler preview match")
const { types, validateValue } = await tsImport(new URL("../packages/compiler/src/tokens/values.ts", import.meta.url).href, import.meta.url)
const defaults = JSON.parse(readFileSync(join(output, "defaults.json"), "utf8"))
for (const type of types) validateValue(type, defaults[type], "defaults." + type)
console.log("Native templates verified for all " + types.length + " token types")
