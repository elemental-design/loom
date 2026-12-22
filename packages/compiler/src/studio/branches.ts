import { execFileSync } from "node:child_process"
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  copyFileSync,
  realpathSync,
  symlinkSync,
  unlinkSync,
} from "node:fs"
import { basename, dirname, join, relative, resolve } from "node:path"
import type { Scene } from "./model.js"
import type { StudioSession } from "./session.js"

function git(root: string, ...args: string[]) {
  return gitInput(root, args)
}
function gitInput(root: string, args: string[], input?: string) {
  return execFileSync("git", ["-C", root, ...args], {
    input,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
    maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_LITERAL_PATHSPECS: "1" },
  }).trimEnd()
}
function repository(root: string) {
  try {
    return git(root, "rev-parse", "--show-toplevel")
  } catch {
    return undefined
  }
}
export function branchInfo(root: string) {
  const repo = repository(root)
  if (!repo) return { name: "", repository: false, branches: [], worktrees: [] }
  const name = git(root, "branch", "--show-current")
  const branches = git(root, "for-each-ref", "--format=%(refname:short)", "refs/heads")
    .split("\n")
    .filter(Boolean)
  const worktrees = git(root, "worktree", "list", "--porcelain", "-z")
    .split("\0\0")
    .flatMap((record) => {
      const fields = record.split("\0")
      const tree = fields.find((line) => line.startsWith("worktree "))?.slice(9)
      const branch = fields.find((line) => line.startsWith("branch refs/heads/"))?.slice(18)
      if (!tree || !branch) return []
      const path = join(tree, relative(repo, root))
      return existsSync(join(path, "loom.config.ts")) ? [{ name: branch, path }] : []
    })
  return { name, repository: true, branches, worktrees }
}
function authored(s: StudioSession) {
  const files = new Set([
    "loom.config.ts",
    relative(s.root, resolve(s.root, s.config.tokens)),
    ...s.tokenFiles(),
    "loom.prototype.json",
    "loom.flow.json",
    "package.json",
    ".gitignore",
  ])
  const review = s.config.experiments?.designReview
  if (typeof review === "object" && review) {
    for (const name of [review.brief, review.flow]) if (name) {
      const file = resolve(s.root, name)
      if (file.endsWith(".json") && existsSync(file) && realpathSync(file) === file)
        files.add(relative(s.root, file))
    }
  }
  for (const c of s.components) {
    files.add(c.ir.source)
    if (c.compositionFile) files.add(relative(s.root, c.compositionFile.getFilePath()))
    for (const f of c.fixtures) files.add(relative(s.root, f.path))
  }
  function asset(n: Scene) {
    if (
      n.type === "Image" &&
      typeof n.props.src === "string" &&
      /\.(png|jpe?g|gif|heic|tiff?|webp|bmp|svg)$/i.test(n.props.src)
    ) {
      const name = n.props.src.replace(/^\/+/, "")
      for (const base of ["public", "."]) {
        const path = resolve(s.root, base, name)
        if (
          path.startsWith(s.root + "/") &&
          lstatSync(path, { throwIfNoEntry: false })?.isFile() &&
          realpathSync(path) === path
        ) {
          files.add(relative(s.root, path))
          break
        }
      }
    }
    n.children.forEach(asset)
  }
  s.samples.forEach((sample) => asset(sample.scene))
  if (repository(s.root)) {
    // Include tracked source deletions. ls-files from a subdirectory yields project-relative paths.
    let committed = ""
    try {
      committed = git(s.root, "ls-tree", "-rz", "--name-only", "HEAD", "--", ".")
    } catch {
      /* Initial checkpoint. */
    }
    for (const path of (committed + git(s.root, "ls-files", "-z", "--", ".")).split("\0"))
      if (/\.(loom\.tsx|compositions\.(json|ts)|component)$/.test(path)) files.add(path)
  }
  for (const p of files) {
    if (!p || p.startsWith("../") || !resolve(s.root, p).startsWith(s.root + "/"))
      throw new Error("Branch source is outside this project")
  }
  return [...files]
}
function commitPaths(root: string, title: string, files: string[]) {
  // Respect configured user identity, with a local fallback for standalone Studio projects.
  let name = "Loom Studio",
    email = "studio@localhost"
  try {
    name = git(root, "config", "--get", "user.name") || name
  } catch {}
  try {
    email = git(root, "config", "--get", "user.email") || email
  } catch {}
  return gitInput(
    root,
    [
      "-c",
      "user.name=" + name,
      "-c",
      "user.email=" + email,
      "commit",
      "--only",
      "-m",
      title,
      "--pathspec-from-file=-",
      "--pathspec-file-nul",
    ],
    files.join("\0") + "\0",
  )
}
export function checkpoint(s: StudioSession, message: string) {
  const title = message.trim()
  if (!title) throw new Error("Enter a checkpoint message")
  if (!repository(s.root)) git(s.root, "init", "-b", "main")
  if (git(s.root, "ls-files", "-u")) throw new Error("Resolve the Git merge before creating a checkpoint")
  const tracked = new Set(git(s.root, "ls-files", "-z", "--", ".").split("\0"))
  const files = authored(s)
  const deletions = new Set(
    git(s.root, "diff", "--cached", "--diff-filter=D", "--name-only", "-z", "--", ".").split("\0"),
  )
  const repo = repository(s.root)!
  const paths = files.filter(
    (p) => tracked.has(p) || deletions.has(relative(repo, join(s.root, p))) || existsSync(join(s.root, p)),
  )
  const additions = paths.filter((p) => !tracked.has(p) && existsSync(join(s.root, p)))
  if (additions.length)
    gitInput(
      s.root,
      ["add", "--intent-to-add", "--pathspec-from-file=-", "--pathspec-file-nul"],
      additions.join("\0") + "\0",
    )
  // --only leaves unrelated staged changes out of this checkpoint.
  return commitPaths(s.root, title, paths)
}
export function forkBranch(s: StudioSession, name: string) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9/_-]{0,100}$/.test(name))
    throw new Error("Use letters, digits, slashes, dashes or underscores for the branch")
  git(s.root, "check-ref-format", "--branch", name)
  const root = repository(s.root)
  if (!root) throw new Error("Create the first source checkpoint before branching")
  git(s.root, "rev-parse", "--verify", "HEAD")
  if (branchInfo(s.root).branches.includes(name)) throw new Error("This branch already exists")
  const parent = mkdtempSync(join(dirname(root), basename(root) + "-studio-"))
  const tree = join(parent, "checkout")
  const dest = join(tree, relative(root, s.root))
  git(root, "worktree", "add", "-b", name, tree, "HEAD")
  try {
    mkdirSync(dest, { recursive: true })
    const dirty = new Set(
      git(s.root, "diff", "HEAD", "--relative", "--name-only", "-z", "--", ".").split("\0"),
    )
    const tracked = new Set(git(s.root, "ls-files", "-z", "--", ".").split("\0"))
    for (const p of authored(s)) {
      if (tracked.has(p) && !dirty.has(p)) continue
      const from = join(s.root, p),
        to = join(dest, p)
      mkdirSync(dirname(to), { recursive: true })
      if (
        !realpathSync(dirname(to)).startsWith(realpathSync(tree) + "/") &&
        realpathSync(dirname(to)) !== realpathSync(tree)
      )
        throw new Error("Source destination outside checkout")
      if (lstatSync(to, { throwIfNoEntry: false })?.isSymbolicLink())
        throw new Error("A branch source is symlinked")
      if (existsSync(from)) {
        if (realpathSync(from) !== from) throw new Error("A branch source is symlinked")
        copyFileSync(from, to)
      } else if (existsSync(to)) unlinkSync(to)
    }
    // A local worktree can reuse the original installation when evaluating a workspace's config.
    for (let base = s.root; ; base = dirname(base)) {
      const installed = join(base, "node_modules"),
        link = join(tree, relative(root, base), "node_modules")
      if (existsSync(installed) && !lstatSync(link, { throwIfNoEntry: false }))
        symlinkSync(installed, link, "dir")
      if (base === root) break
    }
    return dest
  } catch (error) {
    throw new Error(
      "Branch created at " + tree + ". Could not copy project sources: " + (error as Error).message,
    )
  }
}
export function integrate(root: string, branch: string) {
  if (!branchInfo(root).branches.includes(branch)) throw new Error("Choose a local branch")
  return git(root, "merge", "--ff-only", "--", branch)
}
