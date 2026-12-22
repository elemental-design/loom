import { afterEach, expect, it } from "vitest"
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { resolve } from "node:path"
import { StudioSession } from "./session.js"
import { reviewContext, verifyReview } from "./review.js"
import { FlowPlayer, type Flow } from "./flow.js"

const roots: string[] = []
const options = { flow: "review/loom.flow.json", brief: "review/journal.brief.json", primary: "accent" }
async function journal() {
  const root = mkdtempSync(resolve(tmpdir(), "loom-review-"))
  roots.push(root)
  const media = new URL("../../../../examples/media-apps/", import.meta.url)
  for (const name of ["loom.config.ts", "loom.tokens.ts", "components", "review", "package.json"]) {
    cpSync(new URL(name, media), resolve(root, name), { recursive: true })
  }
  const session = new StudioSession(root, true)
  await session.refresh()
  if (process.env.LOOM_DESIGN_REVIEW !== "1") expect(() => reviewContext(session)).toThrow(/Enable experiments/)
  session.config = { ...session.config, experiments: { designReview: true } }
  return session
}
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })

it("scopes agent context to installed components, pins the brief independently and explores all edges in both representations", async () => {
  const session = await journal()
  const context = reviewContext(session, options)
  expect(context.catalog.components.map(c => c.id)).toEqual(["cmp_journal_bar", "cmp_photo_post", "cmp_photo_tile"])
  expect(context.guides).toHaveLength(2)
  expect(context.guides[0]!.sha256).not.toBe(context.guides[1]!.sha256)
  expect(context.fixtures.cmp_photo_post!.canal!.title).toEqual("Canal crossing")
  const result = verifyReview(session, { ...options, expect: context.baseline })
  const coverage = { states: 12, transitions: 34 }
  expect(result.playback).toEqual({ source: coverage, bundle: coverage })
  expect(result.status).toBe("passed")
  const marker = result.contrast.filter(c => c.background === "marker")
  expect(marker).toHaveLength(4)
  for (const pair of marker) expect(pair).toMatchObject({ foreground: "onMarker", passed: true, ratio: 12.41 })
  expect(existsSync(resolve(session.root, "dist"))).toBe(false)
  const brief = resolve(session.root, options.brief)
  writeFileSync(brief, readFileSync(brief, "utf8") + "\n")
  expect(() => verifyReview(session, { ...options, expect: context.baseline })).toThrow(/baseline changed/)
})

it("catches an otherwise valid Save-to-Like mistake, a swapped photo and an unreachable branch", async () => {
  const s = await journal()
  const path = resolve(s.root, options.flow)
  const original: Flow = JSON.parse(readFileSync(path, "utf8"))
  const { baseline } = reviewContext(s, options)
  const broken = structuredClone(original)
  broken.screens[0]!.components[1]!.actions!.onSave = { kind: "toggle", key: "liked" }
  expect(() => new FlowPlayer(broken, s.components)).not.toThrow()
  writeFileSync(path, JSON.stringify(broken))
  expect(() => verifyReview(s, { ...options, expect: baseline })).toThrow(/Unexpected state after feed:canal:onSave/)
  const swapped = structuredClone(original)
  swapped.screens[2]!.components[1]!.content!.photo = "/photos/other.jpg"
  writeFileSync(path, JSON.stringify(swapped))
  expect(() => verifyReview(s, options)).toThrow(/Mismatch for fixture field photo/)
  const wrong = structuredClone(original)
  wrong.screens[0]!.components[0]!.actions!.onOpen = { kind: "navigate", screen: "feed" }
  writeFileSync(path, JSON.stringify(wrong))
  expect(() => verifyReview(s, options)).toThrow(/Unexpected screen/)
})

it("finds the original dark-on-marker failure even when declared token pairs pass", async () => {
  const s = await journal()
  const file = resolve(s.root, "components/JournalBar.loom.tsx")
  writeFileSync(file, readFileSync(file, "utf8").replace(' color="onMarker"', ""))
  await s.refresh()
  const result = verifyReview(s, options)
  expect(result.status).toBe("review")
  expect(result.contrast.find(c => c.theme === "dark" && c.background === "marker" && c.kind === "Text"))
    .toMatchObject({ foreground: "textPrimary", passed: false, ratio: 1.16 })
})
