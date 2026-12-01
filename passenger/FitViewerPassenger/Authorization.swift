struct PassengerAuthorization<Display: Equatable> {
    private(set) var eligibleDisplay: Display?
    private(set) var authorizedDisplay: Display?

    var allowsViewing: Bool {
        eligibleDisplay != nil && authorizedDisplay == eligibleDisplay
    }

    mutating func updateDisplay(_ display: Display?) {
        if display != eligibleDisplay { authorizedDisplay = nil }
        eligibleDisplay = display
    }

    mutating func enable(on display: Display) {
        guard display == eligibleDisplay else { return }
        authorizedDisplay = display
    }

    mutating func revoke() {
        authorizedDisplay = nil
    }
}
