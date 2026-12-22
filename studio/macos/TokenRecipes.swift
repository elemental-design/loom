import SwiftUI

enum TokenOperationKind {
  static let spaces = ["srgb", "hsl", "p3", "lch"]
  static func spaceName(_ id: String) -> String { id == "srgb" ? "sRGB" : id.uppercased() }
  static func supported(_ type: String) -> [String] {
    if type == "color" { return ["tone", "lighten", "darken", "mix", "alpha"] }
    if ["dimension", "duration", "number"].contains(type) { return ["scale"] }
    return []
  }
  static func title(_ op: String) -> String {
    switch op {
    case "tone": return "HCT tone"
    case "scale": return "Multiply"
    case "": return "None"
    default: return op.capitalized
    }
  }
  static func vendor(_ op: String) -> Bool { ["lighten", "darken", "mix", "alpha"].contains(op) }

  static func draft(_ op: String) -> Value? {
    guard !op.isEmpty else { return nil }
    var data: [String: Value] = ["type": .string(op),
      "value": .string(op == "tone" ? "50" : op == "scale" ? "2" : "0.5")]
    if vendor(op) {
      data["space"] = .string("srgb")
      data["format"] = .string("hex")
    }
    if op == "mix" { data["color"] = .string("#FFFFFF") }
    return .object(data)
  }
}

struct TokenModifierFields: View {
  let index: TokenIndex
  let path, type: String
  @Binding var modifier: Value?

  private var operation: String { modifier?.object?["type"]?.text ?? "" }
  private func field(_ key: String) -> Binding<String> {
    Binding(get: { modifier?.object?[key]?.text ?? "" }, set: {
      var data = modifier?.object ?? [:]
      data[key] = .string($0)
      modifier = .object(data)
    })
  }
  var body: some View {
    let choices = TokenOperationKind.supported(type)
    if !choices.isEmpty {
      VStack(alignment: .leading, spacing: 10) {
        HStack(spacing: 10) {
          TokenHeading("Modifier")
          Spacer()
          Picker("Modifier", selection: Binding(get: { operation }, set: { modifier = TokenOperationKind.draft($0) })) {
            ForEach([""] + choices, id: \.self) { Text(TokenOperationKind.title($0)).tag($0) }
          }.labelsHidden().frame(width: 132)
          if TokenOperationKind.vendor(operation) {
            Picker("Color space", selection: field("space")) {
              ForEach(TokenOperationKind.spaces, id: \.self) { Text(TokenOperationKind.spaceName($0)).tag($0) }
            }.labelsHidden().pickerStyle(.segmented).fixedSize()
              .help("Interpolation space. The calculated token is sRGB.")
          }
        }
        if !operation.isEmpty {
          VStack(alignment: .leading, spacing: 7) {
            HStack {
              let title = operation == "tone" ? "Tone" : operation == "scale" ? "Factor" : "Amount"
              Text(title).foregroundStyle(TokenInk.secondary).frame(width: 105, alignment: .leading)
              TextField(title, text: field("value")).font(.system(size: 12, design: .monospaced))
              TokenReferenceMenu(type: "number", path: path, index: index) { field("value").wrappedValue = $0.text }
            }
            if operation == "mix" {
              HStack {
                Text("Second color").foregroundStyle(TokenInk.secondary).frame(width: 105, alignment: .leading)
                TextField("Hex or {path}", text: field("color")).font(.system(size: 12, design: .monospaced))
                TokenReferenceMenu(type: "color", path: path, index: index) { field("color").wrappedValue = $0.text }
              }
            }
            Text(operation == "scale" ? "Use a unitless factor or a number token."
              : operation == "tone" ? "Choose an integer from 0 to 100 or reference a number token."
              : "Use a value from 0 to 1 or reference a number token.").foregroundStyle(.secondary).font(.caption)
          }.padding(12).background(TokenInk.sidebar, in: RoundedRectangle(cornerRadius: 9))
        }
      }
    }
  }
}

struct TokenRecipeEditor: View {
  @ObservedObject var studio: Studio
  let library: TokenLibraryInfo
  let index: TokenIndex
  let input: LibraryToken
  let revision: String
  let back: () -> Void
  private struct Step: Equatable, Identifiable {
    let id = UUID()
    var name, value: String
    init(_ name: String, _ value: String) { self.name = name; self.value = value }
  }
  @ViewState private var steps: [Step]
  @ViewState private var operation: String
  @ViewState private var group: String
  @ViewState private var source: String
  @ViewState private var space = "srgb"
  @ViewState private var color = "#FFFFFF"
  @ViewState private var memory: [String: [Step]] = [:]

  private static func defaults(_ op: String) -> [Step] {
    switch op {
    case "tone": return [10, 25, 40, 55, 70, 85, 95].map { Step(String($0), String($0)) }
    case "scale": return [Step("xs", "0.5"), Step("sm", "1"), Step("md", "2"), Step("lg", "3"), Step("xl", "4")]
    default: return [10, 20, 40, 60, 80].map { Step(String($0), String(Double($0) / 100)) }
    }
  }

  init(studio: Studio, library: TokenLibraryInfo, index: TokenIndex, input: LibraryToken, revision: String,
    back: @escaping () -> Void) {
    self.studio = studio
    self.library = library
    self.index = index
    self.input = input
    self.revision = revision
    self.back = back
    let op = TokenOperationKind.supported(input.type).first ?? ""
    _operation = State(initialValue: op)
    _steps = State(initialValue: Self.defaults(op))
    let label = String(input.path.split(separator: ".").last(where: { $0 != "$root" }) ?? "value")
    _group = State(initialValue: (input.type == "color" ? "palette." : "scale.") + label + "Steps")
    _source = State(initialValue: library.uniqueSources.first(where: { $0.editable && $0.status == "enabled" })?.id ?? "")
  }

  private var recipe: [String: Any] {
    guard let layer = library.uniqueSources.first(where: { $0.id == source }) else { return [:] }
    var data: [String: Any] = ["action": "generate", "path": input.path, "operation": operation, "to": group,
      "file": layer.file, "set": layer.set, "steps": steps.map { ["name": $0.name, "value": $0.value] }]
    if let slot = layer.slot { data["slot"] = slot }
    if TokenOperationKind.vendor(operation) { data["space"] = space }
    if operation == "mix" { data["color"] = color }
    return data
  }
  private var preview: [RecipeOutput] { studio.recipePreview ?? [] }

  var body: some View {
    TokenRecipeSheet(studio: studio, library: library, revision: revision, back: back,
      heading: "Generate linked tokens", recipe: recipe, count: steps.count) {
      controls
    }
  }

  private var controls: some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: 12) {
        VStack(alignment: .leading, spacing: 9) {
          TokenHeading("Input")
          HStack {
            if let hex = input.hex {
              RoundedRectangle(cornerRadius: 6).fill(Color(nsColor: .tokenHex(hex))).frame(width: 27, height: 27)
            }
            VStack(alignment: .leading, spacing: 2) {
              Text(input.path).fontWeight(.medium).lineLimit(1).truncationMode(.middle).help(input.path)
              Text(input.summary).font(.system(size: 11, design: .monospaced)).foregroundStyle(TokenInk.secondary)
            }
          }.frame(height: 32)
        }.frame(width: 174, alignment: .leading)
        Image(systemName: "arrow.right").foregroundStyle(TokenInk.active)
        VStack(alignment: .leading, spacing: 9) {
          TokenHeading("Operation")
          Picker("Operation", selection: $operation) {
            ForEach(TokenOperationKind.supported(input.type), id: \.self) { Text(TokenOperationKind.title($0)).tag($0) }
          }.labelsHidden().frame(height: 32)
            .onChange(of: operation) { before, after in
              memory[before] = steps
              steps = memory[after] ?? Self.defaults(after)
            }
        }.frame(width: 135, alignment: .leading)
        Image(systemName: "arrow.right").foregroundStyle(TokenInk.active)
        VStack(alignment: .leading, spacing: 9) {
          TokenHeading("Output preview")
          strip
        }
      }.padding(18).background(TokenInk.sidebar)
      Divider()
      HStack(spacing: 18) {
        TextField("Output group", text: $group).textFieldStyle(.roundedBorder)
        Picker("Set", selection: $source) {
          ForEach(library.uniqueSources.filter { $0.editable && $0.status == "enabled" }) { layer in
            Text(layer.title + " · " + layer.file).tag(layer.id)
          }
        }.frame(width: 340)
      }.padding(.horizontal, 18).padding(.vertical, 12)
      if TokenOperationKind.vendor(operation) {
        HStack(spacing: 12) {
          Picker("Space", selection: $space) {
            ForEach(TokenOperationKind.spaces, id: \.self) { Text(TokenOperationKind.spaceName($0)).tag($0) }
          }.pickerStyle(.segmented).fixedSize()
            .help("Interpolation space. The calculated token is sRGB.")
          if operation == "mix" {
            TextField("Mix color or reference", text: $color).textFieldStyle(.roundedBorder)
            TokenReferenceMenu(type: "color", path: input.path, index: index) { color = $0.text }
          }
        }.padding(.horizontal, 18).padding(.bottom, 10)
      }
      HStack(spacing: 10) {
        TokenHeading("Output name").frame(width: 230, alignment: .leading)
        TokenHeading(operation == "tone" ? "Tone · 0 to 100" : operation == "scale" ? "Factor" : "Amount · 0 to 1")
          .frame(width: 165, alignment: .leading)
        TokenHeading("Result")
        Spacer()
        Button {
          steps.append(Step("step" + String(steps.count + 1), operation == "tone" ? "50" : "1"))
        } label: { Label("Add step", systemImage: "plus") }
          .disabled(steps.count >= 256).buttonStyle(.plain).foregroundStyle(TokenInk.active)
      }.padding(.horizontal, 19).padding(.vertical, 7)
      TokenInk.rule.frame(height: 1)
      ScrollView {
        LazyVStack(spacing: 1) {
          ForEach($steps) { $step in
            HStack(spacing: 10) {
              TextField("Name", text: $step.name).frame(width: 230)
              HStack(spacing: 4) {
                TextField("Amount", text: $step.value)
                TokenReferenceMenu(type: "number", path: input.path, index: index) { step.value = $0.text }
              }.frame(width: 165)
              if let output = preview.first(where: { $0.path == group + "." + step.name }) {
                if let hex = output.hex {
                  RoundedRectangle(cornerRadius: 5).fill(Color(nsColor: .tokenHex(hex)))
                    .overlay(RoundedRectangle(cornerRadius: 5).strokeBorder(Color.primary.opacity(0.13)))
                    .frame(width: 25, height: 22)
                }
                Text(output.summary).font(.system(size: 12, design: .monospaced))
                  .lineLimit(1).help(output.path).textSelection(.enabled)
              } else { Text("—").foregroundStyle(TokenInk.secondary) }
              Spacer(minLength: 0)
              Button { let id = step.id; steps.removeAll { $0.id == id } } label: { Image(systemName: "minus.circle") }
                .buttonStyle(.plain).foregroundStyle(TokenInk.secondary).disabled(steps.count == 1).help("Remove step")
            }.textFieldStyle(.roundedBorder).padding(.horizontal, 19).frame(height: 34)
          }
        }.padding(.vertical, 5)
      }.frame(maxHeight: .infinity)
    }.font(.system(size: 12))
  }

  private var strip: some View {
    let high = max(1, preview.compactMap { ($0.value.object?["value"] ?? $0.value).number }.map(abs).max() ?? 1)
    return HStack(alignment: .bottom, spacing: 1) {
      if preview.isEmpty {
        Text(studio.recipeError == nil ? "Calculating…" : "Check the inputs")
          .font(.callout).foregroundStyle(TokenInk.secondary)
          .frame(maxWidth: .infinity, maxHeight: .infinity)
      } else {
        ForEach(preview) { output in
          if let hex = output.hex {
            Color(nsColor: .tokenHex(hex)).help(output.path + "  " + output.summary)
          } else {
            let number = abs((output.value.object?["value"] ?? output.value).number ?? 0)
            TokenInk.active.opacity(0.75).frame(height: max(1, 32 * number / high)).help(output.path + "  " + output.summary)
          }
        }
      }
    }.frame(maxWidth: .infinity).frame(height: 32).background(TokenInk.background)
      .clipShape(RoundedRectangle(cornerRadius: 6))
      .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(Color.primary.opacity(0.08)))
  }
}

struct TokenRecipeSheet<Content: View>: View {
  @ObservedObject var studio: Studio
  let library: TokenLibraryInfo
  let revision: String
  let back: () -> Void
  let heading: String
  let recipe: [String: Any]
  let count: Int
  @ViewBuilder let controls: () -> Content
  @ViewState private var proposal: [String: Any]?

  private var stale: Bool { studio.revision != revision }
  private var preview: [RecipeOutput] { studio.recipePreview ?? [] }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack {
        Button {
          if studio.tokenReview == nil { back() }
          else { studio.tokenReview = nil; studio.tokenError = nil }
        } label: { Image(systemName: "chevron.left") }.help("Back").keyboardShortcut(.cancelAction).disabled(studio.busy && proposal != nil)
        Text(studio.tokenReview == nil ? heading : "Review library changes")
          .font(.system(size: 17, weight: .semibold))
        Spacer()
        Text(library.axes.compactMap { library.context[$0.name] }.joined(separator: "  ·  "))
          .foregroundStyle(TokenInk.secondary).lineLimit(1)
      }.padding(16)
      Divider()
      if let review = studio.tokenReview, let proposal {
        LibraryImpact(review: review).padding(18)
        footer {
          Button("Apply changes") {
            studio.send(["op": "libraryEdit", "revision": revision, "edits": [proposal], "apply": review.id])
          }.disabled(stale || studio.busy).keyboardShortcut(.defaultAction)
        }
      } else {
        controls()
        footer {
          Button("Review \(count) " + (count == 1 ? "output" : "outputs")) {
            proposal = recipe
            studio.tokenError = nil
            studio.send(["op": "libraryEdit", "revision": revision, "edits": [recipe]])
          }.disabled(stale || studio.busy || studio.recipeRequest != nil || count == 0 || recipe.isEmpty || preview.count != count || studio.recipeError != nil)
            .keyboardShortcut(.defaultAction)
        }
      }
    }.background(TokenInk.background)
      .modifier(TokenValuePreview(studio: studio, revision: revision, draft: recipe))
      .onDisappear { studio.tokenReview = nil; studio.tokenError = nil }
  }

  private func footer<Action: View>(@ViewBuilder action: () -> Action) -> some View {
    VStack(spacing: 0) {
      Divider()
      HStack(spacing: 12) {
        if stale {
          Text("The project changed. Close this sheet and review again.").foregroundStyle(.orange)
        } else if studio.recipeRequest != nil {
          Label("Updating preview…", systemImage: "arrow.triangle.2.circlepath").font(.callout).foregroundStyle(TokenInk.secondary)
        } else if let error = studio.tokenError ?? studio.recipeError {
          ScrollView { Text(error).font(.callout).textSelection(.enabled).foregroundStyle(.red)
            .frame(maxWidth: .infinity, alignment: .leading) }.frame(maxHeight: 55)
        } else {
          Label("Linked outputs follow their inputs in every context.", systemImage: "link")
            .font(.callout).foregroundStyle(TokenInk.secondary)
        }
        Spacer(minLength: 0)
        action()
      }.padding(.horizontal, 18).frame(minHeight: 56)
    }
  }
}

struct TokenValuePreview: ViewModifier {
  @ObservedObject var studio: Studio
  let revision: String
  let draft: [String: Any]
  private var signature: Data? { try? JSONSerialization.data(withJSONObject: draft, options: .sortedKeys) }

  func body(content: Content) -> some View {
    content.task(id: signature) {
      guard studio.hasLocalWorker else { return }
      studio.recipeError = nil
      studio.tokenError = nil
      guard !draft.isEmpty && studio.revision == revision else {
        studio.recipeRequest = nil
        studio.recipePreview = nil
        return
      }
      // Never clear a good preview between slider events. Superseded
      // responses are discarded by the worker request identifier.
      let id = UUID().uuidString
      studio.recipeRequest = id
      try? await Task.sleep(for: .milliseconds(80))
      guard !Task.isCancelled, studio.recipeRequest == id, studio.revision == revision else { return }
      studio.send(["op": "libraryPreview", "revision": revision, "edits": [draft]], requestID: id)
    }.onDisappear {
      studio.recipeRequest = nil
      studio.recipePreview = nil
      studio.recipeError = nil
    }
  }
}
