import XCTest
@testable import FitViewerPassenger

final class PassengerTests: XCTestCase {
    func testExplicitAuthorizationAndDisplayChanges() {
        var auth = PassengerAuthorization<String>()
        XCTAssertFalse(auth.allowsViewing)
        auth.enable(on: "passenger")
        XCTAssertFalse(auth.allowsViewing)
        auth.updateDisplay("passenger")
        XCTAssertFalse(auth.allowsViewing)
        auth.enable(on: "driver")
        XCTAssertFalse(auth.allowsViewing)
        auth.enable(on: "passenger")
        XCTAssertTrue(auth.allowsViewing)
        auth.updateDisplay("passenger")
        XCTAssertTrue(auth.allowsViewing)
        auth.updateDisplay(nil)
        XCTAssertFalse(auth.allowsViewing)
        auth.updateDisplay("passenger")
        XCTAssertFalse(auth.allowsViewing)
        auth.enable(on: "passenger")
        auth.updateDisplay("different screen")
        XCTAssertFalse(auth.allowsViewing)
    }

    @MainActor
    func testSessionReopensLockedAndRejectsUnverifiedMediaWork() {
        let identity = NSObject()
        let display = PassengerSession.Display(scene: "internal", screen: ObjectIdentifier(identity))
        var verified: PassengerSession.Display? = display
        let session = PassengerSession()
        session.verifyDisplay = { verified }
        session.refreshDisplay()
        XCTAssertTrue(session.available)
        XCTAssertFalse(session.enabled)
        session.live()
        XCTAssertEqual(session.mode, .idle)
        session.enable()
        XCTAssertTrue(session.enabled)
        verified = nil
        session.refreshDisplay()
        XCTAssertFalse(session.enabled)
        XCTAssertFalse(session.available)
        XCTAssertEqual(session.mode, .idle)
        XCTAssertTrue(session.clips.isEmpty)
        verified = display
        session.refreshDisplay()
        XCTAssertTrue(session.available)
        XCTAssertFalse(session.enabled)
        session.enable()
        session.deactivate()
        XCTAssertFalse(session.enabled)
        let reopened = PassengerSession()
        reopened.verifyDisplay = { display }
        reopened.refreshDisplay()
        XCTAssertFalse(reopened.enabled)
    }

    func testRecordingStatusMustBeExplicitAndUnique() throws {
        for (xml, expected) in [
            ("<Function><Cmd>2001</Cmd><Status>1</Status><Cmd>2016</Cmd><Status>1</Status></Function>", true),
            ("<Function><Cmd>2016</Cmd><Status>0</Status></Function>", false),
            ("<Function><Cmd>3014</Cmd><Status>1</Status></Function>", false),
            ("<Function><Cmd>2016</Cmd><Status>1</Status><Cmd>2016</Cmd></Function>", false),
        ] {
            XCTAssertEqual(CameraClient.isRecording(try parse(xml)), expected)
        }
    }

    func testSDListAndCameraURLBoundaries() throws {
        let list = try parse(#"<LIST><AllFile><File><FPATH>A:\CARDV\Movie\Clip One.MP4</FPATH><SIZE>1024</SIZE></File></AllFile></LIST>"#)
        let recordings = try CameraClient.clips(from: list)
        XCTAssertEqual(recordings.map(\.path), ["/CARDV/Movie/Clip%20One.MP4"])
        for path in ["A:/CARDV/Movie/../video.mp4", "A:/CARDV/Movie/%2e%2e/a.mp4", "http://example.invalid/a.mp4"] {
            let response = try parse("<LIST><File><FPATH>\(path)</FPATH></File></LIST>")
            XCTAssertThrowsError(try CameraClient.clips(from: response))
        }
        XCTAssertEqual(try CameraClient.endpoint(from: parse("<Function><Cmd>2019</Cmd><Status>0</Status><URL>rtsp://192.168.1.254:554/xxx.mov</URL></Function>")).host, "192.168.1.254")
        for url in ["rtsp://192.168.1.253/xxx.mov", "rtsp://user@192.168.1.254/xxx.mov", "rtsp://192.168.1.254/%0d%0a", "rtsp://192.168.1.254/../x"] {
            XCTAssertThrowsError(try CameraClient.endpoint(from: parse("<Function><URL>\(url)</URL></Function>")))
        }
        XCTAssertThrowsError(try parse("<!DOCTYPE Function SYSTEM \"file:///tmp/private\"><Function/>"))
    }

    func testRTSPPartialFramesAndBoundedHeaders() throws {
        var wire = RTSPWire()
        try wire.append(Data("RTSP/1.0 200 OK\r\nCSeq: 1\r\nContent-Length: 4\r\n\r\nA".utf8))
        XCTAssertNil(try wire.next())
        try wire.append(Data("BCD".utf8) + Data([36, 0, 0, 2, 7, 8]))
        guard case let .response(code, headers, body)? = try wire.next() else { return XCTFail("Missing RTSP response") }
        XCTAssertEqual(code, 200)
        XCTAssertEqual(headers["cseq"], "1")
        XCTAssertEqual(body, "ABCD")
        guard case let .packet(channel, payload)? = try wire.next() else { return XCTFail("Missing RTP frame") }
        XCTAssertEqual(channel, 0)
        XCTAssertEqual(payload, [7, 8])
        try wire.append(Data("RTSP/1.0 200 OK\r\nContent-Length: 17000\r\n\r\n".utf8))
        XCTAssertThrowsError(try wire.next())
    }

    func testSDPUsesTheVideoPayloadAndSupportsBothAVCAndHEVC() throws {
        for (encoding, codec) in [("H264", VideoCodec.h264), ("H265", .h265)] {
            let sdp = "m=audio 0 RTP/AVP 98\r\na=rtpmap:98 MPEG/90000\r\nm=video 0 RTP/AVP 96\r\n" +
                "a=rtpmap:98 H264/90000\r\na=rtpmap:96 \(encoding)/90000\r\na=control:trackID=0\r\n"
            let track = try LiveTrack(sdp: sdp)
            XCTAssertEqual(track.payload, 96)
            XCTAssertEqual(track.codec, codec)
            XCTAssertEqual(track.control, "trackID=0")
        }
    }

    private func parse(_ xml: String) throws -> CameraXML.Node {
        try CameraXML.parse(Data(xml.utf8))
    }
}
