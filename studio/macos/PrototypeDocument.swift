import AppKit
import SwiftUI

enum PrototypeTool: String, CaseIterable, Codable {
  case select = "Select"
  case rectangle = "Rectangle"
  case ellipse = "Ellipse"
  case pen = "Pen"
  case hand = "Hand"
  case card = "Card"
  case button = "Button"
  case text = "Text"
  var icon: String {
    switch self {
    case .hand: return "hand.raised"
    case .pen: return "pencil.tip"
    case .card: return "rectangle.stack"
    case .button: return "hand.tap"
    case .select: return "cursorarrow"
    case .rectangle: return "rectangle"
    case .ellipse: return "circle"
    case .text: return "textformat"
    }
  }
  var shortcut: String {
    switch self {
    case .hand: return "H"
    case .pen: return "P"
    case .card: return "C"
    case .button: return "B"
    case .select: return "V"
    case .rectangle: return "R"
    case .ellipse: return "O"
    case .text: return "T"
    }
  }
}

struct SketchGroup: Codable, Equatable, Identifiable {
  var id = UUID()
  var name: String
}

struct PrototypeShape: Codable, Equatable, Identifiable {
  private(set) var id: UUID
  let kind: PrototypeTool
  var name: String
  var groups: [SketchGroup]?
  var ancestry: [SketchGroup] { groups ?? [] }
  var x, y, width, height: CGFloat
  var fill: String
  var stroke = "#443C58"
  var strokeWidth: CGFloat = 0
  var text = "Text"
  var fontSize: CGFloat = 24
  var points: [CGPoint]?

  var rect: CGRect {
    get { CGRect(x: x, y: y, width: width, height: height) }
    set {
      x = newValue.minX
      y = newValue.minY
      width = newValue.width
      height = newValue.height
    }
  }
  init(kind: PrototypeTool, rect: CGRect, name: String) {
    self.kind = kind
    self.name = name
    id = UUID()
    x = rect.minX
    y = rect.minY
    width = rect.width
    height = rect.height
    switch kind {
    case .ellipse: fill = "#EDA17D"
    case .text: fill = "#302C39"
    default: fill = "#B7A6DF"
    }
  }
  func translated(by delta: CGSize, duplicate: Bool = false) -> Self {
    var result = self
    if duplicate { result.id = UUID() }
    result.x += delta.width
    result.y += delta.height
    return result
  }
  func path() -> NSBezierPath {
    if kind == .pen, let points {
      let path = NSBezierPath()
      for (i, point) in points.enumerated() {
        let p = CGPoint(x: x + point.x * width, y: y + point.y * height)
        if i == 0 { path.move(to: p) } else { path.line(to: p) }
      }
      path.lineCapStyle = .round
      path.lineJoinStyle = .round
      return path
    }
    return kind == .ellipse ? NSBezierPath(ovalIn: rect) : NSBezierPath(rect: rect)
  }
  func contains(_ point: CGPoint, tolerance: CGFloat) -> Bool {
    if kind == .pen {
      return path().cgPath.copy(strokingWithWidth: max(strokeWidth, 2 * tolerance),
        lineCap: .round, lineJoin: .round, miterLimit: 1).contains(point)
    }
    return kind == .ellipse ? path().contains(point) : rect.contains(point)
  }

  var isValid: Bool {
    [.rectangle, .ellipse, .text, .pen].contains(kind)
      && (kind == .pen ? (2...8192).contains(points?.count ?? 0) && points!.allSatisfy {
        (0...1).contains($0.x) && (0...1).contains($0.y)
      } : points == nil)
      && [x, y, width, height, fontSize, strokeWidth].allSatisfy {
        $0.isFinite && abs($0) <= 10_000_000
      }
      && width >= 1 && height >= 1 && fontSize >= 1 && strokeWidth >= 0
      && [fill, stroke].allSatisfy {
        $0.range(of: "^#[0-9a-fA-F]{6}$", options: .regularExpression) != nil
      }
  }
}

private struct PrototypeFile: Codable {
  var version: Int
  var shapes: [PrototypeShape]

  init(shapes: [PrototypeShape]) {
    self.shapes = shapes
    version = shapes.contains { $0.kind == .pen } ? 3 : shapes.contains(where: { !$0.ancestry.isEmpty }) ? 2 : 1
  }
  static func valid(_ shapes: [PrototypeShape]) -> Bool {
    let leaves = Set(shapes.map(\.id))
    guard leaves.count == shapes.count else { return false }
    var known: [UUID: (name: String, parent: UUID?, last: Int)] = [:]
    for (i, shape) in shapes.enumerated() {
      guard shape.isValid, shape.ancestry.count <= 128 else { return false }
      var parent: UUID?
      for group in shape.ancestry {
        guard !leaves.contains(group.id), !group.name.isEmpty else { return false }
        if let prior = known[group.id] {
          guard prior.parent == parent, prior.name == group.name, prior.last == i - 1 else { return false }
        }
        known[group.id] = (group.name, parent, i)
        parent = group.id
      }
    }
    return true
  }
}

struct SharedDrawing: Decodable {
  let revision: String
  let shapes: [PrototypeShape]
  let undo, redo: Bool
}

final class PrototypeDocument: ObservableObject {
  private var submit: (([String: Any]) -> Void)?
  private var sharedRevision = ""
  private var sharedUndo = false, sharedRedo = false, waiting = false
  private var nextSelection: Set<UUID>?
  func share(_ send: @escaping ([String: Any]) -> Void) {
    submit = send
    sharedRevision = ""
    file = nil
    waiting = false
    editable = false
    nextSelection = nil
    past = []
    future = []
    send(["op": "watchDrawing", "name": "on"])
  }
  func receive(_ drawing: SharedDrawing?, acknowledged: Bool, failure: String?) {
    guard submit != nil else { return }
    if acknowledged { waiting = false }
    if let drawing {
      if sharedRevision != drawing.revision {
        shapes = drawing.shapes
        selectedIDs.formIntersection(Set(shapes.map(\.id)))
        if sharedRevision.isEmpty { centerRequest += 1 }
      }
      sharedRevision = drawing.revision
      sharedUndo = drawing.undo
      sharedRedo = drawing.redo
      if acknowledged, failure == nil, let nextSelection {
        selectedIDs = nextSelection.intersection(Set(shapes.map(\.id)))
        tool = .select
      }
    }
    if acknowledged { nextSelection = nil }
    editable = !waiting && drawing != nil
    error = failure
  }
  func leaveShared() {
    submit = nil
    waiting = false
    nextSelection = nil
    file = nil
    sharedRevision = ""
    editable = false
  }
  private func sharedCommand(_ op: String, _ delta: [String: Any]? = nil) {
    guard editable, let submit else { return }
    var fields: [String: Any] = ["op": op, "revision": sharedRevision]
    fields["drawing"] = delta
    waiting = true
    editable = false
    submit(fields)
  }

  @Published private(set) var shapes: [PrototypeShape] = [] { didSet { revision += 1 } }
  private(set) var revision = 0
  @Published var selectedIDs = Set<UUID>()
  var selection: UUID? {
    get { selectedIDs.count == 1 ? selectedIDs.first : nil }
    set { selectedIDs = newValue.map { [$0] } ?? [] }
  }
  var selectedShapes: [PrototypeShape] { shapes.filter { selectedIDs.contains($0.id) } }
  @Published var wireframe = false
  @Published var tool = PrototypeTool.select
  @Published var error: String?
  @Published private(set) var editable = false
  @Published var zoom: CGFloat = 1
  @Published var centerRequest = 0
  private var file: URL?
  private var baseline: Data?
  private struct Snapshot {
    let shapes: [PrototypeShape]
    let selectedIDs: Set<UUID>
  }
  private var past: [Snapshot] = [], future: [Snapshot] = []
  var canUndo: Bool { editable && (submit == nil ? !past.isEmpty : sharedUndo) }
  var canRedo: Bool { editable && (submit == nil ? !future.isEmpty : sharedRedo) }
  var selected: PrototypeShape? { shapes.first { $0.id == selection } }
  private var snapshot: Snapshot { Snapshot(shapes: shapes, selectedIDs: selectedIDs) }

  private func contents(_ url: URL) throws -> Data? {
    do { return try Data(contentsOf: url) } catch let e as CocoaError
      where e.code == .fileReadNoSuchFile
    { return nil }
  }
  func open(_ folder: URL) {
    if submit != nil { leaveShared() }
    let url = folder.appendingPathComponent("loom.prototype.json")
    let switching = file != url
    if switching {
      file = url
      baseline = nil
      shapes = []
      selection = nil
      past = []
      future = []
      zoom = 1
      centerRequest += 1
      tool = .select
    }
    do {
      let data = try contents(url)
      if switching || !editable || data != baseline {
        let document = try data.map { try JSONDecoder().decode(PrototypeFile.self, from: $0) }
        let incoming = document?.shapes ?? []
        guard [1, 2, 3].contains(document?.version ?? 1), PrototypeFile.valid(incoming)
        else {
          throw Failure("Unsupported prototype file or invalid shape geometry.")
        }
        baseline = data
        shapes = incoming
        selection = nil
        past = []
        future = []
      }
      editable = true
      error = nil
    } catch {
      editable = false
      self.error = error.localizedDescription
    }
  }

  private struct Failure: LocalizedError {
    var errorDescription: String? { message }
    let message: String
    init(_ message: String) { self.message = message }
  }
  // Persist once per completed operation. Coordinated comparison also protects edits from another Studio window.
  private func persist(_ next: Snapshot) -> Bool {
    guard editable, let file else { return false }
    do {
      guard PrototypeFile.valid(next.shapes) else {
        throw Failure("Check the layer order, group depth and shape geometry.")
      }
      let encoder = JSONEncoder()
      encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
      let bytes = try encoder.encode(PrototypeFile(shapes: next.shapes)) + Data([10])
      var coordinationError: NSError?
      var operationError: Error?
      NSFileCoordinator().coordinate(
        writingItemAt: file, options: .forReplacing, error: &coordinationError
      ) { url in
        do {
          guard try contents(url) == baseline else {
            editable = false
            throw Failure("The prototype changed on disk. Reload to use the latest version.")
          }
          try bytes.write(to: url, options: .atomic)
        } catch { operationError = error }
      }
      if let failure = operationError ?? coordinationError { throw failure }
      baseline = bytes
      shapes = next.shapes
      selectedIDs = next.selectedIDs
      error = nil
      return true
    } catch {
      self.error = error.localizedDescription
      return false
    }
  }
  private func change(_ list: [PrototypeShape], selecting ids: Set<UUID>) {
    guard list != shapes else { return }
    if submit != nil {
      guard editable else { return }
      let before = Dictionary(uniqueKeysWithValues: shapes.map { ($0.id, $0) })
      let after = Dictionary(uniqueKeysWithValues: list.map { ($0.id, $0) })
      func json(_ shape: PrototypeShape?) throws -> Any {
        guard let shape else { return NSNull() }
        return try JSONSerialization.jsonObject(with: JSONEncoder().encode(shape))
      }
      do {
        var changes: [[String: Any]] = []
        for shape in list where before[shape.id] != shape {
          changes.append(["before": try json(before[shape.id]), "after": try json(shape)])
        }
        for shape in shapes where after[shape.id] == nil {
          changes.append(["before": try json(shape), "after": NSNull()])
        }
        var patch: [String: Any] = ["changes": changes]
        let existing = shapes.filter { after[$0.id] != nil }.map(\.id)
        let appended = list.filter { before[$0.id] == nil }.map(\.id)
        if existing + appended != list.map(\.id) {
          patch["order"] = [
            "before": shapes.map { $0.id.uuidString }, "after": list.map { $0.id.uuidString },
          ]
        }
        nextSelection = ids
        sharedCommand("sketch", patch)
      } catch { self.error = error.localizedDescription }
      return
    }
    let previous = snapshot
    if persist(Snapshot(shapes: list, selectedIDs: ids)) {
      past.append(previous)
      if past.count > 80 { past.removeFirst() }
      future.removeAll()
    }
  }
  func undo() {
    if submit != nil {
      sharedCommand("sketchUndo")
      return
    }
    let previous = snapshot
    if let next = past.last, persist(next) {
      past.removeLast()
      future.append(previous)
    }
  }
  func redo() {
    if submit != nil {
      sharedCommand("sketchRedo")
      return
    }
    let previous = snapshot
    if let next = future.last, persist(next) {
      future.removeLast()
      past.append(previous)
    }
  }
  func add(_ shape: PrototypeShape) {
    if shape.kind == .card || shape.kind == .button {
      let group = SketchGroup(name: shape.kind.rawValue)
      var frame = PrototypeShape(kind: .rectangle, rect: shape.rect, name: "Frame")
      frame.groups = [group]
      let inset = min(12, min(shape.width, shape.height) / 4)
      var label = PrototypeShape(kind: .text, rect: shape.rect.insetBy(dx: inset, dy: inset), name: "Label")
      label.width = max(1, label.width)
      label.height = max(1, label.height)
      label.groups = [group]
      label.text = shape.kind == .card ? "Card title" : "Continue"
      label.fontSize = shape.kind == .card ? 24 : 16
      change(shapes + [frame, label], selecting: [frame.id, label.id])
      if selectedIDs.contains(frame.id) { tool = .select }
      return
    }
    change(shapes + [shape], selecting: [shape.id])
    if selection == shape.id { tool = .select }
  }
  func update(_ shape: PrototypeShape) {
    guard let i = shapes.firstIndex(where: { $0.id == shape.id }) else { return }
    var next = shapes
    next[i] = shape
    change(next, selecting: selectedIDs)
  }
  private var indexedGroupsRevision = -1
  private var membersByGroup = [UUID: Set<UUID>]()
  func members(of group: UUID) -> Set<UUID> {
    if indexedGroupsRevision != revision {
      membersByGroup.removeAll(keepingCapacity: true)
      for shape in shapes {
        for parent in shape.ancestry { membersByGroup[parent.id, default: []].insert(shape.id) }
      }
      indexedGroupsRevision = revision
    }
    return membersByGroup[group] ?? []
  }
  var selectedGroup: SketchGroup? {
    guard !selectedIDs.isEmpty, let member = shapes.first(where: { selectedIDs.contains($0.id) }) else { return nil }
    return member.ancestry.reversed().first { members(of: $0.id) == selectedIDs }
  }
  private var commonParents: [SketchGroup] {
    let selection = selectedShapes
    guard var prefix = selection.first?.ancestry else { return [] }
    for shape in selection.dropFirst() {
      prefix = Array(zip(prefix, shape.ancestry).prefix { $0.id == $1.id }.map { $0.0 })
    }
    return prefix
  }
  var canGroup: Bool {
    guard selectedIDs.count > 1, selectedGroup == nil else { return false }
    let depth = commonParents.count
    let branches = Set(selectedShapes.compactMap { $0.ancestry.dropFirst(depth).first?.id })
    return branches.allSatisfy { members(of: $0).isSubset(of: selectedIDs) }
  }
  func groupSelection() {
    guard canGroup, let front = shapes.lastIndex(where: { selectedIDs.contains($0.id) }) else { return }
    let parents = commonParents
    let group = SketchGroup(name: "Group")
    let grouped = selectedShapes.map { shape -> PrototypeShape in
      var result = shape
      result.groups = parents + [group] + shape.ancestry.dropFirst(parents.count)
      return result
    }
    let behind = shapes[..<front].filter { !selectedIDs.contains($0.id) }
    change(Array(behind) + grouped + shapes.dropFirst(front + 1), selecting: selectedIDs)
  }
  func ungroupSelection() {
    guard let group = selectedGroup else { return }
    change(shapes.map { shape in
      guard selectedIDs.contains(shape.id) else { return shape }
      var result = shape
      let path = shape.ancestry.filter { $0.id != group.id }
      result.groups = path.isEmpty ? nil : path
      return result
    }, selecting: selectedIDs)
  }
  @discardableResult
  func dropLayer(_ id: UUID, onto target: UUID?, insideGroup: Bool) -> Bool {
    guard editable, id != target else { return false }
    let sourcePath: [SketchGroup]
    let moving: Set<UUID>
    if let shape = shapes.first(where: { $0.id == id }) {
      sourcePath = shape.ancestry
      moving = [id]
    } else if let shape = shapes.first(where: { $0.ancestry.contains { $0.id == id } }) {
      sourcePath = Array(shape.ancestry.prefix { $0.id != id })
      moving = members(of: id)
    } else { return false }
    let rest = shapes.filter { !moving.contains($0.id) }
    var index = rest.endIndex, parent: [SketchGroup] = []
    if let target {
      if insideGroup {
        guard let last = rest.lastIndex(where: { $0.ancestry.contains { $0.id == target } }),
          let depth = rest[last].ancestry.firstIndex(where: { $0.id == target }) else { return false }
        parent = Array(rest[last].ancestry.prefix(depth + 1))
        index = last + 1
      } else {
        guard let last = rest.firstIndex(where: { $0.id == target }) else { return false }
        parent = rest[last].ancestry
        index = last + 1
      }
    }
    let moved = shapes.filter { moving.contains($0.id) }.map { shape -> PrototypeShape in
      var result = shape
      let path = parent + shape.ancestry.dropFirst(sourcePath.count)
      result.groups = path.isEmpty ? nil : path
      return result
    }
    var next = rest
    next.insert(contentsOf: moved, at: index)
    change(next, selecting: moving)
    return true
  }
  func renameGroup(_ group: UUID, to name: String) {
    guard !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
    change(shapes.map { shape in
      guard let i = shape.ancestry.firstIndex(where: { $0.id == group }) else { return shape }
      var result = shape
      result.groups?[i].name = name
      return result
    }, selecting: selectedIDs)
  }
  func selectionForHit(_ shape: PrototypeShape, individual: Bool) -> Set<UUID> {
    if !individual, let group = shape.ancestry.first { return members(of: group.id) }
    return [shape.id]
  }
  func translateSelection(by delta: CGSize, duplicate: Bool = false) {
    guard !selectedIDs.isEmpty else { return }
    if duplicate {
      var ids: [UUID: UUID] = [:]
      let copies = selectedShapes.map { shape -> PrototypeShape in
        var copy = shape.translated(by: delta, duplicate: true)
        let path = shape.ancestry.compactMap { group -> SketchGroup? in
          if let id = ids[group.id] { return SketchGroup(id: id, name: group.name) }
          guard members(of: group.id).isSubset(of: selectedIDs) else { return nil }
          let id = UUID()
          ids[group.id] = id
          return SketchGroup(id: id, name: group.name)
        }
        copy.groups = path.isEmpty ? nil : path
        return copy
      }
      change(shapes + copies, selecting: Set(copies.map(\.id)))
    } else {
      change(
        shapes.map { selectedIDs.contains($0.id) ? $0.translated(by: delta) : $0 },
        selecting: selectedIDs)
    }
  }
  func removeSelected() {
    guard !selectedIDs.isEmpty else { return }
    change(shapes.filter { !selectedIDs.contains($0.id) }, selecting: [])
  }
  func reorder(_ direction: Int) {
    guard let range = siblingRange(direction) else { return }
    var next = shapes.filter { !selectedIDs.contains($0.id) }
    let index = direction < 0 ? range.lowerBound : range.upperBound + 1 - selectedIDs.count
    next.insert(contentsOf: selectedShapes, at: index)
    change(next, selecting: selectedIDs)
  }
  func siblingRange(_ direction: Int) -> ClosedRange<Int>? {
    guard let first = shapes.firstIndex(where: { selectedIDs.contains($0.id) }),
      let last = shapes.lastIndex(where: { selectedIDs.contains($0.id) }),
      last - first + 1 == selectedIDs.count else { return nil }
    let parent: [SketchGroup]
    if let group = selectedGroup {
      parent = Array(shapes[first].ancestry.prefix { $0.id != group.id })
    } else if selection != nil { parent = shapes[first].ancestry } else { return nil }
    let i = direction < 0 ? first - 1 : last + 1
    guard shapes.indices.contains(i), shapes[i].ancestry.starts(with: parent) else { return nil }
    guard let group = shapes[i].ancestry.dropFirst(parent.count).first else { return i...i }
    var a = i, b = i
    while a > 0 && shapes[a-1].ancestry.contains(group) { a -= 1 }
    while b + 1 < shapes.count && shapes[b+1].ancestry.contains(group) { b += 1 }
    return a...b
  }
}
