import { basename } from "node:path"
import { asStudio, exchange, fromLegacy } from "../tokens/exchange.js"
import { figmaLibrary, figmaPlan } from "../tokens/figma.js"
import { experiments } from "../tokens/project.js"
import { expandRecipe } from "../tokens/recipes.js"
import { previewValue } from "../tokens/references.js"
import { reviewContext, verifyReview } from "./review.js"
import { json, invalid } from "../tokens/paths.js"
import { emitColorTokens } from "../tokens/emit-json.js"
import { withColorTheme } from "../tokens/define.js"
import { buildPalette } from "../tokens/palette.js"
import { emitDesign } from "../tokens/emit-design.js"
import { watchFile, unwatchFile } from "node:fs"
import { promoteSource, promotedId } from "./promotion.js"
import { loadFlow, type FlowPlayer } from "./flow.js"
import { createInterface } from "node:readline"
import { watchSources } from "./watch.js"
import { StudioSession } from "./session.js"
import { command, startLive, view, type Command, type Selection } from "./live.js"
import { branchInfo, checkpoint, forkBranch, integrate } from "./branches.js"

const studio = new StudioSession(process.argv[2] ?? process.cwd(), true)
const selection: Selection = { index: 0 }
process.stdout.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code !== "EPIPE") throw error
})
const send = (message: unknown) => process.stdout.write(JSON.stringify(message) + "\n")
let player: FlowPlayer | undefined
let playRevision = ""
let watchingDrawing = false
function snapshot() {
  const state = view(studio, selection)
  if (!watchingDrawing) return state
  try {
    return { ...state, drawing: studio.drawing.view("local") }
  } catch (error) {
    return { ...state, drawingError: (error as Error).message }
  }
}
let queue = Promise.resolve()
function run<T>(work: () => Promise<T>) {
  const result = queue.then(work)
  queue = result.then(
    () => {},
    () => {},
  )
  return result
}
function enqueue(work: () => Promise<void>, request?: string) {
  void run(work).catch((error) => {
    send({ ...(studio.revision ? snapshot() : {}), request, error: (error as Error).message })
    scheduleTargets()
  })
}
let sourceTimer: NodeJS.Timeout, targetTimer: NodeJS.Timeout
let watcher: ReturnType<typeof watchSources> | undefined
let live: Awaited<ReturnType<typeof startLive>> | undefined
let closed = false
function changed() {
  watcher?.update()
  send(snapshot())
  live?.notify()
  scheduleTargets()
}
function scheduleTargets() {
  if (closed || !studio.targetsPending) return
  clearTimeout(targetTimer)
  targetTimer = setTimeout(
    () =>
      enqueue(async () => {
        if (studio.targetsPending) {
          studio.flushTargets()
          send(snapshot())
          live?.notify()
        }
      }),
    500,
  )
}
function scheduleSources() {
  if (closed) return
  clearTimeout(sourceTimer)
  sourceTimer = setTimeout(
    () =>
      enqueue(async () => {
        if (await studio.refresh()) changed()
        watcher?.update()
      }),
    140,
  )
}
enqueue(async () => {
  try {
    await studio.refresh()
    changed()
  } finally {
    if (!closed) watcher = watchSources(studio, scheduleSources)
  }
})
createInterface({ input: process.stdin })
  .on("line", (line) => {
    let req: Command
    try {
      req = JSON.parse(line)
    } catch {
      send({ error: "Invalid Studio command" })
      return
    }
    enqueue(async () => {
      if (req.op === "reviewContext" || req.op === "verifyReview") {
        await studio.refresh()
        const options = { all: req.all, primary: req.primary }
        const result = req.op === "reviewContext" ? reviewContext(studio, options) : verifyReview(studio, options)
        send({ request: req.request, reviewDocument: json(result) })
        return
      }
      if (req.op === "compareComponents") {
        const wanted = req.previews ?? (req.components ?? []).map(component => ({ component, index: 0 }))
        send({ comparison: studio.compareComponents(wanted), request: req.request })
        return
      }
      if (req.op === "pageSample") {
        const component = studio.components.find(c => c.ir.id === req.selected)
        const sample = component?.compositions[req.index ?? 0]
        if (!sample) throw new Error("Unknown composition")
        send({ sampleKey: req.selected + "/" + (req.index ?? 0), sampleProps: sample.props, request: req.request })
        return
      }
      if (req.op === "previewSeed") {
        const token = req.token
        if (token?.action !== "update" || token.group !== "seeds" || typeof token.value !== "string")
          throw new Error("Expected a seed color")
        send({ request: req.request, seedImpact: await studio.previewSeed(req.revision ?? "", token.name, token.value) })
        return
      }
      if (req.op === "libraryPreview") {
        try {
          const recipe = req.edits?.[0]
          if (!studio.active || req.edits?.length !== 1 || req.revision !== studio.revision)
            invalid("Select an input from the current token library")
          const graph = studio.active.graph
          const recipePreview = recipe?.action === "create" ? [previewValue(graph, recipe)] :
            recipe?.action === "graph" || recipe?.action === "generate" ? expandRecipe(graph, recipe).map(row => row.preview)
            : invalid("Expected a value, graph or scale to preview")
          send({ request: req.request, recipePreview })
        } catch (error) {
          // A half-entered expression should never serialize the entire canvas.
          send({ request: req.request, error: (error as Error).message })
        }
        return
      }
      if (["libraryInspect", "libraryCheck", "libraryContext", "libraryEdit", "libraryExport"].includes(req.op)) {
        await studio.refresh()
        if (!experiments(studio.config).tokenStudio) invalid("Enable experiments.tokenStudio")
        if (req.op === "libraryExport") {
          const active = studio.active
          if (req.theme && (active || !Object.hasOwn(studio.def.themes ?? {}, req.theme))) invalid("Unknown theme")
          const legacy = req.theme ? withColorTheme(studio.def, req.theme) : studio.def
          const name = basename(studio.root)
          let document: unknown
          let filename: string
          switch (req.name) {
            case "dtcg":
            case "resolved":
              document = exchange(active?.graph ?? fromLegacy(legacy), req.name === "resolved")
              filename = req.name === "dtcg" ? "library.tokens.json" : "resolved.tokens.json"
              break
            case "tokens-studio":
              if (!active) invalid("Choose a JSON token library")
              document = asStudio(active.lib, active.graph, !!req.all)
              filename = "tokens-studio.json"
              break
            case "figma":
              document = active ? figmaLibrary(name, active.lib, req.all ? active.lib.combinations() : [active.graph.context])
                : figmaPlan(name, [{ name: req.theme || "Default", context: {}, graph: fromLegacy(legacy) }])
              filename = "loom.figma.json"
              break
            default: invalid("Unknown token export")
          }
          send({ request: req.request, libraryDocument: json(document), filename })
          return
        }
        if (req.op === "libraryCheck") {
          send({ request: req.request, libraryCheck: studio.checkLibrary(!!req.all) })
          return
        }
        if (req.op === "libraryEdit") {
          const review = await studio.editLibrary(req.revision ?? "", req.edits ?? [], req.apply)
          if (req.apply === undefined) {
            send({ request: req.request, tokenReview: review })
            return
          }
        }
        if (req.op === "libraryContext") await studio.chooseContext(req.context ?? {})
        const edit = req.op === "libraryEdit" && req.apply ? req.edits?.[0] : undefined
        const destination = edit?.action === "renameGroup" ? { group: edit.to } :
          edit?.action === "graph" ? { group: edit.to, path: edit.to + "." + edit.nodes[0]!.name } :
          edit?.action === "generate" ? { group: edit.to, path: edit.to + "." + edit.steps[0]!.name } :
          edit?.action === "rename" ? { path: edit.to } : edit?.action === "create" ? { path: edit.path } : undefined
        send({ ...snapshot(), request: req.request, libraryReport: { ...studio.libraryReport(), revision: studio.revision, destination } })
        watcher?.update()
        if (req.op !== "libraryInspect") live?.notify()
        scheduleTargets()
        return
      }
      if (req.op === "exportColors") {
        await studio.refresh()
        if (req.name && !Object.hasOwn(studio.def.themes ?? {}, req.name)) throw new Error("Unknown theme: " + req.name)
        const def = req.name ? withColorTheme(studio.def, req.name) : studio.def
        send({ colorDocument: emitColorTokens(def, buildPalette(def)), request: req.request })
        return
      }
      if (req.op === "exportDesign") {
        await studio.refresh()
        if (req.name && !Object.hasOwn(studio.def.themes ?? {}, req.name)) invalid("Unknown theme " + req.name)
        const def = req.name ? withColorTheme(studio.def, req.name) : studio.def
        send({ designDocument: emitDesign(basename(studio.root), def, req.primary ?? studio.active?.lib.options.primary),
          request: req.request })
        return
      }
      if (req.op === "previewPromotion") {
        const name = req.name ?? ""
        if (!/^[A-Z][A-Za-z0-9]*$/.test(name) || !req.promotion)
          throw new Error("Choose a component name and layers")
        send({ promotionSource: promoteSource(name, promotedId(name), req.promotion, studio.def), request: req.request })
        return
      }
      if (["playStart", "playPress", "playLink", "playBack", "playForward", "pageMove", "pageWire", "editPage", "previewPage"].includes(req.op)) {
        try {
          let screen = req.selected
          if (req.op === "editPage" || req.op === "previewPage") {
            if (!req.page) throw new Error("Missing page edit")
            const draft = await studio.editPage(req.revision ?? "", screen ?? "", req.page, req.op === "previewPage", req.ownerVersion)
            if (req.op === "previewPage") {
              send({ candidate: draft.candidate, request: req.request })
              return
            }
            screen = draft.screen
          }
          const pageEdit = req.op === "editPage" || req.op === "pageMove" || req.op === "pageWire"
          if (pageEdit && req.op !== "editPage") {
            if (req.op === "pageWire" && !req.wire) throw new Error("Missing connection")
            await studio.editBlock(req.revision ?? "", req.selected ?? "", req.name ?? "",
              req.op === "pageMove" ? { kind: "move", offset: req.index ?? 0 } : { ...req.wire!, kind: "wire" })
          }
          if (req.op === "playStart" || pageEdit) {
            player = undefined
            player = loadFlow(studio.root, studio.components)
            playRevision = studio.revision
          }
          if (!player || playRevision !== studio.revision) throw new Error("Source changed. Restart the prototype.")
          const playback = req.op === "playStart" || pageEdit
            ? (screen && player.hasScreen(screen) ? player.selectScreen(screen) : player.view())
            : req.op === "playBack" || req.op === "playForward" ? player.travel(req.op === "playBack" ? "back" : "forward")
            : req.op === "playLink" ? player.open(req.name ?? "") : player.press(req.name ?? "")
          send({ ...(pageEdit ? snapshot() : {}), playback, request: req.request })
        } catch (error) {
          send({ playError: (error as NodeJS.ErrnoException).code === "ENOENT"
            ? "Create the first page in Pages to start this flow." : (error as Error).message, request: req.request })
        }
        return
      }
      let extra: Record<string, unknown> = {}
      switch (req.op) {
        case "watchDrawing":
          watchingDrawing = req.name === "on"
          break
        case "startLive":
          if (!live) {
            live = await startLive(studio, run, changed)
            watchFile(studio.drawing.path, { interval: 500, persistent: false }, () => {
              if (!closed && live) {
                if (watchingDrawing) send(snapshot())
                live.notify()
              }
            })
          }
          extra = { invite: live.invite }
          break
        case "stopLive":
          unwatchFile(studio.drawing.path)
          watchingDrawing = false
          live?.close()
          live = undefined
          extra = { invite: "" }
          break
        case "branches":
          extra = { branches: branchInfo(studio.root) }
          break
        case "checkpoint":
        case "fork":
        case "integrate": {
          await studio.refresh()
          if (req.revision !== studio.revision)
            throw new Error("Project changed. Review the current revision before branching.")
          if (req.op === "checkpoint") checkpoint(studio, req.name ?? "")
          if (req.op === "fork") extra.checkout = forkBranch(studio, req.name ?? "")
          if (req.op === "integrate") {
            integrate(studio.root, req.name ?? "")
            await studio.refresh(true)
            live?.notify()
          }
          extra.branches = branchInfo(studio.root)
          break
        }
        default:
          await command(studio, req, selection)
          if (req.op !== "select") live?.notify()
      }
      watcher?.update()
      send({ ...snapshot(), ...extra, request: req.request })
      if (req.op !== "select") scheduleTargets()
    }, req.request)
  })
  .on("close", () => {
    closed = true
    watcher?.close()
    unwatchFile(studio.drawing.path)
    live?.close()
    clearTimeout(sourceTimer)
    clearTimeout(targetTimer)
    void queue.then(() => {
      live?.close()
      studio.flushTargets()
    })
  })
