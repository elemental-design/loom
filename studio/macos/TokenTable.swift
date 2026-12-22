import AppKit
import SwiftUI

enum TokenOperation { case inspect, edit, links, group, copyID, copyValue, copyReference, mark }

private final class TokenRow: NSTableRowView {
  private var hover = false
  private var area: NSTrackingArea?
  override var interiorBackgroundStyle: NSView.BackgroundStyle { .normal }
  override func updateTrackingAreas() {
    super.updateTrackingAreas()
    if let area { removeTrackingArea(area) }
    let track = NSTrackingArea(rect: bounds, options: [.inVisibleRect, .mouseEnteredAndExited, .activeInKeyWindow],
      owner: self, userInfo: nil)
    addTrackingArea(track)
    area = track
    hover = false
  }
  override func mouseEntered(with event: NSEvent) { hover = true; needsDisplay = true }
  override func mouseExited(with event: NSEvent) { hover = false; needsDisplay = true }
  override func drawBackground(in dirtyRect: NSRect) {
    TokenInk.surface.setFill()
    bounds.fill()
    if hover && !isSelected {
      TokenInk.hover.setFill()
      NSBezierPath(roundedRect: bounds.insetBy(dx: 6, dy: 2), xRadius: 7, yRadius: 7).fill()
    }
    TokenInk.separator.withAlphaComponent(0.65).setFill()
    CGRect(x: 60, y: bounds.maxY - 0.5, width: max(0, bounds.width - 76), height: 0.5).fill()
  }
  override func drawSelection(in dirtyRect: NSRect) {
    let box = bounds.insetBy(dx: 6, dy: 2)
    let region = NSBezierPath(roundedRect: box, xRadius: 7, yRadius: 7)
    TokenInk.selected.setFill()
    region.fill()
    TokenInk.accent.setFill()
    NSBezierPath(roundedRect: CGRect(x: 6, y: 12, width: 3, height: bounds.height - 24), xRadius: 1.5, yRadius: 1.5).fill()
    if isEmphasized && window?.isKeyWindow == true {
      TokenInk.accent.withAlphaComponent(0.55).setStroke()
      region.stroke()
    }
  }
}

extension NSColor {
  static func tokenHex(_ value: String) -> NSColor {
    NSColor(loomHex: value)
  }
}

private final class TokenSample: NSView {
  var item: TokenItem? { didSet { needsDisplay = true } }
  override func draw(_ dirtyRect: NSRect) {
    guard let item else { return }
    let rect = bounds.insetBy(dx: 1, dy: 1)
    let outline = NSBezierPath(roundedRect: rect, xRadius: 7, yRadius: 7)
    if let hex = item.hex {
      if hex.count == 9 {
        NSGraphicsContext.saveGraphicsState()
        outline.addClip()
        NSColor.white.setFill()
        rect.fill()
        NSColor(white: 0.83, alpha: 1).setFill()
        for y in 0..<6 { for x in 0..<6 where (x + y).isMultiple(of: 2) {
          CGRect(x: x * 6, y: y * 6, width: 6, height: 6).fill()
        } }
        NSGraphicsContext.restoreGraphicsState()
      }
      NSColor.tokenHex(hex).setFill()
      outline.fill()
      NSColor.labelColor.withAlphaComponent(0.13).setStroke()
      outline.stroke()
      return
    }
    TokenInk.subtle.withAlphaComponent(0.085).setFill()
    outline.fill()
    TokenInk.subtle.setFill()
    if item.radius {
      let r = min(9, max(0, (item.measure ?? 8) * 0.6))
      let square = NSBezierPath(roundedRect: rect.insetBy(dx: 7, dy: 7), xRadius: r, yRadius: r)
      TokenInk.subtle.setStroke()
      square.lineWidth = 1.5
      square.stroke()
    } else if item.kind == "dimension" || item.kind == "spacing" {
      let w = min(24, max(2, item.measure ?? 10))
      NSBezierPath(roundedRect: CGRect(x: rect.midX - w / 2, y: rect.midY - 3, width: w, height: 6),
        xRadius: 2, yRadius: 2).fill()
    } else {
      let content: String
      switch item.kind {
      case "typography", "fontFamily", "fontWeight": content = "Aa"
      case "number": content = "#"
      case "duration": content = "ms"
      case "cubicBezier", "transition": content = "↝"
      case "gradient": content = "◐"
      case "shadow": content = "◩"
      default: content = "□"
      }
      let font = NSFont.systemFont(ofSize: 14, weight: (item.weight ?? 400) >= 600 ? .bold : .medium)
      let style: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: TokenInk.subtle]
      let size = (content as NSString).size(withAttributes: style)
      (content as NSString).draw(at: CGPoint(x: rect.midX - size.width / 2, y: rect.midY - size.height / 2),
        withAttributes: style)
    }
  }
}

// Visible rows draw their labels together. Four NSTextFields per row used
// to force a new layout pass when a reused cell was configured on a jump.
// The single accessible text element retains the full, untruncated values.
private final class TokenLabels: NSView {
  private var heading = NSAttributedString()
  private var subtitle = ""
  private var value = ""
  private var uses = ""
  var valueWidth: CGFloat = 100
  var showUses = false
  override var isFlipped: Bool { true }
  private static func attributes(_ font: NSFont, _ color: NSColor, right: Bool = false,
    head: Bool = false) -> [NSAttributedString.Key: Any] {
    let paragraph = NSMutableParagraphStyle()
    paragraph.lineBreakMode = head ? .byTruncatingHead : .byTruncatingTail
    paragraph.alignment = right ? .right : .natural
    return [.font: font, .foregroundColor: color, .paragraphStyle: paragraph]
  }
  private static let headingStyle = attributes(.systemFont(ofSize: 13, weight: .medium), .labelColor, head: true)
  private static let subtitleStyle = attributes(.systemFont(ofSize: 11), TokenInk.subtle)
  private static let valueStyle = attributes(.monospacedSystemFont(ofSize: 12, weight: .regular), .labelColor, right: true)
  private static let usesStyle = attributes(.monospacedDigitSystemFont(ofSize: 12, weight: .regular), TokenInk.subtle, right: true)

  func show(_ item: TokenItem) {
    let name = NSMutableAttributedString(string: item.title, attributes: Self.headingStyle)
    if let dot = item.title.lastIndex(of: ".") {
      let range = NSRange(item.title.startIndex...dot, in: item.title)
      name.addAttributes([.foregroundColor: TokenInk.subtle, .font: NSFont.systemFont(ofSize: 13)], range: range)
    }
    if item.deprecated {
      name.addAttribute(.strikethroughStyle, value: NSUnderlineStyle.single.rawValue,
        range: NSRange(location: 0, length: name.length))
    }
    heading = name
    subtitle = (item.deprecated ? "Deprecated · " : item.overridden ? "Override · " : "") + item.detail
    value = item.summary
    uses = item.used == 0 ? "—" : String(item.used)
    setAccessibilityElement(true)
    setAccessibilityRole(.staticText)
    setAccessibilityLabel(item.title)
    setAccessibilityValue([value, subtitle, "\(item.used) uses"].joined(separator: ", "))
    needsDisplay = true
  }
  override func draw(_ dirtyRect: NSRect) {
    let right = bounds.width - (showUses ? 56 : 0)
    let column = max(0, right - valueWidth - 10)
    let y = bounds.midY
    heading.draw(in: CGRect(x: 0, y: y - 18, width: column, height: 18))
    (subtitle as NSString).draw(in: CGRect(x: 0, y: y + 1, width: column, height: 16),
      withAttributes: Self.subtitleStyle)
    (value as NSString).draw(in: CGRect(x: right - valueWidth, y: y - 8, width: valueWidth, height: 17),
      withAttributes: Self.valueStyle)
    if showUses {
      (uses as NSString).draw(in: CGRect(x: right + 12, y: y - 8, width: 40, height: 17),
        withAttributes: Self.usesStyle)
    }
  }
}

private final class TokenCell: NSTableCellView {
  private let sample = TokenSample()
  private let labels = TokenLabels()
  private var mark: NSButton?
  var toggle: (() -> Void)?
  private var lastSize: CGSize = .zero
  private var showMark = false

  override init(frame: NSRect) {
    super.init(frame: frame)
    sample.setAccessibilityElement(false)
    addSubview(sample)
    addSubview(labels)
  }
  required init?(coder: NSCoder) { fatalError() }
  @objc private func markRow() { toggle?() }

  func show(_ item: TokenItem, marked: Bool?) {
    sample.item = item
    labels.show(item)
    if let marked {
      if mark == nil {
        let control = NSButton(checkboxWithTitle: "", target: self, action: #selector(markRow))
        addSubview(control)
        mark = control
      }
      mark?.state = marked ? .on : .off
      mark?.setAccessibilityLabel("Select " + item.title)
    }
    mark?.isHidden = marked == nil
    toolTip = item.id + "\n" + item.summary + "   " + item.detail
    needsLayout = true
  }
  override func layout() {
    super.layout()
    let check = mark?.isHidden == false
    guard lastSize != bounds.size || showMark != check else { return }
    lastSize = bounds.size
    showMark = check
    let x: CGFloat = check ? 39 : 16
    let w = bounds.width
    mark?.frame = CGRect(x: 15, y: bounds.midY - 9, width: 18, height: 18)
    sample.frame = CGRect(x: x, y: bounds.midY - 17, width: 34, height: 34)
    labels.valueWidth = w > 500 ? 132 : w > 366 ? 100 : 79
    labels.showUses = w >= 404
    labels.frame = CGRect(x: x + 45, y: 0, width: max(0, w - x - 63), height: bounds.height)
    labels.needsDisplay = true
  }
}

private final class TokenList: NSTableView {
  var command: ((TokenOperation, Int) -> Void)?
  var context: ((Int) -> NSMenu?)?
  override func menu(for event: NSEvent) -> NSMenu? {
    let i = row(at: convert(event.locationInWindow, from: nil))
    return i >= 0 ? context?(i) : nil
  }
  override func keyDown(with event: NSEvent) {
    guard selectedRow >= 0 else { super.keyDown(with: event); return }
    switch event.keyCode {
    case 36, 76: command?(.edit, selectedRow)
    case 49: command?(.mark, selectedRow)
    default: super.keyDown(with: event)
    }
  }
  @objc func copy(_ sender: Any?) {
    if selectedRow >= 0 { command?(.copyID, selectedRow) }
  }
  override func performKeyEquivalent(with event: NSEvent) -> Bool {
    if event.charactersIgnoringModifiers == "c", event.modifierFlags.contains(.command),
      window?.firstResponder === self, selectedRow >= 0 {
      command?(event.modifierFlags.contains(.shift) ? .copyValue : .copyID, selectedRow)
      return true
    }
    return super.performKeyEquivalent(with: event)
  }
}

struct TokenTable: NSViewRepresentable {
  let rows: TokenRows
  @Binding var selected: String?
  let focus: Int
  var marked: Set<String>?
  var enabled = true
  var asChoice = false
  let perform: (TokenOperation, String) -> Void

  final class Coordinator: NSObject, NSTableViewDelegate, NSTableViewDataSource {
    var parent: TokenTable
    var syncing = false
    init(_ view: TokenTable) { parent = view }
    func numberOfRows(in tableView: NSTableView) -> Int { parent.rows.count }

    func tableView(_ tableView: NSTableView, rowViewForRow row: Int) -> NSTableRowView? {
      let key = NSUserInterfaceItemIdentifier("TokenRow")
      let view = tableView.makeView(withIdentifier: key, owner: self) as? TokenRow ?? TokenRow()
      view.identifier = key
      return view
    }
    func tableView(_ tableView: NSTableView, viewFor column: NSTableColumn?, row: Int) -> NSView? {
      let key = NSUserInterfaceItemIdentifier("TokenCell")
      guard row >= 0, row < parent.rows.count else { return nil }
      let cell = tableView.makeView(withIdentifier: key, owner: self) as? TokenCell ?? TokenCell()
      cell.identifier = key
      let item = parent.rows[row]
      cell.show(item, marked: parent.marked?.contains(item.title))
      let id = item.id
      cell.toggle = { [weak self] in self?.parent.perform(.mark, id) }
      return cell
    }
    func tableViewSelectionDidChange(_ notification: Notification) {
      guard !syncing, let table = notification.object as? NSTableView,
        table.selectedRow >= 0, table.selectedRow < parent.rows.count else { return }
      let id = parent.rows[table.selectedRow].id
      if parent.selected != id { parent.selected = id }
    }
    @objc func doubleClick(_ sender: NSTableView) { perform(.edit, sender.clickedRow) }
    func perform(_ action: TokenOperation, _ index: Int) {
      guard index >= 0, index < parent.rows.count else { return }
      parent.perform(action, parent.rows[index].id)
    }
    func menu(_ index: Int) -> NSMenu? {
      guard index >= 0, index < parent.rows.count else { return nil }
      let item = parent.rows[index]
      let menu = NSMenu()
      func add(_ label: String, _ operation: TokenOperation, _ image: String) {
        let action = NSMenuItem(title: label, action: #selector(invoke(_:)), keyEquivalent: "")
        action.target = self
        action.representedObject = { [weak self] in self?.parent.perform(operation, item.id) }
        action.image = NSImage(systemSymbolName: image, accessibilityDescription: nil)
        menu.addItem(action)
      }
      add("Inspect", .inspect, "sidebar.right")
      if parent.asChoice {
        add("Use token", .edit, "checkmark")
        add("Copy name", .copyID, "doc.on.doc")
        add("Copy value", .copyValue, "square.on.square")
        return menu
      }
      let library = !parent.rows.index.library.isEmpty
      if parent.enabled && (!library || parent.rows.index.library[parent.rows.indices[index]].editable) {
        add("Edit token…", .edit, "pencil")
      }
      add("Show dependencies", .links, "point.3.connected.trianglepath.dotted")
      if item.title.contains(".") { add("Show enclosing group", .group, "folder") }
      menu.addItem(.separator())
      add("Copy name", .copyID, "doc.on.doc")
      if library { add("Copy reference", .copyReference, "link") }
      add("Copy value", .copyValue, "square.on.square")
      return menu
    }
    @objc private func invoke(_ sender: NSMenuItem) { (sender.representedObject as? () -> Void)?() }
  }
  func makeCoordinator() -> Coordinator { Coordinator(self) }
  func makeNSView(context: Context) -> NSScrollView {
    let table = TokenList()
    table.setAccessibilityLabel("Design tokens")
    let column = NSTableColumn(identifier: NSUserInterfaceItemIdentifier("Tokens"))
    column.resizingMask = .autoresizingMask
    table.addTableColumn(column)
    table.headerView = nil
    table.style = .plain
    table.rowHeight = 52
    table.intercellSpacing = .zero
    table.backgroundColor = TokenInk.surface
    table.allowsMultipleSelection = false
    table.allowsEmptySelection = false
    table.allowsColumnReordering = false
    table.columnAutoresizingStyle = .lastColumnOnlyAutoresizingStyle
    let coordinator = context.coordinator
    table.delegate = coordinator
    table.dataSource = coordinator
    table.target = coordinator
    if asChoice { table.action = #selector(Coordinator.doubleClick(_:)) }
    else { table.doubleAction = #selector(Coordinator.doubleClick(_:)) }
    table.command = { [weak coordinator] in coordinator?.perform($0, $1) }
    table.context = { [weak coordinator] in coordinator?.menu($0) }
    let scroll = NSScrollView()
    scroll.drawsBackground = false
    scroll.hasVerticalScroller = true
    scroll.autohidesScrollers = true
    scroll.documentView = table
    return scroll
  }
  func updateNSView(_ scroll: NSScrollView, context: Context) {
    guard let table = scroll.documentView as? TokenList else { return }
    let coordinator = context.coordinator
    coordinator.syncing = true
    defer { coordinator.syncing = false }
    let old = coordinator.parent
    coordinator.parent = self
    if old.rows !== rows { table.reloadData() }
    else if old.marked != marked {
      let visible = table.rows(in: table.visibleRect)
      if visible.location != NSNotFound {
        table.reloadData(forRowIndexes: IndexSet(integersIn: visible.location..<NSMaxRange(visible)),
          columnIndexes: IndexSet(integer: 0))
      }
    }
    if let i = rows.position(selected), table.selectedRow != i || old.rows !== rows {
      table.selectRowIndexes(IndexSet(integer: i), byExtendingSelection: false)
      table.scrollRowToVisible(i)
    }
    if focus != old.focus { table.window?.makeFirstResponder(table) }
  }
}
