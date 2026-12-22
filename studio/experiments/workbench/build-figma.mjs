import { createRequire } from "node:module"
import { readFileSync, writeFileSync, mkdirSync } from "node:fs"
import { resolve, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import { execFileSync } from "node:child_process"

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, "../../..")
const primitives = resolve(root, "packages/primitives")
const host = createRequire(resolve(primitives, "package.json"))
const compiler = createRequire(resolve(root, "packages/compiler/package.json"))
const { build } = createRequire(compiler.resolve("tsx/esm/api"))("esbuild")
execFileSync(process.execPath, [resolve(root, "packages/compiler/bin/loom.mjs"), "tokens", "build"], { cwd: here })
const result = await build({
  absWorkingDir: here, entryPoints: ["figma.tsx"], bundle: true, write: false, jsx: "automatic", platform: "node", format: "cjs",
  alias: { "@loom/primitives/native": resolve(primitives, "src/native/index.ts"), "@loom/primitives": resolve(primitives, "src/native/figma.ts") },
  plugins: [{ name: "figma-host", setup(build) {
    build.onResolve({ filter: /^(react(?:\/jsx-runtime)?|react-figmaapp)$/ }, args => ({ path: host.resolve(args.path), external: true }))
  }}],
})
const out = resolve(here, "dist")
mkdirSync(out, { recursive: true })
let code = result.outputFiles[0].text
for (const name of ["ridge", "dunes"]) {
  const path = "/photos/" + name + ".jpg"
  code = code.replaceAll(path, "data:image/jpeg;base64," + readFileSync(resolve(here, "public" + path)).toString("base64"))
}
writeFileSync(resolve(out, "snapshot.cjs"), code)
const snapshot = host(resolve(out, "snapshot.cjs")).default()
const boards = snapshot.file.document.children[0].children
if (boards.length !== 4 || boards.some(board => board.type !== "FRAME" || !board.children.length)) throw new Error("Expected four populated Figma boards")
writeFileSync(resolve(out, "workbench.live.json"), JSON.stringify(snapshot))
console.log("Figma boards:", boards.map(board => board.name).join(", "))
