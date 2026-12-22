import AppKit
import SwiftUI

// Draft connections use stable local identifiers so renaming an output
// cannot silently disconnect its consumers. Only names leave the editor.
struct TokenGraphDraft {
  struct Node: Identifiable {
    let id: Int
    var name: String
    var input = 0
    var operation: String
    var value: String
    var space = "srgb"
    var mixWith = 0
    var color = "#FFFFFF"
    var inputs: [Int] {
      operation == "mix" && mixWith != 0 && mixWith != input ? [input, mixWith] : [input]
    }
  }

  var nodes: [Node]
  init(type: String) {
    if type == "color" {
      nodes = [
        Node(id: 1, name: "hover", operation: "lighten", value: "0.12"),
        Node(id: 2, name: "pressed", operation: "darken", value: "0.22"),
        Node(id: 3, name: "midpoint", input: 1, operation: "mix", value: "0.5", mixWith: 2),
      ]
    } else {
      nodes = [
        Node(id: 1, name: "sm", operation: "scale", value: "0.5"),
        Node(id: 2, name: "lg", operation: "scale", value: "2"),
        Node(id: 3, name: "xl", input: 2, operation: "scale", value: "1.5"),
      ]
    }
  }

  func connected(to id: Int) -> Set<Int> {
    var children = [Int: [Int]]()
    for node in nodes { for parent in node.inputs { children[parent, default: []].append(node.id) } }
    var visited = Set<Int>(), stack = [id]
    while let next = stack.popLast() {
      if visited.insert(next).inserted { stack.append(contentsOf: children[next] ?? []) }
    }
    return visited
  }

  // Pack outputs into dependency levels. Non-tree graphs can point forward
  // in the source list and still lay out from input to output.
  var columns: [[Int]]? {
    var columns = [[0]], seen: Set<Int> = [0]
    while seen.count <= nodes.count {
      let next = nodes.filter { !seen.contains($0.id) && $0.inputs.allSatisfy(seen.contains) }.map(\.id)
      guard !next.isEmpty else { return nil }
      columns.append(next)
      seen.formUnion(next)
    }
    return columns
  }

  mutating func add(to input: Int, type: String) -> Int {
    let names = Set(nodes.map(\.name))
    let id = (nodes.map(\.id).max() ?? 0) + 1
    var suffix = nodes.count + 1
    while names.contains("step\(suffix)") { suffix += 1 }
    nodes.append(Node(id: id, name: "step\(suffix)", input: input,
      operation: type == "color" ? "lighten" : "scale", value: type == "color" ? "0.15" : "2"))
    return id
  }

  var output: [[String: String]] {
    let names = Dictionary(uniqueKeysWithValues: nodes.map { ($0.id, $0.name) })
    return nodes.map { node in
      var row = ["name": node.name, "operation": node.operation, "value": node.value]
      if node.input != 0 { row["from"] = names[node.input] }
      if TokenOperationKind.vendor(node.operation) { row["space"] = node.space }
      if node.operation == "mix" {
        if node.mixWith == 0 { row["color"] = node.color }
        else { row["mixWith"] = names[node.mixWith] }
      }
      return row
    }
  }
  var template: String? {
    guard let data = try? JSONSerialization.data(withJSONObject: ["version": 1, "nodes": output],
      options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]) else { return nil }
    return String(decoding: data, as: UTF8.self)
  }

  // Templates never select a library, set or file. The compiler checks
  // every formula again in the destination context before any edit.
  init?(template: String, type: String) {
    guard template.utf8.count <= 512 * 1024,
      let source = try? JSONDecoder().decode(Value.self, from: Data(template.utf8)),
      let header = source.object, header.count == 2, header["version"] == .number(1),
      case .array(let rows) = header["nodes"], (1...256).contains(rows.count) else { return nil }
    var ids = [String: Int]()
    for (offset, row) in rows.enumerated() {
      guard case .string(let name) = row.object?["name"], !name.isEmpty, ids[name] == nil else { return nil }
      ids[name] = offset + 1
    }
    nodes = []
    for (i, row) in rows.enumerated() {
      guard let data = row.object, case .string(let op) = data["operation"], TokenOperationKind.supported(type).contains(op),
        let amount = data["value"], case .string(let name) = data["name"] else { return nil }
      switch amount { case .string, .number: break; default: return nil }
      var allowed: Set<String> = ["name", "from", "operation", "value"]
      var node = Node(id: i + 1, name: name, operation: op, value: amount.text)
      if let parent = data["from"] {
        guard case .string(let path) = parent, let id = ids[path] else { return nil }
        node.input = id
      }
      if TokenOperationKind.vendor(op) {
        guard case .string(let space) = data["space"], TokenOperationKind.spaces.contains(space) else { return nil }
        allowed.insert("space")
        node.space = space
      }
      if op == "mix" {
        if let second = data["mixWith"] {
          guard case .string(let path) = second, let id = ids[path] else { return nil }
          allowed.insert("mixWith")
          node.mixWith = id
        } else {
          guard case .string(let color) = data["color"] else { return nil }
          allowed.insert("color")
          node.color = color
        }
      }
      guard Set(data.keys).isSubset(of: allowed) else { return nil }
      nodes.append(node)
    }
    guard columns != nil else { return nil }
  }
}

struct TokenGraphRevision {
  let group, source: String
  let input: LibraryToken
  let draft: TokenGraphDraft
  let focus: Int

  init?(focus: String, index: TokenIndex, library: TokenLibraryInfo) {
    guard let split = focus.lastIndex(of: "."), let info = index.graphs[String(focus[..<split])],
          let i = index.byID[info.path], let destination = library.uniqueSources.first(where: {
            $0.set == info.set && $0.file == info.file && $0.slot == info.slot && $0.editable && $0.status == "enabled"
          }) else { return nil }
    let template = jsonText(.object(["version": .number(1), "nodes": info.nodes]))
    let token = index.library[i]
    guard let graph = TokenGraphDraft(template: template, type: token.type),
          let selected = graph.nodes.first(where: { info.to + "." + $0.name == focus }) else { return nil }
    input = token
    group = info.to
    source = destination.id
    draft = graph
    self.focus = selected.id
  }
}

struct TokenGraphBuilder: View {
  @ObservedObject var studio: Studio
  let library: TokenLibraryInfo
  let index: TokenIndex
  let input: LibraryToken
  let revision: String
  let locked: Set<Int>
  let back: () -> Void
  @ViewState private var draft: TokenGraphDraft
  @ViewState private var group: String
  @ViewState private var source: String
  @ViewState private var selection = 1
  @ViewState private var copied = false
  @ViewState private var imported: TokenGraphDraft?
  @ViewState private var importFailed = false

  init(studio: Studio, library: TokenLibraryInfo, index: TokenIndex, input: LibraryToken,
    revision: String, original: TokenGraphRevision? = nil, back: @escaping () -> Void) {
    self.studio = studio
    self.library = library
    self.index = index
    self.input = input
    self.revision = revision
    self.back = back
    locked = Set(original?.draft.nodes.map(\.id) ?? [])
    _selection = State(initialValue: original?.focus ?? 1)
    _draft = State(initialValue: original?.draft ?? TokenGraphDraft(type: input.type))
    let label = String(input.path.split(separator: ".").last(where: { $0 != "$root" }) ?? "value")
    _group = State(initialValue: original?.group ?? ((input.type == "color" ? "palette." : "scale.") + label + "States"))
    _source = State(initialValue: original?.source ?? library.uniqueSources.first(where: { $0.editable && $0.status == "enabled" })?.id ?? "")
  }

  private var recipe: [String: Any] {
    guard let layer = library.uniqueSources.first(where: { $0.id == source }) else { return [:] }
    var data: [String: Any] = ["version": 1, "action": "graph", "path": input.path, "to": group,
      "file": layer.file, "set": layer.set, "nodes": draft.output]
    if let slot = layer.slot { data["slot"] = slot }
    if !locked.isEmpty { data["revise"] = true }
    return data
  }

  var body: some View {
    TokenRecipeSheet(studio: studio, library: library, revision: revision, back: back,
      heading: locked.isEmpty ? "Build token graph" : "Edit token graph", recipe: recipe, count: draft.nodes.count) {
      toolbar
      Divider()
      HStack(spacing: 0) {
        TokenGraphMap(input: input, draft: $draft, group: group, preview: studio.recipePreview ?? [], selection: $selection)
        Divider()
        editor.frame(width: 254)
      }
    }
    .onChange(of: draft.output) { _, _ in copied = false }
    .alert("Replace the current graph draft?", isPresented: Binding(get: { imported != nil }, set: {
      if !$0 { imported = nil }
    }), presenting: imported) { graph in
      Button("Replace draft") { draft = graph; selection = graph.nodes[0].id; imported = nil }
      Button("Cancel", role: .cancel) {}
    } message: { graph in
      Text("Use \(graph.nodes.count) outputs with \(input.path). The output group and source file stay the same.")
    }
    .alert("Cannot paste this recipe", isPresented: $importFailed) {
      Button("OK") {}
    } message: {
      Text("Copy a version 1 graph for this token type. Check for duplicate names, unsupported operations or circular inputs.")
    }
  }

  private var toolbar: some View {
    HStack(spacing: 14) {
      Text("Group").foregroundStyle(TokenInk.secondary)
      TextField("Output group", text: $group).textFieldStyle(.roundedBorder).disabled(!locked.isEmpty)
      Picker("Set", selection: $source) {
        ForEach(library.uniqueSources.filter { $0.editable && $0.status == "enabled" }) { layer in
          Text(layer.title + " · " + URL(fileURLWithPath: layer.file).lastPathComponent).tag(layer.id)
        }
      }.frame(width: 310).disabled(!locked.isEmpty).help(library.uniqueSources.first(where: { $0.id == source })?.file ?? "")
      Button {
        guard let template = draft.template else { return }
        NSPasteboard.general.clearContents()
        copied = NSPasteboard.general.setString(template, forType: .string)
      } label: { Label(copied ? "Copied" : "Copy recipe", systemImage: copied ? "checkmark" : "doc.on.doc") }
        .help("Copy the operations and links without this input or destination")
        .disabled(studio.recipeRequest != nil || studio.recipePreview?.count != draft.nodes.count || studio.recipeError != nil)
      Button {
        if let text = NSPasteboard.general.string(forType: .string),
           let graph = TokenGraphDraft(template: text, type: input.type) { imported = graph }
        else { importFailed = true }
      } label: { Label("Paste", systemImage: "doc.on.clipboard") }.help("Preview a copied recipe on this input").disabled(!locked.isEmpty)
    }.font(.system(size: 12)).padding(.horizontal, 17).frame(height: 52)
  }

  private var editor: some View {
    VStack(alignment: .leading, spacing: 0) {
      ScrollView {
        VStack(alignment: .leading, spacing: 13) {
          if let current = draft.nodes.first(where: { $0.id == selection }) {
            let item = Binding<TokenGraphDraft.Node>(get: {
              draft.nodes.first { $0.id == current.id } ?? current
            }, set: { updated in
              if let i = draft.nodes.firstIndex(where: { $0.id == current.id }) { draft.nodes[i] = updated }
            })
            let children = draft.connected(to: selection)
            TokenGraphNodeEditor(index: index, input: input, node: item, locked: locked.contains(current.id),
              choices: draft.nodes.filter { !children.contains($0.id) })
              .id(selection)
          } else {
            TokenHeading("Source token")
            Text(input.path).font(.headline).textSelection(.enabled)
            if let hex = input.hex { TokenSwatch(hex: hex, height: 75) }
            else { Text(input.summary).font(.body.monospaced()) }
            Text("Add an output from this input, or select an existing output to change its formula.")
              .foregroundStyle(TokenInk.secondary).fixedSize(horizontal: false, vertical: true)
          }
        }.frame(maxWidth: .infinity, alignment: .leading).padding(16)
      }
      Divider()
      HStack {
        Button {
          selection = draft.add(to: selection, type: input.type)
        } label: { Label("Add output", systemImage: "plus") }
          .disabled(draft.nodes.count >= 256)
          .help("Create a new output from the selected node")
        Spacer()
        if let current = draft.nodes.first(where: { $0.id == selection }), !locked.contains(current.id) {
          let inUse = draft.nodes.contains(where: { $0.inputs.contains(selection) })
          Button {
            selection = current.input
            draft.nodes.removeAll { $0.id == current.id }
          } label: { Image(systemName: "trash") }
            .disabled(inUse || draft.nodes.count == 1)
            .help(inUse ? "Reconnect dependent outputs before removing this one" : "Remove this output")
            .accessibilityLabel("Remove output")
        }
      }.padding(.horizontal, 16).frame(height: 51)
    }.font(.system(size: 12))
  }
}

private struct TokenGraphNodeEditor: View {
  let index: TokenIndex
  let input: LibraryToken
  @Binding var node: TokenGraphDraft.Node
  let locked: Bool
  let choices: [TokenGraphDraft.Node]

  var body: some View {
    VStack(alignment: .leading, spacing: 14) {
      field("Output name") {
        if locked {
          Label(node.name, systemImage: "lock").lineLimit(1).help("Rename this token in the library to update its references")
        } else { TextField("Output name", text: $node.name) }
      }
      field("Input") {
        Picker("Input", selection: $node.input) {
          Text(input.path).tag(0)
          ForEach(choices) { output in Text(output.name).tag(output.id) }
        }.labelsHidden()
      }
      field("Operation") {
        Picker("Operation", selection: $node.operation) {
          ForEach(TokenOperationKind.supported(input.type), id: \.self) { Text(TokenOperationKind.title($0)).tag($0) }
        }.labelsHidden().onChange(of: node.operation) { before, after in
          if after != "mix" { node.mixWith = 0 }
          if before == "tone" || after == "tone" { node.value = after == "tone" ? "50" : "0.5" }
        }
      }
      if node.operation == "mix" {
        field("Second input") {
          Picker("Second input", selection: $node.mixWith) {
            Text("Color or reference").tag(0)
            ForEach(choices) { output in Text(output.name).tag(output.id) }
          }.labelsHidden()
          if node.mixWith == 0 {
            HStack {
              TextField("Hex or {path}", text: $node.color)
              TokenReferenceMenu(type: "color", path: input.path, index: index) { node.color = $0.text }
            }
          }
        }
      }
      amount
      if TokenOperationKind.vendor(node.operation) {
        field("Color space") {
          Picker("Color space", selection: $node.space) {
            ForEach(TokenOperationKind.spaces, id: \.self) { Text(TokenOperationKind.spaceName($0)).tag($0) }
          }.labelsHidden().pickerStyle(.segmented)
            .help("Interpolation space. The calculated token is sRGB.")
        }
      }
    }.textFieldStyle(.roundedBorder)
  }
  private var amount: some View {
    let factor = node.operation == "scale"
    let tone = node.operation == "tone"
    let name = tone ? "Tone" : factor ? "Factor" : "Amount"
    let upper: Double = tone ? 100 : 1
    return field(name) {
      HStack {
        TextField(name, text: $node.value).font(.system(size: 12, design: .monospaced))
        TokenReferenceMenu(type: "number", path: input.path, index: index) { node.value = $0.text }
      }
      if !factor, let value = Double(node.value), value.isFinite {
        Slider(value: Binding(get: { min(upper, max(0, value)) }, set: {
          node.value = tone ? String(Int($0.rounded())) : String(format: "%.2f", locale: Locale(identifier: "en_US_POSIX"), $0)
        }), in: 0...upper).controlSize(.small).tint(TokenInk.active).accessibilityLabel(name)
      }
    }
  }
  private func field<Content: View>(_ name: String, @ViewBuilder content: () -> Content) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      TokenHeading(name)
      content()
    }
  }
}

private struct TokenGraphMap: View {
  let input: LibraryToken
  @Binding var draft: TokenGraphDraft
  let group: String
  let preview: [RecipeOutput]
  @Binding var selection: Int
  @ViewState private var session = UUID().uuidString
  @ViewState private var target: Int?
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    VStack(spacing: 0) {
      GeometryReader { proxy in
        let columns = draft.columns ?? [[0]]
        let width = max(proxy.size.width, CGFloat(columns.count) * 198 + 20)
        let rows = columns.map(\.count).max() ?? 1
        let height = max(proxy.size.height, CGFloat(rows) * 128 + 12)
        let positions = centers(columns, width: width, height: height)
        ScrollViewReader { reader in
          ScrollView([.horizontal, .vertical]) {
            ZStack(alignment: .topLeading) {
              wires(positions)
              card(id: 0, name: input.path, operation: "Source token", hex: input.hex, summary: input.summary)
                .position(positions[0] ?? .zero).id(0)
              ForEach(draft.nodes) { node in
                let result = preview.first { $0.path == group + "." + node.name }
                let detail = TokenOperationKind.title(node.operation) + " · " + node.value
                card(id: node.id, name: node.name, operation: detail, hex: result?.hex, summary: result?.summary)
                  .position(positions[node.id] ?? .zero).id(node.id)
              }
            }.frame(width: width, height: height)
          }
          .onChange(of: selection) { _, id in
            withAnimation(reduceMotion ? nil : .easeOut(duration: 0.18)) { reader.scrollTo(id, anchor: .center) }
          }
        }
      }
      HStack {
        Image(systemName: "hand.draw")
        Text("Drag a connector onto an output to change its input.")
        Spacer()
        Text("\(draft.nodes.count) " + (draft.nodes.count == 1 ? "output" : "outputs")).monospacedDigit()
      }.foregroundStyle(TokenInk.secondary).font(.system(size: 11)).padding(.horizontal, 17).frame(height: 37)
    }.background(TokenInk.sidebar)
  }

  private func centers(_ columns: [[Int]], width: CGFloat, height: CGFloat) -> [Int: CGPoint] {
    var positions: [Int: CGPoint] = [:]
    for (column, ids) in columns.enumerated() {
      let x = width / 2 + (CGFloat(column) - CGFloat(columns.count - 1) / 2) * 198
      for (row, id) in ids.enumerated() {
        let y = height / 2 + (CGFloat(row) - CGFloat(ids.count - 1) / 2) * 128
        positions[id] = CGPoint(x: x, y: y)
      }
    }
    return positions
  }

  private func wires(_ positions: [Int: CGPoint]) -> some View {
    Canvas { context, size in
      for x in stride(from: 8, to: size.width, by: 16) {
        for y in stride(from: 8, to: size.height, by: 16) {
          context.fill(Path(ellipseIn: CGRect(x: x, y: y, width: 1.5, height: 1.5)), with: .color(TokenInk.secondary.opacity(0.20)))
        }
      }
      for node in draft.nodes {
        guard let b = positions[node.id] else { continue }
        for (port, id) in node.inputs.enumerated() {
          guard let a = positions[id] else { continue }
          let start = CGPoint(x: a.x + 80, y: a.y)
          let offset: CGFloat = node.inputs.count < 2 ? 0 : (port == 0 ? -12 : 12)
          let end = CGPoint(x: b.x - 80, y: b.y + offset)
          let dx = max(15, (end.x - start.x) / 2)
          var line = Path()
          line.move(to: start)
          line.addCurve(to: end, control1: CGPoint(x: start.x + dx, y: start.y), control2: CGPoint(x: end.x - dx, y: end.y))
          let active = selection == node.id || selection == id
          context.stroke(line, with: .color(TokenInk.active.opacity(active ? 0.92 : 0.5)),
            style: StrokeStyle(lineWidth: active ? 2 : 1.5, dash: port == 0 ? [] : [4, 3]))
          context.fill(Path(ellipseIn: CGRect(x: end.x - 4, y: end.y - 4, width: 8, height: 8)), with: .color(TokenInk.active))
        }
      }
    }.accessibilityHidden(true).allowsHitTesting(false)
  }

  private func card(id: Int, name: String, operation: String, hex: String?, summary: String?) -> some View {
    let selected = id == selection
    let shape = RoundedRectangle(cornerRadius: 11)
    return Button { selection = id } label: {
      VStack(alignment: .leading, spacing: 7) {
        Text(name.isEmpty ? "Untitled" : name).font(.system(size: 12, weight: .semibold)).lineLimit(1).truncationMode(.middle)
        Text(operation).font(.system(size: 11)).foregroundStyle(TokenInk.secondary).lineLimit(1)
        HStack(spacing: 6) {
          if let hex {
            RoundedRectangle(cornerRadius: 5).fill(Color(nsColor: .tokenHex(hex)))
              .overlay(RoundedRectangle(cornerRadius: 5).strokeBorder(Color.primary.opacity(0.14))).frame(width: 42, height: 26)
          } else {
            Image(systemName: "number").foregroundStyle(TokenInk.active).frame(width: 25, height: 26)
              .background(TokenInk.highlight, in: RoundedRectangle(cornerRadius: 5))
          }
          Text(hex?.uppercased() ?? summary ?? "—").font(.system(size: 11, weight: .medium, design: .monospaced)).lineLimit(1)
        }
      }.padding(.horizontal, 13).frame(width: 160, height: 96, alignment: .leading)
        .background(TokenInk.background, in: shape)
        .overlay(shape.strokeBorder(selected || target == id ? TokenInk.active : TokenInk.rule,
          lineWidth: target == id ? 3 : selected ? 2 : 1))
        .shadow(color: Color.black.opacity(0.06), radius: 3, y: 1)
    }.buttonStyle(.plain).help(name).accessibilityAddTraits(selected ? .isSelected : [])
      .overlay(alignment: .trailing) {
        Circle().fill(TokenInk.active).frame(width: 10, height: 10)
          .overlay(Circle().strokeBorder(TokenInk.background, lineWidth: 1.5))
          .frame(width: 24, height: 28).contentShape(Rectangle())
          .draggable(session + "." + String(id)) {
            Text(name).padding(10).background(TokenInk.background, in: RoundedRectangle(cornerRadius: 8))
          }.offset(x: 12).help("Drag to connect").accessibilityHidden(true)
      }
      .dropDestination(for: String.self) { payload, _ in
        guard id != 0, let text = payload.first, text.hasPrefix(session + "."),
          let parent = Int(text.dropFirst(session.count + 1)), parent == 0 || draft.nodes.contains(where: { $0.id == parent }),
          !draft.connected(to: id).contains(parent), let i = draft.nodes.firstIndex(where: { $0.id == id }) else { return false }
        draft.nodes[i].input = parent
        selection = id
        return true
      } isTargeted: { hovering in target = hovering && id != 0 ? id : nil }
  }
}
