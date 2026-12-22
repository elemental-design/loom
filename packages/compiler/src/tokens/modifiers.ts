import { interpolateColor } from "./color-spaces.js"
import { calculate } from "./math.js"
import { colorsForSeed } from "./palette.js"
import { asObject, fields, invalid, record, splitPath, type ObjectMap } from "./paths.js"
import { asHex, finite, srgb, type TokenType } from "./values.js"

const vendor = "studio.tokens"
const loom = "dev.loom.tokens"
const ops = ["lighten", "darken", "mix", "alpha", "scale", "tone"] as const
export type Modifier = {
  type: typeof ops[number]
  value: number | string
  space?: "srgb" | "hsl" | "lch" | "p3"
  color?: string
  format?: string
}

function native(op: string) { return op === "scale" || op === "tone" }

export function parseModifier(input: unknown, path: string): Modifier {
  const data = asObject(input, path)
  const { type, value, space, format, color } = data
  if (!ops.some(op => op === type) || !finite(value) && (typeof value !== "string" || !value.trim()))
    invalid("Expected a supported operation and amount for token modifiers", path, "LOOM023")
  if (native(type as string)) fields(data, ["type", "value"], path)
  else {
    fields(data, ["type", "value", "space", "format", ...(type === "mix" ? ["color"] : [])], path)
    if (space !== "srgb" && space !== "hsl" && space !== "p3" && space !== "lch")
      invalid("Supported spaces for Tokens Studio modifiers are srgb, hsl, p3 and lch", path, "LOOM023")
    if (format !== undefined && format !== "srgb" && format !== "hsl" && format !== "hex" && format !== "lch" && format !== "p3")
      invalid("Unsupported modifier format " + String(format), path, "LOOM023")
    if (type === "mix" && typeof color !== "string")
      invalid("Mix needs a second color or a color reference", path, "LOOM023")
  }
  return data as Modifier
}

export function modifierOf(extensions: ObjectMap | undefined, path: string) {
  const ts = extensions?.[vendor]
  const local = extensions?.[loom]
  const a = record(ts) ? ts.modify : undefined
  const b = record(local) ? local.derive : undefined
  if (a === undefined && b === undefined) return
  const mod = parseModifier(a === undefined ? b : a, path)
  if (native(mod.type) !== (a === undefined) || a !== undefined && b !== undefined)
    invalid("Use one modifier and its correct extension namespace per token", path, "LOOM023")
  return mod
}

// Only the registered operation is mutable. Preserve unrelated extension
// fields, including other vendors' private data.
export function setModifier(token: ObjectMap, modifier: Modifier | null, path: string) {
  const key = !Object.hasOwn(token, "$extensions") && Object.hasOwn(token, "extensions") ? "extensions" : "$extensions"
  const extensions = { ...asObject(token[key] ?? {}, path) }
  for (const [ns, field] of [[vendor, "modify"], [loom, "derive"]] as const) {
    const insert = modifier && native(modifier.type) === (ns === loom)
    const previous = extensions[ns]
    if (!insert && (!record(previous) || !Object.hasOwn(previous, field))) continue
    const next = { ...asObject(previous ?? {}, path) }
    if (insert) next[field] = modifier
    else delete next[field]
    if (Object.keys(next).length) extensions[ns] = next
    else delete extensions[ns]
  }
  if (Object.keys(extensions).length) token[key] = extensions
  else delete token[key]
}

type RGB = [number, number, number]
function paint(value: unknown, path: string) {
  if (!record(value) || !asHex(value))
    invalid("Modifiers require a concrete in-gamut sRGB input", path, "LOOM023")
  return { rgb: value.components as RGB, alpha: finite(value.alpha) ? value.alpha : 1 }
}

function toHsl([r, g, b]: RGB) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b)
  const c = max - min, l = (min + max) / 2
  if (!c) return { h: undefined, s: 0, l }
  const h = max === r ? (g - b) / c : max === g ? 2 + (b - r) / c : 4 + (r - g) / c
  return { h: (h + 6) % 6, s: c / (1 - Math.abs(2 * l - 1)), l }
}

function toRgb(h: number, s: number, l: number): RGB {
  const c = (1 - Math.abs(2 * l - 1)) * s
  const m = l - c / 2
  const channel = (offset: number) => {
    const distance = Math.abs((h + offset + 6) % 6 - 3)
    return Math.max(0, Math.min(1, m + c * Math.max(0, Math.min(1, distance - 1))))
  }
  return [channel(0), channel(4), channel(2)]
}

type Read = (name: string) => { value: unknown; type: TokenType }

function secondColor(input: string, read: Read, path: string) {
  if (input.startsWith("{") && input.endsWith("}")) {
    const name = input.slice(1, -1)
    splitPath(name)
    const color = read(name)
    if (color.type !== "color") invalid("Mix requires two colors", path, "LOOM023")
    return paint(color.value, path)
  }
  return paint(srgb(/^#[\da-f]{3,4}$/i.test(input) ? "#" + input.slice(1).replace(/./g, "$&$&") : input), path)
}

export function transformValue(value: unknown, type: TokenType, mod: Modifier, read: Read, path: string): unknown {
  const amount = calculate(String(mod.value), name => {
    const param = read(name)
    if (param.type !== "number") invalid("Modifier amounts must reference numbers", path, "LOOM023")
    return param.value
  }, path)
  if (amount.unit) invalid("Use a unitless amount for modifiers", path, "LOOM023")
  const n = amount.value
  if (mod.type === "scale") {
    if (finite(value) && type === "number") return value * n
    if (record(value) && finite(value.value) && (type === "dimension" || type === "duration"))
      return { value: value.value * n, unit: value.unit }
    invalid("Scale requires a number, dimension or duration", path, "LOOM023")
  }
  if (type !== "color") invalid("Expected a color for " + mod.type, path, "LOOM023")
  const a = paint(value, path)
  if (mod.type === "tone") {
    if (!Number.isInteger(n) || n < 0 || n > 100 || a.alpha !== 1)
      invalid("Choose an integer tone from 0 to 100 and an opaque input color", path, "LOOM023")
    return srgb(colorsForSeed("palette", asHex(value)!)(n))
  }
  if (n < 0 || n > 1) invalid("Choose a color modifier amount from 0 to 1", path, "LOOM023")
  const lerp = (x: number, y: number) => x + (y - x) * n
  let components: number[] = a.rgb
  let alpha = a.alpha
  if (mod.type === "alpha") alpha = n
  else if (mod.type === "mix") {
    const b = secondColor(mod.color!, read, path)
    alpha = lerp(alpha, b.alpha)
    if (mod.space === "hsl") {
      const first = toHsl(a.rgb), second = toHsl(b.rgb)
      const h = first.h ?? second.h ?? 0
      const diff = (second.h ?? h) - h
      const delta = diff > 3 ? diff - 6 : diff < -3 ? diff + 6 : diff
      components = toRgb(h + n * delta, lerp(first.s, second.s), lerp(first.l, second.l))
    } else if (mod.space === "p3" || mod.space === "lch") components = interpolateColor(mod.space, a.rgb, b.rgb, n)
    else components = a.rgb.map((v, i) => lerp(v, b.rgb[i]!))
  } else {
    const end = mod.type === "lighten" ? 1 : 0
    if (mod.space === "hsl") {
      const { h, s, l } = toHsl(a.rgb)
      components = toRgb(h ?? 0, s, lerp(l, end))
    } else if (mod.space === "p3" || mod.space === "lch")
      components = interpolateColor(mod.space, a.rgb, [end, end, end], n)
    else components = a.rgb.map(v => lerp(v, end))
  }
  return { colorSpace: "srgb", components, ...(alpha !== 1 && { alpha }) }
}
