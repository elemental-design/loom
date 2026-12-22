import AppKit
import SwiftUI

typealias ViewState<T> = State<T>
private let violet = Color(red: 0.40, green: 0.29, blue: 0.76)
private let panel = Color(nsColor: .windowBackgroundColor)
private struct SectionTitle: View {
  let title: String
  var body: some View {
    Text(title.uppercased()).font(.system(size: 10, weight: .bold)).tracking(1.2).foregroundStyle(
      .secondary)
  }
}
struct CommitField: View {
  let value: String, placeholder: String, commit: (String) -> Void
  @ViewState private var draft = ""
  @FocusState private var focused: Bool
  var body: some View {
    TextField(placeholder, text: $draft).textFieldStyle(.roundedBorder).focused($focused)
      .onAppear { draft = value }.onChange(of: value) { _, new in draft = new }
      .onSubmit {
        focused = false
      }
      .onChange(of: focused) { _, editing in if !editing && draft != value { commit(draft) } }
  }
}
struct StudioView: View {
  @ObservedObject var studio: Studio
  @ViewState private var expanded = Set(["0", "0.0", "0.1", "0.2"])
  @ViewState private var insertOnPage = false
  @ViewState private var layerSearch = ""
  @ViewState private var libraryTab = "Layers"
  @ViewState private var assetSearch = ""
  @ViewState private var surface = "Canvas"
  @ViewState private var inspector = "Design"
  @ViewState private var sourceTab = "Component"
  @ViewState private var name = ""
  @ViewState private var diagnostics = false
  @ViewState private var designReview = false
  @ViewState private var callback = false
  @ViewState private var callbackName = "onPress"
  private func startPageInsertion() {
    insertOnPage = true
    studio.mode = .pages
  }

  var body: some View {
    VStack(spacing: 0) {
      HStack(spacing: 12) {
        Image(systemName: "square.3.layers.3d").font(.title3.weight(.semibold)).foregroundStyle(
          violet)
        Text("Loom Studio").font(.headline)
        Divider().frame(height: 18)
        Menu(studio.state?.project ?? studio.emptyProject?.project ?? "Project") {
          Button("Open project…", action: studio.chooseProject)
          Button("New project…", action: studio.newProject)
          if studio.folder != nil && studio.revision != nil {
            Button("Branches and live session…") {
              studio.collaborationError = nil
              studio.collaborationPanel = true
              studio.send(["op": "branches"])
            }
          }
          Button("Join live session…") {
            studio.collaborationError = nil
            studio.joining = true
          }
          if !studio.remote, studio.tokens?.experiments?.designReview == true {
            Button("Design review…") { designReview = true }
          }
          if let url = studio.folder { Button("Show in Finder") { NSWorkspace.shared.open(url) } }
        }.menuStyle(.borderlessButton).fixedSize()
        Spacer()
        if [StudioMode.canvas, .pages, .play, .tokens].contains(studio.mode), let themes = studio.tokens?.themes, !themes.isEmpty {
          Picker("Preview theme", selection: Binding(get: {
            themes[studio.previewColorTheme] == nil ? "" : studio.previewColorTheme
          }, set: { studio.previewColorTheme = $0 })) {
            Text("Base").tag("")
            ForEach(themes.keys.sorted(), id: \.self) { Text($0).tag($0) }
          }.pickerStyle(.menu).fixedSize().help("Preview this palette throughout Studio")
        }
        if !studio.remote, [StudioMode.canvas, .pages, .play].contains(studio.mode),
          let library = studio.tokens?.library, !library.axes.isEmpty {
          Menu {
            ForEach(library.axes, id: \.name) { axis in
              Picker(axis.name.capitalized, selection: Binding(
                get: { library.context[axis.name] ?? "" },
                set: { choice in
                  var context = library.context
                  context[axis.name] = choice
                  studio.send(["op": "libraryContext", "context": context])
                }
              )) {
                ForEach(axis.options, id: \.self) { Text($0).tag($0) }
              }
            }
            Divider()
            Button("Reset to project defaults") {
              studio.send(["op": "libraryContext", "context": [String: String]()])
            }
          } label: {
            Label(library.axes.compactMap { library.context[$0.name] }.joined(separator: " · "),
              systemImage: "swatchpalette")
              .lineLimit(1).truncationMode(.middle).frame(maxWidth: 240)
          }.disabled(studio.busy).help("Preview the token library across Studio")
        }
        if studio.mode == .prototype {
          PrototypeHistory(document: studio.prototype)
        } else if studio.mode != .play && studio.revision != nil {
          Button {
            studio.send(["op": "undo"])
          } label: {
            Image(systemName: "arrow.uturn.backward")
          }.disabled(!studio.canUndo || studio.busy).help("Undo source edit")
          Button {
            studio.send(["op": "redo"])
          } label: {
            Image(systemName: "arrow.uturn.forward")
          }.disabled(!studio.canRedo || studio.busy).help("Redo source edit")
        }
        if studio.folder != nil || studio.remote {
          if studio.remote || !studio.invite.isEmpty {
            Label("Live", systemImage: "person.2").font(.caption)
          }
        }
      }.buttonStyle(.borderless).padding(.horizontal, 16).frame(height: 46)
      Divider()
      if studio.mode == .prototype, studio.folder != nil || studio.remote {
        PrototypeEditor(document: studio.prototype, studio: studio, folder: studio.folder).id(
          studio.folder)
      } else if studio.mode == .play || studio.mode == .pages {
        FlowWorkspace(studio: studio, insertOnPage: $insertOnPage).id(studio.mode)
      } else if studio.mode == .tokens, let tokens = studio.tokens {
        if let library = tokens.library, !studio.remote {
          TokenLibraryView(studio: studio, library: library).id(studio.folder)
        } else {
          TokenManager(studio: studio, catalog: tokens).id(studio.folder)
        }
      } else if let s = studio.state {
        HStack(spacing: 0) {
          library(s).frame(width: 204)
          Divider()
          VStack(spacing: 0) {
            HStack(spacing: 8) {
              Image(systemName: "square.on.square").foregroundStyle(violet)
              Text(s.item.name).fontWeight(.semibold)
              Text("/").foregroundStyle(.tertiary)
              Picker(
                "Composition",
                selection: Binding(get: { s.index }, set: { studio.select(s.selected, $0) })
              ) {
                ForEach(s.item.compositions.indices, id: \.self) {
                  Text(s.item.compositions[$0]).tag($0)
                }
              }.labelsHidden().pickerStyle(.menu).fixedSize().disabled(studio.busy)
              Button {
                studio.beginCreation(.variation)
              } label: {
                Image(systemName: "plus")
              }
              .buttonStyle(.borderless).accessibilityLabel("New variation from current").help(
                "New variation from current")
              Spacer()
              if studio.mode == .canvas {
                Picker("View", selection: $surface) {
                  Text("Canvas").tag("Canvas")
                  Text("Nodes").tag("Nodes")
                  Text("Compare").tag("Compare")
                }.labelsHidden().fixedSize()
              }
              if s.item.screen == true {
                Picker("Device", selection: $studio.device) {
                  ForEach(PreviewDevice.allCases, id: \.self) { Text($0.label).tag($0) }
                }.labelsHidden().fixedSize()
              }
            }.padding(.horizontal, 15).frame(height: 40)
            Divider()
            if studio.mode == .code {
              source(s)
            } else if surface == "Nodes" {
              ComponentNodes(studio: studio)
                .id([s.root, s.selected, String(s.index), s.revision])
            } else if surface == "Compare" {
              ComponentComparison(studio: studio, snapshot: s) { selection in
                studio.select(selection.component, selection.index)
                surface = "Canvas"
              }.id(s.root)
            } else {
              CanvasHost(studio: studio).clipped()
                .overlay(alignment: .topLeading) {
                  VStack(alignment: .leading, spacing: 6) {
                    HStack(spacing: 3) {
                      ForEach(CanvasTool.allCases, id: \.self) { tool in
                        Button {
                          studio.tool = tool
                        } label: {
                          Image(systemName: tool.icon).font(.system(size: 15, weight: .medium))
                            .frame(
                              width: 33, height: 30
                            )
                            .foregroundStyle(studio.tool == tool ? Color.white : Color.primary)
                            .background(
                              studio.tool == tool ? violet : .clear,
                              in: RoundedRectangle(cornerRadius: 5))
                        }.buttonStyle(.plain).accessibilityLabel(tool.rawValue)
                          .help(tool.rawValue + " (" + String(tool.shortcut).uppercased() + ")")
                      }
                      if !studio.remote {
                        Divider().frame(height: 17)
                        Button(action: startPageInsertion) {
                          Image(systemName: "plus.square.on.square").frame(width: 33, height: 30)
                        }.buttonStyle(.plain).disabled(studio.busy)
                          .help("Insert component on page (/)").accessibilityLabel("Insert component on page")
                      }
                    }.padding(4).background(.regularMaterial, in: RoundedRectangle(cornerRadius: 9))
                      .shadow(color: .black.opacity(0.12), radius: 3, y: 1)
                    if studio.tool != .select {
                      Text(
                        studio.tool == .text
                          ? "Click a frame to insert text" : "Drag to size · click for default size"
                      )
                      .font(.caption).foregroundStyle(.secondary)
                    }
                  }.padding(12)
                }.overlay(alignment: .bottom) {
                  HStack(spacing: 12) {
                    Button {
                      studio.zoom = max(0.04, studio.zoom / 1.25)
                    } label: {
                      Image(systemName: "minus")
                    }
                    Button("\(Int((studio.zoom*100).rounded()))%") { studio.zoom = 1 }
                      .monospacedDigit()
                    Button {
                      studio.zoom = min(8, studio.zoom * 1.25)
                    } label: {
                      Image(systemName: "plus")
                    }
                    Divider().frame(height: 14)
                    Button {
                      studio.fitRequest += 1
                    } label: {
                      Image(systemName: "scope")
                    }.help("Center composition")
                  }.font(.system(size: 12, weight: .medium)).buttonStyle(.plain).padding(
                    .horizontal, 14
                  ).padding(.vertical, 8).background(.regularMaterial, in: Capsule()).shadow(
                    color: .black.opacity(0.12), radius: 4, y: 1
                  ).padding(14)
                }
            }
          }.frame(minWidth: 330, maxWidth: .infinity, maxHeight: .infinity)
          if surface != "Compare" || studio.mode != .canvas || studio.remote {
          Divider()
          VStack(alignment: .leading, spacing: 0) {
            Picker("Inspector", selection: $inspector) {
              Text("Design").tag("Design")
              Text("Composition").tag("Composition")
            }.labelsHidden().pickerStyle(.segmented).padding(10)
            Divider()
            ScrollView {
              VStack(alignment: .leading, spacing: 14) {
                if inspector == "Composition" {
                  arguments(s)
                } else if let layer = studio.selectedLayer {
                  design(layer, s).id(layer.key)
                }
              }.padding(14).frame(maxWidth: .infinity, alignment: .leading)
            }
          }.frame(width: 256).background(panel).disabled(studio.busy)
          }
        }
        Divider()
        HStack(spacing: 8) {
          Circle().fill(studio.busy ? Color.orange : s.errors.isEmpty ? Color.green : Color.orange)
            .frame(width: 7, height: 7)
          Text(
            studio.busy
              ? "Updating…"
              : s.targetsPending == true
                ? "Source saved · Generating…"
                : s.generationFailed == true ? "Generation needs attention" : "Saved")
          Spacer()
          if !s.errors.isEmpty {
            Button("Diagnostics (\(s.errors.count))") { diagnostics = true }
          } else {
            Text("\(s.outputs.count) targets").foregroundStyle(.secondary)
          }
          Divider().frame(height: 12)
          Text(s.path).font(.system(size: 10, design: .monospaced)).lineLimit(1).truncationMode(
            .middle)
        }.font(.caption).padding(.horizontal, 12).frame(height: 26)
      } else {
        VStack(spacing: 18) {
          if studio.busy {
            ProgressView()
            Text("Opening Loom project…")
          } else if studio.emptyProject != nil {
            Text("Create your first component").font(.title2)
            Button("New Component…", action: studio.newComponent)
              .buttonStyle(.borderedProminent)
            if studio.canRedo { Button("Redo component creation") { studio.send(["op": "redo"]) } }
          } else {
            Image(systemName: "square.3.layers.3d").font(.largeTitle)
            Button("Open Loom Project…", action: studio.chooseProject)
            Button("New Project…", action: studio.newProject)
          }
        }.frame(maxWidth: .infinity, maxHeight: .infinity)
      }
      if studio.folder != nil || studio.remote {
        Divider()
        HStack(spacing: 6) {
          ForEach(StudioMode.allCases, id: \.self) { mode in
            Button {
              studio.mode = mode
            } label: {
              Label(mode.rawValue, systemImage: mode.symbol).font(.system(size: 12, weight: .medium))
                .padding(.horizontal, 16).padding(.vertical, 6)
                .foregroundStyle(studio.mode == mode ? (mode == .tokens ? TokenInk.active : Color.accentColor) : Color.secondary)
                .background(studio.mode == mode ? (mode == .tokens ? TokenInk.highlight : Color.accentColor.opacity(0.12)) : .clear,
                            in: RoundedRectangle(cornerRadius: 5))
            }.buttonStyle(.plain).accessibilityAddTraits(studio.mode == mode ? .isSelected : [])
              .disabled((mode == .play || mode == .pages) && (studio.remote || studio.state == nil))
          }
        }.frame(maxWidth: .infinity).padding(.vertical, 4)
      }
      if let message = studio.message {
        HStack {
          Image(systemName: "exclamationmark.circle")
          Text(message).textSelection(.enabled)
          Spacer()
          Button("Dismiss") { studio.message = nil }
        }.padding(10).background(Color.orange.opacity(0.15))
      }
    }.background(PageKeyHandler { event in
      guard studio.mode == .canvas, !studio.remote, studio.state != nil, !studio.busy,
        event.characters == "/", event.modifierFlags.intersection([.command, .option, .control]).isEmpty,
        (event.window?.firstResponder as? NSTextView)?.isEditable != true else { return false }
      startPageInsertion()
      return true
    }).onReceive(
      NotificationCenter.default.publisher(for: NSControl.textDidBeginEditingNotification)
    ) { _ in
      studio.editingText = true
    }.onReceive(NotificationCenter.default.publisher(for: NSControl.textDidEndEditingNotification))
    { _ in
      studio.editingText = false
    }.onChange(of: studio.mode) { old, new in
      if studio.remote && (old == .code || new == .code) && studio.revision != nil {
        studio.send(["op": "watchOutputs", "name": new == .code ? "on" : "off"])
      }
    }.sheet(isPresented: $designReview) {
      DesignReviewSheet(studio: studio, showing: $designReview)
    }.sheet(isPresented: $studio.collaborationPanel) {
      BranchPanel(studio: studio)
    }.sheet(isPresented: $studio.joining) {
      JoinPanel(studio: studio)
    }.tint(studio.mode == .tokens ? TokenInk.active : violet).sheet(isPresented: $studio.creating) {
      VStack(alignment: .leading, spacing: 16) {
        Text("New " + studio.creationKind.rawValue).font(.title3.bold())
        TextField(studio.creationKind == .variation ? "Variation name" : "Name", text: $name)
          .textFieldStyle(.roundedBorder)
        let valid =
          studio.creationKind == .variation
          ? !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
          : name.range(of: "^[A-Z][A-Za-z0-9]*$", options: .regularExpression) != nil
        let duplicate =
          studio.creationKind == .variation
          ? studio.state?.item.compositions.contains(name) == true
          : studio.state?.components.contains { $0.name.lowercased() == name.lowercased() } == true
        if let error = studio.createError {
          Text(error).foregroundStyle(.red)
        } else if duplicate {
          Text("This name is already in use.")
        } else if !valid {
          Text(
            studio.creationKind == .variation
              ? "Name this set of sample inputs." : "Use a name such as StationCard."
          ).foregroundStyle(.secondary)
        }
        HStack {
          Spacer()
          Button("Cancel") { studio.creating = false }.disabled(studio.busy)
          Button("Create") { studio.create(name) }
            .keyboardShortcut(.defaultAction).disabled(!valid || duplicate || studio.busy)
        }
      }.padding(22).frame(width: 320).onAppear { name = "" }.onChange(of: name) { _, _ in
        studio.createError = nil
      }
    }.sheet(isPresented: $callback) {
      VStack(alignment: .leading, spacing: 16) {
        Text("Connect button action").font(.headline)
        TextField("Callback name", text: $callbackName)
        HStack {
          Spacer()
          Button("Cancel") { callback = false }
          Button("Connect") {
            if let n = studio.selectedLayer {
              studio.edit(["op": "action", "node": n.node, "key": callbackName], owner: n.owner)
            }
            callback = false
          }.keyboardShortcut(.defaultAction)
        }
      }.padding(20).frame(width: 300)
    }.sheet(isPresented: $diagnostics) {
      VStack(alignment: .leading, spacing: 16) {
        Text("Compiler diagnostics").font(.headline)
        ScrollView {
          Text(studio.state?.errors.joined(separator: "\n\n") ?? "").textSelection(.enabled).font(
            .system(.body, design: .monospaced))
        }
        HStack {
          Button("Regenerate") {
            studio.send(["op": "reload"])
            diagnostics = false
          }
          Spacer()
          Button("Done") { diagnostics = false }
        }
      }.padding(20).frame(width: 560, height: 300)
    }
  }
  private func library(_ s: Snapshot) -> some View {
    VStack(alignment: .leading, spacing: 0) {
      Picker("Project browser", selection: $libraryTab) {
        Text("Layers").tag("Layers")
        Text("Assets").tag("Assets")
      }.pickerStyle(.segmented).labelsHidden().padding(8)
      if libraryTab == "Assets" {
        HStack {
          SectionTitle(title: "Components")
          Spacer()
          Menu("New…") {
            Button("Component…", action: studio.newComponent)
            Button("Screen…") { studio.beginCreation(.screen) }
          }.menuStyle(.borderlessButton).fixedSize().disabled(studio.busy)
        }.padding(14)
        TextField("Find a component or screen", text: $assetSearch).textFieldStyle(.roundedBorder).padding(.horizontal, 8)
        let matches = s.components.filter { assetSearch.isEmpty || $0.name.localizedCaseInsensitiveContains(assetSearch) }
        if matches.isEmpty { Text("No matching assets").font(.caption).foregroundStyle(.secondary).padding(8) }
        ScrollView {
          LazyVStack(alignment: .leading, spacing: 2) {
            ForEach(matches) { item in
              Button {
                studio.select(item.id, 0)
                expanded = ["0", "0.0", "0.1", "0.2"]
              } label: {
                HStack {
                  Image(systemName: item.screen == true ? "macwindow" : "square.on.square")
                    .foregroundStyle(violet)
                  Text(item.name)
                  Spacer()
                  Text("\(item.compositions.count)").font(.caption).foregroundStyle(.secondary)
                }.padding(7).background(
                  item.id == s.selected ? violet.opacity(0.11) : .clear,
                  in: RoundedRectangle(cornerRadius: 5))
              }.buttonStyle(.plain)
            }
          }.padding(.horizontal, 7)
        }
      } else {
        TextField("Find a layer", text: $layerSearch).textFieldStyle(.roundedBorder).padding(8)
        ScrollViewReader { proxy in
          ScrollView {
            LazyVStack(spacing: 1) {
              ForEach(rows(s), id: \.path) { row in
                HStack(spacing: 5) {
                  if !row.layer.children.isEmpty {
                    Button {
                      if expanded.contains(row.path) {
                        expanded.remove(row.path)
                      } else {
                        expanded.insert(row.path)
                      }
                    } label: {
                      Image(
                        systemName: expanded.contains(row.path) ? "chevron.down" : "chevron.right"
                      ).font(.system(size: 8, weight: .bold)).frame(width: 10)
                    }.buttonStyle(.plain)
                  } else {
                    Color.clear.frame(width: 10)
                  }
                  Image(
                    systemName: row.layer.instanceOwner == nil ? row.layer.icon : "square.on.square"
                  ).font(.system(size: 11)).foregroundStyle(
                    .secondary
                  ).frame(width: 12)
                  Text(
                    row.layer.instanceOwner == nil
                      ? row.layer.title
                      : s.components.first(where: { $0.id == row.layer.owner })?.name
                        ?? row.layer.title
                  ).font(.system(size: 12)).lineLimit(1)
                  Spacer(minLength: 0)
                }.padding(.leading, CGFloat(row.depth) * 10 + 6).padding(.trailing, 4).frame(
                  height: 26
                )
                .background(
                  row.path == studio.selectedPath ? violet.opacity(0.13) : .clear,
                  in: RoundedRectangle(cornerRadius: 4)
                )
                .contentShape(Rectangle()).onTapGesture { studio.selectedPath = row.path }.id(
                  row.path)
              }
            }.padding(.horizontal, 5)
          }
          .onChange(of: studio.selectedPath) { _, path in
            var bits = path.split(separator: ".").map(String.init)
            while !bits.isEmpty {
              bits.removeLast()
              expanded.insert(bits.joined(separator: "."))
            }
            proxy.scrollTo(path, anchor: .center)
          }
        }
      }
    }.frame(maxHeight: .infinity, alignment: .top).background(panel)
  }
  private struct Row { let layer: Layer, path: String, depth: Int }
  private func rows(_ s: Snapshot) -> [Row] {
    var out = [Row]()
    let names = Dictionary(uniqueKeysWithValues: s.components.map { ($0.id, $0.name) })
    func visit(_ l: Layer, _ path: String, _ depth: Int) {
      let i = out.count
      out.append(Row(layer: l, path: path, depth: depth))
      if expanded.contains(path) || !layerSearch.isEmpty {
        for (i, c) in l.children.enumerated() { visit(c, path + ".\(i)", depth + 1) }
      }
      if !layerSearch.isEmpty, out.count == i + 1,
        ![l.title, l.type, l.display ?? "", l.instanceOwner == nil ? "" : names[l.owner] ?? ""]
          .contains(where: { $0.localizedCaseInsensitiveContains(layerSearch) }) { out.removeLast() }
    }
    visit(s.scene, "0", 0)
    return out
  }
  @ViewBuilder private func design(_ n: Layer, _ s: Snapshot) -> some View {
    let stack = ["VStack", "HStack", "Pressable"].contains(n.type)
    HStack {
      Image(systemName: n.icon).foregroundStyle(.secondary).frame(width: 22)
      Text(n.display ?? n.type).font(.headline).lineLimit(1).help(n.display ?? n.type)
      Spacer(minLength: 4)
      if n.canInsert && surface != "Nodes" {
        NodeInsertMenu(studio: studio, node: n, path: studio.selectedPath)
          .labelStyle(.iconOnly).menuStyle(.borderlessButton).fixedSize().help("Insert child layer")
      }
    }
    if let owner = s.components.first(where: { $0.id == n.owner }), owner.id != s.selected {
      Button("Edit " + owner.name) { studio.select(owner.id, 0) }
    }
    if stack || n.type == "ZStack" || n.type == "Image" {
      inspectorSection("Dimensions")
      HStack(spacing: 8) {
        ForEach(["width", "height"], id: \.self) { key in
          VStack(alignment: .leading, spacing: 4) {
            Text(key.capitalized).font(.caption).foregroundStyle(.secondary)
            HStack(spacing: 2) {
              propertyControl(key, n, s)
              if !isBound(key, n, s) {
                Menu {
                  ForEach(["fill", "hugging"], id: \.self) { mode in
                    Button(mode == "fill" ? "Fill available space" : "Hug content") {
                      studio.setProperty(key, mode, layer: n, revision: s.revision)
                    }
                  }
                } label: { Image(systemName: "chevron.down") }
                  .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().accessibilityLabel(key.capitalized + " sizing mode")
              }
            }
          }.frame(maxWidth: .infinity, alignment: .leading)
        }
      }
    }
    if stack || n.type == "ZStack" {
      inspectorSection("Layout")
      if ["VStack", "HStack"].contains(n.type) && n.display != "Rectangle" {
        Picker("Direction", selection: Binding(get: { n.type }, set: { value in
          studio.edit(["op": "axis", "node": n.node, "value": value == "HStack" ? "horizontal" : "vertical"], owner: n.owner)
        })) {
          Text("→ Row").tag("HStack")
          Text("↓ Column").tag("VStack")
        }.labelsHidden().pickerStyle(.segmented)
      }
      if n.type == "Pressable" { propertyRow("direction", n, s) }
      if stack {
        ForEach(["justify", "align", "gap", "padding"], id: \.self) { propertyRow($0, n, s) }
      } else { propertyRow("alignment", n, s) }
    }
    if ["Text", "Image", "Icon", "Divider", "Spacer"].contains(n.type) {
      inspectorSection(n.type == "Text" ? "Text" : n.type == "Icon" ? "Icon" : n.type == "Image" ? "Image" : "Layout")
      let keys = ["Text": ["content", "typography", "align", "lines"], "Image": ["src", "resizeMode"],
        "Icon": ["name", "size"], "Divider": ["axis", "inset"], "Spacer": ["min"]]
      ForEach(keys[n.type] ?? [], id: \.self) { propertyRow($0, n, s) }
    }
    if stack || ["ZStack", "Image", "Text", "Icon", "Divider"].contains(n.type) {
      inspectorSection("Appearance")
      if stack || n.type == "ZStack" { propertyRow("background", n, s) }
      if stack || n.type == "ZStack" || n.type == "Image" { propertyRow("cornerRadius", n, s) }
      if ["Text", "Icon", "Divider"].contains(n.type) { propertyRow("color", n, s) }
    }
    if n.type == "Pressable" {
      inspectorSection("Interaction")
      propertyRow("label", n, s)
    }
    if n.type == "Pressable", let actions = s.actions?[n.owner], !actions.isEmpty {
      let bound =
        s.definitions[n.owner]?.find(n.node)?.props?["onPress"]?.object?["param"]?.text ?? ""
      Picker(
        "Action",
        selection: Binding(
          get: { bound },
          set: { key in studio.edit(["op": "action", "node": n.node, "key": key], owner: n.owner) })
      ) {
        if bound.isEmpty { Text("Choose callback").tag("") }
        ForEach(actions, id: \.self) { Text($0).tag($0) }
      }
    }
    if n.type == "Pressable" {
      Button("Connect callback…") {
        callbackName = "onPress"
        callback = true
      }
    }
    let structuralNode = n.instanceOwner != nil ? n.insertionAnchor : n.node
    if let structuralNode, structuralNode != "n0" {
      HStack {
        Button {
          studio.edit(["op": "earlier", "node": structuralNode], owner: n.instanceOwner ?? n.owner)
        } label: {
          Image(systemName: "arrow.up")
        }.help("Move earlier")
        Button {
          studio.edit(["op": "later", "node": structuralNode], owner: n.instanceOwner ?? n.owner)
        } label: {
          Image(systemName: "arrow.down")
        }.help("Move later")
        Spacer()
        Button {
          studio.edit(["op": "remove", "node": structuralNode], owner: n.instanceOwner ?? n.owner)
        } label: {
          Image(systemName: "trash")
        }.help("Remove layer")
      }
    }
  }
  private func inspectorSection(_ title: String) -> some View {
    VStack(alignment: .leading, spacing: 9) {
      Divider()
      Text(title).font(.subheadline.weight(.semibold))
    }
  }

  private func isBound(_ key: String, _ n: Layer, _ s: Snapshot) -> Bool {
    guard let expr = s.definitions[n.owner]?.find(n.node)?.props?[key]?.object else { return false }
    return expr["lit"] == nil
  }

  private func propertyRow(_ key: String, _ n: Layer, _ s: Snapshot) -> some View {
    let names = ["justify": "Main axis", "align": n.type == "Text" ? "Alignment" : "Cross axis",
      "background": "Fill", "cornerRadius": "Radius", "typography": "Style", "src": "Source", "resizeMode": "Fit"]
    return HStack(spacing: 6) {
      Text(names[key] ?? key.capitalized).font(.callout).foregroundStyle(.secondary)
        .frame(width: 70, alignment: .leading)
      propertyControl(key, n, s)
    }
  }

  @ViewBuilder private func propertyControl(_ key: String, _ n: Layer, _ s: Snapshot) -> some View {
    let tokenRole = TokenRolePicker.group(for: key)
    let useBrowser = tokenRole != nil && s.tokens != nil && !studio.remote
    let options = useBrowser ? [] : choices(key, n, s)
    if isBound(key, n, s) {
      Button { inspector = "Composition" } label: {
        Label(s.definitions[n.owner]?.find(n.node)?.props?[key]?.object?["param"]?.text ?? "Source expression",
          systemImage: "link").lineLimit(1)
      }.buttonStyle(.borderless)
    } else if useBrowser, let group = tokenRole, let catalog = s.tokens {
      TokenRolePicker(studio: studio, snapshot: s, catalog: catalog, group: group, key: key, layer: n)
    } else if !options.isEmpty || ["gap", "padding", "inset", "min", "cornerRadius", "typography"].contains(key) {
      let value = n.props[key]?.text
      let defaults = ["align": n.type == "Text" ? "Start" : "Stretch", "justify": "Start", "alignment": "Center",
        "resizeMode": "Cover", "direction": "Horizontal"]
      let title = value ?? (n.props[key] == nil ? defaults[key] ?? "Default" : "Custom")
      HStack(spacing: 5) {
        if ["background", "color"].contains(key), let value,
          let hex = (s.tokens?.themeColors?[studio.previewColorTheme] ?? s.colors)[value] {
          Circle().fill(Color(nsColor: NSColor(loomHex: hex))).frame(width: 11, height: 11)
            .overlay(Circle().stroke(.secondary.opacity(0.4), lineWidth: 1))
        }
        Menu {
          ForEach(options, id: \.self) { option in
            Button {
              if ["gap", "padding", "min", "inset"].contains(key), let scale = Int(option) {
                studio.setProperty(key, scale, layer: n, revision: s.revision)
              } else { studio.setProperty(key, option, layer: n, revision: s.revision) }
            } label: {
              if option == value { Label(option, systemImage: "checkmark") } else { Text(option) }
            }
          }
        } label: { Text(title).lineLimit(1) }
          .menuStyle(.borderlessButton).tint(.primary)
          .accessibilityLabel(key).accessibilityValue(title).disabled(options.isEmpty)
      }.padding(.horizontal, 7).frame(maxWidth: .infinity, alignment: .leading).frame(height: 24)
        .background(.primary.opacity(0.055), in: RoundedRectangle(cornerRadius: 5))
    } else {
      CommitField(
        value: n.props[key]?.text ?? "",
        placeholder: key == "width" || key == "height" ? "Auto" : "Value"
      ) { raw in
        if ["width", "height", "lines", "size"].contains(key) {
          if let val = Double(raw), val.isFinite, val >= 0,
            key != "lines" || (val >= 1 && val.rounded() == val)
          {
            studio.setProperty(key, val, layer: n, revision: s.revision)
          } else if ["width", "height"].contains(key),
            ["fill", "hugging"].contains(raw)
              || raw.range(of: "^([0-9]+)(\\.[0-9]+)?%$", options: .regularExpression) != nil
          {
            studio.setProperty(key, raw, layer: n, revision: s.revision)
          } else {
            studio.message = "Enter a valid \(key)."
          }
        } else {
          studio.setProperty(key, raw, layer: n, revision: s.revision)
        }
      }
        .accessibilityLabel(key.capitalized)
    }
  }
  private func choices(_ key: String, _ n: Layer, _ s: Snapshot) -> [String] {
    switch key {
    case "background", "color": return s.colors.keys.sorted() + ["transparent"]
    case "typography": return s.typography.keys.sorted()
    case "cornerRadius": return s.radius.keys.sorted()
    case "gap", "padding", "min", "inset":
      return s.spacing.keys.sorted { $0.localizedStandardCompare($1) == .orderedAscending }
    case "align":
      return n.type == "Text" ? ["start", "center", "end"] : ["start", "center", "end", "stretch"]
    case "alignment":
      return [
        "center", "topStart", "top", "topEnd", "start", "end", "bottomStart", "bottom", "bottomEnd",
      ]
    case "justify": return ["start", "center", "end", "spaceBetween"]
    case "resizeMode": return ["cover", "contain", "fill"]
    case "axis", "direction": return ["horizontal", "vertical"]
    default: return []
    }
  }
  @ViewBuilder private func arguments(_ s: Snapshot) -> some View {
    Text(s.item.compositions[s.index]).font(.headline)
    if s.params.isEmpty { Text("This component has no input props.").foregroundStyle(.secondary) }
    ForEach(s.params) { p in
      VStack(alignment: .leading, spacing: 4) {
        Text(p.name).font(.caption.weight(.medium)).foregroundStyle(.secondary)
        let value = s.props[p.name] ?? p.default
        let update: (Any) -> Void = { v in
          studio.edit(
            ["op": "argument", "index": s.index, "key": p.name, "value": v], owner: s.selected)
        }
        if p.type == "array" {
          JSONArrayInspector(parameter: p, value: value, revision: s.revision) { items, revision in
            do {
              let json = try JSONSerialization.jsonObject(with: JSONEncoder().encode(items))
              studio.edit(["op": "argument", "index": s.index, "key": p.name, "value": json],
                owner: s.selected, revision: revision)
            } catch { studio.message = error.localizedDescription }
          }
          .id([s.root, s.selected, String(s.index), p.name])
          .disabled(studio.busy)
        } else if let options = p.values {
          Picker(p.name, selection: Binding(get: { value?.text ?? "" }, set: { update($0) })) {
            if value == nil { Text("Unset").tag("") }
            ForEach(options, id: \.self) { Text($0).tag($0) }
          }.labelsHidden()
        } else if p.type == "boolean" {
          Toggle(p.name, isOn: Binding(get: { value == .bool(true) }, set: { update($0) }))
            .labelsHidden()
        } else if ["action", "child"].contains(p.type) {
          Text("Managed in source").font(.caption)
        } else {
          CommitField(value: value?.text ?? "", placeholder: p.type) { text in
            if p.type == "number" {
              if let n = Double(text), n.isFinite {
                update(n)
              } else {
                studio.message = "Enter a number for " + p.name
              }
            } else {
              update(text)
            }
          }
        }
      }
    }
  }
  private func source(_ s: Snapshot) -> some View {
    let path = (studio.remote ? nil : s.outputs[sourceTab]).map {
      URL(fileURLWithPath: s.root).appendingPathComponent($0)
    }
    let text =
      sourceTab == "Component"
      ? s.source
      : sourceTab == "Composition"
        ? (s.compositionSource.isEmpty
          ? "// Edit a composition input to create its source file." : s.compositionSource)
        : s.targetsPending == true
          ? "Generating…"
          : s.outputSources?[sourceTab] ?? path.flatMap {
            try? String(contentsOf: $0, encoding: .utf8)
          }
            ?? "Generation unavailable. See compiler diagnostics."
    return VStack(alignment: .leading, spacing: 0) {
      HStack {
        Picker("Source", selection: $sourceTab) {
          ForEach(
            ["Component", "Composition", "Figma", "React", "Strict DOM", "SwiftUI", "Compose"],
            id: \.self
          ) { Text($0).tag($0) }
        }.fixedSize()
        Spacer()
        if let path {
          Button("Show in Finder") { NSWorkspace.shared.activateFileViewerSelecting([path]) }
        }
      }.padding(10)
      Divider()
      ScrollView([.horizontal, .vertical]) {
        Text(text).font(.system(size: 12, design: .monospaced)).textSelection(.enabled).padding(14)
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
  }
}
