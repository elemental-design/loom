import SwiftUI

private struct MappedLayer: Identifiable {
  let shape: PrototypeShape
  var color, typography, radius: String
  var id: UUID { shape.id }
  var payload: [String: Any] {
    [
      "kind": shape.kind.rawValue, "x": shape.x, "y": shape.y, "width": shape.width,
      "height": shape.height,
      "text": shape.text, "color": color, "typography": typography, "radius": radius, "groups": shape.ancestry.map { $0.id.uuidString },
    ]
  }
}
struct PromotionView: View {
  @ObservedObject var studio: Studio
  @Environment(\.dismiss) private var dismiss
  @ViewState private var name = ""
  @ViewState private var layout: String
  @ViewState private var gap: String
  @ViewState private var mapped: [MappedLayer]
  private let colors: [String: String], radius, spacing: [String: CGFloat],
    typography: [String: Typography]
  private let canMakeButton: Bool
  private let frameIndex: Int?
  @ViewState private var keepRectangle = false
  @ViewState private var buttonLabel: String
  init(studio: Studio, shapes: [PrototypeShape]) {
    self.studio = studio
    let colors = studio.state?.colors ?? studio.emptyProject?.colors ?? [:]
    let radius = studio.state?.radius ?? studio.emptyProject?.radius ?? [:]
    let spacing = studio.state?.spacing ?? studio.emptyProject?.spacing ?? [:]
    let typography = studio.state?.typography ?? studio.emptyProject?.typography ?? [:]
    self.colors = colors
    self.radius = radius
    self.spacing = spacing
    self.typography = typography
    func channels(_ hex: String) -> [Int] {
      let rgb = Int(hex.dropFirst().prefix(6), radix: 16) ?? 0
      let alpha = hex.utf8.count == 9 ? Int(hex.suffix(2), radix: 16) ?? 255 : 255
      return [rgb >> 16 & 255, rgb >> 8 & 255, rgb & 255, alpha]
    }
    let palette = colors.mapValues(channels)
    let colorNames = colors.keys.sorted()
    let styles = typography.keys.sorted()
    let largestRadius = radius.keys.sorted().max { radius[$0]! < radius[$1]! } ?? ""
    _mapped = State(
      initialValue: shapes.map { shape in
        let rgb = channels(shape.fill)
        func distance(_ role: String) -> Int {
          zip(rgb, palette[role]!).reduce(0) { $0 + ($1.0 - $1.1) * ($1.0 - $1.1) }
        }
        let nearest = colorNames.min { distance($0) < distance($1) } ?? ""
        let font =
          styles.min {
            abs(typography[$0]!.size - shape.fontSize) < abs(typography[$1]!.size - shape.fontSize)
          } ?? ""
        return MappedLayer(
          shape: shape, color: nearest, typography: font,
          radius: shape.kind == .ellipse ? (radius["full"] == nil ? largestRadius : "full") : "")
      })
    let bounds = shapes.reduce(CGRect.null) { $0.union($1.rect) }
    let frame = shapes.firstIndex { $0.kind == .rectangle && $0.rect.contains(bounds) }
    frameIndex = frame
    let contents = shapes.enumerated().compactMap { i, shape in i == frame ? nil : shape }
    let orderedX = contents.sorted { $0.x < $1.x }
    let orderedY = contents.sorted { $0.y < $1.y }
    let xGaps = zip(orderedX, orderedX.dropFirst()).map { $1.x - $0.rect.maxX }
    let yGaps = zip(orderedY, orderedY.dropFirst()).map { $1.y - $0.rect.maxY }
    let text = shapes.first { $0.kind == .text }
    let background = shapes.first { $0.kind != .text }
    _buttonLabel = State(initialValue: background?.name ?? "")
    canMakeButton = (shapes.count == 1 && background != nil) || shapes.count == 2 && text != nil && background != nil
    let button =
      canMakeButton && text != nil && background!.rect.contains(CGPoint(x: text!.rect.midX, y: text!.rect.midY))
    let row = !xGaps.isEmpty && xGaps.allSatisfy { $0 >= 0 }
    let column = yGaps.allSatisfy { $0 >= 0 }
    let suggested =
      button ? "Button" : (row && !column ? "Row" : column ? "Column" : row ? "Row" : "Overlay")
    _layout = State(initialValue: suggested)
    let gaps = (suggested == "Row" ? xGaps : yGaps).sorted()
    let gap = gaps.isEmpty ? 0 : gaps[gaps.count / 2]
    _gap = State(
      initialValue: gap > 0
        ? spacing.keys.sorted().min { abs(spacing[$0]! - gap) < abs(spacing[$1]! - gap) } ?? "" : ""
    )
  }
  private var spec: [String: Any] {
    var result: [String: Any] = ["layout": layout, "gap": gap, "layers": mapped.map(\.payload), "label": buttonLabel]
    if !keepRectangle, layout != "Button", let frameIndex { result["frame"] = frameIndex }
    return result
  }
  private var valid: Bool {
    name.range(of: "^[A-Z][A-Za-z0-9]*$", options: .regularExpression) != nil &&
      !(layout == "Button" && mapped.count == 1 && buttonLabel.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty) &&
      !mapped.isEmpty && !mapped.contains { $0.color.isEmpty || ($0.shape.kind == .text && $0.typography.isEmpty) }
  }
  private var primitiveOptions: [String] {
    ["Row", "Column", "Overlay"] + (canMakeButton ? ["Button"] : [])
  }
  private func primitiveName(_ value: String) -> String {
    ["Row": "HStack", "Column": "VStack", "Overlay": "ZStack"][value] ?? value
  }
  private func selectPrimitive(_ value: String) {
    keepRectangle = false
    layout = value
  }
  private var componentType: Binding<String> {
    Binding(get: { layout }, set: selectPrimitive)
  }
  private var rectangleType: Binding<String> {
    Binding(get: { keepRectangle ? "Rectangle" : layout }, set: { value in
      if value == "Rectangle" {
        keepRectangle = true
        if layout == "Button" { layout = "Overlay" }
      } else { selectPrimitive(value) }
    })
  }
  var body: some View {
    VStack(alignment: .leading, spacing: 14) {
      Text("Create Loom component").font(.title2.bold())
      TextField("Component name", text: $name).textFieldStyle(.roundedBorder)
      Picker("Component type", selection: componentType) {
        ForEach(primitiveOptions, id: \.self) { Text(primitiveName($0)).tag($0) }
      }.pickerStyle(.segmented)
      if layout == "Button" && mapped.count == 1 {
        TextField("Button label", text: $buttonLabel).textFieldStyle(.roundedBorder)
      }
      if ["Row", "Column"].contains(layout) {
        Picker("Gap", selection: $gap) {
          Text("None").tag("")
          ForEach(spacing.keys.sorted { spacing[$0]! < spacing[$1]! }, id: \.self) {
            Text("\($0) · \(Int(spacing[$0]!)) pt").tag($0)
          }
        }
      }
      Divider()
      ScrollView {
        VStack(alignment: .leading, spacing: 14) {
          ForEach($mapped) { $layer in
            VStack(alignment: .leading, spacing: 5) {
              if let frameIndex, mapped[frameIndex].id == layer.id {
                HStack {
                  Label(layer.shape.name, systemImage: layer.shape.kind.icon)
                  Image(systemName: "arrow.right").foregroundStyle(.secondary)
                  Picker("Convert " + layer.shape.name + " to", selection: rectangleType) {
                    ForEach(primitiveOptions, id: \.self) { Text(primitiveName($0)).tag($0) }
                    Divider()
                    Text("Keep rectangle as child").tag("Rectangle")
                  }.labelsHidden().fixedSize()
                }.font(.headline)
              } else {
                Label(layer.shape.name, systemImage: layer.shape.kind.icon).font(.headline)
              }
              HStack {
                Circle().fill(Color(nsColor: NSColor(loomHex: layer.shape.fill))).frame(
                  width: 14, height: 14)
                Image(systemName: "arrow.right").foregroundStyle(.secondary)
                Circle().fill(Color(nsColor: NSColor(loomHex: colors[layer.color] ?? "#000000")))
                  .frame(width: 14, height: 14)
                Picker("Color token", selection: $layer.color) {
                  ForEach(colors.keys.sorted(), id: \.self) { Text($0).tag($0) }
                }.labelsHidden()
                if layer.shape.kind == .text {
                  Picker("Text style", selection: $layer.typography) {
                    ForEach(typography.keys.sorted(), id: \.self) { Text($0).tag($0) }
                  }
                } else {
                  Picker("Radius", selection: $layer.radius) {
                    Text("None").tag("")
                    ForEach(radius.keys.sorted(), id: \.self) { Text($0).tag($0) }
                  }
                }
              }
              if layer.shape.kind == .ellipse {
                Text("Ellipse uses the selected rounded-view radius.").font(.caption)
              }
              if layer.shape.strokeWidth > 0 {
                Text("The stroke stays in the prototype.").font(.caption)
              }
            }
          }
        }.frame(maxWidth: .infinity, alignment: .leading)
      }.frame(maxHeight: 260)
      if let error = studio.createError {
        Text(error).foregroundStyle(.red).textSelection(.enabled)
      }
      HStack {
        if !studio.remote {
          Button("Preview source…") {
            studio.send(["op": "previewPromotion", "name": name, "promotion": spec])
          }.disabled(!valid || studio.busy)
        }
        Spacer()
        Button("Cancel") { dismiss() }.disabled(studio.busy)
        Button("Create Component") {
          guard let revision = studio.revision else { return }
          studio.send([
            "op": "create", "name": name, "revision": revision,
            "owner": studio.state?.selected ?? "", "promotion": spec,
          ])
        }.keyboardShortcut(.defaultAction).disabled(!valid || studio.busy)
      }
    }.padding(22).frame(width: 540)
      .sheet(isPresented: Binding(get: { studio.promotionSource != nil }, set: { if !$0 { studio.promotionSource = nil } })) {
        VStack(alignment: .leading, spacing: 12) {
          Label("Add " + name + ".loom.tsx", systemImage: "doc.badge.plus").font(.headline)
          ScrollView([.vertical, .horizontal]) {
            Text(studio.promotionSource ?? "").font(.system(.body, design: .monospaced)).textSelection(.enabled)
          }
          Button("Done") { studio.promotionSource = nil }.keyboardShortcut(.defaultAction)
        }.padding(18).frame(width: 620, height: 420)
      }.onDisappear { studio.promotionSource = nil }
  }
}
