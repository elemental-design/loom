import AppKit
import SwiftUI

extension NSColor {
  convenience init(loomHex hex: String) {
    let n = UInt32(hex.dropFirst().prefix(6), radix: 16) ?? 0
    let alpha = hex.utf8.count == 9 ? Int(hex.suffix(2), radix: 16) ?? 255 : 255
    self.init(
      srgbRed: CGFloat(n >> 16 & 255) / 255, green: CGFloat(n >> 8 & 255) / 255,
      blue: CGFloat(n & 255) / 255, alpha: CGFloat(alpha) / 255)
  }
}
extension LoomRect {
  fileprivate var rect: CGRect {
    CGRect(x: CGFloat(x), y: CGFloat(y), width: CGFloat(w), height: CGFloat(h))
  }
}
private func dim(_ value: Value?) -> LoomDimension {
  if let n = value?.number { return .init(kind: 1, value: Float(n)) }
  if let v = value?.text {
    if v == "fill" { return .init(kind: 3, value: 0) }
    if v == "hugging" { return .init(kind: 4, value: 0) }
    if v.hasSuffix("%"), let n = Float(v.dropLast()) { return .init(kind: 2, value: n / 100) }
  }
  return .init(kind: 0, value: 0)
}
struct CanvasHost: NSViewRepresentable {
  @ObservedObject var studio: Studio
  var playing = false
  var showHotspots = false
  var selectedBlock: String?
  var selectBlock: ((String?, Bool) -> Void)?
  func makeNSView(context: Context) -> Board { Board(studio, playing: playing) }
  func updateNSView(_ view: Board, context: Context) {
    view.showHotspots = showHotspots
    view.selectBlock = selectBlock
    view.update()
    view.showPageSelection(selectedBlock)
  }
}
private extension Layer {
  var canvasFillRole: String {
    type == "Divider" ? props["color"]?.text ?? "separator" : props["background"]?.text ?? ""
  }
}
private struct DrawItem {
  let layer: Layer, path: String, clip: Int?
  var text: NSAttributedString?, fill: NSColor?
  let image: URL?, radius: CGFloat, opacity: CGFloat
  let lineHeight: CGFloat
}
final class Board: NSView, NSTextFieldDelegate {
  let studio: Studio
  let playing: Bool
  private let componentPreview: ComponentPreview?
  private let comparisonDevice: PreviewDevice?
  private var viewportDevice: PreviewDevice { comparisonDevice ?? studio.device }
  private let comparisonTheme: String?
  private var paintTheme: String { comparisonTheme ?? studio.previewColorTheme }
  var selectBlock: ((String?, Bool) -> Void)?
  private var selectedBlockID: String?
  private var selectedBlockIndex: Int?
  func showPageSelection(_ id: String?) {
    let changed = id != selectedBlockID
    selectedBlockID = id
    selectedBlockIndex = nil
    guard playing, studio.mode == .pages, !placing, let id,
      let position = studio.playback?.visibleIds.firstIndex(of: id),
      let index = paths["0." + String(position)] else { return }
    selectedBlockIndex = index
    if changed { reveal(rects[index].rect) }
    needsDisplay = true
  }

  private var pressedAction: String?
  var showHotspots = false
  private var focusedControl: Int?
  private var playControls = [Int]()
  private var hintStart: TimeInterval?
  private var hintTimer: Timer?
  private var reduceHintMotion = false

  func revealHotspots() {
    guard playing, studio.mode == .play else { return }
    hintTimer?.invalidate()
    reduceHintMotion = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    hintStart = ProcessInfo.processInfo.systemUptime
    needsDisplay = true
    let timer = Timer(timeInterval: reduceHintMotion ? 0.65 : 1.0 / 30, repeats: true) { [weak self] timer in
      guard let self, let start = self.hintStart else { timer.invalidate(); return }
      if ProcessInfo.processInfo.systemUptime - start >= 0.64 {
        timer.invalidate()
        self.hintStart = nil
      }
      self.needsDisplay = true
    }
    RunLoop.main.add(timer, forMode: .common)
    hintTimer = timer
  }

  private func drawHotspots(visibleCount: Int) {
    #if STUDIO_BENCHMARK
      hotspotCount = 0
    #endif
    guard playing, studio.mode == .play, showHotspots || hintStart != nil || focusedControl != nil else { return }
    var opacity: CGFloat = showHotspots ? 0.85 : 0
    if let start = hintStart {
      let elapsed = ProcessInfo.processInfo.systemUptime - start
      let pulse = min(1, min(0.32 + elapsed / 0.08, max(0, (0.64 - elapsed) / 0.28)))
      opacity = max(opacity, reduceHintMotion ? 1 : pulse)
    }
    guard let cg = NSGraphicsContext.current?.cgContext else { return }
    for k in 0..<visibleCount {
      let i = Int(hits[k])
      let focused = i == focusedControl
      guard items[i].layer.action != nil, items[i].opacity > 0, focused || opacity > 0 else { continue }
      cg.saveGState()
      var ancestor = items[i].clip
      while let j = ancestor {
        shape(j, rects[j].rect).addClip()
        ancestor = items[j].clip
      }
      #if STUDIO_BENCHMARK
        hotspotCount += 1
      #endif
      let outline = shape(i, rects[i].rect)
      NSColor.systemBlue.withAlphaComponent(opacity * 0.19).setFill()
      outline.fill()
      NSColor.systemBlue.withAlphaComponent(focused ? 1 : opacity * 0.94).setStroke()
      outline.lineWidth = (focused ? 4 : 2) / scale
      outline.stroke()
      cg.restoreGState()
    }
  }

  private var items = [DrawItem](), rects = [LoomRect](), hits = [Int32]()
  private var paths = [String: Int]()
  private var index: UnsafeMutableRawPointer?
  private var identity = "", fitID = -1
  private var playbackAssetsRevision: String?
  private var screenCamera = "", fitScreenOnPaint = false
  private var viewportSize = CGSize.zero
  private var offset = CGPoint.zero, scale: CGFloat = 1
  private var pan: CGPoint?, startOffset = CGPoint.zero
  private var sizing: Int?, previewWidth: CGFloat?, previewHeight: CGFloat?
  private var resizeBoth = false
  private var drawingStart: CGPoint?, drawingEnd: CGPoint?, drawingParent: Int?, beforeLayer: Int?
  private var drawingRevision: String?
  private struct Move {
    let source: Int, start: CGPoint
    var active = false
  }
  private struct Slot {
    let parent: Int, before: Int?, guide: CGRect, selection: String
  }
  private var move: Move?, slot: Slot?
  private var pageMove: Move?, pageDropSlot: Int?
  private var siblingCache: [Int: [Int]] = [:]
  private let images = PreviewImages()
  private var appliedColorTheme = ""
  private var paintColors = [String: String]()
  private var glyphs = [String: NSImage]()
  private var editingField: NSTextField?
  private var commitText: ((String) -> Void)?
  private var cursorTool = CanvasTool.select
  private var draggingHand = false
  private var dotTile: NSColor?
  private var dotPitch: CGFloat = 0
  #if STUDIO_BENCHMARK
    func actionPointForCheck(_ name: String) -> CGPoint? {
      guard let i = items.firstIndex(where: { $0.layer.action == name }) else { return nil }
      let r = rects[i].rect
      return CGPoint(x: offset.x + r.midX * scale, y: offset.y + r.midY * scale)
    }
    var focusedActionForCheck: String? { focusedControl.flatMap { items[$0].layer.action } }
    private(set) var hotspotCount = 0
    private(set) var painted = 0, layouts = 0, cacheHits = 0
    private(set) var visibleImages = 0, paintedImages = 0, largestDecodedSide = 0
    var rootFillForCheck: NSColor? { items.first?.fill }
    var layerCountForCheck: Int { items.count }
    func cameraForCheck(zoom: CGFloat, y: CGFloat) {
      fitScreenOnPaint = false
      viewportSize = bounds.size
      scale = zoom
      offset = CGPoint(x: 0, y: -y)
    }
    func playbackHitForCheck(_ name: String) -> String? {
      guard let i = items.firstIndex(where: { $0.layer.action == name }) else { return nil }
      let r = rects[i].rect
      return action(at: CGPoint(x: r.midX, y: r.midY))
    }
    var rootSizeForCheck: CGSize? { rects.first?.rect.size }
    func slotForCheck(_ source: String, before target: String) -> String? {
      guard let from = paths[source], let to = paths[target], let parent = parentIndex(to) else {
        return nil
      }
      let r = rects[to].rect
      let p = isRow(parent) ? CGPoint(x: r.minX + 1, y: r.midY) : CGPoint(x: r.midX, y: r.minY + 1)
      siblingCache.removeAll()
      return dropSlot(at: p, source: from)?.selection
    }
    func positionForBenchmark(_ origin: CGPoint) { offset = origin }
  #endif
  override var isFlipped: Bool { true }
  override var acceptsFirstResponder: Bool { true }
  init(_ studio: Studio, playing: Bool = false, preview: ComponentPreview? = nil, comparisonTheme: String? = nil, comparisonDevice: PreviewDevice? = nil) {
    self.comparisonDevice = comparisonDevice
    self.comparisonTheme = comparisonTheme
    self.componentPreview = preview
    self.playing = playing
    self.studio = studio
    super.init(frame: NSRect(x: 0, y: 0, width: 720, height: 600))
    wantsLayer = true
    clipsToBounds = true
    images.requestThumbnail = { [weak studio] key, pixels in studio?.thumbnail(key, pixels: pixels)
    }
    images.invalidate = { [weak self] in self?.needsDisplay = true }
  }
  required init?(coder: NSCoder) { fatalError() }
  deinit { hintTimer?.invalidate(); loom_free(index) }
  private var current: Int? { playing ? nil : paths[studio.selectedPath] }
  // Keep hit testing in the original page layout. A tall preview must not swallow its own drop targets.
  private var placementCenters = [CGFloat]()
  private var insertCursor: NSCursor?
  private var cursorVersion = -1
  override func resetCursorRects() {
    super.resetCursorRects()
    if let insertCursor { addCursorRect(bounds, cursor: insertCursor) }
    else if !playing && cursorTool != .select { addCursorRect(bounds, cursor: .crosshair) }
  }
  func update() {
    if cursorTool != studio.tool {
      cursorTool = studio.tool
      window?.invalidateCursorRects(for: self)
    }
    guard let s = studio.state else { return }
    let isScreen = playing || s.item.screen == true
    guard var scene = componentPreview?.scene ?? (playing ? studio.playback?.scene : s.scene) else { return }
    let inserting = playing && studio.mode == .pages && studio.pageCandidate != nil
    if inserting && cursorVersion != studio.placementVersion {
      cursorVersion = studio.placementVersion
      let name = s.components.first { $0.id == studio.pageCandidate?.owner }?.name ?? "Insert"
      insertCursor = placementCursor(name)
      let version = cursorVersion
      DispatchQueue.main.async { [weak self] in
        guard let self, self.placing, self.cursorVersion == version, self.studio.placementFollowsPointer, let window = self.window else { return }
        let point = self.convert(window.mouseLocationOutsideOfEventStream, from: nil)
        if self.bounds.contains(point) { self.updatePlacement(at: self.world(point)) }
      }
      window?.invalidateCursorRects(for: self)
    } else if !inserting && insertCursor != nil {
      cursorVersion = -1
      insertCursor = nil
      window?.invalidateCursorRects(for: self)
    }
    let id = [
      s.root, s.revision, s.selected, String(s.index),
      inserting ? "place-\(studio.placementVersion)-\(studio.placementIndex)" : "",
      isScreen ? viewportDevice.rawValue : "", playing ? String(studio.playFrame) : "",
    ].joined(separator: "|")
    let screen =
      isScreen
      ? [s.root, playing ? studio.playback?.screen ?? "" : s.selected, viewportDevice.rawValue].joined(separator: "|") : ""
    let cameraChanged = screenCamera != screen
    if cameraChanged {
      screenCamera = screen
      fitScreenOnPaint = !screen.isEmpty
    }
    if id != identity {
      let first = identity.isEmpty
      identity = id
      cancelMove()
      drawingStart = nil
      drawingEnd = nil
      sizing = nil
      if !playing || playbackAssetsRevision != s.revision {
        images.reset(s.root, remote: componentPreview?.imageAssets ?? s.imageAssets ?? [:])
        playbackAssetsRevision = s.revision
      }
      let previous = focusedControl.map { (items[$0].path, items[$0].layer.action) }
      if inserting && (first || cameraChanged || placementFrame != studio.playFrame) {
        layoutScene(s, scene, isScreen)
        rememberPlacementCenters(scene)
      }
      if inserting, let candidate = studio.pageCandidate {
        scene.children.insert(candidate, at: min(studio.placementIndex, scene.children.count))
      }
      layoutScene(s, scene, isScreen)
      if playing && componentPreview == nil {
        playControls = items.indices.filter { items[$0].layer.action != nil && controlBounds($0) != nil }
        focusedControl = nil
        if !cameraChanged, let (path, action) = previous, let i = paths[path], items[i].layer.action == action,
          playControls.contains(i) { focusedControl = i }
      }
      if playing && studio.mode == .pages && !inserting {
        rememberPlacementCenters(scene)
      }
      if first { center() }
    } else if appliedColorTheme != paintTheme {
      paintColors = s.tokens?.themeColors?[paintTheme] ?? s.colors
      let colors = paintColors.mapValues { NSColor(loomHex: $0) }
      for i in items.indices {
        let layer = items[i].layer
        items[i].fill = colors[layer.canvasFillRole]
        if let text = items[i].text {
          let updated = NSMutableAttributedString(attributedString: text)
          updated.addAttribute(.foregroundColor, value: colors[layer.props["color"]?.text ?? "textPrimary"] ?? NSColor.labelColor,
            range: NSRange(location: 0, length: updated.length))
          items[i].text = updated
        }
      }
    }
    appliedColorTheme = paintTheme
    if fitID != studio.fitRequest {
      fitID = studio.fitRequest
      center()
    }
    if componentPreview == nil && scale != studio.zoom {
      zoom(to: studio.zoom, around: CGPoint(x: bounds.midX, y: bounds.midY))
    }
    needsDisplay = true
  }
  private var placementFrame = -1
  private func rememberPlacementCenters(_ scene: Layer) {
    placementFrame = studio.playFrame
    placementCenters = scene.children.indices.compactMap { index in
      paths["0." + String(index)].map { rects[$0].rect.midY }
    }
  }
  private func center() {
    guard let r = cameraBounds else { return }
    viewportSize = bounds.size
    offset = CGPoint(x: bounds.midX - r.midX * scale, y: bounds.midY - r.midY * scale)
  }
  private func zoom(to value: CGFloat, around p: CGPoint) {
    let z = min(8, max(0.04, value))
    let ratio = z / scale
    offset = CGPoint(x: p.x - (p.x - offset.x) * ratio, y: p.y - (p.y - offset.y) * ratio)
    scale = z
    needsDisplay = true
  }
  private func layoutScene(_ s: Snapshot, _ scene: Layer, _ isScreen: Bool) {
    #if STUDIO_BENCHMARK
      layouts += 1
    #endif
    items.removeAll(keepingCapacity: true)
    paths.removeAll(keepingCapacity: true)
    var styles = [LoomStyle]()
    paintColors = s.tokens?.themeColors?[paintTheme] ?? s.colors
    let colors = paintColors.mapValues { NSColor(loomHex: $0) }
    let alignment: [String: Int32] = [
      "start": 0, "center": 1, "end": 2, "stretch": 3, "spaceBetween": 4,
    ]
    func add(_ n: Layer, _ path: String, _ parent: Int, _ clip: Int?, _ opacity: CGFloat) {
      let i = items.count
      let p = n.props
      let row = n.type == "HStack" || n.type == "Pressable" && p["direction"]?.text != "vertical"
      var st = LoomStyle()
      st.parent = Int32(parent)
      st.axis =
        row ? 0 : n.type == "VStack" || n.type == "Pressable" ? 1 : n.type == "ZStack" ? 2 : 3
      st.align = alignment[p["align"]?.text ?? "stretch"] ?? 3
      st.justify = alignment[p["justify"]?.text ?? "start"] ?? 0
      st.width = dim(p["width"])
      st.height = dim(p["height"])
      st.padding = Float(s.spacing[p["padding"]?.text ?? ""] ?? 0)
      st.gap = Float(s.spacing[p["gap"]?.text ?? ""] ?? 0)
      if st.axis == 2 {
        let pos = (p["alignment"]?.text ?? "center").lowercased()
        st.align = pos.contains("top") ? 0 : pos.contains("bottom") ? 2 : 1
        st.justify = pos.contains("start") ? 0 : pos.contains("end") ? 2 : 1
      }
      var text: NSAttributedString?
      var image: URL?
      let fill = colors[n.canvasFillRole]
      var lineHeight: CGFloat = 0
      switch n.type {
      case "Text":
        let t =
          s.typography[p["typography"]?.text ?? "body"]
          ?? Typography(size: 16, line: 20, weight: 400)
        let weights: [Int: NSFont.Weight] = [
          100: .ultraLight, 200: .thin, 300: .light, 400: .regular, 500: .medium, 600: .semibold,
          700: .bold, 800: .heavy, 900: .black,
        ]
        let para = NSMutableParagraphStyle()
        para.minimumLineHeight = t.line
        para.maximumLineHeight = t.line
        para.alignment =
          p["align"]?.text == "center" ? .center : p["align"]?.text == "end" ? .right : .left
        let font = NSFont.systemFont(ofSize: t.size, weight: weights[Int(t.weight)] ?? .regular)
        text = NSAttributedString(
          string: p["content"]?.text ?? "",
          attributes: [
            .font: font,
            .foregroundColor: colors[p["color"]?.text ?? "textPrimary"] ?? NSColor.labelColor,
            .paragraphStyle: para,
          ])
        st.measure = 1
        lineHeight = t.line
      case "Spacer":
        st.spacer = 1
        st.minimum = Float(s.spacing[p["min"]?.text ?? ""] ?? 0)
      case "Divider":
        let vertical = p["axis"]?.text == "vertical"
        st.divider = 1
        if vertical {
          st.width = dim(.number(1))
          st.insetY = Float(s.spacing[p["inset"]?.text ?? ""] ?? 0)
        } else {
          st.height = dim(.number(1))
          st.insetX = Float(s.spacing[p["inset"]?.text ?? ""] ?? 0)
        }
      case "Icon":
        st.width = dim(p["size"] ?? .number(20))
        st.height = st.width
      case "Image":
        image = images.url(p["src"]?.text ?? "")
        st.measure = 1
      default: break
      }
      let alpha = opacity * (p["disabled"] == .bool(true) ? 0.5 : 1)
      paths[path] = i
      styles.append(st)
      items.append(
        DrawItem(
          layer: n, path: path, clip: clip, text: text, fill: fill, image: image,
          radius: s.radius[p["cornerRadius"]?.text ?? ""] ?? 0, opacity: alpha,
          lineHeight: lineHeight))
      for (j, child) in n.children.enumerated() {
        add(child, path + ".\(j)", i, p["clip"] == .bool(true) ? i : clip, alpha)
      }
    }
    add(scene, "0", -1, nil, 1)
    let viewport = isScreen ? viewportDevice.size : CGSize(width: 480, height: 640)
    if isScreen {
      if scene.props["width"]?.text == "fill" {
        styles[0].width = dim(.number(Double(viewport.width)))
      }
      if scene.props["height"]?.text == "fill" {
        styles[0].height = dim(.number(Double(viewport.height)))
      }
    }
    let cache = playing ? nil : LayoutCache(
      root: s.root, component: s.selected, composition: s.index, viewport: viewport,
      revision: s.revision,
      images: items.filter { $0.layer.type == "Image" }.map {
        $0.image.map(images.intrinsic) ?? .zero
      })
    hits = Array(repeating: 0, count: items.count)
    loom_free(index)
    if let saved = cache?.load(count: items.count) {
      rects = saved
      index = loom_index(rects, Int32(rects.count))
      #if STUDIO_BENCHMARK
        cacheHits += 1
      #endif
      return
    }
    rects = Array(repeating: LoomRect(), count: items.count)
    index = loom_layout(
      styles, Int32(styles.count), Float(viewport.width), Float(viewport.height),
      Unmanaged.passUnretained(self).toOpaque(),
      { ctx, i, width, w, h in
        guard let ctx else { return }
        let b = Unmanaged<Board>.fromOpaque(ctx).takeUnretainedValue()
        let item = b.items[Int(i)]
        let limit = CGFloat(width.isFinite ? max(width, 1) : 1_000_000)
        var size = CGSize.zero
        if let text = item.text {
          size =
            text.boundingRect(
              with: NSSize(width: limit, height: 1_000_000),
              options: [.usesLineFragmentOrigin, .usesFontLeading]
            ).size
          size.height = max(size.height, item.lineHeight)
          if let lines = item.layer.props["lines"]?.number {
            size.height = min(size.height, lines * item.lineHeight)
          }
        } else if let url = item.image {
          let original = b.images.intrinsic(url)
          let target = item.layer.props["width"]?.number ?? min(limit, original.width)
          size = CGSize(width: target, height: target * original.height / max(1, original.width))
        } else {
          size = CGSize(width: 48, height: 48)
        }
        w?.pointee = Float(ceil(size.width))
        h?.pointee = Float(ceil(size.height))
      }, &rects)
    if index != nil { cache?.store(rects) }
  }
  private func world(_ point: CGPoint) -> CGPoint {
    CGPoint(x: (point.x - offset.x) / scale, y: (point.y - offset.y) / scale)
  }
  private func visible(_ r: CGRect) -> Int {
    Int(
      loom_visible(
        index, LoomRect(x: Float(r.minX), y: Float(r.minY), w: Float(r.width), h: Float(r.height)),
        &hits, Int32(items.count)))
  }
  private func shape(_ i: Int, _ r: CGRect) -> NSBezierPath {
    let radius = min(items[i].radius, min(r.width, r.height) / 2)
    return NSBezierPath(roundedRect: r, xRadius: radius, yRadius: radius)
  }
  private func drawAsset(_ item: DrawItem, _ rect: CGRect) {
    if item.layer.type == "Icon", let name = item.layer.props["name"]?.text {
      let tint = paintColors[item.layer.props["color"]?.text ?? "textPrimary"] ?? "#161918"
      let key = name + tint
      if glyphs[key] == nil, name.range(of: "^[a-z0-9-]+$", options: .regularExpression) != nil,
        let file = Bundle.main.url(forResource: name, withExtension: "svg", subdirectory: "icons"),
        let svg = try? String(contentsOf: file, encoding: .utf8)
      {
        glyphs[key] = NSImage(
          data: Data(svg.replacingOccurrences(of: "currentColor", with: tint).utf8))
      }
      glyphs[key]?.draw(
        in: rect, from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil
      )
      return
    }
    guard let url = item.image else {
      NSColor.systemGray.withAlphaComponent(0.18).setFill()
      rect.fill()
      NSImage(systemSymbolName: "photo", accessibilityDescription: "Missing local image")?.draw(
        in: rect.insetBy(dx: rect.width * 0.3, dy: rect.height * 0.3))
      return
    }
    let intrinsic = images.intrinsic(url)
    let mode = item.layer.props["resizeMode"]?.text ?? "cover"
    let sx = rect.width / max(1, intrinsic.width)
    let sy = rect.height / max(1, intrinsic.height)
    let f = mode == "contain" ? min(sx, sy) : max(sx, sy)
    let size =
      mode == "fill" ? rect.size : CGSize(width: intrinsic.width * f, height: intrinsic.height * f)
    let pixels = max(size.width, size.height) * scale * (window?.backingScaleFactor ?? 2)
    #if STUDIO_BENCHMARK
      visibleImages += 1
    #endif
    if let cg = images.image(url, pixels: pixels) {
      #if STUDIO_BENCHMARK
        paintedImages += 1
        largestDecodedSide = max(largestDecodedSide, max(cg.width, cg.height))
      #endif
      NSImage(cgImage: cg, size: size).draw(
        in: CGRect(
          x: rect.midX - size.width / 2, y: rect.midY - size.height / 2, width: size.width,
          height: size.height), from: .zero, operation: .sourceOver, fraction: 1,
        respectFlipped: true, hints: nil)
    }
  }
  override func draw(_ dirtyRect: NSRect) {
    // SwiftUI can measure this representable at zero before assigning its viewport.
    // Reconcile the camera against the actual drawing bounds on the first paint and on resize.
    if viewportSize != bounds.size {
      if componentPreview != nil { fitScreenOnPaint = true }
      offset.x += (bounds.width - viewportSize.width) / 2
      offset.y += (bounds.height - viewportSize.height) / 2
      viewportSize = bounds.size
    }
    if fitScreenOnPaint, let root = cameraBounds, bounds.width > 64, bounds.height > 64 {
      fitScreenOnPaint = false
      let fitted = max(
        0.04,
        min(1, (bounds.width - 40) / max(1, root.width), (bounds.height - 88) / max(1, root.height))
      )
      scale = fitted
      center()
      let camera = screenCamera
      DispatchQueue.main.async { [weak self] in
        guard let self, self.componentPreview == nil, self.screenCamera == camera else { return }
        self.studio.zoom = fitted
      }
    }
    NSColor(loomHex: "#E7E8E5").setFill()
    dirtyRect.fill()
    guard let cg = NSGraphicsContext.current?.cgContext else { return }
    let pitch = 16 * max(0.8, min(1.6, scale))
    if dotPitch != pitch {
      dotPitch = pitch
      let tile = NSImage(size: CGSize(width: pitch, height: pitch), flipped: false) { _ in
        NSColor(loomHex: "#C8CBC5").setFill()
        NSBezierPath(ovalIn: CGRect(x: 0, y: 0, width: 1.3, height: 1.3)).fill()
        return true
      }
      dotTile = NSColor(patternImage: tile)
    }
    cg.saveGState()
    cg.setPatternPhase(
      CGSize(
        width: offset.x.truncatingRemainder(dividingBy: pitch),
        height: offset.y.truncatingRemainder(dividingBy: pitch)))
    dotTile?.setFill()
    dirtyRect.fill(using: .sourceOver)
    cg.restoreGState()
    guard !items.isEmpty else { return }
    #if STUDIO_BENCHMARK
      painted = 0
      visibleImages = 0
      paintedImages = 0
      largestDecodedSide = 0
    #endif
    cg.saveGState()
    defer { cg.restoreGState() }
    cg.translateBy(x: offset.x, y: offset.y)
    cg.scaleBy(x: scale, y: scale)
    let viewport = CGRect(
      origin: world(bounds.origin),
      size: CGSize(width: bounds.width / scale, height: bounds.height / scale))
    if playing, studio.mode == .pages, let page = pageBounds {
      NSColor.white.setFill()
      page.fill()
    }
    images.beginFrame()
    let count = visible(viewport)
    for k in 0..<count {
      let i = Int(hits[k])
      let item = items[i]
      let r = rects[i].rect
      guard r.width * scale > 0.3, r.height * scale > 0.3 else { continue }
      cg.saveGState()
      var clip = item.clip
      var area = r.intersection(viewport)
      while let ancestor = clip {
        area = area.intersection(rects[ancestor].rect)
        if area.isEmpty { break }
        shape(ancestor, rects[ancestor].rect).addClip()
        clip = items[ancestor].clip
      }
      if area.isEmpty {
        cg.restoreGState()
        continue
      }
      #if STUDIO_BENCHMARK
        painted += 1
      #endif
      cg.setAlpha(item.opacity)
      if let fill = item.fill {
        fill.setFill()
        shape(i, r).fill()
      }
      if let text = item.text, item.lineHeight * scale > 1 {
        cg.clip(to: r)
        text.draw(with: r, options: [.usesLineFragmentOrigin, .usesFontLeading])
      } else if ["Image", "Icon"].contains(item.layer.type) {
        shape(i, r).addClip()
        drawAsset(item, r)
      }
      cg.restoreGState()
    }
    if placing, let i = paths["0." + String(studio.placementIndex)], let page = pageBounds {
      let card = rects[i].rect
      let green = NSColor(loomHex: "#16A566")
      green.withAlphaComponent(0.09).setFill()
      card.fill()
      drawPageGuide(y: card.minY, page: page)
    } else if let slot = pageDropSlot, let page = pageBounds, !placementCenters.isEmpty,
      let i = paths["0." + String(min(slot, placementCenters.count - 1))] {
      drawPageGuide(y: slot == placementCenters.count ? rects[i].rect.maxY : rects[i].rect.minY, page: page)
    }
    if playing, studio.mode == .pages, !placing, let index = selectedBlockIndex, rects.indices.contains(index) {
      let outline = shape(index, rects[index].rect)
      NSColor.controlAccentColor.setStroke()
      outline.lineWidth = 2 / scale
      outline.stroke()
    }
    images.endFrame()
    drawHotspots(visibleCount: count)
    if let slot {
      NSColor.controlAccentColor.setStroke()
      let outline = NSBezierPath(rect: rects[slot.parent].rect)
      outline.lineWidth = 1 / scale
      outline.stroke()
      NSColor.controlAccentColor.setFill()
      slot.guide.fill()
    }
    if let a = drawingStart, let b = drawingEnd, let parent = drawingParent {
      NSColor.systemPurple.withAlphaComponent(0.5).setStroke()
      let target = NSBezierPath(rect: rects[parent].rect)
      target.lineWidth = 1 / scale
      target.stroke()
      let draft = CGRect(
        x: min(a.x, b.x), y: min(a.y, b.y), width: max(1, abs(a.x - b.x)),
        height: max(1, abs(a.y - b.y)))
      NSColor.systemPurple.withAlphaComponent(0.18).setFill()
      draft.fill()
      let border = NSBezierPath(rect: draft)
      border.lineWidth = 1.5 / scale
      border.stroke()
    }
    if let i = current {
      var r = rects[i].rect
      if sizing == i, let previewWidth { r.size.width = previewWidth }
      if sizing == i, let previewHeight { r.size.height = previewHeight }
      let stroke = NSColor(loomHex: "#7453DA")
      stroke.setStroke()
      let box = NSBezierPath(rect: r)
      box.lineWidth = 1.4 / scale
      box.stroke()
      if resizable(i) {
        let side = 7 / scale
        let handle = CGRect(x: r.maxX - side / 2, y: r.midY - side / 2, width: side, height: side)
        NSColor.white.setFill()
        handle.fill()
        let border = NSBezierPath(rect: handle)
        border.lineWidth = 1 / scale
        border.stroke()
        if resizable(i, axis: "height") {
          let corner = CGRect(x: r.maxX - side / 2, y: r.maxY - side / 2, width: side, height: side)
          NSColor.white.setFill()
          corner.fill()
          let edge = NSBezierPath(rect: corner)
          edge.lineWidth = 1 / scale
          edge.stroke()
        }
      }
    }
  }
  private func resizable(_ i: Int, axis: String = "width") -> Bool {
    let n = items[i].layer
    guard ["HStack", "VStack", "ZStack", "Image", "Pressable"].contains(n.type) else {
      return false
    }
    if let expr = studio.state?.definitions[n.owner]?.find(n.node)?.props?[axis] {
      return expr.object?["lit"] != nil
    }
    return true
  }
  private func parentIndex(_ i: Int) -> Int? {
    guard let dot = items[i].path.lastIndex(of: ".") else { return nil }
    return paths[String(items[i].path[..<dot])]
  }
  private func hit(_ p: CGPoint) -> Int? {
    let count = visible(CGRect(x: p.x, y: p.y, width: 0.01 / scale, height: 0.01 / scale))
    for k in (0..<count).reversed() {
      let i = Int(hits[k])
      var clip = items[i].clip
      var inside = true
      while let ancestor = clip {
        if !shape(ancestor, rects[ancestor].rect).contains(p) {
          inside = false
          break
        }
        clip = items[ancestor].clip
      }
      if inside { return i }
    }
    return nil
  }
  private func drawPageGuide(y: CGFloat, page: CGRect) {
    NSColor(loomHex: "#16A566").setFill()
    CGRect(x: page.minX, y: y - 1.5 / scale, width: page.width, height: 3 / scale).fill()
    for x in [page.minX, page.maxX] {
      NSBezierPath(ovalIn: CGRect(x: x - 3 / scale, y: y - 3 / scale,
        width: 6 / scale, height: 6 / scale)).fill()
    }
  }

  private func cancelMove() {
    pageMove = nil
    pageDropSlot = nil
    move = nil
    slot = nil
    siblingCache.removeAll(keepingCapacity: true)
  }
  private func moveSource(_ hit: Int) -> Int? {
    var i: Int? = hit
    while let child = i {
      let layer = items[child].layer
      if (layer.instanceOwner ?? layer.owner) == studio.state?.selected {
        return layer.insertionAnchor != nil ? child : nil
      }
      i = parentIndex(child)
    }
    return nil
  }
  private func isRow(_ i: Int) -> Bool {
    let n = items[i].layer
    return n.type == "HStack" || (n.type == "Pressable" && n.props["direction"]?.text != "vertical")
  }
  private func dropSlot(at p: CGPoint, source: Int) -> Slot? {
    guard let hit = hit(p), let oldParent = parentIndex(source) else { return nil }
    let srcPath = items[source].path
    var target: Int? = hit
    while let i = target {
      let n = items[i].layer
      if n.owner == studio.state?.selected, n.canInsert, n.type != "ZStack",
        i != source, !items[i].path.hasPrefix(srcPath + ".")
      {
        // The edges of a sibling frame belong to the containing stack's reorder slots.
        let r = rects[i].rect
        let row = isRow(oldParent)
        let inset = min(12 / scale, (row ? r.width : r.height) / 4)
        if parentIndex(i) != oldParent
          || (row ? min(p.x - r.minX, r.maxX - p.x) : min(p.y - r.minY, r.maxY - p.y)) > inset
        {
          break
        }
      }
      target = parentIndex(i)
    }
    guard let parent = target else { return nil }
    let layer = items[parent].layer
    let row = isRow(parent)
    let children: [Int]
    if let known = siblingCache[parent] {
      children = known
    } else {
      children = layer.children.indices.compactMap { j in
        guard let i = paths[items[parent].path + ".\(j)"], i != source,
          items[i].layer.insertionAnchor != nil
        else { return nil }
        return i
      }
      siblingCache[parent] = children
    }
    var lo = 0
    var hi = children.count
    while lo < hi {
      let mid = (lo + hi) / 2
      let r = rects[children[mid]].rect
      if row ? p.x < r.midX : p.y < r.midY { hi = mid } else { lo = mid + 1 }
    }
    let before = lo < children.count ? children[lo] : nil
    let next = before.map { rects[$0].rect }
    let previous = lo == 0 ? nil : rects[children[lo - 1]].rect
    let bounds = rects[parent].rect
    let leading = next.map { row ? $0.minX : $0.minY }
    let trailing = previous.map { row ? $0.maxX : $0.maxY }
    let padding = studio.state?.spacing[layer.props["padding"]?.text ?? ""] ?? 0
    let edge: CGFloat
    if let leading, let trailing {
      edge = (leading + trailing) / 2
    } else {
      edge = leading ?? trailing ?? ((row ? bounds.minX : bounds.minY) + padding)
    }
    let guide =
      row
      ? CGRect(
        x: edge - 1 / scale, y: bounds.minY, width: 2 / scale, height: max(bounds.height, 8 / scale)
      )
      : CGRect(
        x: bounds.minX, y: edge - 1 / scale, width: max(bounds.width, 8 / scale), height: 2 / scale)
    var parts = items[parent].path.split(separator: ".").map { Int($0)! }
    let src = srcPath.split(separator: ".").map { Int($0)! }
    let old = src.last!
    let j =
      before.flatMap { items[$0].path.split(separator: ".").last.flatMap { Int($0) } }
      ?? layer.children.count
    if parts.count >= src.count, parts.prefix(src.count - 1).elementsEqual(src.dropLast()),
      parts[src.count - 1] > old
    {
      parts[src.count - 1] -= 1
    }
    parts.append(j - (oldParent == parent && old < j ? 1 : 0))
    return Slot(
      parent: parent, before: before, guide: guide,
      selection: parts.map(String.init).joined(separator: "."))
  }
  private func insertionParent(at p: CGPoint) -> Int? {
    var index = hit(p) ?? 0
    while items.indices.contains(index) {
      let n = items[index].layer
      if n.canInsert && n.owner == studio.state?.selected
        && !(n.type == "Pressable" && studio.tool == .button)
      {
        return index
      }
      guard let parent = parentIndex(index) else { break }
      index = parent
    }
    return nil
  }
  private func beginInsertion(_ point: CGPoint) {
    guard let parent = insertionParent(at: point) else {
      studio.message = "Select a component with a frame or stack to insert a layer."
      return
    }
    drawingStart = point
    drawingEnd = point
    drawingParent = parent
    drawingRevision = studio.state?.revision
    beforeLayer = nil
    let n = items[parent].layer
    let row = isRow(parent)
    if n.type != "ZStack" {
      for j in n.children.indices {
        guard let i = paths[items[parent].path + ".\(j)"], items[i].layer.insertionAnchor != nil
        else {
          continue
        }
        let r = rects[i].rect
        if row ? point.x < r.midX : point.y < r.midY {
          beforeLayer = i
          break
        }
      }
    }
    needsDisplay = true
  }
  private func finishInsertion(_ start: CGPoint, _ end: CGPoint, _ parent: Int) {
    guard studio.state?.revision == drawingRevision else {
      studio.message = "Source changed while drawing. Draw the layer again."
      return
    }
    let tool = studio.tool
    let dx = abs(end.x - start.x)
    let dy = abs(end.y - start.y)
    let defaultSize: CGSize =
      tool == .frame
      ? CGSize(width: 200, height: 144)
      : tool == .button ? CGSize(width: 104, height: 40) : CGSize(width: 96, height: 64)
    let click = max(dx, dy) * scale < 4
    let n = items[parent].layer
    var edit: [String: Any] = [
      "op": "draw", "tool": tool.rawValue, "node": n.node,
      "width": click ? defaultSize.width : max(1, dx.rounded()),
      "height": click ? defaultSize.height : max(1, dy.rounded()),
    ]
    if let beforeLayer { edit["beforeNode"] = items[beforeLayer].layer.insertionAnchor }
    let selection =
      beforeLayer.map { items[$0].path } ?? (items[parent].path + ".\(n.children.count)")
    studio.edit(edit, owner: n.owner, selecting: selection)
    studio.tool = .select
  }
  private func beginText(_ i: Int) {
    guard let s = studio.state, !studio.busy else { return }
    let n = items[i].layer
    let expression = s.definitions[n.owner]?.find(n.node)?.props?["content"]?.object
    if let parameter = expression?["param"]?.text, n.owner == s.selected,
      s.params.contains(where: { $0.name == parameter && $0.type == "string" })
    {
      commitText = { [weak studio] text in
        studio?.send([
          "op": "edit", "owner": s.selected, "revision": s.revision,
          "edit": ["op": "argument", "index": s.index, "key": parameter, "value": text],
        ])
      }
    } else if expression == nil || expression?["lit"] != nil {
      commitText = { [weak studio] text in
        studio?.setProperty("content", text, layer: n, revision: s.revision)
      }
    } else {
      studio.message = "This text uses a source expression. Edit its input in Composition."
      return
    }
    editingField?.removeFromSuperview()
    let r = rects[i].rect
    let field = NSTextField(string: n.props["content"]?.text ?? "")
    field.font = NSFont.systemFont(
      ofSize: max(12, (s.typography[n.props["typography"]?.text ?? "body"]?.size ?? 16) * scale))
    field.frame = CGRect(
      x: r.minX * scale + offset.x - 3, y: r.minY * scale + offset.y - 2,
      width: max(85, r.width * scale + 16), height: max(24, r.height * scale + 5))
    field.delegate = self
    editingField = field
    addSubview(field)
    window?.makeFirstResponder(field)
    field.selectText(nil)
  }
  func controlTextDidEndEditing(_ notification: Notification) {
    guard let field = notification.object as? NSTextField, field === editingField else { return }
    let commit = commitText
    commitText = nil
    editingField = nil
    field.removeFromSuperview()
    if (notification.userInfo?["NSTextMovement"] as? Int) != NSTextMovement.cancel.rawValue {
      commit?(field.stringValue)
    }
  }
  func control(_ control: NSControl, textView: NSTextView, doCommandBy commandSelector: Selector)
    -> Bool
  {
    if commandSelector == #selector(NSResponder.cancelOperation(_:)) {
      commitText = nil
      window?.makeFirstResponder(self)
      return true
    }
    return false
  }
  private func placementCursor(_ name: String) -> NSCursor {
    let pointer = NSCursor.arrow
    let font = NSFont.systemFont(ofSize: 11, weight: .medium)
    let title = NSAttributedString(string: "+ " + name, attributes: [.font: font, .foregroundColor: NSColor.white])
    let width = min(160, ceil(title.size().width) + 14)
    let image = NSImage(size: NSSize(width: width + 15, height: 36), flipped: true) { _ in
      pointer.image.draw(in: CGRect(origin: .zero, size: pointer.image.size), from: .zero,
        operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
      NSColor(loomHex: "#167544").setFill()
      NSBezierPath(roundedRect: CGRect(x: 15, y: 15, width: width, height: 19),
        xRadius: 5, yRadius: 5).fill()
      title.draw(in: CGRect(x: 22, y: 17, width: width - 12, height: 16))
      return true
    }
    return NSCursor(image: image, hotSpot: pointer.hotSpot)
  }

  private var cameraBounds: CGRect? { playing && studio.mode == .pages ? pageBounds : rects.first?.rect }
  private var pageBounds: CGRect? {
    guard var rect = rects.first?.rect else { return nil }
    rect.size.height = max(rect.height, viewportDevice.size.height)
    return rect
  }
  private var insertionTracking: NSTrackingArea?
  override func updateTrackingAreas() {
    super.updateTrackingAreas()
    if let insertionTracking { removeTrackingArea(insertionTracking) }
    let area = NSTrackingArea(rect: .zero, options: [.inVisibleRect, .activeInKeyWindow, .mouseMoved],
      owner: self, userInfo: nil)
    addTrackingArea(area)
    insertionTracking = area
  }
  private var placing: Bool { playing && studio.mode == .pages && studio.pageCandidate != nil }
  override func mouseMoved(with event: NSEvent) {
    guard placing, !studio.busy else { return }
    updatePlacement(at: world(convert(event.locationInWindow, from: nil)))
  }
  private func pageSlot(at p: CGPoint) -> Int? {
    guard pageBounds?.contains(p) == true else { return nil }
    var slot = 0
    var end = placementCenters.count
    while slot < end {
      let middle = slot + (end - slot) / 2
      if p.y < placementCenters[middle] { end = middle } else { slot = middle + 1 }
    }
    return slot
  }
  private func updatePlacement(at p: CGPoint) {
    guard let slot = pageSlot(at: p) else { return }
    if slot != studio.placementIndex {
      studio.placementIndex = slot
      update()
    }
  }
  override func mouseDown(with event: NSEvent) {
    window?.makeFirstResponder(self)
    pageMove = nil
    pageDropSlot = nil
    let point = convert(event.locationInWindow, from: nil)
    let p = world(point)
    if event.modifierFlags.contains(.option) || draggingHand {
      pan = point
      startOffset = offset
      return
    }
    if placing {
      if pageBounds?.contains(p) == true {
        updatePlacement(at: p)
        studio.placeComponent(keepPlacing: event.modifierFlags.contains(.shift))
      }
      return
    }
    if playing, studio.mode == .pages {
      guard !studio.busy else { return }
      var block: String?
      if let i = hit(p), let position = items[i].path.split(separator: ".").dropFirst().first.flatMap({ Int($0) }),
        let frame = studio.playback, frame.visibleIds.indices.contains(position) {
        block = frame.visibleIds[position]
        if event.clickCount == 1 && frame.visibleIds.count > 1 && placementFrame == studio.playFrame {
          pageMove = Move(source: position, start: point)
        }
      }
      // A pointer hit is already on screen. Only a sidebar selection should move the camera.
      selectedBlockID = block
      showPageSelection(block)
      selectBlock?(block, event.clickCount == 2)
      needsDisplay = true
      return
    }
    if playing {
      focusedControl = nil
      revealHotspots()
      pressedAction = action(at: p)
      return
    }
    if studio.tool != .select {
      beginInsertion(p)
      return
    }
    if let i = current, resizable(i), abs(p.x - rects[i].rect.maxX) * scale < 7 {
      let r = rects[i].rect
      resizeBoth = abs(p.y - r.maxY) * scale < 7 && resizable(i, axis: "height")
      if resizeBoth || abs(p.y - r.midY) * scale < 7 {
        sizing = i
        return
      }
    }
    if let i = hit(p) {
      let prior = current
      if event.clickCount == 1, !studio.busy {
        let source =
          prior.flatMap { selected in
            selected != 0 && items[i].path.hasPrefix(items[selected].path + ".")
              ? moveSource(selected) : nil
          } ?? moveSource(i)
        if let source { move = Move(source: source, start: point) }
      }
      studio.selectedPath = items[i].path
      if event.clickCount == 2 && items[i].layer.type == "Text" { beginText(i) }
      return
    }
    pan = point
    startOffset = offset
  }
  override func mouseDragged(with event: NSEvent) {
    let point = convert(event.locationInWindow, from: nil)
    if var drag = pageMove {
      if !drag.active && hypot(point.x - drag.start.x, point.y - drag.start.y) < 4 { return }
      drag.active = true
      pageMove = drag
      pageDropSlot = reorderSlot(for: drag, at: point)
      needsDisplay = true
      return
    }
    if var move {
      if !move.active && hypot(point.x - move.start.x, point.y - move.start.y) < 4 { return }
      move.active = true
      self.move = move
      if studio.selectedPath != items[move.source].path {
        studio.selectedPath = items[move.source].path
      }
      slot = dropSlot(at: world(point), source: move.source)
      needsDisplay = true
      return
    }
    if drawingStart != nil {
      drawingEnd = world(point)
      needsDisplay = true
      return
    }
    if let i = sizing, resizeBoth {
      previewHeight = max(1, (world(point).y - rects[i].rect.minY).rounded())
    }
    if let i = sizing {
      previewWidth = max(1, (world(point).x - rects[i].rect.minX).rounded())
      needsDisplay = true
    } else if let pan {
      offset = CGPoint(x: startOffset.x + point.x - pan.x, y: startOffset.y + point.y - pan.y)
      needsDisplay = true
    }
  }
  private func action(at point: CGPoint) -> String? {
    var index = hit(point)
    while let i = index {
      if items[i].layer.type == "Pressable" { return items[i].layer.action }
      index = parentIndex(i)
    }
    return nil
  }
  private func reorderSlot(for drag: Move, at point: CGPoint) -> Int? {
    guard drag.active, studio.mode == .pages, !placing, !studio.busy,
      placementFrame == studio.playFrame, bounds.contains(point), let slot = pageSlot(at: world(point)),
      slot != drag.source, slot != drag.source + 1 else { return nil }
    return slot
  }

  override func mouseUp(with event: NSEvent) {
    if playing {
      defer { pressedAction = nil; pan = nil; pageMove = nil; pageDropSlot = nil; needsDisplay = true }
      if let drag = pageMove, let frame = studio.playback,
        let slot = reorderSlot(for: drag, at: convert(event.locationInWindow, from: nil)),
        let order = frame.orderMovingVisibleBlock(from: drag.source, toSlot: slot) {
        studio.send(["op": "editPage", "selected": frame.screen, "revision": frame.digest,
          "page": ["kind": "reorder", "order": order]])
        return
      }
      if studio.mode == .play, !studio.busy, let pressedAction, action(at: world(convert(event.locationInWindow, from: nil))) == pressedAction {
        studio.send(["op": "playPress", "name": pressedAction])
      }
      return
    }
    if let move, move.active,
      let slot = dropSlot(
        at: world(convert(event.locationInWindow, from: nil)), source: move.source),
      let node = items[move.source].layer.insertionAnchor
    {
      let parent = items[slot.parent].layer
      var edit: [String: Any] = ["op": "move", "node": node, "parent": parent.node]
      if let i = slot.before { edit["beforeNode"] = items[i].layer.insertionAnchor }
      studio.edit(edit, owner: parent.owner, selecting: slot.selection)
    } else if let start = drawingStart, let parent = drawingParent {
      finishInsertion(start, world(convert(event.locationInWindow, from: nil)), parent)
    } else if let i = sizing, let width = previewWidth {
      let n = items[i].layer
      var edit: [String: Any] = ["op": "resize", "node": n.node, "width": Int(width)]
      if let height = previewHeight { edit["height"] = Int(height) }
      studio.edit(edit, owner: n.owner)
    }
    drawingStart = nil
    drawingEnd = nil
    drawingParent = nil
    cancelMove()
    beforeLayer = nil
    sizing = nil
    previewWidth = nil
    previewHeight = nil
    pan = nil
    needsDisplay = true
  }
  override func scrollWheel(with event: NSEvent) {
    if event.modifierFlags.contains(.command) {
      changeZoom(exp(-event.scrollingDeltaY / 150), event)
    } else {
      offset.x += event.scrollingDeltaX
      offset.y += event.scrollingDeltaY
      if placing { updatePlacement(at: world(convert(event.locationInWindow, from: nil))) }
      needsDisplay = true
    }
  }
  private func changeZoom(_ factor: CGFloat, _ event: NSEvent) {
    zoom(to: scale * factor, around: convert(event.locationInWindow, from: nil))
    studio.zoom = scale
  }
  override func magnify(with event: NSEvent) { changeZoom(1 + event.magnification, event) }
  private func controlBounds(_ i: Int) -> CGRect? {
    guard items[i].opacity > 0 else { return nil }
    var area = rects[i].rect
    var ancestor = items[i].clip
    while let j = ancestor {
      area = area.intersection(rects[j].rect)
      ancestor = items[j].clip
    }
    return area.isEmpty ? nil : area
  }

  private func stepFocus(backwards: Bool) -> Bool {
    let current = focusedControl.flatMap { playControls.firstIndex(of: $0) }
    let next = backwards ? (current ?? playControls.count) - 1 : (current ?? -1) + 1
    guard playControls.indices.contains(next) else { return false }
    let target = playControls[next]
    guard let area = controlBounds(target) else { return false }
    focusedControl = target
    reveal(area)
    needsDisplay = true
    return true
  }

  private func reveal(_ area: CGRect) {
    let frame = CGRect(x: offset.x + area.minX * scale, y: offset.y + area.minY * scale,
      width: area.width * scale, height: area.height * scale)
    let viewport = bounds.insetBy(dx: 8, dy: 8)
    func adjustment(_ start: CGFloat, _ end: CGFloat, _ low: CGFloat, _ high: CGFloat) -> CGFloat {
      if start < low || end - start > high - low { return low - start }
      return min(0, high - end)
    }
    offset.x += adjustment(frame.minX, frame.maxX, viewport.minX, viewport.maxX)
    offset.y += adjustment(frame.minY, frame.maxY, viewport.minY, viewport.maxY)
  }

  override func resignFirstResponder() -> Bool {
    guard super.resignFirstResponder() else { return false }
    focusedControl = nil
    pageMove = nil
    pageDropSlot = nil
    needsDisplay = true
    return true
  }

  override func keyDown(with event: NSEvent) {
    if playing {
      if event.keyCode == 53 && pageMove != nil {
        cancelMove()
        needsDisplay = true
        return
      }
      guard studio.mode == .play, event.modifierFlags.intersection([.command, .option, .control]).isEmpty else {
        super.keyDown(with: event)
        return
      }
      if event.keyCode == 48 {
        let backwards = event.modifierFlags.contains(.shift)
        if !stepFocus(backwards: backwards) {
          if backwards { window?.selectPreviousKeyView(self) } else { window?.selectNextKeyView(self) }
        }
      } else if [36, 49, 76].contains(event.keyCode), let i = focusedControl, let action = items[i].layer.action {
        if !studio.busy && !event.isARepeat { studio.send(["op": "playPress", "name": action]) }
      } else if event.characters == "?" { revealHotspots() }
      else { super.keyDown(with: event) }
      return
    }
    if event.keyCode == 53 {
      cancelMove()
      drawingStart = nil
      drawingEnd = nil
      studio.tool = .select
      needsDisplay = true
      return
    }
    if event.modifierFlags.intersection([.command, .control, .option]).isEmpty,
      let char = event.charactersIgnoringModifiers?.lowercased().first,
      let tool = CanvasTool.allCases.first(where: { $0.shortcut == char })
    {
      studio.tool = tool
      return
    }
    if event.keyCode == 49 {
      draggingHand = true
      NSCursor.openHand.set()
    } else {
      super.keyDown(with: event)
    }
  }
  override func keyUp(with event: NSEvent) {
    if event.keyCode == 49 {
      draggingHand = false
      NSCursor.arrow.set()
    } else {
      super.keyUp(with: event)
    }
  }
}
