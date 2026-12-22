import type { TokensDef } from "./define.js"
import { srgb } from "./values.js"
import type { Palette } from "./palette.js"

const sortKeys = (v: unknown): unknown =>
  v && typeof v === "object"
    ? Object.fromEntries(
        Object.entries(v)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([k, x]) => [k, sortKeys(x)]),
      )
    : v

export function emitJson(_def: TokensDef, palette: Palette): string {
  return JSON.stringify(sortKeys({ colors: palette.colors, ramps: palette.ramps }), null, 2) + "\n"
}

// Process parents before descendants. A token that also names a group becomes its DTCG root.
export function emitColorTokens(def: TokensDef, palette: Palette): string {
  type Group = Record<string, unknown>
  const color: Group = Object.create(null)
  for (const name of Object.keys(palette.colors).sort()) {
    const path = name.split(".")
    if (path.some(part => !part || part.startsWith("$") || /[{}]/.test(part)))
      throw new Error("Invalid DTCG color path: " + name)
    const leaf = path.pop()!
    let group = color
    for (const part of path) {
      const child = group[part] as Group | undefined
      if (!child) group[part] = Object.create(null)
      else if (Object.hasOwn(child, "$value")) group[part] = Object.assign(Object.create(null), { $root: child })
      group = group[part] as Group
    }
    const hex = palette.colors[name]!
    group[leaf] = {
      $description: def.colors[name]!.comment,
      $value: srgb(hex),
    }
  }
  return JSON.stringify({ color: { $type: "color", ...color } }, null, 2) + "\n"
}
