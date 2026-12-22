import SwiftUI

struct ComponentNodes: View {
  @ObservedObject var studio: Studio

  @ViewState private var dropTarget: String?

  private struct Location {
    var query = ""
    var page = 0
    var matches: [Int]?
  }
  @ViewState private var locations: [String: Location] = [:]
  private let pageSize = 8

  private func select(_ path: String) { studio.selectedPath = path }

  var body: some View {
    if let node = studio.selectedLayer {
      let path = studio.selectedPath
      let location = locations[path] ?? Location()
      let count = location.matches?.count ?? node.children.count
      let last = max(0, count - 1) / pageSize
      let current = min(location.page, last)
      let start = current * pageSize
      let range = start..<min(start + pageSize, count)
      let visible = location.matches.map { Array($0[range]) } ?? Array(range)
      VStack(alignment: .leading, spacing: 0) {
        HStack {
          if !node.children.isEmpty {
            TextField("Find in branch", text: Binding(get: { location.query }, set: { query in
              let filtered = query.isEmpty ? nil : node.matchingChildIndices(query, at: path)
              locations[path] = Location(query: query, page: 0, matches: filtered)
            }))
              .textFieldStyle(.roundedBorder).frame(maxWidth: 200)
            if count == 0 {
              Text("No matches").foregroundStyle(.secondary)
            } else if last > 0 {
              Button { locations[path, default: Location()].page = current - 1 } label: { Image(systemName: "chevron.left") }
                .disabled(current == 0).accessibilityLabel("Previous children")
              Text("\(current + 1) / \(last + 1)").monospacedDigit()
              Button { locations[path, default: Location()].page = current + 1 } label: { Image(systemName: "chevron.right") }
                .disabled(current == last).accessibilityLabel("Next children")
            }
          }
          Spacer()
          Button { studio.openGraphWindow() } label: {
            Image(systemName: "macwindow.on.rectangle")
          }.help("Open detached graph").accessibilityLabel("Open detached graph")
        }.buttonStyle(.borderless).padding(10)
        Divider()
        ScrollView([.horizontal, .vertical]) {
        HStack(alignment: .center, spacing: 0) {
          if let dot = path.lastIndex(of: ".") {
            Button("Parent", systemImage: "arrow.turn.left.up") { select(String(path[..<dot])) }
            connector
          }
          VStack(alignment: .leading, spacing: 8) {
            Label(node.display ?? node.type, systemImage: node.icon).font(.headline)
            if node.canInsert {
              NodeInsertMenu(studio: studio, node: node, path: path)
            }
          }.padding(14).background(.regularMaterial, in: RoundedRectangle(cornerRadius: 8))
            .anchorPreference(key: NodeAnchors.self, value: .trailing) { [-1: $0] }
          if !node.children.isEmpty {
            Color.clear.frame(width: 44, height: 1)
            VStack(alignment: .leading, spacing: 6) {
              ForEach(visible, id: \.self) { i in
                let child = node.children[i]
                childNode(child, index: i, parent: node, path: path)
                  .anchorPreference(key: NodeAnchors.self, value: .leading) { [i: $0] }
              }
            }
          }
        }.backgroundPreferenceValue(NodeAnchors.self) { anchors in
          GeometryReader { proxy in
            if let root = anchors[-1] {
              Path { lines in
                let start = proxy[root]
                for (key, anchor) in anchors where key >= 0 {
                  let end = proxy[anchor]
                  let mid = (start.x + end.x) / 2
                  lines.move(to: start)
                  lines.addCurve(to: end, control1: CGPoint(x: mid, y: start.y), control2: CGPoint(x: mid, y: end.y))
                }
              }.stroke(.secondary.opacity(0.6), lineWidth: 1.5)
            }
          }
        }.padding(24)
      }.frame(maxWidth: .infinity, maxHeight: .infinity)
      }
      .onChange(of: path) { _, next in
        locations = locations.filter { next == $0.key || next.hasPrefix($0.key + ".") }
      }
    }
  }
  @ViewBuilder private func childNode(_ child: Layer, index: Int, parent: Layer, path: String) -> some View {
    let childPath = path + "." + String(index)
    let button = Button { select(childPath) } label: {
      Label(child.display ?? child.title, systemImage: child.icon)
        .lineLimit(1).frame(maxWidth: 220, alignment: .leading)
    }.buttonStyle(.bordered)
    let prefix = "loom-node/" + (studio.revision ?? "") + "/" + parent.owner + "/" + path + "/"
    if let anchor = child.insertionAnchor, parent.owner == studio.state?.selected {
      button.draggable(prefix + anchor)
        .dropDestination(for: String.self) { payload, _ in
          guard !studio.busy, let value = payload.first, value.hasPrefix(prefix),
            child.canInsert, child.type != "ZStack", child.owner == parent.owner else { return false }
          let source = String(value.dropFirst(prefix.count))
          guard let from = parent.children.firstIndex(where: { $0.insertionAnchor == source }),
            from != index else { return false }
          let next = path + "." + String(index - (from < index ? 1 : 0)) + "." + String(child.children.count)
          studio.edit(["op": "move", "node": source, "parent": child.node], owner: parent.owner, selecting: next)
          return true
        } isTargeted: { over in
          if over && child.canInsert && child.type != "ZStack" && child.owner == parent.owner { dropTarget = childPath }
          else if dropTarget == childPath { dropTarget = nil }
        }
        .overlay(RoundedRectangle(cornerRadius: 5).stroke(dropTarget == childPath ? Color.green : .clear))
        .contextMenu {
          if let snapshot = studio.state {
            ForEach([-1, 1], id: \.self) { offset in
              let to = index + offset
              Button(offset < 0 ? "Move earlier" : "Move later") {
                studio.reorderGraphChild(in: parent, at: path, from: index, to: to, snapshot: snapshot)
              }.disabled(studio.busy || parent.graphReorder(from: index, to: to, owner: snapshot.selected) == nil)
            }
          }
        }
    } else { button }
  }

  private var connector: some View { Rectangle().fill(.secondary).frame(width: 28, height: 1) }
}

struct NodeInsertMenu: View {
  @ObservedObject var studio: Studio
  let node: Layer
  let path: String
  var body: some View {
    Menu("Insert node", systemImage: "plus") {
      ForEach(["Frame", "Rectangle"], id: \.self) { kind in
        Button(kind) {
          studio.edit(["op": "draw", "node": node.node, "tool": kind, "width": 160, "height": 96],
            owner: node.owner, selecting: path + "." + String(node.children.count))
        }
      }
      Divider()
      ForEach(["HStack", "VStack", "ZStack", "Pressable", "Text", "Image", "Icon", "Divider", "Spacer"], id: \.self) { kind in
        Button(kind == "Pressable" ? "Button" : kind) {
          studio.edit(["op": "insert", "node": node.node, "type": kind],
            owner: node.owner, selecting: path + "." + String(node.children.count))
        }
      }
      if let options = studio.state?.components.filter({ $0.id != node.owner }), !options.isEmpty {
        Menu("Component") {
          ForEach(options) { item in
            Button(item.name) {
              studio.edit(["op": "instance", "node": node.node, "component": item.id],
                owner: node.owner, selecting: path + "." + String(node.children.count))
            }
          }
        }
      }
    }.disabled(studio.busy)
  }
}

private struct NodeAnchors: PreferenceKey {
  static var defaultValue: [Int: Anchor<CGPoint>] { [:] }
  static func reduce(value: inout [Int: Anchor<CGPoint>], nextValue: () -> [Int: Anchor<CGPoint>]) {
    value.merge(nextValue(), uniquingKeysWith: { _, next in next })
  }
}

private struct ComponentPreviewBoard: NSViewRepresentable {
  @ObservedObject var studio: Studio
  let preview: ComponentPreview
  let theme: String
  let device: PreviewDevice
  func makeNSView(context: Context) -> Board { Board(studio, playing: true, preview: preview, comparisonTheme: theme, comparisonDevice: device) }
  func updateNSView(_ board: Board, context: Context) { board.update() }
}

struct ComponentComparison: View {
  @ObservedObject var studio: Studio
  let snapshot: Snapshot
  let open: (PreviewSelection) -> Void
  private var pinned: Set<PreviewSelection> { studio.comparisonPins.selections(in: snapshot.components) }
  private var extraThemes: Set<String> { studio.comparisonPins.themes }
  private var active: PreviewSelection { PreviewSelection(component: snapshot.selected, index: snapshot.index) }
  private var visible: Set<PreviewSelection> { pinned.union([active]) }

  private func changePins(_ change: (inout ComparisonPins) -> Void) {
    var pins = studio.comparisonPins
    change(&pins)
    studio.setComparisonPins(pins)
  }

  private func refresh() {
    let selections: [[String: Any]] = visible.map { ["component": $0.component, "index": $0.index] }
    studio.send(["op": "compareComponents", "previews": selections, "revision": snapshot.revision])
  }

  var body: some View {
    let choices = [""] + (snapshot.tokens?.themes ?? [:]).keys.sorted()
    let primary = choices.contains(studio.previewColorTheme) ? studio.previewColorTheme : ""
    let devices = [studio.device] + PreviewDevice.allCases.filter { $0 != studio.device && studio.comparisonPins.devices.contains($0) }
    let palettes = [primary] + choices.filter { $0 != primary && extraThemes.contains($0) }
    VStack(alignment: .leading) {
      HStack {
        Menu("Add preview", systemImage: "plus") {
          let current = ComparisonPins.Fixture(item: snapshot.item, index: snapshot.index)
          Toggle("Pin current fixture", isOn: Binding(get: { studio.comparisonPins.fixtures.contains(current) }, set: { enabled in
            changePins { pins in
              if enabled { pins.fixtures.insert(current) } else { pins.fixtures.remove(current) }
            }
          }))
          Divider()
          ForEach(snapshot.components) { item in
            Menu(item.name) {
              ForEach(item.compositions.indices, id: \.self) { i in
                let selection = PreviewSelection(component: item.id, index: i)
                Button(item.compositions[i]) { changePins { $0.fixtures.insert(.init(item: item, index: i)) } }
                  .disabled(visible.contains(selection))
              }
            }
          }
        }
        Menu("Devices", systemImage: "laptopcomputer.and.iphone") {
          ForEach(PreviewDevice.allCases, id: \.self) { device in
            Toggle(device.label, isOn: Binding(get: {
              device == studio.device || studio.comparisonPins.devices.contains(device)
            }, set: { enabled in
              changePins { pins in
                if enabled { pins.devices.insert(device) } else { pins.devices.remove(device) }
              }
            })).disabled(device == studio.device)
          }
        }
        if choices.count > 1 {
          Menu("Compare themes", systemImage: "circle.lefthalf.filled") {
            ForEach(choices, id: \.self) { theme in
              Toggle(theme.isEmpty ? "Base" : theme, isOn: Binding(get: {
                theme == primary || extraThemes.contains(theme)
              }, set: { enabled in
                changePins { pins in
                  if enabled { pins.themes.insert(theme) } else { pins.themes.remove(theme) }
                }
              })).disabled(theme == primary)
            }
          }
        }
      }.fixedSize()
      ScrollView {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 220))], spacing: 12) {
          ForEach(studio.comparison.filter { visible.contains($0.selection) && $0.revision == snapshot.revision }, id: \.selection) { preview in
            ForEach(palettes, id: \.self) { theme in
              ForEach(devices, id: \.self) { device in
                board(preview, theme: theme, device: device, primary: primary,
                  showTheme: palettes.count > 1, showDevice: devices.count > 1)
              }
            }
          }
        }
      }
    }.padding(12).onAppear { refresh() }.onChange(of: visible) { _, _ in refresh() }
      .onChange(of: snapshot.revision) { _, _ in refresh() }
  }

  private func board(_ preview: ComponentPreview, theme: String, device: PreviewDevice, primary: String,
    showTheme: Bool, showDevice: Bool) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      ComponentPreviewBoard(studio: studio, preview: preview, theme: theme, device: device)
        .id(preview.revision).allowsHitTesting(false).frame(height: 200)
        .clipShape(RoundedRectangle(cornerRadius: 7))
      HStack {
        Button(preview.name) {
          changePins { pins in
            if preview.selection != active {
              pins.fixtures.insert(.init(item: snapshot.item, index: snapshot.index))
            }
            if theme != primary { pins.themes.insert(primary) }
            if device != studio.device { pins.devices.insert(studio.device) }
          }
          studio.device = device
          studio.previewColorTheme = theme
          open(preview.selection)
        }.buttonStyle(.link).lineLimit(1)
        if showDevice { Text(device.rawValue).font(.caption).foregroundStyle(.secondary) }
        if showTheme { Text(theme.isEmpty ? "Base" : theme).font(.caption).foregroundStyle(.secondary) }
        Spacer()
        if preview.selection != active && theme == primary && device == studio.device {
          Button {
            if let item = snapshot.components.first(where: { $0.id == preview.id }) {
              changePins { $0.fixtures.remove(.init(item: item, index: preview.index)) }
            }
          } label: { Image(systemName: "minus.circle") }
            .buttonStyle(.borderless).accessibilityLabel("Remove " + preview.name)
        }
      }
    }
  }
}
