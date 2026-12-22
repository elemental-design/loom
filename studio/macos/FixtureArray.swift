import Foundation

enum FixtureArray {
  static func label(_ value: Value, index: Int) -> String {
    if case .object(let object) = value {
      for key in ["title", "name", "label", "author", "id"] {
        if let text = object[key]?.text, !text.isEmpty {
          if key == "id" && UUID(uuidString: text) != nil { continue }
          return text
        }
      }
      return "Item \(index + 1)"
    }
    return value == .null ? "null" : value.text
  }
  static func matchingIndices(in items: [Value], query: String) -> [Int] {
    func contains(_ text: String) -> Bool { text.localizedCaseInsensitiveContains(query) }
    func matches(_ value: Value) -> Bool {
      switch value {
      case .object(let fields): return fields.contains { contains($0.key) || matches($0.value) }
      case .array(let values): return values.contains(where: matches)
      case .null: return contains("null")
      default: return contains(value.text)
      }
    }
    return items.indices.filter { matches(items[$0]) }
  }

  private static func availableNumberID(in items: [Value]) -> Value {
    let used = Set(items.compactMap { $0.object?["id"]?.number })
    var id: CGFloat = 0
    while used.contains(id) { id += 1 }
    return .number(Double(id))
  }

  static func copyItem(_ item: Value, in items: [Value]) -> Value {
    guard var object = item.object else { return item }
    switch object["id"] {
    case .number:
      object["id"] = availableNumberID(in: items)
    case .string(let original):
      let used = Set(items.compactMap { row -> String? in
        guard case .string(let id) = row.object?["id"] else { return nil }
        return id
      })
      if UUID(uuidString: original) != nil {
        var id = UUID().uuidString
        while used.contains(id) { id = UUID().uuidString }
        object["id"] = .string(id)
      } else {
        let base = original.isEmpty ? "copy" : original + "-copy"
        var id = base, suffix = 2
        while used.contains(id) {
          id = base + "-" + String(suffix)
          suffix += 1
        }
        object["id"] = .string(id)
      }
    default: break
    }
    return .object(object)
  }

  static func newItem(_ fields: [Parameter.Field], items: [Value]) -> Value {
    var object: [String: Value] = [:]
    for field in fields {
      switch field.type {
      case "boolean": object[field.name] = .bool(false)
      case "number":
        object[field.name] = field.name == "id" ? availableNumberID(in: items) : .number(0)
      default:
        object[field.name] = .string(field.name == "id" ? UUID().uuidString : "")
      }
    }
    return .object(object)
  }
}
