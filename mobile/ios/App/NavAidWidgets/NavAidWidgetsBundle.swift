// The iPhone app's widget extension. For now it holds the in-flight Live Activity
// (NavAidLiveActivity.swift); home-screen widgets (#3226) join it here.
import SwiftUI
import WidgetKit

@main
struct NavAidWidgetsBundle: WidgetBundle {
    var body: some Widget {
        NavAidLiveActivity()
    }
}
