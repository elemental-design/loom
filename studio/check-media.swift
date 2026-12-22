import AppKit

// Receives Studio worker snapshots with real assets in a disposable project.
@main
struct MediaCheck {
  static var now: Double { ProcessInfo.processInfo.systemUptime }

  static func main() throws {
    for path in CommandLine.arguments.dropFirst() {
      let state = try JSONDecoder().decode(
        Snapshot.self, from: Data(contentsOf: URL(fileURLWithPath: path)))
      let studio = Studio()
      studio.state = state
      let viewport = CGSize(width: 390, height: 480)
      let surface = CGContext(
        data: nil, width: 780, height: 960, bitsPerComponent: 8, bytesPerRow: 0,
        space: CGColorSpaceCreateDeviceRGB(),
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
      surface.scaleBy(x: 2, y: 2)
      NSGraphicsContext.current = NSGraphicsContext(cgContext: surface, flipped: true)
      if FileManager.default.fileExists(atPath: path + ".compare") {
        let previews = try JSONDecoder().decode([ComponentPreview].self,
          from: Data(contentsOf: URL(fileURLWithPath: path + ".compare")))
        let suite = "loom-check-" + UUID().uuidString
        let defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite) }
        let project = URL(fileURLWithPath: state.root)
        func item(_ names: [String]) -> LibraryItem {
          LibraryItem(id: "card", name: "Card", inputs: nil, requiredEvents: nil, compositions: names, screen: nil)
        }
        var pins = ComparisonPins()
        pins.fixtures.insert(.init(item: item(["Long", "Short", "Long"]), index: 2))
        let legacy = try JSONDecoder().decode(ComparisonPins.self, from: Data(#"{"fixtures":[],"themes":["dark"]}"#.utf8))
        precondition(legacy.themes == ["dark"] && legacy.devices.isEmpty)
        pins.devices.insert(.tablet)
        pins.themes.insert("dark")
        pins.save(project, defaults: defaults)
        let restored = ComparisonPins.load(project, defaults: defaults)
        precondition(restored == pins)
        precondition(restored.selections(in: [item(["Short", "Long", "Empty", "Long"])]) ==
          [PreviewSelection(component: "card", index: 3)])
        precondition(restored.selections(in: [item(["Short", "Long"])]).isEmpty)
        precondition(ComparisonPins.load(project.appendingPathComponent("other"), defaults: defaults) == ComparisonPins())
        pins.save(nil, defaults: defaults)
        precondition(ComparisonPins.load(nil, defaults: defaults) == ComparisonPins())
        ComparisonPins().save(project, defaults: defaults)
        precondition(ComparisonPins.load(project, defaults: defaults) == ComparisonPins())
        let boards = previews.map { preview in
          let board = Board(studio, playing: true, preview: preview)
          board.frame.size = CGSize(width: 240, height: 200)
          board.update()
          board.draw(board.bounds)
          return board
        }
        precondition(boards.count == 2 && boards.allSatisfy { $0.painted > 1 })
        precondition(boards[0].layerCountForCheck != boards[1].layerCountForCheck)
        guard let feed = previews.first(where: { $0.id == "cmp_photo_feed" }),
          let light = state.colors["surface"], let dark = state.tokens?.themeColors?["dark"]?["surface"],
          light != dark else { preconditionFailure("Missing contrasting PhotoFeed themes") }
        let responsiveBoards = PreviewDevice.allCases.map { device in
          let board = Board(studio, playing: true, preview: feed, comparisonDevice: device)
          board.frame.size = CGSize(width: 240, height: 200)
          board.update()
          return board
        }
        for activeDevice in [PreviewDevice.desktop, .mobile] {
          studio.device = activeDevice
          for (device, board) in zip(PreviewDevice.allCases, responsiveBoards) {
            board.update()
            board.draw(board.bounds)
            precondition(board.rootSizeForCheck?.width == device.size.width && board.layouts == 1)
          }
        }
        let paletteBoards = ["", "dark"].map { palette in
          let board = Board(studio, playing: true, preview: feed, comparisonTheme: palette)
          board.frame.size = CGSize(width: 240, height: 200)
          return board
        }
        for palette in ["dark", ""] {
          studio.previewColorTheme = palette
          for board in paletteBoards { board.update(); board.draw(board.bounds) }
          precondition(paletteBoards[0].rootFillForCheck == NSColor(loomHex: light))
          precondition(paletteBoards[1].rootFillForCheck == NSColor(loomHex: dark))
          precondition(paletteBoards.allSatisfy { $0.painted > 1 && $0.layouts == 1 })
        }
      }
      if FileManager.default.fileExists(atPath: path + ".play") {
        studio.playback = try JSONDecoder().decode(Playback.self,
          from: Data(contentsOf: URL(fileURLWithPath: path + ".play")))
        studio.mode = .play
        let player = Board(studio, playing: true)
        player.frame.size = viewport
        player.update()
        player.cameraForCheck(zoom: 0.7, y: 0)
        player.showHotspots = true
        player.draw(player.bounds)
        precondition(player.hotspotCount == 3)
        player.showHotspots = false
        player.draw(player.bounds)
        precondition(player.hotspotCount == 0)
        player.revealHotspots()
        player.draw(player.bounds)
        precondition(player.hotspotCount == 3 && player.layouts == 1)
        player.cameraForCheck(zoom: 1, y: 4000)
        player.draw(player.bounds)
        precondition(player.hotspotCount == 0)
        for name in ["feed:canal:onSave", "feed:canal:onLike", "feed:navigation:onOpen"] {
          precondition(player.playbackHitForCheck(name) == name, "Tap did not reach " + name)
        }
        func tab(backwards: Bool = false) {
          let key = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: backwards ? .shift : [],
            timestamp: 0, windowNumber: 0, context: nil, characters: "\t", charactersIgnoringModifiers: "\t",
            isARepeat: false, keyCode: 48)!
          player.keyDown(with: key)
        }
        tab()
        let firstAction = player.focusedActionForCheck
        precondition(firstAction != nil)
        player.draw(player.bounds)
        precondition(player.hotspotCount > 0, "Keyboard focus must pan an offscreen control into view")
        tab()
        precondition(player.focusedActionForCheck != nil && player.focusedActionForCheck != firstAction)
        tab(backwards: true)
        precondition(player.focusedActionForCheck == firstAction && player.layouts == 1)
        let placed = try JSONDecoder().decode(Playback.self,
          from: Data(contentsOf: URL(fileURLWithPath: path + ".placed")))
        let ahead = try JSONDecoder().decode(Playback.self,
          from: Data(contentsOf: URL(fileURLWithPath: path + ".ahead")))
        studio.mode = .pages
        studio.playback = placed
        studio.playFrame += 1
        player.update()
        let originalHeight = player.rootSizeForCheck!.height
        studio.pageCandidate = ahead.scene.children[0]
        studio.placementIndex = 0
        player.update()
        let previewSize = player.rootSizeForCheck!
        precondition(previewSize.height > originalHeight)
        let action = ahead.screen + ":" + ahead.visibleIds[0] + ":onOpen"
        precondition(player.playbackHitForCheck(action) == action)
        studio.zoom = 1
        player.cameraForCheck(zoom: 1, y: 0)
        func hover(_ y: CGFloat) {
          let point = player.convert(CGPoint(x: 12, y: y), to: nil)
          let event = NSEvent.mouseEvent(with: .mouseMoved, location: point, modifierFlags: [],
            timestamp: now, windowNumber: 0, context: nil, eventNumber: 0, clickCount: 0, pressure: 0)!
          player.mouseMoved(with: event)
        }
        hover(originalHeight + 2)
        precondition(studio.placementIndex == 1)
        hover(1)
        precondition(studio.placementIndex == 0)
        let layoutsAfterSnap = player.layouts
        hover(2)
        precondition(player.layouts == layoutsAfterSnap)
        studio.cancelPlacement()
        player.update()
        precondition(player.rootSizeForCheck!.height == originalHeight)
        studio.playback = ahead
        studio.playFrame += 1
        player.update()
        precondition(player.rootSizeForCheck == previewSize)
        var withHidden = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: path + ".ahead"))) as! [String: Any]
        var blocks = withHidden["blocks"] as! [[String: Any]]
        var hidden = blocks[0]
        hidden["id"] = "hidden"
        blocks.insert(hidden, at: 1)
        withHidden["blocks"] = blocks
        let filtered = try JSONDecoder().decode(Playback.self, from: JSONSerialization.data(withJSONObject: withHidden))
        let reversed = [ahead.visibleIds[1], "hidden", ahead.visibleIds[0]]
        precondition(filtered.orderMovingVisibleBlock(from: 1, toSlot: 0) == reversed)
        precondition(filtered.orderMovingVisibleBlock(from: 0, toSlot: 2) == reversed)
        precondition(filtered.orderMovingVisibleBlock(from: 1, toSlot: 2) == nil)
        let second = ahead.visibleIds[1]
        let nestedAction = ahead.screen + ":" + second + ":onOpen"
        player.cameraForCheck(zoom: 1, y: 4000)
        player.showPageSelection(second)
        guard let point = player.actionPointForCheck(nestedAction) else { fatalError("Missing block action") }
        precondition(player.bounds.contains(point), "Sidebar selection must reveal the block")
        var selected: String?, editing = false
        player.selectBlock = { id, edit in selected = id; editing = edit }
        func click(_ location: CGPoint, count: Int) {
          let event = NSEvent.mouseEvent(with: .leftMouseDown, location: player.convert(location, to: nil),
            modifierFlags: [], timestamp: now, windowNumber: 0, context: nil, eventNumber: 0, clickCount: count, pressure: 1)!
          player.mouseDown(with: event)
        }
        let beforeSelection = player.layouts
        click(point, count: 1)
        precondition(selected == second && !editing)
        click(point, count: 2)
        precondition(selected == second && editing)
        click(CGPoint(x: -100, y: -100), count: 1)
        precondition(selected == nil && !editing && player.layouts == beforeSelection)

      }
      let board = Board(studio)
      board.frame.size = viewport
      let start = now
      board.update()
      let cold = (now - start) * 1000
      precondition(board.cacheHits == 0)
      LayoutCache.finishWrites()
      let reopened = Board(studio)
      reopened.frame.size = viewport
      let cachedStart = now
      reopened.update()
      let warm = (now - cachedStart) * 1000
      precondition(reopened.cacheHits == 1)
      let height = board.rootSizeForCheck!.height
      let travel = max(0, height - viewport.height)
      func draw(_ zoom: CGFloat, _ offset: CGFloat) {
        board.cameraForCheck(zoom: zoom, y: offset)
        board.draw(board.bounds)
        surface.flush()
      }
      func awaitImages(_ zoom: CGFloat, _ offset: CGFloat) {
        let deadline = now + 8
        repeat {
          draw(zoom, offset)
          if board.paintedImages == board.visibleImages { return }
          RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.001))
        } while now < deadline
        preconditionFailure("Photos did not finish drawing in " + path)
      }
      let firstStart = now
      awaitImages(1, 0)
      let firstReady = (now - firstStart) * 1000
      precondition(board.paintedImages > 0)
      if state.scene.props["background"]?.text == "surface", let dark = state.tokens?.themeColors?["dark"]?["surface"] {
        guard let catalog = state.tokens else { preconditionFailure("Missing theme catalog") }
        precondition(catalog.rolesUsingSeed("coal").isSuperset(of: ["surface", "theater"]))
        precondition(catalog.rolesUsingSeed("paper").contains("surface"))
        let copyName = catalog.suggestedThemeCopyName("dark")
        precondition(catalog.newThemeNameError(copyName) == nil)
        for invalid in ["dark", "", "Dark", "dark.new", "constructor", "dark-copy\n"] {
          precondition(catalog.newThemeNameError(invalid) != nil)
        }
        let tokenIDs = ["colors.text.body", "colors.text.link", "colors.textual.body", "radius.text.body"]
        var collection = TokenCollectionDraft([tokenIDs[2]])
        let textGroup = collection.visible(tokenIDs, scope: .all, path: "colors.text", search: "")
        precondition(textGroup == Array(tokenIDs.prefix(2)))
        collection.members.formUnion(textGroup)
        precondition(collection.visible(tokenIDs, scope: .changed, path: "", search: " LINK ") == [tokenIDs[1]])
        collection.members.subtract([tokenIDs[2]])
        precondition(collection.visible(tokenIDs, scope: .changed, path: "", search: "") == Array(tokenIDs.prefix(3)))
        precondition(collection.visible(tokenIDs, scope: .members, path: "colors", search: "") == textGroup)
        let nestedData = Data(#"""
          {"editable":true,"path":"","uses":{},"contrast":[],"groups":{"colors":{
            "text.body":{"from":"ink","tone":20},"text.link.active":{"from":"blue","tone":40},
            "textual.body":{"from":"ink","tone":30}}}}
          """#.utf8)
        let nested = ColorThemeDraft(try JSONDecoder().decode(TokenCatalog.self, from: nestedData), theme: nil)
        precondition(nested.visible(.all, search: "", path: "text").map(\.id) == ["text.body", "text.link.active"])
        precondition(nested.visible(.all, search: "BLUE", path: "text.link").map(\.id) == ["text.link.active"])
        var draft = ColorThemeDraft(catalog, theme: "dark")
        precondition(draft.visible(.changed, search: "").isEmpty)
        precondition(draft.visible(.overrides, search: "  SURFACE ").contains { $0.id == "surface" })
        draft.inherit(draft.visible(.overrides, search: "photo feed paper"))
        precondition(draft.visible(.changed, search: "").map(\.id) == ["surface"])
        precondition(draft.visible(.changed, search: "paper").map(\.id) == ["surface"])
        precondition(!draft.visible(.overrides, search: "").contains { $0.id == "surface" })
        draft.overrides["surface"] = draft.saved["surface"]
        let coral = draft.roles.first { $0.id == "coral" }!
        draft.overrides[coral.id] = coral.base
        precondition(draft.visible(.changed, search: "appreciation icon").map(\.id) == ["coral"])
        draft.overrides[coral.id] = draft.saved[coral.id]
        precondition(draft.overrides == draft.saved)
        draft.setSeed(coral.base.from, for: [coral])
        precondition(draft.overrides == draft.saved)
        let surface = draft.roles.first { $0.id == "surface" }!
        let tone = draft.saved["surface"]!.tone
        draft.setSeed("paper", for: [surface, coral])
        precondition(draft.overrides["surface"] == .init(from: "paper", tone: tone))
        precondition(draft.overrides["coral"] == .init(from: "paper", tone: coral.base.tone))
        precondition(draft.overrides.filter { !["surface", "coral"].contains($0.key) } ==
          draft.saved.filter { !["surface", "coral"].contains($0.key) })
        let base = board.rootFillForCheck, layouts = board.layouts
        studio.previewColorTheme = "dark"
        board.update()
        precondition(board.rootFillForCheck == NSColor(loomHex: dark) && board.rootFillForCheck != base)
        studio.previewColorTheme = ""
        board.update()
        precondition(board.rootFillForCheck == base && board.layouts == layouts)
      }
      let isStress = state.item.compositions[state.index] == "160 posts"
      if isStress {
        guard case .array(let posts) = state.props["posts"],
          let index = FixtureArray.matchingIndices(in: posts, query: "post-131").first,
          var original = posts[index].object else { preconditionFailure("Missing stress fixture item") }
        let branches = state.scene.matchingChildIndices("  PIER 131  ", at: "0")
        precondition(branches.count == 1 && branches[0] > 8, "Nested caption must reveal its off-page post")
        let branch = branches[0]
        let post = state.scene.children[branch]
        precondition(post.display != "Evening ferry at Pier 131" && !post.children.isEmpty)
        precondition(!post.matchingChildIndices("pier 131", at: "0." + String(branch)).isEmpty)
        precondition(state.scene.matchingChildIndices("0." + String(branch) + ".0", at: "0") == branches)
        precondition(state.scene.matchingChildIndices("absent-caption-31337", at: "0").isEmpty)
        let copy = FixtureArray.copyItem(posts[index], in: posts)
        original["id"] = .string("post-131-copy")
        precondition(copy == .object(original) && index == 131)
        let second = FixtureArray.copyItem(posts[index], in: posts + [copy])
        precondition(second.object?["id"] == .string("post-131-copy-2"))
        let numeric: [Value] = [.object(["id": .number(0)]), .object(["id": .number(2)])]
        precondition(FixtureArray.copyItem(numeric[1], in: numeric).object?["id"] == .number(1))
        let uuid = UUID().uuidString
        let nested: Value = .object(["id": .string(uuid), "child": .object(["id": .string("keep")])])
        let uuidCopy = FixtureArray.copyItem(nested, in: [nested])
        precondition(uuidCopy.object?["child"] == nested.object?["child"])
        precondition(uuidCopy.object?["id"] != .string(uuid) && UUID(uuidString: uuidCopy.object?["id"]?.text ?? "") != nil)
      }
      if isStress { precondition(height > 20000 && board.layerCountForCheck > 1000) }
      // Each distinct crop and thumbnail level is resident before timing the pans.
      let positions = (0..<180).map { travel * CGFloat($0) / 179 }
      for y in positions { awaitImages(1, y) }
      var times: [Double] = []
      var maxLayers = 0
      var maxPhotos = 0
      for y in positions {
        let t = now
        draw(1, y)
        times.append((now - t) * 1000)
        precondition(board.visibleImages == board.paintedImages)
        maxLayers = max(board.painted, maxLayers)
        maxPhotos = max(board.paintedImages, maxPhotos)
      }
      draw(1, height + viewport.height)
      precondition(board.painted == 0 && board.visibleImages == 0)
      precondition(maxPhotos > 0 && (!isStress || maxLayers < board.layerCountForCheck / 10))
      print(
        String(
          format:
            "%@ / %@: %d layers, cold %.2f ms, cached %.2f ms, first populated draw %.2f ms, warm p95 %.2f ms, max %d layers / %d photos drawn",
          state.item.name, state.item.compositions[state.index], board.layerCountForCheck, cold,
          warm,
          firstReady, times.sorted()[170], maxLayers, maxPhotos))
      // Use fresh thumbnail caches so a low-resolution fallback cannot satisfy a sharper zoom.
      if !isStress {
        var sides = [Int]()
        for zoom: CGFloat in [0.25, 2] {
          let fresh = Board(studio)
          fresh.frame.size = viewport
          fresh.update()
          fresh.cameraForCheck(zoom: zoom, y: 0)
          let deadline = now + 8
          repeat {
            fresh.draw(fresh.bounds)
            if fresh.visibleImages > 0 && fresh.visibleImages == fresh.paintedImages { break }
            RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.001))
          } while now < deadline
          precondition(fresh.paintedImages > 0 && fresh.visibleImages == fresh.paintedImages)
          sides.append(fresh.largestDecodedSide)
        }
        precondition(sides[0] < sides[1])
        print("  Largest visible decoded side at 25% / 200% zoom: \(sides[0]) / \(sides[1]) px")
      }
    }
  }
}
