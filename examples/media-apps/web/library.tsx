import { useState } from "react"
import "../generated/tokens.css"
import "@loom/primitives/primitives.css"
import "./media.css"

export function useCollection(key: string) {
  const [ids, setIds] = useState<string[]>(() => {
    try {
      const raw: unknown = JSON.parse(localStorage.getItem(key) ?? "[]")
      return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === "string") : []
    } catch {
      return []
    }
  })
  function toggle(id: string) {
    const next = ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id]
    setIds(next)
    try {
      localStorage.setItem(key, JSON.stringify(next))
    } catch {
      /* Private browsing can disable storage. */
    }
  }
  return { ids, toggle }
}

export function EditionNav({ film = false }: { film?: boolean }) {
  return (
    <nav aria-label="Example apps" className="edition">
      <a href="./" aria-current={film ? undefined : "page"}>
        Contact Sheet
      </a>
      <a href="./cutroom.html" aria-current={film ? "page" : undefined}>
        Cutroom
      </a>
    </nav>
  )
}
