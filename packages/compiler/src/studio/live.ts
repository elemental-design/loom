import type { PageEdit, FlowAction } from "./flow.js"
import { LiveAssets } from "./live-assets.js"
import { commandSchema } from "./protocol.js"
import { isDeepStrictEqual } from "node:util"
import type { DrawingEdit } from "./live-drawing.js"
import { createHash, randomBytes, timingSafeEqual } from "node:crypto"
import { createServer, type ServerResponse } from "node:http"
import { readFileSync, realpathSync } from "node:fs"
import { resolve } from "node:path"
import type { StudioSession } from "./session.js"
import type { TokenEdit } from "./token-editor.js"
import type { Edit } from "./edits.js"
import type { Promotion } from "./promotion.js"

export interface Command {
  theme?: string
  context?: import("../tokens/sets.js").Context
  edits?: import("../tokens/mutations.js").LibraryEdit[]
  apply?: string
  all?: boolean
  primary?: string
  previews?: { component: string; index: number }[]
  components?: string[]
  page?: PageEdit
  wire?: { event: string; action: FlowAction | null }
  ownerVersion?: string
  expectedToken?: unknown
  request?: string
  op: string
  selected?: string
  index?: number
  revision?: string
  owner?: string
  drawing?: DrawingEdit
  edit?: Edit
  token?: TokenEdit
  name?: string
  screen?: boolean
  promotion?: Promotion
}
export interface Selection {
  selected?: string
  index: number
}
export function view(s: StudioSession, selection: Selection, actor = "local") {
  return s.components.length
    ? { state: s.state(selection.selected, selection.index, actor) }
    : { empty: s.emptyState(actor) }
}
const edits = [
  "variation",
  "property",
  "instance",
  "insert",
  "draw",
  "resize",
  "axis",
  "action",
  "remove",
  "earlier",
  "later",
  "move",
  "argument",
]
export async function command(s: StudioSession, req: Command, selection: Selection, actor = "local") {
  const owner = req.owner ?? ""
  let rev = req.revision ?? ""
  if (req.op === "edit" || req.op === "token") {
    await s.refresh()
    if (rev !== s.revision && rev) {
      if (req.op === "edit" && req.ownerVersion && req.ownerVersion === s.ownerVersions[owner])
        rev = s.revision
      if (req.op === "token" && req.token && req.token.group !== "collections" && req.token.action !== "batch" && req.token.action !== "retarget" && Object.hasOwn(req, "expectedToken")) {
        const current = s.def[req.token.group]?.[req.token.name] ?? null
        if (isDeepStrictEqual(current, req.expectedToken)) rev = s.revision
      }
    }
  }
  switch (req.op) {
    case "select":
      selection.selected = req.selected
      selection.index = req.index ?? 0
      break
    case "sketch":
    case "sketchUndo":
    case "sketchRedo":
      s.drawing.apply(actor, req.op, req.drawing)
      break
    case "create":
      selection.selected = await s.addComponent(owner, req.name ?? "", rev, req.screen, req.promotion, actor)
      selection.index = 0
      break
    case "token":
      if (!req.token) throw new Error("Missing token edit")
      await s.editToken(rev, req.token, actor)
      break
    case "edit":
      if (!req.edit || !edits.includes(req.edit.op)) throw new Error("Unknown layer edit")
      await s.change(rev, owner, req.edit, actor)
      if (req.edit.op === "variation") {
        const name = req.edit.name.trim()
        selection.selected = owner
        selection.index = s.components
          .find((c) => c.ir.id === owner)!
          .compositions.findIndex((c) => c.name === name)
      }
      break
    case "undo":
    case "redo":
      await s.refresh()
      if (rev && rev !== s.revision) throw new Error("Source changed on disk. Refresh and retry.")
      await s.history(req.op === "redo", actor)
      break
    case "reload":
      await s.refresh(true)
      s.flushTargets()
      break
    case "save":
      await s.refresh()
      s.flushTargets()
      break
    default:
      throw new Error("Unknown Studio command")
  }
}
export async function startLive(
  s: StudioSession,
  run: <T>(work: () => Promise<T>) => Promise<T>,
  changed: () => void,
) {
  const secret = randomBytes(32).toString("base64url")
  const assets = new LiveAssets(s.root)
  const clients = new Set<ServerResponse>()
  const actors = new Set<string>()
  const receipts = new Map<string, { digest: string; result: Promise<Selection & { revision: string }> }>()
  let sequence = 0
  let stopped = false
  const notify = () => {
    sequence++
    for (const client of clients) {
      if (client.writableLength > 65536) client.destroy()
      else client.write("data: " + sequence + "\n\n")
    }
  }
  const server = createServer(async (req, res) => {
    const json = (status: number, value: unknown) => {
      res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" })
      res.end(JSON.stringify(value))
    }
    try {
      const auth = Buffer.from(req.headers.authorization ?? "")
      const expected = Buffer.from("Bearer " + secret)
      if (auth.length !== expected.length || !timingSafeEqual(auth, expected))
        return json(401, { error: "Invalid session invitation" })
      const url = new URL(req.url ?? "/", "http://localhost")
      if (url.pathname === "/v1/schema" && req.method === "GET") return json(200, commandSchema)
      if (url.pathname === "/v1" && req.method === "GET")
        return json(200, {
          version: 1,
          schema: "GET /v1/schema",
          state: "GET /v1/state?selected=<component>&index=<composition>",
          events: "GET /v1/events",
          comparison: "POST /v1/comparison",
          seedImpact: "GET /v1/seed-impact?revision=<revision>&name=<seed>&hex=<color>",
          command: "POST /v1/commands",
          operations: [
            "edit",
            "token",
            "create",
            "undo",
            "redo",
            "sketch",
            "sketchUndo",
            "sketchRedo",
            "save",
          ],
          edits,
          actor: "A private UUID in X-Loom-Actor",
          concurrency: "Supply the observed revision and a unique request UUID for each command",
        })
      const actor = req.headers["x-loom-actor"]
      if (typeof actor !== "string" || !/^[0-9a-f-]{36}$/i.test(actor))
        return json(400, { error: "Supply a UUID in X-Loom-Actor" })
      if (!actors.has(actor) && actors.size >= 128)
        return json(429, { error: "Session participant limit reached" })
      actors.add(actor)
      if (url.pathname === "/v1/events" && req.method === "GET") {
        if (clients.size >= 128) return json(429, { error: "Too many subscriptions" })
        res.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-store",
          "X-Accel-Buffering": "no",
        })
        res.write("data: " + sequence + "\n\n")
        clients.add(res)
        res.on("close", () => clients.delete(res))
        return
      }
      if (url.pathname === "/v1/thumbnail" && req.method === "GET") {
        const bytes = await assets.thumbnail(
          url.searchParams.get("key") ?? "",
          Number(url.searchParams.get("pixels")),
        )
        res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "private, max-age=86400" })
        res.end(bytes)
        return
      }
      if (url.pathname === "/v1/seed-impact" && req.method === "GET") {
        const revision = url.searchParams.get("revision"), name = url.searchParams.get("name"), hex = url.searchParams.get("hex")
        if (!revision || !name || !hex) return json(400, { error: "Supply the source revision, seed name and proposed hex" })
        const seedImpact = await run(() => s.previewSeed(revision, name, hex))
        return json(200, { seedImpact })
      }
      if (url.pathname === "/v1/state" && req.method === "GET") {
        const snapshot = view(
          s,
          {
            selected: url.searchParams.get("selected") ?? undefined,
            index: Number(url.searchParams.get("index") ?? 0),
          },
          actor,
        )
        const drawing = url.searchParams.get("drawing") === "1" ? { drawing: s.drawing.view(actor) } : {}
        if (!snapshot.state) return json(200, { ...snapshot, ...drawing })
        const outputSources: Record<string, string> = {}
        if (url.searchParams.get("outputs") === "1")
          for (const [name, path] of Object.entries(snapshot.state.outputs)) {
            const file = realpathSync(resolve(s.root, path))
            if (file.startsWith(s.root + "/")) outputSources[name] = readFileSync(file, "utf8")
          }
        const imageAssets =
          url.searchParams.get("assets") === "1" ? await assets.catalog(snapshot.state.scene) : undefined
        return json(200, { state: { ...snapshot.state, root: "", outputSources, imageAssets }, ...drawing })
      }
      if (!["/v1/commands", "/v1/comparison"].includes(url.pathname) || req.method !== "POST")
        return json(404, { error: "Unknown endpoint" })
      let size = 0
      const chunks: Buffer[] = []
      for await (const chunk of req) {
        size += chunk.length
        if (size > 1024 * 1024) return json(413, { error: "Command too large" })
        chunks.push(chunk)
      }
      const body = Buffer.concat(chunks)
      const data: Command = JSON.parse(body.toString("utf8"))
      if (url.pathname === "/v1/comparison") {
        if (!Array.isArray(data?.previews) || data.previews.some(p =>
          !p || typeof p.component !== "string" || !Number.isSafeInteger(p.index) || p.index < 0))
          return json(400, { error: "Supply component IDs and composition indices" })
        if (typeof data.revision !== "string" || data.revision !== s.revision)
          return json(409, { error: "Project changed. Refresh the comparison." })
        const previews = s.compareComponents(data.previews)
        const comparison = []
        for (const preview of previews) comparison.push({ ...preview, imageAssets: await assets.catalog(preview.scene) })
        return json(200, { comparison })
      }
      if (
        !["edit", "token", "create", "undo", "redo", "sketch", "sketchUndo", "sketchRedo", "save"].includes(
          data.op,
        ) ||
        typeof data.revision !== "string" ||
        !data.revision ||
        typeof data.request !== "string" ||
        !/^[a-zA-Z0-9_-]{1,100}$/.test(data.request)
      )
        return json(400, {
          error: "Expected a versioned edit, token, create, undo or redo command with a request ID",
        })
      const key = actor + ":" + data.request
      const digest = createHash("sha256").update(body).digest("hex")
      let receipt = receipts.get(key)
      if (receipt && receipt.digest !== digest)
        return json(409, { error: "Request ID already used for a different command" })
      if (!receipt) {
        const result = run(async () => {
          if (stopped) throw new Error("Session ended")
          const selection = { selected: data.selected, index: data.index ?? 0 }
          await command(s, data, selection, actor)
          changed()
          return { ...selection, revision: s.revision }
        })
        receipt = { result, digest }
        receipts.set(key, receipt)
        if (receipts.size > 1024) receipts.delete(receipts.keys().next().value!)
      }
      return json(200, await receipt.result)
    } catch (error) {
      const message = (error as Error).message
      if (!res.headersSent)
        json(/changed on disk|changed\. Reload|Request ID/i.test(message) ? 409 : 422, {
          error: message,
          revision: s.revision,
        })
    }
  })
  await new Promise<void>((ok, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject)
      ok()
    })
  })
  const address = server.address()
  if (!address || typeof address === "string") throw new Error("Session could not listen")
  const heartbeat = setInterval(() => {
    for (const c of clients) c.write(": heartbeat\n\n")
  }, 15000)
  return {
    invite: "http://127.0.0.1:" + address.port + "/#" + secret,
    notify,
    close() {
      stopped = true
      clearInterval(heartbeat)
      for (const c of clients) c.end()
      server.close()
      server.closeAllConnections()
      for (const actor of actors) s.forgetActor(actor)
    },
  }
}
