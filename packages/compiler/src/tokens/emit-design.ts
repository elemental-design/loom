import type { TokensDef } from "./define.js"
import { buildPalette, checkContrast } from "./palette.js"
import { validateTokens } from "./validate.js"

function section(title: string, entries: Record<string, unknown>): string[] {
  const lines = [title + ":"]
  let previous: string[] = []
  for (const name of Object.keys(entries).sort()) {
    const path = name.split(".")
    if (path.length > 21) throw new Error("DESIGN.md group nesting exceeds 20 levels: " + name)
    for (let i = 0; i < path.length; i++) {
      const prefix = path.slice(0, i + 1).join(".")
      const leaf = i === path.length - 1
      if (!leaf && Object.hasOwn(entries, prefix))
        throw new Error("DESIGN.md needs distinct group and token paths: " + title + "." + prefix)
      if (!leaf && previous.slice(0, i + 1).join(".") === prefix) continue
      lines.push("  ".repeat(i + 1) + JSON.stringify(path[i]) + ":" +
        (leaf ? " " + JSON.stringify(entries[name]) : ""))
    }
    previous = path
  }
  return lines.length > 1 ? lines : []
}

export function emitDesign(name: string, def: TokensDef, primary?: string): string {
  const diagnostics = validateTokens(def)
  if (diagnostics.length) throw new Error(diagnostics.map(d => d.message).join("\n"))
  const palette = buildPalette(def)
  const contrast = checkContrast(def, palette.colors)
  if (contrast.length) throw new Error(contrast.map(d => d.message).join("\n"))
  const colors = { ...palette.colors }
  if (primary !== undefined) {
    if (!Object.hasOwn(colors, primary)) throw new Error("LOOM025 DESIGN.md:1:1 Unknown primary role " + primary)
    if (primary !== "primary") {
      if (Object.hasOwn(colors, "primary")) throw new Error("LOOM025 DESIGN.md:1:1 Primary would replace an existing role")
      colors.primary = "{colors." + primary + "}"
    }
  }
  const dimensions = (table: Record<string, number>) =>
    Object.fromEntries(Object.entries(table).map(([key, value]) => [key, value + "px"]))
  const typography = Object.fromEntries(Object.entries(def.typography).map(([key, t]) => [key, {
    fontSize: t.size + "px", lineHeight: t.line + "px", fontWeight: t.weight,
    ...("fontFamily" in t && typeof t.fontFamily === "string" && { fontFamily: t.fontFamily }),
    ...("letterSpacing" in t && typeof t.letterSpacing === "number" && { letterSpacing: t.letterSpacing + "px" }),
  }]))
  return ["---", "version: alpha", "name: " + JSON.stringify(name),
    ...section("colors", colors), ...section("typography", typography),
    ...section("spacing", dimensions(def.spacing)), ...section("rounded", dimensions(def.radius)), "---",
    "", "## Colors", "", ...Object.keys(def.colors).sort().map(key => "- **" + key + "** — " + def.colors[key]!.comment.replace(/[\r\n]+/g, " ")),
    "", ...def.contrast.map(([fg, bg, min]) => "- Use " + fg + " on " + bg + " at a minimum contrast of " + min + ":1."), ""].join("\n")
}
