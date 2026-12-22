import SwiftUI

struct BranchPanel: View {
  @ObservedObject var studio: Studio
  @ViewState private var title = ""
  @ViewState private var branch = ""
  @ViewState private var merge = ""
  var body: some View {
    VStack(alignment: .leading, spacing: 15) {
      HStack {
        Text("Branches and live session").font(.title2.bold())
        Spacer()
        Button("Done") { studio.collaborationPanel = false }.keyboardShortcut(.cancelAction)
      }
      if let info = studio.branches, let rev = studio.revision {
        if info.repository {
          Label(
            info.name.isEmpty ? "Detached checkout" : info.name,
            systemImage: "arrow.triangle.branch")
        } else {
          Text("The first checkpoint creates a local Git repository for this project.")
            .foregroundStyle(.secondary)
        }
        if info.worktrees.contains(where: { $0.name != info.name }) {
          Menu("Open worktree") {
            ForEach(info.worktrees.filter { $0.name != info.name }, id: \.path) { tree in
              Button(tree.name) { studio.open(URL(fileURLWithPath: tree.path)) }
            }
          }.fixedSize()
        }
        Text("Source checkpoints").font(.headline)
        HStack {
          TextField("Checkpoint message", text: $title)
          Button("Commit sources") {
            studio.send(["op": "checkpoint", "name": title, "revision": rev])
          }
          .disabled(title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
        if info.repository {
          HStack {
            TextField("New branch name", text: $branch)
            Button("Fork and open") {
              studio.send(["op": "fork", "name": branch, "revision": rev])
            }.disabled(branch.isEmpty)
          }
          Text(
            "The new worktree includes current Loom source edits. Opening it ends any live session hosted here."
          )
          .font(.caption).foregroundStyle(.secondary)
          if info.branches.contains(where: { $0 != info.name }) {
            HStack {
              Picker("Integrate", selection: $merge) {
                Text("Choose branch").tag("")
                ForEach(info.branches.filter { $0 != info.name }, id: \.self) { Text($0).tag($0) }
              }
              Button("Fast-forward") {
                studio.send(["op": "integrate", "name": merge, "revision": rev])
              }.disabled(merge.isEmpty)
            }
          }
        }
        Divider()
        Text("Live session").font(.headline)
        if studio.invite.isEmpty {
          Text(
            "Invite another Studio window or an AI client to edit this checkout. For another computer, forward the local port over SSH."
          )
          .font(.callout).foregroundStyle(.secondary)
          Button("Start live session") { studio.send(["op": "startLive"]) }
        } else {
          HStack {
            Button("Copy invitation") {
              NSPasteboard.general.clearContents()
              NSPasteboard.general.setString(studio.invite, forType: .string)
            }
            Button("Stop sharing") { studio.send(["op": "stopLive"]) }
          }
          Text("Listening on " + (studio.invite.components(separatedBy: "/#").first ?? "localhost"))
            .font(.caption.monospaced()).foregroundStyle(.secondary)
        }
      } else {
        ProgressView()
      }
      if let error = studio.collaborationError {
        Text(error).foregroundStyle(.red).textSelection(.enabled)
      }
    }.textFieldStyle(.roundedBorder).padding(22).frame(width: 480).disabled(studio.busy)
  }
}

struct JoinPanel: View {
  @ObservedObject var studio: Studio
  @ViewState private var invite = ""
  var body: some View {
    VStack(alignment: .leading, spacing: 14) {
      Text("Join live session").font(.title2.bold())
      SecureField("Session invitation", text: $invite).textFieldStyle(.roundedBorder)
      if let error = studio.collaborationError { Text(error).foregroundStyle(.red) }
      HStack {
        Spacer()
        Button("Cancel") { studio.joining = false }.keyboardShortcut(.cancelAction)
        Button("Join") { studio.join(invite.trimmingCharacters(in: .whitespacesAndNewlines)) }
          .keyboardShortcut(.defaultAction).disabled(invite.isEmpty || studio.busy)
      }
    }.padding(22).frame(width: 420)
  }
}
