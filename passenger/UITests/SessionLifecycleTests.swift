import XCTest

final class SessionLifecycleTests: XCTestCase {
    @MainActor
    func testBackgroundAndRelaunchRequireNewOptIn() {
        let app = XCUIApplication()
        continueAfterFailure = false
        app.launch()
        let enable = app.buttons["enablePassengerSession"]
        let end = app.buttons["End session"]
        XCTAssertTrue(enable.waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["Open live view"].exists)
        enable.tap()
        XCTAssertTrue(end.waitForExistence(timeout: 5))

        XCUIDevice.shared.press(.home)
        XCTAssertTrue(app.wait(for: .runningBackground, timeout: 5) || app.state == .runningBackgroundSuspended)
        app.activate()
        XCTAssertTrue(enable.waitForExistence(timeout: 5))
        XCTAssertFalse(end.exists)

        enable.tap()
        XCTAssertTrue(end.waitForExistence(timeout: 5))
        app.terminate()
        app.launch()
        XCTAssertTrue(enable.waitForExistence(timeout: 5))
        XCTAssertFalse(end.exists)
    }
}
