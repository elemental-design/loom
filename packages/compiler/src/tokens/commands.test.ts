import { afterEach, expect, it } from "vitest"
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { resolve } from "node:path"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"

const cli = fileURLToPath(new URL("../../bin/loom.mjs", import.meta.url))
const roots: string[] = []
function copy(folder: "token-library" | "media-apps") {
  const root = mkdtempSync(resolve(tmpdir(), "loom-cli-"))
  roots.push(root)
  const base = new URL("../../../../examples/" + folder + "/", import.meta.url)
  for (const path of ["components", "loom.config.ts", "loom.resolver.json", "loom.tokens.ts", "tokens", "package.json", "review", "loom.flow.json"]) {
    if (existsSync(new URL(path, base))) cpSync(new URL(path, base), resolve(root, path), { recursive: true })
  }
  return root
}
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { force: true, recursive: true }) })

function run(root: string, args: string[], enabled = true, error?: RegExp) {
  const result = spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: "utf8", timeout: 20_000,
    env: { ...process.env, LOOM_DESIGN_REVIEW: enabled ? "1" : "", LOOM_TOKEN_STUDIO: enabled ? "1" : "" } })
  expect(result.error).toBeUndefined()
  if (error) {
    expect(result.status).toBe(1)
    expect(result.stderr).toMatch(error)
  } else expect(result.status, result.stderr).toBe(0)
  return result.stdout
}

it("validates untrusted JSON without loading project code and supports CI snapshots", () => {
  const root = copy("token-library")
  const args = ["tokens", "export-design", "--context", "mode=dark", "--context", "brand=ember"]
  const guide = run(root, args)
  expect(guide).toContain('#ffab6e')
  const file = resolve(root, "DESIGN.md")
  writeFileSync(file, guide)
  expect(run(root, [...args, "--check", file])).toBe("")
  run(root, ["tokens", "export-design", "--check", file], true, /LOOM025/)
  expect(readFileSync(file, "utf8")).toBe(guide)
  expect(existsSync(resolve(root, "generated"))).toBe(false)
  writeFileSync(resolve(root, "loom.config.ts"), 'throw new Error("Project code must never execute")')
  const result = JSON.parse(run(root, ["tokens", "validate", "loom.resolver.json", "--all"], false))
  expect(result.checked).toBe(8)
}, 45_000)

it("applies exactly one reviewed patch and rejects a replay even after another theme changes", () => {
  const root = copy("token-library")
  const args = ["tokens", "edit", "patch.json"]
  writeFileSync(resolve(root, "patch.json"), JSON.stringify({ edits: [
    { action: "update", path: "spacing.card.gap", value: "{scale.large}" },
  ] }))
  const initial = JSON.parse(run(root, args))
  expect(initial.applied).toBe(false)
  const other = resolve(root, "tokens/brand.tokens.json")
  writeFileSync(other, readFileSync(other, "utf8") + "\n")
  run(root, [...args, "--apply", initial.id], true, /Stale review/)
  const fresh = JSON.parse(run(root, args))
  const applied = JSON.parse(run(root, [...args, "--apply", fresh.id]))
  expect(applied.applied).toBe(true)
  expect(applied.checked).toBe(8)
  const inspect = JSON.parse(run(root, ["tokens", "inspect", "spacing.card.gap"]))
  expect(inspect.impact.components).toEqual(["LibraryCard"])
  expect(inspect.tokens[0].value).toEqual({ value: 24, unit: "px" })
  expect(existsSync(resolve(root, "generated"))).toBe(false)
}, 60_000)

it("retains default legacy commands and gates the new review and exchange experiments", () => {
  const root = copy("media-apps")
  expect(run(root, ["tokens", "export-design"], false)).toContain("version: alpha")
  run(root, ["tokens", "export-dtcg"], false, /Enable experiments\.tokenStudio/)
  run(root, ["review", "context"], false, /Enable experiments\.designReview/)
  const dark = JSON.parse(run(root, ["tokens", "export-dtcg", "--theme", "dark"]))
  expect(dark.color.onMarker.$value.hex).toMatch(/^#[a-f0-9]{6}$/)
  expect(dark.typography.body.$value.lineHeight).toBeGreaterThan(1)
  const flags = ["--brief", "review/journal.brief.json", "--flow", "review/loom.flow.json", "--primary", "accent"]
  const context = JSON.parse(run(root, ["review", "context", ...flags]))
  const review = JSON.parse(run(root, ["review", "verify", ...flags, "--expect", context.baseline, "--strict"]))
  expect(review.playback.bundle).toEqual({ states: 12, transitions: 34 })
}, 60_000)
