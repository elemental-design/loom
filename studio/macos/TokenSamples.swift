import AppKit
import SwiftUI

// Previews are made from the selected, resolved value. A composite never
// requires laying out its sample for every off-screen row in the library.
struct TokenCompositeSample: View {
  let type: String
  let value: Value
  let rootFontSize: CGFloat?

  static func supported(_ type: String) -> Bool {
    ["gradient", "shadow", "border", "strokeStyle", "cubicBezier", "transition"].contains(type)
  }
  private func length(_ dimension: Value?) -> CGFloat? {
    guard let fields = dimension?.object, let n = fields["value"]?.number else { return nil }
    if fields["unit"]?.text == "px" { return n }
    if fields["unit"]?.text == "rem", let rootFontSize { return rootFontSize * n }
    return nil
  }
  private func color(_ input: Value?) -> Color? {
    guard let input else { return nil }
    if let rgb = TokenDefaults.color(input) { return Color(nsColor: rgb) }
    if let fields = input.object, fields["colorSpace"]?.text == "display-p3",
       case .array(let channels) = fields["components"], channels.count == 3,
       let r = channels[0].number, let g = channels[1].number, let b = channels[2].number,
       [r, g, b].allSatisfy({ (0...1).contains($0) }) {
      return Color(.displayP3, red: r, green: g, blue: b, opacity: fields["alpha"]?.number ?? 1)
    }
    return nil
  }
  private func caption(_ text: String) -> some View {
    Text(text).font(.system(size: 11, design: .monospaced)).foregroundStyle(TokenInk.secondary)
      .lineLimit(1).minimumScaleFactor(0.75).help(text)
  }

  var body: some View {
    VStack(spacing: 7) {
      switch type {
      case "gradient": gradient
      case "shadow": shadow
      case "border", "strokeStyle": stroke
      case "cubicBezier", "transition": curve
      default: EmptyView()
      }
    }.padding(12).frame(maxWidth: .infinity).frame(height: 124)
      .background(TokenInk.sidebar, in: RoundedRectangle(cornerRadius: 10))
      .clipShape(RoundedRectangle(cornerRadius: 10))
  }

  private var unavailable: some View {
    VStack(spacing: 8) {
      Image(systemName: "eye.slash").font(.title2)
      Text("Inspect the resolved value").font(.caption)
    }.foregroundStyle(TokenInk.secondary)
  }

  @ViewBuilder private var gradient: some View {
    if case .array(let values) = value, !values.isEmpty {
      let stops: [Gradient.Stop] = values.compactMap { stop in
        guard let fields = stop.object, let paint = color(fields["color"]), let pos = fields["position"]?.number else { return nil }
        return Gradient.Stop(color: paint, location: pos)
      }
      if stops.count == values.count {
        let ordered = stops.sorted { $0.location < $1.location }
        LinearGradient(stops: ordered, startPoint: .leading, endPoint: .trailing)
          .clipShape(RoundedRectangle(cornerRadius: 7))
          .overlay(RoundedRectangle(cornerRadius: 7).strokeBorder(Color.primary.opacity(0.12)))
        Canvas { context, size in
          for stop in ordered {
            let x = 5 + stop.location * max(0, size.width - 10)
            let marker = Path(ellipseIn: CGRect(x: x - 4.5, y: 1, width: 9, height: 9))
            context.fill(marker, with: .color(stop.color))
            context.stroke(marker, with: .color(Color.primary.opacity(0.25)))
          }
        }.frame(height: 11).accessibilityHidden(true)
        caption("\(stops.count) " + (stops.count == 1 ? "stop" : "stops") + " · horizontal sample")
      } else { unavailable }
    } else { unavailable }
  }

  private struct Layer {
    let color: Color
    let x, y, blur, spread: CGFloat
    let inset: Bool
  }
  private func layer(_ value: Value) -> Layer? {
    guard let fields = value.object, let paint = color(fields["color"]), let x = length(fields["offsetX"]),
       let y = length(fields["offsetY"]), let blur = length(fields["blur"]), let spread = length(fields["spread"]),
       [x, y, blur, spread].allSatisfy(\.isFinite) else { return nil }
    return Layer(color: paint, x: x, y: y, blur: max(0, blur), spread: spread, inset: fields["inset"] == .bool(true))
  }
  private var layers: [Value] {
    if case .array(let values) = value { return values }
    return [value]
  }
  @ViewBuilder private var shadow: some View {
    let all = layers
    let effects = all.compactMap(layer)
    if !effects.isEmpty, effects.count == all.count {
      let extent = effects.map { max(abs($0.x), abs($0.y)) + $0.blur + abs($0.spread) }.max() ?? 1
      let scale = min(1, 25 / max(1, extent))
      Canvas { context, size in
        let box = CGRect(x: size.width / 2 - 46, y: size.height / 2 - 20, width: 92, height: 40)
        let face = Path(roundedRect: box, cornerRadius: 9)
        for inset in [false, true] {
          if inset {
            context.fill(face, with: .color(TokenInk.background))
            context.clip(to: face)
          }
          for effect in effects.reversed() where effect.inset == inset {
            let gap = effect.spread * scale * (inset ? 1 : -1)
            let rect = box.insetBy(dx: gap, dy: gap).offsetBy(dx: effect.x * scale, dy: effect.y * scale)
            var shape = Path()
            if inset { shape.addRect(CGRect(origin: .zero, size: size).insetBy(dx: -50, dy: -50)) }
            if !rect.isEmpty { shape.addRoundedRect(in: rect, cornerSize: CGSize(width: max(0, 9-gap), height: max(0, 9-gap))) }
            context.drawLayer { layer in
              if effect.blur > 0 { layer.addFilter(.blur(radius: effect.blur * scale * 0.5)) }
              layer.fill(shape, with: .color(effect.color), style: FillStyle(eoFill: inset))
            }
          }
        }
        context.stroke(face, with: .color(Color.primary.opacity(0.09)))
      }.accessibilityHidden(true)
      caption("\(effects.count) " + (effects.count == 1 ? "shadow" : "shadows") + (scale < 1 ? " · scaled preview" : ""))
    } else { unavailable }
  }

  private func lineStyle(_ style: Value, width: CGFloat) -> StrokeStyle? {
    var dash: [CGFloat] = []
    var cap: CGLineCap = .butt
    if let fields = style.object, case .array(let lengths) = fields["dashArray"] {
      dash = lengths.compactMap(length)
      guard dash.count == lengths.count, dash.allSatisfy({ $0.isFinite && $0 >= 0 }),
         dash.isEmpty || dash.contains(where: { $0 > 0 }) else { return nil }
      if fields["lineCap"]?.text == "round" { cap = .round }
      if fields["lineCap"]?.text == "square" { cap = .square }
    } else {
      switch style.text {
      case "solid", "double": break
      case "dotted": dash = [0.01, width * 2.5]; cap = .round
      case "dashed": dash = [width * 3, width * 2]
      default: return nil
      }
    }
    return StrokeStyle(lineWidth: width, lineCap: cap, lineJoin: .round, dash: dash)
  }
  @ViewBuilder private var stroke: some View {
    let border = type == "border"
    let style = border ? value.object?["style"] : value
    let pixels = border ? length(value.object?["width"]) : 3
    let paint = border ? color(value.object?["color"]) : TokenInk.active
    if let style, let pixels, pixels.isFinite, pixels >= 0, let paint, let spec = lineStyle(style, width: min(pixels, 10)) {
      let double = style.text == "double"
      Canvas { context, size in
        let box = CGRect(x: 12, y: 8, width: size.width - 24, height: size.height - 16)
        for i in 0..<(double ? 2 : 1) {
          let gap = CGFloat(i) * spec.lineWidth * 2
          var path = Path()
          if border { path.addRoundedRect(in: box.insetBy(dx: gap, dy: gap), cornerSize: CGSize(width: 8, height: 8)) }
          else {
            let y = box.midY + gap - (double ? spec.lineWidth : 0)
            path.move(to: CGPoint(x: box.minX, y: y))
            path.addLine(to: CGPoint(x: box.maxX, y: y))
          }
          if pixels > 0 { context.stroke(path, with: .color(paint), style: spec) }
        }
      }.accessibilityHidden(true)
      let label = style.object?["lineCap"].map { "Custom · " + $0.text + " cap" } ?? style.text.capitalized
      caption(label + (border ? " · " + measure(value.object?["width"]) : ""))
    } else { unavailable }
  }
  private func measure(_ part: Value?) -> String {
    (part?.object?["value"]?.text ?? "") + (part?.object?["unit"]?.text ?? "")
  }
  @ViewBuilder private var curve: some View {
    let timing = type == "transition" ? value.object?["timingFunction"] : value
    if case .array(let coordinates) = timing, coordinates.count == 4,
       let x1 = coordinates[0].number, let y1 = coordinates[1].number,
       let x2 = coordinates[2].number, let y2 = coordinates[3].number {
      Canvas { context, size in
        let rect = CGRect(origin: .zero, size: size).insetBy(dx: 7, dy: 5)
        let low = min(0, y1, y2), high = max(1, y1, y2)
        func point(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
          CGPoint(x: rect.minX + x * rect.width, y: rect.maxY - (y - low) / (high - low) * rect.height)
        }
        let start = point(0, 0), end = point(1, 1)
        let a = point(x1, y1), b = point(x2, y2)
        var grid = Path()
        for i in 0...4 {
          let n = CGFloat(i) / 4
          grid.move(to: point(n, low)); grid.addLine(to: point(n, high))
          grid.move(to: point(0, n)); grid.addLine(to: point(1, n))
        }
        context.stroke(grid, with: .color(TokenInk.rule), lineWidth: 0.75)
        var handles = Path()
        handles.move(to: start); handles.addLine(to: a)
        handles.move(to: end); handles.addLine(to: b)
        context.stroke(handles, with: .color(TokenInk.active.opacity(0.65)), style: StrokeStyle(lineWidth: 1, dash: [3, 3]))
        var curve = Path()
        curve.move(to: start)
        curve.addCurve(to: end, control1: a, control2: b)
        context.stroke(curve, with: .color(TokenInk.active), style: StrokeStyle(lineWidth: 2.5, lineCap: .round))
        for p in [a, b] {
          let dot = Path(ellipseIn: CGRect(x: p.x-3, y: p.y-3, width: 6, height: 6))
          context.fill(dot, with: .color(TokenInk.background))
          context.stroke(dot, with: .color(TokenInk.active), lineWidth: 1.5)
        }
      }.accessibilityHidden(true)
      if type == "transition" {
        caption(measure(value.object?["duration"]) + " · delay " + measure(value.object?["delay"]))
      } else {
        caption(coordinates.map(\.text).joined(separator: ", "))
      }
    } else { unavailable }
  }
}
