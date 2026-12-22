// Colorimetry follows CSS Color 4, sections 13–14 and the conversion
// matrices in https://www.w3.org/TR/css-color-4/#color-conversion-code.
// Keep linear components unbounded until the final sRGB mapping.
export type Triplet = [number, number, number]

const linear = (n: number) => Math.abs(n) <= 0.04045 ? n / 12.92 :
  Math.sign(n) * ((Math.abs(n) + 0.055) / 1.055) ** 2.4
const encoded = (n: number) => Math.abs(n) <= 0.0031308 ? n * 12.92 :
  Math.sign(n) * (1.055 * Math.abs(n) ** (1 / 2.4) - 0.055)
const clamp = (n: number) => Math.min(1, Math.max(0, n))
const inside = (v: Triplet) => v.every(n => n >= 0 && n <= 1)
const map = (v: Triplet, f: (n: number) => number): Triplet => [f(v[0]), f(v[1]), f(v[2])]

function toXYZ([r, g, b]: Triplet): Triplet {
  return [
    r * 0.41239079926596 + g * 0.35758433938388 + b * 0.18048078840183,
    r * 0.21263900587151 + g * 0.71516867876776 + b * 0.07219231536073,
    r * 0.01933081871559 + g * 0.11919477979463 + b * 0.95053215224966,
  ]
}
function toLinearRGB([x, y, z]: Triplet): Triplet {
  return [
    3.24096994190452 * x - 1.53738317757009 * y - 0.498610760293 * z,
    -0.96924363628088 * x + 1.87596750150772 * y + 0.04155505740718 * z,
    0.055630079697 * x - 0.20397695888898 * y + 1.05697151424288 * z,
  ]
}

function toP3(rgb: Triplet): Triplet {
  const [x, y, z] = toXYZ(map(rgb, linear))
  return map([
    x * 446124 / 178915 - y * 333277 / 357830 - z * 72051 / 178915,
    -x * 14852 / 17905 + y * 63121 / 35810 + z * 423 / 17905,
    x * 11844 / 330415 - y * 50337 / 660830 + z * 316169 / 330415,
  ], encoded)
}
function p3ToLinear(p3: Triplet) {
  const [r, g, b] = map(p3, linear)
  return toLinearRGB([
    r * 608311 / 1250200 + g * 189793 / 714400 + b * 198249 / 1000160,
    r * 35783 / 156275 + g * 247089 / 357200 + b * 198249 / 2500400,
    g * 32229 / 714400 + b * 5220557 / 5000800,
  ])
}

// CIE LCH uses a D50 reference white. The Bradford adaptation is only
// needed on this path. Both sRGB and Display P3 use D65.
const whiteX = 0.3457 / 0.3585
const whiteZ = 0.2958 / 0.3585
const f = (v: number) => v > (6 / 29) ** 3 ? Math.cbrt(v) : v * (29 / 6) ** 2 / 3 + 4 / 29
const inverse = (v: number) => v > 6 / 29 ? v ** 3 : (v - 4 / 29) * 3 * (6 / 29) ** 2

function toLch(rgb: Triplet) {
  const [x, y, z] = toXYZ(map(rgb, linear))
  const fy = f(0.02962780877006 * x + 0.99043442675388 * y - 0.01707379906342 * z)
  const a = 500 * (f((1.047929792545 * x + 0.02294687060161 * y - 0.05019226628921 * z) / whiteX) - fy)
  const b = 200 * (fy - f((-0.00924304064620 * x + 0.01505519149030 * y + 0.75187428142814 * z) / whiteZ))
  const c = Math.hypot(a, b)
  return { l: 116 * fy - 16, c, h: c < 0.0001 ? undefined : Math.atan2(b, a) }
}
function labToLinear([l, a, b]: Triplet) {
  const fy = (l + 16) / 116
  const x = whiteX * inverse(fy + a / 500), y = inverse(fy), z = whiteZ * inverse(fy - b / 200)
  return toLinearRGB([
    0.95547342148808 * x - 0.02309845494876 * y + 0.06325924320057 * z,
    -0.02836970933386 * x + 1.00999539808130 * y + 0.02104144119192 * z,
    0.01231401486448 * x - 0.02050764929890 * y + 1.33036592624212 * z,
  ])
}

function ok([r, g, b]: Triplet): Triplet {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
  ]
}
function okToLinear([lightness, a, b]: Triplet): Triplet {
  const l = (lightness + a * 0.3963377774 + b * 0.2158037573) ** 3
  const m = (lightness - a * 0.1055613458 - b * 0.0638541728) ** 3
  const s = (lightness - a * 0.0894841775 - b * 1.2914855480) ** 3
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ]
}

// Reduce chroma along a fixed OKLCH hue until clipping is just noticeable.
// All gamut tests operate in linear light. The distance is measured in OKLab.
function inSRGB(rgb: Triplet): Triplet {
  if (inside(rgb)) return map(rgb, encoded)
  const [lightness, a, b] = ok(rgb)
  if (lightness <= 0) return [0, 0, 0]
  if (lightness >= 1) return [1, 1, 1]
  const chroma = Math.hypot(a, b)
  let lo = 0, hi = chroma, testInside = true, clipped: Triplet = map(rgb, clamp)
  function distance(scale: number) {
    const [l, u, v] = ok(clipped)
    return Math.hypot(lightness - l, a * scale - u, b * scale - v)
  }
  if (distance(1) >= 0.02) {
    while (hi - lo > 0.0001) {
      const mid = (lo + hi) / 2, t = mid / chroma
      const next = okToLinear([lightness, t * a, t * b])
      if (testInside && inside(next)) { lo = mid; continue }
      clipped = map(next, clamp)
      const delta = distance(t)
      if (delta >= 0.02) hi = mid
      else if (delta > 0.0199) break
      else { testInside = false; lo = mid }
    }
  }
  return map(clipped, encoded)
}

export function interpolateColor(space: "p3" | "lch", a: Triplet, b: Triplet, amount: number): Triplet {
  if (!amount) return a
  if (amount === 1) return b
  const lerp = (x: number, y: number) => x + (y - x) * amount
  if (space === "p3") {
    const x = toP3(a), y = toP3(b)
    return inSRGB(p3ToLinear([lerp(x[0], y[0]), lerp(x[1], y[1]), lerp(x[2], y[2])]))
  }
  const x = toLch(a), y = toLch(b)
  const start = x.h ?? y.h ?? 0, delta = (y.h ?? start) - start
  const angle = start + Math.atan2(Math.sin(delta), Math.cos(delta)) * amount
  const c = lerp(x.c, y.c)
  return inSRGB(labToLinear([lerp(x.l, y.l), c * Math.cos(angle), c * Math.sin(angle)]))
}
