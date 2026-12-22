import AppKit
import SwiftUI

enum TokenDefaults {
  static let types = ["color", "dimension", "fontFamily", "fontWeight", "duration", "cubicBezier",
    "number", "strokeStyle", "border", "transition", "shadow", "gradient", "typography"]

  static func length(_ value: Double, _ unit: String = "px") -> Value {
    .object(["unit": .string(unit), "value": .number(value)])
  }

  static func value(_ type: String) -> Value {
    switch type {
    case "color": return .object(["colorSpace": .string("srgb"), "components": .array([.number(0), .number(0), .number(0)])])
    case "dimension": return length(8)
    case "fontFamily": return .string("system-ui")
    case "fontWeight": return .number(400)
    case "duration": return length(150, "ms")
    case "cubicBezier": return .array([.number(0.2), .number(0), .number(0), .number(1)])
    case "strokeStyle": return .string("solid")
    case "border": return .object(["color": value("color"), "width": length(1), "style": .string("solid")])
    case "transition": return .object(["duration": value("duration"), "delay": length(0, "ms"),
      "timingFunction": value("cubicBezier")])
    case "shadow": return .object(["color": value("color"), "offsetX": length(0), "offsetY": length(2),
      "blur": length(4), "spread": length(0)])
    case "gradient": return .array([value("stop"), .object(["position": .number(1),
      "color": .object(["colorSpace": .string("srgb"), "components": .array([.number(1), .number(1), .number(1)])])])])
    case "stop": return .object(["position": .number(0), "color": value("color")])
    case "typography": return .object(["fontFamily": value("fontFamily"), "fontSize": length(16),
      "fontWeight": value("fontWeight"), "letterSpacing": length(0), "lineHeight": .number(1.5)])
    default: return .number(1)
    }
  }

  static func title(_ type: String) -> String {
    let labels = ["fontFamily": "Font family", "fontWeight": "Font weight", "strokeStyle": "Stroke style",
      "cubicBezier": "Bézier curve", "fontSize": "Font size", "letterSpacing": "Tracking", "lineHeight": "Line height",
      "offsetX": "Offset X", "offsetY": "Offset Y", "timingFunction": "Easing", "lineCap": "Line cap", "dashArray": "Dashes"]
    return labels[type] ?? type.capitalized
  }

  static func color(_ v: Value) -> NSColor? {
    guard let fields = v.object, fields["colorSpace"] == .string("srgb"),
      case .array(let channels) = fields["components"], channels.count == 3,
      let r = channels[0].number, let g = channels[1].number, let b = channels[2].number,
      [r, g, b].allSatisfy({ (0...1).contains($0) }), fields["alpha"] == nil || fields["alpha"]?.number != nil
      else { return nil }
    return NSColor(srgbRed: r, green: g, blue: b, alpha: fields["alpha"]?.number ?? 1)
  }

  static func hex(_ rgb: NSColor) -> String {
    let components = [rgb.redComponent, rgb.greenComponent, rgb.blueComponent] + (rgb.alphaComponent == 1 ? [] : [rgb.alphaComponent])
    return "#" + components.map { String(format: "%02X", Int((min(1, max(0, $0)) * 255).rounded())) }.joined()
  }

  static func applying(_ rgb: NSColor, to previous: Value) -> Value {
    let hex = hex(rgb)
    if case .string = previous { return .string(hex) }
    var result = previous.object ?? [:]
    result["colorSpace"] = .string("srgb")
    result["components"] = .array([rgb.redComponent, rgb.greenComponent, rgb.blueComponent].map { .number(Double($0)) })
    if result["hex"] != nil { result["hex"] = .string(String(hex.prefix(7))) }
    if result["alpha"] != nil || rgb.alphaComponent != 1 { result["alpha"] = .number(Double(rgb.alphaComponent)) }
    return .object(result)
  }
}

struct InvalidTokenFields: PreferenceKey {
  static let defaultValue = false
  static func reduce(value: inout Bool, nextValue: () -> Bool) {
    value = value || nextValue()
  }
}

// Keep incomplete decimals and hex input in the editor until the user finishes
// typing. A partially typed draft must never submit the last valid value.
private struct TokenInput: View {
  let label: String
  let value: String
  let validate: (String) -> Bool
  let update: (String) -> Void
  @ViewState private var draft: String?
  @FocusState private var focused: Bool
  var body: some View {
    let text = draft ?? value
    let invalid = !validate(text)
    TextField(label, text: Binding(get: { draft ?? value }, set: {
      draft = $0
      if validate($0) { update($0) }
    })).focused($focused)
      .font(.system(size: 12, design: .monospaced))
      .textFieldStyle(.roundedBorder)
      .overlay(RoundedRectangle(cornerRadius: 5).strokeBorder(invalid ? Color.red : Color.clear))
      .preference(key: InvalidTokenFields.self, value: invalid)
      .onChange(of: focused) { _, active in if !active && !invalid { draft = nil } }
      .onChange(of: value) { _, _ in if !focused { draft = nil } }
  }
}

struct TokenReferenceMenu: View {
  let type, path: String
  let index: TokenIndex
  let choose: (Value) -> Void
  @ViewState private var shown = false
  @ViewState private var search = ""
  @ViewState private var rows: TokenRows?

  var body: some View {
    Button { shown = true } label: { Image(systemName: "link").frame(width: 20, height: 23) }
      .buttonStyle(.plain).foregroundStyle(TokenInk.active).help("Reference a " + TokenDefaults.title(type).lowercased())
      .accessibilityLabel("Choose token reference").popover(isPresented: $shown) {
        VStack(spacing: 10) {
          TextField("Search " + TokenDefaults.title(type).lowercased() + " tokens", text: $search)
            .textFieldStyle(.roundedBorder)
          if let rows {
            if rows.count == 0 || (rows.count == 1 && rows[0].id == path) {
              Text("No matching tokens of this type.").foregroundStyle(.secondary).frame(maxHeight: .infinity)
            } else {
              ScrollView {
                LazyVStack(spacing: 0) {
                  ForEach(0..<rows.count, id: \.self) { i in
                    let row = rows[i]
                    if row.id != path {
                      Button {
                        choose(.string("{" + row.id + "}"))
                        shown = false
                      } label: {
                        HStack(spacing: 9) {
                          if let hex = row.hex {
                            RoundedRectangle(cornerRadius: 5).fill(Color(nsColor: .tokenHex(hex))).frame(width: 22, height: 22)
                          }
                          Text(row.id).lineLimit(1).truncationMode(.middle)
                          Spacer()
                          Text(row.summary).font(.system(size: 11, design: .monospaced)).foregroundStyle(.secondary)
                        }.frame(height: 32).contentShape(Rectangle())
                      }.buttonStyle(.plain)
                    }
                  }
                }
              }
            }
          } else { ProgressView().frame(maxHeight: .infinity) }
        }.padding(14).frame(width: 404, height: 302)
          .task(id: search) {
            let input = BrowserInput(revision: index.revision, query: TokenQuery(text: search, kind: type))
            if let result = await tokenRows(for: input, using: index, build: { index }), !Task.isCancelled {
              rows = result
            }
          }
      }
  }
}

struct TokenField: View {
  let index: TokenIndex
  let path, label, type: String
  let value: Value
  var mayReference = true
  let change: (Value) -> Void

  private var reference: String? {
    if case .string(let s) = value, s.hasPrefix("{"), s.hasSuffix("}"), !s.dropFirst().contains("{") {
      return String(s.dropFirst().dropLast())
    }
    return nil
  }
  private var keys: [(String, String)] {
    switch type {
    case "typography": return [("fontFamily", "fontFamily"), ("fontSize", "dimension"), ("fontWeight", "fontWeight"),
      ("letterSpacing", "dimension"), ("lineHeight", "number")]
    case "border": return [("color", "color"), ("width", "dimension"), ("style", "strokeStyle")]
    case "transition": return [("duration", "duration"), ("delay", "duration"), ("timingFunction", "cubicBezier")]
    case "shadow": return [("color", "color"), ("offsetX", "dimension"), ("offsetY", "dimension"),
      ("blur", "dimension"), ("spread", "dimension"), ("inset", "boolean")]
    case "stop": return [("position", "number"), ("color", "color")]
    case "strokeStyle": return [("dashArray", "dashes"), ("lineCap", "cap")]
    default: return []
    }
  }

  private func replace(_ key: String, _ replacement: Value) {
    var fields = value.object ?? [:]
    fields[key] = replacement
    change(.object(fields))
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 9) {
      HStack(spacing: 10) {
        Text(label).foregroundStyle(TokenInk.secondary).frame(width: 105, alignment: .leading)
        if let reference {
          alias(reference)
        } else if let pointer = value.object?["$ref"]?.text {
          Text(pointer).font(.system(size: 12, design: .monospaced)).textSelection(.enabled).lineLimit(2)
          Spacer()
        } else if case .array(let array) = value, type != "cubicBezier" {
          arrayHeader(array)
        } else if !keys.isEmpty && value.object != nil {
          Spacer()
        } else {
          single
        }
        if mayReference && TokenDefaults.types.contains(type) {
          TokenReferenceMenu(type: type, path: path, index: index, choose: change)
        }
      }.frame(minHeight: 25)
      if value.object?["$ref"] == nil {
        if let fields = value.object, !keys.isEmpty {
          ForEach(keys, id: \.0) { key, kind in
            TokenField(index: index, path: path, label: TokenDefaults.title(key), type: kind,
              value: fields[key] ?? (kind == "boolean" ? .bool(false) : .null)) {
                replace(key, $0)
              }
          }.padding(.leading, 14)
        } else if case .array(let array) = value, type != "cubicBezier" {
          arrayFields(array)
        }
      }
    }
  }

  private func alias(_ id: String) -> some View {
    HStack(spacing: 8) {
      if let i = index.byID[id], let hex = index.items[i].hex {
        RoundedRectangle(cornerRadius: 4).fill(Color(nsColor: .tokenHex(hex))).frame(width: 18, height: 18)
      }
      Text(id).lineLimit(1).truncationMode(.middle).help(id)
      Spacer(minLength: 0)
      if let i = index.byID[id] {
        let target = index.library[i]
        Text(index.items[i].summary).font(.system(size: 11, design: .monospaced)).foregroundStyle(TokenInk.secondary).lineLimit(1)
        Button { change(target.value) } label: { Image(systemName: "scissors") }
          .buttonStyle(.plain).help("Detach and use the resolved value from this context").accessibilityLabel("Detach reference")
      }
    }.foregroundStyle(TokenInk.active).padding(.horizontal, 10).frame(height: 32)
      .background(TokenInk.highlight, in: RoundedRectangle(cornerRadius: 6))
  }

  private var element: String {
    type == "gradient" ? "stop" : type == "dashes" ? "dimension" : type
  }
  private func arrayHeader(_ values: [Value]) -> some View {
    HStack {
      Text("\(values.count)").foregroundStyle(.secondary)
      Spacer()
      Button {
        change(.array(values + [TokenDefaults.value(element)]))
      } label: { Label("Add", systemImage: "plus") }.controlSize(.small)
    }
  }
  private func arrayFields(_ values: [Value]) -> some View {
    ForEach(values.indices, id: \.self) { i in
      HStack(alignment: .top, spacing: 8) {
        TokenField(index: index, path: path, label: (type == "gradient" ? "Stop " : "Item ") + String(i + 1),
          type: element, value: values[i], mayReference: type != "gradient" && type != "fontFamily") {
          var items = values
          items[i] = $0
          change(.array(items))
        }
        Button {
          var next = values
          next.remove(at: i)
          change(.array(next))
        } label: {
          Image(systemName: "minus.circle").frame(height: 24)
        }.buttonStyle(.plain).disabled(values.count < 2).help("Remove item")
      }.padding(9).background(TokenInk.background, in: RoundedRectangle(cornerRadius: 7))
    }
  }

  @ViewBuilder private var single: some View {
    if (type == "dimension" || type == "duration"), let n = value.object?["value"], let unit = value.object?["unit"],
      n.number != nil, case .string = unit, !unit.text.hasPrefix("{") {
      decimal(n) { replace("value", $0) }
      choices(type == "duration" ? ["ms", "s"] : ["px", "rem"], selection: unit.text) { replace("unit", .string($0)) }
        .frame(width: 90)
    } else if type == "number", value.number != nil {
      decimal(value, change)
    } else if type == "fontWeight", value.object == nil {
      TokenInput(label: label, value: value.text, validate: { !$0.isEmpty }, update: { text in
        if let n = Double(text), n.isFinite { change(.number(n)) } else { change(.string(text)) }
      })
      Menu("Weights") {
        ForEach([100, 200, 300, 400, 500, 600, 700, 800, 900], id: \.self) { w in
          Button(String(w)) { change(.number(Double(w))) }
        }
      }.fixedSize()
    } else if type == "cubicBezier", case .array(let numbers) = value, numbers.count == 4,
      numbers.allSatisfy({ $0.number != nil }) {
      ForEach(numbers.indices, id: \.self) { i in
        VStack(spacing: 2) {
          Text(["X₁", "Y₁", "X₂", "Y₂"][i]).font(.caption).foregroundStyle(.secondary)
          decimal(numbers[i]) {
            var changed = numbers
            changed[i] = $0
            change(.array(changed))
          }
        }
      }
    } else if type == "color", let rgb = TokenDefaults.color(value) {
      colorControl(rgb)
    } else if type == "color", case .string(let s) = value, validHex(s) {
      colorControl(.tokenHex(s))
    } else if type == "color", let space = value.object?["colorSpace"]?.text,
      case .array(let channels) = value.object?["components"], channels.count == 3,
      channels.allSatisfy({ $0.number != nil || $0 == .string("none") }) {
      VStack(alignment: .leading) {
        Text(space).font(.caption.monospaced())
        HStack {
          ForEach(channels.indices, id: \.self) { i in
            TokenInput(label: "Component \(i + 1)", value: channels[i].text, validate: {
              $0 == "none" || Double($0)?.isFinite == true
            }) {
              var updated = channels
              updated[i] = Double($0).map(Value.number) ?? .string("none")
              replace("components", .array(updated))
            }
          }
        }
        if value.object?["alpha"] == nil || value.object?["alpha"]?.number != nil {
          HStack {
            Text("Alpha").font(.caption)
            decimal(value.object?["alpha"] ?? .number(1)) { replace("alpha", $0) }
          }
        }
      }
    } else if type == "strokeStyle", case .string(let s) = value {
      choices(["solid", "dashed", "dotted", "double", "groove", "ridge", "outset", "inset"], selection: s) { change(.string($0)) }
    } else if type == "cap" {
      choices(["round", "butt", "square"], selection: value.text) { change(.string($0)) }
    } else if type == "boolean" {
      Toggle(label, isOn: Binding(get: { value == .bool(true) }, set: { change(.bool($0)) })).labelsHidden()
      Spacer()
    } else if case .string(let s) = value {
      TextField(label, text: Binding(get: { s }, set: { change(.string($0)) })).textFieldStyle(.roundedBorder)
      if type == "fontFamily" && mayReference {
        Button("Add fallback") { change(.array([value, .string("sans-serif")])) }.controlSize(.small)
      }
    } else {
      Text("Edit this expression in JSON.").foregroundStyle(.secondary).font(.callout)
      Spacer()
    }
  }

  private func validHex(_ text: String) -> Bool {
    text.range(of: "^#[A-Fa-f0-9]{6}([A-Fa-f0-9]{2})?$", options: .regularExpression) != nil
  }

  private func colorControl(_ rgb: NSColor) -> some View {
    HStack {
      ColorPicker("Color", selection: Binding(get: { Color(nsColor: rgb) }, set: {
        if let chosen = NSColor($0).usingColorSpace(.sRGB) { change(TokenDefaults.applying(chosen, to: value)) }
      })).labelsHidden()
      TokenInput(label: "#RRGGBB or #RRGGBBAA", value: TokenDefaults.hex(rgb), validate: validHex) {
        change(TokenDefaults.applying(.tokenHex($0), to: value))
      }.frame(maxWidth: 134)
      Text("sRGB").font(.caption).foregroundStyle(.secondary)
      Spacer()
    }
  }
  private func choices(_ labels: [String], selection: String, update: @escaping (String) -> Void) -> some View {
    Picker(label, selection: Binding(get: { selection }, set: update)) {
      ForEach(labels, id: \.self) { Text($0).tag($0) }
    }.labelsHidden().pickerStyle(.menu)
  }
  private func decimal(_ current: Value, _ update: @escaping (Value) -> Void) -> some View {
    TokenInput(label: label, value: current.text, validate: { Double($0)?.isFinite == true }) {
      if let number = Double($0) { update(.number(number)) }
    }
  }
}
