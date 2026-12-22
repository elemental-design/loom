import { createHash } from "node:crypto"
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs"
import { isAbsolute, relative, resolve, sep } from "node:path"

export type ObjectMap = Record<string, unknown>
export const record = (v: unknown): v is ObjectMap => v !== null && typeof v === "object" && !Array.isArray(v)
export const own = (obj: ObjectMap, key: string): unknown => Object.hasOwn(obj, key) ? obj[key] : undefined
export const hash = (value: string) => createHash("sha256").update(value).digest("hex")
export const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0
export const sorted = (value: unknown): unknown => Array.isArray(value) ? value.map(sorted) :
  record(value) ? Object.fromEntries(Object.keys(value).sort().map(key => [key, sorted(value[key])])) : value
export const json = (value: unknown) => JSON.stringify(sorted(value), null, 2) + "\n"

export function invalid(message: string, location = "tokens", code = "LOOM020"): never {
  throw new Error(code + " " + location + ":1:1 " + message)
}

export function asObject(v: unknown, path: string): ObjectMap {
  return record(v) ? v : invalid("Expected an object", path)
}

export function fields(obj: ObjectMap, allowed: readonly string[], path: string) {
  const unknown = Object.keys(obj).filter(k => !allowed.includes(k))
  if (unknown.length) invalid("Unsupported properties " + unknown.join(", "), path)
}

export function string(v: unknown, path: string): string {
  if (typeof v !== "string" || !v.trim() || v !== v.trim()) invalid("Expected a non-empty name", path)
  return v
}

// JSON.parse keeps just the last value for a duplicate key. Check keys on the
// original text, including escaped spellings, before any token can be shadowed.
export function parseDocument(text: string, file: string): ObjectMap {
  let data: unknown
  try { data = JSON.parse(text) } catch (error) { invalid((error as Error).message, file) }
  const stack: Set<string>[] = []
  for (const match of text.matchAll(/"(?:\\.|[^"\\])*"\s*:?|[{}]/g)) {
    const part = match[0]
    if (part === "{") stack.push(new Set())
    else if (part === "}") stack.pop()
    else if (part.endsWith(":")) {
      const key: string = JSON.parse(part.slice(0, -1))
      const names = stack.at(-1)!
      if (names.has(key)) invalid("Duplicate key " + JSON.stringify(key), file)
      names.add(key)
    }
  }
  return asObject(data, file)
}

export function segment(part: string, where: string, root = false) {
  if (root && part === "$root") return
  if (!part || part !== part.trim() || /[{}.\u0000-\u001f]/.test(part) || part.startsWith("$") || part === "__proto__")
    invalid("Invalid token segment " + JSON.stringify(part) + ". Use separate nested keys for a dotted path.", where)
}

export function splitPath(path: string) {
  const parts = string(path, "token path").split(".")
  if (parts.length > 101) invalid("Token nesting limit exceeded", path)
  parts.forEach((v, i) => segment(v, path, i === parts.length - 1))
  return parts
}

export function pointerParts(ref: string, where: string): string[] {
  if (!ref.startsWith("#/")) invalid("Expected a local JSON pointer, got " + ref, where)
  let decoded: string
  try { decoded = decodeURIComponent(ref.slice(2)) } catch { invalid("Invalid JSON pointer " + ref, where) }
  return decoded.split("/").map(key => {
    if (/~(?![01])/.test(key)) invalid("Invalid JSON pointer escape " + ref, where)
    return key.replaceAll("~1", "/").replaceAll("~0", "~")
  })
}

export function atPath(root: unknown, parts: readonly string[], where: string): unknown {
  let v = root
  for (const key of parts) {
    if (record(v) && Object.hasOwn(v, key)) v = v[key]
    else if (Array.isArray(v) && /^(0|[1-9]\d*)$/.test(key) && Object.hasOwn(v, key)) v = v[Number(key)]
    else invalid("Unknown path " + parts.join("."), where, "LOOM021")
  }
  return v
}

export function putPath(document: ObjectMap, name: string, value: ObjectMap) {
  const parts = splitPath(name)
  const leaf = parts.pop()!
  let group = document
  for (const part of parts) {
    if (!Object.hasOwn(group, part)) group[part] = Object.create(null)
    group = asObject(group[part], name)
    if (Object.hasOwn(group, "$value") || Object.hasOwn(group, "value") && typeof group.type === "string")
      invalid("Parent is a token. Use $root for its group value", name)
  }
  if (Object.hasOwn(group, leaf)) invalid("Duplicate token or group at " + name, name)
  group[leaf] = value
  return { parent: group, key: leaf }
}

// Token sources are project data. Never load JavaScript, resolve network URLs,
// walk out of the checkout or edit a symlink when following a resolver reference.
export class Documents {
  readonly root: string
  readonly files = new Map<string, { text: string; data: ObjectMap }>()
  constructor(root: string, private readonly drafts: ReadonlyMap<string, string> = new Map()) {
    this.root = realpathSync(root)
  }
  read(filename: string, arrayKey?: string) {
    const absolute = resolve(this.root, filename)
    const file = relative(this.root, absolute)
    const cached = this.files.get(file)
    if (cached) return { file, ...cached }
    if (isAbsolute(file) || !file || file === ".." || file.startsWith(".." + sep) ||
        !file.endsWith(".json") || !existsSync(absolute) || realpathSync(absolute) !== absolute ||
        !statSync(absolute).isFile()) invalid("Expected a local JSON file inside the project", filename)
    const text = this.drafts.get(file) ?? readFileSync(absolute, "utf8")
    const data = parseDocument(arrayKey ? "{" + JSON.stringify(arrayKey) + ":" + text + "}" : text, file)
    this.files.set(file, { text, data })
    return { file, text, data }
  }
  get digest() {
    return hash(JSON.stringify([...this.files].map(([file, { text }]) => [file, hash(text)]).sort(([a],[b]) => compare(a!,b!))))
  }
}
