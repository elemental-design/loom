import { mkdirSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import type { Diagnostic } from "../diagnostics.js"
import { loadConfig } from "../config.js"
import { loadProjectTokens, forTargets } from "./project.js"
import { validateTokens } from "./validate.js"
import { buildPalette, checkContrast } from "./palette.js"
import { emitJson } from "./emit-json.js"
import { emitCss } from "./emit-css.js"
import { emitTheme } from "./emit-theme.js"
import { emitTs } from "./emit-ts.js"

export async function buildTokens(cwd: string): Promise<Diagnostic[]> {
  const config = await loadConfig(cwd)
  const { def: base, digest, active } = await loadProjectTokens(cwd, config)
  const def = active ? forTargets(active) : base
  const hash = digest.slice(0, 12)

  const diagnostics = validateTokens(def)
  if (diagnostics.some((d) => d.severity === "error")) return diagnostics

  const palette = buildPalette(def)
  diagnostics.push(...checkContrast(def, palette.colors))
  if (diagnostics.some((d) => d.severity === "error")) return diagnostics

  const dir = resolve(cwd, config.out.generated)
  mkdirSync(dir, { recursive: true })
  writeFileSync(resolve(dir, "palette.json"), emitJson(def, palette))
  writeFileSync(resolve(dir, "tokens.css"), emitCss(def, palette, hash))
  writeFileSync(resolve(dir, "tokens.ts"), emitTs(def, palette, hash))
  writeFileSync(resolve(dir, "theme.ts"), emitTheme(def, palette, hash))
  return diagnostics
}
