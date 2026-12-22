import { isDeepStrictEqual } from "node:util"
import { management } from "./organization.js"
import { savedGraphs } from "./recipes.js"
import type { Library, Selection } from "./library.js"
import type { Graph, ResolvedToken } from "./references.js"
import { affected } from "./references.js"
import { compare, invalid, json, splitPath } from "./paths.js"
import { asHex } from "./values.js"
import { contextId, project, runtimeChecks, verifyDef, type ActiveLibrary } from "./project.js"
import { contrastRatio } from "./contrast.js"
import { lintFiles, type LintInput } from "../lint/lint.js"
import { vocabFromDef } from "../lint/vocab.js"
import { formatDiagnostic } from "../diagnostics.js"
import type { Context } from "./sets.js"

export type Usage = Record<string, string[]>

export function describe(lib: Library, graph: Selection) {
  const priorities = new Map<string, Map<object, number>>()
  graph.layers.forEach((layer, index) => {
    const sets = priorities.get(layer.set) ?? new Map<object, number>()
    sets.set(layer.data, index)
    priorities.set(layer.set, sets)
  })
  const sources = lib.sources.map(layer => {
    const priority = priorities.get(layer.set)?.get(layer.data) ?? -1
    const active = graph.layers[priority]
    return { set: layer.set, file: layer.file, slot: layer.slot, priority, editable: !!layer.editable,
      status: !active ? "disabled" : active.sourceOnly ? "source" : "enabled" }
  })
  return { entry: lib.file, format: lib.format, digest: lib.digest, axes: lib.axes, context: graph.context,
    combinations: lib.size, sources, count: graph.tokens.size, primary: lib.options.primary, rootFontSize: lib.options.rootFontSize }
}

function details(t: ResolvedToken) {
  return { path: t.path, type: t.type, raw: t.raw, value: t.value, description: t.description, team: t.team,
    deprecated: t.deprecated, extensions: t.extensions, originalType: t.originalType, modifier: t.modifier,
    references: t.references, dependents: t.dependents, overrides: t.overrides, origin: t.origin,
    file: t.layer.file, set: t.layer.set, slot: t.layer.slot, sourceOnly: !!t.layer.sourceOnly,
    editable: !!t.layer.editable && t.path === t.origin,
    hex: t.type === "color" ? asHex(t.value) : undefined }
}

export function inspect(active: ActiveLibrary, usage: Usage = {}, prefix?: string) {
  const { graph, lib, bindings, notes } = active
  if (prefix) splitPath(prefix)
  const uses = (path: string) => usage[bindings.get(path) ?? ""] ?? []
  const tokens = [...graph.tokens.keys()].sort(compare)
    .filter(p => !prefix || p === prefix || p.startsWith(prefix + "."))
    .map(path => ({ ...details(graph.tokens.get(path)!), binding: bindings.get(path), uses: uses(path) }))
  if (prefix && !tokens.length) invalid("Unknown token or group", prefix)
  const ids = prefix ? affected(graph, tokens.map(t => t.path)) : []
  const scope = new Set(ids)
  const teams = new Set(ids.flatMap(path => graph.tokens.get(path)?.team ?? []))
  const graphs = [...savedGraphs(graph).values()].filter(recipe => !prefix || recipe.to === prefix ||
    recipe.to.startsWith(prefix + ".") || prefix.startsWith(recipe.to + "."))
  return { ...describe(lib, graph), management: management(lib), graphs, tokens, notes: notes.filter(n => !prefix || scope.has(n.path)),
    ...(prefix && { impact: { paths: ids, components: [...new Set(ids.flatMap(uses))].sort(compare), teams: [...teams].sort(compare) } }) }
}

function signature(token: ResolvedToken) {
  return { type: token.type, value: token.value, raw: token.raw, description: token.description, team: token.team,
    deprecated: token.deprecated, extensions: token.extensions, sourceOnly: !!token.layer.sourceOnly,
    set: token.layer.set, references: token.references }
}

export function differences(before: Graph, after: Graph) {
  const changed = []
  for (const path of [...new Set([...before.tokens.keys(), ...after.tokens.keys()])].sort(compare)) {
    const a = before.tokens.get(path), b = after.tokens.get(path)
    const previous = a && signature(a)
    const next = b && signature(b)
    if (isDeepStrictEqual(previous, next)) continue
    const kind = !a ? "added" : !b ? "removed" : a.type !== b.type ? "type" :
      json(a.value) !== json(b.value) ? "value" : json(a.raw) !== json(b.raw) ? "expression" : "metadata"
    changed.push({ path, kind, before: previous, after: next,
      breaking: !!a && !a.layer.sourceOnly && (!b || b.type !== a.type || !!b.layer.sourceOnly) })
  }
  return changed
}

// A flat snapshot is a reference for any selected context. With two
// resolvers, compare exact axis names and choices, regardless of axis order.
export function compareLibraries(before: Library, after: Library, selected?: Context) {
  const inputs = selected ? [after.context(selected)] : after.combinations()
  const current = new Set(inputs.map(contextId))
  const removed = selected || !before.axes.length ? [] :
    before.combinations().filter(c => !current.has(contextId(c)))
  const baseline = before.axes.length ? undefined : before.resolve()
  const results = inputs.map(context => {
    const present = before.axes.length === Object.keys(context).length &&
      before.axes.every(axis => axis.options.includes(context[axis.name]!))
    const graph = after.resolve(context)
    if (!baseline && !present)
      return { context, kind: "added", tokens: graph.tokens.size, changes: [], breaking: false }
    const changes = differences(baseline ?? before.resolve(context), graph)
    return { context, kind: "compared", changes, breaking: changes.some(c => c.breaking) }
  })
  for (const context of removed)
    results.push({ context, kind: "removed", tokens: before.resolve(context).tokens.size, changes: [], breaking: true })
  const structure = (lib: Library) => ({ axes: lib.axes, order: management(lib)?.order })
  const prior = structure(before), next = structure(after)
  return { before: before.digest, after: after.digest, results,
    ...(json(prior) !== json(next) && { structure: { before: prior, after: next } }),
    breaking: results.some(row => row.breaking) }
}

export function checkMatrix(lib: Library, contexts: Context[], components: LintInput[] = [],
  checked?: (graph: Selection, bindings: Map<string, string>) => void) {
  const runtime = runtimeChecks(lib)
  const reports = []
  const seen = new Set<string>()
  const errors = []
  for (const input of contexts) {
    try {
      const graph = lib.resolve(input)
      const { def, notes, bindings } = project(lib, graph)
      const palette = verifyDef(def)
      runtime(graph.context, def)
      // Components depend on the vocabulary. Most mode changes only alter values.
      const key = components.length ? JSON.stringify([def.colors, def.typography, def.spacing, def.radius].map(v => Object.keys(v))) : ""
      if (components.length && !seen.has(key)) {
        const issues = lintFiles(components, vocabFromDef(def)).filter(d => d.severity === "error")
        if (issues.length) throw new Error(issues.map(formatDiagnostic).join("\n"))
        seen.add(key)
      }
      checked?.(graph, bindings)
      reports.push({ context: graph.context, tokens: graph.tokens.size,
        aliases: [...graph.tokens.values()].filter(t => t.references.length).length,
        deprecated: [...graph.tokens.values()].filter(t => !!t.deprecated).map(t => t.path),
        notes: notes.length, contrast: def.contrast.map(([foreground, background, minimum]) => ({
          foreground, background, minimum,
          ratio: contrastRatio(palette.colors[foreground]!, palette.colors[background]!),
        })) })
    } catch (error) {
      errors.push(JSON.stringify(input) + " " + (error as Error).message)
    }
  }
  if (errors.length) invalid(errors.join("\n"), lib.file, "LOOM024")
  return { entry: lib.file, digest: lib.digest, checked: reports.length, results: reports }
}
