import AppKit
import SwiftUI

@main
struct TokenWindowCheck {
  @MainActor static func main() throws {
    let output = URL(fileURLWithPath: CommandLine.arguments[1])
    _ = NSApplication.shared
    NSApp.setActivationPolicy(.prohibited)
    func read(_ name: String) throws -> Envelope {
      try JSONDecoder().decode(Envelope.self, from: Data(contentsOf: output.appendingPathComponent(name + ".json")))
    }
    func duration<T>(_ work: () throws -> T) rethrows -> (T, Double) {
      let start = DispatchTime.now().uptimeNanoseconds
      let result = try work()
      return (result, Double(DispatchTime.now().uptimeNanoseconds - start) / 1e6)
    }
    func stats(_ ms: [Double]) -> String {
      let sorted = ms.sorted()
      return String(format: "median %.3f ms, p95 %.3f ms", sorted[sorted.count / 2], sorted[Int(Double(sorted.count) * 0.95)])
    }
    func findTable(_ root: NSView) -> NSTableView? {
      if let table = root as? NSTableView, table.tableColumns.first?.identifier.rawValue == "Tokens" { return table }
      for child in root.subviews { if let result = findTable(child) { return result } }
      return nil
    }
    func checkTable(_ view: NSView, count: Int?, size: CGSize, measure: Bool) {
      let limit = Date(timeIntervalSinceNow: 5)
      while findTable(view) == nil && Date() < limit {
        RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.03))
        view.layoutSubtreeIfNeeded()
      }
      guard let table = findTable(view) else { preconditionFailure("Missing token table") }
      precondition(count == nil || table.numberOfRows == count)
      precondition(table.visibleRect.height > size.height - 288 && table.visibleRect.width >= 380,
        "Collapsed token table \(table.visibleRect)")
      precondition(table.selectedRow >= 0 && table.tableColumns[0].width >= 375)
      if !measure { return }
      guard let source = table.dataSource as? TokenTable.Coordinator else { preconditionFailure("Missing token data source") }
      precondition(TokenInspector.pathForCheck == source.parent.rows[table.selectedRow].id)
      var peak = 0
      var samples: [Double] = []
      var selections: [Double] = [], scrolls: [Double] = [], layouts: [Double] = []
      // Separate gesture-like scrolling without a selection change from
      // loading an entirely different row and inspector in one event.
      var scrollOnly: [Double] = []
      let first = table.selectedRow
      for i in 1...96 {
        let (_, latency) = duration {
          table.scrollRowToVisible(i * 3 + 10)
          view.layoutSubtreeIfNeeded()
          table.layoutSubtreeIfNeeded()
        }
        precondition(table.selectedRow == first)
        scrollOnly.append(latency)
        RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.005))
      }
      print("scroll with layout, same selection \(stats(scrollOnly))")
      for i in 0..<72 {
        let row = i == 71 ? table.numberOfRows - 1 : (i * 149) % table.numberOfRows
        let (_, latency) = duration {
          selections.append(duration { table.selectRowIndexes(IndexSet(integer: row), byExtendingSelection: false) }.1)
          scrolls.append(duration { table.scrollRowToVisible(row) }.1)
          layouts.append(duration {
            view.layoutSubtreeIfNeeded()
            table.layoutSubtreeIfNeeded()
          }.1)
        }
        precondition(table.selectedRow == row)
        precondition(NSLocationInRange(row, table.rows(in: table.visibleRect)))
        var live = 0
        table.enumerateAvailableRowViews { _, _ in live += 1 }
        peak = max(peak, live)
        samples.append(latency)
        RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.005))
        precondition(TokenInspector.pathForCheck == source.parent.rows[row].id, "Inspector fell behind row " + String(row))
      }
      precondition(peak > 0 && peak < 64, "Expected recycled rows, found \(peak)")
      print("\(table.numberOfRows) entries, peak \(peak) live rows, table selection + scroll layout \(stats(samples))")
      print("selection \(stats(selections)), scroll \(stats(scrolls)), layout \(stats(layouts))")
    }
    func checkResponseFraming() {
      let originals = [#"{"token":"café 🌑"}"#, #"{"rows":[]}"#, #"{"name":"a\nb"}"#].map { Data($0.utf8) }
      let stream = originals.reduce(Data()) { $0 + $1 + Data([10]) }
      for size in 1...stream.count {
        var reader = CompilerLines()
        var lines: [Data] = []
        for start in stride(from: 0, to: stream.count, by: size) {
          lines += reader.append(stream[start..<min(stream.endIndex, start + size)])
        }
        precondition(lines == originals)
      }
    }
    func benchmark() throws {
      let input = try Data(contentsOf: output.appendingPathComponent("large.json")) + Data([10])
      let (lines, framing) = duration {
        var reader = CompilerLines()
        var lines: [Data] = []
        for start in stride(from: 0, to: input.count, by: 4096) {
          lines += reader.append(input[start..<min(input.endIndex, start + 4096)])
        }
        return lines
      }
      precondition(lines.count == 1 && lines[0] == input.dropLast())
      let (payload, decode) = try duration { try JSONDecoder().decode(Envelope.self, from: lines[0]) }
      let (index, build) = duration { TokenIndex(payload.libraryReport!) }
      precondition(index.items.count == 10_000)
      print(String(format: "10k synthetic library, frame 4KiB chunks %.2f ms, decode %.2f ms, index %.2f ms", framing, decode, build))
      var search: [Double] = [], sort: [Double] = []
      let queries = ["", "palette", "scale", "action", "color 023", "card", "definitely-missing", "brand bright"]
      for i in 0..<160 {
        let query = TokenQuery(text: queries[i % queries.count], mostUsed: i >= 80)
        let (rows, time) = duration { index.filtered(query) }
        if query.text.isEmpty { precondition(rows.count == 10_000 && rows.position(rows[9999].id) == 9999) }
        if query.text == "definitely-missing" { precondition(rows.count == 0) }
        if query.text == "card" { precondition(rows.count > 0 && rows.count < 10_000) }
        if query.mostUsed {
          if i < 88 { precondition(zip(rows.indices, rows.indices.dropFirst()).allSatisfy { index.items[$0].used >= index.items[$1].used }) }
          sort.append(time)
        } else { search.append(time) }
      }
      print("filter \(stats(search)), filter with usage sort \(stats(sort))")
    }
    func keyboard() throws {
      let report = try read("library").libraryReport!
      let index = TokenIndex(report)
      precondition(index.filtered(TokenQuery(text: "fill", group: "color.action", kind: "color")).count == 2)
      let rows = index.filtered(TokenQuery(text: "fill #005457", group: "color.action", kind: "color"))
      precondition(rows.count == 1 && rows[0].id == "color.action.fill")
      precondition(index.filtered(TokenQuery(text: "FILL #005457")).count > 0)
      precondition(index.filtered(TokenQuery(text: "LIBRARYCARD")).count > 0)
      precondition(index.filtered(TokenQuery(text: "Reader experience")).count == 8)
      precondition(index.filtered(TokenQuery(group: "color.action", team: "Reader experience")).count == 2)
      precondition(index.filtered(TokenQuery(scope: "No team")).count == index.items.count - 8)
      precondition(index.filtered(TokenQuery(group: "color.action")).count == 2)
      var choice: String? = rows[0].id
      var operations: [TokenOperation] = []
      let picker = TokenTable(rows: rows, selected: Binding(get: { choice }, set: { choice = $0 }),
        focus: 0, asChoice: true, perform: { action, name in
          precondition(name == "color.action.fill")
          operations.append(action)
        })
      let view = NSHostingView(rootView: picker.frame(width: 414, height: 258))
      let frame = CGRect(x: 0, y: 0, width: 414, height: 258)
      let window = NSWindow(contentRect: frame, styleMask: [.borderless], backing: .buffered, defer: false)
      window.isReleasedWhenClosed = false
      window.contentView = view
      view.layoutSubtreeIfNeeded()
      RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.06))
      guard let table = findTable(view) else { preconditionFailure("Missing role picker") }
      precondition(table.selectedRow == 0)
      guard let cell = table.view(atColumn: 0, row: 0, makeIfNecessary: true) else {
        preconditionFailure("Missing visible field")
      }
      let label = cell.subviews.first { $0.accessibilityLabel() == "color.action.fill" }
      precondition((label?.accessibilityValue() as? String)?.contains("#005457") == true,
        "Expose the untruncated path and value to assistive technology")
      for (key, string) in [(36, "\r"), (49, " ")] {
        let event = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [], timestamp: 0,
          windowNumber: window.windowNumber, context: nil, characters: string, charactersIgnoringModifiers: string,
          isARepeat: false, keyCode: UInt16(key))!
        table.keyDown(with: event)
      }
      precondition(operations == [.edit, .mark])
      window.close()
      print("Keyboard commands, multi-term search, usage and enclosing group verified")
    }
    func fields() throws {
      var graph = TokenGraphDraft(type: "color")
      precondition(graph.columns == [[0], [1, 2], [3]])
      precondition(graph.connected(to: 2) == [2, 3])
      try graph.template!.write(to: output.appendingPathComponent("recipe.json"), atomically: true, encoding: .utf8)
      graph.nodes[0].name = "over"
      graph.nodes[1].name = "down"
      precondition(graph.output[2]["from"] == "over" && graph.output[2]["mixWith"] == "down")
      precondition(TokenGraphDraft(template: graph.template!, type: "color")?.output == graph.output)
      precondition(TokenGraphDraft(template: graph.template!, type: "dimension") == nil)
      graph.nodes[0].input = 3
      precondition(graph.columns == nil && TokenGraphDraft(template: graph.template!, type: "color") == nil)
      var scale = TokenGraphDraft(type: "dimension")
      let id = scale.add(to: 3, type: "dimension")
      precondition(scale.columns == [[0], [1, 2], [3], [id]])
      precondition(TokenGraphDraft(template: scale.template!, type: "number")?.output == scale.output)
      let defaults = Dictionary(uniqueKeysWithValues: TokenDefaults.types.map { ($0, TokenDefaults.value($0)) })
      precondition(TokenDefaults.types.count == 13)
      try JSONEncoder().encode(defaults).write(to: output.appendingPathComponent("defaults.json"))
      for hex in ["#02468A", "#94BC9D40", "#00000000", "#FFFFFF"] {
        let edited = TokenDefaults.applying(.tokenHex(hex), to: TokenDefaults.value("color"))
        precondition(TokenDefaults.hex(TokenDefaults.color(edited)!) == hex)
      }
    }
    func capture(_ name: String, _ width: CGFloat, _ height: CGFloat, _ dark: Bool = false) throws {
      let browser = ["library", "legacy", "variant", "large"].contains(name)
      let source = try read(browser || ["generate", "impact", "builder", "revise"].contains(name) ? name : "library")
      let studio = Studio()
      studio.folder = output
      studio.state = source.state
      studio.libraryReport = source.libraryReport
      studio.mode = .tokens
      let body: AnyView
      switch name {
      case "samples":
        let index = TokenIndex(source.libraryReport!)
        precondition(Set(index.library.map(\.type)) == Set(TokenDefaults.types))
        let paths = ["effects.banner", "effects.floating", "effects.dropZone", "effects.dash", "motion.ease", "motion.enter"]
        body = AnyView(LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 16) {
          ForEach(paths, id: \.self) { path in
            let token = index.library[index.byID[path]!]
            VStack(alignment: .leading, spacing: 7) {
              Text(path).font(.system(size: 13, weight: .semibold))
              TokenCompositeSample(type: token.type, value: token.value, rootFontSize: 16)
            }.padding(.horizontal, 4)
          }
        }.padding(16).background(TokenInk.background))
      case "graph":
        body = AnyView(TokenGraph(studio: studio, library: studio.tokens!.library!, index: TokenIndex(source.libraryReport!),
          initial: "color.action.fill", revision: studio.revision!, close: {}, inspect: { _ in }))
      case "revise":
        let index = TokenIndex(source.libraryReport!)
        let library = studio.tokens!.library!
        let original = TokenGraphRevision(focus: "palette.fillStates.midpoint", index: index, library: library)!
        precondition(original.input.path == "color.action.fill")
        precondition(original.draft.columns?.count == 3 && original.draft.nodes.first { $0.id == original.focus }?.operation == "mix")
        studio.recipePreview = source.recipePreview
        body = AnyView(TokenGraphBuilder(studio: studio, library: library, index: index, input: original.input,
          revision: studio.revision!, original: original, back: {}))
      case "builder":
        let index = TokenIndex(source.libraryReport!)
        studio.recipePreview = source.recipePreview
        body = AnyView(TokenGraphBuilder(studio: studio, library: studio.tokens!.library!, index: index,
          input: index.library[index.byID["color.action.fill"]!], revision: studio.revision!, back: {}))
      case "generate":
        let index = TokenIndex(source.libraryReport!)
        studio.recipePreview = source.recipePreview
        body = AnyView(TokenRecipeEditor(studio: studio, library: studio.tokens!.library!, index: index,
          input: index.library[index.byID["color.action.fill"]!], revision: studio.revision!, back: {}))
      case "impact":
        body = AnyView(LibraryImpact(review: source.tokenReview!).padding(16).background(TokenInk.background))
      case "chooser":
        body = AnyView(TokenChoicePanel(snapshot: studio.state!, catalog: studio.tokens!, group: .colors,
          current: "action.fill", theme: "", apply: { _ in }, inspect: { _ in }))
      case "sets":
        body = AnyView(TokenSetsEditor(studio: studio, organization: source.libraryReport!.management!, revision: studio.revision!))
      case "paint", "type", "alias", "create", "modifier":
        let index = TokenIndex(source.libraryReport!)
        let path = ["modifier": "states.hover", "paint": "palette.brand.strong", "type": "typography.body", "alias": "color.action.fill"][name]
        let item = path.map { index.library[index.byID[$0]!] }
        if name == "modifier", let token = item {
          studio.recipePreview = [RecipeOutput(path: token.path, value: token.value, hex: token.hex)]
        }
        body = AnyView(LibraryEditor(studio: studio, library: studio.tokens!.library!, index: index,
          item: item, group: "color.action", revision: studio.revision!))
      default: body = AnyView(StudioView(studio: studio))
      }
      let view = NSHostingView(rootView: body
        .environment(\.colorScheme, dark ? .dark : .light)
        .frame(width: width, height: height)
        .background(Color(nsColor: .windowBackgroundColor)))
      let frame = CGRect(x: 0, y: 0, width: width, height: height)
      let window = NSWindow(contentRect: frame, styleMask: [.borderless], backing: .buffered, defer: false)
      window.isReleasedWhenClosed = false
      window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
      window.contentView = view
      view.frame = frame
      view.layoutSubtreeIfNeeded()
      RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.3))
      view.layoutSubtreeIfNeeded()
      window.displayIfNeeded()
      if browser {
        checkTable(view, count: source.libraryReport?.tokens.count, size: frame.size, measure: name == "large")
      }
      if name == "chooser" {
        checkTable(view, count: studio.state!.colors.count, size: frame.size, measure: false)
      }
      let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(width), pixelsHigh: Int(height),
        bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
        bytesPerRow: 0, bitsPerPixel: 0)!
      bitmap.size = frame.size
      view.cacheDisplay(in: view.bounds, to: bitmap)
      let image = bitmap.representation(using: .png, properties: [:])!
      let file = name + "-" + String(Int(width)) + ".png"
      try image.write(to: output.appendingPathComponent(file))
      print(file, bitmap.pixelsWide, bitmap.pixelsHigh, image.count)
      window.close()
    }
    checkResponseFraming()
    try fields()
    try keyboard()
    try capture("library", 1200, 780)
    try capture("variant", 980, 620, true)
    try capture("library", 860, 510)
    try capture("legacy", 1200, 780)
    try capture("graph", 756, 508)
    try capture("samples", 608, 503)
    try capture("builder", 884, 578)
    try capture("revise", 884, 578, true)
    try capture("generate", 756, 555)
    try capture("impact", 712, 395)
    try capture("chooser", 394, 398)
    try capture("type", 615, 536)
    try capture("paint", 615, 536, true)
    try capture("modifier", 615, 536)
    try capture("alias", 615, 536)
    try capture("create", 615, 536)
    try capture("sets", 615, 462)
    if CommandLine.arguments.contains("--release") {
      try benchmark()
      try capture("large", 1200, 780)
    }
  }
}
