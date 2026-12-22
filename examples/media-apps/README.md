# Contact Sheet and Cutroom

Two runnable, local-first media apps share a Loom Studio project. Contact Sheet opens with a photo journal. Follow a photographer from their profile to build a personal feed, browse Explore in masonry or list view, search photographs and photographers, or revisit saved, liked and locally published work in the Library. Cutroom is a video library with search, playback, a watch queue and film publishing. The feeds start with seven credited photographs and two playable photo essays. All media ships with the project. [Photography and film credits](public/CREDITS.md)

## Open in Studio

Choose **File → Open Loom Project** and select `examples/media-apps`. Open **PhotoFeed → Field journal** for the redesigned feed. Its Following, Library and photographer compositions cover the other feed states. **PhotoSearch** includes place, people and empty results. **PhotoPost → Liked and saved** previews both active controls. Open **PhotoExplore → Discover** for the two-column masonry composition, or **FilmLibrary → Now showing** for videos. Edit **PhotoTile** to change a gallery tile. Switch to the Alpine dispatch or Mountain shorts composition to inspect another data set. Each screen repeats its reusable PhotoPost or FilmCard. Change a card in Studio to update the instances that use it. The project emits React, React Strict DOM, SwiftUI, Jetpack Compose and Figma composition outputs.

In **Play**, bookmark Canal crossing and open **Saved** to inspect the same post. **Connections** shows how the two screens share state. The page order, links and bindings live in [loom.flow.json](loom.flow.json). Restart to replay the initial state.

## Run the web apps

From an installed Loom workspace, run these commands.

```sh
cd examples/media-apps
npm run dev
```

Open the local address printed by Vite. The photo feed is at `/` and the video library is at `/cutroom.html`. The two browser entry points use the same Loom card components, semantic tokens and screen fixtures as Studio. The React hosts supply the publishing forms, browser video player, filtering and persistence. Followed photographers, likes, saved posts and the watch queue live in localStorage. Published photos, videos and posters live in IndexedDB on the current browser origin.

`npm run typecheck` checks the components and web hosts. `npm run build` creates a static site in `dist/apps`. Both sample films are checked in. To remake the films, run `./render-films.sh` with FFmpeg on PATH, or set `FFMPEG` to a binary with libx264.

## Reproduce the image benchmark

From the repository root on macOS, run the following commands with the workspace dependencies installed.

```sh
node studio/build.mjs
node studio/check-media.mjs
```

The harness opens a temporary project through the packaged Studio worker and checks that the masonry gallery, chronological feed and video library produce all five targets. It appends a 160-post composition by cycling the journal’s real JPEGs with unique post IDs. It then renders the worker's expanded scenes using the release Taffy library, AppKit canvas and ImageIO thumbnail pipeline.

Each case measures cold board setup with an empty layout cache, setup after reopening cached bounds, and elapsed time from first draw until all visible thumbnails paint. A warm-up visits the entire pan path. The timed pass draws 180 positions in a 390 × 480-point viewport backed by a 780 × 960 bitmap. Each pan includes drawing and flushing the bitmap. The harness also checks that a fully offscreen board paints zero layers and compares decoded image dimensions at two zoom levels using fresh thumbnail caches. Repeated photos exercise reuse and culling. Measurements cover local disk and offscreen rendering; network streaming and display presentation need separate measurements.

### Recorded results

Baseline before the journal redesign, across four runs on an arm64 Mac running macOS 27.2. The first populated draw is measured after layout. The long feed reuses four photo files across 160 posts.

| Composition | Layers | Cold layout | Cached setup | First populated draw | Warm pan p95 | Max layers / photos drawn |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Contact Sheet, four posts | 51 | 9.80–24.96 ms | 1.56–2.04 ms | 50.25–63.03 ms | 3.18–3.70 ms | 23 / 2 |
| Cutroom, two films | 31 | 2.38–2.65 ms | 0.94–1.04 ms | 47.32–51.76 ms | 3.41–4.51 ms | 27 / 2 |
| Contact Sheet, 160 posts | 1,923 | 86.17–109.20 ms | 8.74–10.79 ms | 48.42–55.44 ms | 3.20–4.10 ms | 23 / 2 |

At 25% zoom the largest decoded image visible in Contact Sheet measured 512 pixels along its long edge. Cutroom used 256 pixels. At 200% zoom both screens used 2,048 pixels. Fully offscreen boards painted zero layers in all four runs.
