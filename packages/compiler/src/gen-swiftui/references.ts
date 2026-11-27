import type { IRComponent, IRNode } from "../ir/types.js"
import { SwiftUIError } from "./common.js"

/** Validate even hidden references: recursive opaque SwiftUI body types cannot compile. */
export function validateReferences(root: IRComponent, components: ReadonlyMap<string, IRComponent>): void {
  const complete = new Set<string>()
  const path: IRComponent[] = []
  function visit(component: IRComponent): void {
    const cycle = path.findIndex(item => item.id === component.id)
    if (cycle !== -1) throw new SwiftUIError(`Recursive component reference: ${[...path.slice(cycle), component].map(item => item.name).join(" -> ")}`)
    if (complete.has(component.id)) return
    path.push(component)
    function walk(node: IRNode): void {
      if (node.kind === "component") {
        const target = components.get(node.ref)
        if (!target) throw new SwiftUIError(`Unknown component reference ${node.ref} (${node.name}, node ${node.id})`)
        visit(target)
      } else for (const child of node.children) walk(child)
    }
    walk(component.root)
    path.pop()
    complete.add(component.id)
  }
  visit(root)
}
