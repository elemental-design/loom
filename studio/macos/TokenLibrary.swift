import AppKit
import SwiftUI

func jsonText(_ value: Value, pretty: Bool = false) -> String {
  let encoder = JSONEncoder()
  encoder.outputFormatting = pretty ? [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes] : [.sortedKeys, .withoutEscapingSlashes]
  return (try? String(decoding: encoder.encode(value), as: UTF8.self)) ?? ""
}

// Observe the selection at the two places that display it. A keyboard
// navigation step should leave the group tree, search and theme controls alone.
private struct SelectedLibraryToken<Content: View>: View {
  let index: TokenIndex?
  @Binding var selected: String?
  @ViewBuilder let content: (LibraryToken?) -> Content

  private var current: LibraryToken? {
    guard let index, let selected, let offset = index.byID[selected] else { return nil }
    return index.library[offset]
  }
  var body: some View { content(current) }
}

struct TokenLibraryView: View {
  @ObservedObject var studio: Studio
  let library: TokenLibraryInfo
  @ViewState private var selected: String?
  @ViewState private var query = TokenQuery()
  @ViewState private var rows: TokenRows?
  @ViewState private var editing: LibraryToken?
  @ViewState private var revision = ""
  @ViewState private var showingChecks = false
  @ViewState private var managing: LibraryOrganization?
  @ViewState private var graphRoot: String?
  @ViewState private var renamingGroup: String?
  @ViewState private var focus = 0
  @ViewState private var navigation: [String] = []
  @ViewState private var expanded = Set<String>()
  @ViewState private var inspectorVisible = true
  @ViewState private var previousSource: String?

  private var report: TokenLibraryReport? {
    studio.libraryReport?.revision == studio.revision ? studio.libraryReport : nil
  }
  private var input: BrowserInput { BrowserInput(revision: report?.revision ?? "", query: query) }
  private var index: TokenIndex? { rows?.index }
  private var ready: Bool {
    !studio.busy && report != nil && report?.revision == index?.revision
  }
  private func follow(_ path: String, remembering: Bool = true) {
    guard index?.byID[path] != nil else { return }
    if remembering, let selected, selected != path {
      navigation = Array((navigation + [selected]).suffix(64))
    }
    if rows?.position(path) == nil { query = TokenQuery() }
    selected = path
    inspectorVisible = true
  }
  private func openGraph() {
    guard ready, let selected else { return }
    graphRoot = selected
    managing = nil
    revision = studio.revision ?? ""
    studio.tokenReview = nil
    studio.tokenError = nil
    studio.editingToken = true
  }
  private func edit(_ item: LibraryToken?, group: String? = nil) {
    guard ready else { return }
    renamingGroup = group
    editing = item
    graphRoot = nil
    revision = studio.revision ?? ""
    managing = nil
    studio.tokenReview = nil
    studio.tokenError = nil
    studio.editingToken = true
  }
  private func load() {
    if report == nil { studio.send(["op": "libraryInspect"]) }
  }
  private func export(_ name: String, all: Bool = false) {
    studio.send(["op": "libraryExport", "name": name, "all": all])
  }
  private func action(_ op: TokenOperation, id: String) {
    guard let index, let offset = index.byID[id] else { return }
    let item = index.library[offset]
    switch op {
    case .inspect: follow(id)
    case .edit: if item.editable { edit(item) } else { follow(item.origin) }
    case .links, .mark: follow(id); openGraph()
    case .group:
      query = TokenQuery(group: String(id.split(separator: ".").dropLast().joined(separator: ".")))
      follow(id)
    case .copyID: copyTokenText(id)
    case .copyReference: copyTokenText("{" + id + "}")
    case .copyValue: copyTokenText(item.hex ?? jsonText(item.value))
    }
  }

  var body: some View {
    GeometryReader { frame in
      let width = frame.size.width
      let left = min(240, max(170, width * 0.18))
      let right = min(360, max(258, width * 0.255))
      VStack(spacing: 0) {
        toolbar(width: width, sidebar: left)
        TokenInk.rule.frame(height: 1)
        HStack(spacing: 0) {
          sidebar.frame(width: left)
          TokenInk.rule.frame(width: 1)
          table.frame(maxWidth: .infinity, maxHeight: .infinity)
          if inspectorVisible {
            TokenInk.rule.frame(width: 1)
            SelectedLibraryToken(index: index, selected: $selected) { current in
              inspector(current)
            }.frame(width: right)
          }
        }.frame(maxWidth: .infinity, maxHeight: .infinity)
        if let error = studio.tokenError, !studio.editingToken {
          Divider()
          Text(error).font(.callout).foregroundStyle(.red).textSelection(.enabled).padding(10)
        }
      }.background(TokenInk.background)
    }
    .onAppear { load() }
    .onChange(of: studio.revision) { _, _ in load() }
    .task(id: input) {
      guard let report else { return }
      let existing = rows?.index
      if let destination = report.destination, previousSource != report.revision, existing != nil {
        previousSource = report.revision
        selected = destination.path
        inspectorVisible = true
        navigation = []
        let next = TokenQuery(group: destination.group ?? "")
        var groups = (destination.group ?? destination.path ?? "").split(separator: ".").map(String.init)
        while groups.count > 1 {
          groups.removeLast()
          expanded.insert(groups.joined(separator: "."))
        }
        if query != next { query = next; return }
      }
      let request = input
      guard let result = await tokenRows(for: request, using: existing, build: { TokenIndex(report) }),
        !Task.isCancelled else { return }
      let primary = result.index.byBinding["colors." + (library.primary ?? "accent")]
        ?? result.index.byBinding["colors.accent"]
      if existing == nil, result.index.folders.count < 12 {
        expanded = Set(result.index.folders.filter { $0.id == "color" || $0.id == "colors" }.map(\.id))
      }
      if previousSource != report.revision, !query.group.isEmpty,
        !result.index.library.contains(where: { $0.path.hasPrefix(query.group + ".") }) {
        query.group = ""
        return
      }
      if let previousSource, previousSource != report.revision, !query.source.isEmpty,
        !library.sources.contains(where: { $0.status != "disabled" && $0.id == query.source }) {
        query.source = ""
      }
      previousSource = report.revision
      rows = result
      let requested = studio.requestedToken.flatMap { result.index.byBinding[$0] }
      studio.requestedToken = nil
      selected = result.selection(requested ?? selected, preferred: primary)
    }
    .sheet(isPresented: $studio.editingToken) {
      if let graphRoot, let index {
        TokenGraph(studio: studio, library: library, index: index, initial: graphRoot, revision: revision,
          close: { studio.editingToken = false },
          inspect: { studio.editingToken = false; follow($0) })
      } else if let managing { TokenSetsEditor(studio: studio, organization: managing, revision: revision) }
      else if let index { LibraryEditor(studio: studio, library: library, index: index, item: editing, group: query.group, revision: revision, renamingGroup: renamingGroup, preferredSource: query.source) }
    }
    .sheet(isPresented: $showingChecks) { checkResults }
  }

  private func toolbar(width: CGFloat, sidebar: CGFloat) -> some View {
    let compact = width < 1040
    return HStack(spacing: 14) {
      Text("Design tokens").font(.system(size: 17, weight: .semibold)).padding(.leading, 17)
        .frame(width: sidebar, alignment: .leading)
      if !library.axes.isEmpty {
        ViewThatFits(in: .horizontal) {
          HStack(spacing: 9) {
            ForEach(library.axes, id: \.name) { axis in axisControl(axis) }
          }.fixedSize()
          Menu {
            ForEach(library.axes, id: \.name) { axis in
              Menu(axis.name.capitalized) { axisContents(axis) }
            }
          } label: {
            Text(library.axes.compactMap { library.context[$0.name] }.joined(separator: " · "))
              .lineLimit(1).truncationMode(.middle)
          }.menuStyle(.borderlessButton).frame(maxWidth: 250)
        }
        Button { studio.send(["op": "libraryContext", "context": [String: String]()]) } label: {
          Image(systemName: "arrow.counterclockwise").foregroundStyle(TokenInk.secondary)
        }.buttonStyle(.plain).help("Return to the project’s configured context")
      }
      Spacer(minLength: 0)
      if studio.busy { ProgressView().controlSize(.small) }
      Button {
        studio.libraryCheck = nil
        studio.tokenError = nil
        studio.send(["op": "libraryCheck", "all": true])
        showingChecks = true
      } label: {
        HStack(spacing: 5) {
          Image(systemName: "checkmark.shield")
          if !compact { Text("Check all") }
        }
      }.buttonStyle(.plain).help("Validate all \(library.combinations) contexts")
      Menu {
        Button("DESIGN.md…") { studio.send(["op": "exportDesign"]) }
        Button("DTCG with aliases…") { export("dtcg") }
        Button("Resolved DTCG…") { export("resolved") }
        Button("Tokens Studio · all themes…") { export("tokens-studio", all: true) }
        Divider()
        Button("Figma · this mode…") { export("figma") }
        Button("Figma · all modes…") { export("figma", all: true) }
      } label: {
        if compact { Image(systemName: "square.and.arrow.up") } else { Text("Export") }
      }.menuStyle(.borderlessButton).fixedSize().help("Export tokens")
      Button { edit(nil) } label: { TokenAddLabel() }.buttonStyle(.plain)
        .disabled(!ready || !library.sources.contains(where: \.editable))
    }.font(.system(size: 12)).padding(.trailing, 16).frame(height: 54).disabled(studio.busy)
  }
  private func axisControl(_ axis: TokenLibraryInfo.Axis) -> some View {
    let value = library.context[axis.name] ?? "Default"
    return Menu {
      axisContents(axis)
    } label: {
      Text(axis.name.capitalized + "  ·  " + value)
    }.menuStyle(.borderlessButton).fixedSize().font(.system(size: 12, weight: .medium))
      .foregroundStyle(TokenInk.active).padding(.horizontal, 9).frame(height: 29)
      .background(TokenInk.sidebar, in: RoundedRectangle(cornerRadius: 7))
      .overlay(RoundedRectangle(cornerRadius: 7).strokeBorder(TokenInk.rule))
      .help("Preview " + axis.name + " · " + value)
  }
  @ViewBuilder private func axisContents(_ axis: TokenLibraryInfo.Axis) -> some View {
    ForEach(axis.options, id: \.self) { choice in
      Button {
        var context = library.context
        context[axis.name] = choice
        studio.send(["op": "libraryContext", "context": context])
      } label: {
        if choice == library.context[axis.name] { Label(choice, systemImage: "checkmark") }
        else { Text(choice) }
      }
    }
  }

  private var sidebar: some View {
    VStack(spacing: 0) {
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 2) {
          TokenNavigationRow(title: "All tokens", icon: "square.grid.2x2", count: library.count,
            active: !query.isFiltered) { query = TokenQuery() }
          TokenHeading("Groups").padding(.horizontal, 10).padding(.top, 19).padding(.bottom, 4)
          ForEach(index?.folders ?? []) { folder in
            TokenFolderRow(folder: folder, depth: 0, expanded: $expanded, selected: query.group,
              add: { id in query = TokenQuery(group: id); edit(nil) },
              rename: { id in edit(nil, group: id) }) {
              query.group = $0
              query.source = ""
            }
          }
          TokenInk.rule.frame(height: 1).padding(.vertical, 11)
          HStack {
            TokenHeading("Sets")
            Spacer()
            if let plan = report?.management {
              Button("Manage") {
                graphRoot = nil
                managing = plan
                revision = studio.revision ?? ""
                studio.tokenReview = nil
                studio.tokenError = nil
                studio.editingToken = true
              }.font(.system(size: 11, weight: .medium)).buttonStyle(.plain)
                .foregroundStyle(TokenInk.active).disabled(!ready)
            }
          }.padding(.horizontal, 10).padding(.bottom, 5)
          ForEach(library.uniqueSources) { item in
            let active = query.source == item.id
            Button {
              query.source = active ? "" : item.id
              query.group = ""
            } label: {
              HStack(spacing: 9) {
                Image(systemName: item.status == "source" ? "link" : item.status == "enabled" ? "checkmark.circle.fill" : "circle")
                  .font(.system(size: 12, weight: .medium))
                  .foregroundStyle(item.status == "disabled" ? TokenInk.secondary : TokenInk.active).frame(width: 17)
                Text(item.title).lineLimit(1).truncationMode(.middle)
                Spacer(minLength: 0)
              }.font(.system(size: 12)).padding(.horizontal, 9).frame(height: 28)
                .contentShape(Rectangle()).background(active ? TokenInk.highlight : .clear,
                  in: RoundedRectangle(cornerRadius: 7))
            }.buttonStyle(.plain).help(item.status + " · " + item.file)
              .accessibilityValue(item.status).disabled(item.status == "disabled")
          }
        }.padding(.horizontal, 9).padding(.vertical, 13)
      }
      TokenInk.rule.frame(height: 1)
      HStack(spacing: 6) {
        Image(systemName: "doc.text")
        Text(library.entry).lineLimit(1).truncationMode(.middle)
      }.font(.system(size: 11)).foregroundStyle(TokenInk.secondary)
        .padding(.horizontal, 17).frame(maxWidth: .infinity, minHeight: 36, alignment: .leading).help(library.entry)
    }.background(TokenInk.sidebar)
  }

  private var table: some View {
    VStack(spacing: 0) {
      HStack(spacing: 12) {
        TokenSearch(text: $query.text) { focus += 1 }
        Menu {
          Picker("Show", selection: $query.scope) {
            ForEach(["All", "Aliases", "Modified", "Inherited", "Overrides", "Deprecated", "Unused", "Reference only", "No team"], id: \.self) { Text($0).tag($0) }
          }
          Picker("Type", selection: $query.kind) {
            Text("All types").tag("")
            ForEach(index?.kinds ?? [], id: \.self) { Text($0).tag($0) }
          }
          if let teams = index?.teams, !teams.isEmpty {
            Picker("Team", selection: $query.team) {
              Text("All teams").tag("")
              ForEach(teams, id: \.self) { Text($0).tag($0) }
            }
          }
          Picker("Sort", selection: $query.mostUsed) {
            Text("Path").tag(false)
            Text("Most used").tag(true)
          }
          Divider()
          Button("Clear filters") { query = TokenQuery() }
        } label: {
          Image(systemName: query.scope != "All" || !query.kind.isEmpty || !query.team.isEmpty || query.mostUsed
            ? "line.3.horizontal.decrease.circle.fill" : "line.3.horizontal.decrease.circle").font(.system(size: 16))
        }.menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().help("Filter and sort")
        Button { inspectorVisible.toggle() } label: { Image(systemName: "sidebar.right") }
          .buttonStyle(.plain).accessibilityLabel("Toggle inspector")
          .foregroundStyle(inspectorVisible ? TokenInk.active : TokenInk.secondary)
      }.padding(.horizontal, 17).padding(.top, 13).padding(.bottom, 3)
      TokenListHeader(title: title, count: rows?.count ?? 0)
      TokenInk.rule.frame(height: 1)
      if let rows {
        if rows.count > 0 {
          TokenTable(rows: rows, selected: $selected, focus: focus, enabled: ready, perform: action)
        } else {
          TokenNoMatches(filtered: query.isFiltered) { query = TokenQuery() }
        }
      } else {
        ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
      }
      TokenInk.rule.frame(height: 1)
      HStack(spacing: 6) {
        Text("\(rows?.count ?? 0) of \(library.count) tokens")
        if query.isFiltered {
          Button("Clear filters") { query = TokenQuery() }.buttonStyle(.plain).foregroundStyle(TokenInk.active)
        }
        Spacer(minLength: 8)
        SelectedLibraryToken(index: index, selected: $selected) { token in
          if let token {
            Button { openGraph() } label: {
              Label("Graph", systemImage: "point.3.connected.trianglepath.dotted")
            }.buttonStyle(.plain).help("Explore dependencies for " + token.path)
          }
        }
      }.font(.system(size: 11)).foregroundStyle(TokenInk.secondary)
        .padding(.horizontal, 18).frame(height: 36)
    }
  }
  private var title: String {
    let source = library.sources.first { $0.id == query.source }?.set ?? ""
    let parts = [query.group, source, query.kind, query.team, query.scope == "All" ? "" : query.scope].filter { !$0.isEmpty }
    if !query.text.isEmpty { return "Results" }
    return parts.isEmpty ? "All tokens" : parts.joined(separator: " · ")
  }

  @ViewBuilder private func inspector(_ current: LibraryToken?) -> some View {
    if let current, let index {
      TokenInspector(studio: studio, token: current, index: index, ready: ready,
        canGoBack: !navigation.isEmpty, back: {
          if let previous = navigation.popLast() { follow(previous, remembering: false) }
        }, edit: { edit(current) }, follow: { follow($0) }, graph: { openGraph() })
    } else {
      VStack(spacing: 12) {
        Image(systemName: "sidebar.right").font(.title2)
        Text("Select a token").font(.headline)
      }.foregroundStyle(TokenInk.secondary).frame(maxWidth: .infinity, maxHeight: .infinity)
    }
  }
  private var checkResults: some View {
    VStack(alignment: .leading, spacing: 12) {
      Text("Library checks").font(.title2.bold())
      if let report = studio.libraryCheck {
        Label("\(report.checked) contexts passed", systemImage: "checkmark.circle.fill").foregroundStyle(.green)
        List(report.results.indices, id: \.self) { i in
          let row = report.results[i]
          VStack(alignment: .leading, spacing: 6) {
            Text(row.context.keys.sorted().compactMap { row.context[$0] }.joined(separator: " · ")).font(.headline)
            ForEach(row.contrast.indices, id: \.self) { j in
              let pair = row.contrast[j]
              LabeledContent(pair.foreground + " on " + pair.background,
                value: String(format: "%.2f:1", pair.ratio ?? 0))
            }
            if !row.deprecated.isEmpty { Text("Deprecated  " + row.deprecated.joined(separator: ", ")) }
          }.padding(.vertical, 6)
        }
      } else if let error = studio.tokenError {
        ScrollView { Text(error).font(.callout.monospaced()).foregroundStyle(.red).textSelection(.enabled) }
      } else { ProgressView() }
      HStack { Spacer(); Button("Done") { showingChecks = false }.keyboardShortcut(.defaultAction) }
    }.padding(20).frame(width: 560, height: 440)
  }
}

struct LibraryEditor: View {
  @ObservedObject var studio: Studio
  let library: TokenLibraryInfo
  let item: LibraryToken?
  let renamingGroup: String?
  let index: TokenIndex
  let revision: String
  @ViewState private var action: String
  @ViewState private var path: String
  @ViewState private var type: String
  @ViewState private var raw: String
  @ViewState private var description: String
  @ViewState private var team: String
  @ViewState private var deprecated: Bool
  @ViewState private var guidance: String
  @ViewState private var source: String
  @ViewState private var keepAlias = true
  @ViewState private var validation = ""
  @ViewState private var proposal: [String: Any]?
  @ViewState private var modifier: Value?
  @ViewState private var modifierDrafts: [String: Value] = [:]
  @ViewState private var invalidInput = false
  @ViewState private var sourceEditor = false
  @ViewState private var drafts: [String: String] = [:]

  init(studio: Studio, library: TokenLibraryInfo, index: TokenIndex, item: LibraryToken?, group: String, revision: String, renamingGroup: String? = nil, preferredSource: String = "") {
    self.studio = studio
    self.library = library
    self.item = item
    self.renamingGroup = renamingGroup
    self.index = index
    self.revision = revision
    _action = State(initialValue: renamingGroup != nil ? "renameGroup" : item == nil ? "create" : "update")
    _path = State(initialValue: item?.path ?? renamingGroup ?? (group.isEmpty ? "" : group + "."))
    _type = State(initialValue: item?.type ?? "color")
    _modifier = State(initialValue: item?.modifier)
    _raw = State(initialValue: item.map { jsonText($0.raw, pretty: true) } ??
      #"{"colorSpace":"srgb","components":[0,0,0]}"#)
    _description = State(initialValue: item?.description ?? "")
    _team = State(initialValue: item?.assignedTeam ?? "")
    _deprecated = State(initialValue: item?.isDeprecated ?? false)
    _guidance = State(initialValue: {
      if case .string(let note) = item?.deprecated { return note }
      return ""
    }())
    let candidates = item.map { library.overrides(for: $0) } ??
      library.uniqueSources.filter { $0.editable && $0.status != "disabled" }
    _source = State(initialValue: candidates.first(where: { $0.id == preferredSource })?.id
      ?? candidates.first(where: { $0.status == "enabled" })?.id ?? candidates.first?.id ?? "")
  }


  private var previewDraft: [String: Any] {
    guard ["create", "update", "override"].contains(action),
      modifier != nil || TokenCompositeSample.supported(type),
      let value = try? JSONSerialization.jsonObject(with: Data(raw.utf8), options: .fragmentsAllowed)
      else { return [:] }
    let name = path.isEmpty || path.hasSuffix(".") ? path + "preview" : path
    var fields: [String: Any] = ["action": "create", "path": name, "type": type, "value": value]
    if let modifier { fields["modifier"] = try? JSONSerialization.jsonObject(with: Data(jsonText(modifier).utf8)) }
    return fields
  }

  @ViewBuilder private var preview: some View {
    if !previewDraft.isEmpty {
      VStack(alignment: .leading, spacing: 8) {
        TokenHeading(studio.recipeRequest == nil ? "Result in this context" : "Updating preview…")
        if let message = studio.recipeError {
          Text(message).font(.callout).foregroundStyle(.red).textSelection(.enabled)
        } else if let sample = studio.recipePreview?.first {
          if TokenCompositeSample.supported(type) {
            TokenCompositeSample(type: type, value: sample.value, rootFontSize: library.rootFontSize)
          } else if let hex = sample.hex {
            TokenSwatch(hex: hex, height: 55)
          } else {
            Text(sample.summary).font(.body.monospaced()).textSelection(.enabled)
          }
        }
      }
    }
  }

  private func review() {
    validation = ""
    studio.tokenError = nil
    guard !invalidInput else { validation = "Finish editing the highlighted value."; return }
    let override = action == "override"
    var edit: [String: Any] = ["action": override ? "create" : action, "path": item?.path ?? renamingGroup ?? path]
    if action == "rename" || action == "renameGroup" {
      edit["to"] = path
      edit["keepAlias"] = keepAlias
    } else {
      if let item, !override {
        if let slot = item.slot { edit["slot"] = slot }
        edit["file"] = item.file
        edit["set"] = item.set
      } else {
        guard let layer = library.uniqueSources.first(where: { $0.id == source }) else {
          validation = "Choose an editable source."
          return
        }
        if let slot = layer.slot { edit["slot"] = slot }
        edit["file"] = layer.file
        edit["set"] = layer.set
        edit["type"] = type
      }
      if action != "delete" {
        do {
          let value = try JSONDecoder().decode(Value.self, from: Data(raw.utf8))
          if modifier != (override ? nil : item?.modifier) {
            edit["modifier"] = try JSONSerialization.jsonObject(with: Data(jsonText(modifier ?? .null).utf8), options: .fragmentsAllowed)
          }
          if override || item?.raw != value {
            edit["value"] = try JSONSerialization.jsonObject(with: Data(raw.utf8), options: .fragmentsAllowed)
          }
        } catch {
          validation = "Enter a JSON value. Wrap strings and references in double quotes."
          return
        }
        if description != (override ? "" : item?.description ?? "") { edit["description"] = description }
        let owner = team.trimmingCharacters(in: .whitespacesAndNewlines)
        if owner != (override ? "" : item?.assignedTeam ?? "") {
          edit["team"] = owner.isEmpty ? NSNull() as Any : owner
        }
        if item != nil && !override {
          if deprecated { edit["deprecated"] = guidance.isEmpty ? true as Any : guidance }
          else if item?.isDeprecated == true { edit["deprecated"] = false }
        }
      }
    }
    proposal = edit
    studio.send(["op": "libraryEdit", "revision": revision, "edits": [edit]])
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 14) {
      Text(studio.tokenReview == nil ? item?.path ?? renamingGroup.map { "Rename " + $0 } ?? "New token" : "Review library changes")
        .font(.title2.bold()).lineLimit(1)
      if let review = studio.tokenReview, let proposal {
        LibraryImpact(review: review)
        HStack {
          Button("Back") { studio.tokenReview = nil }
          Spacer()
          Button("Apply changes") {
            studio.send(["op": "libraryEdit", "revision": revision, "edits": [proposal], "apply": review.id])
          }.buttonStyle(.borderedProminent).disabled(studio.busy || studio.revision != revision)
        }
      } else {
        ScrollView {
          VStack(alignment: .leading, spacing: 15) { fields }.padding(2)
        }.onPreferenceChange(InvalidTokenFields.self) { invalidInput = $0 }
        Divider()
        HStack {
          Button("Cancel") { studio.editingToken = false; studio.tokenError = nil }.keyboardShortcut(.cancelAction)
          Spacer()
          Button("Review changes") { review() }.keyboardShortcut(.defaultAction)
            .disabled(invalidInput || studio.busy || studio.revision != revision || studio.recipeRequest != nil)
        }
      }
      if studio.revision != revision {
        Text("The project changed. Close this sheet and review the new source.").foregroundStyle(.orange)
        Button("Close") { studio.editingToken = false }
      }
      if !validation.isEmpty || studio.tokenError != nil {
        ScrollView { Text(validation.isEmpty ? studio.tokenError ?? "" : validation)
          .foregroundStyle(.red).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading) }
          .frame(maxHeight: 95)
      }
    }.padding(22).frame(width: 615, height: 536).background(TokenInk.background)
      .modifier(TokenValuePreview(studio: studio, revision: revision, draft: previewDraft))
      .onDisappear { studio.tokenReview = nil }
  }

  @ViewBuilder private var fields: some View {
    if let item {
      Picker("Action", selection: $action) {
        Text("Edit").tag("update")
        if !library.overrides(for: item).isEmpty { Text("Override").tag("override") }
        Text("Rename").tag("rename")
        Text("Delete").tag("delete")
      }.pickerStyle(.segmented).labelsHidden()
      Text(item.set + "   /   " + item.file).font(.caption.monospaced()).foregroundStyle(.secondary)
      if action == "override" {
        Picker("Override in", selection: $source) {
          ForEach(library.overrides(for: item)) { layer in
            Text(layer.title + " · " + layer.file).tag(layer.id)
          }
        }
        Text("Creates a definition in a later active set. The review shows which contexts will change.")
          .font(.callout).foregroundStyle(.secondary)
      }
    }
    if action == "delete" {
      Text("Remove this definition from the selected set. A value from an earlier set may take its place.")
    } else if action == "rename" || action == "renameGroup" {
      TextField("New dotted path", text: $path)
      Text(renamingGroup != nil
        ? "Keep the same parent. All sets, nested token paths and references will be reviewed together."
        : "Moves the definition across all sets and updates references.").foregroundStyle(.secondary)
      Toggle("Keep the old path as a deprecated alias", isOn: $keepAlias)
    } else {
      if item == nil {
        TextField("Token path, e.g. spacing.card.gap", text: $path)
        Picker("Source", selection: $source) {
          ForEach(library.uniqueSources.filter { $0.editable && $0.status != "disabled" }) { layer in
            Text(layer.title + " · " + layer.file).tag(layer.id)
          }
        }
        Picker("Type", selection: $type) {
          ForEach(TokenDefaults.types, id: \.self) { Text(TokenDefaults.title($0)).tag($0) }
        }.onChange(of: type) { old, new in
          drafts[old] = raw
          modifierDrafts[old] = modifier
          modifier = modifierDrafts[new]
          raw = drafts[new] ?? jsonText(TokenDefaults.value(new), pretty: true)
        }
      }
      TextField("Description", text: $description, axis: .vertical).lineLimit(1...3)
      HStack {
        TokenHeading("Value")
        Spacer()
        Picker("Edit value as", selection: $sourceEditor) {
          Text("Fields").tag(false)
          Text("JSON").tag(true)
        }.labelsHidden().pickerStyle(.segmented).fixedSize().disabled(invalidInput)
      }
      if sourceEditor {
        TextEditor(text: $raw).font(.system(.body, design: .monospaced))
          .frame(height: 154).padding(5).border(.quaternary)
      } else if let parsed = try? JSONDecoder().decode(Value.self, from: Data(raw.utf8)) {
        VStack(spacing: 12) {
          TokenField(index: index, path: path, label: TokenDefaults.title(type), type: type, value: parsed) {
            raw = jsonText($0, pretty: true)
          }.id(type)
          if modifier == nil, type == "color", let rgb = TokenDefaults.color(parsed) {
            TokenSwatch(hex: TokenDefaults.hex(rgb), height: 68)
          }
        }.padding(12).background(TokenInk.sidebar, in: RoundedRectangle(cornerRadius: 9))
      } else {
        Text("Switch to JSON to finish this value.").foregroundStyle(.orange)
      }
      TokenModifierFields(index: index, path: path, type: type, modifier: $modifier)
      preview
      DisclosureGroup("Team") {
        HStack {
          TextField(item?.assignedTeam.isEmpty == true && item?.team != nil
              ? "Inherited from group · " + (item?.team ?? "") : "Inherit from group", text: $team)
            .accessibilityLabel("Owner team")
          if !index.teams.isEmpty {
            Menu("Choose") { ForEach(index.teams, id: \.self) { name in Button(name) { team = name } } }.fixedSize()
          }
        }.padding(.top, 6)
      }
      if item != nil && action != "override" {
        Toggle("Deprecated", isOn: $deprecated)
        if deprecated { TextField("Replacement guidance", text: $guidance) }
      }
    }
  }

}

struct LibraryImpact: View {
  let review: TokenLibraryReview
  @ViewState private var selected = 0
  @ViewState private var details = false
  @ViewState private var search = ""
  @ViewState private var breakingOnly = false

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      HStack {
        Label("\(review.checked) " + (review.checked == 1 ? "context validated" : "contexts validated"), systemImage: "checkmark.shield.fill")
          .foregroundStyle(TokenInk.active).font(.system(size: 13, weight: .medium))
        Spacer()
        Button {
          details.toggle()
        } label: {
          HStack(spacing: 5) {
            Text("\(review.files.count) " + (review.files.count == 1 ? "file" : "files") + " · \(review.components.count) " + (review.components.count == 1 ? "component" : "components"))
            Image(systemName: "info.circle")
          }
        }.buttonStyle(.plain).foregroundStyle(TokenInk.secondary).popover(isPresented: $details) {
          ScrollView {
            VStack(alignment: .leading, spacing: 8) {
              TokenHeading("Files")
              ForEach(review.files, id: \.self) { Text($0).font(.callout.monospaced()).textSelection(.enabled) }
              if !review.teams.isEmpty {
                TokenHeading("Teams").padding(.top, 6)
                ForEach(review.teams, id: \.self) { Text($0).textSelection(.enabled) }
              }
              if !review.components.isEmpty {
                TokenHeading("Components").padding(.top, 6)
                ForEach(review.components, id: \.self) { Text($0).textSelection(.enabled) }
              }
            }.frame(maxWidth: .infinity, alignment: .leading).padding(14)
          }.frame(width: 350, height: 190)
        }
      }
      HStack(spacing: 10) {
        Picker("Context", selection: $selected) {
          ForEach(review.changed.indices, id: \.self) { i in
            let variant = review.changed[i]
            let name = variant.title.isEmpty ? (variant.changes.first?.kind == "structure" ? "Configuration" : "Default") : variant.title
            Text(name + "   ·   " + String(variant.changes.count)).tag(i)
          }
        }.labelsHidden().frame(maxWidth: 250).accessibilityLabel("Changed contexts")
        TextField("Filter changes", text: $search).textFieldStyle(.roundedBorder)
        if review.breaking > 0 {
          Toggle(isOn: $breakingOnly) {
            Label("\(review.breaking) breaking", systemImage: "exclamationmark.triangle")
          }.toggleStyle(.button).foregroundStyle(.red).help("Show breaking paths across contexts")
            .onChange(of: breakingOnly) { _, active in
              if active, !review.changed[selected].changes.contains(where: { $0.breaking }),
                 let first = review.changed.firstIndex(where: { $0.changes.contains(where: { $0.breaking }) }) {
                selected = first
              }
            }
        }
      }
      if review.changed.indices.contains(selected) {
        let changes = review.changed[selected].changes
        let rows = search.isEmpty && !breakingOnly ? changes : changes.filter {
          (!breakingOnly || $0.breaking) && (search.isEmpty || $0.path.localizedCaseInsensitiveContains(search))
        }
        ScrollView {
          LazyVStack(alignment: .leading, spacing: 0) {
            if rows.isEmpty { Text("No matching changes in this context.").foregroundStyle(.secondary).padding(14) }
            ForEach(rows, id: \.path) { row in
              TokenChangeRow(row: row)
              TokenInk.rule.frame(height: 1)
            }
          }
        }.id(selected).frame(minHeight: 128, idealHeight: 256, maxHeight: .infinity)
          .background(TokenInk.sidebar, in: RoundedRectangle(cornerRadius: 9))
          .clipShape(RoundedRectangle(cornerRadius: 9))
      }
    }
  }
}

private struct TokenChangeRow: View {
  let row: TokenLibraryReview.Row
  @ViewState private var open = false
  private func label(_ data: Value) -> String {
    let source = data.object?["raw"]
    if row.kind == "expression", let source { return jsonText(source) }
    if row.kind == "metadata", let set = data.object?["set"]?.text { return set }
    guard let value = data.object?["value"] else { return "Configuration" }
    if let rgb = TokenDefaults.color(value) { return TokenDefaults.hex(rgb) }
    if let tuple = value.object, let n = tuple["value"], let unit = tuple["unit"] { return n.text + unit.text }
    if value.object != nil || value.text.count > 30 { return data.object?["type"]?.text ?? "Details" }
    return value.text
  }
  private func result(_ data: Value) -> some View {
    let text = label(data)
    return HStack(spacing: 6) {
      if let value = data.object?["value"], let rgb = TokenDefaults.color(value) {
        RoundedRectangle(cornerRadius: 5).fill(Color(nsColor: rgb))
          .overlay(RoundedRectangle(cornerRadius: 5).strokeBorder(Color.primary.opacity(0.13)))
          .frame(width: 23, height: 23)
      }
      Text(text).font(.system(size: 11, design: .monospaced)).lineLimit(1).truncationMode(.middle).help(text)
    }
  }
  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      Button { open.toggle() } label: {
        HStack(spacing: 9) {
          Image(systemName: "chevron.right").font(.system(size: 9, weight: .bold)).rotationEffect(.degrees(open ? 90 : 0))
            .foregroundStyle(TokenInk.secondary)
          Text(row.path).font(.system(size: 12, weight: .medium)).lineLimit(1).truncationMode(.middle).help(row.path)
          Spacer(minLength: 4)
          if let before = row.before { result(before) }
          if row.before != nil && row.after != nil { Image(systemName: "arrow.right").font(.caption).foregroundStyle(TokenInk.secondary) }
          if let after = row.after { result(after) }
          Text(row.breaking ? "Breaking" : row.kind.capitalized).font(.system(size: 11, weight: .medium))
            .foregroundStyle(row.breaking ? Color.red : TokenInk.active)
            .frame(width: 74, height: 22).background(row.breaking ? Color.red.opacity(0.09) : TokenInk.highlight,
              in: RoundedRectangle(cornerRadius: 6))
        }.frame(minHeight: 39).contentShape(Rectangle())
      }.buttonStyle(.plain).accessibilityHint("Show full source, metadata and resolved values")
      if open {
        if let before = row.before { record("Before", before) }
        if let after = row.after { record("After", after) }
      }
    }.padding(.horizontal, 12)
  }
  private func record(_ title: String, _ value: Value) -> some View {
    VStack(alignment: .leading, spacing: 5) {
      TokenHeading(title)
      Text(jsonText(value, pretty: true)).font(.system(size: 11, design: .monospaced)).textSelection(.enabled)
    }.padding(.leading, 14).padding(.bottom, 10)
  }
}

struct DesignReviewSheet: View {
  @ObservedObject var studio: Studio
  @Binding var showing: Bool
  @ViewState private var tab = "reviewContext"
  @ViewState private var all = false
  @ViewState private var copied = false

  private func run() {
    copied = false
    studio.reviewDocument = nil
    studio.reviewError = nil
    studio.send(["op": tab, "all": all])
  }
  var body: some View {
    VStack(alignment: .leading, spacing: 14) {
      HStack {
        Text("Design review").font(.title2.bold())
        Spacer()
        if studio.tokens?.library != nil {
          Toggle("All themes", isOn: $all).onChange(of: all) { _, _ in run() }
        }
        Picker("Report", selection: $tab) {
          Text("Agent context").tag("reviewContext")
          Text("Check brief").tag("verifyReview")
        }.labelsHidden().pickerStyle(.segmented).frame(width: 245).onChange(of: tab) { _, _ in run() }
      }.disabled(studio.busy)
      if let error = studio.reviewError {
        Text(error).font(.body.monospaced()).foregroundStyle(.red).textSelection(.enabled)
        Spacer()
      } else if let document = studio.reviewDocument {
        if tab == "verifyReview", let summary = try? JSONDecoder().decode(Summary.self, from: Data(document.utf8)) {
          Label(summary.status == "passed" ? "Playback and contrast passed" : "Contrast needs review",
            systemImage: summary.status == "passed" ? "checkmark.circle.fill" : "exclamationmark.triangle")
            .foregroundStyle(summary.status == "passed" ? Color.green : Color.orange)
          Text("\(summary.playback.source.states) states · \(summary.playback.source.transitions) transitions · \(summary.failed) failed pairs · \(summary.unknown) unmeasured")
          if let question = summary.review?["reviewQuestion"]?.text { Text(question).font(.headline) }
        } else {
          Text("Use the component catalog, fixture IDs and approved token names to scope an agent edit.")
        }
        ScrollView([.vertical, .horizontal]) {
          Text(document).font(.system(.caption, design: .monospaced)).textSelection(.enabled).padding(10)
        }.background(Color(nsColor: .textBackgroundColor), in: RoundedRectangle(cornerRadius: 8))
      } else { ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity) }
      HStack {
        Button("Refresh") { run() }.disabled(studio.busy)
        Button(copied ? "Copied" : "Copy JSON") {
          guard let text = studio.reviewDocument else { return }
          NSPasteboard.general.clearContents()
          NSPasteboard.general.setString(text, forType: .string)
          copied = true
        }.disabled(studio.reviewDocument == nil)
        Spacer()
        Button("Done") { showing = false }.keyboardShortcut(.defaultAction)
      }
    }.onAppear { run() }.padding(22).frame(width: 680, height: 535)
  }
  private struct Summary: Decodable {
    struct Playback: Decodable {
      struct Counts: Decodable { let states, transitions: Int }
      let source: Counts
    }
    let status: String
    let failed, unknown: Int
    let playback: Playback
    let review: [String: Value]?
  }
}

private struct TokenFolderRow: View {
  let folder: TokenFolder
  let depth: Int
  @Binding var expanded: Set<String>
  let selected: String
  let add, rename: (String) -> Void
  let choose: (String) -> Void
  var body: some View {
    let open = expanded.contains(folder.id)
    let active = selected == folder.id
    VStack(alignment: .leading, spacing: 2) {
      HStack(spacing: 2) {
        if !folder.children.isEmpty {
          Button {
            if open { expanded.remove(folder.id) } else { expanded.insert(folder.id) }
          } label: {
            Image(systemName: "chevron.right").font(.system(size: 9, weight: .bold))
              .rotationEffect(.degrees(open ? 90 : 0)).frame(width: 16, height: 26).contentShape(Rectangle())
          }.buttonStyle(.plain).foregroundStyle(TokenInk.secondary)
            .accessibilityLabel((open ? "Collapse " : "Expand ") + folder.label)
        } else { Color.clear.frame(width: 16, height: 1) }
        Button {
          choose(active ? "" : folder.id)
          if !folder.children.isEmpty { expanded.insert(folder.id) }
        } label: {
          HStack(spacing: 8) {
            Image(systemName: open ? "folder.fill" : "folder")
              .foregroundStyle(active || open ? TokenInk.active : TokenInk.secondary)
            Text(folder.label).lineLimit(1).truncationMode(.middle).fontWeight(active ? .semibold : .regular)
            Spacer(minLength: 2)
            Text(folder.count.formatted()).font(.system(size: 11).monospacedDigit()).foregroundStyle(TokenInk.secondary)
          }.font(.system(size: 12)).frame(height: 29).contentShape(Rectangle())
        }.buttonStyle(.plain).help(folder.id).accessibilityAddTraits(active ? .isSelected : [])
          .contextMenu {
            Button("New token in group…") { add(folder.id) }
            Button("Rename group…") { rename(folder.id) }
            Divider()
            Button("Copy path") { copyTokenText(folder.id) }
          }
      }.padding(.leading, 3 + CGFloat(min(depth, 4)) * 13).padding(.trailing, 9)
        .background(active ? TokenInk.highlight : .clear, in: RoundedRectangle(cornerRadius: 7))
      if open {
        ForEach(folder.children) { child in
          TokenFolderRow(folder: child, depth: depth + 1, expanded: $expanded, selected: selected, add: add, rename: rename, choose: choose)
        }
      }
    }
  }
}
