import { existsSync, readFileSync, realpathSync } from "node:fs"
import type { IRComponent, IRParam } from "../ir/types.js"
import type { Value } from "../ir/eval.js"

interface Example {
  id?: string
  name: string
  params?: Record<string, Value>
  visible?: boolean
  type?: string
}
interface Examples {
  examples: Example[]
}
export interface FixtureFile {
  path: string
  source: string
  entries: Example[]
}
export interface FixtureEntry {
  file: FixtureFile
  index: number
}

export function validateArgument(p: IRParam, value: Value) {
  if (p.type === "action" || p.type === "child") throw new Error(`${p.name} is managed in source`)
  const kind = p.type === "enum" || p.type === "icon" ? "string" : p.type
  const valid =
    kind === "array"
      ? Array.isArray(value) &&
        value.every(
          (item) =>
            item &&
            typeof item === "object" &&
            !Array.isArray(item) &&
            p.fields?.every((f) => typeof item[f.name] === f.type),
        )
      : typeof value === kind
  if (!valid || (p.values && !p.values.includes(String(value))))
    throw new Error(`Invalid ${kind} for ${p.name}`)
}
function examples(data: Examples | Example[]) {
  const entries = Array.isArray(data) ? data : data?.examples
  if (!Array.isArray(entries)) throw new Error("Expected a JSON examples array")
  return entries
}
export function readFixtures(root: string, sourcePath: string, ir: IRComponent) {
  const files: FixtureFile[] = []
  const ids = new Set<string>()
  for (const suffix of [".compositions.json", ".component"]) {
    const path = sourcePath.replace(/\.loom\.tsx$/, suffix)
    if (!existsSync(path)) continue
    if (!realpathSync(path).startsWith(root + "/")) throw new Error("Fixture outside project")
    const source = readFileSync(path, "utf8")
    try {
      const data = JSON.parse(source)
      // Lona components may define a layout without any examples.
      const entries = suffix === ".component" && data.examples === undefined ? [] : examples(data)
      for (const example of entries) {
        if (example.id !== undefined && suffix === ".compositions.json") {
          if (typeof example.id !== "string" || !example.id || ids.has(example.id))
            throw new Error("Expected a unique fixture ID")
          ids.add(example.id)
        }
        if (example.visible === false) continue
        if (example.type && example.type !== "entry")
          throw new Error("Only inline Lona example entries are supported")
        if (typeof example.name !== "string" || !example.name.trim())
          throw new Error("An example needs a name")
        const params = example.params ?? {}
        if (typeof params !== "object" || Array.isArray(params)) throw new Error("Expected a params object")
        for (const [key, value] of Object.entries(params)) {
          const p = ir.params.find((p) => p.name === key)
          if (!p) throw new Error(`Unknown ${ir.name} parameter ${key}`)
          validateArgument(p, value as Value)
        }
        for (const p of ir.params) {
          if (
            p.required &&
            p.default === undefined &&
            !["action", "child"].includes(p.type) &&
            !Object.hasOwn(params, p.name)
          )
            throw new Error(`${example.name} is missing ${p.name}`)
        }
      }
      files.push({ path, source, entries })
    } catch (error) {
      throw new Error(`${path}: ${(error as Error).message}`)
    }
  }
  return files
}
export function writeExample(path: string, before: string | null, update: (entries: Example[]) => void) {
  const data: Example[] | Examples = before === null ? { examples: [] } : JSON.parse(before)
  update(examples(data))
  return { path, before, after: JSON.stringify(data, null, 2) + "\n" }
}
