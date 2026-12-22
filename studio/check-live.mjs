// Exercise the packaged stdio bridge, the same path used by a second Studio window.
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import { EventEmitter, once } from "node:events"
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { createInterface } from "node:readline"
import { fileURLToPath } from "node:url"

const studio = dirname(fileURLToPath(import.meta.url))
const runtime = join(studio, "build/Loom Studio.app/Contents/Resources/runtime")
const project = mkdtempSync(join(tmpdir(), "loom-packaged-live-"))
const clients = []
function client(entry, args = []) {
  const child = spawn(join(runtime, "node"), [join(runtime, entry), ...args], {
    stdio: ["pipe", "pipe", "inherit"],
  })
  const exit = once(child, "exit")
  const events = new EventEmitter()
  let latest
  createInterface({ input: child.stdout }).on("line", (line) => {
    const data = JSON.parse(line)
    if (data.state) latest = data
    events.emit("message", data)
  })
  function wait(matches, label = String(matches)) {
    if (latest && matches(latest)) return Promise.resolve(latest)
    return new Promise((ok, reject) => {
      const timeout = setTimeout(() => {
        events.off("message", check)
        reject(
          new Error(
            "Timed out waiting for " +
              label +
              "; last selection " +
              latest?.state?.selected +
              ", radius " +
              latest?.state?.radius?.lg +
              ", errors " +
              JSON.stringify(latest?.state?.errors),
          ),
        )
      }, 15000)
      function check(message) {
        if (matches(message)) {
          clearTimeout(timeout)
          events.off("message", check)
          ok(message)
        }
      }
      events.on("message", check)
    })
  }
  const instance = {
    child,
    exit,
    wait,
    async send(command) {
      const request = randomUUID(),
        response = wait((message) => message.request === request, command.op)
      child.stdin.write(JSON.stringify({ ...command, request }) + "\n")
      const result = await response
      if (result.error) throw new Error(result.error)
      return result
    },
  }
  clients.push(instance)
  return instance
}
try {
  cpSync(join(studio, "starter"), project, { recursive: true })
  // A real PNG tests restricted asset lookup, image metadata and visible-size thumbnail transfer.
  mkdirSync(join(project, "public"))
  writeFileSync(
    join(project, "public", "pixel.png"),
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAEAAAAAgCAIAAAAt/+nTAAAATklEQVR4nO3PUQkAIBTAwBfWLOYwqiH8OITBAtxmnf11wwUNaEEDWtCAFjSgBQ1oQQNa0IAWNKAFDWhBA1rQgBY0oAUNaEEDWtCAFjx2AbxUULXKx4t4AAAAAElFTkSuQmCC",
      "base64",
    ),
  )
  writeFileSync(
    join(project, "components", "Photo.loom.tsx"),
    'import { Image } from "@loom/primitives"\nexport const loom = { id: "cmp_photo", version: "1.0.0" } as const\nexport function Photo() { return <Image src="/pixel.png" width={24} height={24} /> }\n',
  )
  const host = client("worker.mjs", [project])
  await host.wait((x) => x.state)
  const { invite } = await host.send({ op: "startLive" })
  const first = client("join.mjs"),
    second = client("join.mjs")
  await Promise.all([first, second].map((c) => c.send({ op: "connect", invite })))
  await first.send({ op: "watchOutputs", name: "on" })
  const selection = await first.send({ op: "select", selected: "cmp_rail_pass", index: 0 })
  await second.send({ op: "select", selected: "cmp_trip_screen", index: 0 })
  await first.send({
    op: "token",
    revision: selection.state.revision,
    token: { action: "update", group: "radius", name: "lg", value: 22 },
  })
  await second.wait((x) => x.state?.selected === "cmp_trip_screen" && x.state.radius.lg === 22)
  await host.wait((x) => x.state?.radius.lg === 22)
  const done = await first.wait((x) => x.state?.radius.lg === 22 && x.state.outputSources?.Compose)
  await first.send({ op: "undo", revision: done.state.revision })
  await second.wait((x) => x.state?.radius.lg === 16)
  const sketch = await first.send({ op: "watchDrawing", name: "on" })
  await second.send({ op: "watchDrawing", name: "on" })
  const shape = {
    id: randomUUID().toUpperCase(),
    kind: "Rectangle",
    name: "Card",
    x: 30,
    y: 20,
    width: 120,
    height: 80,
    fill: "#aa3366",
    stroke: "#111111",
    strokeWidth: 0,
    text: "",
    fontSize: 16,
  }
  await first.send({
    op: "sketch",
    revision: sketch.drawing.revision,
    drawing: { changes: [{ before: null, after: shape }] },
  })
  await second.wait((x) => x.drawing?.shapes?.some((item) => item.id === shape.id))
  assert.equal(JSON.parse(readFileSync(join(project, "loom.prototype.json"))).shapes[0].x, 30)
  await first.send({ op: "sketchUndo", revision: sketch.drawing.revision })
  await second.wait((x) => x.drawing?.shapes?.length === 0)
  const photo = await second.send({ op: "select", selected: "cmp_photo", index: 0 })
  const asset = photo.state.imageAssets["/pixel.png"]
  assert.equal(asset.width, 64)
  const thumb = second.wait((x) => typeof x.thumbnail === "boolean")
  second.child.stdin.write(JSON.stringify({ op: "thumbnail", selected: asset.key, index: 16 }) + "\n")
  assert.equal((await thumb).thumbnail, true)
  assert.equal(readFileSync(join(photo.state.root, asset.key + "-16.png")).readUInt32BE(16), 16)
  // Replacing source externally must propagate through the host's file watcher.
  const path = join(project, "loom.tokens.ts")
  writeFileSync(path, readFileSync(path, "utf8").replace("lg: 16", "lg: 28"))
  await first.wait((x) => x.state?.radius.lg === 28)
  await second.wait((x) => x.state?.radius.lg === 28)
  console.log(
    "Packaged host and two guest bridges synchronized source edits, independent views, undo, drawing changes, generated code, raster thumbnails and an external file edit.",
  )
} finally {
  for (const c of clients.reverse()) c.child.stdin.end()
  await Promise.all(clients.map((c) => c.exit))
  rmSync(project, { recursive: true, force: true })
}
