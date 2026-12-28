import SwiftUI
import CoreGraphics

// The map's colours: the phone app's ownship blue with a white halo, the route's green, the
// toolbar's selected blue (the Pixel Watch app's NavAidWearApp.kt).
extension WatchColors {
    public static let ownshipBlue = Color(red: 0x0B / 255, green: 0x62 / 255, blue: 0xD6 / 255)
    public static let selectedBlue = Color(red: 0x1D / 255, green: 0x6F / 255, blue: 0xE0 / 255)
    static let plate = Color.black.opacity(0.8)
}

// The second page, the map: the chart the phone shows under the route. Centred on the phone's
// position (track-up, or north-up when asked), else browsing north-up from the last known position
// or the route. A drag moves it (the centre button brings it back), the crown zooms (in the app).
// Labels sit on dark plates so they read over the chart; the bottom one goes back to the card.
// A port of the Pixel Watch app's MapPage.kt. rangeNm: the crown's or the range button's zoom (the
// ring's distance); nil = automatic, the next waypoint on the ring. controlsShown: the buttons,
// which fade a few seconds after the last touch (MapProjection.controlsShown).
public struct MapView: View {
    let view: WatchView
    let route: RouteState?
    let lastKnown: NavState?
    let own: OwnFix?
    let tiles: TileSource?
    let tilesVersion: Int
    let rangeNm: Double?
    let pan: LatLng?
    let northUp: Bool
    let layer: String
    let controlsShown: Bool
    let l: L10n
    let tileScale: Double
    // The screen's safe area, from the app (whose pages ignore it); nil = read it here.
    let safeInsets: EdgeInsets?
    var onTouch: () -> Void = {}
    var onPan: (LatLng) -> Void = { _ in }
    var onRecenter: () -> Void = {}
    var onCard: () -> Void = {}
    // The next page (the card): a sideways drag here moves the map, not the pages.
    var onNext: (() -> Void)?
    var onLayers: (() -> Void)?
    var onRange: (() -> Void)?
    var onZoomIn: (() -> Void)?
    var onToggleOrientation: (() -> Void)?
    let magnetic: Bool
    var onToggleMagnetic: (() -> Void)?

    @State private var lastDrag: CGSize = .zero
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
    // The direction the pages (the app's TabView) go: the watch's own language. Read here, outside
    // the map's own layout, which follows NavAid's language from the phone and can differ.
    @Environment(\.layoutDirection) private var pageDirection

    // The next-page arrow, in left-to-right terms: which way it points and on which edge it sits.
    static func pageArrow(_ pages: LayoutDirection) -> (symbol: String, trailing: Bool) {
        pages == .rightToLeft ? ("chevron.left", false) : ("chevron.right", true)
    }

    // tileScale: screen points one tile pixel takes. 0.8 pt (1.6 px on a 2x screen) keeps the chart's
    // print readable, as the Pixel Watch app's density / 1.25.
    public init(view: WatchView, route: RouteState?, lastKnown: NavState? = nil, own: OwnFix? = nil, tiles: TileSource? = nil,
                tilesVersion: Int = 0, rangeNm: Double? = nil, pan: LatLng? = nil, northUp: Bool = false,
                layer: String? = nil, controlsShown: Bool = true, l10n: L10n = .device, tileScale: Double = 0.8, safeInsets: EdgeInsets? = nil,
                onTouch: @escaping () -> Void = {}, onPan: @escaping (LatLng) -> Void = { _ in },
                onRecenter: @escaping () -> Void = {}, onCard: @escaping () -> Void = {},
                onLayers: (() -> Void)? = nil, onRange: (() -> Void)? = nil, onZoomIn: (() -> Void)? = nil,
                onToggleOrientation: (() -> Void)? = nil,
                magnetic: Bool = true, onToggleMagnetic: (() -> Void)? = nil, onNext: (() -> Void)? = nil) {
        self.view = view; self.route = route; self.lastKnown = lastKnown; self.own = own; self.tiles = tiles
        self.tilesVersion = tilesVersion; self.rangeNm = rangeNm; self.pan = pan; self.northUp = northUp
        self.layer = layer ?? route?.layer ?? ChartLayer.defaultLayer
        self.controlsShown = controlsShown; self.l = l10n; self.tileScale = tileScale; self.safeInsets = safeInsets
        self.onTouch = onTouch; self.onPan = onPan; self.onRecenter = onRecenter; self.onCard = onCard
        self.onLayers = onLayers; self.onRange = onRange; self.onZoomIn = onZoomIn; self.onToggleOrientation = onToggleOrientation
        self.magnetic = magnetic; self.onToggleMagnetic = onToggleMagnetic; self.onNext = onNext
    }

    private var live: NavState? {
        if case let .live(nav, age, _) = view, age == nil { return nav }
        return nil
    }
    private var now: Int64 {
        if case let .live(_, _, n) = view { return n }
        return Int64(Date().timeIntervalSince1970 * 1000)
    }

    public var body: some View {
        // The chart fills the whole screen, under the clock and the page dots; the labels and
        // buttons stay inside the safe area, clear of them.
        GeometryReader { geo in
            let inset = safeInsets ?? geo.safeAreaInsets
            let radius = min(geo.size.width, geo.size.height) / 2
            if let subject = mapSubject(live: live, own: own, lastKnown: lastKnown ?? liveOrLate, route: route, pan: pan) {
                face(subject, size: geo.size, radius: radius, inset: inset)
            } else {
                CardView(view: view, l10n: l).padding(inset)
            }
        }
        .ignoresSafeArea()
        .background(Color.black)
        .environment(\.layoutDirection, l.he ? .rightToLeft : .leftToRight)
    }

    // A late picture is still where the aircraft was: browse from it rather than from nothing.
    private var liveOrLate: NavState? {
        if case let .live(nav, _, _) = view { return nav }
        return nil
    }

    private var range: Double { MapProjection.rangeFor(rangeNm, layer: layer) ?? MapProjection.autoRangeNm(live?.next?.distNm) }
    private var shown: Bool { controlsShown || voiceOver }

    @ViewBuilder
    private func face(_ s: MapSubject, size: CGSize, radius: Double, inset: EdgeInsets = EdgeInsets()) -> some View {
        let pxPerNm = MapProjection.pxPerNmForRange(range, radiusPx: radius)
        let proj = MapProjection(centerLat: s.lat, centerLng: s.lng, trackTrue: s.trackTrue, pxPerNm: pxPerNm,
                                 cx: size.width / 2, cy: size.height / 2, northUp: northUp)
        let inView = MapView.tilesInView(lat: s.lat, lng: s.lng, radiusPx: radius, coverPx: hypot(size.width, size.height) / 2, tileScale: tileScale, rangeNm: range, layer: layer)
        ZStack {
            Canvas { ctx, sz in
                _ = tilesVersion            // redrawn as tiles arrive
                drawMap(&ctx, size: sz, subject: s, proj: proj, inView: inView, radius: radius)
            }
            .accessibilityLabel(l.mapDesc)
            .contentShape(Rectangle())
            // A double tap zooms in one step (the crown and the range button do the rest); first,
            // so a single tap still shows the buttons.
            .onTapGesture(count: 2) { onTouch(); onZoomIn?() }
            .onTapGesture { onTouch() }
            // The buttons show as the finger lands: the single tap above waits to see whether a second
            // one follows, which kept the way to the card hidden a moment longer.
            .simultaneousGesture(DragGesture(minimumDistance: 0)
                .onChanged { v in if v.translation == .zero { onTouch() } })
            // Ahead of the page swipe: on the map a sideways drag moves the map (as on the Pixel
            // Watch); the bottom label goes back to the card.
            .highPriorityGesture(DragGesture(minimumDistance: 4)
                .onChanged { v in
                    let dx = v.translation.width - lastDrag.width, dy = v.translation.height - lastDrag.height
                    lastDrag = v.translation
                    onTouch()
                    onPan(proj.panned(dx: dx, dy: dy))
                }
                .onEnded { _ in lastDrag = .zero })
            topStrip(size: size, height: Self.stripPt(inset))
            ZStack { overlays(s) }.padding(Self.labelInsets(inset))
        }
        .task(id: inView) { tiles?.want(inView.union(TileMath.fallbacks(inView))) }
    }

    // The clock's strip along the top (at least as high as the smallest watch's).
    static func stripPt(_ inset: EdgeInsets) -> CGFloat { max(inset.top, 31) }
    // Where the bottom label and the buttons may go: below the clock's strip, and down to just above
    // the page dots -- the system's own bottom inset leaves a wide empty band over them.
    static func labelInsets(_ inset: EdgeInsets) -> EdgeInsets {
        EdgeInsets(top: stripPt(inset), leading: inset.leading, bottom: min(inset.bottom, dotsPt), trailing: inset.trailing)
    }
    static let dotsPt: CGFloat = 20
    // The clock and its margin, at the strip's far end; and the rounded corner at the near one.
    static let clockPt: CGFloat = 72
    static let stripEdgePt: CGFloat = 14

    // The track and the time on this leg, up beside the clock, so the chart below stays clear
    // (asked: "move text outside of center of screen"). At the end across from the clock, which
    // follows the watch's own language, as the pages do. On one line, or on two where a small watch
    // has no room. A tap switches magnetic / true, where both are known.
    @ViewBuilder
    private func topStrip(size: CGSize, height: CGFloat) -> some View {
        if let track = trackText {
            let canSwitch = trackCanSwitch && onToggleMagnetic != nil
            let words = [track, legText].compactMap { $0 }.joined(separator: "  ")
            VStack(spacing: 0) {
                HStack(spacing: 0) {
                    ViewThatFits(in: .horizontal) {
                        plate { Text(words).font(.system(size: 12)).lineLimit(1).fixedSize() }
                        plate {
                            VStack(spacing: 0) {
                                Text(track).lineLimit(1)
                                if let legText { Text(legText).lineLimit(1) }
                            }
                            .font(.system(size: 10.5)).minimumScaleFactor(0.8)
                        }
                    }
                    .frame(maxWidth: max(0, size.width - Self.stripEdgePt - Self.clockPt), alignment: .leading)
                    Spacer(minLength: 0)
                }
                .padding(.leading, Self.stripEdgePt)
                // Level with the clock, which sits a little below the strip's middle.
                .padding(.top, height * 0.16)
                .frame(height: height)
                .contentShape(Rectangle())
                .onTapGesture { onTouch(); if canSwitch { onToggleMagnetic?() } }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(words)
                .accessibilityHint(canSwitch ? (magnetic ? l.trackToTrue : l.trackToMagnetic) : "")
                .accessibilityAddTraits(canSwitch ? .isButton : [])
                Spacer(minLength: 0)
            }
            .environment(\.layoutDirection, pageDirection)
        }
    }

    private func plate<C: View>(@ViewBuilder _ content: () -> C) -> some View {
        content().foregroundColor(.white).padding(.horizontal, 6).padding(.vertical, 1)
            .background(WatchColors.plate, in: RoundedRectangle(cornerRadius: 8))
    }

    @ViewBuilder
    private func overlays(_ s: MapSubject) -> some View {
        VStack(spacing: 0) {
            Spacer()
            plateText(bottomText.0, size: 13, color: bottomText.1 ? WatchColors.warn : .white, weight: .semibold)
                .onTapGesture(perform: onCard)
                .accessibilityAddTraits(.isButton)
            if tiles != nil, let credit = ChartLayer.credit(layer) {
                Text(credit).font(.system(size: 8)).foregroundColor(.white.opacity(0.8)).padding(.top, 1)
            }
        }
        .padding(.bottom, 4)
        // The bottom corners, against the screen's edges and just above the label: the next page on
        // the side the pages come from, the range on the other, and over it the way back to
        // following. The middle of the chart stays clear (asked: "push them to the outer of the
        // screen"). Laid out left to right so nothing mirrors the page arrow again.
        let arrow = Self.pageArrow(pageDirection)
        VStack {
            Spacer()
            HStack(alignment: .bottom, spacing: 0) {
                if arrow.trailing { rangeCorner(leading: true); Spacer(minLength: 0) }
                // On to the next page (the card), pointing the way the pages go (pageArrow): they
                // follow the watch's language, not NavAid's. It fades with the other buttons, as on
                // the Pixel Watch; a tap on the map brings them back, and the next-waypoint pill
                // opens the card.
                if let onNext, shown {
                    circleButton(l.nextPage, action: { onTouch(); onNext() }) {
                        Image(systemName: arrow.symbol).font(.system(size: 14, weight: .bold)).foregroundColor(.white)
                    }
                }
                if !arrow.trailing { Spacer(minLength: 0); rangeCorner(leading: false) }
            }
            .padding(.bottom, Self.labelRowPt)
        }
        .environment(\.layoutDirection, .leftToRight)
        .animation(.easeInOut(duration: 0.25), value: shown)
        VStack {
            HStack {
                // North-up / track-up, opposite the layers button. North-up shows an "N" on the selected blue.
                if let onToggleOrientation, shown {
                    circleButton(northUp ? l.trackUp : l.northUp, fill: northUp ? WatchColors.selectedBlue : WatchColors.plate,
                                 action: { onTouch(); onToggleOrientation() }) {
                        if northUp {
                            Text("N").font(.system(size: 15, weight: .bold)).foregroundColor(.white)
                        } else {
                            ArrowShape().fill(Color.white).frame(width: 13, height: 15)
                        }
                    }
                }
                Spacer()
                if let onLayers, shown {
                    circleButton(l.layers, action: { onTouch(); onLayers() }) { LayersIcon().frame(width: 18, height: 18) }
                }
            }
            Spacer()
        }
        .animation(.easeInOut(duration: 0.25), value: shown)
    }

    // The label at the bottom (and the chart's credit under it): the corner buttons sit above it.
    static let labelRowPt: CGFloat = 24

    // The range, and over it the way back to following.
    private func rangeCorner(leading: Bool) -> some View {
        VStack(alignment: leading ? .leading : .trailing, spacing: 0) {
            // Moved by hand: back to following. Never faded -- it is the only way back.
            if pan != nil {
                circleButton(l.recenter, action: onRecenter) {
                    ZStack {
                        Circle().stroke(Color.white, lineWidth: 2).frame(width: 14, height: 14)
                        Circle().fill(Color.white).frame(width: 5, height: 5)
                    }
                }
            }
            if let onRange, shown {
                Button(action: { onTouch(); onRange() }) {
                    // Always one line ("5.0 NM" / "1.5 NM" wrapped on the Pixel Watch while zooming).
                    Text(rangeText).font(.system(size: 12, weight: .semibold)).foregroundColor(.white)
                        .lineLimit(1).fixedSize()
                        .padding(.horizontal, 7).padding(.vertical, 5)
                        .background(WatchColors.plate, in: RoundedRectangle(cornerRadius: 12))
                        .frame(minWidth: 44, minHeight: 44)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(l.rangeDesc(rangeText))
            } else if rangeNm != nil {
                plateText(rangeText, size: 11).frame(minWidth: 44, minHeight: 44)
            }
        }
        .padding(.horizontal, 4)
    }

    private var rangeText: String {
        MapProjection.rangeFor(rangeNm, layer: layer).map { Fmt.name(Fmt.distNm($0) + " " + l.nm) } ?? l.rangeAuto
    }

    // Top: the track (and the time on this leg), magnetic or true and labelled; the watch's own
    // GPS gives a true track, made magnetic with the phone's last variation; browsing, nothing.
    private var trackLabel: (text: String, canSwitch: Bool)? {
        let v = live?.magVar ?? lastKnown?.magVar
        if let n = live { return Fmt.track(n.trkTrue, mag: n.trkMag, magVar: v, magnetic: magnetic) }
        if let o = own { return Fmt.track(o.trkTrue, mag: nil, magVar: v, magnetic: magnetic) }
        return nil
    }
    private var trackCanSwitch: Bool { trackLabel?.canSwitch == true }
    private var trackText: String? {
        if live != nil { return Fmt.name(trackLabel?.text ?? (Fmt.heading(nil) + "°")) }
        return own.map { _ in Fmt.name(trackLabel?.text ?? (Fmt.heading(nil) + "°T")) }
    }
    private var legText: String? {
        live?.legStartAt.map { l.leg + " " + Fmt.ete(Int(max(0, (now - $0) / 1000))) }
    }

    // Bottom: the next waypoint (or off route / no route / no position); tap for the card.
    private var bottomText: (String, Bool) {
        if let n = live {
            if n.offRoute { return (l.offRoute, true) }
            if let next = n.next { return (Fmt.name(next.name) + "  " + Fmt.distNm(next.distNm) + " " + l.nm, false) }
            return (l.noRoute, false)
        }
        // The watch's own GPS: its ground speed and altitude.
        if let o = own {
            return (Fmt.name(l.gs + " " + (o.gs.map(String.init) ?? "--") + " " + l.kt + "  " + (o.alt.map(String.init) ?? "--") + " " + l.ft), false)
        }
        return (l.noFix, true)
    }

    private func plateText(_ s: String, size: CGFloat, color: Color = .white, weight: Font.Weight = .regular) -> some View {
        Text(s).font(.system(size: size, weight: weight)).foregroundColor(color).lineLimit(1).minimumScaleFactor(0.75)
            .padding(.horizontal, 6).padding(.vertical, 1)
            .background(WatchColors.plate, in: RoundedRectangle(cornerRadius: 8))
    }

    private func circleButton<C: View>(_ label: String, fill: Color = WatchColors.plate, action: @escaping () -> Void,
                                       @ViewBuilder content: () -> C) -> some View {
        Button(action: action) {
            ZStack { Circle().fill(fill).frame(width: 32, height: 32); content() }
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }

    // radiusPx sets the scale; coverPx is how far from the centre the face reaches (its
    // half-diagonal, so a turned map still fills the corners).
    public static func tilesInView(lat: Double, lng: Double, radiusPx: Double, coverPx: Double? = nil, tileScale: Double,
                                   rangeNm: Double, layer: String) -> Set<TileKey> {
        let pxPerNm = MapProjection.pxPerNmForRange(rangeNm, radiusPx: radiusPx)
        let z = TileMath.zoomFor(pxPerNm: pxPerNm, lat: lat, tileScale: tileScale, layer: layer)
        // The face's reach in world pixels at this zoom (any rotation fits inside it).
        let r = (coverPx ?? radiusPx) / pxPerNm / TileMath.nmPerWorldPx(lat: lat, z: z)
        return TileMath.tilesAround(lat: lat, lng: lng, z: z, radiusWorldPx: r, layer: layer)
    }

    private func drawMap(_ ctx: inout GraphicsContext, size: CGSize, subject s: MapSubject, proj: MapProjection,
                         inView: Set<TileKey>, radius: Double) {
        let cx = size.width / 2, cy = size.height / 2
        // The look the phone sent (the gist's watch* tunables); its defaults with no route yet.
        // Its sizes are screen pixels: every Apple Watch draws two to a point.
        let st = route?.style ?? RouteStyle()
        func pt(_ px: Double) -> Double { px / 2 }
        if let tiles {
            // Each tile placed by three of its corners onto the (possibly turned) face. A tile not
            // here yet is drawn from the piece of a coarser one that covers its ground.
            for k in inView {
                var img = tiles.image(k)
                if img == nil {
                    for up in 1...TileMath.fallbackLevels where k.z - up >= TileMath.minZoom {
                        guard let p = tiles.image(TileMath.ancestor(k, up: up)) else { continue }
                        let piece = TileMath.pieceOf(k, up: up, parentPx: p.width)
                        img = p.cropping(to: CGRect(x: piece.left, y: piece.top, width: piece.size, height: piece.size))
                        break
                    }
                }
                guard let im = img else { continue }
                let a = TileMath.cornerLatLng(z: k.z, x: k.x, y: k.y)
                let b = TileMath.cornerLatLng(z: k.z, x: k.x + 1, y: k.y)
                let d = TileMath.cornerLatLng(z: k.z, x: k.x, y: k.y + 1)
                let pa = proj.toScreen(lat: a.lat, lng: a.lng)
                let pb = proj.toScreen(lat: b.lat, lng: b.lng)
                let pd = proj.toScreen(lat: d.lat, lng: d.lng)
                let w = Double(im.width)
                var c = ctx
                c.concatenate(CGAffineTransform(a: (pb.x - pa.x) / w, b: (pb.y - pa.y) / w,
                                                c: (pd.x - pa.x) / w, d: (pd.y - pa.y) / w, tx: pa.x, ty: pa.y))
                c.draw(Image(decorative: im, scale: 1), in: CGRect(x: 0, y: 0, width: w, height: w))
            }
            // Dimmed a little: the route and the aircraft must stand out from a busy chart.
            ctx.fill(Path(CGRect(origin: .zero, size: size)), with: .color(.black.opacity(st.chartDim)))
        }

        // Range ring at the zoom's fit distance: a sense of scale without numbers.
        let ring = Path(ellipseIn: CGRect(x: cx - radius * 0.7, y: cy - radius * 0.7, width: radius * 1.4, height: radius * 1.4))
        ctx.stroke(ring, with: .color(tiles != nil ? .black.opacity(0.4) : .white.opacity(0.2)), lineWidth: 1)

        let pts = (route?.points ?? []).map { proj.toScreen(lat: $0.lat, lng: $0.lng) }
        if pts.count >= 2 {
            var line = Path()
            line.move(to: CGPoint(x: pts[0].x, y: pts[0].y))
            for p in pts.dropFirst() { line.addLine(to: CGPoint(x: p.x, y: p.y)) }
            ctx.stroke(line, with: .color(WatchColors.rgb(st.routeColor)), style: StrokeStyle(lineWidth: pt(st.routeWidthPx), lineCap: .round, lineJoin: .round))
        }
        let nextIdx = live?.next?.idx ?? -1
        // Every waypoint: a dot inside a dark ring, wider than the line, so it shows on the line it
        // sits on. The next one: its own colour, with a ring round it.
        func dot(_ p: (x: Double, y: Double), _ r: Double) -> Path {
            Path(ellipseIn: CGRect(x: p.x - r, y: p.y - r, width: r * 2, height: r * 2))
        }
        for (i, p) in pts.enumerated() {
            if i == nextIdx {
                let r = pt(st.nextWaypointRadiusPx)
                ctx.fill(dot((p.x, p.y), r), with: .color(WatchColors.rgb(st.nextWaypointColor)))
                ctx.stroke(dot((p.x, p.y), r + 2), with: .color(WatchColors.rgb(st.nextRingColor)), lineWidth: 1.5)
            } else {
                let r = pt(st.waypointRadiusPx)
                if st.waypointOutlinePx > 0 {
                    ctx.fill(dot((p.x, p.y), r + pt(st.waypointOutlinePx)), with: .color(WatchColors.rgb(st.waypointOutlineColor)))
                }
                ctx.fill(dot((p.x, p.y), r), with: .color(WatchColors.rgb(st.waypointColor)))
            }
        }

        // The aircraft: up when the map turns with its track, along its track when north-up. At
        // the centre unless the map was dragged; none while browsing.
        guard s.ownship, let oLat = s.ownLat, let oLng = s.ownLng else { return }
        let o = proj.toScreen(lat: oLat, lng: oLng)
        let sz = radius * 0.11
        var own = Path()
        own.move(to: CGPoint(x: 0, y: -sz))
        own.addLine(to: CGPoint(x: sz * 0.75, y: sz * 0.8))
        own.addLine(to: CGPoint(x: 0, y: sz * 0.4))
        own.addLine(to: CGPoint(x: -sz * 0.75, y: sz * 0.8))
        own.closeSubpath()
        var c = ctx
        c.translateBy(x: o.x, y: o.y)
        c.rotate(by: .degrees(MapProjection.ownshipRotation(trackTrue: s.trackTrue, northUp: northUp)))
        c.stroke(own, with: .color(.white), style: StrokeStyle(lineWidth: 2.5, lineJoin: .round))
        c.fill(own, with: .color(WatchColors.rgb(st.ownshipColor)))
    }
}

// Two stacked sheets: the usual "layers" sign.
struct LayersIcon: View {
    var body: some View {
        Canvas { ctx, s in
            func sheet(_ dy: Double, _ fill: Color) {
                var p = Path()
                p.move(to: CGPoint(x: s.width * 0.5, y: s.height * 0.12 + dy))
                p.addLine(to: CGPoint(x: s.width * 0.95, y: s.height * 0.35 + dy))
                p.addLine(to: CGPoint(x: s.width * 0.5, y: s.height * 0.58 + dy))
                p.addLine(to: CGPoint(x: s.width * 0.05, y: s.height * 0.35 + dy))
                p.closeSubpath()
                ctx.fill(p, with: .color(fill))
                ctx.stroke(p, with: .color(.white), lineWidth: 1.5)
            }
            sheet(s.height * 0.28, Color(white: 0.17))
            sheet(0, Color(white: 0.33))
        }
    }
}

// The watch's chart: as on the phone, or one of the app's own charts. choice: a phone layer name,
// nil = as on the phone. The selected row is the app's selected blue.
public struct LayerPicker: View {
    let choice: String?
    let l: L10n
    let onPick: (String?) -> Void
    // false: the rows without their scroll view -- an ImageRenderer snapshot draws a ScrollView blank.
    let scrolls: Bool

    public init(choice: String?, l10n: L10n = .device, scrolls: Bool = true, onPick: @escaping (String?) -> Void) {
        self.choice = choice; self.l = l10n; self.scrolls = scrolls; self.onPick = onPick
    }

    public var body: some View {
        Group {
            if scrolls { ScrollView { rows } } else { rows.frame(minHeight: 0, maxHeight: .infinity, alignment: .top).clipped() }
        }
        .background(Color.black)
        .environment(\.layoutDirection, l.he ? .rightToLeft : .leftToRight)
    }

    private var rows: some View {
        VStack(spacing: 4) {
            Text(l.layers).font(.system(size: 13)).foregroundColor(WatchColors.dim)
            row(nil, l.layerFollow)
            ForEach(ChartLayer.choices, id: \.self) { row($0, l.layerLabel($0)) }
        }
        .padding(.horizontal, 8)
    }

    private func row(_ value: String?, _ label: String) -> some View {
        let on = value == choice
        return Button(action: { onPick(value) }) {
            Text(label).font(.system(size: label.count > 11 ? 13 : 15, weight: on ? .semibold : .regular))
                .foregroundColor(.white).lineLimit(1)
                .frame(maxWidth: .infinity, minHeight: 44)
                .background(on ? WatchColors.selectedBlue : Color(white: 0.13), in: Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}
