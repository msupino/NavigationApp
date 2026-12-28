import SwiftUI

// The pages after the map (docs/app/watch-extras.js sends their figures): the course needle, the
// radio / weather / flight-time page, and the nearest fields with Divert. Plus the alert banner
// and the Divert confirmation. The Pixel Watch app's ui/ExtraPages.kt; platform-neutral SwiftUI,
// so CI renders them on macOS.

// A page that only makes sense with a live picture says why it is empty otherwise.
struct LiveOnly<Content: View>: View {
    let view: WatchView
    let l: L10n
    let noRoute: String     // what this page shows once there is a route
    @ViewBuilder let content: (NavState, Int64) -> Content

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            switch view {
            case .waiting: msg(l.waiting, WatchColors.dim)
            case .connecting: NavAidLogo().frame(width: 64, height: 64).accessibilityLabel("NavAid")
            case .gone: msg(l.noData, WatchColors.warn, hint: l.locationHint)
            case .noFix: msg(l.noFix, WatchColors.warn, hint: l.locationHint)
            case let .locating(long): msg(l.locating, WatchColors.dim, hint: long ? l.locatingHint : nil)
            case .noRoute: msg(l.noRoute, WatchColors.dim, hint: noRoute)
            case let .live(nav, age, now): content(nav, now).opacity(age == nil ? 1 : 0.5)
            }
        }
        .environment(\.layoutDirection, l.he ? .rightToLeft : .leftToRight)
    }

    // hint: what to do about it -- the pages fill once the phone sends a position.
    private func msg(_ s: String, _ c: Color, hint: String? = nil) -> some View {
        VStack(spacing: 6) {
            Text(s).font(.system(size: 16)).foregroundColor(c)
            if let hint { Text(hint).font(.system(size: 13)).foregroundColor(WatchColors.dim) }
        }
        .multilineTextAlignment(.center).padding(12)
    }
}

// The course needle: the desired track on top; the needle shows where the leg is (right of it,
// it swings left: fly toward the needle), five dots a side, Fmt.cdiFullNm at full scale; the
// cross-track distance, track and altitude against the plan below; the airspace ahead.
public struct CdiView: View {
    let view: WatchView
    let l: L10n
    public init(view: WatchView, l10n: L10n = .device) { self.view = view; self.l = l10n }

    public var body: some View {
        LiveOnly(view: view, l: l, noRoute: l.withRouteCdi) { nav, _ in
            VStack(spacing: 4) {
                if let cdi = nav.extras.cdi {
                    Text(l.dtk + " " + Fmt.heading(cdi.crsMag) + "°").font(.system(size: 22, weight: .bold)).foregroundColor(.white)
                    NeedleView(pos: Fmt.needle(cdi.xteNm)).frame(height: 30)
                        .accessibilityLabel(l.cdiDesc(Fmt.xte(cdi.xteNm)))
                    Text(l.xtk + " " + Fmt.ltr(Fmt.xte(cdi.xteNm))).font(.system(size: 16))
                        .foregroundColor(abs(cdi.xteNm) >= 1 ? WatchColors.warn : .white)
                    Text(trkAlt(nav)).font(.system(size: 13)).foregroundColor(WatchColors.dim).lineLimit(1)
                } else {
                    Text(nav.offRoute ? l.offRoute : l.noRoute).font(.system(size: 18))
                        .foregroundColor(nav.offRoute ? WatchColors.warn : WatchColors.dim)
                    if !nav.offRoute && nav.dest == nil { Text(l.setRoute).font(.system(size: 13)).foregroundColor(WatchColors.dim).multilineTextAlignment(.center) }
                }
                if let a = nav.extras.airspace {
                    Text(a.inSec <= 0 ? l.alertAirspaceInside(Fmt.name(a.name)) : l.alertAirspaceAhead(Fmt.name(a.name), Fmt.ltr(Fmt.ete(a.inSec))))
                        .font(.system(size: 13, weight: .semibold)).foregroundColor(WatchColors.warn).lineLimit(1)
                }
            }
            .padding(.horizontal, 14)
        }
    }

    // The altitude against the plan when there is one ("+200"), else the altitude.
    private func trkAlt(_ nav: NavState) -> String {
        var alt = nav.alt.map(String.init) ?? "--"
        if let a = nav.alt, let p = nav.altPlan { let d = a - p; alt = (d >= 0 ? "+" : "") + String(d) }
        return l.trk + " " + Fmt.ltr(Fmt.heading(nav.trkMag) + "°") + " · " + l.alt + " " + Fmt.ltr(alt)
    }
}

// The needle across a row of dots. pos: -1 (full left) .. 1 (full right). Not mirrored in Hebrew:
// left and right on a needle are the aircraft's, not the text's.
struct NeedleView: View {
    let pos: Double
    var body: some View {
        GeometryReader { g in
            let w = g.size.width, h = g.size.height
            let cx = w / 2, half = w / 2 - 6, cy = h / 2
            ZStack {
                ForEach([-5, -4, -3, -2, -1, 1, 2, 3, 4, 5], id: \.self) { i in
                    Circle().fill(WatchColors.dim).frame(width: 6, height: 6).position(x: cx + half * Double(i) / 5, y: cy)
                }
                Rectangle().fill(Color.white).frame(width: 2, height: 22).position(x: cx, y: cy)
                Rectangle().fill(abs(pos) >= 1 ? WatchColors.warn : WatchColors.routeGreen)
                    .frame(width: 5, height: h).position(x: cx + half * pos, y: cy)
            }
        }
        .environment(\.layoutDirection, .leftToRight)
    }
}

// The radio, the destination's weather, and the flight's times. Scrolls (the crown, on the watch).
public struct InfoView: View {
    let view: WatchView
    let l: L10n
    // scrolls: false only for the snapshots (ImageRenderer draws no ScrollView), as LayerPicker.
    let scrolls: Bool
    public init(view: WatchView, l10n: L10n = .device, scrolls: Bool = true) { self.view = view; self.l = l10n; self.scrolls = scrolls }

    public var body: some View {
        LiveOnly(view: view, l: l, noRoute: l.withRouteInfo) { nav, now in
            let content = VStack(spacing: 2) { lines(nav, now: now) }
                // One line each, shrunk a little to fit rather than cut; the two long lines wrap instead.
                .lineLimit(1).minimumScaleFactor(0.8).frame(maxWidth: .infinity).padding(.horizontal, 8).padding(.vertical, 6)
            if scrolls { ScrollView { content } } else { content.frame(maxHeight: .infinity, alignment: .top).clipped() }
        }
    }

    @ViewBuilder
    private func lines(_ nav: NavState, now: Int64) -> some View {
        let x = nav.extras
        if let f = x.freq {
            if !f.now.isEmpty { Text(l.com + " " + Fmt.ltr(f.now)).font(.system(size: 22, weight: .bold)).foregroundColor(.white) }
            if !f.next.isEmpty { Text(l.freqNext(Fmt.ltr(f.next), Fmt.name(f.nextAt))).font(.system(size: 13)).foregroundColor(WatchColors.dim) }
        }
        if let d = x.destFreq {
            let parts = [d.twr.isEmpty ? nil : l.twr + " " + Fmt.ltr(d.twr), d.atis.isEmpty ? nil : l.atis + " " + Fmt.ltr(d.atis)].compactMap { $0 }
            Text(l.dest + " " + (nav.dest.map { Fmt.name($0.name) + " " } ?? "") + parts.joined(separator: " · "))
                .font(.system(size: 12)).foregroundColor(WatchColors.dim).multilineTextAlignment(.center)
                .lineLimit(2).fixedSize(horizontal: false, vertical: true)
        }
        Spacer().frame(height: 4)
        if let w = x.wx {
            let col = w.below ? WatchColors.warn : Color.white
            // The report's figures, one left-to-right run under the label.
            let line1 = [Fmt.wind(w.dirMag, w.kt, w.gust), w.visKm.map { Fmt.vis($0) },
                         w.ceilFt.map { "CIG \($0)" }].compactMap { $0 }.joined(separator: " · ")
            Text(l.wx).font(.system(size: 12)).foregroundColor(WatchColors.dim)
            Text(Fmt.ltr(line1)).font(.system(size: 14)).foregroundColor(col).multilineTextAlignment(.center)
                .lineLimit(2).fixedSize(horizontal: false, vertical: true)
            if let r = w.rwy {
                Text(l.rwy + " " + Fmt.ltr(r) + " · " + l.xw + " " +
                     Fmt.ltr(String(w.xwKt ?? 0) + " " + l.kt + (w.xwSide.isEmpty ? "" : " " + w.xwSide)))
                    .font(.system(size: 13)).foregroundColor(col)
            }
            if w.below { Text(l.wxBelow).font(.system(size: 12, weight: .semibold)).foregroundColor(WatchColors.warn) }
            if let a = w.ageMin { Text(l.wxAge(a)).font(.system(size: 11)).foregroundColor(WatchColors.dim) }
        } else if nav.dest != nil {
            Text(l.noWx).font(.system(size: 12)).foregroundColor(WatchColors.dim)
        }
        Spacer().frame(height: 4)
        if let f = x.flight {
            if let on = f.onAt {
                Text(l.landed + " " + Fmt.ltr(Fmt.zulu(on) + " · " + Fmt.hm(on - f.offAt))).font(.system(size: 13)).foregroundColor(WatchColors.dim)
            } else {
                Text(l.airborne + " " + Fmt.ltr(Fmt.hm(now - f.offAt) + "  (" + Fmt.zulu(f.offAt) + ")")).font(.system(size: 14)).foregroundColor(.white)
            }
        }
        if let f = x.fuel {
            Text(l.fuelCheck + " " + Fmt.ltr(Fmt.zulu(f.nextAt) + " (" + String(max(0, Int((f.nextAt - now) / 60_000))) + "′)"))
                .font(.system(size: 13)).foregroundColor(WatchColors.dim)
        }
        if !x.log.isEmpty {
            Spacer().frame(height: 4)
            Text(l.flights).font(.system(size: 12, weight: .semibold)).foregroundColor(WatchColors.dim)
            ForEach(Array(x.log.enumerated()), id: \.offset) { _, e in
                Text(Fmt.ltr((e.from.isEmpty ? "?" : e.from) + "→" + (e.to.isEmpty ? "?" : e.to) + "  " +
                     Fmt.zulu(e.offAt) + "  " + Fmt.hm(e.onAt - e.offAt)))
                    .font(.system(size: 12)).foregroundColor(.white).lineLimit(1)
            }
        }
    }
}

// The three nearest fields, like the phone's Divert list; a tap asks, then the phone re-routes.
public struct NearestView: View {
    let view: WatchView
    let l: L10n
    var onPick: (Extras.Field) -> Void
    let scrolls: Bool
    public init(view: WatchView, l10n: L10n = .device, scrolls: Bool = true, onPick: @escaping (Extras.Field) -> Void = { _ in }) {
        self.view = view; self.l = l10n; self.scrolls = scrolls; self.onPick = onPick
    }

    public var body: some View {
        LiveOnly(view: view, l: l, noRoute: l.withRouteNearest) { nav, _ in
            if scrolls { ScrollView { list(nav) } } else { list(nav).frame(maxHeight: .infinity, alignment: .top).clipped() }
        }
    }

    private func list(_ nav: NavState) -> some View {
                VStack(spacing: 4) {
                    Text(l.divert).font(.system(size: 13, weight: .semibold)).foregroundColor(WatchColors.dim)
                    if nav.extras.nearest.isEmpty {
                        Text(l.noFields).font(.system(size: 14)).foregroundColor(WatchColors.dim).padding(.top, 12)
                    }
                    ForEach(nav.extras.nearest, id: \.icao) { f in
                        Button { onPick(f) } label: {
                            VStack(spacing: 1) {
                                Text(Fmt.name(f.icao) + (f.name.isEmpty || f.name == f.icao ? "" : " " + Fmt.name(f.name)))
                                    .font(.system(size: 14, weight: .semibold)).foregroundColor(.white).lineLimit(1)
                                Text(Fmt.ltr(Fmt.heading(f.brgMag) + "° · " + Fmt.distNm(f.distNm) + " " + l.nm + (f.eteSec.map { " · " + Fmt.ete($0) } ?? "")))
                                    .font(.system(size: 12)).foregroundColor(WatchColors.dim)
                            }
                            .frame(maxWidth: .infinity, minHeight: 44)
                            .background(RoundedRectangle(cornerRadius: 14).fill(WatchColors.rgb(0x1C2430)))
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 6).padding(.vertical, 6)
    }
}

// The alert over every page: amber (warnings) or green (reminders), near the top.
public struct AlertBanner: View {
    let alert: Extras.Alert
    let l: L10n
    public init(alert: Extras.Alert, l10n: L10n = .device) { self.alert = alert; self.l = l10n }

    public var body: some View {
        let urgent = Alerts.urgent(alert)
        Text(Alerts.text(alert, l))
            .font(.system(size: 14, weight: .semibold)).multilineTextAlignment(.center).lineLimit(2)
            .foregroundColor(urgent ? .black : .white)
            .padding(.horizontal, 10).padding(.vertical, 6)
            .background(RoundedRectangle(cornerRadius: 12).fill(urgent ? WatchColors.warn : WatchColors.rgb(0x2E7D32)))
            .environment(\.layoutDirection, l.he ? .rightToLeft : .leftToRight)
    }
}

// "Divert to LLHZ?" with Divert and Cancel.
public struct DivertConfirm: View {
    let field: Extras.Field
    let l: L10n
    var onGo: () -> Void
    var onCancel: () -> Void
    public init(field: Extras.Field, l10n: L10n = .device, onGo: @escaping () -> Void = {}, onCancel: @escaping () -> Void = {}) {
        self.field = field; self.l = l10n; self.onGo = onGo; self.onCancel = onCancel
    }

    public var body: some View {
        ZStack {
            Color.black.opacity(0.93).ignoresSafeArea()
            VStack(spacing: 12) {
                Text(l.divertTo(Fmt.name(field.icao))).font(.system(size: 17, weight: .semibold)).foregroundColor(.white)
                    .multilineTextAlignment(.center)
                HStack(spacing: 8) {
                    pill(l.cancel, WatchColors.rgb(0x37474F), onCancel)
                    pill(l.divert, WatchColors.rgb(0x1D6FE0), onGo)
                }
            }
            .padding(12)
        }
        .environment(\.layoutDirection, l.he ? .rightToLeft : .leftToRight)
    }

    private func pill(_ s: String, _ c: Color, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(s).font(.system(size: 15, weight: .semibold)).foregroundColor(.white).lineLimit(1).fixedSize()
                .frame(minWidth: 64, minHeight: 44).padding(.horizontal, 8)
                .background(Capsule().fill(c))
        }
        .buttonStyle(.plain)
    }
}
