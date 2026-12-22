// Run on a disposable eight-context library. Timings are local observations,
// not release thresholds. The identities, counts and review scope are assertions.
import assert from "node:assert/strict"
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join } from "node:path"
const { tsImport } = createRequire(new URL("../packages/compiler/package.json", import.meta.url))("tsx/esm/api")
const source = path => tsImport(new URL("../packages/compiler/src/tokens/" + path + ".ts", import.meta.url).href, import.meta.url)
const { openLibrary } = await source("library")
const { selectLibrary } = await source("project")
const { inspect, checkMatrix } = await source("report")
const { previewEdits } = await source("mutations")
const { previewValue } = await source("references")
const { srgb } = await source("values")
const size = Number(process.argv[2] ?? 10000)
assert.ok(Number.isSafeInteger(size) && size >= 10 && size <= 100000 && size % 10 === 0, "Enter a multiple of ten in [10, 100000]")
const root = mkdtempSync(join(tmpdir(), "loom-token-scale-"))
const timings = {}
function measure(name, task) {
  const start = performance.now()
  const result = task()
  timings[name] = Math.round(performance.now() - start)
  return result
}
try {
  cpSync(new URL("../examples/token-library/loom.resolver.json", import.meta.url), join(root, "library.json"))
  mkdirSync(join(root, "tokens"))
  const write = (file, content) => writeFileSync(join(root, "tokens/" + file + ".tokens.json"), JSON.stringify(content, null, 2))
  const base = { paint: { $type: "color" }, size: { $type: "dimension" } }
  const semantic = { color: {}, spacing: {} }
  for (let i = 0; i < size / 10; i++) {
    const name = "n" + i
    base.paint[name] = { $value: srgb("#" + ((i * 9341) % 0x1000000).toString(16).padStart(6, "0")) }
    base.size[name] = { $value: { value: i + 1, unit: "px" } }
    for (const group of ["article", "profile", "menu", "card"]) {
      const colors = semantic.color[group] ??= {}
      const spacing = semantic.spacing[group] ??= {}
      colors[name] = { $value: "{paint." + name + "}", $description: group + " surface" }
      spacing[name] = { $value: "{size." + name + "}" }
    }
  }
  write("foundation", base)
  write("semantic", semantic)
  write("dark", { paint: { n0: { $value: srgb("#bbbbbb") } } })
  write("brand", { paint: { n1: { $value: srgb("#2468ac") } } })
  write("compact", { size: { n0: { $value: { value: 0, unit: "px" } } } })
  const lib = measure("parse", () => openLibrary(root, "library.json"))
  const active = measure("resolveAndProject", () => selectLibrary(lib))
  const rows = measure("inspect", () => inspect(active))
  assert.equal(rows.tokens.length, size)
  assert.equal(active.graph.tokens.get("paint.n0").dependents.length, 4)
  measure("livePreviews256", () => {
    for (let i = 0; i < 256; i++) {
      const sample = previewValue(active.graph, { path: "example.hover", type: "color",
        value: "{color.card.n0}", modifier: { type: "lighten", space: "p3", value: i / 255 } })
      assert.match(sample.hex, /^#[0-9a-f]{6}$/)
    }
  })
  const report = measure("checkAll", () => checkMatrix(lib, lib.combinations()))
  assert.equal(report.checked, 8)
  assert.ok(report.results.every(row => row.tokens === size && row.aliases === 0.8 * size))
  const draft = measure("preview", () => previewEdits(active, [
    { action: "update", path: "paint.n0", value: srgb("#012345") },
  ]))
  assert.equal(draft.changes.length, 1)
  assert.equal(draft.review.changed.length, 4)
  assert.ok(draft.review.changed.every(c => c.changes.length === 5))
  const generated = measure("generate256", () => previewEdits(active, [{
    action: "generate", operation: "scale", path: "size.n0", to: "metrics.grid",
    set: "semantic", file: "tokens/semantic.tokens.json",
    steps: Array.from({ length: 256 }, (_, i) => ({ name: String(i), value: i + 1 })),
  }]))
  assert.equal(generated.changes.length, 1)
  assert.equal(generated.review.checked, 8)
  assert.equal(generated.review.changed.length, 8)
  assert.ok(generated.review.changed.every(c => c.changes.length === 256))
  console.log(JSON.stringify({ tokens: size, contexts: lib.size, timingsMs: timings,
    peakRSSMiB: Math.round(process.resourceUsage().maxRSS / 1024) }, null, 2))
} finally { rmSync(root, { force: true, recursive: true }) }
