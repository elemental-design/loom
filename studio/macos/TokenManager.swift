import SwiftUI

enum TokenGroup: String, CaseIterable, Identifiable {
  case colors, seeds, spacing, radius, typography
  var id: Self { self }
  var title: String {
    switch self {
    case .colors: return "Color roles"
    case .seeds: return "Seed colors"
    case .spacing: return "Spacing"
    case .radius: return "Corner radius"
    case .typography: return "Typography"
    }
  }
  var icon: String {
    switch self {
    case .colors: return "swatchpalette"
    case .seeds: return "paintpalette"
    case .spacing: return "ruler"
    case .radius: return "rectangle.roundedtop"
    case .typography: return "textformat"
    }
  }
}

struct TokenEntry: Identifiable {
  let group: TokenGroup, name: String, value: Value
  let resolved: String?
  var themeHex: String? = nil
  var themeOverride: TokenCatalog.Override? = nil
  var displayHex: String? { themeHex ?? resolved }
  var displaySummary: String { themeOverride.map { $0.from + " · tone " + String($0.tone) } ?? summary }
  var id: String { group.rawValue + "." + name }
  var summary: String {
    let fields = value.object ?? [:]
    switch group {
    case .colors:
      if let hex = fields["hex"]?.text { return hex }
      return (fields["from"]?.text ?? "") + " · tone " + (fields["tone"]?.text ?? "")
    case .spacing, .radius: return value.text + " pt"
    case .typography:
      return ["size", "line", "weight"].map { fields[$0]?.text ?? "" }.joined(separator: " / ")
    case .seeds: return value.text
    }
  }
}

func copyTokenText(_ text: String) {
  NSPasteboard.general.clearContents()
  NSPasteboard.general.setString(text, forType: .string)
}

private struct TonalRamp: View {
  let catalog: TokenCatalog
  let seed: String
  var selection: Int?
  var pick: ((Int) -> Void)?

  private func swatch(step: String, tone: Int, hex: String) -> some View {
    let selected = selection == tone
    let outline: Color = selected ? .accentColor : .secondary.opacity(0.25)
    return Button {
      if let pick { pick(tone) } else { copyTokenText(hex) }
    } label: {
      RoundedRectangle(cornerRadius: 3).fill(Color(nsColor: NSColor(loomHex: hex)))
        .frame(maxWidth: .infinity).frame(height: 24)
        .overlay(RoundedRectangle(cornerRadius: 3).stroke(outline, lineWidth: selected ? 3 : 1))
    }.buttonStyle(.plain)
      .accessibilityLabel("Step \(step), tone \(tone), \(hex)")
      .help("\(pick == nil ? "Copy" : "Choose") \(hex) · tone \(tone)")
      .contextMenu { Button("Copy \(hex)") { copyTokenText(hex) } }
  }

  var body: some View {
    if let colors = catalog.ramps?[seed], let tones = catalog.rampTones {
      HStack(spacing: 2) {
        ForEach(colors.keys.sorted { (Int($0) ?? 0) < (Int($1) ?? 0) }, id: \.self) { step in
          if let hex = colors[step], let tone = tones[step] {
            swatch(step: step, tone: tone, hex: hex)
          }
        }
      }
    }
  }
}

struct TokenPathGroup {
  var count = 0
  var children: [String: TokenPathGroup] = [:]

  mutating func include(_ segments: ArraySlice<Substring>) {
    count += 1
    if let first = segments.first {
      children[String(first), default: TokenPathGroup()].include(segments.dropFirst())
    }
  }
}

private struct TokenPathChoices: View {
  let branch: TokenPathGroup
  let prefix: String
  @Binding var selection: String

  var body: some View {
    ForEach(branch.children.keys.sorted(), id: \.self) { name in
      if let child = branch.children[name] {
        let path = prefix.isEmpty ? name : prefix + "." + name
        if child.children.isEmpty {
          choice(name, path, child.count)
        } else {
          Menu {
            choice("All in " + name, path, child.count)
            Divider()
            TokenPathChoices(branch: child, prefix: path, selection: $selection)
          } label: { Text(name + " (\(child.count))") }
        }
      }
    }
  }

  private func choice(_ label: String, _ path: String, _ count: Int) -> some View {
    Button { selection = path } label: {
      if selection == path { Label(label + " (\(count))", systemImage: "checkmark") }
      else { Text(label + " (\(count))") }
    }
  }
}

private func luminance(_ hex: String) -> Double {
  let rgb = UInt32(hex.dropFirst(), radix: 16) ?? 0
  func linear(_ shift: UInt32) -> Double {
    let value = Double((rgb >> shift) & 255) / 255
    return value <= 0.04045 ? value / 12.92 : pow((value + 0.055) / 1.055, 2.4)
  }
  return 0.2126 * linear(16) + 0.7152 * linear(8) + 0.0722 * linear(0)
}

struct TokenManager: View {
  @ObservedObject var studio: Studio
  let catalog: TokenCatalog
  @ViewState private var group: TokenGroup? = nil
  @ViewState private var pathFilter = ""
  @ViewState private var search = ""
  @ViewState private var entry: TokenEntry?
  @ViewState private var draftGroup = TokenGroup.colors
  @ViewState private var revision = ""
  @ViewState private var inspected: String?
  @ViewState private var dependenciesOnly = false
  @ViewState private var usage = "All"
  @ViewState private var sort = "Name"
  @ViewState private var marked = Set<String>()
  @ViewState private var bulk = false
  @ViewState private var bulkRows: [TokenEntry] = []
  @ViewState private var seedFilter: String?
  @ViewState private var collection: String?
  @ViewState private var managingTheme = false
  @ViewState private var originalTheme: String?
  @ViewState private var managingCollection = false
  @ViewState private var originalCollection: String?

  private func edit(_ token: TokenEntry?, _ target: TokenGroup) {
    bulk = false
    managingTheme = false
    managingCollection = false
    entry = token
    draftGroup = target
    revision = studio.revision ?? ""
    studio.tokenError = nil
    studio.seedImpact = nil
    studio.editingToken = true
  }

  @ViewState private var rows: TokenRows?
  @ViewState private var showInspector = true
  @ViewState private var focus = 0

  private var all: [TokenEntry] { rows?.index.legacy ?? [] }
  private var chosen: TokenEntry? {
    guard let rows, let inspected, let i = rows.index.byID[inspected] else { return nil }
    return rows.index.legacy[i]
  }
  private var browserInput: BrowserInput {
    BrowserInput(revision: (studio.revision ?? "") + "/" + studio.previewColorTheme,
      query: TokenQuery(text: search, group: pathFilter, scope: usage, kind: group?.rawValue ?? "",
        mostUsed: sort == "Most used", collection: collection, seed: seedFilter))
  }
  private func sorted(_ a: TokenEntry, _ b: TokenEntry) -> Bool {
    if sort == "Most used" {
      let x = catalog.uses[a.id]?.count ?? 0, y = catalog.uses[b.id]?.count ?? 0
      if x != y { return x > y }
    }
    return a.name.localizedStandardCompare(b.name) == .orderedAscending
  }
  private func clearFilters() {
    group = nil
    pathFilter = ""
    search = ""
    collection = nil
    usage = "All"
    seedFilter = nil
    marked.removeAll()
  }
  private func followToken(_ id: String) {
    if rows?.position(id) == nil { clearFilters() }
    inspected = id
    showInspector = true
  }
  private func action(_ op: TokenOperation, id: String) {
    guard let rows, let i = rows.index.byID[id] else { return }
    let item = rows.index.legacy[i]
    switch op {
    case .inspect, .links:
      dependenciesOnly = op == .links
      followToken(id)
    case .mark:
      guard catalog.editable, group == item.group else { return }
      if !marked.insert(item.name).inserted { marked.remove(item.name) }
    case .edit: if catalog.editable && !studio.busy { edit(item, item.group) }
    case .group:
      group = item.group
      pathFilter = item.name.split(separator: ".").dropLast().joined(separator: ".")
      search = ""
      marked.removeAll()
    case .copyID, .copyReference: copyTokenText(item.name)
    case .copyValue: copyTokenText(item.displayHex ?? item.value.text)
    }
  }

  var body: some View {
    GeometryReader { frame in
      HStack(spacing: 0) {
        sidebar.frame(width: min(240, max(180, frame.size.width * 0.18)))
        TokenInk.rule.frame(width: 1)
        list.frame(maxWidth: .infinity, maxHeight: .infinity)
        if let chosen, showInspector {
          TokenInk.rule.frame(width: 1)
          tokenDetails(chosen, all: all)
            .frame(width: min(360, max(248, frame.size.width * 0.255)))
        }
      }.background(TokenInk.background)
    }
    .task(id: browserInput) {
      let colors = studio.state?.colors ?? studio.emptyProject?.colors ?? [:]
      let theme = studio.previewColorTheme, request = browserInput, data = catalog
      guard let result = await tokenRows(for: request, using: rows?.index, build: {
        TokenIndex(data, colors: colors, theme: theme, revision: request.revision)
      }), !Task.isCancelled else { return }
      rows = result
      inspected = result.selection(studio.requestedToken ?? inspected, preferred: "colors.accent")
      studio.requestedToken = nil
    }
    .sheet(isPresented: $studio.editingToken) {
      if managingTheme {
        ColorThemeForm(studio: studio, catalog: catalog, original: originalTheme, revision: revision)
      } else if managingCollection {
        CollectionForm(studio: studio, original: originalCollection, catalog: catalog,
          ids: all.map(\.id).sorted(), revision: revision)
      } else if bulk {
        BulkTokenForm(studio: studio, catalog: catalog, rows: bulkRows, revision: revision)
      } else {
        TokenForm(studio: studio, catalog: catalog, group: draftGroup, entry: entry, revision: revision, path: pathFilter)
      }
    }
  }

  private var sidebar: some View {
    VStack(alignment: .leading, spacing: 0) {
      Text("Design tokens").font(.system(size: 17, weight: .semibold)).padding(.horizontal, 17).frame(height: 54)
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 2) {
          groupButton(nil, "All tokens", "square.grid.2x2")
          TokenHeading("Groups").padding(.horizontal, 10).padding(.top, 17).padding(.bottom, 4)
          ForEach(TokenGroup.allCases) { g in groupButton(g, g.title, g.icon) }
          if group == .colors {
            Picker("Seed", selection: $seedFilter) {
              Text("All").tag(nil as String?)
              ForEach((catalog.groups["seeds"] ?? [:]).keys.sorted(), id: \.self) { Text($0).tag(Optional($0)) }
            }.pickerStyle(.menu).controlSize(.small).padding(.horizontal, 8).padding(.vertical, 6)
          }
          TokenInk.rule.frame(height: 1).padding(.vertical, 12)
          HStack {
            TokenHeading("Collections")
            Spacer()
            Button { manageCollection(nil) } label: { Image(systemName: "plus") }
              .buttonStyle(.plain).foregroundStyle(TokenInk.active).accessibilityLabel("New collection")
              .disabled(!catalog.editable)
          }.padding(.horizontal, 10).padding(.bottom, 6)
          ForEach((catalog.collections ?? [:]).keys.sorted(), id: \.self) { name in
            HStack(spacing: 4) {
              TokenNavigationRow(title: name, icon: "folder", active: collection == name) {
                clearFilters()
                collection = name
              }
              if collection == name && catalog.editable {
                Button { manageCollection(name) } label: { Image(systemName: "pencil") }
                  .buttonStyle(.plain).accessibilityLabel("Edit collection " + name)
              }
            }
          }
        }.padding(.horizontal, 9)
      }
      TokenInk.rule.frame(height: 1)
      VStack(alignment: .leading, spacing: 12) {
        Menu("Color themes", systemImage: "circle.lefthalf.filled") {
          ForEach((catalog.themes ?? [:]).keys.sorted(), id: \.self) { name in
            Button(name) { openTheme(name) }
          }
          Divider()
          Button("New theme…") { openTheme(nil) }.disabled(!catalog.editable)
        }.menuStyle(.borderlessButton).disabled(studio.busy)
        if !studio.remote {
          Menu("Export tokens", systemImage: "square.and.arrow.up") {
            let theme = catalog.themes?[studio.previewColorTheme] == nil ? "" : studio.previewColorTheme
            Button("Design guide (DESIGN.md)…") { studio.send(["op": "exportDesign", "name": theme]) }
            if catalog.experiments?.tokenStudio == true {
              Button("All tokens (DTCG)…") { studio.send(["op": "libraryExport", "name": "dtcg", "theme": theme]) }
              Button("Figma variables…") { studio.send(["op": "libraryExport", "name": "figma", "theme": theme]) }
            }
            Button("Color tokens (DTCG JSON)…") { studio.send(["op": "exportColors", "name": theme]) }
          }.menuStyle(.borderlessButton).disabled(studio.busy)
        }
        Label(catalog.path, systemImage: "doc.text").font(.system(size: 11)).lineLimit(1)
          .truncationMode(.middle).foregroundStyle(TokenInk.secondary).help(catalog.path)
      }.font(.system(size: 12)).padding(15)
    }.background(TokenInk.sidebar)
  }

  private var list: some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: 12) {
        TokenSearch(text: $search) { focus += 1 }
        Menu {
          Picker("Usage", selection: $usage) {
            ForEach(["All", "In previews", "No preview usage", "Missing preview coverage", "No component usage"],
              id: \.self) { Text($0) }
          }
          Picker("Sort", selection: $sort) {
            Text("Name").tag("Name")
            Text("Most used").tag("Most used")
          }
          if let available = rows?.paths, !available.children.isEmpty || !pathFilter.isEmpty {
            Menu("Group path") {
              Button("All paths (\(available.count))") { pathFilter = "" }
              Divider()
              TokenPathChoices(branch: available, prefix: "", selection: $pathFilter)
            }
          }
          Divider()
          Button("Clear filters") { clearFilters() }
        } label: {
          Image(systemName: usage == "All" && sort == "Name" && pathFilter.isEmpty
            ? "line.3.horizontal.decrease.circle" : "line.3.horizontal.decrease.circle.fill").font(.system(size: 16))
        }.menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().help("Filter and sort")
        Button { showInspector.toggle() } label: { Image(systemName: "sidebar.right") }
          .buttonStyle(.plain).foregroundStyle(showInspector ? TokenInk.active : TokenInk.secondary)
          .help("Toggle token inspector")
        if catalog.editable {
          if let group {
            Button { edit(nil, group) } label: { TokenAddLabel() }.buttonStyle(.plain)
          } else {
            Menu { ForEach(TokenGroup.allCases) { g in Button(g.title) { edit(nil, g) } } }
              label: { TokenAddLabel() }.menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
          }
        }
      }.padding(.horizontal, 17).padding(.top, 13).padding(.bottom, 3)
      if !catalog.editable {
        Text("This project computes its tokens in source.").font(.callout).padding(.horizontal).padding(.top, 10)
      }
      let title = pathFilter.isEmpty ? (collection ?? group?.title ?? "All tokens") : pathFilter
      TokenListHeader(title: search.isEmpty ? title : "Results", count: rows?.count ?? 0)
      TokenInk.rule.frame(height: 1)
      if let rows {
        if rows.count == 0 {
          TokenNoMatches(filtered: browserInput.query.isFiltered) { clearFilters() }
        } else {
          TokenTable(rows: rows, selected: $inspected, focus: focus,
            marked: group != nil && catalog.editable ? marked : nil, enabled: catalog.editable, perform: action)
        }
        TokenInk.rule.frame(height: 1)
        footer(rows)
      } else { ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity) }
    }
  }

  private func footer(_ rows: TokenRows) -> some View {
    HStack(spacing: 9) {
      if group != nil && catalog.editable {
        Button("Select visible") { marked.formUnion(rows.indices.map { all[$0].name }) }.disabled(rows.count == 0)
        if !marked.isEmpty {
          let hidden = marked.filter { rows.position((group?.rawValue ?? "") + "." + $0) == nil }
          Button("Clear") { marked.removeAll() }
          if !hidden.isEmpty {
            Button("Remove \(hidden.count) hidden") { marked.subtract(hidden) }.help("Keep visible selections only")
          }
          Spacer(minLength: 0)
          Button((studio.previewColorTheme.isEmpty || group != .colors ? "Edit selected" : "Edit base values") + " (\(marked.count))…") {
            bulkRows = all.filter { $0.group == group && marked.contains($0.name) }.sorted(by: sorted)
            revision = studio.revision ?? ""
            studio.tokenError = nil
            managingCollection = false
            managingTheme = false
            bulk = true
            studio.editingToken = true
          }
        }
      }
      if marked.isEmpty {
        if browserInput.query.isFiltered {
          Button("Clear filters") { clearFilters() }
        }
        Spacer()
        Text("\(rows.count) of \(all.count) tokens").foregroundStyle(TokenInk.secondary)
      }
    }.buttonStyle(.plain).foregroundStyle(TokenInk.active).font(.system(size: 11)).padding(.horizontal, 17).frame(height: 36)
  }

  private func tokenDetails(_ item: TokenEntry, all: [TokenEntry]) -> some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 12) {
        HStack {
          TokenHeading(item.group.title)
          Spacer()
          Button { showInspector = false } label: { Image(systemName: "xmark") }.buttonStyle(.plain)
            .accessibilityLabel("Close inspector")
        }
        Text(item.name).font(.title3.bold()).textSelection(.enabled)
        Picker("Inspector view", selection: $dependenciesOnly) {
          Text("Details").tag(false)
          Text("Dependencies").tag(true)
        }.pickerStyle(.segmented).labelsHidden()
        if dependenciesOnly {
          dependencyTree(item, all: all)
        } else {
          if let rows, let i = rows.index.byID[item.id] { TokenMetric(item: rows.index.items[i]) }
          if let hex = item.themeHex {
            LabeledContent(studio.previewColorTheme) {
              Label(hex, systemImage: "circle.fill").foregroundStyle(Color(nsColor: NSColor(loomHex: hex)))
                .labelStyle(.iconOnly)
              Text(hex).monospaced().textSelection(.enabled)
            }
            let override = item.themeOverride
            Text(override.map { $0.from + " · tone " + String($0.tone) } ?? "Inherited from base")
              .font(.caption).foregroundStyle(.secondary)
            if catalog.editable { Button("Edit theme…") { openTheme(studio.previewColorTheme) } }
            Divider()
            Text("Base definition").font(.caption.bold())
          }
          if item.themeHex != nil, let hex = item.resolved {
            RoundedRectangle(cornerRadius: 8).fill(Color(nsColor: NSColor(loomHex: hex))).frame(height: 58)
            Text(hex).font(.body.monospaced()).textSelection(.enabled)
          }
          Text(item.summary).font(.callout)
          if let description = item.value.object?["comment"]?.text { Text(description).font(.callout).foregroundStyle(.secondary) }
          if catalog.editable { Button(item.themeHex == nil ? "Edit token…" : "Edit base token…") { edit(item, item.group) } }
          Divider()
          if let source = item.value.object?["from"]?.text {
            Button("Seed · " + source) { followToken("seeds." + source) }
          }
          if item.group == .seeds {
            Text("Tonal palette").font(.headline)
            TonalRamp(catalog: catalog, seed: item.name)
            let names = catalog.rolesUsingSeed(item.name)
            let roles = all.filter { $0.group == .colors && names.contains($0.name) }.sorted(by: sorted)
            Text("Color roles (\(roles.count))").font(.headline)
            ForEach(roles) { role in Button(role.name) { followToken(role.id) }.buttonStyle(.link) }
          }
          if item.group == .colors {
            ForEach(catalog.contrast.indices, id: \.self) { i in
              let pair = catalog.contrast[i]
              if pair.foreground == item.name || pair.background == item.name {
                let other = item.name == pair.foreground ? pair.background : pair.foreground
                Button { followToken("colors." + other) } label: {
                  VStack(alignment: .leading) {
                    Label(other, systemImage: "circle.lefthalf.filled")
                    if let ratio = activeRatio(pair) {
                      Text(ratio.formatted(.number.precision(.fractionLength(2))) + ":1 · min " + pair.minimum.formatted() + ":1")
                        .font(.caption.monospacedDigit()).foregroundStyle(ratio >= pair.minimum ? Color.secondary : .red)
                    }
                  }
                }.buttonStyle(.link).help("Inspect contrast partner")
              }
            }
          }
          componentLinks(item)
        }
      }.padding(14).frame(maxWidth: .infinity, alignment: .leading)
    }.id(item.id)
  }

  @ViewBuilder
  private func dependencyTree(_ item: TokenEntry, all: [TokenEntry]) -> some View {
    if item.group == .seeds {
      let names = catalog.rolesUsingSeed(item.name)
      let roles = all.filter { $0.group == .colors && names.contains($0.name) }.sorted(by: sorted)
      Text("Derived color roles (\(roles.count))").font(.headline)
      ForEach(roles) { role in
        DisclosureGroup {
          componentLinks(role)
        } label: {
          Text(role.name).textSelection(.enabled)
        }
      }
      if roles.isEmpty { Text("No color roles use this seed.").foregroundStyle(.secondary) }
    } else {
      if item.group == .colors, let seed = item.value.object?["from"]?.text {
        Text("Source seed").font(.headline)
        Button(seed) { followToken("seeds." + seed) }.buttonStyle(.link)
        Text(item.summary).font(.caption).foregroundStyle(.secondary)
      }
      componentLinks(item)
    }
  }

  @ViewBuilder
  private func componentLinks(_ item: TokenEntry) -> some View {
    let uses = catalog.uses[item.id] ?? []
    Text("Components (\(uses.count))").font(.headline)
    ForEach(uses, id: \.self) { name in
      let location = catalog.previewLocations?[item.id]?[name]
      let previewed = (catalog.previewUses ?? catalog.uses)[item.id]?.contains(name) == true
      Button {
        if let location {
          studio.mode = .canvas
          studio.select(location.component, location.index, selecting: location.path)
        } else if let component = studio.state?.components.first(where: { $0.name == name }) {
          studio.mode = .canvas
          studio.select(component.id, 0)
        }
      } label: {
        HStack {
          Text(name)
          if !previewed { Image(systemName: "eye.slash").accessibilityLabel("Without fixture coverage") }
        }
      }.buttonStyle(.link).help(location != nil ? "Show matching layer in its fixture" : "Open component")
    }
  }
  private func activeRatio(_ pair: TokenCatalog.Contrast) -> Double? {
    guard let colors = catalog.themeColors?[studio.previewColorTheme],
      let front = colors[pair.foreground], let back = colors[pair.background] else { return pair.ratio }
    let a = luminance(front), b = luminance(back)
    return (max(a, b) + 0.05) / (min(a, b) + 0.05)
  }

  private func openTheme(_ name: String?) {
    managingCollection = false
    bulk = false
    originalTheme = name
    managingTheme = true
    revision = studio.revision ?? ""
    studio.tokenError = nil
    studio.editingToken = true
  }
  private func manageCollection(_ name: String?) {
    originalCollection = name
    managingTheme = false
    managingCollection = true
    bulk = false
    revision = studio.revision ?? ""
    studio.tokenError = nil
    studio.editingToken = true
  }
  private func groupButton(_ target: TokenGroup?, _ title: String, _ icon: String) -> some View {
    TokenNavigationRow(title: title, icon: icon,
      count: target.map { catalog.groups[$0.rawValue]?.count ?? 0 } ?? all.count,
      active: group == target && collection == nil) {
      group = target
      pathFilter = ""
      collection = nil
      seedFilter = nil
      marked.removeAll()
    }
  }
}

private struct CollectionForm: View {
  @ObservedObject var studio: Studio
  let original: String?, ids: [String], revision: String
  @ViewState private var name: String
  let paths: TokenPathGroup
  @ViewState private var draft: TokenCollectionDraft
  @ViewState private var scope = TokenCollectionDraft.Scope.all
  @ViewState private var path = ""
  @ViewState private var query = ""
  @ViewState private var deleting = false

  init(studio: Studio, original: String?, catalog: TokenCatalog, ids: [String], revision: String) {
    self.studio = studio
    self.original = original
    self.ids = ids
    self.revision = revision
    _name = State(initialValue: original ?? "")
    _draft = State(initialValue: TokenCollectionDraft(original.flatMap { catalog.collections?[$0] } ?? []))
    var tree = TokenPathGroup()
    for id in ids { tree.include(id.split(separator: ".").dropLast()) }
    paths = tree
  }
  private func submit(_ action: String) {
    studio.send(["op": "token", "revision": revision, "token":
      ["action": action, "group": "collections", "name": name, "value": draft.members.sorted()] as [String: Any]])
  }
  var body: some View {
    let visible = draft.visible(ids, scope: scope, path: path, search: query)
    VStack(alignment: .leading, spacing: 12) {
      Text(original ?? "New collection").font(.headline)
      if original == nil { TextField("Collection name", text: $name) }
      Picker("Show tokens", selection: $scope) {
        ForEach(TokenCollectionDraft.Scope.allCases, id: \.self) { Text($0.rawValue).tag($0) }
      }.pickerStyle(.segmented).labelsHidden()
      HStack {
        TextField("Find tokens", text: $query)
        Menu(path.isEmpty ? "All paths" : path) {
          Button("All paths") { path = "" }
          Divider()
          TokenPathChoices(branch: paths, prefix: "", selection: $path)
        }.accessibilityLabel("Collection token path")
      }
      HStack {
        Button("Select visible") { draft.members.formUnion(visible) }.disabled(visible.allSatisfy(draft.members.contains))
        Button("Deselect visible") { draft.members.subtract(visible) }.disabled(draft.members.isDisjoint(with: visible))
        Spacer()
        Text("\(draft.members.count) selected").font(.caption)
      }
      if visible.isEmpty {
        Text(scope == .changed && path.isEmpty && query.isEmpty ? "No pending changes" : "No matching tokens")
          .font(.callout).foregroundStyle(.secondary)
      }
      ScrollView {
        LazyVStack(alignment: .leading) {
          ForEach(visible, id: \.self) { id in
            Toggle(id, isOn: Binding(get: { draft.members.contains(id) }, set: {
              if $0 { draft.members.insert(id) } else { draft.members.remove(id) }
            })).toggleStyle(.checkbox)
          }
        }
      }.frame(height: 240)
      if let error = studio.tokenError { Text(error).foregroundStyle(.red) }
      HStack {
        if original != nil {
          Button("Delete collection…", role: .destructive) { deleting = true }
            .confirmationDialog("Delete this collection?", isPresented: $deleting) {
              Button("Delete collection", role: .destructive) { submit("delete") }
            }
        }
        Spacer()
        Button("Cancel") { studio.editingToken = false }
        Button("Save") { submit(original == nil ? "create" : "update") }
          .disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || (original != nil && draft.members == draft.saved)).keyboardShortcut(.defaultAction)
      }
    }.padding(20).frame(width: 440).disabled(studio.busy)
  }
}

private enum TokenAdjustment: String, CaseIterable {
  case set = "Set to", add = "Add", multiply = "Multiply by"

  func result(current: Value, operand: Double, field: String, group: TokenGroup) -> Value? {
    let number: Double
    switch self {
    case .set: number = operand
    case .add, .multiply:
      guard case .number(let previous) = current else { return nil }
      // Decimal arithmetic keeps authored scale steps such as 0.1 + 0.2 readable in source.
      if let base = Decimal(string: String(previous)), let delta = Decimal(string: String(operand)),
        let result = Double((self == .add ? base + delta : base * delta).description), result.isFinite {
        number = result
      } else {
        number = self == .add ? previous + operand : previous * operand
      }
    }
    guard number.isFinite else { return nil }
    switch field {
    case "Tone": guard (0...100).contains(number), number.rounded() == number else { return nil }
    case "Weight": guard (1...1000).contains(number), number.rounded() == number else { return nil }
    default: guard group == .radius ? number >= 0 : number > 0 else { return nil }
    }
    return .number(number)
  }
}

private struct BulkTokenForm: View {
  @ObservedObject var studio: Studio
  let catalog: TokenCatalog
  let rows: [TokenEntry]
  let revision: String
  @ViewState private var field = ""
  @ViewState private var input = ""
  @ViewState private var adjustment = TokenAdjustment.set
  @ViewState private var excluded = Set<String>()

  private var fields: [String] {
    switch rows.first?.group {
    case .colors: return ["Seed", "Tone"]
    case .typography: return ["Font size", "Line height", "Weight"]
    case .seeds: return ["Hex color"]
    default: return ["Points"]
    }
  }
  private var key: String? {
    ["Seed": "from", "Tone": "tone", "Font size": "size", "Line height": "line", "Weight": "weight"][field]
  }
  private func current(_ row: TokenEntry) -> Value {
    key.flatMap { row.value.object?[$0] } ?? row.value
  }
  private var numeric: Bool { field != "Seed" && field != "Hex color" }

  private var valueRequirement: String {
    switch field {
    case "Weight": return "Weight must be a whole number from 1 to 1000."
    case "Tone": return "Tone must be a whole number from 0 to 100."
    case "Hex color": return "Use a six-digit hex color."
    case "Seed": return "Choose a seed from this project."
    default: return rows.first?.group == .radius ? "Radius must be zero or greater." : "The result must be greater than zero."
    }
  }

  private func proposals() -> [String: Value] {
    let text = input.trimmingCharacters(in: .whitespacesAndNewlines)
    var values = [String: Value]()
    if numeric {
      guard let operand = Double(text), operand.isFinite else { return [:] }
      for row in rows {
        values[row.id] = adjustment.result(current: current(row), operand: operand, field: field, group: row.group)
      }
    } else {
      if field == "Seed" {
        guard catalog.groups["seeds"]?[text] != nil else { return [:] }
      } else {
        guard text.range(of: "^#[0-9a-fA-F]{6}$", options: .regularExpression) != nil else { return [:] }
      }
      for row in rows { values[row.id] = .string(text) }
    }
    return values
  }
  private func submit(_ proposals: [String: Value], changes: [TokenEntry]) {
    var updates = [[String: Value]]()
    for row in changes {
      guard let next = proposals[row.id] else { return }
      var value = next
      if let key, var fields = row.value.object { fields[key] = next; value = .object(fields) }
      updates.append(["name": .string(row.name), "value": value])
    }
    guard let group = rows.first?.group, let data = try? JSONEncoder().encode(updates),
      let objects = try? JSONSerialization.jsonObject(with: data) else { return }
    studio.send(["op": "token", "revision": revision, "token":
      ["action": "batch", "group": group.rawValue, "updates": objects] as [String: Any]])
  }
  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      let proposed = proposals()
      let included = rows.filter { !excluded.contains($0.id) }
      let invalid = included.filter { proposed[$0.id] == nil }.count
      let changes = included.filter { proposed[$0.id] != nil && current($0) != proposed[$0.id] }
      Text("Edit \(rows.count) tokens").font(.headline)
      if fields.count > 1 {
        Picker("Property", selection: $field) {
          ForEach(fields, id: \.self) { Text($0).tag($0) }
        }.pickerStyle(.segmented)
      }
      if numeric {
        Picker("Adjustment", selection: $adjustment) {
          ForEach(TokenAdjustment.allCases, id: \.self) { Text($0.rawValue).tag($0) }
        }.pickerStyle(.segmented)
      }
      if field == "Seed" {
        Picker("Source seed", selection: $input) {
          Text("Choose a seed…").tag("")
          ForEach((catalog.groups["seeds"] ?? [:]).keys.sorted(), id: \.self) { Text($0).tag($0) }
        }
      } else {
        TextField(numeric && adjustment == .multiply ? "Factor" : field, text: $input).textFieldStyle(.roundedBorder)
      }
      ScrollView {
        LazyVStack(alignment: .leading) {
          ForEach(rows) { row in
            HStack {
              Toggle(row.name, isOn: Binding(get: { !excluded.contains(row.id) }, set: { included in
                if included { excluded.remove(row.id) } else { excluded.insert(row.id) }
              })).toggleStyle(.checkbox)
              Spacer()
              Text(current(row).text).foregroundStyle(.secondary)
              Image(systemName: "arrow.right").foregroundStyle(.secondary)
              if !input.isEmpty && !excluded.contains(row.id) && proposed[row.id] == nil {
                Text("Invalid").foregroundStyle(.red).help(valueRequirement)
              } else {
                Text(excluded.contains(row.id) ? current(row).text : proposed[row.id]?.text ?? "—")
              }
            }
          }
        }
      }.frame(maxHeight: 220)
      if invalid > 0 && !input.isEmpty { Text(valueRequirement).font(.caption).foregroundStyle(.red) }
      if let error = studio.tokenError { Text(error).foregroundStyle(.red) }
      HStack {
        Text(invalid > 0 && !input.isEmpty ? "\(invalid) of \(included.count) invalid" : "\(changes.count) of \(rows.count) will change").font(.caption).foregroundStyle(.secondary)
        Spacer()
        Button("Cancel") { studio.editingToken = false }.keyboardShortcut(.cancelAction)
        Button("Apply changes") { submit(proposed, changes: changes) }
          .disabled(invalid > 0 || changes.isEmpty)
          .keyboardShortcut(.defaultAction)
      }
    }.padding(18).frame(width: 430).disabled(studio.busy)
      .onAppear { field = fields[0] }
      .onChange(of: field) { _, _ in input = ""; adjustment = .set }
  }
}

private struct SeedImpactView: View {
  let impact: SeedImpact
  @ViewState private var selectedTheme = ""
  var body: some View {
    let themes = impact.themes ?? []
    let theme = themes.first { $0.name == selectedTheme } ?? (impact.roles.isEmpty ? themes.first : nil)
    let pairs = theme?.pairs ?? impact.pairs
    if !themes.isEmpty {
      Picker("Palette", selection: Binding(get: { theme?.name ?? "" }, set: { selectedTheme = $0 })) {
        if !impact.roles.isEmpty { Text("Base").tag("") }
        ForEach(themes, id: \.name) { Text($0.name).tag($0.name) }
      }.pickerStyle(.menu)
    }
    ScrollView {
      LazyVStack(alignment: .leading, spacing: 8) {
        ForEach(theme?.roles ?? impact.roles, id: \.name) { role in
          VStack(alignment: .leading) {
            Text(role.name).fontWeight(.medium)
            HStack {
              swatch(role.before)
              Image(systemName: "arrow.right")
              swatch(role.after)
            }
            if !role.uses.isEmpty { Text(role.uses.joined(separator: ", ")).foregroundStyle(.secondary) }
          }
        }
        ForEach(pairs.indices, id: \.self) { index in
          let pair = pairs[index]
          if let ratio = pair.ratio {
            Label("\(pair.foreground) on \(pair.background) · \(ratio.formatted(.number.precision(.fractionLength(2)))):1 (min \(pair.minimum.formatted()))",
              systemImage: ratio >= pair.minimum ? "checkmark.circle" : "exclamationmark.triangle")
              .foregroundStyle(ratio >= pair.minimum ? Color.secondary : .red)
          }
        }
      }.font(.caption).frame(maxWidth: .infinity, alignment: .leading)
    }.frame(maxHeight: 200)
  }
  private func swatch(_ hex: String) -> some View {
    HStack(spacing: 4) {
      Circle().fill(Color(nsColor: NSColor(loomHex: hex))).frame(width: 12, height: 12)
      Text(hex).monospaced()
    }
  }
}

private struct TokenForm: View {
  @ObservedObject var studio: Studio
  let catalog: TokenCatalog
  let group: TokenGroup
  let entry: TokenEntry?
  let revision: String
  @ViewState private var name: String
  @ViewState private var scalar: String
  @ViewState private var seed: String
  @ViewState private var tone: String
  @ViewState private var note: String
  @ViewState private var size: String
  @ViewState private var line: String
  @ViewState private var weight: String
  @ViewState private var confirming = false
  init(
    studio: Studio, catalog: TokenCatalog, group: TokenGroup, entry: TokenEntry?, revision: String, path: String
  ) {
    self.studio = studio
    self.catalog = catalog
    self.group = group
    self.entry = entry
    self.revision = revision
    let fields = entry?.value.object
    _name = State(initialValue: entry?.name ?? (path.isEmpty || group == .spacing ? "" : path + "."))
    _scalar = State(initialValue: entry?.value.text ?? (group == .seeds ? "#808080" : "4"))
    _seed = State(
      initialValue: fields?["from"]?.text ?? catalog.groups["seeds"]?.keys.sorted().first ?? "")
    _tone = State(initialValue: fields?["tone"]?.text ?? "50")
    _note = State(initialValue: fields?["comment"]?.text ?? "")
    _size = State(initialValue: fields?["size"]?.text ?? "16")
    _line = State(initialValue: fields?["line"]?.text ?? "22")
    _weight = State(initialValue: fields?["weight"]?.text ?? "400")
  }
  private var value: Any? {
    switch group {
    case .seeds:
      return scalar.range(of: "^#[a-fA-F0-9]{6}$", options: .regularExpression) == nil
        ? nil : scalar
    case .colors:
      guard let n = Int(tone), (0...100).contains(n), !seed.isEmpty,
        !note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
      else { return nil }
      return ["from": seed, "tone": n, "comment": note] as [String: Any]
    case .typography:
      guard let s = Double(size), s.isFinite, s > 0, let l = Double(line), l.isFinite, l > 0,
        let w = Int(weight), (1...1000).contains(w)
      else { return nil }
      return ["size": s, "line": l, "weight": Double(w)]
    case .spacing, .radius:
      guard let n = Double(scalar), n.isFinite, group == .spacing ? n > 0 : n >= 0 else {
        return nil
      }
      return n
    }
  }
  private var contrastPartners: [(String, Double)] {
    guard let entry, group == .colors else { return [] }
    let colors = studio.state?.colors ?? studio.emptyProject?.colors ?? [:]
    return catalog.contrast.compactMap { pair in
      guard pair.foreground == entry.name || pair.background == entry.name,
        let hex = colors[pair.foreground == entry.name ? pair.background : pair.foreground] else { return nil }
      return (hex, pair.minimum)
    }
  }

  private var nearestPassingTone: Int? {
    guard let current = Int(tone), let ramp = catalog.ramps?[seed] else { return nil }
    let partners = contrastPartners.map { (luminance($0.0), $0.1) }
    return ramp.compactMap { step, hex -> Int? in
      let light = luminance(hex)
      guard partners.allSatisfy({ (max(light, $0.0) + 0.05) / (min(light, $0.0) + 0.05) >= $0.1 })
        else { return nil }
      return catalog.rampTones?[step]
    }.sorted().min { abs(Double($0) - Double(current)) < abs(Double($1) - Double(current)) }
  }

  private func submit(_ action: String) {
    var edit: [String: Any] = ["group": group.rawValue, "name": name, "action": action]
    if action != "delete" { edit["value"] = value }
    studio.tokenError = nil
    studio.send(["op": "token", "revision": revision, "token": edit])
  }
  var body: some View {
    VStack(alignment: .leading, spacing: 16) {
      Text(entry == nil ? "New token" : name).font(.title2.weight(.semibold))
      Form {
        LabeledContent("Group", value: group.title)
        if entry == nil { TextField(group == .spacing ? "Scale key" : "Name", text: $name) }
        switch group {
        case .seeds:
          HStack {
            TextField("Hex color", text: $scalar)
            ColorPicker(
              "Seed color",
              selection: Binding(
                get: { Color(nsColor: NSColor(loomHex: scalar)) },
                set: { color in
                  if let rgb = NSColor(color).usingColorSpace(.sRGB) {
                    scalar = String(
                      format: "#%02X%02X%02X", Int((rgb.redComponent * 255).rounded()),
                      Int((rgb.greenComponent * 255).rounded()),
                      Int((rgb.blueComponent * 255).rounded()))
                  }
                }), supportsOpacity: false
            ).labelsHidden()
          }
          if let entry {
            let roles = catalog.rolesUsingSeed(entry.name).sorted()
            if !roles.isEmpty {
              Button("Preview impact on \(roles.count) roles") {
                studio.send(["op": "previewSeed", "revision": revision, "token":
                  ["action": "update", "group": "seeds", "name": entry.name, "value": scalar]])
              }.disabled(value == nil)
              if let impact = studio.seedImpact, impact.revision == revision, studio.revision == revision,
                impact.name == entry.name, impact.hex == scalar {
                SeedImpactView(impact: impact)
              }
            }
          }
        case .colors:
          Picker("Seed", selection: $seed) {
            ForEach((catalog.groups["seeds"] ?? [:]).keys.sorted(), id: \.self) { Text($0).tag($0) }
          }
          TonalRamp(catalog: catalog, seed: seed, selection: Int(tone)) { tone = String($0) }
          TextField("Tone (0–100)", text: $tone)
          if !contrastPartners.isEmpty, Int(tone) != nil {
            if let nearest = nearestPassingTone {
              Button("Use nearest passing swatch · tone " + String(nearest)) { tone = String(nearest) }
                .disabled(nearest == Int(tone))
            } else {
              Text("No swatch in this ramp meets every saved contrast pair.").font(.caption)
            }
          }
          TextField("Usage description", text: $note)
          if let hex = entry?.resolved { LabeledContent("Saved value", value: hex) }
          if let entry {
            ForEach(catalog.contrast.indices, id: \.self) { i in
              let pair = catalog.contrast[i]
              if pair.foreground == entry.name || pair.background == entry.name {
                LabeledContent(
                  "Minimum contrast",
                  value: "\(pair.foreground) on \(pair.background) · \(pair.minimum.formatted()):1")
              }
            }
          }
        case .typography:
          TextField("Font size", text: $size)
          TextField("Line height", text: $line)
          TextField("Weight", text: $weight)
        case .spacing, .radius: TextField("Points", text: $scalar)
        }
        if let entry, let uses = catalog.uses[entry.id], !uses.isEmpty {
          LabeledContent("Used by components", value: uses.joined(separator: ", "))
        }
      }.textFieldStyle(.roundedBorder).disabled(!catalog.editable || studio.busy)
      if let error = studio.tokenError { Text(error).foregroundStyle(.red).textSelection(.enabled) }
      HStack {
        if entry != nil && catalog.editable {
          Button("Delete…", role: .destructive) { confirming = true }
            .confirmationDialog("Delete this token?", isPresented: $confirming) {
              Button("Delete token", role: .destructive) { submit("delete") }
            }
        }
        Spacer()
        Button(catalog.editable ? "Cancel" : "Close") { studio.editingToken = false }
          .keyboardShortcut(.cancelAction)
        if catalog.editable {
          Button(entry == nil ? "Create token" : "Apply") {
            submit(entry == nil ? "create" : "update")
          }
          .keyboardShortcut(.defaultAction).disabled(name.isEmpty || value == nil)
        }
      }.disabled(studio.busy)
    }.padding(22).frame(width: 440)
  }
}

private struct ColorThemeForm: View {
  @ObservedObject var studio: Studio
  let catalog: TokenCatalog, original: String?, revision: String
  @ViewState private var name: String
  @ViewState private var draft: ColorThemeDraft
  @ViewState private var scope = ColorThemeDraft.Scope.all
  @ViewState private var search = ""
  @ViewState private var path = ""
  private let paths: TokenPathGroup
  @ViewState private var deleting = false
  @ViewState private var copying = false
  @FocusState private var editingName: Bool

  init(studio: Studio, catalog: TokenCatalog, original: String?, revision: String) {
    self.studio = studio
    self.catalog = catalog
    self.original = original
    self.revision = revision
    _name = State(initialValue: original ?? "")
    let initial = ColorThemeDraft(catalog, theme: original)
    _draft = State(initialValue: initial)
    var tree = TokenPathGroup()
    for role in initial.roles { tree.include(role.id.split(separator: ".").dropLast()) }
    paths = tree
  }

  private func submit(_ action: String) {
    let values = draft.overrides.mapValues { ["from": $0.from, "tone": $0.tone] as [String: Any] }
    studio.send(["op": "token", "revision": revision, "token":
      ["group": "themes", "action": action, "name": name, "value": values] as [String: Any]])
  }

  var body: some View {
    let visible = draft.visible(scope, search: search, path: path)
    let creating = original == nil || copying
    let nameError = creating ? catalog.newThemeNameError(name) : nil
    let seeds = (catalog.groups["seeds"] ?? [:]).keys.sorted()
    VStack(alignment: .leading, spacing: 12) {
      Text(copying ? "Save a copy of " + (original ?? "") : original ?? "New color theme").font(.headline)
      if creating {
        TextField("Theme name (e.g. dark)", text: $name).focused($editingName)
        if !name.isEmpty, let nameError { Text(nameError).font(.caption).foregroundStyle(.red) }
      }
      Picker("Show roles", selection: $scope) {
        ForEach(ColorThemeDraft.Scope.allCases, id: \.self) { Text($0.rawValue).tag($0) }
      }.pickerStyle(.segmented).labelsHidden()
      HStack {
        TextField("Find role, seed or description", text: $search)
        if !paths.children.isEmpty {
          Menu(path.isEmpty ? "All paths" : path) {
            Button("All paths") { path = "" }
            Divider()
            TokenPathChoices(branch: paths, prefix: "", selection: $path)
          }.fixedSize().accessibilityLabel("Theme role path")
        }
      }
      if catalog.editable && !visible.isEmpty {
        HStack {
          Menu("Set seed for \(visible.count) roles") {
            ForEach(seeds, id: \.self) { seed in
              Button(seed) { draft.setSeed(seed, for: visible) }
            }
          }.fixedSize().help("Change the matching roles’ seed and keep each tone")
          if scope == .overrides {
            Button("Inherit visible (\(visible.count))") {
              draft.inherit(visible)
            }.help("Use the base definition for each matching role")
          }
        }
      }
      if visible.isEmpty {
        Text(scope == .changed && search.isEmpty ? "No pending changes" : "No matching roles")
          .foregroundStyle(.secondary)
      }
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 10) {
          ForEach(visible) { role in
            let id = role.id
            let changed = draft.overrides[id] != draft.saved[id]
            VStack(alignment: .leading, spacing: 3) {
              HStack {
                Toggle(id, isOn: Binding(get: { draft.overrides[id] != nil }, set: { enabled in
                  draft.overrides[id] = enabled ? role.base : nil
                })).toggleStyle(.checkbox)
                Spacer()
                if let value = draft.overrides[id] {
                  Picker("Seed", selection: Binding(get: { value.from }, set: { draft.overrides[id]?.from = $0 })) {
                    ForEach(seeds, id: \.self) { Text($0).tag($0) }
                  }.labelsHidden().frame(width: 110)
                  Stepper("Tone \(value.tone)", value: Binding(get: { value.tone }, set: { draft.overrides[id]?.tone = $0 }), in: 0...100)
                    .fixedSize()
                } else {
                  Text("Inherited · \(role.base.from) \(role.base.tone)").foregroundStyle(.secondary)
                }
              }
              if changed {
                HStack {
                  let previous = draft.saved[id] ?? role.base
                  Text("Previously \(draft.saved[id] == nil ? "inherited" : "overridden") · \(previous.from) \(previous.tone)")
                    .foregroundStyle(.secondary)
                  Button("Revert") { draft.overrides[id] = draft.saved[id] }.buttonStyle(.link)
                }.font(.caption)
              }
            }
          }
        }.padding(4)
      }.frame(height: 280).disabled(!catalog.editable)
      if let error = studio.tokenError { Text(error).foregroundStyle(.red) }
      HStack {
        if let original, catalog.editable, !copying {
          Button("Save as…") {
            name = catalog.suggestedThemeCopyName(original)
            copying = true
            editingName = true
            studio.tokenError = nil
          }
          Button("Delete theme…", role: .destructive) { deleting = true }
            .confirmationDialog("Delete this theme?", isPresented: $deleting) {
              Button("Delete theme", role: .destructive) { submit("delete") }
            }
        }
        if copying, let original {
          Button("Back") { name = original; copying = false; studio.tokenError = nil }
        }
        Spacer()
        Button(catalog.editable ? "Cancel" : "Close") { studio.editingToken = false }.keyboardShortcut(.cancelAction)
        Button(copying ? "Create copy" : "Save") { submit(creating ? "create" : "update") }
          .disabled(!catalog.editable || nameError != nil || (!creating && draft.overrides == draft.saved)).keyboardShortcut(.defaultAction)
      }
    }.padding(20).frame(width: 560).disabled(studio.busy)
  }
}
