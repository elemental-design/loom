import AppKit
import SwiftUI

/// Scope unmodified shortcuts to the workspace window, including its AppKit canvas.
struct PageKeyHandler: NSViewRepresentable {
  let handle: (NSEvent) -> Bool

  final class Monitor: NSView {
    var handle: ((NSEvent) -> Bool)?
    private var monitor: Any?
    override func viewDidMoveToWindow() {
      super.viewDidMoveToWindow()
      if let monitor { NSEvent.removeMonitor(monitor); self.monitor = nil }
      guard window != nil else { return }
      monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
        guard let self, let window = self.window, window.isKeyWindow, window.attachedSheet == nil,
          event.window === window, self.handle?(event) == true else { return event }
        return nil
      }
    }
    deinit { if let monitor { NSEvent.removeMonitor(monitor) } }
  }
  func makeNSView(context: Context) -> Monitor { Monitor() }
  func updateNSView(_ view: Monitor, context: Context) { view.handle = handle }
}

struct PageInsertRunner: View {
  @ObservedObject var studio: Studio
  let frame: Playback?
  let close: () -> Void
  let configure: (String, Int) -> Void
  @ViewState private var query = ""
  @ViewState private var index = 0
  @ViewState private var routing: LibraryItem?
  @ViewState private var destinations: [String: String] = [:]
  @ViewState private var sampleIndex = 0
  @FocusState private var focused: Bool

  private struct Result: Identifiable {
    let target, name, icon: String
    var sample: Int? = nil
    var id: String { sample.map { target + "#" + String($0) } ?? target }
  }
  private var results: [Result] {
    let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
      .drop(while: { $0 == "/" }).lowercased()
    let words = text.split(whereSeparator: { $0.isWhitespace }).map(String.init)
    let search = routing == nil && words.first == "insert" ? Array(words.dropFirst()) : words
    func matches(_ parts: String...) -> Bool {
      let searchable = parts.joined(separator: " ").lowercased()
      return search.allSatisfy { searchable.contains($0) }
    }
    let all: [Result]
    if routing != nil {
      all = (frame?.pages ?? []).filter { matches($0.title, $0.id) }
        .map { Result(target: $0.id, name: $0.title, icon: "rectangle.3.group") }
    } else {
      all = (studio.state?.components ?? []).flatMap { item -> [Result] in
        if matches(item.name, item.id) {
          return [Result(target: item.id, name: item.name, icon: "square.stack.3d.up")]
        }
        return item.compositions.enumerated().compactMap { index, name in
          guard matches(item.name, item.id, name) else { return nil }
          return Result(target: item.id, name: item.name + " · " + name,
            icon: "rectangle.on.rectangle", sample: index)
        }
      }
    }
    return all.sorted { a, b in
      let term = search.joined()
      let left = a.name.lowercased().hasPrefix(term), right = b.name.lowercased().hasPrefix(term)
      return left != right ? left : a.name.localizedStandardCompare(b.name) == .orderedAscending
    }
  }
  private func choose(_ result: Result, fallbackSample: Int) {
    guard !studio.busy, let frame else { return }
    let item: LibraryItem
    if let routing {
      guard let event = nextEvent else { return }
      destinations[event] = result.target
      if nextEvent != nil {
        query = ""
        index = 0
        focused = true
        return
      }
      item = routing
    }
    else if let match = studio.state?.components.first(where: { $0.id == result.target }) {
      if !(match.requiredEvents ?? []).isEmpty {
        sampleIndex = result.sample ?? fallbackSample
        routing = match
        query = ""
        index = 0
        focused = true
        return
      }
      item = match
    } else { return }
    studio.previewPlacement(["kind": "insert", "type": item.id, "sample": result.sample ?? fallbackSample,
      "destinations": destinations], frame: frame)
    close()
  }

  private var nextEvent: String? {
    routing?.requiredEvents?.first { destinations[$0] == nil }
  }

  var body: some View {
    let rows = results
    VStack(alignment: .leading, spacing: 0) {
      HStack {
        if routing == nil { Text("/").font(.title3.monospaced()).foregroundStyle(.secondary) }
        else { Image(systemName: "arrow.turn.down.right").foregroundStyle(.secondary) }
        TextField(routing == nil ? "insert ProfileCard" : "Choose destination page", text: $query)
          .textFieldStyle(.plain).font(.title3).focused($focused)
          .accessibilityLabel(routing == nil ? "Insert command" : "Destination page")
      }.padding(14)
      Divider()
      if let routing, let nextEvent {
        Text(routing.name + " · " + nextEvent + " opens")
          .font(.caption).foregroundStyle(.secondary).padding(.horizontal, 14).padding(.top, 8)
      }
      if rows.isEmpty {
        Text("No matches").foregroundStyle(.secondary).padding()
      } else {
        ScrollViewReader { reader in
          ScrollView {
            LazyVStack(spacing: 1) {
              ForEach(Array(rows.enumerated()), id: \.element.id) { offset, row in
                Button {
                  choose(row, fallbackSample: routing != nil || offset == index ? sampleIndex : 0)
                } label: {
                  HStack {
                    Label(row.name, systemImage: row.icon)
                    Spacer()
                    if offset == index { Image(systemName: "return").foregroundStyle(.secondary) }
                  }.padding(.horizontal, 10).frame(height: 32).contentShape(Rectangle())
                    .background(offset == index ? Color.accentColor.opacity(0.18) : .clear,
                      in: RoundedRectangle(cornerRadius: 5))
                }.buttonStyle(.plain).id(row.id).disabled(studio.busy || frame == nil)
              }
            }.padding(6)
          }.frame(height: CGFloat(min(rows.count, 7) * 33 + 12))
            .onChange(of: index) { _, next in
              if rows.indices.contains(next) { reader.scrollTo(rows[next].id) }
            }
        }
      }
      if routing == nil, rows.indices.contains(index) {
        Divider()
        HStack {
          if let item = studio.state?.components.first(where: { $0.id == rows[index].target }),
            rows[index].sample == nil, item.compositions.count > 1 {
            Picker("Composition", selection: $sampleIndex) {
              ForEach(item.compositions.indices, id: \.self) { i in Text(item.compositions[i]).tag(i) }
            }.labelsHidden().fixedSize().accessibilityLabel("Placement composition")
          }
          Spacer()
          Button("Edit inputs…") { configure(rows[index].target, rows[index].sample ?? sampleIndex) }.buttonStyle(.borderless).disabled(studio.busy || frame == nil)
        }.font(.caption).padding(10)
      }
    }.frame(width: 415).background(.regularMaterial, in: RoundedRectangle(cornerRadius: 12))
      .shadow(color: .black.opacity(0.25), radius: 16, y: 5)
      .onAppear { focused = true }
      .onChange(of: query) { _, _ in index = 0; if routing == nil { sampleIndex = 0 } }
      .onChange(of: index) { _, _ in if routing == nil { sampleIndex = 0 } }
      .background(PageKeyHandler { event in
        guard event.modifierFlags.intersection([.command, .option, .control]).isEmpty,
          (event.window?.firstResponder as? NSTextView)?.hasMarkedText() != true else { return false }
        switch event.keyCode {
        case 53: close()
        case 125: index = min(max(rows.count - 1, 0), index + 1)
        case 126: index = max(0, index - 1)
        case 36, 76: if rows.indices.contains(index) { choose(rows[index], fallbackSample: sampleIndex) }
        default: return false
        }
        return true
      })
  }
}
