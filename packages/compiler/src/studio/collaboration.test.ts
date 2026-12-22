import { afterEach, expect, it } from "vitest"
import { cpSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { execFileSync } from "node:child_process"
import { randomUUID } from "node:crypto"
import { resolve, dirname } from "node:path"
import { tmpdir } from "node:os"
import { branchInfo, checkpoint, forkBranch, integrate } from "./branches.js"
import { StudioSession } from "./session.js"
import { startLive } from "./live.js"

const trash: string[] = []
async function project() {
  const root = mkdtempSync(resolve(tmpdir(), "loom-version-test-"))
  trash.push(root)
  cpSync(new URL("../../../../studio/starter", import.meta.url), root, { recursive: true })
  const s = new StudioSession(root, true)
  await s.refresh()
  return s
}
afterEach(() => {
  for (const dir of trash.splice(0)) rmSync(dir, { recursive: true, force: true })
})

it("forks current Loom sources, keeps unrelated staging and integrates a checkpoint", async () => {
  const s = await project()
  checkpoint(s, "Initial project")
  expect(branchInfo(s.root).name).toBe("main")
  writeFileSync(resolve(s.root, "notes.txt"), "unrelated")
  execFileSync("git", ["-C", s.root, "add", "notes.txt"])
  await s.editToken(s.revision, { action: "update", group: "radius", name: "lg", value: 24 })
  const projectPath = forkBranch(s, "design/ticket")
  trash.push(dirname(projectPath))
  const fork = new StudioSession(projectPath, true)
  await fork.refresh()
  expect(fork.def.radius.lg).toBe(24)
  expect(branchInfo(fork.root).name).toBe("design/ticket")
  expect(branchInfo(fork.root).worktrees).toContainEqual({ name: "main", path: s.root })
  expect(existsSync(resolve(fork.root, ".loom-studio-cache"))).toBe(false)
  await fork.editToken(fork.revision, { action: "update", group: "radius", name: "lg", value: 32 })
  checkpoint(fork, "Round the pass")
  expect(s.def.radius.lg).toBe(24)
  await s.history(false)
  integrate(s.root, "design/ticket")
  await s.refresh()
  expect(s.def.radius.lg).toBe(32)
  expect(
    execFileSync("git", ["-C", s.root, "diff", "--cached", "--name-only"], { encoding: "utf8" }).trim(),
  ).toBe("notes.txt")
})

it("serializes two live authors, streams changes, deduplicates requests and isolates undo", async () => {
  const s = await project()
  let queue = Promise.resolve()
  function run<T>(work: () => Promise<T>) {
    const r = queue.then(work)
    queue = r.then(
      () => {},
      () => {},
    )
    return r
  }
  let broadcasts = 0
  const host = await startLive(s, run, () => { broadcasts++; host.notify() })
  const url = new URL(host.invite)
  const auth = "Bearer " + url.hash.slice(1)
  const alice = randomUUID(),
    bob = randomUUID()
  const headers = (actor: string) => ({
    Authorization: auth,
    "X-Loom-Actor": actor,
    "Content-Type": "application/json",
  })
  const post = (actor: string, cmd: unknown) =>
    fetch(url.origin + "/v1/commands", { method: "POST", headers: headers(actor), body: JSON.stringify(cmd) })
  const state = async (actor: string) =>
    (await (await fetch(url.origin + "/v1/state", { headers: headers(actor) })).json()).state
  const abort = new AbortController()
  try {
    expect((await fetch(url.origin + "/v1/state")).status).toBe(401)
    const compare = (revision: string, previews: unknown) => fetch(url.origin + "/v1/comparison", {
      method: "POST", headers: headers(bob), body: JSON.stringify({ revision, previews }),
    })
    const selection = { component: s.state().selected, index: 0 }
    const comparison = await compare(s.revision, [selection, selection])
    expect(comparison.status).toBe(200)
    expect((await comparison.json()).comparison).toMatchObject([{ id: selection.component, index: 0, revision: s.revision }])
    expect((await compare("old", [selection])).status).toBe(409)
    expect((await compare(s.revision, [null])).status).toBe(400)
    const seedRevision = s.revision
    const previewURL = new URL("/v1/seed-impact", url)
    previewURL.search = new URLSearchParams({ revision: seedRevision, name: "ink", hex: "#445566" }).toString()
    expect((await fetch(previewURL)).status).toBe(401)
    const preview = await fetch(previewURL, { headers: headers(bob) })
    expect(preview.status).toBe(200)
    expect((await preview.json()).seedImpact.roles.map((role: { name: string }) => role.name)).toContain("textPrimary")
    expect(s.revision).toBe(seedRevision)
    expect(broadcasts).toBe(0)
    previewURL.searchParams.set("revision", "old")
    expect((await fetch(previewURL, { headers: headers(bob) })).status).toBe(409)
    const stream = await fetch(url.origin + "/v1/events", { headers: headers(bob), signal: abort.signal })
    const reader = stream.body!.getReader()
    await reader.read()
    const cmd = {
      op: "token",
      request: randomUUID(),
      revision: s.revision,
      token: { action: "update", group: "radius", name: "lg", value: 30 },
    }
    const other = { ...cmd, request: randomUUID(), token: { ...cmd.token, value: 40 } }
    const [a, b] = await Promise.all([post(alice, cmd), post(bob, other)])
    expect([a.status, b.status].sort()).toEqual([200, 409])
    expect(new TextDecoder().decode((await reader.read()).value)).toContain("data:")
    const [winner, loser, win] = a.ok ? ([alice, bob, cmd] as const) : ([bob, alice, other] as const)
    expect((await post(winner, win)).status).toBe(200)
    expect((await state(winner)).undo).toBe(true)
    expect((await state(loser)).undo).toBe(false)
    expect((await post(loser, { op: "fork", request: randomUUID(), revision: s.revision })).status).toBe(400)
    expect((await post(winner, { op: "undo", request: randomUUID(), revision: s.revision })).status).toBe(200)
    expect(s.def.radius.lg).toBe(16)
    expect((await state(winner)).redo).toBe(true)
    const shape = (id: string) => ({
      id,
      kind: "Rectangle",
      name: "Card",
      x: 0,
      y: 5,
      width: 64,
      height: 32,
      fill: "#ffaa00",
      stroke: "#000000",
      strokeWidth: 0,
      text: "",
      fontSize: 16,
    })
    const one = shape(randomUUID()),
      two = shape(randomUUID())
    const sketch = (who: string, before: typeof one | null, after: typeof one | null) =>
      post(who, {
        op: "sketch",
        request: randomUUID(),
        revision: "observed",
        drawing: { changes: [{ before, after }] },
      })
    const adds = await Promise.all([sketch(alice, null, one), sketch(bob, null, two)])
    expect(adds.map((r) => r.status)).toEqual([200, 200])
    expect((await sketch(bob, one, { ...one, x: 80 })).status).toBe(200)
    expect((await sketch(alice, one, { ...one, x: 120 })).status).toBe(409)
    expect(s.drawing.view(alice).shapes).toHaveLength(2)
    expect((await post(bob, { op: "sketchUndo", request: randomUUID(), revision: "observed" })).status).toBe(
      200,
    )
    expect(s.drawing.view(alice).shapes.find((s) => s.id === one.id.toUpperCase())?.x).toBe(0)
    const group = { id: randomUUID(), name: "Card" }
    const grouped = [one, two].map(before => ({ before, after: { ...before, groups: [group] } }))
    expect((await post(alice, { op: "sketch", request: randomUUID(), revision: "observed",
      drawing: { changes: grouped } })).status).toBe(200)
    expect(s.drawing.view(bob).shapes.every(s => s.groups?.[0]?.name === "Card")).toBe(true)
    expect((await post(alice, { op: "sketchUndo", request: randomUUID(), revision: "observed" })).status).toBe(200)
    expect(s.drawing.view(bob).shapes.every(s => !s.groups)).toBe(true)
    const pen = { ...shape(randomUUID()), kind: "Pen", points: [[0, 0], [0.4, 0.8], [1, 1]] }
    expect((await sketch(alice, null, pen)).status).toBe(200)
    expect(s.drawing.view(bob).shapes.at(-1)?.points).toEqual(pen.points)
    const outside = { ...pen, points: [[0, 0], [1.2, 1]] }
    expect((await sketch(bob, pen, outside)).ok).toBe(false)
    expect(s.drawing.view(alice).shapes.at(-1)?.points).toEqual(pen.points)
  } finally {
    abort.abort()
    host.close()
  }
})

it("carries staged deletions into a fork and commits them without picking up unrelated files", async () => {
  const session = await project()
  checkpoint(session, "Baseline")
  const file = "components/TripScreen.compositions.json"
  execFileSync("git", ["-C", session.root, "rm", "--", file])
  await session.refresh()
  const next = forkBranch(session, "fixture-cleanup")
  trash.push(dirname(next))
  expect(existsSync(resolve(next, file))).toBe(false)
  checkpoint(session, "Remove unused fixtures")
  expect(execFileSync("git", ["-C", session.root, "ls-tree", "HEAD", "--", file], { encoding: "utf8" })).toBe(
    "",
  )
})
