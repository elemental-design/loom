import { useSyncExternalStore } from "react"
import { Bookmark } from "lucide-react"
import { PhotoTile } from "../components/PhotoTile.loom"
import explore from "../components/PhotoExplore.compositions.json"

export const { left, right, collections } = explore.examples[0]!.params
export type Post = (typeof left)[number]
export const originals = Array.from({ length: Math.max(left.length, right.length) }, (_, n) =>
  [left[n], right[n]].filter((p): p is Post => !!p)
).flat()
const wide = window.matchMedia("(min-width: 1080px)")
function subscribeWidth(change: () => void) {
  wide.addEventListener("change", change)
  return () => wide.removeEventListener("change", change)
}
function balance(posts: Post[], count: number) {
  const lanes = Array.from({ length: count }, () => [] as Post[])
  const heights = lanes.map(() => 0)
  for (const post of posts) {
    const i = heights.indexOf(Math.min(...heights))
    lanes[i]!.push(post)
    heights[i]! += (post.tall ? 1.25 : 0.78) + 0.24
  }
  return lanes
}
export function Gallery({
  posts,
  curated = false,
  saved,
  toggleSave,
  open,
}: {
  posts: Post[]
  curated?: boolean
  saved: string[]
  toggleSave: (id: string) => void
  open: (p: Post) => void
}) {
  const columns = useSyncExternalStore(subscribeWidth, () => (wide.matches ? 3 : 2))
  const lanes = columns === 2 && curated ? [left, right] : balance(posts, columns)
  return (
    <section className="photo-wall" aria-label="Photo wall">
      {lanes.map((lane, i) => (
        <div className="photo-lane" key={i}>
          {lane.map((p) => (
            <article className={p.tall ? "tall" : "wide"} key={p.id}>
              <PhotoTile {...p} onOpen={() => open(p)} />
              <button
                className="quick-save"
                aria-label={`${saved.includes(p.id) ? "Unsave" : "Save"} ${p.title}`}
                aria-pressed={saved.includes(p.id)}
                onClick={() => toggleSave(p.id)}
              >
                <Bookmark size={16} />
              </button>
            </article>
          ))}
        </div>
      ))}
    </section>
  )
}
