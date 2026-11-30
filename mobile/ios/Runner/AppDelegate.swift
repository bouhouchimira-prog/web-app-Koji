import Flutter
import UIKit

// Cycle de vie UIScene (T-52, 30 nov. 2026) : exigé par Apple dès que l'app
// est construite avec le SDK d'iOS 27 (Xcode 27) ; sans lui, l'app plante au
// démarrage sur un iPhone en iOS 27. Migration manuelle de Flutter 3.38 :
// la scène est gérée par FlutterSceneDelegate (Info.plist), et les plugins
// s'enregistrent sur le moteur implicite, plus dans didFinishLaunching.
@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate {
  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  func didInitializeImplicitFlutterEngine(_ engineBridge: FlutterImplicitEngineBridge) {
    GeneratedPluginRegistrant.register(with: engineBridge.pluginRegistry)
  }
}
