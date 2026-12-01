import AVFoundation
import SwiftUI

@MainActor
final class PassengerSession: ObservableObject {
    struct Display: Equatable {
        let scene: String
        let screen: ObjectIdentifier
    }

    enum Mode: Equatable { case idle, loading, live, recording }

    @Published private(set) var available = false
    @Published private(set) var enabled = false
    @Published private(set) var mode: Mode = .idle
    @Published private(set) var clips: [Clip] = []
    @Published private(set) var message = ""
    @Published private(set) var paused = false
    let surface = PassengerVideo()

    var verifyDisplay: () -> Display? = { nil }
    private let camera = CameraClient()
    private let cache: URL
    private var authorization = PassengerAuthorization<Display>()
    private var generation = UUID()
    private var work: Task<Void, Never>?
    private var clipFile: URL?
    private var lastFrame: ContinuousClock.Instant?
    private var recordingProof: ContinuousClock.Instant?
    private var firstFrameDeadline: ContinuousClock.Instant?

    init() {
        cache = FileManager.default.temporaryDirectory.appendingPathComponent("FitViewerPassenger", isDirectory: true)
        try? FileManager.default.removeItem(at: cache)
    }

    @discardableResult
    func refreshDisplay() -> Display? {
        let current = verifyDisplay()
        authorization.updateDisplay(current)
        if available != (current != nil) { available = current != nil }
        if enabled && !authorization.allowsViewing { deactivate() }
        return current
    }

    func enable() {
        guard let current = refreshDisplay() else { return }
        authorization.enable(on: current)
        enabled = authorization.allowsViewing
        message = ""
    }

    func deactivate() {
        authorization.revoke()
        stop()
        clips.removeAll()
        enabled = false
        message = ""
    }

    func stop() {
        generation = UUID()
        work?.cancel()
        work = nil
        surface.clear()
        if let clipFile { try? FileManager.default.removeItem(at: clipFile) }
        clipFile = nil
        lastFrame = nil
        recordingProof = nil
        firstFrameDeadline = nil
        mode = .idle
        paused = false
        message = ""
    }

    func togglePause() {
        guard accepts(generation), mode == .recording else { return }
        paused.toggle()
        if paused { surface.pause() } else { surface.resume() }
    }

    func list() {
        guard let token = begin("Reading the SD card…") else { return }
        clips.removeAll()
        work = Task {
            do {
                let results = try await camera.recordings()
                guard accepts(token) else { return }
                clips = results
                mode = .idle
                message = results.isEmpty ? "The SD card has no recordings." : ""
            } catch { failed(error, for: token) }
        }
    }

    func play(_ clip: Clip) {
        guard let token = begin("Downloading recording…") else { return }
        work = Task {
            var downloaded: URL?
            defer {
                if let downloaded { try? FileManager.default.removeItem(at: downloaded) }
            }
            do {
                try FileManager.default.createDirectory(at: cache, withIntermediateDirectories: true,
                                                        attributes: [.posixPermissions: 0o700])
                let file = try await camera.download(clip, to: cache)
                downloaded = file
                guard accepts(token) else { return }
                let asset = AVURLAsset(url: file)
                let playable = try await asset.load(.isPlayable)
                let tracks = try await asset.loadTracks(withMediaType: .video)
                guard accepts(token) else { return }
                guard playable, !tracks.isEmpty else { throw CameraError.unsupported }
                clipFile = file
                downloaded = nil
                surface.play(asset)
                message = ""
                mode = .recording
            } catch { failed(error, for: token) }
        }
    }

    func live() {
        guard let token = begin("Checking the camera and recording status…") else { return }
        let client = camera
        work = Task {
            do {
                let url = try await client.liveURL()
                guard await client.recordingActive() else { throw CameraError.recordingUnconfirmed }
                guard accepts(token) else { return }
                let clock = ContinuousClock()
                recordingProof = clock.now
                firstFrameDeadline = clock.now + .seconds(15)
                message = "Opening live video…"
                try await withThrowingTaskGroup(of: Void.self) { group in
                    group.addTask {
                        var stream = try LiveStream(address: url)
                        try await stream.run { event in await self.show(event, token: token) }
                    }
                    group.addTask {
                        let end = clock.now + .seconds(600)
                        while clock.now < end {
                            try await Task.sleep(for: .milliseconds(800))
                            guard await self.checkLive(token) else { throw CameraError.videoStalled }
                            guard await client.recordingActive() else { throw CameraError.recordingUnconfirmed }
                            guard await self.renewProof(token) else { throw CancellationError() }
                        }
                    }
                    defer { group.cancelAll() }
                    _ = try await group.next()
                }
                if accepts(token) { stop() }
            } catch { failed(error, for: token) }
        }
    }

    private func begin(_ status: String) -> UUID? {
        guard accepts(generation) else { return nil }
        stop()
        mode = .loading
        message = status
        return generation
    }

    private func accepts(_ token: UUID) -> Bool {
        refreshDisplay()
        return enabled && authorization.allowsViewing && generation == token && !Task.isCancelled
    }

    private func checkLive(_ token: UUID) -> Bool {
        guard accepts(token) else { return false }
        let now = ContinuousClock().now
        if let lastFrame { return now - lastFrame <= .seconds(5) }
        return firstFrameDeadline.map { now < $0 } ?? false
    }

    private func renewProof(_ token: UUID) -> Bool {
        guard accepts(token) else { return false }
        recordingProof = ContinuousClock().now
        return true
    }

    private func show(_ event: LiveEvent, token: UUID) {
        guard accepts(token) else { return }
        let now = ContinuousClock().now
        guard let recordingProof, now - recordingProof <= .milliseconds(3500) else {
            failed(CameraError.recordingUnconfirmed, for: token)
            return
        }
        if surface.consume(event) {
            lastFrame = now
            if mode != .live {
                mode = .live
                message = ""
            }
        }
    }

    private func failed(_ error: Error, for token: UUID) {
        guard accepts(token) else { return }
        stop()
        message = (error as? CameraError)?.errorDescription ?? CameraError.unavailable.errorDescription!
    }
}
