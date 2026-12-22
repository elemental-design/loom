// Optional cross-check against an independently installed release of
// @tokens-studio/sd-transforms. No external package is needed by Studio.
import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const studio = dirname(fileURLToPath(import.meta.url))
const oracle = createRequire(join(resolve(process.argv[2] ?? "."), "package.json"))
const { transformColorModifiers } = await import(pathToFileURL(oracle.resolve("@tokens-studio/sd-transforms")))
const { tsImport } = createRequire(join(studio, "../packages/compiler/package.json"))("tsx/esm/api")
const load = name => tsImport(new URL("../packages/compiler/src/tokens/" + name + ".ts", import.meta.url).href, import.meta.url)
const { resolveTokens } = await load("references")
const { asHex } = await load("values")
const extended = process.argv.includes("--extended")
let state = 0xffc0ac
function sample() {
  state = (state * 1664525 + 1013904223) >>> 0
  return "#" + (state & 0xFFFFFF).toString(16).padStart(6, "0")
}
const colors = extended ? Array.from({ length: 78 }, sample) :
  ["#005457", "#336699", "#0066ff", "#9d37ad", "#551100", "#36f194", "#fc3600", "#f67c0980", "#fefefe", "#fff", "#000"]
function rgba(hex) {
  const full = hex.length <= 5 ? hex.slice(1).replace(/./g, "$&$&") : hex.slice(1)
  assert.match(full, /^[\da-f]{6}([\da-f]{2})?$/i)
  return (full.length === 6 ? full + "ff" : full).match(/../g).map(s => parseInt(s, 16))
}

let checked = 0, rounded = 0, undefinedHue = 0
for (const space of ["srgb", "hsl", "p3", "lch"]) for (const type of ["lighten", "darken", "alpha", "mix"]) {
  for (const value of ["0", "0.12", "0.33", "0.5", "0.75", "1"]) for (const base of colors) {
    const targets = type !== "mix" ? [undefined] : extended ? [sample(), sample(), sample()] :
      ["#ffd48a", "#7755ccaa", "#ffffff", "#000000"]
    for (const color of targets) {
      const modify = { space, type, value, format: "hex", ...(color && { color }) }
      const entry = { $type: "color", $value: base, $extensions: { "studio.tokens": { modify } } }
      const expected = transformColorModifiers(entry)
      const graph = resolveTokens([{ data: { test: entry }, studio: true, file: "test.json", set: "test" }])
      const actual = asHex(graph.tokens.get("test").value)
      // In sd-transforms 2.0.3 two achromatic inputs in HSL can yield
      // "#NaNNaNNaN". With zero saturation the hue is immaterial.
      if (expected === "#NaNNaNNaN" && type === "mix" && space === "hsl") {
        const [from, to] = [base, color].map(rgba)
        for (const channels of [from, to]) assert.equal(new Set(channels.slice(0, 3)).size, 1)
        const light = Math.round(from[0] + (to[0] - from[0]) * Number(value))
        const channels = rgba(actual)
        assert.ok(channels.slice(0, 3).every(n => Math.abs(n - light) <= 1))
        assert.equal(channels[3], 255)
        undefinedHue++
        continue
      }
      const other = rgba(expected)
      const delta = Math.max(...rgba(actual).map((v, i) => Math.abs(v - other[i])))
      // The reference stringifies intermediate mixes to five significant digits.
      assert.ok(delta <= 1, JSON.stringify({ base, modify, expected, actual }))
      if (delta) rounded++
      checked++
    }
  }
}
console.log("Compared " + checked + " values, " + (checked - rounded) + " exact, " + rounded + " within one 8-bit channel step")
console.log(undefinedHue + " neutral HSL mixes checked with an independent lightness interpolation")
