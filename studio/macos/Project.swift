import AppKit
import SwiftUI

enum Value: Codable, Equatable {
  case string(String)
  case number(Double)
  case bool(Bool)
  case array([Value])
  case object([String: Value])
  case null
  init(from decoder: Decoder) throws {
    let c = try decoder.singleValueContainer()
    if c.decodeNil() {
      self = .null
    } else if let v = try? c.decode(String.self) {
      self = .string(v)
    } else if let v = try? c.decode(Double.self) {
      self = .number(v)
    } else if let v = try? c.decode([String: Value].self) {
      self = .object(v)
    } else if let v = try? c.decode([Value].self) {
      self = .array(v)
    } else {
      self = .bool(try c.decode(Bool.self))
    }
  }
  func encode(to encoder: Encoder) throws {
    var c = encoder.singleValueContainer()
    switch self {
    case .null: try c.encodeNil()
    case .string(let v): try c.encode(v)
    case .number(let v): try c.encode(v)
    case .bool(let v): try c.encode(v)
    case .array(let v): try c.encode(v)
    case .object(let v): try c.encode(v)
    }
  }
  var text: String {
    switch self {
    case .string(let v): return v
    case .number(let n): return NSNumber(value: n).stringValue
    case .bool(let b): return b ? "true" : "false"
    case .null: return ""
    default: return (try? String(decoding: JSONEncoder().encode(self), as: UTF8.self)) ?? ""
    }
  }
  var number: CGFloat? {
    if case .number(let n) = self { return CGFloat(n) }
    return nil
  }
  var object: [String: Value]? {
    if case .object(let v) = self { return v }
    return nil
  }
}

struct Layer: Codable {
  let type, owner, node: String
  let display, insertionAnchor, instanceOwner, action: String?
  let props: [String: Value]
  var children: [Layer]
  var key: String { owner + "/" + node }
  var title: String {
    type == "Text" ? props["content"]?.text ?? "Text" : props["label"]?.text ?? display ?? type
  }
  func matchingChildIndices(_ query: String, at path: String) -> [Int] {
    let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !term.isEmpty else { return Array(children.indices) }
    func matches(_ layer: Layer, _ location: String) -> Bool {
      let fields = [layer.display, layer.title, layer.type, location, layer.props["src"]?.text,
        layer.props["content"]?.text, layer.props["name"]?.text, layer.props["background"]?.text]
      if fields.contains(where: { $0?.localizedCaseInsensitiveContains(term) == true }) { return true }
      return layer.children.indices.contains { matches(layer.children[$0], location + "." + String($0)) }
    }
    return children.indices.filter { matches(children[$0], path + "." + String($0)) }
  }

  var canInsert: Bool {
    ["VStack", "HStack", "ZStack", "Pressable"].contains(type)
      && display?.range(of: "^(Loom)*Rectangle$", options: .regularExpression) == nil
  }
  var icon: String {
    switch type {
    case "Text": return "textformat"
    case "HStack": return "rectangle.split.3x1"
    case "VStack": return "rectangle.split.1x2"
    case "ZStack": return "square.2.layers.3d"
    case "Spacer": return "arrow.left.and.right"
    case "Divider": return "minus"
    case "Icon": return "sparkle"
    case "Image": return "photo"
    default: return "hand.tap"
    }
  }
}
struct LayerDefinition: Decodable {
  let id: String
  let props: [String: Value]?
  let children: [LayerDefinition]?
  func find(_ target: String) -> LayerDefinition? {
    if id == target { return self }
    for child in children ?? [] { if let found = child.find(target) { return found } }
    return nil
  }
}
struct LibraryItem: Decodable, Identifiable {
  let id, name: String
  let inputs: [Parameter]?
  let requiredEvents: [String]?
  let compositions: [String]
  let screen: Bool?
}
struct Parameter: Decodable, Identifiable {
  struct Field: Decodable { let name, type: String }
  let fields: [Field]?
  let name, type: String
  let values: [String]?
  let `default`: Value?
  var id: String { name }
}
struct Typography: Decodable { let size, line, weight: CGFloat }
struct TokenLibraryInfo: Decodable {
  struct Axis: Decodable { let name: String; let options: [String] }
  struct Source: Decodable, Identifiable {
    let set, file, status: String
    let editable: Bool
    let priority, slot: Int?
    var id: String { self.set + "\n" + file + (slot.map { "\n" + String($0) } ?? "") }
    var title: String { self.set + (slot.map { " · " + String($0 + 1) } ?? "") }
  }
  let axes: [Axis]
  let context: [String: String]
  let count, combinations: Int
  let entry, format: String
  let primary: String?
  let rootFontSize: CGFloat?
  let sources: [Source]

  var uniqueSources: [Source] {
    var seen = Set<String>()
    return sources.filter { seen.insert($0.id).inserted }
  }

  func overrides(for token: LibraryToken) -> [Source] {
    guard let origin = uniqueSources.first(where: { $0.id == token.sourceID }), let priority = origin.priority else { return [] }
    return uniqueSources.filter {
      $0.status == "enabled" && $0.editable && ($0.priority ?? -1) > priority &&
        ($0.file != token.file || $0.slot != token.slot || $0.file == entry && format != "dtcg")
    }.sorted { ($0.priority ?? -1) > ($1.priority ?? -1) }
  }
}

struct LibraryToken: Decodable, Identifiable {
  let path, type, file, set, origin: String
  let slot: Int?
  var sourceID: String { self.set + "\n" + file + (slot.map { "\n" + String($0) } ?? "") }
  let description, hex, binding, team: String?
  var assignedTeam: String {
    if case .string(let value) = extensions?.object?["dev.loom.ownership"]?.object?["team"] { return value }
    return ""
  }
  var inputs: [String] {
    origin == path || references.contains(origin) ? references : [origin] + references
  }
  let raw, value: Value
  let deprecated, extensions, modifier: Value?
  let editable, sourceOnly: Bool
  let references, dependents, uses, overrides: [String]
  var id: String { path }
  var isDeprecated: Bool { deprecated != nil && deprecated != .bool(false) }
  var summary: String {
    if let hex { return hex.uppercased() }
    if let v = value.object?["value"], let unit = value.object?["unit"] { return v.text + unit.text }
    if case .object = value { return type }
    return value.text
  }
  var alias: String {
    if case .string(let expression) = raw, expression.contains("{") { return expression }
    if let pointer = raw.object?["$ref"] { return pointer.text }
    return ""
  }
}

struct LibraryOrganization: Decodable {
  struct Theme: Decodable, Identifiable {
    let name, axis: String
    let states: [String: String]?
    let sources: [String]?
    let inline: Int?
    let isDefault: Bool?
    var id: String { axis + "\n" + name }
  }
  let order: [String]
  let themes: [Theme]
  let addSet: Bool
  let format: String
}
struct TokenLibraryReport: Decodable {
  struct Destination: Decodable { let group, path: String? }
  let destination: Destination?
  let management: LibraryOrganization?
  struct Note: Decodable { let path, message: String }
  let revision: String
  struct StoredGraph: Decodable {
    let path, to, set, file: String
    let slot: Int?
    let nodes: Value
  }
  let graphs: [StoredGraph]?
  let tokens: [LibraryToken]
  let notes: [Note]
}

struct RecipeOutput: Decodable, Identifiable {
  let path: String
  let value: Value
  let hex: String?
  var id: String { path }
  var summary: String {
    if let hex { return hex.uppercased() }
    if let fields = value.object { return (fields["value"]?.text ?? "") + (fields["unit"]?.text ?? "") }
    return value.text
  }
}

struct TokenLibraryReview: Decodable {
  struct Row: Decodable {
    let path, kind: String
    let before, after: Value?
    let breaking: Bool
  }
  struct Variant: Decodable {
    let context: [String: String]
    let changes: [Row]
    var title: String { context.keys.sorted().compactMap { context[$0] }.joined(separator: " · ") }
  }
  let id: String
  let checked: Int
  let components, files, teams: [String]
  let breaking: Int
  let changed: [Variant]
}

struct TokenLibraryCheck: Decodable {
  struct Result: Decodable {
    let contrast: [TokenCatalog.Contrast]
    let context: [String: String]
    let deprecated: [String]
  }
  let checked: Int
  let results: [Result]
}

struct TokenCatalog: Decodable {
  struct Experiments: Decodable { let tokenStudio, designReview: Bool }
  var experiments: Experiments?
  var library: TokenLibraryInfo?
  struct Override: Codable, Equatable { var from: String; var tone: Int }
  struct Theme: Decodable { let colors: [String: Override] }
  let themes: [String: Theme]?
  let themeColors: [String: [String: String]]?
  let ramps: [String: [String: String]]?
  let rampTones: [String: Int]?
  let collections: [String: [String]]?
  struct Contrast: Decodable {
    let foreground, background: String
    let minimum: Double
    let ratio: Double?
  }
  let editable: Bool
  let path: String
  let groups: [String: [String: Value]]
  struct PreviewLocation: Decodable { let component, path: String; let index: Int }
  let previewLocations: [String: [String: PreviewLocation]]?
  let previewUses: [String: [String]]?
  let uses: [String: [String]]
  let contrast: [Contrast]
  func suggestedThemeCopyName(_ original: String) -> String {
    let stem = original + "-copy"
    var candidate = stem, suffix = 2
    while themes?[candidate] != nil {
      candidate = stem + "-" + String(suffix)
      suffix += 1
    }
    return candidate
  }

  func newThemeNameError(_ name: String) -> String? {
    if name.isEmpty { return "Enter a theme name." }
    if name == "constructor" || name.range(of: #"^[a-z][a-z0-9-]*\z"#, options: .regularExpression) == nil {
      return "Start with a lowercase letter and use lowercase letters, numbers or hyphens."
    }
    return themes?[name] == nil ? nil : "A theme with this name already exists."
  }

  func rolesUsingSeed(_ seed: String) -> Set<String> {
    let base = (groups["colors"] ?? [:]).filter { $0.value.object?["from"]?.text == seed }.keys
    return (themes ?? [:]).values.reduce(into: Set(base)) { names, theme in
      names.formUnion(theme.colors.filter { $0.value.from == seed }.keys)
    }
  }
}
struct TokenCollectionDraft {
  enum Scope: String, CaseIterable { case all = "All", members = "Members", changed = "Changed" }
  let saved: Set<String>
  var members: Set<String>

  init(_ ids: [String]) {
    saved = Set(ids)
    members = saved
  }

  func visible(_ ids: [String], scope: Scope, path: String, search: String) -> [String] {
    let term = search.trimmingCharacters(in: .whitespacesAndNewlines)
    return ids.filter { id in
      guard path.isEmpty || id.hasPrefix(path + "."),
        term.isEmpty || id.localizedCaseInsensitiveContains(term) else { return false }
      switch scope {
      case .all: return true
      case .members: return members.contains(id)
      case .changed: return members.contains(id) != saved.contains(id)
      }
    }
  }
}

struct ColorThemeDraft {
  enum Scope: String, CaseIterable { case all = "All", overrides = "Overrides", changed = "Changed" }
  struct Role: Identifiable {
    let id, comment: String
    let base: TokenCatalog.Override
  }
  let roles: [Role]
  let saved: [String: TokenCatalog.Override]
  var overrides: [String: TokenCatalog.Override]

  init(_ catalog: TokenCatalog, theme: String?) {
    saved = theme.flatMap { catalog.themes?[$0]?.colors } ?? [:]
    overrides = saved
    roles = (catalog.groups["colors"] ?? [:]).compactMap { name, definition in
      guard let fields = definition.object, let seed = fields["from"]?.text,
        let tone = fields["tone"]?.number else { return nil }
      return Role(id: name, comment: fields["comment"]?.text ?? "", base: .init(from: seed, tone: Int(tone)))
    }.sorted { $0.id < $1.id }
  }

  mutating func inherit(_ roles: [Role]) {
    for role in roles { overrides.removeValue(forKey: role.id) }
  }

  mutating func setSeed(_ seed: String, for roles: [Role]) {
    for role in roles {
      var value = overrides[role.id] ?? role.base
      guard value.from != seed else { continue }
      value.from = seed
      overrides[role.id] = value
    }
  }

  func visible(_ scope: Scope, search: String, path: String = "") -> [Role] {
    let term = search.trimmingCharacters(in: .whitespacesAndNewlines)
    return roles.filter { role in
      guard path.isEmpty || role.id.hasPrefix(path + ".") else { return false }
      let value = overrides[role.id]
      if scope == .overrides && value == nil { return false }
      if scope == .changed && value == saved[role.id] { return false }
      return term.isEmpty || [role.id, role.comment, (value ?? role.base).from].contains {
        $0.localizedCaseInsensitiveContains(term)
      }
    }
  }
}
struct RemoteImage: Decodable {
  let key: String
  let width, height: CGFloat
}
struct Snapshot: Decodable {
  let imageAssets: [String: RemoteImage]?
  let ownerVersions: [String: String]?
  let tokens: TokenCatalog?
  let project, root, revision, selected, source, path, compositionSource: String
  let index: Int
  let components: [LibraryItem], params: [Parameter]
  let props: [String: Value], scene: Layer
  let definitions: [String: LayerDefinition]
  let colors: [String: String], spacing, radius: [String: CGFloat], typography: [String: Typography]
  let outputSources: [String: String]?
  let outputs: [String: String], errors: [String]
  let actions: [String: [String]]?
  let undo, redo: Bool
  let targetsPending, generationFailed: Bool?
  var item: LibraryItem { components.first { $0.id == selected }! }
}
struct EmptyProject: Decodable {
  let tokens: TokenCatalog?
  let colors: [String: String]?, spacing, radius: [String: CGFloat]?,
    typography: [String: Typography]?
  let project, revision: String
  let undo, redo: Bool
}
struct BranchInfo: Decodable {
  struct Worktree: Decodable { let name, path: String }
  let worktrees: [Worktree]
  let name: String
  let repository: Bool
  let branches: [String]
}
struct Playback: Decodable {
  let canGoBack, canGoForward: Bool?
  struct Page: Decodable, Identifiable { let id, title: String; let url: String? }
  struct Port: Decodable { let name: String; let required: Bool }
  struct Block: Decodable, Identifiable { let id, type: String; let fixture: String?; let ports: [Port]?; let content, values: [String: Value]?; let bindings: [String: String]?; let visibleWhen: String? }
  let visibleIds: [String]
  let entry: String
  let pages: [Page]
  let blocks: [Block]
  let digest: String
  struct Connection: Decodable, Identifiable {
    let screen, block, event, kind, target: String
    var id: String { screen + ":" + block + ":" + event }
  }
  let connections: [Connection]
  let screen, title: String
  let url: String?
  let state: [String: Bool]
  let scene: Layer

  func orderMovingVisibleBlock(from source: Int, toSlot slot: Int) -> [String]? {
    guard visibleIds.indices.contains(source), (0...visibleIds.count).contains(slot),
      slot != source, slot != source + 1 else { return nil }
    var reordered = visibleIds
    let id = reordered.remove(at: source)
    reordered.insert(id, at: slot > source ? slot - 1 : slot)
    let visible = Set(visibleIds)
    var order = blocks.map(\.id)
    let slots = order.indices.filter { visible.contains(order[$0]) }
    guard slots.map({ order[$0] }) == visibleIds else { return nil }
    for (position, block) in zip(slots, reordered) { order[position] = block }
    return order
  }
}
struct SeedImpact: Decodable {
  struct Role: Decodable {
    let name, before, after: String
    let uses: [String]
  }
  struct Theme: Decodable {
    let name: String
    let roles: [Role]
    let pairs: [TokenCatalog.Contrast]
  }
  let themes: [Theme]?
  let revision, name, hex: String
  let roles: [Role]
  let pairs: [TokenCatalog.Contrast]
}
struct PreviewSelection: Hashable {
  let component: String
  let index: Int
}
struct ComparisonPins: Codable, Equatable {
  struct Fixture: Codable, Hashable {
    let component, name: String
    let occurrence: Int

    init(component: String, name: String, occurrence: Int) {
      self.component = component; self.name = name; self.occurrence = occurrence
    }
    init(item: LibraryItem, index: Int) {
      component = item.id
      name = item.compositions[index]
      occurrence = item.compositions[..<index].filter { $0 == item.compositions[index] }.count
    }
  }
  var fixtures = Set<Fixture>()
  var themes = Set<String>()
  var devices = Set<PreviewDevice>()

  init() {}
  init(from decoder: Decoder) throws {
    let data = try decoder.container(keyedBy: CodingKeys.self)
    fixtures = try data.decode(Set<Fixture>.self, forKey: .fixtures)
    themes = try data.decode(Set<String>.self, forKey: .themes)
    devices = try data.decodeIfPresent(Set<PreviewDevice>.self, forKey: .devices) ?? []
  }

  func selections(in items: [LibraryItem]) -> Set<PreviewSelection> {
    var selections = Set<PreviewSelection>()
    for item in items where fixtures.contains(where: { $0.component == item.id }) {
      var occurrences: [String: Int] = [:]
      for (index, name) in item.compositions.enumerated() {
        let occurrence = occurrences[name, default: 0]
        occurrences[name] = occurrence + 1
        if fixtures.contains(Fixture(component: item.id, name: name, occurrence: occurrence)) {
          selections.insert(PreviewSelection(component: item.id, index: index))
        }
      }
    }
    return selections
  }

  private static func key(_ folder: URL) -> String {
    "comparisonPins/" + folder.resolvingSymlinksInPath().standardizedFileURL.path
  }
  static func load(_ folder: URL?, defaults: UserDefaults = .standard) -> Self {
    guard let folder, let data = defaults.data(forKey: key(folder)),
      let pins = try? JSONDecoder().decode(Self.self, from: data) else { return Self() }
    return pins
  }
  func save(_ folder: URL?, defaults: UserDefaults = .standard) {
    guard let folder else { return }
    if fixtures.isEmpty && themes.isEmpty && devices.isEmpty { defaults.removeObject(forKey: Self.key(folder)) }
    else if let data = try? JSONEncoder().encode(self) { defaults.set(data, forKey: Self.key(folder)) }
  }
}
struct ComponentPreview: Decodable {
  let imageAssets: [String: RemoteImage]?
  let id, revision, name: String
  let index: Int
  let scene: Layer
  var selection: PreviewSelection { PreviewSelection(component: id, index: index) }
}
// A library response can span thousands of pipe reads. Scan only each new
// chunk, leaving split UTF-8 sequences intact until the whole JSON line arrives.
struct CompilerLines {
  private static let newline = Data([10])
  private var pending = Data()

  mutating func append(_ chunk: Data) -> [Data] {
    var lines: [Data] = []
    var start = chunk.startIndex
    while let end = chunk.range(of: Self.newline, in: start..<chunk.endIndex)?.lowerBound {
      pending.append(chunk[start..<end])
      lines.append(pending)
      pending = Data()
      start = chunk.index(after: end)
    }
    if start < chunk.endIndex { pending.append(chunk[start...]) }
    return lines
  }
}

struct Envelope: Decodable {
  let comparison: [ComponentPreview]?
  let seedImpact: SeedImpact?
  let sampleKey: String?
  let sampleProps: [String: Value]?
  let candidate: Layer?
  let designDocument, colorDocument, libraryDocument, filename, reviewDocument: String?
  let libraryReport: TokenLibraryReport?
  let tokenReview: TokenLibraryReview?
  let recipePreview: [RecipeOutput]?
  let libraryCheck: TokenLibraryCheck?
  let promotionSource: String?
  let playback: Playback?
  let playError: String?
  let thumbnail: Bool?
  let invite, checkout, drawingError: String?
  let drawing: SharedDrawing?
  let branches: BranchInfo?
  let empty: EmptyProject?
  let request: String?
  let state: Snapshot?
  let error: String?
}

enum CanvasTool: String, CaseIterable {
  case select = "Select"
  case frame = "Frame"
  case rectangle = "Rectangle"
  case text = "Text"
  case button = "Button"
  var icon: String {
    switch self {
    case .select: return "cursorarrow"
    case .frame: return "number"
    case .rectangle: return "rectangle"
    case .text: return "textformat"
    case .button: return "hand.tap"
    }
  }
  var shortcut: Character {
    switch self {
    case .select: return "v"
    case .frame: return "f"
    case .rectangle: return "r"
    case .text: return "t"
    case .button: return "b"
    }
  }
}
enum PreviewDevice: String, CaseIterable, Codable {
  case mobile = "Mobile"
  case tablet = "Tablet"
  case desktop = "Desktop"
  var size: CGSize {
    switch self {
    case .mobile: return CGSize(width: 390, height: 844)
    case .tablet: return CGSize(width: 768, height: 1024)
    case .desktop: return CGSize(width: 1440, height: 900)
    }
  }
  var label: String { "\(rawValue) · \(Int(size.width)) × \(Int(size.height))" }
}
enum CreationKind: String {
  case component = "component"
  case screen = "screen"
  case variation = "variation"
}
enum StudioMode: String, CaseIterable {
  case prototype = "Sketch"
  case canvas = "Design"
  case pages = "Pages"
  case play = "Play"
  case tokens = "Tokens"
  case code = "Code"
}
final class Studio: ObservableObject {
  @Published var state: Snapshot?
  @Published var message: String?
  @Published var editingText = false
  @Published var editingToken = false
  @Published var collaborationPanel = false
  @Published var joining = false
  @Published var remote = false
  @Published var thumbnailRevision = 0
  func thumbnail(_ key: String, pixels: Int) {
    guard remote, let input else { return }
    if var data = try? JSONSerialization.data(withJSONObject: [
      "op": "thumbnail", "selected": key, "index": pixels,
    ]) {
      data.append(10)
      try? input.write(contentsOf: data)
    }
  }
  @Published var invite = ""
  @Published var branches: BranchInfo?
  @Published var collaborationError: String?
  @Published var tokenError: String?
  var tokens: TokenCatalog? { state?.tokens ?? emptyProject?.tokens }
  func history(_ redo: Bool) {
    if let text = NSApp.keyWindow?.firstResponder as? NSTextView, text.isEditable,
      let manager = text.undoManager,
      redo ? manager.canRedo : manager.canUndo
    {
      if redo { manager.redo() } else { manager.undo() }
      return
    }
    guard mode != .play, !editingToken, !creating, !collaborationPanel, !joining else { return }
    if mode == .prototype {
      if redo { prototype.redo() } else { prototype.undo() }
    } else if redo ? canRedo : canUndo {
      send(["op": redo ? "redo" : "undo"])
    }
  }
  @Published var busy = false
  @Published var tool = CanvasTool.select
  @Published var emptyProject: EmptyProject?
  @Published var creationKind = CreationKind.component
  @Published var previewColorTheme = ""
  @Published var device = PreviewDevice.mobile
  @Published var creating = false
  @Published var createError: String?
  private var requests: [String: String] = [:]
  private var selections: [String: String] = [:]
  var revision: String? { state?.revision ?? emptyProject?.revision }
  var canUndo: Bool { state?.undo ?? emptyProject?.undo ?? false }
  var canRedo: Bool { state?.redo ?? emptyProject?.redo ?? false }
  func newComponent() { beginCreation(.component) }
  func beginCreation(_ kind: CreationKind) {
    creationKind = kind
    createError = nil
    creating = true
  }
  func create(_ name: String) {
    guard let revision else { return }
    if creationKind == .variation, let state {
      send([
        "op": "edit", "owner": state.selected, "revision": revision,
        "edit": ["op": "variation", "name": name, "index": state.index],
      ])
    } else {
      send([
        "op": "create", "name": name, "owner": state?.selected ?? "", "revision": revision,
        "screen": creationKind == .screen,
      ])
    }
  }
  @Published var selectedPath = "0"
  @Published var zoom: CGFloat = 1
  @Published var fitRequest = 0
  @Published var mode = StudioMode.canvas
  @Published var comparisonPins = ComparisonPins()
  func setComparisonPins(_ pins: ComparisonPins) {
    guard pins != comparisonPins else { return }
    comparisonPins = pins
    pins.save(folder)
  }
  @Published var comparison: [ComponentPreview] = []
  var requestedFlowScreen: String?
  var requestedToken: String?
  func openCurrentPage(in mode: StudioMode) {
    guard let playback else { return }
    requestedFlowScreen = playback.screen
    self.mode = mode
  }
  @Published var playback: Playback?
  @Published var playError: String?
  @Published var seedImpact: SeedImpact?
  @Published var libraryReport: TokenLibraryReport?
  @Published var tokenReview: TokenLibraryReview?
  @Published var recipePreview: [RecipeOutput]?
  @Published var recipeError: String?
  @Published var recipeRequest: String?
  @Published var libraryCheck: TokenLibraryCheck?
  @Published var reviewDocument: String?
  @Published var reviewError: String?
  @Published var promotionSource: String?
  @Published var sampleProps: [String: Value] = [:]
  var sampleKey: String?
  @Published var pageCandidate: Layer?
  @Published var placementIndex = 0
  private var placementCommand: [String: Any]?
  var placementActive: Bool { placementCommand != nil }
  var placementVersion = 0
  private(set) var placementFollowsPointer = true
  private var previewRequest: String?
  private var repeatPlacement: (id: String, next: Int, pointer: Bool)?

  func cancelPlacement() {
    pageCandidate = nil
    placementCommand = nil
    previewRequest = nil
    repeatPlacement = nil
    placementVersion += 1
  }
  func previewPlacement(_ page: [String: Any], frame: Playback, at index: Int? = nil, followPointer: Bool = true) {
    cancelPlacement()
    placementIndex = min(index ?? frame.visibleIds.count, frame.visibleIds.count)
    placementFollowsPointer = followPointer
    let command: [String: Any] = ["op": "previewPage", "page": page, "selected": frame.screen,
      "revision": frame.digest, "ownerVersion": revision ?? ""]
    placementCommand = command
    let id = UUID().uuidString
    previewRequest = id
    send(command, requestID: id)
  }
  func placeComponent(keepPlacing: Bool = false, followPointer: Bool = true) {
    guard !busy, mode == .pages, pageCandidate != nil, let frame = playback,
      var command = placementCommand, var page = command["page"] as? [String: Any] else { return }
    if frame.visibleIds.indices.contains(placementIndex) { page["before"] = frame.visibleIds[placementIndex] }
    command["op"] = "editPage"
    command["page"] = page
    let id = UUID().uuidString
    repeatPlacement = keepPlacing ? (id, placementIndex + 1, followPointer) : nil
    send(command, requestID: id)
  }
  var playFrame = 0
  let prototype = PrototypeDocument()
  var folder: URL?
  var graphWindow: Process?
  private var process: Process?
  private var input: FileHandle?
  var hasLocalWorker: Bool { input != nil && !remote }
  private var session = UUID()
  private let reader = DispatchQueue(label: "loom.studio.source")
  var selectedLayer: Layer? {
    guard var n = state?.scene else { return nil }
    for index in selectedPath.split(separator: ".").dropFirst() {
      guard let i = Int(index), n.children.indices.contains(i) else { return nil }
      n = n.children[i]
    }
    return n
  }
  func chooseProject() {
    let p = NSOpenPanel()
    p.canChooseFiles = false
    p.canChooseDirectories = true
    p.prompt = "Open Loom project"
    if p.runModal() == .OK, let url = p.url { open(url) }
  }
  func newProject() {
    let p = NSSavePanel()
    p.nameFieldStringValue = "Fieldwork"
    p.prompt = "Create project"
    if p.runModal() == .OK, let url = p.url {
      do {
        try FileManager.default.copyItem(
          at: Bundle.main.resourceURL!.appendingPathComponent("starter"), to: url)
        open(url)
      } catch { message = error.localizedDescription }
    }
  }
  func launch() {
    if let arg = CommandLine.arguments.dropFirst().first(where: { $0.hasPrefix("/") }) {
      open(URL(fileURLWithPath: arg), remember: false)
      return
    }
    if let last = UserDefaults.standard.string(forKey: "project"),
      FileManager.default.fileExists(atPath: last + "/loom.config.ts")
    {
      open(URL(fileURLWithPath: last))
      return
    }
    do {
      let support = try FileManager.default.url(
        for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true
      ).appendingPathComponent("Loom Studio")
      try FileManager.default.createDirectory(at: support, withIntermediateDirectories: true)
      let url = support.appendingPathComponent("Fieldwork")
      if !FileManager.default.fileExists(atPath: url.path) {
        try FileManager.default.copyItem(
          at: Bundle.main.resourceURL!.appendingPathComponent("starter"), to: url)
      }
      open(url)
    } catch { message = error.localizedDescription }
  }
  func open(_ url: URL, remember: Bool = true) {
    guard FileManager.default.fileExists(atPath: url.appendingPathComponent("loom.config.ts").path)
    else {
      message = "Choose a folder containing loom.config.ts."
      return
    }
    startWorker(url: url, remember: remember)
  }
  func join(_ invitation: String) {
    if !invite.isEmpty && invitation == invite {
      collaborationError = "This window is hosting that session. Join from another Studio instance."
      return
    }
    startWorker(url: nil, remember: false)
    send(["op": "connect", "invite": invitation])
  }
  private func startWorker(url: URL?, remember: Bool) {
    close()
    if graphWindow?.isRunning == true { graphWindow?.terminate() }
    graphWindow = nil
    session = UUID()
    let token = session
    folder = url
    remote = url == nil
    invite = ""
    branches = nil
    collaborationError = nil
    collaborationPanel = false
    prototype.leaveShared()
    mode = .canvas
    cancelPlacement()
    playback = nil
    requestedFlowScreen = nil
    requestedToken = nil
    comparison = []
    comparisonPins = ComparisonPins.load(url)
    playError = nil
    state = nil
    emptyProject = nil
    requests.removeAll()
    selections.removeAll()
    creating = false
    editingToken = false
    tokenError = nil
    libraryReport = nil
    tokenReview = nil
    recipePreview = nil
    recipeError = nil
    recipeRequest = nil
    libraryCheck = nil
    reviewDocument = nil
    reviewError = nil
    busy = true
    message = nil
    selectedPath = "0"
    previewColorTheme = ""
    zoom = 1
    let p = Process()
    let commands = Pipe()
    let output = Pipe()
    let errors = Pipe()
    let resources = Bundle.main.resourceURL!
    p.executableURL = resources.appendingPathComponent("runtime/node")
    p.arguments =
      url.map { [resources.appendingPathComponent("runtime/worker.mjs").path, $0.path] }
      ?? [resources.appendingPathComponent("runtime/join.mjs").path]
    p.currentDirectoryURL = url
    p.environment = ProcessInfo.processInfo.environment.merging(["NODE_NO_WARNINGS": "1"]) { _, v in
      v
    }
    p.standardInput = commands
    p.standardOutput = output
    p.standardError = errors
    errors.fileHandleForReading.readabilityHandler = { handle in
      let data = handle.availableData
      if !data.isEmpty {
        FileHandle.standardError.write(data)
      } else {
        handle.readabilityHandler = nil
      }
    }
    p.terminationHandler = { [weak self] proc in
      DispatchQueue.main.async {
        guard let self, self.session == token else { return }
        self.busy = false
        self.message =
          "Compiler stopped (exit \(proc.terminationStatus)). Reopen the project to reconnect."
      }
    }
    do {
      try p.run()
      process = p
      input = commands.fileHandleForWriting
      if remember, let url { UserDefaults.standard.set(url.path, forKey: "project") }
    } catch {
      busy = false
      message = error.localizedDescription
      return
    }
    reader.async { [weak self] in
      var responses = CompilerLines()
      let handle = output.fileHandleForReading
      while true {
        let chunk = handle.availableData
        if chunk.isEmpty { break }
        for line in responses.append(chunk) {
          do {
            let envelope = try JSONDecoder().decode(Envelope.self, from: line)
            DispatchQueue.main.async {
              guard let self, self.session == token else { return }
              if envelope.thumbnail != nil {
                self.thumbnailRevision += 1
                return
              }
              let op = envelope.request.flatMap { self.requests.removeValue(forKey: $0) }
              let selection = envelope.request.flatMap { self.selections.removeValue(forKey: $0) }
              self.busy = self.requests.values.contains { $0 != "libraryPreview" }
              if op == "libraryPreview" {
                guard let id = envelope.request, id == self.recipeRequest else { return }
                self.recipeRequest = nil
                self.recipePreview = envelope.recipePreview
                self.recipeError = envelope.error
                return
              }
              if op == "previewSeed" {
                self.seedImpact = envelope.seedImpact
                self.tokenError = envelope.error
                return
              }
              if op == "reviewContext" || op == "verifyReview" {
                self.reviewError = envelope.error
                self.reviewDocument = envelope.reviewDocument
                return
              }
              if let report = envelope.libraryReport {
                self.libraryReport = report
                self.libraryCheck = nil
                self.tokenReview = nil
                self.tokenError = nil
                if op == "libraryEdit" { self.editingToken = false }
              }
              if op == "libraryCheck" {
                self.libraryCheck = envelope.libraryCheck
                self.tokenError = envelope.error
              }
              if op == "libraryEdit" {
                self.tokenReview = envelope.tokenReview
                self.tokenError = envelope.error
                if envelope.tokenReview != nil { return }
              }
              if ["exportDesign", "exportColors", "libraryExport"].contains(op ?? ""),
                let document = envelope.libraryDocument ?? envelope.colorDocument ?? envelope.designDocument {
                let panel = NSSavePanel()
                panel.nameFieldStringValue = envelope.filename ?? (op == "exportColors" ? "colors.tokens.json" : "DESIGN.md")
                panel.begin { result in
                  guard result == .OK, let url = panel.url else { return }
                  do { try document.write(to: url, atomically: true, encoding: .utf8) }
                  catch { self.message = error.localizedDescription }
                }
                return
              }
              if op == "previewPromotion" {
                self.createError = envelope.error
                self.promotionSource = envelope.promotionSource
                return
              }
              if let previews = envelope.comparison { self.comparison = previews; return }
              if op == "pageSample" {
                self.sampleKey = envelope.sampleKey
                self.sampleProps = envelope.sampleProps ?? [:]
                return
              }
              if op == "previewPage" {
                guard let id = envelope.request, id == self.previewRequest else { return }
                self.previewRequest = nil
                if envelope.candidate == nil { self.cancelPlacement() }
                self.pageCandidate = envelope.candidate
                self.playError = envelope.playError ?? envelope.error
                self.placementVersion += 1
                return
              }
              var nextPlacement: (page: [String: Any], index: Int, pointer: Bool)?
              if let pending = self.repeatPlacement, pending.id == envelope.request {
                self.repeatPlacement = nil
                if self.mode == .pages, let frame = envelope.playback,
                  self.placementCommand?["selected"] as? String == frame.screen,
                  let page = self.placementCommand?["page"] as? [String: Any] {
                  nextPlacement = (page, pending.next, pending.pointer)
                } else { self.cancelPlacement() }
              }
              if let frame = envelope.playback {
                self.cancelPlacement()
                self.playFrame += 1
                self.playback = frame
                self.playError = nil
              } else if let error = envelope.playError {
                if op == "playStart" { self.playback = nil }
                self.playError = error
              }
              if let s = envelope.state {
                if self.state?.selected != s.selected || self.state?.index != s.index {
                  self.selectedPath = "0"
                  self.fitRequest += 1
                }
                self.emptyProject = nil
                self.state = s
                if envelope.error == nil, let selection { self.selectedPath = selection }
                if self.selectedLayer == nil { self.selectedPath = "0" }
              } else if let empty = envelope.empty {
                self.state = nil
                self.emptyProject = empty
                self.selectedPath = "0"
              }
              if let next = nextPlacement, let frame = envelope.playback {
                self.previewPlacement(next.page, frame: frame, at: next.index, followPointer: next.pointer)
              }
              let drawingCommand = ["sketch", "sketchUndo", "sketchRedo", "watchDrawing"].contains(
                op ?? "")
              if envelope.drawing != nil || drawingCommand || envelope.drawingError != nil {
                self.prototype.receive(
                  envelope.drawing, acknowledged: drawingCommand,
                  failure: envelope.drawingError ?? envelope.error)
              }
              if self.mode == .pages, (op == "undo" || op == "redo"), envelope.error == nil {
                self.send(["op": "playStart", "selected": self.playback?.screen ?? ""])
              }
              if let info = envelope.branches { self.branches = info }
              if let invite = envelope.invite { self.invite = invite }
              if let checkout = envelope.checkout {
                self.open(URL(fileURLWithPath: checkout))
                return
              }
              if ["branches", "checkpoint", "fork", "integrate", "startLive", "stopLive"].contains(
                op ?? "")
              {
                self.collaborationError = envelope.error
              } else if op == "connect" {
                self.collaborationError = envelope.error
                self.joining = envelope.error != nil
              } else if op == "create" || op == "variation" {
                self.createError = envelope.error
                if envelope.error == nil {
                  self.creating = false
                  self.mode = .canvas
                  self.tool = .select
                }
              } else if op == "token" {
                self.tokenError = envelope.error
                if envelope.error == nil { self.editingToken = false }
              } else if let error = envelope.error {
                self.message = error
              }
            }
          } catch {
            DispatchQueue.main.async {
              if self?.session == token {
                self?.busy = false
                self?.message = "Compiler response: " + error.localizedDescription
              }
            }
          }
        }
      }
    }
  }
  func close() {
    if graphWindow?.isRunning == true { graphWindow?.terminate() }
    graphWindow = nil
    session = UUID()
    try? input?.close()
    input = nil
    process = nil
  }
  func send(_ command: [String: Any], selecting path: String? = nil, requestID id: String = UUID().uuidString) {
    guard let input else {
      message = "Open a Loom project to edit."
      return
    }
    var command = command
    command["request"] = id
    if (command["revision"] as? String) == revision {
      if let owner = command["owner"] as? String {
        command["ownerVersion"] = state?.ownerVersions?[owner]
      }
      if let edit = command["token"] as? [String: Any], let group = edit["group"] as? String,
        let name = edit["name"] as? String
      {
        let value = tokens?.groups[group]?[name] ?? .null
        if let bytes = try? JSONEncoder().encode(value) {
          command["expectedToken"] = try? JSONSerialization.jsonObject(
            with: bytes, options: .fragmentsAllowed)
        }
      }
    }
    do {
      var data = try JSONSerialization.data(withJSONObject: command)
      data.append(10)
      try input.write(contentsOf: data)
      requests[id] =
        (command["edit"] as? [String: Any])?["op"] as? String == "variation"
        ? "variation" : command["op"] as? String
      selections[id] = path
      if requests[id] != "libraryPreview" {
        busy = true
        message = nil
      }
    } catch {
      if recipeRequest == id { recipeRequest = nil; recipeError = error.localizedDescription }
      else { message = error.localizedDescription }
    }
  }
  func select(_ id: String, _ index: Int, selecting path: String? = nil) {
    send(["op": "select", "selected": id, "index": index], selecting: path)
  }
  func edit(_ fields: [String: Any], owner: String? = nil, selecting path: String? = nil, revision: String? = nil) {
    guard let s = state else { return }
    send(
      [
        "op": "edit", "owner": owner ?? selectedLayer?.owner ?? s.selected, "revision": revision ?? s.revision,
        "edit": fields,
      ], selecting: path)
  }
  func setProperty(_ key: String, _ value: Any, layer: Layer? = nil, revision: String? = nil) {
    guard let n = layer ?? selectedLayer, let s = state else { return }
    send([
      "op": "edit", "owner": n.owner, "revision": revision ?? s.revision,
      "edit": ["op": "property", "node": n.node, "key": key, "value": value],
    ])
  }
}
