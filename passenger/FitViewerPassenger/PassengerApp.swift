import SwiftUI
import UIKit

@main
final class PassengerApp: UIResponder, UIApplicationDelegate {}

@MainActor
final class PassengerScene: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private let session = PassengerSession()
    private var controller: UIHostingController<PassengerScreen>?
    private var active = false

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene, session.role == .windowApplication else { return }
        let controller = UIHostingController(rootView: PassengerScreen(session: self.session))
        self.controller = controller
        let window = UIWindow(windowScene: scene)
        window.rootViewController = controller
        self.window = window
        self.session.verifyDisplay = { [weak self, weak scene] in
            // An attached display may have no scene owned by this application.
            guard let self, let scene, self.active, UIApplication.shared.applicationState == .active,
                  scene.activationState == .foregroundActive, scene.session.role == .windowApplication,
                  self.controller?.viewIfLoaded?.window === self.window,
                  scene.screen === UIScreen.main, UIScreen.screens.count == 1,
                  scene.screen.mirrored == nil, !scene.screen.isCaptured,
                  scene.traitCollection.sceneCaptureState == .inactive,
                  self.controller?.traitCollection.sceneCaptureState == .inactive else { return nil }
            return PassengerSession.Display(scene: scene.session.persistentIdentifier,
                                            screen: ObjectIdentifier(scene.screen))
        }
        controller.registerForTraitChanges([UITraitSceneCaptureState.self]) { [weak self] (_: UIViewController, _) in
            self?.session.refreshDisplay()
        }
        for name in [UIScreen.capturedDidChangeNotification, UIScreen.didConnectNotification,
                     UIScreen.didDisconnectNotification, UIApplication.didBecomeActiveNotification] {
            NotificationCenter.default.addObserver(self, selector: #selector(displayChanged(_:)), name: name, object: nil)
        }
        window.makeKeyAndVisible()
    }

    @objc private func displayChanged(_ notification: Notification) {
        session.refreshDisplay()
    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        active = true
        session.refreshDisplay()
    }

    func sceneWillResignActive(_ scene: UIScene) { lock() }
    func sceneDidEnterBackground(_ scene: UIScene) { lock() }
    func sceneDidDisconnect(_ scene: UIScene) {
        lock()
        NotificationCenter.default.removeObserver(self)
        controller = nil
        window = nil
    }

    private func lock() {
        active = false
        session.refreshDisplay()
        session.deactivate()
    }
}

struct PassengerScreen: View {
    @ObservedObject var session: PassengerSession

    var body: some View {
        NavigationStack {
            Group {
                if session.enabled { media }
                else { locked }
            }
            .navigationTitle("Fit Viewer Passenger")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if session.enabled {
                    Button("End session", role: .destructive) { session.deactivate() }
                }
            }
        }
    }

    private var locked: some View {
        VStack(alignment: .leading, spacing: 18) {
            Text("Passenger mode is off").font(.title.bold()).accessibilityAddTraits(.isHeader)
            Text("Use this companion on a passenger’s own iPhone or iPad. Join the FITCAMX Wi-Fi in Settings.")
                .foregroundStyle(.secondary)
            if session.available {
                Button("Enable for this session") { session.enable() }
                    .buttonStyle(.borderedProminent)
                    .accessibilityIdentifier("enablePassengerSession")
            } else {
                Text("Open the app on the built-in display with mirroring and screen recording off.")
                    .foregroundStyle(.secondary)
            }
        }
        .frame(maxWidth: 510, alignment: .leading)
        .padding(24)
    }

    private var media: some View {
        List {
            if session.mode == .live || session.mode == .recording {
                Section {
                    PassengerVideoView(surface: session.surface)
                        .aspectRatio(16.0 / 9.0, contentMode: .fit)
                        .listRowInsets(EdgeInsets())
                    if session.mode == .recording {
                        Button(session.paused ? "Resume" : "Pause") { session.togglePause() }
                    }
                    Button("Stop") { session.stop() }
                }
            }
            Section {
                Button("Open live view", systemImage: "video") { session.live() }
                Button("Read SD recordings", systemImage: "sdcard") { session.list() }
                if session.mode == .loading { Button("Cancel") { session.stop() } }
                if !session.message.isEmpty {
                    Text(session.message).foregroundStyle(.secondary)
                }
            }
            if !session.clips.isEmpty {
                Section("Recordings") {
                    ForEach(session.clips) { clip in
                        Button {
                            session.play(clip)
                        } label: {
                            VStack(alignment: .leading, spacing: 3) {
                                Text(clip.name).foregroundStyle(.primary)
                                if let date = clip.date { Text(date).font(.caption).foregroundStyle(.secondary) }
                            }
                        }
                    }
                }
            }
        }
    }
}
