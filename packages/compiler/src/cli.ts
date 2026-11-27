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

program
  .command("tokens build")
  .description("build tokens from loom.tokens.ts")
  .action(async () => {
    const diagnostics = await buildTokens(process.cwd())
    for (const d of diagnostics) console.error(formatDiagnostic(d))
    if (diagnostics.some((d) => d.severity === "error")) process.exit(1)
  })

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

program.parseAsync(process.argv)
