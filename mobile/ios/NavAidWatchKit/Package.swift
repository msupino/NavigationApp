// swift-tools-version:5.9
// NavAid's Apple Watch app, the part that is not the app shell: reading what the phone sends
// (docs/app/wear.js), formatting it, and the card. Shared by the watchOS target
// (mobile/ios/App/NavAidWatch) and tested on macOS in CI (.github/workflows/apple-watch.yml),
// where the card is also rendered to PNG for review. A port of the Pixel Watch app's model
// (mobile/android/wear): same messages, same rules, same figures.
import PackageDescription

let package = Package(
    name: "NavAidWatchKit",
    platforms: [.watchOS(.v9), .iOS(.v15), .macOS(.v13)],
    products: [.library(name: "NavAidWatchKit", targets: ["NavAidWatchKit"])],
    targets: [
        .target(name: "NavAidWatchKit"),
        .testTarget(name: "NavAidWatchKitTests", dependencies: ["NavAidWatchKit"]),
    ]
)
