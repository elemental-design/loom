import CryptoKit
import Foundation

// The v1 wire layout is documented in studio/README.md. Geometry is IEEE-754 binary32.
struct LayoutCache {
  private static let magic = Data("LOOMLAY1".utf8)
  private static let writer = DispatchQueue(label: "loom.studio.layout-cache", qos: .utility)
  private let file: URL
  private let inputs: Data
  private let root: URL
  private let maxCount = 1_000_000

  init(
    root: String, component: String, composition: Int, viewport: CGSize, revision: String,
    images: [CGSize]
  ) {
    self.root = URL(fileURLWithPath: root, isDirectory: true).resolvingSymlinksInPath()
    // Component ids can be user-defined. Only hex digests become file names.
    let slot = Self.digest([
      component, String(composition), String(Double(viewport.width)),
      String(Double(viewport.height)),
    ])
    let filename = slot.map { String(format: "%02x", $0) }.joined() + ".bin"
    file = self.root.appendingPathComponent(".loom-studio-cache/layout-v1").appendingPathComponent(
      filename)
    let platform = ProcessInfo.processInfo.operatingSystemVersionString
    // Bump the engine identifier whenever intrinsic measurement or layout behavior changes.
    inputs = Self.digest(
      [filename, revision, "studio-layout-1/taffy-0.15.1", platform]
        + images.map { "\(Double($0.width))x\(Double($0.height))" })
  }

  private static func digest(_ strings: [String]) -> Data {
    let data = try! JSONEncoder().encode(strings)
    return Data(SHA256.hash(data: data))
  }
  private var safePath: Bool {
    file.resolvingSymlinksInPath().standardizedFileURL.path == file.standardizedFileURL.path
      && file.path.hasPrefix(root.path + "/")
  }
  func load(count: Int) -> [LoomRect]? {
    guard safePath, (1...maxCount).contains(count), MemoryLayout<LoomRect>.stride == 16 else {
      return nil
    }
    let size = 76 + count * 16
    guard
      (try? file.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey])).map({
        $0.isRegularFile == true && $0.fileSize == size
      }) == true, let data = try? Data(contentsOf: file, options: .mappedIfSafe),
      data.count == size,
      data.prefix(8) == Self.magic, data[8..<40] == inputs,
      data.withUnsafeBytes({
        UInt32(littleEndian: $0.loadUnaligned(fromByteOffset: 40, as: UInt32.self))
      }) == UInt32(count)
    else { return nil }
    let bytes = data[76...]
    guard Data(SHA256.hash(data: bytes)) == data[44..<76] else { return nil }
    var rects = Array(repeating: LoomRect(), count: count)
    _ = rects.withUnsafeMutableBytes { bytes.copyBytes(to: $0) }
    guard
      rects.allSatisfy({
        $0.x.isFinite && $0.y.isFinite && $0.w.isFinite && $0.h.isFinite && $0.w >= 0 && $0.h >= 0
      })
    else { return nil }
    return rects
  }
  func store(_ rects: [LoomRect]) {
    guard (1...maxCount).contains(rects.count), MemoryLayout<LoomRect>.stride == 16 else { return }
    Self.writer.async {
      guard safePath else { return }
      let directory = file.deletingLastPathComponent()
      do {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        guard safePath else { return }
        let ignore = directory.deletingLastPathComponent().appendingPathComponent(".gitignore")
        if !FileManager.default.fileExists(atPath: ignore.path) {
          try? Data("*\n".utf8).write(to: ignore, options: .withoutOverwriting)
        }
        let payload = rects.withUnsafeBytes { Data($0) }
        var count = UInt32(rects.count).littleEndian
        var data = Self.magic + inputs
        withUnsafeBytes(of: &count) { data.append(contentsOf: $0) }
        data.append(contentsOf: SHA256.hash(data: payload))
        data.append(payload)
        try data.write(to: file, options: .atomic)
      } catch { /* Read-only projects render directly from source. */  }
    }
  }
  #if STUDIO_BENCHMARK
    static func finishWrites() { writer.sync {} }
  #endif
}
