import Foundation
import Network

struct RTSPWire {
    enum Message {
        case response(Int, [String: String], String)
        case packet(UInt8, [UInt8])
    }

    private var buffer = Data()
    private static let separator = Data([13, 10, 13, 10])

    mutating func append(_ data: Data) throws {
        guard data.count <= 96 * 1024 - buffer.count else { throw CameraError.invalidReply }
        buffer.append(data)
    }

    mutating func next() throws -> Message? {
        guard let first = buffer.first else { return nil }
        if first == 36 {
            guard buffer.count >= 4 else { return nil }
            let length = Int(buffer[2]) << 8 | Int(buffer[3])
            guard buffer.count >= length + 4 else { return nil }
            let message = Message.packet(buffer[1], Array(buffer[4..<(length + 4)]))
            buffer = Data(buffer.dropFirst(length + 4))
            return message
        }

        guard let boundary = buffer.range(of: Self.separator) else {
            if buffer.count > 4099 { throw CameraError.invalidReply }
            return nil
        }
        guard boundary.lowerBound <= 4096, let head = String(data: buffer.prefix(boundary.lowerBound), encoding: .utf8)
        else { throw CameraError.invalidReply }
        let lines = head.components(separatedBy: "\r\n")
        let status = (lines.first ?? "").split(separator: " ")
        guard status.count >= 2, status[0] == "RTSP/1.0", let code = Int(status[1]),
              (100...599).contains(code) else { throw CameraError.invalidReply }
        var headers: [String: String] = [:]
        for line in lines.dropFirst() {
            let pair = line.split(separator: ":", maxSplits: 1, omittingEmptySubsequences: false)
            guard pair.count == 2, !pair[0].isEmpty else { throw CameraError.invalidReply }
            let key = pair[0].lowercased()
            guard headers[key] == nil else { throw CameraError.invalidReply }
            headers[key] = pair[1].trimmingCharacters(in: .whitespaces)
        }
        guard let length = Int(headers["content-length"] ?? "0"), (0...16384).contains(length) else {
            throw CameraError.invalidReply
        }
        let end = boundary.upperBound + length
        guard buffer.count >= end else { return nil }
        guard let body = String(data: buffer[boundary.upperBound..<end], encoding: .utf8) else {
            throw CameraError.invalidReply
        }
        buffer = Data(buffer.dropFirst(end))
        return .response(code, headers, body)
    }
}

struct LiveTrack {
    let codec: VideoCodec
    let payload: UInt8
    let control: String
    let sets: ParameterSets

    /// Read the first video media section and use attributes for its selected payload only.
    init(sdp: String) throws {
        let lines = sdp.components(separatedBy: .newlines)
        guard let start = lines.firstIndex(where: { $0.hasPrefix("m=video ") }) else { throw CameraError.unsupported }
        let fields = lines[start].split(separator: " ")
        guard fields.count >= 4 else { throw CameraError.invalidReply }
        let offered = Set(fields.dropFirst(3).compactMap { UInt8($0) })
        let media = lines.dropFirst(start + 1).prefix { !$0.hasPrefix("m=") }
        var selected: (UInt8, VideoCodec)?
        var parameters: [UInt8: Substring] = [:]
        var control: String?
        for line in media {
            if line.hasPrefix("a=control:") {
                control = String(line.dropFirst(10))
            } else if line.hasPrefix("a=rtpmap:") {
                let fields = line.dropFirst(9).split(separator: " ", maxSplits: 1)
                if fields.count == 2, let payload = UInt8(fields[0]), offered.contains(payload), selected == nil {
                    let mapping = fields[1].split(separator: "/")
                    if mapping.count == 2, mapping[1] == "90000", let codec = VideoCodec(rtpEncoding: String(mapping[0])) {
                        selected = (payload, codec)
                    }
                }
            } else if line.hasPrefix("a=fmtp:") {
                let fields = line.dropFirst(7).split(separator: " ", maxSplits: 1)
                if fields.count == 2, let payload = UInt8(fields[0]) { parameters[payload] = fields[1] }
            }
        }
        guard let selected, let control, !control.isEmpty, control != "*" else { throw CameraError.unsupported }
        codec = selected.1
        payload = selected.0
        self.control = control

        var sets = ParameterSets()
        for item in (parameters[payload] ?? "").split(separator: ";") {
            let parts = item.trimmingCharacters(in: .whitespaces).split(separator: "=", maxSplits: 1)
            guard parts.count == 2 else { continue }
            let chunks = parts[1].split(separator: ",")
            let data = chunks.compactMap { Data(base64Encoded: String($0)) }.filter { !$0.isEmpty && $0.count <= 8192 }
            switch parts[0] {
            case "sprop-parameter-sets" where data.count == 2:
                sets.sps = Array(data[0]); sets.pps = Array(data[1])
            case "sprop-vps" where data.count == 1: sets.vps = Array(data[0])
            case "sprop-sps" where data.count == 1: sets.sps = Array(data[0])
            case "sprop-pps" where data.count == 1: sets.pps = Array(data[0])
            default: break
            }
        }
        self.sets = sets
    }
}

enum LiveEvent: Sendable {
    case parameterSets(VideoCodec, ParameterSets)
    case video([VideoNALUnit], Bool)
}

struct LiveStream {
    private let address: URL
    private let connection: NWConnection
    private var wire = RTSPWire()
    private var sequence = 0
    private var session: String?

    init(address: URL) throws {
        guard CameraClient.validRTSP(address, host: CameraClient.host, expectedPort: nil),
              let port = NWEndpoint.Port(rawValue: UInt16(address.port ?? 554)) else { throw CameraError.invalidReply }
        self.address = address
        let configuration = NWParameters.tcp
        configuration.requiredInterfaceType = .wifi
        connection = NWConnection(host: NWEndpoint.Host(CameraClient.host), port: port, using: configuration)
    }

    mutating func run(receive: @Sendable (LiveEvent) async -> Void) async throws {
        let transport = connection
        defer { transport.cancel() }
        try await withTaskCancellationHandler {
            try Task.checkCancellation()
            transport.start(queue: .global(qos: .userInitiated))
            let deadline = Task {
                try await Task.sleep(for: .seconds(12))
                transport.cancel()
            }
            defer { deadline.cancel() }
            let track = try await prepare()
            deadline.cancel()
            await receive(.parameterSets(track.codec, track.sets))
            var depacketizer = VideoDepacketizer(codec: track.codec)
            let clock = ContinuousClock()
            var nextKeepalive = clock.now + .seconds(20)
            while !Task.isCancelled {
                if case .packet(0, let bytes) = try await next(), let frame = RTPPacket(bytes[...]),
                   frame.payloadType == track.payload {
                    let units = depacketizer.handle(frame)
                    await receive(.video(units, frame.marker))
                }
                if clock.now >= nextKeepalive {
                    try await send("OPTIONS", address)
                    nextKeepalive = clock.now + .seconds(20)
                }
            }
            try Task.checkCancellation()
        } onCancel: {
            transport.cancel()
        }
    }

    private mutating func prepare() async throws -> LiveTrack {
        let (headers, description) = try await command("DESCRIBE", address, "Accept: application/sdp\r\n")
        let track = try LiveTrack(sdp: description)
        let reportedBase = headers["content-base"] ?? headers["content-location"]
        let base = reportedBase ?? (address.absoluteString + "/")
        let aggregate = base.hasSuffix("/") ? String(base.dropLast()) : base
        let trackAddress = track.control.hasPrefix("rtsp://") ? track.control :
            (base.hasSuffix("/") ? base : base + "/") + track.control
        guard let aggregateURL = URL(string: aggregate), let trackURL = URL(string: trackAddress) else {
            throw CameraError.invalidReply
        }
        let (setup, _) = try await command("SETUP", trackURL, "Transport: RTP/AVP/TCP;unicast;interleaved=0-1\r\n")
        guard let id = setup["session"]?.split(separator: ";").first,
              id.range(of: #"^[A-Za-z0-9_.\-]{1,128}$"#, options: .regularExpression) != nil,
              let transport = setup["transport"]?.lowercased(), transport.contains("rtp/avp/tcp"),
              transport.contains("interleaved=0-1") else { throw CameraError.invalidReply }
        session = String(id)
        _ = try await command("PLAY", aggregateURL, "Range: npt=0.000-\r\n")
        return track
    }

    private mutating func command(_ method: String, _ url: URL, _ extra: String) async throws -> ([String: String], String) {
        try await send(method, url, extra)
        while !Task.isCancelled {
            if case .response(let status, let headers, let body) = try await next() {
                guard headers["cseq"] == String(sequence), status == 200 else { throw CameraError.invalidReply }
                return (headers, body)
            }
        }
        throw CancellationError()
    }

    private mutating func send(_ method: String, _ url: URL, _ extra: String = "") async throws {
        guard CameraClient.validRTSP(url, host: CameraClient.host, expectedPort: address.port ?? 554) else {
            throw CameraError.invalidReply
        }
        sequence += 1
        let header = session.map { "Session: \($0)\r\n" } ?? ""
        let bytes = Data("\(method) \(url.absoluteString) RTSP/1.0\r\nCSeq: \(sequence)\r\n\(header)\(extra)\r\n".utf8)
        try await withCheckedThrowingContinuation { (reply: CheckedContinuation<Void, Error>) in
            connection.send(content: bytes, completion: .contentProcessed { error in
                if let error { reply.resume(throwing: error) } else { reply.resume() }
            })
        }
    }

    private mutating func next() async throws -> RTSPWire.Message {
        while true {
            try Task.checkCancellation()
            if let message = try wire.next() { return message }
            let bytes = try await withCheckedThrowingContinuation { (reply: CheckedContinuation<Data, Error>) in
                connection.receive(minimumIncompleteLength: 1, maximumLength: 16 * 1024) { data, _, _, error in
                    if let error { reply.resume(throwing: error) }
                    else if let data, !data.isEmpty { reply.resume(returning: data) }
                    else { reply.resume(throwing: CameraError.unavailable) }
                }
            }
            try wire.append(bytes)
        }
    }
}
