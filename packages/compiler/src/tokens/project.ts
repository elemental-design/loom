import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { loadTsModule, type LoomConfig } from "../config.js"
import { formatDiagnostic } from "../diagnostics.js"
import type { RuntimeTheme, TokensDef } from "./define.js"
import { openLibrary, type LibraryOptions, type Library, type Selection } from "./library.js"
import { asObject, compare, hash, invalid, json, record, splitPath, type ObjectMap } from "./paths.js"
import { asHex, finite, pixels, weight } from "./values.js"
import { validateTokens } from "./validate.js"
import { buildPalette, checkContrast } from "./palette.js"
import type { Context } from "./sets.js"

export function experiments(config: LoomConfig) {
  const enabled = config.experiments?.tokenStudio
  return {
    tokenStudio: process.env.LOOM_TOKEN_STUDIO === "1" || !!enabled,
    designReview: process.env.LOOM_DESIGN_REVIEW === "1" || !!config.experiments?.designReview,
  }
}

export function libraryOptions(config: LoomConfig): LibraryOptions {
  if (!experiments(config).tokenStudio) invalid("Enable experiments.tokenStudio to use JSON token libraries", config.tokens)
  const opts = config.experiments?.tokenStudio
  return opts && typeof opts === "object" ? opts : {}
}

export function projectLibrary(root: string, config: LoomConfig, drafts?: ReadonlyMap<string, string>) {
  const options = libraryOptions(config)
  if (!config.tokens.endsWith(".json")) invalid("This command needs a JSON token library in config.tokens", config.tokens)
  return openLibrary(root, config.tokens, options, drafts)
}

export interface Projection {
  def: TokensDef
  bindings: Map<string, string>
  notes: { path: string; message: string }[]
}

const groups = ["colors", "typography", "spacing", "radius"] as const
const expected = { colors: "color", spacing: "dimension", radius: "dimension", typography: "typography" }

export function project(lib: Library, graph: Selection): Projection {
  const { rootFontSize } = lib.options
  const contrast = lib.options.contrast ?? legacyContrast(graph.tree) ?? []
  const def: TokensDef = { libraryFile: lib.file, seeds: {}, colors: {}, contrast, spacing: {}, radius: {}, typography: {} }
  const bindings = new Map<string, string>()
  const notes: Projection["notes"] = []
  const prefixes = groups.flatMap(group => {
    const prefix = lib.options.bindings?.[group]
    const choices = prefix !== undefined ? [prefix] : group === "colors" ? ["color", "colors"] : [group]
    return choices.map(p => ({ group, prefix: splitPath(p).join(".") + "." }))
  })
  for (const [path, token] of [...graph.tokens].sort(([a],[b]) => compare(a,b))) {
    if (token.layer.sourceOnly) continue
    const matches = prefixes.filter(p => path.startsWith(p.prefix))
    if (matches.length > 1) invalid("Ambiguous app bindings", path)
    if (!matches.length) {
      notes.push({ path, message: "Library only. No app binding." })
      continue
    }
    const { group, prefix } = matches[0]!
    const name = path.slice(prefix.length).replace(/\.\$root$/, "")
    if (name === "$root" || name in Object.prototype || name === "transparent" && group === "colors")
      invalid("Reserved or unnamed app key " + name, path)
    if (token.type !== expected[group]) invalid("Expected " + expected[group] + " in " + group + ", got " + token.type, path)
    if (Object.hasOwn(def[group], name)) invalid("Multiple tokens map to " + group + "." + name, path)
    bindings.set(path, group + "." + name)
    const v = token.value
    if (group === "colors") {
      const hex = asHex(v)
      if (!hex) invalid("App colors require in-gamut sRGB. Use a library-only group for other spaces.", path)
      def.colors[name] = { hex, comment: token.description ?? "" }
      if (!token.description?.trim()) notes.push({ path, message: "Missing role description" })
    } else if (group === "typography") {
      const style = asObject(v, path)
      const size = pixels(style.fontSize, rootFontSize, path)
      const tracking = pixels(style.letterSpacing, rootFontSize, path)
      if (!finite(style.lineHeight) || style.lineHeight <= 0 || size <= 0) invalid("Expected positive font size and line height", path)
      if (Array.isArray(style.fontFamily) && style.fontFamily.length > 1)
        notes.push({ path, message: "Loom projects the first font family in this fallback list." })
      const family = String(Array.isArray(style.fontFamily) ? style.fontFamily[0] : style.fontFamily)
      if (family !== "system-ui" || tracking !== 0)
        notes.push({ path, message: "Check custom fonts and tracking on each native target." })
      def.typography[name] = { size, line: size * style.lineHeight, weight: weight(style.fontWeight),
        fontFamily: family, letterSpacing: tracking }
    } else {
      const px = pixels(v, rootFontSize, path)
      if (px < 0) invalid("App scales require non-negative values", path)
      if (group === "spacing" && /^\d+$/.test(name) && (!Number.isSafeInteger(Number(name)) || String(Number(name)) !== name))
        invalid("Use a canonical numeric scale key", path)
      def[group][name] = px
    }
  }
  return { def, bindings, notes }
}

export function verifyDef(def: TokensDef) {
  const validation = validateTokens(def)
  if (validation.length) throw new Error(validation.map(formatDiagnostic).join("\n"))
  const palette = buildPalette(def)
  const errors = checkContrast(def, palette.colors)
  if (errors.length) throw new Error(errors.map(formatDiagnostic).join("\n"))
  return palette
}

export function selectLibrary(lib: Library, input?: Context) {
  const graph = lib.resolve(input)
  const projection = project(lib, graph)
  const digest = hash(json([lib.digest, graph.context, lib.options]))
  return { ...projection, digest, graph, lib }
}
export type ActiveLibrary = ReturnType<typeof selectLibrary>

export function contextId(c: Context) {
  return Object.keys(c).sort(compare).map(k =>
    encodeURIComponent(k) + "=" + encodeURIComponent(c[k]!)).join(",") || "default"
}

// Check the same cross-context invariants in both generation and change
// review. Only keep fingerprints, even for large theme matrices.
export function runtimeChecks(lib: Library) {
  const { runtimeThemes, appearance } = lib.options
  let vocabulary: string | undefined
  const pairs = new Map<string, { keys: string; metrics: string }>()
  if (appearance) {
    const { axis, light, dark } = appearance
    if (!lib.axes.some(a => a.name === axis && a.options.includes(light) && a.options.includes(dark)) || light === dark)
      invalid("Select two distinct contexts for the appearance axis", lib.file)
  }
  return (context: Context, def: TokensDef) => {
    if (!runtimeThemes && !appearance) return
    const keys = hash(JSON.stringify(groups.map(group => Object.keys(def[group]).sort(compare))))
    if (runtimeThemes) {
      vocabulary ??= keys
      if (keys !== vocabulary) invalid("Runtime contexts need matching app keys", contextId(context))
    }
    if (!appearance) return
    const { axis, light, dark } = appearance
    if (context[axis] !== light && context[axis] !== dark) return
    const pair = contextId({ ...context, [axis]: light })
    const metrics = hash(json([def.spacing, def.radius, def.typography]))
    const other = pairs.get(pair)
    if (other && (other.keys !== keys || other.metrics !== metrics))
      invalid("Native appearance can only vary color. Check matching keys and metrics.", contextId(context))
    pairs.set(pair, { keys, metrics })
  }
}

// Materialize contexts only for target generation. Ordinary inspection and
// design review can operate on one selected graph at a time.
export function forTargets(active: ActiveLibrary): TokensDef {
  const { graph, lib, def } = active
  const { runtimeThemes, appearance } = lib.options
  if (!runtimeThemes && !appearance) return def
  const result = { ...def }
  const check = runtimeChecks(lib)
  const variants: Record<string, RuntimeTheme> = Object.create(null)
  const variant = (context: Context) => {
    const id = contextId(context)
    if (variants[id]) return variants[id]
    const effective = id === contextId(graph.context) ? def : selectLibrary(lib, context).def
    check(context, effective)
    const { spacing, radius, typography } = effective
    const colors = verifyDef(effective).colors
    return variants[id] = { context, colors, spacing, radius, typography }
  }
  if (runtimeThemes) {
    for (const context of lib.combinations()) variant(context)
    result.variants = variants
  }
  if (appearance) {
    const { axis, light, dark } = appearance
    if (graph.context[axis] === light) {
      variant(graph.context)
      result.darkAppearance = variant({ ...graph.context, [axis]: dark })!.colors
    }
  }
  return result
}

export async function loadProjectTokens(root: string, config: LoomConfig, context?: Context) {
  if (config.tokens.endsWith(".json")) {
    const active = selectLibrary(projectLibrary(root, config), context)
    verifyDef(active.def)
    return { def: active.def, digest: active.digest, active }
  }
  if (context && Object.keys(context).length) invalid("Use --theme for a TypeScript token project", config.tokens)
  const path = resolve(root, config.tokens)
  return { def: await loadTsModule<TokensDef>(path), digest: hash(readFileSync(path, "utf8")), active: undefined }
}

function legacyContrast(data: ObjectMap) {
  const extension = record(data.$extensions) ? data.$extensions["dev.loom.tokens"] : undefined
  if (!record(extension) || extension.contrast === undefined) return undefined
  if (!Array.isArray(extension.contrast) || extension.contrast.some(pair => !Array.isArray(pair) ||
      pair.length !== 3 || typeof pair[0] !== "string" || typeof pair[1] !== "string" || typeof pair[2] !== "number"))
    invalid("Invalid dev.loom.tokens contrast extension")
  return extension.contrast as TokensDef["contrast"]
}
