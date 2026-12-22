import type { TokensDef } from "./define.js"
import { isDeepStrictEqual } from "node:util"
import { header } from "./emit-css.js"
import { withColorTheme } from "./define.js"
import { buildPalette, type Palette } from "./palette.js"

export function nativeTheme(def: TokensDef, palette: Palette) {
  return {
    color: { ...palette.colors, transparent: "transparent" },
    space: def.spacing,
    radius: def.radius,
    typography: Object.fromEntries(Object.entries(def.typography).map(([name, style]) => [
      name,
      {
        fontSize: style.size,
        lineHeight: style.line,
        fontWeight: String(style.weight),
        ...("fontFamily" in style && typeof style.fontFamily === "string" && { fontFamily: style.fontFamily }),
        ...("letterSpacing" in style && typeof style.letterSpacing === "number" && { letterSpacing: style.letterSpacing }),
      },
    ])),
  }
}

export function emitTheme(def: TokensDef, palette: Palette, hash: string): string {
  const base = nativeTheme(def, palette)
  const variants = Object.keys(def.variants ?? {}).sort()
  return [
    `// ${header(hash, def)}`,
    'import type { Theme } from "@loom/primitives/native"',
    "",
    `export const theme: Theme = ${JSON.stringify(base, null, 2)} as const`,
    ...(variants.length ? [
      "",
      "export const themeContexts = " + JSON.stringify(Object.fromEntries(variants.map(name =>
        [name, def.variants![name]!.context])), null, 2) + " as const",
      "export const themes = {",
      ...variants.map(name => {
        const { colors, spacing, radius, typography } = def.variants![name]!
        const selected = nativeTheme({ ...def, spacing, radius, typography }, { colors, ramps: {} })
        const overrides = (["color", "space", "radius", "typography"] as const).flatMap(group => {
          const defaults: Record<string, unknown> = base[group]
          const values = Object.entries(selected[group]).filter(([key, value]) => !isDeepStrictEqual(value, defaults[key]))
          if (!values.length) return []
          return [group + ": { ...theme." + group + ", ..." + JSON.stringify(Object.fromEntries(values)) + " }"]
        })
        return "  " + JSON.stringify(name) + ": { " + ["...theme", ...overrides].join(", ") + " },"
      }),
      "} satisfies Record<string, Theme>",
    ] : []),
    ...(Object.keys(def.themes ?? {}).length ? [
      "",
      "export const themes = {",
      ...Object.keys(def.themes!).sort().map(name => {
        const colors = buildPalette(withColorTheme(def, name)).colors
        const overrides = Object.fromEntries(Object.keys(def.themes![name]!.colors).sort().map(k => [k, colors[k]]))
        return `  ${JSON.stringify(name)}: { ...theme, color: { ...theme.color, ...${JSON.stringify(overrides)} } },`
      }),
      "} satisfies Record<string, Theme>",
    ] : []),
    "",
  ].join("\n")
}
