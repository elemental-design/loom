import { useEffect, useRef, useState } from "react"
import type { FormEvent } from "react"

type Kind = "photos" | "films"
interface Entry {
  id: string
  created: number
  title: string
  author: string
  place: string
  poster: File
  movie?: File
}

function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("loom-media-publishing", 1)
    request.onupgradeneeded = () => {
      for (const store of ["photos", "films"]) request.result.createObjectStore(store, { keyPath: "id" })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function entries(kind: Kind): Promise<Entry[]> {
  const db = await database()
  try {
    return await new Promise<Entry[]>((resolve, reject) => {
      const request = db.transaction(kind).objectStore(kind).getAll()
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  } finally {
    db.close()
  }
}

async function store(kind: Kind, entry: Entry) {
  const db = await database()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(kind, "readwrite")
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error ?? new Error("Local storage is unavailable."))
      tx.objectStore(kind).add(entry)
    })
  } finally {
    db.close()
  }
}

export function usePublished(kind: Kind) {
  const [version, refresh] = useState(0)
  const [error, setError] = useState("")
  const [items, setItems] = useState<
    { id: string; title: string; author: string; place: string; poster: string; movie: string }[]
  >([])
  useEffect(() => {
    let active = true
    const urls: string[] = []
    function mediaURL(file: File) {
      const url = URL.createObjectURL(file)
      urls.push(url)
      return url
    }
    entries(kind)
      .then((rows) => {
        if (!active) return
        setItems(
          rows
            .sort((a, b) => b.created - a.created)
            .map((row) => ({
              id: row.id,
              title: row.title,
              author: row.author,
              place: row.place,
              poster: mediaURL(row.poster),
              movie: row.movie ? mediaURL(row.movie) : "",
            }))
        )
      })
      .catch(() => {
        if (active) setError("Published media could not be read from this browser.")
      })
    return () => {
      active = false
      urls.forEach((url) => URL.revokeObjectURL(url))
    }
  }, [kind, version])
  return { items, error, reload: () => refresh((n) => n + 1) }
}

export function Publish({ kind, saved, close }: { kind: Kind; saved: () => void; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const film = kind === "films"
  const heading = film ? "Publish film" : "Publish photo"
  useEffect(() => {
    dialog.current?.showModal()
  }, [])
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const title = String(data.get("title") ?? "").trim()
    const author = String(data.get("author") ?? "").trim()
    const poster = data.get("poster")
    const movie = data.get("movie")
    if (!title || !author || !(poster instanceof File) || !poster.type.startsWith("image/")) {
      setError("Add a title or caption, a creator name and an image.")
      return
    }
    if (film && (!(movie instanceof File) || !movie.type.startsWith("video/"))) {
      setError("Choose a video file.")
      return
    }
    setBusy(true)
    try {
      await store(kind, {
        id: crypto.randomUUID(),
        created: Date.now(),
        title,
        author,
        place: String(data.get("place") ?? "").trim(),
        poster,
        movie: film && movie instanceof File ? movie : undefined,
      })
      saved()
      close()
    } catch {
      setError("Could not publish to this browser. Check available storage and try again.")
      setBusy(false)
    }
  }
  return (
    <dialog ref={dialog} aria-labelledby="publish-heading" onCancel={close}>
      <form onSubmit={submit}>
        <header>
          <h2 id="publish-heading">{heading}</h2>
          <button type="button" onClick={close}>
            Close
          </button>
        </header>
        <p>Your media stays in this browser.</p>
        <label>
          {film ? "Film title" : "Caption"}
          <input name="title" required maxLength={240} />
        </label>
        <label>
          Creator name
          <input name="author" required maxLength={80} />
        </label>
        {!film && (
          <label>
            Location
            <input name="place" maxLength={100} />
          </label>
        )}
        <label>
          {film ? "Poster image" : "Photo"}
          <input type="file" name="poster" accept="image/*" required />
        </label>
        {film && (
          <label>
            Video file
            <input type="file" name="movie" accept="video/*" required />
          </label>
        )}
        {error && <p role="alert">{error}</p>}
        <button disabled={busy} type="submit">
          {busy ? "Publishing…" : heading}
        </button>
      </form>
    </dialog>
  )
}
