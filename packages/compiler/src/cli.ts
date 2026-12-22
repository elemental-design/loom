import { readFileSync } from "node:fs"
import { join } from "node:path"
import { reviewContext, verifyReview, type ReviewOptions } from "./studio/review.js"
import { json } from "./tokens/paths.js"
import { contextOption, readSession, tokenCommands } from "./tokens/commands.js"
import { loadConfig } from "./config.js"
import { writeJson } from "./ir/write.js"
import { readComponents } from "./studio/model.js"
import { loadFlow } from "./studio/flow.js"
import { libraryCatalog, checkCatalogs } from "./studio/catalog.js"
import { Command } from "commander"
import { buildTokens } from "./tokens/build.js"
import { formatDiagnostic } from "./diagnostics.js"
import { runExtract } from "./extract/extract.js"
import { runLint } from "./lint/lint.js"
import { runGenWeb } from "./gen-web/gen.js"
import { runGenSwiftUI } from "./gen-swiftui/gen.js"

const program = new Command()

program
  .name("loom")
  .description("Loom compiler: tokens, extraction, lint, codegen")
  .version("0.0.0")

const tokens = program.command("tokens").description("build and export design tokens")
tokens
  .command("build")
  .description("build the project's tokens")
  .action(async () => {
    const diagnostics = await buildTokens(process.cwd())
    for (const d of diagnostics) console.error(formatDiagnostic(d))
    if (diagnostics.some((d) => d.severity === "error")) process.exit(1)
  })

tokenCommands(tokens)

const review = program.command("review").description("review an agent candidate against independent intent")
for (const name of ["context", "verify"]) {
  const cmd = contextOption(review.command(name))
    .option("--brief <file>", "project-relative JSON acceptance brief")
    .option("--flow <file>", "project-relative candidate flow")
    .option("--primary <role>", "explicit color alias for the design guide")
    .option("--all", "review all token library contexts")
  if (name === "verify") cmd.option("--expect <digest>", "reject a changed review baseline")
    .option("--strict", "fail on unmeasured and failing contrast pairs")
  cmd.action(async (options: ReviewOptions & { context?: Record<string, string>; strict?: boolean }) => {
    const session = await readSession(options.context)
    if (name === "context") process.stdout.write(json(reviewContext(session, options)))
    else {
      const result = verifyReview(session, options)
      process.stdout.write(json(result))
      if (options.strict && result.status !== "passed") process.exitCode = 1
    }
  })
}

program
  .command("extract")
  .description("extract components to IR")
  .action(async () => {
    const diagnostics = await runExtract(process.cwd())
    for (const d of diagnostics) console.error(formatDiagnostic(d))
    if (diagnostics.some((d) => d.severity === "error")) process.exit(1)
  })

program
  .command("lint")
  .description("run lint rules")
  .action(async () => {
    const diagnostics = await runLint(process.cwd())
    for (const d of diagnostics) console.error(formatDiagnostic(d))
    if (diagnostics.some((d) => d.severity === "error")) process.exit(1)
  })

const gen = program
  .command("gen")
  .description("codegen")

gen
  .command("web")
  .option("--check", "compare to disk, write nothing, fail on drift")
  .description("generate standalone web components from IR")
  .action(async (opts: { check?: boolean }) => {
    const diagnostics = await runGenWeb(process.cwd(), opts)
    for (const d of diagnostics) console.error(formatDiagnostic(d))
    if (diagnostics.some((d) => d.severity === "error")) process.exit(1)
  })

gen
  .command("swiftui")
  .option("--check", "compare to disk, write nothing, fail on drift")
  .description("generate native SwiftUI components and token assets from IR")
  .action(async (opts: { check?: boolean }) => {
    const diagnostics = await runGenSwiftUI(process.cwd(), opts)
    for (const d of diagnostics) console.error(formatDiagnostic(d))
    if (diagnostics.some(d => d.severity === "error")) process.exit(1)
  })

async function library() {
  const root = process.cwd()
  const config = await loadConfig(root)
  return readComponents(root, config.components)
}

program.command("library").command("catalog")
  .description("emit a versioned component catalog for this package")
  .action(async () => {
    const pkg = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8"))
    process.stdout.write(writeJson(libraryCatalog(pkg, await library())))
  })

program.command("flow").command("bundle")
  .description("validate a screen flow and emit its fixture-resolved JSON")
  .option("--catalog <paths...>", "check the flow against the catalog files shipped by a client")
  .action(async (opts: { catalog?: string[] }) => {
    const components = await library()
    const bundle = loadFlow(process.cwd(), components).bundle()
    if (opts.catalog) checkCatalogs(bundle, components,
      opts.catalog.map(path => JSON.parse(readFileSync(path, "utf8"))))
    process.stdout.write(writeJson(bundle))
  })

program.parseAsync(process.argv).catch(error => {
  console.error((error as Error).message)
  process.exitCode = 1
})
