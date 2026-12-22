// Run from any directory with node studio/check-token-batch.mjs.
import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { pathToFileURL } from "node:url"

const require = createRequire(new URL("../packages/compiler/package.json", import.meta.url))
const { tsImport } = await import(pathToFileURL(require.resolve("tsx/esm/api")))
const { changeToken } = await tsImport("../packages/compiler/src/studio/token-editor.ts", import.meta.url)
for (const count of [50, 250, 500]) {
  const updates = Array.from({ length: count }, (_, index) => ({
    name: "group.role" + index, value: { tone: 42, from: "blue", comment: "Text" },
  }))
  const roles = updates.map(({ name }) =>
    JSON.stringify(name) + ': { tone: 50, from: "blue", /* usage */ comment: "Text" }')
  const source = 'export default {seeds:{blue:"#123456"}, colors:{' + roles.join(",") +
    "},radius:{},typography:{},spacing:{},contrast:[]}"
  const expected = source.replaceAll("tone: 50", "tone: 42")
  const times = []
  for (let run = 0; run < 3; run++) {
    const start = performance.now()
    const { after } = changeToken("loom.tokens.ts", source, { action: "batch", group: "colors", updates })
    times.push(performance.now() - start)
    assert.equal(after, expected)
  }
  console.log(count + " roles: " + times.sort((a, b) => a - b)[1].toFixed(1) + " ms median source edit")
}
