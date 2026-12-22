import AppKit
import ImageIO
import UniformTypeIdentifiers

// Run against the release layout library. This exercises the same NSView drawing
// method as the editor, using a bitmap target so the measurement is repeatable.
@main
struct CanvasCheck {
  static func main() throws {
    let count = 10_000
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: folder) }
    let child: (Int) -> [String: Any] = { i in
      [
        "type": "Text", "owner": "cmp_stress", "node": "n0.\(i)",
        "props": ["content": "Layer \(i)"], "children": [],
      ]
    }
    let scene: [String: Any] = [
      "type": "VStack", "owner": "cmp_stress", "node": "n0", "props": ["width": 400],
      "children": (0..<count).map(child),
    ]
    let fields: [String: Any] = [
      "project": "Stress", "root": folder.path, "revision": "1", "selected": "cmp_stress",
      "index": 0,
      "components": [["id": "cmp_stress", "name": "Stress", "compositions": ["Default"]]],
      "scene": scene,
      "source": "", "path": "", "compositionSource": "", "definitions": [:], "params": [],
      "props": [:],
      "colors": ["textPrimary": "#171717"], "spacing": [:], "radius": [:],
      "typography": ["body": ["size": 16, "line": 22, "weight": 400]], "outputs": [:], "errors": [],
      "undo": false, "redo": false,
    ]
    let studio = Studio()
    studio.state = try JSONDecoder().decode(
      Snapshot.self, from: JSONSerialization.data(withJSONObject: fields))
    let board = Board(studio)
    board.frame.size = CGSize(width: 800, height: 600)
    let start = ProcessInfo.processInfo.systemUptime
    board.update()
    print(
      "Layout + viewport index, \(count+1) layers: \(Int((ProcessInfo.processInfo.systemUptime-start)*1000)) ms"
    )
    let surface = CGContext(
      data: nil, width: 800, height: 600, bitsPerComponent: 8, bytesPerRow: 0,
      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    NSGraphicsContext.current = NSGraphicsContext(cgContext: surface, flipped: true)
    var times = [Double]()
    var maxPainted = 0
    for i in 0..<180 {
      board.positionForBenchmark(CGPoint(x: 100, y: -i * 18))
      let t = ProcessInfo.processInfo.systemUptime
      board.draw(board.bounds)
      times.append((ProcessInfo.processInfo.systemUptime - t) * 1000)
      maxPainted = max(maxPainted, board.painted)
    }
    precondition(maxPainted > 10 && maxPainted < 35 && board.layouts == 1)
    board.positionForBenchmark(CGPoint(x: 1000, y: 1000))
    board.draw(board.bounds)
    precondition(board.painted == 0)
    studio.zoom = 0.25
    board.update()
    precondition(board.layouts == 1)
    print(
      String(
        format:
          "180 pans, p95 offscreen draw %.2f ms; at most %d layers painted; 0 when fully outside",
        times.sorted()[171], maxPainted))

    LayoutCache.finishWrites()
    let restored = Board(studio)
    restored.frame.size = board.frame.size
    let warmStart = ProcessInfo.processInfo.systemUptime
    restored.update()
    precondition(restored.cacheHits == 1 && restored.rootSizeForCheck == board.rootSizeForCheck)
    print(
      "Warm board setup from cached bounds: \(Int((ProcessInfo.processInfo.systemUptime-warmStart)*1000)) ms"
    )
    let cacheDirectory = folder.appendingPathComponent(".loom-studio-cache/layout-v1")
    let cacheFile = try FileManager.default.contentsOfDirectory(
      at: cacheDirectory, includingPropertiesForKeys: nil
    ).first!
    var bytes = try Data(contentsOf: cacheFile)
    bytes[bytes.count - 1] ^= 1
    try bytes.write(to: cacheFile)
    let recovered = Board(studio)
    recovered.update()
    precondition(recovered.cacheHits == 0 && recovered.rootSizeForCheck == board.rootSizeForCheck)
    LayoutCache.finishWrites()
    var updated = fields
    updated["revision"] = "2"
    studio.state = try JSONDecoder().decode(
      Snapshot.self, from: JSONSerialization.data(withJSONObject: updated))
    restored.update()
    precondition(restored.cacheHits == 1)
    LayoutCache.finishWrites()

    var screenFields = fields
    screenFields["components"] = [
      ["id": "cmp_stress", "name": "Stress", "screen": true, "compositions": ["Default"]]
    ]
    var screenScene = scene
    screenScene["props"] = ["width": "fill", "height": "fill"]
    screenScene["children"] = [child(0)]
    screenFields["scene"] = screenScene
    studio.state = try JSONDecoder().decode(
      Snapshot.self, from: JSONSerialization.data(withJSONObject: screenFields))
    for device in PreviewDevice.allCases {
      studio.device = device
      board.update()
      precondition(board.rootSizeForCheck == device.size)
    }

    // Slots use the actual Taffy child rectangles, in both axes and across container boundaries.
    var moveFields = fields
    func frame(_ type: String, _ node: String, _ children: [[String: Any]]) -> [String: Any] {
      [
        "type": type, "owner": "cmp_stress", "node": node, "insertionAnchor": node, "props": [:],
        "children": children,
      ]
    }
    func leaf(_ n: Int) -> [String: Any] {
      var entry = child(n)
      entry["insertionAnchor"] = "n0.\(n)"
      return entry
    }
    moveFields["revision"] = "move"
    moveFields["scene"] = frame(
      "VStack", "n0",
      [
        frame("HStack", "n0.0", [leaf(0), leaf(1), leaf(2)]),
        frame("VStack", "n0.1", [leaf(3), leaf(4)]),
      ])
    studio.state = try JSONDecoder().decode(
      Snapshot.self, from: JSONSerialization.data(withJSONObject: moveFields))
    board.update()
    precondition(board.slotForCheck("0.0.2", before: "0.0.0") == "0.0.0")
    precondition(board.slotForCheck("0.0.0", before: "0.1.1") == "0.1.1")
    precondition(board.slotForCheck("0.1.0", before: "0.0.2") == "0.0.2")

    let proto = PrototypeDocument()
    proto.open(folder)
    let rectangle = PrototypeShape(
      kind: .rectangle, rect: CGRect(x: -50, y: 75, width: 200, height: 100), name: "Panel")
    var ellipse = PrototypeShape(
      kind: .ellipse, rect: CGRect(x: -20, y: 100, width: 80, height: 80), name: "Badge")
    proto.add(rectangle)
    precondition(
      proto.selected == rectangle, proto.error ?? "Creating the first shape did not select it")
    proto.add(ellipse)
    ellipse.x = -75
    ellipse.fill = "#FFFFFF"
    proto.update(ellipse)
    proto.reorder(-1)
    precondition(proto.shapes == [ellipse, rectangle])
    proto.undo()
    precondition(proto.shapes == [rectangle, ellipse])
    proto.redo()
    let reopened = PrototypeDocument()
    reopened.open(folder)
    precondition(reopened.shapes == [ellipse, rectangle])
    proto.removeSelected()
    reopened.selection = rectangle.id
    reopened.removeSelected()
    precondition(!reopened.editable && reopened.error != nil && reopened.shapes.count == 2)
    reopened.open(folder)
    precondition(reopened.editable && reopened.shapes == [rectangle])
    print(
      "Verified three screen viewport sizes, prototype geometry, paint order, undo, redo, reopen and conflicting edits."
    )

    reopened.selectedIDs = [rectangle.id]
    reopened.translateSelection(by: CGSize(width: 100, height: -45), duplicate: true)
    let copy = reopened.selected!
    precondition(copy.id != rectangle.id && copy.x == 50 && copy.y == 30)
    reopened.selectedIDs = [rectangle.id, copy.id]
    reopened.translateSelection(by: CGSize(width: 2, height: 3))
    precondition(reopened.shapes.map(\.x) == [-48, 52])
    reopened.undo()
    precondition(reopened.shapes == [rectangle, copy])
    precondition(reopened.selectedIDs == [rectangle.id, copy.id])
    reopened.groupSelection()
    let group = reopened.selectedGroup!
    reopened.renameGroup(group.id, to: "Card")
    let grouped = reopened.shapes
    reopened.translateSelection(by: CGSize(width: 10, height: 0), duplicate: true)
    precondition(reopened.selectedGroup!.id != group.id && reopened.selectedShapes.count == 2)
    reopened.selectedIDs.formUnion(reopened.members(of: group.id))
    reopened.groupSelection()
    let outer = reopened.selectedGroup!
    precondition(reopened.shapes.allSatisfy { $0.ancestry.count == 2 && $0.ancestry.first == outer })
    reopened.ungroupSelection()
    reopened.undo()
    let restoredGroups = PrototypeDocument()
    restoredGroups.open(folder)
    precondition(restoredGroups.shapes == reopened.shapes)
    reopened.undo()
    reopened.undo()
    precondition(reopened.shapes == grouped)
    reopened.add(ellipse)
    precondition(reopened.dropLayer(ellipse.id, onto: group.id, insideGroup: true))
    precondition(reopened.members(of: group.id).count == 3)
    precondition(!reopened.dropLayer(group.id, onto: ellipse.id, insideGroup: false))
    precondition(reopened.dropLayer(ellipse.id, onto: nil, insideGroup: false))
    precondition(reopened.shapes.last?.ancestry == [])
    let base = reopened.shapes
    reopened.add(PrototypeShape(kind: .card, rect: CGRect(x: 0, y: 0, width: 240, height: 160), name: "Card"))
    precondition(reopened.selectedGroup?.name == "Card" && reopened.selectedShapes.count == 2)
    reopened.undo()
    precondition(reopened.shapes == base)
    var pen = PrototypeShape(kind: .pen, rect: CGRect(x: 1, y: 3, width: 80, height: 40), name: "Path")
    pen.points = [.zero, CGPoint(x: 0.75, y: 0.5), CGPoint(x: 1, y: 1)]
    pen.strokeWidth = 2
    reopened.add(pen)
    let reopenedInk = PrototypeDocument()
    reopenedInk.open(folder)
    precondition(reopenedInk.shapes.last == pen && pen.path().elementCount == 3)
    precondition(pen.contains(CGPoint(x: 1, y: 3), tolerance: 2))
    precondition(!pen.contains(CGPoint(x: 1, y: 43), tolerance: 2))
    let penBoard = PrototypeBoard(reopenedInk)
    penBoard.frame.size = CGSize(width: 400, height: 400)
    penBoard.update()
    reopenedInk.tool = .pen
    func pointer(_ type: NSEvent.EventType, _ x: CGFloat, _ y: CGFloat) -> NSEvent {
      NSEvent.mouseEvent(with: type, location: CGPoint(x: x, y: y), modifierFlags: [],
        timestamp: 0, windowNumber: 0, context: nil, eventNumber: 0, clickCount: 1, pressure: 1)!
    }
    let countBeforeStroke = reopenedInk.shapes.count
    penBoard.mouseDown(with: pointer(.leftMouseDown, 10, 10))
    penBoard.mouseDragged(with: pointer(.leftMouseDragged, 30, 20))
    penBoard.mouseDragged(with: pointer(.leftMouseDragged, 50, 40))
    precondition(reopenedInk.shapes.count == countBeforeStroke)
    penBoard.mouseUp(with: pointer(.leftMouseUp, 50, 40))
    precondition(reopenedInk.shapes.count == countBeforeStroke + 1 && reopenedInk.selected?.points?.count == 3)
    reopenedInk.undo()
    precondition(reopenedInk.shapes.count == countBeforeStroke)
    try checkPrototypePanning(folder, count: count)
    LayoutCache.finishWrites()
    let bitmap = CGContext(
      data: nil, width: 4096, height: 2048, bitsPerComponent: 8, bytesPerRow: 0,
      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
    let url = folder.appendingPathComponent("photo.jpg")
    let dest = CGImageDestinationCreateWithURL(
      url as CFURL, UTType.jpeg.identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(dest, bitmap.makeImage()!, nil)
    precondition(CGImageDestinationFinalize(dest))
    let small = PreviewImages.thumbnail(url, PreviewImages.bucket(256 * 0.125 * 2))!
    let large = PreviewImages.thumbnail(url, PreviewImages.bucket(256 * 2 * 2))!
    precondition(small.width == 64 && large.width == 1024)
    print(
      "4096 × 2048 JPEG at 12.5% and 200% zoom, 2× display: \(small.width) × \(small.height) and \(large.width) × \(large.height) decoded pixels"
    )
  }

  static func checkPrototypePanning(_ folder: URL, count: Int) throws {
    struct Drawing: Encodable {
      let version = 1
      let shapes: [PrototypeShape]
    }
    let shapes = (0..<count).map { i in
      PrototypeShape(
        kind: i.isMultiple(of: 2) ? .rectangle : .ellipse,
        rect: CGRect(x: i % 100 * 150, y: i / 100 * 150, width: 110, height: 110), name: "Shape")
    }
    try JSONEncoder().encode(Drawing(shapes: shapes)).write(
      to: folder.appendingPathComponent("loom.prototype.json"))
    let document = PrototypeDocument()
    document.open(folder)
    precondition(document.shapes.count == count)
    let board = PrototypeBoard(document)
    board.frame.size = CGSize(width: 800, height: 600)
    board.update()
    board.draw(board.bounds)
    var times = [Double]()
    var maxPainted = 0
    for i in 0..<180 {
      board.positionForBenchmark(CGPoint(x: 1000 + i * 20, y: 1000 + i * 8))
      let start = ProcessInfo.processInfo.systemUptime
      board.draw(board.bounds)
      times.append((ProcessInfo.processInfo.systemUptime - start) * 1000)
      maxPainted = max(maxPainted, board.painted)
    }
    precondition((20...35).contains(maxPainted))
    board.positionForBenchmark(CGPoint(x: -1000, y: -1000))
    board.draw(board.bounds)
    precondition(board.painted == 0 && board.indexBuilds == 1)
    print(
      String(
        format:
          "Prototype, %d shapes and 180 pans: p95 offscreen draw %.2f ms, up to %d painted, one index build",
        count, times.sorted()[171], maxPainted))
  }
}
