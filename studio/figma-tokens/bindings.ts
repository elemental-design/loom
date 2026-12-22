import type { Host, Variable } from "./variables.js"

type Link = { id: string }
type Paint = { readonly type: string; readonly boundVariables?: { color?: Link } }
type Field = "itemSpacing" | "paddingLeft" | "paddingRight" | "paddingTop" | "paddingBottom" | "cornerRadius"
export type Target = "fills" | "strokes" | "padding" | "itemSpacing" | "cornerRadius"
export interface Layer {
  readonly id: string
  readonly name: string
  readonly locked?: boolean
  readonly layoutMode?: string
  readonly boundVariables?: Partial<Record<Field, Link>>
  readonly fillStyleId?: unknown
  readonly strokeStyleId?: unknown
  fills?: readonly Paint[] | symbol
  strokes?: readonly Paint[]
  setBoundVariable(field: Field, variable: Variable | null): void
}
export interface BindingHost extends Host {
  setBoundVariableForPaint(paint: Paint, field: "color", variable: Variable | null): Paint
}

export async function choices(api: Host) {
  const collections = new Map((await api.getLocalVariableCollectionsAsync()).map(c => [c.id, c.name]))
  return (await api.getLocalVariablesAsync()).flatMap(v =>
    v.resolvedType === "COLOR" || v.resolvedType === "FLOAT" ?
      [{ id: v.id, name: collections.get(v.variableCollectionId) + " / " + v.name, type: v.resolvedType }] : [])
}

export async function bindSelection(api: BindingHost, selection: () => readonly Layer[], id: string,
  target: Target, approved?: string) {
  const variables = await api.getLocalVariablesAsync()
  const byId = new Map(variables.map(v => [v.id, v]))
  const v = byId.get(id)
  const layers = selection()
  const paint = target === "fills" || target === "strokes"
  if (!v || v.resolvedType !== (paint ? "COLOR" : "FLOAT")) throw new Error("Choose a compatible local variable.")
  if (!paint && !["itemSpacing", "padding", "cornerRadius"].includes(target)) throw new Error("Unsupported binding")
  if (!layers.length) throw new Error("Select at least one layer in Figma.")
  const edits: { apply: () => void; undo: () => void }[] = []
  const rows: { id: string; layer: string; field: string; previous?: string; before: unknown }[] = []
  for (const layer of layers) {
    if (layer.locked) throw new Error("Locked layer " + layer.name)
    if (target === "fills" || target === "strokes") {
      const current = layer[target]
      const style = target === "fills" ? layer.fillStyleId : layer.strokeStyleId
      if (style || !Array.isArray(current) || current.length !== 1 || current[0].type !== "SOLID")
        throw new Error("Choose one solid, unstyled paint on " + layer.name)
      const first: Paint = current[0]
      const previous = first.boundVariables?.color?.id
      rows.push({ id: layer.id, layer: layer.name, field: target, previous, before: first })
      if (previous === v.id) continue
      const next = api.setBoundVariableForPaint(first, "color", v)
      edits.push({ apply: () => { layer[target] = [next] }, undo: () => { layer[target] = current } })
      continue
    }
    const fields: Field[] = target === "padding" ? ["paddingTop", "paddingRight", "paddingBottom", "paddingLeft"] : [target]
    if (target !== "cornerRadius" && (!layer.layoutMode || layer.layoutMode === "NONE"))
      throw new Error("Auto layout is required on " + layer.name)
    for (const field of fields) {
      const before = (layer as unknown as Record<string, unknown>)[field]
      if (typeof before !== "number") throw new Error("Unsupported or mixed " + field + " on " + layer.name)
      const previous = layer.boundVariables?.[field]?.id
      const old = previous && byId.get(previous)
      if (previous && !old) throw new Error("Cannot replace a remote binding on " + layer.name)
      rows.push({ id: layer.id, layer: layer.name, field, previous, before })
      if (previous === v.id) continue
      edits.push({
        apply: () => layer.setBoundVariable(field, v),
        undo: () => {
          layer.setBoundVariable(field, old || null)
          if (!old) (layer as unknown as Record<string, number>)[field] = before
        },
      })
    }
  }
  const state = JSON.stringify([v.id, v.name, v.valuesByMode, rows])
  if (approved !== undefined) {
    if (approved !== state) throw new Error("The variable or selection changed. Preview the binding again.")
    const rollback: (() => void)[] = []
    try {
      for (const edit of edits) { edit.apply(); rollback.push(edit.undo) }
    } catch (error) {
      for (const undo of rollback.reverse()) undo()
      throw error
    }
  }
  return { state, detail: { name: v.name, count: edits.length, target, layers: rows.map(row => ({
    layer: row.layer, field: row.field, previous: row.previous && (byId.get(row.previous)?.name ?? row.previous),
  })) } }
}
