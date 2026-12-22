// Exercise the exact executable, worker and native snapshot decoder shipped in Studio.
import assert from "node:assert/strict"
import { spawn, execFileSync } from "node:child_process"
import { once } from "node:events"
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { createRequire } from "node:module"
import { runInNewContext } from "node:vm"
import { isDeepStrictEqual } from "node:util"
import { createInterface } from "node:readline"
import { fileURLToPath } from "node:url"

const studio = dirname(fileURLToPath(import.meta.url))
const repo = dirname(studio)
const runtime = join(studio, "build/Loom Studio.app/Contents/Resources/runtime")
// Render only the packaged sample's generated component. Supply the consuming
// project's cn helper and compile the exact utility classes React renders.
async function readingCardHTML(read) {
  const demo = createRequire(join(repo, "examples/demo-ds/package.json"))
  const { createElement } = demo("react")
  const { renderToStaticMarkup } = demo("react-dom/server")
  const ts = demo("typescript")
  const { compile } = demo("tailwindcss")
  const tailwind = readFileSync(demo.resolve("tailwindcss/index.css"), "utf8")
  const source = read("dist/web/components/library-card.tsx")
  const js = ts.transpileModule(source, { fileName: "library-card.tsx", compilerOptions: {
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022,
  } }).outputText
  const exports = {}
  runInNewContext(js, {
    exports,
    require(name) {
      if (name === "@/lib/utils") return { cn: (...values) => values.filter(Boolean).join(" ") }
      assert.equal(name, "react/jsx-runtime")
      return demo(name)
    },
  })
  const fixture = JSON.parse(read("components/LibraryCard.compositions.json")).examples[0].params
  const render = saved => renderToStaticMarkup(createElement(exports.LibraryCard, { ...fixture, saved, onSave() {} }))
  const card = render(false)
  assert.match(card, /aria-label="Save to reading list"/)
  assert.match(render(true), /aria-label="Remove from reading list"/)
  assert.ok(card.includes(fixture.headline))
  const candidates = Array.from(card.matchAll(/class="([^"]+)"/g)).flatMap(match => match[1].split(/\s+/))
  const compiler = await compile(tailwind + "\n" + read("generated/tokens.css"))
  return '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" ' +
    'content="default-src \'none\'; style-src \'unsafe-inline\'"><style>' + compiler.build(candidates) +
    '</style><body style="width:390px">' + card + '</body>'
}

const web = process.argv.includes("--web")
const scratch = mkdtempSync(join(tmpdir(), "loom-token-library-"))
let worker
try {
  const project = join(scratch, "token-library")
  const read = name => readFileSync(join(project, name), "utf8")
  cpSync(join(repo, "examples/token-library"), project, { recursive: true,
    filter: path => !/(?:^|\/)(node_modules|\.loom|dist|generated|\.loom-studio-cache)(?:\/|$)/.test(path) })
  worker = spawn(join(runtime, "node"), [join(runtime, "worker.mjs"), project], { stdio: ["pipe", "pipe", "inherit"] })
  const exited = once(worker, "exit")
  const timer = setTimeout(() => worker?.kill(), 60_000)
  const messages = createInterface({ input: worker.stdout })[Symbol.asyncIterator]()
  const snapshots = []
  function save(name, value) {
    const file = join(scratch, name + ".json")
    writeFileSync(file, JSON.stringify(value))
    snapshots.push(file)
  }
  let serial = 0
  async function next(test) {
    for (;;) {
      const line = await messages.next()
      assert.ok(!line.done, "Studio worker stopped unexpectedly")
      const message = JSON.parse(line.value)
      if (message.state) assert.deepEqual(message.state.errors, [])
      if (test(message)) return message
      assert.ok(!message.error, message.error)
    }
  }
  async function request(op, input = {}, expectedError) {
    const request = String(++serial)
    worker.stdin.write(JSON.stringify({ request, op, ...input }) + "\n")
    const response = await next(m => m.request === request)
    if (expectedError) assert.match(response.error, expectedError)
    else assert.ok(!response.error, response.error)
    return response
  }
  try {
    const first = await next(m => m.state && !m.state.targetsPending)
    assert.deepEqual(Object.keys(first.state.outputs).sort(), ["Compose", "Figma", "React", "Strict DOM", "SwiftUI"])
    assert.equal(first.state.tokens.library.combinations, 8)
    const generated = read("generated/tokens.css")
    assert.match(generated, /--loom-space-card-gap: 16px/)
    const mode = "brand=ember,density=compact,mode=dark"
    assert.ok(generated.includes(':root[data-loom-theme="' + mode + '"]'))
    assert.ok(read("generated/theme.ts").includes(mode))
    assert.ok(read("dist/studio/compose/LoomColorTheme.kt").includes(mode))
    const dark = JSON.parse(read("dist/swiftui/LoomColors.xcassets/Loom_action-fill.colorset/Contents.json"))
    assert.equal(dark.colors[1].appearances[0].value, "dark")
    assert.equal(first.state.spacing["card.gap"], 16)
    const initial = await request("libraryInspect")
    const row = initial.libraryReport.tokens.find(t => t.path === "color.action.fill")
    assert.deepEqual(row.references, ["palette.brand.strong"])
    assert.deepEqual(row.uses, ["LibraryCard"])
    save("base", initial)
    const check = await request("libraryCheck", { all: true })
    assert.equal(check.libraryCheck.checked, 8)
    save("check", check)
    const context = { mode: "dark", brand: "ember", density: "compact" }
    const preview = await request("libraryContext", { context })
    assert.equal(preview.state.spacing["card.gap"], 8)
    assert.notEqual(preview.state.colors["action.fill"], first.state.colors["action.fill"])
    assert.deepEqual(preview.state.tokens.library.context, context)
    save("variant", preview)
    await next(m => m.state?.revision === preview.state.revision && !m.state.targetsPending)
    assert.equal(read("generated/tokens.css"), generated)
    const dtcg = JSON.parse((await request("libraryExport", { name: "dtcg" })).libraryDocument)
    assert.equal(dtcg.color.action.fill.$value, "{palette.brand.bright}")
    const figma = JSON.parse((await request("libraryExport", { name: "figma", all: true })).libraryDocument)
    assert.equal(figma.modes.length, 8)
    const bundle = JSON.parse((await request("libraryExport", { name: "tokens-studio", all: true })).libraryDocument)
    assert.equal(bundle.$themes.length, 8)
    const guide = (await request("exportDesign")).designDocument
    assert.match(guide, /"primary": "\{colors.action.fill\}"/)
    const agent = JSON.parse((await request("reviewContext", { all: true })).reviewDocument)
    assert.equal(agent.guides.length, 8)
    const verified = JSON.parse((await request("verifyReview", { all: true })).reviewDocument)
    assert.equal(verified.baseline, agent.baseline)
    assert.equal(verified.status, "passed")
    assert.deepEqual(verified.playback.source, { states: 2, transitions: 2 })
    const { state: { revision } } = await request("libraryContext", { context: {} })
    const axis = { revision, edits: [{ action: "addModifier", name: "contrast", contexts: ["regular", "high"], default: "regular" }] }
    const axisProposal = (await request("libraryEdit", axis)).tokenReview
    assert.equal(axisProposal.checked, 16)
    assert.equal(axisProposal.changed.length, 1)
    const expanded = await request("libraryEdit", { ...axis, apply: axisProposal.id })
    assert.equal(expanded.state.tokens.library.context.contrast, "regular")
    const high = await request("libraryContext", { context: { contrast: "high" } })
    const extra = high.state.tokens.library.sources.find(layer => layer.set === "contrast=high")
    assert.equal(extra.status, "enabled")
    assert.ok(extra.priority > 0)
    const customize = { revision: high.state.revision, edits: [{ action: "create", file: extra.file, set: extra.set,
      type: "color", path: "color.separator", value: "{color.textPrimary}" }] }
    const impact = (await request("libraryEdit", customize)).tokenReview
    assert.equal(impact.changed.length, 8)
    const custom = await request("libraryEdit", { ...customize, apply: impact.id })
    assert.equal(custom.state.colors.separator, custom.state.colors.textPrimary)
    assert.equal(custom.libraryReport.destination.path, "color.separator")
    await request("undo")
    await request("libraryContext", { context: {} })
    assert.equal((await request("undo")).state.revision, revision)
    const recipe = { action: "generate", operation: "tone", path: "color.action.fill", to: "palette.derived",
      file: "tokens/foundation.tokens.json", set: "foundation", steps: [{ name: "ink", value: 30 }, { name: "paper", value: 90 }] }
    const beforeRecipe = read(recipe.file)
    const field = { action: "create", path: "states.hover", type: "color", value: "{palette.brand.strong}",
      modifier: { type: "lighten", value: "{adjustments.hover}", space: "p3" } }
    const result = await request("libraryPreview", { revision, edits: [field] })
    assert.deepEqual(result.recipePreview[0].hex, initial.libraryReport.tokens.find(t => t.path === field.path).hex)
    const circular = await request("libraryPreview", { revision, edits: [{ ...field, value: "{states.midpoint}" }] }, /Circular/)
    assert.equal(circular.state, undefined)
    assert.equal(read(recipe.file), beforeRecipe)
    const previewInput = { revision, edits: [recipe] }
    const steps = (await request("libraryPreview", previewInput)).recipePreview
    assert.deepEqual(steps.map(t => t.path), ["palette.derived.ink", "palette.derived.paper"])
    assert.notEqual(steps[0].hex, steps[1].hex)
    await request("libraryPreview", { ...previewInput, revision: "old" }, /current token library/)
    const proposal = (await request("libraryEdit", previewInput)).tokenReview
    assert.equal(proposal.checked, 8)
    assert.equal(read(recipe.file), beforeRecipe)
    const created = await request("libraryEdit", { ...previewInput, apply: proposal.id })
    const leaf = created.libraryReport.tokens.find(t => t.path === steps[0].path)
    assert.equal(leaf.hex, steps[0].hex)
    assert.equal(leaf.modifier.type, "tone")
    assert.deepEqual(created.libraryReport.destination, { group: recipe.to, path: steps[0].path })
    assert.deepEqual(leaf.references, [recipe.path])
    assert.equal((await request("undo")).state.revision, revision)
    assert.equal(read(recipe.file), beforeRecipe)
    const program = { action: "graph", version: 1, path: recipe.path, to: "palette.states", file: recipe.file, set: recipe.set,
      nodes: [{ name: "hover", operation: "lighten", space: "srgb", value: 0.1 },
        { name: "press", operation: "darken", space: "hsl", value: 0.25 },
        { name: "mid", from: "hover", operation: "mix", space: "srgb", mixWith: "press", value: 0.5 }] }
    const graphInput = { revision, edits: [program] }
    const view = (await request("libraryPreview", graphInput)).recipePreview
    assert.equal(view.length, 3)
    const cycle = structuredClone(program)
    cycle.nodes[1].from = "mid"
    await request("libraryPreview", { revision, edits: [cycle] }, /Circular graph/)
    const graphReview = (await request("libraryEdit", graphInput)).tokenReview
    assert.equal(graphReview.checked, 8)
    assert.equal(read(program.file), beforeRecipe)
    const linked = (await request("libraryEdit", { ...graphInput, apply: graphReview.id })).libraryReport
    assert.deepEqual(linked.destination, { group: program.to, path: view[0].path })
    const joined = linked.tokens.find(t => t.path === view[2].path)
    assert.equal(joined.hex, view[2].hex)
    assert.deepEqual(joined.references, ["palette.states.hover", "palette.states.press"])
    const savedGraph = linked.graphs.find(g => g.to === program.to)
    assert.equal(savedGraph.revise, true)
    savedGraph.nodes.find(n => n.name === "hover").value = 0.5
    const changeGraph = { revision: linked.revision, edits: [savedGraph] }
    const graphEdit = (await request("libraryEdit", changeGraph)).tokenReview
    assert.deepEqual(graphEdit.changed[0].changes.map(c => c.path), ["palette.states.hover", "palette.states.mid"])
    const refreshed = (await request("libraryEdit", { ...changeGraph, apply: graphEdit.id })).libraryReport
    assert.notEqual(refreshed.tokens.find(t => t.path === joined.path).hex, joined.hex)
    assert.equal((await request("undo")).state.revision, linked.revision)
    assert.equal((await request("undo")).state.revision, revision)
    assert.equal(read(program.file), beforeRecipe)
    const edits = [{ action: "rename", path: "palette.brand.strong", to: "palette.brand.deep" }]
    const review = await request("libraryEdit", { revision, edits })
    save("review", review)
    assert.equal(review.tokenReview.files.length, 3)
    assert.deepEqual(review.tokenReview.teams, ["Reader experience"])
    const apply = review.tokenReview.id
    await request("libraryEdit", { revision, edits, apply: "stale" }, /Stale review/)
    const applied = await request("libraryEdit", { revision, edits, apply })
    assert.ok(applied.state.undo)
    assert.match(read("tokens/semantic.tokens.json"), /palette\.brand\.deep/)
    assert.equal((await request("undo")).state.revision, revision)
    assert.equal((await request("redo")).state.revision, applied.state.revision)
    await request("undo")
    if (web) {
      for (const { context: choice } of check.libraryCheck.results) {
        if (isDeepStrictEqual(choice, initial.state.tokens.library.context) || isDeepStrictEqual(choice, context)) continue
        const variant = await request("libraryContext", { context: choice })
        assert.deepEqual(variant.state.tokens.library.context, choice)
        save("comparison-" + snapshots.length, variant)
      }
      assert.equal(snapshots.length, 10)
      assert.equal((await request("libraryContext", { context: {} })).state.revision, revision)
    }
    const sibling = "tokens/dark.tokens.json"
    writeFileSync(join(project, sibling), read(sibling) + "\n")
    const external = await next(m => m.state && ![revision, applied.state.revision].includes(m.state.revision))
    assert.notEqual(external.state.revision, revision)
    await request("libraryEdit", { revision, edits, apply }, /changed/)
    assert.doesNotMatch(read("tokens/semantic.tokens.json"), /palette\.brand\.deep/)
    worker.stdin.end()
    assert.equal((await exited)[0], 0)
  } finally { clearTimeout(timer) }

  if (web) {
    const file = join(scratch, "card.html")
    writeFileSync(file, await readingCardHTML(read))
    snapshots.unshift(file)
  }
  const binary = join(scratch, "check-library")
  execFileSync("xcrun", [
    "swiftc", "-D", "STUDIO_BENCHMARK", ...web ? ["-D", "STUDIO_WEB_CHECK"] : [], "-module-cache-path", join(studio, "build/ModuleCache"),
    "-import-objc-header", join(studio, "layout/loom_layout.h"),
    ...["Canvas", "Project", "FixtureArray", "Images", "LayoutCache", "PrototypeCanvas", "PrototypeDocument"].map(
      name => join(studio, "macos", name + ".swift")),
    join(project, "dist/swiftui/LoomTokens.swift"), join(project, "dist/swiftui/LibraryCard.swift"),
    join(studio, "check-token-library.swift"), join(studio, "layout/target/release/libloom_layout.a"), "-o", binary,
  ], { stdio: "inherit" })
  execFileSync(binary, snapshots, { stdio: "inherit" })
  console.log("Packaged token library, all eight themes, editing, exports and design review passed.")
} finally {
  worker?.kill()
  rmSync(scratch, { recursive: true, force: true })
}
