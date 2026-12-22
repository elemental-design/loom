import SwiftUI

extension StudioMode {
  var symbol: String {
    switch self {
    case .prototype: return "pencil.tip"
    case .canvas: return "square.on.square"
    case .pages: return "rectangle.3.group"
    case .play: return "play.fill"
    case .tokens: return "swatchpalette"
    case .code: return "chevron.left.forwardslash.chevron.right"
    }
  }
}

struct FlowWorkspace: View {
  @ObservedObject var studio: Studio
  @Binding var insertOnPage: Bool
  @ViewState private var link = ""
  @ViewState private var showConnections = false

  @ViewState private var namingPage = false
  @ViewState private var renaming = false
  @ViewState private var title = ""
  @ViewState private var pageURL = ""
  @ViewState private var makeStart = false
  @ViewState private var savingPage = false
  @ViewState private var pageError: String?
  @ViewState private var settingsScreen = ""
  @ViewState private var settingsRevision = ""
  @ViewState private var selectedBlock: String?
  @ViewState private var editing: Playback.Block?
  @ViewState private var runner = false
  @ViewState private var configuredID: String?
  @ViewState private var configuredSample = 0
  @ViewState private var browsing = false

  private func namePage(rename: Bool) {
    renaming = rename
    title = rename ? studio.playback?.title ?? "" : ""
    pageURL = rename ? studio.playback?.url ?? "" : ""
    makeStart = studio.playback == nil || (rename && studio.playback?.entry == studio.playback?.screen)
    settingsScreen = studio.playback?.screen ?? ""
    settingsRevision = studio.playback?.digest ?? ""
    savingPage = false
    pageError = nil
    namingPage = true
  }

  @ViewState private var showHotspots = false
  @ViewState private var playStartPage: String?

  private func restart() {
    let page = studio.mode == .pages ? studio.playback?.screen : playStartPage
    studio.send(["op": "playStart", "selected": page ?? ""])
  }

  var body: some View {
    VStack(spacing: 0) {
      HStack {
        if studio.mode == .play {
          Button { studio.send(["op": "playBack"]) } label: { Image(systemName: "chevron.left") }
            .accessibilityLabel("Go back").help("Back (⌘[)").keyboardShortcut("[", modifiers: .command)
            .disabled(studio.playback?.canGoBack != true)
          Button { studio.send(["op": "playForward"]) } label: { Image(systemName: "chevron.right") }
            .accessibilityLabel("Go forward").help("Forward (⌘])").keyboardShortcut("]", modifiers: .command)
            .disabled(studio.playback?.canGoForward != true)
        }
        Label(studio.playback?.title ?? "Prototype", systemImage: "play.rectangle")
          .font(.headline)
        if studio.mode == .pages {
          Button("New Page", systemImage: "plus") { namePage(rename: false) }
          Button("Play This Page", systemImage: "play.fill") { studio.openCurrentPage(in: .play) }
            .disabled(studio.playback == nil)
        } else {
          Toggle(isOn: $showHotspots) {
            Image(systemName: "cursorarrow.rays")
          }.toggleStyle(.button).accessibilityLabel("Show interactive controls")
            .help("Show interactive controls. In the canvas, Tab selects a control and Return activates it.")
          Button("Edit This Page", systemImage: "pencil") { studio.openCurrentPage(in: .pages) }
            .disabled(studio.playback == nil)
        }
        Toggle(isOn: $showConnections) {
          Label("Connections", systemImage: "point.3.connected.trianglepath.dotted")
        }.toggleStyle(.button)
        Spacer()
        if studio.mode == .play {
          TextField("Deep link", text: $link).textFieldStyle(.roundedBorder)
            .frame(maxWidth: 225).onSubmit { openLink() }
          Button("Open", action: openLink).disabled(link.isEmpty || studio.playback == nil)
        }
        Picker("Device", selection: $studio.device) {
          ForEach(PreviewDevice.allCases, id: \.self) { Text($0.rawValue).tag($0) }
        }.labelsHidden().fixedSize()
        Button(studio.mode == .pages ? "Reload" : "Restart", systemImage: "arrow.counterclockwise", action: restart)
      }.disabled(studio.busy).padding(10)
      Divider()
      if let error = studio.playError {
        Text(error).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
          .padding(10).background(Color.orange.opacity(0.12))
      }
      if let frame = studio.playback {
        HStack(spacing: 0) {
          if studio.mode == .pages {
            VStack(alignment: .leading, spacing: 12) {
              Picker("Page", selection: Binding(get: { frame.screen }, set: {
                studio.send(["op": "playStart", "selected": $0])
              })) {
                ForEach(frame.pages) { Text($0.title).tag($0.id) }
              }
              HStack {
                Menu("Page actions") {
                  Button("Page Settings…") { namePage(rename: true) }
                  Button("Duplicate Page", systemImage: "plus.square.on.square") {
                    studio.send(["op": "editPage", "selected": frame.screen, "revision": frame.digest,
                      "page": ["kind": "duplicatePage"]])
                  }
                }.fixedSize()
                Spacer()
                Button("Insert  /", systemImage: "plus") { openRunner() }
                  .keyboardShortcut("i", modifiers: [.command, .shift])
              }
              if let candidate = studio.pageCandidate {
                Label(studio.state?.components.first { $0.id == candidate.owner }?.name ?? candidate.type,
                  systemImage: "cursorarrow.badge.plus").font(.subheadline)
                Text("Click to place · Shift-click to place another · Esc to cancel").font(.caption).foregroundStyle(.secondary)
              }
              Divider()
              ScrollViewReader { proxy in
                List(selection: $selectedBlock) {
                  ForEach(frame.blocks) { block in
                    HStack(spacing: 6) {
                      VStack(alignment: .leading) {
                        Text(studio.state?.components.first { $0.id == block.type }?.name ?? block.type).lineLimit(1)
                        Text(block.fixture ?? block.id).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                      }
                      Spacer()
                      if !frame.visibleIds.contains(block.id) {
                        Image(systemName: "eye.slash").foregroundStyle(.secondary).help("Hidden by page state")
                      }
                      Menu { blockActions(frame, block) } label: { Image(systemName: "ellipsis") }
                        .menuStyle(.borderlessButton).fixedSize().accessibilityLabel("Actions for " + block.id)
                    }.help(block.id).tag(block.id).id(block.id).contextMenu { blockActions(frame, block) }
                  }.onMove { indices, destination in
                    var order = frame.blocks.map(\.id)
                    order.move(fromOffsets: indices, toOffset: destination)
                    if order != frame.blocks.map(\.id) {
                      studio.send(["op": "editPage", "selected": frame.screen, "revision": frame.digest,
                        "page": ["kind": "reorder", "order": order]])
                    }
                  }
                }.listStyle(.plain)
                  .onChange(of: selectedBlock) { _, id in
                    if let id { proxy.scrollTo(id) }
                  }
              }
            }.padding(12).frame(width: 235).disabled(studio.busy)
            Divider()
          }
          CanvasHost(studio: studio, playing: true, showHotspots: studio.mode == .play && showHotspots,
            selectedBlock: selectedBlock) { id, edit in
              selectedBlock = id
              if edit, let id { editing = frame.blocks.first { $0.id == id } }
            }.clipped().overlay {
            if studio.mode == .pages && frame.visibleIds.isEmpty && studio.pageCandidate == nil {
              VStack(spacing: 10) {
                Text(frame.blocks.isEmpty ? "Your page is empty" : "All blocks are hidden").font(.headline)
                Button("Insert Component  /") { openRunner() }.disabled(studio.busy)
              }.padding(16).background(.regularMaterial, in: RoundedRectangle(cornerRadius: 10))
            }
          }
          if showConnections {
            Divider()
            FlowConnections(studio: studio, frame: frame)
          }
        }
      } else if studio.busy {
        ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
      } else {
        ContentUnavailableView("No page open", systemImage: "rectangle.3.group",
          description: Text(studio.mode == .pages ? "Create a page to compose it from library components." : "Open Pages to create or reload a flow."))
      }
    }.overlay(alignment: .top) {
      if runner && (studio.playback != nil || studio.busy) {
        ZStack(alignment: .top) {
          Color.black.opacity(0.12).onTapGesture { closeRunner() }
          PageInsertRunner(studio: studio, frame: studio.playback, close: closeRunner) { id, sample in
            configuredSample = sample
            configuredID = id
            runner = false
            browsing = true
          }.padding(.top, 44)
        }
      }
    }.background(PageKeyHandler { event in
      guard studio.mode == .pages, !runner, !namingPage, editing == nil, !browsing,
        studio.playback != nil, (event.window?.firstResponder as? NSTextView)?.isEditable != true else { return false }
      let modifiers = event.modifierFlags.intersection([.command, .shift, .option, .control])
      if modifiers == .command, event.charactersIgnoringModifiers == "d", !studio.busy,
        let frame = studio.playback, let selectedBlock, frame.blocks.contains(where: { $0.id == selectedBlock }) {
        if !event.isARepeat { duplicate(frame, selectedBlock) }
        return true
      }
      guard event.modifierFlags.intersection([.command, .option, .control]).isEmpty else { return false }
      if event.characters == "/", !studio.busy { openRunner(); return true }
      if studio.placementActive {
        switch event.keyCode {
        case 53: studio.cancelPlacement()
        case 125: studio.placementIndex = min(studio.playback?.visibleIds.count ?? 0, studio.placementIndex + 1)
        case 126: studio.placementIndex = max(0, studio.placementIndex - 1)
        case 36, 76:
          if !event.isARepeat { studio.placeComponent(keepPlacing: modifiers.contains(.shift), followPointer: false) }
        default: return false
        }
        return true
      }
      return false
    }).onAppear {
      runner = insertOnPage
      let requested = studio.requestedFlowScreen
      studio.requestedFlowScreen = nil
      playStartPage = studio.mode == .play ? requested : nil
      let initial = requested ?? (insertOnPage ? studio.playback?.screen : nil)
      studio.send(["op": "playStart", "selected": initial ?? ""])
    }.onDisappear {
      insertOnPage = false
      studio.cancelPlacement()
    }
      .sheet(isPresented: $namingPage) {
        VStack(alignment: .leading, spacing: 14) {
          Text(renaming ? "Page Settings" : "New Page").font(.headline)
          LabeledContent("Title") { TextField("Page title", text: $title).labelsHidden() }
          LabeledContent("Deep link") { TextField("Optional URL", text: $pageURL).labelsHidden() }
          if studio.playback == nil || (renaming && studio.playback?.screen == studio.playback?.entry) {
            Label("Starting page", systemImage: "play.fill").font(.caption)
          } else {
            Toggle("Use as starting page", isOn: $makeStart)
          }
          if renaming, let previous = studio.playback?.url,
            previous != pageURL.trimmingCharacters(in: .whitespacesAndNewlines) {
            Text(pageURL.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
              ? "Connections using this URL will navigate to this page directly."
              : "Connections using the previous URL will use the new URL.")
              .font(.caption).foregroundStyle(.secondary)
          }
          if let pageError { Text(pageError).font(.caption).foregroundStyle(.red) }
          HStack {
            Spacer()
            Button("Cancel") { namingPage = false }.keyboardShortcut(.cancelAction)
            Button(renaming ? "Apply" : "Create Page") {
              savingPage = true
              pageError = nil
              studio.playError = nil
              studio.send(["op": "editPage", "selected": settingsScreen,
                "revision": settingsRevision,
                "page": ["kind": renaming ? "settings" : "create", "title": title, "url": pageURL, "start": makeStart]])
              if !studio.busy { savingPage = false; pageError = studio.message }
            }.keyboardShortcut(.defaultAction).disabled(title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
          }
        }.padding(20).frame(width: 370).disabled(savingPage)
          .onChange(of: studio.playFrame) { _, _ in
            if savingPage { savingPage = false; namingPage = false }
          }
          .onChange(of: studio.playError) { _, error in
            if savingPage, let error { savingPage = false; pageError = error }
          }
          .onChange(of: studio.busy) { _, busy in
            if savingPage && !busy {
              savingPage = false
              pageError = studio.playError ?? studio.message
              if pageError == nil { namingPage = false }
            }
          }
      }
      .sheet(item: $editing) { block in
        if let frame = studio.playback {
          PageContentEditor(studio: studio, frame: frame, block: block) { editing = nil }
        }
      }
      .sheet(isPresented: $browsing) {
        if let frame = studio.playback, let item = studio.state?.components.first(where: { $0.id == configuredID }) {
          PlacementInputs(studio: studio, frame: frame, item: item, sample: configuredSample) { browsing = false }
        }
      }
      .onChange(of: studio.playError) { _, error in
        if error != nil && studio.playback == nil { runner = false }
      }
      .onChange(of: studio.playback?.screen) { _, _ in selectedBlock = nil }
      .onChange(of: studio.playFrame) { _, _ in
        if let selectedBlock, studio.playback?.blocks.contains(where: { $0.id == selectedBlock }) != true {
          self.selectedBlock = nil
        }
        link = studio.playback?.url ?? ""
        if insertOnPage && studio.mode == .pages && studio.playback != nil {
          insertOnPage = false
          openRunner()
        }
      }
  }

  private func closeRunner() {
    runner = false
    insertOnPage = false
  }

  private func openRunner() {
    studio.cancelPlacement()
    runner = true
  }

  @ViewBuilder private func blockActions(_ frame: Playback, _ block: Playback.Block) -> some View {
    Button("Edit Content…") { editing = block }
    if let item = studio.state?.components.first(where: { $0.id == block.type }), !item.compositions.isEmpty {
      Menu("Replace Content from Composition") {
        ForEach(item.compositions.indices, id: \.self) { index in
          Button(item.compositions[index]) {
            studio.send(["op": "editPage", "revision": frame.digest, "selected": frame.screen,
              "ownerVersion": studio.revision ?? "",
              "page": ["kind": "applyComposition", "block": block.id,
                "sample": index, "name": item.compositions[index]] as [String: Any]])
          }
        }
      }
    }
    Button("Duplicate") { duplicate(frame, block.id) }
    if frame.pages.count > 1 {
      Menu("Move to Page") {
        ForEach(frame.pages.filter { $0.id != frame.screen }) { page in
          Button(page.title) {
            studio.send(["op": "editPage", "revision": frame.digest, "selected": frame.screen,
              "page": ["kind": "moveToPage", "block": block.id, "destination": page.id]])
          }
        }
      }
      Menu("Copy to Page") {
        ForEach(frame.pages.filter { $0.id != frame.screen }) { page in
          Button(page.title) { duplicate(frame, block.id, destination: page.id) }
        }
      }
    }
    Divider()
    moveButton(frame, block, -1)
    moveButton(frame, block, 1)
    Divider()
    Button("Remove from Page") {
      studio.send(["op": "editPage", "revision": frame.digest, "selected": frame.screen,
        "page": ["kind": "remove", "block": block.id]])
    }
  }

  private func duplicate(_ frame: Playback, _ block: String, destination: String? = nil) {
    var edit = ["kind": "duplicate", "block": block]
    edit["destination"] = destination
    studio.send(["op": "editPage", "revision": frame.digest, "selected": frame.screen, "page": edit])
  }

  private func moveButton(_ frame: Playback, _ block: Playback.Block, _ offset: Int) -> some View {
    let up = offset < 0
    return Button {
      studio.send(["op": "pageMove", "selected": frame.screen, "name": block.id,
                   "index": offset, "revision": frame.digest])
    } label: {
      Label(up ? "Move Up" : "Move Down", systemImage: up ? "chevron.up" : "chevron.down")
    }.buttonStyle(.borderless).accessibilityLabel("Move " + block.id + (up ? " up" : " down"))
      .disabled((up ? frame.blocks.first?.id : frame.blocks.last?.id) == block.id)
  }

  private func openLink() {
    guard !link.isEmpty, !studio.busy, studio.playback != nil else { return }
    studio.send(["op": "playLink", "name": link])
  }
}

private struct PlacementInputs: View {
  @ObservedObject var studio: Studio
  let frame: Playback
  let item: LibraryItem
  let sample: Int
  let close: () -> Void
  @ViewState private var overrides: [String: Value] = [:]
  @ViewState private var destinations: [String: String] = [:]

  var body: some View {
    let sampleKey = item.id + "/" + String(sample)
    VStack(alignment: .leading, spacing: 12) {
      Text(item.name).font(.headline)
      if item.compositions.indices.contains(sample) {
        Text(item.compositions[sample]).font(.subheadline).foregroundStyle(.secondary)
      }
      if let inputs = item.inputs, !inputs.isEmpty {
        ScrollView {
          PageInputs(inputs: inputs, inherited: studio.sampleKey == sampleKey ? studio.sampleProps : [:], values: $overrides)
        }.frame(maxHeight: 240)
      }
      ForEach(studio.state?.actions?[item.id] ?? item.requiredEvents ?? [], id: \.self) { event in
        Picker(event + " opens", selection: Binding(get: { destinations[event] ?? "" }, set: {
          destinations[event] = $0.isEmpty ? nil : $0
        })) {
          Text(item.requiredEvents?.contains(event) == true ? "Choose page" : "Unassigned").tag("")
          ForEach(frame.pages) { page in Text(page.title).tag(page.id) }
        }
      }

      HStack {
        Spacer()
        Button("Cancel", action: close).keyboardShortcut(.cancelAction)
        Button("Place on Page") {
          studio.previewPlacement(["kind": "insert", "type": item.id, "sample": sample,
            "destinations": destinations, "content": jsonContent(overrides)], frame: frame)
          close()
        }.keyboardShortcut(.defaultAction)
          .disabled(studio.busy || !item.compositions.indices.contains(sample) ||
            (item.requiredEvents ?? []).contains { destinations[$0] == nil })
      }
    }.padding(18).frame(width: 380)
      .onAppear { studio.send(["op": "pageSample", "selected": item.id, "index": sample]) }
  }
}

private func jsonContent(_ values: [String: Value]) -> [String: Any] {
  guard let bytes = try? JSONEncoder().encode(values),
    let object = try? JSONSerialization.jsonObject(with: bytes) as? [String: Any] else { return [:] }
  return object
}

private struct PageInputs: View {
  let inputs: [Parameter]
  let inherited: [String: Value]
  @Binding var values: [String: Value]
  var body: some View {
    VStack(alignment: .leading) {
      ForEach(inputs) { p in
        HStack {
          Text(p.name).font(.caption).frame(width: 90, alignment: .leading)
          if p.type == "boolean" || p.values != nil {
            Picker(p.name, selection: Binding(get: { values[p.name]?.text ?? "" }, set: { raw in
              values[p.name] = raw.isEmpty ? nil : p.type == "boolean" ? .bool(raw == "true") : .string(raw)
            })) {
              Text(inherited[p.name]?.text ?? p.default?.text ?? "Inherited").tag("")
              ForEach(p.values ?? ["true", "false"], id: \.self) { Text($0).tag($0) }
            }.labelsHidden()
          } else if p.type == "number" {
            TextField(inherited[p.name]?.text ?? p.default?.text ?? "Inherited", value: Binding<Double?>(get: { values[p.name]?.number.map { Double($0) } },
              set: { values[p.name] = $0.map(Value.number) }), format: .number)
          } else if p.type == "array" {
            JSONArrayInspector(parameter: p, value: values[p.name] ?? inherited[p.name] ?? p.default, revision: "") { rows, _ in
              values[p.name] = .array(rows)
            }
          } else {
            TextField(inherited[p.name]?.text ?? p.default?.text ?? "Inherited", text: Binding(get: { values[p.name]?.text ?? "" },
              set: { values[p.name] = .string($0) }))
          }
          if values[p.name] != nil {
            Button { values.removeValue(forKey: p.name) } label: { Image(systemName: "arrow.uturn.backward") }
              .buttonStyle(.borderless).help("Use inherited value")
          }
        }
      }
    }
  }
}

private struct PageContentEditor: View {
  @ObservedObject var studio: Studio
  let frame: Playback
  let block: Playback.Block
  let close: () -> Void
  @ViewState private var values: [String: Value] = [:]
  @ViewState private var digest = ""
  @ViewState private var saving = false
  @ViewState private var error: String?

  var body: some View {
    let bindings = block.bindings ?? [:]
    let overrides = values.keys.filter { bindings[$0] == nil }
    VStack(alignment: .leading, spacing: 14) {
      Text(block.id).font(.headline)
      if let fixture = block.fixture {
        HStack {
          Label(fixture, systemImage: "link").help("Linked fixture")
          Spacer()
          Button("Reset overrides (\(overrides.count))") {
            for key in overrides { values.removeValue(forKey: key) }
          }.disabled(overrides.isEmpty)
        }.font(.caption)
      }
      ScrollView {
        VStack(alignment: .leading, spacing: 8) {
          PageInputs(inputs: (studio.state?.components.first { $0.id == block.type }?.inputs ?? [])
            .filter { bindings[$0.name] == nil }, inherited: block.values ?? [:], values: $values)
          ForEach(bindings.keys.sorted(), id: \.self) { key in
            LabeledContent(key, value: "Bound to " + (bindings[key] ?? "")).font(.caption)
          }
        }
      }
      if let error { Text(error).font(.caption).foregroundStyle(.red).textSelection(.enabled) }
      HStack {
        Spacer()
        Button("Cancel", action: close).keyboardShortcut(.cancelAction)
        Button("Apply") {
          error = nil
          studio.playError = nil
          saving = true
          studio.send(["op": "editPage", "selected": frame.screen, "revision": digest,
            "page": ["kind": "content", "block": block.id, "content": jsonContent(values)]])
          if !studio.busy { saving = false; error = studio.message }
        }.keyboardShortcut(.defaultAction).disabled(studio.busy || values == (block.content ?? [:]))
      }
    }.padding(18).frame(width: 400, height: 350).disabled(saving)
      .onAppear { values = block.content ?? [:]; digest = frame.digest }
      .onChange(of: studio.busy) { _, busy in
        if saving && !busy {
          saving = false
          error = studio.playError ?? studio.message
          if error == nil { close() }
        }
      }
  }
}

private struct FlowConnections: View {
  @ObservedObject var studio: Studio
  let frame: Playback
  @ViewState private var editingState = false
  @ViewState private var originalStateName: String?
  @ViewState private var stateName = ""
  @ViewState private var initialValue = false

  private func edit(_ page: [String: Any]) {
    studio.send(["op": "editPage", "selected": frame.screen, "revision": frame.digest, "page": page])
  }

  private var stateControls: some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack {
        Text(studio.mode == .pages ? "Initial state" : "Run state").font(.subheadline.bold())
        Spacer()
        if studio.mode == .pages {
          Button {
            originalStateName = nil
            stateName = ""
            initialValue = false
            editingState = true
          } label: { Image(systemName: "plus") }.accessibilityLabel("Add boolean state")
        }
      }
      ForEach(frame.state.keys.sorted(), id: \.self) { key in
        if studio.mode == .pages {
          HStack {
            Toggle(key, isOn: Binding(get: { frame.state[key] == true }, set: {
              edit(["kind": "setState", "key": key, "value": $0])
            }))
            Spacer()
            Menu {
              Button("Rename State…") {
                originalStateName = key
                stateName = key
                editingState = true
              }
              Button("Remove State") { edit(["kind": "removeState", "key": key]) }
            } label: { Image(systemName: "ellipsis") }.menuStyle(.borderlessButton).fixedSize()
          }
        } else { LabeledContent(key, value: frame.state[key] == true ? "true" : "false") }
      }.font(.caption.monospaced())
    }.disabled(studio.busy)
    .popover(isPresented: $editingState) {
      VStack(alignment: .leading, spacing: 10) {
        Text(originalStateName == nil ? "New Boolean State" : "Rename State").font(.headline)
        TextField("Name", text: $stateName)
        if originalStateName == nil { Toggle("Initially on", isOn: $initialValue) }
        HStack {
          Spacer()
          Button("Cancel") { editingState = false }.keyboardShortcut(.cancelAction)
          Button(originalStateName == nil ? "Add" : "Rename") {
            if let originalStateName {
              edit(["kind": "renameState", "key": originalStateName, "name": stateName])
            } else {
              edit(["kind": "createState", "key": stateName, "value": initialValue])
            }
            editingState = false
          }.keyboardShortcut(.defaultAction)
            .disabled(stateName.range(of: "^[A-Za-z][A-Za-z0-9_.-]*$", options: .regularExpression) == nil ||
              frame.state[stateName] != nil)
        }
      }.padding(14).frame(width: 240)
    }
  }

  private func statePicker(_ label: String, block: Playback.Block, prop: String? = nil) -> some View {
    let key = prop.map { block.bindings?[$0] ?? "" } ?? block.visibleWhen ?? ""
    return Picker(label, selection: Binding(get: { key }, set: { selected in
      var change: [String: Any] = ["kind": prop == nil ? "visibility" : "bind", "block": block.id,
        "key": selected.isEmpty ? NSNull() as Any : selected as Any]
      change["prop"] = prop
      edit(change)
    })) {
      Text(prop == nil ? "Always" : "Component value").tag("")
      ForEach(frame.state.keys.sorted(), id: \.self) { Text($0).tag($0) }
    }.disabled(studio.busy)
  }
  private func wire(_ block: String, _ event: String, _ action: [String: String]?) {
    let change: [String: Any] = ["event": event, "action": action.map { $0 as Any } ?? NSNull()]
    studio.send(["op": "pageWire", "selected": frame.screen, "revision": frame.digest,
                 "name": block, "wire": change])
  }
  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 14) {
        if studio.mode == .pages || !frame.state.isEmpty { stateControls }
        ForEach(frame.blocks) { block in
          let ports = block.ports ?? []
          if !ports.isEmpty || (studio.mode == .pages && !frame.state.isEmpty) {
            VStack(alignment: .leading, spacing: 8) {
              Label(block.id, systemImage: "square.stack.3d.up").font(.subheadline.bold())
              if studio.mode == .pages, !frame.state.isEmpty {
                statePicker("Visible when", block: block)
                ForEach((studio.state?.components.first { $0.id == block.type }?.inputs ?? [])
                  .filter { $0.type == "boolean" }) { input in
                  statePicker(input.name, block: block, prop: input.name)
                }
              }
              ForEach(ports, id: \.name) { port in
                let edge = frame.connections.first { $0.screen == frame.screen && $0.block == block.id && $0.event == port.name }
                HStack(spacing: 4) {
                  Text(port.name).font(.caption.monospaced())
                  Rectangle().fill(edge == nil ? Color.secondary.opacity(0.3) : Color.accentColor).frame(minWidth: 10, maxWidth: 30, maxHeight: 1)
                  Image(systemName: "circle.fill").font(.system(size: 6)).foregroundStyle(.secondary)
                  if studio.mode == .pages {
                    Menu {
                      Menu("Navigate to screen") {
                        ForEach(frame.pages) { page in
                          Button(page.title) { wire(block.id, port.name, ["kind": "navigate", "screen": page.id]) }
                        }
                      }
                      Menu("Open deep link") {
                        ForEach(frame.pages) { page in
                          if let url = page.url { Button(url) { wire(block.id, port.name, ["kind": "deepLink", "url": url]) } }
                        }
                      }
                      Menu("Toggle state") {
                        ForEach(frame.state.keys.sorted(), id: \.self) { key in
                          Button(key) { wire(block.id, port.name, ["kind": "toggle", "key": key]) }
                        }
                      }
                      if !port.required, edge != nil { Button("Disconnect") { wire(block.id, port.name, nil) } }
                    } label: { destination(edge) }.disabled(studio.busy)
                      .accessibilityLabel("Connect " + block.id + " " + port.name)
                  } else { destination(edge) }
                }
              }
            }.padding(10).frame(maxWidth: .infinity, alignment: .leading)
              .background(.background, in: RoundedRectangle(cornerRadius: 8))
          }
        }
      }.padding(12)
    }.frame(width: 270).background(.bar)
  }
  private func destination(_ edge: Playback.Connection?) -> some View {
    Label(edge?.target ?? "Connect…", systemImage: edge?.kind == "toggle" ? "switch.2" : edge?.kind == "deepLink" ? "link" : "arrow.turn.down.right")
      .font(.caption).lineLimit(2).help(edge.map { $0.kind + " " + $0.target } ?? "Unconnected callback")
  }
}
