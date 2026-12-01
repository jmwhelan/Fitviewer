import AVFoundation
import SwiftUI

@MainActor
final class PassengerVideo: UIView {
    private let live = AVSampleBufferDisplayLayer()
    private let recording = AVPlayerLayer()
    private var codec: VideoCodec = .h264
    private var sets = ParameterSets()
    private var format: CMVideoFormatDescription?
    private var timestamp: UInt32?
    private var frameBytes = Data()
    private var keyframe = false
    private var waitingForKeyframe = true
    private var discarded = false
    private var player: AVPlayer?

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = .black
        clipsToBounds = true
        isAccessibilityElement = true
        accessibilityLabel = "Dashcam video"
        live.videoGravity = .resizeAspect
        recording.videoGravity = .resizeAspect
        layer.addSublayer(live)
        layer.addSublayer(recording)
        clear()
    }

    required init?(coder: NSCoder) { nil }

    override func layoutSubviews() {
        super.layoutSubviews()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        live.frame = bounds
        recording.frame = bounds
        CATransaction.commit()
    }

    func clear() {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        live.isHidden = true
        recording.isHidden = true
        player?.pause()
        player?.replaceCurrentItem(with: nil)
        recording.player = nil
        player = nil
        live.sampleBufferRenderer.flush(removingDisplayedImage: true, completionHandler: nil)
        CATransaction.commit()
        format = nil
        sets = ParameterSets()
        waitingForKeyframe = true
        resetFrame()
    }

    func play(_ asset: AVURLAsset) {
        clear()
        let player = AVPlayer(playerItem: AVPlayerItem(asset: asset))
        player.allowsExternalPlayback = false
        player.usesExternalPlaybackWhileExternalScreenIsActive = false
        player.isMuted = true
        self.player = player
        recording.player = player
        recording.isHidden = false
        player.play()
    }

    func pause() { player?.pause() }
    func resume() { player?.play() }

    func consume(_ event: LiveEvent) -> Bool {
        switch event {
        case let .parameterSets(codec, sets):
            install(codec, sets)
            return false
        case let .video(units, endOfFrame):
            var displayed = false
            for nal in units {
                if nal.isParameterSet {
                    guard !nal.bytes.isEmpty, nal.bytes.count <= 8192 else { continue }
                    var updated = nal.codec == codec ? sets : ParameterSets()
                    updated.absorb(nal)
                    install(nal.codec, updated)
                } else if nal.isVideoFrame, nal.codec == codec {
                    if let timestamp, timestamp != nal.timestamp { displayed = flush() || displayed }
                    timestamp = nal.timestamp
                    keyframe = keyframe || nal.isKeyframe
                    guard !discarded, nal.bytes.count + 4 <= 4 * 1024 * 1024 - frameBytes.count else {
                        frameBytes.removeAll()
                        discarded = true
                        continue
                    }
                    var size = UInt32(nal.bytes.count).bigEndian
                    withUnsafeBytes(of: &size) { frameBytes.append(contentsOf: $0) }
                    frameBytes.append(contentsOf: nal.bytes)
                }
            }
            return (endOfFrame && flush()) || displayed
        }
    }

    private func resetFrame() {
        frameBytes.removeAll(keepingCapacity: true)
        timestamp = nil
        keyframe = false
        discarded = false
    }

    private func install(_ codec: VideoCodec, _ sets: ParameterSets) {
        guard self.codec != codec || self.sets != sets else { return }
        self.codec = codec
        self.sets = sets
        format = Self.format(codec, sets)
        waitingForKeyframe = true
        resetFrame()
        live.sampleBufferRenderer.flush(removingDisplayedImage: true, completionHandler: nil)
    }

    private func flush() -> Bool {
        defer { resetFrame() }
        guard !discarded, !frameBytes.isEmpty, let format else { return false }
        let renderer = live.sampleBufferRenderer
        if renderer.status == .failed {
            renderer.flush(removingDisplayedImage: true, completionHandler: nil)
            waitingForKeyframe = true
        }
        guard renderer.isReadyForMoreMediaData else {
            waitingForKeyframe = true
            return false
        }
        guard !waitingForKeyframe || keyframe, let sample = Self.makeSample(frameBytes, format) else { return false }
        waitingForKeyframe = false
        renderer.enqueue(sample)
        live.isHidden = false
        return true
    }

    private static func format(_ codec: VideoCodec, _ sets: ParameterSets) -> CMVideoFormatDescription? {
        guard let sps = sets.sps, let pps = sets.pps else { return nil }
        let bytes: [[UInt8]]
        switch codec {
        case .h264: bytes = [sps, pps]
        case .h265:
            guard let vps = sets.vps else { return nil }
            bytes = [vps, sps, pps]
        }
        guard bytes.allSatisfy({ !$0.isEmpty && $0.count <= 8192 }) else { return nil }
        let joined = bytes.flatMap { $0 }
        let sizes = bytes.map(\.count)
        var output: CMVideoFormatDescription?
        let result = joined.withUnsafeBufferPointer { storage in
            var offset = 0
            let pointers = sizes.map { length -> UnsafePointer<UInt8> in
                defer { offset += length }
                return storage.baseAddress! + offset
            }
            switch codec {
            case .h264:
                return CMVideoFormatDescriptionCreateFromH264ParameterSets(
                    allocator: kCFAllocatorDefault, parameterSetCount: pointers.count, parameterSetPointers: pointers,
                    parameterSetSizes: sizes, nalUnitHeaderLength: 4, formatDescriptionOut: &output
                )
            case .h265:
                return CMVideoFormatDescriptionCreateFromHEVCParameterSets(
                    allocator: kCFAllocatorDefault, parameterSetCount: pointers.count, parameterSetPointers: pointers,
                    parameterSetSizes: sizes, nalUnitHeaderLength: 4, extensions: nil, formatDescriptionOut: &output
                )
            }
        }
        guard result == noErr, let output else { return nil }
        let dimensions = CMVideoFormatDescriptionGetDimensions(output)
        guard (16...4096).contains(dimensions.width), (16...2160).contains(dimensions.height) else { return nil }
        return output
    }

    private static func makeSample(_ data: Data, _ format: CMVideoFormatDescription) -> CMSampleBuffer? {
        var block: CMBlockBuffer?
        guard CMBlockBufferCreateWithMemoryBlock(
            allocator: kCFAllocatorDefault, memoryBlock: nil, blockLength: data.count,
            blockAllocator: kCFAllocatorDefault, customBlockSource: nil, offsetToData: 0,
            dataLength: data.count, flags: kCMBlockBufferAssureMemoryNowFlag, blockBufferOut: &block
        ) == noErr, let block else { return nil }
        let copied = data.withUnsafeBytes { bytes in
            CMBlockBufferReplaceDataBytes(with: bytes.baseAddress!, blockBuffer: block, offsetIntoDestination: 0, dataLength: data.count)
        }
        guard copied == noErr else { return nil }
        var sample: CMSampleBuffer?, size = data.count
        guard CMSampleBufferCreateReady(
            allocator: kCFAllocatorDefault, dataBuffer: block, formatDescription: format, sampleCount: 1,
            sampleTimingEntryCount: 0, sampleTimingArray: nil, sampleSizeEntryCount: 1,
            sampleSizeArray: &size, sampleBufferOut: &sample
        ) == noErr, let sample,
            let attachments = CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: true),
            CFArrayGetCount(attachments) > 0 else { return nil }
        let first = unsafeBitCast(CFArrayGetValueAtIndex(attachments, 0), to: CFMutableDictionary.self)
        CFDictionarySetValue(first, Unmanaged.passUnretained(kCMSampleAttachmentKey_DisplayImmediately).toOpaque(),
                             Unmanaged.passUnretained(kCFBooleanTrue).toOpaque())
        return sample
    }
}

struct PassengerVideoView: UIViewRepresentable {
    let surface: PassengerVideo
    func makeUIView(context: Context) -> PassengerVideo { surface }
    func updateUIView(_ uiView: PassengerVideo, context: Context) {}
}
