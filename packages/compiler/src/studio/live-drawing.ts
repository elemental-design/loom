import { createHash } from "node:crypto"
import { lstatSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { isDeepStrictEqual } from "node:util"
import { commit } from "./edits.js"

interface Shape {
  groups?: { id: string; name: string }[]
  id: string
  kind: string
  [field: string]: unknown
}
interface Delta {
  before: Shape | null
  after: Shape | null
}
export interface DrawingEdit {
  changes: Delta[]
  order?: { before: string[]; after: string[] }
}
function valid(shape: Shape) {
  const finite = (key: string, min: number) =>
    typeof shape[key] === "number" && Number.isFinite(shape[key]) && shape[key] >= min && shape[key] <= 1e7
  return (
    shape &&
    Object.keys(shape).every((k) =>
      [
        "id",
        "kind",
        "name",
        "x",
        "y",
        "width",
        "height",
        "fill",
        "stroke",
        "strokeWidth",
        "text",
        "fontSize",
        "groups",
        "points",
      ].includes(k),
    ) &&
    /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(shape.id) &&
    ["Rectangle", "Ellipse", "Text", "Pen"].includes(shape.kind) &&
    ["name", "text", "fill", "stroke"].every((k) => typeof shape[k] === "string") &&
    [shape.fill, shape.stroke].every((c) => /^#[0-9a-f]{6}$/i.test(String(c))) &&
    (shape.groups === undefined || (Array.isArray(shape.groups) && shape.groups.length <= 128 && shape.groups.every(g =>
      g && typeof g.name === "string" && g.name.length > 0 && typeof g.id === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(g.id)))) &&
    (shape.kind === "Pen" ? Array.isArray(shape.points) && shape.points.length >= 2 && shape.points.length <= 8192 &&
      shape.points.every(p => Array.isArray(p) && p.length === 2 && p.every(n => typeof n === "number" && n >= 0 && n <= 1))
      : shape.points === undefined) &&
    finite("x", -1e7) &&
    finite("y", -1e7) &&
    finite("width", 1) &&
    finite("height", 1) &&
    finite("fontSize", 1) &&
    finite("strokeWidth", 0)
  )
}
function verify(shapes: Shape[]) {
  if (
    !Array.isArray(shapes) ||
    !shapes.every(valid) ||
    new Set(shapes.map((s) => s.id.toLowerCase())).size !== shapes.length
  )
    throw new Error("Invalid prototype shapes")
  const leaves = new Set(shapes.map(s => s.id.toUpperCase()))
  const groups = new Map<string, { parent: string; name: string; last: number }>()
  shapes.forEach((shape, i) => {
    let parent = ""
    for (const group of shape.groups ?? []) {
      const id = group.id.toUpperCase()
      const prior = groups.get(id)
      if (leaves.has(id) || (prior && (prior.parent !== parent || prior.name !== group.name || prior.last !== i - 1)))
        throw new Error("Invalid prototype group hierarchy")
      groups.set(id, { parent, name: group.name, last: i })
      parent = id
    }
  })
}
function normalize(shape: Shape): Shape {
  const result = { ...shape, id: shape.id.toUpperCase() }
  if (shape.groups) result.groups = shape.groups.map(g => ({ ...g, id: g.id.toUpperCase() }))
  return result
}
export class LiveDrawing {
  readonly path: string
  private histories = new Map<string, { old: DrawingEdit[]; future: DrawingEdit[] }>()
  constructor(root: string) {
    this.path = join(root, "loom.prototype.json")
  }
  forget(actor: string) {
    this.histories.delete(actor)
  }
  private read() {
    const stat = lstatSync(this.path, { throwIfNoEntry: false })
    if (stat && !stat.isFile()) throw new Error("Prototype must be a regular file")
    const source = stat ? readFileSync(this.path, "utf8") : null
    const file = source === null ? { version: 1, shapes: [] } : JSON.parse(source)
    if (![1, 2, 3].includes(file.version)) throw new Error("Unsupported prototype version")
    verify(file.shapes)
    const revision = createHash("sha256")
      .update(source ?? "")
      .digest("hex")
    return {
      source,
      revision,
      shapes: (file.shapes as Shape[]).map(normalize),
    }
  }
  view(actor: string) {
    const { revision, shapes } = this.read()
    return {
      revision,
      shapes,
      undo: !!this.histories.get(actor)?.old.length,
      redo: !!this.histories.get(actor)?.future.length,
    }
  }
  apply(actor: string, op: string, edit?: DrawingEdit) {
    const history = this.histories.get(actor) ?? { old: [], future: [] }
    const stack = op === "sketchUndo" ? history.old : history.future
    const patch = op === "sketch" ? edit : stack.at(-1)
    if (!patch) {
      if (op === "sketch") throw new Error("Missing shape patch")
      return
    }
    if (!Array.isArray(patch.changes)) throw new Error("Expected shape changes")
    const { source, shapes } = this.read()
    const byId = new Map(shapes.map((s) => [s.id, s]))
    const seen = new Set<string>()
    for (const delta of patch.changes) {
      const before = delta.before && normalize(delta.before)
      const after = delta.after && normalize(delta.after)
      const id = (before ?? after)?.id
      if (!id || seen.has(id) || (before && after && before.id !== after.id) || (after && !valid(after)))
        throw new Error("Invalid shape change")
      if (!isDeepStrictEqual(before, byId.get(id) ?? null))
        throw new Error("Shape changed on disk. Review the latest drawing and retry.")
      seen.add(id)
      if (after) byId.set(id, after)
      else byId.delete(id)
    }
    const previousOrder = shapes.map((s) => s.id)
    let result = [...byId.values()]
    if (patch.order) {
      const before = patch.order.before.map((id) => id.toUpperCase()),
        after = patch.order.after.map((id) => id.toUpperCase())
      if (!isDeepStrictEqual(before, previousOrder)) throw new Error("Layer order changed on disk")
      if (
        !Array.isArray(after) ||
        after.length !== byId.size ||
        new Set(after).size !== byId.size ||
        !after.every((id) => byId.has(id))
      )
        throw new Error("Invalid stacking order")
      result = after.map((id) => byId.get(id)!)
    }
    verify(result)
    if (isDeepStrictEqual(result, shapes)) return
    const inverse: DrawingEdit = {
      changes: patch.changes.map(({ before, after }) => ({ before: after, after: before })),
    }
    // Undoing a removal or an explicit reorder must restore the original stacking position.
    if (patch.order || patch.changes.some((c) => !c.after))
      inverse.order = { before: result.map((s) => s.id), after: previousOrder }
    commit({
      path: this.path,
      before: source,
      after: JSON.stringify({ version: result.some(s => s.kind === "Pen") ? 3 : result.some(s => s.groups?.length) ? 2 : 1, shapes: result }, null, 2) + "\n",
    })
    if (op !== "sketch") stack.pop()
    if (op === "sketch") history.future.length = 0
    const target = op === "sketchUndo" ? history.future : history.old
    target.push(inverse)
    if (target.length > 80) target.shift()
    this.histories.set(actor, history)
  }
}
