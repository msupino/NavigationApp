import UIKit
import Capacitor

// iOS 27 stops any app linked against the iOS 27 SDK that has not adopted the UIScene life
// cycle: UIKit traps (EXC_BREAKPOINT in _UIApplicationEvaluateRuntimeIssueForNoSceneLifecycleAdoption)
// as the first scene connects, about a second after launch, on every iPhone and iPad. That is the
// "crashed on launch" App Review rejection of 1.36 (36.5), the first build made with Xcode 27.
//
// The window and the Capacitor bridge view controller still come from Main.storyboard: the scene
// configuration in Info.plist names it, so UIKit creates the window and assigns it here. This
// delegate only takes over the scene-level callbacks that AppDelegate no longer receives once
// scenes are on: URL opens, Universal Links (user activities), and the active / resign-active
// changes that keep the screen awake while NavAid is in front.
class SceneDelegate: UIResponder, UIWindowSceneDelegate {

    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        // A cold launch from a link or a Universal Link delivers it here, not to the app delegate.
        if let context = connectionOptions.urlContexts.first {
            openURL(context)
        }
        if let activity = connectionOptions.userActivities.first {
            continueActivity(activity)
        }
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        for context in URLContexts {
            openURL(context)
        }
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        continueActivity(userActivity)
    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        // Older iPads cannot use the web Screen Wake Lock API: keep the chart visible while NavAid
        // is in front, and give the user's Auto-Lock back when it is not.
        UIApplication.shared.isIdleTimerDisabled = true
    }

    func sceneWillResignActive(_ scene: UIScene) {
        UIApplication.shared.isIdleTimerDisabled = false
    }

    private func openURL(_ context: UIOpenURLContext) {
        var options: [UIApplication.OpenURLOptionsKey: Any] = [:]
        if let source = context.options.sourceApplication {
            options[.sourceApplication] = source
        }
        if let annotation = context.options.annotation {
            options[.annotation] = annotation
        }
        options[.openInPlace] = context.options.openInPlace
        _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, open: context.url, options: options)
    }

    private func continueActivity(_ activity: NSUserActivity) {
        _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, continue: activity, restorationHandler: { _ in })
    }
}
