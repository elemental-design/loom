import { basename } from "node:path"
import { Documents, invalid, string } from "./paths.js"
import { resolverPlan, studioPlan, type Axis, type Context, type Plan } from "./sets.js"
import { resolveTokens, type Graph } from "./references.js"

export type Format = "dtcg" | "resolver" | "tokens-studio" | "tokens-studio-set"
export interface LibraryOptions {
  format?: Format
  context?: Context
  rootFontSize?: number
  contrast?: Array<[string, string, number]>
  primary?: string
  runtimeThemes?: boolean
  appearance?: { axis: string; light: string; dark: string }
  // Prefixes in a library can be chosen independently of Loom's app keys.
  bindings?: Partial<Record<"colors" | "typography" | "spacing" | "radius", string>>
}
export interface Selection extends Graph {
  context: Context
}

function complete(axes: Axis[], input: Context) {
  for (const key of Object.keys(input)) {
    if (!axes.some(axis => axis.name === key)) invalid("Unknown theme axis " + key, "context")
  }
  return Object.fromEntries(axes.map(axis => {
    const value = Object.hasOwn(input, axis.name) ? input[axis.name] : axis.default
    if (typeof value !== "string" || !axis.options.includes(value))
      invalid("Select one of " + axis.options.join(", ") + ", got " + String(value), "context." + axis.name)
    return [axis.name, value]
  }))
}

export function openLibrary(root: string, entry: string, options: LibraryOptions = {}, drafts?: ReadonlyMap<string, string>) {
  const documents = new Documents(root, drafts)
  const { file, data } = documents.read(entry)
  const split = basename(file) === "$metadata.json"
  const format: Format = options.format ??
    (split || "$themes" in data || "$metadata" in data ? "tokens-studio" :
      Array.isArray(data.resolutionOrder) || typeof data.version === "string" ? "resolver" : "dtcg")
  let plan: Plan
  switch (format) {
    case "resolver": plan = resolverPlan(documents, file, data); break
    case "tokens-studio": plan = studioPlan(documents, file, data, split); break
    case "tokens-studio-set":
    case "dtcg": {
      const sources = [{ set: "base", file, data, studio: format === "tokens-studio-set", editable: true }]
      plan = { axes: [], sources, layers: () => sources }
      break
    }
    default: invalid("Unsupported library format " + String(format), entry)
  }

  function context(input: Context = {}) {
    return complete(plan.axes, { ...options.context, ...input })
  }

  function resolve(input: Context = {}): Selection {
    const selected = context(input)
    const layers = plan.layers(selected)
    return { ...resolveTokens(layers), context: selected }
  }

  const size = plan.axes.reduce((n, axis) => n * axis.options.length, 1)
  function combinations(limit = 512): Context[] {
    if (size > limit) invalid(size + " contexts exceed the review limit of " + limit + ". Narrow the resolver.", entry)
    let inputs: Context[] = [{}]
    for (const { name, options } of plan.axes) {
      string(name, file)
      inputs = inputs.flatMap(prior => options.map(value => ({ ...prior, [name]: value })))
    }
    return inputs
  }

  return { ...plan, size, combinations, context, resolve, documents, file, format, options, digest: documents.digest }
}

export type Library = ReturnType<typeof openLibrary>
