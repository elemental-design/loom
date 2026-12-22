import AppKit
import SwiftUI

@main
struct LoomStudioApp: App {
  @StateObject private var studio = Studio()
  var body: some Scene {
    Window("Loom Studio", id: "studio") {
      StudioView(studio: studio).frame(minWidth: 860, minHeight: 510)
        .onAppear {
          if studio.folder == nil { studio.launch() }
          NSApp.activate(ignoringOtherApps: true)
        }
        .onDisappear {
          studio.close()
          NSApp.terminate(nil)
        }
    }.defaultSize(width: 1200, height: 780)
      .commands {
        CommandGroup(replacing: .newItem) {
          Button("New Component…", action: studio.newComponent).keyboardShortcut(
            "n", modifiers: [.command, .shift]
          )
          .disabled(studio.revision == nil || studio.busy)
          Button("New Screen…") { studio.beginCreation(.screen) }.disabled(
            studio.revision == nil || studio.busy)
          Button("New Variation from Current…") { studio.beginCreation(.variation) }.disabled(
            studio.state == nil || studio.busy)
          Button("New Loom Project…", action: studio.newProject).keyboardShortcut("n")
          Button("Open Loom Project…", action: studio.chooseProject).keyboardShortcut("o")
        }
        CommandGroup(replacing: .saveItem) {
          Button(studio.mode == .prototype ? "Save Prototype" : "Save and Generate") {
            NSApp.keyWindow?.makeFirstResponder(nil)
            if studio.mode != .prototype { studio.send(["op": "save"]) }
          }.keyboardShortcut("s").disabled(studio.revision == nil || studio.mode == .play)
        }
        CommandGroup(replacing: .undoRedo) {
          StudioUndoCommands(studio: studio, prototype: studio.prototype)
        }
      }
  }
}

private struct StudioUndoCommands: View {
  @ObservedObject var studio: Studio
  @ObservedObject var prototype: PrototypeDocument
  var body: some View {
    let freeform = studio.mode == .prototype
    Button("Undo") { studio.history(false) }.keyboardShortcut("z")
      .disabled(
        !studio.editingText && (studio.mode == .play || (freeform ? !prototype.canUndo : !studio.canUndo || studio.busy)))
    Button("Redo") { studio.history(true) }.keyboardShortcut("z", modifiers: [.command, .shift])
      .disabled(
        !studio.editingText && (studio.mode == .play || (freeform ? !prototype.canRedo : !studio.canRedo || studio.busy)))
  }
}
