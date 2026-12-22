import { randomUUID } from "node:crypto"
import { mkdtempSync, rmSync } from "node:fs"
import { writeFile, rename } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createInterface } from "node:readline"
import { setTimeout as sleep } from "node:timers/promises"
import type { Command, Selection } from "./live.js"

const actor = randomUUID()
const local = mkdtempSync(join(tmpdir(), "loom-live-view-"))
const abort = new AbortController()
let base: URL
let headers: Record<string, string>
let cursor: Selection = { index: 0 }
let revision = ""
let queue = Promise.resolve()
const pendingThumbnails = new Set<string>()
let pendingRefresh = false
let watchingDrawing = false
let watchingOutputs = false
const send = (value: unknown) => process.stdout.write(JSON.stringify(value) + "\n")
process.stdout.on("error", (e: NodeJS.ErrnoException) => {
  if (e.code !== "EPIPE") throw e
})
async function fetchHost(path: string, body?: Command, stream = false) {
  const signal = stream ? abort.signal : AbortSignal.any([abort.signal, AbortSignal.timeout(30000)])
  const response = await fetch(new URL(path, base), {
    headers,
    method: body ? "POST" : "GET",
    body: body && JSON.stringify(body),
    redirect: "error",
    signal,
  })
  if (!response.ok) {
    const error = (await response.json().catch(() => null)) as { error?: string } | null
    throw new Error(error?.error ?? "Session returned HTTP " + response.status)
  }
  return response
}
async function refresh(request?: string, error?: string) {
  const params = new URLSearchParams({
    index: String(cursor.index),
    outputs: watchingOutputs ? "1" : "0",
    assets: "1",
    drawing: watchingDrawing ? "1" : "0",
  })
  if (cursor.selected) params.set("selected", cursor.selected)
  const data = await (await fetchHost("/v1/state?" + params)).json()
  if (data.state) {
    data.state.root = local
    cursor = { selected: data.state.selected, index: data.state.index }
  }
  revision = (data.state ?? data.empty).revision
  send({ ...data, request, error })
}
function update() {
  if (pendingRefresh) return
  pendingRefresh = true
  queue = queue
    .then(async () => {
      pendingRefresh = false
      await refresh()
    })
    .catch((e) => {
      send({ error: e.message })
    })
}
async function subscribe() {
  let reconnecting = false
  while (!abort.signal.aborted) {
    try {
      const response = await fetchHost("/v1/events", undefined, true)
      if (!response.body) throw new Error("Missing session stream")
      reconnecting = false
      let partial = ""
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        partial += Buffer.from(chunk).toString("utf8")
        const lines = partial.split("\n")
        partial = lines.pop()!
        if (lines.some((line) => line.startsWith("data:"))) update()
      }
    } catch {
      /* Reconnect from the current full snapshot. */
    }
    if (abort.signal.aborted) return
    if (!reconnecting) send({ error: "Live session disconnected. Reconnecting…" })
    reconnecting = true
    await sleep(1000, undefined, { signal: abort.signal }).catch(() => {})
  }
}
createInterface({ input: process.stdin })
  .on("line", (line) => {
    let req: Command & { invite?: string }
    try {
      req = JSON.parse(line)
    } catch {
      send({ error: "Invalid Studio command" })
      return
    }
    if (req.op === "thumbnail" && base) {
      const key = req.selected ?? "",
        pixels = req.index ?? 0
      if (!/^[0-9a-f]{64}$/.test(key) || !Number.isInteger(pixels) || pixels < 16 || pixels > 8192) return
      const file = join(local, key + "-" + pixels + ".png")
      if (pendingThumbnails.has(file)) return
      pendingThumbnails.add(file)
      void fetchHost("/v1/thumbnail?key=" + key + "&pixels=" + pixels)
        .then(async (response) => {
          const tmp = file + "." + randomUUID()
          await writeFile(tmp, Buffer.from(await response.arrayBuffer()), { flag: "wx" })
          await rename(tmp, file)
          send({ thumbnail: true })
        })
        .catch(() => send({ thumbnail: false }))
        .finally(() => pendingThumbnails.delete(file))
      return
    }
    queue = queue
      .then(async () => {
        if (req.op === "connect") {
          const url = new URL(req.invite ?? "")
          if (
            !/^#[\w-]{43}$/.test(url.hash) ||
            url.username ||
            url.password ||
            !(
              url.protocol === "https:" ||
              (url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname))
            )
          )
            throw new Error("Use a Loom session invitation over HTTPS or a loopback address")
          headers = {
            Authorization: "Bearer " + url.hash.slice(1),
            "X-Loom-Actor": actor,
            "Content-Type": "application/json",
          }
          base = new URL(url.origin)
          await refresh(req.request)
          void subscribe()
          return
        }
        if (req.op === "compareComponents") {
          const response = await fetchHost("/v1/comparison", { ...req, revision: req.revision ?? revision })
          send({ ...await response.json(), request: req.request })
          return
        }
        if (req.op === "previewSeed") {
          const token = req.token
          if (token?.action !== "update" || token.group !== "seeds" || typeof token.value !== "string")
            throw new Error("Expected a seed color")
          const params = new URLSearchParams({ revision: req.revision ?? revision, name: token.name, hex: token.value })
          const response = await fetchHost("/v1/seed-impact?" + params)
          send({ ...await response.json(), request: req.request })
          return
        }
        if (req.op === "watchOutputs") watchingOutputs = req.name === "on"
        else if (req.op === "watchDrawing") watchingDrawing = req.name === "on"
        else if (req.op === "select") cursor = { selected: req.selected, index: req.index ?? 0 }
        else if (req.op !== "reload") {
          const body = {
            ...req,
            selected: cursor.selected,
            index: cursor.index,
            revision: req.revision ?? revision,
          }
          const response = await fetchHost("/v1/commands", body)
          cursor = (await response.json()) as Selection
        }
        await refresh(req.request)
      })
      .catch(async (e) => {
        if (base && req.op !== "connect") {
          try {
            await refresh(req.request, e.message)
            return
          } catch {}
        }
        send({ request: req.request, error: e.message })
      })
  })
  .on("close", () => {
    abort.abort()
    void queue.finally(() => rmSync(local, { recursive: true, force: true }))
  })
