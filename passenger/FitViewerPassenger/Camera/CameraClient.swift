import Foundation

enum CameraError: LocalizedError {
    case unavailable, invalidReply, unsupported, tooLarge, recordingUnconfirmed, videoStalled

    var errorDescription: String? {
        switch self {
        case .unavailable: return "Camera unavailable. Join the FITCAMX Wi-Fi in Settings and try again."
        case .invalidReply: return "The camera sent an unexpected response."
        case .unsupported: return "This video format is unavailable on this device."
        case .tooLarge: return "This recording exceeds the 256 MB playback limit."
        case .recordingUnconfirmed: return "Live view stopped because the camera could not confirm recording."
        case .videoStalled: return "The camera stopped sending video."
        }
    }
}

struct Clip: Identifiable, Equatable {
    let path: String
    let name: String
    let date: String?
    let size: Int?
    var id: String { path }
}

struct CameraClient: Sendable {
    static let host = "192.168.1.254"
    static let clipLimit = 256 * 1024 * 1024

    func recordings() async throws -> [Clip] {
        let root = try await query(3015, limit: 4 * 1024 * 1024)
        return try Self.clips(from: root)
    }

    func liveURL() async throws -> URL {
        let root = try await query(2019)
        return try Self.endpoint(from: root)
    }

    func recordingActive() async -> Bool {
        do { return Self.isRecording(try await query(3014, timeout: 2)) }
        catch { return false }
    }

    func download(_ clip: Clip, to directory: URL) async throws -> URL {
        if let size = clip.size, size > Self.clipLimit { throw CameraError.tooLarge }
        guard let remote = URL(string: "http://\(Self.host)\(clip.path)"),
              remote.host == Self.host, ["mp4", "mov"].contains(remote.pathExtension.lowercased()) else {
            throw CameraError.unsupported
        }
        let file = directory.appendingPathComponent(UUID().uuidString).appendingPathExtension(remote.pathExtension)
        do {
            _ = try await CameraTransfer.fetch(remote, limit: Self.clipLimit, timeout: 90, destination: file)
            return file
        } catch {
            try? FileManager.default.removeItem(at: file)
            throw error
        }
    }

    private func query(_ command: Int, limit: Int = 65536, timeout: TimeInterval = 6) async throws -> CameraXML.Node {
        let url = URL(string: "http://\(Self.host)/?custom=1&cmd=\(command)")!
        let data = try await CameraTransfer.fetch(url, limit: limit, timeout: timeout)
        return try CameraXML.parse(data)
    }

    static func endpoint(from root: CameraXML.Node) throws -> URL {
        guard root.name == "FUNCTION" else { throw CameraError.invalidReply }
        try check(root, command: "2019")
        let fields = ["MOVIELIVEVIEWLINK", "LIVEVIEWLINK", "STREAMURL", "URL", "STRING", "VALUE"]
        let candidate = try fields.lazy.compactMap { try root.field($0) }.first
        guard let candidate, let url = URL(string: candidate),
              validRTSP(url, host: Self.host, expectedPort: nil) else { throw CameraError.invalidReply }
        return url
    }

    static func validRTSP(_ url: URL, host: String, expectedPort: Int?) -> Bool {
        let port = url.port ?? 554
        let path = URLComponents(url: url, resolvingAgainstBaseURL: false)?.percentEncodedPath ?? ""
        return url.scheme == "rtsp" && url.host == host && url.user == nil && url.password == nil &&
            url.query == nil && url.fragment == nil && (1...65535).contains(port) &&
            (expectedPort == nil || expectedPort == port) && path.count <= 256 &&
            path.range(of: #"^/[a-zA-Z0-9._~=/\-]+$"#, options: .regularExpression) != nil &&
            !path.split(separator: "/").contains(where: { $0 == "." || $0 == ".." }) && !path.contains("//")
    }

    static func isRecording(_ root: CameraXML.Node) -> Bool {
        guard root.name == "FUNCTION" else { return false }
        let children = root.children
        var values: [String] = []
        for (index, item) in children.enumerated() where item.name == "CMD" && item.text == "2016" {
            guard item.children.isEmpty, index + 1 < children.count,
                  children[index + 1].name == "STATUS", children[index + 1].children.isEmpty else { return false }
            values.append(children[index + 1].text)
        }
        return values == ["1"]
    }

    static func clips(from root: CameraXML.Node) throws -> [Clip] {
        guard ["FUNCTION", "LIST", "ALLFILE"].contains(root.name) else { throw CameraError.invalidReply }
        try check(root, command: "3015")
        var clips: [Clip] = []
        var paths = Set<String>()
        var recognized = root.name != "FUNCTION"
        func walk(_ node: CameraXML.Node) throws {
            for child in node.children {
                switch child.name {
                case "LIST", "ALLFILE":
                    recognized = true
                    try walk(child)
                case "FILE":
                    recognized = true
                    guard paths.count < 5000, let raw = try child.field("FPATH"),
                          let (path, name) = mediaPath(raw) else { throw CameraError.invalidReply }
                    guard paths.insert(path).inserted else { continue }
                    let size = try child.field("SIZE").flatMap(Int.init)
                    let date = try child.field("TIME").flatMap {
                        $0.range(of: #"^[0-9 /:TZ+.\-]{1,40}$"#, options: .regularExpression) == nil ? nil : $0
                    }
                    clips.append(Clip(path: path, name: String(name.prefix(96)), date: date, size: size))
                case "CMD", "STATUS": break
                default: throw CameraError.invalidReply
                }
            }
        }
        try walk(root)
        guard recognized else { throw CameraError.invalidReply }
        return clips
    }

    private static func check(_ root: CameraXML.Node, command: String) throws {
        if let reply = try root.field("CMD"), reply != command { throw CameraError.invalidReply }
        if let status = try root.field("STATUS"), status != "0" { throw CameraError.unavailable }
    }

    private static func mediaPath(_ raw: String) -> (String, String)? {
        let prefix = raw.prefix(3)
        guard raw.utf8.count <= 1024,
              prefix.range(of: #"^[A-Za-z]:[/\\]$"#, options: .regularExpression) != nil else { return nil }
        let parts = raw.dropFirst(3).replacingOccurrences(of: "\\", with: "/")
            .split(separator: "/", omittingEmptySubsequences: false).map(String.init)
        let invalid = CharacterSet(charactersIn: "<>:\"|?*%#").union(.controlCharacters)
            .union(CharacterSet(charactersIn: "\u{202A}\u{202B}\u{202C}\u{202D}\u{202E}\u{2066}\u{2067}\u{2068}\u{2069}"))
        guard parts.count >= 3, ["CARDV", "NOVATEK", "DCIM"].contains(parts[0].uppercased()),
              parts.allSatisfy({ !$0.isEmpty && !$0.hasSuffix(".") && $0.rangeOfCharacter(from: invalid) == nil &&
                  $0 == $0.trimmingCharacters(in: .whitespacesAndNewlines) }),
              let name = parts.last else { return nil }
        let safe = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-._~")
        let encoded = parts.compactMap { $0.addingPercentEncoding(withAllowedCharacters: safe) }
        return encoded.count == parts.count ? ("/" + encoded.joined(separator: "/"), name) : nil
    }
}
