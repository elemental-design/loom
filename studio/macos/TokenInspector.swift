import AppKit
import SwiftUI

struct TokenCopy: View {
  let text: String
  let label: String
  var icon = "doc.on.doc"
  var title = false
  @ViewState private var copied = false
  var body: some View {
    Button {
      copyTokenText(text)
      copied = true
    } label: {
      HStack(spacing: 5) {
        Image(systemName: copied ? "checkmark" : icon)
        if title { Text(copied ? "Copied" : label) }
      }.contentShape(Rectangle())
    }.buttonStyle(.plain).help(label).accessibilityLabel(label)
      .onChange(of: text) { _, _ in copied = false }
      .task(id: copied) {
        if copied { try? await Task.sleep(for: .seconds(1.3)); if !Task.isCancelled { copied = false } }
      }
  }
}

struct TokenSwatch: View {
  let hex: String
  var height: CGFloat = 110
  private var foreground: Color {
    guard let rgb = NSColor.tokenHex(hex).usingColorSpace(.sRGB) else { return .primary }
    func linear(_ v: CGFloat) -> CGFloat {
      let x = v * rgb.alphaComponent + 0.88 * (1 - rgb.alphaComponent)
      return x <= 0.04045 ? x / 12.92 : pow((x + 0.055) / 1.055, 2.4)
    }
    let light = linear(rgb.redComponent) * 0.2126 + linear(rgb.greenComponent) * 0.7152 + linear(rgb.blueComponent) * 0.0722
    return light > 0.179 ? .black : .white
  }
  var body: some View {
    ZStack(alignment: .bottomLeading) {
      if hex.count == 9 {
        Canvas { context, size in
          context.fill(Path(CGRect(origin: .zero, size: size)), with: .color(.white))
          for i in 0..<Int(ceil(size.width / 12)) {
            for j in 0..<Int(ceil(size.height / 12)) where (i+j).isMultiple(of: 2) {
              context.fill(Path(CGRect(x: i * 12, y: j * 12, width: 12, height: 12)), with: .color(Color(white: 0.82)))
            }
          }
        }
      }
      Color(nsColor: .tokenHex(hex))
      HStack {
        Text(hex.uppercased()).font(.system(size: 13, weight: .medium, design: .monospaced)).textSelection(.enabled)
        Spacer()
        TokenCopy(text: hex, label: "Copy hex value")
      }.padding(13).foregroundStyle(foreground)
    }.frame(height: height).clipShape(RoundedRectangle(cornerRadius: 11))
      .overlay(RoundedRectangle(cornerRadius: 11).strokeBorder(Color.primary.opacity(0.10)))
  }
}

struct TokenMetric: View {
  let item: TokenItem
  var body: some View {
    if let hex = item.hex { TokenSwatch(hex: hex) }
    else {
      VStack(spacing: 8) {
        if item.kind == "typography" || item.kind == "fontWeight" || item.kind == "fontFamily" {
          Text("Aa Gg 09").font(.system(size: min(45, max(22, item.measure ?? 32)),
            weight: (item.weight ?? 400) >= 600 ? .bold : .regular)).lineLimit(1).minimumScaleFactor(0.55)
        } else if item.radius {
          RoundedRectangle(cornerRadius: min(28, max(0, item.measure ?? 8)))
            .fill(TokenInk.highlight).overlay(RoundedRectangle(cornerRadius: min(28, max(0, item.measure ?? 8)))
              .stroke(TokenInk.active, lineWidth: 1.5)).frame(width: 92, height: 56)
        } else if item.kind == "dimension" || item.kind == "spacing" {
          HStack(spacing: 0) {
            RoundedRectangle(cornerRadius: 5).fill(TokenInk.active.opacity(0.24))
            VStack(spacing: 0) {
              TokenInk.active.frame(height: 1)
              TokenInk.active.opacity(0.12)
              TokenInk.active.frame(height: 1)
            }.frame(width: max(1, min(90, item.measure ?? 24)))
            RoundedRectangle(cornerRadius: 5).fill(TokenInk.active.opacity(0.24))
          }.frame(width: 158, height: 42)
        } else {
          Image(systemName: item.kind == "duration" ? "timer" : "point.3.connected.trianglepath.dotted")
            .font(.title).foregroundStyle(TokenInk.active)
        }
        Text(item.summary).font(.system(size: 12, design: .monospaced)).textSelection(.enabled)
      }.frame(maxWidth: .infinity, minHeight: 110).background(TokenInk.sidebar, in: RoundedRectangle(cornerRadius: 10))
    }
  }
}

struct TokenInspector: View {
  #if STUDIO_BENCHMARK
    static var pathForCheck: String?
  #endif
  @ObservedObject var studio: Studio
  let token: LibraryToken
  let index: TokenIndex
  let ready, canGoBack: Bool
  let back, edit: () -> Void
  let follow: (String) -> Void
  let graph: () -> Void
  @ViewState private var showSource = false
  private var label: String { token.type == "fontWeight" ? "Font weight" : token.type.capitalized }
  private var contrast: [TokenCatalog.Contrast] {
    guard let binding = token.binding, binding.hasPrefix("colors.") else { return [] }
    let role = String(binding.dropFirst(7))
    return studio.tokens?.contrast.filter { $0.foreground == role || $0.background == role } ?? []
  }

  var body: some View {
    VStack(spacing: 0) {
      HStack(spacing: 10) {
        if canGoBack {
          Button(action: back) { Image(systemName: "chevron.left") }.buttonStyle(.plain)
            .help("Previous token").keyboardShortcut("[")
        }
        TokenHeading(label)
        Spacer()
        TokenCopy(text: "{" + token.path + "}", label: "Copy reference", icon: "link")
        Button(action: edit) {
          Label("Edit", systemImage: "pencil").font(.system(size: 12, weight: .medium))
            .padding(.horizontal, 10).frame(height: 26).background(TokenInk.highlight, in: RoundedRectangle(cornerRadius: 6))
        }.buttonStyle(.plain).foregroundStyle(TokenInk.active).disabled(!ready || !token.editable)
          .help(token.editable ? "Edit, rename or delete" : "Edit the inherited definition at its source")
      }.padding(.horizontal, 16).frame(height: 49)
      ScrollViewReader { reader in
        ScrollView {
          VStack(alignment: .leading, spacing: 15) {
            Text(token.path).font(.system(size: 17, weight: .semibold)).textSelection(.enabled)
              .fixedSize(horizontal: false, vertical: true).id("top")
            if TokenCompositeSample.supported(token.type) {
              TokenCompositeSample(type: token.type, value: token.value, rootFontSize: studio.tokens?.library?.rootFontSize)
            } else if let offset = index.byID[token.path] { TokenMetric(item: index.items[offset]) }
            if let description = token.description, !description.isEmpty {
              Text(description).font(.system(size: 13)).lineSpacing(2).textSelection(.enabled)
            }
            if let team = token.team {
              Label(team, systemImage: "person.2").font(.system(size: 12, weight: .medium))
                .foregroundStyle(TokenInk.secondary).textSelection(.enabled)
                .help(token.assignedTeam.isEmpty ? "Team inherited from the group" : "Team assigned to this token")
            }
            if let modifier = token.modifier?.object {
              let op = modifier["type"]?.text ?? ""
              let fields = ["value", "color", "space"].compactMap { modifier[$0]?.text }
              Button(action: graph) {
                Label(([op.capitalized] + fields).joined(separator: " · "), systemImage: "function")
                  .font(.system(size: 12, weight: .medium)).foregroundStyle(TokenInk.active)
              }.buttonStyle(.plain).help("Explore modifier inputs")
            }
            if token.isDeprecated {
              Label(token.deprecated == .bool(true) ? "Deprecated" : (token.deprecated?.text ?? "Deprecated"),
                systemImage: "exclamationmark.triangle").foregroundStyle(.orange)
            }
            if token.sourceOnly { Label("Reference only", systemImage: "link").foregroundStyle(TokenInk.secondary) }
            if token.origin != token.path { links("Inherited from", [token.origin]) }
            links("References", token.references)
            links("Used by", token.dependents)
            components
            let contrast = self.contrast
            if !contrast.isEmpty {
              TokenInk.rule.frame(height: 1)
              VStack(alignment: .leading, spacing: 9) {
                TokenHeading("Contrast")
                ForEach(Array(contrast.enumerated()), id: \.offset) { _, pair in contrastRow(pair) }
              }
            }
            TokenInk.rule.frame(height: 1)
            provenance
            DisclosureGroup("Source & resolved values", isExpanded: $showSource) {
              if showSource {
                VStack(alignment: .leading, spacing: 12) {
                  code("Source", jsonText(token.raw, pretty: true))
                  if token.raw != token.value { code("Resolved", jsonText(token.value, pretty: true)) }
                  if let metadata = token.extensions { code("Extensions", jsonText(metadata, pretty: true)) }
                }.padding(.top, 10)
              }
            }.font(.system(size: 12, weight: .medium))
          }.frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 17).padding(.bottom, 22)
        }.onChange(of: token.path) { _, _ in
          showSource = false
          reader.scrollTo("top", anchor: .top)
        }
      }
    }.font(.system(size: 12)).background(TokenInk.background)
    #if STUDIO_BENCHMARK
    .onChange(of: token.path, initial: true) { _, path in Self.pathForCheck = path }
    #endif
  }
  @ViewBuilder private var components: some View {
    if !token.uses.isEmpty {
      VStack(alignment: .leading, spacing: 7) {
        TokenHeading("Components")
        ForEach(token.uses.prefix(5), id: \.self) { name in
          let location = token.binding.flatMap { studio.tokens?.previewLocations?[$0]?[name] }
          Button {
            if let location {
              studio.mode = .canvas
              studio.select(location.component, location.index, selecting: location.path)
            } else if let component = studio.state?.components.first(where: { $0.name == name }) {
              studio.mode = .canvas
              studio.select(component.id, 0)
            }
          } label: {
            HStack(spacing: 8) {
              Image(systemName: "square.grid.2x2").foregroundStyle(TokenInk.active)
              Text(name).lineLimit(1)
              Spacer()
              Image(systemName: "arrow.up.right").font(.caption).foregroundStyle(TokenInk.secondary)
            }.contentShape(Rectangle()).frame(minHeight: 22)
          }.buttonStyle(.plain).disabled(studio.busy)
            .help(location == nil ? "Open component" : "Open matching layer in its fixture")
        }
        if token.uses.count > 5 { Button("All \(token.uses.count) components", action: graph).buttonStyle(.link) }
      }
    }
  }
  private var provenance: some View {
    VStack(alignment: .leading, spacing: 7) {
      TokenHeading("Defined in")
      Label(token.set, systemImage: "square.stack").font(.system(size: 12, weight: .medium))
      Text(token.file).font(.system(size: 11, design: .monospaced)).foregroundStyle(TokenInk.secondary)
        .lineLimit(2).truncationMode(.middle).textSelection(.enabled)
      if !token.overrides.isEmpty { Text("Overrides " + token.overrides.joined(separator: ", ")).foregroundStyle(TokenInk.secondary) }
      if let binding = token.binding { code("App key", binding) }
      ForEach(index.notes[token.path] ?? [], id: \.message) { note in Text(note.message).foregroundStyle(TokenInk.secondary) }
    }
  }
  private func code(_ name: String, _ detail: String) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      HStack {
        TokenHeading(name)
        Spacer()
        TokenCopy(text: detail, label: "Copy " + name.lowercased())
      }
      Text(detail).font(.system(size: 11, design: .monospaced)).textSelection(.enabled)
    }.padding(.top, 5)
  }
  @ViewBuilder private func links(_ title: String, _ paths: [String]) -> some View {
    if !paths.isEmpty {
      VStack(alignment: .leading, spacing: 7) {
        HStack {
          TokenHeading(title)
          Spacer()
          if title == "References" { Button("Graph", action: graph).buttonStyle(.plain).foregroundStyle(TokenInk.active) }
        }
        ForEach(paths.prefix(4), id: \.self) { path in
          Button { follow(path) } label: {
            HStack(spacing: 7) {
              if let i = index.byID[path], let hex = index.items[i].hex {
                RoundedRectangle(cornerRadius: 4).fill(Color(nsColor: .tokenHex(hex)))
                  .overlay(RoundedRectangle(cornerRadius: 4).strokeBorder(Color.primary.opacity(0.12)))
                  .frame(width: 17, height: 17)
              } else { Image(systemName: "link").foregroundStyle(TokenInk.active).frame(width: 17) }
              Text(path).font(.system(size: 12, weight: .medium)).lineLimit(1).truncationMode(.middle)
              Spacer(minLength: 0)
              Image(systemName: "chevron.right").font(.system(size: 9, weight: .semibold)).foregroundStyle(TokenInk.secondary)
            }.padding(.horizontal, 9).frame(height: 34)
              .background(TokenInk.sidebar, in: RoundedRectangle(cornerRadius: 7))
          }.buttonStyle(.plain).help("Inspect " + path)
        }
        if paths.count > 4 { Button("See all \(paths.count)", action: graph).buttonStyle(.link) }
      }
    }
  }
  private func contrastRow(_ pair: TokenCatalog.Contrast) -> some View {
    let partners = studio.state?.colors ?? studio.emptyProject?.colors ?? [:]
    let other = "colors." + (token.binding == "colors." + pair.foreground ? pair.background : pair.foreground)
    let passing = (pair.ratio ?? 0) >= pair.minimum
    return Button {
      if let path = index.byBinding[other] { follow(path) }
    } label: {
      HStack(spacing: 8) {
        if let fg = partners[pair.foreground], let bg = partners[pair.background] {
          Text("Aa").font(.system(size: 12, weight: .semibold)).foregroundStyle(Color(nsColor: .tokenHex(fg)))
            .frame(width: 31, height: 26).background(Color(nsColor: .tokenHex(bg)), in: RoundedRectangle(cornerRadius: 5))
            .overlay(RoundedRectangle(cornerRadius: 5).strokeBorder(Color.primary.opacity(0.12)))
        }
        Text(String(other.dropFirst(7))).lineLimit(1).truncationMode(.middle)
        Spacer(minLength: 2)
        Text(pair.ratio.map { String(format: "%.2f:1", $0) } ?? "Unknown")
          .font(.system(size: 11, weight: .semibold).monospacedDigit())
        Image(systemName: passing ? "checkmark.circle.fill" : "exclamationmark.circle.fill")
          .foregroundStyle(passing ? .green : .red)
      }.contentShape(Rectangle())
    }.buttonStyle(.plain).help(pair.foreground + " on " + pair.background + " · Minimum " + pair.minimum.formatted() + ":1")
  }
}
