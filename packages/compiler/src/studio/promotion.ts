import type { TokensDef } from "../tokens/define.js"

interface SketchLayer {
  kind: "Rectangle" | "Ellipse" | "Text"
  x: number
  y: number
  width: number
  height: number
  text: string
  color: string
  typography?: string
  radius?: string
  groups?: string[]
}
export interface Promotion {
  layout: "Row" | "Column" | "Overlay" | "Button"
  gap?: string
  frame?: number
  label?: string
  layers: SketchLayer[]
}

export function promotedId(name: string) {
  return "cmp_" + name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase()
}

/** Convert the reviewed selection to regular restricted Loom TSX. All style references are project tokens. */
export function promoteSource(name: string, id: string, spec: Promotion, def: TokensDef): string {
  if (
    !["Row", "Column", "Overlay", "Button"].includes(spec.layout) ||
    !Array.isArray(spec.layers) ||
    !spec.layers.length
  )
    throw new Error("Choose a layout and at least one prototype layer")
  for (const layer of spec.layers) {
    if (
      !["Rectangle", "Ellipse", "Text"].includes(layer.kind) ||
      ![layer.x, layer.y, layer.width, layer.height].every(Number.isFinite) ||
      [layer.width, layer.height].some((v) => v < 1 || v > 100000)
    )
      throw new Error("Invalid prototype layer dimensions")
    if (!Object.hasOwn(def.colors, layer.color)) throw new Error("Choose a project color for every layer")
    if (
      layer.kind === "Text" &&
      (!layer.typography ||
        !Object.hasOwn(def.typography, layer.typography) ||
        typeof layer.text !== "string")
    )
      throw new Error("Choose a project text style for every text layer")
    if (layer.groups !== undefined && (!Array.isArray(layer.groups) || layer.groups.length > 128 ||
        !layer.groups.every(id => typeof id === "string" && id.length > 0)))
      throw new Error("Invalid sketch group path")
    if (layer.radius && !Object.hasOwn(def.radius, layer.radius)) throw new Error("Choose a project radius")
  }
  if (spec.gap && (!Object.hasOwn(def.spacing, spec.gap) || !def.libraryFile && !/^\d+$/.test(spec.gap)))
    throw new Error("Choose a project spacing token")
  const layers = spec.layers
  const frame = spec.frame === undefined ? undefined : layers[spec.frame]
  if (spec.frame !== undefined && (!Number.isInteger(spec.frame) || frame?.kind !== "Rectangle"))
    throw new Error("Choose a rectangle as the frame")
  const imports = new Map<string, string>()
  const tag = (primitive: string) => {
    const local = name === primitive ? "Loom" + primitive : primitive
    imports.set(primitive, local)
    return local
  }
  const size = (w: number, h: number) => `width={${Math.round(w)}} height={${Math.round(h)}}`
  const attr = (key: string, value: string) => ` ${key}={${JSON.stringify(value)}}`
  const paint = (layer: SketchLayer) =>
    attr("background", layer.color) + (layer.radius ? attr("cornerRadius", layer.radius) : "")
  const strings: string[] = []
  function leaf(layer: SketchLayer): string {
    if (layer.kind === "Text") {
      const text = tag("Text")
      strings.push(layer.text)
      const key = strings.length === 1 ? "text" : "text" + strings.length
      return `<${text}${attr("typography", layer.typography!)}${attr("color", layer.color)}>{${key}}</${text}>`
    }
    return `<${tag("View")} ${size(layer.width, layer.height)}${paint(layer)} />`
  }
  type Box = Pick<SketchLayer, "width" | "height" | "x" | "y">
  function bounds(items: Box[]) {
    const x = Math.min(...items.map(l => l.x)), y = Math.min(...items.map(l => l.y))
    return { x, y, width: Math.max(...items.map(l => l.x + l.width)) - x,
      height: Math.max(...items.map(l => l.y + l.height)) - y }
  }
  type Layout = Exclude<Promotion["layout"], "Button">
  function stack(items: SketchLayer[], depth: number, root?: Layout): string {
    const groups = new Map<string, SketchLayer[]>()
    const entries: SketchLayer[][] = []
    for (const item of items) {
      const group = item.groups?.[depth]
      if (!group) entries.push([item])
      else {
        if (!groups.has(group)) {
          const children: SketchLayer[] = []
          entries.push(children)
          groups.set(group, children)
        }
        groups.get(group)!.push(item)
      }
    }
    const children = entries.map(layers => ({ layers, ...bounds(layers) }))
    const row = [...children].sort((a,b) => a.x - b.x)
    const column = [...children].sort((a,b) => a.y - b.y)
    const layout = root ?? (row.every((n,i) => i === 0 || n.x >= row[i-1]!.x + row[i-1]!.width) ? "Row"
      : column.every((n,i) => i === 0 || n.y >= column[i-1]!.y + column[i-1]!.height) ? "Column" : "Overlay")
    const order = layout === "Row" ? row : layout === "Column" ? column : children
    const element = tag(layout === "Row" ? "HStack" : layout === "Column" ? "VStack" : "ZStack")
    let settings = layout === "Overlay" ? "" : ' align="start"'
    if (root && spec.gap && layout !== "Overlay") settings += ` gap={${/^\d+$/.test(spec.gap) ? Number(spec.gap) : JSON.stringify(spec.gap)}}`
    if (root && frame) settings += " " + size(frame.width, frame.height) + paint(frame)
    else if (layout === "Overlay" && items.length) {
      const box = bounds(items)
      settings += " " + size(box.width, box.height)
    }
    if (!order.length) return `<${element}${settings} />`
    const content = order.map(child => child.layers[0]!.groups?.[depth]
      ? stack(child.layers, depth + 1) : leaf(child.layers[0]!))
    const indent = "  ".repeat(depth + 3)
    return `<${element}${settings}>\n${indent}${content.join("\n" + indent)}\n${indent.slice(2)}</${element}>`
  }
  let body: string
  if (spec.layout === "Button") {
    const background = layers.find(l => l.kind !== "Text")
    const copy = layers.find(l => l.kind === "Text")
    if (!background || (layers.length !== 1 && (layers.length !== 2 || !copy)))
      throw new Error("A button needs one shape and an optional text layer")
    let child: string
    if (copy) child = leaf(copy)
    else {
      if (typeof spec.label !== "string" || !spec.label.trim()) throw new Error("Give the button an accessible label")
      strings.push(spec.label)
      const text = tag("Text")
      child = `<${text}>{text}</${text}>`
    }
    const root = tag("Button")
    body = `<${root} ${size(background.width, background.height)}${paint(background)} label={text} onPress={onPress} align="center" justify="center">\n      ${child}\n    </${root}>`
  } else {
    const children = layers.filter(layer => layer !== frame)
    // The selected group's own path becomes the root component.
    let depth = 0
    while (layers[0]?.groups?.[depth] && layers.every(l => l.groups?.[depth] === layers[0]!.groups![depth])) depth++
    body = stack(children, depth, spec.layout)
  }
  const keys = strings.map((_, i) => (i === 0 ? "text" : "text" + (i + 1)))
  const fields = keys.map((k) => `  ${k}?: string`)
  const defaults = keys.map((k, i) => `${k} = ${JSON.stringify(strings[i])}`)
  if (spec.layout === "Button") {
    fields.push("  onPress?: () => void")
    defaults.push("onPress")
  }
  const declaration = fields.length ? `export interface ${name}Props {\n${fields.join("\n")}\n}\n\n` : ""
  const args = fields.length ? `{ ${defaults.join(", ")} }: ${name}Props = {}` : ""
  const names = [...imports].map(([p, local]) => (p === local ? p : p + " as " + local))
  return `import { ${names.join(
    ", ",
  )} } from "@loom/primitives"\n\n${declaration}export const loom = { id: "${id}", version: "1.0.0" } as const\n\nexport function ${name}(${args}) {\n  return (\n    ${body}\n  )\n}\n`
}
