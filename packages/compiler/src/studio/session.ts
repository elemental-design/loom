import { contrastOn, contrastRatio } from "../tokens/contrast.js"
import { type BlockEdit, editFlowBlock, preparePage, type PageEdit } from "./flow.js"
import { LiveDrawing } from "./live-drawing.js"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs"
import { basename, dirname, matchesGlob, relative, resolve } from "node:path"
import { loadConfig, loadTsModule, type LoomConfig } from "../config.js"
import { extractFile } from "../extract/extract.js"
import { validateReferences } from "../gen-swiftui/references.js"
import { formatDiagnostic } from "../diagnostics.js"
import { Project } from "ts-morph"
import { tokenLiteral, changeToken, tokenGroups, type TokenEdit } from "./token-editor.js"
import { promotedId, promoteSource, type Promotion } from "./promotion.js"
import { sourceFingerprint } from "./watch.js"
import { lintFiles } from "../lint/lint.js"
import { vocabFromDef } from "../lint/vocab.js"
import { RAMP_TONES, checkContrast, buildPalette, colorsForSeed } from "../tokens/palette.js"
import { primitiveProps } from "../lint/context.js"
import { resolveValues } from "../lint/resolve.js"
import { PROP_KINDS } from "../lint/style-props.js"
import { validateTokens } from "../tokens/validate.js"
import { experiments, forTargets, verifyDef, projectLibrary, selectLibrary, type ActiveLibrary } from "../tokens/project.js"
import { describe, inspect, checkMatrix } from "../tokens/report.js"
import { previewEdits, type LibraryEdit } from "../tokens/mutations.js"
import type { Context } from "../tokens/sets.js"
import { hash as tokenDigest, invalid, json } from "../tokens/paths.js"
import { withColorTheme, type TokensDef } from "../tokens/define.js"
import { commitChanges, inverse, prepareEdit, type Change, type Edit } from "./edits.js"
import { readComponents, renderScene, type Component, type Scene } from "./model.js"
import { generateTargets, type Sample } from "./targets.js"

const hash = (source: string) => createHash("sha256").update(source).digest("hex")
type PreviewLocations = Record<string, Record<string, { component: string; index: number; path: string }>>

export class StudioSession {
  readonly drawing: LiveDrawing
  root: string
  config!: LoomConfig
  def!: TokensDef
  components: Component[] = []
  samples: (Sample & { index: number })[] = []
  outputs: Record<string, Record<string, string>> = {}
  errors: string[] = []
  themeColors: Record<string, Record<string, string>> = {}
  ramps: Record<string, Record<string, string>> = {}
  colors: Record<string, string> = {}
  ownerVersions: Record<string, string> = {}
  revision = ""
  active?: ActiveLibrary
  private context: Context = {}
  private histories = new Map<string, { old: Change[][]; future: Change[][] }>()
  private editsFor(actor: string) {
    let history = this.histories.get(actor)
    if (!history) {
      history = { old: [], future: [] }
      this.histories.set(actor, history)
    }
    return history
  }
  forgetActor(actor: string) { this.histories.delete(actor); this.drawing.forget(actor) }
  private configHash = ""
  private tokenHash = ""
  private literalTokens = false
  private previewLocations: PreviewLocations = {}
  private previewUses: Record<string, string[]> = {}
  private tokenUses: Record<string, string[]> = {}
  private fingerprint = ""
  private generationFailed = false
  private libraryOutputs?: { stamp: string; generated: ReturnType<typeof generateTargets> }
  private generate?: () => ReturnType<typeof generateTargets>
  get targetsPending() {
    return this.generate !== undefined
  }
  flushTargets() {
    if (!this.generate) return
    try {
      const generated = this.generate()
      this.generationFailed = generated.errors.length > 0
      this.outputs = generated.outputs
      this.errors.push(...generated.errors)
    } catch (error) {
      this.generationFailed = true
      this.errors.push((error as Error).message)
    }
    this.generate = undefined
  }
  constructor(root: string, private readonly deferTargets = false) {
    this.root = realpathSync(root)
    this.drawing = new LiveDrawing(this.root)
  }
  async refresh(force = false) {
    let stamp = this.config ? sourceFingerprint(this) : ""
    if (!force && this.config && stamp === this.fingerprint) return false
    const configHash = hash(readFileSync(resolve(this.root, "loom.config.ts"), "utf8"))
    const config = configHash === this.configHash ? this.config : await loadConfig(this.root)
    if (config !== this.config) stamp = sourceFingerprint(this, config)
    const path = resolve(this.root, config.tokens)
    const lib = config.tokens.endsWith(".json") ? projectLibrary(this.root, config) : undefined
    // An undo or a branch switch may remove the current preview option.
    const context = lib && configHash === this.configHash ? Object.fromEntries(
      Object.entries(this.context).filter(([axis, choice]) => lib.axes.some(a => a.name === axis && a.options.includes(choice))),
    ) : {}
    const active = lib ? selectLibrary(lib, context) : undefined
    const tokenSource = active ? "" : readFileSync(path, "utf8")
    const tokenHash = active?.digest ?? hash(tokenSource)
    const cached = tokenHash === this.tokenHash && configHash === this.configHash
    const parsed = cached || active ? undefined : tokenLiteral(path, tokenSource)
    const def = active?.def ?? (cached ? this.def : parsed?.def ?? await loadTsModule<TokensDef>(path))
    const components = readComponents(this.root, config.components)
    const componentInputs = components.map(c => [
      c.ir.source, c.ir.hash, c.compositionFile?.getFullText(), c.fixtures.map(f => [f.path, f.source]),
    ])
    const revision = hash(JSON.stringify([configHash, tokenHash, def, ...componentInputs]))
    if (!force && revision === this.revision) {
      this.fingerprint = stamp
      return false
    }
    const palette = buildPalette(def)
    const tokenErrors = validateTokens(def)
    const diags = [
      ...tokenErrors,
      ...checkContrast(def, palette.colors),
      ...lintFiles(
        components.map((c) => ({ sf: c.sf, file: c.ir.source })),
        vocabFromDef(def),
      ),
    ]
    const samples = components.flatMap((c) =>
      c.compositions.map((comp, i) => ({
        component: c,
        index: i,
        name: c.ir.name + "Composition" + (i + 1),
        title: c.ir.name + " / " + comp.name,
        scene: renderScene(components, c, comp.props),
        props: comp.props,
      })),
    )
    const uses = new Map<string, Set<string>>()
    const names = new Map(components.map(c => [c.ir.id, c.ir.name]))
    function addUse(key: string, owner: string) {
      if (!uses.has(key)) uses.set(key, new Set())
      uses.get(key)!.add(owner)
    }
    function tokenKey(type: Scene["type"], prop: string) {
      const kind = PROP_KINDS[type][prop]
      if (kind === "color") return "colors"
      if (kind === "radius" || kind === "spacing" || kind === "typography") return kind
    }
    const previewLocations: PreviewLocations = Object.create(null)
    function collectUses(scene: Scene, component: string, index: number, path: string) {
      for (const [prop, value] of Object.entries(scene.props)) {
        const group = tokenKey(scene.type, prop)
        if (!group) continue
        const key = group + "." + String(value)
        const owner = names.get(scene.owner)!
        addUse(key, owner)
        const locations = previewLocations[key] ??= Object.create(null)
        const previous = locations[owner]
        if (!previous || (component === scene.owner && previous.component !== component))
          locations[owner] = { component, index, path }
      }
      scene.children.forEach((child, i) => collectUses(child, component, index, path + "." + i))
    }
    samples.forEach(sample => collectUses(sample.scene, sample.component.ir.id, sample.index, "0"))
    const usageSnapshot = () => Object.fromEntries([...uses].map(([key, owners]) => [key, [...owners].sort()]))
    const previewUses = usageSnapshot()
    for (const { ir } of components) {
      for (const { node, prop, expr } of primitiveProps(ir.root)) {
        const group = tokenKey(node.type, prop)
        if (!group) continue
        const resolved = resolveValues(ir, expr)
        if (resolved.kind === "set") {
          for (const value of resolved.values) addUse(group + "." + String(value), ir.name)
        }
      }
    }
    const errors = diags.map(formatDiagnostic)
    this.generationFailed = diags.some((d) => d.severity === "error")
    if (!active) this.libraryOutputs = undefined
    this.generate = this.generationFailed ? undefined : () => {
      if (!active) return generateTargets(this.root, config, components, samples, def, palette, tokenHash.slice(0, 12))
      // Source edits in a non-default preview must still update every output
      // for the project default. Pure preview changes reuse the existing files.
      const stamp = hash(JSON.stringify([configHash, active.lib.digest, ...componentInputs]))
      if (this.libraryOutputs?.stamp === stamp) return this.libraryOutputs.generated
      const base = json(active.graph.context) === json(active.lib.context()) ? active : selectLibrary(active.lib)
      const colors = base === active ? palette : verifyDef(base.def)
      if (base !== active) {
        const issues = lintFiles(components.map(c => ({ sf: c.sf, file: c.ir.source })), vocabFromDef(base.def))
          .filter(d => d.severity === "error")
        if (issues.length) throw new Error(issues.map(formatDiagnostic).join("\n"))
      }
      const generated = generateTargets(this.root, config, components, samples, forTargets(base), colors, base.digest.slice(0, 12))
      this.libraryOutputs = generated.errors.length ? undefined : { stamp, generated }
      return generated
    }
    this.context = context
    Object.assign(this, {
      active,
      config,
      def,
      configHash,
      tokenHash,
      literalTokens: cached ? this.literalTokens : !!parsed,
      ownerVersions: Object.fromEntries(components.map(c => [c.ir.id, hash(JSON.stringify([
        configHash, c.sf.getFullText(), c.compositionFile?.getFullText(), c.fixtures.map(f=>f.source)
      ]))])),
      previewLocations,
      previewUses,
      tokenUses: usageSnapshot(),
      revision,
      colors: palette.colors,
      themeColors: tokenErrors.length ? {} : Object.fromEntries(Object.keys(def.themes ?? {}).map(name =>
        [name, buildPalette(withColorTheme(def, name)).colors])),
      ramps: palette.ramps,
      components,
      samples,
      errors,
      outputs: {},
    })
    this.fingerprint = active ? sourceFingerprint(this) : stamp
    if (!this.deferTargets) this.flushTargets()
    return true
  }
  private tokenCatalog() {
    return {
      path: this.config.tokens,
      experiments: experiments(this.config),
      library: this.active && describe(this.active.lib, this.active.graph),
      editable: this.literalTokens,
      uses: this.tokenUses,
      previewUses: this.previewUses,
      previewLocations: this.previewLocations,
      ramps: this.ramps,
      rampTones: RAMP_TONES,
      themes: Object.fromEntries(Object.keys(this.themeColors).map(name => [name, this.def.themes![name]])),
      themeColors: this.themeColors,
      collections: Object.fromEntries(Object.entries(this.def.collections ?? {}).filter(([, ids]) =>
        Array.isArray(ids) && ids.every(id => typeof id === "string"))),
      groups: Object.fromEntries(tokenGroups.map(g => [g, this.def[g]])),
      contrast: this.def.contrast.map(([foreground, background, minimum]) => ({ foreground, background, minimum,
        ratio: this.colors[foreground] && this.colors[background] ? contrastOn(this.colors[foreground]!, [this.colors[background]]) : undefined,
      })),
    }
  }
  emptyState(actor = "local") {
    return {
      ownerVersions: this.ownerVersions,
      tokens: this.tokenCatalog(),
      colors: this.colors,
      spacing: this.def.spacing,
      radius: this.def.radius,
      typography: this.def.typography,
      project: basename(this.root),
      revision: this.revision,
      undo: this.histories.get(actor)?.old.length ? true : false,
      redo: this.histories.get(actor)?.future.length ? true : false,
    }
  }
  state(componentId?: string, index = 0, actor = "local") {
    const c = this.components.find((c) => c.ir.id === componentId) ?? this.components[0]!
    const comp = c.compositions[index] ?? c.compositions[0]!
    index = c.compositions.indexOf(comp)
    const sample = this.samples.find(
      (s) => s.component === c && s.name === c.ir.name + "Composition" + (index + 1),
    )!
    return {
      project: basename(this.root),
      root: this.root,
      revision: this.revision,
      selected: c.ir.id,
      index,
      components: this.components.map((c) => ({
        id: c.ir.id,
        name: c.ir.name,
        screen: c.screen,
        inputs: c.ir.params.filter(p => !["action", "child"].includes(p.type)),
        requiredEvents: c.ir.params.filter(p => p.type === "action" && p.required).map(p => p.name),
        compositions: c.compositions.map((s) => s.name),
      })),
      source: c.sf.getFullText(),
      path: c.ir.source,
      compositionSource: comp.fixture?.file.source ?? c.compositionFile?.getFullText() ?? "",
      actions: Object.fromEntries(
        this.components.map((c) => [
          c.ir.id,
          c.ir.params.filter((p) => p.type === "action").map((p) => p.name),
        ]),
      ),
      params: c.ir.params,
      props: comp.props,
      scene: sample.scene,
      definitions: Object.fromEntries(this.components.map((c) => [c.ir.id, c.ir.root])),
      ownerVersions: this.ownerVersions,
      tokens: this.tokenCatalog(),
      colors: this.colors,
      spacing: this.def.spacing,
      radius: this.def.radius,
      typography: this.def.typography,
      generationFailed: this.generationFailed,
      targetsPending: this.targetsPending,
      outputs: this.outputs[sample.name] ?? {},
      errors: this.errors,
      undo: this.histories.get(actor)?.old.length ? true : false,
      redo: this.histories.get(actor)?.future.length ? true : false,
    }
  }
  async change(revision: string, owner: string, edit: Edit, actor = "local") {
    await this.refresh()
    if (revision !== this.revision)
      throw new Error("Source changed on disk. Review the reloaded component and retry.")
    const c = this.components.find((component) => component.ir.id === owner)
    if (!c) throw new Error("Component changed on disk")
    const original = c.sf.getFullText()
    let change: Change
    try {
      change = prepareEdit(c, edit, this.def, this.components)
      if (edit.op !== "argument" && edit.op !== "variation") {
        c.sf.replaceWithText(change.after!)
        if (edit.op === "instance") {
          const result = extractFile(c.sf, c.ir.source)
          if (!result.ir) throw new Error(result.diagnostics.map(formatDiagnostic).join("\n"))
          const graph = new Map(this.components.map((d) => [d.ir.id, d.ir]))
          graph.set(c.ir.id, result.ir)
          validateReferences(result.ir, graph)
        }
        const errors = lintFiles(
          this.components.map((c) => ({ sf: c.sf, file: c.ir.source })),
          vocabFromDef(this.def),
        ).filter((d) => d.severity === "error")
        if (errors.length) throw new Error(errors.map(formatDiagnostic).join("\n"))
      }
    } finally {
      // Keep the last acknowledged tree intact until the compare-and-write succeeds.
      if (c.sf.getFullText() !== original) c.sf.replaceWithText(original)
    }
    if (change.before === change.after) return
    await this.record(change, actor)
  }
  private async record(change: Change | Change[], actor: string) {
    const changes = (Array.isArray(change) ? change : [change]).filter(c => c.before !== c.after)
    if (!changes.length) return
    commitChanges(this.root, changes)
    const history = this.editsFor(actor)
    history.old.push(changes)
    if (history.old.length > 80) history.old.shift()
    history.future = []
    await this.refresh()
  }
  async editPage(digest: string, screen: string, edit: PageEdit, preview: boolean, revision?: string) {
    await this.refresh()
    if ((edit.kind === "insert" || edit.kind === "applyComposition") && revision !== this.revision) throw new Error("Component changed. Choose the component again.")
    const draft = preparePage(this.root, this.components, digest, screen, edit)
    if (!preview) await this.record(draft.change, "local")
    return draft
  }
  async editBlock(digest: string, screen: string, block: string, edit: BlockEdit) {
    await this.refresh()
    await this.record(editFlowBlock(this.root, this.components, digest, screen, block, edit), "local")
  }
  compareComponents(previews: { component: string; index: number }[]) {
    const keys = new Set(previews.map(p => JSON.stringify([p.component, p.index])))
    return this.samples.filter(s => keys.has(JSON.stringify([s.component.ir.id, s.index])))
      .map(s => ({ id: s.component.ir.id, index: s.index, revision: this.revision, name: s.title, scene: s.scene }))
  }
  async previewSeed(revision: string, name: string, hex: string) {
    await this.refresh()
    if (revision !== this.revision) throw new Error("Tokens changed on disk. Reopen the seed to preview it.")
    if (!Object.hasOwn(this.def.seeds, name) || !/^#[0-9a-f]{6}$/i.test(hex)) throw new Error("Choose a seed and six-digit hex color")
    const proposedColor = colorsForSeed(name, hex)
    const impact = (effective: TokensDef, current: Record<string, string>) => {
      const proposed = Object.fromEntries(Object.entries(effective.colors)
        .flatMap(([key, role]) => role.from === name ? [[key, proposedColor(role.tone)]] : []))
      const roles = Object.keys(proposed).sort().map(key => ({
        name: key, before: current[key]!, after: proposed[key]!, uses: this.tokenUses["colors." + key] ?? [],
      }))
      const pairs = effective.contrast.filter(([fg, bg]) => Object.hasOwn(proposed, fg) || Object.hasOwn(proposed, bg))
        .map(([foreground, background, minimum]) => ({ foreground, background, minimum,
          ratio: contrastRatio(proposed[foreground] ?? current[foreground]!, proposed[background] ?? current[background]!) }))
      return { roles, pairs }
    }
    const themes = Object.keys(this.themeColors).sort().map(theme => ({
      name: theme, ...impact(withColorTheme(this.def, theme), this.themeColors[theme]!),
    })).filter(theme => theme.roles.length)
    return { revision, name, hex, ...impact(this.def, this.colors), themes }
  }
  private requireLibrary() {
    return this.active ?? invalid("Enable a JSON library for this operation", this.config.tokens)
  }
  private lintInputs() {
    return this.components.map(c => ({ sf: c.sf, file: c.ir.source }))
  }
  libraryReport(prefix?: string) {
    return inspect(this.requireLibrary(), this.tokenUses, prefix)
  }
  checkLibrary(all: boolean) {
    const { lib, graph } = this.requireLibrary()
    return checkMatrix(lib, all ? lib.combinations() : [graph.context], this.lintInputs())
  }
  async chooseContext(context: Context) {
    await this.refresh()
    const active = this.requireLibrary()
    active.lib.context(context)
    const previous = this.context
    this.context = context
    try { await this.refresh(true) } catch (error) { this.context = previous; throw error }
  }
  async editLibrary(revision: string, edits: LibraryEdit[], apply?: string) {
    await this.refresh()
    if (revision !== this.revision) invalid("Project changed. Review these edits again.", this.config.tokens)
    const { changes, review } = previewEdits(this.requireLibrary(), edits, this.lintInputs(), this.tokenUses)
    review.id = tokenDigest(json([this.revision, review.id]))
    if (apply !== undefined) {
      if (apply !== review.id) invalid("Stale review. Preview these edits again.", this.config.tokens)
      await this.record(changes, "local")
    }
    return review
  }
  async editToken(revision: string, edit: TokenEdit, actor = "local") {
    await this.refresh()
    if (this.active) invalid("Use the token library editor for JSON sources", this.config.tokens)
    if (revision !== this.revision) throw new Error("Tokens changed on disk. Review the latest value and retry.")
    const path = resolve(this.root, this.config.tokens)
    const before = readFileSync(path, "utf8")
    if (hash(before) !== this.tokenHash) throw new Error("Tokens changed on disk")
    if (edit.action === "delete") {
      const users = this.tokenUses[edit.group + "." + edit.name]
      if (users?.length) throw new Error("Token is used by " + users.join(", "))
    }
    const { after, def } = changeToken(path, before, edit)
    const diagnostics = validateTokens(def)
    if (!diagnostics.length) {
      diagnostics.push(...checkContrast(def, buildPalette(def).colors))
      diagnostics.push(...lintFiles(this.components.map(c => ({ sf: c.sf, file: c.ir.source })), vocabFromDef(def)))
    }
    const errors = diagnostics.filter(d => d.severity === "error")
    if (errors.length) throw new Error(errors.map(formatDiagnostic).join("\n"))
    await this.record({ path, before, after }, actor)
  }
  async addComponent(owner: string, name: string, revision: string, screen = false, promotion?: Promotion, actor = "local") {
    await this.refresh()
    if (this.revision !== revision) throw new Error("Project changed. Reload before creating a component.")
    const c = this.components.find((c) => c.ir.id === owner)
    if (!/^[A-Z][A-Za-z0-9]*$/.test(name)) throw new Error("Use a component name such as StationCard")
    const id = promotedId(name)
    if (this.components.some((c) => c.ir.name.toLowerCase() === name.toLowerCase() || c.ir.id === id))
      throw new Error("Component already exists")
    const pattern = resolve(this.root, this.config.components)
    const segments = pattern.split("/")
    const wildcard = segments.findIndex((s) => /[*?{[(]/.test(s))
    const base = wildcard < 0 ? dirname(pattern) : segments.slice(0, wildcard).join("/")
    const file = name + ".loom.tsx"
    const path = [
      c && resolve(dirname(c.sf.getFilePath()), file),
      resolve(base, file),
      resolve(base, name, file),
    ].find((candidate): candidate is string => Boolean(candidate && matchesGlob(candidate, pattern)))
    if (!path || !path.startsWith(this.root + "/"))
      throw new Error(`The filename ${name}.loom.tsx must match ${this.config.components}`)
    let existing = dirname(path)
    while (!existsSync(existing)) existing = dirname(existing)
    if (realpathSync(existing) !== existing) throw new Error("Refusing symlinked component directory")
    mkdirSync(dirname(path), { recursive: true })
    const frame = name === "Frame" ? "LoomFrame" : "Frame"
    const fill = Object.hasOwn(this.def.colors, "surface") ? ' background="surface"' : ""
    const size = screen ? 'width="fill" height="fill"' : "width={360} height={480}"
    const classification = screen ? ', kind: "screen"' : ""
    const after = promotion
      ? promoteSource(name, id, promotion, this.def)
      : `import { View as ${frame} } from "@loom/primitives"\n\nexport const loom = { id: "${id}", version: "1.0.0"${classification} } as const\n\nexport function ${name}() {\n  return <${frame} ${size}${fill} />\n}\n`
    if (promotion) {
      const sf = new Project({ useInMemoryFileSystem: true }).createSourceFile(path, after)
      const errors = lintFiles(
        [
          ...this.components.map((c) => ({ sf: c.sf, file: c.ir.source })),
          { sf, file: relative(this.root, path) },
        ],
        vocabFromDef(this.def),
      ).filter((d) => d.severity === "error")
      if (errors.length) throw new Error(errors.map(formatDiagnostic).join("\n"))
    }
    const change = { path, before: null, after }
    await this.record(change, actor)
    return id
  }
  async history(redo: boolean, actor = "local") {
    const history = this.editsFor(actor)
    const from = redo ? history.future : history.old,
      to = redo ? history.old : history.future
    const change = from.at(-1)
    if (!change) return
    commitChanges(this.root, redo ? change : [...change].reverse().map(inverse))
    from.pop()
    to.push(change)
    await this.refresh()
  }
  tokenFiles() {
    if (!this.active) return []
    const { documents, file } = this.active.lib
    const files = new Set(documents.files.keys())
    if (basename(file) === "$metadata.json")
      files.add(relative(this.root, resolve(this.root, dirname(file), "$themes.json")))
    return [...files]
  }
  watches(path: string) {
    return (
      path === "loom.config.ts" ||
      this.tokenFiles().includes(path) ||
      path === relative(this.root, resolve(this.root, this.config?.tokens ?? "loom.tokens.ts")) ||
      (/\.(loom\.tsx|compositions\.(ts|json)|component)$/.test(path) &&
        !path.split("/").some((p) => [".git", "node_modules", "dist"].includes(p)))
    )
  }
}
