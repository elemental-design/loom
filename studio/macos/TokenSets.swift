import SwiftUI

struct TokenSetsEditor: View {
  @ObservedObject var studio: Studio
  let organization: LibraryOrganization
  let revision: String
  @ViewState private var section = "Order"
  @ViewState private var order: [String]
  @ViewState private var setName = ""
  @ViewState private var newAxis = ""
  @ViewState private var options = ""
  @ViewState private var selected = ""
  @ViewState private var operation = "update"
  @ViewState private var name = ""
  @ViewState private var axis = ""
  @ViewState private var states: [String: String] = [:]
  @ViewState private var sources = ""
  @ViewState private var useDefault = false
  @ViewState private var proposal: [String: Any]?

  init(studio: Studio, organization: LibraryOrganization, revision: String) {
    self.studio = studio
    self.organization = organization
    self.revision = revision
    _order = State(initialValue: organization.order)
  }

  private var theme: LibraryOrganization.Theme? { organization.themes.first { $0.id == selected } }

  private func select(_ choice: String) {
    selected = choice
    operation = theme == nil ? "create" : "update"
    axis = theme?.axis ?? "theme"
    name = theme?.name ?? ""
    states = theme?.states ?? [:]
    sources = theme?.sources?.joined(separator: "\n") ?? ""
    useDefault = false
    studio.tokenError = nil
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 14) {
      Text(studio.tokenReview == nil ? "Sets and themes" : "Review library changes").font(.title2.bold())
      if let review = studio.tokenReview, let proposal {
        LibraryImpact(review: review)
        HStack {
          Button("Back") { studio.tokenReview = nil }
          Spacer()
          Button("Apply changes") {
            studio.send(["op": "libraryEdit", "revision": revision, "edits": [proposal], "apply": review.id])
          }.disabled(studio.busy || revision != studio.revision).buttonStyle(.borderedProminent)
        }
      } else {
        Picker("Manage", selection: $section) {
          Text("Resolution order").tag("Order")
          if organization.format == "tokens-studio" || !organization.themes.isEmpty {
            Text("Themes").tag("Themes")
          }
          if organization.addSet { Text("New set").tag("New") }
          if organization.format == "resolver" { Text("New modifier").tag("Modifier") }
        }.pickerStyle(.segmented).labelsHidden()
        if section == "Order" { ordering }
        if section == "Themes" { themes }
        if section == "Modifier" { newModifier }
        if section == "New" {
          TextField("Set name", text: $setName)
          Text(organization.format == "resolver"
            ? "Adds an editable inline set at the end of the resolver."
            : "Creates an empty set. Choose which themes use it in Themes.").foregroundStyle(.secondary)
        }
        HStack {
          Button("Cancel") { studio.editingToken = false; studio.tokenError = nil }.keyboardShortcut(.cancelAction)
          Spacer()
          Button("Review changes") { review() }.keyboardShortcut(.defaultAction)
            .disabled(studio.busy || revision != studio.revision)
        }
      }
      if let error = studio.tokenError {
        ScrollView { Text(error).font(.callout.monospaced()).foregroundStyle(.red).textSelection(.enabled) }
          .frame(maxHeight: 94)
      }
      if revision != studio.revision {
        Text("The project changed. Reopen this sheet to use the latest sources.").foregroundStyle(.orange)
        Button("Close") { studio.editingToken = false }
      }
    }.padding(22).frame(width: 615).frame(minHeight: 230, maxHeight: 720)
      .onAppear { select(organization.themes.first?.id ?? "") }
      .onDisappear { studio.tokenReview = nil }
  }

  private var contexts: [String] {
    options.split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
  }

  private var newModifier: some View {
    VStack(alignment: .leading, spacing: 12) {
      TextField("Modifier name, e.g. contrast", text: $newAxis).textFieldStyle(.roundedBorder)
      Text("Enter one context per line. The first is the default.").foregroundStyle(.secondary)
      TextEditor(text: $options).font(.body.monospaced()).padding(6).frame(height: 106)
        .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(TokenInk.rule))
      let total = (studio.tokens?.library?.combinations ?? 1) * contexts.count
      HStack {
        Text("Default").foregroundStyle(.secondary)
        Text(contexts.first ?? "—").fontWeight(.medium)
        Spacer()
        Text("\(total) combinations").monospacedDigit().foregroundStyle(total > 512 ? .red : .secondary)
      }
      Text("Each choice adds an editable layer at the end of the resolver. Select a context, then use Edit → Override to customize a token.")
        .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
    }
  }

  private var ordering: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text("Later definitions override earlier ones. Reference-only sets supply values to enabled sets.")
        .foregroundStyle(.secondary)
      List(order.indices, id: \.self) { index in
        HStack {
          Text("\(index + 1)").foregroundStyle(.secondary).monospacedDigit().frame(width: 28)
          Text(order[index])
          Spacer()
          Button { order.swapAt(index, index - 1) } label: { Image(systemName: "arrow.up") }
            .disabled(index == 0).accessibilityLabel("Move up")
          Button { order.swapAt(index, index + 1) } label: { Image(systemName: "arrow.down") }
            .disabled(index + 1 == order.count).accessibilityLabel("Move down")
        }.buttonStyle(.borderless).padding(.vertical, 4)
      }.frame(height: 275)
    }
  }

  @ViewBuilder private var themes: some View {
    if !organization.themes.isEmpty {
      Picker("Theme", selection: Binding(get: { selected }, set: select)) {
        ForEach(organization.themes) { option in
          Text(option.axis + " / " + option.name).tag(option.id)
        }
      }
      Picker("Change", selection: $operation) {
        Text("Edit").tag("update")
        Text("Duplicate").tag("create")
        Text("Remove").tag("remove")
      }.pickerStyle(.segmented)
      .onChange(of: operation) { _, value in
        name = (theme?.name ?? "") + (value == "create" ? "-copy" : "")
        states = theme?.states ?? [:]
        sources = theme?.sources?.joined(separator: "\n") ?? ""
        useDefault = false
      }
    }
    if operation == "create" {
      if organization.format == "tokens-studio" { TextField("Theme group", text: $axis) }
      TextField("New theme name", text: $name)
    }
    if operation == "remove" {
      Text("Removes the selected theme definition. External token files are retained.").foregroundStyle(.secondary)
    } else if organization.format == "tokens-studio" {
      List(organization.order, id: \.self) { key in
        HStack {
          Text(key).lineLimit(1)
          Spacer()
          Picker(key, selection: Binding(get: { states[key] ?? "disabled" }, set: { states[key] = $0 })) {
            Text("Enabled").tag("enabled")
            Text("Source").tag("source")
            Text("Disabled").tag("disabled")
          }.labelsHidden().frame(width: 130)
        }
      }.frame(height: 240)
    } else {
      if operation == "create" {
        Text("Keeps linked files and copies inline values into an independent context. Use New token to override a path.")
          .foregroundStyle(.secondary)
      } else if (theme?.inline ?? 0) > 0 {
        Text("This context has inline values. Edit those tokens in the library.").foregroundStyle(.secondary)
      } else {
        Text("Ordered references").font(.headline)
        Text("Enter one project file or #/sets/name per line.").foregroundStyle(.secondary)
        TextEditor(text: $sources).font(.body.monospaced()).padding(4).border(.quaternary).frame(height: 150)
      }
      if operation == "create" || theme?.isDefault != true {
        Toggle("Make this the resolver default", isOn: $useDefault)
      }
    }
  }

  private func review() {
    var edit: [String: Any]
    if section == "Order" {
      edit = ["action": "order", "order": order]
    } else if section == "Modifier" {
      edit = ["action": "addModifier", "name": newAxis, "contexts": contexts, "default": contexts.first ?? ""]
    } else if section == "New" {
      edit = ["action": "addSet", "name": setName]
    } else {
      edit = ["action": "theme", "operation": operation, "axis": axis, "name": name]
      if operation != "remove" {
        if organization.format == "tokens-studio" {
          edit["states"] = states
        } else {
          if operation == "create" { edit["copyFrom"] = theme?.name }
          else if theme?.inline == 0 {
            edit["sources"] = sources.split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }
          }
          if useDefault { edit["makeDefault"] = true }
        }
      }
    }
    studio.tokenError = nil
    proposal = edit
    studio.send(["op": "libraryEdit", "revision": revision, "edits": [edit]])
  }
}
