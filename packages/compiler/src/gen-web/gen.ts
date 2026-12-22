import { readFileSync, readdirSync, realpathSync, statSync } from "node:fs"
import { relative, resolve } from "node:path"
import type { Diagnostic } from "../diagnostics.js"
import { loadConfig } from "../config.js"
import { loadProjectTokens } from "../tokens/project.js"
import type { IRComponent } from "../ir/types.js"
import type { TokensDef } from "../tokens/define.js"
import { emitComponent, fileName } from "./emit-component.js"
import { GenError, type GenTokens } from "./maps.js"
import { outputConflict, syncWebOutputs } from "./outputs.js"

export { GENERATED_MARK } from "./outputs.js"

export const tokensFromDef = (def: TokensDef): GenTokens => ({
  typography: new Set(Object.keys(def.typography ?? {})),
  ...(def.libraryFile && { library: true }),
  spacing: def.spacing,
  radius: new Set(Object.keys(def.radius)),
})

export interface GenResult {
  /** file name → contents */
  files: Map<string, string>
  diagnostics: Diagnostic[]
}

export function generateWeb(irs: IRComponent[], tokens: GenTokens, cnImport: string): GenResult {
  const files = new Map<string, string>()
  const diagnostics: Diagnostic[] = []
  const ordered = [...irs].sort((a, b) => (a.name === b.name ? 0 : a.name < b.name ? -1 : 1))
  const names = new Map<string, string>()
  for (const ir of ordered) {
    if (!ir.name || /[\\/:\0\r\n]/.test(ir.name)) {
      diagnostics.push(outputConflict(ir.source, "Invalid web component name. Use a component name without a path."))
      continue
    }
    const file = fileName(ir).normalize("NFC")
    const previous = names.get(file)
    if (previous !== undefined) {
      diagnostics.push(outputConflict(ir.source, `${previous} also generates ${file}. Rename one of the components.`))
    } else names.set(file, ir.source)
  }
  if (diagnostics.length) return { files, diagnostics }

  for (const ir of ordered) {
    try {
      files.set(fileName(ir), emitComponent(ir, tokens, cnImport))
    } catch (e) {
      const code = (e as { code?: unknown }).code
      if (!(e instanceof GenError) && typeof code !== "string") throw e
      diagnostics.push({
        code: typeof code === "string" ? code : "LOOM301",
        severity: "error",
        file: ir.source,
        line: 1,
        col: 1,
        message: `${ir.name}: ${(e as Error).message.replace(/^LOOM\d+ /, "")}`,
      })
    }
  }
  return { files, diagnostics }
}

export async function runGenWeb(cwd: string, opts: { check?: boolean } = {}): Promise<Diagnostic[]> {
  cwd = realpathSync(cwd)
  const config = await loadConfig(cwd)
  const irDir = resolve(cwd, config.out.ir)
  const inputs = statSync(irDir, { throwIfNoEntry: false })?.isDirectory()
    ? readdirSync(irDir).filter((f) => f.endsWith(".ir.json")).sort()
    : []
  if (!inputs.length) return [outputConflict(relative(cwd, irDir) || ".", "No component IR found. Run loom extract first.")]
  const irs: IRComponent[] = []
  for (const file of inputs) {
    const path = resolve(irDir, file)
    let ir: IRComponent
    try {
      ir = JSON.parse(readFileSync(path, "utf8")) as IRComponent
    } catch {
      return [outputConflict(relative(cwd, path), "Cannot read component IR. Run loom extract first.")]
    }
    if (ir?.irVersion !== 1 || typeof ir.name !== "string" || typeof ir.source !== "string" || !ir.root || !Array.isArray(ir.params)) {
      return [outputConflict(relative(cwd, path), "Expected a complete v1 component. Run loom extract first.")]
    }
    irs.push(ir)
  }
  const tokens = tokensFromDef((await loadProjectTokens(cwd, config)).def)
  const { files, diagnostics } = generateWeb(irs, tokens, config.web.cnImport)
  if (diagnostics.length > 0) return diagnostics

  const outDir = resolve(cwd, config.out.web, config.web.componentDir)
  return syncWebOutputs(cwd, outDir, files, opts.check)
}

