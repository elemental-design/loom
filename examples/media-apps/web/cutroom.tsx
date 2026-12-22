import { useEffect, useRef, useState } from "react"
import { createRoot } from "react-dom/client"
import { FilmCard } from "../components/FilmCard.loom"
import { Publish, usePublished } from "./publishing"
import library from "../components/FilmLibrary.compositions.json"
import { EditionNav, useCollection } from "./library"

const fixtureFilms = library.examples[0]!.params.films
type Film = (typeof fixtureFilms)[number]

function Player({ film, close }: { film: Film; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const player = dialog.current!
    player.showModal()
    return () => player.close()
  }, [])
  return (
    <dialog ref={dialog} aria-labelledby="film-title" onCancel={close}>
      <header>
        <h2 id="film-title">{film.title}</h2>
        <button onClick={close}>Close</button>
      </header>
      <video controls autoPlay playsInline poster={film.poster} src={film.movie} aria-label={film.title} />
      <p>{film.channel}</p>
    </dialog>
  )
}

function Cutroom() {
  const queued = useCollection("cutroom.later.v1")
  const published = usePublished("films")
  const [publishing, setPublishing] = useState(false)
  const films = [
    ...published.items.map((item) => ({
      id: item.id,
      title: item.title,
      channel: item.author,
      poster: item.poster,
      movie: item.movie,
      duration: "",
    })),
    ...fixtureFilms,
  ]
  const [later, setLater] = useState(false)
  const [query, setQuery] = useState("")
  const [current, watch] = useState<Film>()
  const needle = query.trim().toLowerCase()
  const visible = films.filter(
    (film) =>
      (!later || queued.ids.includes(film.id)) &&
      (film.title + " " + film.channel).toLowerCase().includes(needle)
  )
  return (
    <>
      <EditionNav film />
      <main className="cinema">
        <header>
          <h1>Cutroom</h1>
          <input
            type="search"
            aria-label="Search films or creators"
            placeholder="Search films or creators"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </header>
        <nav aria-label="Video library" className="tabs">
          <button aria-pressed={!later} onClick={() => setLater(false)}>
            Now showing
          </button>
          <button aria-pressed={later} onClick={() => setLater(true)}>
            Watch later
          </button>
          <button onClick={() => setPublishing(true)}>Publish film</button>
        </nav>
        {published.error && <p role="alert">{published.error}</p>}
        {publishing && (
          <Publish
            kind="films"
            close={() => setPublishing(false)}
            saved={() => {
              published.reload()
              setLater(false)
              setQuery("")
            }}
          />
        )}
        <section aria-label={later ? "Watch later" : "Now showing"} className="films">
          {visible.map((film) => (
            <article key={film.id}>
              <FilmCard
                {...film}
                onWatch={() => watch(film)}
                onQueue={() => queued.toggle(film.id)}
                queueLabel={queued.ids.includes(film.id) ? "Remove from queue" : "Watch later"}
              />
            </article>
          ))}
          {visible.length === 0 && (
            <p>{needle ? "No films match your search." : "Add a film to Watch later to find it here."}</p>
          )}
        </section>
        {current && <Player film={current} close={() => watch(undefined)} />}
      </main>
    </>
  )
}

createRoot(document.getElementById("root")!).render(<Cutroom />)
