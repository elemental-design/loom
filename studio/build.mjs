import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
  readdirSync,
} from "node:fs"
import { execFileSync } from "node:child_process"
import { basename, dirname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { createRequire } from "node:module"

const studio = dirname(fileURLToPath(import.meta.url))
const root = dirname(studio)
const buildDir = join(studio, "build")
mkdirSync(buildDir, { recursive: true })
const staging = mkdtempSync(join(buildDir, ".package-"))
process.on("exit", () => rmSync(staging, { recursive: true, force: true }))
const contents = join(staging, "Loom Studio.app/Contents")
const resources = join(contents, "Resources"),
  runtime = join(resources, "runtime")
const compiler = join(root, "packages/compiler"),
  primitives = join(root, "packages/primitives")
const requireFrom = (path) => createRequire(join(path, "package.json"))
const compilerRequire = requireFrom(compiler)
const esbuild = createRequire(compilerRequire.resolve("tsx/esm/api"))("esbuild")
const run = (cmd, args) => execFileSync(cmd, args, { cwd: root, stdio: "inherit" })
mkdirSync(join(contents, "MacOS"), { recursive: true })
mkdirSync(join(runtime, "node_modules"), { recursive: true })
run("cargo", ["build", "--release", "--locked", "--manifest-path", join(studio, "layout/Cargo.toml")])
run("xcrun", [
  "swiftc",
  "-O",
  "-swift-version",
  "5",
  "-target",
  process.arch === "arm64" ? "arm64-apple-macos14" : "x86_64-apple-macos14",
  "-module-cache-path",
  join(studio, "build/ModuleCache"),
  "-import-objc-header",
  join(studio, "layout/loom_layout.h"),
  ...readdirSync(join(studio, "macos"))
    .filter((f) => f.endsWith(".swift"))
    .map((f) => join(studio, "macos", f)),
  join(studio, "layout/target/release/libloom_layout.a"),
  "-o",
  join(contents, "MacOS/LoomStudio"),
])
cpSync(join(studio, "macos/Info.plist"), join(contents, "Info.plist"))
cpSync(join(studio, "starter"), join(resources, "starter"), {
  recursive: true,
  filter: (p) => !["node_modules", "generated", "dist", ".loom"].includes(basename(p)),
})
await esbuild.build({
  entryPoints: ["worker", "join"].map(name => join(compiler, "src/studio/" + name + ".ts")),
  outdir: runtime,
  outExtension: { ".js": ".mjs" },
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node22",
  external: ["ts-morph", "tsx/esm/api"],
})
cpSync(process.execPath, join(runtime, "node"))
const nodeLicense = resolve(dirname(process.execPath), "../LICENSE")
if (existsSync(nodeLicense)) cpSync(nodeLicense, join(runtime, "NODE-LICENSE"))

// Recreate the installed dependency graph with relative links inside the bundle.
// Projects keep resolving their own imports when the compiler loads their config.
const copied = new Map()
function dependency(name, from) {
  let dir = from
  while (!existsSync(join(dir, "node_modules", name, "package.json"))) {
    if (dirname(dir) === dir) throw new Error("Missing installed dependency " + name)
    dir = dirname(dir)
  }
  const src = realpathSync(join(dir, "node_modules", name))
  if (copied.has(src)) return copied.get(src)
  const pkg = JSON.parse(readFileSync(join(src, "package.json"), "utf8"))
  const dest = join(runtime, "packages", pkg.name.replaceAll("/", "+") + "-" + pkg.version)
  copied.set(src, dest)
  cpSync(src, dest, { recursive: true, filter: (p) => relative(src, p).split("/")[0] !== "node_modules" })
  for (const dep of Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies })) {
    if (dep.startsWith("@esbuild/") && dep !== "@esbuild/" + process.platform + "-" + process.arch) continue
    let child
    try {
      child = dependency(dep, src)
    } catch (e) {
      if (pkg.optionalDependencies?.[dep]) continue
      throw e
    }
    link(child, join(dest, "node_modules", dep))
  }
  return dest
}
function link(target, at) {
  mkdirSync(dirname(at), { recursive: true })
  if (!existsSync(at)) symlinkSync(relative(dirname(at), target), at)
}
for (const name of ["tsx", "ts-morph"]) link(dependency(name, compiler), join(runtime, "node_modules", name))

const req = requireFrom(primitives)
const { createElement } = req("react"),
  { renderToStaticMarkup } = req("react-dom/server"),
  { icons } = req("lucide-react")
const iconDir = join(resources, "icons")
mkdirSync(iconDir, { recursive: true })
for (const [name, icon] of Object.entries(icons)) {
  const kebab = name
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/([a-zA-Z])([0-9])/g, "$1-$2")
    .toLowerCase()
  writeFileSync(join(iconDir, kebab + ".svg"), renderToStaticMarkup(createElement(icon)))
}
cpSync(join(primitives, "node_modules/lucide-react/LICENSE"), join(iconDir, "LICENSE"))
const graph = join(studio, "graph")
run("cargo", ["build", "--release", "--locked", "--manifest-path", join(graph, "Cargo.toml"), "--bin", "loom-graph"])
const graphBinary = join(contents, "MacOS/loom-graph")
cpSync(join(graph, "target/release/loom-graph"), graphBinary)
run("codesign", ["--force", "--sign", "-", graphBinary])
run("codesign", ["--force", "--sign", "-", dirname(contents)])
const destination = join(buildDir, "Loom Studio.app"),
  previous = join(staging, "previous.app")
if (existsSync(destination)) {
  const plist = readFileSync(join(destination, "Contents/Info.plist"), "utf8")
  if (!plist.includes("<string>dev.loom.studio</string>"))
    throw new Error("Unexpected application at " + destination)
  renameSync(destination, previous)
}
try {
  renameSync(dirname(contents), destination)
} catch (error) {
  if (existsSync(previous)) renameSync(previous, destination)
  throw error
}
console.log(destination)
