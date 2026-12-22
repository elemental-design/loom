import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { createRoot } from "react-dom/client"
import {
  Aperture,
  ArrowDownRight,
  ArrowUpRight,
  Bookmark,
  BookOpen,
  Check,
  Clapperboard,
  Compass,
  Grid2X2,
  Images,
  LayoutList,
  Plus,
  Search,
  X,
} from "lucide-react"
import { PhotoPost } from "../components/PhotoPost.loom"
import feed from "../components/PhotoFeed.compositions.json"
import { Publish, usePublished } from "./publishing"
import { useCollection } from "./library"
import { Gallery, collections, originals } from "./gallery"
import type { Post } from "./gallery"
import "./contact-sheet.css"

const journal = feed.examples[0]!.params.posts.map((p) => ({
  collection: "",
  tall: false,
  ...originals.find((photo) => photo.id === p.id),
  ...p,
}))
const destinations = [
  { path: "journal", label: "Journal", icon: BookOpen },
  { path: "explore", label: "Explore", icon: Compass },
  { path: "search", label: "Search", icon: Search },
  { path: "library", label: "Library", icon: Bookmark },
]
function subscribe(change: () => void) {
  window.addEventListener("hashchange", change)
  return () => window.removeEventListener("hashchange", change)
}
function href(path: string, params: Record<string, string> = {}) {
  const query = new URLSearchParams(params).toString()
  return "#/" + path + (query ? "?" + query : "")
}
function searchURL(query: string, people: boolean) {
  return href("search", { ...(query ? { q: query } : {}), ...(people ? { tab: "people" } : {}) })
}
const artistURL = (name: string) => href("photographer", { name })
const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((x) => x[0])
    .join("")
type Collection = ReturnType<typeof useCollection>

function Follow({ name, following }: { name: string; following: Collection }) {
  const active = following.ids.includes(name)
  return (
    <button
      className="follow"
      aria-label={(active ? "Unfollow " : "Follow ") + name}
      aria-pressed={active}
      onClick={() => following.toggle(name)}
    >
      {active ? <Check size={14} /> : <Plus size={14} />} {active ? "Following" : "Follow"}
    </button>
  )
}
function People({ people, following }: { people: Post[]; following: Collection }) {
  return (
    <div className="people-list">
      {people.map((p) => (
        <div className="person" key={p.author}>
          <a href={artistURL(p.author)}>
            <img src={p.photo} alt="" />
            <span>
              <strong>{p.author}</strong>
              <small>{p.place}</small>
            </span>
          </a>
          <Follow name={p.author} following={following} />
        </div>
      ))}
    </div>
  )
}
function Plate({
  post,
  likes,
  saves,
  creator,
}: {
  post: Post
  likes: Collection
  saves: Collection
  creator: () => void
}) {
  const liked = likes.ids.includes(post.id),
    saved = saves.ids.includes(post.id)
  return (
    <div className="plate" data-liked={liked} data-saved={saved}>
      <PhotoPost
        {...post}
        liked={liked}
        saved={saved}
        likeLabel={liked ? "Unlike" : "Like"}
        saveLabel={saved ? "Unsave" : "Save"}
        onLike={() => likes.toggle(post.id)}
        onSave={() => saves.toggle(post.id)}
        onCreator={creator}
      />
    </div>
  )
}
function Lightbox({
  post,
  likes,
  saves,
  close,
}: {
  post: Post
  likes: Collection
  saves: Collection
  close: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    dialog.current?.showModal()
  }, [])
  return (
    <dialog
      className="photo-detail"
      ref={dialog}
      aria-label={post.title}
      onCancel={close}
      onClick={(e) => {
        if (e.target === dialog.current) close()
      }}
    >
      <div className="detail-inner">
        <header>
          <button className="symbol" onClick={close} aria-label="Close photo">
            <X />
          </button>
        </header>
        <Plate
          post={post}
          likes={likes}
          saves={saves}
          creator={() => {
            close()
            location.hash = artistURL(post.author)
          }}
        />
      </div>
    </dialog>
  )
}
function ContactSheet() {
  const hash = useSyncExternalStore(subscribe, () => location.hash)
  const [path, searchString] = hash.replace(/^#\/?/, "").split("?", 2)
  const params = new URLSearchParams(searchString)
  const page = ["explore", "library", "search", "photographer"].includes(path ?? "") ? path! : "journal"
  const query = params.get("q") ?? "",
    peopleTab = params.get("tab") === "people"
  const followingFeed = page === "journal" && params.get("tab") === "following"
  const libraryTab =
    params.get("tab") === "liked" ? "Liked" : params.get("tab") === "published" ? "Published" : "Saved"
  const collection = page === "explore" ? params.get("collection") ?? "" : ""
  const artist = params.get("name") ?? ""
  const [list, setList] = useState(false),
    [opened, setOpened] = useState<Post>(),
    [publishing, setPublishing] = useState(false)
  const likes = useCollection("contact-sheet.likes.v1"),
    saves = useCollection("contact-sheet.saved.v1"),
    following = useCollection("contact-sheet.following.v1")
  const published = usePublished("photos")
  const own: Post[] = published.items.map((p) => ({
    id: p.id,
    title: p.title,
    author: p.author,
    place: p.place,
    photo: p.poster,
    caption: p.title,
    collection: "",
    tall: true,
  }))
  const catalog = [...own, ...originals]
  const authors = [...new Map(catalog.map((p) => [p.author, p])).values()]
  const needle = query.trim().toLowerCase()
  const matches = (terms: string[]) => terms.some((s) => s.toLowerCase().includes(needle))
  const people = authors.filter((p) => matches([p.author, p.place]))
  function visiblePosts(): Post[] {
    switch (page) {
      case "journal":
        return [...own, ...journal].filter((p) => !followingFeed || following.ids.includes(p.author))
      case "library":
        if (libraryTab === "Published") return own
        return catalog.filter((p) => (libraryTab === "Liked" ? likes : saves).ids.includes(p.id))
      case "photographer":
        return catalog.filter((p) => p.author === artist)
      case "search":
        return catalog.filter((p) => matches([p.title, p.author, p.place, p.caption, p.collection]))
      default:
        return catalog.filter((p) => !collection || p.collection === collection)
    }
  }
  const visible = visiblePosts()
  const heading =
    page === "journal"
      ? feed.examples[0]!.params.heading
      : page === "photographer"
      ? artist
      : page[0]!.toUpperCase() + page.slice(1)
  useEffect(() => {
    document.title = heading + " · Contact Sheet"
    window.scrollTo(0, 0)
    setOpened(undefined)
  }, [page, heading, followingFeed, libraryTab, collection])
  const searchRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (page === "search") searchRef.current?.focus()
  }, [page])
  useEffect(() => {
    const hotkey = (e: KeyboardEvent) => {
      if (
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === "k" &&
        !document.querySelector("dialog[open]")
      ) {
        e.preventDefault()
        location.hash = href("search")
        searchRef.current?.focus()
      }
    }
    window.addEventListener("keydown", hotkey)
    return () => window.removeEventListener("keydown", hotkey)
  }, [])
  function updateQuery(value: string) {
    history.replaceState(null, "", searchURL(value, peopleTab))
    window.dispatchEvent(new Event("hashchange"))
  }
  const nav = destinations.map(({ path: to, label, icon: Icon }) => (
    <a key={to} href={href(to)} aria-current={page === to ? "page" : undefined}>
      <Icon />
      <span>{label}</span>
    </a>
  ))
  const empty =
    page === "photographer"
      ? "No photographs on this profile yet."
      : page === "library"
      ? {
          Saved: "Save a photograph to keep it here.",
          Liked: "Photographs you like will appear here.",
          Published: "Publish your first photograph.",
        }[libraryTab]
      : page === "search"
      ? "No matches. Try a title, photographer, or place."
      : "Follow a photographer to start this feed."
  const profile = visible[0]
  const feedView = page === "journal" || (page === "explore" && list)
  const renderFeed = () => (
    <section className="cs-feed" aria-label="Photo feed">
      {visible.map((p) => (
        <article key={p.id} id={"plate-" + p.id}>
          <Plate
            post={p}
            likes={likes}
            saves={saves}
            creator={() => {
              location.hash = artistURL(p.author)
            }}
          />
        </article>
      ))}
    </section>
  )
  return (
    <div className="cs-shell">
      <aside className="cs-rail">
        <a href={href("journal")} className="brand">
          <span className="brand-mark">
            <Aperture />
          </span>
          Contact Sheet
        </a>
        <nav className="rail-nav" aria-label="Photo library">
          {nav}
        </nav>
        <button className="publish" onClick={() => setPublishing(true)}>
          <Plus size={18} />
          Publish photo
        </button>
        <a className="cutroom-link" href="./cutroom.html">
          <Clapperboard size={18} />
          Cutroom
          <ArrowUpRight size={14} />
        </a>
      </aside>
      <main className={"cs-main page-" + page}>
        <header className="cs-heading">
          <h1>{heading}</h1>
          {page !== "search" && (
            <a className="search-shortcut" href={href("search")} aria-label="Search photographs">
              <Search size={16} />
              <span>Search</span>
              <kbd>⌘ K</kbd>
            </a>
          )}
        </header>
        {page === "journal" && (
          <nav className="section-tabs" aria-label="Journal feeds">
            <a href={href("journal")} aria-current={!followingFeed ? "page" : undefined}>
              All photographs
            </a>
            <a href={href("journal", { tab: "following" })} aria-current={followingFeed ? "page" : undefined}>
              Following
            </a>
          </nav>
        )}
        {page === "library" && (
          <nav className="section-tabs" aria-label="Library feeds">
            {["Saved", "Liked", "Published"].map((tab) => (
              <a
                key={tab}
                href={href("library", { tab: tab.toLowerCase() })}
                aria-current={libraryTab === tab ? "page" : undefined}
              >
                {tab}
              </a>
            ))}
          </nav>
        )}
        {page === "photographer" && (
          <div className="profile-line">
            <span className="initials">{initials(artist)}</span>
            <div>
              <strong>Photographer</strong>
              <small>
                {visible.length} {visible.length === 1 ? "photograph" : "photographs"}
                {profile?.place && " · " + profile.place}
              </small>
            </div>
            {profile && <Follow name={artist} following={following} />}
          </div>
        )}
        {page === "search" && (
          <>
            <label className="search-field">
              <Search />
              <input
                type="search"
                aria-label="Search photographs and people"
                placeholder="Photographs, people, places…"
                value={query}
                ref={searchRef}
                onChange={(e) => updateQuery(e.target.value)}
              />
            </label>
            <nav className="section-tabs" aria-label="Search results">
              <a href={searchURL(query, false)} aria-current={!peopleTab ? "page" : undefined}>
                Photographs <small>{visible.length}</small>
              </a>
              <a href={searchURL(query, true)} aria-current={peopleTab ? "page" : undefined}>
                Photographers <small>{people.length}</small>
              </a>
            </nav>
          </>
        )}
        {page === "explore" && (
          <>
            <nav className="collections" aria-label="Photo collections">
              <a href={href("explore")} aria-current={!collection ? "page" : undefined}>
                <span className="ring">
                  <span className="all-icon">
                    <Images size={24} />
                  </span>
                </span>
                All photos
              </a>
              {collections.map((c) => (
                <a
                  key={c.name}
                  href={href("explore", { collection: c.name })}
                  aria-current={collection === c.name ? "page" : undefined}
                >
                  <span className="ring">
                    <img src={c.cover} alt="" />
                  </span>
                  {c.name}
                </a>
              ))}
            </nav>
            <div className="wall-toolbar">
              <h2>
                {collection || "Photo wall"} <span>{visible.length}</span>
              </h2>
              <div className="layout-switch" role="group" aria-label="Gallery layout">
                <button aria-pressed={!list} aria-label="Masonry layout" onClick={() => setList(false)}>
                  <Grid2X2 />
                </button>
                <button aria-pressed={list} aria-label="Feed layout" onClick={() => setList(true)}>
                  <LayoutList />
                </button>
              </div>
            </div>
          </>
        )}
        {published.error && <p role="alert">{published.error}</p>}
        {page === "search" && peopleTab && people.length > 0 ? (
          <People people={people} following={following} />
        ) : (page === "search" && peopleTab ? people : visible).length === 0 ? (
          <div className="empty">
            <p>{empty}</p>
            {page === "journal" ? (
              <People people={authors} following={following} />
            ) : page === "library" && libraryTab === "Published" ? (
              <button onClick={() => setPublishing(true)}>Publish photo</button>
            ) : page === "search" ? (
              <button onClick={() => updateQuery("")}>Clear search</button>
            ) : (
              <a href={href("explore")}>Explore photographs</a>
            )}
          </div>
        ) : feedView ? (
          <div className={page === "journal" ? "journal-spread" : ""}>
            {renderFeed()}
            {page === "journal" && (
              <aside className="roll-index" aria-label="Photographs in this feed">
                <h2>
                  On this roll <ArrowDownRight size={16} />
                </h2>
                {visible.map((p) => (
                  <button
                    key={p.id}
                    onClick={() => {
                      const target = document.getElementById("plate-" + p.id)
                      target?.scrollIntoView({ block: "start" })
                      target?.querySelector("button")?.focus({ preventScroll: true })
                    }}
                  >
                    <img src={p.photo} alt="" />
                    <span>
                      <strong>{p.title}</strong>
                      <small>{p.place}</small>
                    </span>
                  </button>
                ))}
              </aside>
            )}
          </div>
        ) : (
          <Gallery
            posts={visible}
            curated={page === "explore" && !collection && !own.length}
            saved={saves.ids}
            toggleSave={saves.toggle}
            open={setOpened}
          />
        )}
      </main>
      <nav className="mobile-nav" aria-label="Mobile photo library">
        {nav}
        <button aria-label="Publish photo" onClick={() => setPublishing(true)}>
          <Plus />
          <span>Publish</span>
        </button>
      </nav>
      {publishing && (
        <Publish
          kind="photos"
          saved={() => {
            published.reload()
            location.hash = href("library", { tab: "published" })
          }}
          close={() => setPublishing(false)}
        />
      )}
      {opened && <Lightbox post={opened} likes={likes} saves={saves} close={() => setOpened(undefined)} />}
    </div>
  )
}
createRoot(document.getElementById("root")!).render(<ContactSheet />)
