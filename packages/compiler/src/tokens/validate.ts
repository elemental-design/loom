import { withColorTheme } from "./define.js"
import { buildPalette, checkContrast } from "./palette.js"
import { kebab } from "./kebab.js"
import type { ColorRole, TokensDef } from "./define.js"
import type { Diagnostic } from "../diagnostics.js"

export const TOKENS_FILE = "loom.tokens.ts"
export const TOKENS_POS = { line: 1, col: 1 }

export function validateTokens(def: TokensDef): Diagnostic[] {
  const diagnostics: Diagnostic[] = []
  const base = { file: def.libraryFile ?? TOKENS_FILE, ...TOKENS_POS }

  for (const group of ["seeds", "colors", "radius", "typography", "spacing"] as const) {
    if (group === "spacing" && !def.libraryFile) continue
    const names = new Map<string, string>()
    const nativeNames = new Map<string, string>()
    for (const name of Object.keys(def[group])) {
      if (def.libraryFile ? !/^[a-z0-9][a-zA-Z0-9_-]*(?:\.[a-z0-9][a-zA-Z0-9_-]*)*$/.test(name) :
          name.includes(".") && !/^[a-z][a-zA-Z0-9]*(?:\.(?:[a-z][a-zA-Z0-9]*|[0-9]+))+$/.test(name)) {
        diagnostics.push({ code: "LOOM007", severity: "error", ...base, message: `Invalid dotted path in ${group}: ${name}` })
      }
      const key = group === "seeds" ? name.replaceAll(".", "-") : kebab(name)
      const previous = names.get(key)
      if (previous !== undefined) diagnostics.push({ code: "LOOM007", severity: "error", ...base,
        message: `${group} tokens "${previous}" and "${name}" collide at "${key}"` })
      names.set(key, name)
      if (group !== "seeds") {
        const native = name.replace(/[._-]+([A-Za-z0-9])/g, "$1").toLowerCase()
        const other = nativeNames.get(native)
        if (!previous && other && (def.libraryFile || name.includes(".") || other.includes("."))) {
          diagnostics.push({ code: "LOOM007", severity: "error", ...base,
            message: `${group} tokens "${other}" and "${name}" collide in native output` })
        }
        nativeNames.set(native, name)
      }
    }
  }

  // LOOM001 — missing/empty comment on a role
  for (const [name, role] of Object.entries(def.colors)) {
    if (!def.libraryFile && (!role.comment || role.comment.trim() === "")) {
      diagnostics.push({
        code: "LOOM001",
        severity: "error",
        ...base,
        message: `role "${name}" is missing a comment`,
      })
    }
  }

  // LOOM002 — role references unknown seed
  for (const [name, role] of Object.entries(def.colors)) {
    if (def.libraryFile && role.hex !== undefined && /^#[a-f0-9]{6}([a-f0-9]{2})?$/i.test(role.hex)) continue
    if (role.from === undefined || !Object.hasOwn(def.seeds, role.from)) {
      diagnostics.push({
        code: "LOOM002",
        severity: "error",
        ...base,
        message: `role "${name}" references unknown seed "${role.from}"`,
      })
    }
  }

  // LOOM003 — tone not integer 0–100
  for (const [name, role] of Object.entries(def.colors)) {
    if (def.libraryFile && role.hex !== undefined) continue
    if (role.tone === undefined || !Number.isInteger(role.tone) || role.tone < 0 || role.tone > 100) {
      diagnostics.push({
        code: "LOOM003",
        severity: "error",
        ...base,
        message: `role "${name}" has tone ${role.tone}, expected integer 0–100`,
      })
    }
  }

  // LOOM004 — invalid hex seed
  for (const [name, seed] of Object.entries(def.seeds)) {
    if (!/^#[0-9a-fA-F]{6}$/.test(seed)) {
      diagnostics.push({
        code: "LOOM004",
        severity: "error",
        ...base,
        message: `seed "${name}" has invalid hex color "${seed}"`,
      })
    }
  }

  // LOOM005 — spacing keys not positive integers, values not positive numbers
  for (const [key, value] of Object.entries(def.spacing)) {
    if (!def.libraryFile && (!/^\d+$/.test(key) || Number.parseInt(key, 10) <= 0)) {
      diagnostics.push({
        code: "LOOM005",
        severity: "error",
        ...base,
        message: `spacing key "${key}" is not a positive integer`,
      })
    }
    if (!Number.isFinite(value) || (def.libraryFile ? value < 0 : !(value > 0))) {
      diagnostics.push({
        code: "LOOM005",
        severity: "error",
        ...base,
        message: `spacing["${key}"] = ${value} is not a positive number`,
      })
    }
  }

  if (def.libraryFile) for (const [fg, bg, minimum] of def.contrast) {
    if (!Object.hasOwn(def.colors, fg) || !Object.hasOwn(def.colors, bg) ||
        !Number.isFinite(minimum) || minimum < 1 || minimum > 21)
      diagnostics.push({ code: "LOOM011", severity: "error", ...base, message: "Invalid contrast contract " + fg + " on " + bg })
  }

  if (def.collections !== undefined) {
    const groups = ["seeds", "colors", "spacing", "radius", "typography"] as const
    const known = new Set(groups.flatMap(group => Object.keys(def[group]).map(name => group + "." + name)))
    if (!def.collections || typeof def.collections !== "object" || Array.isArray(def.collections)) {
      diagnostics.push({ code: "LOOM006", severity: "error", ...base, message: "collections must be a record of token ID lists" })
    } else {
      for (const [name, ids] of Object.entries(def.collections)) {
        if (!name.trim() || !Array.isArray(ids) || ids.some(id => !known.has(id)) || new Set(ids).size !== ids.length) {
          diagnostics.push({ code: "LOOM006", severity: "error", ...base,
            message: "collection " + JSON.stringify(name) + " needs unique references to existing tokens" })
        }
      }
    }
  }

  if (def.themes !== undefined) {
    const record = (v: unknown) => v !== null && typeof v === "object" && !Array.isArray(v)
    const error = (message: string) => diagnostics.push({ code: "LOOM008", severity: "error", ...base, message })
    if (!record(def.themes)) error("themes must be a record of named themes")
    else for (const [name, theme] of Object.entries(def.themes)) {
      if (!/^[a-z][a-z0-9-]*$/.test(name) || name in Object.prototype ||
        !record(theme) || !record(theme.colors) || Object.keys(theme).some(k => k !== "colors")) {
        error("Invalid color theme: " + name)
        continue
      }
      for (const [role, value] of Object.entries(theme.colors)) {
        if (!Object.hasOwn(def.colors, role) || !record(value) || typeof value.from !== "string" ||
          !Object.hasOwn(def.seeds, value.from) || !Number.isInteger(value.tone) || value.tone < 0 || value.tone > 100 ||
          Object.keys(value).some(k => k !== "from" && k !== "tone"))
          error("Invalid color override in " + name + ": " + role)
      }
      if (diagnostics.length === 0) {
        const effective = withColorTheme(def, name)
        diagnostics.push(...checkContrast(effective, buildPalette(effective).colors).map(d => ({
          ...d, message: "Theme " + name + ": " + d.message,
        })))
      }
    }
  }
  return diagnostics
}

// re-exported for convenience of callers wiring up T02
export type { ColorRole, TokensDef }
