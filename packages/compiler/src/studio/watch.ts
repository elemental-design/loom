import { globSync, statSync, watch, type FSWatcher } from "node:fs"
import { dirname, relative, resolve } from "node:path"
import type { StudioSession } from "./session.js"

export function sourceFingerprint(session: StudioSession, config = session.config) {
  const glob = config?.components ?? "**/*.loom.tsx"
  const files = globSync(glob, {
    cwd: session.root,
    exclude: ["**/node_modules/**", "**/.git/**", "**/dist/**"],
  }).sort()
  const sources = [
    "loom.config.ts",
    config?.tokens ?? "loom.tokens.ts",
    ...session.tokenFiles(),
    ...files.flatMap((f) => [
      f,
      ...[".compositions.ts", ".compositions.json", ".component"].map((s) => f.replace(/\.loom\.tsx$/, s)),
    ]),
  ]
  return sources
    .map((f) => {
      const s = statSync(resolve(session.root, f), { throwIfNoEntry: false, bigint: true })
      return f + ":" + (s ? s.mtimeNs + ":" + s.size + ":" + s.ino : "-")
    })
    .join("\n")
}

/** Watch only source directories. Some macOS environments exhaust kqueue descriptors
 * even with a small project, so keep a stat-based fallback independent of UI frames. */
export function watchSources(session: StudioSession, changed: () => void) {
  const watchers = new Map<string, FSWatcher>()
  let polling: NodeJS.Timeout | undefined,
    stamp = "",
    stopped = false
  function fallback() {
    if (stopped || polling) return
    for (const watcher of watchers.values()) watcher.close()
    watchers.clear()
    stamp = sourceFingerprint(session)
    polling = setInterval(() => {
      try {
        const next = sourceFingerprint(session)
        if (next !== stamp) {
          stamp = next
          changed()
        }
      } catch {
        changed()
      }
    }, 900)
    // An event may already have been missed between registration and failure.
    changed()
  }
  function update() {
    if (stopped || polling) return
    const dirs = new Set([session.root])
    const sources = [
      resolve(session.root, session.config?.tokens ?? "loom.tokens.ts"),
      ...session.tokenFiles().map(file => resolve(session.root, file)),
      ...session.components.map((c) => c.sf.getFilePath()),
    ]
    for (const file of sources) {
      let dir = dirname(file)
      while (dir.startsWith(session.root + "/") && !dirs.has(dir)) {
        dirs.add(dir)
        dir = dirname(dir)
      }
    }
    if (dirs.size > 96) {
      fallback()
      return
    }
    for (const [dir, w] of watchers)
      if (!dirs.has(dir)) {
        w.close()
        watchers.delete(dir)
      }
    for (const dir of dirs)
      if (!watchers.has(dir)) {
        try {
          const w = watch(dir, (event, name) => {
            if (!name) {
              changed()
              return
            }
            const path = relative(session.root, resolve(dir, name))
            if (
              session.watches(path) ||
              (event === "rename" &&
                !name.startsWith(".") &&
                !["node_modules", "dist", "generated", "build", "target"].includes(name) &&
                statSync(resolve(dir, name), { throwIfNoEntry: false })?.isDirectory())
            )
              changed()
          })
          watchers.set(dir, w)
          w.on("error", fallback)
        } catch {
          fallback()
          return
        }
      }
  }
  update()
  // Detect new nested directories under a formerly empty glob branch, too.
  const rescan = setInterval(() => {
    if (!polling && !stopped) {
      try {
        const next = sourceFingerprint(session)
        if (next !== stamp) {
          stamp = next
          changed()
        }
      } catch {
        changed()
      }
    }
  }, 5000)
  return {
    update,
    close: () => {
      stopped = true
      clearInterval(rescan)
      clearInterval(polling)
      for (const w of watchers.values()) w.close()
    },
  }
}
