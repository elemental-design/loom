import AppKit
import SwiftUI

#if STUDIO_WEB_CHECK
import WebKit

@MainActor
private final class ReadingCardPage: NSObject, WKNavigationDelegate {
  private var result: String?
  private var failure: Error?
  private let modes: [String]
  init(_ modes: [String]) { self.modes = modes }

  func measure(_ html: String) throws -> String {
    _ = NSApplication.shared
    NSApp.setActivationPolicy(.prohibited)
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .nonPersistent()
    let page = WKWebView(frame: NSRect(x: 0, y: 0, width: 390, height: 480), configuration: config)
    page.navigationDelegate = self
    defer { page.navigationDelegate = nil }
    page.loadHTMLString(html, baseURL: nil)
    let limit = Date(timeIntervalSinceNow: 15)
    while result == nil && failure == nil && Date() < limit {
      RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.02))
    }
    if let failure { throw failure }
    guard let result else { preconditionFailure("WebKit failed to measure the reading card") }
    return result
  }

  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: any Error) {
    failure = error
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    let source = """
      const card = document.querySelector("body > div")
      const button = card.querySelector("button")
      const result = []
      for (const key of modes) {
        document.documentElement.dataset.loomTheme = key
        const styles = getComputedStyle(card)
        const action = getComputedStyle(button)
        result.push({key, width:card.getBoundingClientRect().width, height:card.getBoundingClientRect().height,
          inset:styles.paddingLeft, gap:styles.rowGap, radius:styles.borderTopLeftRadius,
          fill:action.backgroundColor, label:getComputedStyle(button.firstElementChild).color,
          buttonHeight:action.height, surface:styles.backgroundColor, text:getComputedStyle(card.children[1]).color,
          highlight:styles.getPropertyValue("--loom-color-highlight").trim()})
      }
      return JSON.stringify(result)
      """
    webView.callAsyncJavaScript(source, arguments: ["modes": modes], in: nil, in: .page) { reply in
      switch reply {
      case .success(let value): self.result = value as? String
      case .failure(let error): self.failure = error
      }
    }
  }
}

private struct CardMetrics: Decodable {
  let key: String
  let width, height: CGFloat
  let gap, inset, radius, buttonHeight: String
  let fill, label, surface, text, highlight: String

  func check(colors: [String: String], gap nativeGap: CGFloat, inset nativeInset: CGFloat,
    radius nativeRadius: CGFloat, height nativeHeight: CGFloat) {
    func rgb(_ name: String) -> String {
      let hex = colors[name]!.dropFirst()
      let bytes = [0, 2, 4].map { Int(hex.dropFirst($0).prefix(2), radix: 16)! }
      return "rgb(" + bytes.map(String.init).joined(separator: ", ") + ")"
    }
    precondition(width == 390 && abs(height - nativeHeight) < 1, "Card bounds diverged in " + key)
    precondition(gap == "\(Int(nativeGap))px" && inset == "\(Int(nativeInset))px", "Card spacing diverged in " + key)
    precondition(radius == "\(Int(nativeRadius))px" && buttonHeight == "44px")
    precondition(fill == rgb("action.fill") && label == rgb("action.label"), "Button colors diverged in " + key)
    precondition(surface == rgb("surface") && text == rgb("textPrimary") && highlight == colors["highlight"])
  }
}
#endif

@main
struct LibraryCheck {
  @MainActor static func main() throws {
    var files = Array(CommandLine.arguments.dropFirst())
    #if STUDIO_WEB_CHECK
      let html = try String(contentsOfFile: files.removeFirst(), encoding: .utf8)
      let page = ReadingCardPage(LoomTokens.Theme.names)
      let results = try JSONDecoder().decode([CardMetrics].self, from: Data(try page.measure(html).utf8))
      precondition(results.count == 8)
      var web = Dictionary(uniqueKeysWithValues: results.map { ($0.key, $0) })
    #endif
    let replies = try files.map {
      try JSONDecoder().decode(Envelope.self, from: Data(contentsOf: URL(fileURLWithPath: $0)))
    }
    precondition(replies[1].libraryCheck?.checked == 8)
    precondition(replies[3].tokenReview?.files.count == 3)
    let theme = LoomTokens.Theme(name: "brand=ember,density=compact,mode=dark")!
    precondition(LoomTokens.Theme.names.count == 8)
    precondition(LoomTokens.Theme(name: "mistyped") == nil)
    precondition(LoomTokens.Theme.automatic.spacing("card.gap", LoomTokens.Spacing.sCardGap) == 16)
    precondition(theme.spacing("card.gap", LoomTokens.Spacing.sCardGap) == 8)
    precondition(theme.spacing("card.inset", LoomTokens.Spacing.sCardInset) == 16)
    precondition(theme.radius("card", LoomTokens.Radius.card) == 16)
    let highlight = theme.color("highlight", .clear).resolve(in: EnvironmentValues())
    precondition(abs(highlight.opacity - 31.0 / 255) < 0.001 && abs(highlight.red - 1) < 0.001)
    let ember = theme.color("action.fill", .clear).resolve(in: EnvironmentValues())
    precondition(abs(ember.red - 1) < 0.001 && abs(ember.green - 0.67) < 0.003 && abs(ember.blue - 0.43) < 0.003)
    _ = LibraryCard(section: "Books", headline: "Story", summary: "Read later", saved: false, onSave: {})
      .environment(\.loomTheme, theme)
    var heights: [CGFloat] = []
    for index in [0, 2] + Array(4..<replies.count) {
      let state = replies[index].state!
      let studio = Studio()
      studio.state = state
      let tint = NSColor(loomHex: state.colors["highlight"]!)
      precondition(abs(tint.alphaComponent - 31.0 / 255) < 0.001)
      let role = replies[index].libraryReport?.tokens.first { $0.path == "color.action.fill" }
      precondition(role?.hex == state.colors["action.fill"])
      precondition(state.tokens?.library?.axes.count == 3)
      let context = state.tokens!.library!.context
      let key = context.keys.sorted().map { $0 + "=" + context[$0]! }.joined(separator: ",")
      precondition(state.spacing["card.gap"] == (context["density"] == "regular" ? 16 : 8))
      let swift = LoomTokens.Theme(name: key)!
      precondition(swift.spacing("card.gap", LoomTokens.Spacing.sCardGap) == state.spacing["card.gap"])
      precondition(swift.spacing("card.inset", LoomTokens.Spacing.sCardInset) == state.spacing["card.inset"])
      for (name, hex) in state.colors {
        let expected = NSColor(loomHex: hex)
        let actual = swift.color(name, .clear).resolve(in: EnvironmentValues())
        let channels = [expected.redComponent, expected.greenComponent, expected.blueComponent, expected.alphaComponent]
        let swiftChannels = [actual.red, actual.green, actual.blue, actual.opacity]
        precondition(zip(channels, swiftChannels).allSatisfy { abs($0 - CGFloat($1)) < 0.001 }, name + " in " + key)
      }
      let surface = CGContext(data: nil, width: 780, height: 960, bitsPerComponent: 8, bytesPerRow: 0,
        space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
      surface.scaleBy(x: 2, y: 2)
      NSGraphicsContext.current = NSGraphicsContext(cgContext: surface, flipped: true)
      let board = Board(studio)
      board.frame.size = CGSize(width: 390, height: 480)
      board.update()
      board.draw(board.bounds)
      precondition(board.rootFillForCheck == NSColor(loomHex: state.colors["surface"]!))
      precondition(board.painted > 1)
      let height = board.rootSizeForCheck!.height
      heights.append(height)
      #if STUDIO_WEB_CHECK
        guard let metrics = web.removeValue(forKey: key) else { preconditionFailure("Missing web theme " + key) }
        metrics.check(colors: state.colors, gap: state.spacing["card.gap"]!, inset: state.spacing["card.inset"]!,
          radius: state.radius["card"]!, height: height)
      #endif
    }
    precondition(heights[0] > heights[1], "Compact spacing must change layout on the native canvas")
    print("Native reading card heights", heights)
    #if STUDIO_WEB_CHECK
      precondition(web.isEmpty)
      print("React/Tailwind, WebKit and native token values and card layout verified for eight themes at width 390.")
    #endif
  }
}
