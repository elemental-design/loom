// Blend straight-alpha sRGB from front to back without intermediate 8-bit rounding.
// An opaque layer hides deeper surfaces. A missing visible surface is indeterminate.
function composite(layers: readonly (string | undefined)[]): number[] | undefined {
  const rgb = [0, 0, 0]
  let remaining = 1
  for (const hex of layers) {
    if (!hex || !/^#[a-f\d]{6}([a-f\d]{2})?$/i.test(hex)) return
    const alpha = hex.length === 9 ? Number.parseInt(hex.slice(7), 16) / 255 : 1
    for (let i = 0; i < 3; i++)
      rgb[i] = rgb[i]! + remaining * alpha * Number.parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255
    if (alpha === 1) return rgb
    remaining *= 1 - alpha
  }
}

function relativeLuminance(rgb: number[]): number {
  const linear = rgb.map(raw => raw <= 0.04045 ? raw / 12.92 : ((raw + 0.055) / 1.055) ** 2.4)
  return 0.2126 * linear[0]! + 0.7152 * linear[1]! + 0.0722 * linear[2]!
}

export function luminance(hex: string, backdrop?: string): number {
  const rgb = composite([hex, backdrop])
  if (!rgb) throw new Error("Luminance needs sRGB colors with an opaque backdrop")
  return relativeLuminance(rgb)
}

export function contrastOn(foreground: string, surfaces: readonly (string | undefined)[]): number | undefined {
  const background = composite(surfaces)
  if (!background) return
  const front = composite([foreground, ...surfaces])
  if (!front) return
  const a = relativeLuminance(front), b = relativeLuminance(background)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

export function contrastRatio(foreground: string, background: string, backdrop?: string): number {
  const ratio = contrastOn(foreground, [background, backdrop])
  if (ratio === undefined) throw new Error("Contrast needs sRGB colors with an opaque backdrop")
  return ratio
}
