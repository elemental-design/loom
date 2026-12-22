import SwiftUI

struct TokenGraph: View {
  @ObservedObject var studio: Studio
  let library: TokenLibraryInfo
  let index: TokenIndex
  let initial, revision: String
  @ViewState private var generating: LibraryToken?
  @ViewState private var building: LibraryToken?
  @ViewState private var original: TokenGraphRevision?
  let close: () -> Void
  let inspect: (String) -> Void
  @ViewState private var trail: [String] = []
  @ViewState private var query = ""
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  private var focus: String { trail.last ?? initial }
  private var center: LibraryToken? { index.byID[focus].map { index.library[$0] } }
  private func follow(_ name: String) {
    guard name != focus, index.byID[name] != nil else { return }
    query = ""
    if name == initial { trail = [] }
    else if let i = trail.firstIndex(of: name) { trail = Array(trail.prefix(i + 1)) }
    else { trail.append(name) }
  }
  private func openComponent(_ name: String) {
    if let location = center?.binding.flatMap({ studio.tokens?.previewLocations?[$0]?[name] }) {
      close()
      studio.mode = .canvas
      studio.select(location.component, location.index, selecting: location.path)
    } else if let component = studio.state?.components.first(where: { $0.name == name }) {
      close()
      studio.mode = .canvas
      studio.select(component.id, 0)
    }
  }

  var body: some View {
    Group {
      if let building {
        TokenGraphBuilder(studio: studio, library: library, index: index, input: building,
          revision: revision, original: original, back: { self.building = nil; self.original = nil })
      } else if let generating {
        TokenRecipeEditor(studio: studio, library: library, index: index, input: generating,
          revision: revision, back: { self.generating = nil })
      } else { explorer }
    }.frame(width: building == nil ? 756 : 884, height: building == nil ? (generating == nil ? 508 : 555) : 578)
      .background(TokenInk.background)
  }

  private var explorer: some View {
    VStack(spacing: 0) {
      HStack(spacing: 12) {
        Button { _ = trail.popLast(); query = "" } label: { Image(systemName: "chevron.left") }
          .disabled(trail.isEmpty).help("Back").keyboardShortcut("[")
        Text("Token graph").font(.system(size: 17, weight: .semibold))
        Spacer()
        if let center, !TokenOperationKind.supported(center.type).isEmpty,
          library.uniqueSources.contains(where: { $0.editable && $0.status == "enabled" }) {
          if let source = TokenGraphRevision(focus: center.path, index: index, library: library) {
            Button("Edit graph…") { original = source; building = source.input }
              .help("Edit the saved formulas in " + source.group).disabled(studio.busy || revision != studio.revision)
          }
          Button { original = nil; building = center } label: { Label("Build graph…", systemImage: "point.3.connected.trianglepath.dotted") }
            .help("Connect operations and preview the outputs together").disabled(studio.busy || revision != studio.revision)
          Button { generating = center } label: { Label("Generate…", systemImage: "function") }
            .help("Generate a linked palette or scale").disabled(studio.busy || revision != studio.revision)
        }
        Button("Close", action: close).keyboardShortcut(.cancelAction)
        Button("Inspect token") { inspect(focus) }.buttonStyle(.borderedProminent).keyboardShortcut(.defaultAction)
      }.padding(16)
      Divider()
      if let center {
        HStack(spacing: 0) {
          TokenHeading("Inputs  ·  \(center.inputs.count)").frame(maxWidth: .infinity)
          TokenHeading("Selected token").frame(maxWidth: .infinity)
          TokenHeading("Used by  ·  \(center.dependents.count + center.uses.count)").frame(maxWidth: .infinity)
        }.padding(.top, 14)
        diagram(center).frame(height: 236).padding(.bottom, 8)
          .animation(reduceMotion ? nil : .easeOut(duration: 0.16), value: focus)
        Divider()
        HStack {
          Text("Direct connections").font(.headline)
          Spacer()
          TextField("Filter connections", text: $query).textFieldStyle(.roundedBorder).frame(width: 200)
        }.padding(.horizontal, 18).padding(.vertical, 10)
        ScrollView {
          LazyVStack(alignment: .leading, spacing: 0) {
            if center.origin != center.path { group("Inherited", names: [center.origin]) }
            group("Reference", names: center.references)
            group("Dependent", names: center.dependents)
            group("Component", names: center.uses, component: true)
            if center.inputs.isEmpty && center.dependents.isEmpty && center.uses.isEmpty {
              Text("No references or direct consumers.").foregroundStyle(.secondary).padding(18)
            }
          }
        }.frame(minHeight: 76, maxHeight: .infinity).id(focus)
      }
    }
  }

  private func group(_ label: String, names: [String], component: Bool = false) -> some View {
    let matches = query.isEmpty ? names : names.filter { $0.localizedCaseInsensitiveContains(query) }
    return ForEach(matches, id: \.self) { path in
      Button { if component { openComponent(path) } else { follow(path) } } label: {
        HStack(spacing: 12) {
          Text(label).foregroundStyle(TokenInk.secondary).frame(width: 90, alignment: .leading)
          sample(path, component: component)
          Text(path).lineLimit(1).truncationMode(.middle)
          Spacer()
          Image(systemName: component ? "arrow.up.right" : "chevron.right").font(.caption).foregroundStyle(TokenInk.secondary)
        }.font(.system(size: 12)).padding(.horizontal, 20).frame(height: 34).contentShape(Rectangle())
      }.buttonStyle(.plain).disabled(component && studio.busy)
    }
  }

  private func diagram(_ node: LibraryToken) -> some View {
    let inputs = Array(node.inputs.prefix(3))
    let used = Array(node.dependents.prefix(3))
    let controls = Array(node.uses.prefix(3 - used.count))
    let outputs = used + controls
    return ZStack {
      Canvas { context, size in
        let cx = size.width / 2, cy = size.height / 2
        for x in stride(from: 9, to: size.width, by: 15) {
          for y in stride(from: 9, to: size.height, by: 15) {
            context.fill(Path(ellipseIn: CGRect(x: x, y: y, width: 1.4, height: 1.4)), with: .color(TokenInk.secondary.opacity(0.20)))
          }
        }
        let edges = [(inputs.count, true), (outputs.count, false)]
        for (count, left) in edges {
          for i in 0..<count {
            let outer = cy + y(i, count: count)
            let start = CGPoint(x: left ? cx - 152 : cx + 100, y: left ? outer : cy)
            let end = CGPoint(x: left ? cx - 100 : cx + 152, y: left ? cy : outer)
            var path = Path()
            path.move(to: start)
            path.addCurve(to: end, control1: CGPoint(x: start.x + 27, y: start.y),
              control2: CGPoint(x: end.x - 27, y: end.y))
            context.stroke(path, with: .color(TokenInk.active.opacity(0.7)), lineWidth: 1.4)
            let tip = CGPoint(x: end.x - 2, y: end.y)
            var arrow = Path()
            arrow.move(to: CGPoint(x: tip.x - 5, y: tip.y - 3))
            arrow.addLine(to: tip)
            arrow.addLine(to: CGPoint(x: tip.x - 5, y: tip.y + 3))
            context.stroke(arrow, with: .color(TokenInk.active), lineWidth: 1.5)
          }
        }
      }.accessibilityHidden(true)
      card(focus, active: true)
      ForEach(inputs.indices, id: \.self) { i in card(inputs[i]).offset(x: -252, y: y(i, count: inputs.count)) }
      ForEach(outputs.indices, id: \.self) { i in
        card(outputs[i], component: i >= used.count).offset(x: 252, y: y(i, count: outputs.count))
      }
      if inputs.isEmpty { Text("Direct value").foregroundStyle(.secondary).offset(x: -252) }
      if outputs.isEmpty { Text("No uses").foregroundStyle(.secondary).offset(x: 252) }
    }.frame(maxWidth: .infinity, maxHeight: .infinity).background(TokenInk.sidebar)
  }
  private func y(_ i: Int, count: Int) -> CGFloat {
    (CGFloat(i) - CGFloat(count - 1) / 2) * 73
  }
  @ViewBuilder private func sample(_ name: String, component: Bool = false) -> some View {
    if !component, let i = index.byID[name], let hex = index.items[i].hex {
      RoundedRectangle(cornerRadius: 5).fill(Color(nsColor: .tokenHex(hex)))
        .overlay(RoundedRectangle(cornerRadius: 5).strokeBorder(Color.primary.opacity(0.12))).frame(width: 19, height: 19)
    } else {
      Image(systemName: component ? "square.grid.2x2" : "number").foregroundStyle(TokenInk.active).frame(width: 19)
    }
  }
  private func card(_ name: String, active: Bool = false, component: Bool = false) -> some View {
    let caption = component ? "Component" : index.byID[name].map {
      let op = index.library[$0].modifier?.object?["type"]?.text
      return (op.map { TokenOperationKind.title($0) + " · " } ?? "") + index.items[$0].summary
    } ?? ""
    return Button {
      if active { inspect(name) } else if component { openComponent(name) } else { follow(name) }
    } label: {
      HStack(spacing: 9) {
        sample(name, component: component)
        VStack(alignment: .leading, spacing: 5) {
          Text(name).font(.system(size: 12, weight: .medium)).lineLimit(1).truncationMode(.middle)
          Text(caption).font(.system(size: 11, design: .monospaced)).foregroundStyle(TokenInk.secondary).lineLimit(1)
        }
        Spacer(minLength: 0)
      }.padding(.horizontal, 11).frame(width: 200, height: 58)
        .background(TokenInk.background, in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(active ? TokenInk.active : TokenInk.rule, lineWidth: active ? 2 : 1))
        .shadow(color: Color.black.opacity(0.05), radius: 3, y: 1)
    }.buttonStyle(.plain).help(name).disabled(component && studio.busy)
  }
}
