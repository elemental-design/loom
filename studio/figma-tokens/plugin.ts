import { syncStyles, type StyleHost } from "./styles.js"
import { bindSelection, choices, type BindingHost, type Layer, type Target } from "./bindings.js"
import { exportCollection, preview, publish, type Plan } from "./variables.js"

declare const __html__: string
declare const figma: StyleHost & {
  variables: BindingHost
  currentPage: { selection: readonly Layer[] }
  showUI(html: string, options: { width: number; height: number; themeColors: boolean }): void
  ui: { onmessage?: (message: Message) => void; postMessage(message: unknown): void }
  commitUndo(): void
}

type Message = { op: "styles"; data: string; mode: number; font: string } | { op: "applyStyles" } |
  { op: "variables" } | { op: "bind"; id: string; target: Target } | { op: "confirm" } |
  { op: "list" } | { op: "preview"; data: string } | { op: "apply" } |
  { op: "export"; id: string; floats: "dimension" | "number" }

figma.showUI(__html__, { width: 468, height: 565, themeColors: true })
let pending: { plan: Plan; state: string } | undefined
let binding: { id: string; target: Target; state: string } | undefined
let styling: { plan: Plan; mode: number; font: string; state: string } | undefined
let busy = false
figma.ui.onmessage = async (message: Message) => {
  if (busy) return
  busy = true
  const approved = pending
  const reviewed = binding
  const styles = styling
  styling = undefined
  binding = undefined
  pending = undefined
  try {
    switch (message.op) {
      case "styles": {
        const plan = JSON.parse(message.data) as Plan
        const { review, state } = await syncStyles(figma, plan, message.mode, message.font)
        styling = { plan, mode: message.mode, font: message.font, state }
        figma.ui.postMessage({ op: "styles", review })
        break
      }
      case "applyStyles": {
        if (!styles) throw new Error("Review local styles first")
        const { review } = await syncStyles(figma, styles.plan, styles.mode, styles.font, styles.state)
        figma.commitUndo()
        figma.ui.postMessage({ op: "styled", review })
        break
      }
      case "variables":
        figma.ui.postMessage({ op: "variables", choices: await choices(figma.variables) })
        break
      case "bind": {
        const { state, detail } = await bindSelection(figma.variables, () => figma.currentPage.selection, message.id, message.target)
        binding = { id: message.id, target: message.target, state }
        figma.ui.postMessage({ op: "bind", detail })
        break
      }
      case "confirm": {
        if (!reviewed) throw new Error("Preview the binding first.")
        const { detail } = await bindSelection(figma.variables, () => figma.currentPage.selection,
          reviewed.id, reviewed.target, reviewed.state)
        figma.commitUndo()
        figma.ui.postMessage({ op: "bound", detail })
        break
      }
      case "list": {
        const collections = await figma.variables.getLocalVariableCollectionsAsync()
        figma.ui.postMessage({ op: "list", collections: collections.map(c => ({ id: c.id, name: c.name })) })
        break
      }
      case "preview": {
        const plan = JSON.parse(message.data) as Plan
        const { review, state } = await preview(figma.variables, plan)
        pending = { plan, state }
        figma.ui.postMessage({ op: "preview", review })
        break
      }
      case "apply": {
        if (!approved) throw new Error("Review the plan first")
        const review = await publish(figma.variables, approved.plan, approved.state)
        figma.commitUndo()
        figma.ui.postMessage({ op: "applied", review })
        break
      }
      case "export": {
        const result = await exportCollection(figma.variables, message.id, message.floats)
        figma.ui.postMessage({ op: "export", result })
        break
      }
      default: throw new Error("Unknown token operation")
    }
  } catch (error) {
    figma.ui.postMessage({ op: "error", message: (error as Error).message })
  } finally { busy = false }
}
