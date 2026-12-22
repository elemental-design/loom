import AppKit

private struct GraphDocument: Encodable {
  let title, component, focus: String
  let scene: Layer
}

private struct GraphCommand: Decodable {
  let kind: String
  let path, source, parent: String?
  let from, to: Int?
}

extension Studio {
  func openGraphWindow() {
    if let graphWindow, graphWindow.isRunning {
      NSRunningApplication(processIdentifier: graphWindow.processIdentifier)?.activate()
      return
    }
    guard let snapshot = state else { return }
    let task = Process(), input = Pipe(), output = Pipe()
    task.executableURL = Bundle.main.executableURL?.deletingLastPathComponent().appendingPathComponent("loom-graph")
    task.arguments = ["--studio-stdin"]
    task.standardInput = input
    task.standardOutput = output
    do {
      let document = GraphDocument(title: snapshot.item.name + " / " + snapshot.item.compositions[snapshot.index],
        component: snapshot.selected, focus: selectedPath, scene: snapshot.scene)
      let data = try JSONEncoder().encode(document)
      task.terminationHandler = { [weak self] finished in
        let bytes = output.fileHandleForReading.readDataToEndOfFile()
        DispatchQueue.main.async {
          guard let self, self.graphWindow === finished else { return }
          self.graphWindow = nil
          guard finished.terminationStatus == 0 else {
            self.message = "The graph window closed unexpectedly."
            return
          }
          guard !bytes.isEmpty else { return }
          guard let current = self.state, current.root == snapshot.root,
            current.revision == snapshot.revision, current.selected == snapshot.selected,
            current.index == snapshot.index, !self.busy else {
            self.message = "The composition changed. Reopen the graph to use its current layers."
            return
          }
          do {
            let command = try JSONDecoder().decode(GraphCommand.self, from: bytes)
            self.applyGraphCommand(command, snapshot: snapshot)
          } catch { self.message = error.localizedDescription }
        }
      }
      try task.run()
      graphWindow = task
      DispatchQueue.global(qos: .userInitiated).async {
        defer { try? input.fileHandleForWriting.close() }
        try? input.fileHandleForWriting.write(contentsOf: data)
      }
    } catch { message = error.localizedDescription }
  }

  func reorderGraphChild(in parent: Layer, at path: String, from: Int, to: Int, snapshot: Snapshot) {
    guard let current = state, !busy, current.root == snapshot.root, current.selected == snapshot.selected,
      current.revision == snapshot.revision, current.index == snapshot.index,
      let edit = parent.graphReorder(from: from, to: to, owner: snapshot.selected) else { return }
    self.edit(edit, owner: parent.owner, selecting: path + "." + String(to), revision: snapshot.revision)
  }

  private func applyGraphCommand(_ command: GraphCommand, snapshot: Snapshot) {
    func layer(_ path: String) -> Layer? {
      let parts = path.components(separatedBy: ".")
      guard parts.first == "0" else { return nil }
      var layer = snapshot.scene
      for part in parts.dropFirst() {
        guard let i = Int(part), layer.children.indices.contains(i) else { return nil }
        layer = layer.children[i]
      }
      return layer
    }
    if command.kind == "inspect", let path = command.path, layer(path) != nil {
      selectedPath = path
    } else if command.kind == "reorder", let path = command.parent, let parent = layer(path),
      let from = command.from, let to = command.to {
      reorderGraphChild(in: parent, at: path, from: from, to: to, snapshot: snapshot)
    } else if command.kind == "move", let source = command.source, let target = command.parent,
      let child = layer(source), let anchor = child.insertionAnchor, let parent = layer(target),
      (child.instanceOwner ?? child.owner) == snapshot.selected, parent.owner == snapshot.selected,
      parent.canInsert, parent.type != "ZStack" {
      edit(["op": "move", "node": anchor, "parent": parent.node], owner: parent.owner, revision: snapshot.revision)
    }
  }
}


extension Layer {
  func graphReorder(from: Int, to: Int, owner selected: String) -> [String: Any]? {
    guard children.indices.contains(from), children.indices.contains(to), abs(to - from) == 1,
      owner == selected, canInsert, type != "ZStack" else { return nil }
    func uniqueAnchor(at index: Int) -> String? {
      let child = children[index]
      guard (child.instanceOwner ?? child.owner) == owner, let anchor = child.insertionAnchor,
        !children.indices.contains(where: { $0 != index && children[$0].insertionAnchor == anchor }) else { return nil }
      return anchor
    }
    guard let later = uniqueAnchor(at: max(from, to)), let earlier = uniqueAnchor(at: min(from, to)) else { return nil }
    return ["op": "move", "node": later, "parent": node, "beforeNode": earlier]
  }
}
