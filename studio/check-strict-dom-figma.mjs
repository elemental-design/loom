// Optional, local adapter probe. Only compile the two trusted demo components.
// Nothing connects to a Figma document or substitutes the production exporter.
import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const project = join(repo, "examples/demo-ds")
const compiler = join(repo, "packages/compiler")
const installed = createRequire(join(compiler, "package.json"))
const adapter = resolve(repo, "../react-designapp/packages/react-strict-dom-figma")
if (!existsSync(join(adapter, "lib/index.js"))) {
  console.error("Build the optional sibling react-strict-dom-figma adapter to run this comparison.")
  process.exitCode = 1
} else {
  const { tsImport } = installed("tsx/esm/api")
  const module = path => tsImport(pathToFileURL(join(compiler, "src", path + ".ts")).href, import.meta.url)
  const { strictComponent } = await module("studio/strict-dom")
  const { readComponents } = await module("studio/model")
  const { loadConfig } = await module("config")
  const { loadProjectTokens, verifyDef } = await module("tokens/project")
  const config = await loadConfig(project)
  const { def } = await loadProjectTokens(project, config)
  const { colors } = verifyDef(def)
  const components = new Map(readComponents(project, config.components).map(c => [c.ir.id, c.ir]))
  const ts = installed("typescript")
  const host = createRequire(join(adapter, "package.json"))
  const React = host("react")
  const Figma = host("react-figmaapp")
  const strict = host("./lib/index.js")
  const result = []
  const cases = [
    ["cmp_button", { label: "Go", loomIcon: () => null }, ".itemSpacing", 8, 0],
    ["cmp_badge", { count: 123 }],
  ]
  for (const [id, props, field, before, after] of cases) {
    const ir = components.get(id)
    assert.ok(ir)
    const source = strictComponent(ir, components, def, colors)
    const js = ts.transpileModule(source, { fileName: ir.name + ".tsx",
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.React } }).outputText
    const exports = {}
    Function("require", "exports", "React", js)(name => {
      assert.equal(name, "react-strict-dom")
      return strict
    }, exports, React)
    const view = React.createElement(exports[ir.name], props)
    const rendered = Figma.renderToJSON(React.createElement(Figma.Page, { name: ir.name }, view),
      { name: ir.name, autoLayout: true })
    const fixture = JSON.parse(readFileSync(join(project, "components/__fixtures__", ir.name.toLowerCase() + ".figma.json"), "utf8"))
    const root = f => f.document.children[0].children[0]
    const differences = diff(root(fixture), root(rendered))
    result.push({ id, bounds: root(rendered).absoluteBoundingBox, differences })
    // An adapter improvement may close a gap. A new gap must be investigated.
    const names = id === "cmp_button"
      ? [[".name", "View", "Go"], [".children.0.name", "Go", "span"]]
      : [[".name", "View", "div"], [".children.0.name", "View", "div"], [".children.0.children.0.name", "99+", "span"]]
    const allowed = field ? [[field, before, after], ...names] : names
    assert.deepEqual(differences.filter(d => !allowed.some(([k, a, b]) =>
      d.field === k && d.baseline === a && d.candidate === b)), [])
  }
  console.log(JSON.stringify({ hostReact: React.version, comparison: "Figma JSON fixtures vs Strict DOM adapter", result }, null, 2))
  if (process.argv.includes("--strict") && result.some(c => c.differences.length)) process.exitCode = 1
}

function diff(a, b, field = "") {
  if (a === b) return []
  if (!a || !b || typeof a !== "object" || typeof b !== "object")
    return [{ field, baseline: a, candidate: b }]
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].sort().flatMap(k => diff(a[k], b[k], field + "." + k))
}
