import SwiftUI

struct SketchLayers: View {
  @ObservedObject var document: PrototypeDocument
  @ViewState private var collapsed = Set<UUID>()
  @ViewState private var search = ""
  @ViewState private var dropTarget: UUID?

  private struct Row: Identifiable {
    let id: UUID, name: String, symbol: String, depth: Int
    let group: Bool
  }

  private var rows: [Row] {
    var rows: [Row] = [], seen = Set<UUID>()
    for shape in document.shapes.reversed() {
      let groups = shape.ancestry
      if !search.isEmpty && !([shape.name, shape.kind.rawValue] + groups.map(\.name))
        .contains(where: { $0.localizedCaseInsensitiveContains(search) }) { continue }
      var visible = true
      for (depth, group) in groups.enumerated() {
        if seen.insert(group.id).inserted {
          rows.append(Row(id: group.id, name: group.name, symbol: "square.dashed", depth: depth, group: true))
        }
        if search.isEmpty && collapsed.contains(group.id) { visible = false; break }
      }
      if visible { rows.append(Row(id: shape.id, name: shape.name, symbol: shape.kind.icon, depth: groups.count, group: false)) }
    }
    return rows
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack {
        Text("Layers").font(.headline)
        Spacer()
        Button { document.groupSelection() } label: { Image(systemName: "square.dashed.inset.filled") }
          .help("Group selection (⌘G)").accessibilityLabel("Group selection")
          .keyboardShortcut("g").disabled(!document.editable || !document.canGroup)
        Button { document.ungroupSelection() } label: { Image(systemName: "square.on.square.dashed") }
          .help("Ungroup selection (⇧⌘G)").accessibilityLabel("Ungroup selection")
          .keyboardShortcut("g", modifiers: [.command, .shift]).disabled(!document.editable || document.selectedGroup == nil)
      }.buttonStyle(.borderless)
      TextField("Find a layer", text: $search).textFieldStyle(.roundedBorder)
      let activeGroup = document.selectedGroup?.id
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 1) {
          ForEach(rows) { row in
            HStack(spacing: 4) {
              if row.group {
                Button {
                  if !collapsed.insert(row.id).inserted { collapsed.remove(row.id) }
                } label: {
                  Image(systemName: collapsed.contains(row.id) && search.isEmpty ? "chevron.right" : "chevron.down")
                    .font(.caption2).frame(width: 12)
                }.buttonStyle(.plain).accessibilityLabel("Expand or collapse " + row.name)
              } else { Color.clear.frame(width: 12) }
              Button {
                let ids = row.group ? document.members(of: row.id) : [row.id]
                if !NSEvent.modifierFlags.intersection([.command, .shift]).isEmpty {
                  if ids.isSubset(of: document.selectedIDs) { document.selectedIDs.subtract(ids) }
                  else { document.selectedIDs.formUnion(ids) }
                } else { document.selectedIDs = ids }
              } label: {
                HStack(spacing: 6) {
                  Image(systemName: row.symbol).foregroundStyle(.secondary)
                  Text(row.name).lineLimit(1)
                  Spacer(minLength: 0)
                }.contentShape(Rectangle())
              }.buttonStyle(.plain)
            }.contentShape(Rectangle()).draggable("loom-layer:" + row.id.uuidString)
              .dropDestination(for: String.self) { payload, _ in
                drop(payload, onto: row.id, group: row.group)
              } isTargeted: { over in
                if over { dropTarget = row.id } else if dropTarget == row.id { dropTarget = nil }
              }.overlay(alignment: .top) {
                if dropTarget == row.id { Rectangle().fill(Color.accentColor).frame(height: 2) }
              }.padding(.leading, 3 + CGFloat(row.depth) * 12).frame(height: 26)
              .background((row.group ? activeGroup == row.id : document.selectedIDs.contains(row.id))
                ? Color.accentColor.opacity(0.16) : .clear, in: RoundedRectangle(cornerRadius: 4))
          }
        }
      }
      if document.shapes.contains(where: { !$0.ancestry.isEmpty }) {
        Label("Canvas root", systemImage: "square.stack").font(.caption).foregroundStyle(.secondary)
          .frame(maxWidth: .infinity).padding(5)
          .overlay(RoundedRectangle(cornerRadius: 4).strokeBorder(.secondary.opacity(0.35), style: StrokeStyle(dash: [3])))
          .dropDestination(for: String.self) { payload, _ in drop(payload, onto: nil, group: false) }
      }
    }.padding(10)
  }
  private func drop(_ payload: [String], onto target: UUID?, group: Bool) -> Bool {
    guard let value = payload.first, value.hasPrefix("loom-layer:"),
      let id = UUID(uuidString: String(value.dropFirst("loom-layer:".count))) else { return false }
    return document.dropLayer(id, onto: target, insideGroup: group)
  }

}
