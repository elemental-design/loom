import type { Command } from "commander"
import { existsSync, readFileSync } from "node:fs"
import { basename, resolve } from "node:path"
import { loadConfig } from "../config.js"
import { StudioSession } from "../studio/session.js"
import { withColorTheme, type TokensDef } from "./define.js"
import { emitDesign } from "./emit-design.js"
import { emitColorTokens } from "./emit-json.js"
import { asStudio, exchange, fromLegacy } from "./exchange.js"
import { figmaLibrary, figmaPlan } from "./figma.js"
import { openLibrary, type Format } from "./library.js"
import { invalid, json, parseDocument } from "./paths.js"
import { experiments, libraryOptions, loadProjectTokens, verifyDef } from "./project.js"
import { compareLibraries } from "./report.js"
import type { Context } from "./sets.js"
import type { LibraryEdit } from "./mutations.js"

interface Flags {
  theme?: string
  primary?: string
  context?: Context
  check?: string
  all?: boolean
  resolved?: boolean
}

export function contextOption(command: Command) {
  return command.option("--context <axis=value>", "select a theme axis (repeatable)", (arg, prev: Context = {}) => {
    const index = arg.indexOf("=")
    if (index < 1 || index === arg.length - 1) invalid("Expected --context axis=value")
    const key = arg.slice(0, index)
    if (Object.hasOwn(prev, key)) invalid("Repeated context axis " + key)
    return { ...prev, [key]: arg.slice(index + 1) }
  })
}

function write(output: string, check?: string) {
  if (!check) { process.stdout.write(output); return }
  if (!existsSync(check) || readFileSync(check, "utf8") !== output)
    invalid("Generated snapshot is missing or out of date", check, "LOOM025")
}

export function themed(def: TokensDef, theme?: string) {
  if (!theme) return def
  if (!Object.hasOwn(def.themes ?? {}, theme)) invalid("Unknown theme: " + theme)
  return withColorTheme(def, theme)
}

// Read-only commands use the same session and usage analysis as Studio while
// deferring all target generation, including for the apply operation.
export async function readSession(input?: Context) {
  const session = new StudioSession(process.cwd(), true)
  await session.refresh()
  if (input) await session.chooseContext(input)
  return session
}

export function tokenCommands(tokens: Command) {
  const output = (name: string, purpose: string) => contextOption(tokens.command(name).description(purpose))
    .option("--check <file>", "fail on snapshot drift without writing")
  const themedOutput = (name: string, purpose: string) => output(name, purpose)
    .option("--theme <name>", "select a TypeScript color theme")
  const project = async (options: Flags, gated = false) => {
    const root = process.cwd()
    const config = await loadConfig(root)
    if (gated) libraryOptions(config)
    const { def, active } = await loadProjectTokens(root, config, options.context)
    return { def: themed(def, options.theme), name: basename(root), config, active }
  }

  themedOutput("export-design", "write a DESIGN.md snapshot to stdout")
    .option("--primary <role>", "set an explicit primary color alias")
    .action(async (options: Flags) => {
      const { name, config, def, active } = await project(options)
      if ((options.primary || options.check || options.theme) && !experiments(config).designReview && !active)
        invalid("Enable experiments.designReview for design review options")
      write(emitDesign(name, def, options.primary ?? active?.lib.options.primary), options.check)
    })

  themedOutput("export-colors", "write nested DTCG color tokens to stdout")
    .action(async (options: Flags) => {
      const { def } = await project(options)
      write(emitColorTokens(def, verifyDef(def)), options.check)
    })

  themedOutput("export-dtcg", "export all token types and aliases in the selected context")
    .option("--resolved", "replace references with effective values")
    .action(async (options: Flags) => {
      const { def, active } = await project(options, true)
      write(json(exchange(active?.graph ?? fromLegacy(def), options.resolved)), options.check)
    })

  output("export-studio", "export a Tokens Studio bundle with DTCG values")
    .option("--all", "export the original Tokens Studio bundle or every resolver combination")
    .action(async (options: Flags) => {
      const { def, active } = await project(options, true)
      if (active) write(json(asStudio(active.lib, active.graph, !!options.all)), options.check)
      else {
        const names = [undefined, ...(options.all ? Object.keys(def.themes ?? {}).sort() : [])]
        const sets = names.map(name => ({ label: name ?? "Default", set: name ? "themes/" + name : "base",
          tokens: exchange(fromLegacy(themed(def, name))) }))
        write(json({ ...Object.fromEntries(sets.map(s => [s.set, s.tokens])),
          $metadata: { tokenSetOrder: sets.map(s => s.set) },
          $themes: sets.map(({ label, set }) => ({ id: set, name: label, group: "Appearance", selectedTokenSets: { [set]: "enabled" } })) }), options.check)
      }
    })

  output("export-figma", "export a Figma variable plan and style inventory")
    .option("--all", "include all modes")
    .action(async (options: Flags) => {
      const { def, name, active } = await project(options, true)
      if (active) write(json(figmaLibrary(name, active.lib, options.all ? active.lib.combinations() : [active.graph.context])), options.check)
      else {
        const themes = [undefined, ...(options.all ? Object.keys(def.themes ?? {}).sort() : [])]
        write(json(figmaPlan(name, themes.map(theme => ({
          name: theme ?? "Default", context: { appearance: theme ?? "Default" }, graph: fromLegacy(themed(def, theme)),
        })))), options.check)
      }
    })

  // Explicit data-only entry point. It never imports a config or TSX source.
  contextOption(tokens.command("validate <file>").description("check a standalone JSON library without running project code"))
    .option("--format <name>", "dtcg, resolver, tokens-studio or tokens-studio-set")
    .option("--all", "validate all combinations")
    .action((file: string, options: Flags & { format?: Format }) => {
      const lib = openLibrary(process.cwd(), file, { format: options.format })
      const contexts = options.all ? lib.combinations() : [lib.context(options.context)]
      write(json({ entry: lib.file, format: lib.format, digest: lib.digest, checked: contexts.length,
        results: contexts.map(context => ({ context, count: lib.resolve(context).tokens.size })) }))
    })

  contextOption(tokens.command("check").description("check aliases, app bindings, component uses and contrast"))
    .option("--all", "validate every theme combination")
    .action(async (options: Flags) => {
      const session = await readSession(options.context)
      write(json(session.checkLibrary(!!options.all)))
    })

  contextOption(tokens.command("inspect [path]").description("explain a token or group, its references and component impact"))
    .action(async (path: string | undefined, options: Flags) => {
      const session = await readSession(options.context)
      write(json(session.libraryReport(path)))
    })

  contextOption(tokens.command("diff <baseline>").description("compare an earlier local JSON library to the current one"))
    .option("--all", "compare every combination, including removed contexts")
    .option("--format <name>", "baseline format for ambiguous JSON, such as a single Tokens Studio set")
    .option("--fail-breaking", "fail on removed contexts, removed public tokens and type changes")
    .action(async (baseline: string, options: Flags & { failBreaking?: boolean; format?: Format }) => {
      const session = await readSession(options.context)
      const active = session.active ?? invalid("Select a JSON token library")
      const before = openLibrary(session.root, baseline, { format: options.format })
      const report = compareLibraries(before, active.lib, options.all ? undefined : active.graph.context)
      write(json(report))
      if (options.failBreaking && report.breaking) process.exitCode = 1
    })

  contextOption(tokens.command("edit <patch>").description("review JSON edits and optionally apply a matching review"))
    .option("--apply <review-id>", "apply only this exact, validated proposal")
    .action(async (file: string, options: Flags & { apply?: string }) => {
      const session = await readSession(options.context)
      const patch = parseDocument(readFileSync(resolve(file), "utf8"), file)
      const review = await session.editLibrary(session.revision, patch.edits as LibraryEdit[], options.apply)
      write(json({ ...review, applied: options.apply !== undefined }))
    })
}
