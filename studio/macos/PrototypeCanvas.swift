import AppKit
import SwiftUI

struct PrototypeCanvas: NSViewRepresentable {
  @ObservedObject var document: PrototypeDocument
  func makeNSView(context: Context) -> PrototypeBoard { PrototypeBoard(document) }
  func updateNSView(_ view: PrototypeBoard, context: Context) { view.update() }
}

final class PrototypeBoard: NSView {
  private let document: PrototypeDocument
  private var index: UnsafeMutableRawPointer?
  private var indexedRevision = -1
  private var indices: [UUID: Int] = [:]
  private var hits: [Int32] = []
  #if STUDIO_BENCHMARK
    private(set) var painted = 0, indexBuilds = 0
    func positionForBenchmark(_ point: CGPoint) { center = point }
  #endif
  deinit { loom_free(index) }
  private func boundsRecord(_ r: CGRect) -> LoomRect {
    LoomRect(x: Float(r.minX), y: Float(r.minY), w: Float(r.width), h: Float(r.height))
  }
  private func visible(_ area: CGRect) -> [Int] {
    if indexedRevision != document.revision {
      let boxes = document.shapes.map { shape in
        let bleed = shape.strokeWidth / 2
        return boundsRecord(shape.rect.insetBy(dx: -bleed, dy: -bleed))
      }
      indices = Dictionary(
        uniqueKeysWithValues: document.shapes.enumerated().map { ($0.element.id, $0.offset) })
      loom_free(index)
      index = loom_index(boxes, Int32(boxes.count))
      hits = Array(repeating: 0, count: boxes.count)
      indexedRevision = document.revision
      #if STUDIO_BENCHMARK
        indexBuilds += 1
      #endif
    }
    let count = loom_visible(index, boundsRecord(area), &hits, Int32(hits.count))
    return hits.prefix(Int(count)).map(Int.init)
  }
  private var scale: CGFloat = 1
  // World coordinate shown at the viewport center.
  private var center = CGPoint.zero
  private var centerRequest = -1
  private var selectionRevision = -1
  private var lastSelection = Set<UUID>()
  private var groupBounds: CGRect?
  private var spaceDown = false
  private var start = CGPoint.zero
  private var inkPoints: [CGPoint] = []
  private var inkPath = NSBezierPath()
  private enum Gesture {
    case inking
    case drawing(PrototypeShape)
    case moving(bounds: CGRect, duplicate: Bool)
    case marquee(Set<UUID>)
    case resizing(PrototypeShape, CGPoint)
    case panning(CGPoint)
  }
  private var gesture: Gesture?
  private var gestureRevision = -1
  private var preview: PrototypeShape?
  private var nudging = false
  private var delta = CGSize.zero
  private var marquee: CGRect?
  private var horizontalStops: [CGFloat] = [], verticalStops: [CGFloat] = []
  private var guideX: CGFloat?, guideY: CGFloat?
  private func nearest(_ values: [CGFloat], to points: [CGFloat]) -> (CGFloat, CGFloat?) {
    var distance = 5 / scale
    var best: (CGFloat, CGFloat?) = (0, nil)
    for point in points {
      var lo = 0
      var hi = values.count
      while lo < hi {
        let mid = (lo + hi) / 2
        if values[mid] < point { lo = mid + 1 } else { hi = mid }
      }
      for i in [lo - 1, lo] where values.indices.contains(i) {
        let diff = values[i] - point
        if abs(diff) < distance {
          distance = abs(diff)
          best = (diff, values[i])
        }
      }
    }
    return best
  }
  override var isFlipped: Bool { true }
  override var acceptsFirstResponder: Bool { true }

  init(_ document: PrototypeDocument) {
    self.document = document
    super.init(frame: .zero)
    wantsLayer = true
    clipsToBounds = true
  }
  required init?(coder: NSCoder) { fatalError() }

  func update() {
    if gesture != nil, gestureRevision != document.revision { cancelGesture() }
    if selectionRevision != document.revision || lastSelection != document.selectedIDs {
      selectionRevision = document.revision
      lastSelection = document.selectedIDs
      groupBounds = document.selectedGroup == nil ? nil : document.selectedShapes.reduce(CGRect.null) { $0.union($1.rect) }
    }
    if centerRequest != document.centerRequest {
      centerRequest = document.centerRequest
      let area = document.shapes.reduce(CGRect.null) { $0.union($1.rect) }
      center = area.isNull ? .zero : CGPoint(x: area.midX, y: area.midY)
    }
    scale = document.zoom
    needsDisplay = true
  }
  private func world(_ viewPoint: CGPoint) -> CGPoint {
    CGPoint(
      x: center.x + (viewPoint.x - bounds.midX) / scale,
      y: center.y + (viewPoint.y - bounds.midY) / scale)
  }
  private func point(_ event: NSEvent) -> CGPoint { convert(event.locationInWindow, from: nil) }
  private func corners(_ r: CGRect) -> [CGPoint] {
    [
      CGPoint(x: r.minX, y: r.minY), CGPoint(x: r.maxX, y: r.minY),
      CGPoint(x: r.maxX, y: r.maxY), CGPoint(x: r.minX, y: r.maxY),
    ]
  }
  override func draw(_ dirtyRect: NSRect) {
    #if STUDIO_BENCHMARK
      painted = 0
    #endif
    NSColor(loomHex: "#F6F5F3").setFill()
    dirtyRect.fill()
    guard let cg = NSGraphicsContext.current?.cgContext else { return }
    cg.saveGState()
    defer { cg.restoreGState() }
    cg.translateBy(x: bounds.midX, y: bounds.midY)
    cg.scaleBy(x: scale, y: scale)
    cg.translateBy(x: -center.x, y: -center.y)
    let area = CGRect(
      origin: world(dirtyRect.origin),
      size: CGSize(width: dirtyRect.width / scale, height: dirtyRect.height / scale))
    func ink(_ hex: String) -> NSColor {
      let color = NSColor(loomHex: hex)
      return document.wireframe ? color.usingColorSpace(.genericGray) ?? color : color
    }
    func paint(_ shape: PrototypeShape) {
      let bleed = shape.strokeWidth / 2
      guard shape.rect.insetBy(dx: -bleed, dy: -bleed).intersects(area) else { return }
      #if STUDIO_BENCHMARK
        painted += 1
      #endif
      let color = ink(shape.fill)
      if shape.kind == .text {
        NSAttributedString(
          string: shape.text,
          attributes: [.foregroundColor: color, .font: NSFont.systemFont(ofSize: shape.fontSize)]
        )
        .draw(with: shape.rect, options: [.usesLineFragmentOrigin, .usesFontLeading])
      } else {
        let path = shape.path()
        if shape.kind != .pen { color.setFill(); path.fill() }
        if shape.strokeWidth > 0 {
          ink(shape.stroke).setStroke()
          path.lineWidth = shape.strokeWidth
          path.stroke()
        }
      }
    }
    func outline(_ r: CGRect, handles: Bool) {
      NSColor(loomHex: "#7656C1").setStroke()
      let border = NSBezierPath(rect: r)
      border.lineWidth = 1 / scale
      border.stroke()
      if handles {
        let side = 7 / scale
        for p in corners(r) {
          let handle = CGRect(x: p.x - side / 2, y: p.y - side / 2, width: side, height: side)
          NSColor.white.setFill()
          handle.fill()
          let edge = NSBezierPath(rect: handle)
          edge.lineWidth = 1 / scale
          edge.stroke()
        }
      }
    }
    var moving = false
    var copying = false
    var layers = visible(area)
    if case .moving(_, let duplicate) = gesture {
      moving = true
      copying = duplicate
      let extra = visible(area.offsetBy(dx: -delta.width, dy: -delta.height))
        .filter { document.selectedIDs.contains(document.shapes[$0].id) }
      layers = Set(layers).union(extra).sorted()
    }
    if let preview, let i = indices[preview.id], !layers.contains(i) {
      layers.insert(i, at: layers.firstIndex(where: { $0 > i }) ?? layers.endIndex)
    }
    var outlines: [CGRect] = []
    var copies: [PrototypeShape] = []
    for i in layers {
      var shape = document.shapes[i]
      let selected = document.selectedIDs.contains(shape.id)
      if let preview, preview.id == shape.id { shape = preview }
      if moving && selected {
        let shifted = shape.translated(by: delta)
        if copying { copies.append(shifted) } else { shape = shifted }
        outlines.append(shifted.rect)
      } else if selected {
        outlines.append(shape.rect)
      }
      paint(shape)
    }
    for copy in copies { paint(copy) }
    if let groupBounds {
      outlines = [moving ? groupBounds.offsetBy(dx: delta.width, dy: delta.height) : groupBounds]
    }
    if case .drawing = gesture, let preview {
      paint(preview)
      outlines = [preview.rect]
    }
    if case .inking = gesture {
      NSColor(loomHex: "#443C58").setStroke()
      inkPath.lineWidth = 2
      inkPath.stroke()
    }
    for r in outlines {
      outline(r, handles: outlines.count == 1 && document.selectedIDs.count <= 1)
    }
    if let marquee {
      NSColor.systemPurple.withAlphaComponent(0.1).setFill()
      marquee.fill()
      outline(marquee, handles: false)
    }
    NSColor.systemPink.setStroke()
    let guides = NSBezierPath()
    guides.lineWidth = 1 / scale
    if let x = guideX {
      guides.move(to: CGPoint(x: x, y: area.minY))
      guides.line(to: CGPoint(x: x, y: area.maxY))
    }
    if let y = guideY {
      guides.move(to: CGPoint(x: area.minX, y: y))
      guides.line(to: CGPoint(x: area.maxX, y: y))
    }
    guides.stroke()
  }
  override func mouseDown(with event: NSEvent) {
    finishNudge()
    gestureRevision = document.revision
    window?.makeFirstResponder(self)
    let p = world(point(event))
    start = p
    preview = nil
    if spaceDown || document.tool == .hand {
      start = point(event)
      gesture = .panning(center)
    } else if !document.editable {
      return
    } else if document.tool == .pen {
      inkPoints = [p]
      inkPath = NSBezierPath()
      inkPath.move(to: p)
      gesture = .inking
    } else if document.tool != .select {
      let kind = document.tool
      let shape = PrototypeShape(
        kind: kind,
        rect: CGRect(
          origin: p, size: CGSize(width: kind == .card ? 240 : kind == .button ? 128 : kind == .text ? 180 : 96, height: kind == .card ? 160 : kind == .button ? 44 : kind == .text ? 36 : 96)),
        name: kind.rawValue)
      preview = shape
      gesture = .drawing(shape)
    } else if !event.modifierFlags.contains(.option), let selected = document.selected,
      let i = corners(selected.rect).firstIndex(where: {
        hypot(p.x - $0.x, p.y - $0.y) <= 7 / scale
      })
    {
      gesture = .resizing(selected, corners(selected.rect)[(i + 2) % 4])
    } else if let hit = visible(CGRect(x: p.x - 3 / scale, y: p.y - 3 / scale, width: 6 / scale, height: 6 / scale))
      .reversed().lazy.map({ self.document.shapes[$0] }).first(where: {
        $0.contains(p, tolerance: 3 / self.scale)
      })
    {
      let direct = event.clickCount > 1 || event.modifierFlags.contains(.command)
      let ids = document.selectionForHit(hit, individual: direct)
      if event.modifierFlags.contains(.shift) {
        if ids.isSubset(of: document.selectedIDs) {
          document.selectedIDs.subtract(ids)
          needsDisplay = true
          return
        }
        document.selectedIDs.formUnion(ids)
      } else if direct || !document.selectedIDs.contains(hit.id) {
        document.selectedIDs = ids
      }
      let selected = document.selectedShapes.reduce(CGRect.null) { $0.union($1.rect) }
      let copy = event.modifierFlags.contains(.option)
      gesture = .moving(bounds: selected, duplicate: copy)
      let viewport = CGRect(
        origin: world(bounds.origin),
        size: CGSize(width: bounds.width / scale, height: bounds.height / scale))
      let peers = visible(viewport).map { document.shapes[$0] }.filter {
        copy || !document.selectedIDs.contains($0.id)
      }
      horizontalStops = peers.flatMap { [$0.rect.minX, $0.rect.midX, $0.rect.maxX] }.sorted()
      verticalStops = peers.flatMap { [$0.rect.minY, $0.rect.midY, $0.rect.maxY] }.sorted()
    } else {
      if !event.modifierFlags.contains(.shift) { document.selection = nil }
      gesture = .marquee(document.selectedIDs)
    }
    needsDisplay = true
  }
  private func box(from anchor: CGPoint, to end: CGPoint, ratio: CGFloat?) -> CGRect {
    var dx = end.x - anchor.x
    var dy = end.y - anchor.y
    if let ratio {
      if abs(dx) >= abs(dy) * ratio {
        dy = (dy < 0 ? -1 : 1) * abs(dx) / ratio
      } else {
        dx = (dx < 0 ? -1 : 1) * abs(dy) * ratio
      }
    }
    return CGRect(
      x: min(anchor.x, anchor.x + dx), y: min(anchor.y, anchor.y + dy), width: max(1, abs(dx)),
      height: max(1, abs(dy)))
  }
  override func mouseDragged(with event: NSEvent) {
    let location = point(event)
    let p = world(location)
    let shift = event.modifierFlags.contains(.shift)
    switch gesture {
    case .inking:
      if let last = inkPoints.last, inkPoints.count < 8192, hypot(p.x-last.x, p.y-last.y) * scale >= 1 {
        inkPoints.append(p)
        inkPath.line(to: p)
      }
    case .drawing(var shape):
      shape.rect = box(from: start, to: p, ratio: shift ? 1 : nil)
      preview = shape
    case .moving(let bounds, _):
      delta = CGSize(width: p.x - start.x, height: p.y - start.y)
      guideX = nil
      guideY = nil
      if !event.modifierFlags.contains(.control) {
        let r = bounds.offsetBy(dx: delta.width, dy: delta.height)
        let x = nearest(horizontalStops, to: [r.minX, r.midX, r.maxX])
        let y = nearest(verticalStops, to: [r.minY, r.midY, r.maxY])
        delta.width += x.0
        delta.height += y.0
        guideX = x.1
        guideY = y.1
      }
    case .marquee:
      marquee = box(from: start, to: p, ratio: nil)
    case .resizing(var shape, let anchor):
      shape.rect = box(from: anchor, to: p, ratio: shift ? shape.width / shape.height : nil)
      preview = shape
    case .panning(let origin):
      center = CGPoint(
        x: origin.x - (location.x - start.x) / scale, y: origin.y - (location.y - start.y) / scale)
    case nil: return
    }
    needsDisplay = true
  }
  override func mouseUp(with event: NSEvent) {
    if case .inking = gesture, inkPoints.count >= 2 {
      var bounds = inkPath.bounds
      bounds.size.width = max(1, bounds.width)
      bounds.size.height = max(1, bounds.height)
      var shape = PrototypeShape(kind: .pen, rect: bounds, name: "Path")
      shape.points = inkPoints.map { CGPoint(x: ($0.x - bounds.minX) / bounds.width, y: ($0.y - bounds.minY) / bounds.height) }
      shape.strokeWidth = 2
      document.add(shape)
    } else if case .moving(_, let copy) = gesture, delta != .zero {
      document.translateSelection(by: delta, duplicate: copy)
    } else if case .marquee(let initial) = gesture, let marquee {
      var ids = initial
      var groups = Set<UUID>()
      for i in visible(marquee) {
        let shape = document.shapes[i]
        if let group = shape.ancestry.first { groups.insert(group.id) } else { ids.insert(shape.id) }
      }
      for group in groups { ids.formUnion(document.members(of: group)) }
      document.selectedIDs = ids
    } else if let preview {
      if case .drawing = gesture { document.add(preview) } else { document.update(preview) }
    }
    cancelGesture()
  }
  private func finishNudge() {
    guard nudging else { return }
    document.translateSelection(by: delta)
    cancelGesture()
  }
  private func cancelGesture() {
    inkPoints.removeAll(keepingCapacity: false)
    inkPath = NSBezierPath()
    nudging = false
    delta = .zero
    marquee = nil
    guideX = nil
    guideY = nil
    horizontalStops = []
    verticalStops = []
    preview = nil
    gesture = nil
    needsDisplay = true
  }
  override func resignFirstResponder() -> Bool {
    spaceDown = false
    finishNudge()
    cancelGesture()
    return super.resignFirstResponder()
  }
  private func zoom(_ factor: CGFloat, at point: CGPoint) {
    let anchor = world(point)
    scale = min(8, max(0.05, scale * factor))
    center = CGPoint(
      x: anchor.x - (point.x - bounds.midX) / scale, y: anchor.y - (point.y - bounds.midY) / scale)
    document.zoom = scale
    needsDisplay = true
  }
  override func magnify(with event: NSEvent) { zoom(1 + event.magnification, at: point(event)) }
  override func scrollWheel(with event: NSEvent) {
    if event.modifierFlags.contains(.command) {
      zoom(exp(-event.scrollingDeltaY / 150), at: point(event))
    } else {
      center.x -= event.scrollingDeltaX / scale
      center.y -= event.scrollingDeltaY / scale
      needsDisplay = true
    }
  }
  override func keyDown(with event: NSEvent) {
    if event.keyCode == 53 {
      cancelGesture()
      document.tool = .select
      return
    }
    if event.keyCode == 49 {
      spaceDown = true
      return
    }
    if event.modifierFlags.contains(.command), document.editable {
      switch event.charactersIgnoringModifiers?.lowercased() {
      case "a":
        document.selectedIDs = Set(document.shapes.map(\.id))
        return
      case "d":
        document.translateSelection(by: CGSize(width: 12, height: 12), duplicate: true)
        return
      default: break
      }
    }
    guard event.modifierFlags.intersection([.command, .option, .control]).isEmpty, document.editable
    else {
      super.keyDown(with: event)
      return
    }
    let step: CGFloat = event.modifierFlags.contains(.shift) ? 10 : 1
    let nudges: [UInt16: CGSize] = [
      123: CGSize(width: -step, height: 0), 124: CGSize(width: step, height: 0),
      125: CGSize(width: 0, height: step), 126: CGSize(width: 0, height: -step),
    ]
    if let nudge = nudges[event.keyCode], !document.selectedIDs.isEmpty {
      if !nudging {
        gestureRevision = document.revision
        gesture = .moving(bounds: .zero, duplicate: false)
        nudging = true
      }
      delta.width += nudge.width
      delta.height += nudge.height
      needsDisplay = true
      return
    }
    if event.keyCode == 51 || event.keyCode == 117 {
      document.removeSelected()
      return
    }
    if let tool = PrototypeTool.allCases.first(where: {
      $0.shortcut == event.charactersIgnoringModifiers?.uppercased()
    }) {
      document.tool = tool
      return
    }
    super.keyDown(with: event)
  }
  override func keyUp(with event: NSEvent) {
    if (123...126).contains(event.keyCode) && nudging {
      finishNudge()
      return
    }
    if event.keyCode == 49 { spaceDown = false } else { super.keyUp(with: event) }
  }
}
