import { asObject, fields, invalid, record, type ObjectMap } from "./paths.js"

export const types = ["color", "dimension", "fontFamily", "fontWeight", "duration", "cubicBezier",
  "number", "strokeStyle", "border", "transition", "shadow", "gradient", "typography"] as const
export type TokenType = (typeof types)[number]
export function tokenType(v: unknown, where: string): TokenType {
  if (typeof v !== "string" || !(types as readonly string[]).includes(v))
    invalid("Unsupported token type " + JSON.stringify(v), where, "LOOM022")
  return v as TokenType
}

const weightNames: Record<string, number> = {
  thin: 100, hairline: 100, "extra-light": 200, "ultra-light": 200, light: 300, normal: 400,
  regular: 400, book: 400, medium: 500, "semi-bold": 600, "demi-bold": 600, bold: 700,
  "extra-bold": 800, "ultra-bold": 800, black: 900, heavy: 900, "extra-black": 950, "ultra-black": 950,
}
export const weight = (v: unknown) => typeof v === "number" ? v :
  typeof v === "string" && Object.hasOwn(weightNames, v) ? weightNames[v]! : NaN
export const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v)
const text = (v: unknown) => typeof v === "string" && !!v.trim()
const spaces = new Set(["srgb", "srgb-linear", "hsl", "hwb", "lab", "lch", "oklab", "oklch",
  "display-p3", "a98-rgb", "prophoto-rgb", "rec2020", "xyz-d65", "xyz-d50"])

export function srgb(hex: string) {
  if (!/^#[a-f\d]{6}([a-f\d]{2})?$/i.test(hex)) invalid("Expected #RRGGBB or #RRGGBBAA", hex)
  const component = (i: number) => Number.parseInt(hex.slice(i, i + 2), 16) / 255
  return { colorSpace: "srgb", components: [1, 3, 5].map(component), hex: hex.slice(0, 7).toLowerCase(),
    ...(hex.length === 9 && { alpha: component(7) }) }
}

export function asHex(value: unknown): string | undefined {
  if (!record(value) || value.colorSpace !== "srgb" || !Array.isArray(value.components) ||
      value.components.length !== 3 || !value.components.every(c => finite(c) && c >= 0 && c <= 1)) return
  const channel = (n: number) => Math.round(n * 255).toString(16).padStart(2, "0")
  const hex = "#" + value.components.map(channel).join("")
  return finite(value.alpha) && value.alpha !== 1 ? hex + channel(value.alpha) : hex
}

const composites: Partial<Record<TokenType, Record<string, TokenType>>> = {
  typography: { fontFamily: "fontFamily", fontSize: "dimension", fontWeight: "fontWeight", letterSpacing: "dimension", lineHeight: "number" },
  border: { color: "color", width: "dimension", style: "strokeStyle" },
  transition: { duration: "duration", delay: "duration", timingFunction: "cubicBezier" },
  shadow: { color: "color", offsetX: "dimension", offsetY: "dimension", blur: "dimension", spread: "dimension" },
  gradient: { color: "color", position: "number" },
}

export function childType(type: TokenType | undefined, key: string): TokenType | undefined {
  if (!type) return
  if (type === "strokeStyle" && key === "dashArray") return "dimension"
  if (type === "cubicBezier") return "number"
  const spec = composites[type]
  return spec && Object.hasOwn(spec, key) ? spec[key] : undefined
}

export function validateValue(type: TokenType, value: unknown, where: string) {
  function check(valid: unknown, detail = ""): asserts valid {
    if (!valid) invalid("Invalid " + type + (detail ? ". " + detail : ""), where, "LOOM022")
  }
  const tuple = (obj: ObjectMap, key: string, units: string[]) => {
    fields(obj, ["value", "unit"], where)
    check(finite(obj.value) && typeof obj.unit === "string" && units.includes(obj.unit),
      "Expected a finite " + key + " with unit " + units.join(" or "))
  }
  switch (type) {
    case "number": check(finite(value)); return
    case "color": {
      const c = asObject(value, where)
      fields(c, ["colorSpace", "components", "alpha", "hex"], where)
      check(typeof c.colorSpace === "string" && spaces.has(c.colorSpace), "Unknown color space")
      check(Array.isArray(c.components) && c.components.length === 3 &&
        c.components.every(x => finite(x) || x === "none"), "Expected three components")
      check(c.alpha === undefined || finite(c.alpha) && c.alpha >= 0 && c.alpha <= 1, "Alpha must be in [0, 1]")
      check(c.hex === undefined || typeof c.hex === "string" && /^#[a-f\d]{6}$/i.test(c.hex), "Invalid six-digit fallback")
      return
    }
    case "dimension": return tuple(asObject(value, where), "length", ["px", "rem"])
    case "duration": return tuple(asObject(value, where), "time", ["s", "ms"])
    case "fontFamily": check(text(value) || Array.isArray(value) && value.length && value.every(text)); return
    case "fontWeight": check(weight(value) >= 1 && weight(value) <= 1000); return
    case "cubicBezier":
      check(Array.isArray(value) && value.length === 4 && value.every(finite) &&
        value[0]! >= 0 && value[0]! <= 1 && value[2]! >= 0 && value[2]! <= 1, "X coordinates must be in [0, 1]")
      return
    case "strokeStyle": {
      if (typeof value === "string") {
        check(["solid", "dashed", "dotted", "double", "groove", "ridge", "outset", "inset"].includes(value))
      } else {
        const s = asObject(value, where)
        fields(s, ["lineCap", "dashArray"], where)
        check(["round", "butt", "square"].some(cap => s.lineCap === cap) && Array.isArray(s.dashArray))
        s.dashArray.forEach((v, i) => validateValue("dimension", v, where + ".dashArray." + i))
      }
      return
    }
    default: {
      if (type === "gradient") check(Array.isArray(value), "Expected an array of stops")
      const items = (type === "shadow" || type === "gradient") && Array.isArray(value) ? value : [value]
      const spec = composites[type]!
      for (const [i, item] of items.entries()) {
        const location = Array.isArray(value) ? where + "." + i : where
        const part = asObject(item, location)
        fields(part, [...Object.keys(spec), ...(type === "shadow" ? ["inset"] : [])], location)
        if (type === "shadow" && part.inset !== undefined) check(typeof part.inset === "boolean")
        for (const [k, t] of Object.entries(spec)) validateValue(t, part[k], location + "." + k)
        if (type === "gradient" && finite(part.position)) part.position = Math.min(1, Math.max(0, part.position))
      }
    }
  }
}

export function pixels(value: unknown, rootSize: number | undefined, path: string) {
  const size = asObject(value, path)
  if (size.unit === "px" && finite(size.value)) return size.value
  if (size.unit === "rem" && finite(size.value) && finite(rootSize) && rootSize > 0) return size.value * rootSize
  return invalid("Set rootFontSize explicitly to project rem dimensions into Loom", path)
}
