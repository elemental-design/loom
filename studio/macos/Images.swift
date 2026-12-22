import AppKit
import ImageIO
import UniformTypeIdentifiers

final class PreviewImages {
  private let cache = NSCache<NSString, CGImage>()
  private let queue = OperationQueue()
  private var pending = [String: Operation]()
  private var wanted = Set<String>()
  private var misses = Set<String>()
  private var remote: [String: RemoteImage] = [:]
  private var requested = [String: Date]()
  var requestThumbnail: ((String, Int) -> Void)?
  private var metadata = [URL: CGSize]()
  private var generation = UUID()
  var invalidate: (() -> Void)?
  private(set) var root: URL?
  init() {
    cache.totalCostLimit = 64 * 1024 * 1024
    queue.maxConcurrentOperationCount = 2
    queue.qualityOfService = .userInitiated
  }
  func reset(_ folder: String, remote: [String: RemoteImage] = [:]) {
    self.remote = remote
    requested.removeAll()
    generation = UUID()
    queue.cancelAllOperations()
    pending.removeAll()
    metadata.removeAll()
    misses.removeAll()
    cache.removeAllObjects()
    root = URL(fileURLWithPath: folder).resolvingSymlinksInPath()
  }
  func url(_ path: String) -> URL? {
    guard let root, !path.contains("://"), !path.isEmpty else { return nil }
    if let asset = remote[path],
      asset.key.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil
    {
      let url = root.appendingPathComponent(asset.key)
      metadata[url] = CGSize(width: asset.width, height: asset.height)
      return url
    }
    let base = root.appendingPathComponent("public")
    let tail = String(path.drop(while: { $0 == "/" }))
    for folder in [base, root] {
      let result = folder.appendingPathComponent(tail).standardizedFileURL.resolvingSymlinksInPath()
      if result.path.hasPrefix(root.path + "/"), FileManager.default.fileExists(atPath: result.path)
      {
        return result
      }
    }
    return nil
  }
  func intrinsic(_ url: URL) -> CGSize {
    if let size = metadata[url] { return size }
    let options = [kCGImageSourceShouldCache: false] as CFDictionary
    guard let source = CGImageSourceCreateWithURL(url as CFURL, options),
      let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
      let w = props[kCGImagePropertyPixelWidth] as? CGFloat,
      let h = props[kCGImagePropertyPixelHeight] as? CGFloat
    else { return CGSize(width: 48, height: 48) }
    let rotated = (props[kCGImagePropertyOrientation] as? Int ?? 1) >= 5
    let result = CGSize(width: rotated ? h : w, height: rotated ? w : h)
    metadata[url] = result
    return result
  }
  static func bucket(_ pixels: CGFloat) -> Int {
    min(8192, max(16, Int(pow(2, ceil(log2(max(1, min(8192, pixels))))))))
  }
  static func thumbnail(_ url: URL, _ pixels: Int) -> CGImage? {
    let options = [kCGImageSourceShouldCache: false] as CFDictionary
    guard let src = CGImageSourceCreateWithURL(url as CFURL, options) else { return nil }
    let decode: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceShouldCacheImmediately: true,
      kCGImageSourceThumbnailMaxPixelSize: pixels,
    ]
    return CGImageSourceCreateThumbnailAtIndex(src, 0, decode as CFDictionary)
  }
  func beginFrame() { wanted.removeAll(keepingCapacity: true) }
  func endFrame() {
    for (key, operation) in pending where !wanted.contains(key) {
      operation.cancel()
      pending[key] = nil
    }
  }
  func image(_ url: URL, pixels: CGFloat) -> CGImage? {
    let size = Self.bucket(pixels)
    let key = url.path + "#\(size)"
    wanted.insert(key)
    if let image = cache.object(forKey: key as NSString) { return image }
    var source = url
    var available = true
    if !remote.isEmpty,
      url.deletingLastPathComponent().standardizedFileURL.path == root?.standardizedFileURL.path
    {
      source = url.deletingLastPathComponent().appendingPathComponent(
        url.lastPathComponent + "-\(size).png")
      available = FileManager.default.fileExists(atPath: source.path)
      if !available, requested[key].map({ Date().timeIntervalSince($0) > 2 }) ?? true {
        requested[key] = Date()
        requestThumbnail?(url.lastPathComponent, size)
      }
    }
    if available && pending[key] == nil && !misses.contains(key) {
      let op = BlockOperation()
      let token = generation
      op.addExecutionBlock { [weak self, weak op, source] in
        guard op?.isCancelled == false else { return }
        let decoded = Self.thumbnail(source, size)
        DispatchQueue.main.async {
          guard let self, self.generation == token, op?.isCancelled == false else { return }
          self.pending[key] = nil
          if let decoded {
            self.cache.setObject(
              decoded, forKey: key as NSString, cost: decoded.bytesPerRow * decoded.height)
          } else {
            self.misses.insert(key)
          }
          self.invalidate?()
        }
      }
      pending[key] = op
      queue.addOperation(op)
    }
    // Keep the previous level on screen while the sharper tile decodes.
    var lower = size / 2
    while lower >= 16 {
      if let small = cache.object(forKey: (url.path + "#\(lower)") as NSString) { return small }
      lower /= 2
    }
    return nil
  }
}
