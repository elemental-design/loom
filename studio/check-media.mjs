import assert from "node:assert/strict"
import { spawn, execFileSync } from "node:child_process"
import { once } from "node:events"
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { createInterface } from "node:readline"
import { fileURLToPath } from "node:url"

const studio = dirname(fileURLToPath(import.meta.url))
const root = dirname(studio)
const runtime = join(studio, "build/Loom Studio.app/Contents/Resources/runtime")
const scratch = mkdtempSync(join(tmpdir(), "loom-media-"))
let worker
try {
  const project = join(scratch, "media-apps")
  const example = join(root, "examples/media-apps")
  for (const path of ["components", "public/photos", "loom.config.ts", "loom.tokens.ts", "loom.flow.json"]) {
    cpSync(join(example, path), join(project, path), { recursive: true })
  }
  const fixture = join(project, "components/PhotoFeed.compositions.json")
  const feed = JSON.parse(readFileSync(fixture, "utf8"))
  const { posts } = feed.examples[0].params
  const stress = Array.from({ length: 160 }, (_, i) => ({ ...posts[i % posts.length], id: "post-" + i }))
  stress[131].caption = "Evening ferry at Pier 131"
  const stressIndex =
    feed.examples.push({ name: "160 posts", params: { heading: "Field journal", posts: stress } }) - 1
  writeFileSync(fixture, JSON.stringify(feed))

  worker = spawn(join(runtime, "node"), [join(runtime, "worker.mjs"), project], {
    stdio: ["pipe", "pipe", "inherit"],
  })
  const exited = once(worker, "exit")
  const lines = createInterface({ input: worker.stdout })[Symbol.asyncIterator]()
  async function nextState(request) {
    while (true) {
      const { value, done } = await lines.next()
      assert.ok(!done, "Studio worker closed before sending the requested composition")
      const message = JSON.parse(value)
      assert.ok(!message.error, message.error)
      assert.deepEqual(message.state.errors, [])
      if (!message.state.targetsPending && message.request === request) return message.state
    }
  }
  const timeout = setTimeout(() => worker?.kill(), 45_000)
  const snapshots = []
  try {
    await nextState()
    for (const [selected, index] of [
      ["cmp_photo_explore", 0],
      ["cmp_photo_feed", 0],
      ["cmp_film_library", 0],
      ["cmp_photo_feed", stressIndex],
    ]) {
      const request = selected + "-" + index
      worker.stdin.write(JSON.stringify({ op: "select", selected, index, request }) + "\n")
      const state = await nextState(request)
      assert.deepEqual(Object.keys(state.outputs).sort(), [
        "Compose",
        "Figma",
        "React",
        "Strict DOM",
        "SwiftUI",
      ])
      const file = join(scratch, request + ".json")
      writeFileSync(file, JSON.stringify(state))
      snapshots.push(file)
    }
    async function reply(op, name, fields = {}) {
      const request = op + (name ?? "")
      worker.stdin.write(JSON.stringify({ op, name, request, ...fields }) + "\n")
      for (;;) {
        const { value, done } = await lines.next()
        assert.ok(!done)
        const message = JSON.parse(value)
        if (message.request !== request) continue
        return message
      }
    }
    async function play(op, name, fields) {
      const message = await reply(op, name, fields)
      assert.ok(!message.error && !message.playError, message.error ?? message.playError)
      return message.playback
    }
    const baseColors = JSON.parse((await reply("exportColors")).colorDocument)
    const darkColors = JSON.parse((await reply("exportColors", "dark")).colorDocument)
    assert.equal(baseColors.color.$type, "color")
    assert.notEqual(baseColors.color.surface.$value.hex, darkColors.color.surface.$value.hex)
    assert.match((await reply("exportColors", "missing-theme")).error, /Unknown theme/)
    const comparison = await reply("compareComponents", undefined, { components: ["cmp_photo_feed", "cmp_film_library"] })
    assert.deepEqual(comparison.comparison.map(p => p.id).sort(), ["cmp_film_library", "cmp_photo_feed"])
    writeFileSync(snapshots[0] + ".compare", JSON.stringify(comparison.comparison))
    for (const preview of comparison.comparison) {
      assert.equal(preview.scene.owner, preview.id)
      assert.ok(preview.revision && preview.scene.children.length)
    }
    const variations = await reply("compareComponents", undefined, {
      previews: [0, stressIndex, stressIndex].map(index => ({ component: "cmp_photo_feed", index })),
    })
    assert.deepEqual(variations.comparison.map(p => p.index), [0, stressIndex])
    assert.notDeepEqual(variations.comparison[0].scene, variations.comparison[1].scene)
    const start = await play("playStart")
    assert.equal(start.screen, "feed")
    writeFileSync(snapshots[0] + ".play", JSON.stringify(start))
    assert.equal((await play("playPress", "feed:canal:onSave")).state.savedCanal, true)
    const saved = await play("playPress", "feed:navigation:onOpen")
    assert.equal(saved.screen, "saved")
    assert.equal(saved.scene.children.length, 2)
    assert.equal(saved.canGoBack, true)
    const back = await play("playBack")
    assert.equal(back.screen, "feed")
    assert.equal(back.canGoBack, false)
    assert.equal(back.canGoForward, true)
    assert.equal(back.state.savedCanal, true)
    assert.equal((await play("playLink", "loom://journal/feed")).canGoForward, true)
    assert.match((await reply("playLink", "loom://missing")).playError, /Unregistered/)
    assert.equal((await play("playForward")).screen, "saved")
    assert.equal((await play("playPress", "saved:canal:onSave")).scene.children.length, 1)
    assert.equal((await play("playLink", "loom://journal/feed")).screen, "feed")
    assert.equal((await play("playBack")).screen, "saved")
    assert.equal((await play("playPress", "saved:navigation:onOpen")).canGoForward, false)
    const fromSaved = await play("playStart", undefined, { selected: "saved" })
    assert.equal(fromSaved.screen, "saved")
    assert.equal(fromSaved.canGoBack, false)
    assert.equal(fromSaved.state.savedCanal, false)
    assert.equal((await play("playPress", "saved:navigation:onOpen")).screen, "feed")
    assert.equal((await play("playBack")).screen, "saved")
    const restarted = await play("playStart")
    assert.equal(restarted.canGoBack, false)
    assert.equal(restarted.canGoForward, false)
    assert.equal(restarted.state.savedCanal, false)
    const flowPath = join(project, "loom.flow.json")
    const before = readFileSync(flowPath, "utf8")
    const move = { selected: "feed", revision: start.digest, index: -1 }
    const moved = await play("pageMove", "canal", move)
    const after = readFileSync(flowPath, "utf8")
    assert.notEqual(after, before)
    assert.deepEqual(moved.blocks.map(block => block.id), ["canal", "navigation"])
    assert.match((await reply("pageMove", "canal", move)).playError, /changed on disk/)
    assert.equal((await reply("undo")).error, undefined)
    assert.equal(readFileSync(flowPath, "utf8"), before)
    assert.equal((await reply("redo")).error, undefined)
    assert.equal(readFileSync(flowPath, "utf8"), after)
    const wire = { selected: "feed", revision: moved.digest,
      wire: { event: "onSave", action: { kind: "navigate", screen: "saved" } } }
    const rewired = await play("pageWire", "canal", wire)
    assert.equal(rewired.connections.find(edge => edge.screen === "feed" && edge.event === "onSave").target, "saved")
    assert.equal((await play("playPress", "feed:canal:onSave")).screen, "saved")
    assert.match((await reply("pageWire", "canal", wire)).playError, /changed on disk/)
    assert.equal((await reply("undo")).error, undefined)
    assert.equal(readFileSync(flowPath, "utf8"), after)
    const library = JSON.parse(readFileSync(snapshots[0], "utf8"))
    const create = { page: { kind: "create", title: "Discover" }, revision: moved.digest }
    const created = await play("editPage", undefined, create)
    assert.equal(created.title, "Discover")
    const sample = { kind: "insert", type: "cmp_journal_bar", sample: 0, destination: "feed", content: { title: "Discover" } }
    const insert = { selected: created.screen, revision: created.digest, ownerVersion: library.revision, page: sample }
    const preview = await reply("previewPage", undefined, insert)
    assert.ok(preview.candidate, preview.playError)
    assert.equal((await play("playStart", undefined, { selected: created.screen })).blocks.length, 0)
    const placed = await play("editPage", undefined, insert)
    assert.deepEqual(placed.scene.children[0], preview.candidate)
    assert.match((await reply("editPage", undefined, insert)).playError, /changed on disk/)
    const ahead = await play("editPage", undefined, { ...insert, revision: placed.digest,
      page: { ...sample, before: placed.blocks[0].id } })
    writeFileSync(snapshots[0] + ".placed", JSON.stringify(placed))
    writeFileSync(snapshots[0] + ".ahead", JSON.stringify(ahead))
    assert.deepEqual(ahead.visibleIds, [ahead.blocks[1].id + "2", placed.blocks[0].id])
    const edited = await play("editPage", undefined, { selected: created.screen, revision: ahead.digest,
      page: { kind: "content", block: ahead.blocks[0].id, content: { ...ahead.blocks[0].content, title: "Paris" } } })
    assert.equal(edited.blocks[0].content.title, "Paris")
    const renamed = await play("editPage", undefined, { selected: created.screen, revision: edited.digest,
      page: { kind: "rename", title: "City guide" } })
    assert.equal(renamed.screen, created.screen)
    assert.equal(renamed.title, "City guide")
    const removed = await play("editPage", undefined, { selected: created.screen, revision: renamed.digest,
      page: { kind: "remove", block: ahead.blocks[0].id } })
    assert.deepEqual(removed.visibleIds, placed.visibleIds)
    rmSync(flowPath)
    const first = await play("editPage", undefined, { ...create, revision: "" })
    assert.equal(first.pages.length, 1)
    assert.equal((await reply("undo")).error, undefined)
    assert.equal((await reply("playStart")).playback, undefined)
    assert.equal((await reply("redo")).error, undefined)
    assert.equal((await play("playStart")).screen, first.screen)
    worker.stdin.end()
    const [code] = await exited
    assert.equal(code, 0)
  } finally {
    clearTimeout(timeout)
  }

  const binary = join(scratch, "check-media")
  execFileSync(
    "xcrun",
    [
      "swiftc",
      "-O",
      "-D",
      "STUDIO_BENCHMARK",
      "-module-cache-path",
      join(studio, "build/ModuleCache"),
      "-import-objc-header",
      join(studio, "layout/loom_layout.h"),
      ...["Canvas", "Project", "FixtureArray", "Images", "LayoutCache", "PrototypeCanvas", "PrototypeDocument"].map((name) =>
        join(studio, "macos", name + ".swift")
      ),
      join(studio, "check-media.swift"),
      join(studio, "layout/target/release/libloom_layout.a"),
      "-o",
      binary,
    ],
    { stdio: "inherit" }
  )
  execFileSync(binary, snapshots, { stdio: "inherit", cwd: root })
} finally {
  worker?.kill()
  rmSync(scratch, { recursive: true, force: true })
}
