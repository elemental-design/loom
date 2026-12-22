import SwiftUI

struct JSONArrayInspector: View {
  let parameter: Parameter, value: Value?, revision: String
  let commit: ([Value], String) -> Void
  @ViewState private var expanded = false
  @ViewState private var query = ""
  @ViewState private var openRow: Int?
  @ViewState private var raw = false
  @ViewState private var error = ""
  private var items: [Value] {
    if case .array(let rows) = value { return rows }
    return []
  }
  private var fields: [Parameter.Field] { parameter.fields ?? [] }
  private func add() {
    let rows = items
    expanded = true
    query = ""
    openRow = rows.count
    commit(rows + [FixtureArray.newItem(fields, items: rows)], revision)
  }
  private func duplicate(_ index: Int) {
    var rows = items
    guard rows.indices.contains(index) else { return }
    let copy = FixtureArray.copyItem(rows[index], in: rows)
    let search = query.trimmingCharacters(in: .whitespacesAndNewlines)
    if !search.isEmpty && FixtureArray.matchingIndices(in: [copy], query: search).isEmpty {
      query = copy.object?["id"]?.text ?? ""
    }
    rows.insert(copy, at: index + 1)
    openRow = index + 1
    error = ""
    commit(rows, revision)
  }

  @ViewBuilder private func rowActions(_ index: Int) -> some View {
    Button("Duplicate item", systemImage: "plus.square.on.square") { duplicate(index) }
    Button("Remove item", systemImage: "minus.circle", role: .destructive) { remove(index) }
  }

  private func remove(_ index: Int) {
    var rows = items
    guard rows.indices.contains(index) else { return }
    rows.remove(at: index)
    openRow = nil
    commit(rows, revision)
  }
  private func replace(_ key: String, with newValue: Value, at index: Int) {
    var rows = items
    guard rows.indices.contains(index), var object = rows[index].object, object[key] != newValue
    else { return }
    object[key] = newValue
    rows[index] = .object(object)
    error = ""
    commit(rows, revision)
  }
  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack {
        Button {
          expanded.toggle()
        } label: {
          HStack(spacing: 5) {
            Image(systemName: expanded ? "chevron.down" : "chevron.right").frame(width: 10)
            Text("\(items.count) \(items.count == 1 ? "item" : "items")")
              .font(.caption.weight(.semibold)).fixedSize()
            if !expanded, let first = items.first {
              Text(FixtureArray.label(first, index: 0)).font(.caption).lineLimit(1)
                .foregroundStyle(.secondary)
            }
          }.frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
        }.buttonStyle(.plain).accessibilityLabel("\(parameter.name), \(items.count) items")
        Button {
          add()
        } label: {
          Image(systemName: "plus")
        }
        .buttonStyle(.borderless).fixedSize().accessibilityLabel("Add item").help("Append an item")
        Menu {
          Button("Edit JSON…") { raw = true }
        } label: {
          Image(systemName: "ellipsis")
        }
        .menuStyle(.borderlessButton).fixedSize().accessibilityLabel("Array options")
      }
      if expanded {
        if items.count > 10 || !query.isEmpty {
          HStack(spacing: 4) {
            TextField("Find in items", text: $query).textFieldStyle(.roundedBorder)
              .accessibilityLabel("Find in " + parameter.name)
            if !query.isEmpty {
              Button { query = "" } label: { Image(systemName: "xmark.circle.fill") }
                .buttonStyle(.borderless).accessibilityLabel("Clear search")
            }
          }
        }
        let search = query.trimmingCharacters(in: .whitespacesAndNewlines)
        if search.isEmpty {
          PreviewRows(indices: items.indices, reveal: openRow) { row($0) }
        } else {
          let matches = FixtureArray.matchingIndices(in: items, query: search)
          Text(matches.isEmpty ? "No matching items" : "\(matches.count) of \(items.count) items")
            .font(.caption).foregroundStyle(.secondary)
          PreviewRows(indices: matches, reveal: openRow) { row($0) }
        }
      }
      if !error.isEmpty { Text(error).foregroundStyle(.red).font(.caption) }
    }
    .padding(8).background(.quaternary, in: RoundedRectangle(cornerRadius: 6))
    .sheet(isPresented: $raw) {
      RawArrayEditor(name: parameter.name, items: items, revision: revision, commit: commit)
    }
  }
  @ViewBuilder private func row(_ index: Int) -> some View {
    let item = items[index]
    let summary = FixtureArray.label(item, index: index)
    VStack(alignment: .leading, spacing: 5) {
      HStack(spacing: 4) {
        Button {
          openRow = openRow == index ? nil : index
        } label: {
          HStack(spacing: 5) {
            Image(systemName: openRow == index ? "chevron.down" : "chevron.right")
            Text("\(index + 1)").monospacedDigit().foregroundStyle(.secondary)
            Text(summary).lineLimit(1).truncationMode(.tail)
          }.frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
        }.buttonStyle(.plain).accessibilityLabel("Item \(index + 1), \(summary)")
        Menu { rowActions(index) } label: { Image(systemName: "ellipsis") }
          .menuStyle(.borderlessButton).fixedSize()
          .accessibilityLabel("Options for item \(index + 1)").help("Item options")
      }.contextMenu { rowActions(index) }
      if openRow == index, let object = item.object {
        let schemaKeys = fields.map(\.name)
        let keys = schemaKeys + object.keys.filter { !schemaKeys.contains($0) }.sorted()
        ForEach(keys, id: \.self) { key in
          if let v = object[key] {
            VStack(alignment: .leading, spacing: 2) {
              Text(key).font(.caption).foregroundStyle(.secondary)
              switch v {
              case .bool(let b):
                Toggle(
                  key, isOn: Binding(get: { b }, set: { replace(key, with: .bool($0), at: index) })
                ).labelsHidden()
              case .number:
                CommitField(value: v.text, placeholder: key) { text in
                  if let n = Double(text), n.isFinite {
                    replace(key, with: .number(n), at: index)
                  } else {
                    error = "\(key) requires a finite number."
                  }
                }
              case .string:
                CommitField(value: v.text, placeholder: key) {
                  replace(key, with: .string($0), at: index)
                }
              default: NestedJSON(value: v)
              }
            }
          }
        }.padding(.leading, 10)
      }
    }.padding(.vertical, 2)
  }
}

private struct PreviewRows<Indices: RandomAccessCollection, Row: View>: View where Indices.Element == Int {
  let indices: Indices
  var reveal: Int? = nil
  private var count: Int { indices.count }
  @ViewBuilder let row: (Int) -> Row
  @ViewState private var all = false

  var body: some View {
    LazyVStack(alignment: .leading, spacing: 5) {
      if count > 10 && !all {
        ForEach(indices.prefix(5), id: \.self, content: row)
        Button("⋯  Show \(count - 10) more") { all = true }.font(.caption).buttonStyle(.link)
        ForEach(indices.suffix(5), id: \.self, content: row)
      } else {
        if count > 10 {
          Button("Show first and last five") { all = false }.font(.caption).buttonStyle(.link)
        }
        ForEach(indices, id: \.self, content: row)
      }
    }
    .onChange(of: count, initial: true) { _, _ in revealIfNeeded() }
    .onChange(of: reveal) { _, _ in revealIfNeeded() }
  }
  private func revealIfNeeded() {
    guard !all, count > 10, let reveal,
      !indices.prefix(5).contains(reveal), !indices.suffix(5).contains(reveal),
      indices.contains(reveal) else { return }
    all = true
  }
}

private struct NestedJSON: View {
  let value: Value
  var body: some View {
    switch value {
    case .array(let children):
      DisclosureGroup("\(children.count) items") {
        PreviewRows(indices: children.indices) { NestedJSON(value: children[$0]) }
      }
    case .object(let object):
      let keys = object.keys.sorted()
      DisclosureGroup("\(keys.count) fields") {
        PreviewRows(indices: keys.indices) { i in
          VStack(alignment: .leading) {
            Text(keys[i]).foregroundStyle(.secondary)
            if let item = object[keys[i]] { NestedJSON(value: item) }
          }
        }
      }
    default: Text(value == .null ? "null" : value.text).textSelection(.enabled)
    }
  }
}

private struct RawArrayEditor: View {
  let name: String, items: [Value], revision: String
  let commit: ([Value], String) -> Void
  @Environment(\.dismiss) private var dismiss
  @ViewState private var draft = ""
  @ViewState private var baseRevision = ""
  @ViewState private var error = ""
  var body: some View {
    VStack(alignment: .leading) {
      Text("Edit \(name)").font(.headline)
      TextEditor(text: $draft).font(.body.monospaced())
      if !error.isEmpty { Text(error).foregroundStyle(.red) }
      HStack {
        Spacer()
        Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction)
        Button("Apply") {
          do {
            let array = try JSONDecoder().decode([Value].self, from: Data(draft.utf8))
            commit(array, baseRevision)
            dismiss()
          } catch { self.error = "Enter a valid JSON array." }
        }.keyboardShortcut(.defaultAction)
      }
    }.padding().frame(minWidth: 420, minHeight: 300)
      .onAppear {
        baseRevision = revision
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        draft = (try? String(decoding: encoder.encode(items), as: UTF8.self)) ?? "[]"
      }
  }
}
