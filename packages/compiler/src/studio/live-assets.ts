import { createHash } from "node:crypto"
import { execFile } from "node:child_process"
import { lstatSync, realpathSync } from "node:fs"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { promisify } from "node:util"
import type { Scene } from "./model.js"

const sips = promisify(execFile)
interface ImageInfo {
  key: string
  width: number
  height: number
}
export class LiveAssets {
  private images = new Map<string, { file: string; info: Promise<ImageInfo> }>()
  private active = 0
  constructor(private root: string) {}
  private stamp(file: string) {
    const stat = lstatSync(file, { bigint: true, throwIfNoEntry: false })
    if (!stat?.isFile() || !file.startsWith(this.root + "/") || realpathSync(file) !== file) return
    return createHash("sha256").update([file, stat.size, stat.mtimeNs, stat.ino].join("|")).digest("hex")
  }
  async catalog(scene: Scene) {
    const paths = new Set<string>()
    function visit(layer: Scene) {
      if (layer.type === "Image" && typeof layer.props.src === "string") paths.add(layer.props.src)
      layer.children.forEach(visit)
    }
    visit(scene)
    const catalog: Record<string, ImageInfo> = Object.create(null)
    for (const path of paths) {
      if (!/\.(png|jpe?g|gif|heic|tiff?|webp|bmp)$/i.test(path) || path.includes("://")) continue
      const name = path.replace(/^\/+/, "")
      for (const base of ["public", "."]) {
        const file = resolve(this.root, base, name)
        const key = this.stamp(file)
        if (!key) continue
        let item = this.images.get(key)
        if (!item) {
          const info = sips(
            "/usr/bin/sips",
            ["-g", "pixelWidth", "-g", "pixelHeight", "-g", "orientation", file],
            { timeout: 10000 },
          ).then(({ stdout }) => {
            const w = Number(stdout.match(/pixelWidth: (\d+)/)?.[1]),
              h = Number(stdout.match(/pixelHeight: (\d+)/)?.[1])
            if (!w || !h) throw new Error("Image dimensions unavailable")
            const rotated = Number(stdout.match(/orientation: (\d+)/)?.[1]) >= 5
            return { key, width: rotated ? h : w, height: rotated ? w : h }
          })
          item = { file, info }
          this.images.set(key, item)
        }
        try {
          catalog[path] = await item.info
        } catch {
          this.images.delete(key)
        }
        break
      }
    }
    return catalog
  }
  async thumbnail(key: string, pixels: number) {
    const item = this.images.get(key)
    if (
      !item ||
      this.stamp(item.file) !== key ||
      !Number.isInteger(pixels) ||
      pixels < 16 ||
      pixels > 8192 ||
      (pixels & (pixels - 1)) !== 0
    )
      throw new Error("Unknown image or resolution")
    if (this.active >= 4) throw new Error("Thumbnail service busy")
    this.active++
    try {
      const dir = await mkdtemp(join(tmpdir(), "loom-thumb-"))
      try {
        const output = join(dir, "preview.png")
        const { width, height } = await item.info
        await sips(
          "/usr/bin/sips",
          [
            "-Z",
            String(Math.min(pixels, Math.max(width, height))),
            "-s",
            "format",
            "png",
            item.file,
            "--out",
            output,
          ],
          { timeout: 20000 },
        )
        return await readFile(output)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    } finally {
      this.active--
    }
  }
}
