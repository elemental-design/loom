import SwiftUI

struct PrototypeEditor: View {
  @ObservedObject var document: PrototypeDocument
  @ObservedObject var studio: Studio
  @ViewState private var promoting = false
  let folder: URL?
  private var shared: Bool { studio.remote || !studio.invite.isEmpty }
  private func openDrawing() {
    if shared {
      document.share { [weak studio] command in studio?.send(command) }
    } else if let folder {
      document.open(folder)
    }
  }
  var body: some View {
    VStack(spacing: 0) {
      HStack(spacing: 0) {
        SketchLayers(document: document).frame(width: 210)
        Divider()
        PrototypeCanvas(document: document).clipped()
          .overlay(alignment: .topLeading) {
            HStack(spacing: 3) {
              ForEach([PrototypeTool.select, .hand, .text, .rectangle, .ellipse, .pen], id: \.self) { tool in
                Button {
                  document.tool = tool
                } label: {
                  Image(systemName: tool.icon).font(.system(size: 15, weight: .medium)).frame(width: 34, height: 33)
                    .foregroundStyle(document.tool == tool ? Color.white : Color.primary)
                    .background(
                      document.tool == tool ? Color.accentColor : .clear,
                      in: RoundedRectangle(cornerRadius: 5))
                }.buttonStyle(.plain).accessibilityLabel(tool.rawValue).help(
                  tool.rawValue + " (" + tool.shortcut + ")")
              }
              Divider().frame(height: 18)
              Menu {
                ForEach([PrototypeTool.card, .button], id: \.self) { tool in
                  Button(tool.rawValue) { document.tool = tool }
                }
              } label: {
                Image(systemName: [.card, .button].contains(document.tool) ? document.tool.icon : "plus")
                  .foregroundStyle([.card, .button].contains(document.tool) ? Color.accentColor : Color.primary)
                  .frame(width: 28)
              }.menuStyle(.borderlessButton).fixedSize().help("Insert recipe")
                .accessibilityLabel("Insert recipe")
            }.padding(4).background(.regularMaterial, in: RoundedRectangle(cornerRadius: 9))
              .shadow(color: .black.opacity(0.14), radius: 4, y: 2)
              .padding(12).disabled(!document.editable)
          }.overlay(alignment: .bottom) {
            HStack(spacing: 12) {
              Toggle(isOn: $document.wireframe) {
                Label("Wireframe", systemImage: "circle.lefthalf.filled")
              }.toggleStyle(.button).help("Preview the sketch in greyscale")
              Divider().frame(height: 14)
              Button {
                document.zoom = max(0.05, document.zoom / 1.25)
              } label: {
                Image(systemName: "minus")
              }
              Button("\(Int((document.zoom * 100).rounded()))%") { document.zoom = 1 }
              Button {
                document.zoom = min(8, document.zoom * 1.25)
              } label: {
                Image(systemName: "plus")
              }
              Divider().frame(height: 14)
              Button {
                document.centerRequest += 1
              } label: {
                Image(systemName: "scope")
              }.help("Center drawing")
            }.buttonStyle(.plain).padding(9).background(.regularMaterial, in: Capsule()).padding(12)
          }
        if !document.selectedIDs.isEmpty {
        Divider()
        ScrollView {
          VStack(alignment: .leading, spacing: 13) {
            if !document.selectedIDs.isEmpty {
              Button("Create Loom Component…", systemImage: "square.on.square") {
                studio.createError = nil
                promoting = true
              }.disabled(studio.revision == nil || studio.busy || document.selectedShapes.contains { $0.kind == .pen })
                .help("Promote rectangles, ellipses and text to Loom primitives")
              Button("Duplicate", systemImage: "plus.square.on.square") {
                document.translateSelection(by: CGSize(width: 12, height: 12), duplicate: true)
              }.keyboardShortcut("d")
              Divider()
            }
            if let group = document.selectedGroup {
              Label("Group", systemImage: "square.dashed").font(.headline)
              field("Group name", group.name) { document.renameGroup(group.id, to: $0) }
              Text("\(document.selectedIDs.count) layers").font(.caption).foregroundStyle(.secondary)
              HStack {
                Button("Backward") { document.reorder(-1) }.disabled(document.siblingRange(-1) == nil)
                Button("Forward") { document.reorder(1) }.disabled(document.siblingRange(1) == nil)
              }
            } else if let shape = document.selected {
              Label(shape.kind.rawValue, systemImage: shape.kind.icon).font(.headline)
              field("Layer name", shape.name) { value in edit(shape.id) { $0.name = value } }
              HStack {
                number("X", \.x, shape)
                number("Y", \.y, shape)
              }
              HStack {
                number("Width", \.width, shape)
                number("Height", \.height, shape)
              }
              if shape.kind == .text {
                field("Text", shape.text) { value in edit(shape.id) { $0.text = value } }
                number("Font size", \.fontSize, shape)
              }
              Divider()
              if shape.kind != .pen { color("Fill", \.fill, shape) }
              if shape.kind != .text {
                color("Stroke", \.stroke, shape)
                number("Stroke width", \.strokeWidth, shape)
              }
              Divider()
              HStack {
                Button {
                  document.reorder(-1)
                } label: {
                  Image(systemName: "square.2.layers.3d.bottom.filled")
                }.help("Move backward").accessibilityLabel("Move backward").disabled(
                  document.siblingRange(-1) == nil)
                Button {
                  document.reorder(1)
                } label: {
                  Image(systemName: "square.2.layers.3d.top.filled")
                }.help("Move forward").accessibilityLabel("Move forward").disabled(
                  document.siblingRange(1) == nil)
                Spacer()
                Button {
                  document.removeSelected()
                } label: {
                  Image(systemName: "trash")
                }.help("Delete layer").accessibilityLabel("Delete layer")
              }
            } else {
              Text(
                document.selectedIDs.isEmpty
                  ? "Prototype" : "\(document.selectedIDs.count) layers selected"
              ).font(.headline)
              Text(
                document.selectedIDs.isEmpty
                  ? "Drag to draw. Shift makes a circle or square."
                  : "Drag the selection to move it. Option-drag to duplicate."
              ).font(.callout)
                .foregroundStyle(.secondary)
            }
          }.id(document.selection).frame(maxWidth: .infinity, alignment: .leading).padding(14)
            .disabled(!document.editable)
        }.frame(width: 216)
        }
      }
      Divider()
      HStack {
        if let error = document.error {
          Text(error).textSelection(.enabled)
          Button("Reload") { openDrawing() }
        } else {
          Text(document.shapes.isEmpty ? "Prototype canvas" : "Saved")
        }
        Spacer()
        Text("loom.prototype.json").font(.system(.caption, design: .monospaced))
      }.font(.caption).foregroundStyle(.secondary).padding(.horizontal, 12).frame(minHeight: 26)
    }.onAppear { openDrawing() }
      .onChange(of: shared) { _, _ in openDrawing() }
      .onDisappear {
        if shared {
          studio.send(["op": "watchDrawing", "name": "off"])
          document.leaveShared()
        }
      }
      .sheet(isPresented: $promoting) {
        PromotionView(studio: studio, shapes: document.selectedShapes)
      }
  }

  private func edit(_ id: UUID, _ apply: (inout PrototypeShape) -> Void) {
    guard var shape = document.shapes.first(where: { $0.id == id }) else { return }
    apply(&shape)
    document.update(shape)
  }
  private func field(_ label: String, _ value: String, _ commit: @escaping (String) -> Void)
    -> some View
  {
    VStack(alignment: .leading, spacing: 4) {
      Text(label).font(.caption).foregroundStyle(.secondary)
      CommitField(value: value, placeholder: label, commit: commit)
    }
  }
  private func number(
    _ label: String, _ key: WritableKeyPath<PrototypeShape, CGFloat>, _ shape: PrototypeShape
  ) -> some View {
    field(label, NSNumber(value: Double(shape[keyPath: key])).stringValue) { raw in
      guard let n = Double(raw), n.isFinite else {
        document.error = "Enter a number for " + label
        return
      }
      edit(shape.id) { $0[keyPath: key] = CGFloat(n) }
    }
  }
  private func color(
    _ label: String, _ key: WritableKeyPath<PrototypeShape, String>, _ shape: PrototypeShape
  ) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      field(label, shape[keyPath: key]) { value in
        edit(shape.id) { $0[keyPath: key] = value.uppercased() }
      }
      HStack(spacing: 6) {
        ForEach(["#302C39", "#FFFFFF", "#B7A6DF", "#EDA17D", "#92C8B6", "#7BA2CB"], id: \.self) {
          hex in
          Button {
            edit(shape.id) { $0[keyPath: key] = hex }
          } label: {
            Circle().fill(Color(nsColor: NSColor(loomHex: hex))).overlay(
              Circle().stroke(.secondary.opacity(0.5))
            ).frame(width: 18, height: 18)
          }.buttonStyle(.plain).accessibilityLabel(label + " " + hex)
        }
      }
    }
  }
}

struct PrototypeHistory: View {
  @ObservedObject var document: PrototypeDocument
  var menu = false
  var body: some View {
    if menu {
      Button("Undo Prototype Edit", action: document.undo).keyboardShortcut("z").disabled(
        !document.canUndo)
      Button("Redo Prototype Edit", action: document.redo).keyboardShortcut(
        "z", modifiers: [.command, .shift]
      ).disabled(!document.canRedo)
    } else {
      Button(action: document.undo) { Image(systemName: "arrow.uturn.backward") }.disabled(
        !document.canUndo
      ).help("Undo prototype edit")
      Button(action: document.redo) { Image(systemName: "arrow.uturn.forward") }.disabled(
        !document.canRedo
      ).help("Redo prototype edit")
    }
  }
}
