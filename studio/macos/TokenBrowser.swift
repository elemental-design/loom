import AppKit
import SwiftUI

enum TokenInk {
  private static func adaptive(_ light: Int, _ dark: Int) -> NSColor {
    NSColor(name: nil) { appearance in
      let code = appearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? dark : light
      return NSColor(srgbRed: CGFloat((code >> 16) & 255) / 255, green: CGFloat((code >> 8) & 255) / 255,
        blue: CGFloat(code & 255) / 255, alpha: 1)
    }
  }
  static let accent = adaptive(0x6246C0, 0xB9AAFF)
  static let subtle = adaptive(0x686973, 0xA7A8B1)
  static let separator = adaptive(0xE5E5EA, 0x38383F)
  static let selected = adaptive(0xEFEBFC, 0x383050)
  static let surface = adaptive(0xFFFFFF, 0x1D1D21)
  static let panel = adaptive(0xF7F7FA, 0x232328)
  static let hover = adaptive(0xF5F5F8, 0x2F2F36)
  static let active = Color(nsColor: accent)
  static let secondary = Color(nsColor: subtle)
  static let rule = Color(nsColor: separator)
  static let background = Color(nsColor: surface)
  static let sidebar = Color(nsColor: panel)
  static let highlight = Color(nsColor: selected)
  static let violet = Color(red: 0.38, green: 0.27, blue: 0.75)
}

struct TokenQuery: Equatable {
  var text = ""
  var group = ""
  var source = ""
  var scope = "All"
  var kind = ""
  var team = ""
  var mostUsed = false
  var collection: String?
  var seed: String?
  var isFiltered: Bool {
    !text.isEmpty || !group.isEmpty || !source.isEmpty || scope != "All" || !kind.isEmpty || !team.isEmpty ||
      collection != nil || seed != nil
  }
  var terms: [String] {
    text.lowercased().split(whereSeparator: \.isWhitespace).map(String.init)
  }
}

struct TokenItem {
  let id, title, detail, summary, kind, source, keywords: String
  let hex: String?
  let used: Int
  let deprecated, overridden, reference: Bool
  let measure: CGFloat?
  let weight: CGFloat?
  let radius: Bool

  init(_ token: LibraryToken) {
    id = token.path
    title = token.path
    kind = token.type
    source = token.sourceID
    hex = token.hex
    used = token.uses.count + token.dependents.count
    deprecated = token.isDeprecated
    overridden = !token.overrides.isEmpty
    reference = !token.references.isEmpty
    radius = token.binding?.hasPrefix("radius.") == true || token.path.hasPrefix("radius.")
    let fields = token.value.object
    measure = fields?["value"]?.number ?? fields?["fontSize"]?.object?["value"]?.number
    weight = fields?["fontWeight"]?.number
    let alias = token.alias
    if let modifier = token.modifier?.object {
      let op = modifier["type"]?.text.capitalized ?? ""
      let amount = modifier["value"]?.text ?? ""
      detail = [alias, op + " " + amount].filter { !$0.isEmpty }.joined(separator: "  ·  ")
    } else if !alias.isEmpty { detail = alias }
    else if let description = token.description, !description.isEmpty { detail = description }
    else { detail = token.set + "  ·  " + token.type }
    if token.type == "typography", let size = fields?["fontSize"]?.object {
      summary = (size["value"]?.text ?? "") + (size["unit"]?.text ?? "") + " / " + (fields?["fontWeight"]?.text ?? "")
    } else if case .array(let array) = token.value {
      summary = token.type == "cubicBezier" ? "Bézier" : "\(array.count) " + (token.type == "gradient" ? "stops" : "items")
    } else { summary = token.summary }
    let parts = [id, kind, source, detail, summary, token.description ?? "", token.binding ?? "", token.team ?? ""]
    keywords = (parts + token.uses + token.inputs).joined(separator: "\n").lowercased()
  }

  init(_ item: TokenEntry, _ catalog: TokenCatalog) {
    id = item.id
    title = item.name
    kind = item.group.rawValue
    hex = item.displayHex
    source = item.themeOverride?.from ?? item.value.object?["from"]?.text ?? ""
    used = catalog.uses[id]?.count ?? 0
    reference = item.group == .colors
    deprecated = false
    overridden = item.themeOverride != nil
    measure = item.value.number ?? item.value.object?["size"]?.number
    weight = item.value.object?["weight"]?.number
    radius = item.group == .radius
    summary = hex?.uppercased() ?? item.displaySummary
    let description = item.value.object?["comment"]?.text ?? ""
    detail = item.group == .colors && item.value.object?["from"] != nil ? item.displaySummary : (description.isEmpty ? item.group.title : description)
    let parts = [id, summary, detail, description, item.group.title]
    keywords = (parts + (catalog.uses[id] ?? [])).joined(separator: "\n").lowercased()
  }
}

struct TokenFolder: Identifiable {
  let id: String
  let label: String
  let count: Int
  let children: [TokenFolder]
  static func group(_ tokens: [LibraryToken]) -> [TokenFolder] {
    var counts: [String: Int] = [:]
    var groups: [String: Set<String>] = [:]
    for token in tokens {
      var parent = ""
      for segment in token.path.split(separator: ".").dropLast() {
        let path = (parent.isEmpty ? "" : parent + ".") + segment
        groups[parent, default: []].insert(path)
        counts[path, default: 0] += 1
        parent = path
      }
    }
    func branches(_ parent: String) -> [TokenFolder] {
      (groups[parent] ?? []).sorted().map {
        TokenFolder(id: $0, label: String($0.split(separator: ".").last ?? ""),
          count: counts[$0] ?? 0, children: branches($0))
      }
    }
    return branches("")
  }
}

// A revision owns one immutable index. Selection, scrolling and opening an
// inspector never rescan the library or format raw token values.
final class TokenIndex {
  let revision: String
  let items: [TokenItem]
  let byID: [String: Int]
  let folders: [TokenFolder]
  let notes: [String: [TokenLibraryReport.Note]]
  let byBinding: [String: String]
  let kinds, teams: [String]
  let library: [LibraryToken]
  let graphs: [String: TokenLibraryReport.StoredGraph]
  let legacy: [TokenEntry]
  private let catalog: TokenCatalog?
  private let usageOrder: [Int]

  private static func byUsage(_ items: [TokenItem]) -> [Int] {
    let uses = items.map(\.used)
    return uses.indices.sorted { uses[$0] > uses[$1] }
  }

  init(_ report: TokenLibraryReport) {
    revision = report.revision
    library = report.tokens
    graphs = Dictionary(uniqueKeysWithValues: (report.graphs ?? []).map { ($0.to, $0) })
    items = report.tokens.map(TokenItem.init)
    usageOrder = Self.byUsage(items)
    byID = Dictionary(uniqueKeysWithValues: report.tokens.enumerated().map { ($1.path, $0) })
    notes = Dictionary(grouping: report.notes, by: \.path)
    folders = TokenFolder.group(report.tokens)
    byBinding = Dictionary(uniqueKeysWithValues: report.tokens.compactMap { t in t.binding.map { ($0, t.path) } })
    kinds = Set(items.map(\.kind)).sorted()
    teams = Set(library.compactMap(\.team)).sorted()
    legacy = []
    catalog = nil
  }

  init(_ catalog: TokenCatalog, colors: [String: String], theme: String, revision: String, only: TokenGroup? = nil) {
    self.catalog = catalog
    self.revision = revision
    let all = (only.map { [$0] } ?? TokenGroup.allCases).flatMap { group in
      (catalog.groups[group.rawValue] ?? [:]).map { name, value in
        TokenEntry(group: group, name: name, value: value,
          resolved: group == .colors ? colors[name] : group == .seeds ? value.text : nil,
          themeHex: group == .colors ? catalog.themeColors?[theme]?[name] : nil,
          themeOverride: group == .colors ? catalog.themes?[theme]?.colors[name] : nil)
      }.sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
    }
    legacy = all
    items = all.map { TokenItem($0, catalog) }
    usageOrder = Self.byUsage(items)
    byID = Dictionary(uniqueKeysWithValues: all.enumerated().map { ($1.id, $0) })
    notes = [:]
    folders = []
    library = []
    graphs = [:]
    kinds = []
    teams = []
    byBinding = [:]
  }

  // Keywords are lowercased once, so literal substring matches can work
  // directly on UTF-8 bytes without creating an NSString for each term.
  private func matches(_ text: String, _ terms: [[UInt8]]) -> Bool {
    var text = text
    return text.withUTF8 { bytes in
      terms.allSatisfy { term in
        term.withUnsafeBufferPointer { key in
          guard let base = bytes.baseAddress, let needle = key.baseAddress else { return false }
          return memmem(base, bytes.count, needle, key.count) != nil
        }
      }
    }
  }

  func filtered(_ query: TokenQuery) -> TokenRows {
    let terms = query.terms.map { Array($0.utf8) }
    let members = query.collection.flatMap { catalog?.collections?[$0] }.map(Set.init)
    let group = query.group.isEmpty ? "" : query.group + "."
    var paths = TokenPathGroup()
    var hits = [Int]()
    hits.reserveCapacity(items.count)
    for offset in items.indices {
      if offset & 255 == 0 && Task.isCancelled { break }
      let i = query.mostUsed ? usageOrder[offset] : offset
      let item = items[i]
      if !query.kind.isEmpty && query.kind != item.kind { continue }
      if !query.team.isEmpty && (catalog != nil || library[i].team != query.team) { continue }
      if let members, !members.contains(item.id) { continue }
      if catalog != nil { paths.include(item.title.split(separator: ".").dropLast()) }
      if !group.isEmpty && !item.title.hasPrefix(group) { continue }
      if !query.source.isEmpty && item.source != query.source { continue }
      if let seed = query.seed, item.source != seed { continue }
      switch query.scope {
      case "Aliases": if !item.reference { continue }
      case "Modified": if catalog != nil || library[i].modifier == nil { continue }
      case "Inherited": if catalog != nil || library[i].origin == item.id { continue }
      case "Reference only": if catalog != nil || !library[i].sourceOnly { continue }
      case "No team": if catalog != nil || library[i].team != nil { continue }
      case "Overrides": if !item.overridden { continue }
      case "Deprecated": if !item.deprecated { continue }
      case "Unused", "No component usage": if item.used > 0 { continue }
      case "In previews", "No preview usage", "Missing preview coverage":
        guard let catalog else { continue }
        let preview = (catalog.previewUses ?? catalog.uses)[item.id] ?? []
        if query.scope == "In previews" && preview.isEmpty { continue }
        if query.scope == "No preview usage" && !preview.isEmpty { continue }
        if query.scope == "Missing preview coverage" && (catalog.uses[item.id] ?? []).allSatisfy(preview.contains) { continue }
      default: break
      }
      if terms.isEmpty || matches(item.keywords, terms) { hits.append(i) }
    }
    return TokenRows(index: self, indices: hits, paths: paths)
  }
}

final class TokenRows {
  let index: TokenIndex
  let indices: [Int]
  let paths: TokenPathGroup
  private let positions: [Int]
  init(index: TokenIndex, indices: [Int], paths: TokenPathGroup) {
    self.index = index
    self.indices = indices
    self.paths = paths
    var order = Array(repeating: -1, count: index.items.count)
    for (rank, item) in indices.enumerated() { order[item] = rank }
    positions = order
  }
  var count: Int { indices.count }
  func position(_ id: String?) -> Int? {
    guard let id, let i = index.byID[id], positions[i] >= 0 else { return nil }
    return positions[i]
  }
  subscript(i: Int) -> TokenItem { index.items[indices[i]] }
  func selection(_ current: String?, preferred: String?) -> String? {
    if position(current) != nil { return current }
    if position(preferred) != nil { return preferred }
    return indices.first.map { index.items[$0].id }
  }
}

struct BrowserInput: Equatable {
  let revision: String
  let query: TokenQuery
}

// Build the index and query results away from AppKit's event thread. A view
// task is cancelled automatically when a newer revision or query arrives.
func tokenRows(for input: BrowserInput, using index: TokenIndex?,
  build: @escaping () -> TokenIndex) async -> TokenRows? {
  let job = Task.detached(priority: .userInitiated) { () -> TokenRows? in
    if Task.isCancelled { return nil }
    let source = index?.revision == input.revision ? index! : build()
    if Task.isCancelled { return nil }
    return source.filtered(input.query)
  }
  return await withTaskCancellationHandler(operation: { await job.value }, onCancel: { job.cancel() })
}

struct TokenHeading: View {
  let text: String
  init(_ text: String) { self.text = text }
  var body: some View {
    Text(text.uppercased()).font(.system(size: 10, weight: .semibold)).tracking(0.7)
      .foregroundStyle(TokenInk.secondary).lineLimit(1)
  }
}

struct TokenAddLabel: View {
  var compact = false
  var body: some View {
    HStack(spacing: 5) {
      Image(systemName: "plus").fontWeight(.semibold)
      if !compact { Text("New token").fontWeight(.medium) }
    }
    .font(.system(size: 12)).foregroundStyle(.white).padding(.horizontal, compact ? 9 : 12)
    .frame(height: 29).background(TokenInk.violet, in: RoundedRectangle(cornerRadius: 7))
    .accessibilityLabel("New token")
  }
}

struct TokenSearch: View {
  @Binding var text: String
  var autoFocus = false
  let activate: () -> Void
  @FocusState private var focused: Bool
  var body: some View {
    HStack(spacing: 7) {
      Image(systemName: "magnifyingglass").foregroundStyle(TokenInk.secondary)
      TextField("Search tokens", text: $text)
        .textFieldStyle(.plain)
        .focused($focused)
        .onAppear { if autoFocus { focused = true } }
        .accessibilityHint("Find a name, value, reference or component")
        .onSubmit { focused = false; activate() }
        .onExitCommand { if text.isEmpty { focused = false } else { text = "" } }
        .onKeyPress(.downArrow) { focused = false; activate(); return .handled }
      if text.isEmpty {
        Button("⌘F") { focused = true }.buttonStyle(.plain).keyboardShortcut("f")
          .font(.system(size: 11)).foregroundStyle(TokenInk.secondary)
          .accessibilityLabel("Focus search")
      } else {
        Button { text = ""; focused = true } label: { Image(systemName: "xmark.circle.fill") }
          .buttonStyle(.plain).foregroundStyle(TokenInk.secondary).accessibilityLabel("Clear search")
        Button("") { focused = true }.keyboardShortcut("f").buttonStyle(.plain)
          .accessibilityHidden(true).frame(width: 0).opacity(0)
      }
    }
    .font(.system(size: 13)).padding(.horizontal, 10).frame(height: 32)
    .background(TokenInk.sidebar, in: RoundedRectangle(cornerRadius: 8))
    .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(focused ? TokenInk.active : TokenInk.rule))
    .contentShape(Rectangle()).onTapGesture { focused = true }
  }
}

struct TokenNavigationRow: View {
  let title: String, icon: String
  var count: Int?
  var active = false
  var action: () -> Void
  var body: some View {
    Button(action: action) {
      HStack(spacing: 8) {
        Image(systemName: icon).foregroundStyle(active ? TokenInk.active : TokenInk.secondary)
          .font(.system(size: 13, weight: .medium)).frame(width: 17)
        Text(title).lineLimit(1).truncationMode(.middle).fontWeight(active ? .semibold : .regular)
        Spacer(minLength: 2)
        if let count {
          Text(count.formatted()).font(.system(size: 11).monospacedDigit())
            .foregroundStyle(active ? TokenInk.active : TokenInk.secondary)
        }
      }.font(.system(size: 13)).padding(.horizontal, 9).frame(height: 31)
        .foregroundStyle(active ? TokenInk.active : Color.primary)
        .background(active ? TokenInk.highlight : .clear, in: RoundedRectangle(cornerRadius: 7))
        .contentShape(Rectangle())
    }.buttonStyle(.plain).accessibilityAddTraits(active ? .isSelected : [])
  }
}

struct TokenListHeader: View {
  var title: String
  let count: Int
  var body: some View {
    GeometryReader { proxy in
      HStack(spacing: 0) {
        Text(title).font(.system(size: 13, weight: .semibold)).lineLimit(1).truncationMode(.head)
        Text(count.formatted()).font(.system(size: 11, weight: .medium).monospacedDigit())
          .foregroundStyle(TokenInk.secondary).padding(.leading, 7)
        Spacer(minLength: 6)
        TokenHeading("Value")
        if proxy.size.width >= 404 { TokenHeading("Uses").frame(width: 56, alignment: .trailing) }
      }.padding(.horizontal, 18).frame(height: 35)
    }.frame(height: 35)
  }
}

struct TokenNoMatches: View {
  let filtered: Bool
  let reset: () -> Void
  var body: some View {
    VStack(spacing: 9) {
      Image(systemName: filtered ? "magnifyingglass" : "swatchpalette")
        .font(.title2).foregroundStyle(TokenInk.secondary)
      Text(filtered ? "No matching tokens" : "No tokens yet").font(.headline)
      if filtered { Button("Clear filters", action: reset).buttonStyle(.link) }
    }.frame(maxWidth: .infinity, maxHeight: .infinity)
  }
}

struct TokenRolePicker: View {
  @ObservedObject var studio: Studio
  let snapshot: Snapshot
  let catalog: TokenCatalog
  let group: TokenGroup
  let key: String
  let layer: Layer
  @ViewState private var choosing = false

  static func group(for key: String) -> TokenGroup? {
    switch key {
    case "background", "color": return .colors
    case "gap", "padding", "min", "inset": return .spacing
    case "cornerRadius": return .radius
    case "typography": return .typography
    default: return nil
    }
  }

  private var current: String? { layer.props[key]?.text }
  private func inspect(_ name: String) {
    choosing = false
    studio.requestedToken = group.rawValue + "." + name
    studio.mode = .tokens
  }
  private func apply(_ option: String) {
    choosing = false
    guard !studio.busy, option != current, studio.revision == snapshot.revision else { return }
    if group == .spacing, let scale = Int(option) {
      studio.setProperty(key, scale, layer: layer, revision: snapshot.revision)
    } else { studio.setProperty(key, option, layer: layer, revision: snapshot.revision) }
  }
  var body: some View {
    let title = current ?? "Default"
    Button { choosing = true } label: {
      HStack(spacing: 5) {
        if group == .colors, let current,
          let hex = (catalog.themeColors?[studio.previewColorTheme] ?? snapshot.colors)[current] {
          RoundedRectangle(cornerRadius: 3).fill(Color(nsColor: .tokenHex(hex))).frame(width: 13, height: 13)
            .overlay(RoundedRectangle(cornerRadius: 3).strokeBorder(Color.primary.opacity(0.13)))
        }
        Text(title).lineLimit(1).truncationMode(.middle)
        Spacer(minLength: 0)
        Image(systemName: "chevron.down").font(.system(size: 9, weight: .semibold)).foregroundStyle(TokenInk.secondary)
      }.padding(.horizontal, 7).frame(maxWidth: .infinity, minHeight: 24, alignment: .leading)
        .background(.primary.opacity(0.055), in: RoundedRectangle(cornerRadius: 5)).contentShape(Rectangle())
    }.buttonStyle(.plain).help("Choose " + key + " · " + title).accessibilityLabel(key).accessibilityValue(title)
      .disabled(studio.busy)
      .contextMenu {
        if let current, current != "transparent" {
          Button("Inspect " + current) { inspect(current) }
          Button("Copy name") { copyTokenText(current) }
        }
      }
      .popover(isPresented: $choosing, arrowEdge: .leading) {
        TokenChoicePanel(snapshot: snapshot, catalog: catalog, group: group, current: current,
          theme: studio.previewColorTheme, apply: apply, inspect: inspect)
      }
  }
}

struct TokenChoicePanel: View {
  let snapshot: Snapshot
  let catalog: TokenCatalog
  let group: TokenGroup
  let current: String?
  let theme: String
  let apply, inspect: (String) -> Void
  @ViewState private var rows: TokenRows?
  @ViewState private var selection: String?
  @ViewState private var focus = 0
  @ViewState private var search = ""
  private var input: BrowserInput {
    BrowserInput(revision: snapshot.revision + "/" + theme + "/" + group.rawValue, query: TokenQuery(text: search))
  }
  private var selected: String? {
    guard let rows, let i = rows.position(selection) else { return nil }
    return rows[i].title
  }
  private func action(_ op: TokenOperation, id: String) {
    guard let rows, let i = rows.position(id) else { return }
    let item = rows[i]
    switch op {
    case .copyID, .copyReference: copyTokenText(item.title)
    case .copyValue: copyTokenText(item.hex ?? item.summary)
    case .edit, .mark: apply(item.title)
    default: inspect(item.title)
    }
  }
  var body: some View {
    VStack(spacing: 0) {
      HStack {
        TokenHeading(group.title)
        Spacer()
        if let current {
          Text(current).lineLimit(1).truncationMode(.middle).foregroundStyle(TokenInk.secondary).font(.caption)
        }
      }.padding(.horizontal, 15).frame(height: 37)
      TokenSearch(text: $search, autoFocus: true) { focus += 1 }
        .padding(.horizontal, 12).padding(.bottom, 10)
      TokenInk.rule.frame(height: 1)
      if let rows {
        if rows.count > 0 {
          TokenTable(rows: rows, selected: $selection, focus: focus, asChoice: true, perform: action)
        } else {
          TokenNoMatches(filtered: !search.isEmpty) { search = "" }
        }
      } else { ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity) }
      TokenInk.rule.frame(height: 1)
      HStack(spacing: 11) {
        if group == .colors { Button("Transparent") { apply("transparent") }.buttonStyle(.link) }
        Spacer()
        if let selected {
          Button("Inspect") { inspect(selected) }.help("Show source in Tokens")
          Button("Apply") { apply(selected) }
        }
      }.padding(.horizontal, 12).frame(height: 44)
    }.frame(width: 394, height: 398).background(TokenInk.background)
      .task(id: input) {
        let request = input
        let colors = snapshot.colors
        guard let result = await tokenRows(for: request, using: rows?.index, build: {
          TokenIndex(catalog, colors: colors, theme: theme, revision: request.revision, only: group)
        }), !Task.isCancelled else { return }
        rows = result
        selection = result.selection(selection, preferred: current.map { group.rawValue + "." + $0 })
      }
  }
}
