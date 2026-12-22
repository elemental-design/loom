import { createRequire } from "node:module"
import { execFileSync } from "node:child_process"
import { readFileSync, mkdirSync, writeFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, "../../..")
const compiler = createRequire(resolve(root, "packages/compiler/package.json"))
const { build } = createRequire(compiler.resolve("tsx/esm/api"))("esbuild")
const primitives = resolve(root, "packages/primitives")
execFileSync(process.execPath, [resolve(root, "packages/compiler/bin/loom.mjs"), "tokens", "build"], { cwd: here })
const result = await build({
  absWorkingDir: here, entryPoints: ["preview.tsx"], write: false, bundle: true, minify: true, jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
  alias: { "@loom/primitives": resolve(primitives, "src/index.ts") },
  nodePaths: [resolve(primitives, "node_modules")],
})
let script = result.outputFiles[0].text
for (const name of ["ridge", "dunes"]) {
  const path = "/photos/" + name + ".jpg"
  script = script.replaceAll(path, "data:image/jpeg;base64," + readFileSync(resolve(here, "public" + path)).toString("base64"))
}
const css = [resolve(here, "generated/tokens.css"), resolve(primitives,"src/primitives.css")].map(path => readFileSync(path,"utf8")).join("\n")
mkdirSync(resolve(here,"dist"), { recursive: true })
writeFileSync(resolve(here,"dist/workbench.html"), `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Field Office · Loom Studio workbench</title><style>${css}
*{box-sizing:border-box}body{margin:0;background:var(--loom-color-canvas);font-family:-apple-system,BlinkMacSystemFont,"Inter",sans-serif}button{font-family:inherit;cursor:pointer}#root{min-width:800px;max-width:1600px;margin:auto}img{display:block}</style><main id="root"></main><script>${script.replaceAll("</script", "<\\/script")}</script></html>`)
