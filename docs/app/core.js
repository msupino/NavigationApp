'use strict';

/* ------------------------------------------------------------------ *
 * NavAid — HTML5 CVFR flight-route planner.
 * Leaflet base map (Flight Maps tiles) + a canvas route overlay.
 * ------------------------------------------------------------------ */

// `version` is intentionally stable at 1.0; `-<short-sha>` is auto-appended
// at deploy time by .github/workflows/deploy.yml so the displayed toolbar
// string identifies the exact deployed commit. On localhost the literal stays
// unchanged, which is fine.
window.NavAid = { exporting: false, version: '1.0' };  // cross-file export flag (read by ui.js/io.js)

function shortcutTypingTarget(t) {
  return !!(t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable));
}

function shortcutKey(e, code, key) {
  const k = String(e && e.key || '');
  return e && (e.code === code || k === key || k === String(key || '').toUpperCase());
}

function shortcutPlain(e, code, key) {
  return shortcutKey(e, code, key) && !e.ctrlKey && !e.metaKey && !e.altKey;
}

// Hidden developer tuning registry. Open with `?tune=1` to preview visual
// constants without editing source. Values are page-local and reset on reload.
NavAid.tuning = {};
NavAid.tuningDefaults = {
  magneticVariationDeg: { value: -5, min: -30, max: 30, step: 0.5, label: 'Magnetic variation, manual (° — negative = E)' },
  magVarAuto: { value: true, type: 'bool', label: 'Magnetic variation from the World Magnetic Model at the aircraft / route / map (off: the manual value)' },
  msaBufferFt: { value: 1000, min: 0, max: 5000, step: 100, label: 'MSA clearance above terrain (ft)' },
  // A GNSS fix is a geometric height; a planned altitude is a pressure height. Correcting
  // the first into the second is what stops an aircraft flying exactly on plan from being
  // told its altitude is off. Off = compare the raw fix, as before.
  altimetryCorrection: { value: true, type: 'bool', label: 'Correct GPS altitude to indicated' },
  // Height of the geoid (mean sea level) above the WGS84 ellipsoid, which is the datum
  // Android reports altitude against. ~18 m across the Israel FIR; one number is enough
  // for an area this size, and it is here rather than hardcoded for the day it is not.
  geoidUndulationFt: { value: 59, min: 0, max: 200, step: 1, label: 'Geoid height above ellipsoid (ft)' },
  // How long a pan or zoom by hand keeps the map, before following the own-ship resumes.
  followResumeMs: { value: 5000, min: 0, max: 60000, step: 500, label: 'Resume following after (ms)' },
  // Turning follow back on is a request to fly the map, and the zoom the pilot was reading
  // the chart at is usually not the zoom to fly at -- zoomed out to see the whole route, or
  // in on the circuit at a field. Re-engaging clamps into this band; a zoom already inside was
  // a deliberate choice and is left alone.
  followZoomFloor: { value: 10, min: 6, max: 18, step: 0.5, label: 'Follow aircraft: closest zoom to keep' },
  followZoomCeiling: { value: 14, min: 6, max: 18, step: 0.5, label: 'Follow aircraft: widest zoom to keep' },
  // Inside a control zone the questions are close-in ones, so the band is tighter and deeper.
  followZoomCtrFloor: { value: 12, min: 6, max: 18, step: 0.5, label: 'Follow aircraft in a CTR: closest zoom to keep' },
  followZoomCtrCeiling: { value: 15, min: 6, max: 18, step: 0.5, label: 'Follow aircraft in a CTR: widest zoom to keep' },
  // The shortest time the loading screen stays up. On a warm cache the map paints in a few
  // hundred ms and the mark flashed by half-drawn; holding it makes opening the app look
  // deliberate rather than glitchy. It never adds to a slow start -- it is a floor, not a wait.
  bootLogoMinMs: { value: 2000, min: 0, max: 10000, step: 100, label: 'Loading screen shown for at least (ms)' },
  // The live speed / altitude / heading line. It sat at 11 px -- footer-decoration size --
  // while being the one thing read at arm's length in a bumpy cockpit, in sunlight, on a
  // kneeboard. Bigger by default, and tunable from there.
  gpsReadoutFontPx: { value: 16, min: 9, max: 32, step: 1, label: 'GPS readout text (px)' },
  // Asked (an iPhone wrapped the Hebrew totals onto two lines at the default size).
  // How far the map's button columns stand in from the screen edges (Leaflet's own 10 px). Asked
  // with a phone screenshot: the right-hand icons to the edge, the middle of the chart clear.
  mapCtrlLeftEdgePx: { value: 10, min: 0, max: 40, step: 1, label: 'Map buttons: left column, gap to the screen edge (px)' },
  mapCtrlRightEdgePx: { value: 10, min: 0, max: 40, step: 1, label: 'Map buttons: right column, gap to the screen edge (px)' },
  routeSummaryFontPx: { value: 13, min: 9, max: 22, step: 1, label: 'Route totals beside the Legend button, text (px)' },
  gpsReadoutRefitPx: { value: 16, min: 0, max: 80, step: 1, label: 'GPS readout re-fit slack (px)' },
  // The touch crosshair that marks what the coordinate readout is reading.
  // Use the phone's compass for the own-ship heading where the GPS gives no course
  // (stationary, taxiing). Never above taxi speed: in flight the GPS course is the truth,
  // and a phone in a metal cockpit is not. See gpsCompassTrue.
  // How long an in-flight notification stays in the shade before the app withdraws it.
  // Android keeps notifications until they are swiped, so without this a sortie ends with
  // a stack of stale calls. Short on purpose: the alert has already made its noise and, in
  // the APK, spoken it -- the shade entry is a glance-at-it-now copy, not a log. 0 = keep
  // them, the old behaviour.
  // --- in-flight alerting -------------------------------------------------------------
  // These decide how talkative the app is in the air, and only a flight can settle them:
  // an aircraft's speed sets how much warning is useful, and GNSS-vs-pressure error sets
  // how tight an altitude tolerance can be before it cries wolf.
  altToleranceFt: { value: 100, min: 20, max: 1000, step: 10, label: 'Altitude alert tolerance (ft)' },
  altMaxAlertsPerLeg: { value: 2, min: 0, max: 10, step: 1, label: 'Altitude alerts per leg (0 = off)' },
  // How long before the destination the ATIS reminder fires. Time, not distance: the point is
  // to have enough of it to tune, listen through a full cycle and copy the numbers before the
  // arrival gets busy, and that is a duration regardless of groundspeed.
  atisLeadSec: { value: 600, min: 60, max: 1800, step: 30, label: 'ATIS reminder lead (s)' },
  // The destination's last landing (its published hours): the flight plan marks an arrival this
  // close to it, and the in-flight alert says it this early.
  lastLandingMarginMin: { value: 15, min: 0, max: 60, step: 5, label: 'Last landing: warn when the planned arrival is this close to it, or after (min)' },
  // The last landing is said only for an arrival this close to sunset or later: at midday it
  // is not relevant.
  lastLandingSunsetWindowMin: { value: 60, min: 0, max: 240, step: 15, label: 'Last landing: show it for arrivals from this long before sunset (min)' },
  atisMarkerColor: { value: '#1f6fd0', type: 'color', label: 'ATIS reminder marker colour' },
  atisMarkerFillAlpha: { value: 0.25, min: 0, max: 1, step: 0.05, label: 'ATIS marker fill opacity' },
  atisMarkerWidthPx: { value: 2, min: 0.5, max: 6, step: 0.5, label: 'ATIS marker line width (px)' },
  atisMarkerRadiusPx: { value: 10, min: 3, max: 30, step: 1, label: 'ATIS reminder marker radius (px)' },
  atisMarkerFontPx: { value: 13, min: 8, max: 28, step: 1, label: 'ATIS reminder marker label (px)' },
  // The magnetic heading printed past the end of the own-ship predictor line. The same number
  // is already in the footer readout, right next to the speed and altitude it belongs with,
  // and out on the line it sat over the chart at the busiest moment. Off by default; the
  // distance and time ticks on the line are unaffected.
  liveHeadingEndLabel: { value: false, type: 'bool', label: 'Heading number at the end of the predictor line' },
  // Garmin-style map trend: infer a turn from successive tracks, never from one fix. The
  // rate/arc caps mirror the useful limits documented for Garmin turn/track vectors; the
  // remaining knobs reject low-speed jitter and age the estimate out promptly.
  livePredictorTurnMinDegSec: { value: 1, min: 0, max: 3, step: 0.05, label: 'Curve predictor above turn rate (°/s)' },
  livePredictorTurnMaxDegSec: { value: 4, min: 0.5, max: 12, step: 0.25, label: 'Curve predictor maximum valid turn rate (°/s)' },
  livePredictorTurnLineDeg: { value: 90, min: 15, max: 180, step: 5, label: 'Heading line in a turn: how far the whole line bends (°; 90 = a quarter circle)' },
  livePredictorTurnMinKt: { value: 10, min: 0, max: 100, step: 1, label: 'Curve predictor above groundspeed (kt)' },
  livePredictorTurnHoldSec: { value: 6, min: 1, max: 30, step: 1, label: 'Keep measured turn rate for (s)' },
  livePredictorTurnSmoothing: { value: 0.7, min: 0, max: 1, step: 0.05, label: 'Curve predictor smoothing (0-1)' },
  livePredictorGyro: { value: true, type: 'bool', label: "Use the phone's gyro to bend the predictor the moment a turn starts or stops" },
  livePredictorTurnGentleDegSec: { value: 0.25, min: 0, max: 3, step: 0.05, label: 'Curve predictor for a clear gentle turn down to (°/s)' },
  livePredictorTurnSignificance: { value: 3, min: 1, max: 10, step: 0.5, label: 'Gentle turn must stand out from GPS scatter by (standard errors)' },
  legEtaLeadSec: { value: 120, min: 15, max: 600, step: 15, label: 'Next-leg call, this far ahead (s)' },
  legClockMapGround: { value: true, type: 'bool', label: 'Next-leg call opens with "clock to map to ground" (find the waypoint)' },
  topChecklist: { value: true, type: 'bool', label: 'TOP call reads the leg-entry checks (FREDA / כז״גמ״ד) with the new leg\'s figures' },
  legCaptureNm: { value: 0.3, min: 0.05, max: 3, step: 0.05, label: 'TOP capture radius (NM)' },
  driftTrackErrorDeg: { value: 10, min: 2, max: 45, step: 1, label: 'Off-course alert at (°)' },
  driftCheckSec: { value: 120, min: 15, max: 900, step: 15, label: 'Off-course check every (s)' },
  coneUnknownSec: { value: 15, min: 3, max: 120, step: 1, label: 'Off-route call after (s outside)' },
  // --- fix quality --------------------------------------------------------------------
  // How fussy the app is about the fixes it accepts. A metal cabin or a canopy can make
  // the difference between a usable track and none at all.
  gpsMaxAccuracyM: { value: 100, min: 10, max: 500, step: 5, label: 'Reject fixes worse than (m)' },
  gpsMinMoveM: { value: 10, min: 0, max: 100, step: 1, label: 'Ignore movement under (m)' },
  // Between ~1 Hz fixes the aircraft (and the followed map) glides along its track at the
  // measured ground speed, redrawn often enough for a ~2 px step -- see gpsShownOwn (gps.js).
  gpsGlide: { value: true, type: 'bool', label: 'Glide the aircraft between GPS fixes' },
  vorReadoutMaxNm: { value: 200, min: 20, max: 1000, step: 10, label: 'VOR readout: farthest VOR used (NM)' },
  // The measure tool (ruler button): its line, end dots and label.
  measureLineColor: { value: '#d0115e', type: 'color', label: 'Measure: line colour' },
  measureDotFill: { value: '#ffffff', type: 'color', label: 'Measure: end dot fill' },
  measureLabelBg: { value: '#161e28', type: 'color', label: 'Measure: label background' },
  measureLabelText: { value: '#ffffff', type: 'color', label: 'Measure: label text' },
  gpsGlideMinKt: { value: 30, min: 0, max: 200, step: 5, label: 'Glide: from this ground speed (kt)' },
  gpsGlideMaxHz: { value: 10, min: 1, max: 30, step: 1, label: 'Glide: most redraws a second' },
  gpsStaleSec: { value: 20, min: 5, max: 300, step: 5, label: 'Fix goes stale after (s)' },
  // How often the pressure/temperature behind the altimetry correction is refetched. The model
  // itself publishes every 15 minutes, so asking more often buys nothing but requests; the
  // distance is the other trigger, because pressure changes with where you are as well as when.
  qnhMaxAgeMin: { value: 15, min: 1, max: 180, step: 1, label: 'QNH refetch after (min)' },
  qnhMoveNm: { value: 5, min: 1, max: 200, step: 1, label: 'QNH refetch after moving (NM)' },
  compassMaxKt: { value: 3, min: 0, max: 40, step: 1, label: 'Compass stands in below (kt)' },
  alertNotifyTtlSec: { value: 60, min: 0, max: 3600, step: 5, label: 'Alert notification life (s)' },
  alertIconColor: { value: '#4A90D9', type: 'color', label: 'Alert notification icon colour (phone / watch)' },
  compassFallback: { value: true, type: 'bool', label: 'Compass heading when stopped' },
  // How far the heading must move before a heading-up map is rotated. Every rotation
  // redraws the whole chart, and a degree of GPS scatter is not worth that -- nor the
  // shimmer it produces on a phone in the cockpit.
  headingUpMinDeltaDeg: { value: 3, min: 1, max: 30, step: 1, label: 'Heading-up rotation step (°)' },
  crosshairSizePx: { value: 34, min: 10, max: 120, step: 2, label: 'Centre crosshair size (px)' },
  crosshairWidthPx: { value: 1, min: 1, max: 6, step: 1, label: 'Centre crosshair line (px)' },
  crosshairColor: { value: '#231F20', type: 'color', label: 'Centre crosshair colour' },
  crosshairHaloColor: { value: '#ffffff', type: 'color', label: 'Centre crosshair halo' },
  crosshairAlpha: { value: 0.85, min: 0.1, max: 1, step: 0.05, label: 'Centre crosshair opacity' },

  profileClimbFpm: { value: 500, min: 100, max: 3000, step: 50, label: 'Default climb rate (fpm)' },
  profileClimbKt: { value: 75, min: 30, max: 200, step: 1, label: 'Default climb speed (kt)' },
  defaultGph: { value: 8, min: 1, max: 60, step: 0.5, label: 'Default fuel burn (GPH)' },
  defaultTaxiGal: { value: 1.1, min: 0, max: 10, step: 0.1, label: 'Default taxi/run-up fuel (gal)' },
  defaultReserveMin: { value: 30, min: 0, max: 120, step: 5, label: 'Default VFR fuel reserve (min) — day 30, night 45' },
  divertListCount: { value: 6, min: 3, max: 12, step: 1, label: 'Nearest airfields listed by Divert' },

  legAltInferMaxHops: { value: 6, min: 1, max: 20, step: 1, label: 'Alt inference max hops' },
  legAltInferMaxDistRatio: { value: 1.35, min: 1, max: 3, step: 0.05, label: 'Alt inference max distance ratio' },
  legAltInferMaxExtraNm: { value: 0.8, min: 0, max: 10, step: 0.1, label: 'Alt inference max extra NM' },

  commChangeSnapPx: { value: 18, min: 2, max: 60, step: 1, label: 'Comm-change snap distance (px)' },
  originResnapArmPx: { value: 18, min: 2, max: 60, step: 1, label: 'Drag distance before the first waypoint re-snaps (px)' },

  planCardBaseRowPx: { value: 16, min: 6, max: 48, step: 1, label: 'Plan card row height (px)' },
  planCardGripPx: { value: 22, min: 8, max: 60, step: 1, label: 'Plan card resize grip (px)' },
  planCardBgColor: { value: '#ffffff', type: 'color', label: 'Plan card background color' },
  planCardHeaderBgColor: { value: '#e8e6e1', type: 'color', label: 'Plan card header color' },
  planCardTotalBgColor: { value: '#f0eee9', type: 'color', label: 'Plan card total color' },
  planCardStripeBgColor: { value: '#dcd8cf', type: 'color', label: 'Plan card stripe color' },
  planCardGridColor: { value: '#7a7470', type: 'color', label: 'Plan card grid color' },
  planCardTextColor: { value: '#1a1a1a', type: 'color', label: 'Plan card text color' },
  planCardGripColor: { value: '#0b5ed7', type: 'color', label: 'Plan card grip color' },
  planCardGripLineColor: { value: '#ffffff', type: 'color', label: 'Plan card grip line color' },
  planCardGripLineWidthPx: { value: 1.5, min: 0.5, max: 5, step: 0.5, label: 'Plan card grip line width (px)' },

  satellitePreviewZoom: { value: 16, min: 10, max: 19, step: 1, label: 'Satellite zoom in the small preview' },
  satelliteExpandedZoom: { value: 17, min: 10, max: 20, step: 1, label: 'Satellite zoom when the preview is opened out' },
  satelliteMinZoom: { value: 13, min: 8, max: 18, step: 1, label: 'Closest satellite zoom the slider allows' },
  satelliteMaxZoom: { value: 18, min: 12, max: 20, step: 1, label: 'Furthest satellite zoom the slider allows' },

  // Zoom controls the app owns itself. The app ships user-scalable=no, so browser pinch
  // cannot enlarge any of these surfaces and the limits are ours to set.
  inspZoomSmallest: { value: 1, min: 0.5, max: 1, step: 0.05, label: 'Smallest inspector text size (1 = normal)' },
  inspZoomLargest: { value: 2, min: 1.2, max: 4, step: 0.1, label: 'Largest inspector text size' },
  inspZoomStep: { value: 0.1, min: 0.05, max: 0.5, step: 0.05, label: 'Inspector zoom step per button press' },
  plateZoomMax: { value: 6, min: 2, max: 12, step: 0.5, label: 'Largest plate zoom (1 = fit width)' },
  plateZoomStep: { value: 1.5, min: 1.1, max: 3, step: 0.1, label: 'Plate zoom factor per button press' },
  plateZoomDoubleTap: { value: 2.5, min: 1.5, max: 6, step: 0.5, label: 'Plate zoom a double tap jumps to' },
  wxStaleAfterMin: { value: 90, min: 15, max: 360, step: 15, label: 'Age before a METAR is flagged old (min)' },
  vorRangeRingColor: { value: '#1d6fe0', type: 'color', label: 'VOR range ring color' },
  vorRangeRingColor2: { value: '#8e44ad', type: 'color', label: 'VOR 2 range ring color' },
  vorRangeRingAlpha: { value: 0.5, min: 0, max: 1, step: 0.05, label: 'VOR range ring opacity (0-1)' },
  vorRangeRingWidthPx: { value: 1.5, min: 0.5, max: 6, step: 0.5, label: 'VOR range ring width (px)' },
  // A course out of a station (its inspector's Courses), from the station to its range ring.
  vorCourseColor: { value: '#1d6fe0', type: 'color', label: 'VOR course line colour' },
  vorCourseWidthPx: { value: 2, min: 0.5, max: 6, step: 0.5, label: 'VOR course line width (px)' },
  vorCourseFontPx: { value: 12, min: 8, max: 24, step: 1, label: 'VOR course label size (px)' },
  vorCourseSpotRingColor: { value: '#ffffff', type: 'color', label: 'VOR course spot dot ring colour' },
  vorCourseDashPx: { value: 8, min: 1, max: 30, step: 1, label: 'VOR course from here: dash length (px)' },
  vorCourseGapPx: { value: 6, min: 1, max: 30, step: 1, label: 'VOR course from here: gap length (px)' },
  vorCourseUnpublishedNm: { value: 40, min: 5, max: 200, step: 5, label: 'VOR course length for a station with no published range (NM)' },
  vorRangeRingDashPx: { value: 7, min: 0, max: 30, step: 1, label: 'VOR range ring dash length (px)' },
  vorRangeRingGapPx: { value: 6, min: 0, max: 30, step: 1, label: 'VOR range ring dash gap (px)' },
  vorRangeRingLabel: { value: 1, min: 0, max: 1, step: 1, label: 'VOR range ring label (0/1)' },
  vorRangeRingSteps: { value: 96, min: 12, max: 256, step: 4, label: 'VOR range ring smoothness (segments)' },
  vorRangeRingLabelGapPx: { value: 3, min: 0, max: 20, step: 1, label: 'VOR range ring label gap (px)' },
  searchMaxResults: { value: 12, min: 3, max: 40, step: 1, label: 'Search: total results' },
  // Which base layers the picker offers, gist-controlled booleans: true = offered,
  // false = hidden from the picker, the satellite modal and the mosaic. CVFR is not on
  // the list -- it is the fallback layer everything else degrades to, so the app never
  // lets it be configured away. Helicopters ships OFF: its chart and dataset are the thinnest
  // of the set, and it was carried as a gist override long enough to be the settled answer
  // rather than a deployment's opinion. Either value can still be flipped from the gist:
  //   "layerEnabledHelicopters": true
  featureNotamFreqRows: { value: true, type: 'bool',
    label: 'Show frequencies a NOTAM states, as their own inspector row' },
  layerEnabledLowAlt: { value: true, type: 'bool', label: 'Offer the Low Alt layer' },
  layerEnabledHelicopters: { value: false, type: 'bool', label: 'Offer the Helicopters layer' },
  layerEnabledATS: { value: true, type: 'bool', label: 'Offer the ATS routes chart layer' },
  worldRelief: { value: true, type: 'bool', label: 'Shaded relief under the world map (offline, Natural Earth)' },
  worldSeaColor: { value: '#cddbe6', type: 'color', label: 'World (offline) sea colour' },
  worldLandColor: { value: '#f1ede3', type: 'color', label: 'World (offline) land colour' },
  worldBorderColor: { value: '#9a948a', type: 'color', label: 'World (offline) border colour' },
  worldBorderWidthPx: { value: 0.8, min: 0.1, max: 4, step: 0.1, label: 'World (offline) border width (px)' },
  // OpenFlightMaps under the chart: it covers Europe and other regions, not Israel, where the
  // CVFR chart and the offline world map (relief) fill in.
  defaultBaseLayer: { value: 'OpenFlightMaps', type: 'select',
    options: ['none', 'OpenStreetMap', 'OpenFlightMaps', 'Satellite', 'World', 'CVFR', 'Navigation', 'Low Alt', 'Helicopters', 'ATS'],
    label: 'Which map sits under the chart by default' },
  baseLayerOpacity: { value: 0.7, min: 0.1, max: 1, step: 0.05,
    label: 'How strongly the map under the chart shows through (0-1)' },
  layerEnabledNavigation: { value: true, type: 'bool', label: 'Offer the Navigation layer' },
  layerEnabledSatellite: { value: true, type: 'bool', label: 'Offer the Satellite layer' },
  layerEnabledOpenStreetMap: { value: true, type: 'bool', label: 'Offer the OpenStreetMap layer' },
  mapMinZoom: { value: 2, min: 2, max: 10, step: 1, label: 'How far out the map zooms (2 = a continent; 8 = the old Israeli-charts floor)' },
  layerEnabledWorld: { value: true, type: 'bool', label: 'Offer the World (offline) layer: country outlines shipped with the app' },
  layerEnabledOpenFlightMaps: { value: true, type: 'bool', label: 'Offer the OpenFlightMaps layer (Europe; no data over Israel)' },
  searchMaxVor: { value: 3, min: 0, max: 20, step: 1, label: 'Search: max VOR stations' },
  searchMaxBubbles: { value: 12, min: 0, max: 20, step: 1, label: 'Search: max LSA bubbles' },
  searchMaxNotams: { value: 4, min: 0, max: 20, step: 1, label: 'Search: max NOTAM results' },
  searchFlashMs: { value: 3500, min: 0, max: 15000, step: 250,
    label: 'Search: how long the result flashes (ms, 0 = off)' },
  searchFlashRadiusPx: { value: 30, min: 8, max: 80, step: 2,
    label: 'Search: flash ring size (px)' },
  // Red, not amber: amber blinked into the yellow of the chart it sits on (reported).
  searchFlashColor: { value: '#ff2a2a', type: 'color', label: 'Search: flash ring colour' },
  searchFlashWidthPx: { value: 2, min: 1, max: 8, step: 1,
    label: 'Search: flash ring thickness (px)' },
  searchFlashFillAlpha: { value: 0.10, min: 0, max: 0.6, step: 0.02,
    label: 'Search: flash fill opacity (0 = ring only)' },
  searchFlashPulses: { value: 2, min: 0, max: 5, step: 1,
    label: 'Search: flash pulses (0 = steady ring)' },
  searchMaxAirfields: { value: 6, min: 0, max: 20, step: 1, label: 'Search: max airfields' },
  searchMaxNavWp: { value: 12, min: 0, max: 40, step: 1, label: 'Search: max nav waypoints' },
  searchMaxRouteWp: { value: 4, min: 0, max: 20, step: 1, label: 'Search: max route waypoints' },
  searchMaxNotes: { value: 3, min: 0, max: 20, step: 1, label: 'Search: max notes' },
  searchNoteLabelChars: { value: 40, min: 10, max: 120, step: 5, label: 'Search: note label length' },
  a4x2MarkLabelBgColor: { value: 'rgba(255,255,255,0.85)', type: 'text', label: 'A4x2 page-label background' },
  a4x2MarkLabelInkColor: { value: '#000000', type: 'color', label: 'A4x2 page-label ink' },
  a4x2MarkGuideColor: { value: '#000000', type: 'color', label: 'A4×2 seam guide colour' },
  a4x2MarkGuideAlpha: { value: 0.7, min: 0, max: 1, step: 0.05, label: 'A4×2 seam guide opacity' },
  a4x2MarkGuideDashMm: { value: 4, min: 0, max: 20, step: 0.5, label: 'A4×2 seam guide dash (mm)' },
  a4x2MarkGuideGapMm: { value: 2.5, min: 0, max: 20, step: 0.5, label: 'A4×2 seam guide dash gap (mm)' },
  simStatusOkColor: { value: '#2ecc71', type: 'color', label: 'Simulator status OK color' },
  simStatusErrColor: { value: '#e67e22', type: 'color', label: 'Simulator status error color' },
  simPlaceFlyingKt: { value: 40, min: 0, max: 120, step: 5, label: 'Put the sim aircraft here: at or above this speed it counts as flying and keeps its altitude and speed (kt)' },
  simPlaceGroundAltFt: { value: 3000, min: 500, max: 15000, step: 100, label: 'Put the sim aircraft here: altitude for an aircraft that was on the ground (ft)' },
  simPlaceGroundKt: { value: 90, min: 40, max: 200, step: 5, label: 'Put the sim aircraft here: speed for an aircraft that was on the ground (kt)' },
  simArmRadiusNm: { value: 1, min: 0.1, max: 5, step: 0.1, label: 'Instructor station: an armed change fires within this distance of its waypoint (NM)' },
  simCtlStatusEveryS: { value: 4, min: 1, max: 30, step: 1, label: 'Instructor station: read the bridge\u2019s control state every (s)' },
  overlayLabelHaloWidthPx: { value: 2.5, min: 0, max: 10, step: 0.5, label: 'Overlay label halo width (px)' },
  airspaceLabelHaloColor: { value: '#ffffff', type: 'color', label: 'Airspace label halo colour' },
  airspaceLabelHaloAlpha: { value: 0.9, min: 0, max: 1, step: 0.05, label: 'Airspace label halo opacity' },
  airspaceLabelHaloWidthPx: { value: 3, min: 0, max: 8, step: 0.5, label: 'Airspace label halo width (px)' },
  liveHeadingTickHaloColor: { value: '#000000', type: 'color', label: 'Heading tick label halo color' },
  liveHeadingTickHaloAlpha: { value: 0.8, min: 0, max: 1, step: 0.05, label: 'Heading tick label halo opacity (0-1)' },
  liveHeadingTickHaloWidthPx: { value: 3, min: 0, max: 10, step: 0.5, label: 'Heading tick label halo width (px)' },
  notamFlashColor: { value: '#ff2a2a', type: 'color', label: 'NOTAM locate flash color' },
  notamBadgeTextColor: { value: '#ffffff', type: 'color', label: 'NOTAM badge text color' },
  notamBadgeFontPx: { value: 11, min: 6, max: 24, step: 1, label: 'NOTAM badge font size (px)' },
  lsaHighlightColor: { value: '#ff2a2a', type: 'color', label: 'LSA locate highlight color' },
  lsaWeekendColor: { value: '#2b2b2b', type: 'color', label: 'LSA weekend outline color' },
  lsaAlwaysColor: { value: '#3c8f3c', type: 'color', label: 'LSA always-active outline color' },
  lsaLabelColor: { value: '#222222', type: 'color', label: 'LSA label ink color' },
  gpsTrackOutlineColor: { value: '#ffffff', type: 'color', label: 'GPS track outline color' },
  gpsTrackStartColor: { value: '#00aa00', type: 'color', label: 'GPS track start dot color' },
  gpsTrackEndColor: { value: '#dd0000', type: 'color', label: 'GPS track end dot color' },
  gpsTrackColors: { value: '#e6194b,#3cb44b,#4363d8,#f58231,#911eb4,#008080,#9a6324,#000075',
    type: 'text', label: 'GPS track palette (comma-separated)' },
  satelliteChartOverscale: { value: 1, min: 0, max: 3, step: 1, label: 'Satellite chart overscale levels' },
  satelliteAtsNativeZoom: { value: 10, min: 6, max: 14, step: 1, label: 'Satellite view: native zoom of the ATS chart image' },

  magBaselineZoom: { value: 12, min: 8, max: 18, step: 1, label: 'Magnifier baseline zoom' },
  magMaxExp: { value: 4, min: 1, max: 6, step: 1, label: 'Magnifier max sub-tile exponent' },

  undoLimit: { value: 50, min: 5, max: 500, step: 5, label: 'Undo history depth' },
  rotDragPx: { value: 8, min: 1, max: 40, step: 1, label: 'Rotate drag threshold (px)' },
  // How far a finger must travel before a touch counts as dragging something rather than
  // tapping it. A fingertip is ~10 mm across and never lands still: without a threshold a
  // plain tap nudged the waypoint it was meant to open.
  touchDragPx: { value: 10, min: 1, max: 40, step: 1, label: 'Touch drag threshold (px)' },
  shareMaxWaypoints: { value: 64, min: 8, max: 256, step: 1, label: 'Share URL max waypoints' },

  featureClosedLegs: { value: true, type: 'bool', label: 'Paint legs a NOTAM closes, at the map time (no route check needed)' },
  closedLegColor: { value: '#e53935', type: 'color', label: 'Closed leg (NOTAM) color' },
  closedLegWidthPx: { value: 9, min: 2, max: 24, step: 1, label: 'Closed leg width (px)' },
  closedLegAlpha: { value: 0.8, min: 0.1, max: 1, step: 0.05, label: 'Closed leg opacity (0-1)' },
  closedLegDashOnPx: { value: 14, min: 0, max: 60, step: 1, label: 'Closed leg dash (px)' },
  closedLegDashOffPx: { value: 8, min: 0, max: 60, step: 1, label: 'Closed leg gap (px)' },
  featureClosedFields: { value: true, type: 'bool', label: 'Cross out airfields a NOTAM closes, at the map time' },
  closedFieldColor: { value: '#e53935', type: 'color', label: 'Closed airfield cross color' },
  closedFieldCrossPx: { value: 15, min: 4, max: 60, step: 1, label: 'Closed airfield cross arm (px)' },
  closedFieldWidthPx: { value: 4, min: 1, max: 12, step: 0.5, label: 'Closed airfield cross width (px)' },
  closedFieldHaloPx: { value: 1.5, min: 0, max: 6, step: 0.5, label: 'Closed airfield cross halo (px)' },
  featureClosedCtr: { value: true, type: 'bool', label: 'Hatch the control zone of an airfield a NOTAM closes, at the map time' },
  closedCtrColor: { value: '#e53935', type: 'color', label: 'Closed airfield: control zone color' },
  closedCtrFillAlpha: { value: 0.07, min: 0, max: 0.5, step: 0.01, label: 'Closed airfield: control zone fill opacity' },
  closedCtrLineWidthPx: { value: 2.5, min: 0.5, max: 8, step: 0.5, label: 'Closed airfield: control zone outline (px)' },
  closedCtrHatchGapPx: { value: 14, min: 4, max: 60, step: 1, label: 'Closed airfield: control zone hatch spacing (px)' },
  closedCtrHatchWidthPx: { value: 1.2, min: 0.5, max: 6, step: 0.1, label: 'Closed airfield: control zone hatch width (px)' },
  closedCtrHatchAlpha: { value: 0.45, min: 0, max: 1, step: 0.05, label: 'Closed airfield: control zone hatch opacity' },
  closedCtrLabelMinZoom: { value: 10, min: 5, max: 14, step: 1, label: 'Closed airfield: control zone label appears at zoom' },
  closedCtrLabelFontPx: { value: 13, min: 7, max: 24, step: 1, label: 'Closed airfield: control zone label size (px)' },
  closedCtrLabelColor: { value: '#b71c1c', type: 'color', label: 'Closed airfield: control zone label text color' },
  closedCtrLabelBgColor: { value: '#ffffff', type: 'color', label: 'Closed airfield: control zone label background' },
  closedCtrLabelBgAlpha: { value: 0.92, min: 0, max: 1, step: 0.02, label: 'Closed airfield: control zone label background opacity' },
  closedCtrLabelBorderPx: { value: 1.5, min: 0.5, max: 5, step: 0.5, label: 'Closed airfield: control zone label border (px)' },
  closedCtrLabelTapPx: { value: 8, min: 0, max: 24, step: 1, label: 'Closed airfield: control zone label tap margin (px)' },
  routeLineWidthPx: { value: 3.5, min: 0.5, max: 12, step: 0.1, label: 'Route line width (px)' },
  // Connect spots: a chart connector's own width (scaled by the leg-width slider, like the legs)
  // and its colour when the pilot has not picked one in its inspector.
  connectorLineWidthPx: { value: 3.5, min: 0.5, max: 12, step: 0.1, label: 'Connector line width (px)' },
  connectorColor: { value: '#161412', type: 'color', label: 'Connector line color' },
  connectorHandleRadiusPx: { value: 7, min: 2, max: 20, step: 0.5, label: 'Selected connector: end handle radius (px)' },
  connectorHandleHitPx: { value: 22, min: 6, max: 40, step: 1, label: 'Selected connector: end handle grab radius (px)' },
  routeSelectedLineWidthPx: { value: 5, min: 0.5, max: 16, step: 0.1, label: 'Selected route line width (px)' },
  splitRetracedLegs: { value: true, type: 'bool',
    label: 'Draw an out-and-back leg as two lines' },
  retracedLegOffsetPx: { value: 5, min: 0, max: 30, step: 1,
    label: 'How far apart those two lines are drawn (px)' },

  driftAngleDeg: { value: 10, min: 1, max: 30, step: 0.5, label: 'Drift line angle from track (°)' },
  driftLengthFactor: { value: 0.5, min: 0.05, max: 1, step: 0.05, label: 'Drift line length, as a share of the leg' },
  driftDashOnPx: { value: 12, min: 1, max: 60, step: 1, label: 'Drift line dash length (px)' },
  driftDashOffPx: { value: 8, min: 0, max: 60, step: 1, label: 'Drift line dash gap (px)' },
  driftStrokeWidthPx: { value: 1.5, min: 0.25, max: 8, step: 0.25, label: 'Drift line thickness (px)' },
  windArrowColor: { value: '#0b5ed7', type: 'color', label: 'Wind arrow color' },
  windArrowHaloColor: { value: '#ffffff', type: 'color', label: 'Wind arrow halo color' },
  windTextHaloColor: { value: '#ffffff', type: 'color', label: 'Wind text halo color' },
  windArrowHaloAlpha: { value: 0.85, min: 0, max: 1, step: 0.05, label: 'Wind arrow halo opacity' },
  windLabelFontPx: { value: 11, min: 6, max: 24, step: 1, label: 'Wind label font (px)' },
  windTextHaloWidthPx: { value: 3, min: 0, max: 8, step: 0.5, label: 'Wind label halo width (px)' },
  windTextHaloAlpha: { value: 0.9, min: 0, max: 1, step: 0.05, label: 'Wind label halo opacity' },

  defaultLabelMarginPx: { value: 20, min: 0, max: 120, step: 1, label: 'Marker label margin, scaled with the leg label box (px)' },
  defaultKiteHalfWidthPx: { value: 23, min: 1, max: 80, step: 1, label: 'Leg label box half-width (px)' },

  legKiteFillColor: { value: '#00ff00', type: 'color', label: 'Leg label box fill color' },
  returnKiteFillColor: { value: '#ffccd6', type: 'color', label: 'Return-leg label box fill color' },
  legKiteHeightPx: { value: 47, min: 8, max: 120, step: 1, label: 'Leg label box height (px)' },
  legKiteCellWidthPx: { value: 24, min: 8, max: 80, step: 1, label: 'Leg label box column width (px)' },
  legKiteTriangleLenPx: { value: 35, min: 8, max: 100, step: 1, label: 'Leg label box pointer length (px)' },
  // Printed HEIGHT of the leg kite at size-selector 1 on a framed A4/A3 export
  // (1:250,000). The whole marker is scaled uniformly to this height, keeping
  // the on-screen proportions (WYSIWYG). Screen size is unchanged; gist-tunable.
  kitePrintHeightMm: { value: 18.5, min: 2, max: 120, step: 0.5, label: 'Leg label box height on paper (mm)' },
  legKiteBorderPx: { value: 2, min: 0.25, max: 8, step: 0.25, label: 'Leg label box border width (px)' },
  legKiteDividerPx: { value: 1, min: 0.25, max: 6, step: 0.25, label: 'Leg label box column divider width (px)' },
  legKiteHaloPx: { value: 7, min: 0, max: 20, step: 0.5, label: 'Leg label box halo width (px)' },
  legKiteTextPx: { value: 13, min: 4, max: 36, step: 1, label: 'Leg label box text size (px)' },
  legKiteHeadingTextPx: { value: 13, min: 4, max: 40, step: 1, label: 'Leg label box heading text size (px)' },
  legKiteHeadingAnchor: { value: 0.25, min: -0.5, max: 1, step: 0.01, label: 'Which corner the heading sits in, inside the leg label box' },

  // Where the cumulative-time kite sits around its waypoint, as an angle FROM the nav
  // kite's side, turned towards the direction of flight. 0 = the nav kite's own side
  // (which is where it used to be, stacking the two against each other), 180 = straight
  // opposite it, 90 = ahead along the leg. An angle rather than a left/right switch
  // because the useful positions on a busy chart are not only the two sides -- and the
  // distance is unchanged at any angle, so the kite always clears the waypoint disc.
  // Where the frequency callout sits around its waypoint, as a SIGNED angle from the leg's
  // direction of travel: positive is left of track, negative is right. It used to be a
  // hardcoded 90 (square left), which is the quarter the cumulative-time kite now occupies
  // -- the callout covered it. -150 puts it right and behind, clear of both that kite and
  // the nav kite ahead-right.
  // Range runs past a half turn on purpose: -230 and +130 are the same place, and a pilot
  // dialling this in should not have to do the arithmetic to stay inside a bound.
  commCalloutAngleDeg: { value: -230, min: -359, max: 359, step: 5, label: 'Freq callout angle from track (°, +left)' },
  commCalloutAngleReturnDeg: { value: -130, min: -359, max: 359, step: 5, label: 'Freq callout angle from track with the return path shown (°, +left)' },
  featureCompass: { value: true, type: 'bool', label: 'Digital compass: hold the map\u2019s rotation dial (the phone\u2019s own sensor, magnetic)' },
  compassHoldMs: { value: 550, min: 250, max: 1500, step: 50, label: 'Compass: how long to hold the dial (ms)' },
  compassHoldSlopPx: { value: 18, min: 4, max: 40, step: 1, label: 'Compass: how far a held finger may drift on the dial before it is a drag (px)' },
  compassGpsMinKt: { value: 5, min: 0, max: 40, step: 1, label: 'Compass GPS track: slowest groundspeed that gives a track (kt)' },
  compassGpsMaxAgeS: { value: 5, min: 1, max: 30, step: 1, label: 'Compass GPS track: oldest fix still shown (s)' },
  compassSmoothing: { value: 0.25, min: 0.05, max: 1, step: 0.05, label: 'Compass: smoothing (1 = raw sensor, lower = steadier)' },
  cumKiteAngleDeg: { value: 180, min: 0, max: 359, step: 5, label: 'Cumulative-time box angle from the leg box (°)' },
  cumKiteAngleReturnDeg: { value: 0, min: 0, max: 359, step: 5, label: 'Cumulative-time box angle from the leg box with the return path shown (°)' },
  cumKiteFillColor: { value: '#00ff00', type: 'color', label: 'Cumulative-time box fill color' },
  returnCumKiteFillColor: { value: '#ffccd6', type: 'color', label: 'Return-leg cumulative-time box fill color' },
  cumKiteHeightPx: { value: 23, min: 8, max: 100, step: 1, label: 'Cumulative-time box height (px)' },
  cumKiteCellWidthPx: { value: 43, min: 10, max: 120, step: 1, label: 'Cumulative-time box column width (px)' },
  cumKiteTriangleLenPx: { value: 20, min: 6, max: 100, step: 1, label: 'Cumulative-time box pointer length (px)' },
  // Printed HEIGHT of the cumulative-time kite at size-selector 1 on a framed
  // A4/A3 export (1:250,000). The whole marker is scaled uniformly to this
  // height, preserving the on-screen proportions (WYSIWYG). Screen size
  // unchanged; gist-tunable.
  cumKitePrintHeightMm: { value: 9.5, min: 1, max: 80, step: 0.5, label: 'Cumulative-time box height on paper (mm)' },
  cumKiteBorderPx: { value: 1.5, min: 0.25, max: 8, step: 0.25, label: 'Cumulative-time box border width (px)' },
  cumKiteTextPx: { value: 15, min: 4, max: 36, step: 1, label: 'Cumulative-time box text size (px)' },

  minuteMarkerFontPx: { value: 10, min: 4, max: 28, step: 1, label: 'Minute label text size (px)' },
  // The minute marks of each direction in their own colour, so with the return path shown the two
  // sets along one leg cannot be read for each other: blue going, red coming back.
  minuteMarkerToColor: { value: '#1565c0', type: 'color', label: 'Minute markers colour, to (outbound)' },
  minuteMarkerFromColor: { value: '#c62828', type: 'color', label: 'Minute markers colour, from (return)' },
  minuteTickEvenPx: { value: 9, min: 1, max: 30, step: 1, label: 'Even minute tick length (px)' },
  minuteTickOddPx: { value: 6, min: 1, max: 30, step: 1, label: 'Odd minute tick length, no digit (px)' },
  minuteTickEvenWidthPx: { value: 2, min: 0.25, max: 8, step: 0.25, label: 'Even minute tick width (px)' },
  minuteTickOddWidthPx: { value: 1.5, min: 0.25, max: 8, step: 0.25, label: 'Odd minute tick width (px)' },
  minuteLabelOffsetPx: { value: 8, min: 0, max: 40, step: 1, label: 'Minute label distance from the track (px)' },

  distanceBadgeRadiusPx: { value: 15, min: 4, max: 50, step: 1, label: 'Distance badge radius (px)' },
  distanceBadgeBorderPx: { value: 2.5, min: 0.25, max: 10, step: 0.25, label: 'Distance badge border width (px)' },
  distanceBadgeFontPx: { value: 11, min: 4, max: 30, step: 1, label: 'Distance badge text size (px)' },
  distanceBadgeFillColor: { value: '#fff6aa', type: 'color', label: 'Distance badge fill color' },

  waypointBaseRadiusPx: { value: 13, min: 2, max: 60, step: 1, label: 'Waypoint dot radius before the size selector (px)' },
  // Physical diameter of the waypoint disc on a framed A4/A3 PNG export (both
  // print at 1:250,000, so one value fits both). Screen size is unchanged —
  // this only overrides the disc size while exporting a page frame.
  waypointPrintDiaMm: { value: 7, min: 1, max: 40, step: 0.5, label: 'Waypoint circle print diameter (mm)' },
  waypointFontPx: { value: 13, min: 4, max: 40, step: 1, label: 'Waypoint text size (px)' },
  bendPointScale: { value: 0.4, min: 0.1, max: 1, step: 0.05, label: 'Turning-point size on a bending CVFR leg (of a waypoint)' },
  waypointTextFitFactor: { value: 0.85, min: 0.3, max: 1, step: 0.05, label: 'Waypoint text fit (fraction of diameter)' },
  waypointMinZoomScale: { value: 0.35, min: 0.1, max: 2, step: 0.05, label: 'Waypoint min zoom scale' },
  waypointSelectedRadiusAddPx: { value: 2, min: 0, max: 20, step: 0.5, label: 'Selected waypoint radius add (px)' },
  waypointStrokeWidthPx: { value: 1, min: 0.25, max: 10, step: 0.25, label: 'Waypoint stroke width (px)' },
  waypointFillColor: { value: '#fff6aa', type: 'color', label: 'Waypoint fill color' },
  waypointHotspotFillColor: { value: '#ffd166', type: 'color', label: 'Hotspot waypoint fill' },
  waypointHotspotRingColor: { value: '#d7263d', type: 'color', label: 'Hotspot waypoint ring' },
  waypointHotspotRingWidthPx: { value: 3, min: 1, max: 10, step: 0.5, label: 'Hotspot ring width (px)' },
  waypointHotspotRingGapPx: { value: 3, min: 0, max: 12, step: 0.5, label: 'Hotspot ring gap (px)' },

  airfieldMarkerRadiusPx: { value: 7, min: 2, max: 40, step: 1, label: 'Airfield symbol size (px)' },
  // Chart symbols by zoom. A zoomed-out chart was a carpet of fixed-size triangles and squares.
  // Symbols shrink toward symbolScaleSmallest at or below symbolScaleMinZoom and are full size from
  // symbolScaleFullZoom; each layer can also hide below a zoom. Defaults change nothing.
  // Zooming out, the chart shrinks under the airfields and reporting points; they shrink with it,
  // part of the way (reported: "should not grow when zooming out"). Below chartShrinkFromZoom
  // the scale is 2^((zoom - from) * rate): rate 1 follows the chart exactly, 0 turns it off.
  chartShrinkFromZoom: { value: 12, min: 6, max: 16, step: 0.25, label: 'Airfields and reporting points: zoom below which they shrink with the chart' },
  chartShrinkRate: { value: 0.5, min: 0, max: 1, step: 0.05, label: 'Airfields and reporting points: how much they follow the chart when zooming out (0 = never, 1 = fully)' },
  chartShrinkSmallest: { value: 0.7, min: 0.3, max: 1, step: 0.05, label: 'Airfields and reporting points: smallest size when zoomed out (x)' },
  chartShrinkMinTextPx: { value: 9, min: 5, max: 14, step: 0.5, label: 'Airfields and reporting points: smallest name size (px)' },
  symbolScaleSmallest: { value: 1, min: 0.3, max: 1, step: 0.05, label: 'Chart symbols: size when zoomed out (1 = always full size)' },
  symbolScaleMinZoom: { value: 8, min: 4, max: 14, step: 1, label: 'Chart symbols: zoom at or below which they are smallest' },
  symbolScaleFullZoom: { value: 11, min: 5, max: 16, step: 1, label: 'Chart symbols: zoom from which they are full size' },
  // Chart label text grows as the pilot zooms in (Display -> "Text grows with zoom"): the size
  // times rate^(zoom - ref), never below 1 (zoomed out it stays the tuned size) and at most max.
  // Gentle on purpose: the map doubles every step, text that kept pace would cover the chart.
  mapTextZoomRate: { value: 1.15, min: 1, max: 1.5, step: 0.05, label: 'Map text: growth per zoom step when zoomed in (1 = off)' },
  mapTextZoomRef: { value: 10, min: 6, max: 14, step: 1, label: 'Map text: zoom from which it starts to grow' },
  mapTextZoomMax: { value: 1.6, min: 1, max: 3, step: 0.1, label: 'Map text: largest growth from zooming in (x)' },
  airfieldMinZoom: { value: 0, min: 0, max: 16, step: 1, label: 'Airfields: hide below this zoom (0 = never)' },
  navWpMinZoom: { value: 0, min: 0, max: 16, step: 1, label: 'Reporting points: hide below this zoom (0 = never)' },
  vorMinZoom: { value: 0, min: 0, max: 16, step: 1, label: 'VOR stations: hide below this zoom (0 = never)' },
  commChangeMinZoom: { value: 0, min: 0, max: 16, step: 1, label: 'Frequency changes: hide below this zoom (0 = never)' },
  activityMinZoom: { value: 10, min: 0, max: 16, step: 1, label: 'LSA activity sites (drop zones, launch points): hide below this zoom (0 = never)' },
  activitySymbolPx: { value: 6, min: 3, max: 16, step: 0.5, label: 'LSA activity site symbol size (px)' },
  activityParachuteColor: { value: '#1f5f99', type: 'color', label: 'LSA parachute drop zone color' },
  activityParagliderColor: { value: '#3fb3e6', type: 'color', label: 'LSA paraglider launch color' },
  activityLineWidthPx: { value: 1.5, min: 0.5, max: 5, step: 0.5, label: 'Activity symbol line width (px)' },
  activityRiggingWidthPx: { value: 1, min: 0.5, max: 5, step: 0.5, label: 'Parachute rigging line width (px)' },
  activityDropZoneDotPx: { value: 1.5, min: 0, max: 10, step: 0.5, label: 'Drop zone ring dot (px)' },
  activityDropZoneGapPx: { value: 2.5, min: 0, max: 10, step: 0.5, label: 'Drop zone ring gap (px)' },
  airfieldRunwayWidthM: { value: 30, min: 10, max: 80, step: 5, label: 'Airfield runway width when drawn to scale (m)' },
  airfieldRunwayMinPx: { value: 20, min: 10, max: 120, step: 2, label: 'Airfield runways: smallest drawn length (px) before the symbol' },
  airfieldRunwayMinZoom: { value: 10, min: 5, max: 14, step: 1, label: 'Airfield runways: below this zoom, the symbol instead' },
  airfieldRunwaySheetMinZoom: { value: 12, min: 8, max: 18, step: 1, label: 'Airfield runways: from this zoom, left to the aerodrome or circuit chart when shown' },
  airfieldStrokeWidthPx: { value: 1.5, min: 0.25, max: 8, step: 0.25, label: 'Airfield runway and ARP line width (px)' },
  airfieldLabelFontPx: { value: 11, min: 4, max: 30, step: 1, label: 'Airfield label text size (px)' },
  airfieldLabelOffsetPx: { value: 3, min: 0, max: 40, step: 1, label: 'Airfield label offset (px)' },
  airfieldLabelHaloPx: { value: 2.5, min: 0.25, max: 10, step: 0.25, label: 'Airfield label halo width (px)' },

  reportingPointRadiusPx: { value: 6, min: 2, max: 20, step: 0.5, label: 'Reporting point triangle radius (px)' },
  navWaypointStrokeWidthPx: { value: 1.5, min: 0.25, max: 8, step: 0.25, label: 'Nav waypoint stroke width (px)' },
  navWaypointLabelFontPx: { value: 10, min: 4, max: 28, step: 1, label: 'Nav waypoint label text size (px)' },
  navWaypointLabelOffsetPx: { value: 6, min: 0, max: 40, step: 1, label: 'Nav waypoint label offset (px)' },
  navWaypointLabelHaloPx: { value: 2.5, min: 0.25, max: 10, step: 0.25, label: 'Nav waypoint label halo width (px)' },

  commChangeRingRadiusPx: { value: 6, min: 1, max: 40, step: 0.5, label: 'Comm-change ring radius (px)' },
  // Off: the red circle now means a hotspot, and one symbol cannot mean two things. The
  // callout says "change frequency here" in words, with the frequency in it.
  commChangeRings: { value: false, type: 'bool', label: 'Draw a ring at frequency-change points' },
  commChangeRingWidthPx: { value: 1.8, min: 0.25, max: 10, step: 0.1, label: 'Comm-change ring width (px)' },
  commChangeRingColor: { value: '#e74c3c', type: 'color', label: 'Comm-change ring color' },
  commChangeDot: { value: true, type: 'bool', label: 'Mark frequency-change points with the chart\'s magenta dot' },
  commChangeDotColor: { value: '#b9308c', type: 'color', label: 'Frequency-change dot color' },
  commChangeNoteLatOffset: { value: 0, min: -0.15, max: 0.15, step: 0.001, label: 'Comm-change arrow tail lat offset' },
  commChangeNoteLngOffset: { value: 0.09, min: -0.25, max: 0.25, step: 0.001, label: 'Comm-change arrow tail lng offset' },
  commChangeArrowStartGapPx: { value: 10, min: 0, max: 50, step: 0.5, label: 'Comm-change arrow start gap (px)' },
  commChangeArrowHeadLenPx: { value: 12, min: 0, max: 40, step: 0.5, label: 'Comm-change arrowhead length (px; 0 = no head)' },
  commChangeArrowHeadWidthPx: { value: 10, min: 2, max: 40, step: 0.5, label: 'Comm-change arrowhead width (px)' },
  freqArrowMinLengthPx: { value: 90, min: 40, max: 300, step: 5, label: 'Placed frequency arrow: shortest when placed (px)' },
  commChangeArrowWidthPx: { value: 4, min: 1, max: 28, step: 0.5, label: 'Comm-change arrow width (px)' },
  commChangeArrowColor: { value: '#000000', type: 'color', label: 'Comm-change arrow color' },
  commChangeReturnArrowColor: { value: '#000000', type: 'color', label: 'Frequency-change callout colour on the way back (Show return path)' },
  commChangeArrowLineCap: { value: 'square', type: 'select', options: ['butt', 'round', 'square'], label: 'Comm-change arrow line cap' },
  commChangeArrowLineJoin: { value: 'miter', type: 'select', options: ['bevel', 'round', 'miter'], label: 'Comm-change arrow line join' },
  commChangeArrowMiterLimit: { value: 1, min: 1, max: 20, step: 0.5, label: 'Comm-change arrow miter limit' },
  commChangeArrowHaloPx: { value: 0, min: 0, max: 24, step: 0.5, label: 'Comm-change arrow light halo (px)' },
  commChangeArrowHaloColor: { value: '#fff9d6', type: 'color', label: 'Comm-change arrow halo color' },
  commChangeArrowHaloAlpha: { value: 0.92, min: 0, max: 1, step: 0.05, label: 'Freq-change arrow halo opacity (0-1)' },
  commChangeSelectedColor: { value: '#1e90ff', type: 'color', label: 'Comm-change selected color' },
  commChangeSelectedAlpha: { value: 0.35, min: 0, max: 1, step: 0.05, label: 'Selected freq-change callout opacity (0-1)' },
  commChangeSelectedWidthAddPx: { value: 5, min: 0, max: 40, step: 0.5, label: 'Comm-change selected width add (px)' },
  commChangeArrowBoltPx: { value: 15, min: 0, max: 80, step: 1, label: 'Comm-change lightning amplitude (px)' },
  commChangeArrowBoltAngleDeg: { value: 30, min: -180, max: 180, step: 1, label: 'Freq-change lightning bolt rotation (°)' },
  commChangeArrowBend1Along: { value: 0.52, min: 0.05, max: 0.95, step: 0.01, label: 'Comm-change lightning forward fold' },
  commChangeArrowBend2Along: { value: 0.38, min: 0.05, max: 0.95, step: 0.01, label: 'Comm-change lightning reverse fold' },
  commChangeNameFontPx: { value: 12, min: 4, max: 40, step: 1, label: 'Comm-change name text size (px)' },
  commChangeFreqFontPx: { value: 12, min: 4, max: 54, step: 1, label: 'Comm-change freq text size (px)' },
  commChangeTextColor: { value: '#161412', type: 'color', label: 'Comm-change text color' },
  commChangeTextHaloColor: { value: '#fff9d6', type: 'color', label: 'Comm-change text halo color' },
  commChangeTextHaloAlpha: { value: 0.6, min: 0, max: 1, step: 0.05, label: 'Freq-change text halo opacity (0-1)' },
  commChangeTextAlong: { value: 0.88, min: 0.1, max: 0.95, step: 0.01, label: 'Comm-change text along arrow' },
  commChangeTextGapPx: { value: 10, min: 0, max: 30, step: 1, label: 'Comm-change text gap (px)' },
  commChangeNameHaloWidthPx: { value: 0, min: 0, max: 12, step: 0.5, label: 'Comm-change name halo width (px)' },
  commChangeFreqHaloWidthPx: { value: 0, min: 0, max: 14, step: 0.5, label: 'Comm-change freq halo width (px)' },

  reportTimeClearStepPx: { value: 3, min: 1, max: 20, step: 1, label: 'Leg arrow: step when pushed off an identification-point time (px)' },
  reportTimeClearMaxPx: { value: 260, min: 0, max: 600, step: 10, label: 'Leg arrow: furthest push off an identification-point time (px; 0 = off)' },
  noteFontPx: { value: 12, min: 4, max: 40, step: 1, label: 'Note text size (px)' },
  notePadXPx: { value: 8, min: 0, max: 40, step: 1, label: 'Note horizontal padding (px)' },
  notePadYPx: { value: 6, min: 0, max: 40, step: 1, label: 'Note vertical padding (px)' },
  noteLineHeightPx: { value: 16, min: 6, max: 60, step: 1, label: 'Note line height (px)' },
  noteMinWidthPx: { value: 56, min: 1, max: 240, step: 1, label: 'Note min width (px)' },
  // Physical size of a default (size-1) note rectangle on a framed A4/A3 PNG
  // export (both print at 1:250,000). Screen size is unchanged; gist-tunable.
  notePrintWidthMm: { value: 21, min: 2, max: 120, step: 0.5, label: 'Note default print width (mm)' },
  notePrintHeightMm: { value: 14, min: 2, max: 120, step: 0.5, label: 'Note default print height (mm)' },
  noteStrokeWidthPx: { value: 1.5, min: 0.25, max: 8, step: 0.25, label: 'Note stroke width (px)' },
  noteSelectionGapPx: { value: 4, min: 0, max: 20, step: 1, label: 'Selected note without a frame: ring gap outside the note (px)' },
  noteSelectionDashPx: { value: 5, min: 1, max: 20, step: 1, label: 'Selected note without a frame: ring dash length (px)' },
  noteSelectedStrokeWidthPx: { value: 2.5, min: 0.25, max: 10, step: 0.25, label: 'Selected note stroke width (px)' },
  noteDefaultFillColor: { value: '#fff6aa', type: 'color', label: 'Default note fill color' },
  // Every identification point's oval, from the Display menu (asked: "move the color from the
  // inspector of leg identification to the same menu"). A point's own colour is not used.
  rpNoteFillColor: { value: '#fff6aa', type: 'color', label: 'Identification point fill color' },

  pageFrameLineWidthPx: { value: 2, min: 0.25, max: 10, step: 0.25, label: 'Page frame line width (px)' },
  pageFrameDashOnPx: { value: 8, min: 1, max: 60, step: 1, label: 'Page frame dash on (px)' },
  pageFrameDashOffPx: { value: 5, min: 0, max: 60, step: 1, label: 'Page frame dash gap (px)' },
  pageFrameScrimColor: { value: '#141212', type: 'color', label: 'Page frame scrim color' },
  pageFrameScrimAlpha: { value: 0.4, min: 0, max: 1, step: 0.05, label: 'Dimming outside the print page frame (0-1)' },
  pageFrameLocked: { value: true, type: 'bool', label: 'Lock page frame to viewport centre' },
  pageFrameHitPx: { value: 14, min: 1, max: 80, step: 1, label: 'Page frame drag band (px)' },
  a4x2CutLineWidthPx: { value: 3, min: 0.25, max: 10, step: 0.25, label: 'A4×2 cut line width (px)' },
  a4x2CutDashOnPx: { value: 14, min: 1, max: 60, step: 1, label: 'A4×2 cut dash on (px)' },
  a4x2CutDashOffPx: { value: 9, min: 0, max: 60, step: 1, label: 'A4×2 cut dash gap (px)' },
  a4x2CutLineColor: { value: '#ff3b30', type: 'color', label: 'A4×2 cut line color' },
  a4x2CutLineAlpha: { value: 0.9, min: 0, max: 1, step: 0.05, label: 'A4×2 cut line opacity (0-1)' },
  a4x2MarkLabelMm: { value: 3.5, min: 1, max: 10, step: 0.5, label: 'A4×2 printed page-label height (mm)' },
  a4x2MarkGuideMm: { value: 0.5, min: 0.1, max: 3, step: 0.1, label: 'A4×2 printed cut-guide width (mm)' },

  hitWaypointExtraPx: { value: 6, min: 0, max: 40, step: 1, label: 'Waypoint hit extra (px)' },
  hitLegPx: { value: 8, min: 1, max: 60, step: 1, label: 'Leg line hit width (px)' },
  // Zoomed in, a waypoint disc is far wider than this; outside it, the leg line through the
  // disc is the leg (interact.js hitWaypointCandidates).
  hitWaypointCorePx: { value: 26, min: 8, max: 120, step: 1, label: 'Waypoint core over a leg (px)' },
  defaultLegSpeedKt: { value: 90, min: 20, max: 400, step: 5, label: 'Default leg speed (kt)' },
  // Flight-plan filing rules, from AIP Israel א׳-11. Tunable so an AIP amendment can be
  // followed from the gist instead of waiting for a release.
  routeCheckAirspaceEdgeNm: { value: 0.2, min: 0, max: 2, step: 0.05, label: 'Route check: a leg this close to an area\'s edge (NM) is along it, not inside' },
  pilotExpiryWarnDays: { value: 30, min: 0, max: 180, step: 1, label: 'Pilot documents: flag an item this many days before it expires' },
  fplMinLeadMin: { value: 60, min: 0, max: 240, step: 5,
    label: 'FPL: file at least this long before departure (min)' },
  fplSameDayAfterMin: { value: 1020, min: 0, max: 1439, step: 15,
    label: 'FPL: departures after this local time are same-day filing (min past midnight)' },
  fplEveOpenMin: { value: 1080, min: 0, max: 1439, step: 15,
    label: 'FPL: evening-before filing opens at (min past midnight)' },
  fplWindowBeforeMin: { value: 30, min: 0, max: 120, step: 5,
    label: 'FPL: plan valid from this long before the filed time (min)' },
  fplWindowAfterVfrMin: { value: 60, min: 0, max: 180, step: 5,
    label: 'FPL: plan valid until this long after, domestic VFR (min)' },
  fplEetRoundMin: { value: 5, min: 1, max: 30, step: 1,
    label: 'FPL: round the filed total time up to a multiple of (min)' },
  fplSignatureInk: { value: '#111111', type: 'color',
    label: 'FPL form: signature ink colour' },
  fplSignatureWidthPx: { value: 1.6, min: 0.5, max: 6, step: 0.1, label: 'Signature pen width (px)' },
  legLabelMaxScale: { value: 2, min: 1, max: 8, step: 0.5,
    label: 'Max leg-label zoom scale (x)' },
  unknownProfileAltFt: { value: 2000, min: 500, max: 15000, step: 100,
    label: 'Height the profile draws a leg with no altitude at (ft)' },
  kmlTourSecPerFlightMin: { value: 4, min: 0.5, max: 30, step: 0.5,
    label: 'Google Earth tour: tour seconds per minute of flight (s)' },
  kmlTourLegMinSec: { value: 4, min: 0.5, max: 120, step: 0.5,
    label: 'Google Earth tour: shortest leg (s)' },
  kmlTourLegMaxSec: { value: 45, min: 2, max: 600, step: 1,
    label: 'Google Earth tour: longest leg (s)' },
  kmlTourMinSegSec: { value: 0.2, min: 0.05, max: 3, step: 0.05,
    label: 'Google Earth tour: shortest camera move (s)' },
  kmlUnsetLegAglFt: { value: 800, min: 100, max: 5000, step: 50,
    label: 'Google Earth tour: height for a leg with no altitude (ft AGL)' },
  defaultViewZoom: { value: 11, min: 8, max: 14, step: 0.5, label: 'First-run map zoom' },
  touchRotateGesture: { value: 0, min: 0, max: 1, step: 1, label: 'Two-finger rotate gesture (0/1)' },
  // --- Map fit ---------------------------------------------------------------
  // Every "frame the map on X" call used to carry its own hardcoded padding and maxZoom,
  // so the two a pilot actually notices -- the route auto-fit and ⌖ Fit to screen -- did
  // not even agree with each other (80px vs 70px). One tunable pair per THING being
  // framed, since a NOTAM area, a GPS track and a two-waypoint leg genuinely want
  // different framing; the point-zoom values are the fallback when there is a single
  // point and nothing to fit.
  fitRoutePaddingPx: { value: 70, min: 0, max: 200, step: 5, label: 'Fit route: padding (px)' },
  fitPlatePaddingPx: { value: 24, min: 0, max: 200, step: 4,
    label: 'Fit instrument chart: padding (px)' },
  fitPlateMaxZoom: { value: 13, min: 8, max: 18, step: 0.5,
    label: 'Fit instrument chart: closest zoom it will settle on' },
  fitRouteMaxZoom: { value: 11, min: 6, max: 18, step: 0.5, label: 'Fit route: max zoom' },
  fitRouteEmptyZoom: { value: 9, min: 6, max: 14, step: 0.5, label: 'Fit route: zoom with no route' },
  fitNotamPaddingPx: { value: 80, min: 0, max: 200, step: 5, label: 'Fit NOTAM: padding (px)' },
  fitNotamMaxZoom: { value: 11, min: 6, max: 18, step: 0.5, label: 'Fit NOTAM: max zoom' },
  fitNotamPointZoom: { value: 10, min: 6, max: 18, step: 0.5, label: 'Fit NOTAM: single-point zoom floor' },
  fitTrackPaddingPx: { value: 60, min: 0, max: 200, step: 5, label: 'Fit GPS track: padding (px)' },
  fitTrackMaxZoom: { value: 13, min: 6, max: 18, step: 0.5, label: 'Fit GPS track: max zoom' },
  fitTrackPointZoom: { value: 12, min: 6, max: 18, step: 0.5, label: 'Fit GPS track: single-point zoom floor' },
  fitAltPairPaddingPx: { value: 80, min: 0, max: 200, step: 5, label: 'Fit altitude pair: padding (px)' },
  fitAltPairMaxZoom: { value: 12, min: 6, max: 18, step: 0.5, label: 'Fit altitude pair: max zoom' },
  fitAreaPaddingPx: { value: 40, min: 0, max: 200, step: 5, label: 'Fit LSA area: padding (px)' },
  fitAreaMaxZoom: { value: 12, min: 6, max: 18, step: 0.5, label: 'Fit LSA area: max zoom' },
  fitBoxPaddingPx: { value: 30, min: 0, max: 200, step: 5, label: 'Fit metre-box: padding (px)' },
  a3FitZoomOffset: { value: 0, min: -2, max: 2, step: 0.25, label: 'A3/A4x2 fit zoom offset' },
  a4FitZoomOffset: { value: 0, min: -2, max: 2, step: 0.25, label: 'A4 fit zoom offset' },
  defaultViewLat: { value: 32.1, min: 29, max: 34, step: 0.05, label: 'First-run map centre latitude' },
  defaultViewLng: { value: 34.95, min: 33, max: 36.5, step: 0.05, label: 'First-run map centre longitude' },
  hitLegLabelMinPx: { value: 18, min: 1, max: 80, step: 1, label: 'Leg label hit min (px)' },
  hitCumLabelMinPx: { value: 18, min: 1, max: 80, step: 1, label: 'Cumulative-time label touch target, smallest side (px)' },

  inkColor: { value: '#161412', type: 'color', label: 'Ink color (lines, kites, text strokes)' },
  // Blue, not yellow: most of the chart is yellow, and a yellow selection sank into it (reported).
  selectedColor: { value: '#1e90ff', type: 'color', label: 'Selected highlight color' },
  labelFillColor: { value: '#fff6aa', type: 'color', label: 'Default label fill color' },
  kiteTextColor: { value: '#000000', type: 'color', label: 'Leg label box text color' },
  legKiteHaloColor: { value: '#8e44ad', type: 'color', label: 'Leg label box halo color' },
  airfieldFillColor: { value: '#2f6fd0', type: 'color', label: 'Airfield runway outline color' },
  airfieldCenterColor: { value: '#ffffff', type: 'color', label: 'Airfield runway inside and symbol halo color' },
  airfieldOutlineColor: { value: '#0a1a2a', type: 'color', label: 'Airfield label, ARP and military symbol color' },
  navWaypointDotColor: { value: '#ffffff', type: 'color', label: 'On-request reporting point (open triangle) inside color' },

  driftLineColor: { value: '#141414', type: 'color', label: 'Drift line color' },
  driftLineAlpha: { value: 0.6, min: 0, max: 1, step: 0.05, label: 'Drift line opacity (0-1)' },
  gpsBreadcrumbColor: { value: '#1e88e5', type: 'color', label: 'GPS breadcrumb color' },
  gpsBreadcrumbWidthPx: { value: 3, min: 1, max: 10, step: 0.5, label: 'GPS breadcrumb width (px)' },
  gpsTrackGlowColor: { value: '#ffd100', type: 'color', label: 'Shown track glow colour' },
  gpsTrackGlowOuterAlpha: { value: 0.35, min: 0, max: 1, step: 0.05, label: 'Shown track glow: outer opacity' },
  gpsTrackGlowOuterAddPx: { value: 16, min: 0, max: 60, step: 1, label: 'Shown track glow: outer width over the line (px)' },
  gpsTrackGlowInnerAlpha: { value: 0.85, min: 0, max: 1, step: 0.05, label: 'Shown track glow: inner opacity' },
  gpsTrackGlowInnerAddPx: { value: 7, min: 0, max: 40, step: 1, label: 'Shown track glow: inner width over the line (px)' },
  gpsTrackDotRadiusPx: { value: 4, min: 1, max: 15, step: 0.5, label: 'Track start/end dot radius (px)' },
  gpsTrackDotRingWidthPx: { value: 1.5, min: 0, max: 5, step: 0.5, label: 'Track start/end dot ring width (px)' },
  overlayLabelHaloColor: { value: '#ffffff', type: 'color', label: 'Overlay label halo color' },
  overlayLabelHaloAlpha: { value: 0.85, min: 0, max: 1, step: 0.05, label: 'Overlay label halo opacity (0-1)' },
  metLabelFontPx: { value: 11, min: 6, max: 24, step: 1, label: 'NOTAM / SIGMET / AIRMET label font (px)' },
  metLabelHaloWidthPx: { value: 3, min: 0, max: 8, step: 0.5, label: 'NOTAM / SIGMET / AIRMET label halo width (px)' },
  metLabelHaloAlpha: { value: 0.9, min: 0, max: 1, step: 0.05, label: 'NOTAM / SIGMET / AIRMET label halo opacity' },

  // Graph-legs review overlay (?graphlegs=1). Presentation only -- the overlay is read
  // against chart imagery, so line weight and the class colours are worth tuning live.
  graphLegArmyColor:   { value: '#c0392b', type: 'color', label: 'Graph leg: army airway' },
  graphLegAtcColor:    { value: '#8e44ad', type: 'color', label: 'Graph leg: ATC approval' },
  graphLegClosedColor: { value: '#e67e22', type: 'color', label: 'Graph leg: hint-closed' },
  graphLegOneWayColor: { value: '#2980b9', type: 'color', label: 'Graph leg: one-way' },
  graphLegPlainColor:  { value: '#16a085', type: 'color', label: 'Graph leg: ordinary' },
  graphLegWidthPx:     { value: 10, min: 1, max: 20, step: 0.5, label: 'Graph leg line width (px)' },
  graphLegLabelFontPx: { value: 12, min: 6, max: 24, step: 1, label: 'Route graph label font (px)' },
  graphLegClosedDashOnPx: { value: 9, min: 0, max: 40, step: 1, label: 'Route graph closed leg dash (px)' },
  graphLegClosedDashOffPx: { value: 7, min: 0, max: 40, step: 1, label: 'Route graph closed leg dash gap (px)' },
  graphLegArrowPx:     { value: 40, min: 6, max: 80, step: 1, label: 'Graph leg arrowhead size (px)' },
  graphLegLabelMinZoom:{ value: 10, min: 6, max: 14, step: 1, label: 'Graph leg label min zoom' },
  altPairFocusColor: { value: '#ff3030', type: 'color', label: 'Alt-pair focus line color' },
  altPairFocusWidthPx: { value: 5, min: 0.5, max: 16, step: 0.5, label: 'Alt-pair focus line width (px)' },
  altPairFocusDashOnPx: { value: 10, min: 0, max: 40, step: 1, label: 'Alt-pair focus dash on (px)' },
  altPairFocusDashOffPx: { value: 8, min: 0, max: 40, step: 1, label: 'Alt-pair focus dash gap (px)' },
  altPairFocusDotRadiusPx: { value: 7, min: 1, max: 30, step: 0.5, label: 'Alt-pair focus endpoint radius (px)' },
  altPairFocusDotColor: { value: '#ff3030', type: 'color', label: 'Alt-pair focus endpoint fill' },
  altPairFocusMs: { value: 10000, min: 1000, max: 60000, step: 500, label: 'Alt-pair focus duration (ms)' },

  // Matches the on-screen #map background so map-opacity-faded tiles and
  // translucent overlays (kites / notes at kiteNoteAlpha) composite over the
  // same backdrop on paper as on screen — otherwise a dark export bg made them
  // read darker/more opaque than the map. Gist-tunable.
  exportBgColor: { value: '#e7ebf0', type: 'color', label: 'PNG export background color' },
  fpTableBorderWidthPx: { value: 1, min: 0.25, max: 4, step: 0.25, label: 'Exported flight plan table border width (px)' },
  fpTableGridWidthPx: { value: 0.75, min: 0.25, max: 4, step: 0.25, label: 'Exported flight plan table grid width (px)' },

  ownShipColor: { value: '#0b62d6', type: 'color', label: 'Live aircraft color' },
  ownShipHaloColor: { value: '#ffffff', type: 'color', label: 'Live aircraft outline (halo) color' },
  ownShipHaloWidthPx: { value: 3.2, min: 0, max: 10, step: 0.1, label: 'Own aircraft halo width (px)' },
  ownShipStaleAlpha: { value: 0.35, min: 0, max: 1, step: 0.05, label: 'Own aircraft opacity when the fix is stale' },
  ownShipShadowColor: { value: '#000000', type: 'color', label: 'Own aircraft shadow colour' },
  ownShipShadowAlpha: { value: 0.35, min: 0, max: 1, step: 0.05, label: 'Own aircraft shadow opacity' },
  ownShipShadowBlurPx: { value: 4, min: 0, max: 20, step: 0.5, label: 'Own aircraft shadow blur (px)' },
  ownShipShadowOffsetPx: { value: 1.5, min: 0, max: 10, step: 0.5, label: 'Own aircraft shadow drop (px)' },
  measureLineWidthPx: { value: 3, min: 0.5, max: 10, step: 0.5, label: 'Measure line width (px)' },
  measureDashOnPx: { value: 10, min: 0, max: 40, step: 1, label: 'Measure line dash (px)' },
  measureDashOffPx: { value: 6, min: 0, max: 40, step: 1, label: 'Measure line dash gap (px)' },
  measureDotRadiusPx: { value: 6, min: 1, max: 20, step: 0.5, label: 'Measure end dot radius (px)' },
  measureDotRingWidthPx: { value: 2.5, min: 0, max: 8, step: 0.5, label: 'Measure end dot ring width (px)' },
  measureLabelFontPx: { value: 13, min: 8, max: 28, step: 1, label: 'Measure label font (px)' },
  measureLabelLineHeightPx: { value: 17, min: 8, max: 40, step: 1, label: 'Measure label line height (px)' },
  measureLabelPadXPx: { value: 8, min: 0, max: 30, step: 1, label: 'Measure label side padding (px)' },
  measureLabelPadYPx: { value: 5, min: 0, max: 30, step: 1, label: 'Measure label top/bottom padding (px)' },
  measureLabelGapXPx: { value: 12, min: 0, max: 60, step: 1, label: 'Measure label beside the line (px)' },
  measureLabelGapYPx: { value: 10, min: 0, max: 60, step: 1, label: 'Measure label above/below the line (px)' },
  liveHeadingLineAlpha: { value: 0.95, min: 0, max: 1, step: 0.05, label: 'Heading line opacity' },
  liveHeadingTickAlpha: { value: 0.9, min: 0, max: 1, step: 0.05, label: 'Heading line minute-tick opacity' },
  liveHeadingLineColor: { value: '#e53935', type: 'color', label: 'Live heading line color' },
  liveHeadingTextColor: { value: '#ffffff', type: 'color', label: 'Live heading label color' },
  // Distance and time marks sit on the same line and read alike at a glance ("5 nm" / "5 min"
  // are the same shape) -- two colours are what tells them apart without reading them.
  liveHeadingNmTextColor: { value: '#ffffff', type: 'color', label: 'Heading line NM mark color' },
  liveHeadingMinTextColor: { value: '#ffd166', type: 'color', label: 'Heading line minute mark color' },

  profileBgColor: { value: '#1d2733', type: 'color', label: 'Profile background color' },
  profileGridColor: { value: '#7896b4', type: 'color', label: 'Profile grid color' },
  profileAxisColor: { value: '#5a6b7d', type: 'color', label: 'Profile axis color' },
  profileGroundColor: { value: '#3a4654', type: 'color', label: 'Profile ground line color' },
  // Terrain under the profile line, drawn where the plan is read. Sample count
  // is the silhouette's resolution: the shipped grid is ~1.2 km per cell, so past a few
  // hundred samples the extra points redraw the same cell.
  profileTerrainColor: { value: '#6b5a44', type: 'color', label: 'Profile terrain fill' },
  // Terrain shading is about ONE question: does the ground threaten the altitude I am planning
  // to fly? Colouring every hill by height only repeats what the chart underneath already
  // says, in a second brown that hides it. So nothing is painted except the ground that is at
  // or near the planned altitude -- on a normal route that is nothing at all, and where it
  // does paint, it is the part worth looking at.
  terrainTintAlpha: { value: 0.45, min: 0, max: 1, step: 0.05, label: 'Terrain shading opacity' },
  // How much air below the planned altitude still counts as clear, in the terms the VFR rules
  // are written in: 500 ft above the surface outside congested areas, 1000 ft above the
  // highest obstacle within 2000 ft horizontally over congested ones. 500 is the shipped
  // value -- the rule that applies to most of a cross-country leg -- and a pilot flying over
  // built-up ground can set 1000 and see the stricter picture.
  //
  // Deliberately NOT msaBufferFt: that is terrain + 1000 ft for every leg regardless, and
  // using it as the red line flagged routes flown every day -- the LLHZ->LLHA coast run at
  // 1000 ft passes over ~200 ft of ground and came out marked end to end. A warning that
  // fires on the ordinary case is the one nobody reads on the day it matters.
  //
  // The grid's own resolution helps here: each cell carries the MAX elevation over roughly a
  // kilometre, so sampling along the leg approximates "the highest thing within about 2000 ft
  // of track" rather than the elevation of a single point under it.
  terrainWarnClearanceFt: { value: 500, min: 0, max: 3000, step: 50, label: 'Terrain clearance: 500 open / 1000 congested (ft)' },
  terrainAlertColor: { value: '#d7263d', type: 'color', label: 'Terrain at or above the planned altitude' },
  terrainCautionColor: { value: '#e8a33d', type: 'color', label: 'Terrain within the warning clearance below it' },
  // A leg planned below its own safe altitude, and the waypoints at either end of one. Drawn
  // under the route so the line itself stays crisp: this marks the plan, it does not replace it.
  terrainLegWarnWidthPx: { value: 9, min: 2, max: 30, step: 1, label: 'Below-MSA leg casing width (px)' },
  terrainLegWarnAlpha: { value: 0.55, min: 0, max: 1, step: 0.05, label: 'Below-MSA leg casing opacity' },
  terrainWpWarnRingPx: { value: 4, min: 1, max: 20, step: 1, label: 'Below-MSA waypoint ring width (px)' },
  // The tint draws at every zoom the map offers; cells are merged into blocks of at least
  // terrainTintMinCellPx so a zoomed-out view stays cheap and legible instead of vanishing.
  terrainTintMinZoom: { value: 0, min: 0, max: 14, step: 1, label: 'Terrain tint: minimum zoom (0 = always)' },
  terrainTintMinCellPx: { value: 7, min: 2, max: 40, step: 1, label: 'Terrain tint: smallest painted block (px)' },
  profileMsaColor: { value: '#d7263d', type: 'color', label: 'Profile safe-altitude line' },
  profileTerrainSamples: { value: 240, min: 40, max: 1000, step: 20, label: 'Profile terrain samples' },
  profileHeadroomFt: { value: 400, min: 0, max: 5000, step: 100, label: 'Profile headroom above terrain (ft)' },
  profileTextColor: { value: '#8aa0b4', type: 'color', label: 'Profile axis text color' },
  profileNmTextColor: { value: '#cdd8e3', type: 'color', label: 'Profile NM text color' },
  profileTimeTextColor: { value: '#7fa8d0', type: 'color', label: 'Profile time text color' },
  profileAreaColor: { value: '#5096e6', type: 'color', label: 'Profile area color' },
  profileLineColor: { value: '#5a96e6', type: 'color', label: 'Profile line color' },
  profileTocColor: { value: '#2e9e4f', type: 'color', label: 'TOC marker color' },
  profileMarkerHaloColor: { value: '#ffffff', type: 'color', label: 'TOC halo color' },

  sigmetTurbColor: { value: '#e67e22', type: 'color', label: 'SIGMET turbulence color' },
  sigmetIceColor: { value: '#1ba1e2', type: 'color', label: 'SIGMET icing color' },
  sigmetMtwColor: { value: '#8e44ad', type: 'color', label: 'SIGMET mountain wave color' },
  sigmetVaColor: { value: '#7f5539', type: 'color', label: 'SIGMET volcanic ash color' },
  sigmetDustColor: { value: '#b8860b', type: 'color', label: 'SIGMET dust/sand color' },
  sigmetTcColor: { value: '#c2185b', type: 'color', label: 'SIGMET cyclone color' },
  sigmetDefaultColor: { value: '#dd1111', type: 'color', label: 'SIGMET default/TS color' },
  sigmetFillAlpha: { value: 0.16, min: 0, max: 1, step: 0.02, label: 'SIGMET area fill opacity (0-1)' },
  sigmetLineWidthPx: { value: 2, min: 0.25, max: 10, step: 0.25, label: 'SIGMET outline width (px)' },
  sigmetDashOnPx: { value: 8, min: 1, max: 60, step: 1, label: 'SIGMET dash on (px)' },
  sigmetDashOffPx: { value: 5, min: 0, max: 60, step: 1, label: 'SIGMET dash gap (px)' },
  sigmetLabelFontPx: { value: 12, min: 6, max: 32, step: 1, label: 'SIGMET label font (px)' },
  airmetColor: { value: '#6b8e23', type: 'color', label: 'AIRMET area color' },
  airmetDotPx: { value: 2, min: 0, max: 20, step: 0.5, label: 'AIRMET outline dot length (px)' },
  lsaLineWidthPx: { value: 2, min: 0.25, max: 10, step: 0.25, label: 'LSA bubble outline width (px)' },
  lsaLabelFontPx: { value: 15, min: 8, max: 28, step: 1, label: 'LSA bubble name font size (px)' },
  lsaMetaFontPx: { value: 12, min: 6, max: 22, step: 1, label: 'LSA bubble alt/hours font size (px)' },
  lsaLabelMinZoom: { value: 10, min: 5, max: 16, step: 1, label: 'LSA bubble labels visible from zoom' },
  lsaAreaFillColor: { value: '#3ca03c', type: 'color', label: 'LSA bubble fill colour' },
  lsaAreaFillAlpha: { value: 0.15, min: 0, max: 1, step: 0.05, label: 'LSA bubble fill opacity' },
  lsaWeekendFillColor: { value: '#c9b28a', type: 'color', label: 'LSA bubble fill colour, weekend-only' },
  lsaWeekendFillAlpha: { value: 0.35, min: 0, max: 1, step: 0.05, label: 'LSA bubble fill opacity, weekend-only' },
  lsaHighlightFillAlpha: { value: 0.22, min: 0, max: 1, step: 0.02, label: 'LSA bubble fill opacity when highlighted' },
  lsaLegendFillAlpha: { value: 0.25, min: 0, max: 1, step: 0.05, label: 'LSA legend swatch fill opacity' },
  lsaLegendWeekendFillAlpha: { value: 0.55, min: 0, max: 1, step: 0.05, label: 'LSA legend swatch fill opacity, weekend-only' },
  lsaLegendLineWidthPx: { value: 1.6, min: 0.5, max: 5, step: 0.1, label: 'LSA legend swatch outline width (px)' },
  lsaHighlightWidthPx: { value: 4, min: 0.5, max: 12, step: 0.5, label: 'LSA bubble highlight width (px)' },
  notamColor: { value: '#c026d3', type: 'color', label: 'NOTAM area color' },
  notamFillAlpha: { value: 0.14, min: 0, max: 1, step: 0.02, label: 'NOTAM area fill opacity (0-1)' },
  notamLineWidthPx: { value: 2, min: 0.5, max: 5, step: 0.5, label: 'NOTAM area line width (px)' },
  notamRouteWidthPx: { value: 3, min: 1, max: 6, step: 0.5, label: 'NOTAM closed-route line width (px)' },
  notamDivertColor: { value: '#0891b2', type: 'color', label: 'NOTAM diverted-route color' },
  notamDashOnPx: { value: 6, min: 0, max: 30, step: 1, label: 'NOTAM area outline dash (px)' },
  notamDashOffPx: { value: 4, min: 0, max: 30, step: 1, label: 'NOTAM area outline dash gap (px)' },
  notamDivertDashOnPx: { value: 4, min: 0, max: 30, step: 1, label: 'NOTAM diverted route dash (px)' },
  notamDivertDashOffPx: { value: 6, min: 0, max: 30, step: 1, label: 'NOTAM diverted route dash gap (px)' },
  notamClosureDashOnPx: { value: 10, min: 0, max: 40, step: 1, label: 'NOTAM route closure dash (px)' },
  notamClosureDashOffPx: { value: 5, min: 0, max: 40, step: 1, label: 'NOTAM route closure dash gap (px)' },
  notamClosureExtraWidthPx: { value: 1, min: 0, max: 6, step: 0.5, label: 'NOTAM route closure: width over the outline (px)' },
  notamBadgeOffsetPx: { value: 14, min: 0, max: 40, step: 1, label: 'NOTAM count badge below the airfield (px)' },
  notamBadgeRadiusPx: { value: 9, min: 3, max: 24, step: 0.5, label: 'NOTAM count badge radius (px)' },
  notamComingGapPx: { value: 1, min: 0, max: 20, step: 0.5, label: 'Gap between the NOTAM badge and the (n) of upcoming ones (px)' },
  notamBadgeFillAlpha: { value: 0.92, min: 0, max: 1, step: 0.02, label: 'NOTAM count badge opacity' },
  notamBadgeRingWidthPx: { value: 1.5, min: 0, max: 5, step: 0.5, label: 'NOTAM count badge ring width (px)' },
  notamBadgeFlashRadiusPx: { value: 15, min: 4, max: 40, step: 0.5, label: 'NOTAM badge flash halo radius (px)' },
  notamBadgeFlashWidthPx: { value: 4, min: 0, max: 12, step: 0.5, label: 'NOTAM badge flash halo width (px)' },

  // Every overlay plate laid over the chart -- the airfield plates and the annex layers in
  // Extra layers (circuit, training, CVFR, helicopter, comm-failure joining) -- is drawn at
  // this opacity. One slider drives them all, so one default sits behind it; it was six copies
  // of the same hard-coded 0.6 with no way to change it short of editing the source.
  overlayOpacity: { value: 0.8, min: 0.2, max: 1, step: 0.05, label: 'Overlay plate opacity' },
  wxOpacity: { value: 0.6, min: 0.2, max: 1, step: 0.05, label: 'Weather-chart overlays opacity (wind/temperature and SIGWX; no slider in the menu)' },
  imsPwxOpacity: { value: 0.6, min: 0.2, max: 1, step: 0.05, label: 'IMS PWX overlay default opacity' },
  imsPwxLatOffset: { value: 0.005, min: -0.5, max: 0.5, step: 0.005, label: 'IMS PWX overlay latitude nudge (°)' },
  imsPwxLngOffset: { value: -0.015, min: -0.5, max: 0.5, step: 0.005, label: 'IMS PWX overlay longitude nudge (°)' },
  imsPwxLatScale: { value: 0.98, min: 0.8, max: 1.2, step: 0.005, label: 'IMS PWX overlay vertical zoom' },
  imsPwxLngScale: { value: 1.02, min: 0.8, max: 1.2, step: 0.005, label: 'IMS PWX overlay horizontal zoom' },
  imsPwxRotationDeg: { value: -0.5, min: -15, max: 15, step: 0.1, label: 'IMS PWX overlay rotation (°)' },
  imsPwxDarkBackdropAlpha: { value: 0.6, min: 0, max: 1, step: 0.05, label: 'IMS PWX dark-mode footer backdrop (white, 0 = off)' },
  imsPwxBackdropBandPct: { value: 6, min: 0, max: 50, step: 1, label: 'IMS PWX footer backdrop band (% of image height)' },
  sigwxLatOffset: { value: -0.03, min: -2, max: 2, step: 0.01, label: 'SIGWX overlay latitude nudge (°)' },
  sigwxLngOffset: { value: 0, min: -2, max: 2, step: 0.01, label: 'SIGWX overlay longitude nudge (°)' },
  sigwxLatScale: { value: 1, min: 0.7, max: 1.3, step: 0.005, label: 'SIGWX overlay vertical zoom' },
  sigwxLngScale: { value: 1.02, min: 0.7, max: 1.3, step: 0.005, label: 'SIGWX overlay horizontal zoom' },
  sigwxRotationDeg: { value: 0, min: -45, max: 45, step: 0.1, label: 'SIGWX overlay rotation (°)' },
  sigwxOpacity: { value: 0.55, min: 0.2, max: 1, step: 0.05, label: 'SIGWX overlay default opacity' },
  sigwxWhiteKnockout: { value: 170, min: 120, max: 256, step: 1, label: 'SIGWX map-panel knockout lightness (drops paper+terrain so the base layer shows; 256 = off)' },
  sigwxKnockoutSat: { value: 45, min: 0, max: 120, step: 1, label: 'SIGWX map-panel knockout max saturation (keeps coloured hazard areas)' },
  sigwxCoastWidthPx: { value: 0, min: 0, max: 6, step: 1, label: 'SIGWX coastline width (px; 0 = off, the default, and re-strokes the sea/land boundary the knockout erases)' },
  sigwxCoastColor: { value: '#1d4e89', type: 'color', label: 'SIGWX coastline color' },
  sigwxCoastAlpha: { value: 0.9, min: 0, max: 1, step: 0.05, label: 'SIGWX coastline opacity (0-1)' },
  sigwxTblLatOffset: { value: 0, min: -3, max: 3, step: 0.02, label: 'SIGWX table latitude nudge (°) (old table; no longer used by the legend)' },
  sigwxTblLngOffset: { value: 0, min: -4, max: 6, step: 0.02, label: 'SIGWX table longitude nudge (°) (old table; no longer used by the legend)' },
  sigwxTblScale: { value: 1, min: 0.4, max: 2, step: 0.02, label: 'SIGWX table size (old table; no longer used by the legend)' },
  sigwxTblOpacity: { value: 0.92, min: 0.2, max: 1, step: 0.05, label: 'SIGWX table opacity' },
  sigwxLegendTopLat: { value: 33, min: 27, max: 37, step: 0.1, label: 'SIGWX legend: top edge (°N)' },
  sigwxLegendWestLng: { value: 36, min: 30, max: 45, step: 0.1, label: 'SIGWX legend: west edge (°E)' },
  sigwxLegendWidthDeg: { value: 3.5, min: 0.5, max: 10, step: 0.1, label: 'SIGWX legend: width (° of longitude)' },
  sigwxLegendStepDeg: { value: 90, min: 0, max: 180, step: 1, label: 'SIGWX legend: turns back in steps of (°; 0 = turns with the map)' },
  sigwxLegendGapPct: { value: 1.6, min: 0, max: 10, step: 0.1, label: 'SIGWX legend: gap left where blank paper is cut (% of height)' },
  sigwxLegendSquare: { value: true, type: 'bool', label: 'SIGWX legend: a square (off: as tall as its content)' },
  sigwxPaperColor: { value: '#ffffff', type: 'color', label: 'SIGWX legend paper colour' },

  windFieldDefaultAltFt: { value: 1500, min: 1000, max: 5000, step: 500, label: 'Wind field default altitude (ft)' },
  windFieldDefaultOpacity: { value: 0.7, min: 0.2, max: 1, step: 0.05, label: 'Wind field default opacity' },
  windFieldGridDeg: { value: 0.25, min: 0.1, max: 1, step: 0.05, label: 'Wind field grid spacing (°)' },
  // The wind field follows the map anywhere on earth (Open-Meteo is global), about this many
  // grid points per view; off, it keeps to the fixed box over Israel (windFieldWest/East/...).
  windFieldFollowMap: { value: true, type: 'bool', label: 'Wind field: follow the map (anywhere), not the Israel box' },
  windFieldMaxPoints: { value: 200, min: 50, max: 600, step: 10, label: 'Wind field: grid points per view (about)' },
  windFieldWest: { value: 34.2, min: 33, max: 37, step: 0.05, label: 'Wind field grid west (°)' },
  windFieldEast: { value: 35.95, min: 33, max: 37, step: 0.05, label: 'Wind field grid east (°)' },
  windFieldSouth: { value: 29.45, min: 28, max: 34, step: 0.05, label: 'Wind field grid south (°)' },
  windFieldNorth: { value: 33.45, min: 28, max: 34, step: 0.05, label: 'Wind field grid north (°)' },
  windFieldVelocityScale: { value: 0.028, min: 0.005, max: 0.08, step: 0.001, label: 'Wind field particle speed scale' },
  windFieldParticleAge: { value: 80, min: 20, max: 200, step: 5, label: 'Wind field particle age (frames)' },
  windFieldParticleMultiplier: { value: 0.0032, min: 0.0005, max: 0.01, step: 0.0001, label: 'Wind field particle density' },
  windFieldLineWidth: { value: 1.8, min: 0.5, max: 4, step: 0.1, label: 'Wind field particle line width' },
  windFieldMaxVelocity: { value: 24, min: 5, max: 60, step: 1, label: 'Wind field max velocity (m/s)' },
  windFieldFrameRate: { value: 22, min: 10, max: 60, step: 1, label: 'Wind field frame rate (fps)' },
  windFieldMinVelocity: { value: 0, min: 0, max: 20, step: 1, label: 'Wind field min velocity (m/s)' },
  windFieldHoursAhead: { value: 24, min: 1, max: 48, step: 1, label: 'Wind field forecast slider range (h)' },
  windFieldForecastDays: { value: 2, min: 1, max: 7, step: 1, label: 'Wind field forecast fetch days' },
  // Airfield surface-wind barbs. The barb is a standard met symbol, so its proportions are
  // conventional rather than free -- these exist to make it legible on a phone in daylight,
  // not to redesign it.
  afWindBarbLenPx: { value: 26, min: 10, max: 60, step: 1, label: 'Airfield wind barb shaft length (px)' },
  afWindBarbTickPx: { value: 9, min: 3, max: 20, step: 0.5, label: 'Airfield wind barb feather length (px)' },
  afWindBarbTickGapPx: { value: 4.5, min: 2, max: 12, step: 0.5, label: 'Airfield wind barb feather spacing (px)' },
  afWindBarbWidthPx: { value: 1.6, min: 0.5, max: 5, step: 0.1, label: 'Airfield wind barb line width (px)' },
  afWindCalmRadiusPx: { value: 4, min: 2, max: 12, step: 0.5, label: 'Airfield wind calm ring radius (px)' },
  afWindBarbColor: { value: '#0b6fb8', type: 'color', label: 'Airfield wind barb colour' },
  afWindOffsetPx: { value: 12, min: 0, max: 40, step: 1, label: 'Airfield wind label offset from marker (px)' },
  afWindStartGapPx: { value: 7, min: 0, max: 30, step: 1, label: 'Airfield wind barb gap from marker (px)' },
  afWindBarbHaloPx: { value: 2.6, min: 0, max: 8, step: 0.2, label: 'Airfield wind barb halo (px)' },
  afWindLabelFontPx: { value: 11, min: 7, max: 20, step: 1, label: 'Airfield wind label font (px)' },
  afWindLabelHaloPx: { value: 3, min: 0, max: 8, step: 0.5, label: 'Airfield wind label halo (px)' },
  afWindMinZoom: { value: 9, min: 4, max: 15, step: 1, label: 'Airfield wind barb min zoom' },
  afWindLabelMinZoom: { value: 10, min: 5, max: 15, step: 1, label: 'Airfield wind label min zoom' },
  afWindGustDeltaKt: { value: 5, min: 1, max: 20, step: 1, label: 'Airfield wind: show gust when it exceeds mean by (kt)' },
  afWindRunwayMinKt: { value: 3, min: 0, max: 20, step: 1, label: 'Airfield wind: runway components need at least (kt)' },
  afWindCalmMaxKt: { value: 2, min: 0, max: 10, step: 1, label: 'Airfield wind: at or below this is calm (kt)' },
  afWindCrossDeadbandKt: { value: 0.5, min: 0, max: 5, step: 0.1, label: 'Airfield wind: crosswind below this names no side (kt)' },
  afWindCacheMin: { value: 30, min: 1, max: 240, step: 1, label: 'Airfield wind: keep a fetched forecast for (min)' },
  afWindForecastDays: { value: 2, min: 1, max: 7, step: 1, label: 'Airfield wind forecast fetch days' },
  afWindSampleToleranceMin: { value: 90, min: 15, max: 360, step: 15, label: 'Airfield wind: draw nothing past the forecast by (min)' },
  // Barb feather proportions, as multiples of the feather spacing. The 5/10/50 kt meanings
  // are the met convention and are deliberately NOT tunable -- a barb whose ticks mean
  // something else is not a barb. These only govern how it is drawn.
  afWindPennantWidthFactor: { value: 1.6, min: 0.5, max: 4, step: 0.1, label: 'Airfield wind pennant width (× feather spacing)' },
  afWindPennantGapFactor: { value: 0.4, min: 0, max: 3, step: 0.1, label: 'Airfield wind gap after a pennant (× feather spacing)' },
  afWindFullTickSlantFactor: { value: 0.9, min: 0, max: 3, step: 0.05, label: 'Airfield wind full-feather slant (× feather spacing)' },
  afWindHalfTickSlantFactor: { value: 0.45, min: 0, max: 3, step: 0.05, label: 'Airfield wind half-feather slant (× feather spacing)' },
  afWindHalfTickLenFactor: { value: 0.5, min: 0.1, max: 1, step: 0.05, label: 'Airfield wind half-feather length (× full feather)' },
  // Measured against modelled. The five fields that publish a METAR draw their own report
  // at live time, solid; every forecast barb is dashed.
  afWindObsColor: { value: '#0b6fb8', type: 'color', label: 'Airfield wind reported-barb colour' },
  afWindModelDashPx: { value: 3, min: 1, max: 12, step: 0.5, label: 'Airfield wind forecast dash length (px)' },
  afWindModelGapPx: { value: 2.5, min: 0.5, max: 12, step: 0.5, label: 'Airfield wind forecast dash gap (px)' },
  afWindModelLabelAlpha: { value: 0.75, min: 0.2, max: 1, step: 0.05, label: 'Airfield wind forecast label opacity' },
  afWindObsMaxAgeMin: { value: 0, min: 0, max: 360, step: 5, label: 'Airfield wind: reported wind counts as current for (min, 0 = follow the weather setting)' },
  featureAirfieldWind: { value: true, type: 'bool', label: 'Feature: airfield surface-wind barbs' },
  // Airfield cloud ceiling + VFR look. Bands are ceiling AGL against the CVFR 1,000 ft rule.
  afCeilingOkFtAgl: { value: 1500, min: 500, max: 5000, step: 100, label: 'Airfield ceiling: at/above this is "likely OK" (ft AGL)' },
  afCeilingMarginFtAgl: { value: 1000, min: 300, max: 4000, step: 100, label: 'Airfield ceiling: at/above this is "marginal", below it is "below CVFR minima" (ft AGL)' },
  afCeilingCtrBelowFtAgl: { value: 1500, min: 500, max: 4000, step: 100, label: 'Airfield ceiling in a control zone: below this the field is "below" (AIP ENR 1.2: 1,500 ft) (ft AGL)' },
  afCeilingCtrMarginFtAgl: { value: 1700, min: 600, max: 5000, step: 100, label: 'Airfield ceiling in a control zone: below this (but at/above the 1,500 ft floor) is "marginal" (ft AGL)' },
  afCeilingDotRingWidthPx: { value: 1.4, min: 0.5, max: 4, step: 0.1, label: 'Airfield ceiling: no-data dot ring width (px)' },
  afCeilingCoverPct: { value: 62, min: 25, max: 100, step: 1, label: 'Airfield ceiling: low-cloud cover that counts as a ceiling (%)' },
  afCeilingSampleToleranceMin: { value: 90, min: 15, max: 360, step: 15, label: 'Airfield ceiling: draw nothing past the forecast by (min)' },
  afCeilingObsMaxAgeMin: { value: 0, min: 0, max: 360, step: 5, label: 'Airfield ceiling: reported ceiling counts as current for (min, 0 = follow the weather setting)' },
  afCeilingMinZoom: { value: 8, min: 3, max: 14, step: 1, label: 'Airfield ceiling: least zoom to draw the dot' },
  afCeilingDotRadiusPx: { value: 4, min: 1, max: 12, step: 0.5, label: 'Airfield ceiling dot radius (px)' },
  afCeilingDotOffsetPx: { value: 11, min: 0, max: 40, step: 1, label: 'Airfield ceiling dot offset from the triangle (px)' },
  afCeilingDotOk: { value: '#2e9b4f', type: 'color', label: 'Airfield ceiling dot: likely OK' },
  afCeilingDotMarginal: { value: '#d9951f', type: 'color', label: 'Airfield ceiling dot: marginal' },
  afCeilingDotBelow: { value: '#cc3b36', type: 'color', label: 'Airfield ceiling dot: below CVFR minima' },
  afCeilingDotNoData: { value: '#8a8a8a', type: 'color', label: 'Airfield ceiling dot: no data' },
  featureAirfieldCeiling: { value: true, type: 'bool', label: 'Feature: airfield cloud ceiling + VFR look' },
  featureSurfaceWx: { value: true, type: 'bool', label: 'Feature: surface weather grid (dew point, temperature, MSL pressure, cloud base)' },
  swxDotRingWidthPx: { value: 1.5, min: 0, max: 5, step: 0.5, label: 'Surface weather dot ring width (px)' },
  swxMinZoom: { value: 7, min: 3, max: 14, step: 1, label: 'Surface weather: least zoom to draw' },
  swxDotRadiusPx: { value: 4.5, min: 1, max: 15, step: 0.5, label: 'Surface weather: dot radius (px)' },
  swxLabelFontPx: { value: 12, min: 6, max: 28, step: 1, label: 'Surface weather: label font (px)' },
  swxLabelHaloPx: { value: 3, min: 0, max: 8, step: 0.5, label: 'Surface weather: label halo width (px)' },
  swxStationGapPx: { value: 8, min: 0, max: 30, step: 1, label: 'Surface weather: station plot: temperature/dew point above/below the dot (px)' },
  swxMinSpacingPx: { value: 46, min: 10, max: 200, step: 1, label: 'Surface weather: least room between points (px)' },
  swxStationSpacingFactor: { value: 0.8, min: 0.2, max: 3, step: 0.05, label: 'Surface weather: station plot spacing factor' },
  swxTempColor: { value: '#9a3d00', type: 'color', label: 'Surface weather: temperature colour' },
  swxWarnColor: { value: '#c62828', type: 'color', label: 'Surface weather: warning colour' },
  swxCautionColor: { value: '#b45309', type: 'color', label: 'Surface weather: caution colour' },
  swxQuietColor: { value: '#1f4e79', type: 'color', label: 'Surface weather: no-concern colour' },
  swxSpreadWarnC: { value: 2, min: 0, max: 10, step: 0.5, label: 'Surface weather: spread at or under this is a warning (°C)' },
  swxSpreadCautionC: { value: 4, min: 0, max: 15, step: 0.5, label: 'Surface weather: spread at or under this is a caution (°C)' },
  swxBaseFtPerC: { value: 400, min: 100, max: 600, step: 10, label: 'Surface weather: cloud base per °C of spread (ft)' },
  swxBaseWarnFt: { value: 1000, min: 0, max: 5000, step: 100, label: 'Surface weather: cloud base at or under this is a warning (ft)' },
  swxBaseCautionFt: { value: 2000, min: 0, max: 8000, step: 100, label: 'Surface weather: cloud base at or under this is a caution (ft)' },
  swxIsobarColor: { value: '#5b2a86', type: 'color', label: 'Surface weather: isobar colour' },
  swxIsobarWidthPx: { value: 1.6, min: 0.5, max: 6, step: 0.1, label: 'Surface weather: isobar width (px)' },
  swxIsobarMinLines: { value: 3, min: 1, max: 20, step: 1, label: 'Surface weather: least isobars to draw' },
  swxCentreFontPx: { value: 18, min: 8, max: 40, step: 1, label: 'Surface weather: H / L font (px)' },
  swxHighColor: { value: '#1f4e79', type: 'color', label: 'Surface weather: high-pressure centre colour' },
  swxLowColor: { value: '#c62828', type: 'color', label: 'Surface weather: low-pressure centre colour' },
  swxCentreRadiusSteps: { value: 2, min: 1, max: 8, step: 1, label: 'Surface weather: H / L search radius (grid steps)' },
  swxCentreMinHpa: { value: 1.5, min: 0, max: 10, step: 0.1, label: 'Surface weather: H / L least pressure difference (hPa)' },
  swxGridSouth: { value: 29.4, min: -90, max: 90, step: 0.1, label: 'Surface weather: grid south edge (°)' },
  swxGridNorth: { value: 33.4, min: -90, max: 90, step: 0.1, label: 'Surface weather: grid north edge (°)' },
  swxGridWest: { value: 34.2, min: -180, max: 180, step: 0.1, label: 'Surface weather: grid west edge (°)' },
  swxGridEast: { value: 35.9, min: -180, max: 180, step: 0.1, label: 'Surface weather: grid east edge (°)' },
  swxGridStepDeg: { value: 0.25, min: 0.05, max: 2, step: 0.05, label: 'Surface weather: grid step (°)' },
  swxCacheMin: { value: 60, min: 1, max: 720, step: 1, label: 'Surface weather: forecast cache (min)' },
  swxForecastDays: { value: 2, min: 1, max: 16, step: 1, label: 'Surface weather: forecast days' },
  swxSampleToleranceMin: { value: 90, min: 0, max: 360, step: 5, label: 'Surface weather: time tolerance for a sample (min)' },
  swxRetryMin: { value: 5, min: 1, max: 120, step: 1, label: 'Surface weather: retry after a failed fetch (min)' },
  featureMapClock: { value: true, type: 'bool', label: 'Feature: the look-ahead clock on the map' },
  // routecheck.js gates the whole feature on this. It was read from the first commit and
  // never registered, so tune() answered undefined: the guard reads `!== false`, so the
  // feature was permanently on, the gist had no way to withdraw it, and it appeared nowhere
  // in ?tune. Every other feature flag here is registered, which is what makes the removal
  // the gist's to make.
  featureRouteCheck: { value: true, type: 'bool',
    label: 'Feature: check the route against airspace, NOTAMs and the weather' },
  hideIdleMapClockOnPhone: { value: true, type: 'bool', label: 'Phone: take the map clock away when nothing answers to it' },
  hideMapClockWhileLive: { value: true, type: 'bool', label: 'Hide the map clock while a position is live' },
  mapClockHoursAhead: { value: 24, min: 1, max: 48, step: 1, label: 'Map clock range (h ahead)' },

  liveAircraftRadiusPx: { value: 12, min: 6, max: 48, step: 1, label: 'Live aircraft size (px)' },
  liveHeadingLineWidthPx: { value: 2, min: 0.5, max: 6, step: 0.5, label: 'Live heading line width (px)' },
  liveHeadingDashPx: { value: 9, min: 1, max: 30, step: 1, label: 'Live heading dash length (px)' },
  liveHeadingDashGapPx: { value: 6, min: 0, max: 30, step: 1, label: 'Live heading dash gap (px)' },
  liveHeadingTickPx: { value: 7, min: 2, max: 20, step: 1, label: 'Live heading tick length (px)' },
  liveHeadingLabelPx: { value: 11, min: 7, max: 24, step: 1, label: 'Live heading label size (px)' },
  liveHeadingLabelGapPx: { value: 6, min: 0, max: 20, step: 1, label: 'Live heading label gap (px)' },
  gotoMarkerColor: { value: '#c0392b', type: 'color', label: 'Go-to marker outline' },
  gotoMarkerFillColor: { value: '#e74c3c', type: 'color', label: 'Go-to marker fill' },
  gotoMarkerRadiusPx: { value: 7, min: 2, max: 24, step: 1, label: 'Go-to marker radius (px)' },
  gotoMarkerWeightPx: { value: 2, min: 0.5, max: 8, step: 0.5, label: 'Go-to marker stroke width (px)' },
  gotoMarkerFillAlpha: { value: 0.85, min: 0, max: 1, step: 0.05, label: 'Go-to marker fill opacity' },
  altPairFocusLineAlpha: { value: 0.95, min: 0, max: 1, step: 0.05, label: 'Alt-pair focus line opacity' },
  altPairFocusDotAlpha: { value: 0.95, min: 0, max: 1, step: 0.05, label: 'Alt-pair focus dot opacity' },
  satellitePreviewWidthPx: { value: 214, min: 120, max: 480, step: 2, label: 'Satellite preview width (px)' },
  satellitePreviewHeightPx: { value: 118, min: 80, max: 360, step: 2, label: 'Satellite preview height (px)' },
  satellitePreviewMaxWidthPx: { value: 480, min: 120, max: 720, step: 2, label: 'Inspector satellite preview: widest it grows to fill the panel (px)' },
  satelliteMarkerRadiusPx: { value: 7, min: 2, max: 24, step: 1, label: 'Satellite marker radius (px)' },
  satelliteMarkerColor: { value: '#ffda4c', type: 'color', label: 'Satellite marker color' },
  satelliteMarkerWeightPx: { value: 2, min: 0.5, max: 8, step: 0.5, label: 'Satellite marker stroke width (px)' },
  satelliteMarkerAlpha: { value: 0.96, min: 0, max: 1, step: 0.02, label: 'Satellite marker opacity' },
  profileAxisHeightPx: { value: 30, min: 12, max: 80, step: 1, label: 'Vertical profile axis height (px)' },
  profileYPadPx: { value: 34, min: 8, max: 80, step: 1, label: 'Vertical profile side padding (px)' },
  profileFontPx: { value: 8, min: 5, max: 20, step: 1, label: 'Profile: label font (px)' },
  profileSmallFontPx: { value: 7, min: 4, max: 18, step: 1, label: 'Profile: small label font: time, waypoint id, units (px)' },
  profileBadgeFontPx: { value: 9, min: 5, max: 20, step: 1, label: 'Profile: TOC / no-altitude caption font (px)' },
  profileMessageFontPx: { value: 10, min: 6, max: 24, step: 1, label: 'Profile: message font, e.g. no altitude recorded (px)' },
  profileGridAlpha: { value: 0.16, min: 0, max: 1, step: 0.01, label: 'Profile: altitude grid opacity' },
  profileGridXAlpha: { value: 0.18, min: 0, max: 1, step: 0.01, label: 'Profile: distance grid opacity' },
  profileGridWidthPx: { value: 1, min: 0.5, max: 4, step: 0.5, label: 'Profile: grid, ground and tick line width (px)' },
  profileTerrainAlpha: { value: 0.85, min: 0, max: 1, step: 0.05, label: 'Profile: terrain fill opacity' },
  profileAreaAlpha: { value: 0.2, min: 0, max: 1, step: 0.05, label: 'Profile: area under the altitude line opacity' },
  profileMsaAlpha: { value: 0.9, min: 0, max: 1, step: 0.05, label: 'Profile: safe-altitude line opacity' },
  profileMsaWidthPx: { value: 1, min: 0.5, max: 5, step: 0.5, label: 'Profile: safe-altitude line width (px)' },
  profileMsaDashOnPx: { value: 4, min: 0, max: 30, step: 1, label: 'Profile: safe-altitude dash (px)' },
  profileMsaDashOffPx: { value: 3, min: 0, max: 30, step: 1, label: 'Profile: safe-altitude dash gap (px)' },
  profileLineWidthPx: { value: 2, min: 0.5, max: 6, step: 0.5, label: 'Profile: altitude line width (px)' },
  profileAssumedDashOnPx: { value: 5, min: 0, max: 30, step: 1, label: 'Profile: assumed-altitude dash (px)' },
  profileAssumedDashOffPx: { value: 4, min: 0, max: 30, step: 1, label: 'Profile: assumed-altitude dash gap (px)' },
  profilePlanWidthPx: { value: 1.5, min: 0.5, max: 5, step: 0.5, label: 'Profile: planned line width on a recorded flight (px)' },
  profilePlanDashOnPx: { value: 6, min: 0, max: 30, step: 1, label: 'Profile: planned line dash (px)' },
  profilePlanDashOffPx: { value: 4, min: 0, max: 30, step: 1, label: 'Profile: planned line dash gap (px)' },
  profileSpeedWidthPx: { value: 1.5, min: 0.5, max: 5, step: 0.5, label: 'Profile: speed line width (px)' },
  profileSpeedDashOnPx: { value: 3, min: 0, max: 30, step: 1, label: 'Profile: speed line dash (px)' },
  profileSpeedDashOffPx: { value: 3, min: 0, max: 30, step: 1, label: 'Profile: speed line dash gap (px)' },
  profileNoteBgAlpha: { value: 0.82, min: 0, max: 1, step: 0.02, label: 'Profile: no-altitude caption backdrop opacity' },
  profileNoteBgHeightPx: { value: 12, min: 6, max: 30, step: 1, label: 'Profile: no-altitude caption backdrop height (px)' },
  profileTocDotRadiusPx: { value: 3, min: 1, max: 10, step: 0.5, label: 'Profile: TOC dot radius (px)' },
  profileTocLabelGapPx: { value: 6, min: 0, max: 20, step: 1, label: 'Profile: TOC label above its dot (px)' },
  profileTocTickLenPx: { value: 3.5, min: 0, max: 12, step: 0.5, label: 'Profile: TOC axis tick length (px)' },
  profileTickLenPx: { value: 3, min: 0, max: 12, step: 0.5, label: 'Profile: distance axis tick length (px)' },
  profileAxisRow1Px: { value: 4, min: 0, max: 30, step: 1, label: 'Profile: axis first row (NM) below the plot (px)' },
  profileAxisRow2Px: { value: 13, min: 0, max: 40, step: 1, label: 'Profile: axis second row (time) below the plot (px)' },
  profileAxisRow3Px: { value: 22, min: 0, max: 50, step: 1, label: 'Profile: axis third row (waypoint id) below the plot (px)' },
  profileWpIdMinGapPx: { value: 22, min: 0, max: 80, step: 1, label: 'Profile: least room between ticks to print waypoint ids (px)' },
  profileLabelGapPx: { value: 3, min: 0, max: 20, step: 1, label: 'Profile: altitude labels left of the plot (px)' },
  profileCaptionInsetPx: { value: 2, min: 0, max: 20, step: 1, label: 'Profile: unit captions inset from the edge (px)' },
  profileSpeedLabelInsetPx: { value: 14, min: 0, max: 40, step: 1, label: 'Profile: speed axis labels inset from the right (px)' },
  profileLegendRightInsetPx: { value: 16, min: 0, max: 60, step: 1, label: 'Profile: key: room kept clear on the right (px)' },
  profileLegendSwatchPx: { value: 12, min: 4, max: 40, step: 1, label: 'Profile: key swatch length (px)' },
  profileLegendGapPx: { value: 5, min: 0, max: 20, step: 1, label: 'Profile: key: swatch to text (px)' },
  profileLegendPadPx: { value: 10, min: 0, max: 40, step: 1, label: 'Profile: key: between entries (px)' },
  profileMarkerRadiusPx: { value: 4, min: 1, max: 12, step: 0.5, label: 'Map TOC marker radius (px)' },
  profileMarkerRingWidthPx: { value: 1.5, min: 0, max: 5, step: 0.5, label: 'Map TOC marker ring width (px)' },
  profileMarkerFontPx: { value: 11, min: 6, max: 24, step: 1, label: 'Map TOC label font (px)' },
  profileMarkerTextHaloPx: { value: 3, min: 0, max: 8, step: 0.5, label: 'Map TOC label halo width (px)' },
  profileMarkerHaloAlpha: { value: 0.9, min: 0, max: 1, step: 0.05, label: 'Map TOC label halo opacity' },
  profileMarkerLabelGapPx: { value: 7, min: 0, max: 30, step: 1, label: 'Map TOC label right of the marker (px)' },
  airfieldLabelMinZoom: { value: 10, min: 5, max: 16, step: 1, label: 'Airfield label min zoom' },
  navWpLabelMinZoom: { value: 10, min: 5, max: 16, step: 1, label: 'Nav-waypoint label min zoom' },
  vorLabelMinZoom: { value: 10, min: 5, max: 16, step: 1, label: 'VOR label min zoom' },
  windDir: { value: 0, min: 0, max: 360, step: 5, label: 'Default wind direction (°true FROM)' },
  windSpeed: { value: 0, min: 0, max: 200, step: 1, label: 'Default wind speed (kt; 0 = calm)' },

  vorMarkerRadiusPx: { value: 9, min: 3, max: 30, step: 0.5, label: 'VOR marker radius (px)' },
  vorMarkerWidthPx: { value: 2, min: 0.25, max: 8, step: 0.25, label: 'VOR marker stroke width (px)' },
  vorMarkerColor: { value: '#127a7a', type: 'color', label: 'VOR marker color' },
  vorSelectedColor: { value: '#e67e22', type: 'color', label: 'VOR selected (reference) color' },
  vorSelectedColor2: { value: '#8e44ad', type: 'color', label: 'VOR 2 selected (reference) color' },
  vorLabelFontPx: { value: 10, min: 4, max: 28, step: 1, label: 'VOR label text size (px)' },
  vorRangeRingLabelAlpha: { value: 1, min: 0, max: 1, step: 0.05, label: 'VOR range ring label opacity' },
  reportBadgeRadiusPx: { value: 7, min: 3, max: 20, step: 0.5, label: 'Compulsory-report badge (▲) radius (px)' },
  reportBadgeOffsetPx: { value: 9, min: 0, max: 40, step: 1, label: 'Compulsory-report badge offset (px)' },
  reportBadgeStrokeWidthPx: { value: 1.5, min: 0, max: 5, step: 0.5, label: 'Reporting badge outline width (px)' },

  inspectorDefaultTopPx: { value: 96, min: 40, max: 240, step: 1, label: 'Inspector default top (px)' },
  inspectorBottomGapPx: { value: 12, min: 0, max: 120, step: 1, label: 'Inspector bottom gap (px)' },
  floatingPanelGapPx: { value: 12, min: 0, max: 80, step: 1, label: 'Floating panel separation (px)' },
  // Off: the clock sits fixed above the coordinate readout, left of the zoom buttons, and moves
  // up past the VOR / wind / SIGMET lines when they show. On: it is draggable anywhere (the
  // spot persists under navaid.clockPos), starting in the top corner.
  zuluClockMovable: { value: false, type: 'bool', label: 'Zulu clock: draggable (off: fixed above the coordinates, left of the zoom buttons)' },
  zuluClockMinWidthPx: { value: 82, min: 40, max: 180, step: 1, label: 'Zulu clock min width (px)' },
  zuluClockPadYPx: { value: 5, min: 0, max: 24, step: 1, label: 'Zulu clock vertical padding (px)' },
  zuluClockPadXPx: { value: 8, min: 0, max: 36, step: 1, label: 'Zulu clock horizontal padding (px)' },
  zuluClockMarginTopPx: { value: 4, min: 0, max: 80, step: 1, label: 'Zulu clock top margin (px)' },
  zuluClockMarginRightPx: { value: 12, min: 0, max: 80, step: 1, label: 'Zulu clock right margin (px)' },
  zuluClockFontPx: { value: 13, min: 8, max: 28, step: 1, label: 'Zulu clock text size (px)' },
  zuluClockFontWeight: { value: 800, min: 100, max: 900, step: 100, label: 'Zulu clock text weight' },
  zuluClockLineHeight: { value: 1, min: 0.8, max: 2, step: 0.05, label: 'Zulu clock line height' },
  zuluClockTextColor: { value: '#ffffff', type: 'color', label: 'Zulu clock text color' },
  zuluClockBgColor: { value: '#141212', type: 'color', label: 'Zulu clock background color' },
  zuluClockBgAlpha: { value: 0.88, min: 0, max: 1, step: 0.05, label: 'Zulu clock background opacity (0-1)' },
  zuluClockBorderColor: { value: '#3a3636', type: 'color', label: 'Zulu clock border color' },
  zuluClockBorderWidthPx: { value: 1, min: 0, max: 8, step: 0.25, label: 'Zulu clock border width (px)' },
  zuluClockBorderRadiusPx: { value: 5, min: 0, max: 24, step: 1, label: 'Zulu clock border radius (px)' },
  zuluClockShadowYPx: { value: 2, min: 0, max: 18, step: 1, label: 'Zulu clock shadow y (px)' },
  zuluClockShadowBlurPx: { value: 8, min: 0, max: 36, step: 1, label: 'Zulu clock shadow blur (px)' },
  zuluClockShadowAlpha: { value: 0.45, min: 0, max: 1, step: 0.05, label: 'Zulu clock shadow opacity (0-1)' },
  compassNeedleColor: { value: '#ff5a45', type: 'color', label: 'Compass button north needle colour' },
  // Kite + note fill opacity. Not exposed as a Display slider — gist-only (also
  // adjustable in the hidden ?tune panel). The waypoint label backgrounds have
  // their own visible slider (yellowAlpha); this covers the leg / cumulative /
  // return kites and note boxes.
  kiteNoteAlpha: { value: 0.5, min: 0, max: 1, step: 0.05, label: 'Leg label box and note fill opacity (0-1)' },
  // An identification point's oval (a leg's note.rp) has its own, apart from the leg arrows
  // (asked: "seperate nav arrow opacity and identification point opacity"). Display slider.
  rpNoteAlpha: { value: 0.5, min: 0, max: 1, step: 0.05, label: 'Identification point fill opacity (0-1)' },

  // Default on/off state of the toolbar layer/display checkboxes for a NEW user
  // (empty localStorage). Each value mirrors the checkbox's baked-in default, so
  // shipping this changes nothing on its own — but the gist (or the ?tune=1
  // panel) can now flip which layers a fresh visitor sees without a redeploy.
  // NavAid.applyDefaultVisibility() (ui.js) reconciles the live checkboxes to
  // these whenever localStorage has no explicit user choice for that toggle.
  defaultShowReturn: { value: false, type: 'bool', label: 'Default: show return leg' },
  // Whether the feature EXISTS, as opposed to defaultShowReturn's whether it starts on.
  // Ships OFF: the mirrored return path draws an imaginary second route on top of the real
  // legs, and with a turning point the route already contains its return, so the mirror was
  // at best redundant and at worst two headings claiming to be the same leg. Set true in the
  // tuning gist to bring the control, its keyboard shortcut and the drawing back, without a
  // deploy -- the code is all still here.
  // The -/+ pair on the satellite thumbnail. Off: a two-finger pinch still resizes the
  // thumbnail, and the header keeps its room for a long airfield name. Only a gist switch
  // may remove a control outright, which is what this is.
  featureInspectorResize: { value: true, type: 'bool', label: 'Feature: drag the inspector corner to resize it' },
  featureSatZoomButtons: { value: false, type: 'bool', label: 'Feature: -/+ buttons on the satellite thumbnail' },
  featureShowReturn: { value: false, type: 'bool', label: 'Feature: show return path' },
  // Retired, not deleted. The Return route picker in the flight plan joins a SEPARATE saved
  // route as the way home -- the two-saved-routes workflow, from before a route could
  // retrace itself. An out-and-back is now drawn as one route (a-b-c-b-a), the turn is
  // derived from the geometry, and such a route ends at its departure field -- where the
  // picker disables itself anyway, because landing means a separate plan per leg
  // (AIP alef-11). What was left was a control that is inert on the common path and applies
  // only to a route ending at a non-aerodrome waypoint. Off by default; the joining code is
  // untouched behind it, so a deployment that still files that way can switch it back on.
  featureFplReturnJoin: { value: false, type: 'bool',
    label: 'Feature: join a saved return route in the flight plan' },
  // Follow me: a link that shows someone where the aeroplane is, relayed by a PUBLIC MQTT
  // test broker and encrypted before it gets there -- see docs/app/followme.js. The relay is
  // best-effort and unauthenticated; encryption hides the payload from the broker, while any
  // bearer-link holder can read or submit valid-looking packets. Off until it has been flown
  // with: a position feed that is wrong or stale is worse than none.
  // CVFR is the one chart needed in flight. Keep its complete native-detail pyramid locally
  // without relying on a pilot remembering a preflight download. The manager audits the cache
  // before every run, fetches only missing tiles, and waits on constrained connections.
  offlineAutoCvfr: { value: true, type: 'bool', label: 'Keep the CVFR chart available offline' },
  offlineCvfrUnmeteredOnly: { value: true, type: 'bool',
    label: 'Update the offline CVFR chart only on a suitable connection' },
  offlineCvfrMinZoom: { value: 7, min: 5, max: 12, step: 1, label: 'Offline CVFR: widest zoom' },
  offlineCvfrMaxZoom: { value: 13, min: 6, max: 13, step: 1, label: 'Offline CVFR: closest zoom' },
  offlineCvfrStartSec: { value: 60, min: 0, max: 600, step: 5,
    label: 'Offline CVFR: start the automatic download after the first tap, or after this long on screen (s)' },
  featureFollowMe: { value: false, type: 'bool', label: 'Feature: share a live position link' },
  featureFollowMePublic: { value: true, type: 'bool', label: 'Follow me: offer a Public share every NavAid user can see, and the layer that shows them' },
  publicPilotsViewHash: { value: '7603b91e9b75291d6044bb8ba93a4f721b88b762681e3d558df6f40735926550', type: 'text', label: 'Public pilots: SHA-256 of the secret viewing link (?pilots=<secret>) that shows everyone without sharing' },
  followMePublicZoomGrow: { value: 0.12, min: 0, max: 0.5, step: 0.01, label: 'Public pilots: icon and label size change per zoom level (from zoom 9)' },
  followMePublicDimSec: { value: 120, min: 10, max: 3600, step: 10, label: 'Public pilots: dim an aircraft silent this long (s)' },
  followMePublicDropSec: { value: 1800, min: 60, max: 86400, step: 60, label: 'Public pilots: remove an aircraft silent this long (s)' },
  followMeBroker: { value: 'wss://broker.emqx.io:8084/mqtt', type: 'text',
    label: 'Follow me: public broker WebSocket URL' },
  followMeRateSec: { value: 2, min: 1, max: 30, step: 1, label: 'Follow me: publish every (s)' },
  followMeStaleSec: { value: 30, min: 5, max: 300, step: 5,
    label: 'Follow me: call the position stale after (s)' },
  // Proof of life when there is no new position: a phone in a bag, an app the OS suspended, a
  // spell of accuracy too poor to publish. Without it a follower cannot tell any of those from
  // a phone that died. Keep the cadence under followMeStaleSec or the banner calls the feed
  // stopped in the gaps between heartbeats.
  // The nav log is a planning-desk document, not an in-flight one. On by default because it
  // costs nothing until it is opened; the gist can withdraw it for a fleet that has no use for it.
  featureNavLog: { value: true, type: 'bool', label: 'Offer the nav log' },
  featureFollowMeHeartbeat: { value: true, type: 'bool',
    label: 'Follow me: say "still connected" when there is no new position' },
  followMeHeartbeatSec: { value: 10, min: 2, max: 60, step: 1,
    label: 'Follow me: heartbeat cadence (s)' },
  followMePlanePx: { value: 26, min: 14, max: 50, step: 1,
    label: 'Follow me: follower aircraft size (px)' },
  followMePlaneColor: { value: '#182839', type: 'color',
    label: 'Follow me: follower aircraft color' },
  // A share that survives the app dying. The topic and key are kept on the device, so a
  // crash, a force-quit or a reboot mid-flight resumes the SAME link instead of stranding
  // everyone who already has it. Hours, because a link that outlives the flight is a link
  // that tracks you next week: past this, sharing again mints a new one.
  featureFollowMeShareWhileViewing: { value: false, type: 'bool', label: 'Follow me: may a page share while it is watching' },
  followMeRequireSignedLinks: { value: false, type: 'bool', label: 'Follow me: refuse links with no verify key' },
  featureFollowMeRoute: { value: true, type: 'bool', label: 'Follow me: share the route beside the position' },
  followMeRouteCompress: { value: 'gzip', type: 'select', options: ['gzip', 'deflate-raw', 'off'],
    label: 'Follow me: how the shared route is compressed' },
  followMeRouteMaxKb: { value: 64, min: 4, max: 512, step: 4, label: 'Follow me: largest route to share (KB)' },
  followMeRouteDebounceMs: { value: 1500, min: 0, max: 20000, step: 100, label: 'Follow me: wait after a route edit before re-sending (ms)' },
  followMeStopMaxSec: { value: 25, min: 1, max: 300, step: 1, label: 'Follow me: how long Stop waits for the relay (s)' },
  followMeResumeHr: { value: 12, min: 1, max: 48, step: 1,
    label: 'Follow me: resume the same link for (hours)' },
  // The other end of that trade: one link per aircraft, kept forever, that can live in a
  // club WhatsApp group. It only ever shows a position while the pilot is actually sharing
  // -- between flights whoever holds it sees "waiting for a position" -- but it does mean a
  // standing invitation to every future flight, so it is off unless someone asks for it.
  // One link per device, for good. Default ON in the code, not only in the gist: a pilot on
  // ?nogist, offline at first boot, or with the config fetch failing would otherwise fall
  // back to the 12-hour expiry and hand out a link that quietly stops matching the one
  // already shared. "Always the same link" cannot depend on a network fetch succeeding.
  featureFollowMePersist: { value: true, type: 'bool',
    label: 'Feature: keep one follow-me link per device, forever' },
  featureFollowMeNewLink: { value: true, type: 'bool',
    label: 'Feature: offer "New link" to burn the shared follow-me link' },
  // Off: one link per device -- renaming the aircraft keeps the link everyone already has.
  // On: the identifier is part of the capability, so a different name mints a different link
  // and the followers of one aircraft can never be handed the next flight of another. Note
  // what it does NOT do: one session is stored per device, so going back to an earlier name
  // mints a third link rather than recovering the older one.
  followMeLinkPerName: { value: false, type: 'bool',
    label: 'Follow me: a different identifier gets a different link' },
  // The one-time nudge that teaches a first-time visitor the core action, plus the click
  // priming that goes with it (an empty map's first plain click drops a waypoint instead of
  // inspecting). Both are the same onboarding gesture, so one switch governs them: off, and
  // the map behaves for everyone the way it does for a pilot who has already seen the hint.
  featureRouteIntro: { value: false, type: 'bool', label: 'Feature: new-user route intro' },
  // The first-launch map tour (tour.js): one control at a time, with Settings → Show the tour.
  featureTour: { value: true, type: 'bool', label: 'Feature: first-launch map tour' },
  // Pressure as the pilot sets it: inches of mercury (the subscale most GA altimeters have) or
  // hectopascals (what ATIS and METARs give). A choice made in Settings outranks it.
  defaultPressureUnit: { value: 'inHg', type: 'select', options: ['inHg', 'hPa'], label: 'Pressure unit (pilot can change in Settings)' },
  // Where the in-flight altitude comes from: the GPS, or the barometer in the phone with the QNH
  // (gps.js gpsAltitudeForCompare). A choice made in Settings outranks it.
  defaultAltSource: { value: 'gps', type: 'select', options: ['gps', 'baro'], label: 'Altitude from: GPS or phone barometer (pilot can change in Settings)' },
  // The location status line (gps-status.js): accuracy, fix rate and, in the Android app, satellites.
  featureGpsStatus: { value: true, type: 'bool', label: 'Feature: GPS status line (accuracy, satellites)' },
  // Phone hardware in the Android app (device-extras.js, gdl90.js, ble-gps.js), one switch each.
  featureKeepAwake: { value: true, type: 'bool', label: 'Feature: keep the screen on while a position shows (app)' },
  featureHaptics: { value: true, type: 'bool', label: 'Feature: vibrate with in-flight alerts and a hold on the map' },
  featureBrightness: { value: true, type: 'bool', label: 'Feature: Settings > Screen brightness' },
  featureBarometer: { value: true, type: 'bool', label: 'Feature: phone barometer (pressure altitude, vertical speed)' },
  featureBatteryWarn: { value: false, type: 'bool', label: 'Feature: low-battery warning in flight' },
  featureCorrections: { value: true, type: 'bool', label: 'Feature: offer to email a changed published altitude or frequency to NavAid' },
  featureVoiceQuestions: { value: true, type: 'bool', label: 'Feature: questions by voice (nearest airfield, next waypoint, time to destination, a frequency)' },
  featureSpeechInput: { value: true, type: 'bool', label: 'Feature: the mic beside the waypoint search (speak the route)' },
  featureNotamBadge: { value: true, type: 'bool', label: 'Feature: the app icon counts unread NOTAMs on the loaded route (app)' },
  featureNotamAlerts: { value: true, type: 'bool', label: 'Feature: Settings offers a notification for new NOTAMs on the loaded route, with the app closed (app)' },
  featureNotamAlertsOffer: { value: true, type: 'bool', label: 'Feature: offer the NOTAM alerts once, when a route or home base is set (app)' },
  pushWorkerUrl: { value: '', type: 'text', label: 'Instant alerts: push worker URL (relay/push); empty = off' },
  liveRouteUrl: { value: 'https://navaid-live-route.marco-956.workers.dev', type: 'text', label: 'Route sync: server URL (relay/live); empty = off' },
  featureOrientationLock: { value: true, type: 'bool', label: 'Feature: the Screen orientation lock in Settings (app; dimmed in a browser)' },
  featureKeyboardScroll: { value: true, type: 'bool', label: 'Feature: the field being typed in scrolls above the keyboard; a map tap closes the keyboard (app)' },
  featureLiveActivity: { value: true, type: 'bool', label: 'Feature: the lock screen and Dynamic Island show the next waypoint and a route sketch in flight (iPhone app)' },
  featureFullscreenFlight: { value: false, type: 'bool', label: 'Feature: hide the status bar while a position shows (app)' },
  featureLockScreenMap: { value: true, type: 'bool', label: 'Feature: the live map shows over the lock screen while a position shows (Android app)' },
  featureGdl90: { value: false, type: 'bool', label: 'Feature: ADS-B receiver traffic (GDL90, Wi-Fi UDP 4000, app)' },
  featureBleGps: { value: false, type: 'bool', label: 'Feature: external Bluetooth GPS (NMEA over BLE UART, app)' },
  // The watch map's look, sent to the watch apps with the route (wear.js routeStyle): a change here
  // reaches the watch with no store build. Sizes are watch screen pixels.
  watchRouteColor: { value: '#00ff00', type: 'color', label: 'Watch: route line colour' },
  watchRouteWidthPx: { value: 5, min: 1, max: 16, step: 0.5, label: 'Watch: route line width (px)' },
  watchWaypointColor: { value: '#00ff00', type: 'color', label: 'Watch: waypoint dot colour' },
  watchWaypointRadiusPx: { value: 6, min: 2, max: 20, step: 0.5, label: 'Watch: waypoint dot radius (px)' },
  watchWaypointOutlineColor: { value: '#000000', type: 'color', label: 'Watch: waypoint dot outline colour' },
  watchWaypointOutlinePx: { value: 3, min: 0, max: 10, step: 0.5, label: 'Watch: waypoint dot outline width (px)' },
  watchNextWaypointColor: { value: '#ffffff', type: 'color', label: 'Watch: next waypoint dot colour' },
  watchNextWaypointRadiusPx: { value: 9, min: 2, max: 24, step: 0.5, label: 'Watch: next waypoint dot radius (px)' },
  watchNextRingColor: { value: '#00ff00', type: 'color', label: 'Watch: next waypoint ring colour' },
  watchOwnshipColor: { value: '#0b62d6', type: 'color', label: 'Watch: aircraft colour' },
  watchChartDim: { value: 0.25, min: 0, max: 0.9, step: 0.05, label: 'Watch: chart dimming under the route (0 = none)' },
  // The watch's alerts and extra pages (watch-extras.js), worked out on the phone and sent with
  // each fix: a change here reaches the watch with no store build. 0 switches an alert off.
  watchAlertWpAheadSec: { value: 60, min: 0, max: 300, step: 5, label: 'Watch: buzz this long before each waypoint (s, 0 = off)' },
  watchAlertAltDevFt: { value: 200, min: 0, max: 1000, step: 50, label: 'Watch: buzz this far off the planned altitude (ft, 0 = off)' },
  watchAlertAltDevSec: { value: 15, min: 0, max: 120, step: 5, label: 'Watch: ...for this long first (s)' },
  watchFuelReminderMin: { value: 30, min: 0, max: 120, step: 5, label: 'Watch: fuel / tank check every (min in the air, 0 = off)' },
  watchAirspaceLookaheadSec: { value: 120, min: 0, max: 600, step: 10, label: 'Watch: warn of a prohibited or restricted area this far ahead (s, 0 = only inside)' },
  watchMinCeilingFt: { value: 1500, min: 0, max: 10000, step: 100, label: 'Watch: destination weather turns orange below this ceiling (ft)' },
  watchMinVisKm: { value: 5, min: 0, max: 10, step: 0.5, label: 'Watch: ...or below this visibility (km)' },
  watchMaxCrosswindKt: { value: 15, min: 0, max: 40, step: 1, label: 'Watch: ...or above this crosswind (kt)' },
  // The landing card (landing-card.js): the runway for landing, near the destination.
  featureLandingCard: { value: true, type: 'bool', label: 'Feature: near the destination in flight, a line and card with the landing runway' },
  landingCardNm: { value: 10, min: 1, max: 30, step: 1, label: 'Landing card: shows this close to the destination, along the route (NM)' },
  landingCardMin: { value: 5, min: 0, max: 30, step: 1, label: 'Landing card: ...or this long before it (min)' },
  landingApproachNm: { value: 5, min: 1, max: 15, step: 1, label: 'Landing card: with no route, a field this close while descending to it (NM)' },
  watchTakeoffKt: { value: 40, min: 20, max: 120, step: 5, label: 'Watch: the flight timer starts above this GS (kt)' },
  watchLandingKt: { value: 30, min: 5, max: 80, step: 5, label: 'Watch: ...and stops below this GS (kt)' },
  watchLandingSec: { value: 30, min: 5, max: 300, step: 5, label: 'Watch: ...held this long (s)' },
  watchLogFieldNm: { value: 3, min: 0.5, max: 10, step: 0.5, label: 'Watch: a takeoff or landing this close to an airfield is logged at it (NM)' },
  featureWear: { value: true, type: 'bool', label: 'Feature: Wear OS watch companion feed (next waypoint, distance, ETE to the NavAid watch app, Android app)' },
  // The inspector stays shut while a real fix is driving the map (recording or showing
  // location). Set true to have a tap open it in flight, the way it used to.
  featureInspectorWhileTracking: { value: false, type: 'bool', label: 'Feature: inspector while tracking' },
  // The assistant's launcher sits in the bottom-right map controls, where a thumb reaching
  // for zoom or the follow lock finds it. Ships OFF: the assistant is a planning-desk tool
  // and the map is where a pilot is reading, so it is opted into rather than out of. On
  // brings back the button and the panel with nothing else to configure.
  featureAssistant: { value: false, type: 'bool', label: 'Feature: AI assistant button' },
  featureDisclaimer: { value: true, type: 'bool', label: 'Safety notice on first run' },
  featureOtaUpdates: { value: true, type: 'bool', label: 'Embedded build fetches web updates' },
  featureOtaQuietReload: { value: true, type: 'bool', label: 'A downloaded web update goes in, without a question, on coming back to the app (off: asks)' },
  otaQuietReloadMinutes: { value: 10, min: 1, max: 240, step: 1, label: 'Minutes away before a downloaded web update goes in on return' },
  featureDataRefresh: { value: true, type: 'bool', label: 'iPhone app: take newer data files (airspace, airfields, routes) between releases' },
  featurePlayInAppUpdate: { value: true, type: 'bool', label: 'Play install offers the next build in-app (Google Play flexible update)' },
  featureMenubarDrag: { value: false, type: 'bool', label: 'Feature: the desktop top menu can be dragged (off pins it in place)' },
  featureSearchDrag: { value: false, type: 'bool', label: 'Feature: the desktop search card can be dragged (off pins it under the menu)' },
  // The docked desktop search panel's X. Off: the panel stays put (it is furniture there), and
  // one dismissed before comes back. A summoned search keeps its X -- the only way out of it.
  // Showing location records the flight (navaid.autoRecord, defaulting to defaultAutoRecord);
  // featureAutoRecord off removes the option. An automatic recording shorter than either
  // threshold is not kept; a recording a reload interrupted resumes within recordResumeMin.
  featureAutoRecord: { value: true, type: 'bool', label: 'Feature: offer recording automatically with location' },
  defaultAutoRecord: { value: true, type: 'bool', label: 'Default: showing location records the flight' },
  autoRecordMinSec: { value: 300, min: 0, max: 3600, step: 30, label: 'Automatic recording: keep only if at least this long (s)' },
  autoRecordMinNm: { value: 1, min: 0, max: 50, step: 0.5, label: 'Automatic recording: keep only if at least this far (nm)' },
  // The debrief (debrief.js) and what a recording keeps for it: a fix is dropped only when the ones
  // kept place the aircraft this closely at its time.
  recordKeepM: { value: 8, min: 1, max: 100, step: 1, label: 'Recording: keep the position true to (m)' },
  recordKeepAltM: { value: 6, min: 1, max: 100, step: 1, label: 'Recording: keep the height true to (m)' },
  debriefAirKt: { value: 40, min: 10, max: 120, step: 1, label: 'Debrief: in the air above this ground speed (kt)' },
  debriefPhaseColors: { value: '#8a949e,#6f7f8f,#7a5cff,#1d9bf0,#2e9e5b,#00a3a3,#c2459a,#d9534f', type: 'text', label: 'Debrief: colours of stopped, taxi, takeoff, climb, level, descent, manoeuvring, landing' },
  debriefPhaseAlpha: { value: 0.28, min: 0, max: 1, step: 0.02, label: 'Debrief: phase colour opacity' },
  debriefCursorWidthPx: { value: 1.5, min: 0.5, max: 6, step: 0.5, label: 'Debrief: width of the line at the current moment (px)' },
  recordResumeMin: { value: 30, min: 1, max: 720, step: 1, label: 'A recording a reload interrupted resumes if its last fix is this recent (min)' },
  featureSearchClose: { value: false, type: 'bool', label: 'Feature: an X that puts the docked desktop search away' },
  featureTabletDesktop: { value: false, type: 'bool', label: 'Feature: iPad / tablet uses the desktop layout, not the phone deck' },
  // The reverse-route warning is the one toast a pilot has to act on, so it gets its own
  // dwell time and its own attention -- 2.5s alongside 'route saved' was not enough to read
  // it, let alone weigh it. Both live here so they can be tuned from the gist without a
  // deploy, like every other number in the app.
  profileSpeedColor: { value: '#e0a33e', type: 'color', label: 'Profile: planned-speed trace' },
  profilePlanColor: { value: '#9b8cd9', type: 'color', label: 'Profile: the plan, on a recording' },
  routeProfileHeightPx: { value: 150, min: 80, max: 400, step: 10, label: 'Saved-route profile height (px)' },
  trackProfileSmoothFixes: { value: 5, min: 1, max: 60, step: 1,
    label: 'Recorded profile: fixes averaged for ground speed' },
  // The exported picture is not the on-screen strip scaled up: it is drawn again at this
  // size, so the axis labels stay sharp instead of being stretched.
  profileLegend: { value: true, type: 'bool', label: 'Profile: draw the key on the strip' },
  profileExportWidthPx: { value: 1200, min: 400, max: 4000, step: 50, label: 'Profile export width (px)' },
  profileExportHeightPx: { value: 420, min: 200, max: 2000, step: 20, label: 'Profile export height (px)' },
  profileExportHeaderPx: { value: 46, min: 0, max: 200, step: 1, label: 'Profile picture: title block height (px)' },
  profileExportInsetPx: { value: 12, min: 0, max: 80, step: 1, label: 'Profile picture: title inset from the side (px)' },
  profileExportTitleFontPx: { value: 16, min: 8, max: 48, step: 1, label: 'Profile picture: title font (px)' },
  profileExportTitleTopPx: { value: 10, min: 0, max: 80, step: 1, label: 'Profile picture: title from the top (px)' },
  profileExportSubtitleFontPx: { value: 12, min: 6, max: 40, step: 1, label: 'Profile picture: subtitle font (px)' },
  profileExportSubtitleTopPx: { value: 30, min: 0, max: 120, step: 1, label: 'Profile picture: subtitle from the top (px)' },
  // How long a NOTAM id is remembered as "already read". Longer than any NOTAM lives, so a
  // familiar one never reappears as new; short enough that the store cannot grow for ever.
  notamSeenDays: { value: 90, min: 1, max: 730, step: 1, label: 'Remember read NOTAMs (days)' },
  // The NOTAM feed is scraped hourly; when its last publish is older than this the app warns
  // the pilot the list may be out of date (the staleness budget the charts monitor uses). 0 = never.
  notamStaleHours: { value: 6, min: 0, max: 168, step: 1, label: 'Warn NOTAMs stale after (hours); 0 = never' },
  // The SIGMET/AIRMET feed is refreshed every 20 minutes (aviation-data.yml): two hours is six
  // missed runs, and a warning that old is no longer a picture of the weather.
  metStaleHours: { value: 2, min: 0, max: 48, step: 1, label: 'Warn SIGMETs/AIRMETs stale after (hours); 0 = never' },
  reverseWarnMs: { value: 10000, min: 1000, max: 30000, step: 500, label: 'Reverse warning (ms)' },
  // How long a toast stays up, from how long it takes to READ. One fixed duration cannot be
  // right for both "Copied" and a three-line explanation of why a control just refused --
  // reported as: the layer-change warning is too short.
  //
  //   ms = notice + (words / wpm) * 60000, clamped to [floor, cap]
  //
  // The notice allowance is the beat before reading begins: the eye has to find the thing
  // that just appeared. Adults read screen prose at roughly 200-250 wpm; 180 is deliberately
  // slower, because a toast is read once, in a cockpit, beside a moving map. The floor keeps
  // a two-word acknowledgement on screen long enough to register, and the cap stops a long
  // message from parking itself over the chart.
  toastReadWpm: { value: 180, min: 60, max: 400, step: 10, label: 'Toast: reading speed (words/min)' },
  toastNoticeMs: { value: 1000, min: 0, max: 5000, step: 100, label: 'Toast: time to notice it (ms)' },
  toastMinMs: { value: 2500, min: 800, max: 20000, step: 100, label: 'Toast: minimum (ms)' },
  toastWarnMinMs: { value: 4000, min: 800, max: 30000, step: 100, label: 'Toast: minimum for a warning (ms)' },
  toastMaxMs: { value: 20000, min: 2000, max: 60000, step: 500, label: 'Toast: maximum (ms)' },
  // The arrow at the Pilot button on app open, while the name or licence is unset (ui.js): how
  // long it stays. 0 turns it off; the button still blinks.
  pilotNudgeMs: { value: 5000, min: 0, max: 60000, step: 500, label: 'Pilot details pointer (ms, 0 = off)' },
  // Reversing the route turns the chart the other way round too: what was ahead of the
  // aircraft is now behind it, and a map left facing the old direction reads as the flight
  // it is no longer. Off puts the old behaviour back (the bearing is left alone).
  // Pressing "add to route" on a field, a reporting point or a coordinate used to swap that
  // small reference panel for the full route-waypoint inspector -- delete, rename, turning
  // point, the clock -- over the map the pilot had just put a point on. The panel closes
  // instead. On brings that back, for anyone who was using it to go straight into naming the
  // point they had just added. Named for what switching it ON does, like every other key here.
  addToRouteOpensInspector: { value: false, type: 'bool',
    label: 'Adding a waypoint opens its inspector (default for the Settings switch)' },
  reverseRotatesMap: { value: true, type: 'bool', label: 'Reverse also turns the map 180°' },
  reverseWarnBlink: { value: true, type: 'bool', label: 'Reverse warning blinks' },
  defaultShowNavWP: { value: true, type: 'bool', label: 'Default: show VFR reporting points' },
  defaultShowAirfields: { value: true, type: 'bool', label: 'Default: show airfields' },
  defaultShowVor: { value: true, type: 'bool', label: 'Default: show VOR stations' },
  defaultShowHotspots: { value: true, type: 'bool', label: 'Default: show route hotspots' },
  defaultShowWpNames: { value: true, type: 'bool', label: 'Default: show waypoint names' },
  defaultAutoWpNameAngle: { value: true, type: 'bool', label: 'Default: waypoint names turned to their leg\u2019s kite' },
  defaultShowCumTime: { value: true, type: 'bool', label: 'Default: show cumulative time' },
  defaultShowDrift: { value: true, type: 'bool', label: 'Default: show drift lines' },
  defaultShowCommChange: { value: true, type: 'bool', label: 'Default: show comm-change rings' },
  featureVorFixLines: { value: true, type: 'bool', label: 'Feature: radial/DME arrow at each waypoint when a VOR is set (Chart menu switch)' },
  vorFixLineLenPx: { value: 110, min: 30, max: 300, step: 5, label: 'Radial/DME arrow length (px)' },
  vorFixFontPx: { value: 12, min: 6, max: 30, step: 1, label: 'Radial/DME arrow text size (px)' },
  vorFixLineWidthPx: { value: 1.5, min: 0.5, max: 6, step: 0.5, label: 'Radial/DME arrow line width (px)' },
  vorFixHaloColor: { value: 'rgba(255,255,255,0.85)', type: 'text', label: 'Radial/DME arrow label halo colour' },
  // The arrow and its labels; the route's ink by default. The pilot picks it in Display.
  vorFixColor: { value: '#161412', type: 'color', label: 'Radial/DME arrow colour (Display menu)' },
  vorFixTipGapPx: { value: 12, min: 0, max: 40, step: 1, label: 'Radial/DME arrowhead: gap before the waypoint circle (px)' },
  vorFixDefaultHeadingDeg: { value: 230, min: -1, max: 359, step: 1, label: 'Radial/DME arrow: default direction of its far end, clockwise from the direction of travel, before it is dragged (°; -1 = from the VOR)' },
  vorFixArrowPadPx: { value: 3, min: 0, max: 30, step: 0.5, label: 'Radial/DME arrow: extra length past the D- label, each side (px)' },
  vorFixArrowPx: { value: 9, min: 3, max: 30, step: 1, label: 'Radial/DME arrowhead length (px)' },
  vorFixMinDmeNm: { value: 0.5, min: 0, max: 5, step: 0.1, label: 'No radial/DME arrow on a waypoint closer than this to its VOR (NM)' },
  featureWaypointDiscClear: { value: true, type: 'bool', label: 'Feature: route lines stop at each waypoint disc instead of running through it' },
  // Speaking the alerts is opt-in per device (navaid.voiceAlerts is deliberately not
  // synced), but the shipped default belongs here like every other toggle's: without an
  // entry tune() returns 0, so applyDefaultVisibility could only ever push this OFF and
  // the gist had no way to hand a fresh phone a talking cockpit.
  defaultVoiceAlerts: { value: false, type: 'bool', label: 'Default: speak alerts' },
  defaultShowMidLeg: { value: false, type: 'bool', label: 'Default: show mid-leg marks' },
  defaultHighlightDiff: { value: false, type: 'bool', label: 'Default: highlight speed/alt change' },
  defaultLimitLegKites: { value: true, type: 'bool', label: 'Default: limit leg kites' },
  defaultShowMsa: { value: false, type: 'bool', label: 'Default: show MSA' },
  defaultShowReporting: { value: false, type: 'bool', label: 'Default: show reporting points' },
  defaultForceSnap: { value: false, type: 'bool', label: 'Default: force snap' },
  defaultShowNotam: { value: false, type: 'bool', label: 'Default: show NOTAMs' },
  defaultShowAirmet: { value: false, type: 'bool', label: 'Default: show AIRMETs' },
  defaultShowSigmet: { value: false, type: 'bool', label: 'Default: show SIGMETs' },
  defaultShowWind: { value: false, type: 'bool', label: 'Default: show wind' },
  defaultWindField: { value: false, type: 'bool', label: 'Default: show wind field' },
  defaultAirfieldWind: { value: false, type: 'bool', label: 'Default: show airfield wind' },
  defaultSurfaceWx: { value: false, type: 'bool', label: 'Default: show surface weather' },
  defaultImsPwx: { value: false, type: 'bool', label: 'Default: show IMS PWX overlay' },
  defaultSigwxOv: { value: false, type: 'bool', label: 'Default: show SIGWX overlay' },
  defaultShowLsaBubbles: { value: true, type: 'bool', label: 'Default: show LSA' },
  // Ships off: auto-route changes what the pilot's route CONTAINS. Gist-flippable like
  // every other shipped default, for a fleet that wants it on from the first boot.
  defaultAutoRoute: { value: false, type: 'bool', label: 'Default: auto-route through waypoints' },
  defaultShowCircuit: { value: false, type: 'bool', label: 'Default: show circuit plates' },
  defaultShowTraining: { value: false, type: 'bool', label: 'Default: show training plates' },
  defaultShowCvfr: { value: false, type: 'bool', label: 'Default: show CVFR plates' },
  defaultShowHeli: { value: false, type: 'bool', label: 'Default: show heli plates' },
  defaultShowCommfail: { value: false, type: 'bool', label: 'Default: show comm-fail plates' },
  defaultShowAdc: { value: false, type: 'bool', label: 'Default: show aerodrome charts' },
  defaultShowIfr: { value: false, type: 'bool', label: 'Default: show the IFR chart layer' },
  // The whole feature, from the gist: off means no Traffic box in View/Set and nothing on
  // the map, however the switch under it was left. It only appears in the APK in any case
  // (see traffic.js: a browser cannot read these feeds), so this is the switch that turns
  // it on for everyone flying with the app, without an app release.
  featureLiveTraffic: { value: false, type: 'bool', label: 'Feature: live ADS-B traffic' },
  // ATC-IL embeds its own controls in the native app. The old direct stream feature remains
  // disabled: the provider page creates its own session and signed stream URLs.
  featureAtcIlEmbed: { value: false, type: 'bool', label: 'Feature: embedded ATC-IL radio (apps only)' },
  featureDensityAltitude: { value: true, type: 'bool', label: 'Feature: density altitude in the airfield panel' },
  defaultShowAirspace: { value: false, type: 'bool', label: 'Default: show airspace areas' },
  airspaceProhibitedColor: { value: '#c0392b', type: 'color', label: 'Prohibited area outline color' },
  airspaceRestrictedColor: { value: '#b06a00', type: 'color', label: 'Restricted area outline color' },
  airspaceDangerColor: { value: '#8a3fb0', type: 'color', label: 'Danger area outline color' },
  airspaceTmaColor: { value: '#2a63b5', type: 'color', label: 'TMA sector outline color' },
  airspaceCtrColor: { value: '#1c7c74', type: 'color', label: 'CTR outline color' },
  airspaceFillAlpha: { value: 0.08, min: 0, max: 0.5, step: 0.01, label: 'Airspace fill opacity' },
  airspaceLineWidthPx: { value: 1.6, min: 0.5, max: 6, step: 0.1, label: 'Airspace outline width (px)' },
  airspaceLabelMinZoom: { value: 9, min: 5, max: 14, step: 1, label: 'Airspace labels appear at zoom' },
  airspaceLabelMinPx: { value: 26, min: 0, max: 200, step: 2, label: 'Airspace labels need the area to be this wide on screen (px)' },
  airspaceLabelFontPx: { value: 12, min: 7, max: 24, step: 1, label: 'Airspace label size (px)' },
  defaultShowAirways: { value: false, type: 'bool', label: 'Default: show airways (IFR)' },
  airwayColor: { value: '#3a6fd8', type: 'color', label: 'Airway line color' },
  airwayLineWidthPx: { value: 1.5, min: 0.5, max: 6, step: 0.1, label: 'Airway line width (px)' },
  airwayConditionalDashPx: { value: 6, min: 1, max: 30, step: 1, label: 'Conditional airway dash (px)' },
  airwayConditionalGapPx: { value: 4, min: 1, max: 30, step: 1, label: 'Conditional airway gap (px)' },
  airwayArrowPx: { value: 8, min: 3, max: 24, step: 1, label: 'One-way airway arrow size (px)' },
  airwayArrowLabelOffsetPx: { value: 12, min: 0, max: 40, step: 1, label: 'Label offset below a one-way arrow (px)' },
  airwayLabelMinZoom: { value: 8, min: 5, max: 14, step: 1, label: 'Airway designators appear at zoom' },
  airwayLimitsMinZoom: { value: 10, min: 5, max: 14, step: 1, label: 'Airway limits appear at zoom' },
  airwayHitPx: { value: 10, min: 4, max: 30, step: 1, label: 'Airway tap tolerance (px)' },
  daWarnAboveElevFt: { value: 2000, min: 500, max: 6000, step: 100,
    label: 'Flag density altitude this far above the field (ft)' },
  daMetarMaxAgeMin: { value: 90, min: 15, max: 360, step: 5,
    label: 'Use a METAR for density altitude up to this old (min)' },
  daForecastHours: { value: 24, min: 6, max: 48, step: 1,
    label: 'How far ahead the density-altitude slider runs (h)' },
  // Off until the feed this asks for is actually standing: a default of ON would greet
  // every pilot with "Live traffic unavailable" and nothing on the map. Flip to true once
  // trafficApiUrl answers.
  defaultShowTraffic: { value: false, type: 'bool',
    label: 'Default: show live traffic while a fix is driving the map' },
  // {lat}/{lon}/{dist} are filled in; a URL without them gets them as query parameters.
  // adsb.fi: sampled over Israel (Nov 2026) it carried every aircraft adsb.lol had, plus the
  // low-level light aircraft (4X- registrations at a few hundred feet) and ground traffic
  // adsb.lol did not -- the ones a VFR pilot is looking for. Same v2 API (its list is
  // `aircraft`, adsb.lol's `ac`; both are read). Open data, non-commercial, ~1 request/s per IP.
  trafficApiUrl: { value: 'https://opendata.adsb.fi/api/v2/lat/{lat}/lon/{lon}/dist/{dist}', type: 'text',
    label: 'Where live traffic is fetched from (empty turns it off)' },
  // The feeds send no CORS header, so a browser needs a relay that adds one (relay/traffic, a
  // Cloudflare Worker). Empty: no live traffic in a browser, the switch dimmed with the reason.
  // The traffic inspector's "Open on <site>" link. Empty: the public map of the site trafficApiUrl
  // fetches from (adsb.lol, adsb.fi, airplanes.live, adsb.one), so the pilot sees the same data
  // there; a feed it does not know gets no link. {hex} is the aircraft's ICAO address.
  trafficViewUrl: { value: '', type: 'text',
    label: 'Live traffic: link to see an aircraft on the web, {hex} filled in (empty: the feed\u2019s own map)' },
  trafficWebApiUrl: { value: '', type: 'text',
    label: 'Live traffic in a browser: the CORS relay, same {lat}/{lon}/{dist} template (empty: apps only)' },
  trafficRadiusNm: { value: 40, min: 5, max: 150, step: 5,
    label: 'How far around you live traffic is asked for (nm)' },
  trafficRefreshSec: { value: 8, min: 3, max: 60, step: 1,
    label: 'How often live traffic is refreshed (s)' },
  trafficFailsBeforeWarn: { value: 3, min: 1, max: 10, step: 1,
    label: 'Failed traffic requests in a row before saying so' },
  // A request that hangs used to hold every later refresh off (one in flight at a time) until the
  // browser gave up; timed out, it fails and the next refresh tries again.
  trafficTimeoutSec: { value: 10, min: 3, max: 30, step: 1,
    label: 'Give up on a live traffic request after (s)' },
  // No good answer for this long: the feed's aircraft fade (their positions are getting old), and
  // after the second, longer wait they go, with a message -- a frozen aeroplane reads as current.
  trafficStaleSec: { value: 30, min: 10, max: 120, step: 5,
    label: 'Fade live traffic when no update for (s)' },
  trafficDropSec: { value: 60, min: 20, max: 300, step: 10,
    label: 'Remove live traffic when no update for (s)' },
  // Not red. Red on an aviation display means resolve it now, and this is information --
  // magenta is what a traffic symbol wears on a moving map, and nothing else on the chart
  // uses it.
  trafficIconPx: { value: 22, min: 12, max: 40, step: 1, label: 'Live traffic aircraft size (px)' },
  // On the ground: reported so ("ground", a receiver's on-ground flag), or an aeroplane slower than
  // trafficGroundKt below trafficGroundBelowFt (never a helicopter -- slow and low is how they fly).
  // Drawn smaller and faded, without a label: a busy airport covered the map in aircraft that are no
  // factor in the air (asked, with a Ben Gurion screenshot).
  trafficGroundKt: { value: 40, min: 0, max: 80, step: 5, label: 'Live traffic: on the ground below this speed (kt)' },
  trafficGroundBelowFt: { value: 1000, min: 0, max: 3000, step: 100, label: 'Live traffic: ...and below this altitude (ft)' },
  trafficGroundScale: { value: 0.7, min: 0.4, max: 1, step: 0.05, label: 'Live traffic on the ground: size (x)' },
  trafficGroundAlpha: { value: 0.55, min: 0.2, max: 1, step: 0.05, label: 'Live traffic on the ground: opacity' },
  // Zoomed in to airport scale the ground traffic's callsigns come back (asked: "zooming in restore
  // the plane info?"); further out they stay off.
  trafficGroundLabelZoom: { value: 13, min: 8, max: 18, step: 1, label: 'Live traffic on the ground: call signs from this zoom' },
  trafficArrowColor: { value: '#b5179e', type: 'color', label: 'Live traffic aircraft color' },
  trafficLabelColor: { value: '#7b1a6b', type: 'color', label: 'Live traffic label color' },
  plateFieldZoom: { value: 11, min: 8, max: 14, step: 1,
    label: 'Zoom the map goes to when one airfield is picked for plates' },
};
// Groups are ordered to mirror the route-building workflow: the route line
// and its per-leg annotations first, then the markers you place, then the
// reference overlays the chart adds, then chrome (notes, page frame),
// interaction (hit testing), tools (alt pairs, export), and finally the
// global colour palette.
NavAid.tuningGroups = [
  { name: 'Navigation', keys: ['magVarAuto', 'magneticVariationDeg', 'msaBufferFt', 'altimetryCorrection', 'geoidUndulationFt', 'followResumeMs', 'followZoomFloor', 'followZoomCeiling', 'followZoomCtrFloor', 'followZoomCtrCeiling', 'gpsReadoutFontPx', 'gpsReadoutRefitPx', 'routeSummaryFontPx', 'alertNotifyTtlSec', 'alertIconColor', 'altToleranceFt', 'altMaxAlertsPerLeg', 'legEtaLeadSec', 'legClockMapGround', 'topChecklist', 'atisLeadSec', 'lastLandingMarginMin', 'lastLandingSunsetWindowMin', 'atisMarkerColor', 'atisMarkerRadiusPx', 'atisMarkerFontPx', 'liveHeadingEndLabel', 'legCaptureNm', 'driftTrackErrorDeg', 'driftCheckSec', 'coneUnknownSec', 'gpsMaxAccuracyM', 'gpsMinMoveM', 'gpsGlide', 'gpsGlideMinKt', 'gpsGlideMaxHz', 'vorReadoutMaxNm', 'measureLineColor', 'measureDotFill', 'measureLabelBg', 'measureLabelText', 'gpsStaleSec', 'qnhMaxAgeMin', 'qnhMoveNm', 'compassMaxKt', 'compassFallback', 'headingUpMinDeltaDeg', 'crosshairSizePx', 'crosshairWidthPx', 'crosshairColor', 'crosshairHaloColor', 'crosshairAlpha', 'atisMarkerFillAlpha', 'atisMarkerWidthPx'] },
  { name: 'Performance defaults', keys: ['profileClimbFpm', 'profileClimbKt', 'defaultGph', 'defaultTaxiGal', 'defaultReserveMin', 'divertListCount'] },
  { name: 'Altitude inference', keys: ['legAltInferMaxHops', 'legAltInferMaxDistRatio', 'legAltInferMaxExtraNm'] },
  { name: 'Plan card', keys: ['planCardBaseRowPx', 'planCardGripPx', 'planCardBgColor', 'planCardHeaderBgColor', 'planCardTotalBgColor', 'planCardStripeBgColor', 'planCardGridColor', 'planCardTextColor', 'planCardGripColor', 'planCardGripLineColor', 'planCardGripLineWidthPx'] },
  { name: 'VOR range ring', keys: ['vorRangeRingColor', 'vorRangeRingColor2', 'vorRangeRingAlpha', 'vorRangeRingWidthPx', 'vorRangeRingDashPx', 'vorRangeRingGapPx', 'vorRangeRingLabel', 'vorRangeRingSteps', 'vorRangeRingLabelGapPx', 'vorCourseColor', 'vorCourseWidthPx', 'vorCourseFontPx', 'vorCourseSpotRingColor', 'vorCourseDashPx', 'vorCourseGapPx', 'vorCourseUnpublishedNm'] },
  { name: 'Simulator status', keys: ['simStatusOkColor', 'simStatusErrColor', 'simArmRadiusNm', 'simCtlStatusEveryS', 'simPlaceFlyingKt', 'simPlaceGroundAltFt', 'simPlaceGroundKt'] },
  { name: 'Overlay labels + flash', keys: ['overlayLabelHaloWidthPx', 'liveHeadingTickHaloColor', 'liveHeadingTickHaloAlpha', 'liveHeadingTickHaloWidthPx', 'notamFlashColor', 'notamBadgeTextColor', 'notamBadgeFontPx'] },
  { name: 'Graph legs review (?graphlegs=1)', keys: ['graphLegArmyColor', 'graphLegAtcColor',
    'graphLegClosedColor', 'graphLegOneWayColor', 'graphLegPlainColor', 'graphLegWidthPx',
    'graphLegArrowPx', 'graphLegLabelMinZoom', 'graphLegLabelFontPx', 'graphLegClosedDashOnPx', 'graphLegClosedDashOffPx'] },
  { name: 'LSA colors', keys: ['lsaHighlightColor', 'lsaWeekendColor', 'lsaAlwaysColor', 'lsaLabelColor'] },
  { name: 'GPS track', keys: ['gpsTrackColors', 'gpsTrackOutlineColor', 'gpsTrackStartColor', 'gpsTrackEndColor', 'gpsTrackGlowColor', 'gpsTrackGlowOuterAlpha', 'gpsTrackGlowOuterAddPx', 'gpsTrackGlowInnerAlpha', 'gpsTrackGlowInnerAddPx', 'gpsTrackDotRadiusPx', 'gpsTrackDotRingWidthPx'] },
  { name: 'Base layers', keys: ['layerEnabledLowAlt', 'layerEnabledHelicopters', 'layerEnabledATS', 'worldRelief',
    'layerEnabledNavigation', 'layerEnabledSatellite', 'layerEnabledOpenStreetMap', 'layerEnabledOpenFlightMaps', 'layerEnabledWorld', 'mapMinZoom',
    'defaultBaseLayer', 'baseLayerOpacity', 'worldSeaColor', 'worldLandColor', 'worldBorderColor', 'worldBorderWidthPx'] },
  { name: 'Density altitude', keys: ['featureDensityAltitude', 'daWarnAboveElevFt', 'daForecastHours',
    'daMetarMaxAgeMin'] },
  { name: 'Airspace', keys: ['defaultShowAirspace', 'airspaceProhibitedColor', 'airspaceRestrictedColor',
    'airspaceDangerColor', 'airspaceTmaColor', 'airspaceCtrColor', 'airspaceFillAlpha', 'airspaceLineWidthPx', 'airspaceLabelMinZoom',
    'airspaceLabelMinPx', 'airspaceLabelFontPx'] },
  { name: 'Airways', keys: ['defaultShowAirways', 'airwayColor', 'airwayLineWidthPx', 'airwayConditionalDashPx',
    'airwayConditionalGapPx', 'airwayArrowPx', 'airwayArrowLabelOffsetPx', 'airwayLabelMinZoom',
    'airwayLimitsMinZoom', 'airwayHitPx'] },
  { name: 'ATC radio', keys: ['featureAtcIlEmbed'] },
  { name: 'Live traffic', keys: ['featureLiveTraffic', 'defaultShowTraffic', 'trafficApiUrl', 'trafficViewUrl', 'trafficWebApiUrl', 'trafficRadiusNm',
    'trafficRefreshSec', 'trafficFailsBeforeWarn', 'trafficTimeoutSec', 'trafficStaleSec', 'trafficDropSec', 'trafficIconPx', 'trafficGroundKt', 'trafficGroundBelowFt', 'trafficGroundScale', 'trafficGroundAlpha', 'trafficGroundLabelZoom', 'trafficArrowColor',
    'trafficLabelColor'] },
  { name: 'Follow me', keys: ['featureFollowMe', 'featureFollowMePublic', 'publicPilotsViewHash', 'followMePublicZoomGrow', 'followMePublicDimSec', 'followMePublicDropSec', 'followMeBroker', 'followMeRateSec',
    'followMeStaleSec', 'featureFollowMeHeartbeat', 'followMeHeartbeatSec', 'followMePlanePx', 'followMePlaneColor', 'featureFollowMeShareWhileViewing', 'featureFollowMeRoute', 'followMeRequireSignedLinks', 'followMeRouteCompress', 'followMeRouteMaxKb', 'followMeRouteDebounceMs', 'followMeStopMaxSec', 'followMeResumeHr',
    'featureFollowMePersist', 'featureFollowMeNewLink', 'followMeLinkPerName'] },
  { name: 'Search', keys: ['searchMaxResults', 'searchMaxVor', 'searchMaxBubbles', 'searchMaxNotams', 'searchMaxAirfields', 'searchMaxNavWp', 'searchMaxRouteWp', 'searchMaxNotes', 'searchNoteLabelChars', 'searchFlashMs', 'searchFlashRadiusPx', 'searchFlashColor',
    'searchFlashWidthPx', 'searchFlashFillAlpha', 'searchFlashPulses'] },
  { name: 'Zoom', keys: ['inspZoomSmallest', 'inspZoomLargest', 'inspZoomStep', 'plateZoomMax', 'plateZoomStep', 'plateZoomDoubleTap', 'wxStaleAfterMin'] },
  { name: 'Satellite', keys: ['satellitePreviewZoom', 'satelliteExpandedZoom', 'satelliteMinZoom', 'satelliteMaxZoom', 'satelliteChartOverscale', 'satelliteAtsNativeZoom', 'satellitePreviewWidthPx', 'satellitePreviewHeightPx', 'satellitePreviewMaxWidthPx', 'satelliteMarkerRadiusPx', 'satelliteMarkerColor', 'satelliteMarkerWeightPx', 'satelliteMarkerAlpha'] },
  { name: 'Go-to marker', keys: ['gotoMarkerColor', 'gotoMarkerFillColor', 'gotoMarkerRadiusPx', 'gotoMarkerWeightPx', 'gotoMarkerFillAlpha'] },
  { name: 'Map buttons', keys: ['mapCtrlLeftEdgePx', 'mapCtrlRightEdgePx'] },
  { name: 'Map label zoom', keys: ['airfieldLabelMinZoom', 'navWpLabelMinZoom', 'vorLabelMinZoom', 'mapTextZoomRate', 'mapTextZoomRef', 'mapTextZoomMax'] },
  { name: 'Wind', keys: ['windDir', 'windSpeed'] },
  { name: 'Magnifier', keys: ['magBaselineZoom', 'magMaxExp'] },
  { name: 'Behaviour', keys: ['undoLimit', 'rotDragPx', 'touchDragPx', 'shareMaxWaypoints', 'commChangeSnapPx', 'originResnapArmPx', 'bootLogoMinMs'] },
  { name: 'Route line', keys: ['routeLineWidthPx', 'routeSelectedLineWidthPx', 'splitRetracedLegs', 'retracedLegOffsetPx'] },
  { name: 'Connector lines', keys: ['connectorLineWidthPx', 'connectorColor', 'connectorHandleRadiusPx', 'connectorHandleHitPx'] },
  { name: 'Closed legs', keys: ['featureClosedLegs', 'closedLegColor', 'closedLegWidthPx', 'closedLegAlpha', 'closedLegDashOnPx', 'closedLegDashOffPx'] },
  { name: 'Closed airfields', keys: ['featureClosedFields', 'closedFieldColor', 'closedFieldCrossPx', 'closedFieldWidthPx', 'closedFieldHaloPx',
    'featureClosedCtr', 'closedCtrColor', 'closedCtrFillAlpha', 'closedCtrLineWidthPx', 'closedCtrHatchGapPx', 'closedCtrHatchWidthPx',
    'closedCtrHatchAlpha', 'closedCtrLabelMinZoom', 'closedCtrLabelFontPx', 'closedCtrLabelColor',
    'closedCtrLabelBgColor', 'closedCtrLabelBgAlpha', 'closedCtrLabelBorderPx', 'closedCtrLabelTapPx'] },
  { name: 'Drift lines', keys: ['driftAngleDeg', 'driftLengthFactor', 'driftDashOnPx', 'driftDashOffPx', 'driftStrokeWidthPx', 'driftLineColor', 'driftLineAlpha'] },
  { name: 'GPS track', keys: ['gpsBreadcrumbColor', 'gpsBreadcrumbWidthPx'] },
  { name: 'Wind arrows', keys: ['windArrowColor', 'windArrowHaloColor', 'windTextHaloColor', 'windArrowHaloAlpha', 'windLabelFontPx', 'windTextHaloWidthPx', 'windTextHaloAlpha'] },
  { name: 'Default marker locations', keys: ['defaultLabelMarginPx', 'defaultKiteHalfWidthPx'] },
  { name: 'Leg kites', keys: ['legKiteFillColor', 'returnKiteFillColor', 'legKiteHeightPx', 'legKiteCellWidthPx', 'legKiteTriangleLenPx', 'kitePrintHeightMm', 'legKiteBorderPx', 'legKiteDividerPx', 'legKiteHaloPx', 'legKiteTextPx', 'legKiteHeadingTextPx', 'legKiteHeadingAnchor'] },
  { name: 'Compass', keys: ['featureCompass', 'compassHoldMs', 'compassHoldSlopPx', 'compassSmoothing', 'compassGpsMinKt', 'compassGpsMaxAgeS'] },
  { name: 'Cumulative kites', keys: ['cumKiteAngleDeg', 'cumKiteAngleReturnDeg', 'cumKiteFillColor', 'returnCumKiteFillColor', 'cumKiteHeightPx', 'cumKiteCellWidthPx', 'cumKiteTriangleLenPx', 'cumKitePrintHeightMm', 'cumKiteBorderPx', 'cumKiteTextPx'] },
  { name: 'Minute markers', keys: ['minuteMarkerToColor', 'minuteMarkerFromColor', 'minuteMarkerFontPx', 'minuteTickEvenPx', 'minuteTickOddPx', 'minuteTickEvenWidthPx', 'minuteTickOddWidthPx', 'minuteLabelOffsetPx'] },
  { name: 'Distance badges', keys: ['distanceBadgeRadiusPx', 'distanceBadgeBorderPx', 'distanceBadgeFontPx', 'distanceBadgeFillColor'] },
  { name: 'Route waypoints', keys: ['waypointBaseRadiusPx', 'waypointPrintDiaMm', 'waypointFontPx', 'waypointTextFitFactor', 'bendPointScale', 'waypointMinZoomScale', 'waypointSelectedRadiusAddPx', 'waypointStrokeWidthPx', 'waypointFillColor', 'waypointHotspotFillColor', 'waypointHotspotRingColor', 'waypointHotspotRingWidthPx', 'waypointHotspotRingGapPx'] },
  { name: 'Chart symbols by zoom', keys: ['chartShrinkFromZoom', 'chartShrinkRate', 'chartShrinkSmallest', 'chartShrinkMinTextPx', 'symbolScaleSmallest', 'symbolScaleMinZoom', 'symbolScaleFullZoom', 'airfieldMinZoom', 'navWpMinZoom', 'vorMinZoom', 'commChangeMinZoom', 'activityMinZoom', 'activitySymbolPx', 'activityParachuteColor', 'activityParagliderColor', 'activityLineWidthPx', 'activityRiggingWidthPx', 'activityDropZoneDotPx', 'activityDropZoneGapPx'] },
  { name: 'Airfields', keys: ['airfieldMarkerRadiusPx', 'airfieldRunwayWidthM', 'airfieldRunwayMinPx', 'airfieldRunwayMinZoom', 'airfieldRunwaySheetMinZoom', 'airfieldStrokeWidthPx', 'airfieldLabelFontPx', 'airfieldLabelOffsetPx', 'airfieldLabelHaloPx', 'airfieldFillColor', 'airfieldCenterColor', 'airfieldOutlineColor'] },
  { name: 'Nav waypoints', keys: ['reportingPointRadiusPx', 'navWaypointStrokeWidthPx', 'navWaypointLabelFontPx', 'navWaypointLabelOffsetPx', 'navWaypointLabelHaloPx', 'navWaypointDotColor'] },
  { name: 'Overlay labels', keys: ['overlayLabelHaloColor', 'overlayLabelHaloAlpha', 'metLabelFontPx', 'metLabelHaloWidthPx', 'metLabelHaloAlpha', 'airspaceLabelHaloColor', 'airspaceLabelHaloAlpha', 'airspaceLabelHaloWidthPx'] },
  { name: 'Frequency changes', keys: ['commCalloutAngleDeg', 'commCalloutAngleReturnDeg', 'commChangeRings', 'commChangeRingRadiusPx', 'commChangeRingWidthPx', 'commChangeRingColor', 'commChangeDot', 'commChangeDotColor', 'commChangeNoteLatOffset', 'commChangeNoteLngOffset', 'commChangeArrowStartGapPx', 'commChangeArrowHeadLenPx', 'commChangeArrowHeadWidthPx', 'freqArrowMinLengthPx', 'commChangeArrowWidthPx', 'commChangeArrowColor', 'commChangeReturnArrowColor', 'commChangeArrowLineCap', 'commChangeArrowLineJoin', 'commChangeArrowMiterLimit', 'commChangeArrowHaloPx', 'commChangeArrowHaloColor', 'commChangeArrowHaloAlpha', 'commChangeSelectedColor', 'commChangeSelectedAlpha', 'commChangeSelectedWidthAddPx', 'commChangeArrowBoltPx', 'commChangeArrowBoltAngleDeg', 'commChangeArrowBend1Along', 'commChangeArrowBend2Along', 'commChangeNameFontPx', 'commChangeFreqFontPx', 'commChangeTextColor', 'commChangeTextHaloColor', 'commChangeTextHaloAlpha', 'commChangeTextAlong', 'commChangeTextGapPx', 'commChangeNameHaloWidthPx', 'commChangeFreqHaloWidthPx'] },
  { name: 'Notes', keys: ['noteFontPx', 'reportTimeClearStepPx', 'reportTimeClearMaxPx', 'notePadXPx', 'notePadYPx', 'noteLineHeightPx', 'noteMinWidthPx', 'notePrintWidthMm', 'notePrintHeightMm', 'noteStrokeWidthPx', 'noteSelectedStrokeWidthPx', 'noteSelectionGapPx', 'noteSelectionDashPx', 'noteDefaultFillColor'] },
  { name: 'Page frame', keys: ['pageFrameLineWidthPx', 'pageFrameDashOnPx', 'pageFrameDashOffPx', 'pageFrameScrimColor', 'pageFrameScrimAlpha', 'pageFrameLocked', 'pageFrameHitPx', 'a4x2CutLineWidthPx', 'a4x2CutDashOnPx', 'a4x2CutDashOffPx', 'a4x2CutLineColor', 'a4x2CutLineAlpha', 'a4x2MarkLabelMm', 'a4x2MarkGuideMm', 'a4x2MarkLabelBgColor', 'a4x2MarkLabelInkColor', 'a4x2MarkGuideColor', 'a4x2MarkGuideAlpha', 'a4x2MarkGuideDashMm', 'a4x2MarkGuideGapMm'] },
  { name: 'Route defaults', keys: ['defaultLegSpeedKt', 'unknownProfileAltFt', 'legLabelMaxScale'] },
  { name: 'Pilot documents', keys: ['pilotExpiryWarnDays'] },
  { name: 'Flight plan filing (AIP א׳-11)', keys: ['fplMinLeadMin', 'fplSameDayAfterMin',
    'fplEveOpenMin', 'fplWindowBeforeMin', 'fplWindowAfterVfrMin', 'fplEetRoundMin',
    'fplSignatureInk', 'fplSignatureWidthPx'] },
  { name: 'Google Earth tour', keys: ['kmlTourSecPerFlightMin', 'kmlTourLegMinSec', 'kmlTourLegMaxSec', 'kmlTourMinSegSec', 'kmlUnsetLegAglFt'] },
  { name: 'Landing card', keys: ['featureLandingCard', 'landingCardNm', 'landingCardMin', 'landingApproachNm'] },
  { name: 'Gestures', keys: ['touchRotateGesture'] },
  { name: 'Hit testing', keys: ['hitWaypointExtraPx', 'hitWaypointCorePx', 'hitLegPx', 'hitLegLabelMinPx', 'hitCumLabelMinPx'] },
  { name: 'Alt pairs', keys: ['altPairFocusColor', 'altPairFocusWidthPx', 'altPairFocusDashOnPx', 'altPairFocusDashOffPx', 'altPairFocusDotRadiusPx', 'altPairFocusDotColor', 'altPairFocusMs', 'altPairFocusLineAlpha', 'altPairFocusDotAlpha'] },
  { name: 'VOR stations', keys: ['vorMarkerRadiusPx', 'vorMarkerWidthPx', 'vorMarkerColor', 'vorSelectedColor', 'vorSelectedColor2', 'vorLabelFontPx', 'vorRangeRingLabelAlpha'] },
  { name: 'Reporting badges', keys: ['reportBadgeRadiusPx', 'reportBadgeOffsetPx', 'reportBadgeStrokeWidthPx'] },
  { name: 'Live aircraft', keys: ['ownShipColor', 'ownShipHaloColor', 'liveAircraftRadiusPx', 'liveHeadingLineColor', 'liveHeadingTextColor', 'liveHeadingNmTextColor', 'liveHeadingMinTextColor', 'liveHeadingLineWidthPx', 'liveHeadingDashPx', 'liveHeadingDashGapPx', 'liveHeadingTickPx', 'liveHeadingLabelPx', 'liveHeadingLabelGapPx', 'livePredictorTurnMinDegSec', 'livePredictorTurnMaxDegSec', 'livePredictorTurnLineDeg', 'livePredictorTurnMinKt', 'livePredictorTurnHoldSec', 'livePredictorTurnSmoothing', 'livePredictorTurnGentleDegSec', 'livePredictorTurnSignificance', 'livePredictorGyro', 'ownShipHaloWidthPx', 'ownShipStaleAlpha', 'ownShipShadowColor', 'ownShipShadowAlpha', 'ownShipShadowBlurPx', 'ownShipShadowOffsetPx', 'liveHeadingLineAlpha', 'liveHeadingTickAlpha', 'measureLineWidthPx', 'measureDashOnPx', 'measureDashOffPx', 'measureDotRadiusPx', 'measureDotRingWidthPx', 'measureLabelFontPx', 'measureLabelLineHeightPx', 'measureLabelPadXPx', 'measureLabelPadYPx', 'measureLabelGapXPx', 'measureLabelGapYPx'] },
  { name: 'Terrain', keys: ['terrainWarnClearanceFt', 'terrainTintAlpha', 'terrainAlertColor', 'terrainCautionColor', 'terrainLegWarnWidthPx', 'terrainLegWarnAlpha', 'terrainWpWarnRingPx', 'terrainTintMinZoom', 'terrainTintMinCellPx'] },   // msaBufferFt lives in the Navigation group
  { name: 'Vertical profile', keys: ['profileTerrainColor', 'profileMsaColor', 'profileTerrainSamples', 'profileHeadroomFt', 'profileBgColor', 'profileGridColor', 'profileAxisColor', 'profileGroundColor', 'profileTextColor', 'profileNmTextColor', 'profileTimeTextColor', 'profileAreaColor', 'profileLineColor', 'profileSpeedColor', 'profilePlanColor', 'routeProfileHeightPx', 'trackProfileSmoothFixes', 'profileLegend', 'profileExportWidthPx', 'profileExportHeightPx', 'profileTocColor', 'profileMarkerHaloColor', 'profileAxisHeightPx', 'profileYPadPx', 'profileFontPx', 'profileSmallFontPx', 'profileBadgeFontPx', 'profileMessageFontPx', 'profileGridAlpha', 'profileGridXAlpha', 'profileGridWidthPx', 'profileTerrainAlpha', 'profileAreaAlpha', 'profileMsaAlpha', 'profileMsaWidthPx', 'profileMsaDashOnPx', 'profileMsaDashOffPx', 'profileLineWidthPx', 'profileAssumedDashOnPx', 'profileAssumedDashOffPx', 'profilePlanWidthPx', 'profilePlanDashOnPx', 'profilePlanDashOffPx', 'profileSpeedWidthPx', 'profileSpeedDashOnPx', 'profileSpeedDashOffPx', 'profileNoteBgAlpha', 'profileNoteBgHeightPx', 'profileTocDotRadiusPx', 'profileTocLabelGapPx', 'profileTocTickLenPx', 'profileTickLenPx', 'profileAxisRow1Px', 'profileAxisRow2Px', 'profileAxisRow3Px', 'profileWpIdMinGapPx', 'profileLabelGapPx', 'profileCaptionInsetPx', 'profileSpeedLabelInsetPx', 'profileLegendRightInsetPx', 'profileLegendSwatchPx', 'profileLegendGapPx', 'profileLegendPadPx', 'profileMarkerRadiusPx', 'profileMarkerRingWidthPx', 'profileMarkerFontPx', 'profileMarkerTextHaloPx', 'profileMarkerHaloAlpha', 'profileMarkerLabelGapPx', 'profileExportHeaderPx', 'profileExportInsetPx', 'profileExportTitleFontPx', 'profileExportTitleTopPx', 'profileExportSubtitleFontPx', 'profileExportSubtitleTopPx'] },
  { name: 'SIGMETs', keys: ['sigmetTurbColor', 'sigmetIceColor', 'sigmetMtwColor', 'sigmetVaColor', 'sigmetDustColor', 'sigmetTcColor', 'sigmetDefaultColor', 'sigmetFillAlpha', 'sigmetLineWidthPx', 'sigmetDashOnPx', 'sigmetDashOffPx', 'sigmetLabelFontPx', 'airmetColor', 'airmetDotPx', 'metStaleHours'] },
  { name: 'LSA bubbles', keys: ['lsaLineWidthPx', 'lsaHighlightWidthPx', 'lsaLabelFontPx', 'lsaMetaFontPx', 'lsaLabelMinZoom', 'lsaAreaFillColor', 'lsaAreaFillAlpha', 'lsaWeekendFillColor', 'lsaWeekendFillAlpha', 'lsaHighlightFillAlpha', 'lsaLegendFillAlpha', 'lsaLegendWeekendFillAlpha', 'lsaLegendLineWidthPx'] },
  { name: 'NOTAMs', keys: ['notamColor', 'notamFillAlpha', 'notamLineWidthPx', 'notamRouteWidthPx', 'notamDivertColor', 'featureNotamFreqRows', 'notamDashOnPx', 'notamDashOffPx', 'notamDivertDashOnPx', 'notamDivertDashOffPx', 'notamClosureDashOnPx', 'notamClosureDashOffPx', 'notamClosureExtraWidthPx', 'notamBadgeOffsetPx', 'notamBadgeRadiusPx', 'notamComingGapPx', 'notamBadgeFillAlpha', 'notamBadgeRingWidthPx', 'notamBadgeFlashRadiusPx', 'notamBadgeFlashWidthPx', 'notamStaleHours'] },
  { name: 'Overlay opacity', keys: ['overlayOpacity'] },
  { name: 'Weather (IMS)', keys: ['wxOpacity', 'imsPwxOpacity', 'imsPwxLatOffset', 'imsPwxLngOffset', 'imsPwxLatScale', 'imsPwxLngScale', 'imsPwxRotationDeg', 'imsPwxDarkBackdropAlpha', 'imsPwxBackdropBandPct'] },
  { name: 'SIGWX overlay', keys: ['sigwxOpacity', 'sigwxLatOffset', 'sigwxLngOffset', 'sigwxLatScale', 'sigwxLngScale', 'sigwxRotationDeg', 'sigwxWhiteKnockout', 'sigwxKnockoutSat', 'sigwxCoastWidthPx', 'sigwxCoastColor', 'sigwxCoastAlpha', 'sigwxTblOpacity', 'sigwxTblLatOffset', 'sigwxTblLngOffset', 'sigwxTblScale', 'sigwxLegendTopLat', 'sigwxLegendWestLng', 'sigwxLegendWidthDeg', 'sigwxLegendStepDeg', 'sigwxLegendGapPct', 'sigwxLegendSquare', 'sigwxPaperColor'] },
  // Wind-field render params + grid + defaults. The altitude/time/opacity
  // sliders are live menu controls; their defaults live here.
  // The map's own clock: one control for every time-dependent layer, so it is not a
  // setting that belongs under any single layer's heading.
  { name: 'Map clock', keys: ['featureMapClock', 'hideMapClockWhileLive', 'hideIdleMapClockOnPhone', 'mapClockHoursAhead'] },
  { name: 'Route check', keys: ['featureRouteCheck', 'routeCheckAirspaceEdgeNm'] },
  { name: 'Airfield wind', keys: ['afWindBarbLenPx', 'afWindBarbTickPx', 'afWindBarbTickGapPx', 'afWindBarbWidthPx', 'afWindCalmRadiusPx', 'afWindBarbColor', 'afWindOffsetPx', 'afWindLabelFontPx', 'afWindLabelHaloPx', 'afWindMinZoom', 'afWindLabelMinZoom', 'afWindGustDeltaKt', 'afWindRunwayMinKt', 'afWindCalmMaxKt', 'afWindCrossDeadbandKt', 'afWindCacheMin', 'afWindForecastDays', 'afWindSampleToleranceMin', 'afWindPennantWidthFactor', 'afWindPennantGapFactor', 'afWindFullTickSlantFactor', 'afWindHalfTickSlantFactor', 'afWindHalfTickLenFactor', 'afWindStartGapPx', 'afWindBarbHaloPx', 'afWindObsColor', 'afWindModelDashPx', 'afWindModelGapPx', 'afWindModelLabelAlpha', 'afWindObsMaxAgeMin', 'featureAirfieldWind'] },
  { name: 'Airfield ceiling', keys: ['afCeilingOkFtAgl', 'afCeilingMarginFtAgl', 'afCeilingCtrBelowFtAgl', 'afCeilingCtrMarginFtAgl', 'afCeilingCoverPct', 'afCeilingSampleToleranceMin', 'afCeilingObsMaxAgeMin', 'afCeilingMinZoom', 'afCeilingDotRadiusPx', 'afCeilingDotOffsetPx', 'afCeilingDotOk', 'afCeilingDotMarginal', 'afCeilingDotBelow', 'afCeilingDotNoData', 'afCeilingDotRingWidthPx', 'featureAirfieldCeiling'] },
  { name: 'Surface weather', keys: ['featureSurfaceWx', 'swxDotRingWidthPx', 'swxMinZoom', 'swxDotRadiusPx', 'swxLabelFontPx', 'swxLabelHaloPx', 'swxStationGapPx', 'swxMinSpacingPx', 'swxStationSpacingFactor', 'swxTempColor', 'swxWarnColor', 'swxCautionColor', 'swxQuietColor', 'swxSpreadWarnC', 'swxSpreadCautionC', 'swxBaseFtPerC', 'swxBaseWarnFt', 'swxBaseCautionFt', 'swxIsobarColor', 'swxIsobarWidthPx', 'swxIsobarMinLines', 'swxCentreFontPx', 'swxHighColor', 'swxLowColor', 'swxCentreRadiusSteps', 'swxCentreMinHpa', 'swxGridSouth', 'swxGridNorth', 'swxGridWest', 'swxGridEast', 'swxGridStepDeg', 'swxCacheMin', 'swxForecastDays', 'swxSampleToleranceMin', 'swxRetryMin'] },
  { name: 'Wind field', keys: ['windFieldDefaultAltFt', 'windFieldDefaultOpacity', 'windFieldGridDeg', 'windFieldFollowMap', 'windFieldMaxPoints', 'windFieldWest', 'windFieldEast', 'windFieldSouth', 'windFieldNorth', 'windFieldVelocityScale', 'windFieldParticleAge', 'windFieldParticleMultiplier', 'windFieldLineWidth', 'windFieldMaxVelocity', 'windFieldMinVelocity', 'windFieldFrameRate', 'windFieldHoursAhead', 'windFieldForecastDays'] },
  { name: 'Chrome layout', keys: ['inspectorDefaultTopPx', 'inspectorBottomGapPx', 'floatingPanelGapPx', 'zuluClockMovable', 'zuluClockMinWidthPx', 'zuluClockPadYPx', 'zuluClockPadXPx', 'zuluClockMarginTopPx', 'zuluClockMarginRightPx', 'zuluClockFontPx', 'zuluClockFontWeight', 'zuluClockLineHeight', 'zuluClockTextColor', 'zuluClockBgColor', 'zuluClockBgAlpha', 'zuluClockBorderColor', 'zuluClockBorderWidthPx', 'zuluClockBorderRadiusPx', 'zuluClockShadowYPx', 'zuluClockShadowBlurPx', 'zuluClockShadowAlpha', 'compassNeedleColor'] },
  // Includes the former 'First-run view' group: the first-run centre/zoom and the
  // fit-with-no-route view answer the same question, and a pilot tuning one wants the other
  // in front of them.
  { name: 'Map fit', keys: ['fitRoutePaddingPx', 'fitRouteMaxZoom', 'fitRouteEmptyZoom',
    'fitPlatePaddingPx', 'fitPlateMaxZoom',
    'fitNotamPaddingPx', 'fitNotamMaxZoom', 'fitNotamPointZoom',
    'fitTrackPaddingPx', 'fitTrackMaxZoom', 'fitTrackPointZoom',
    'fitAltPairPaddingPx', 'fitAltPairMaxZoom',
    'fitAreaPaddingPx', 'fitAreaMaxZoom', 'fitBoxPaddingPx',
    'a3FitZoomOffset', 'a4FitZoomOffset',
    'defaultViewZoom', 'defaultViewLat', 'defaultViewLng'] },
  { name: 'Export', keys: ['exportBgColor', 'fpTableBorderWidthPx', 'fpTableGridWidthPx'] },
  { name: 'Global palette', keys: ['inkColor', 'selectedColor', 'labelFillColor', 'kiteTextColor', 'legKiteHaloColor', 'kiteNoteAlpha', 'rpNoteAlpha', 'rpNoteFillColor'] },
  { name: 'Default layer visibility', keys: ['defaultShowNavWP', 'defaultShowAirfields', 'defaultShowVor', 'defaultShowHotspots', 'defaultShowWpNames', 'defaultAutoWpNameAngle', 'defaultShowCumTime', 'defaultShowDrift', 'defaultShowCommChange', 'featureWaypointDiscClear', 'featureVorFixLines', 'vorFixLineLenPx', 'vorFixFontPx', 'vorFixLineWidthPx', 'vorFixArrowPx', 'vorFixArrowPadPx', 'vorFixDefaultHeadingDeg', 'vorFixTipGapPx', 'vorFixHaloColor', 'vorFixColor', 'vorFixMinDmeNm', 'defaultVoiceAlerts', 'defaultShowMidLeg', 'defaultHighlightDiff', 'defaultLimitLegKites', 'defaultShowMsa', 'defaultShowReporting', 'defaultForceSnap', 'defaultShowReturn', 'featureShowReturn', 'featureFplReturnJoin', 'offlineAutoCvfr', 'offlineCvfrUnmeteredOnly', 'offlineCvfrMinZoom', 'offlineCvfrMaxZoom', 'offlineCvfrStartSec', 'featureRouteIntro', 'featureTour', 'defaultPressureUnit', 'defaultAltSource', 'featureGpsStatus', 'featureKeepAwake', 'featureHaptics', 'featureBrightness', 'featureBarometer', 'featureBatteryWarn', 'featureFullscreenFlight', 'featureLockScreenMap', 'featureLiveActivity', 'featureOrientationLock', 'featureKeyboardScroll', 'featureNotamBadge', 'featureNotamAlerts', 'featureNotamAlertsOffer', 'pushWorkerUrl', 'liveRouteUrl', 'featureSpeechInput', 'featureVoiceQuestions', 'featureCorrections', 'featureGdl90', 'featureBleGps', 'featureWear', 'watchRouteColor', 'watchRouteWidthPx', 'watchWaypointColor', 'watchWaypointRadiusPx', 'watchWaypointOutlineColor', 'watchWaypointOutlinePx', 'watchNextWaypointColor', 'watchNextWaypointRadiusPx', 'watchNextRingColor', 'watchOwnshipColor', 'watchChartDim', 'watchAlertWpAheadSec', 'watchAlertAltDevFt', 'watchAlertAltDevSec', 'watchFuelReminderMin', 'watchAirspaceLookaheadSec', 'watchMinCeilingFt', 'watchMinVisKm', 'watchMaxCrosswindKt', 'watchTakeoffKt', 'watchLandingKt', 'watchLandingSec', 'watchLogFieldNm', 'featureSatZoomButtons', 'featureInspectorResize', 'featureInspectorWhileTracking', 'featureAssistant', 'featureAutoRecord', 'defaultAutoRecord', 'autoRecordMinSec', 'autoRecordMinNm', 'recordResumeMin', 'recordKeepM', 'recordKeepAltM', 'debriefAirKt', 'debriefPhaseColors', 'debriefPhaseAlpha', 'debriefCursorWidthPx', 'featureSearchClose', 'featureTabletDesktop', 'featureMenubarDrag', 'featureSearchDrag', 'featureDisclaimer', 'featureOtaUpdates', 'featureOtaQuietReload', 'otaQuietReloadMinutes', 'featureDataRefresh', 'featurePlayInAppUpdate', 'featureNavLog', 'reverseWarnMs', 'notamSeenDays', 'toastReadWpm', 'toastNoticeMs', 'toastMinMs', 'toastWarnMinMs', 'toastMaxMs', 'pilotNudgeMs', 'reverseWarnBlink', 'reverseRotatesMap', 'addToRouteOpensInspector', 'defaultShowNotam', 'defaultShowAirmet', 'defaultShowSigmet', 'defaultShowWind', 'defaultWindField', 'defaultAirfieldWind', 'defaultSurfaceWx', 'defaultImsPwx', 'defaultSigwxOv', 'defaultShowLsaBubbles', 'defaultAutoRoute', 'defaultShowCircuit', 'defaultShowTraining', 'defaultShowCvfr', 'defaultShowHeli', 'defaultShowCommfail', 'defaultShowAdc', 'defaultShowIfr', 'plateFieldZoom'] },
];
// Padding pair + maxZoom for a fitBounds call, from the tuning registry. Every "frame the
// map on X" call goes through this instead of carrying its own literals.
function fitOpts(padKey, zoomKey, extra) {
  const pad = Math.max(0, Math.round(tune(padKey)));
  const o = Object.assign({ padding: [pad, pad] }, extra || {});
  if (zoomKey) {
    const mz = tune(zoomKey);
    if (mz > 0) o.maxZoom = mz;
  }
  return o;
}

// Anonymous usage counts -- how often a feature is USED, never by whom.
//
// A fixed vocabulary of event names and no parameters at all. That is deliberate: Google's
// terms forbid sending anything that identifies a person to Analytics, and the privacy page
// promises no route, position, flight plan or setting ever reaches it. With no parameter slot,
// no caller -- now or later -- can put a registration, a name or an address in one by
// accident; an unknown name is dropped rather than sent.
//
// window.gtag only exists where the tag was allowed to load (the public web site; never the
// native app, previews, staging or local runs), so everywhere else this is a no-op.
// These count the button, not the email: the pilot's own mail app sends it, and they can
// still cancel there.
const NAVAID_EVENTS = new Set(['fpl_mail_open', 'xc_mail_open', 'parking_mail_open']);
function navaidEvent(name) {
  if (!NAVAID_EVENTS.has(name)) return false;
  if (typeof window === 'undefined' || typeof window.gtag !== 'function') return false;
  try { window.gtag('event', name); return true; } catch (e) { return false; }
}
window.navaidEvent = navaidEvent;

// Black-and-white printing ("can we behave the printed map for a black and white printer?"):
// while an export draws with "Black-and-white printer" on, the route's colours are read from
// this set instead -- fills white, ink, rings and arrows black, halos white, translucent fills
// opaque -- so on a mono printer the route is black on white instead of greys that sink into
// the chart. Set and cleared around the export's overlay draw only: the screen never sees it.
const PRINT_BW_TUNES = {
  inkColor: '#000000', kiteTextColor: '#000000', selectedColor: '#000000', vorFixColor: '#000000',
  connectorColor: '#000000',
  // Minute marks in ink both ways: the two directions sit on opposite sides of the leg.
  minuteMarkerToColor: '#000000', minuteMarkerFromColor: '#000000',
  legKiteFillColor: '#ffffff', cumKiteFillColor: '#ffffff', legKiteHaloColor: '#000000',
  // The way home stays told apart from the way out, in grey instead of pink.
  returnKiteFillColor: '#dcdcdc', returnCumKiteFillColor: '#dcdcdc',
  distanceBadgeFillColor: '#ffffff', waypointFillColor: '#ffffff', labelFillColor: '#ffffff',
  waypointHotspotFillColor: '#b4b4b4', waypointHotspotRingColor: '#000000',
  noteDefaultFillColor: '#ffffff', rpNoteFillColor: '#ffffff', kiteNoteAlpha: 1, rpNoteAlpha: 1,
  commChangeRingColor: '#000000', commChangeDotColor: '#000000', commChangeArrowColor: '#000000',
  commChangeReturnArrowColor: '#000000',
  commChangeArrowHaloColor: '#ffffff', commChangeArrowHaloAlpha: 1, commChangeSelectedColor: '#000000',
  commChangeTextColor: '#000000', commChangeTextHaloColor: '#ffffff', commChangeTextHaloAlpha: 1,
  airfieldFillColor: '#000000', airfieldCenterColor: '#ffffff', airfieldOutlineColor: '#000000',
  navWaypointDotColor: '#ffffff', vorMarkerColor: '#000000', vorSelectedColor: '#000000',
  vorRangeRingColor: '#000000', vorCourseColor: '#000000', driftLineColor: '#000000', driftLineAlpha: 0.8,
  overlayLabelHaloColor: '#ffffff', overlayLabelHaloAlpha: 1,
  windArrowColor: '#000000', windArrowHaloColor: '#ffffff', windTextHaloColor: '#ffffff',
  gpsTrackStartColor: '#000000', gpsTrackEndColor: '#000000', gpsBreadcrumbColor: '#000000',
  exportBgColor: '#ffffff',
  planCardHeaderBgColor: '#e6e6e6', planCardTotalBgColor: '#f0f0f0', planCardStripeBgColor: '#ebebeb',
  planCardGridColor: '#000000', planCardTextColor: '#000000',
};
window.PRINT_BW_TUNES = PRINT_BW_TUNES;
function tune(key) {
  const po = NavAid.printOverride;
  if (po && Object.prototype.hasOwnProperty.call(po, key)) return po[key];
  const spec = NavAid.tuningDefaults && NavAid.tuningDefaults[key];
  if (!spec) return 0;
  const v = NavAid.tuning[key];
  if (spec.type === 'color') return typeof v === 'string' ? v : spec.value;
  if (spec.type === 'bool') return typeof v === 'boolean' ? v : spec.value;
  if (spec.type === 'select') {
    return spec.options && spec.options.indexOf(v) !== -1 ? v : spec.value;
  }
  // Free text (a URL, a comma-separated palette): the numeric fall-through below would hand
  // back the default for every one of them, so a set value could never be read even once
  // setTune accepted it.
  if (spec.type === 'text') return typeof v === 'string' ? v : spec.value;
  return Number.isFinite(v) ? v : spec.value;
}

// How much zooming in has grown the chart labels: rate^(zoom - ref), clamped to 1..max, so
// zoomed out the text keeps its tuned size and zoomed in it grows gently up to a cap. 1 when
// the pilot switched it off (Display -> "Text grows with zoom").
function mapTextZoomFactor() {
  if (typeof mapTextZoomOn !== 'undefined' && !mapTextZoomOn) return 1;
  if (typeof map !== 'object' || !map || !map.getZoom) return 1;
  const rate = Number(tune('mapTextZoomRate')), max = Number(tune('mapTextZoomMax'));
  if (!(rate > 1) || !(max > 1)) return 1;
  const f = Math.pow(rate, map.getZoom() - Number(tune('mapTextZoomRef')));
  return Number.isFinite(f) ? Math.max(1, Math.min(max, f)) : 1;
}
// The whole factor on the chart labels: the pilot's Display -> "Map text size" times the zoom
// growth (withZoom false leaves that out, for a label with its own). A print keeps 1 -- both
// are for reading a screen.
function mapTextFactor(withZoom) {
  if (NavAid.printOverride) return 1;
  const k = (typeof mapTextScale === 'number' && Number.isFinite(mapTextScale)) ? mapTextScale : 1;
  return withZoom === false ? k : k * mapTextZoomFactor();
}
// A chart label's font size in px: its tunable times mapTextFactor(). The tunable itself is
// left alone, so the tuning panel and its resets keep reading the real number.
function mapTextPx(key, withZoom) {
  const px = tune(key);
  const k = mapTextFactor(withZoom);
  return k === 1 ? px : Math.round(px * k);
}
window.mapTextPx = mapTextPx;
window.mapTextFactor = mapTextFactor;
window.mapTextZoomFactor = mapTextZoomFactor;

// The highest a floating panel may sit: just below the desktop menu bar (and its gap), so a
// panel -- the inspector, a dialog, the simulator, the clock, the tuning panel -- never covers
// the app's menus or slides its own title bar and close button under them (reported: the traffic
// panel opened with its header under the menu bar). 0 without a menu bar (the phone deck), or
// with one moved down off the top (featureMenubarDrag).
function menuFloorY() {
  const root = document.documentElement;
  if (!root || !root.classList.contains('menubar')) return 0;
  const tb = document.getElementById('toolbar');
  if (!tb) return 0;
  const r = tb.getBoundingClientRect();
  if (!(r.height > 0) || r.top > window.innerHeight / 2) return 0;
  return Math.ceil(r.bottom + Math.max(0, Number(tune('floatingPanelGapPx')) || 0));
}
window.menuFloorY = menuFloorY;

// Keep two draggable panels readable. The caller supplies the moving panel's
// desired top-left; this returns the nearest in-viewport position that does not
// overlap the fixed panel. On a viewport too narrow to hold both, it preserves
// the desired position and lets the z-index fallback decide which panel is active.
function floatingPanelPosition(movingEl, fixedEl, desiredX, desiredY) {
  const width = movingEl ? movingEl.offsetWidth : 0;
  const height = movingEl ? movingEl.offsetHeight : 0;
  const maxX = Math.max(0, window.innerWidth - width);
  const maxY = Math.max(0, window.innerHeight - height);
  const minY = Math.min(maxY, menuFloorY());
  const clamp = p => ({
    x: Math.max(0, Math.min(maxX, p.x)),
    y: Math.max(minY, Math.min(maxY, p.y)),
  });
  const desired = clamp({ x: desiredX, y: desiredY });
  if (!movingEl || !fixedEl || fixedEl.classList.contains('hidden')) return desired;
  const fixed = fixedEl.getBoundingClientRect();
  if (!(fixed.width > 0 && fixed.height > 0 && width > 0 && height > 0)) return desired;
  const gap = Math.max(0, tune('floatingPanelGapPx'));
  const overlaps = p => p.x < fixed.right + gap && p.x + width > fixed.left - gap
    && p.y < fixed.bottom + gap && p.y + height > fixed.top - gap;
  if (!overlaps(desired)) return desired;
  const candidates = [
    { x: fixed.left - gap - width, y: desired.y },
    { x: fixed.right + gap, y: desired.y },
    { x: desired.x, y: fixed.top - gap - height },
    { x: desired.x, y: fixed.bottom + gap },
  ].map(clamp).filter(p => !overlaps(p));
  if (!candidates.length) return desired;
  candidates.sort((a, b) => ((a.x - desired.x) ** 2 + (a.y - desired.y) ** 2)
    - ((b.x - desired.x) ** 2 + (b.y - desired.y) ** 2));
  return candidates[0];
}

function setFloatingPanelPosition(el, position) {
  if (!el || !position) return;
  el.style.position = 'fixed';
  el.style.right = 'auto';
  el.style.left = position.x + 'px';
  el.style.top = position.y + 'px';
  el.style.margin = '0';
}
function setTune(key, value) {
  const spec = NavAid.tuningDefaults && NavAid.tuningDefaults[key];
  if (!spec) return;
  if (spec.type === 'color') {
    if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) return;
    NavAid.tuning[key] = value.toLowerCase();
    return;
  }
  if (spec.type === 'bool') {
    // Accept a real boolean, 0/1, or '0'/'1'/'true'/'false' (gist JSON may use
    // any of these); anything else is rejected so a bad value keeps the default.
    if (typeof value === 'boolean') { NavAid.tuning[key] = value; return; }
    if (value === 1 || value === '1' || value === 'true') { NavAid.tuning[key] = true; return; }
    if (value === 0 || value === '0' || value === 'false') { NavAid.tuning[key] = false; return; }
    return;
  }
  if (spec.type === 'select') {
    if (!spec.options || spec.options.indexOf(value) === -1) return;
    NavAid.tuning[key] = value;
    return;
  }
  if (spec.type === 'text') {
    // A URL, not a number: it has no min/max to clamp to and the numeric branch below
    // rejected it silently, which made trafficApiUrl unsettable from the gist -- documented
    // as configurable, and not.
    if (typeof value !== 'string') return;
    NavAid.tuning[key] = value.trim();
    return;
  }
  if (!Number.isFinite(value)) return;
  NavAid.tuning[key] = Math.max(spec.min, Math.min(spec.max, value));
}
function resetTune(key) {
  if (key) delete NavAid.tuning[key];
  else NavAid.tuning = {};
}

// Optional remote config: a JSON map of { tuningKey: value } served from a gist
// (or any CORS-enabled URL). Fetched once at boot and applied over the baked-in
// defaults via setTune(), which validates + clamps each value per its spec.
// Unknown keys are ignored. Any failure (offline, blocked, bad JSON) falls back
// silently to the baked-in defaults so the app always boots.
NavAid.configUrl = 'https://gist.githubusercontent.com/msupino/12c6e9d9dfcd783ffbeaa06246783840/raw/navaid-config.json';
// `?nogist` (or `?gist=0`) skips the remote fetch entirely, so the app runs on
// the baked-in defaults alone — handy for reproducing a bug without the live
// gist's overrides, or testing the shipped defaults.
NavAid.gistDisabled = (function () {
  try {
    const p = new URLSearchParams(location.search);
    return p.has('nogist') || p.get('gist') === '0';
  } catch (e) { return false; }
}());
// Applies one gist object over the defaults. Unknown keys are ignored: the gist outlives any
// one build, and a key this build has never heard of must not become a tunable by arriving.
// What each key was last set to by a gist (bundled snapshot, cached or live copy), so the live
// fetch can tell a value the gist put there from one the pilot or ?tune put there.
NavAid.gistApplied = {};
function applyRemoteConfigValues(o) {
  if (!o || typeof o !== 'object') return 0;
  let n = 0;
  for (const k in o) {
    if (!NavAid.tuningDefaults[k]) continue;
    setTune(k, o[k]);                          // per-spec validation + clamp
    if (NavAid.tuning[k] !== undefined) { n++; NavAid.gistApplied[k] = NavAid.tuning[k]; }
  }
  return n;
}
// A key deleted from the live gist used to stay in force: the snapshot or the cached copy had
// set it at boot, and applying the live gist only ever adds keys, so the old value lived on
// until the next deploy rebuilt the snapshot. The live gist is the whole truth: a key it no
// longer has goes back to the built-in default -- but only while the value is still the one a
// gist set, so a pilot's or ?tune's own value is left alone.
// Returns how many keys went back to their default, so the caller repaints for them too.
function dropKeysMissingFromGist(o) {
  let reverted = 0;
  for (const k of Object.keys(NavAid.gistApplied)) {
    if (Object.prototype.hasOwnProperty.call(o, k)) continue;
    if (NavAid.tuning[k] === NavAid.gistApplied[k]) { delete NavAid.tuning[k]; reverted++; }
    delete NavAid.gistApplied[k];
  }
  return reverted;
}
// The gist arrives over the network, so the first paint used to be the SHIPPED defaults and
// everything the gist changes -- colours, sizes, which layers are on -- visibly jumped a
// moment later. The last gist seen on this device is kept here and applied synchronously at
// boot, so a returning pilot's first frame is already the configured one; the fetch below
// still runs and corrects it if the gist has since changed. A first-ever visit has nothing
// cached and behaves exactly as before.
const GIST_CACHE_KEY = 'navaid.gistCache';
function applyCachedRemoteConfig() {
  if (!NavAid.configUrl || NavAid.gistDisabled) return 0;
  try {
    const raw = localStorage.getItem(GIST_CACHE_KEY);
    if (!raw) return 0;
    return applyRemoteConfigValues(JSON.parse(raw));
  } catch (e) {
    return 0;                                  // unreadable/corrupt cache -> shipped defaults
  }
}
// The gist as it was when this build was made (data/gist-snapshot.js, written by every deploy
// and by `npm run embed`). Applied BEFORE the cached copy, which is newer whenever there is
// one: this is for the device that has never downloaded the gist -- a fresh APK opened in the
// aeroplane -- which otherwise ran on the built-in defaults alone. ?nogist skips it too, so the
// built-in defaults can still be seen (and tested) on their own.
function applyBundledGist() {
  if (!NavAid.configUrl || NavAid.gistDisabled) return 0;
  // The test suite runs on the built-in defaults (tests/_setup.js sets this); a spec about
  // the snapshot opts back in.
  if (typeof window !== 'undefined' && window.__navaidNoGistSnapshot) return 0;
  const o = typeof window !== 'undefined' ? window.__navaidGistSnapshot : null;
  return o && typeof o === 'object' ? applyRemoteConfigValues(o) : 0;
}
NavAid.gistSnapshotApplied = applyBundledGist();
NavAid.gistWarmStart = applyCachedRemoteConfig();
// Specs only: values a test sets before the app boots (window.__navaidTune), applied after the
// defaults and any gist so a feature that is off by default can still be tested switched on.
if (typeof window !== 'undefined' && window.__navaidTune && typeof window.__navaidTune === 'object') {
  for (const [k, v] of Object.entries(window.__navaidTune)) setTune(k, v);
}
// What a key comes back to when the pilot's own value is dropped: the gist's, if the last gist
// seen (or, never having seen one, the bundled snapshot) sets it, else the built-in default. Non-destructive -- reads, and leaves the value in
// force alone.
function tuneBaseline(key) {
  const had = Object.prototype.hasOwnProperty.call(NavAid.tuning, key);
  const saved = NavAid.tuning[key];
  delete NavAid.tuning[key];
  try {
    if (NavAid.configUrl && !NavAid.gistDisabled) {
      const o = JSON.parse(localStorage.getItem(GIST_CACHE_KEY) || 'null');
      const snap = typeof window !== 'undefined' && !window.__navaidNoGistSnapshot ? window.__navaidGistSnapshot : null;
      // A cached live gist is the whole truth: a key it lacks was deleted from the gist, and
      // falling through to the snapshot would bring the deleted value back.
      if (o && typeof o === 'object') { if (key in o) setTune(key, o[key]); }
      else if (snap && typeof snap === 'object' && key in snap) setTune(key, snap[key]);
    }
  } catch (e) { /* no cache: the built-in default */ }
  const base = tune(key);
  if (had) NavAid.tuning[key] = saved; else delete NavAid.tuning[key];
  return base;
}

async function loadRemoteConfig() {
  if (!NavAid.configUrl || NavAid.gistDisabled) return 0;
  try {
    // The gist raw host (Fastly) caches the URL ~5 min, so a fresh gist edit
    // wouldn't show up until the TTL lapses. A unique query param is a new cache
    // key → always a cache MISS → newest content. (cache:'no-store' only covers
    // the browser cache, not the CDN.)
    const url = NavAid.configUrl + (NavAid.configUrl.indexOf('?') === -1 ? '?' : '&') + 't=' + Date.now();
    const r = await fetch(url, { cache: 'no-store' });
    if (!r.ok) return 0;
    const o = await r.json();
    if (!o || typeof o !== 'object') return 0;
    // Cache what the server said, not what this build understood: a key added in a later
    // build must still be there for it, and the file is a few KB.
    try { localStorage.setItem(GIST_CACHE_KEY, JSON.stringify(o)); } catch (e) { /* full/blocked */ }
    // Counted with the applied keys: a gist whose only change was a deleted key returned 0 and
    // the caller skipped the repaint, leaving the old colours and layers on screen (review).
    const reverted = dropKeysMissingFromGist(o);
    return applyRemoteConfigValues(o) + reverted;
  } catch (e) {
    return 0;                                    // network/parse error → defaults
  }
}

// Something the pilot can see.
//
// alert() is one of the three dialogs a page does not own: a browser may suppress it after one
// is dismissed, and in the APK it is Capacitor's native dialog -- English "OK" in the Hebrew
// UI, outside the app's theme. A message the pilot misses reads as a control that does
// nothing, which is how three separate reports arrived: the follow-me identifier,
// Stop through a wait nobody could end, and the flight plan refusing without a word.
//
// It also costs a press. A refusal has nothing to acknowledge: it should say what happened and
// go. The toast does both, and carries the warning floor -- a refusal is never as brief as an
// acknowledgement.
//
// alert() remains the fallback only for the case where the toast itself is not up yet (a
// failure during boot).
function refuse(message) {
  if (message == null || message === '') return;
  const say = String(message);
  if (typeof window !== 'undefined' && typeof window.showToast === 'function') {
    window.showToast(say, { warn: true });
    return;
  }
  try { alert(say); } catch (e) { /* no way to say it at all */ }
}
if (typeof window !== 'undefined') window.refuse = refuse;

const EARTH_NM = 3440.065;             // mean Earth radius, nautical miles
// Mutable globals are declared with `var` (not `let`) so that they're a true
// property on the global object. ui.js writes to them via `window.foo = …` —
// a `let` binding would be a separate lexical binding from `window.foo` and
// the writes wouldn't propagate. The `var` form also silences CodeQL's
// js/missing-variable-declaration alert on those cross-file writes.
var magVar = -5;                       // signed offset added to true heading
                                       // (Israel ≈ −5; equivalent to 5°E variation)

// Localisation strings. A strings.js may pre-set window.S with overrides
// (full locale or just navWpUrl). Object.assign merges: defaults first,
// then any pre-set keys win, so a partial override doesn't erase the rest.
window.S = Object.assign({
  // One graph per layer replaces the nav-waypoints / comm-change / leg-altitude files;
  // the ?v= cache-busts all three kinds, which now come from the same file.
  routeGraphUrl: 'data/cvfr-route-graph.json?v=3',  // resolved relative to index.html (docs/)
  commfailUrl: 'data/commfail.json?v=2',
  worldCountriesUrl: 'data/world-countries.json?v=2',  // country outlines + names, always offline  // published comm-failure entry points per field
  navWpSearchField: 'en',              // which locale label to show/search in results
  airfieldsUrl: 'data/airfields.json?v=46',  // resolved relative to index.html (docs/)
  airfieldHoursUrl: 'data/airfield-hours.json?v=1',  // published hours (airfield-hours.js)
  airfieldLabelField: 'en',            // which locale label to show on the overlay
  routeTemplatesUrl: 'data/route-templates.json?v=3', // ready-made route templates
  vorUrl: 'data/vor.json?v=2',              // Israeli VOR/DME stations

  // --- English UI copy (default locale) -------------------------------
  // Sentence case: capitalize the first word and proper nouns / acronyms
  // (BYOP, CVFR, JSON, …). Spell "waypoint" in full in prose (never "WPT").
  // Exception: `wpPrefix` is the tight inline label for unnamed waypoints
  // ("WP 3" / "נק׳ 3"); do not expand to "Waypoint 3".
  wpPrefix: 'WP ',                                  // short prefix for unnamed waypoints — see rule above
  summaryWaypoints: 'Waypoints',                    // stats panel total
  tbAddWp: '✏️ Add waypoint (A)',                    // toolbar Edit button
  tbAddWpTitle: 'Click map to drop a waypoint (click button again to stop)',
  tbAddLine: 'Connect spots',
  tbAddLineTitle: 'Drag between two chart points, or tap twice to connect them',
  tbDrawTools: 'Line or frequency arrow',
  tbDrawToolsTitle: 'Draw a line or place a frequency arrow',
  tbAddFreqArrow: 'Frequency arrow',
  tbAddFreqArrowTitle: 'Tap the chart to place a frequency arrow there',
  freqArrowTitle: 'Frequency arrow',
  freqArrowStation: 'Station',
  freqArrowCustom: 'Custom',
  freqArrowOwn: 'Your change in the frequency table',
  freqArrowDragHint: 'Drag the round handle to turn and stretch the arrow.',
  freqArrowName: 'Station name',
  freqArrowHebrewOnly: 'Hebrew letters only',
  deleteFreqArrow: '🗑 Delete frequency arrow',
  tbShowHotspots: 'Show hotspots',                  // Route hotspot visibility toggle
  tbShowHotspotsTitle: 'Show hotspot highlighting without changing waypoint hotspot settings',
  tbShowWpNames: 'Show waypoint names',             // Display toggle
  tbAutoWpNameAngle: 'Turn labels with the kites',
  tbAutoWpNameAngleTitle: 'Waypoint names, cumulative times, minute marks, leg distances, identification points, frequency callouts and radial/DME arrows read the way their leg\u2019s kite figures read: turn the printed chart to fly a leg and they all read with its kite. Off: upright on the screen',
  tbShowWpNamesTitle: 'Show waypoint names (off = empty circle)',
  sliderStandardSuffix: '(standard)',
  tbWpSize: 'Waypoint size',                        // Display slider label
  tbWpSizeTitle: 'Waypoint circle and name size',
  inspVorFix: 'Radial/DME arrow on the map',
  inspVorFixTitle: 'Show this point\'s radial/DME arrow (station, radial, D-). Saved with the route.',
  inspVorFixNoVorTitle: 'No arrow without a station: choose VOR 1 above first.',
  inspVorFixOffTitle: 'Every radial/DME arrow is off: turn on Chart → Radial/DME at waypoints first.',
  tbVorTextSize: 'VOR text size',
  tbVorTextSizeTitle: 'Size of the station, radial and D- labels on the radial/DME arrows at the waypoints',
  tbMapTextSize: 'Map text size',                  // Display slider label
  tbMapTextSizeTitle: 'Size of the text drawn on the map: weather and cloud ceiling, airspace limits, airfield and VOR names, NOTAM and SIGMET tags, wind. Screen only; a print keeps the standard size',
  tbMapTextZoom: 'Text grows with zoom',            // Display checkbox under Map text size
  tbMapTextZoomNow: '×{f} at this zoom',           // readout beside the switch: what the current zoom adds
  tbMapTextZoomTitle: 'Zooming in makes the text on the map gradually larger, up to a limit; zoomed out it keeps its size. Screen only; a print keeps the standard size',
  tbNavWpSource: 'Nav waypoints from',
  tbNavWpSourceTitle: 'Which chart the nav waypoints, comm changes and leg altitudes come from. Follow chart uses the base layer, and falls back to CVFR on Satellite / OSM / Navigation.',
  tbNavWpSourceFollow: 'Follow chart',
  tbShowNavWp: 'Show/pin nav waypoints',            // Map overlay toggle
  tbShowNavWpTitle: 'Overlay published Israeli VFR reporting points',
  tbShowReporting: 'Show mandatory reports',        // reporting-type overlay toggle
  tbShowReportingTitle: 'Mark compulsory (חובה) reporting points with a ▲, also where the route covers them',
  tbImsPwx: 'Show wind/temp',                       // IMS PWX overlay toggle
  tbImsPwxTitle: 'Overlay the IMS PWX wind & temperature forecast on the map',
  tbImsPwxLevel: 'Level',
  tbImsPwxTime: 'Valid time',
  tbWxTime: 'Valid time',
  tbWxTimeTitle: 'Valid time (Zulu) of this chart',
  tbImsPwxOpacity: 'Sign opacity',
  tbImsPwxOpacityReset: 'Reset opacity',
  tbImsPwxRun: 'Model run',
  tbSigwx: '🌐 Significant weather',                // significant-weather viewer button
  tbSigwxTitle: 'View the IMS significant-weather (SIGWX) charts by valid time',
  tbSigwxTime: 'Valid time',
  tbSigwxOverlay: 'Show significant weather',
  tbSigwxOverlayTitle: 'Overlay the low-level significant-weather (SIGWX) prog chart on the map by valid time. Approximate alignment — fine-tune with ?tune. Planning aid only.',
  sigwxModalTitle: 'Significant weather charts (SIGWX)',
  sigwxMissing: 'Chart not available for this time yet.',
  sigwxUnavailable: 'Significant-weather charts are temporarily unavailable.',
  tbPwxCharts: '🌬 Wind/temp charts',               // IMS PWX original-chart viewer button
  tbPwxChartsTitle: 'View the IMS wind/temperature (PWX) charts by flight level and valid time',
  pwxModalTitle: 'Wind / temperature charts (PWX)',
  pwxMissing: 'Chart not available for this level/time yet.',
  pwxUnavailable: 'Wind/temp charts are temporarily unavailable.',
  wxPwxUnavailableWatermark: 'Wind/temp — Unavailable',
  wxSigwxUnavailableWatermark: 'Significant weather — Unavailable',
  tbShowMsa: 'Terrain vs altitude',                 // clearance shading + the leg MSA row
  tbShowMsaTitle: 'Shade only the ground that reaches your planned altitude, and show each leg\'s minimum safe altitude in the inspector',
  report: 'Reporting',
  reportingMandatory: '📍 Mandatory report',
  reportingOnRequest: '📍 Report on request',
  tbSearchPlaceholder: 'Find navigation waypoint',
  searchMicTitle: 'Speak the route: “lima lima hotel zulu, bazra”, or a frequency. Check it, then press Enter',
  searchMicStop: 'Listening. Tap again to stop',
  searchMicUnavailable: 'Speech input is not available on this device',
  searchMicNothing: 'Nothing heard. Try again, or type.',
  tbSearchHint: 'Tip: type space-separated waypoint codes (e.g. LLHZ BAZRA DEROR SHARO HADRA) and press Enter to build a route.',
  errSearchUnknown: function(t) { return 'Unknown waypoint: ' + t; },
  // A code the waypoints in use do not have, but another chart's do (ATS while CVFR is in use).
  errSearchOtherChart: function (t, where, current) {
    return t + ' is a waypoint of the ' + where + ' chart; the waypoints in use are ' + current +
      '\u2019s. Change \u201cNav waypoints from\u201d to use it.';
  },
  searchOtherChartRow: function (t, where, target) {
    return t + ' is a waypoint of the ' + where + ' chart, not of those shown \u2014 tap to use the ' +
      target + ' waypoints';
  },
  searchReplaceConfirm: 'Replace the current route with these waypoints?',
  choosePointTitle: 'Choose point',
  choosePointRoute: 'Route waypoint',
  choosePointAirfield: 'Airfield',
  choosePointNavWaypoint: 'Navigation waypoint',
  choosePointVor: 'VOR station',
  choosePointCommChange: 'Freq-change arrow',
  choosePointNotam: 'NOTAM',
  choosePointAircraft: 'Aircraft',
  tbSearchClear: 'Clear the box',
  // "?" beside the search box: what it understands, as examples to tap.
  searchHelpTitle: 'What can I search?',
  searchExIntro: 'Tap an example to try it:',
  searchExWaypoint: 'Reporting point',
  searchExAirfield: 'Airfield (ICAO code or name)',
  searchExHebrew: 'Hebrew name',
  searchExVor: 'VOR / DME',
  searchExRoute: 'A route: codes with spaces, then Enter',
  searchExDecimal: 'Coordinates, decimal',
  searchExDms: 'Coordinates, degrees minutes seconds',
  searchExPacked: 'Coordinates, flight-plan style',
  searchExMore: 'Also: your own route points, notes, NOTAM numbers, and LSA areas when shown.',
  tbRouteCheck: '\u2713 Route check',
  tbRouteCheckTitle: 'Airspace, NOTAMs, SIGMET/AIRMET and ceiling against this route, at the time you plan to fly it',
  routeCheckTitle: 'Route check',
  routeCheckWorking: 'Asking airspace, NOTAMs, SIGMET/AIRMET, the aerodrome reports and the forecast along the route\u2026',
  whyRouteCheckOff: 'Route check is switched off',
  routeCheckNeedRoute: 'Draw a route first: there is nothing to check yet.',
  routeCheckWindow: 'Checked for',
  routeCheckClear: 'Nothing found against this plan in that window.',
  routeCheckVerdictClosed: (fields) => 'Closed by NOTAM: ' + fields,
  routeCheckClosedAt: (icao, arr) => icao + (arr ? ' at arrival' : ' at departure'),
  routeCheckVerdictStop: (n) => 'Route blocked: ' + (n === 1 ? 'a leg crosses active airspace at its planned altitude' : n + ' legs cross active airspace at their planned altitudes'),
  routeCheckVerdictWarn: (n) => (n === 1 ? '1 warning' : n + ' warnings') + ' to read before you fly',
  routeCheckCouldNotAsk: 'Not checked (no data):',
  routeCheckNothing: 'nothing',
  routeCheckNotRead: 'could not be read',
  routeCheckFound: (n) => n + ' found',
  routeCheckSrcAirspace: 'airspace',
  routeCheckSrcNotams: 'NOTAMs',
  routeCheckSrcHazards: 'SIGMET/AIRMET',
  routeCheckSrcCeiling: 'aerodrome reports',
  routeCheckWeatherReports: 'Weather reports near the route (METAR / TAF)',
  routeCheckNoWeatherReports: 'No weather reports available for airfields near this route.',
  routeCheckSrcCloud: 'forecast along the route',
  routeCheckCloudEst: 'Estimated cloud base',
  routeCheckAgl: 'AGL',
  routeCheckLowCover: 'low cloud',
  routeCheckLegPlanned: 'leg planned',
  routeCheckNoLegAlt: 'no altitude planned \u2014 nothing to judge it against',
  routeCheckPartlyRead: 'part of it could not be read',
  routeCheckCeilingClearance: 'CVFR: at least 1,000 ft vertical clearance from BKN/OVC',
  routeCheckScatteredClearance: 'CVFR: keep 1.5 km horizontally from individual clouds; horizontal clearance cannot be checked from this report',
  routeCheckCrossedAt: 'crossed at',
  routeCheckNoAlt: 'crossed, and no altitude is planned for that leg',
  routeCheckCeiling: 'ceiling',
  routeCheckLayer: 'layer',
  routeCheckForecast: 'forecast',
  routeCheckObserved: 'reported',
  routeCheckLowestLeg: 'lowest planned leg',
  routeCheckFrom: 'from',
  routeCheckUntil: 'until',
  routeCheckSfc: 'SFC',
  routeCheckUnl: 'unlimited',
  tbSearchOpen: '🔍 Find (Ctrl-F)',
  tbSearchOpenTitle: 'Open the search overlay (Ctrl/Cmd-F)',
  tbRouteTemplates: '🧭 Templates',
  tbRouteTemplatesTitle: 'Build a ready-made route',
  tbRouteLibrary: '💾 Saved routes',
  tbRouteLibraryTitle: 'Save, load and manage your routes (stored on this device)',
  tbSaveRoute: '💾 Save route',
  tbSaveRouteTitle: 'Save the current route to your saved routes',
  tbLoadRoute: '📂 Load route',
  tbLoadRouteTitle: 'Open your saved routes to load one',
  routeFileSave: 'Save route',
  routeFileSaveShort: 'Save',
  // v: the store's version, '' when not known; b: the web build in it.
  appUpdateVersion: function (v, b) { return (v ? 'Version ' + v + ' · build ' : 'Build ') + b; },
  appUpdateCurrent: 'Up to date',
  appUpdateAvailable: function (size) { return 'Update available' + (size ? ' · ' + size : ''); },
  appUpdatePending: 'Update ready: installs the next time NavAid starts, or when you come back to it after a while',
  appUpdatePendingFlight: 'Update ready: waits until your position stops showing',
  appUpdateWaitWifi: 'downloads by itself on Wi-Fi',
  appUpdateWaitCharts: 'after the charts finish copying',
  appUpdateRestart: 'Restart now',
  appUpdateLater: 'Later',
  offlineCvfrAskTitle: 'Keep the CVFR chart offline?',
  offlineCvfrAskText: function (mb) {
    return 'About ' + mb + ' MB, kept on this phone so the chart works with no signal. This phone does not tell NavAid whether it is on Wi-Fi, so download when you are.';
  },
  offlineCvfrAskOk: 'Download now',
  tbTourReplay: 'Show the tour',
  tourNext: 'Next', tourBack: 'Back', tourSkip: 'Skip', tourDone: 'Done',
  tourCheckTitle: 'Check the route',
  tourCheckText: 'Airspace, NOTAMs, SIGMET/AIRMET and ceiling against the route, at the time you plan to fly it. Dimmed until there is a route. Above it, Layers switches the chart and its overlays.',
  tourEditTitle: 'Edit the route',
  tourEditText: 'Add a waypoint or a note, undo, clear the map; Fit sizes the page or the route to the screen; the person button opens your pilot details. Tap a lit button again to stop.',
  tourMeasureTitle: 'Measure',
  tourMeasureText: 'With your position showing, tap the ruler, then a point: distance, bearing and time from the aircraft. Nothing is added to the route.',
  tourLockTitle: 'Edit lock',
  tourLockText: 'Shut, nothing on the route can move. It locks by itself while your position is showing.',
  tourLegendTitle: 'Legend and route totals',
  tourLegendText: 'The button opens the key to the chart symbols beside it; press it again to close. At the bottom left of the map, the route\u2019s legs, distance, time and fuel, once there is a route.',
  tourDialTitle: 'Turn and zoom the chart',
  tourDialText: 'Drag the dial to turn the chart, tap it to turn by 90°; the red needle points north; hold it for the compass. + and − zoom.',
  tourDialTextPhone: 'Drag the dial to turn the chart, tap it to turn by 90°; the red needle points north; hold it for the compass. + and − zoom; ⓘ shows the chart credits.',
  tourLocationTitle: 'Your position',
  tourLocationText: 'Shows the aircraft on the map, with speed, altitude and track at the top.',
  tourRecordTitle: 'Record',
  tourRecordText: 'Records the flight as a track you can show again and export.',
  tourCommfailTitle: 'Comm fail',
  tourCommfailText: 'Lost the radio? A route to the nearest field with a published procedure, with the squawk and the tower\u2019s phone.',
  tourCommfailTextPhone: 'Lost the radio? A route to the nearest field with a published procedure, with the squawk and the tower\u2019s phone. Beside it: the language.',
  tourMenuTitle: 'Menu',
  tourMenuText: 'Charts, extra layers (NOTAM, weather, airspace), the flight plan, and settings.',
  tourMenuTextPhone: 'Menu: charts, layers (NOTAM, weather, airspace) and settings. Plan: the flight plan. The Legend button at the bottom left opens the key to the symbols, with the route totals beside it.',
  tourMenuTextDesk: 'Save, Saved routes, the menus and the flight plan; then language, shortcuts (?), more links and the simulator. At the bottom: the Legend and the time slider.',
  tourSearchTitle: 'Find',
  tourSearchText: 'Type a waypoint or airfield, or several codes (LLHZ BAZRA DEROR) to build a route.',
  tourHoldTitle: 'Press and hold the map',
  tourHoldText: 'Hold a finger on any point: what is there, add it as a waypoint or a note, or fly Direct to it.',
  recIndicatorLabel: 'REC',
  recIndicatorTitle: 'Recording the flight',
  tourLiveRecTitle: 'Recording',
  tourLiveRecText: 'Red while this flight is being recorded (on a phone, the Record button itself). It stops with Record, or when you turn Location off, and is kept in Saved routes.',
  tourLiveReadTitle: 'Speed, altitude, track',
  tourLiveReadText: 'Your ground speed, altitude and magnetic track, from the GPS.',
  tourLiveStatusTitle: 'GPS quality',
  tourLiveStatusText: 'How good the position is. Tap it for the accuracy, the satellites and the last fix.',
  tourLiveFollowTitle: 'Follow',
  tourLiveFollowText: 'Keeps the chart on your aircraft. Move the map and it waits, then brings you back; tap it to stop following.',
  tourLiveOrientTitle: 'North up or heading up',
  tourLiveOrientText: 'Turns the chart so your track points up, or back to north up.',
  tourLiveVoiceTitle: 'Spoken alerts',
  tourLiveVoiceText: 'Speaks the in-flight alerts: next leg, altitude, TOP, off route. Tap it to silence them.',
  tourLiveShareTitle: 'Follow me',
  tourLiveShareText: 'Shares a live link to your position, for someone on the ground to follow.',
  tourLiveLineTitle: 'The heading line',
  tourLiveLineText: 'The dashed line ahead of you, marked at 2, 5 and 10 nm and at 2 and 5 minutes. In a turn it bends into a quarter circle the way you turn, with the distances only.',
  appUpdateReadyTitle: 'Update ready',
  appUpdateReadyText: function (v) {
    return 'A new version of NavAid has been downloaded' + (v ? ' (' + v + ')' : '') +
      '. Restart now to use it? It takes a couple of seconds, and your route and settings stay.';
  },
  apkUpdateTitle: function (v) { return 'NavAid ' + v + ' is available'; },
  apkUpdateText: 'A new version of the app is out. Download it and install it over this one: your routes and settings stay. Do not uninstall first.',
  apkUpdateDownload: 'Download',
  playUpdateReadyTitle: 'Update downloaded',
  playUpdateReadyText: function (v) {
    return 'A new version of NavAid has been downloaded from Google Play. Restart now to use it? ' +
      'It takes a couple of seconds, and your route and settings stay.';
  },
  appUpdateUnknown: 'Could not check for updates (no connection?)',
  appUpdateChecking: 'Checking…',
  appUpdateDownloading: 'Downloading…',
  appUpdateDownloadingPct: function (pct) { return 'Downloading… ' + pct + '%'; },
  appUpdateCheck: 'Check again',
  appUpdateDownload: 'Download now',
  appUpdateFailed: function (why) { return 'Download failed: ' + why; },
  appUpdateCellularTitle: 'Download on mobile data?',
  appUpdateCellularText: function (size) { return 'The update uses about ' + size + ' of mobile data. It installs the next time NavAid starts, never during a flight.'; },
  routeDefaultName: function (when) { return 'Route ' + when; },
  routeFileSaveTo: function (name) { return 'Save to "' + name + '"'; },
  routeFileMyRoutes: 'Saved routes',
  routeFileUnsaved: 'Unsaved changes',
  routeFileOverwriteTitle: function (name) { return 'Save "' + name + '"?'; },
  routeFileOverwriteText: 'This route was opened from Saved routes and has changed since.',
  routeFileOverwrite: 'Save over it',
  routeFileSaveAsNew: 'Save as a new route…',
  routeLibraryTitle: 'Saved routes',
  routeLibrarySaveCurrent: 'Save current route',
  routeLibraryNamePlaceholder: 'Route name',
  routeLibraryEmpty: 'No saved routes yet',
  routeLibraryLoad: 'Load',
  routeLibrarySave: 'Save',
  routeLibrarySaveConfirm: function (name) { return 'Overwrite "' + name + '" with the current route?'; },
  routeLibraryShow: 'Show',
  routeLibraryHide: 'Hide',
  routeLibraryExportGpx: 'GPX',
  routeLibraryExportJson: 'JSON',
  routeLibraryRename: 'Rename',
  routeLibraryDuplicate: 'Duplicate',
  routeLibraryDelete: 'Delete',
  routeLibraryDeleteConfirm: 'Delete this saved route?',
  routeLibraryReplaceConfirm: 'Replace the current route with this saved route?',
  routeOpenReplaceConfirm: 'Replace the route on your map with the one in this file?',
  routeLibraryExport: 'Export library',
  routeLibraryProfile: 'Profile',
  routeLibraryGroupRoutes: 'Saved routes',
  routeLibraryGroupTracks: 'Recordings',
  routeLibraryShowLabel: 'Show',
  routeLibraryShowAll: 'Everything',
  routeLibraryNoRoutes: 'No saved routes yet.',
  routeLibraryNoTracks: 'No recordings yet.',
  routeLibraryProfileTitle: 'Altitude and planned speed along this saved route, without loading it',
  routeProfileNothing: 'Not enough route to draw a profile.',
  trackProfileTitle: 'Altitude and ground speed actually flown on this recording',
  trackProfileNoAlt: 'No altitude recorded',
  trackProfileFlown: 'flown',
  routeProfileExport: '⤓ PNG',
  routeProfileExpand: '⤢',
  routeProfileExpandTitle: 'Open the profile larger',
  profileLegendAlt: 'altitude',
  profileLegendPlannedSpeed: 'planned speed',
  profileLegendGs: 'ground speed',
  profileLegendFlown: 'flown',
  profileLegendPlanned: 'planned',
  debriefBtn: 'Debrief',
  debriefBtnTitle: 'Play the flight back on the map, with its altitude, speed and times',
  debriefTitle: 'Flight debrief',
  debriefNotLive: 'Turn Location, Record and the simulator off first: a replay on the map could be taken for your own position.',
  debriefNoTimes: 'This recording has no times, so it cannot be played back.',
  debriefCoarse: 'Saved by an older version with less detail: the phases, speed and climb are approximate.',
  debriefPlanOwn: 'the route of this flight',
  debriefPlanElsewhere: 'This flight did not come near that route.',
  debriefPlay: 'Play',
  debriefPause: 'Pause',
  debriefTime: 'Time in the flight',
  debriefRate: 'Replay speed',
  debriefMore: 'Show the chart and figures',
  debriefLess: 'Hide the chart and figures',
  debriefTabAlt: 'Altitude',
  debriefTabSpeed: 'Speed',
  debriefTabClimb: 'Climb',
  debriefZoomIn: 'Zoom the chart in',
  debriefZoomOut: 'Zoom the chart out',
  debriefGoTo: 'Go to this moment',
  debriefResize: 'Drag to change the height, double-click for the usual size',
  debriefBlock: 'Block time',
  debriefAir: 'In the air',
  debriefDistance: 'Distance',
  debriefMaxAlt: 'Highest',
  debriefMaxKt: 'Top ground speed',
  debriefMaxOff: 'Furthest off route',
  debriefPhase_stop: 'Stopped',
  debriefPhase_taxi: 'Taxi',
  debriefPhase_takeoff: 'Takeoff',
  debriefPhase_climb: 'Climb',
  debriefPhase_cruise: 'Level',
  debriefPhase_descent: 'Descent',
  debriefPhase_manoeuvre: 'Manoeuvring',
  debriefPhase_landing: 'Landing',
  trackProfileCompareWith: 'Compare with',
  trackProfileCompareNone: '— nothing —',
  trackProfileCompareMap: 'the route on the map',
  profileLegendTerrain: 'terrain',
  profileLegendMsa: 'safe alt',
  routeProfileExportTitle: 'Save the profile as an image, or share it',
  routeLibraryImport: 'Import library',
  routeLibraryImportNone: 'No valid routes in that file',
  geoImportNothing: 'No route or track in that file',
  geoImportTrackName: 'Imported track',
  geoImportTrackSaved: function (name) { return 'Track saved to Saved routes and shown: ' + name; },
  routeLibrarySaved: function (name) { return name + ' saved'; },
  errRouteLibraryCorrupt: 'Your saved-route library is corrupted and could not be read. Export or discard it from the Saved routes menu before saving new routes.',
  routeLibraryCorruptBanner: 'Saved routes could not be read (the stored data is corrupted). Export the raw data to try to recover it, or discard it to start fresh. Saving is blocked until then.',
  routeLibraryExportCorrupt: 'Export corrupted data',
  routeLibraryExportEmpty: 'No saved routes to export yet.',
  routeLibraryImportedN: function(n) { return n + ' route(s) imported'; },
  errRouteLibraryWriteFailed: 'Those routes could not be saved to this device (storage full, or the saved-route library is unreadable). Nothing was imported.',
  routeLibraryImportSkipped: function(added, skipped) {
    return added + ' route(s) imported, ' + skipped + ' skipped (not a valid route)';
  },
  errNotRouteLibrary: 'That file is not a saved-routes library (expected a list of routes).',
  routeLibraryDiscardCorrupt: 'Discard corrupted library',
  routeLibraryDiscardCorruptConfirm: 'Discard the corrupted saved-route library and start with an empty one? This cannot be undone — export it first if you might want to recover it.',
  routeLibraryGdriveSync: 'Sync with Google Drive',
  routeLibraryGdriveSyncing: 'Syncing…',
  routeLibraryGdriveSynced: 'Synced with Google Drive',
  routeLibraryGdriveError: 'Drive sync failed',
  routeLibraryGdriveAutoSyncFailed: 'Not synced to Drive — saved on this device. Sync from Saved routes to retry.',
  fpTimeUnitsTitle: 'Elapsed time, mm:ss (not a clock time)',
  fpEtd: 'Departure (ETD)',
  fpEtdShort: 'ETD',
  fpEtdSoon: function (n) { return 'Now + ' + n + ' min'; },
  fpEtdSoonTitle: 'The soonest a routes plan can be filed for: now plus the filing lead, to the next quarter hour',
  qtimeHour: 'Hour',
  fpEtdTimeUtc: 'Departure time (UTC)',
  fpLocalShort: function (t) { return t + ' local'; },
  qtimeMinute: 'Minutes',
  // The destination's last landing (airfield-hours.js): the last one its published hours allow
  // that day (Herzliya: twilight end minus 10 minutes, or 19:30). Said for an arrival near
  // sunset, or with no departure time for the plan's date (asked: "I don't see the last
  // landing time; dest is LLHZ").
  // "~": worked out from the sun (twilight, sunset), good to a couple of minutes.
  fpFieldLastLandingShort: function (t, approx) { return 'Last landing ' + (approx ? '~' : '') + t; },
  fpFieldLastLanding: function (name, t, approx) {
    return 'Last landing at ' + name + ': ' + (approx ? '~' : '') + t + ' (published hours)';
  },
  fpEtdTitle: 'Planned take-off time. The ETA column and the last-landing check count from it; the flight-plan filing dialog uses the same departure.',
  fpEtdDate: 'Departure date',
  fpEtdTime: 'Departure time (local)',
  fpEtaZulu: 'Times in UTC',
  fpEtaZuluTitle: 'Show the ETAs and the last landing in UTC (Z) instead of local time',
  fpEta: 'ETA',
  fpEtaTitle: 'Clock time over the leg\u2019s To point: departure + cumulative time, at the planned speeds (no wind)',
  fpEtaLateTitle: function (t) { return 'Close to the last landing (' + t + ')'; },
  fpNotamShut: function (name, id, arr) { return name + ' is closed by NOTAM ' + id + ' at the ' + (arr ? 'arrival' : 'departure'); },
  fpEtaClosedTitle: function (name) { return name + ' is outside its published hours at this time'; },
  fpDepClosed: function (name, opens) {
    return name + ' is outside its published hours at the departure' + (opens ? ' (opens ' + opens + ')' : '');
  },
  fpDestClosed: function (name, opens) {
    return name + ' is outside its published hours at the arrival' + (opens ? ' (opens ' + opens + ')' : '');
  },
  fpArrival: function (eta) { return 'Arrival ' + eta; },
  fpLateFinding: function (name, t) { return 'Arrival close to the last landing at ' + name + ' (' + t + ')'; },
  startRouteHere: '➕ Start route here',
  addToRoute: '➕ Add to route',
  alreadyOnRoute: '✓ Already on the route',
  trackFlownTwiceToast: 'This leg is already flown out and back — a track can be flown twice, once each way',
  emptyRouteHint: 'Click a point on the map to start a route',
  emptyRouteHintTouch: 'Tap a point on the map to start a route',   // coarse pointer: there is no click
  // Phone-width display labels. Full titles ("Time (mm:ss)", "Fuel (gal)") pushed the
  // table 111px past a 375px screen on their own. CSV/export headers are unaffected --
  // those come from fpHeaders, which is the export contract.
  fpHeadersNarrow: { dist: 'NM', speed: 'kt', alt: 'Alt', time: 'Time', fuel: 'Fuel',
    cumTime: 'Cum', cumFuel: 'Cum fuel' },
  fpMobileSummary: function (legs, nm, time, gal) {
    return legs + (legs === 1 ? ' leg · ' : ' legs · ') + nm + ' NM · ' + time + ' · ' + gal + ' gal';
  },
  vorInfoType: 'Type',
  vorInfoChannel: 'Channel',
  vorInfoHours: 'Hours',
  vorInfoRange: 'Range',
  vorInfoRangeNone: 'not published',
  vorInfoElev: 'DME antenna',
  vorInfoLimits: 'Limits',
  vorInfoOutOfRange: 'This point is {dme} NM out — beyond the published {cov} NM coverage.',
  vorInCoverage: '{dme} NM — within the published {cov} NM coverage.',
  vorDmeOnlyReadout: function (dme) { return dme + ' NM (DME only)'; },
  searchKindRouteWp: 'on your route',
  searchKindNote: 'note',
  routeLibraryGdriveSyncSettings: 'Match display settings across my devices',
  // Named in full because the pilot profile is personal data leaving the device, and
  // a checkbox reading "settings" does not suggest a licence number is among them.
  routeLibraryGdriveSyncPii: 'Sync backs up your settings to your Google Drive, with your pilot details (name, licence, phone, email) and aircraft. The AIS filing address never leaves this device.',
  routeLibraryGdriveSyncPiiAi: 'Nor do AI keys.',
  routeLibraryGdriveSyncSettingsTitle: 'Display settings (layers, colours, sizes and the like) from your other devices. Your aircraft, pilot details and corrections sync either way.',
  routeLibraryGdriveRestore: 'Restore this device from backup',
  routeLibraryGdriveRestoreConfirm: 'Replace this device\u2019s settings with the backup on Google Drive? The app reloads.',
  routeLibraryGdriveRestoreNone: 'No settings backup on Drive yet',
  routeLibraryGdriveFirstBackup: function (when) { return 'Google Drive has a settings backup from ' + when + '. Restore it on this device?'; },
  routeLibraryGdriveReplaceBackup: 'Replace the backup on Google Drive with this device\u2019s settings?',
  routeLibraryGdriveSettingsApplied: 'Settings updated — reloading…',
  routeLibraryGdriveFirstSyncConflict: 'This device and Google Drive both have settings for: {keys}.\n\nOK = REPLACE this device\'s values with the ones from Drive.\nCancel = do nothing (sync again to choose).',
  routeLibraryGdriveKeepThisDevice: 'Keep THIS device\'s settings and update Google Drive?',
  routeLibraryGdriveSettingsSkipped: 'Settings not synced — sync again to choose which device wins.',
  routeLibraryGdriveStorageFull: 'This device could not store the settings (storage full).',
  routeLibraryGdriveRaced: 'Another device changed this while syncing — nothing was overwritten. Sync again.',
  routeTemplatesTitle: 'Route templates',
  routeTemplateRoute: 'Route',
  routeTemplateFrom: 'From',
  routeTemplateTo: 'To',
  routeTemplateVia: 'Via',
  routeTemplateSpeed: 'Speed (kt)',
  routeTemplateSwap: 'Swap From and To',
  routeTemplateSwapNone: 'No route template goes back the other way',
  routeTemplateApply: 'Build route',
  routeTemplateEmpty: 'No route templates available',
  routeDest: 'Route to',
  routeDestPick: 'Choose…',
  routeTemplateLoadError: 'Could not load route templates.',
  routeTemplateReplaceConfirm: 'Replace the current route with this template?',
  routeTemplateBadSpeed: 'Enter a valid speed in knots.',
  routeTemplateReady: function(name, speed) {
    return name + ' template loaded at ' + speed + ' kt';
  },
  routeTemplateReturnLoaded: function(name) {
    return 'Reversed onto the published return route (' + name + ')';
  },
  routeTemplateWrongLayer: function(name, current, need) {
    return 'Can\'t load "' + name + '" on the ' + current + ' layer. Switch to the ' +
      need + ' layer, load the route, then change layer after if required.';
  },
  deleteWp: '🗑 Delete waypoint (D)',
  wpDeletedToast: 'Waypoint deleted · Undo brings it back',
  deleteLeg: '🗑 Delete leg (D)',                                             // leg inspector
  legDeletedToast: 'Leg deleted · Undo brings it back',
  deleteLegWhyMiddle: 'Only the first or last leg can be deleted — delete a waypoint to change a middle leg',
  deleteLegWhyNone: 'No leg selected',                  // inspector button
  inspHotspotSet: '🔥 Mark as hotspot',
  inspHotspotClear: '🔥 Clear hotspot',
  inspHotspotTitle: 'Highlight this route waypoint as a hotspot on the map',
  resetWpName: '↻ Reset waypoint name',             // inspector — reference snap or clear (placeholder)
  resetWpNameTitle: 'Set name to the nearest reference (airfield / nav-WP), or clear when off-grid (dimmed sequence label)',
  tbResetAllWpNames: '↻ Reset all waypoint names',
  tbResetAllWpNamesTitle: 'Set each name to its nearest reference, or clear when off-grid',
  resetAllWpNamesConfirm: 'Reset all waypoint names to their nearest reference codes, or clear when off-grid (sequence placeholders)?',
  resetLegMarkers: '↻ Reset marker position',       // inspector leg button — reset label offsets
  addReportPoint: 'Add identification-point marker',  // inspector leg button — drop a נקי הזדהות oval on the leg
  resetLegMarkersTitle: 'Reset marker position',
  hideLegKite: '⊘ Hide kite',                  // inspector leg button — hide this leg's nav kite
  showLegKite: '◉ Show kite',
  hideLegKiteTitle: "Hide this leg's heading / time / altitude kite, both directions. The leg, its other markers and the flight plan are unchanged — click the leg line to bring the kite back.",
  showLegKiteTitle: "Draw this leg's heading / time / altitude kite again",
  hideLegDrift: '⊘ Hide drift lines',          // inspector leg button — hide this leg's drift cone
  showLegDrift: '◉ Show drift lines',
  hideLegDriftTitle: "Hide this leg's dashed drift lines. The leg, its kite and the flight plan are unchanged — click the leg line to bring them back.",
  showLegDriftTitle: "Draw this leg's dashed drift lines again",
  resetAllConfirm: 'Reset all marker positions to default (leg markers, frequency callouts, radial/DME arrows)? This will clear any manual adjustments.',
  clearConfirm: 'Remove all waypoints and notes?',
  errBadCoords: 'file has invalid waypoint coordinates',
  // --- end English UI copy (waypoint-related keys above) --------------

  noteDefault: 'Note',
  noteInspTitle: 'Note',
  rpInspTitle: 'Identification point',
  errLoadFile: 'Could not load file: ',
  errStorageFull: 'Auto-save failed: browser storage is full. Export your route to keep it.',
  errInvalidRoute: function(msg) { return 'Invalid route file: ' + msg; },
  errInvalidNavWaypoints: function(msg) { return 'Invalid nav-waypoints data: ' + msg; },
  errInvalidVors: function(msg) { return 'Invalid VOR data: ' + msg; },
  tbShowVor: 'Show VOR stations',
  tbShowVorTitle: 'Overlay Israeli VOR/DME stations and pick a reference for radial/DME',
  tbShowLsa: 'Show LSA bubbles',
  tbShowLsaTitle: 'Overlay LSA airspace areas (bubbles) — shown on the Low Alt layer',
  vorRefLabel: 'VOR Reference',
  vorRef1Label: 'VOR 1',
  vorRef2Label: 'VOR 2',
  vorRefNone: '— none —',
  tbShowWind: 'Show per-leg wind effect',
  tbShowWindTitle: 'Show the wind inputs, the per-leg wind arrows, and the wind-corrected readout in the leg inspector',
  tbSigmet: '⚠ SIGMET',
  chooseLsaBubble: 'LSA bubble',
  bubbleAltBand: 'Altitude band',
  unitFeet: 'ft',
  unitNm: 'nm',
  bubbleActive: 'Active',
  bubbleWeekendOnly: 'Weekends & holidays only',
  bubbleWeekendTag: 'weekend',
  bubbleOpenAll: 'Open all day',
  tbSigmetTitle: 'Active international SIGMET hazard areas for the Israel region (source: NOAA AWC)',
  tbShowNotam: 'Show NOTAMs',
  tbShowNotamTitle: 'Overlay active NOTAM areas for the Israel FIR (LLLL). Click “NOTAM list” for the full texts. Planning aid only.',
  tbShowAirmet: 'Show AIRMETs',
  tbShowSigmet: 'Show SIGMETs',
  tbShowSigmetTitle: 'Overlay the areas of active SIGMETs (this FIR and its neighbours) that the feed gives as polygons. Planning aid only.',
  tbShowAirmetTitle: 'Overlay active IMS AIRMET hazard areas for the Tel Aviv FIR (mountain obscuration, IFR, surface wind). Source: ims.gov.il. Planning aid only.',
  tbNotamList: '📋 NOTAM list',
  tbNotamListTitle: 'Show all active NOTAMs for the Israel FIR as text',
  tbLsaList: '📋 LSA bubbles',
  tbLsaListTitle: 'List the LSA airspace bubbles; click one to zoom to it',
  lsaModalTitle: 'LSA bubbles',
  lsaUnnamed: 'Unnamed area',
  lsaEmpty: 'No LSA areas on this layer.',
  lsaWeekend: 'weekend',
  tbMosaic: '🛰 Mosaic',
  tbMosaicTitle: 'A grid of map previews, one per route waypoint',
  mosaicTitle: 'Route mosaic',
  mosaicEmpty: 'Add route waypoints first.',
  mosaicOpen: 'Open map view',
  mosaicLayer: 'Mosaic layer',
  mosaicZoom: 'Zoom',
  mosaicSize: 'Size',
  mosaicResetZoom: 'Reset zoom',
  mosaicResetSize: 'Reset size',
  mosaicPrint: '🖨 Print',
  tbLookAheadTitle: 'Look ahead: 0 = now; +N = N hours from now',
  notamTimeNow: 'Now',
  notamTimeAt: function(h, t) { return '+' + h + 'h · ' + t; },
  notamModalTitle: 'Active NOTAMs',
  notamModalTitleComing: 'NOTAMs not yet active',
  notamNew: 'NEW',
  notamNewCount: function (n) { return n + ' new'; },
  notamNewWord: 'new',
  notamNone: 'No active NOTAMs.',
  notamUnavailable: 'NOTAMs unavailable.',
  notamUpdated: function(t) { return 'Updated ' + t; },
  notamStaleNote: 'may be out of date',
  notamShowAll: 'Include not yet active',
  notamShowAllTitle: 'Also list NOTAMs that are published but have not started yet',
  notamGroupNow: 'Active',
  notamGroupComing: 'Not yet active',
  notamStartsAt: (t) => 'from ' + t,
  notamRaw: 'Raw',
  notamDecoded: 'Decoded',
  notamFilterLabel: 'Filter NOTAMs by airfield',
  notamFilterAll: 'All',
  notamSearchPh: 'Search NOTAM text…',
  notamFilterGlobal: 'Global (FIR)',
  notamSortLabel: 'Sort NOTAMs',
  notamSortRelevance: 'Relevance',
  notamSortNumber: 'NOTAM number',
  notamSortStart: 'Start time',
  notamSortEnd: 'End time',
  notamShowOnMap: 'Show on map',
  notamOpenAirfield: 'Open the airfield',
  sigmetReadout: function(n) { return '⚠ ' + n + ' SIGMET'; },
  sigmetNone: 'No SIGMET in effect',
  sigmetUpdated: function(t) { return 'SIGMET updated ' + t; },
  sigmetReadoutClickHint: 'Click to decode',
  sigmetModalTitle: 'Active SIGMETs',
  airmetModalTitle: 'Active AIRMETs',
  airmetValid: 'Valid',
  airmetRaw: 'Raw',
  tbAirmet: '⚠ AIRMET',
  tbAirmetTitle: 'Read the decoded text and validity of each active AIRMET (IMS, Tel Aviv FIR)',
  sigmetRaw: 'Raw',
  tbWindDir: 'Wind °',
  tbWindDirTitle: 'Route-wide wind direction (degrees true, the direction the wind blows FROM)',
  tbWindSpeed: 'Wind kt',
  tbWindSpeedTitle: 'Route-wide wind speed in knots. 0 = calm (no wind effect)',
  windReadout: function(dir, speed) {
    return 'Wind ' + dir + '/' + speed;
  },
  vorName: 'Name',
  vorFreq: 'Frequency',
  vorUseRef: 'Use as reference VOR',
  vorRefActive: '✓ Reference VOR (tap to clear)',
  vorUse1: 'Use as VOR 1',
  vorUse1Active: '✓ VOR 1',
  vorTapToClear: 'tap to clear',
  vorUse2: 'Use as VOR 2',
  vorCourse: 'Course (°M)',
  vorCourseAdd: 'Add a course (°M)',
  vorCourseOf: 'Course from',
  vorCourseNew: 'e.g. 042',
  vorCourseDel: 'Remove this course',
  vorCourseNoRadial: 'A DME-only station gives no radial, so no course',
  vorCourseDefaultLen: function(nm) { return 'Range not published: drawn to ' + nm + ' NM'; },
  vorUse2Active: '✓ VOR 2',
  vorReplaces: function(id) { return ' — replaces ' + id; },
  vorSwapWith: function(id) { return ' — swaps with ' + id; },
  elevation: 'Elevation',
  navHebrew: 'Waypoint name',
  vorFrom: function(id) { return 'From ' + id + ' VOR'; }, // inspector / readout prefix
  vorRadialDme: function(rad, dme) {                  // e.g. "R-263° / 12.4 NM"
    return 'R-' + rad + '° / ' + dme + ' NM';
  },
  primary: 'Primary',
  secondary: 'Secondary',
  ground: 'Ground',
  groundWest: 'Ground W',
  groundEast: 'Ground E',
  approach: 'Approach',
  approachSecondary: 'Approach 2',
  tma: 'TMA',
  tmaSecondary: 'TMA 2',
  commFail: 'Comm failure',
  commFailTitle: 'Lost radio: route to the nearest field with a published comm-failure procedure',
  commFailHeading: 'Comm failure',
  // Diversion planner (#675): nearest airfields from here, re-route direct to the chosen one.
  divert: 'Divert',
  divertEnd: 'End divert',
  divertTitle: 'Nearest airfields from here, and a direct route to the one you choose',
  divertHeading: 'Divert',
  divertWaiting: 'Waiting for your GPS position…',
  divertUseMapCentre: 'Use map centre',
  divertCancel: 'Cancel',
  divertFromGps: 'Nearest airfields from your GPS position',
  divertFromCentre: 'Nearest airfields from the map centre',
  divertRunway: 'Runway',
  divertRwyHard: 'paved',
  divertRwySoft: 'unpaved',
  divertingTo: 'Diverting to {field}',
  divertOther: 'Other field',
  divertUndo: 'Back to my route',
  divertNoFields: 'Airfields could not be loaded.',
  commFailSquawk: 'Squawk',
  commFailVia: 'via',
  commFailAt: 'at',
  commFailCallTower: 'If you have a phone, call the tower',
  commFailFromGps: 'From your GPS position',
  commFailFromMap: 'From the map centre — no GPS fix',
  commFailReplace: 'Replace your route with the comm-failure route to {field}? Undo brings your route back.',
  commFailReplaceOk: 'Route there',
  commFailOther: 'Other fields',
  commFailNoData: 'Comm-failure procedures could not be loaded.',
  commFailFromAreas: '{alt} ft from training areas {areas}',
  commFailCancel: 'Cancel comm failure',
  commFailCancelTitle: 'Put back the route and charts you had before',
  commFailCancelKept: 'Comm failure cancelled. The route was edited since, so it stays.',
  commFailWaiting: 'Waiting for your GPS position…',
  commFailUseMapCentre: 'Use map centre',
  commFailInArea: 'You are in training area {area}',
  commFailLights: 'Light signals from the tower',
  commFailLightGreenName: 'Steady green',
  commFailLightGreen: 'Cleared to land',
  commFailLightGreenFlashName: 'Flashing green',
  commFailLightGreenFlash: 'Return for landing',
  commFailLightRedName: 'Steady red',
  commFailLightRed: 'Give way and continue circling',
  commFailLightRedFlashName: 'Flashing red',
  commFailLightRedFlash: 'Aerodrome unsafe — do not land',
  commFailLightWhiteFlashName: 'Flashing white',
  commFailLightWhiteFlash: 'Land here and proceed to the apron',
  commFailLightFlareName: 'Red flare',
  commFailLightFlare: 'Do not land for the time being',
  commFailLightAck: 'Acknowledge: by day rock the wings (not on base or final); at night flash the landing or navigation lights twice.',
  commFailEnd: 'End comm failure',
  commFailChartNote: 'Fly the comm-failure chart shown on the map. The drawn line only leads to the entry point.',
  deckCommFail: 'Comm fail',
  airfieldPhone: 'Phone',
  callNumber: 'Call',
  atis: 'ATIS',
  commArrival: 'Arrival',
  commDeparture: 'Departure',
  clearance: 'Clearance',
  wxTitle: 'Weather (METAR / TAF)',
  wxLoading: 'Loading weather…',
  wxNone: 'No METAR / TAF for this field',
  wxError: 'Weather unavailable (offline or proxy blocked)',
  wxMetar: 'METAR',
  wxAdWs: 'Aerodrome / Wind-shear warnings (AD / WS)',
  wxAdWsNone: 'No information',
  wxTaf: 'TAF',
  wxShowRaw: 'Show raw',
  wxShowDecoded: 'Show decoded',
  wxRefresh: 'Refresh weather',
  wxSpeak: 'Read aloud',
  wxStopSpeak: 'Stop reading',
  wxUpdated: 'Updated',
  wxSource: 'via',
  wxStale: 'older than expected — check the source',
  errInvalidAirfields: function(msg) { return 'Invalid airfields data: ' + msg; },
  errSavedRouteCorrupt: function(msg) {
    return 'Saved route could not be restored, so the original saved data was preserved. ' +
      'Export or inspect localStorage["navaid.route"] to recover it.' +
      (msg ? '\n\nDetails: ' + msg : '');
  },
  errNoLegs: 'No legs yet — drop at least two waypoints first.',
  flightPlan: 'Flight plan',
  // Shown in the table; fpHeaders stays the CSV export contract. Only the two time
  // columns differ — "13:15" beside a Zulu clock reads as a clock time, not elapsed.
  fpHeadersDisplay: ['#', 'From', 'To', 'Hdg', 'Dist (NM)', 'Speed (kt)', 'Alt (ft)', 'Time (mm:ss)', 'Fuel (gal)', 'Cum. time (mm:ss)', 'Cum. fuel', 'Radial', 'DME', ''],
  // --- nav log ---------------------------------------------------------------
  // NOT the same thing as tbNavLog below, which prints the flight plan as a PDF. This is the
  // computed sheet: an exercise's 23 columns, from CAS to a compass heading.
  tbNavTable: '📐 Flight planning form',
  tbNavTableTitle: 'The flight planning form: CAS to compass heading, leg by leg',
  navTableTitle: 'Flight planning form',
  navLogHeaders: ['LEG', 'From', 'To', 'CAS', 'PA', 'Temp', 'TAS', 'W kt', 'W dir', 'TT', 'Drift',
    'TH', 'Var', 'MH', 'Dev', 'CH', 'GS', 'Dist', 'Time', 'Cum time', 'FF', 'Fuel', 'Cum fuel'],
  navLogHeaderTitles: ['Leg', 'From', 'To', 'Calibrated airspeed', 'Pressure altitude',
    'Outside air temperature', 'True airspeed', 'Wind speed', 'Wind direction', 'True track',
    'Drift angle', 'True heading', 'Magnetic variation', 'Magnetic heading', 'Compass deviation',
    'Compass heading', 'Ground speed', 'Distance', 'Time for this leg', 'Time from departure',
    'Fuel flow', 'Fuel for this leg', 'Fuel from departure'],
  coordPointTitle: 'Coordinate',
  searchCoordHint: 'Go to this coordinate',
  navLogAtDefault: 'Already the default',
  navLogUseFieldElev: 'Back to the airfield\u2019s own elevation',
  navLogUseTuneVariation: 'Back to the variation the app uses',
  navLogDepElev: 'Departure elev (ft)',
  navLogDestElev: 'Destination elev (ft)',
  navLogVariation: 'Variation (°E)',
  navLogCasClimb: 'Climb CAS',
  navLogCasCruise: 'Cruise CAS',
  navLogCasDescent: 'Descent CAS',
  navLogClimbPa: 'Climb met at (%)',
  navLogDescentPa: 'Descent met at (%)',
  navLogUseDefaultFraction: 'Back to the standard fraction',
  navLogClimbRate: 'Climb (fpm)',
  navLogDescentRate: 'Descent (fpm)',
  navLogClimbFuel: 'Climb fuel (gal)',
  navLogCruiseGph: 'Cruise (gal/h)',
  navLogMet: 'Met table',
  navLogMetAlt: 'Alt (ft)',
  navLogMetDir: 'Wind °',
  navLogMetKt: 'Wind kt',
  navLogMetTemp: 'Temp °C',
  navLogAddRow: 'Add a level',
  navLogAddRowAt: (ft) => 'Add ' + ft.toLocaleString() + ' ft \u2014 the next level this flight has no row for',
  navLogRemoveRow: 'Remove this row',
  navLogCard: 'Compass card',
  navLogCardReset: 'Clear the card: steer what you are told to fly',
  navLogCardRowReset: 'No deviation on this heading',
  navLogCardFor: 'For (M)',
  navLogCardSteer: 'Steer (C)',
  navTableFetchMet: 'Fetch forecast',
  navTableFetching: 'Fetching…',
  navTableFetchMetTitle: 'Wind and temperature for every level this flight touches, at the middle of the route and the hour the look-ahead clock is pointing at',
  navTableFetchMetErr: 'Could not fetch the forecast.',
  navTableMetFetched: (n, at) => n + ' levels fetched into the met table, for ' + at + '.',
  navTableExport: 'Save as a file',
  navTableImported: 'Exercise loaded.',
  navTableImportBad: 'That file is not an exercise: no route and no settings in it.',
  navTableReplaceRoute: 'This exercise carries its own route. Load it? This replaces the route on your map.',
  navTableReplaceRouteOk: 'Load the route',
  navLogCsv: 'CSV',
  navLogPrint: 'Print',
  navLogNoRate: 'no rate',
  navLogNoteNoRate: 'No rate of climb: the first row cannot be worked out.',
  navLogNoteUnflyable: 'A crosswind on this route is stronger than the airspeed flown against it.',
  navLogNoteClipped: 'The descent does not fit in the route: the aeroplane arrives above the field.',
  navLogUnflyable: 'no solution',
  navLogFromTable: 'from the met table',
  navLogFromApp: 'from the route wind',
  navLogFromIsa: 'standard atmosphere — nothing typed, nothing fetched',
  navLogNoRoute: 'Draw a route with at least two points, and set a cruise altitude above both fields.',
  fpHeaders: ['#', 'From', 'To', 'Hdg', 'Dist (NM)', 'Speed (kt)', 'Alt (ft)', 'Time', 'Fuel (gal)', 'Cum. time', 'Cum. fuel', 'Radial', 'DME', ''],
  // Printed PNG plan-card column headers — fixed kneeboard set.
  planColDestination: 'Destination',
  planColDirection: 'Direction',
  planColAltitude: 'Altitude',
  planColSpeed: 'Speed',
  planColLegTime: 'Time of leg',
  planColLegFuel: 'Fuel of leg',
  planColRadial: 'Radial',
  planColDme: 'DME',
  planColComm: 'Comm freq',
  fpFreq: 'Freq',
  freqNone: 'None',
  fpHeadersShort: ['#', 'From', 'To', 'Hdg', 'Dist', 'Spd', 'Alt', 'Time', 'Fuel'],
  fpColumns: 'Columns',
  fpColumnsAll: 'All columns',
  fpSpeedInput: 'Leg speed',
  fpAltitudeInput: 'Leg altitude',
  exportPlanPlace: 'Place flight plan on the map',
  exportPlanPlaceTitle: 'Overlay the flight-plan table on the export; drag it to position it inside the page frame',
  exportPlanNoFrame: 'Place flight plan — set an A3/A4 page first',
  // Printed plan card: all or some of the waypoints lie beyond the VOR's published coverage.
  planVorOutOfRange: function (nm, all) {
    return '(! ' + (all ? 'all' : 'some') + ' waypoints beyond its ' + nm + ' NM range)';
  },
  exportPlanNoLegs: 'Place flight plan — add a route leg first',
  fpVorLabel: 'VOR',
  fpVorRadialEmpty: '—',
  fpDel: '✕',
  fpDelTitle: 'Delete leg',
  fpReturn: 'Return route',
  fpTotal: 'Total',
  fpClose: 'Close',
  fpPrint: 'Print',
  fpCsv: 'CSV',
  fpNameAria: 'Waypoint name',
  fpCsvTitle: 'Export this flight plan as CSV',
  tbNavLog: 'Nav log (PDF)',
  tbNavLogShort: 'PDF',
  tbFplShort: '\u2708 FPL',
  tbNavLogTitle: 'Open a printable kneeboard nav log — save as PDF',
  navLogTitle: 'NavAid — Nav Log',
  navLogDate: 'Date',
  navLogFreqs: 'Frequencies',
  navLogVor: 'Reference VOR',
  navLogVor2: 'VOR 2',
  fpRadial1: 'Radial 1',
  fpDme1: 'DME 1',
  fpRadial2: 'Radial 2',
  fpDme2: 'DME 2',
  navLogDepFreqs: 'Departure frequencies',
  navLogArrFreqs: 'Arrival frequencies',
  fpFuel: 'Fuel',
  fpMsa: 'MSA (ft)',
  msaLowTitle: 'Planned altitude is below the minimum safe altitude for this leg',
  profileTitle: 'Vertical profile',
  profileVs: 'V/S (ft/min)',
  profileVsHint: 'V/S shapes the departure climb on the profile and the TOC on the map; it does not change times or fuel.',
  profileVsTitle: 'Climb rate used to draw the departure climb on the profile. It does not affect leg times or fuel — those are distance and speed only.',
  fpDirection: 'Direction',
  toc: 'TOC',
  tocTitle: 'Top of climb',
  todTitle: 'Top of descent',
  tbAircraft: 'Aircraft',
  tbAircraftCustom: 'Custom figures',
  tbAircraftSettings: 'Aircraft',
  tbAircraftSettingsTitle: 'Your aircraft: call sign, type, fuel and climb figures. No route needed',
  // Settings -> Pilot (app/pilot.js): the pilot's documents and the date each is valid until.
  pilotInfoBtn: 'Pilot details',
  pilotNudge: 'Add your pilot details',
  pilotInfoBtnTitle: 'Your licence, ratings, medical and English level, with their expiry dates. Flagged before they run out',
  pilotInfoTitle: 'Pilot details',
  pilotHomeBase: 'Home base',
  pilotHomeBaseNone: '—',
  pilotInfoLicenceType: 'Licence type',
  pilotInfoStudent: 'Student',
  pilotInfoLicenceUntil: 'Licence valid until',
  pilotInfoRatings: 'Ratings',
  pilotInfoNight: 'Night',
  pilotInfoIr: 'Instrument',
  pilotInfoMe: 'Multi-engine',
  pilotInfoRatingUntil: 'Rating valid until',
  pilotInfoMedicalClass: 'Medical class',
  // ICAO classes, as the CAAI issues them: 1 for commercial pilots, 2 for private ones.
  pilotInfoMedicalClass1: '1 (commercial)',
  pilotInfoMedicalClass2: '2 (private)',
  // The filing form's field says what the address is for (fplReplyTo); here it is just the pilot's.
  pilotInfoEmail: 'Your email',
  pilotNameHint: 'English letters only',
  pilotInfoMedicalUntil: 'Medical valid until',
  pilotInfoElpLevel: 'English level (ELP)',
  pilotInfoElpUntil: 'English level valid until',
  pilotInfoNote: 'Type each date as written on the document. Items that have expired or expire soon are flagged when the app opens, in the nav log, when you file a plan and when a recording starts. Nothing is blocked.',
  pilotInfoLicenceItem: 'Licence',
  pilotInfoRatingItem: 'Rating',
  pilotInfoMedicalItem: function (c) { return 'Medical' + (c ? ' (class ' + c + ')' : ''); },
  pilotInfoElpItem: function (l) { return 'English level' + (l ? ' ' + l : ''); },
  pilotInfoExpiredOn: function (item, d) { return item + ': expired on ' + d; },
  pilotInfoExpiresOn: function (item, d) { return item + ': expires on ' + d; },
  pilotInfoValidUntil: function (item, d) { return item + ': valid until ' + d; },
  pilotInfoChipExpired: 'Expired',
  pilotInfoChipSoon: function (n) { return n === 0 ? 'Last day' : n === 1 ? '1 day left' : n + ' days left'; },
  pilotInfoOpenNotice: function (t) { return 'Pilot documents — ' + t + '. Tap to update your pilot details.'; },
  pilotInfoCheck: 'Pilot',
  pilotInfoCheckTitle: 'Your documents against the departure date: licence, rating, medical, English level',
  pilotInfoCheckOpen: 'Edit pilot details',
  pilotInfoCheckAgainst: function (d) { return 'As of the departure date, ' + d; },
  warnFplPilotExpired: function (o) { return 'Pilot documents expired by the departure date: ' + (o && o.text || '') + '.'; },
  warnFplPilotSoon: function (o) { return 'Pilot documents expiring soon: ' + (o && o.text || '') + '.'; },
  fplAckPilot: 'I know my documents above have expired, and I am filing anyway',
  pilotInfoNightHead: 'Night flight, no night rating',
  pilotInfoNightDetail: function (land, ll) { return 'Lands at ' + land + ', after the last landing (' + ll + '). Your pilot details have no night rating.'; },
  routeCheckSrcPilot: 'pilot documents',
  routeCheckVerdictPilot: 'Pilot',
  pilotInfoRecWarn: function (t) { return 'Recording — note: ' + t + '.'; },
  tbAircraftType: 'Aircraft type',
  tbAircraftTypeTitle: 'Fills the figures below with the type\u2019s typical values, and is the type the flight plan files',
  tbUsableFuel: 'Usable fuel (gal)',
  tbUsableFuelTitle: 'Sets the flight plan form\u2019s fuel endurance',
  tbClimbKt: 'Climb speed (kt)',
  tbClimbKtTitle: 'For the climb on the vertical profile',
  tbAircraftRestore: function (type) { return 'Restore ' + type + ' figures'; },
  whyAircraftAsType: 'Every figure is the type\u2019s already',
  whyAircraftNoTypeFigures: 'This type has no listed figures to restore',
  aircraftChangedFrom: function (v) { return 'Changed from the type\u2019s ' + v; },
  acCallSign: 'Call sign',
  acCallSignTitle: 'The aircraft\u2019s call sign, after 4X-: its name here, and what the flight plan form files',
  acNoCallSign: 'No call sign',
  fplRegFromPlan: 'From the flight plan\u2019s Aircraft',
  fpGphShort: 'Gal/h',
  fpTaxiShort: 'Taxi + T/O (gal)',
  acFigures: 'Figures',
  tbClimbFpm: 'Climb rate (fpm)',
  acClimbHint: 'The climb rate shapes the departure climb on the profile and the TOC on the map; it does not change times or fuel.',
  acMyAircraft: 'My aircraft',
  acNewProfile: 'New aircraft\u2026',
  acNewProfileTitle: 'New aircraft',
  acNewProfileName: 'Its call sign: the letters after 4X-, as the flight plan files it',
  acCreate: 'Create',
  unitKg: 'kg',
  acRegister: 'Register',
  acRegisterTitle: function (d) { return 'The Israeli aircraft register, data.gov.il' + (d ? ', ' + d : ''); },
  acProfileSaved: function (n) { return n + ' saved: its figures are yours to change'; },
  acDelete: 'Delete',
  acDeleteConfirm: function (n) { return 'Delete ' + n + '? Its figures go with it.'; },
  acProfileDeleted: function (n) { return n + ' deleted'; },
  whyAcNoProfile: 'Choose one of your own aircraft first (or New aircraft\u2026)',
  acIcaoType: 'ICAO type',
  acIcaoTypeTitle: 'The type this aircraft files as (field 9 of the flight plan)',
  whyAcIcaoListed: 'A listed type files as itself; make it one of your own aircraft to change it',
  tbDescentFpm: 'Descent (fpm)',
  tbDescentFpmTitle: 'The rate the nav log plans the descent at',
  fplTypeFromPlan: function (n) { return (n ? n + ': ' : '') + 'from the flight plan\u2019s Aircraft. Change it there.'; },
  tbGph: 'Gallons per hour',
  tbGphTitle: 'Fuel consumption, gallons per hour',
  tbTaxiGal: 'Taxi and takeoff (gal)',
  tbTaxiGalTitle: 'Startup + taxi + takeoff fuel allowance in gallons',
  fpTaxiTip: function(g) { return '+ ' + g.toFixed(1) + ' gal taxi / takeoff included in total'; },
  tbReserveMin: 'Reserve (min)',
  tbReserveMinTitle: 'VFR fuel reserve held back from the usable fuel, in minutes at the cruise burn (day 30, night 45)',
  // The go/no-go fuel block under the nav log: trip burn, the reserve and any alternate, their
  // sum against the tanks, and how long the tanks last at the cruise burn.
  fpFuelCheck: 'Fuel check',
  fpFuelTrip: 'Trip',
  fpFuelReserve: 'Reserve',
  fpFuelReserveMin: function (min) { return 'Reserve (' + min + ' min)'; },
  fpFuelAlternate: 'Alternate',
  fpFuelAltLabel: 'Alternate (gal)',
  fpFuelRequired: 'Total required',
  fpFuelRemaining: 'Remaining',
  fpFuelEndurance: 'Endurance',
  // Shown red when the total required is more than the tanks hold.
  fpFuelOver: function (gal) { return 'Over tanks by ' + gal + ' gal'; },
  fpFuelNoUsable: 'Set usable fuel on the aircraft to check against the tanks',
  pageOrientation: ' page — orientation',
  landscape: 'Landscape',
  portrait: 'Portrait',
  cancel: 'Cancel',
  saving: '⏳ Saving…',
  errPngFail: 'PNG export failed (a map tile could not be loaded).',
  errTilesFail: function(f, t) { return f + ' of ' + t + ' map tiles failed to load — the PNG may have blank patches. Re-run the export to retry.'; },
  errNeedWps: 'Add at least two waypoints first.',
  whyNothingToFit: 'Nothing to fit yet — draw a route first.',
  errNothingToSave: 'Nothing to save — add at least two waypoints to your route first.',
  // --- ICAO flight plan (FPL) ---
  tbFpl: '✈ Submit flight plan',
  tbFplTitle: 'Build the ICAO flight-plan message for this route and submit it to AIS',
  fplTitle: 'ICAO flight plan',
  fplChange: 'Change',
  fplAdvanced: 'Advanced',
  fplHours: function(h) { return h + (h === 1 ? ' hour' : ' hours'); },
  fplHoursMins: function(h, m) { return h + ' h ' + m + ' min'; },
  fplMinutes: function(m) { return m + ' min'; },
  fplPilotOnly: 'pilot only',
  fplPilotPlus: function(n) { return 'pilot + ' + n; },
  fplWhenRow: function(date, time, eobt) { return 'Departure ' + date + ' at ' + time + ' local (' + eobt + 'Z)'; },
  fplPicRow: function(s) { return 'PIC: ' + s; },
  fplPicMissing: 'Pilot in command — not set yet',
  fplStepDetails: 'Aircraft and pilot',
  fplStepReview: 'Review and file',
  fplKind: 'Flight type',
  fplKindRoutes: 'ICAO message (routes)',
  fplKindCross: 'Cross-country form',
  fplKindCrossNa: 'Every point on this route is published, so it is a routes flight — the cross-country form does not apply.',
  fplKindRoutesNa: 'A point on this route is not a published waypoint, so it cannot be filed as a routes flight — it goes on the cross-country form.',
  fplKindRoutesTip: 'A flight along the published routes: filed as an ICAO message to AIS.',
  fplKindCrossTip: 'A flight off the published routes: filed on the authority form to the FPL desk.',
  fplReg: 'Call sign',
  fplRegHint: 'Three letters is enough — 4X is added',
  fplType: 'Aircraft type',
  // Overrides field 15's declared cruise speed for THIS filing; pre-filled with the
  // route's own speed, so leaving it alone changes nothing.
  fplSpeed: 'Speed (kt)',
  fplTypeOther: 'Other…',
  fplTypeFromList: '\u2630',
  fplTypeFromListTip: 'Back to the list of common types',
  fplWake: 'Turbulence category',
  fplEquip: 'Equipment',
  fplSurv: 'Transponder',
  fplWake_L: 'light, up to 7 t',
  fplWake_M: 'medium, 7 to 136 t',
  fplWake_H: 'heavy, 136 t and above',
  fplWake_J: 'super',
  fplLettersKept: 'Also filed, from your profile:',
  fplLettersNone: 'nothing selected',
  fplEquipS: 'standard (VHF, VOR, ILS)',
  fplEquipG: 'GNSS',
  fplEquipD: 'DME',
  fplEquipF: 'ADF',
  fplEquipO: 'VOR',
  fplEquipV: 'VHF RTF',
  fplEquipY: '8.33 kHz radio',
  fplEquipR: 'PBN approved',
  fplEquipN: 'none',
  fplSurvA: 'transponder Mode A',
  fplSurvC: 'Mode A and C',
  fplSurvS: 'Mode S, altitude and ident',
  fplSurvE: 'Mode S, altitude, ident and ADS-B',
  fplSurvL: 'Mode S with ADS-B and ADS-C',
  fplSurvN: 'none',
  fplWakeTip: 'ICAO wake-turbulence category: L = light (up to 7 t), M = medium, H = heavy.',
  fplEquipTip: 'Radio and navigation equipment. S = standard (VHF, VOR, ILS). Append letters for extras, e.g. SG adds GNSS.',
  fplSurvTip: 'Surveillance equipment. C = transponder Mode A and C, S = Mode S, N = none.',
  fplAisEmailTip: 'The published filing address for the flight type above (AIP א\'-11 §3.ב). Change it only if AIS told you to.',
  fplAdvResetTip: 'Restore the default for this field',
  fplDate: 'Date of flight',
  fplTime: 'Departure (local)',
  fplEndurance: 'Fuel endurance',
  fplPersons: 'Persons on board',
  fplPic: 'Pilot in command',
  fplLatinHint: 'Latin letters — the message cannot carry Hebrew.',
  fplLicense: 'License number',
  fplCell: 'Mobile #',
  fplAisEmail: 'Send flight plan to',
  fplReplyTo: 'Your email (for the reply)',
  fplReplyToTip: 'Required: the approval comes back by mail. You are copied on the message, so it reaches you even when the sending account belongs to someone else.',
  fplFrom: 'From the route',
  fplSpeedRow: function(kt) { return 'Cruise ' + kt + ' kt'; },
  fplEetRow: function(hhmm, human) { return 'Total time ' + human + ' (filed as ' + hhmm + ')'; },
  fplUtcRow: function(dof, eobt) { return 'Filed as DOF/' + dof + ' EOBT ' + eobt + 'Z'; },
  fplAckAip: 'I checked this plan against the AIP and the published NOTAMs',
  fplAckWx: 'I checked the weather forecast',
  // --- Cross-country (מרחב) plan form ---
  xcTitle: 'Cross-country flight plan form',
  xcIntro: 'The authority takes a cross-country plan on its own form (AIP א\'-11 appendix ב\'), not as an ICAO message. What NavAid knows is filled in below — complete the rest, save it as a PDF, then sign and send it.',
  xcReg: 'Registration',
  xcType: 'Aircraft type',
  xcPic: 'Pilot name',
  xcLicense: 'License number',
  xcCell: 'Mobile for queries',
  xcCompany: 'Company',
  xcPurpose: 'Purpose of flight',
  xcDest: 'Final destination',
  xcAltField: 'Alternate field',
  xcEet: 'Estimated flight time (hhmm)',
  xcFuel: 'Fuel time (hhmm)',
  xcIas: 'Speed (kt IAS)',
  xcIasHint: function(tas) { return '— the route is planned at ' + tas + ' kt TAS'; },
  xcPersons: 'Persons on board',
  xcCaaEntry: 'Entry into CAA-controlled airspace',
  xcCaaApproval: 'CAA approval held',
  xcAerialWork: 'Aerial work',
  xcColPoint: 'Point',
  xcColPos: 'Position (WGS-84)',
  xcColLegMin: 'Leg (min)',
  xcColCumMin: 'Cumulative (min)',
  xcRules: 'Flight rules',
  xcApprovals: 'Attached approvals',
  xcCoord: 'Coordinations made by the operator / pilot',
  xcSigPilot: 'Pilot signature: ______________________',
  xcSigBriefer: 'Briefer signature: ______________________',
  xcSigClear: 'Clear',
  xcMissingShared: function(list) { return 'Fill these in before saving: ' + list + '. They are the same details the ICAO plan requires.'; },
  xcLegend: 'Grey values come from the submit dialog — change them there. The boxed fields are this form\u2019s own.',
  xcFromDialogTip: 'Entered in the submit dialog; change it there.',
  xcClearForm: 'Clear form',
  xcClearFormTip: 'Clears what you typed on this form and the signatures. The values from the submit dialog and the route table stay.',
  xcClearFormConfirm: 'Clear the fields you filled in on this form, and the signatures?',
  xcMailDesk: '✉ Mail to the FPL desk',
  xcMailDeskTip: 'Opens your mail app addressed to the FPL desk, with you copied in. Attach the PDF you saved — a page cannot attach it for you.',
  xcMailBody: 'Cross-country flight plan attached (AIP א׳-11 appendix ב׳ form).',
  xcSavePdf: '🖫 Print / Save as PDF',
  xcSavePdfTip: 'Opens the print dialog — choose "Save as PDF" as the destination to get a file to attach, or a printer to sign on paper.',
  xcOpenForm: 'Fill the cross-country form',
  fplNoMailApp: 'Your mail app should have opened with the plan. If nothing happened, this device has no mail app set up — press Copy and send the plan yourself to:',
  fplAckRequired: 'Confirm the checks above before submitting the plan.',
  fplAckLanding: function(site) { return 'I coordinated the landing with the operator of ' + site; },
  fplAckTower: function(site) { return 'I coordinated the landing with ' + site + ' tower, and will keep continuous radio contact'; },
  // Shown only when the filed speed disagrees with some leg's actual speed -- an
  // override away from a uniform route, or a route that was already flown unevenly.
  fplAckSpeed: function(kt) { return 'The filed speed (' + kt + ' kt) does not match every leg’s actual speed'; },
  fplCustomRecipient: 'Not the published AIS address — this plan will be sent to:',
  fplCopy: 'Copy',
  fplCopied: 'Flight plan copied.',
  fplOpenMail: 'Submit flight plan',
  fplParking: 'Request parking',
  fplParkingTitle: 'Email a parking request to the destination',
  fplParkingPhoneOnly: 'Parking is coordinated by phone with the operator',
  fplParkingNotAerodrome: 'The destination is not an aerodrome',
  ok: 'OK',
  fplParkingNoInfo: function (icao) { return 'No parking contact on file for ' + icao + ' — check the AIP'; },
  fplParkingNoEmail: function (icao) { return 'No email defined in AIP for ' + icao; },
  fplParkingSubject: 'Parking request',
  fplParkingIntro: 'I request parking approval for the following flight:',
  fplParkingAsk: 'Please confirm the assigned stand and any restrictions.',
  fplParkingTo: 'To',
  fplParkingNoAddress: 'no published address — you will need to fill it in',
  fplParkingKindBlank: '[ transit over 1 h / overnight / maintenance ]',
  fplParkingUntilBlank: '[ date / time ]',
  fpResizeTitle: 'Resize (double-click: fit to the plan)',
  fplParkingKind: 'Parking',
  fplParkingTransit: 'Transit (over 1 hour)',
  fplParkingOvernight: 'Overnight',
  fplParkingMaintenance: 'Maintenance',
  fplParkingUntil: 'Expected departure from destination',
  fplParkingUntilHint: 'e.g. 03/09 14:00',
  fplParkingFuel: 'Refuelling requested',
  fplParkingNotes: 'Notes',
  fplParkingNotesHint: 'Anything else the field should know',
  fplParkingPreview: 'Message',
  fplParkingSend: 'Open in mail',
  fplParkingLT: 'LT',
  fplParkingNeedWhen: 'Enter the date and time the aircraft leaves again.',
  fplParkingFAircraft: 'Aircraft',
  fplParkingFPic: 'Pilot in command',
  fplParkingFLicence: 'licence',
  fplParkingFMobile: 'Mobile',
  fplParkingFPob: 'Persons on board',
  fplParkingFFrom: 'From',
  fplParkingFTo: 'To',
  fplParkingFDof: 'Date of flight',
  fplParkingFDep: 'departure',
  fplParkingFHandling: 'Handling',
  fplAttribution: 'Created using NavAid',
  fplFeedback: 'comments and feedback:',
  fplNext: 'Continue',
  fplBack: 'Back',
  fplMailNote: 'Opens your mail app with the plan ready to send. NavAid does not send it — you do, and the approval comes back to you.',
  fplWindowNote: 'Valid from 30 min before the filed time until 60 min after (domestic VFR). Past that, file again.',
  warnFplCrossForm: 'A cross-country plan is filed on the authority\u2019s own form (AIP א\'-11 appendix ב\'), not as an ICAO message. NavAid cannot produce that form — copy this as a reference and file the form itself.',
  warnFplDepNotAerodrome: 'The route does not start at a known airfield — it is filed as ZZZZ with the point named in field 18, and will probably be declined. A plan is normally filed field to field.',
  warnFplDestNotAerodrome: 'The route does not end at a known airfield — it is filed as ZZZZ with the point named in field 18, and will probably be declined. A plan is normally filed field to field.',
  warnFplEarly: 'Too early to file: a departure at or before 17:00 is filed from 18:00 the day before, a later one on the day of the flight.',
  // Pointer to a frequency NOTAM on an airfield. Names the NOTAM, never its frequency:
  // the published value stays what the inspector shows and the pilot reads the NOTAM.
  freqNotamNote: (ids) => 'Frequency NOTAM: ' + (Array.isArray(ids) ? ids.join(', ') : ids),
  // A frequency NOTAM that has not started; its new frequencies follow on the next line when read.
  freqNotamComing: (when, id, read) => (read ? 'From ' + when + ' (' + id + '):' : 'From ' + when + ': Frequency NOTAM: ' + id),
  freqNotamRowTitle: (id, published) => 'NOTAM ' + id
    + (published ? ' \u00b7 AIP ' + published : ' \u00b7 not published in the AIP'),
  // Plain-language preamble above the ICAO block in a filed mail. Follows the UI
  // language; the (FPL-...) block itself is never translated.
  fplMailTitle: 'Flight plan on the low-level transit routes',
  fplMailDeparture: (place, t) => 'Departure from ' + place + ' at ' + t + ' local time',
  fplMailRoute: (list) => 'Route: ' + list,
  fplMailArrival: (place, t) => 'Landing at ' + place + ' at ' + t,
  autoRouteClosedCorridor: 'Auto-route: no open corridor here, so the route drawn may run through one closed or time-gated now. Check the NOTAMs.',
  warnFplClosedCorridor: 'A corridor on this route may be closed or time-gated at the chosen departure time (secondary source) — no open alternative was published, so it is filed anyway. Verify with the NOTAMs.',
  fplEtdFirst: 'Set the departure time first \u2014 the plan is filed with it.',
  fplEtdPassedFirst: function (t) { return 'The departure time (' + t + ') has passed \u2014 set a new one, then submit.'; },
  fplEtdPassedTitle: 'Departure time',
  fplHoursAsk: 'Set another time, or file it anyway?',
  fplSetNewTime: 'Set a new time',
  fplOpenAnyway: 'Open anyway',
  fplOpenAnywayTitle: 'If this device\u2019s clock is what is wrong: file the time as it is set',
  fplEtdForced: 'It has passed by this device\u2019s clock; it is sent as you asked.',
  fplAllowPast: 'Send anyway \u2014 I have checked the time',
  fplEtdFromPlan: 'From the flight plan\u2019s departure (ETD) \u2014 change it there.',
  fplEtdPassed: function (planned, proposed) {
    return 'The planned departure (' + planned + ') has passed \u2014 proposed ' + proposed + '. Change it here; the flight plan follows.';
  },
  warnFplLead: 'Less than 60 minutes to departure — a routes plan is filed at least 60 min ahead, or phoned in.',
  warnFplMixedSpeed: 'The legs are not all at one speed; the first leg\'s speed is filed as cruise TAS.',
  errFplNeedRoute: 'Draw a route first — a flight plan needs a departure and a destination.',
  errFplDepUnnamed: 'The first waypoint has no code to file as the departure.',
  errFplDestUnnamed: 'The last waypoint has no code to file as the destination.',
  errFplBadPoints: 'Some waypoints have no reporting-point code and cannot go in the route field.',
  errFplNoPoints: 'No reporting points between the aerodromes to file as the route.',
  errFplNoSpeed: 'No cruising speed on the first leg.',
  errFplNoEet: 'The route has no total time — check the leg speeds.',
  errFplBadAddress: 'That filing address is not a valid email address.',
  errFplReplyToRequired: 'Enter your own email — the approval comes back to it.',
  errFplReplyToInvalid: 'That email address is not valid.',
  errFplProfileList: function(list) { return 'Still needed: ' + list + '.'; },
  // Used when the list of fields is unavailable -- a message must never be a function.
  errFplAtcApprovalLegPlain: 'A leg of this route may only be flown when control clears it '
    + 'in real time, so it cannot be filed as a planned route.',
  errFplAtcApprovalLeg: function(names) {
    const list = Array.isArray(names) ? names : [names];
    return 'This route is flown down ' + list.join(', ') + ', which control opens only in '
      + 'real time \u2014 a plan naming it is not accepted. Route around it, or keep the leg '
      + 'and request it in the air instead of filing it.';
  },
  errFplMidAirfieldPlain: 'This route lands at an airfield on the way, so it is not a single '
    + 'flight plan: file it in legs.',
  errFplMidAirfield: function(names) {
    // Every field on the way is named, but the first leg goes to the FIRST of them -- and
    // three fields on the way are three plans, so the message states no count.
    const list = Array.isArray(names) ? names : [names];
    return 'This route lands at ' + list.join(', ') + ' on the way, so it is not a single '
      + 'flight plan \u2014 file the first leg to ' + list[0] + ', then a plan onward from there.';
  },
  errFplJoinGapPlain: 'The return route does not start where this route ends, so the two '
    + 'are not one flight.',
  errFplJoinGap: function(o) {
    const from = (o && o.from) || '?', to = (o && o.to) || '?';
    return 'This route ends at ' + from + ' but the return route starts at ' + to
      + ' \u2014 they are not one flight. Pick the return that turns back from ' + from
      + ', or file the two separately.';
  },
  errFplReturnNeedRoute: 'The chosen return route has fewer than two waypoints.',
  fplReturnRoute: 'Return route',
  fplReturnNone: '\u2014 none (one-way plan) \u2014',
  fplExpandPoints: 'Name every reporting point on the way',
  fplExpandGapShort: '(no published chain for: ',
  warnFplExpandGapPlain: 'Some stretches have no published chain in the route data, so '
    + 'their reporting points are not named.',
  warnFplExpandGap: function(o) {
    const pairs = (o && o.pairs) || [];
    return 'No published chain for ' + pairs.join(', ') + ' \u2014 the plan names the points '
      + 'you drew for those stretches, not every reporting point on the way.';
  },
  fplReturnAtFieldHint: 'This route lands at a field, so it is one plan on its own \u2014 a '
    + 'return from there is a separate plan.',
  fplReturnRouteTip: 'For an out-and-back: the saved route flown home. It must start where '
    + 'this route ends. Both routes keep their own nav log and exports \u2014 they are joined '
    + 'only in the filed plan.',
  errFplEobt: 'Enter a valid date and departure time.',
  errFplPast: 'This departure time has already passed \u2014 choose a later one.',
  errFplEndurance: 'Pick how much fuel is on board.',
  errFplLatinOnly: 'Write the pilot name and license in Latin letters — the flight-plan message cannot carry Hebrew.',
  errFplProfile: 'Fill in the aircraft and pilot details first.',
  flyConfirm: 'Fly the route in Google Earth Pro (desktop).\n\nPress OK to save the tour file (.kml), then open it in Google Earth — the “Fly the route” tour appears under Places; press play to fly above the terrain.\n\nNo Google Earth? Free desktop app: google.com/earth/versions',
  geWebConfirm: 'Open the route in Google Earth Web (browser).\n\nThe KML file will also be downloaded so you can drag it into the web page to see the full route.',
  chooseGeMode: 'Open in',
  geModeApp: 'Google Earth Pro (KML)',
  geModeWeb: 'Google Earth Web',
  geTourSpeed: 'Tour speed',
  geTourSpeedOpt: function(m) { return m === 1 ? '1x (normal)' : m + 'x'; },
  legTitle: function(n) { return 'Leg ' + n; },
  legArrow: '→',                       // direction arrow in leg inspector title (LTR)
  speedKt: 'Speed (kt)',
  speedResetDefault: 'Reset to default speed',
  legBend: 'The route bends',
  legBendFollow: 'Follow the chart\'s route',
  bendPoint: 'Turn ',
  legBendText: function (nm, areas) { return 'On the chart this leg is ' + nm + ' NM and is not straight' + (areas ? '; the line here enters ' + areas + ', which the route goes round' : '') + '. Fly the chart\'s route.'; },
  legDirection: 'Magnetic track',
  legTrueTrack: 'True track',
  legDistance: 'Leg length',
  legTimeFuel: 'Time \u00b7 fuel',
  legFuelUnit: 'gal',
  windFromDeg: 'Wind from (°)',
  windSpeedKt: 'Wind speed (kt)',
  windEffect: 'With wind',
  windEffectTitle: 'Wind-corrected magnetic heading, ground speed, wind correction angle, and leg time.',
  windEffectText: function(hdg, gs, wca, time) {
    return 'HDG ' + hdg + '  GS ' + gs + '  WCA ' + wca + '  ' + time;
  },
  windUnflyable: 'Wind exceeds true airspeed',
  windResetTitle: 'Clear wind override (use the route wind)',
  windFetching: 'Fetching wind…',
  windFetchOk: function(hpa, dir, spd) {
    return hpa + ' hPa → ' + dir + '/' + spd;
  },
  windFetchOkLegs: function(n) {
    return 'Per-leg wind set (' + n + ' leg' + (n === 1 ? '' : 's') + ')';
  },
  windFetchErr: 'Wind fetch failed — check connection',
  tbWindField: 'Show wind field',
  tbSurfaceWx: 'Show surface weather',
  tbSurfaceWxTitle: 'Dew point spread, dew point, temperature, sea-level pressure or cloud base on a grid, at the look-ahead time above',
  tbSurfaceWxShow: 'Surface weather to show',
  swxPtsStation: 'Station plot: temperature / dew point',
  swxPtsNone: 'No points',
  swxIsobars: 'Isobars (sea-level pressure)',
  swxCapStation: 'T / Td',
  swxCapIsobars: 'isobars',
  swxLegendStation: 'Temperature above, dew point below (°C); the dot red when they are 2 °C apart or less, amber at 4 °C',
  swxFieldSpread: 'Dew point spread',
  swxFieldDew: 'Dew point',
  swxFieldTemp: 'Temperature',
  swxFieldMsl: 'Sea-level pressure',
  swxFieldBase: 'Cloud base (estimate)',
  swxBaseUnit: 'ft above ground',
  swxNow: 'now',
  swxLoading: 'Loading surface weather…',
  swxErr: 'Surface weather unavailable',
  swxLegendSpread: 'Red: spread 2 °C or less, fog and low cloud likely · amber: 4 °C or less',
  swxLegendBase: 'Red: 1,000 ft or lower · amber: 2,000 ft or lower · (T − Td) × 400 ft, an estimate',
  swxLegendDew: 'Dew point at 2 m, °C',
  swxLegendTemp: 'Temperature at 2 m, °C',
  swxLegendMsl: 'Isobars every 2 hPa · H high, L low',
  swxLegendMslIn: 'Isobars every 0.05″ (inHg) · H high, L low',
  swxLegendIsobars: function (step) { return 'Isobars every ' + step + ' · H high, L low'; },
  inspSurface: 'Surface',
  inspCloudBase: 'Cloud base (est.)',
  unitAgl: 'AGL',
  unitAmsl: 'AMSL',
  tbAirfieldWind: 'Show airfield wind',
  tbAirfieldWindTitle: 'Surface wind barb at every airfield, at the look-ahead time above',
  afWindLoading: 'Loading airfield wind…',
  afWindErr: 'Airfield wind unavailable',
  tbAirfieldCeiling: 'Show airfield ceiling',
  tbAirfieldCeilingTitle: 'Cloud ceiling and a VFR look at every airfield, at the look-ahead time above. Weather only — not the field’s hours or NOTAMs',
  afCeilingLoading: 'Loading airfield ceiling…',
  afCeilingErr: 'Airfield ceiling unavailable',
  afCeilingLegend: 'Green = likely OK · amber = marginal · red = below CVFR minima · ring = no data',
  // Inspector + flight plan. "look" is the advisory word; the estimate always says it is one.
  afCeilingReported: 'reported',
  afCeilingEstimated: 'estimated',
  afCeilingNoLid: 'No cloud ceiling',
  afCeilingNoData: 'Ceiling: no data',
  afCeilingRow: 'Ceiling',
  afCeilingAgl: 'AGL',
  afCeilingRule: 'CVFR: 1,000 ft below cloud',
  afCeilingRuleCtr: 'CTR: VFR needs a 1,500 ft ceiling (AIP ENR 1.2)',
  afCeilingLookOk: 'VFR look: likely OK',
  afCeilingLookMarginal: 'VFR look: marginal',
  afCeilingLookBelow: 'VFR look: below CVFR minima',
  afCeilingFplBelow: 'may be below CVFR minima',
  afCeilingFplMarginal: 'ceiling marginal for VFR',
  afCeilingFplEst: 'est.',
  afWindCalmLabel: 'CALM',
  afWindRunwayLabel: 'Wind on runway',
  afWindHead: 'head',
  afWindTail: 'tail',
  afWindCross: 'cross',
  afWindKt: 'kt',
  afWindFromLeft: 'from the left',
  afWindFromRight: 'from the right',
  afWindModelNote: 'Forecast model wind, not an observation',
  afWindObsNote: 'Reported wind, from the METAR',
  // Published operating hours (airfield-hours.js). "Within / outside published hours", not
  // "open / closed": the AIP's hours are what is stated, and a NOTAM, a PPR field's operator
  // or a closed gate can still say otherwise.
  afHoursTitle: 'Hours',
  afHoursWithin: 'Within published hours',
  afHoursOutside: 'Outside published hours',
  // The banners at the top of an airfield's card: below the VFR ceiling minimum, or shut by
  // its published hours.
  afClosedWxBanner: function (ft, src, ctr) {
    return 'Probably closed to VFR \u2014 ceiling ~' + ft + ' ft AGL (' + src + '), below '
      + (ctr ? 'the 1,500 ft a control zone needs' : 'CVFR minima');
  },
  afClosedBanner: function (at, opens, approx) {
    return (at ? 'Probably closed at ' + at + ' local' : 'Probably closed now')
      + ' \u2014 outside published hours' + (opens ? ' \u00b7 opens ' + (approx ? '~' : '') + opens : '');
  },
  afClosedNotam: function (id, from, until, ppr) {
    return 'Closed by NOTAM ' + id + (from ? ' from ' + from : '') + (until ? ' until ' + until : '')
      + (ppr ? ' \u00b7 except with prior permission' : '');
  },
  afClosedNotamPill: 'Closed by NOTAM',
  // Over a closed field's control zone. The aerodrome is closed, not the zone.
  closedCtrLabel: function (icao, until, ppr) {
    return [icao + ' \u00b7 AD closed', [until && 'until ' + until, ppr && 'PPR'].filter(Boolean).join(' \u00b7 ')].filter(Boolean);
  },
  afHoursAt: function (t) { return 'At ' + t + ' local'; },
  afHoursUntil: function (t, approx) { return 'until ' + (approx ? '~' : '') + t; },
  afHoursOpens: function (t, approx) { return 'opens ' + (approx ? '~' : '') + t; },
  // The day's last landing the published hours allow (airfield-hours.js lastLanding), beside the
  // verdict when it is not the "until" already shown: Herzliya at 10:00 -- until 14:00, last
  // landing ~16:54.
  afHoursLastLanding: function (t, approx, today, date) {
    return 'Last landing ' + (today ? 'today, ' : '') + (date || '') + ': ' + (approx ? '~' : '') + t;
  },
  afHoursPpr: 'prior coordination required',
  afHoursShow: 'Show the published hours',
  afHoursHide: 'Hide the published hours',
  afHoursCaveat: 'Published hours only: weather, security, NOTAMs or the operator may still close the field.',
  afHoursNone: 'No hours published in the AIP',
  afHoursSource: function (amendment, date) { return 'AIP, amendment ' + amendment + ' (' + date + ') · Israel local time · check NOTAMs'; },
  afWindLegend: 'Solid barb = reported · dashed = forecast',
  mapTimeNow: 'Now',
  mapTimeNowTitle: 'Back to live: show every layer as it is right now',
  deckMap: 'Map',
  deckMenu: 'Menu',
  deckPlan: 'Plan',
  deckRecord: 'Record',
  deckLocation: 'Location',
  deckLabel: 'Primary',
  deckNoRoute: 'No route',
  deckSheetGrip: 'Drag to resize, tap to change height',
  deckHereTitle: 'What\'s here',
  exportBw: 'Optimized for a black-and-white printer',
  exportResolution: 'Image quality',
  exportProgressTiles: function (done, total, secs) { return 'Fetching the map: ' + done + ' / ' + total + ' tiles · ' + secs + ' s'; },
  exportProgressCompose: function (secs) { return 'Composing the page… ' + secs + ' s'; },
  exportResLow: 'Low',
  exportResMedium: 'Medium',
  exportResHigh: 'High',
  // What a quality step means on paper -- a screen cannot show it. \u2066..\u2069 isolate the Latin run.
  exportResDpi: function (dpi) { return 'On paper: \u2066\u2248' + dpi + ' dpi\u2069'; },
  exportBwTitle: 'The chart in light grey and the route black on white, so it reads on a printer without colour',
  ctxMenuLabel: 'Quick actions',
  ctxAddNoteHere: 'Add note here',
  ctxVorCourseHere: 'VOR course from here',
  vorFarShort: 'out of range',
  vorNoRangeShort: 'range not published',
  whyVorCourseNone: 'No VOR in reach of this spot',
  vorCrsHereLabel: 'VOR course',
  vorCrsHereVor: 'VOR',
  vorCrsHereDir: 'TO or FROM the station',
  vorCrsTo: 'TO',
  vorCrsFrom: 'FROM',
  vorCrsHereText: function(crs, to, ident, dme) { return crs + '°M ' + (to ? 'TO' : 'FROM') + ' ' + ident + ' · ' + dme + ' NM'; },
  vorCrsNoRange: function(ident) { return ident + ' publishes no range: reception here is not assured'; },
  vorCrsOutOfRange: function(ident, cov, dme) { return 'Out of range: ' + ident + ' covers ' + cov + ' NM, this spot is ' + dme + ' NM away'; },
  ctxDistanceHere: 'Distance from the aircraft',
  ctxInsertAfter: 'Insert waypoint after',
  ctxInsertHere: 'Insert waypoint here',
  ctxRename: 'Rename',
  ctxEditNote: 'Edit text',
  ctxLastPoint: 'The last point has no leg after it',
  ctxUnavailable: 'Not available here',
  deckHereCoords: 'Position',
  deckHereNearest: 'Nearest field',
  deckHereTerrain: 'Highest terrain',
  deckHereNow: 'NOW',
  deckDirectTo: 'Direct to',
  deckDirectNeedsFix: 'No position yet — turn Location on',
  deckDirectConfirm: 'Replace the route with a direct leg to this point?',
  deckDirectOk: 'Replace route',
  deckAddWaypoint: 'Add to route',
  deckStartRouteHere: 'Start route here',
  attribToggle: 'Chart and map credits',
  mapTimeLabel: 'Look ahead',
  mapTimeCharts: 'charts',
  mapTimeChartsTitle: 'Weather charts are published at 00/03/06/12/18Z, so they show the newest sheet issued by the hour you picked',
  tbWindFieldTitle: 'Animated winds-aloft field (~3000 ft) from a live Open-Meteo grid',
  tbWindFieldAlt: 'Altitude',
  tbWindFieldOpacity: 'Field opacity',
  tbWindFieldOpacityReset: 'Reset opacity',
  tbWindFieldTime: 'Time',
  windFieldLoading: 'Loading wind field…',
  wxChartLoading: 'Loading chart…',
  windFieldErr: 'Wind field unavailable',
  // AI assistant (assistant.js)
  assistantTitle: 'Flight plan assistant',
  assistantSettings: 'Settings',
  assistantClear: 'Clear chat',
  assistantClose: 'Close',
  assistantMaxSteps: 'Stopped after several steps without a final answer — try rephrasing.',
  assistantActLookup: 'looking up',
  assistantPlaceholder: 'Ask about NOTAMs, weather, or plan a route…',
  assistantSend: 'Send',
  assistantGetKey: 'Get an API key',
  assistantFreeTier: 'free tier',
  assistantCorsNote: 'This provider may block direct browser calls (CORS) — if so, set a proxy base URL above.',
  assistantBaseUrlPlaceholder: 'Base URL (optional proxy)',
  assistantKeyPlaceholder: 'API key',
  assistantModelPlaceholder: 'model',
  assistantSaveKey: 'Save',
  assistantKeySaved: 'Settings saved',
  assistantProviderSwitched: 'Using',
  assistantNoKey: 'Add an API key in settings to start chatting.',
  assistantError: 'Assistant error',
  assistantConfirmChange: 'The assistant wants to change your route:',
  assistantUndoHint: 'You can undo it.',
  assistantTaintedWarning: 'Note: this conversation has read text from outside NavAid (NOTAMs or an imported route). Approve only if this is the change you asked for.',
  assistantMutTemplate: 'Replace the route with template',
  assistantMutCorridor: 'Replace the route with a corridor route',
  assistantMutSave: 'Save the current route to the library as',
  assistantEditedRoute: 'Assistant edited the route',
  assistantConfirmSave: 'Save this route as',
  assistantActNotam: 'checking NOTAMs',
  assistantActWx: 'checking weather',
  assistantActRoute: 'updating route',
  assistantActSave: 'saving route',
  windUpdatedLabel: 'Wind updated (Z)',
  inboundAlt: 'Inbound alt (ft)',
  outboundAlt: 'Outbound alt (ft)',
  altResetKnown: 'Reset to charted altitude',
  shape: 'Shape',
  shapeRect: 'Rectangle',
  shapeOval: 'Oval',
  shapeArrow: 'Arrow',
  color: 'Color',
  noteSize: 'Size',
  noteRotation: 'Rotation',
  noteFrame: 'Frame',
  noteFrameTitle: 'Draw the outline around this note. Off: the note reads as text on its fill.',
  noteOpacity: 'Opacity',
  noteOpacityTitle: "This note's fill opacity. Until moved, it follows Leg arrow opacity in Display.",
  noteOpacityReset: 'Back to Leg arrow opacity',
  deleteNote: '🗑 Delete note (D)',
  latitude: 'Latitude',
  longitude: 'Longitude',
  coordinates: 'Position',
  satelliteSnippet: 'Satellite',
  satelliteExpand: 'Expand',
  satelliteSnippetTitle: 'Satellite view',
  satelliteSnippetOpen: 'Expand satellite view',
  satelliteAttribution: 'Imagery © Esri',
  satelliteZoomIn: 'Zoom in',
  satelliteZoomOut: 'Zoom out',
  satelliteResetCenter: 'Recentre on waypoint',
  gotoTitle: 'Click to go to coordinates',
  gotoError: 'Type the digits, or paste a coordinate like 32°00\'17"N 34°43\'38"E',
  dialTitle: function(b) { return 'Map rotation ' + b + '° — drag to rotate, click for north up'; },
  rotateHeadingLabel: 'Map heading (degrees)',
  rotateDialLabel: 'Map rotation dial (degrees) — arrows turn the map, Home for north up',
  followOnToast: 'Following the aircraft',
  followOffToast: 'Not following — pan freely',
  orientHeadingToast: 'Heading up',
  orientNorthToast: 'North up',
  backOnline: 'Back online: map, NOTAMs and weather updated',
  tbPressureUnit: 'Pressure unit',
  tbAltSource: 'Altitude from',
  tbAltSourceTitle: 'GPS, or the phone\u2019s barometer with the QNH (reads like the altimeter; not in a pressurised cabin). Falls back to GPS without a sensor or QNH.',
  tbAltSourceGps: 'GPS',
  tbAltSourceBaro: 'Barometer + QNH',
  gpsStatusAltFrom: 'Altitude from',
  tbPressureUnitTitle: 'QNH and pressure in inches of mercury or hectopascals',
  gpsStatusSource: 'Source',
  gpsStatusBle: 'Bluetooth GPS',
  followMeKeyMismatch: 'Follow me: this link does not match the aeroplane this device already follows (a different signing key). It was not opened. Ask the pilot for a new link.',
  compassTitle: 'Compass',
  compassMag: 'MAG',
  compassTrue: 'TRUE',
  compassGpsRef: 'GPS TRK',
  compassSrcMag: 'Magnetic',
  compassSrcTrue: 'True',
  compassSrcGps: 'GPS track',
  compassSourceLabel: 'Heading from',
  compassGpsWait: 'GPS track needs Location on and the aircraft moving.',
  compassGpsFallback: 'No GPS track: showing the magnetic compass until there is one.',
  compassVar: 'VAR',
  compassVarE: 'E',
  compassVarW: 'W',
  compassHeadingUp: 'Heading up',
  compassNorthUp: 'North up',
  compassModeLabel: 'Compass orientation',
  compassN: 'North',
  compassE: 'East',
  compassS: 'South',
  compassW: 'West',
  compassStart: 'Start the compass',
  compassAsk: 'iPhone asks before an app reads the compass.',
  compassAskBrowser: 'This browser asks before it lets a page read the compass.',
  compassDenied: 'Compass access was refused. Allow Motion & Orientation for NavAid in Settings.',
  compassNoSensor: 'No compass reading on this device.',
  compassNote: 'The phone\u2019s own compass: metal, radios and a magnet in the case throw it off. A cross-check, not a heading to fly.',
  compassHoldHint: 'hold for the compass',
  tbBrightness: 'Screen brightness',
  tbBrightnessTitle: 'Dim the screen for night flying — below the phone\u2019s own minimum if needed',
  tbBrightnessSystem: 'System brightness',
  tbBrightnessSystemTitle: 'The screen at the brightness the device itself is set to. Off: set it with the slider below',
  tbBrightnessAuto: 'System',
  tbOrientation: 'Screen orientation',
  tbOrientationTitle: 'Keep the screen from turning in turbulence: lock it upright or sideways',
  tbOrientationAuto: 'Auto',
  tbOrientationPortrait: 'Portrait',
  tbOrientationLandscape: 'Landscape',
  tbOrientationAppOnly: 'In the NavAid app only: a browser cannot lock the screen',
  batteryLow: function (pct) { return 'Battery ' + pct + '%: plug the phone in'; },
  tbBleGps: 'Connect Bluetooth GPS',
  bleGpsDisconnect: function (name) { return 'Disconnect Bluetooth GPS' + (name ? ' (' + name + ')' : ''); },
  bleGpsConnected: function (name) { return 'Bluetooth GPS connected' + (name ? ': ' + name : ''); },
  bleGpsFailed: 'Bluetooth GPS: could not connect',
  bleGpsLost: 'Bluetooth GPS disconnected: using the phone\u2019s GPS',
  whyBleGpsApp: 'Bluetooth GPS works in the Android app',
  whyBleGpsIos: 'Bluetooth GPS needs the latest version of the app',
  gpsStatusSearching: 'GPS: searching for satellites…',
  gpsStatusNoFix: function (s) { return 'GPS: no fix for ' + s + ' s'; },
  // The landing card (landing-card.js).
  landingTitle: 'Landing',
  landingOn: function (end) { return 'Landing: ' + end; },
  landingFavours: function (end) { return 'Landing: wind favours ' + end; },
  landingClosed: 'Closed when you arrive',
  landingRunwayClosed: 'Runway closed',
  landingBanned: 'Landing prohibited',
  landingPprOnly: 'Landing by prior permission only',
  landingPprField: 'Prior approval required',
  landingCalm: 'Calm wind',
  landingVariable: 'Variable wind',
  landingNoWind: 'No wind report',
  landingCrosswind: function (v) { return 'crosswind ' + v; },
  landingCrosswindFrom: function (v, right) { return 'Crosswind ' + v + ' from the ' + (right ? 'right' : 'left'); },
  landingWind: function (v, forecast) { return 'Wind ' + v + (forecast ? ' (forecast)' : ''); },
  landingRunwaySize: function (v) { return 'Runway ' + v; },
  landingElevation: function (v) { return 'Elevation ' + v; },
  landingTower: function (v) { return 'TWR ' + v; },
  landingOpens: function (t) { return 'Opens ' + t; },
  landingArrival: function (t) { return 'Arrival ' + t; },
  landingIn: function (t) { return 'in ' + t; },
  landingNotams: function (n) { return n + (n === 1 ? ' NOTAM' : ' NOTAMs'); },
  landingGiven: 'Runway given:',
  landingByWind: 'By wind',
  landingShow: 'Show the landing card',
  landingShrink: 'Shrink to a line',
  landingHide: 'Hide for this landing',
  gpsStatusTitle: 'Position quality — tap for details',
  gpsStatusReceiver: 'ADS-B receiver',
  gpsStatusReceiverUnnamed: 'Receiver',
  gpsStatusReceiverGps: 'GPS fix',
  gpsStatusReceiverNoGps: 'no GPS fix',
  gpsStatusTraffic: function (n) { return n + ' traffic'; },
  gpsStatusGeoAlt: function (ft) { return 'GPS alt ' + ft + ' ft'; },
  gpsStatusAttitude: 'Attitude (AHRS)',
  gpsStatusWingsLevel: 'wings level',
  gpsStatusBank: function (deg, left) { return 'bank ' + deg + '\u00b0 ' + (left ? 'left' : 'right'); },
  gpsStatusPitch: function (deg) { return 'pitch ' + (deg > 0 ? '+' : deg < 0 ? '\u2212' : '') + Math.abs(deg) + '\u00b0'; },
  gpsStatusAttitudeNote: 'From the receiver\u2019s AHRS: a cross-check, not an instrument to fly by.',
  gpsStatusDetailTitle: 'GPS position',
  gpsStatusAccuracy: 'Accuracy',
  gpsStatusAltShort: 'alt',
  gpsStatusFirstFix: function (s) { return 'first fix ' + s + ' s'; },
  gpsStatusSystems: 'Systems',
  gpsStatusSatsWord: 'sats',
  gpsStatusBaro: 'Barometer',
  gpsStatusAge: 'Last fix',
  gpsStatusNow: 'now',
  gpsStatusEvery: 'every',
  gpsStatusSatellites: 'Satellites',
  gpsStatusSatsOf: function (used, inView) { return used + ' of ' + inView + ' used'; },
  gpsStatusSatsIos: 'iOS does not give satellite data to apps; NavAid shows what it does give: accuracy, fix rate, speed and track accuracy, and the barometer.',
  gpsStatusMotionAcc: 'Speed, track',
  gpsStatusSpeedShort: 'speed',
  gpsStatusTrackShort: 'track',
  gpsStatusExternal: 'External GPS receiver',
  gpsStatusNoSats: 'Satellite counts are shown in the Android app; this browser gives only the position and its accuracy.',
  gpsStatusSatsWaiting: 'No satellite data from the phone yet. Android reports satellites only while its GPS receiver runs; indoors, or on a Wi-Fi or cell fix, there may be none.',
  gpsStatusSatsEngine: 'The GPS receiver is on; no satellites in view yet. A clear view of the sky helps.',
  gpsStatusSatsDenied: 'Satellite data needs precise location: Settings > Apps > NavAid > Location > Use precise location.',
  gpsStatusSatsNone: 'This phone does not report satellite data.',
  voiceOnToast: 'Audio alerts on',
  voiceOffToast: 'Audio alerts off',
  voiceOnTitle: 'Alerts are spoken — tap to silence them',
  voiceOffTitle: 'Alerts are silent — tap to have them spoken',
  orientNorthUp: 'North up — tap to hold your heading up',
  orientRotated: 'Map rotated — tap for north up',
  orientHeadingUp: 'Heading up — tap for north up',
  // The edit lock: nothing on the route can be dragged while it is on. Wording says what the
  // chart is doing, then what a tap changes, like the other in-flight buttons.
  editLockOn: 'Route is locked — tap to allow moving points and labels',
  editLockOff: 'Points and labels can be dragged — tap to lock the route',
  editLockAuto: 'Route is locked while a position is showing — tap to allow moving it',
  editLockBlockedToast: 'Route is locked — unlock it to edit',
  measureTitle: 'Measure from the aircraft: tap a point for its distance, bearing and time',
  measureHintLive: 'Tap a point: distance and time from the aircraft',
  whyMeasureNoPosition: 'Measure works from your position: turn on Location',
  whyFollowNoPosition: 'Follow keeps your aircraft in view: turn on Location',
  whyVoiceNoRoute: 'Spoken alerts follow your route: draw a route first.',
  whyVoiceNoPosition: 'Spoken alerts follow your position along the route: turn on Location',
  whyLsaOtherChart: 'LSA bubbles are on the Low Alt chart: switch Chart to it',
  whyLsaBubblesOff: 'Turn on Show LSA bubbles first',
  whyLsaNoAreas: 'The LSA bubbles have not loaded yet',
  whyFollowMeNoLink: 'No follow-me link on this device yet: the next share makes one',
  whyOrientNoPosition: 'Heading up turns the chart with your track: turn on Location',
  measureEte: function (min, kt) {
    const t = min < 60 ? min + ' min' : Math.floor(min / 60) + ' h ' + String(min % 60).padStart(2, '0');
    return t + ' at ' + kt + ' kt';
  },
  whyNothingToUndo: 'Nothing to undo',
  whyNothingToClear: 'The map is already empty',
  whyNoSigmet: 'No SIGMET in force in the next 24 hours',
  whyNoAirmet: 'No AIRMET in force in the next 24 hours',
  whyNoNotam: 'No NOTAM in force in the next 24 hours',
  editLockOnToast: 'Route locked',
  editLockOffToast: 'Route unlocked',
  followLockOn: 'Following your aircraft — tap to stop following',
  followLockOff: 'Not following — tap to follow your aircraft',
  summaryLegs: 'Legs',
  summaryDist: 'Distance',
  summaryTime: 'Total time',
  kmlDocName: 'NavAid flythrough',
  kmlRouteName: 'Route',
  kmlTourName: 'Fly the route',
  layerNoDataHere: function (layer, where) { return layer + ' has no data here' + (where ? ': ' + where : '') + '.'; },
  layerCoverage: { OpenFlightMaps: 'it covers about twenty regions, mostly in Europe', israel: 'it covers Israel' },
  layerNoDataOverIsrael: 'No data over Israel: OpenFlightMaps covers about twenty regions, mostly in Europe. Move the map there to use it.',
  layerLabels: { 'CVFR': 'CVFR', 'Navigation': 'Navigation', 'Low Alt': 'Low Alt',
                 'Helicopters': 'Helicopters', 'Satellite': 'Satellite', 'OpenStreetMap': 'OpenStreetMap',
                 'OpenFlightMaps': 'OpenFlightMaps', 'World': 'World (offline)',
                 // A dataset, not a base chart: the ENR 6.1 sheet is an Extra-layers overlay,
                 // and this label names its points in the "Nav waypoints from" picker.
                 'ATS': 'ATS routes' },
  // Toolbar static strings — filled into DOM by applyI18n() on boot
  tbHandleTitle: 'Drag to move',
  tbBrandTag: '— CVFR flight planner for Israel',
  tbAbout: 'About',
  tbAddNote: '📝 Add note (N)',
  tbAddNoteTitle: 'Click map to drop a note (click button again to stop)',
  lineInspTitle: 'Connector line',
  deleteConnectorLine: '🗑 Delete connector line',
  tbLayerLabel: 'Layer',
  tbMagVarLabel: 'Magnetic variation',
  tbMagVarTitle: 'Automatic: the World Magnetic Model at the aircraft, else the route, else the map (works offline). Manual: your own number.',
  tbMagVarAuto: 'Automatic',
  tbMagVarManual: 'Manual',
  tbMagVarManualTitle: 'Your variation, degrees east or west. Used when Manual is chosen.',
  tbMagVarEw: 'East or west',
  magVarFrom: { aircraft: 'at the aircraft', route: 'on the route', map: 'at the map centre' },
  tbDefaultSpeedReset: function(kt) { return 'Back to the default (' + kt + ' kt)'; },
  tbDefaultSpeedLabel: 'Default speed (kt)',
  tbDefaultSpeedTitle: 'Speed given to a new leg when there is no earlier leg to copy from',
  tbLayerTitle: 'Base map layer',
  tbGrpOverlays: 'Overlays',          // View sub-group headings (layout A)
  tbGrpRouteInfo: 'Route info',
  tbGrpSafety: 'Safety',
  tbGrpTimed: 'NOTAMs & wind',
  tbGrpWxCharts: 'Weather charts',
  tbGrpTerrain: 'Terrain',
  tbGrpAirspace: 'Airspace',
  tbGrpPlates: 'Airfield plates',
  tbGrpIfr: 'Instrument charts',
  tbGrpTraffic: 'Traffic',
  tbShowTraffic: 'Show live traffic',
  tbGrpPublicPilots: 'NavAid pilots',
  tbShowPublicPilots: 'Show public NavAid pilots',
  tbShowPublicPilotsLocked: 'Choose Share & see: you see the others while they can see you',
  ppModeOff: 'Off',
  ppModeSee: 'See others',
  ppModeShare: 'Share & see',
  ppModeNoFollowMe: 'Sharing is switched off in this version',
  ppHintOff: 'Other NavAid pilots are not shown, and they cannot see you.',
  ppHintSee: 'You see every NavAid pilot who shares publicly. They do not see you.',
  ppHintShare: 'You see every NavAid pilot who shares publicly, and they see you.',
  ppTipOff: 'Hide other pilots and stop showing yourself to them',
  ppTipSee: 'See other pilots without being seen: for the rest of a public share, or on the secret pilots link',
  ppTipShare: 'Show yourself to every NavAid user, and see the pilots who share',
  tbShowPublicPilotsTitle: 'Everyone sharing their position publicly (Share → Public), from the NavAid relay. Not ADS-B.',
  tbShowTrafficApkOnly: 'In the app only: the ADS-B feeds refuse browser requests, so nothing could be drawn here. Install the NavAid app (Android, iPhone or iPad) and it works there.',
  tbShowTrafficTitle: 'Aircraft heard on ADS-B. It asks around your position when you have one, and otherwise around the middle of the map, so it works while planning too. The arrow points where each one is going; its callsign and flight level (FL) are beside it.',
  tbPlateOpacity: 'Chart opacity',
  tbPlateOpacityTitle: 'Adjust the airfield-plate overlay opacity (shared by all plate layers)',
  tbPlateOpacityReset: 'Reset opacity',
  tbPlateAirfield: 'Show plates for',
  tbPlateAirfieldTitle: 'Limit airfield-plate overlays to one airfield, so neighbouring fields’ plates don’t overlap',
  tbPlateAirfieldAll: 'All airfields',
  tbPlateAirfieldAuto: 'Auto (route start + end)',
  tbPlateEnabled: 'Show airfield charts',
  tbPlateEnabledTitle: 'Show the selected airfield chart overlay',
  tbPlateType: 'Which chart',
  tbPlateTypeTitle: 'Choose which airfield chart to show; these charts are mutually exclusive',
  plateTypeCircuit: 'Circuit patterns',
  plateTypeTraining: 'Training areas',
  plateTypeCvfr: 'CVFR entry/exit routes',
  plateTypeHeli: 'Helicopter entry/exit routes',
  plateTypeCommfail: 'Communication-failure joining',
  plateTypeAdc: 'Aerodrome chart',
  tbDisabledByTurn: 'Not available on a route with a turning point — it already flies out and back, so there is nothing to reverse or mirror.',
  reverseNoRoute: 'No route to reverse — add at least two waypoints.',
  resetNoRoute: 'Draw a route first — there are no markers or names to reset yet.',
  reverseRouteWarn: '\u26a0 Reversed — might not match allowed routes. Check the chart: published corridors can be one-way.',
  tbReverse: '⇄ Reverse route (R)',
  tbReverseTitle: 'Reverse route order',
  tbUndo: '↶ Undo (Ctrl-Z)',
  tbUndoTitle: 'Undo the last edit, move or delete',
  tbClear: '🗑 Clear map (C)',
  tbClearTitle: 'Remove all waypoints and notes',
  tbExportMenu: '⬇ Export',
  tbExport: '⬇ JSON — NavAid route file',
  tbTrackExport: '⬇ JSON — recorded GPS track',
  tbTrackExportTitle: 'Export the currently shown GPS track as JSON (show a track from Saved routes first)',
  // Referenced by ui.js/gps.js but previously undefined in either table, so they
  // fell back to their English literal even in a Hebrew session.
  errTrackExportFailed: 'That track could not be read from your saved routes.',
  trackExportConfirm: function(name) { return 'Export the track "' + name + '"?'; },
  tbTrackExportNoTrack: 'No GPS track shown — open Saved routes and click Show on a track first.',
  resetToDefault: 'Reset to default',
  tbExportTitle: 'Export route (JSON / GPX / PLN / FDR)',
  tbImport: '⬆ Import JSON/GPX/PLN',
  tbImportTitle: 'Import route from JSON or GPX file',
  tbShare: '🔗 Share route',
  tbLiveRoute: '🔄 Route sync',
  tbLiveRouteTitle: 'The same route and Display settings on your computer and your phone: change them on one and the other follows. The watch follows the phone',
  liveRouteTitle: 'Route sync',
  liveRouteAbout: 'Edit the route or the Display settings on one device and your other device follows. At first the phone takes the computer\'s Display settings. All of it is encrypted on your devices; the NavAid server cannot read it.',
  liveRouteMake: 'Make a code on this device',
  liveRouteHaveCode: 'Have a code from your other device?',
  liveRouteJoin: 'Connect',
  liveRouteBadCode: 'The code has 12 letters and digits. Check it and try again.',
  liveRouteCodeHint: 'Or open Route sync there and enter this code:',
  liveRouteScan: 'Point your phone\'s camera at this:',
  liveRouteQr: 'QR code that connects your other device',
  liveRouteJoinAsk: 'Connect to the device that shows this code? Whoever has it sees this route and can change it.',
  liveRouteCodeMore: 'To add another device, enter this code there:',
  liveRouteGoogle: 'Pair with Google',
  liveRouteGoogleAdd: 'Pair another device with Google',
  liveRouteGoogleBusy: 'Waiting for Google…',
  liveRouteGoogleHint: 'Use the same Google account on both devices. The code is kept in your Google Drive.',
  liveRouteGoogleNext: 'On your other device open Route sync and press Pair with Google, with the same account.',
  liveRouteGoogleFound: 'Found a Route sync code in your Google Drive, saved \u2066{when}\u2069. Pair with the device that saved it?',
  liveRouteGoogleNew: 'New code',
  liveRouteGoogleNewHint: 'A new code replaces this one in your Drive. Your other devices must pair again to sync with this one.',
  liveRouteGoogleDead: 'That Route sync was stopped, so a new code was made.',
  liveRouteGoogleFailed: 'Google did not connect. Try again, or use the code.',
  liveRouteCopy: 'Copy code',
  liveRouteCopied: 'Code copied',
  liveRouteStop: 'Stop',
  liveRouteLive: 'In sync: both devices are connected',
  liveRouteAlone: 'Waiting for your other device to open NavAid',
  liveRouteApart: 'Your other device is disconnected. It gets your changes when it opens NavAid again',
  liveRouteOffline: 'No connection. Changes are sent when it is back',
  liveRouteWaiting: 'A new route from your other device is waiting',
  liveRouteOffer: 'New route from your other device',
  liveRouteLater: 'Later',
  liveRouteLoadNew: 'Load the new route',
  liveRouteBoth: 'The routes on your two devices are different. Which one do you want on both?',
  liveRouteKeepMine: 'This device',
  liveRouteTakeTheirs: 'The other device',
  liveRouteStopped: 'Route sync was stopped on your other device. Your route stays here.',
  liveRouteTooBig: 'This route is too big to sync',
  liveRouteUnavailable: 'Route sync is not available right now',
  liveRouteTagOn: 'on',
  liveRouteTagWait: 'waiting',
  liveRouteTagOff: 'disconnected',
  liveRouteTagNew: 'new route',
  errRouteChartLocked: function (chart) {
    return 'This route was planned on the ' + chart + ' chart. CVFR, ATS and Low Alt each have '
      + 'their own waypoints, so the route would not mean the same thing on another one. '
      + 'Clear the route, or save it, before switching.';
  },
  tbFollowMe: 'Follow me',
  followMeSharingNow: 'Sharing your position — tap to stop',
  followMeConnecting: 'Follow me: connecting — tap to stop',
  followMeReconnecting: 'Follow me: reconnecting — tap to stop',
  followMeStopping: 'Follow me: stopping — clearing the last position',
  followMeStoppedWithLocation: 'Location off: Follow me sharing stopped too.',
  followMeStoppingShort: 'Stopping sharing…',
  // Nothing verifies this, and a pilot can type anything -- a callsign, a name, a leg. It is
  // required only so the link means something to whoever opens it, so it asks for an
  // identifier and offers the aircraft code as the obvious one rather than demanding it.
  tbFollowMeNewLink: '🔑 New link',
  tbFollowMeNewLinkTitle: 'Throw this device\u2019s follow-me link away and start a new one. Anyone still holding the old link loses it.',
  followMeNewLinkConfirm: 'Start a new follow-me link?\n\nThe link this device has been sharing stops working for everyone who has it, including anyone you meant to keep.',
  followMeNewLinkDone: 'New follow-me link — the old one is dead.',
  followMeNewLinkBurned: 'That link is dead. The next time you share, it will be a new one.',
  followMeNewLinkFailed: 'Could not start a new link on this device.',
  followMeAskTitle: 'Follow me',
  followMeAskLabel: 'Identifier',
  followMeAskShare: 'Share',
  followMePublic: 'Public: every NavAid user can see this aircraft',
  tbFollowMePublic: 'Public (every NavAid user sees me)',
  tbFollowMePublicTitle: 'Also put your position on the public channel every NavAid user can see -- during a share too. Your link stays private.',
  followMePublicOnToast: 'Public: every NavAid user can see you now',
  followMePublicNextToast: 'Public: from your next share',
  followMePublicOffToast: 'Not public: your link only',
  followMePublicHint: 'Identifier, position, altitude and speed, not encrypted, on Extra layers → Show public NavAid pilots. Your link stays private.',
  followMeAskCode: 'Identifier, for example an aircraft code (4X-CDE).\n\nUses a public best-effort relay. Anyone with the link can view or submit positions.',
  followMeNeedCode: 'Follow me needs an identifier — whoever opens the link has to know what it is following.',
  followMeStartFailed: 'Follow me could not start because this device cannot store the private session.',
  followMeWaiting: 'Follow me: waiting for a position…',
  followMeLastFix: (sec) => (sec < 90 ? 'Last position ' + sec + 's ago'
    : 'Last position ' + Math.round(sec / 60) + ' min ago'),
  followMeStale: 'not moving — the feed has stopped',
  followMeNoNewFix: 'still connected — no new position',
  followMeResumed: 'Follow me: still sharing — the same link as before still works.',
  tbFollowMeTitle: 'Share a best-effort live position link through a public relay. Anyone with the link can view or submit positions.',
  tbFollowMeStop: 'Stop sharing',
  followMeCopied: 'Follow-me link copied.',
  followMeCopiedNoFix: 'Follow-me link copied — positions start once Location or Record is on.',
  followMeShareFailed: 'Follow me started, but the link could not be shared or copied.',
  followMeLeaveWatchConfirm: 'Sharing your own position stops following this aircraft, and reloads the map without the link. Continue?',
  followMeLeaveWatchOk: 'Stop following',
  followMeLeave: 'Stop following this aircraft',
  followMeRouteOffer: (named) => 'The pilot is sharing a route' + (named ? ' (' + named + ')' : '')
    + '. Load it? This replaces the route on your map.',
  followMeRouteLoad: 'Load route',
  followMeRouteLoaded: 'Route loaded from the pilot you are following.',
  followMeStoppedLocal: 'Sharing stopped on this phone — the relay never answered. If anyone still has the link, use New link.',
  followMeStopped: 'Follow me: stopped. The link is dead.',
  followMeNoFix: 'Follow me needs a position: turn on Location or Record first.',
  tbShareTitle: 'Copy a shareable link to this route to the clipboard',
  shareCopied: 'Route link copied to clipboard',
  shareNoFreqArrows: 'Your frequency arrows are not in the link. To send them, export the route as JSON.',
  errShareTooLong: 'Route is too long for a share link (max 64 waypoints). Export as JSON and send the file instead.',
  tbFit: '⌖ Fit to screen (F)',
  pageFrameOffForLocation: 'Page frame off while your position shows — pick A4 / A3 again to print',
  tbFitTitle: 'Fit the selected page to view, or fit the route when no page is selected (F)',
  tbRouteHide: 'Hide route',
  tbRouteHideTitle: 'Hide everything you drew — legs, waypoints and notes — for a clean look at the chart. Tap again to show it',
  whyNothingToHide: 'Nothing drawn to hide yet — draw a route first.',
  tbPlan: 'Flight plan',
  tbPlanTitle: 'Show flight plan table',
  tbFreqTable: '📡 Freq table',
  tbFreqTableTitle: 'Edit local communication frequency defaults',
  tbAltPairs: '🧭 Alt pairs',
  tbAltPairsTitle: 'View and copy learned CVFR altitude pairs',
  tbStorage: '💾 Storage',
  tbStorageTitle: 'See how much saved data this device holds and clear rebuildable caches',
  storageOf: 'of',
  storageBudgetNote: 'Browsers cap each site at about 5 MB; this cannot be raised.',
  storageBreakdownTitle: 'What it holds',
  storageCatRoutes: 'Routes & recordings',
  storageCatFreqs: 'Frequency overrides',
  storageCatAircraft: 'Aircraft',
  storageCatCache: 'Map & feed cache',
  storageCatPreview: 'PR preview leftovers',
  storageCatOther: 'Settings & other',
  storageClearCache: 'Clear rebuildable cache',
  storageClearConfirm: 'Clear the map and feed cache? It is refetched as needed. Your routes, recordings, frequencies and settings are not touched.',
  storageNothingToClear: 'No rebuildable cache to clear.',
  storageCleared: freedStr => 'Cleared ' + freedStr + ' of cache.',
  storageTrimHint: 'To free more, delete old recordings in Saved routes.',
  storageWipeNote: 'Last resort — erases every route, recording and setting saved on this device.',
  tbMemory: '📊 Memory',
  tbMemoryTitle: 'See the live memory this app is using and what is loaded now',
  memoryBreakdownTitle: 'Loaded now',
  memoryCatWaypoints: 'Route waypoints',
  memoryCatLegs: 'Route legs',
  memoryCatNotes: 'Notes',
  memoryCatTrack: 'Track fixes (recording)',
  memoryCatNavWp: 'Reporting points',
  memoryCatAirfields: 'Airfields',
  memoryCatVors: 'VOR/DME stations',
  memoryCatNotams: 'NOTAMs',
  memoryHeapUnavailable: 'Live memory use is not reported on this device (iPhone and iPad do not expose it).',
  memoryDeviceNote: gb => 'This device reports about ' + gb + ' GB of RAM.',
  memoryNote: 'Live figures are the browser’s own estimate and change as memory is reclaimed.',
  memoryNothingLoaded: 'No route or overlays loaded yet.',
  memoryRefresh: 'Refresh',
  memoryHint: 'Nothing here is saved — it is what the running app holds right now.',
  tbCharts: '🗺️ Airport charts',
  tbChartsTitle: 'Browse approach charts for all airfields',
  tbFly: '✈️ Open in Google Earth',
  tbFlyTitle: 'Save a Google Earth tour of the route at the planned leg altitudes',
  tbGpxExport: '📍 GPX — GPS track (Garmin, etc.)',
  tbGpxExportTitle: 'Export route as GPX for portable GPS units',
  tbPlnExport: '🛩 PLN — MSFS / P3D flight plan',
  tbPlnExportTitle: 'Export route as a PLN flight plan to fly in MSFS / Prepar3D / FSX',
  tbFmsExport: '🛩 FMS — X-Plane flight plan',
  tbFmsExportTitle: 'Export route as an X-Plane FMS flight plan to load and fly',
  tbFdrExport: '🎬 FDR — X-Plane replay',
  tbFdrExportTitle: 'Export route as an X-Plane Flight Data Recorder file that replays the flight',
  tbShowReturn: 'Show return path (B)',
  tbShowReturnTitle: 'Show return-direction (outbound) info',
  tbShowCumTime: 'Show cumulative time',
  tbShowCumTimeTitle: 'Show running total flight time kite after each leg',
  tbShowMidLeg: 'Show leg distance',
  tbShowMidLegTitle: 'Show distance badge at the middle of each leg',
  tbHighlightDiff: 'Highlight alt/speed diff',
  tbHighlightDiffTitle: 'Halo legs whose altitude or speed differs from the adjacent leg',
  tbLimitLegKites: 'Keep kites inside leg',
  tbLimitLegKitesTitle: 'Limit dragged leg markers to the space between the leg waypoints',
  tbAutoRoute: 'Auto-route through waypoints',
  tbAutoRouteTitle: 'Adding a point fills in the published reporting points between it and the previous one (CVFR). Closed routes are avoided.',
  tbInspectorTracking: 'Panel while showing position',
  tbInspectorOnAdd: 'Open the panel after adding a point',
  tbInspectorOnAddTitle: 'Open a new waypoint\u2019s panel as soon as you add it. Off by default: the chart stays clear. This device only.',
  tbNotamAlerts: 'Notify me of new NOTAMs on my route',
  tbNotamAlertsTitle: 'With the app closed, a notification when a new NOTAM touches the loaded route (crossing it, or at its departure or destination field), your home base, or a saved route marked "Notify me". Also SIGMETs (from app version 1.75, AIRMETs too) over the loaded route, and country-wide NOTAMs that give no area (from version 1.75, or with instant alerts). Checked about every 30 minutes, when the phone allows. Off by default. This device only.',
  tbNotamAlertsAppOnly: 'Only in the installed app (iPhone, Android): a browser cannot check with the app closed.',
  notamAlertsOffer: 'Get a notification when a new NOTAM touches your route or home base, even with the app closed? This phone does the checking; your route is not sent anywhere.',
  offerTurnOn: 'Turn on',
  offerNotNow: 'Not now',
  tbPushAlerts: 'Instant alerts (via NavAid server)',
  tbPushAlertsTitle: 'Sends your home base, loaded route, departure time and the saved routes marked "Notify me" (with their names) to the NavAid alert server, so a new NOTAM, SIGMET or AIRMET reaches you within minutes. The loaded route is deleted 12 hours after departure, everything after 30 days unused. Off by default. This device only.',
  tbNotamStart: 'Remind me before a NOTAM starts',
  tbNotamStartTitle: 'A notification about 24 hours and again about 12 hours before the start of a NOTAM on your loaded route, at your home base or on a saved route marked "Notify me". One published less than 12 hours before its start gets only the usual alert.',
  tbPushAlertsUnavailable: 'Not available yet: the alert server is not set up.',
  // Saved routes: the "Notify me" button on a row.
  savedAlertBtn: 'Notify me',
  savedAlertTitle: 'Get a notification when a new NOTAM touches this saved route: crossing it, or at its departure or destination field. Works with the app closed and with another route loaded, and names the route. Each NOTAM is announced once; those already published are not. NOTAMs only, no weather warnings. Up to 10 routes. Can be marked on a computer: the mark goes with the route when you sync with Google Drive, on both devices. The alerts themselves come to a phone with the NavAid app and its NOTAM alerts on in Settings. Press again to stop.',
  savedAlertOn: function (name) { return 'You will be told of new NOTAMs on \u2068' + name + '\u2069.'; },
  savedAlertServer: 'The route and its name are sent to the NavAid alert server.',
  savedAlertOff: function (name) { return 'No more alerts for \u2068' + name + '\u2069.'; },
  savedAlertMax: function (n) { return 'Up to ' + n + ' saved routes can notify you. Turn one off first.'; },
  savedAlertNeedsApp: 'This app version can do it only with "Instant alerts (via NavAid server)" on, in Settings. Or update NavAid to 1.75.',
  savedAlertMarked: function (name) { return '\u2068' + name + '\u2069 is marked. The alerts come to your phone.'; },
  savedAlertSyncBoth: 'Press "Sync with Google Drive" here, then on the phone.',
  savedAlertSyncPhone: 'Now press "Sync with Google Drive" on the phone.',
  savedAlertPhoneOff: 'Marked, but NOTAM alerts are off on this phone. Press to turn them on.',
  savedAlertOffer: 'You marked saved routes with "Notify me". Turn on NOTAM alerts on this phone, so it can tell you?',
  savedAlertDenied: 'Notifications are not allowed for NavAid. Allow them in the phone settings.',
  tbPushAlertsNeedsAlerts: 'Turn on "Notify me of new NOTAMs on my route" first.',
  tbAutoRecord: 'Record automatically with location',
  tbAutoRecordTitle: 'Showing your location also records the flight. When location stops, a recording too short to be a flight is not kept.',
  gpsAutoRecShort: (min, nm) => 'Short recording not kept (under ' + min + ' min or ' + nm + ' nm)',
  tbInspectorTrackingTitle: 'Let a tap open the inspector while your position is on the map. Off by default: in flight the chart is what you are reading.',
  inspectorTrackingBlocked: 'The panel stays shut while your position is showing — turn it on in Settings.',
  tbShowDrift: 'Show drift lines',
  tbShowDriftTitle: 'Show 10-degree drift reference lines at each leg end',
  tbShowAirfields: 'Show/pin airfields',
  tbShowAirfieldsTitle: 'Overlay published Israeli airfields (BYOP source)',
  tbShowCircuit: 'Show circuit patterns',
  tbShowCircuitTitle: 'Overlay georeferenced circuit/VFR plates for Israeli airfields',
  tbCircuitOpacity: 'Circuit opacity',
  tbCircuitOpacityTitle: 'Adjust circuit overlay opacity',
  tbCircuitOpacityReset: 'Reset opacity',
  tbShowTraining: 'Show training areas',
  tbShowTrainingTitle: 'Overlay georeferenced training-area plates for Israeli airfields',
  tbTrainingOpacity: 'Training opacity',
  tbTrainingOpacityTitle: 'Adjust training-area overlay opacity',
  tbTrainingOpacityReset: 'Reset opacity',
  tbShowCvfr: 'Show CVFR entry/exit routes',
  tbShowCvfrTitle: 'Overlay georeferenced CVFR route plates for Israeli airfields',
  tbCvfrOpacity: 'CVFR opacity',
  tbCvfrOpacityTitle: 'Adjust CVFR route overlay opacity',
  tbCvfrOpacityReset: 'Reset opacity',
  tbShowHeli: 'Show helicopter entry/exit routes',
  tbShowHeliTitle: 'Overlay georeferenced helicopter entry/exit route plates for Israeli airfields',
  tbHeliOpacity: 'Helicopter opacity',
  tbHeliOpacityTitle: 'Adjust helicopter route overlay opacity',
  tbHeliOpacityReset: 'Reset opacity',
  tbShowIfr: 'Show IFR chart',
  tbShowAirways: 'Airways (IFR)',
  tbShowAirwaysTitle: 'ATS routes from the AIP (ENR 3.1): each airway segment with its designator, and at closer zoom its lower–upper limits. Tap a segment for its tracks, levels and unit. Dashed segments are conditional — only by ATC or at published times.',
  tbShowIfrTitle: 'Lay one instrument chart on the map — an ILS or RNP approach, a SID, a STAR. Only the sheets the CAA draws to scale, with a graticule to place them by, are offered; the schematic ones stay in Charts, where they read properly.',
  tbIfrSheet: 'Which chart',
  tbIfrOpacity: 'Chart opacity',
  tbIfrOpacityTitle: 'Adjust the instrument-chart overlay opacity',
  tbIfrOpacityReset: 'Reset instrument-chart opacity',
  tbIfrSheetTitle: 'Which instrument chart to draw. One at a time, with the last selection remembered.',
  tbShowCommfail: 'Show comm-failure joining',
  tbShowCommfailTitle: 'Overlay georeferenced radio comm-failure entry plates for Israeli airfields',
  tbCommfailOpacity: 'Comm-failure opacity',
  tbCommfailOpacityTitle: 'Adjust comm-failure entry overlay opacity',
  tbCommfailOpacityReset: 'Reset opacity',
  tbAlignOverlays: 'Align overlays',
  tbAlignOverlaysTitle: 'Nudge, scale or rotate a shown chart overlay by eye, then copy the corrected coordinates',
  ovAlignTitle: 'Align overlays',
  ovAlignPick: 'Tap an overlay on the map to select it',
  ovAlignHint: 'Drag centre = move · corners = scale · top dot = rotate',
  ovAlignResetSel: 'Reset this',
  ovAlignResetAll: 'Reset all',
  ovAlignCopy: 'Copy coords',
  ovAlignDone: 'Done',
  ovAlignCopied: 'Overlay coordinates copied to clipboard',
  ovAlignResetAllConfirm: 'Clear all local overlay alignments?',
  tbForceSnap: 'Snap to nearest point',
  tbForceSnapTitle: 'Always snap clicks to the nearest airfield or nav-waypoint (otherwise: 18 px radius)',
  tbShowCommChange: 'Show/add freq changes',
  tbShowCommChangeTitle: 'Mark CVFR reporting points where pilots must change ATC frequency',
  tbVorFix: 'Radial/DME at waypoints',
  tbVorFixTitle: 'With VOR 1 set, an arrow at each waypoint from the station: its ident and frequency, the radial, and D- the distance. A waypoint\'s own station is picked in its inspector. Drag the far end to move it.',
  legendTitle: 'Legend',
  legendAirfield: 'Airfield',
  legendAirfieldMilitary: 'Military airfield',
  legendWaypoint: 'Reporting point (on request)',
  legendReportCompulsory: 'Compulsory reporting point',
  legendVor: 'VOR station',
  tbMoreLinks: 'More links (repo, wiki, issues, about, privacy, terms)',
  legendAtcChange: 'Freq change',
  legendHotspot: 'Hotspot',
  legendCommChange: 'Frequency change',
  met: { valid: 'Valid', fir: 'FIR', phenomenon: 'Hazard', status: 'Status', area: 'Area',
    levels: 'Levels', movement: 'Movement', change: 'Change', cancels: 'Cancels', cancelsNo: 'Cancels no.',
    entireFir: 'The whole FIR', withinArea: 'Within the drawn area', ofLine: 'of the line',
    topsTo: 'Tops', above: 'Above', below: 'Below', movingTo: 'Moving', listTitleAirmet: 'Active AIRMETs', listTitleSigmet: 'Active SIGMETs',
    showOnMap: 'Show on map' },
  inspNotamsTitle: 'NOTAMs in force',
  inspNotamUntil: 'until',
  bubbleClosedByNotam: (id) => 'Closed \u2014 NOTAM ' + id,
  airfieldClassLabel: 'Type',
  airfieldClass: { airport: 'Airport', airstrip: 'Airstrip', agricultural: 'Agricultural strip' },
  airfieldLongestRunway: 'Runway',
  airfieldHardRunway: 'hard, all weather',
  airfieldMinimalLighting: 'minimal lighting',
  legendLsaDaily: 'LSA bubble, every day',
  legendLsaWeekend: 'LSA bubble, weekends only',
  legendParachute: 'Parachute drop zone',
  legendParaglider: 'Hang-glider / paraglider launch',
  commChangeBadge: 'Freq change point',
  commChangeNoteText: 'Freq change',
  commChangeCallSign: 'Waypoint',
  commChangeCallSigns: 'Call signs',
  commChangeName: 'Call sign',
  commChangeFreq: 'Frequency',
  commChangeAuto: 'Auto',
  commChangeTemplateFreq: 'Default',
  freqTableTitle: 'Frequency defaults',
  freqTableCallSign: 'Call sign',
  freqTableDefault: 'Default',
  freqTableOverride: 'Override',
  freqTableRestoreAll: 'Restore originals',
  freqTableEmpty: 'No frequency catalog available',
  freqTableSearch: 'Search frequencies',
  freqTableFilterLabel: 'Filter frequencies by aerodrome',
  freqTableSource: 'Source',
  freqSourceAip: 'AIP',
  freqServiceTower: 'Tower',
  freqSourceNotam: 'NOTAM',
  freqSourceNotamGone: 'NOTAM no longer in the feed',
  freqTableNoMatches: 'No matching frequencies',
  altPairsTitle: 'CVFR altitude pairs',
  altPairsTitleFor: function (label) { return label + ' altitude pairs'; },
  altPairsCopyJson: 'Copy JSON',
  altPairsCopied: 'Copied',
  altPairsCopyFailed: 'Copy failed',
  altPairsResetAll: '↻ Reset all',
  altPairsResetAllTitle: 'Revert all altitude pairs to origin',
  altPairsPinTitle: 'Keep Alt pairs open when focusing a pair',
  altPairsPinnedTitle: 'Alt pairs stays open when focusing a pair',
  altPairsEmpty: 'No altitude-pair data available',
  altPairsSearch: 'Search altitude pairs',
  altPairsNoMatches: 'No matching altitude pairs',
  altPairsPair: 'Pair',
  altPairsInbound: 'From → to',
  altPairsOutbound: 'To → from',
  altPairsInboundTitle: 'Altitude in the pair direction: first point → second point',
  altPairsOutboundTitle: 'Altitude in the reverse direction: second point → first point',
  altPairsStatus: 'Direction',
  altPairsDistance: 'NM',
  altPairsBlocked: 'Blocked',
  altitudeUnknown: 'Unknown',
  profileAssumedNote: function(ft) { return 'No altitude set — drawn at ' + ft + ' ft'; },
  altitudeUnsetShort: '—',                          // map kite placeholder — see kiteAltitudeLabel
  altPairsUnknown: 'Unknown',
  altPairsOneWay: 'One way',
  altPairsTwoWay: 'Two way',
  altPairsRevertOrigin: 'Revert to origin',
  altPairsRevertDirection: 'Revert this direction to origin',
  altPairsGoTo: function(from, to) { return 'Go to ' + from + ' ↔ ' + to; },
  altPairsLocationMissing: 'Pair endpoints not found',
  addFreqChange: 'Add freq change (Z)',
  addFreqChangeAtTurn: 'You leave the turning point on the frequency you arrived on, so there is no change to call here.',
  deleteFreqChange: 'Delete freq change (X)',
  freqWayBack: 'On the way back (return path)',
  resetFreqLocation: '↻ Reset callout location',
  resetFreqLocationTitle: 'Reset callout location',
  resetFreqOverride: 'Reset frequency to default',
  resetFreqAuto: 'Reset call sign and frequency to Auto',
  plates: 'Charts',
  inspLayers: 'Airfield layer',
  inspLayerNone: '— none —',
  inspChartsLabel: 'Airport charts',
  inspChartsView: function (n) { return '📄 View ' + n; },
  inspLayerIfr: 'Instrument',
  inspOpenChartsTitle: 'Open this airfield in the Charts window',
  notamInspLabel: 'NOTAMs',
  notamInspNone: 'N/A',
  notamInspView: function (n, coming) { return '📋 View ' + n + (coming ? ' (+' + coming + ')' : ''); },
  runways: 'Runways',
  plateCategoryApproach: 'Approach',
  plateCategorySid: 'SID',
  plateCategoryStar: 'STAR',
  plateCategoryGround: 'Ground',
  plateCategoryVfr: 'VFR / airport',
  plateCategoryOther: 'Other',
  plateOpen: 'Open',
  platePlaceOnMap: '🗺 Show on map',
  platePlaceOnMapTitle: 'Lay this sheet over the map, georeferenced, and go to it. The same layer you would switch on in Extra layers.',
  hideThisLayer: 'Hide this chart',
  tbShowAirspace: 'Controlled & restricted airspace',
  tbShowAirspaceTitle: 'From the domestic AIP (chapter A-17) and the AIP: prohibited areas (LLP — closed), restricted areas (LLR — conditional, most have published hours or an activating NOTAM), danger areas (LLD — hazardous activity) and the Ben-Gurion TMA sectors (controlled — entered with a clearance). Each is drawn with its vertical limits, and those limits are the point: the boundaries are lateral, so a leg crossing one on the map may be well above or below it.',
  airspaceProhibited: 'Prohibited',
  airspaceRestricted: 'Restricted',
  airspaceDanger: 'Danger',
  airspaceTma: 'TMA',
  airspaceCtr: 'CTR',
  airspaceKindCtr: 'Control zone — clearance required',
  airspaceLimits: function (upper, lower) { return lower + ' – ' + upper; },
  airspaceGnd: 'GND',
  airspaceUnl: 'UNL',
  commTitle: 'Communication',
  airspaceKind: 'Class',
  airspaceKindProhibited: 'Prohibited — closed',
  airspaceKindRestricted: 'Restricted — conditional',
  airspaceKindDanger: 'Danger — hazardous activity',
  airspaceKindTma: 'Controlled — clearance required',
  airspaceVertical: 'Vertical limits',
  airspaceYourRoute: 'Your route',
  airspaceRouteClear: 'clear of it',
  airspaceRouteInside: 'crosses it, inside its limits',
  airspaceRouteAbove: 'crosses it, above the top',
  airspaceRouteBelow: 'crosses it, below the base',
  airspaceRouteCrossesNoAlt: 'crosses it — no planned altitude',
  airspaceActivity: 'Activity',
  airspaceActivityNames: { TRG: 'Training', MIL: 'Military', MILOPS: 'Military operations',
    PARACHUTE: 'Parachuting', FIRE: 'Live fire', BALLOON: 'Balloon', CIVIL: 'Civil', OTHER: 'Other' },
  airspaceHours: 'Hours',
  airspaceDays: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],   // the schedule's weekday words
  airspaceUtcw: 'UTCW',
  airspaceSunrise: 'SR',
  airspaceSunset: 'SS',
  unitKt: 'kt',
  zuluClockTitle: 'Zulu time (UTC)',
  airspaceActiveNow: 'active now',
  airspaceNotActiveNow: 'not active now',
  airspaceActivation: 'Activation',
  airspaceByNotam: 'By NOTAM',
  airspaceFreq: 'Frequency',
  airspaceNotes: 'Notes',
  airspaceSize: 'Size',
  airspaceNm2: 'nm²',
  airspaceDistance: 'From you',
  airspaceNotams: 'NOTAMs',
  airspaceShowNotams: 'Show',
  airspaceSource: 'Source',
  densityAltitude: 'Density altitude',
  densityAltitudeTitle: 'What the aeroplane thinks the field elevation is, once temperature and QNH are taken into account. Thin air lengthens the takeoff roll and flattens the climb: at a density altitude well above the field, the numbers in the book stop being the numbers. Move the clock on the map to find an hour that is flyable.',
  daConditions: 'Temp · QNH',
  daWhen: 'Density altitude at',
  daNow: 'now',
  daFromMetar: 'METAR',
  daFromForecast: 'forecast',
  daNoData: 'no temperature available',
  daNoElev: 'no field elevation',
  daQnhAssumed: '(standard)',
  daAgeMin: function (m) { return '(' + m + ' min old)'; },
  wxTitleNoMetar: 'Density altitude',
  daElevFromModel: 'terrain elevation',
  trafficUnavailable: 'Live traffic unavailable',
  trafficLost: (s) => 'Live traffic lost — no update for ' + s + ' s',
  airspaceUnavailable: 'Airspace unavailable',
  airwaysUnavailable: 'Airways unavailable',
  airwayDistance: 'Distance',
  airwayLimits: 'Limits',
  airwayMea: 'Minimum en-route altitude',
  airwayMeaNone: 'not published',
  airwayLateral: 'Lateral limits',
  airwayFlSeries: 'Flight levels',
  airwayOdd: 'odd',
  airwayEven: 'even',
  airwayOneWay: 'One way',
  airwayUnit: 'Controlling unit',
  airwayClass: 'Airspace class',
  airwayRemarks: 'Remarks',
  airwaySource: 'Source',
  trafficTitle: 'Traffic',
  trafficFollow: 'Follow aircraft',
  // A NavAid pilot's inspector (the NavAid pilots layer): read like an ADS-B aircraft.
  pilotTitle: 'NavAid pilot',
  pilotMarkLabel: 'NavAid pilot, open details',
  pilotFollow: 'Follow pilot',
  pilotHeading: 'Heading',
  pilotLastHeard: 'Last update',
  pilotHeardNow: 'just now',
  pilotHeardMin: function (n) { return n + ' min ago'; },
  trafficStopFollow: 'Stop following',
  trafficAltitude: 'Altitude',
  trafficGroundSpeed: 'Ground speed',
  trafficSquawk: 'Squawk',
  trafficType: 'Type',
  trafficReg: 'Registration',
  trafficHelicopter: 'Helicopter',
  trafficViewOn: 'Open on {site}',
  trafficTrack: 'Track',
  plateDownload: 'Download',
  // A file leaves the app either through the browser's download or, on the phone, through
  // the system share sheet -- so the wording has to fit both without naming a folder.
  saveShareTitle: 'Save or send',
  errSaveFailed: 'That file could not be saved.',
  errSaveNeedsAppUpdate: 'Saving files needs a newer version of the NavAid app. Update it, or export from the website.',
  zoomIn: 'Zoom in',
  inspResize: 'Resize',
  zoomOut: 'Zoom out',
  plateZoomReset: 'Fit width',
  plateOpenTab: 'Open in new tab',
  plateClose: 'Close',
  platesNone: 'No charts available — see official AIP',
  overlayLoading: 'Loading charts…',
  exitConfirm: 'Close NavAid?',
  exitConfirmOk: 'Close NavAid',
  exitConfirmBody: 'Your route, recordings and settings are kept.',
  copyTextClose: 'Close',
  plateLoading: 'Loading…',
  plateLoadError: 'Failed to load chart.',
  chartsBack: '← All airfields',
  chartsFilterPlaceholder: 'Search airfield',
  chartsOnRoute: 'On your route',
  chartsAllFields: 'All airfields',
  chartsAllPlates: 'All',
  plateAmendedOn: (d) => 'Amended ' + d,
  plateAttribution: 'Charts © Israel CAAI / Ministry of Transport — published in the AIP.',
  updateAvailable: 'New NavAid build available. Hard refresh or reload to update.',
  updateReload: 'Reload',
  updateDismiss: 'Dismiss',
  tbLightMode: 'Light',
  tbDarkMode: 'Dark',
  tbLightModeTitle: 'Switch between light and dark theme',
  tbTheme: 'Theme',
  tbDateFormat: 'Date format',
  tbDateFormatTitle: 'How dates are written across the app',
  tbDateFormatDmy: 'DD/MM/YYYY',
  tbDateFormatMdy: 'MM/DD/YYYY',
  tbDateFormatYmd: 'YYYY-MM-DD',
  tbTabletLayout: 'Tablet layout',
  tbTabletLayoutTitle: 'Choose the tablet menu layout. Automatic follows the app\'s configured default.',
  tbTabletLayoutAuto: 'Automatic',
  tbTabletLayoutMobile: 'Mobile',
  tbTabletLayoutDesktop: 'Desktop',
  tbClearStore: '🗑 Clear local store',
  tbClearStoreTitle: 'Delete all saved routes and settings stored on this device',
  tbClearStoreConfirm: 'Delete ALL saved routes and settings stored on this device? This cannot be undone.',
  tbTransparency: 'Waypoint opacity',
  tbTransparencyTitle: 'Opacity of the waypoint discs and their label backgrounds',
  tbLegArrowAlpha: 'Leg arrow opacity',
  tbLegArrowAlphaTitle: 'Fill opacity of the leg / cumulative arrows and notes — on screen and in print/export alike',
  tbWpLineWidth: 'Waypoint line width',
  tbWpLineWidthTitle: 'Thickness of the outline of the route\'s waypoint circles, on screen and in print/export',
  tbRpLineWidth: 'Identification point line width',
  tbRpLineWidthTitle: 'Thickness of the outline of the identification-point ovals on the legs, on screen and in print/export',
  tbRpAlpha: 'Identification point opacity',
  tbRpAlphaTitle: 'Fill opacity of the identification-point ovals on the legs — on screen and in print/export alike',
  tbVorFixColor: 'Radial/DME arrow color',
  tbVorFixColorTitle: 'Colour of the radial/DME arrow at each waypoint, with its station, radial and distance',
  tbRpColor: 'Identification point color',
  tbRpColorTitle: 'Fill colour of every identification-point oval on the legs',
  tbReturnArrowColor: 'Return arrow color',
  tbReturnArrowColorTitle: 'Fill color of the return path\u2019s leg arrows (Show return path)',
  whyReturnColorOff: 'Shown with Show return path (B)',
  whyVorFixColorOff: 'Shown with Radial/DME at waypoints',
  tbMinuteMarkers: 'Minute markers',
  tbMinuteSize: 'Size',
  tbMinuteSizeTitle: 'Size of the minute ticks and numbers along each leg',
  tbMinuteToColor: 'To color',
  tbMinuteToColorTitle: 'Minute markers of the way out',
  tbMinuteFromColor: 'From color',
  tbMinuteFromColorTitle: 'Minute markers of the way back (Show return path)',
  tbLegArrowColor: 'Leg arrow color',
  tbLegArrowColorTitle: 'Fill color of the leg arrows — applies to print/export too',
  tbWaypointColor: 'Waypoint color',
  tbWaypointColorTitle: 'Fill color of the waypoint discs and their label backgrounds — applies to print/export too',
  tbBaseLayer: 'Base map',
  tbQuickLayers: 'Layers',
  tbQuickLayersTitle: 'Map layers: the chart and its overlays',
  quickLayersOverlays: 'Overlays',
  quickLayersChart: 'Chart',
  whyUnavailableHere: 'Not available here',
  tbBaseLayerTitle: 'What shows underneath the chart you picked — the map around a chart that covers only the FIR, and what you see through it when the chart is dimmed. Any chart can go here too: ATS over CVFR, or ATS over the satellite image.',
  tbBaseLayerNone: '— none —',
  tbLayerOpacity: 'Layer opacity',
  tbLayerOpacityTitle: 'How strongly the chart you picked is drawn. Dim it to read the map underneath it — which, since it can be another chart, is how two charts are read together.',
  tbLegArrowSize: 'Leg arrow size',
  tbLegArrowSizeTitle: 'Leg info marker (heading / altitude / time) size',
  sliderReset: 'Reset to default',
  tbLegLineWidth: 'Leg line width',
  tbLegLineWidthTitle: 'Route line thickness',
  tbDriftLineWidth: 'Drift line width',
  tbDriftLineWidthTitle: 'Drift reference line thickness',
  tbPageA3Title: 'A3 print page',
  tbPageA4Title: 'A4 print page',
  tbPageA4x2Title: 'Two A4 pages (A3 area split in half, at A3 scale) — for when A3 isn’t available',
  a4x2TileLabel: function (n, total, side, other) {
    return 'PAGE ' + n + ' OF ' + total + ' — ' + side + ' · tape to page ' + other;
  },
  a4x2SideLeft: 'LEFT',
  a4x2SideRight: 'RIGHT',
  a4x2SideTop: 'TOP',
  a4x2SideBottom: 'BOTTOM',
  tbPrintPageSize: 'Page size',
  tbOrientTitle: 'Orientation — click to toggle landscape / portrait',
  modalCloseTitle: 'Close',
  printClipWarn: '⚠ The route runs past the page — printing would cut it off.',
  printClipWarnLabels: '⚠ The route fits, but a label or marker hangs past the page — drag it inside, or fit the page.',
  printFitPage: '⤢ Fit page to route',
  printFitPageTitle: 'Pick the smallest page size and orientation that holds the whole route, and centre it',
  printNoFit: '⚠ No page size holds this route — split it or print more than one page.',
  printFitNoRoute: 'Draw a route first — there is nothing to fit a page to yet.',
  printFitAlready: 'The route already fits this page.',
  printFitTitle: 'Pick the smallest page that holds the route and centre it there.',
  tbPrint: '🖨 Print',
  tbPrintTitle: 'Print or save the framed map + route as a PNG',
  tbMagnifier: '🔍 Magnifying glass (M)',
  atcRadio: 'ATC radio',
  atcRadioTitle: 'Open the ATC-IL radio page',
  atcRadioNote: 'Use ATC-IL’s radio controls below. If the player does not load, open ATC-IL separately.',
  atcOpenProvider: 'Open ATC-IL separately',
  atcTower: 'Tower',
  atcClearance: 'Clearance',
  atcPluto: 'Pluto West',
  atcPlay: 'Listen',
  atcStop: 'Stop',
  atcConnecting: 'Connecting\u2026',
  atcLive: 'Live',
  atcBuffering: 'Buffering\u2026',
  atcOffline: 'Not on the air right now',
  tbMagnifierTitle: 'Magnifying glass (M) — zoomed view at cursor; +/− adjust loupe zoom while open',
  // Footer-button labels carry NO icon prefix: the button's own
  // .footer-link-icon span renders the glyph, so an emoji in the label
  // showed a double icon in the mobile footer menu.
  // Short enough that the icon and both GPS buttons keep one line inside the closed menu card
  // on a phone -- 'Start recording'/'Stop recording' pushed the row to two lines once labels
  // stopped being cut short. The full sentence still lives in the title/aria strings.
  tbGpsRecord: 'Record',
  tbGpsRecordTitle: 'Start recording your flown track from the device GPS; Stop saves it to your routes',
  tbGpsStop: 'Stop',
  tbGpsLive: 'Location',
  tbGpsLiveTitle: 'Show your live position on the map (device GPS); records the flight too while Record automatically with location is on',
  tbGpsLiveStop: 'Hide',
  // ATIS reminder: fires once, a set time out from the destination.
  // Last landing: fires once per flight, when the planned arrival is after the destination's
  // last landing (its published hours), or close to it. Clocks are local, HH:MM.
  watchAlertLastLandingTitle: 'Last landing',
  watchAlertLastLandingBody: function (field, t, eta) {
    return field + ' last landing ' + t + ' \u00b7 ETA ' + eta;
  },
  speakAlertLastLanding: function (field, t, eta) {
    return 'Last landing at ' + field + ', ' + t + '. Planned arrival ' + eta + '.';
  },
  watchAlertDestShutTitle: 'Destination closed',
  watchAlertDestShutBody: (field, eta, id) => field + ' closed by NOTAM ' + id + ' \u00b7 ETA ' + eta,
  speakAlertDestShut: (field, eta) => field + ' is closed by NOTAM at your arrival, ' + eta + '.',
  watchAlertDestClosedTitle: 'Destination hours',
  watchAlertDestClosedBody: function (field, eta, opens) {
    return field + ' outside published hours at ' + eta + (opens ? ' \u00b7 opens ' + opens : '');
  },
  speakAlertDestClosed: function (field, eta) {
    return field + ' is outside its published hours at your arrival, ' + eta + '.';
  },
  watchAlertAtisTitle: 'ATIS',
  // Short on purpose: a notification is read at a glance in the cockpit, and the minutes were
  // the part nobody needed -- the alert only fires when it is time.
  watchAlertAtisBody: function (field, freq) { return field + ' ATIS ' + freq; },
  // No "for": the alert names the station and its frequency, and the extra word is one more
  // thing to listen past in a cockpit.
  speakAlertAtis: function (field, freqDigits) {
    return 'A T I S, ' + field + ', ' + freqDigits;
  },
  atisMarkerLabel: 'ATIS',
  gpsUnsupported: 'GPS is not available in this browser.',
  // Prefixes an age in seconds: "GPS fix 47s" — the fix is that old, not that recent.
  gpsHeadingCompass: 'Heading from the phone compass, not a GPS course',
  gpsFixStale: 'GPS fix',
  wpLabel: 'WP',
  gpsNoTrack: 'No track recorded.',
  gpsLiveNotifTitle: 'NavAid location',
  gpsLiveNotifText: 'Showing your position on the map',
  gpsRecNotifTitle: 'NavAid GPS recording',
  gpsRecNotifText: 'Recording your track — tap to return',
  gpsError: 'GPS error: ',
  // Local device notifications for the watch-alert feature (gpsCheckLegAlerts in gps.js) --
  // mirrored to a paired Garmin (or any) watch by the OS's own notification mirroring, same
  // channel SMS/WhatsApp use. Not shown in-app; only ever read from a notification tray.
  // Bare "next leg" -- no "NavAid —" prefix -- watch notification tiles already show the
  // sending app's icon/name, so the prefix only ate characters off a tiny watch screen.
  alertChannelName: 'Flight alerts',
  alertChannelDescription: 'In-flight alerts: next leg, altitude, TOP, off route',
  watchAlertLegTitle: 'Next leg',
  // The same call, two minutes out, as the cue to find the waypoint -- the clock-to-map-to-ground
  // technique: check the clock, find the point on the map, then look for it outside (asked;
  // Hebrew ש.מ.ש -- שעון, מפה, שטח). It is the
  // title, so the body a watch tile shows is not one character shorter.
  watchAlertLegTitleCmg: 'Clock to map to ground',
  // alt/hdg/time describe the NEXT leg -- the one starting at `wp`, not the one ending
  // there -- so the alert doubles as prep for the turn, explicitly labelled as such (not
  // just implied by context). All three come from the PLAN (planned altitude, planned
  // course + planned speed for time) -- none reflect live drift, same "route plan is the
  // only source of truth" rule the ETA trigger itself already follows. Any of the three may
  // be null (last leg: no next leg at all; no altitude entered; no planned speed to time
  // it with) and is simply left out, never guessed.
  // `freq` is set only when this waypoint changes frequency -- see the comment at the call
  // site for why that rides here rather than in an alert of its own.
  watchAlertLegBody: function(wp, alt, hdg, time, freq) {
    const parts = [];
    if (alt != null) parts.push(alt + ' ft');
    if (hdg != null) parts.push(hdg + '°');
    if (time != null) parts.push(time);
    return 'Approaching ' + wp + (freq ? ' ' + freq : '') +
      (parts.length ? ' — next leg: ' + parts.join(', ') : '');
  },
  // The overhead-the-waypoint moment -- CVFR radio phraseology's own "TOP <point>" call.
  watchAlertTopTitle: 'TOP',
  watchAlertTopBody: 'TOP',
  // After the waypoint, the leg-entry checks with the new leg's own figures where the plan has
  // them (asked). In English that is FREDA -- fuel, radio, engine, direction, altimeter; the
  // Hebrew strings carry the Israeli כז״גמ״ד (בד"ח צא כיוון: heading, time, altitude, instruments,
  // report). Every word is always there: it is a
  // checklist, and a missing number is still a thing to check. `freq` is set when this waypoint
  // changes frequency. `time` (the new leg's planned time) is the Hebrew list's זמן.
  watchAlertTopChecklistBody: function (hdg, time, alt, freq) {
    return ['Fuel', 'Radio' + (freq ? ' ' + freq : ''), 'Engine',
      'Direction' + (hdg != null ? ' ' + hdg : ''), 'Altimeter' + (alt != null ? ' ' + alt + ' ft' : '')].join(' · ');
  },
  watchAlertAltTitle: 'Altitude',
  watchAlertAltBody: function(actual, planned) {
    return actual + ' ft — planned ' + planned + ' ft';
  },
  // Outside every leg cone: the app no longer knows where the aircraft is relative to the
  // route. Saying only that is useless to someone who already knows they are lost, so the
  // alert carries a course back. `turn` is set only when the target is NOT already ahead of
  // the nose -- when it is, the heading alone is the whole instruction.
  watchAlertOffRouteTitle: 'Off route',
  watchAlertOffRouteBody: function(wp, hdg, nm, turn) {
    return 'Direct ' + wp + (turn ? ', turn ' + turn : '') + ', heading ' + hdg + '\u00b0, ' + nm + ' NM';
  },
  speakAlertOffRoute: function(wp, hdgDigits, nm, turn) {
    return 'Off route. Direct ' + wp + '.' + (turn ? ' Turn ' + turn + '.' : '') +
      ' Heading ' + hdgDigits + ', ' + nm + ' miles.';
  },
  watchAlertDriftTitle: 'Off course',
  // Before the leg's midpoint: retain the track error for context, then give the actual
  // magnetic intercept heading. The pilot should not have to apply a relative correction.
  watchAlertDriftBody: function(driftOut, heading, wp) {
    return driftOut + '° off course, heading ' + heading + '° to intercept toward ' + wp;
  },
  // Past the midpoint: rejoining the original line buys nothing this close to the
  // waypoint, so report the actual magnetic heading direct to it.
  watchAlertDriftDirectBody: function(heading, wp) {
    return 'Heading ' + heading + '° direct ' + wp;
  },
  // Spoken forms of the alerts above. Deliberately NOT the notification bodies: those are
  // written for a watch face -- dense, and full of symbols (-, °, 0:12:30) whose spoken
  // rendering is entirely up to the device's TTS engine. These spell the units out, take
  // the heading already split into digits (see gpsSpokenDigits), and give a time in whole
  // minutes. A missing field is left out here exactly as it is left out of the
  // notification: never guessed.
  speakAlertClockMapGround: 'Clock to map to ground.',
  speakAlertLeg: function(wp, alt, hdgDigits, hms, freqDigits) {
    let s = 'Approaching ' + wp + '.';
    // First, before the next leg's numbers: it is the one thing here that has to be acted
    // on before the waypoint rather than after it.
    if (freqDigits) s += ' Frequency ' + freqDigits + '.';
    const parts = [];
    if (alt != null) parts.push(alt + ' feet');
    if (hdgDigits != null) parts.push('heading ' + hdgDigits);
    // `hms` is the {h,m,s} of the very string the kite shows, not a rounded minute count:
    // the spoken time and the drawn time must never be two different numbers.
    if (hms) {
      const t = [];
      if (hms.h) t.push(hms.h + (hms.h === 1 ? ' hour' : ' hours'));
      if (hms.m) t.push(hms.m + (hms.m === 1 ? ' minute' : ' minutes'));
      // Spoken in full. Dropping the word (just "5 minutes 15") was tried and sounds wrong
      // read aloud -- a bare number after a unit lands as an unfinished sentence.
      if (hms.s) t.push(hms.s + ' seconds');
      if (t.length) parts.push(t.join(' '));
    }
    if (parts.length) s += ' Next leg ' + parts.join(', ') + '.';
    return s;
  },
  speakAlertTop: function() { return 'Top.'; },
  speakAlertTopChecklist: function (hdgDigits, hms, alt, freqDigits) {
    return 'Top. Fuel. Radio' + (freqDigits ? ', ' + freqDigits : '') + '. Engine. Direction' +
      (hdgDigits != null ? ' ' + hdgDigits : '') + '. Altimeter' + (alt != null ? ' ' + alt + ' feet' : '') + '.';
  },
  // Shortly before a waypoint that changes frequency. Either half may be missing -- a
  // callout can name a station with no frequency, or a frequency with no station -- and
  // whichever is present is still worth hearing.
  spokenDecimal: 'decimal',
  speakAlertAlt: function(actual, planned) {
    return 'Altitude ' + actual + ' feet, planned ' + planned + '.';
  },
  speakAlertDrift: function(driftOut, headingDigits, wp) {
    return driftOut + ' degrees off course. Fly heading ' + headingDigits + ' to intercept toward ' + wp + '.';
  },
  speakAlertDriftDirect: function(headingDigits, wp) {
    return 'Fly heading ' + headingDigits + ' direct ' + wp + '.';
  },
  tbVoiceAlerts: '🔊 Speak alerts',
  tbVoiceAlertsTitle: 'Say the in-flight alerts out loud (leg, TOP, altitude, off course). Also works in the browser for testing, but browser speech stops when the tab is in the background — the app is the reliable one in flight.',
  magSettingsTitle: 'Magnifier',
  magZoomLabel: 'Zoom',
  magZoomTitle: 'Magnifier zoom factor',
  magLoading: 'Perfecting…',
  tbResetAllMarkers: '↻ Reset all marker positions',
  tbResetAllMarkersTitle: 'Put leg markers, frequency callouts and radial/DME arrows back in their default positions',
  inspCloseTitle: 'Close',
  inspCloseLabel: 'Close',
  inspFold: 'Hide the details',
  inspUnfold: 'Show the details',
  tbSecEdit: 'Edit',
  tbSecMap: 'Map',
  tbSecRoute: 'Route',
  tbSecDisplay: 'Display',
  tbSecPrint: 'Print',
  tbSecBuild: 'Edit',
  // "Chart", not "Map": the phone's bottom bar already has a Map button that SHOWS the chart;
  // this menu SETS it up (UI review: two things named Map).
  tbSecView: 'Chart',
  tbSecCharts: 'Charts',
  tbSecExport: 'Export/import',
  tbSecWeather: 'Extra layers',
  tbSecBuildHint: 'Add · undo · clear',
  tbSecViewHint: 'Base chart, overlays, route info',
  tbSecSettings: 'Settings',
  tbSecSettingsHint: 'Speed, variation, language, tables',
  // The phone's Settings groups.
  tbSetGeneral: 'General', tbSetFlying: 'Flying', tbSetAlerts: 'Recording and alerts', tbSetPanel: 'Details panel',
  tbSetPilot: 'Aircraft and pilot', tbSetTables: 'Tables', tbSetApp: 'App', tbSetScreen: 'Screen',
  tbLanguage: 'Language',
  tbLanguageTitle: 'Language of the app (reloads the page)',
  tbSecDisplayHint: 'Labels, kites, opacity',
  tbSecChartsHint: 'Plates, routes, weather',
  tbSecWeatherHint: 'Weather, NOTAM, airspace',
  tbSecExportHint: 'Files, share link',
  tbSecPrintHint: 'Page, PNG, plan card',
  // Automatic CVFR offline map (offline-tiles.js, Charts section)
  tbOfflineCharts: 'Offline CVFR: checking…',
  tbOfflineChartsTitle: 'Show automatic offline CVFR coverage and storage details',
  offlineManagerTitle: 'Offline maps',
  offlineManagerAutomatic: 'CVFR is kept automatically for the whole chart at zooms 7–13.',
  offlineManagerOnlineOnly: 'Online only: Satellite and OpenStreetMap. Their providers do not allow downloading them for offline use.',
  offlineManagerMore: 'Other charts, as many as you like:',
  offlinePackDownload: '⬇ Download',
  offlinePackDownloadTitle: function(n) { return 'Keep ' + n + ' on this device for offline use'; },
  offlinePackRepair: '⬇ Download missing tiles',
  offlinePackDelete: 'Delete',
  offlinePackDeleteTitle: function(n) { return 'Remove ' + n + ' from this device'; },
  offlinePackDeleteConfirm: function(n) { return 'Remove ' + n + ' from this device?'; },
  offlinePackTiles: function(n) { return n.toLocaleString('en-US') + ' tiles'; },
  offlinePackOneImage: 'One image',
  offlineAreaName: function(lat, lng) { return 'Area around ' + lat + ', ' + lng; },
  offlineAreaDownload: function(n) { return '⬇ Download the area on screen (' + n.toLocaleString('en-US') + ' tiles)'; },
  offlineAreaDownloadTitle: 'Keep this chart for the area the map shows now',
  offlineAreaDetail: 'Detail',
  offlineAreaLevel: function(z, n, size) { return 'up to zoom ' + z + ' · ' + n.toLocaleString('en-US') + ' tiles · ≈ ' + size; },
  offlineAreaTooBig: function(n, max) { return n.toLocaleString('en-US') + ' tiles on screen: zoom in to under ' + max.toLocaleString('en-US') + '.'; },
  offlineAreaDeleteConfirm: 'Remove this area from this device?',
  offlineAreaCovered: 'This area is already downloaded.',
  offlinePackChecking: 'Checking…',
  offlinePackStarting: 'Starting download…',
  offlineCvfrChecking: 'Offline CVFR: checking…',
  offlineCvfrReady: 'Offline CVFR: ready ✓',
  offlineCvfrProgress: function(p) { return '⬇ Download CVFR offline — ' + p + '%'; },
  offlineCvfrWaiting: function(p) { return '⬇ Download CVFR offline — ' + p + '% · waiting for connection'; },
  offlineCvfrDetail: function(present, total, p) { return present + ' of ' + total + ' tiles · ' + p + '%'; },
  offlineCvfrRepair: '⬇ Download missing CVFR tiles',
  offlineCvfrRepairTitle: 'Fetch only the missing CVFR tiles now',
  offlineDelete: 'Clear offline CVFR',
  offlineDeleteConfirmKeep: function (a, b) { return 'Clear the downloaded CVFR tiles from this device? The built-in chart (zooms ' + a + '–' + b + ') stays.'; },
  offlineDeleteTitle: 'Remove the downloaded CVFR chart from this device; automatic maintenance resumes next time the app opens',
  offlineDeleteConfirm: 'Clear the offline CVFR chart from this device?',
  tbLegDir: 'Route direction',
  tbLegDirTitle: 'Which route direction to display. The other half\u2019s route line, waypoints, kites, drift and time marks, wind arrows, route-bound notes, totals and plan rows are hidden.',
  tbLegDirBoth: 'Both directions',
  tbLegDirOut: 'Outbound only',
  tbLegDirBack: 'Return only',
  tbLegDirNoTurn: 'This route does not double back and no turning point is marked, so there is no outbound and return to separate. Mark one on a waypoint to enable this.',
  tbLegDirNa: 'Not relevant',
  inspTurnSet: '\u21bb Mark as turning point',
  inspTurnClear: '\u21bb Clear turning point',
  inspTurnFixedAt: function (name) {
    return '\u21bb This route turns for home at ' + name + ' \u2014 the leg after it doubles back, so that is the turning point.';
  },
  inspTurnIsAuto: '\u21bb Turning point \u2014 the route doubles back here, so this is where it turns for home. It cannot be moved while it does.',
  inspTimerStart: '\u23f1 Start clock here',
  inspTimerClear: '\u23f1 Clear clock start',
  inspTimerStartTitle: 'Count the cumulative times from this point instead of from the departure field',
  inspTimerAtDeparture: 'The clock already starts at the departure',
  inspTimerResetAtEnds: 'Not on the departure or the destination: there is nothing to restart',
  inspTurnNotAirfield: 'Not available on an airfield',
  inspTurnFixedTitle: 'The route doubles back, so its turning point is fixed',
  inspTimerReset: '\u23f1 Reset clock here',
  inspTimerResetTitle: 'Restart the cumulative time from zero here, e.g. after a landing on the way. On by default at a mid-route airfield.',
  inspTimerResetIsHere: '\u23f1 The cumulative time restarts from zero here. No ETA after it on the planning form.',
  inspTimerResetIsAuto: '\u23f1 Mid-route airfield: the cumulative time restarts here by default. Press to count through it.',
  fpEtaAfterResetTitle: 'No ETA after a clock reset: ground time is not planned',
  inspTimerIsHere: '\u23f1 The cumulative times count from here, on the map and on the planning form.',
  inspTurnIsManual: '\u21bb Turning point \u2014 you marked this as where the route turns for home.',
  inspTurnNeedsSameField: 'Available on a route that returns to the airfield it started from — a one-way trip has no return to separate from its outbound.',
  inspTurnTitle: 'Where this route turns for home. A loop repeats no waypoint, so nothing in the geometry says where the far end is — mark it here and the leg-direction filter can split outbound from return.',
  tbSimConnected: 'Simulator connected — showing its aircraft on the map',
  tbSimToastOk: 'Simulator connected: its aircraft is on the map',
  tbSimToastErr: 'No data from the simulator bridge. Check that it is running and the URL is right.',
  tbSimConnectedTap: 'Simulator connected — tap to disconnect',
  tbSimDisconnected: 'Simulator disconnected',
  tbSecSim: 'Simulator',   // footer button + sim modal title; the footer icon span draws the plane
  tbSimConnect: 'Connect to simulator',
  // Instructor station (simcontrol.js): change the connected simulator.
  simCtlOpen: 'Instructor station',
  simCtlMapClose: 'Instructor station open — tap to close',
  simCtlTitle: 'Instructor station',
  simCtlNoAnswer: 'No answer from the bridge',
  simCtlNotConnected: 'Connect to a simulator first: Simulator, at the foot of the page.',
  simCtlChecking: 'Asking the bridge what it can change…',
  simCtlOldBridge: 'This bridge cannot take changes. Update the X-Plane plugin to the latest navaid-sim-bridge (it used to be called cvfr-bridge).',
  simCtlOffPython: 'Control is off. Start the Python bridge with:\n--allow-control',
  simCtlOffPlugin: 'Control is off. In X-Plane, tick:\nPlugins > navaid-sim-bridge > Allow NavAid to control the sim',
  simCtlNoWeather: 'This simulator cannot take weather from NavAid (needs X-Plane 12.3 or later, with the plugin).',
  simCtlUnsupported: 'This simulator bridge cannot do this.',
  simCtlRefused: 'The simulator did not take it',
  simCtlArmFired: (wp, what) => 'At ' + wp + ': ' + what,
  simCtlNow: 'Now',
  simCtlWeather: 'Weather',
  simCtlWind: 'Wind',
  simCtlWindDir: 'Wind direction (°M)',
  simCtlWindKt: 'Wind speed (kt)',
  simCtlGust: 'Gusts',
  simCtlVis: 'Visibility',
  simCtlCloud: 'Cloud',
  simCtlCloudNone: 'None',
  simCtlCloudBase: 'Cloud base',
  simCtlQnh: 'QNH',
  simCtlTemp: 'Temperature',
  simCtlApplyWx: 'Set this weather',
  simCtlSentWx: 'Weather sent',
  simCtlCalm: 'Calm, clear',
  simCtlPlanned: 'Planned wind',
  simCtlNoPlanned: 'The route has no wind set (Flight plan > Wind).',
  simCtlMetar: (icao) => 'Live weather at ' + icao,
  simCtlNoMetar: 'No current report for that field',
  simCtlNoDep: 'The route does not start at an airfield.',
  simCtlTime: 'Time',
  simCtlTimeLocal: 'Local time',
  simCtlApplyTime: 'Set the time',
  simCtlSentTime: 'Time sent',
  simCtlFailures: 'Failures',
  simCtlFailEngine: 'Engine',
  simCtlFailVacuum: 'Vacuum',
  simCtlFailPitot: 'Pitot',
  simCtlFailStatic: 'Static port',
  simCtlFailGps: 'GPS',
  simCtlFailRadios: 'Radios',
  simCtlFailElectrical: 'Alternator',
  simCtlFailedNow: 'Failed',
  simCtlRestored: 'Working again',
  simCtlPosition: 'Position',
  simCtlWhere: 'Where',
  simCtlMapCentre: 'Centre of the map',
  simCtlAlt: 'Altitude',
  simCtlHdg: 'Heading',
  simCtlSpeed: 'Speed',
  simCtlAltHdgSpd: 'Alt · heading · speed',
  simCtlPlace: 'Put the aircraft here',
  simCtlPlaceHere: 'Put the sim aircraft here',
  simCtlSentPlace: 'Aircraft moved',
  simCtlOnRunway: (icao) => 'On the runway at ' + icao,
  simCtlNotAirfield: 'Pick a waypoint at an airfield.',
  simCtlArm: 'When the aircraft reaches…',
  simCtlArmAt: 'Waypoint',
  simCtlArmWhat: 'Change',
  simCtlArmWeather: 'the weather above',
  simCtlArmFail: (what) => what + ' fails',
  simCtlArmAdd: 'Arm',
  simCtlDisarm: 'Cancel this change',
  simCtlReset: 'Reset: clear failures and weather',
  simCtlSentReset: 'Failures cleared; the simulator’s own weather is back',
  simCtlNoRoute: 'Plan a route first.',
  tbSimDiscover: 'Find X-Plane',
  tbSimDiscoverTitle: 'Find X-Plane and its NavAid bridge on this local network',
  tbSimDiscovering: 'Searching the local network…',
  tbSimDiscovered: 'X-Plane found on {host}',
  tbSimDiscoverNone: 'No X-Plane bridge found. Start the bridge on the X-Plane computer or enter its URL manually.',
  tbSimDiscoverError: 'Could not search the local network. Check Local Network permission and Wi-Fi.',
  tbSimDisconnect: 'Disconnect from simulator',
  tbSimConnectTitle: 'Poll a local SimConnect bridge (e.g. Little NavMap) for live aircraft position',
  tbSimIpLabel: 'Bridge URL',
  tbSimIpTitle: 'URL of the SimConnect bridge. HTTP works in the NavAid app, for desktop loopback, or when the NavAid page is also HTTP; otherwise use HTTPS.',
  tbSimHelpDesktop: 'Desktop: localhost means this computer. Use it when the bridge runs here. Other devices normally use an HTTPS bridge or tunnel.',
  tbSimHelpIpad: 'iPad browser: localhost means this iPad, not the simulator PC. Use an HTTPS bridge or tunnel URL.',
  tbSimHelpIpadHttp: 'iPad browser over HTTP: localhost still means this iPad. You may use the Mac’s HTTP LAN address (for example, http://192.168.1.20:2020) if the bridge allows CORS.',
  tbSimHelpNative: 'Native app: use Find X-Plane, or enter the simulator computer’s HTTP or HTTPS LAN address. localhost means this device.',
  tbSimHelpNativeOther: 'Native app: use an HTTPS bridge or tunnel. Local HTTP transport is available in the NavAid app.',
  tbSimUrlInvalid: '⚠ Enter a complete HTTP or HTTPS bridge URL.',
  tbSimLocalhostIpad: '⚠ localhost means this iPad. Enter the simulator PC’s HTTPS bridge or tunnel URL.',
  tbSimLocalhostNative: '⚠ localhost means this device. Enter the simulator computer’s LAN bridge URL.',
  tbSimMixedContent: '⚠ Blocked: NavAid uses HTTPS but this bridge uses HTTP. Enter an HTTPS bridge or tunnel URL.',
  tbSimNativeHttp: '⚠ This native build cannot use a local HTTP bridge. Enter an HTTPS bridge or tunnel URL.',
  tbSimStatusOk: '✅ Connected',
  tbSimStatusErr: '⚠ No data',
  tbViewSource: 'GitHub',
  tbWiki: 'Wiki',
  disclaimerTitle: 'Before you fly',
  disclaimerLead: 'NavAid is a planning aid. It is NOT certified for navigation and must not be used as a primary reference in flight.',
  disclaimerPointOfficial: 'Plan and fly using current official charts, AIP, NOTAM and weather.',
  disclaimerPointData: 'Chart, airspace, NOTAM and weather data here may be incomplete, delayed or wrong.',
  disclaimerPointPic: 'The pilot in command is responsible for the safe conduct of every flight.',
  disclaimerPointIndependent: 'NavAid is an independent app. It is not affiliated with or endorsed by the Civil Aviation Authority of Israel, the Israel Airports Authority, or any government entity.',
  disclaimerAnalytics: 'This site uses Google Analytics to count anonymous visits, and it sets Google\u2019s cookies. Your routes, positions and flight plans are never sent to it.',
  disclaimerAccept: 'Accept',
  disclaimerDocBack: 'Back',
  tbPrivacy: 'Privacy',
  tbTerms: 'Terms',
  tbIssues: 'Issues / requests',

  // --- Keyboard-shortcuts cheat-sheet ---------------------------------
  // Opens via the toolbar '?' Help link or the '?' (Shift-/) shortcut.
  // Suppressed while focused in an input / textarea / contenteditable so
  // typing a literal '?' in a waypoint name / note still works.
  // Each shortcutXxx row is rendered as <kbd>keys</kbd> + description; the
  // modal builds itself from the i18n strings so locales control wording.
  shortcutsHelpTitle: 'Keyboard shortcuts',
  shortcutsHelpButton: 'Shortcuts',
  shortcutsHelpButtonTitle: 'Show keyboard shortcuts (?)',
  shortcutsHelpAriaLabel: 'Show keyboard shortcuts',
  shortcutsGroupNavigation: 'Navigation',
  shortcutsGroupSearch: 'Search',
  shortcutsGroupEditing: 'Editing',
  shortcutsGroupHelp: 'Help',
  shortcutFitRoute: 'Fit page to view when selected; otherwise fit route',
  shortcutSearch: 'Open search',
  shortcutAddWp: 'Toggle add-waypoint mode (click map to drop; press again to stop)',
  shortcutAddNote: 'Toggle add-note mode (click map to drop; press again to stop)',
  shortcutClear: 'Clear the map (remove all waypoints and notes)',
  shortcutReverse: 'Reverse route direction',
  shortcutBothDirections: 'Toggle show return path (both directions)',
  shortcutUndo: 'Undo the last edit, move or delete',
  shortcutEsc: 'Close modal / deselect / close magnifier',
  shortcutDelete: 'Delete selected waypoint or note',
  shortcutHelp: 'Show this cheat-sheet',
  shortcutZoomIn: 'Zoom map in (+/= or numpad +); adjusts loupe zoom when magnifier is on',
  shortcutZoomOut: 'Zoom map out (− or numpad −); adjusts loupe zoom when magnifier is on',
  shortcutMagnifier: 'Toggle magnifying glass',
  exportModalTitle: 'Export PNG',
  exportShowNavWP: 'Print navigation waypoints',
  exportShowAirfields: 'Print airfields',
  exportShowWpNames: 'Print route waypoint names',
  exportShowCumTime: 'Print cumulative time',
  exportNoPageWarn: 'No page size selected — exported image ratio may not match a print page.',
  exportLayer: 'Layer',
  exportBtn: 'Export',
  printBtn: '🖨 Print',
  printBtnTitle: 'Open the print dialog at true physical size (A4/A3 1:250,000)',
}, window.S || {});

// Fill data-i18n / data-i18n-title / data-i18n-placeholder / data-i18n-aria
// attributes from S. Called once after S is resolved.
// One line-icon set for the app's chrome (menu sections, the phone's bottom bar, Save / My
// routes): 24-unit box, 2-unit round strokes in currentColor -- the same family as the map
// buttons (ui.js MAP_ICONS). Emoji drew differently on every phone and ignored the theme.
// Always rendered with an explicit width and height: a sizeless inline SVG collapsed to
// nothing in the APK once (see the sim button in index.html).
const NAV_ICONS = {
  sync: '<path d="M4 11a8 8 0 0 1 14-4l2 2M20 4v5h-5M20 13a8 8 0 0 1-14 4l-2-2M4 20v-5h5"/>',
  storage: '<ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v12c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3"/>',
  memory: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M10 3v3M14 3v3M10 18v3M14 18v3M3 10h3M3 14h3M18 10h3M18 14h3"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',
  view: '<path d="M12 4 3 9l9 5 9-5z"/><path d="m3 14 9 5 9-5"/>',
  display: '<path d="M5 7h14M5 17h14"/><circle cx="9" cy="7" r="2.2"/><circle cx="15" cy="17" r="2.2"/>',
  plan: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1M8.5 10h7M8.5 14h7M8.5 18h4"/>',
  charts: '<path d="M6 3h8.5L19 7.5V21H6z"/><path d="M14 3v5h5M9 13h7M9 17h5"/>',
  weather: '<path d="M12 4 3 9l9 5 9-5z"/><path d="m3 14 9 5 4-2.2M18 15v6M15 18h6"/>',
  export: '<path d="M12 15V3.5M7.5 8 12 3.5 16.5 8"/><path d="M5 13v7h14v-7"/>',
  print: '<path d="M7 9V3.5h10V9"/><rect x="4" y="9" width="16" height="8" rx="2"/><path d="M7 14h10v6.5H7z"/>',
  map: '<path d="M3 6.5 9 4l6 2.5L21 4v13.5L15 20l-6-2.5L3 20z"/><path d="M9 4v13.5M15 6.5V20"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  record: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.5" fill="currentColor" stroke="none"/>',
  location: '<path d="M12 21s-6.5-5.9-6.5-11a6.5 6.5 0 0 1 13 0c0 5.1-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
  commfail: '<path d="M7 8.5a6.5 6.5 0 0 0 0 7M17 8.5a6.5 6.5 0 0 1 0 7"/><circle cx="12" cy="12" r="1.8" fill="currentColor"/><path d="M4 20 20 4"/>',
  // The track going straight, then branching off to a new field: the diversion decision.
  // Divert: steps going down to a runway line, with the arrow of the descent (asked).
  divert: '<path d="M3 5h5v5h5v5h3"/><path d="M2 20h20"/><path d="M14 3l6 6"/><path d="M20 5v4h-4"/>',
  save: '<path d="M5 4h11l3 3v13H5z"/><path d="M8 4v5h7V4M8 20v-6h8v6"/>',
  folder: '<path d="M3.5 6.5h6l2 2h9v10.5h-17z"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.6 9.3a2.5 2.5 0 0 1 4.8.9c0 1.7-2.4 2.2-2.4 3.8"/><circle cx="12" cy="17" r=".6" fill="currentColor"/>',
  more: '<circle cx="5.5" cy="12" r="1.4" fill="currentColor"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/><circle cx="18.5" cy="12" r="1.4" fill="currentColor"/>',
  plane: '<path d="M12 2.5c.9 0 1.4.9 1.4 2v4.6l7.1 4.2v2l-7.1-2.1v4.4l2.2 1.6v1.6L12 20l-3.6.8v-1.6l2.2-1.6v-4.4l-7.1 2.1v-2l7.1-4.2V4.5c0-1.1.5-2 1.4-2z"/>',
  addWp: '<path d="M12 21.5s-6.5-5.9-6.5-11a6.5 6.5 0 0 1 13 0c0 5.1-6.5 11-6.5 11z"/><path d="M12 7.3v6.4M8.8 10.5h6.4"/>',
  addNote: '<path d="M5 4.5h14v10l-5 5H5z"/><path d="M14 19.5v-5h5M8.5 8.5h7M8.5 12h4.5"/>',
  freqArrow: '<path d="M20.5 5.5 11 10l3.5 4.5L6.5 18"/><path d="M9.6 14.2 3.5 19.5l8 .3z" fill="currentColor"/>',
  connector: '<path d="M5 19 19 5"/><circle cx="5" cy="19" r="2"/><circle cx="19" cy="5" r="2"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.3-4.3"/>',
  magnifier: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.3-4.3M11 8v6M8 11h6"/>',
  reverse: '<path d="M7 4 3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7"/>',
  undo: '<path d="M9 14.5 4 9.5l5-5"/><path d="M4 9.5h10a5.5 5.5 0 0 1 0 11h-3.5"/>',
  trash: '<path d="M6.2 7.5 7.3 20h9.4l1.1-12.5"/><path d="M4 7.5h16M9.5 7.5V4.5h5v3M10.3 11v5.5M13.7 11v5.5"/>',
  fit: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/><circle cx="12" cy="12" r="2"/>',
  reset: '<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3"/><path d="M4.5 4v4.5H9"/>',
  compass: '<circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2.2 4.8-4.8 2.2 2.2-4.8z"/>',
  moon: '<path d="M19.5 14.5A8 8 0 1 1 9.5 4.5a6.5 6.5 0 0 0 10 10z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
  templates: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
  headset: '<path d="M4 14v-2a8 8 0 0 1 16 0v2"/><rect x="3.5" y="13.5" width="4" height="6.5" rx="1.5"/><rect x="16.5" y="13.5" width="4" height="6.5" rx="1.5"/>',
  antenna: '<path d="M12 11v10M8.6 7.6a4.8 4.8 0 0 1 6.8 0M6 5a8.5 8.5 0 0 1 12 0"/><circle cx="12" cy="10" r="1.3" fill="currentColor"/>',
  altPairs: '<path d="M7 20V5M4 8l3-3 3 3M17 4v15M14 16l3 3 3-3"/>',
  form: '<path d="M4 20 20 4v16z"/><path d="M9 20v-5h5"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.6 2.6 3.8 5.6 3.8 9s-1.2 6.4-3.8 9c-2.6-2.6-3.8-5.6-3.8-9S9.4 5.6 12 3z"/>',
  wind: '<path d="M3 8.5h11a3 3 0 1 0-3-3M3 12.5h15a3 3 0 1 1-3 3M3 16.5h7"/>',
  warn: '<path d="M12 4 2.8 19.5h18.4z"/><path d="M12 10v4.5"/><circle cx="12" cy="17" r=".6" fill="currentColor"/>',
  check: '<path d="M5 12.5 10 17l9-10"/>',
  list: '<path d="M9 6.5h11M9 12h11M9 17.5h11"/><circle cx="4.8" cy="6.5" r=".9" fill="currentColor"/><circle cx="4.8" cy="12" r=".9" fill="currentColor"/><circle cx="4.8" cy="17.5" r=".9" fill="currentColor"/>',
  mosaic: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 12h16M12 4v16"/>',
  download: '<path d="M12 3.5V15M7.5 10.5 12 15l4.5-4.5M5 19.5h14"/>',
  upload: '<path d="M12 15.5V4M7.5 8.5 12 4l4.5 4.5M5 19.5h14"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  key: '<circle cx="15" cy="9" r="4"/><path d="M12.2 11.8 4 20M7 17l2 2M9 15l2 2"/>',
  expand: '<path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7"/>',
  broadcast: '<circle cx="12" cy="12" r="2.3" fill="currentColor" stroke="none"/><path d="M8.3 8.3a5.2 5.2 0 0 0 0 7.4M15.7 8.3a5.2 5.2 0 0 1 0 7.4M5.3 5.3a9.5 9.5 0 0 0 0 13.4M18.7 5.3a9.5 9.5 0 0 1 0 13.4"/>',
  hotspot: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="3.5" fill="currentColor" fill-opacity=".35"/>',
  timer: '<circle cx="12" cy="13.5" r="7.5"/><path d="M12 13.5V9.5M9.5 3h5M12 3v3M18.5 6.5l1.5-1.5"/>',
  pilot: '<circle cx="12" cy="8" r="3.5"/><path d="M5 20c0-3.9 3.1-6.5 7-6.5s7 2.6 7 6.5"/><path d="M8.5 5.5h7"/>',
  chat: '<path d="M4.5 5h15v11H11l-4.5 3.5V16h-2z"/><path d="M8.5 9h7M8.5 12h4.5"/>',
  mail: '<rect x="3.5" y="5.5" width="17" height="13" rx="2"/><path d="m4 7 8 6 8-6"/>',
  show: '<path d="M2.5 12C3.5 10.5 7 6 12 6s8.5 4.5 9.5 6c-1 1.5-4.5 6-9.5 6s-8.5-4.5-9.5-6z"/><circle cx="12" cy="12" r="2.8"/>',
  phone: '<path d="M6.5 3.5h3l1.5 4-2 1.5a11 11 0 0 0 6 6l1.5-2 4 1.5v3a2 2 0 0 1-2 2A15 15 0 0 1 4.5 5.5a2 2 0 0 1 2-2z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  down: '<path d="m6 9.5 6 6 6-6"/>',
  up: '<path d="m6 14.5 6-6 6 6"/>',
  // Straight to a point: a line from here to a target.
  direct: '<circle cx="17.5" cy="6.5" r="2.5"/><path d="M4 20 15.5 8.5M9.5 8h6.5v6.5"/>',
  // Not drawn (hide a kite / drift lines): an eye struck through.
  hide: '<path d="M3 3l18 18"/><path d="M10.6 6.2A9.6 9.6 0 0 1 12 6c5 0 8.5 4.5 9.5 6-.5.8-1.6 2.3-3.2 3.6M6.4 7.9C4.6 9.2 3.2 11 2.5 12c1 1.5 4.5 6 9.5 6 1.6 0 3-.4 4.3-1.1"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
  // A distance: a ruler.
  ruler: '<path d="M3.5 16.5 16.5 3.5l4 4-13 13z"/><path d="m7 13 2 2M10 10l2 2M13 7l2 2"/>',
  // A new point on a leg.
  insert: '<path d="M3 19 9.6 14.4M14.4 9.6 21 5"/><circle cx="12" cy="12" r="3"/>',
  stop: '<rect x="6.5" y="6.5" width="11" height="11" rx="2" fill="currentColor" stroke="none"/>',
  language: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.6 2.6 3.8 5.6 3.8 9s-1.2 6.4-3.8 9c-2.6-2.6-3.8-5.6-3.8-9S9.4 5.6 12 3z"/>',
};
function navIconSvg(name, size) {
  const px = size || 20;
  return '<svg class="nav-icon" viewBox="0 0 24 24" width="' + px + '" height="' + px + '" aria-hidden="true"'
    + ' focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"'
    + ' stroke-linejoin="round">' + (NAV_ICONS[name] || '') + '</svg>';
}
// The footer's state icons were glyphs swapped by textContent (record / stop, the pin):
// the same calls now draw from the set. Accepts the old glyph or an icon name.
const NAV_GLYPH = { '⏺': 'record', '⏹': 'stop', '📍': 'location', '📵': 'commfail', '✈️': 'plane', '✈': 'plane' };
function setNavIcon(el, glyphOrName, size) {
  if (!el) return;
  const name = NAV_GLYPH[glyphOrName] || glyphOrName;
  if (!NAV_ICONS[name]) { el.textContent = glyphOrName; return; }
  if (el.dataset.icon === name) return;
  el.innerHTML = navIconSvg(name, size || 16);
  el.dataset.icon = name;
}
if (typeof window !== 'undefined') {
  window.navIconSvg = navIconSvg; window.NAV_ICONS = NAV_ICONS; window.setNavIcon = setNavIcon;
}

// A label shown without the glyph its string carries (the strings keep it: other surfaces read
// them). The same leading-glyph set the menus strip (LEADING_GLYPHS, ui.js); inline here because
// applyI18n runs before ui.js has defined it.
function navPlainLabel(s) {
  return String(s == null ? '' : s).replace(/^[\s+\uFF0B\u2190-\u2BFF\u2600-\u27BF\uFE0F\u200D\p{Extended_Pictographic}]+/u, '');
}
window.navPlainLabel = navPlainLabel;

// A window's button (or link) with an icon from the set in front of its words, in place of the
// emoji its string may carry.
function navIconText(el, icon, text) {
  const ic = document.createElement('span');
  ic.className = 'mi-icon';
  ic.setAttribute('aria-hidden', 'true');
  ic.innerHTML = navIconSvg(icon, 16);
  el.replaceChildren(ic, document.createTextNode(navPlainLabel(text)));
  return el;
}
window.navIconText = navIconText;

function applyI18n() {
  document.querySelectorAll('[data-i18n]').forEach(el => {
    el.textContent = S[el.dataset.i18n] || '';
  });
  document.querySelectorAll('[data-i18n-title]').forEach(el => {
    el.title = S[el.dataset.i18nTitle] || '';
  });
  document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
    el.placeholder = navPlainLabel(S[el.dataset.i18nPlaceholder]);
  });
  document.querySelectorAll('[data-i18n-aria]').forEach(el => {
    el.setAttribute('aria-label', navPlainLabel(S[el.dataset.i18nAria]));   // a screen reader says the word, not the glyph
  });
}
applyI18n();

// --- model -----------------------------------------------------------
const state = {
  waypoints: [],            // [{ lat, lng, name }]
  legs: [],                 // per-leg attributes (see newLeg)
  notes: [],                // free-text annotations and connector lines
  commChangeSuppressions: [], // canonical comm-change callouts the user deleted
  vorCourses: [],             // courses out of a VOR, [{ vor: 'NAT', crs: 42 }] (magnetic, 1..360)
  mode: null,               // 'add' | 'note' | 'line' | 'freq' | null (= inspect)
  selected: null,           // { type:'wp'|'leg'|'note', index }
  wind: { dir: tune('windDir'), speed: tune('windSpeed') }, // route-wide wind: dir °true FROM, kt; 0 = calm; default is tunable
};
var showReturn = false;     // outbound (return) markers — off by default
// Which direction's leg kites to draw: 'both' | 'out' | 'back'. An out-and-back route
// draws a kite for each direction, and near the turnaround they land on top of each
// other -- readable on screen where you can zoom, unusable on a printed map. This filters
// the KITES only; the route line itself is never hidden, so the printed track stays whole.
var legDirFilter = 'both';
var showMidLeg = false;
var showCumTime = true;     // cumulative-time kites — on by default
// Route layout is locked against dragging: waypoints, kites, notes and comm callouts all stay
// where they are. Restored per device from navaid.editLocked (ui.js), and separate from the
// automatic lock that applies whenever a fix is driving the map (dragLockedNow in interact.js).
var editLocked = false;
var highlightDiff = false;  // purple halo on legs that change altitude
var limitLegKites = true;   // keep dragged leg markers between their two waypoints
var showNavWP = true;       // Israeli VFR reporting-point overlay (default on)
var showReporting = false;  // mandatory reporting badges (opt-in, default off)
var navWP = null;           // null = not loaded yet (or last fetch failed —
                            // retry on next toggle / search call); [] or
                            // populated = last fetch resolved successfully.
var showAirfields = true;   // Israeli airfields overlay (default on)
var showVorStations = true; // VOR/DME station overlay (default on)
var showLsaBubbles = true;  // LSA airspace bubbles overlay (Low Alt layer; default on)
var showAirspace = false;   // prohibited / restricted / TMA from the AIP (Extra layers)
var showAirways = false;    // ATS routes from the AIP ENR 3.1 (Airspace group)
var showAirmet = false;     // IMS Tel Aviv FIR AIRMET hazard areas (Extra layers)
// Auto-route on the MAP: adding a reporting point extends the route along the published
// corridor between it and the previous point, instead of a straight line. CVFR only for
// now (the maintainer's scope); filing-time expansion stays independent of this.
// Ships OFF: it changes what the pilot's own route CONTAINS, not how it is drawn, so it
// is opt-in from View/Set rather than something a route inherits by surprise.
var autoRouteCorridors = false;
var vors = null;            // null = not loaded yet; [] or populated once fetched
var vorRef = null;          // ident of the selected reference VOR (radial/DME source) -- VOR1
var inspectorVorRef = undefined; // undefined = follow vorRef; string/'' = inspector-only ref
// A second reference VOR, like a cockpit's VOR2 receiver: an independent station the pilot
// tunes for a fresh radial/DME alongside VOR1. Explicit-only -- unlike VOR1 it does NOT fall
// back to the nearest usable station, so it reads only the one tuned, blank when out of range.
var vorRef2 = null;         // ident of the SECOND reference VOR (VOR2)
var forceSnap = false;      // when on, every click snaps to the
                            // absolute nearest airfield / nav-WP regardless
                            // of click distance (otherwise: 18 px radius).
var airfields = null;       // same null/[]/populated convention as navWP —
                            // see loadAirfields() in draw.js. Entries:
                            // { name, he, lat, lng, en?, elev_ft?, atis?, clearance?, plates:[], runways:[]|null }.
                            // `en`, `elev_ft`, `atis`, `clearance`,
                            // `plates`, and `runways` are
                            // optional after chart rebuilds: ARPs
                            // surfaced from the IAA chart with no published
                            // BYOP enrichment ship as bare {name,he,lat,lng}.
var showCommChange = true;   // Comm-change ring overlay + callouts (default on).
var commChangeMap = null;   // null = not loaded yet (or last fetch failed —
                            // retry on next toggle); {} or populated = last
                            // fetch resolved. Keyed by nav-WP `name` for
                            // O(1) lookup, value is the raw point entry
                            // `{commChange, callSigns, from, to, note, ...}`.
var commChangeCallSigns = {}; // Frequency catalog keyed by call-sign id
                              // (the route graph's `callSigns` dictionary).
var legAltitudeMap = null; // null = not loaded yet (or last fetch failed —
                                // retry on next call); {} or populated =
                                // the route graph's segments keyed as
                                // `FROM-TO` for automatic fresh-leg altitudes.
var legAltitudePointIds = null; // Set of endpoint ids from the same file.
var legAltitudeDataset = null;  // Raw validated dataset for Charts copy/view.
var legAltitudeOriginMap = null; // Loaded JSON baseline keyed as FROM-TO.
var legAltitudeDirectionPool = null; // Directed altitude entries, one per allowed direction.
var legAltitudeMapPrefix = null; // Which layer prefix ('cvfr'/'lsa'/'heli') the loaded table came from.
// The route's altitude table is PINNED to the layer prefix that first filled
// its auto legs: switching the displayed chart (or opening the alt-pairs
// modal, or a boot race) must never silently re-derive a route built against
// another layer's table. The pin resets when the route empties, when a route
// template replaces it, or when a saved route is loaded — those repin to the
// then-active layer on the next apply. Not persisted: after a reload the
// route repins to the restored layer, matching pre-existing boot behavior.
// Explicit nav-data source ('cvfr' | 'lsa' | 'heli'), or null to follow the base layer.
// Drives waypoints, comm-change AND leg altitudes together -- they are one chart's data,
// so mixing (heli waypoints with CVFR altitudes) would be wrong.
var navDataPrefix = null;
var routeAltPrefix = null;
// Id of the saved-library entry the current route was loaded from (or saved
// as). Set by routeLibraryApply / routeLibrarySaveCurrent; cleared whenever the
// route is replaced from a non-library source (file/template/share/clear). The
// Edit-header Save button overwrites this entry when set, else opens the Saved
// routes menu. Session-only (not persisted across reload).
var currentRouteLibraryId = null;
var showDrift = true;       // 10-degree drift reference lines
var showWind = false;       // wind effect: inputs + arrows + readout — opt-in
var sigmets = null;         // null = not loaded; [] or populated once fetched
var showNotam = false;      // NOTAM overlay — opt-in
var notams = null;          // null = not loaded; [] or populated once fetched
var notamMeta = null;       // { generatedAt } of the loaded NOTAM file
var notamBorders = null;    // null = not loaded; { LEBANON:[[ [lat,lng]... ]], ... } border arcs
var showWpNames = true;     // draw waypoint names (off = empty circle)
// Turn each waypoint's name to its leg's kite (draw.js wpNameAngle): the name lies along the kite's
// base, read the way the kite's own figures read, so a chart turned to fly a leg reads the names
// beside its kites. On by default; the Display checkbox and the gist (defaultAutoWpNameAngle).
var autoWpNameAngle = true;
var showHotspots = true;    // show hotspot styling without changing per-waypoint choices
var yellowAlpha = 0.5;    // opacity of waypoint label backgrounds (Label-opacity slider, default 50%)
// Kite + note fill opacity is not a Display slider — it's the gist-overridable
// tune key `kiteNoteAlpha` (see tuningDefaults), read via tune() in draw.js.
var vorTextScale = 1;      // the radial/DME arrows' label size (Display slider)
var wpSize = 1;             // waypoint name / number text size scale
var legArrowSize = 1;       // leg arrow (rectangle+triangle) size scale
var mapTextScale = 1;       // chart label text scale (weather, airspace, airfields, VORs), Display -> Map text size
var mapTextZoomOn = true;   // the chart labels also grow as the map zooms in (Display -> Text grows with zoom)
var minuteMarkerSize = 1;   // minute marks (ticks and numbers) size scale, Display -> Minute markers
var legLineWidth = 0.5;     // leg route line width scale (0.5 ≈ 1.75 px of the 3.5 px route width)
var driftLineWidth = 1;     // drift reference line width scale (1 = default 1.5 px)
var wpLineWidth = 1;        // route waypoint outline width scale (1 = waypointStrokeWidthPx)
var rpLineWidth = 1;        // identification point outline width scale (1 = noteStrokeWidthPx)

function legZoomScale() {   // zoom + legArrowSize → pixel multiplier for offsets/sizes
  // Capped as well as floored. The raw curve doubles every zoom level (8x at the
  // z15 maximum), so zooming in to READ the chart was the moment a single kite grew
  // to cover a third of the screen and bury the very detail being inspected. The
  // Display "Leg arrow size" slider still multiplies on top, so anyone who wants
  // bigger labels can still have them.
  const raw = Math.max(0.35, Math.pow(2, map.getZoom() - 12));
  return Math.min(_legLabelMaxScale(), raw) * legArrowSize;
}
// Pixels per unit of a kite's stored offset. One the pilot placed (`_g`) is kept in map distance,
// in pixels at zoom 12: the same place on the chart at every zoom, and on another device whatever
// its zoom or arrow size (Route sync). One placed before that keeps its old unit until it is moved.
function groundZoomScale() { return Math.pow(2, map.getZoom() - 12); }
function legLabelUnitPx(o) { return o && o._g ? groundZoomScale() : legZoomScale(); }
const _legLabelMaxScale = () => {
  const v = (typeof tune === 'function') ? Number(tune('legLabelMaxScale')) : NaN;
  return Number.isFinite(v) && v > 0 ? v : 2;
};
// Readout for a Leaflet zoom level: the raw level plus a linear scale
// multiplier. Zoom is logarithmic — each whole level doubles on-screen
// scale — so the multiplier is anchored at z12 (= 1×, the chart-tile
// baseline the app already uses for kite/label scaling): mult = 2^(z-12).
// e.g. z12.75 → "z12.75 · 1.68×".
function zoomReadoutText(z) {
  const zPart = z % 1 === 0 ? String(z) : z.toFixed(2);
  const mPart = Math.pow(2, z - 12).toFixed(2).replace(/\.?0+$/, '');
  return 'z' + zPart + ' · ' + mPart + '×';
}
var magnifierOn = false;    // magnifying-glass toggle
var magnifierZoom = 2;      // default zoom factor
var magnifierSize = 400;    // magnifier diameter (px)

// --- Simulator live aircraft -----------------------------------------
// Polls a local SimConnect HTTP bridge (e.g. Little NavMap / MSFS).
// Response JSON: { latitude, longitude, altitude, heading, ias }
var simOn = false;                        // polling active
var simUrl = 'http://localhost:2020';     // bridge base URL
var simAircraft = null;                   // last received {lat,lng,alt,hdg,ias} or null
let pageSize = null;        // null | 'A3' | 'A4'
// `var` (not `let`) so window.pageOrient writes from ui.js's boot restore
// land on the same binding the toggle reads. Default 'portrait' since most
// CVFR routes are tall (north–south Israel airspace).
var pageOrient = 'portrait';
let pageOffset = { x: 0, y: 0 };   // page-frame drag offset from viewport centre
var aircraft = null;               // null | {gph, taxiGal, type?, profile?, climbFpm?, climbKt?, descentFpm?, usableGal?, reserveMin?}
// Typical figures per type (Settings -> Aircraft type), from the manuals and common use: a
// starting point the pilot overrides for their own aircraft, field by field, and can restore.
// The codes are the ICAO types of the filing form, so choosing one also files as that type.
// C172: 1.1 gal taxi and take-off is the C172N/P manual figure. Descent: 500 fpm, the usual
// planning figure for a light single (the nav log's own default was the exercise's 1000).
const AIRCRAFT_TYPES = {
  C152: { gph: 6, taxiGal: 0.8, climbFpm: 600, climbKt: 70, usableGal: 24.5, descentFpm: 500 },
  C172: { gph: 8, taxiGal: 1.1, climbFpm: 700, climbKt: 75, usableGal: 53, descentFpm: 500 },
  PA28: { gph: 8.5, taxiGal: 1.2, climbFpm: 650, climbKt: 79, usableGal: 48, descentFpm: 500 },
  DA40: { gph: 8.5, taxiGal: 1.0, climbFpm: 900, climbKt: 75, usableGal: 40, descentFpm: 500 },
  SR22: { gph: 16, taxiGal: 2.0, climbFpm: 1000, climbKt: 110, usableGal: 81, descentFpm: 500 },
  AT3: { gph: 4.5, taxiGal: 0.3, climbFpm: 800, climbKt: 65, usableGal: 20, descentFpm: 500 },
  C42: { gph: 4, taxiGal: 0.3, climbFpm: 800, climbKt: 60, usableGal: 17, descentFpm: 500 },
  EV97: { gph: 4, taxiGal: 0.3, climbFpm: 800, climbKt: 60, usableGal: 16, descentFpm: 500 },
  ULAC: { gph: 3.5, taxiGal: 0.3, climbFpm: 600, climbKt: 55, usableGal: 13, descentFpm: 500 },
};
const AIRCRAFT_FIELDS = ['gph', 'taxiGal', 'climbFpm', 'climbKt', 'descentFpm', 'usableGal'];
window.AIRCRAFT_TYPES = AIRCRAFT_TYPES;
window.AIRCRAFT_FIELDS = AIRCRAFT_FIELDS;
// The figure of the chosen type for a field (null with no type, or a type it does not know).
function aircraftTypeDefault(field) {
  const t = aircraft && aircraft.type && AIRCRAFT_TYPES[aircraft.type];
  return t && Number.isFinite(t[field]) ? t[field] : null;
}
// A field the pilot has changed from the figure of its type.
function aircraftFieldOverridden(field) {
  const d = aircraftTypeDefault(field);
  return d !== null && aircraft && Number(aircraft[field]) !== d;
}
// Choose a type: every figure from the table (so a type change is a fresh start), the climb
// rate also into the V/S of the flight plan. '' leaves the figures as they are, untyped.
function setAircraftType(code) {
  const t = AIRCRAFT_TYPES[code];
  const base = aircraft || { gph: tune('defaultGph'), taxiGal: tune('defaultTaxiGal') };
  aircraft = t ? Object.assign({}, base, t, { type: code }) : Object.assign({}, base, { type: '' });
  delete aircraft.profile;           // a listed type is not one of the pilot's own aircraft
  saveAircraft();
  if (t) {
    window.profileVS = t.climbFpm;
    try { localStorage.setItem('navaid.profileVS', String(t.climbFpm)); } catch (e) { /* storage off */ }
  }
}
// Back to the figures of the type, all of them or one field.
function restoreAircraftDefaults(field) {
  if (!aircraft || !AIRCRAFT_TYPES[aircraft.type]) return;
  const t = AIRCRAFT_TYPES[aircraft.type];
  for (const f of (field ? [field] : AIRCRAFT_FIELDS)) aircraft[f] = t[f];
  saveAircraft();
  if (!field || field === 'climbFpm') {
    window.profileVS = t.climbFpm;
    try { localStorage.setItem('navaid.profileVS', String(t.climbFpm)); } catch (e) { /* storage off */ }
  }
}
window.setAircraftType = setAircraftType;
window.restoreAircraftDefaults = restoreAircraftDefaults;

// The pilot's own aircraft (Flight plan -> Aircraft -> New aircraft...): its call sign (`name`:
// the code the flight plan form files after 4X-, e.g. CRW), the type selected for it (ICAO, the
// form's field 9), and its own figures. `aircraft` is the one in use; `aircraft.profile` says which of
// these it is, and saving it (saveAircraft) writes its figures back here, so a changed figure is
// a change to that aircraft.
const AIRCRAFT_PROFILES_KEY = 'navaid.aircraftProfiles';
var aircraftProfiles = [];
function loadAircraftProfiles() {
  try {
    const raw = JSON.parse(localStorage.getItem(AIRCRAFT_PROFILES_KEY) || '[]');
    aircraftProfiles = Array.isArray(raw) ? raw.filter(p => p && typeof p.id === 'string'
      && typeof p.name === 'string' && p.name.trim() && Number(p.gph) > 0) : [];
  } catch (e) { aircraftProfiles = []; }
  // Saved before the descent rate was one of an aircraft's figures: its type's, as for the
  // aircraft in use (loadAircraft) -- or picking it brought back "changed" and the flat default.
  let filled = false;
  for (const p of aircraftProfiles) {
    const t = AIRCRAFT_TYPES[p.type];
    if (t && !(Number(p.descentFpm) > 0) && Number(t.descentFpm) > 0) { p.descentFpm = t.descentFpm; filled = true; }
  }
  if (filled) saveAircraftProfiles();
}
function saveAircraftProfiles() {
  try { localStorage.setItem(AIRCRAFT_PROFILES_KEY, JSON.stringify(aircraftProfiles)); } catch (e) { /* storage off */ }
}
function aircraftFigures(src) {
  const out = {};
  for (const f of AIRCRAFT_FIELDS) if (src && Number(src[f]) > 0 || (f === 'taxiGal' && src && Number(src[f]) === 0)) out[f] = Number(src[f]);
  return out;
}
function activeAircraftProfile() {
  return aircraft && aircraft.profile ? (aircraftProfiles.find(p => p.id === aircraft.profile) || null) : null;
}
function aircraftIcao(code) { return String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4); }
// A call sign as the flight plan form takes it: the letters after 4X-, upper case, at most four.
function aircraftCallSign(raw) {
  return callSignLatin(raw).replace(/^4X/, '').slice(0, 4);
}
// The Hebrew keyboard's letters by the Latin key they sit on (the standard Israeli layout), so a
// call sign typed with the Hebrew keyboard still on comes out as the letters the pilot pressed,
// not as an empty box or a Hebrew registration.
const HE_KEY_LATIN = {
  'ק': 'E', 'ר': 'R', 'א': 'T', 'ט': 'Y', 'ו': 'U', 'ן': 'I', 'ם': 'O', 'פ': 'P',
  'ש': 'A', 'ד': 'S', 'ג': 'D', 'כ': 'F', 'ע': 'G', 'י': 'H', 'ח': 'J', 'ל': 'K', 'ך': 'L',
  'ז': 'Z', 'ס': 'X', 'ב': 'C', 'ה': 'V', 'נ': 'B', 'מ': 'N', 'צ': 'M',
  '/': 'Q', "'": 'W',                  // the Q and W keys type punctuation on that layout
};
function callSignLatin(raw) {
  return String(raw || '').replace(/[\u05D0-\u05EA/']/g, c => HE_KEY_LATIN[c] || '')
    .toUpperCase().replace(/[^A-Z0-9]/g, '');
}
// A call sign box takes only upper-case English letters and digits, as they are typed: lower case
// is raised, a Hebrew letter becomes the Latin key it is on, anything else is dropped. The caret
// stays where the pilot is typing.
function latinCallSignInput(el) {
  if (!el || el.dataset.latinCallSign) return el;
  el.dataset.latinCallSign = '1';
  el.lang = 'en';
  el.setAttribute('autocapitalize', 'characters');
  el.setAttribute('autocorrect', 'off');
  el.spellcheck = false;
  el.addEventListener('input', () => {
    const v = el.value;
    const clean = callSignLatin(v);
    if (clean === v) return;
    const caret = callSignLatin(v.slice(0, el.selectionStart == null ? v.length : el.selectionStart)).length;
    el.value = clean;
    try { el.setSelectionRange(caret, caret); } catch (e) { /* not focused */ }
  });
  return el;
}
window.callSignLatin = callSignLatin;
window.latinCallSignInput = latinCallSignInput;
// Made from the aircraft in use (its figures and its type), under its call sign. A call sign
// already listed selects that aircraft instead of making a second one.
function createAircraftProfile(name, type) {
  const cs = aircraftCallSign(name);
  if (!cs) return null;
  const same = aircraftProfiles.find(x => x.name === cs);
  if (same) { selectAircraftProfile(same.id); return same; }
  const id = 'ac' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const p = Object.assign({ id, name: cs, type: aircraftIcao(type) },
    aircraftFigures(aircraft || AIRCRAFT_TYPES.C172));
  aircraftProfiles.push(p);
  saveAircraftProfiles();
  selectAircraftProfile(id);
  return p;
}
function selectAircraftProfile(id) {
  const p = aircraftProfiles.find(x => x.id === id);
  if (!p) return false;
  aircraft = Object.assign({}, aircraftFigures(p), { type: p.type, profile: p.id });
  saveAircraft();
  if (Number(p.climbFpm) > 0) {
    window.profileVS = Number(p.climbFpm);
    try { localStorage.setItem('navaid.profileVS', String(p.climbFpm)); } catch (e) { /* storage off */ }
  }
  return true;
}
function renameAircraftProfile(id, name) {
  const p = aircraftProfiles.find(x => x.id === id);
  const n = aircraftCallSign(name);
  if (!p || !n || aircraftProfiles.some(x => x !== p && x.name === n)) return false;
  p.name = n;
  saveAircraftProfiles();
  return true;
}
// The type selected for one of the pilot's own aircraft: a listed type brings its figures (a fresh
// start, as choosing a type always is; each can still be changed), any other ICAO code just files.
function setAircraftProfileType(code) {
  const p = activeAircraftProfile();
  const icao = aircraftIcao(code);
  if (!p || icao.length < 2) return false;
  const t = AIRCRAFT_TYPES[icao];
  aircraft = Object.assign({}, aircraft, t || {}, { type: icao, profile: p.id });
  saveAircraft();
  if (t) {
    window.profileVS = t.climbFpm;
    try { localStorage.setItem('navaid.profileVS', String(t.climbFpm)); } catch (e) { /* storage off */ }
  }
  return true;
}
// Gone from the list; in use, the aircraft falls back to its type (a C172 if that is not listed).
function deleteAircraftProfile(id) {
  const i = aircraftProfiles.findIndex(x => x.id === id);
  if (i < 0) return false;
  const p = aircraftProfiles.splice(i, 1)[0];
  saveAircraftProfiles();
  if (aircraft && aircraft.profile === id) setAircraftType(AIRCRAFT_TYPES[p.type] ? p.type : 'C172');
  return true;
}
window.loadAircraftProfiles = loadAircraftProfiles;
window.activeAircraftProfile = activeAircraftProfile;
window.createAircraftProfile = createAircraftProfile;
window.selectAircraftProfile = selectAircraftProfile;
window.renameAircraftProfile = renameAircraftProfile;
window.deleteAircraftProfile = deleteAircraftProfile;
window.aircraftIcao = aircraftIcao;
window.aircraftCallSign = aircraftCallSign;
window.setAircraftProfileType = setAircraftProfileType;
window.aircraftFieldOverridden = aircraftFieldOverridden;
window.aircraftTypeDefault = aircraftTypeDefault;
// Flight-plan card placed on the PNG export. null = off; otherwise
// { x, y } top-left in container pixels. planCardRect holds the last rendered
// bounds for hit-testing the drag.
var planCard = null;
var planCardRect = null;

function loadAircraft() {
  try {
    const raw = localStorage.getItem('navaid.aircraft');
    // `raw` can be the literal "null" from a build that persisted a cleared input; that is
    // truthy, so it used to load as `aircraft = null` forever. Accept only a usable profile.
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === 'object' && Number(parsed.gph) > 0) aircraft = parsed;
  } catch (e) { /* storage unavailable */ }
  // A C172 unless the pilot chose otherwise. A profile from before types keeps its own gal/hour
  // and taxi, now read as changes to the C172's (marked, and Restore brings the C172's back).
  if (aircraft && !('type' in aircraft)) {
    aircraft = Object.assign({}, AIRCRAFT_TYPES.C172, { type: 'C172' }, { gph: aircraft.gph, taxiGal: aircraft.taxiGal });
    saveAircraft();
  } else if (!aircraft) {
    aircraft = Object.assign({}, AIRCRAFT_TYPES.C172, { type: 'C172' });
  }
  // Stored before the descent rate was one of its figures: take the type's, not nothing (which
  // read as "changed from the type" and left the nav log descending at the old flat rate).
  const t = aircraft && AIRCRAFT_TYPES[aircraft.type];
  if (t && !(Number(aircraft.descentFpm) > 0) && Number(t.descentFpm) > 0) {
    aircraft.descentFpm = t.descentFpm;
    saveAircraft();
  }
}

function saveAircraft() {
  try { localStorage.setItem('navaid.aircraft', JSON.stringify(aircraft)); } catch (e) {}
  // One of the pilot's own aircraft: what changed is that aircraft's now.
  const p = typeof activeAircraftProfile === 'function' ? activeAircraftProfile() : null;
  if (p && aircraft) {
    Object.assign(p, aircraftFigures(aircraft), { type: aircraftIcao(aircraft.type) });
    saveAircraftProfiles();
  }
}

// Route totals are visible before the Flight plan modal is ever opened, so the
// persisted performance profile must be available to the first draw.
loadAircraftProfiles();
loadAircraft();

const DEFAULT_LABEL_FILL_COLOR = '#fff6aa';

// Tinted fill from any "#rrggbb" hex. Alpha defaults to yellowAlpha (the
// waypoint label-opacity slider); kite fills and note backgrounds pass
// tune('kiteNoteAlpha') so their opacity is gist-tunable, not a Display slider.
function tintFill(hex, alpha) {
  const a = (typeof alpha === 'number') ? alpha : yellowAlpha;
  let h = (hex || DEFAULT_LABEL_FILL_COLOR).replace('#', '');
  if (!/^[0-9a-f]{6}$/i.test(h)) h = DEFAULT_LABEL_FILL_COLOR.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${a})`;
}

// Default text-background colour. yellowAlpha directly controls opacity.
const yellowFill = (_) => tintFill(tune('labelFillColor'));

const NOTE_DEFAULT_COLOR = DEFAULT_LABEL_FILL_COLOR;   // matches the existing yellow fill

// Default leg-marker offsets. Single source of truth used by newLeg(),
// the inspector "Reset marker position" button (interact.js), the toolbar
// "Reset all marker positions" button (ui.js), and the share-URL decoder
// (io.js).
//
// `_default: 1` is a sentinel meaning "I'm an unmodified default — compute
// my perpendicular offset at render time from the current leg's screen
// length so I stay outside the 10° drift cone." `drawLegs` (draw.js) and
// `legLabelCenter` (interact.js) handle the sentinel; the drag handlers
// materialise the current rendered `p` into the stored offset on
// drag-start so the user-dragged path keeps the existing
// size-independent `{ a, p, _m: 1 }` shape unchanged.
//
// `_m: 1` continues to mark the label as migrated, so the legacy-pixel
// path in `_normalizeLegLabel` (io.js) leaves sentinels untouched on
// reload. See `_normalizeLegLabel` for the legacy raw-pixel migration.
function _defaultLegLabels() {
  return {
    inLabel:  { a: 0, _default: 1, _m: 1 },
    outLabel: { a: 0, _default: 1, _m: 1 },
    cumLabel: { a: 0, _default: 1, _m: 1 },
    cumLabelRet: { a: 0, _default: 1, _m: 1 },
  };
}
// Seed speed for a leg with nothing to inherit from. Gistable, rather than a literal
// 90 buried in newLeg().
// Height the vertical profile DRAWS a leg with no altitude at. Never used for timing
// (see routeProfile: such a leg is flown level), so changing it moves the strip's
// baseline only. Gistable rather than a literal 2000 scattered through the code.
const _unknownProfileAltFt = () => {
  const v = (typeof tune === 'function') ? Number(tune('unknownProfileAltFt')) : NaN;
  return Number.isFinite(v) && v > 0 ? v : 2000;
};

// Google Earth tour pacing. The exported KML carries fixed <gx:duration> values —
// Earth has no playback-speed control — so the whole pace is decided here at export
// time. The base pace is "seconds of tour per minute of flight" (4 => ~15x real
// time) with per-leg clamps; the user's speed multiplier then scales every duration
// uniformly, so a leg's share of the tour stays proportional at any speed.
const _tuneNum = (key, fallback) => {
  const v = (typeof tune === 'function') ? Number(tune(key)) : NaN;
  return Number.isFinite(v) && v > 0 ? v : fallback;
};
const _kmlTourSecPerFlightMin = () => _tuneNum('kmlTourSecPerFlightMin', 4);
const _kmlTourLegMinSec = () => _tuneNum('kmlTourLegMinSec', 4);
const _kmlTourLegMaxSec = () => _tuneNum('kmlTourLegMaxSec', 45);
const _kmlTourMinSegSec = () => _tuneNum('kmlTourMinSegSec', 0.2);
// A leg with no altitude used to export as absolute 0 m — sea level, i.e. the
// camera underground over any terrain. It is flown at this height instead:
// above the departure field's elevation when the leg starts from one, else
// above the terrain directly below (Earth resolves that from relativeToGround).
const _kmlUnsetLegAglFt = () => _tuneNum('kmlUnsetLegAglFt', 800);

// Playback speed multiplier picked in the Google Earth dialog. Higher = faster
// flight, i.e. shorter durations, hence the reciprocal at the call site.
const GE_TOUR_SPEED_KEY = 'navaid.geTourSpeed';
const GE_TOUR_SPEEDS = [0.5, 1, 2, 4];
function geTourSpeed() {
  let v = NaN;
  try { v = Number(localStorage.getItem(GE_TOUR_SPEED_KEY)); } catch (e) { /* storage off */ }
  return GE_TOUR_SPEEDS.indexOf(v) !== -1 ? v : 1;
}
function setGeTourSpeed(multiplier) {
  const v = GE_TOUR_SPEEDS.indexOf(Number(multiplier)) !== -1 ? Number(multiplier) : 1;
  try {
    if (v === 1) localStorage.removeItem(GE_TOUR_SPEED_KEY);
    else localStorage.setItem(GE_TOUR_SPEED_KEY, String(v));
  } catch (e) { /* storage off */ }
  return v;
}

// What altitude does a leg FLY at, for an exporter that must write a number?
// Every export used to answer differently for a leg with nothing entered: the GPX
// wrote 0 m (sea level, so a GPS unit showed every point at zero), PLN and FDR
// invented 2 000 ft, and the KML inherited from the route. One answer now:
//
//   1. the leg's own altitude
//   2. the next leg ahead that has one, else the last one behind it — the
//      departure leg out of a field is usually the blank one, and climbing to the
//      cruise height is what the aircraft does
//   3. kmlUnsetLegAglFt above the departure field's elevation, when it sits on one
//   4. unknownProfileAltFt, so the number is at least plausible airspace
//
// Returns { ft, source } so a caller that CAN express height-above-ground (the KML
// tour) knows step 3/4 was a guess rather than a flown altitude.
function routeExportAltitudeFt(legIdx, opts) {
  const legs = (opts && opts.legs) || (typeof state === 'object' && state.legs) || [];
  const leg = legs[legIdx];
  if (leg && Number.isFinite(leg.inboundAltitude)) return { ft: leg.inboundAltitude, source: 'leg' };
  for (let j = legIdx + 1; j < legs.length; j++) {
    const a = legs[j] && legs[j].inboundAltitude;
    if (Number.isFinite(a)) return { ft: a, source: 'ahead' };
  }
  for (let j = legIdx - 1; j >= 0; j--) {
    const a = legs[j] && legs[j].inboundAltitude;
    if (Number.isFinite(a)) return { ft: a, source: 'behind' };
  }
  const fieldFt = (opts && Number.isFinite(opts.departureFieldFt)) ? opts.departureFieldFt : null;
  const aglFt = _kmlUnsetLegAglFt();
  if (fieldFt !== null) return { ft: fieldFt + aglFt, source: 'field+agl' };
  return { ft: _unknownProfileAltFt(), source: 'assumed' };
}

const _defaultLegSpeedKt = () => {
  const v = (typeof tune === 'function') ? Number(tune('defaultLegSpeedKt')) : NaN;
  return Number.isFinite(v) && v > 0 ? v : 90;
};
// A leg's speed tracks the default until someone types one. Raising "Default speed"
// should carry the whole untouched route with it -- a pilot who sets 110 kt for their
// aircraft means the legs they already drew, not only the next one. Any typed speed
// (nav-log cell, inspector, assistant) pins the leg and it keeps its own number.
// Mirrors _legAltitudeAuto, and rides along in snapshots because those spread ...leg.
//
// Tracked PER DIRECTION, because the forward and return speeds are two independent
// numbers with two independent editors. One shared flag meant typing a return speed
// pinned the forward speed as well -- and since propagateAlt walks BACKWARD for
// outboundSpeed across every leg still holding the old value, a single return-speed
// keystroke pinned the whole route and left the Default speed control doing nothing.
const LEG_SPEED_AUTO_KEY = { flightSpeed: '_legSpeedAuto', outboundSpeed: '_legSpeedAutoRet' };
function markLegSpeedManual(leg, key) {
  if (!leg) return;
  // No key = the whole leg (used where a speed is authored wholesale, e.g. a template).
  const flags = key ? [LEG_SPEED_AUTO_KEY[key]] : Object.values(LEG_SPEED_AUTO_KEY);
  for (const f of flags) if (f) delete leg[f];
}
function applyDefaultSpeedToAutoLegs(kt) {
  const n = Number(kt);
  if (!Number.isFinite(n) || n <= 0) return false;
  let changed = false;
  for (const leg of state.legs) {
    if (!leg) continue;
    if (leg._legSpeedAuto && leg.flightSpeed !== n) { leg.flightSpeed = n; changed = true; }
    if (leg._legSpeedAutoRet && leg.outboundSpeed !== n) { leg.outboundSpeed = n; changed = true; }
  }
  return changed;
}
const newLeg = () => {
  const d = _defaultLegLabels();
  const seed = _defaultLegSpeedKt();
  return {
    inboundAltitude: NaN,
    outboundAltitude: NaN,
    flightSpeed: seed,
    outboundSpeed: seed,
    _legSpeedAuto: 1,              // forward speed still tracking defaultLegSpeedKt
    _legSpeedAutoRet: 1,           // return speed likewise; the two are edited separately
    _legAltitudeAuto: 1,           // fresh leg; safe to fill from dataset
    inLabel: d.inLabel,                  // marker offset: along leg, perpendicular
    outLabel: d.outLabel,
    cumLabel: d.cumLabel,                // inbound cumulative-time kite offset (B-endpoint relative)
    cumLabelRet: d.cumLabelRet,          // return cumulative-time kite offset (A-endpoint relative)
  };
};


// --- helpers ---------------------------------------------------------
// Round lat/lng to 5 decimals (~1.1 m at 32°N). 3 dp was too coarse — coarser
// than AIP source data (published to ~18 m) and visibly shifted close-spaced
// reporting points. 5 dp keeps full source precision while still trimming
// IEEE-754 noise from drags and JSON imports.
function r5(v) { return Math.round(v * 100000) / 100000; }
const SAME_REFERENCE_POINT_DEG = 0.0002; // ~22 m at Israel lat, matches snap / overlay suppression.
function sameMapPoint(a, b, eps = SAME_REFERENCE_POINT_DEG) {
  return !!(a && b &&
    Number.isFinite(a.lat) && Number.isFinite(a.lng) &&
    Number.isFinite(b.lat) && Number.isFinite(b.lng) &&
    Math.abs(a.lat - b.lat) < eps &&
    Math.abs(a.lng - b.lng) < eps);
}
function routeWaypointAtPoint(point, skipIdx = -1, eps = SAME_REFERENCE_POINT_DEG) {
  if (!point || !state || !Array.isArray(state.waypoints)) return -1;
  return state.waypoints.findIndex((wp, i) =>
    i !== skipIdx && sameMapPoint(wp, point, eps));
}
function routeOccupiesPoint(point, skipIdx = -1, eps = SAME_REFERENCE_POINT_DEG) {
  return routeWaypointAtPoint(point, skipIdx, eps) !== -1;
}
// True when `point` belongs to the route, but every occurrence is outside the
// selected outbound/return slice. Reference overlays use this to avoid leaving
// a hotspot visible after its route waypoint has been filtered from the map.
function routePointOnlyInHiddenDirection(point, eps = SAME_REFERENCE_POINT_DEG) {
  if (!point || !state || !Array.isArray(state.waypoints) ||
      typeof legDirWaypointVisible !== 'function') return false;
  const pointName = canonicalNavWaypointName(point.name).toUpperCase();
  let matched = false;
  for (let i = 0; i < state.waypoints.length; i++) {
    const routeWp = state.waypoints[i];
    const sameName = pointName &&
      canonicalNavWaypointName(routeWp && routeWp.name).toUpperCase() === pointName;
    if (!sameName && !sameMapPoint(routeWp, point, eps)) continue;
    matched = true;
    if (legDirWaypointVisible(i)) return false;
  }
  return matched;
}
// Is `point` where waypoint `i`'s NEIGHBOUR sits? Two waypoints at one place only make a
// zero-length leg when they are adjacent, and dropping a waypoint on the one next to it is
// the deliberate delete gesture. Landing on any OTHER waypoint is an ordinary route that
// passes a point twice -- a local sortie back to its own departure field, most of all.
function routeNeighbourAtPoint(i, point, eps = SAME_REFERENCE_POINT_DEG) {
  if (!point || !state || !Array.isArray(state.waypoints)) return false;
  const wps = state.waypoints;
  const prev = i > 0 ? wps[i - 1] : null;
  const next = i < wps.length - 1 ? wps[i + 1] : null;
  return !!((prev && sameMapPoint(prev, point, eps)) ||
            (next && sameMapPoint(next, point, eps)));
}
function geo(a, b) {                   // a,b = {lat,lng} -> {dist NM, brg deg}
  const rad = d => (d * Math.PI) / 180;
  const phi1 = rad(a.lat), phi2 = rad(b.lat);
  const dphi = rad(b.lat - a.lat), dlam = rad(b.lng - a.lng);
  const h = Math.sin(dphi / 2) ** 2 +
            Math.cos(phi1) * Math.cos(phi2) * Math.sin(dlam / 2) ** 2;
  const dist = 2 * EARTH_NM * Math.asin(Math.min(1, Math.sqrt(h)));
  const y = Math.sin(dlam) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) -
            Math.sin(phi1) * Math.cos(phi2) * Math.cos(dlam);
  return { dist, brg: ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360 };
}
// --- chart symbols by zoom -----------------------------------------
// How big a chart symbol is drawn at the current zoom: 1 from symbolScaleFullZoom up,
// symbolScaleSmallest at or below symbolScaleMinZoom, a straight line between. Hit areas use the
// same factor, so what is drawn is what can be tapped.
function symbolZoomScale() {
  if (typeof tune !== 'function' || typeof map !== 'object' || !map || !map.getZoom) return 1;
  const min = Math.max(0.3, Math.min(1, Number(tune('symbolScaleSmallest')) || 1));
  if (min >= 1) return 1;
  const z = map.getZoom(), lo = tune('symbolScaleMinZoom'), hi = tune('symbolScaleFullZoom');
  if (!(hi > lo)) return z >= hi ? 1 : min;
  const t = Math.max(0, Math.min(1, (z - lo) / (hi - lo)));
  return min + (1 - min) * t;
}
// Whether a chart layer is drawn at the current zoom (its own "hide below" setting).
function layerShownAtZoom(key) {
  if (typeof tune !== 'function' || typeof map !== 'object' || !map || !map.getZoom) return true;
  const z0 = Number(tune(key)) || 0;
  return !(z0 > 0 && map.getZoom() < z0);
}
// The airfields' and reporting points' scale as the map zooms out: 1 from chartShrinkFromZoom up,
// then 2^((zoom - from) * rate) down to chartShrinkSmallest. A print keeps 1 -- it is drawn at its own scale.
function chartZoomOutScale() {
  if (typeof NavAid !== 'undefined' && NavAid.printOverride) return 1;
  if (typeof tune !== 'function' || typeof map !== 'object' || !map || !map.getZoom) return 1;
  const rate = Number(tune('chartShrinkRate')), from = Number(tune('chartShrinkFromZoom'));
  const min = Math.max(0.3, Math.min(1, Number(tune('chartShrinkSmallest')) || 1));
  const z = map.getZoom();
  if (!(rate > 0) || !Number.isFinite(from) || !(z < from)) return 1;
  const f = Math.pow(2, (z - from) * rate);
  return Number.isFinite(f) ? Math.max(min, Math.min(1, f)) : 1;
}
// A chart label's px at that scale, never under chartShrinkMinTextPx (nor above its own size).
function chartZoomOutTextPx(px) {
  const k = chartZoomOutScale();
  if (k === 1) return px;
  const floor = Number(tune('chartShrinkMinTextPx')) || 8;
  return Math.min(px, Math.max(floor, Math.round(px * k * 2) / 2));
}
if (typeof window !== 'undefined') { window.symbolZoomScale = symbolZoomScale; window.layerShownAtZoom = layerShownAtZoom; window.chartZoomOutScale = chartZoomOutScale; window.chartZoomOutTextPx = chartZoomOutTextPx; }
// --- magnetic variation ---------------------------------------------
// Signed the way the app always has: magnetic = true + variation, so 5°E is -5.
//
// Manual: the pilot's number (menu, beside the default speed), else the gist's.
// Automatic: the World Magnetic Model (wmm.js, offline) at the point the headings are about --
// the aircraft when a position is live, else the middle of the route, else the middle of the
// map. The fixed 5°E was Israel's; flown in Iceland it put every "magnetic" heading about 15°
// out. Over Israel WMM gives 5.0°E, the value the charts print.
function magVarPoint() {
  const live = typeof gpsPositionLive === 'function' && gpsPositionLive();
  if (live && typeof gpsOwn === 'object' && gpsOwn && Number.isFinite(gpsOwn.lat)) {
    return { lat: gpsOwn.lat, lng: gpsOwn.lng, from: 'aircraft' };
  }
  const wps = (typeof state === 'object' && state && Array.isArray(state.waypoints)) ? state.waypoints : [];
  const pts = wps.filter(w => w && Number.isFinite(w.lat) && Number.isFinite(w.lng));
  if (pts.length) {
    const latList = pts.map(w => w.lat), lngList = pts.map(w => w.lng);
    return { lat: (Math.min(...latList) + Math.max(...latList)) / 2, lng: (Math.min(...lngList) + Math.max(...lngList)) / 2, from: 'route' };
  }
  if (typeof map === 'object' && map && map.getCenter) {
    const c = map.getCenter();
    return { lat: c.lat, lng: c.lng, from: 'map' };
  }
  return null;
}
// WMM is smooth: a quarter of a degree of position moves it by hundredths, so one answer per
// quarter-degree cell (and per month) is exact enough and costs nothing per heading drawn.
const _magVarCache = new Map();
function magVarAutoEast(p) {
  if (!p || typeof window === 'undefined' || !window.NavAidWmm) return null;
  const now = new Date();
  const year = now.getUTCFullYear() + now.getUTCMonth() / 12;
  const key = Math.round(p.lat * 4) + ',' + Math.round(p.lng * 4) + ',' + year.toFixed(2);
  if (!_magVarCache.has(key)) {
    if (_magVarCache.size > 500) _magVarCache.clear();
    // Whole degrees, the way a chart prints it: a tenth is finer than the model or any compass.
    _magVarCache.set(key, Math.round(NavAidWmm.declination(p.lat, p.lng, 0, year)));
  }
  return _magVarCache.get(key);
}
function magVarIsAuto() {
  return typeof tune !== 'function' || tune('magVarAuto') !== false;
}
// The variation in force, and where it came from -- for the menu line that says so.
function magVarInfo() {
  if (magVarIsAuto()) {
    const p = magVarPoint();
    const east = magVarAutoEast(p);
    if (Number.isFinite(east)) return { mv: -east, east, auto: true, from: p.from };
  }
  const mv = typeof tune === 'function' ? Number(tune('magneticVariationDeg')) : magVar;
  const v = Number.isFinite(mv) ? mv : magVar;
  return { mv: v, east: -v, auto: false, from: 'manual' };
}
function currentMagVar() { return magVarInfo().mv; }
if (typeof window !== 'undefined') { window.currentMagVar = currentMagVar; window.magVarInfo = magVarInfo; }
function toMagnetic(deg) {
  // Magnetic = True + variation (so −5 means "subtract 5", i.e. 5°E variation).
  return ((Math.round(deg + currentMagVar()) % 360) + 360) % 360;
}
// The other way: a magnetic heading typed by the pilot, as the true angle the map turns by.
function fromMagnetic(deg) {
  return ((Math.round(deg - currentMagVar()) % 360) + 360) % 360;
}
// --- wind triangle --------------------------------------------------
// Resolve the wind that applies to a leg: an explicit per-leg override (with
// either field falling back to the route wind) beats the route-wide wind.
// Returns null for calm (speed <= 0) so callers can skip the no-op math.
function legWindFor(leg) {
  const g = (state.wind && typeof state.wind === 'object') ? state.wind : null;
  const o = (leg && leg.wind && typeof leg.wind === 'object') ? leg.wind : null;
  const dir = o && Number.isFinite(o.dir) ? o.dir
            : (g && Number.isFinite(g.dir) ? g.dir : null);
  const speed = o && Number.isFinite(o.speed) ? o.speed
              : (g && Number.isFinite(g.speed) ? g.speed : null);
  if (!Number.isFinite(dir) || !Number.isFinite(speed) || speed <= 0) return null;
  return { dir: ((Math.round(dir) % 360) + 360) % 360, speed: Math.round(speed) };
}
// Classic wind triangle. Given a true course, true airspeed, and wind
// ({ dir °true FROM, speed kt }), returns the wind correction angle,
// resulting true heading, and ground speed. Returns null when calm, when
// there is no airspeed, or when a crosswind exceeds TAS (no solution — the
// aircraft cannot hold the course).
function windTriangle(courseTrue, tas, wind) {
  if (!wind || !(tas > 0) || !(wind.speed > 0)) return null;
  // Angle of the wind FROM-direction relative to the course.
  const rel = ((wind.dir - courseTrue) * Math.PI) / 180;
  // Crosswind component (perpendicular): positive = wind from the right →
  // crab right (positive WCA, turn into the wind).
  const xw = wind.speed * Math.sin(rel);
  const sinWca = xw / tas;
  if (Math.abs(sinWca) >= 1) return null;            // unflyable crosswind
  const wca = Math.asin(sinWca);                     // radians (toward the wind)
  // Headwind component: positive = headwind (subtracts from GS).
  const head = wind.speed * Math.cos(rel);
  const gs = tas * Math.cos(wca) - head;
  if (!(gs > 0)) return null;                         // wind overpowers TAS
  return {
    wcaDeg: (wca * 180) / Math.PI,
    hdgTrue: ((courseTrue + (wca * 180) / Math.PI) % 360 + 360) % 360,
    gs,
  };
}
// --- nav log: the wind-triangle document ----------------------------------
// The flight plan is zero-wind on purpose -- a printed plan must not change because a weather
// fetch landed. The nav log is the other document: the one a CVFR written exercise asks for,
// where the whole point is the arithmetic between an indicated airspeed and a compass heading.
//
// Everything here is pure: route in, rows out, no DOM and no storage. Full precision throughout;
// rounding happens where a number is shown, because rounding at each step and then again at the
// next one is how two correct sheets end up a digit apart.
//
// The rules below are not conventions I picked. Each one is what reproduces a real exercise's
// published answers (see tests/navlog-golden.spec.js); where an obvious alternative exists, the
// comment says why it is not the one used.

// Named for what they TAKE. `docs/app/density-altitude.js` already publishes a global
// densityAltFt(), and it means something else: field elevation plus a QNH, for the airfield
// panel. These take a pressure altitude that is already known -- a planned cruise level, or the
// two-thirds point of a climb -- and a collision between the two signatures is a silent null.
// Two degrees per thousand feet: the figure the exercise is worked in, and the one a pilot has
// in their head. The physical lapse rate is 1.98 degrees per thousand -- the difference reaches
// the third decimal of a TAS nobody prints (74.18 against 74.19 on the reference sheet), and it
// costs the sheet the property that a reader can check it without a calculator.
//
// Deliberately NOT shared with gps.js's altimetry correction, which keeps 1.98: that one is
// flown against, not checked by hand, and its tolerance is compared to a planned altitude.
const ISA_LAPSE_C_PER_1000FT = 2;
function isaTempAtPaC(pressureAltFt) {
  return 15 - ISA_LAPSE_C_PER_1000FT * (Number(pressureAltFt) || 0) / 1000;
}
// Density altitude: the pressure altitude the air is behaving like, given how far the day is
// from standard. 120 ft per degree is the flight-computer figure the exercise is set against.
function densityAltFromPaFt(pressureAltFt, oatC) {
  if (!Number.isFinite(pressureAltFt) || !Number.isFinite(oatC)) return null;
  return pressureAltFt + 120 * (oatC - isaTempAtPaC(pressureAltFt));
}
// True airspeed from calibrated: CAS divided by the square root of the density ratio.
// Reference sheet: 70 KCAS at 4033'/+6 -> 74.2, 90 at 6000'/+2 -> 98.2, 100 at 3450'/+8 -> 105.2.
function tasFromCas(casKt, pressureAltFt, oatC) {
  const da = densityAltFromPaFt(pressureAltFt, oatC);
  if (!Number.isFinite(casKt) || casKt <= 0 || da === null) return null;
  const sigma = Math.pow(1 - 6.8756e-6 * da, 4.2561);
  if (!(sigma > 0)) return null;
  return casKt / Math.sqrt(sigma);
}

// The altitude a segment's air is taken at. The exercise states both rules, and they are what
// make a climb row computable at all: the aeroplane is not at one altitude during a climb, so
// the met data is read at two thirds of the way up (half of the way down, descending), measured
// from the field it starts or ends at rather than from sea level.
// The fractions are the exercise's ("לחישוב TAS בנסיקה התחשב ב-2/3 גובה הטיפוס והווסף גובה שדה
// יציאה" -- two thirds of the height GAINED, plus the field it left), and they are a parameter
// rather than a constant because another syllabus, or another aeroplane's book, may say
// something else. The height is always measured from the field, never from sea level.
const NAVLOG_DEFAULT_CLIMB_FRACTION = 2 / 3;
const NAVLOG_DEFAULT_DESCENT_FRACTION = 1 / 2;
// Measured from the LOWER end in both cases -- the exercise says two thirds of the height
// GAINED above the field you left, and half the height lost above the field you are landing at.
// Written this way it generalises to a step climb or a step descent in the middle of a route,
// where the "field" is simply the level being left or joined.
function navLogSegmentAltFt(kind, fromFt, toFt, fractions) {
  if (!Number.isFinite(fromFt) || !Number.isFinite(toFt)) return null;
  const f = fractions || {};
  const frac = (v, d) => (Number.isFinite(v) && v >= 0 && v <= 1 ? v : d);
  if (kind === 'climb') return fromFt + frac(f.climb, NAVLOG_DEFAULT_CLIMB_FRACTION) * (toFt - fromFt);
  if (kind === 'descent') return toFt + frac(f.descent, NAVLOG_DEFAULT_DESCENT_FRACTION) * (fromFt - toFt);
  return toFt;
}

// The met row for an altitude: the NEAREST row, not an interpolation between two. The exercise
// does not interpolate, and a sheet a grader marks against has to be reproducible rather than
// merely defensible. A tie goes to the lower row, so the choice is deterministic.
function navLogMetRow(met, altFt) {
  if (!Array.isArray(met) || !met.length || !Number.isFinite(altFt)) return null;
  let best = null, bestGap = Infinity;
  for (const row of met) {
    if (!row || !Number.isFinite(row.alt)) continue;
    const gap = Math.abs(row.alt - altFt);
    if (gap < bestGap || (gap === bestGap && best && row.alt < best.alt)) { best = row; bestGap = gap; }
  }
  return best;
}

// The deviation for a magnetic heading, off the compass card: again the NEAREST entry, not an
// interpolation. This is the rule that reproduces every row of the reference sheet -- MH 050
// takes the 060 entry's -1 and prints 049, where interpolating between 030 and 060 would give
// 048 -- and it is also what a pilot does with a card in the cockpit.
function navLogDeviation(card, magneticDeg) {
  if (!Array.isArray(card) || !card.length || !Number.isFinite(magneticDeg)) return 0;
  const mh = ((magneticDeg % 360) + 360) % 360;
  let best = null, bestGap = Infinity;
  for (const entry of card) {
    if (!entry || !Number.isFinite(entry.mh) || !Number.isFinite(entry.ch)) continue;
    // Around the compass, not along a number line: 355 is five degrees from 000, not 355.
    const raw = Math.abs((((entry.mh - mh) % 360) + 360) % 360);
    const gap = Math.min(raw, 360 - raw);
    if (gap < bestGap || (gap === bestGap && best && entry.mh < best.mh)) { best = entry; bestGap = gap; }
  }
  if (!best) return 0;
  const delta = (((best.ch - best.mh + 180) % 360) + 360) % 360 - 180;
  return delta;
}

// One row's worth of arithmetic, from a true track to a compass heading.
// `wind` is {dir, speed} FROM-direction in degrees true; null or calm means the aeroplane flies
// its track, which is the honest answer rather than a refusal.
function navLogHeadings(trackTrue, tasKt, wind, variationDeg, card) {
  // The triangle is solved on the track as PRINTED -- whole degrees -- not on the fraction the
  // great-circle maths produces. That is the number the pilot reads off the chart and the one in
  // the column beside it, and solving from anything else gives a sheet whose own columns are half
  // a degree out of step with each other.
  const track = Math.round((((trackTrue % 360) + 360) % 360)) % 360;
  const tri = (typeof windTriangle === 'function') ? windTriangle(track, tasKt, wind) : null;
  // windTriangle returns the CORRECTION (toward the wind). The log prints the DRIFT, which is
  // the other side of it: a wind from the left pushes you right, so you hold left of track.
  const wca = tri ? tri.wcaDeg : 0;
  const thTrue = tri ? tri.hdgTrue : track;
  const gs = tri ? tri.gs : tasKt;
  const variation = Number.isFinite(variationDeg) ? variationDeg : 0;
  // East is positive here, as the exercise writes it (4E): magnetic = true - variation.
  const mh = (((thTrue - variation) % 360) + 360) % 360;
  const dev = navLogDeviation(card, mh);
  // The drift a sheet PRINTS is the difference between the two columns beside it -- the track and
  // the heading, both already rounded to whole degrees. Rounding the exact correction separately
  // gives a sheet that does not add up: 15.5 rounds to 16 while the headings it sits between,
  // 024 and 009, differ by 15. So it is derived from what is shown.
  const shownTrack = track;
  const shownTh = Math.round(thTrue) % 360;
  const shownDrift = ((shownTrack - shownTh + 540) % 360) - 180;
  return {
    trackShownDeg: track,
    driftDeg: Math.abs(wca),
    driftShownDeg: Math.abs(shownDrift),
    driftSide: Math.abs(shownDrift) < 1 ? '' : (shownDrift > 0 ? 'R' : 'L'),
    trueHeadingDeg: thTrue,
    variationDeg: variation,
    magneticHeadingDeg: mh,
    deviationDeg: dev,
    compassHeadingDeg: (((mh + dev) % 360) + 360) % 360,
    groundSpeedKt: gs,
    unflyable: !!(wind && wind.speed > 0 && !tri),   // crosswind beats the airspeed
  };
}
// The whole sheet: a route and a set of assumptions in, one row per segment out.
//
// The climb and the descent are segments in their own right, not an allowance smeared into the
// first and last legs: they fly at their own speed, in their own air, and the exercise grades
// where they end. Both are bounded by TIME (a rate of climb and a height to gain), so their
// distance falls out of the ground speed they happen to make -- which means a climb can outlast
// the first leg. When it does it is split at the waypoint and keeps climbing on the next leg's
// track, rather than being quietly capped, which would put the top of climb somewhere the
// aeroplane will not be.
function navLogRows(input) {
  const o = input || {};
  const wps = Array.isArray(o.waypoints) ? o.waypoints.filter(w => w
    && Number.isFinite(w.lat) && Number.isFinite(w.lng)) : [];
  if (wps.length < 2) return [];
  const depElev = Number.isFinite(o.depElevFt) ? o.depElevFt : 0;
  const destElev = Number.isFinite(o.destElevFt) ? o.destElevFt : 0;
  const cas = o.cas || {};
  const rates = o.rates || {};
  const fuel = o.fuel || {};
  const card = o.deviation || [];
  const met = o.met || [];
  const variation = Number.isFinite(o.variationDeg) ? o.variationDeg : 0;
  const climbFpm = Number(rates.climbFpm) > 0 ? Number(rates.climbFpm) : 0;
  const descentFpm = Number(rates.descentFpm) > 0 ? Number(rates.descentFpm) : 0;
  const cruiseGph = Number(fuel.cruiseGph) > 0 ? Number(fuel.cruiseGph) : 0;

  const legs = [];
  for (let i = 0; i < wps.length - 1; i++) {
    const g = geo(wps[i], wps[i + 1]);
    legs.push({ from: wps[i], to: wps[i + 1], dist: g.dist, track: g.brg });
  }
  // The altitude each leg is PLANNED at -- the number on its own kite, not one level for the
  // whole route. A route that leaves at 800 ft and steps up to 2,500 climbs twice, and the top
  // of the first climb is inside the first leg where the pilot put it. `cruiseAltFt` is the
  // fallback for a leg nobody has typed an altitude on, and for a file that carries no legs.
  const fallbackAlt = Number(o.cruiseAltFt);
  const planned = Array.isArray(o.legAltitudes) ? o.legAltitudes : [];
  const legAlt = (i) => {
    const a = Number(planned[i]);
    if (Number.isFinite(a) && a > 0) return a;
    return Number.isFinite(fallbackAlt) ? fallbackAlt : null;
  };
  if (!Number.isFinite(legAlt(0))) return [];

  const airAt = (altFt, legIndex) => {
    const row = navLogMetRow(met, altFt);
    if (row) return { wind: { dir: row.dir, speed: row.kt }, tempC: row.tempC, source: 'table' };
    const fallback = (typeof o.windFor === 'function') ? o.windFor(legIndex, altFt) : null;
    return {
      wind: (fallback && Number.isFinite(fallback.dir) && fallback.speed > 0) ? fallback : null,
      tempC: Number.isFinite(o.fallbackTempC) ? o.fallbackTempC : isaTempAtPaC(altFt),
      source: fallback ? 'app' : 'isa',
    };
  };
  const label = (wp) => (wp && wp.name) || '';
  const mkRow = (kind, fromName, toName, altFt, casKt, legIndex, track) => {
    const air = airAt(altFt, legIndex);
    const tas = tasFromCas(casKt, altFt, air.tempC);
    const h = navLogHeadings(track, tas, air.wind, variation, card);
    return Object.assign({
      kind, from: fromName, to: toName, casKt,
      pressureAltFt: altFt, tempC: air.tempC, metSource: air.source,
      tasKt: tas, wind: air.wind, trackTrue: track, legIndex,
    }, h);
  };

  // --- the climb off the departure field, forwards -------------------------------------------
  // FIRST, and that order is the fix for a sheet that came out as a single descent row: on a
  // short route with a high planned level and a slow descent, the descent used to eat every leg
  // before the climb was laid down, and the sheet then claimed a descent from a level the
  // aeroplane never reached. You cannot come down from somewhere you have not been.
  //
  // ONE top of climb: off the departure field, the only place the aeroplane demonstrably leaves
  // a known elevation -- the rule routeProfile() draws the map with. A later leg planned higher
  // or lower is flown AT its level; it gets no ramp of its own, because the pilot has said what
  // each leg is flown at, not where in it the level changes, and a sheet that guesses prints a
  // TOC at every waypoint.
  const rows = [];
  const remaining = legs.map(l => l.dist);
  const startLabel = legs.map((l, i) => (i === 0 ? label(wps[0]) : label(l.from)));
  const endLabel = legs.map(l => label(l.to));
  const firstAlt = legAlt(0);
  let alt = depElev;
  let climbLeg = 0;
  if (firstAlt - alt > 1) {
    if (!(climbFpm > 0)) {
      // No rate, but a height to gain: say so rather than start the sheet at cruise level.
      const row = mkRow('climb', startLabel[0], endLabel[0], depElev, Number(cas.climb), 0, legs[0].track);
      row.distNm = 0; row.timeH = 0; row.unflyable = true; row.noRate = true;
      rows.push(row);
      // Nothing reads `alt` after this: with no rate there is no climb to walk, and the legs
      // below are flown at their own planned levels. (CodeQL caught the assignment that used
      // to sit here as dead, and it was.)
    } else {
      while (climbLeg < legs.length && firstAlt - alt > 1) {
        const leg = legs[climbLeg];
        const segAlt = navLogSegmentAltFt('climb', alt, firstAlt, o.paFraction);
        const row = mkRow('climb', startLabel[climbLeg], '', segAlt, Number(cas.climb),
          climbLeg, leg.track);
        const gs = row.groundSpeedKt;
        if (!(gs > 0)) {
          // A crosswind the aeroplane cannot hold, or no airspeed at all. The row goes in
          // carrying `unflyable`, because a sheet that is simply SHORT says nothing about why.
          row.to = endLabel[climbLeg];
          row.distNm = 0; row.timeH = 0; row.unflyable = true;
          rows.push(row);
          break;                 // the walk is over; `alt` has no reader past here
        }
        const needH = (firstAlt - alt) / climbFpm / 60;
        const reach = gs * needH;
        if (reach < remaining[climbLeg] - 1e-9) {        // the top of climb is inside this leg
          row.to = 'TOC';
          row.distNm = reach;
          row.timeH = needH;
          rows.push(row);
          remaining[climbLeg] -= reach;
          startLabel[climbLeg] = 'TOC';
          alt = firstAlt;
        } else {                                          // still climbing when the leg runs out
          row.to = endLabel[climbLeg];
          row.distNm = remaining[climbLeg];
          row.timeH = remaining[climbLeg] / gs;
          rows.push(row);
          alt += climbFpm * row.timeH * 60;
          remaining[climbLeg] = 0;
          climbLeg += 1;
        }
      }
    }
  }

  // --- the descent onto the destination, backwards from the field -----------------------------
  // Bounded by time, like the climb: a rate and a height to lose. Walking it backwards puts the
  // top of descent at the right distance from the FIELD rather than from the last waypoint, and
  // it may reach back through more than one leg -- but never into ground the climb has used.
  const tail = [];
  let backLeg = legs.length - 1;
  const lastAlt = legAlt(backLeg);
  const descAlt = navLogSegmentAltFt('descent', lastAlt, destElev, o.paFraction);
  let descTimeH = (descentFpm > 0 && lastAlt > destElev) ? (lastAlt - destElev) / descentFpm / 60 : 0;
  while (descTimeH > 1e-9 && backLeg >= 0) {
    if (remaining[backLeg] <= 1e-9) { backLeg -= 1; continue; }   // the climb owns this ground
    const leg = legs[backLeg];
    const row = mkRow('descent', '', endLabel[backLeg], descAlt, Number(cas.descent),
      backLeg, leg.track);
    const gs = row.groundSpeedKt;
    if (!(gs > 0)) {
      row.from = startLabel[backLeg];
      row.distNm = 0; row.timeH = 0; row.unflyable = true;
      tail.unshift(row);
      break;
    }
    const reach = gs * descTimeH;
    if (reach < remaining[backLeg] - 1e-9) {              // the top of descent is inside this leg
      row.from = 'TOD';
      row.distNm = reach;
      row.timeH = descTimeH;
      tail.unshift(row);
      remaining[backLeg] -= reach;
      endLabel[backLeg] = 'TOD';
      descTimeH = 0;
    } else {
      row.from = startLabel[backLeg];
      row.distNm = remaining[backLeg];
      row.timeH = remaining[backLeg] / gs;
      tail.unshift(row);
      descTimeH -= row.timeH;
      remaining[backLeg] = 0;
      backLeg -= 1;
    }
  }
  // Asked for more descent than the route has left: the aeroplane arrives high, and the sheet
  // says so on its last row rather than quietly inventing distance that is not there. With
  // nothing left at all -- a climb that used the whole route -- the mark goes on whatever the
  // last row turns out to be, which is done after the rows are in order below.
  const descentShort = descTimeH > 1e-9;
  if (descentShort && tail.length) tail[tail.length - 1].descentClipped = true;

  // --- everything in between is flown at the level its leg is planned at -----------------------
  for (let i = 0; i < legs.length; i++) {
    if (remaining[i] <= 1e-9) continue;
    const row = mkRow('cruise', startLabel[i], endLabel[i], legAlt(i), Number(cas.cruise),
      i, legs[i].track);
    row.distNm = remaining[i];
    row.timeH = row.groundSpeedKt > 0 ? remaining[i] / row.groundSpeedKt : null;
    if (!(row.groundSpeedKt > 0)) { row.timeH = 0; row.unflyable = true; }
    rows.push(row);
    remaining[i] = 0;
  }
  // The sheet reads down the route: climb, then each leg in order, then the descent.
  rows.sort((a, b) => (a.legIndex - b.legIndex)
    || (a.kind === b.kind ? 0 : (a.kind === 'climb' ? -1 : (b.kind === 'climb' ? 1 : (a.kind === 'descent' ? 1 : -1)))));
  rows.push(...tail);
  if (descentShort && !tail.length && rows.length) rows[rows.length - 1].descentClipped = true;

  // --- times and fuel down the sheet ----------------------------------------------------------
  // The climb's fuel is a flat allowance, not a rate times a time: that is how a POH gives it and
  // how the exercise states it. Split across climb rows by time when the climb spans more than
  // one, so the cumulative column still adds up.
  const climbGal = Number(fuel.climbGal) > 0 ? Number(fuel.climbGal) : 0;
  const climbTotalH = rows.reduce((sum, r) => sum + (r.kind === 'climb' && r.timeH > 0 ? r.timeH : 0), 0);
  // The cumulative clock starts at the departure field unless a waypoint says otherwise, in
  // which case it starts THERE: the rows before it have no cumulative time to show (null, which
  // the sheet prints as a dash), the row that ends on it reads zero, and the rest count from it.
  // Fuel is not re-zeroed with it -- cumulative fuel is the reserve figure, and it is burned
  // from the departure field whatever the clock is doing.
  const timerAt = Number.isInteger(o.timerFromIndex) && o.timerFromIndex > 0
    ? o.timerFromIndex : -1;
  // A leg can be more than one row -- a climb is split where it tops out -- so the row that
  // ENDS on the marked waypoint is the LAST row of the leg before it, not every row of it.
  let zeroRow = -1;
  if (timerAt > 0) {
    for (let i = 0; i < rows.length; i++) {
      if (Number.isInteger(rows[i].legIndex) && rows[i].legIndex === timerAt - 1) zeroRow = i;
    }
  }
  // Resets: the count starts again at zero on the first row of each leg that leaves one.
  const resetLegs = new Set(Array.isArray(o.timerResetIndexes) ? o.timerResetIndexes : []);
  const resetDone = new Set();
  let cumTimeH = 0, cumFuel = 0;
  let clockRunning = timerAt < 0;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    row.gph = row.kind === 'climb' ? null : cruiseGph;
    row.fuelGal = row.kind === 'climb'
      ? (climbTotalH > 0 ? climbGal * (row.timeH / climbTotalH) : climbGal)
      : (row.timeH > 0 ? cruiseGph * row.timeH : 0);
    cumFuel += row.fuelGal > 0 ? row.fuelGal : 0;
    row.cumFuelGal = cumFuel;
    if (!clockRunning) {
      // A row is "before the mark" while the leg it belongs to starts before it. The last row
      // of the leg that ENDS on the marked waypoint is where the clock reads zero.
      row.cumTimeH = null;
      if (i === zeroRow) { row.timerStartsHere = true; row.cumTimeH = 0; }
      if (Number.isInteger(row.legIndex) && row.legIndex >= timerAt) clockRunning = true;
      if (!clockRunning) continue;
    }
    if (Number.isInteger(row.legIndex) && resetLegs.has(row.legIndex) && !resetDone.has(row.legIndex)
      && row.legIndex > timerAt) {
      resetDone.add(row.legIndex);
      cumTimeH = 0;
      row.timerResetHere = true;
    }
    cumTimeH += row.timeH > 0 ? row.timeH : 0;
    row.cumTimeH = cumTimeH;
  }
  return rows;
}

// Winds-aloft level mapping: Open-Meteo serves wind/temperature on
// these pressure levels (hPa). Map a planned altitude to the nearest one so a
// CVFR leg at ~3000 ft pulls ~900 hPa, ~5000 ft pulls ~850 hPa, etc.
const OPEN_METEO_LEVELS_HPA =
  [1000, 975, 950, 925, 900, 850, 800, 700, 600, 500, 400, 300, 250, 200, 150, 100, 70, 50, 30];
function altitudeToPressureHpa(ft) {
  const h = (Number.isFinite(ft) ? ft : 0) * 0.3048;        // metres
  return 1013.25 * Math.pow(1 - 2.25577e-5 * h, 5.25588);   // ISA barometric
}
function nearestPressureLevelHpa(ft) {
  const p = altitudeToPressureHpa(ft);
  let best = OPEN_METEO_LEVELS_HPA[0], bd = Infinity;
  for (const lv of OPEN_METEO_LEVELS_HPA) {
    const d = Math.abs(lv - p);
    if (d < bd) { bd = d; best = lv; }
  }
  return best;
}
// SIGMET hazard → colour. Codes per WMO: TS thunderstorm, TURB turbulence,
// ICE icing, MTW mountain wave, VA volcanic ash, DS/SS dust/sand storm, TC
// tropical cyclone. Unknown hazards fall back to the thunderstorm red.
function sigmetHazardColor(hz) {
  switch (String(hz || '').toUpperCase()) {
    case 'TURB': return tune('sigmetTurbColor');
    case 'ICE':  return tune('sigmetIceColor');
    case 'MTW':  return tune('sigmetMtwColor');
    case 'VA':   return tune('sigmetVaColor');
    case 'DS':
    case 'SS':   return tune('sigmetDustColor');
    case 'TC':   return tune('sigmetTcColor');
    default:     return tune('sigmetDefaultColor');   // TS + anything else
  }
}
// Decode a SIGMET's coded fields into a plain-language sentence, e.g.
// "TEL AVIV FIR — Severe Turbulence, FL080–FL180, moving SE 20 kt,
//  valid 06:00–10:00Z". Falls back gracefully on unknown codes.
function decodeSigmet(s) {
  if (!s || typeof s !== 'object') return '';
  const HAZ = {
    TS: 'Thunderstorm', TSGR: 'Thunderstorm with hail', GR: 'Hail',
    TURB: 'Turbulence', ICE: 'Icing', MTW: 'Mountain wave', VA: 'Volcanic ash',
    DS: 'Duststorm', SS: 'Sandstorm', TC: 'Tropical cyclone', FC: 'Funnel cloud',
    RDOACT: 'Radioactive cloud',
  };
  const QUAL = {
    OBSC: 'Obscured', EMBD: 'Embedded', FRQ: 'Frequent', SQL: 'Squall line',
    SEV: 'Severe', MOD: 'Moderate', ISOL: 'Isolated', OCNL: 'Occasional',
    HVY: 'Heavy', WDSPR: 'Widespread',
  };
  const lvl = v => {
    if (!Number.isFinite(v)) return null;
    if (v <= 0) return 'SFC';
    return 'FL' + pad3(Math.round(v / 100));   // SIGMET levels are flight levels
  };
  const hhmm = u => {
    const d = new Date((Number(u) || 0) * 1000);
    return isNaN(d.getTime()) || !u ? '' :
      String(d.getUTCHours()).padStart(2, '0') + ':' +
      String(d.getUTCMinutes()).padStart(2, '0') + 'Z';
  };
  const parts = [];
  const q = QUAL[String(s.qualifier || '').toUpperCase()];
  const hz = HAZ[String(s.hazard || '').toUpperCase()] || s.hazard || 'Hazard';
  parts.push((q ? q + ' ' : '') + hz);
  const base = lvl(s.base), top = lvl(s.top);
  if (base || top) parts.push(ltrRun((base || 'SFC') + '–' + (top || '—')));
  const dir = (s.dir === 0 || s.dir) ? String(s.dir) : '';
  if (Number.isFinite(s.spd) && s.spd > 0) parts.push('moving ' + (dir ? dir + ' ' : '') + s.spd + ' kt');
  else if (s.spd === 0 || (dir === '' && s.spd == null)) parts.push('stationary');
  const from = hhmm(s.validFrom), to = hhmm(s.validTo);
  if (from || to) parts.push('valid ' + from + '–' + to);
  const fir = s.firName || s.firId || '';
  return (fir ? fir + ' — ' : '') + parts.join(', ');
}
const pad3 = n => String(n).padStart(3, '0');

// --- SIGMET / AIRMET decoder -----------------------------------------
// Reads the raw ICAO text (Annex 3 layout) into labelled plain-language rows, in the UI's
// language. Every field it does not recognise is left out rather than guessed; the raw line
// is always shown beside it. Returns { kind, number, rows: [{ key, label, value }] }.
const MET_WORDS = {
  // phenomena
  TS: ['thunderstorms', 'סופות רעמים'], TSGR: ['thunderstorms with hail', 'סופות רעמים עם ברד'],
  CB: ['cumulonimbus', 'ענני קומולונימבוס'], TCU: ['towering cumulus', 'קומולוס מתנשא'],
  TURB: ['turbulence', 'מערבולות'], ICE: ['icing', 'היקרחות'], MTW: ['mountain waves', 'גלי הרים'],
  VA: ['volcanic ash', 'אפר געשי'], DS: ['dust storm', 'סופת אבק'], SS: ['sand storm', 'סופת חול'],
  TC: ['tropical cyclone', 'ציקלון טרופי'], RDOACT: ['radioactive cloud', 'ענן רדיואקטיבי'],
  GR: ['hail', 'ברד'], FZRA: ['freezing rain', 'גשם קופא'], MT: ['mountains', 'הרים'],
  OBSC: ['obscured', 'מוסתרים'], CLD: ['cloud', 'עננות'], VIS: ['surface visibility', 'ראות בפני הקרקע'],
  WSPD: ['surface wind', 'רוח בפני הקרקע'], SFC: ['surface', 'פני הקרקע'],
  BR: ['mist', 'אובך לח'], FG: ['fog', 'ערפל'], HZ: ['haze', 'אובך'], DU: ['dust', 'אבק'],
  SA: ['sand', 'חול'], RA: ['rain', 'גשם'], SHRA: ['rain showers', 'ממטרים'], SN: ['snow', 'שלג'],
  FU: ['smoke', 'עשן'],
  // qualifiers
  SEV: ['severe', 'חמורות'], MOD: ['moderate', 'בינוניות'], ISOL: ['isolated', 'מבודדות'],
  OCNL: ['occasional', 'מזדמנות'], FRQ: ['frequent', 'תכופות'], EMBD: ['embedded', 'משובצות'],
  SQL: ['squall line', 'קו סערה'], HVY: ['heavy', 'כבדות'], WDSPR: ['widespread', 'נרחבות'],
  BKN: ['broken', 'שבורה'], OVC: ['overcast', 'מעוננות מלאה'],
  // change
  NC: ['no change', 'ללא שינוי'], INTSF: ['intensifying', 'מתחזק'], WKN: ['weakening', 'נחלש'],
  STNR: ['stationary', 'נייח'],
  OBS: ['observed', 'נצפה'], FCST: ['forecast', 'צפוי'],
};
const MET_DIRS = { N: ['north', 'צפון'], NE: ['north-east', 'צפון-מזרח'], E: ['east', 'מזרח'],
  SE: ['south-east', 'דרום-מזרח'], S: ['south', 'דרום'], SW: ['south-west', 'דרום-מערב'],
  W: ['west', 'מערב'], NW: ['north-west', 'צפון-מערב'] };
// A range that reads low to high from the left ("2500 – 8000"): a Hebrew line swaps its two numbers.
function ltrRun(s) { return metIsHe() ? '\u2066' + s + '\u2069' : s; }
function metIsHe() {
  return typeof document !== 'undefined' && document.documentElement.lang === 'he';
}
function metWord(code) {
  const w = MET_WORDS[code];
  if (!w) return null;
  return metIsHe() ? w[1] : w[0];
}
function metDir(code) {
  const d = MET_DIRS[code];
  if (!d) return code;
  return metIsHe() ? d[1] : d[0];
}
function metLevel(tok) {
  if (!tok) return '';
  if (tok === 'SFC') return metWord('SFC');
  if (/^FL\d{3}$/.test(tok)) return tok;
  if (/^\d{3}$/.test(tok)) return 'FL' + tok;
  const ft = tok.match(/^(\d{3,5})(FT|M)$/);
  if (ft) return Number(ft[1]).toLocaleString('en-US') + ' ' + (ft[2] === 'FT' ? 'ft' : 'm');
  return tok;
}
function decodeMetText(raw) {
  const L = (k, en) => (typeof S !== 'undefined' && S.met && S.met[k]) || en;
  const text = String(raw || '').replace(/\s+/g, ' ').replace(/=\s*$/, '').trim();
  const out = { kind: '', number: '', rows: [] };
  if (!text) return out;
  const row = (key, value) => { if (value) out.rows.push({ key, label: L(key, key), value }); };
  const head = text.match(/\b(SIGMET|AIRMET)\s+([A-Z]?\d+)\s+VALID\s+(\d{6})\/(\d{6})/);
  if (head) {
    out.kind = head[1]; out.number = head[2];
    const t = s => s.slice(0, 2) + ' ' + s.slice(2, 4) + ':' + s.slice(4, 6) + 'Z';
    row('valid', t(head[3]) + ' → ' + t(head[4]));
  }
  // Not a whole message (a feed that cut the text, or a stub): decode nothing rather than
  // read the fragment as a hazard -- the summary and the raw line still show.
  if (!head) return out;
  const fir = text.match(/\b([A-Z]{4})\s+([A-Z][A-Z ]+?)\s+FIR\b/);
  if (fir) row('fir', fir[2].trim() + ' FIR (' + fir[1] + ')');
  if (/\bCNL\s+(SIGMET|AIRMET)\b/.test(text)) {
    const c = text.match(/\bCNL\s+(?:SIGMET|AIRMET)\s+([A-Z]?\d+)/);
    row('cancels', L('cancelsNo', 'Cancels no.') + ' ' + (c ? c[1] : ''));
    return out;
  }
  // The body after the FIR name: phenomenon, observed/forecast, area, levels, movement, change.
  // Without a FIR line the body starts after the header (and the issuing office, "LLBD-").
  const body = fir ? text.slice(text.indexOf(fir[0]) + fir[0].length).trim()
    : text.slice(text.indexOf(head[0]) + head[0].length).replace(/^\s*[A-Z]{4}-\s*/, '').trim();
  const words = body.split(' ');
  // Phenomenon: leading qualifier(s) + hazard, up to OBS/FCST/WI/ENTIRE.
  const phenomenon = [];
  for (const w of words) {
    if (/^(OBS|FCST|WI|ENTIRE|N|S|E|W|NE|NW|SE|SW|TOP|ABV|BLW|MOV|STNR)$/.test(w) || /^(FL\d{3}|SFC)\//.test(w)) break;
    phenomenon.push(w);
  }
  if (phenomenon.length) {
    const p = phenomenon.join(' ');
    let v = null;
    let m;
    if ((m = p.match(/^SFC WSPD (\d+)(KT|MPS)$/))) v = metWord('WSPD') + ' ' + m[1] + (m[2] === 'KT' ? ' kt' : ' m/s');
    else if ((m = p.match(/^SFC VIS (\d+)M(?: \(([A-Z ]+)\))?$/))) {
      v = metWord('VIS') + ' ' + Number(m[1]).toLocaleString('en-US') + ' m' +
        (m[2] ? ' (' + m[2].split(' ').map(x => metWord(x) || x).join(', ') + ')' : '');
    } else if ((m = p.match(/^(BKN|OVC) CLD (\d+|SFC)\/(\d+)(FT|M)$/))) {
      const unit = m[4] === 'FT' ? 'ft' : 'm';
      const n = x => Number(x).toLocaleString('en-US');
      const band = ltrRun((m[2] === 'SFC' ? metWord('SFC') : n(m[2])) + '–' + n(m[3]) + ' ' + unit);
      v = (metIsHe() ? metWord('CLD') + ' ' + metWord(m[1]) : metWord(m[1]) + ' ' + metWord('CLD')) + ', ' + band;
    } else {
      const tr = phenomenon.map(w => metWord(w));
      if (tr.every(Boolean)) {
        // qualifier + hazard reads "moderate turbulence" in English; Hebrew puts the noun first.
        // Hebrew puts the noun before its adjective; "MT OBSC" is already noun-first.
        v = (metIsHe() && p !== 'MT OBSC') ? tr.slice().reverse().join(' ') : tr.join(' ');
      }
    }
    row('phenomenon', v ? v.charAt(0).toUpperCase() + v.slice(1) : p);
  }
  // Whole words: "MT OBSC FCST" is a forecast -- an unanchored OBS matched inside OBSC.
  const obs = body.match(/\b(OBS|FCST)\b(?:\s+AT\s+(\d{4})Z)?/);
  if (obs) row('status', metWord(obs[1]) + (obs[2] ? ' ' + obs[2].slice(0, 2) + ':' + obs[2].slice(2) + 'Z' : ''));
  if (/\bENTIRE FIR\b/.test(body)) row('area', L('entireFir', 'the whole FIR'));
  else if (/\bWI\s+N\d{4}/.test(body)) row('area', L('withinArea', 'within the drawn area'));
  else {
    const side = body.match(/\b(N|S|E|W|NE|NW|SE|SW) OF (?:LINE\s+)?(N\d{2,4}|S\d{2,4}|E\d{3,5}|W\d{3,5})/);
    if (side) {
      const dir = metDir(side[1]);
      row('area', (metIsHe() ? dir : dir.charAt(0).toUpperCase() + dir.slice(1)) + ' ' + L('ofLine', 'of the line'));
    }
  }
  let m;
  if ((m = body.match(/\b(SFC|FL\d{3}|\d{3,5}(?:FT|M))\/(FL\d{3}|\d{3}|\d{3,5}(?:FT|M))\b/))) row('levels', ltrRun(metLevel(m[1]) + '–' + metLevel(m[2])));
  else if ((m = body.match(/\bTOP (?:ABV )?(FL\d{3})/))) row('levels', L('topsTo', 'tops') + ' ' + m[1]);
  else if ((m = body.match(/\bABV (FL\d{3})/))) row('levels', L('above', 'above') + ' ' + m[1]);
  else if ((m = body.match(/\bBLW (FL\d{3})/))) row('levels', L('below', 'below') + ' ' + m[1]);
  if ((m = body.match(/\bMOV (N|NE|E|SE|S|SW|W|NW) (\d+)(KT|KMH)\b/))) {
    row('movement', L('movingTo', 'moving') + ' ' + metDir(m[1]) + ' ' + m[2] + (m[3] === 'KT' ? ' kt' : ' km/h'));
  } else if (/\bSTNR\b/.test(body)) row('movement', metWord('STNR'));
  if ((m = body.match(/\b(NC|INTSF|WKN)\b/))) row('change', metWord(m[1]));
  return out;
}
if (typeof window !== 'undefined') window.decodeMetText = decodeMetText;


// Per-language localStorage key for draggable menu/panel POSITIONS. The RTL
// (Hebrew) layout mirrors the LTR (English) one, so a spot dragged in one
// language is wrong in the other — store each language's position separately.
// A leg whose NAV KITE the pilot has hidden -- the heading/time/altitude marker, both
// the inbound one and the return one. Nothing else about the leg changes: the line, its
// drift cone, the cumulative-time kite, the distance badge, the minute marks and the wind
// arrow all still draw, and the flight plan is untouched. Clicking the line still selects
// the leg (hitLeg never went through a marker), which is how the kite is brought back
// from the leg inspector.
function legKiteHidden(leg) {
  return !!(leg && leg.hideKite);
}
// CTR boundary points per airfield (docs/data/ctr-boundaries.json), lazily loaded. The
// climb-out from a field to its CTR boundary is flown on the field's procedure, not on the
// route's stopwatch -- pilots start counting at the boundary point. An airfield not listed
// behaves as before: the clock starts at the field.
var ctrBoundaries = null;          // null = not loaded; {} or populated once fetched
var _ctrBoundariesLoad = null;     // in-flight memo: the draw loop asks several times a frame
// Guard state for the graph derivation below. Declared HERE, above every use: `var` hoists
// so the old placement worked, but a bare assignment in _loadCtrBoundariesNow with no
// declaration in sight above it reads as an accidental global to a human and to no-undef.
var _ctrDerivePromise = null;      // in-flight derivation, or null
var _ctrDeriveNextTry = 0;         // earliest retry after a failed derivation
var _ctrDerived = false;           // true once derivation succeeds; cleared on a boundary reload
async function loadCtrBoundaries() {
  if (ctrBoundaries !== null) return ctrBoundaries;
  if (_ctrBoundariesLoad) return _ctrBoundariesLoad;
  _ctrBoundariesLoad = _loadCtrBoundariesNow();
  return _ctrBoundariesLoad;
}
async function _loadCtrBoundariesNow() {
  try {
    // Cache-bust with the same marker the datasets use; deploy rewrites it in core.js.
    const ver = (typeof _verOf === 'function') ? _verOf(S.routeGraphUrl) : '3';
    const r = await fetch('data/ctr-boundaries.json?v=' + ver);
    const d = r.ok ? await r.json() : null;
    const map = (d && d.airfields && typeof d.airfields === 'object') ? d.airfields : {};
    const up = (arr) => (Array.isArray(arr) ? arr : [])
      .map(p => String(p || '').trim().toUpperCase()).filter(Boolean);
    const out = {};
    for (const [icao, v] of Object.entries(map)) {
      // v1 shipped a bare array of boundary points; v2 splits inside/boundary. Both read.
      out[String(icao).toUpperCase()] = Array.isArray(v)
        ? { clockStartsAt: up(v), inside: [] }
        : { clockStartsAt: up(v && v.clockStartsAt), inside: up(v && v.inside) };
    }
    ctrBoundaries = out;
  } catch (e) {
    ctrBoundaries = {};             // absent or unreadable: every clock starts at the field
  }
  // A route drawn before this fetch landed was memoised against a null boundary set --
  // without this reset the repaint below hits that stale "no CTR anywhere" memo forever.
  _ctrLegMemo = { sig: null, inside: null };
  _ctrDerived = false;      // boundary data changed — allow one fresh re-derivation from the graph
  if (typeof scheduleDraw === 'function') scheduleDraw();
  return ctrBoundaries;
}
// Most "inside the CTR" points are already implied by the route graph: they are the
// reporting points the published corridor passes through between the field and its exit
// point. Deriving them means the hand-written list only has to carry what no corridor
// traverses (Haifa's KRYON and AFFEK), and it self-corrects as the graph grows -- LLIB's
// AMNON and Haifa's GALIM were both missing from the hand list and both fall out of this.
async function ctrDeriveInsideFromGraph() {
  if (!ctrBoundaries || typeof fplGraphChain !== 'function') return;
  let graph = null;
  try {
    graph = (typeof fplLoadRouteGraph === 'function') ? await fplLoadRouteGraph() : null;
  } catch (e) { graph = null; }
  if (!graph) return false;
  for (const rec of Object.values(ctrBoundaries)) {
    rec._derived = [];
  }
  for (const [icao, rec] of Object.entries(ctrBoundaries)) {
    if (!graph.nodes || !graph.nodes[icao]) continue;
    const found = new Set();
    for (const exit of rec.clockStartsAt || []) {
      if (!graph.nodes[exit]) continue;
      // Both directions, keep the SHORTER: a one-way boundary point (Herzliya's KNTRY,
      // arrival only) makes the other direction wrap the whole corridor loop, and taking
      // its intermediates would mark half the coastal route as "inside the CTR" -- which
      // is exactly what happened. The genuine field<->boundary hop is the short one.
      let a = null, b = null;
      try { a = fplGraphChain(graph, icao, exit, {}); } catch (e) { a = null; }
      try { b = fplGraphChain(graph, exit, icao, {}); } catch (e) { b = null; }
      const chain = (a && b) ? (a.length <= b.length ? a : b) : (a || b);
      if (!chain) continue;
      for (const n of chain.slice(1, -1)) found.add(n);
    }
    rec._derived = [...found];
  }
  _ctrLegMemo = { sig: null, inside: null };   // derived points may change the answer
  if (typeof scheduleDraw === 'function') scheduleDraw();
  return true;
}
// Every point inside a field's CTR: the hand-written list plus what the corridors imply.
// The derivation needs the route graph -- 236 KB that most sessions never open -- so it is
// kicked off on FIRST USE (a route touching a listed field) rather than at boot, where it
// added a fetch and a parse to every startup. Until it lands, the hand-written list stands
// on its own; the derived points appear on the next repaint.
function ctrInsidePoints(rec) {
  if (!rec) return [];
  _ctrKickDerive();
  return (rec.inside || []).concat(rec._derived || []);
}
// Retryable: a failed graph fetch (offline start) must not disable derivation for the
// whole session -- the hand list works meanwhile, and a later use tries again. The retry
// is time-gated: legInsideCtr calls this on every frame of a CTR-touching route, and
// re-fetching a dead network per frame would spin. (_ctrDeriveNextTry / _ctrDerived /
// _ctrDerivePromise are declared with the rest of the CTR state, above loadCtrBoundaries.)
function _ctrKickDerive() {
  if (_ctrDerivePromise || typeof fplGraphChain !== 'function') return;
  if (_ctrDerived) return;            // already derived for this boundary load — wait for reload
  if (Date.now() < _ctrDeriveNextTry) return;
  _ctrDerivePromise = ctrDeriveInsideFromGraph().then(ok => {
    _ctrDerivePromise = null;         // always clear so a later chart reload can re-derive
    if (ok === true) { _ctrDerived = true; }
    else { _ctrDeriveNextTry = Date.now() + 30000; }
  });
}
// Every name that belongs to a field's CTR: the field itself, the points inside it (listed
// or inherited from the corridors), and its exit points -- the exit is still inside, the
// clock starts on the leg LEAVING it.
function ctrNameSet(icao) {
  const rec = icao && ctrBoundaries && ctrBoundaries[icao];
  if (!rec) return null;
  const set = new Set([icao]);
  for (const n of ctrInsidePoints(rec)) set.add(n);
  for (const n of (rec.clockStartsAt || [])) set.add(n);
  return set;
}
function ctrFieldSetAt(idx) {
  if (ctrBoundaries === null) { loadCtrBoundaries(); return null; }
  const wp = state.waypoints[idx];
  const nm = (wp && wp.name) ? String(wp.name).trim().toUpperCase() : '';
  return nm ? ctrNameSet(nm) : null;
}
// Is leg i flown inside a CTR? By NAME, and CONTIGUOUSLY with the field: the prefix of
// legs from the departure field while every waypoint stays in its CTR's name set, and the
// suffix into the destination field likewise. Contiguity is the CTR's physical reality --
// a mid-route leg that happens to run between two of the departure field's boundary
// points (SFAIM -> BAZRA on a coastal transit long after exit) is ordinary route time,
// and without this it silently vanished from the clock and the totals.
// Memoised per route signature: three callers per leg per draw frame were rebuilding the
// name sets from scratch each time.
var _ctrLegMemo = { sig: null, inside: null };
function _ctrRouteSig() {
  const wps = (state && state.waypoints) || [];
  let sig = wps.length + ':';
  for (const w of wps) sig += (w.name || '') + '|';
  return sig;
}
function legInsideCtr(i) {
  if (!state || !Array.isArray(state.waypoints) || state.waypoints.length < 2) return false;
  const sig = _ctrRouteSig();
  if (_ctrLegMemo.sig !== sig) {
    const n = state.waypoints.length;
    const inside = new Array(Math.max(0, n - 1)).fill(false);
    const nameAt = (k) => (state.waypoints[k].name || '').toString().trim().toUpperCase();
    const dep = ctrFieldSetAt(0);
    if (dep) {
      for (let k = 0; k + 1 < n; k++) {
        if (dep.has(nameAt(k)) && dep.has(nameAt(k + 1))) inside[k] = true;
        else break;                                    // contiguity: stop at the first exit
      }
    }
    const arr = ctrFieldSetAt(n - 1);
    if (arr) {
      for (let k = n - 2; k >= 0; k--) {
        if (arr.has(nameAt(k)) && arr.has(nameAt(k + 1))) inside[k] = true;
        else break;
      }
    }
    _ctrLegMemo = { sig, inside, touchesCtr: !!(dep || arr) };
  }
  // The memo hides ctrInsidePoints (the derivation trigger) from later frames, so a
  // derivation that failed once (offline start) would never retry while the route sits
  // unchanged. Kick it here on CTR-touching routes; it self-throttles.
  if (_ctrLegMemo.touchesCtr) _ctrKickDerive();
  return !!_ctrLegMemo.inside[i];
}

// ...and the same for the leg's DRIFT LINES -- the dashed pair fanning out at the tuned
// drift angle. Same reasoning as the kite: on a busy chart several legs' cones overlap into
// noise, and the pilot wants that leg's cone gone without losing the leg. The global drift
// toggle still governs everything (this can only hide a cone the toolbar is already
// drawing), the kite keeps its usual offset so hiding the cone does not shift it, and the
// flight plan and every computed value are untouched.
function legDriftHidden(leg) {
  return !!(leg && leg.hideDrift);
}
// Effective visibility of one leg's drift cone. The per-leg override is symmetric now:
// hideDrift beats a global ON (declutter one leg), and showDrift beats a global OFF (bring
// one leg's cone back on an otherwise clean map). The global used to be a hard ceiling,
// which made the inspector's "Show drift lines" button a no-op whenever the toolbar toggle
// was off -- a control that does nothing teaches the pilot it is broken.
function legDriftVisible(leg, globalOn, i) {
  if (leg && leg.hideDrift) return false;
  if (leg && leg.showDrift) return true;
  // Inside the departure field's CTR the leg is flown on the field's procedure: its drift
  // cone is noise over the busiest part of the chart, so it is off unless asked for.
  if (Number.isInteger(i) && typeof legInsideCtr === 'function' && legInsideCtr(i)) {
    return false;
  }
  return !!globalOn;
}
// Effective nav-kite visibility, same rules: an explicit hide wins, an explicit show wins
// next, and a leg inside the departure CTR is hidden by default.
function legKiteVisible(i, leg) {
  if (leg && leg.hideKite) return false;
  if (leg && leg.showKite) return true;
  return !(typeof legInsideCtr === 'function' && legInsideCtr(i));
}

// A PR preview may SHARE a big static asset directory with the deployed root instead of
// carrying its own copy: every preview used to ship ~12 MB of chart-overlay imagery it had
// not changed, and with several PRs open that pushed one Pages artifact near 300 MB, past
// what Pages can publish inside the deploy action's (non-configurable) ceiling.
//
// The build omits a directory only when the branch has not touched it, and lists what it
// omitted in window.__navPreviewSharedDirs. So a branch that DOES edit an overlay still
// previews its own images -- the saving is only ever taken where there is nothing to see.
//
// Filesystem links cannot do this job: actions/upload-pages-artifact packs with
// `tar --dereference --hard-dereference`, which turns both soft and hard links back into
// full copies, and Pages does not serve through symlinks either. Hence a URL-level
// indirection, the same trick plateBase() uses for the byop plate set.
function navPreviewSharesDir(dir) {
  const shared = (typeof window !== 'undefined' && window.__navPreviewSharedDirs) || null;
  return !!(shared && shared.indexOf(dir) >= 0);
}

// Base URL for a static asset directory: this document's own copy, unless the build told us
// this preview shares the root's.
function navAssetBase(dir) {
  const here = new URL(dir + '/', document.baseURI).href;
  if (!navPreviewSharesDir(dir)) return here;
  // Strip the preview suffix exactly as plateBase() does -- `branch/.+` so a branch name
  // containing a slash strips fully.
  const u = new URL(here);
  u.pathname = u.pathname.replace(/[^/]*\/$/, '').replace(/(staging|pr\/[^/]+|branch\/.+)\/$/, '') + dir + '/';
  return u.href;
}

// The reference VOR was set from four places -- the toolbar picker, the VOR inspector's
// "use as reference" button, and two selects in the flight plan -- each with its own copy of
// "assign, persist, sync the other select, redraw". They drifted: only some reset the
// inspector-only override, and none dealt with the coverage ring's first precedence, so
// clearing the reference from a selected station's own inspector left its ring on the map
// until the inspector was closed. One setter now owns the whole transition.
var vorRingSuppressIdent = null;   // station the pilot un-referenced while it was selected

function setReferenceVor(ident) {
  const next = ident || null;
  // One station is at most one reference: taking it as VOR 1 releases it from VOR 2, so the two
  // never read the same radial/DME. Clearing (next=null) never collides. Guarded so null -> null
  // cannot recurse.
  if (next && typeof window.vorRef2 === 'string' && window.vorRef2 === next
      && typeof setReferenceVor2 === 'function') setReferenceVor2(null);
  window.vorRef = next;
  try {
    if (next) localStorage.setItem('navaid.vorRef', next);
    else localStorage.removeItem('navaid.vorRef');
  } catch (e) { /* storage unavailable */ }
  // An explicit reference choice ends any inspector-only override.
  if (typeof resetInspectorVorRef === 'function') resetInspectorVorRef();
  // The ring rings the SELECTED station first, which is what a pilot asks for by tapping
  // one. But clearing the reference on that same station is the pilot saying "not this one",
  // so its selection ring goes too -- otherwise the button appears to do nothing.
  const selIdent = (typeof state !== 'undefined' && state.selected &&
    state.selected.type === 'vor' && typeof vors !== 'undefined' && vors[state.selected.index])
    ? vors[state.selected.index].ident : null;
  window.vorRingSuppressIdent = (!next && selIdent) ? selIdent : null;
  // Keep every picker showing the same answer.
  for (const id of ['vor-ref-select', 'fp-vor-select']) {
    const el = document.getElementById(id);
    if (el) el.value = next || '';
  }
  // A reference is something Clear map removes, so its dim ("already empty") follows it.
  if (typeof window.refreshEditColumn === 'function') window.refreshEditColumn();
  return next;
}

// VOR2's setter. Like VOR1's but for the second slot: it has no inspector-only override to
// reset, and it suppresses the SELECTED station's ring the same way when the pilot clears VOR 2
// on that station -- so the purple ring draws and clears on the press, matching VOR 1.
function setReferenceVor2(ident) {
  const next = ident || null;
  // Same invariant the other way: taking a station as VOR 2 releases it from VOR 1.
  if (next && typeof window.vorRef === 'string' && window.vorRef === next
      && typeof setReferenceVor === 'function') setReferenceVor(null);
  window.vorRef2 = next;
  try {
    if (next) localStorage.setItem('navaid.vorRef2', next);
    else localStorage.removeItem('navaid.vorRef2');
  } catch (e) { /* storage unavailable */ }
  // Clearing VOR 2 on the station whose inspector is open means "not this one": suppress its
  // selection ring too, or the button looks like it did nothing (the ring lingered as a
  // plain selection ring). Same rule as setReferenceVor.
  const selIdent = (typeof state !== 'undefined' && state.selected &&
    state.selected.type === 'vor' && typeof vors !== 'undefined' && vors[state.selected.index])
    ? vors[state.selected.index].ident : null;
  window.vorRingSuppressIdent = (!next && selIdent) ? selIdent : null;
  for (const id of ['vor-ref-select-2', 'fp-vor-select-2']) {
    const el = document.getElementById(id);
    if (el) el.value = next || '';
  }
  // A reference is something Clear map removes, so its dim ("already empty") follows it.
  if (typeof window.refreshEditColumn === 'function') window.refreshEditColumn();
  return next;
}

// Is the selected station's ring suppressed? Answering also EXPIRES the suppression, which
// is the whole point: it is scoped to the one selection the pilot cleared the reference on,
// not to the ident for the rest of the session. Without the expiry, NAT -> clear -> select
// BGN -> select NAT again left NAT permanently un-ringable, because the value was only ever
// reset by setting another non-empty reference. Selection moving anywhere else (or nowhere)
// ends it. Called from draw(), so "the selection changed" needs no hook on all ~50 sites
// that assign state.selected.
function vorRingSuppressed(selectedIdent) {
  if (typeof vorRingSuppressIdent !== 'string' || !vorRingSuppressIdent) return false;
  if (selectedIdent && selectedIdent === vorRingSuppressIdent) return true;
  window.vorRingSuppressIdent = null;             // selection left the station -- expired
  return false;
}

// One escaper for every file NavAid writes: GPX, KML, PLN, the printable flight plan, the
// route editor's panels. There were six local copies with four different character sets --
// some escaped quotes, some did not -- and the ones that did not were a line's edit away from
// a name with a quote in it breaking out of an attribute (PLN's ATCWaypoint id, the printed
// plan's dir="ltr" spans). Escaping the full set everywhere costs nothing: &quot; and &#39;
// are valid in XML and HTML text as well as in attributes, and render as the character.
const XML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
function escapeXml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => XML_ESCAPES[c]);
}
if (typeof window !== 'undefined') window.escapeXml = escapeXml;

function navLangPosKey(base) {
  const lang = (document.documentElement && document.documentElement.lang === 'he') ? 'he' : 'en';
  return base + '.' + lang;
}
// Read a position, adopting a pre-split blob. Positions used to be stored under the
// bare key for both languages; splitting them per language would otherwise discard
// every spot the pilot had already dragged (legend, clock, inspector, toolbar,
// tuning panel, flight plan) and snap each panel back to its default. On the first
// read we inherit the legacy value into this language's key. The legacy key is left
// in place so the other language inherits it too, once.
function navLangPosRead(base) {
  try {
    const scoped = localStorage.getItem(navLangPosKey(base));
    if (scoped !== null) return scoped;
    const legacy = localStorage.getItem(base);
    if (legacy === null) return null;
    localStorage.setItem(navLangPosKey(base), legacy);
    return legacy;
  } catch (e) { return null; }   // storage unavailable
}

// --- NOTAM decoder ---------------------------------------------------
// NOTAMs are terse: a 4-letter ICAO Q-code (subject + condition) plus a free
// text body packed with standard abbreviations. decodeNotam() turns that into
// a plain-English line + an expanded body; the modal keeps a Raw toggle for the
// original. Source: ICAO Annex 15 / Doc 8126 NOTAM Code (subset covering the
// codes the Israel FIR feed emits, plus common extras).
const NOTAM_SUBJ = {            // Q-code letters 2-3 (subject)
  AC: 'Class B/C/D/E surface area', AD: 'Air defense identification zone (ADIZ)',
  AE: 'Control area (CTA)', AF: 'Flight information region (FIR)',
  AH: 'Upper control area (UTA)', AN: 'Area navigation (RNAV) route',
  AP: 'Reporting point', AR: 'ATS route', AT: 'Terminal control area (TMA)',
  AU: 'Upper flight information region (UIR)', AX: 'Intersection',
  AZ: 'Aerodrome traffic zone (ATZ)',
  CA: 'Air/ground facility', CE: 'En-route surveillance radar',
  CG: 'Ground controlled approach (GCA)', CM: 'Surface movement radar',
  CP: 'Precision approach radar (PAR)', CS: 'Secondary surveillance radar (SSR)',
  CT: 'Terminal area radar',
  FA: 'Aerodrome', FF: 'Fire fighting & rescue', FM: 'Meteorological service',
  FP: 'Heliport', FU: 'Fuel availability',
  IC: 'ILS', IG: 'ILS glide path', IL: 'ILS localizer',
  IS: 'ILS Category I', IT: 'ILS Category II', IU: 'ILS Category III',
  LA: 'Approach lighting system', LB: 'Aerodrome beacon',
  LC: 'Runway centre-line lights', LP: 'Precision approach path indicator (PAPI)',
  LT: 'Visual approach slope indicator (VASIS)',
  MA: 'Movement area', MK: 'Parking area', MP: 'Aircraft stands',
  MR: 'Runway', MT: 'Threshold', MX: 'Taxiway',
  NA: 'All radio nav aids', NB: 'Non-directional beacon (NDB)', ND: 'DME',
  NM: 'VOR/DME', NN: 'TACAN', NV: 'VOR', NX: 'Direction-finding station',
  OA: 'Aeronautical information service (AIS)', OB: 'Obstacle',
  OE: 'Aircraft entry requirements', OR: 'Rescue coordination centre',
  PA: 'Standard instrument arrival (STAR)', PD: 'Standard instrument departure (SID)',
  PH: 'Holding procedure', PI: 'Instrument approach procedure',
  PL: 'Flight-plan processing', PM: 'Aerodrome operating minima',
  PR: 'Radio failure procedure', PT: 'Transition altitude/level',
  PU: 'Missed approach procedure',
  RA: 'Airspace reservation', RD: 'Danger area', RM: 'Military operating area',
  RP: 'Prohibited area', RR: 'Restricted area', RT: 'Temporary restricted area',
  SA: 'Automatic terminal information service (ATIS)', SB: 'ATS reporting office',
  SC: 'Area control centre (ACC)', SE: 'Flight information service (FIS)',
  SF: 'Aerodrome flight information service (AFIS)', SP: 'Approach control',
  SS: 'Flight service station', ST: 'Aerodrome control tower (TWR)',
  SV: 'VOLMET broadcast',
  WA: 'Air display', WB: 'Aerobatics', WC: 'Captive balloon or kite',
  WD: 'Demolition of explosives', WE: 'Military exercise', WF: 'Air refuelling',
  WG: 'Glider flying', WJ: 'Banner/target towing', WL: 'Free balloon ascent',
  WM: 'Missile/gun/rocket firing', WP: 'Parachute jumping exercise (PJE)',
  WR: 'Radioactive/toxic materials release', WS: 'Burning or blowing gas',
  WT: 'Mass aircraft movement', WU: 'Unmanned aircraft (UAS/drone) activity',
  WV: 'Formation flight', WW: 'Significant volcanic activity', WZ: 'Model flying',
  GA: 'GNSS (aerodrome-specific)', GW: 'GNSS (area-wide)',
  KK: 'Checklist',
};
const NOTAM_COND = {            // Q-code letters 4-5 (condition/status)
  AC: 'withdrawn for maintenance', AD: 'available for daytime ops',
  AF: 'flight-checked, reliable', AH: 'hours of service changed',
  AK: 'resumed normal ops', AL: 'operative with published limitations',
  AM: 'military ops only', AN: 'available for night ops', AO: 'operational',
  AP: 'available, prior permission required', AR: 'available on request',
  AS: 'unserviceable', AU: 'not available', AW: 'withdrawn',
  CA: 'activated', CC: 'completed', CD: 'deactivated', CE: 'erected',
  CF: 'frequency changed', CG: 'downgraded', CH: 'changed',
  CI: 'identification/call-sign changed', CL: 'realigned', CM: 'displaced',
  CN: 'cancelled', CO: 'operating', CP: 'operating on reduced power',
  CR: 'temporarily replaced', CS: 'installed', CT: 'on test — do not use',
  HW: 'work in progress', HV: 'work completed', HX: 'concentration of birds',
  LC: 'closed', LD: 'unsafe', LI: 'closed to IFR', LL: 'usable (length/width)',
  LN: 'closed at night', LP: 'prohibited', LR: 'restricted to runways/taxiways',
  LS: 'subject to interruption', LT: 'limited to', LV: 'closed to VFR',
  LW: 'will take place', LX: 'operating — caution advised',
  TT: 'trigger NOTAM (AIP amendment)',
  KK: 'checklist',
  XX: 'plain language (see text)',
};
const NOTAM_ABBR = {
  // ACT: ICAO Doc 8400 defines it as the adjective "active" — the most common
  // usage in this feed ("METZADA ACT FM 8000FT", "LZ ACT", "GLD ACT AVBL").
  ACFT: 'aircraft', ACT: 'active', ADZ: 'advised', AGL: 'above ground level',
  ALT: 'altitude', AMSL: 'above mean sea level', APCH: 'approach', APRX: 'approximately',
  ARP: 'aerodrome reference point', ATC: 'air traffic control', AUTH: 'authorized',
  AVBL: 'available', AWY: 'airway', BLW: 'below', BTN: 'between', CTC: 'contact',
  CLSD: 'closed', CTN: 'caution', DEP: 'departure', DRG: 'during', EXC: 'except',
  FIR: 'flight information region', FLW: 'following', FM: 'from', FREQ: 'frequency',
  FT: 'feet', GND: 'ground', HGT: 'height', HOL: 'holiday', HR: 'hours',
  LMT: 'local mean time', MAX: 'maximum', MNM: 'minimum', NM: 'nautical miles',
  OPS: 'operations', PJE: 'parachute jumping exercise', PPR: 'prior permission required',
  PSN: 'position', RTE: 'route', RWY: 'runway', SR: 'sunrise', SS: 'sunset',
  TFC: 'traffic', TWR: 'tower', UAS: 'unmanned aircraft system',
  UAV: 'unmanned aerial vehicle', VOR: 'VOR', WEF: 'with effect from', WI: 'within',
  WIP: 'work in progress', WX: 'weather', CHG: 'changed', REF: 'reference',
  AIP: 'AIP', AIC: 'AIC', DOM: 'domestic', REESTABLISHED: 'reestablished',
  MON: 'Monday', TUE: 'Tuesday', WED: 'Wednesday', THU: 'Thursday', FRI: 'Friday',
  SAT: 'Saturday', SUN: 'Sunday', DLY: 'daily',
  // Extra abbreviations seen in the Israel FIR feed (ICAO Doc 8400 subset).
  // NB: AD, ENR, GEN are deliberately NOT expanded — they double as ICAO AIP
  // part identifiers ("PART ENR 5.1", "PAGE AD-2-LLBG", "PART GEN 3.1") in
  // trigger/amendment NOTAMs, where expanding them corrupts the citation.
  FLT: 'flight', NR: 'number', AMDT: 'amendment',
  OPR: 'operated by', HEL: 'helicopter', TRG: 'training', CTR: 'control zone',
  TWY: 'taxiway', TKOF: 'take-off', TKOFF: 'take-off', TEMPO: 'temporary',
  ARO: 'ATS reporting office', APN: 'apron', FPL: 'flight plan', LDG: 'landing',
  FMP: 'flow management position', MAINT: 'maintenance',
  IFR: 'instrument flight rules', VFR: 'visual flight rules', CVFR: 'controlled VFR',
  IAF: 'initial approach fix', ATS: 'air traffic services',
  OBST: 'obstacle', COORD: 'coordinates', COOR: 'coordinates', XNG: 'crossing',
  THR: 'threshold', ARR: 'arrival', PAX: 'passengers', GLD: 'glider',
  COMM: 'communications', INTL: 'international', AFS: 'aeronautical fixed service',
  EQPT: 'equipment', LGT: 'lighting', NAV: 'navigation', EMERG: 'emergency',
  INFO: 'information', MIL: 'military', PARA: 'paragraph',
  PCR: 'pavement classification rating', SKED: 'scheduled', PSNS: 'positions',
  IAA: 'Israel Airports Authority', CAAI: 'Civil Aviation Authority of Israel',
  IDF: 'Israel Defense Forces',
  NE: 'north-east', NW: 'north-west', SE: 'south-east', SW: 'south-west',
  NB: 'northbound', SB: 'southbound', EB: 'eastbound', WB: 'westbound',
  // Round 2, from a frequency analysis of the live feed (2026-08). Three kinds:
  // real abbreviations that were missing, feed typos mapped to their word, and
  // plain-English words the source shouts in caps -- mapped to lowercase so the
  // decoded text stops mixing cases mid-sentence. Identifiers (waypoints, bubble
  // codes, place names) are deliberately absent and stay uppercase.
  EXER: 'exercise', SER: 'service', INT: 'intersection', TYP: 'type',
  CTL: 'control', ADC: 'aerodrome chart', AIS: 'aeronautical information service',
  MEDEVAC: 'medical evacuation', IDENT: 'identification',
  BOUNDRAY: 'boundary', BOUNDARY: 'boundary', MAINTANING: 'maintaining',
  ISRAEL: 'Israel', LEBANON: 'Lebanon', JORDAN: 'Jordan', GAZA: 'Gaza',
  SYRIA: 'Syria', EGYPT: 'Egypt',
  // No MAY: in NOTAMs it is overwhelmingly the permission modal ("PILOTS MAY CTC
  // TWR"), and one key cannot serve both it and the month. Dates keep their MAY.
  JAN: 'January', FEB: 'February', MAR: 'March', APR: 'April',
  JUN: 'June', JUL: 'July', AUG: 'August', SEP: 'September', OCT: 'October',
  NOV: 'November', DEC: 'December',
  AN: 'an', AT: 'at', ON: 'on', TO: 'to', UP: 'up', OF: 'of', OR: 'or', BY: 'by',
  IN: 'in', THE: 'the', AND: 'and', ALL: 'all', NOT: 'not', FOR: 'for',
  TWO: 'two', WAY: 'way', VIA: 'via', DUE: 'due', WILL: 'will', TAKE: 'take',
  PLACE: 'place', AREA: 'area', ROAD: 'road', ONLY: 'only', WITH: 'with',
  SHALL: 'shall', RADIUS: 'radius', RADIO: 'radio', PILOT: 'pilot',
  PHONE: 'phone', ENTRY: 'entry', EXIT: 'exit', STRIP: 'strip', STAND: 'stand',
  ADDED: 'added', NIL: 'nil', CHART: 'chart', CHARTS: 'charts', CRANE: 'crane',
  BALLOON: 'balloon', CAPTIVE: 'captive', ERECTED: 'erected', SPOKEN: 'spoken',
  UPDATED: 'updated', TRIGGER: 'trigger', CLOSURE: 'closure', CONTACT: 'contact',
  POLICE: 'police', AIR: 'air', CASE: 'case', BOARD: 'board', YEAR: 'year',
  TIME: 'time', LOCAL: 'local', FUEL: 'fuel', OVER: 'over', MAKE: 'make',
  NORTH: 'north', SOUTH: 'south', EAST: 'east', WEST: 'west',
  CENTERED: 'centered', INCLUDING: 'including', PROHIBITED: 'prohibited',
  WITHDRAWN: 'withdrawn', RESTRICTIONS: 'restrictions',
  FIREFIGHTING: 'firefighting', AGRICULTURE: 'agriculture', DISPLAY: 'display',
  AIRSPACE: 'airspace', AIRBORNE: 'airborne', GLIDERS: 'gliders',
  APPROVED: 'approved', LANGUAGE: 'language', DIFFERENCES: 'differences',
  REGULATION: 'regulation', DAYLIGHT: 'daylight', SAVING: 'saving',
  REQUIRES: 'requires', TRANSPONDER: 'transponder', OPERATING: 'operating',
  CIRCUIT: 'circuit', FLYPAST: 'flypast', REFUELING: 'refuelling',
  ENGINE: 'engine', JUNCTION: 'junction', HELIPAD: 'helipad',
  ESTABLISHED: 'established', AIRCRAFT: 'aircraft', AIRSTRIP: 'airstrip',
  DEPARTING: 'departing', BIDIRECTIONAL: 'bidirectional',
};
// Nouns that turn a following 1-2 digit number into a DESIGNATOR rather than a
// day-of-month ("runway 27", "taxiway 3"). Used by the MAY disambiguation below;
// both the expanded word and the raw code are listed because the abbreviation pass
// runs first but does not carry every one of these.
const NOTAM_DESIGNATOR_NOUN =
  /\b(?:runway|taxiway|route|frequency|apron|stand|helipad|helicopter|RWY|RWYS|TWY|TWYS|RTE|FREQ|VOR|NDB|ILS|GATE|BAY|PAD)\s*$/i;
// Expand the standard abbreviations in a NOTAM body, tidying the source's
// 3-space wrap indentation. Coordinate tokens (digits+N/E/S/W) carry no word
// boundary around their letters, so they pass through untouched.
function expandNotamAbbr(s) {
  let out = String(s == null ? '' : s).replace(/\r/g, '');
  out = out.split('\n').map(l => l.trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  // Up to 13 letters: the table now carries whole words (BIDIRECTIONAL) alongside the
  // abbreviations. Only table entries are replaced, so identifiers of any length pass.
  out = out.replace(/\b[A-Z]{2,13}\b/g, m => NOTAM_ABBR[m] || m);
  // MAY is the one token the table cannot carry: modal verb in prose, month in dates.
  // A real day-of-month or year marks the date use ("15 MAY 2027", "MAY 2027");
  // everything else is the modal and reads lowercase like the rest.
  //
  // The day check is not just "a digit before MAY": RWY and FREQ numbers routinely sit
  // right before it ("RWY 09/27 MAY BE CLOSED", "FREQ 118.3 MAY CHANGE") and read as a
  // 1-2 digit day at a glance -- a real day needs a clean boundary in front of it (not
  // the tail of a runway pair or a frequency). Two alternatives, tried in order: a
  // clean day + MAY (always a date, whether or not a year follows), or bare MAY with
  // an optional trailing year. A single adjacent optional-digit group doesn't work here
  // -- for a genuine 2-digit day ("15 MAY") the group happily eats the day's own first
  // digit as "the preceding character", so the day looks unbounded and gets misread as
  // the modal ("15 may"). Splitting into two alternatives keeps the day's digits and
  // its boundary check from ever competing over the same character.
  out = out.replace(/(?:(?:^|[^\d./])(\d{1,2})\s+MAY\b(?:\s+\d{4}\b)?|\bMAY\b(\s+\d{4}\b)?)/g,
    (m, day, bareYear, offset, str) => {
      if (bareYear) return m;           // "MAY 2027" — definitely a month name
      if (day) {
        // A bare 1-2 digit number precedes MAY. Slashes and dots are already excluded
        // above, so "RWY 09/27" and "FREQ 118.3" never reach here -- but a SINGLE
        // runway ("RWY 27 MAY BE CLSD") does, and it is not a date.
        //
        // Decided by what comes BEFORE the number, not after MAY: a facility noun
        // ("runway 27", "taxiway 3") makes the number a designator, so MAY is the modal.
        // Anything else leaves it a day-of-month. Looking AFTER instead -- treating a
        // following BE/NOT as the modal marker -- cannot work, because a date takes the
        // same predicates ("WEF 27 MAY NOT AVBL" is the 27th of May, "08 MAY BE CLSD"
        // likewise) and those got their month wrongly lowercased.
        //
        // The abbreviation pass above already ran, so the nouns are matched in their
        // EXPANDED form; the raw codes stay listed for anything the table does not carry.
        const before = str.slice(0, offset + m.search(/\d/));
        if (NOTAM_DESIGNATOR_NOUN.test(before)) return m.replace('MAY', 'may');
        return m;                       // plain day-of-month → month name
      }
      return 'may';                     // bare MAY with no context → modal verb
    });
  // Sentence-case what the lowercase mapping produced: a sentence that begins with an
  // expanded word ("an area at...") gets its capital back. Only at the start of the
  // text or after a sentence ender -- the feed hard-wraps mid-sentence, so a bare
  // newline is NOT a sentence boundary ([.!?]\s+ already covers ".\n").
  return out.replace(/(^|[.!?]\s+)([a-z])/g, (m, a, b) => a + b.toUpperCase());
}
function decodeNotam(n) {
  if (!n || typeof n !== 'object') return '';
  const t = String(n.type || '').toUpperCase();
  let head = '';
  if (t.length === 4) {
    const subj = NOTAM_SUBJ[t.slice(0, 2)];
    const cond = NOTAM_COND[t.slice(2)];
    if (subj || cond) head = [subj, cond].filter(Boolean).join(' — ');
  }
  const body = expandNotamAbbr(n.text || '');
  return (head ? head + '\n' : '') + body;
}
// --- end NOTAM decoder -----------------------------------------------

// Strip a trailing "MHz" unit from a frequency string → "121.70 MHz" → "121.70".
function freqClean(s) { return String(s == null ? '' : s).replace(/\s*MHz\s*$/i, '').trim(); }
// Per-leg comm-frequency sources along the route, sorted by waypoint index:
// each airfield's primary radio frequency (active from the leg departing it)
// plus each comm-change note (which overrides at its waypoint). Used by the
// flight-plan + printed-plan Freq column.
function routeFreqSources() {
  const out = [];
  const wps = state.waypoints || [];
  const legCount = (state.legs || []).length;
  // The DEPARTURE airfield (first waypoint) contributes its frequency on the
  // first leg; airfields merely passed overhead mid-route do not.
  if (wps.length) {
    const af = typeof airfieldAtWaypoint === 'function' ? airfieldAtWaypoint(wps[0]) : null;
    const f = af && typeof airfieldPrimaryText === 'function' ? freqClean(airfieldPrimaryText(af)) : '';
    if (f) out.push({ wpi: 0, freq: f });
  }
  // The DESTINATION airfield (last waypoint) contributes its frequency on the
  // last leg — so if no comm-change switched to it yet, the final leg still
  // shows the arrival airport's freq. A comm-change at the same leg overrides
  // (notes are pushed after, so they sort last in the carry-forward).
  // Only when there IS a later leg to attach it to. On a single-leg route the last leg is
  // also the first, so `legCount - 1` is 0 -- the departure's own index -- and the stable
  // sort below let the destination (pushed second) win it. A local hop then printed the
  // ARRIVAL field's frequency from the moment of departure, which is the one leg where the
  // pilot is certainly still on the departure field's.
  if (legCount > 1) {
    const af = typeof airfieldAtWaypoint === 'function' ? airfieldAtWaypoint(wps[wps.length - 1]) : null;
    const f = af && typeof airfieldPrimaryText === 'function' ? freqClean(airfieldPrimaryText(af)) : '';
    if (f) out.push({ wpi: legCount - 1, freq: f });
  }
  for (const n of (state.notes || [])) {
    if (!n || !n.cc || n.ret) continue;   // the way back's callouts are not this route's
    const wpi = typeof commCalloutWaypointIndex === 'function' ? commCalloutWaypointIndex(n) : -1;
    const f = typeof commNoteFreq === 'function' ? commNoteFreq(n) : (n.freq || '');
    if (wpi >= 0 && f) out.push({ wpi, freq: freqClean(f) });
  }
  // Sort by waypoint; comm-change notes are pushed after airfields so a note at
  // the same waypoint sorts last and wins the carry-forward.
  out.sort((a, b) => a.wpi - b.wpi);
  return out;
}
// Active frequency for leg i: the latest source at or before the leg's start.
function legActiveFreq(i, sources) {
  const src = sources || routeFreqSources();
  let f = '';
  for (const c of src) { if (c.wpi <= i) f = c.freq; else break; }
  return f;
}

// --- editable airfield clearance / ATIS frequencies -------------------
// Clearance/ATIS are stored as compound strings ("Arrival 132.50 MHz /
// Departure 132.80 MHz"). Split them into labelled numeric parts so each can
// be edited; edits are persisted as per-airfield/field/part overrides and the
// display string is rebuilt from the (override-aware) parts.
function parseFreqParts(str) {
  const out = [];
  for (const seg of String(str == null ? '' : str).split('/')) {
    const m = seg.match(/(\d{2,3}(?:\.\d{1,3})?)/);
    if (!m) continue;
    const label = seg.slice(0, m.index).replace(/[^A-Za-z֐-׿ ]+/g, ' ').trim();
    out.push({ label, freq: freqClean(m[1]) });
  }
  return out;
}
function airfieldFreqOverrides() {
  try { return JSON.parse(localStorage.getItem('navaid.airfieldFreqOverrides') || '{}') || {}; }
  catch (e) { return {}; }
}
// A small, important setting must not be lost to a localStorage already full of reclaimable
// cache. On a quota error, drop what can be re-fetched (the gist config cache -- a few KB,
// re-read on the next load) and try once more; if it still will not fit, tell the pilot rather
// than dropping the write in silence. Silence is what made an edited frequency "not stick".
function navSetItemCritical(key, value) {
  try { localStorage.setItem(key, value); return true; }
  catch (e) {
    try { if (typeof GIST_CACHE_KEY === 'string') localStorage.removeItem(GIST_CACHE_KEY); } catch (_) { /* ignore */ }
    try { localStorage.setItem(key, value); return true; }
    catch (_) {
      if (typeof showToast === 'function') {
        showToast((typeof S === 'object' && S && S.errStorageFull)
          || 'Storage is full — delete some saved routes or export them.', { warn: true });
      }
      return false;
    }
  }
}
// --- Storage usage ---------------------------------------------------------
// The browser gives each origin a fixed room for localStorage -- about 5 MB in
// every current browser, and NOT raisable from script. A pilot with a season of
// recordings, or a long-lived install, can fill it; then every auto-save fails
// (navSetItemCritical warns, and evicts the one cache below to make room). The
// Settings > Storage window measures what is used, says what each key holds, and
// clears only the caches the app can rebuild -- never the pilot's own data.
const NAV_STORAGE_BUDGET_BYTES = 5 * 1024 * 1024;    // the de-facto per-origin localStorage cap

// A PR preview is served from the production origin (navaid.supino.org/pr/<n>/) and
// isolates its storage by prefixing every key with "pr-<n>." (.github/preview/pr-store.js).
// localStorage is per origin, so on the LIVE site those prefixed keys from every preview a
// pilot has opened pile up in the same store and never belong to the live app -- this is how
// "many PR previews filled it up" happens. A preview's own view is namespaced, so it does not
// see them; the live site does, and may drop them safely.
function navPreviewLeftoverKey(key) {
  return /^pr-[0-9]+\./.test(key || '');
}
// Keys the app can drop and rebuild without losing anything the pilot owns: the gist
// snapshot of settings/feeds (refetched on the next load), and any PR-preview leftovers.
// Everything else under navaid.* is the pilot's own data (routes, recordings, frequency
// overrides, aircraft, settings) and is never cleared automatically. navSetItemCritical
// evicts the gist cache when a write will not fit.
function navReclaimableKey(key) {
  if (key === (typeof GIST_CACHE_KEY === 'string' ? GIST_CACHE_KEY : 'navaid.gistCache')) return true;
  return navPreviewLeftoverKey(key);
}
// A single localStorage entry's footprint. Browsers store the key and the value as
// UTF-16, so two bytes per code unit is the standard estimate.
function navStorageEntryBytes(key, value) {
  return ((key ? key.length : 0) + (value ? value.length : 0)) * 2;
}
// Which bucket a key falls in, for the window's breakdown. Data-first: anything we
// do not recognise is the pilot's "settings & other", never mislabelled as cache.
function navStorageCategory(key) {
  if (navPreviewLeftoverKey(key)) return 'preview';
  if (key === 'navaid.routes') return 'routes';
  if (key === 'navaid.airfieldFreqOverrides' || key === 'navaid.vorFreqOverrides'
    || key === 'navaid.commFreqOverrides') return 'freqs';
  if (key === 'navaid.aircraft' || key === 'navaid.aircraftProfiles'
    || key === 'navaid.profileVS') return 'aircraft';
  if (key === (typeof GIST_CACHE_KEY === 'string' ? GIST_CACHE_KEY : 'navaid.gistCache')) return 'cache';
  return 'other';
}
// Walk this origin's entries once: the app's own navaid.* keys plus any pr-<n>. preview
// leftovers. Returns total bytes, per-category bytes, and how much is reclaimable. Guarded
// so a browser with storage blocked returns zeroes.
function navStorageUsage() {
  const cats = { routes: 0, freqs: 0, aircraft: 0, cache: 0, preview: 0, other: 0 };
  let total = 0, reclaimable = 0;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || (key.indexOf('navaid.') !== 0 && !navPreviewLeftoverKey(key))) continue;
      const bytes = navStorageEntryBytes(key, localStorage.getItem(key));
      total += bytes;
      cats[navStorageCategory(key)] += bytes;
      if (navReclaimableKey(key)) reclaimable += bytes;
    }
  } catch (e) { /* storage unavailable -> zeroes */ }
  return { total: total, cats: cats, reclaimable: reclaimable, budget: NAV_STORAGE_BUDGET_BYTES };
}
// Drop the rebuildable cache keys and report how many bytes were freed. Only keys
// navReclaimableKey() approves are removed, so the pilot's data is never at risk.
function navClearReclaimable() {
  let freed = 0;
  try {
    const kill = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && navReclaimableKey(key)) {
        freed += navStorageEntryBytes(key, localStorage.getItem(key));
        kill.push(key);
      }
    }
    kill.forEach(k => { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } });
  } catch (e) { /* storage unavailable */ }
  return freed;
}
// Human size for the window and toasts: "0 B", "812 KB", "1.2 MB".
function navStorageFmtBytes(b) {
  b = Math.max(0, Math.round(b || 0));
  if (b < 1024) return b + ' B';
  if (b < 1024 * 1024) return Math.round(b / 1024) + ' KB';
  return (Math.round(b / (1024 * 1024) * 10) / 10) + ' MB';
}

// Settings > Memory: what the running app holds in RAM right now -- the live JS heap where the
// browser reports it, and the counts of the things actually loaded (route, flown track, nav
// overlays). Separate from Storage, which measures what is SAVED on the device; a pilot who
// hits a slow or crashing app wants the live picture, not the saved one.
//
// performance.memory is a non-standard Chrome/Android-WebView extra. iOS WebKit (every iPhone
// and iPad, and our iOS app) does not expose it, so heap.available is false there and the
// window shows a dim "not available on this device" line in its place -- the counts below still
// work everywhere. The figures are the engine's own estimate and move as GC runs; they are a
// gauge, not an audit.
function navMemoryHeap() {
  try {
    const m = (typeof performance !== 'undefined' && performance) ? performance.memory : null;
    if (m && m.jsHeapSizeLimit > 0) {
      return { available: true, used: m.usedJSHeapSize || 0, limit: m.jsHeapSizeLimit };
    }
  } catch (e) { /* no heap readout */ }
  return { available: false, used: 0, limit: 0 };
}
// Total device RAM in GB, when the browser will say (Chrome's navigator.deviceMemory; coarsely
// rounded by the browser for privacy). 0 when unknown -- the window then omits the line.
function navMemoryDeviceGb() {
  try {
    const g = (typeof navigator !== 'undefined') ? navigator.deviceMemory : 0;
    return (typeof g === 'number' && g > 0) ? g : 0;
  } catch (e) { return 0; }
}
// The live counts the window lists. Each reads a global the app keeps in memory; a null or
// missing one (an overlay not loaded yet) counts 0, never throws. These are OBJECT counts, not
// bytes -- "how much is loaded", which is what the heap figure above cannot break down.
function navMemoryCounts() {
  const len = (v) => (Array.isArray(v) ? v.length : 0);
  const g = (typeof window !== 'undefined') ? window : {};
  const st = (typeof state !== 'undefined' && state) ? state : {};
  return {
    waypoints: len(st.waypoints),
    legs: len(st.legs),
    notes: len(st.notes),
    track: len(typeof gpsTrack !== 'undefined' ? gpsTrack : null),
    navwp: len(typeof navWP !== 'undefined' ? navWP : null),
    airfields: len(typeof airfields !== 'undefined' ? airfields : null),
    vors: len(typeof vors !== 'undefined' ? vors : null),
    notams: len(g.notams),
  };
}

function setAirfieldFreqOverride(key, val) {
  const o = airfieldFreqOverrides();
  if (val) o[key] = val; else delete o[key];
  if (NavAid.corrections) NavAid.corrections.airfieldFrequency(key, val);
  return navSetItemCritical('navaid.airfieldFreqOverrides', JSON.stringify(o));
}

// --- user-visible date formatting -------------------------------------
// One setting, navaid.dateFormat, decides how every date the pilot reads is written. Israel's
// civil default is day-first, so 'dmy' (DD/MM/YYYY). Filenames and machine formats (the X-Plane
// FDR header, an <input type=date>'s ISO value) keep their own fixed form and do not call these.
function navDateFormat() {
  try { const v = localStorage.getItem('navaid.dateFormat'); if (v === 'dmy' || v === 'mdy' || v === 'ymd') return v; } catch (e) { /* ignore */ }
  return 'dmy';
}
function fmtDateParts(Y, M, D) {
  const m = String(M).padStart(2, '0'), d = String(D).padStart(2, '0');
  switch (navDateFormat()) {
    case 'mdy': return m + '/' + d + '/' + Y;
    case 'ymd': return Y + '-' + m + '-' + d;
    default:    return d + '/' + m + '/' + Y;
  }
}
// Day and month alone ("03/09"), for stamps whose year is never in doubt: the same order and
// separator as the full date ('ymd' drops to MM-DD).
function fmtDayMonth(M, D, sep) {
  const m = String(M).padStart(2, '0'), d = String(D).padStart(2, '0');
  const f = navDateFormat();
  if (f === 'ymd') return m + (sep || '-') + d;
  return f === 'mdy' ? m + (sep || '/') + d : d + (sep || '/') + m;
}
// A native <input type=date> writes its value the browser's way (mm/dd/yyyy on an English
// Chrome) whatever navaid.dateFormat says (asked: "check all date fields follow settings").
// Wrapped, the value shows the app's way over the field, an empty one shows the pattern, a
// tap still opens the platform picker, and typing a key shows the native field until it blurs
// (not on focus: a dialog that focuses its first field would show the browser's form).
// Returns the wrapper to insert where the input was going to go. A value set from code
// repaints too (the departure date is set from the plan in several places).
function dateFieldShow(input) {
  const wrap = document.createElement('span');
  wrap.className = 'date-field';
  const shown = document.createElement('span');
  shown.className = 'date-field-shown';
  shown.setAttribute('aria-hidden', 'true');
  const paint = () => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(input.value || '');
    shown.textContent = m ? fmtDateParts(m[1], m[2], m[3]) : fmtDateParts('YYYY', 'MM', 'DD');
    shown.classList.toggle('date-field-empty', !m);
  };
  input.addEventListener('change', paint);
  input.addEventListener('input', paint);
  input.addEventListener('click', () => {
    try { if (!input.readOnly && input.showPicker) input.showPicker(); } catch (e) { /* no gesture */ }
  });
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' && e.key !== 'Escape' && !input.readOnly) wrap.classList.add('date-field-typing');
  });
  input.addEventListener('blur', () => wrap.classList.remove('date-field-typing'));
  const proto = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  if (proto && proto.set) {
    Object.defineProperty(input, 'value', { configurable: true,
      get() { return proto.get.call(this); },
      set(v) { proto.set.call(this, v); paint(); } });
  }
  wrap.append(input, shown);
  paint();
  return wrap;
}
function fmtDate(d) {
  const t = (d instanceof Date) ? d : new Date(d);
  if (isNaN(t)) return '';
  return fmtDateParts(t.getFullYear(), t.getMonth() + 1, t.getDate());
}
function fmtDateUtc(d) {
  const t = (d instanceof Date) ? d : new Date(d);
  if (isNaN(t)) return '';
  return fmtDateParts(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}
// A feed's "updated" stamp: the date in the pilot's chosen format, the time in Zulu (aviation
// reads UTC), e.g. 11/11/2026 13:45Z.
function notamStampUtc(d) {
  const t = (d instanceof Date) ? d : new Date(d);
  if (isNaN(t)) return '';
  const hh = String(t.getUTCHours()).padStart(2, '0'), mm = String(t.getUTCMinutes()).padStart(2, '0');
  return fmtDateUtc(t) + ' ' + hh + ':' + mm + 'Z';
}
// Override-aware labelled parts for an airfield field ('clearance' | 'atis').
function airfieldFieldParts(af, field) {
  if (!af || typeof af[field] !== 'string') return [];
  const parts = parseFreqParts(af[field]);
  const ov = airfieldFreqOverrides();
  return parts.map((p, i) => {
    const key = af.name + '|' + field + '|' + i;
    const o = ov[key];
    return { label: p.label, freq: o || p.freq, def: p.freq, key, overridden: !!o && o !== p.freq };
  });
}
// The label half of a comm part ("Arrival", "Departure") is parsed out of the English text
// in airfields.json, so it is data rather than a string key and no i18n scan can see it --
// a Hebrew session read "ATIS Arrival". Translate the ones the dataset actually uses and
// pass anything else through unchanged, so a new label degrades to English instead of
// vanishing.
function commPartLabel(label) {
  const k = String(label || '').trim().toLowerCase();
  if (!k) return '';
  if (k === 'arrival') return S.commArrival || label;
  if (k === 'departure') return S.commDeparture || label;
  return label;
}
// Override-aware display string for an airfield field.
function airfieldFieldText(af, field) {
  const parts = airfieldFieldParts(af, field);
  if (!parts.length) return af && typeof af[field] === 'string' ? af[field].trim() : '';
  return parts.map(p => (p.label ? p.label + ' ' : '') + p.freq + ' MHz').join(' / ');
}

// --- editable VOR frequencies -----------------------------------------
function vorFreqOverrides() {
  try { return JSON.parse(localStorage.getItem('navaid.vorFreqOverrides') || '{}') || {}; }
  catch (e) { return {}; }
}
function setVorFreqOverride(ident, val) {
  const o = vorFreqOverrides();
  if (val) o[ident] = val; else delete o[ident];
  const vor = NavAid.corrections && (vors || []).find(v => v && v.ident === ident);
  if (vor) NavAid.corrections.frequency(ident, 'VOR ' + ident, freqClean(vor.freq), val, () => vorFreqOverrides()[ident]);
  return navSetItemCritical('navaid.vorFreqOverrides', JSON.stringify(o));
}
// Effective (override-aware) frequency for a VOR object.
function vorEffectiveFreq(v) {
  if (!v) return '';
  const def = freqClean(v.freq);
  return (v.ident && vorFreqOverrides()[v.ident]) || def;
}
function toHMS(hours) {
  const tm = hours * 60;
  let m = Math.floor(tm);
  let s = Math.round(((tm - m) * 60) / 5) * 5;
  if (s >= 60) { s -= 60; m++; }
  const h = Math.floor(m / 60);
  m %= 60;
  if (h > 0) return h + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  return m + ':' + String(s).padStart(2, '0');
}

// --- Departure time (ETD), clock-time ETAs and the last landing ------------------------------
// One departure for the whole app: the flight-plan panel's ETD field and the filing dialog's
// departure both read and write this, so the ETAs on the plan are the ones the filed plan
// implies. Local date + local clock, the way a pilot types them (the filing dialog converts
// to UTC the same way, via the device's own time zone). Not synced across devices: it is a
// fact about one flight, not a setting.
const ETD_KEY = 'navaid.etd';
const ETA_ZULU_KEY = 'navaid.etaZulu';
const ETD_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ETD_TIME_RE = /^([01]?[0-9]|2[0-3]):([0-5][0-9])$/;
function etdRead() {
  try {
    const v = JSON.parse(localStorage.getItem(ETD_KEY) || 'null');
    if (v && ETD_DATE_RE.test(String(v.date)) && ETD_TIME_RE.test(String(v.time))) {
      // Snapped on the way out: a departure stored before the quarter-hour lists (10:08) is
      // shown as 10:15, so every reader -- ETAs, the filing dialog -- must use 10:15 too.
      return { date: String(v.date), time: etdQuarter(String(v.time)) };
    }
  } catch (e) { /* unreadable: no departure set */ }
  return null;
}
// An empty or invalid time clears the departure: the ETA column goes back to "--" rather
// than counting from a time nobody entered.
function etdWrite(date, time) {
  try {
    if (ETD_DATE_RE.test(String(date)) && ETD_TIME_RE.test(String(time))) {
      localStorage.setItem(ETD_KEY, JSON.stringify({ date: String(date), time: String(time) }));
    } else {
      localStorage.removeItem(ETD_KEY);
    }
  } catch (e) { /* private mode */ }
}
// A departure left from an earlier day is today's at start-up, same clock time (asked: "date in
// form had 11/11/26, not sure why"). The plan shows the ETD's time only, so a date set weeks ago
// stayed invisible -- and the filing dialog, which takes the plan's ETD, filed it: DOF 261111.
// Only at start-up, never while the pilot works: a date picked in the plan stays as picked.
(function etdRollStaleDate() {
  const v = etdRead();
  if (!v) return;
  const n = new Date();
  const today = n.getFullYear() + '-' + String(n.getMonth() + 1).padStart(2, '0') + '-' + String(n.getDate()).padStart(2, '0');
  if (v.date < today) etdWrite(today, v.time);
})();
// The departure as an instant, or null.
function etdInstant(etd) {
  const e = etd === undefined ? etdRead() : etd;
  if (!e) return null;
  const d = ETD_DATE_RE.test(String(e.date)) ? String(e.date).split('-').map(Number) : null;
  const t = ETD_TIME_RE.exec(String(e.time || ''));
  if (!d || !t) return null;
  const when = new Date(d[0], d[1] - 1, d[2], Number(t[1]), Number(t[2]), 0, 0);
  return isNaN(when.getTime()) ? null : when;
}
// Departures are planned in quarter hours (quarterTimePicker offers 00/15/30/45). A time from
// anywhere else -- an older stored departure -- is snapped to the nearest quarter here,
// never across midnight (23:53 is 23:45, not tomorrow's 00:00).
function etdQuarter(time) {
  const t = ETD_TIME_RE.exec(String(time || ''));
  if (!t) return String(time || '');
  const q = Math.min(Math.round((Number(t[1]) * 60 + Number(t[2])) / 15) * 15, 23 * 60 + 45);
  return String(Math.floor(q / 60)).padStart(2, '0') + ':' + String(q % 60).padStart(2, '0');
}
// A field's published operating hours at an instant (the departure at the ETD, the destination
// at the arrival): { state: 'open' | 'closed',
// until, opens, approx } from airfield-hours.js, or null when the field publishes none or the
// rules cannot decide (holiday calendar, the edge of twilight). Night is a caution -- night VFR
// is legal for some pilots, and some fields are open after dark -- but a field outside its
// published hours at the arrival is a plan that does not work.
function fieldHoursAt(wp, when) {
  const AH = window.NavAid && window.NavAid.airfieldHours;
  if (!AH || !wp || !(when instanceof Date) || typeof airfieldAtWaypoint !== 'function') return null;
  const af = airfieldAtWaypoint(wp);
  if (!af) return null;
  const lookup = k => ((typeof airfields !== 'undefined' && airfields) || []).find(a => a.name === k) || null;
  const st = AH.status(af.name, af, when, lookup);
  return st && (st.state === 'open' || st.state === 'closed') ? st : null;
}
function etaZulu() {
  try { return localStorage.getItem(ETA_ZULU_KEY) === '1'; } catch (e) { return false; }
}
function setEtaZulu(on) {
  try { localStorage.setItem(ETA_ZULU_KEY, on ? '1' : '0'); } catch (e) { /* private mode */ }
}
// A clock time, HH:MM local or HH:MMZ. The Z is the whole difference on the page, so it is
// always written when the time is UTC.
function etaClock(when, zulu) {
  if (!(when instanceof Date) || isNaN(when.getTime())) return '';
  const z = zulu === undefined ? etaZulu() : !!zulu;
  const h = z ? when.getUTCHours() : when.getHours();
  const m = z ? when.getUTCMinutes() : when.getMinutes();
  return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + (z ? 'Z' : '');
}
// Sunset at a place, on a local calendar date, as an instant: when the destination's last
// landing becomes worth saying. The same NOAA sunrise equation the airfield opening hours use
// (airfield-hours.js), asked for UTC minutes so the result is independent of any time zone.
// Null where the sun does not set (never at these latitudes).
function sunsetAt(lat, lng, date) {
  const AH = window.NavAid && window.NavAid.airfieldHours;
  const sun = AH && AH._sunMinutes;
  if (typeof sun !== 'function' || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const d = ETD_DATE_RE.test(String(date)) ? String(date).split('-').map(Number) : null;
  if (!d) return null;
  const set = sun(d[0], d[1], d[2], lat, lng, -0.833, true, 0);
  if (set === null) return null;
  return new Date(Date.UTC(d[0], d[1] - 1, d[2]) + set * 60000);
}

// The last landing the destination's published hours allow on the Israel day of `when`
// (airfield-hours.js lastLanding): { at: Date, approx } or null -- no airfield there, no
// published hours, or H24.
function lastLandingAt(wp, when) {
  const AH = window.NavAid && window.NavAid.airfieldHours;
  if (!wp || !AH || typeof AH.lastLanding !== 'function' || !(when instanceof Date) || isNaN(when)) return null;
  const af = typeof airfieldAtWaypoint === 'function' ? airfieldAtWaypoint(wp) : null;
  if (!af) return null;
  const lookup = k => ((typeof airfields !== 'undefined' && airfields) || []).find(a => a.name === k) || null;
  const r = AH.lastLanding(af.name, af, when, lookup);
  return r ? { at: r.at, approx: !!r.approx } : null;
}

// Is the destination's last landing worth saying for this arrival? Only near sunset or after
// (lastLandingSunsetWindowMin): at midday it is noise.
function lastLandingRelevant(wp, arrival) {
  if (!wp || !(arrival instanceof Date) || isNaN(arrival)) return false;
  const d = arrival.getFullYear() + '-' + String(arrival.getMonth() + 1).padStart(2, '0') + '-' + String(arrival.getDate()).padStart(2, '0');
  const set = sunsetAt(wp.lat, wp.lng, d);
  if (!set) return false;
  const w = typeof tune === 'function' ? Number(tune('lastLandingSunsetWindowMin')) : 60;
  return arrival.getTime() >= set.getTime() - (Number.isFinite(w) ? w : 60) * 60000;
}

// --- vertical profile: top-of-climb / top-of-descent --------------------
// Default GA climb/descent performance (C172-ish) lives in the tune registry.
// Field elevation at route endpoint waypoint i (airfield elev_ft) or null.
function routeEndpointElev(i, wps) {
  const wp = (wps || state.waypoints)[i];
  if (!wp) return null;
  const af = typeof airfieldAtWaypoint === 'function' ? airfieldAtWaypoint(wp) : null;
  return af && Number.isFinite(af.elev_ft) ? af.elev_ft : null;
}
// Model each leg at its own planned altitude. A leg ramps gradually from its
// start altitude to its own altitude at the configured climb/descent
// performance. The ramp is confined to the leg. A TOC marker is emitted only
// when the departure / destination is an actual airfield (has a field
// elevation); intermediate per-leg altitude changes are drawn but not marked.
// Returns per-leg
// time/fuel, altitude-vs-distance vertices (pts), and wpCum (cumulative NM at
// each waypoint, for the distance axis).
// `route` lets this run on a route that is not the one being flown -- a saved entry read
// out of the library, profiled without loading it over the pilot's working route. Omitted,
// it is the live route exactly as before.
function routeProfile(ac, legIndexes, route) {
  ac = ac || (typeof aircraft === 'object' && aircraft) || {};
  // V/S shapes the PICTURE, never the clock. Leg time is dist / speed, full stop, so
  // the kite, the plan, the totals and the nav log cannot disagree, and the ETE never
  // moves because of a rate the pilot did not think they were entering. (Climb time is
  // conventionally carried as a separate allowance, not smeared into leg ETEs.)
  const vs = typeof window !== 'undefined' && window.profileVS > 0 ? window.profileVS : 0;
  const climbFpm = vs > 0 ? vs : (ac.climbFpm > 0 ? ac.climbFpm : tune('profileClimbFpm'));
  const climbKt = ac.climbKt > 0 ? ac.climbKt : tune('profileClimbKt');
  const gph = ac.gph > 0 ? ac.gph : tune('defaultGph');
  const src = route || state;
  const legs = src.legs || [], wps = src.waypoints || [];
  const indexes = Array.isArray(legIndexes)
    ? legIndexes.filter(i => Number.isInteger(i) && i >= 0 && i < legs.length)
    : legs.map((_, i) => i);
  const n = indexes.length;
  // A leg with no altitude entered is flown LEVEL for timing: the plan must not
  // charge climb/descent time against an altitude the pilot never typed. It used
  // to assume 2 000 ft silently, model a descent onto the field, and come out ~50 s
  // short of the map kites and the route summary for the very same leg -- three
  // surfaces, two ETEs, and the assumption shown nowhere. The fallback survives only
  // as the height the profile strip is DRAWN at (flat, no TOC).
  const unknownAlt = _unknownProfileAltFt();
  const altKnown = i => Number.isFinite(legs[i].inboundAltitude);
  const legAlt = i => altKnown(i) ? legs[i].inboundAltitude : unknownAlt;
  // The only ramp in the profile is the climb off an airfield: that is where the
  // aircraft demonstrably leaves a known elevation. A leg starting anywhere else is
  // drawn level at its own altitude -- no synthesized mid-route ramps, and no descent
  // invented onto the destination field (so TOD is gone; TOC stays).
  const out = { legs: [], pts: [], tocs: [], wpCum: [0], wpTime: [0],
    wpIndexes: n ? [indexes[0]].concat(indexes.map(i => i + 1)) : [],
    totalDist: 0, totalTimeH: 0, totalFuel: 0 };

  // Prepass: per-leg distance + cumulative NM at each waypoint.
  const dists = [];
  let total = 0;
  for (let i = 0; i < n; i++) {
    const sourceIndex = indexes[i];
    const A = wps[sourceIndex], B = wps[sourceIndex + 1];
    const d = A && B ? geo(A, B).dist : 0;
    dists.push(d); total += d; out.wpCum.push(total);
  }
  out.totalDist = total;
  if (!n) return out;

  let cum = 0;
  for (let i = 0; i < n; i++) {
    const sourceIndex = indexes[i];
    const dist = dists[i];
    const cr = legAlt(sourceIndex);
    // Does this leg start ON an airfield? Then it climbs from that field's elevation
    // to its own altitude at the V/S, over however much distance that takes (capped
    // at the leg). Everything else is drawn level.
    const startElev = routeEndpointElev(sourceIndex, wps);
    const climbs = altKnown(sourceIndex) && startElev != null && cr > startElev;
    const startAlt = climbs ? startElev : cr;
    const climbDist = climbs
      ? Math.min(dist, climbKt * ((cr - startAlt) / climbFpm) / 60)
      : 0;
    // Time is speed and distance only -- the ramp above costs nothing.
    const timeH = legs[sourceIndex].flightSpeed > 0 ? dist / legs[sourceIndex].flightSpeed : 0;
    const fuel = timeH * gph;
    // assumed: nothing was typed for this leg, so cr is unknownProfileAltFt. The
    // strip must not draw an invented height as confidently as a real one.
    const assumed = !altKnown(sourceIndex);
    if (assumed) out.hasAssumed = true;
    out.legs.push({ dist, timeH, fuel, climbDist, descDist: 0,
      cruiseDist: Math.max(0, dist - climbDist), startAlt, cruiseAlt: cr, endAlt: cr, assumed });
    // Vertices: field elevation, ramp up to the leg altitude, then level to the end.
    out.pts.push({ d: cum, alt: startAlt, assumed });
    if (climbDist > 0) out.pts.push({ d: cum + climbDist, alt: cr, assumed });
    out.pts.push({ d: cum + dist, alt: cr, assumed });
    if (climbDist > 0) {
      out.tocs.push({ leg: i, frac: dist > 0 ? climbDist / dist : 0, alt: cr });
    }
    cum += dist; out.totalTimeH += timeH; out.totalFuel += fuel;
    out.wpTime.push(out.totalTimeH);
  }
  // Drop consecutive duplicate vertices.
  out.pts = out.pts.filter((p, i, arr) => i === 0 || p.d !== arr[i - 1].d || p.alt !== arr[i - 1].alt ||
    p.assumed !== arr[i - 1].assumed);
  return out;
}

// --- airfield METAR / TAF ----------------------------------------------
// NOAA AWC's METAR/TAF API blocks direct browser fetches and public proxies
// proved unreliable, so a scheduled GitHub Action fetches it server-side and
// publishes wx.json (all Israeli fields) to the `wx-data` branch, served by
// raw.githubusercontent.com — same pattern as the SIGMET feed. The whole file
// is memoised 5 min; same-origin data/wx.json is the offline / first-run
// fallback. Decoding works off AWC's structured JSON fields.
const WX_URL = 'https://raw.githubusercontent.com/msupino/NavigationApp/wx-data/wx.json';
var _wxFile = null;
async function loadWxFile(force) {
  if (!force && _wxFile && Date.now() - _wxFile.t < 5 * 60000) return _wxFile;
  const parse = d => ({ t: Date.now(), stations: (d && d.stations) || {}, generatedAt: (d && d.generatedAt) || null, source: (d && d.source) || null });
  try {
    const r = await fetch(WX_URL + '?_=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    _wxFile = parse(await r.json());
    return _wxFile;
  } catch (e) {
    try {
      const r2 = await fetch('data/wx.json');
      _wxFile = parse(await r2.json());
    } catch (e2) {
      _wxFile = { t: Date.now(), stations: {}, generatedAt: null, error: true };
    }
    return _wxFile;
  }
}
async function fetchAirfieldWx(icao, force) {
  icao = String(icao || '').toUpperCase();
  if (!/^[A-Z]{4}$/.test(icao)) return { metar: null, taf: null, unsupported: true };
  const file = await loadWxFile(force);
  const st = file.stations[icao] || {};
  return {
    metar: st.metar || null,
    taf: st.taf || null,
    generatedAt: file.generatedAt,
    source: file.source || null,
    error: !!file.error && !st.metar && !st.taf,
  };
}
// A short label for the weather feed's source, for the inspector: "IAA" or "AWC".
function wxSourceShort(source) {
  const s = String(source || '');
  if (/IAA/i.test(s)) return 'IAA';
  if (/AWC|NOAA/i.test(s)) return 'AWC';
  return s.split(/[\s(]/)[0] || '';
}
window.wxSourceShort = wxSourceShort;
const WX_CLOUD = {
  SKC: 'Clear', CLR: 'Clear', NSC: 'No significant cloud', NCD: 'No cloud',
  FEW: 'Few', SCT: 'Scattered', BKN: 'Broken', OVC: 'Overcast', VV: 'Vertical visibility',
};
const WX_PHENOM = {
  MI: 'shallow', BC: 'patches', PR: 'partial', DR: 'low drifting', BL: 'blowing',
  SH: 'showers', TS: 'thunderstorm', FZ: 'freezing',
  RA: 'rain', DZ: 'drizzle', SN: 'snow', SG: 'snow grains', PL: 'ice pellets',
  GR: 'hail', GS: 'small hail', IC: 'ice crystals', UP: 'unknown precipitation',
  BR: 'mist', FG: 'fog', FU: 'smoke', VA: 'volcanic ash', DU: 'dust',
  SA: 'sand', HZ: 'haze', PY: 'spray', PO: 'dust whirls', SQ: 'squalls',
  FC: 'funnel cloud', DS: 'duststorm', SS: 'sandstorm',
};
function decodeWxString(s) {
  return String(s || '').trim().split(/\s+/).filter(Boolean).map(tok => {
    let pre = '';
    if (tok[0] === '-') { pre = 'light '; tok = tok.slice(1); }
    else if (tok[0] === '+') { pre = 'heavy '; tok = tok.slice(1); }
    if (tok.slice(0, 2) === 'VC') { pre = 'vicinity '; tok = tok.slice(2); }
    let out = '';
    for (let i = 0; i < tok.length; i += 2) {
      const w = WX_PHENOM[tok.slice(i, i + 2)];
      if (w) out += (out ? ' ' : '') + w;
    }
    return (pre + out).trim() || tok;
  }).join(', ');
}
function wxClouds(clouds) {
  if (!Array.isArray(clouds) || !clouds.length) return '';
  const body = clouds.map(c => (WX_CLOUD[c.cover] || c.cover) +
    (Number.isFinite(c.base) ? ' ' + c.base + ' ft' : '')).join(', ');
  // Label the segment "Clouds …" when it lists actual layers (Few/Scattered/Broken/Overcast),
  // so it reads like the others (Wind, Visibility, …). A sky-condition phrase stands alone —
  // "Clouds Clear" / "Clouds No significant cloud" would read wrong.
  const LAYER = { FEW: 1, SCT: 1, BKN: 1, OVC: 1 };
  return clouds.some(c => LAYER[c.cover]) ? 'Clouds ' + body : body;
}
function wxWind(dir, spd, gst) {
  if (spd === 0) return 'Wind calm';
  if (spd == null && dir == null) return '';
  const d = (dir === 'VRB' || dir == null) ? 'variable' : pad3(dir) + '°';
  return 'Wind ' + d + ' ' + spd + ' kt' + (gst ? ' gust ' + gst : '');
}
// Decode a METAR from AWC's JSON object into a plain-language line.
// Inches get the two decimals an altimeter subscale is set with, and the double-prime a plate
// writes them with.
const HPA_PER_INHG = 33.8639;
// The unit the pilot reads pressure in (Settings -> Pressure unit), else the default from the gist.
const PRESSURE_UNIT_KEY = 'navaid.pressureUnit';
function pressureUnit() {
  let v = null;
  try { v = localStorage.getItem(PRESSURE_UNIT_KEY); } catch (e) { /* storage off */ }
  if (v !== 'inHg' && v !== 'hPa') v = (typeof tune === 'function' && tune('defaultPressureUnit')) || 'inHg';
  return v === 'hPa' ? 'hPa' : 'inHg';
}
window.pressureUnit = pressureUnit;
// One pressure in the unit the pilot chose. `precise` adds a decimal (a sensor reading, not a setting).
function fmtPressure(hPa, precise) {
  let v = Number(hPa);
  if (!Number.isFinite(v)) return '';
  if (v < 900) v *= HPA_PER_INHG;                    // already in inches (some feeds send it that way)
  return pressureUnit() === 'hPa'
    ? (precise ? v.toFixed(1) : String(Math.round(v))) + ' hPa'
    : (v / HPA_PER_INHG).toFixed(2) + '\u2033';
}
window.fmtPressure = fmtPressure;

// Visibility arrives already in kilometres from the feed (IAA is native metric; the AWC
// fallback is converted at the feed), so it is just labelled. "10+" reads "10+ km".
// Visibility comes from the feed already in kilometres; "10+" is the ">=10 km" marker
// (CAVOK / 9999 / P6SM) and reads as a phrase, everything else as "<n> km".
function visLabel(v) {
  const s = String(v == null ? '' : v).trim();
  if (!s) return '';
  return s === '10+' ? '10 km or more' : s + ' km';
}
// When a report was issued. The IAA detail page states this outright ("Created: 03/09/2026
// 05:24", UTC) and the feed carries it through as `created`; that is the number the IAA site
// shows and the one a pilot cross-checks. Only when it is absent (the AWC fallback source)
// is it reconstructed from the DDHHMMZ group that follows the station id.
//
// That group carries a day of month but no month, so a bare Date.UTC() with the current month
// can land on a day that month does not have -- "31" read on 1 October became 1 October,
// a date in the FUTURE. Build candidates for this month and last, keep only those whose day
// survived the round trip, and take the most recent one that is not ahead of now.
function wxDayHourUtc(day, hh, mm, ref) {
  const out = [];
  for (const back of [0, 1]) {
    const t = Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth() - back, day, hh, mm);
    if (new Date(t).getUTCDate() === day) out.push(t);   // rejects e.g. 31 September
  }
  const past = out.filter(t => t - ref.getTime() <= 2 * 3600e3);   // small clock skew allowed
  return past.length ? Math.max(...past) : null;
}

function wxReportTime(raw, now) {
  const g = /\b(?:METAR|SPECI|TAF)(?:\s+(?:AMD|COR))?\s+[A-Z]{4}\s+(\d{2})(\d{2})(\d{2})Z\b/
    .exec(String(raw || '')) || /\b(\d{2})(\d{2})(\d{2})Z\b/.exec(String(raw || ''));
  if (!g) return null;
  const day = +g[1], hh = +g[2], mm = +g[3];
  if (day < 1 || day > 31 || hh > 23 || mm > 59) return null;
  const t = wxDayHourUtc(day, hh, mm, now instanceof Date ? now : new Date());
  return t === null ? null : t;
}

// Issue time for one report: the feed's own `created` first, the raw group as fallback.
function wxIssuedAt(rep, now) {
  if (!rep) return null;
  if (rep.created) {
    const t = Date.parse(rep.created);
    if (!isNaN(t)) return t;
  }
  return wxReportTime(rep.rawOb || rep.rawTAF || rep.rawText || '', now);
}

// TAF validity end: the DDHH/DDHH group after the issue time. A TAF whose period has run out
// is stale in a way its issue time alone does not show. Hour 24 is legal and means midnight.
function wxTafValidTo(raw, now) {
  const g = /\b(\d{2})(\d{2})\/(\d{2})(\d{2})\b/.exec(String(raw || ''));
  if (!g) return null;
  const day = +g[3], hh = +g[4];
  if (day < 1 || day > 31 || hh > 24) return null;
  const ref = now instanceof Date ? now : new Date();
  for (const back of [0, -1, 1]) {                 // a validity end is normally in the FUTURE
    const t = Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth() + back, day, 0, 0) + hh * 3600e3;
    const probe = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth() + back, day));
    if (probe.getUTCDate() !== day) continue;
    if (Math.abs(t - ref.getTime()) <= 3 * 24 * 3600e3) return t;
  }
  return null;
}

// "03/09 05:24Z" -- day and month with the time, because a bare 05:24Z beside a report
// that turns out to be from yesterday reads as this morning. The IAA states the full date
// ("Created: 03/09/2026 05:24") and shows it that way round, so the order matches the source
// a pilot is comparing against. Year is omitted: nothing in a live weather feed is a year old.
// Every day-and-time stamp in the app is written here, so all follow Settings -> Date format.
function wxHhmmZ(epoch) {
  const d = new Date(epoch);
  if (isNaN(d)) return '';
  const p2 = n => String(n).padStart(2, '0');
  return fmtDayMonth(d.getUTCMonth() + 1, d.getUTCDate()) + ' ' +
         p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes()) + 'Z';
}

// A station can file "METAR LLHA 051850Z NIL" -- the report exists, and says there is no
// observation. Parsed, that is an object of nulls, which the panel treated as a report it
// had: a METAR badge with a timestamp, a speak button, and an empty body, which reads as
// "measured, and nothing to say" rather than "not measured". Two Israeli fields sit in this
// state on any given evening.
function wxReportHasContent(rep) {
  if (!rep) return false;
  // Anchored to the report body: a full report whose REMARKS contain NIL is still a report.
  const raw = String(rep.rawOb || rep.rawTAF || rep.rawText || '');
  if (/\b\d{6}Z\s+(?:AUTO\s+|COR\s+|AMD\s+)*NIL\b/.test(raw) ||
      /^\s*(?:METAR|SPECI|TAF)(?:\s+(?:COR|AMD))?\s+[A-Z]{4}\s+NIL\b/.test(raw)) return false;
  const has = v => v !== null && v !== undefined && v !== '';
  if (has(rep.wdir) || has(rep.wspd) || has(rep.visib) || has(rep.temp) ||
      has(rep.dewp) || has(rep.altim) || String(rep.wxString || '').trim()) return true;
  if (Array.isArray(rep.clouds) && rep.clouds.length) return true;
  if (Array.isArray(rep.fcsts) && rep.fcsts.length) return true;
  return false;
}

function decodeMetar(m) {
  if (!m) return '';
  const p = [];
  const w = wxWind(m.wdir, m.wspd, m.wgst); if (w) p.push(w);
  if (m.visib != null && String(m.visib).trim() !== '') p.push('Visibility ' + visLabel(m.visib));
  if (m.wxString) p.push(decodeWxString(m.wxString));
  const cl = wxClouds(m.clouds); if (cl) p.push(cl);
  if (m.temp != null) p.push('Temperature ' + Math.round(m.temp) + '°C' +
    (m.dewp != null ? ' / Dew point ' + Math.round(m.dewp) + '°C' : ''));
  if (m.altim != null) p.push('QNH ' + fmtPressure(m.altim));
  return p.join(' · ');
}
// Decode a TAF (AWC JSON) into one decoded line per forecast period.
function decodeTaf(t) {
  if (!t) return [];
  const fc = t.fcsts || t.forecast || [];
  const hh = u => {
    const d = new Date((Number(u) || 0) * 1000);
    return isNaN(d.getTime()) || !u ? '' :
      String(d.getUTCDate()).padStart(2, '0') + ' ' +
      String(d.getUTCHours()).padStart(2, '0') + ':' +
      String(d.getUTCMinutes()).padStart(2, '0') + 'Z';
  };
  return fc.map(f => {
    const seg = [];
    const ch = (f.fcstChange || '').toUpperCase();
    // Expand the change indicators rather than leaving the raw codes in the plain-language
    // decode: TEMPO = temporary fluctuations, BECMG = a gradual change, FM = from that time.
    const tag = ch === 'TEMPO' ? 'Temporary ' : ch === 'BECMG' ? 'Becoming ' : 'From ';
    const w = wxWind(f.wdir, f.wspd, f.wgst); if (w) seg.push(w);
    if (f.visib != null && String(f.visib).trim() !== '') seg.push('Visibility ' + visLabel(f.visib));
    if (f.wxString) seg.push(decodeWxString(f.wxString));
    const cl = wxClouds(f.clouds); if (cl) seg.push(cl);
    return { when: tag + hh(f.timeFrom), text: seg.join(' · ') };
  }).filter(s => s.text);
}
function sameAltitudeValue(a, b) {
  return a === b || (Number.isNaN(a) && Number.isNaN(b));
}
function altitudeUnknownLabel() {
  return S.altitudeUnknown || S.altPairsUnknown || 'Unknown';
}
function altitudeBlockedLabel() {
  return S.altitudeBlocked || S.altPairsBlocked || 'Blocked';
}
function legAltitudeIsBlocked(leg, key) {
  if (!leg) return false;
  if (key === 'inboundAltitude') return Boolean(leg._legAltitudeInboundBlocked);
  if (key === 'outboundAltitude') {
    return Boolean(leg._legAltitudeOutboundBlocked) ||
      (Boolean(leg._legAltitudeOneWay) && !leg._legAltitudeInboundBlocked);
  }
  return false;
}
function legAltitudePlaceholder(leg, key) {
  if (legAltitudeIsBlocked(leg, key)) return altitudeBlockedLabel();
  // Tables keep the explicit word (see kiteAltitudeLabel) — but a phone's alt
  // column is 42px, where "Unknown" / "לא ידוע" renders as "Unkno" / "לא יד".
  // Below the breakpoint the dash the kites use is the honest choice.
  if (typeof window !== 'undefined' && window.matchMedia &&
      window.matchMedia('(max-width: 680px)').matches) {
    return S.altitudeUnsetShort || '—';
  }
  return altitudeUnknownLabel();
}
// Map kites are glanced at, not read: a full-width "Unknown" on every leg label was
// the loudest text on the chart and looked like an error rather than "not set yet".
// Tables and the inspector keep the explicit word; the kite gets a dash.
function kiteAltitudeLabel(v, leg, key) {
  if (legAltitudeIsBlocked(leg, key)) return altitudeBlockedLabel();
  return Number.isFinite(v) ? String(v) : (S.altitudeUnsetShort || '—');
}
function formatAltitudeValue(v, leg, key) {
  if (legAltitudeIsBlocked(leg, key)) return altitudeBlockedLabel();
  return Number.isFinite(v) ? String(v) : altitudeUnknownLabel();
}
function altitudeInputValue(v) {
  return Number.isFinite(v) ? String(v) : '';
}
function fmtLatLng(v, pos, neg) {
  const hemi = v >= 0 ? pos : neg;
  const isLng = pos === 'E' || pos === 'W';   // longitude → 3 degree digits (aviation convention)
  v = Math.abs(v);
  let d = Math.floor(v);
  // Round minutes to 1 dp FIRST, then carry a rounded-up 60.0 into the degree
  // so the readout never shows e.g. 32°60.0' (should be 33°00.0'). Same 60→0
  // carry as dmsParts().
  let m = Math.round((v - d) * 60 * 10) / 10;
  if (m >= 60) { m -= 60; d += 1; }
  // Zero-pad degrees: latitude 2 digits (32°), longitude 3 digits (035°).
  const dd = String(d).padStart(isLng ? 3 : 2, '0');
  return `${dd}°${m.toFixed(1).padStart(4, '0')}'${hemi}`;
}

// Go-to sanity box: a generous Israel-area bound. Parsed
// coordinates outside this are rejected so a typo can't fling the map to
// the other side of the planet.
const GOTO_LAT_MIN = 28, GOTO_LAT_MAX = 34;
const GOTO_LNG_MIN = 33, GOTO_LNG_MAX = 37;

// Parse a free-text coordinate string into { lat, lng } or null.
// Tolerant of three notations, in priority order:
//   1. DMS / DM with hemisphere letters:  32°00'17"N 34°43'38"E  /  32 00.3 N ...
//   2. Signed decimal degrees:            32.005, 34.727  /  32.005 34.727
// Minutes and seconds are optional; separators (° ' " : and spaces) are loose.
function parseLatLng(str) {
  if (typeof str !== 'string') return null;
  const s = str.trim().toUpperCase();
  if (!s) return null;

  // --- hemisphere-tagged (DMS / DM) ---
  // One coordinate = degrees, optional minutes, optional seconds, hemisphere.
  // Minutes may also end right at the hemisphere letter ("32 05.5N", "32°05.5N"): without that,
  // the minutes group needed a separator after it, so 05.5 fell through to the seconds group
  // and the point landed ~10 km off (32.0015 instead of 32.0917) yet still inside the bounds.
  const comp = /(-?\d+(?:\.\d+)?)\s*[°:\s]?\s*(?:(\d+(?:\.\d+)?)(?:\s*['′M:\s]\s*|(?=[NSEW])))?(?:(\d+(?:\.\d+)?)\s*["″S]?\s*)?\s*([NSEW])/g;
  const found = [];
  let m;
  while ((m = comp.exec(s)) !== null) {
    const deg = parseFloat(m[1]);
    const min = m[2] ? parseFloat(m[2]) : 0;
    const sec = m[3] ? parseFloat(m[3]) : 0;
    if (!Number.isFinite(deg)) continue;
    let val = Math.abs(deg) + min / 60 + sec / 3600;
    const hemi = m[4];
    if (hemi === 'S' || hemi === 'W') val = -val;
    found.push({ val, axis: (hemi === 'N' || hemi === 'S') ? 'lat' : 'lng' });
  }
  if (found.length >= 2) {
    const lat = found.find(f => f.axis === 'lat');
    const lng = found.find(f => f.axis === 'lng');
    if (lat && lng) return finishLatLng(lat.val, lng.val);
  }

  // --- plain decimal degrees: "lat, lng" or "lat lng" ---
  const nums = s.match(/-?\d+(?:\.\d+)?/g);
  if (nums && nums.length >= 2) {
    return finishLatLng(parseFloat(nums[0]), parseFloat(nums[1]));
  }
  return null;
}

function finishLatLng(lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < GOTO_LAT_MIN || lat > GOTO_LAT_MAX) return null;
  if (lng < GOTO_LNG_MIN || lng > GOTO_LNG_MAX) return null;
  return { lat, lng };
}

// --- Leaflet map -----------------------------------------------------
// Live chart layers use Flight Maps directly. Export/download rendering uses
// the NavigationApp tile mirror via each chart layer's exportUrl.
// chartBounds = the lat/lng box covered by the published chart tiles
// (Israel + adjacent VFR airspace). exportPNG uses it to skip
// out-of-coverage tile fetches, which would otherwise return 404 and trip
// the "X of Y map tiles failed to load" warning when the viewport extends
// past the chart (the typical case at low zoom).
// The tile pyramid's longitudinal edges fall exactly on Web Mercator tile boundaries.
// Keeping the older rounded 33.7/36.6 values made Leaflet request the adjacent, unpublished
// columns at low zoom. A failed <img> can paint as an opaque pale rectangle in WebKit, hiding
// the underlay. Clip display requests to the real pyramid and make every network failure
// explicitly transparent so an unavailable chart cell always reveals the map below it.
const FM_BOUNDS = { south: 28.3, west: 33.75, north: 34.3, east: 36.5625 };
const FM_RENDER_BOUNDS = [
  [FM_BOUNDS.south + 1e-6, FM_BOUNDS.west + 1e-6],
  [FM_BOUNDS.north - 1e-6, FM_BOUNDS.east - 1e-6],
];
// A 1x1 pixel with alpha 0. The one here before was named transparent and was opaque white, so
// every chart tile that failed -- offline, or a gap in the sheet -- painted white over the
// world map and the underlay beneath it.
const TRANSPARENT_TILE_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNgYAAAAAMAASsJTYQAAAAASUVORK5CYII=';
// How far in the map zooms, one value for every chart ("higher on all, they should all
// match"): the 18 Satellite, OpenStreetMap and open flightmaps already allowed. A chart past
// its own sharpest tiles (maxNativeZoom) is drawn from those, enlarged.
const MAP_MAX_ZOOM = 18;
const TILE = {
  minZoom: 6,
  maxZoom: MAP_MAX_ZOOM,
  maxNativeZoom: 13,
  chartBounds: FM_BOUNDS,
  // A tiny inset avoids floating-point overlap with the unpublished neighbour tile.
  bounds: FM_RENDER_BOUNDS,
  noWrap: true,
  errorTileUrl: TRANSPARENT_TILE_URL,
};
const FM_ATTR =
  'Charts © <a href="https://flight-maps.com">flight-maps.com</a> · CAAI';
const NAVAID_TILE_BASE = 'https://navaid-tiles.supino.org';

function tileLayerUrl(layer, coords) {
  const subs = layer.options && layer.options.subdomains ?
    layer.options.subdomains : 'abc';
  const sub = typeof layer._getSubdomain === 'function' ?
    layer._getSubdomain(coords) : subs[(coords.x + coords.y) % subs.length];
  return L.Util.template(layer._url, {
    x: coords.x,
    y: coords.y,
    z: coords.z,
    s: sub,
    r: L.Browser.retina ? '@2x' : '',
  });
}

function exportTileLayerUrl(layer, coords) {
  const src = layer.options && layer.options.exportUrl ?
    Object.assign({}, layer, { _url: layer.options.exportUrl }) : layer;
  return tileLayerUrl(src, coords);
}

// Local MBTiles dev server (localhost only): opt in with ?localTiles=1 to serve
// chart tiles from scripts/local-mbtiles-server.py instead of the remote CDN.
// Off by default and inert in production; each layer keeps its exportUrl so
// offline map-pack export still pulls from the remote mirror regardless.
const LOCAL_TILE_KEY = 'navaid.localTiles';
function localChartTilesEnabled() {
  const host = location.hostname;
  const localHost = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  if (!localHost) return false;
  try {
    const params = new URLSearchParams(location.search);
    if (params.has('localTiles')) {
      const v = String(params.get('localTiles') || '').toLowerCase();
      const on = v === '1' || v === 'true' || v === 'yes' || v === 'on';
      if (on) localStorage.setItem(LOCAL_TILE_KEY, '1');
      else localStorage.removeItem(LOCAL_TILE_KEY);
      return on;
    }
    return localStorage.getItem(LOCAL_TILE_KEY) === '1';
  } catch (e) {
    return false;
  }
}
const LOCAL_CHART_TILES = localChartTilesEnabled();
NavAid.localChartTiles = LOCAL_CHART_TILES;
const LOCAL_FM_ATTR =
  'Local MBTiles © <a href="https://flight-maps.com">flight-maps.com</a> · CAAI';
// flight-maps.com is a third party's server and the charts are served there as a courtesy.
// Only the live site may draw from it: every other deployment of this code -- a PR preview,
// staging, a developer's laptop, a fork -- draws the same charts from our own CORS mirror
// instead. A preview left on the third party's tiles puts a reviewer's panning, and every
// automated visit to that URL, on someone else's bandwidth under our name.
function liveChartTilesAllowed() {
  try {
    // The embedded app is served AT navaid.supino.org on Android (so it keeps the site's saved
    // data), but its charts are the mirror's: the tiles packed in the APK and the ones the
    // offline download stores are keyed by mirror URL (native-tiles.js).
    if (window.__navaidEmbedded === true) return false;
    if (location.hostname !== 'navaid.supino.org') return false;
    const path = location.pathname || '/';
    // Same origin, different builds: /pr/<n>/ previews and /staging/ are not the live site.
    return !(path.indexOf('/pr/') === 0 || path.indexOf('/staging/') === 0);
  } catch (e) {
    return false;                      // cannot tell -> do not use the third party's server
  }
}
const LIVE_CHART_TILES = liveChartTilesAllowed();
// Where a link someone else will open should point. The embedded iOS app runs from its own
// package at capacitor://localhost -- an address that means nothing on anyone else's phone -- so
// a shared route or a follow-me link names the live site instead. (The APK is served at the
// live site's own address; see mobile/scripts/bundle-web.mjs, androidHostname.)
function publicAppUrl() {
  if (window.__navaidEmbedded === true) return 'https://navaid.supino.org/';
  return location.origin + location.pathname;
}
NavAid.liveChartTiles = LIVE_CHART_TILES;
function chartTileUrl(kind, remoteUrl, mirrorUrl) {
  if (LOCAL_CHART_TILES) return 'tiles/' + kind + '/{z}/{x}/{y}.png';
  return LIVE_CHART_TILES ? remoteUrl : mirrorUrl;
}
function chartTileOptions(options) {
  if (LOCAL_CHART_TILES) return { ...options, attribution: LOCAL_FM_ATTR, corsOk: true, localTiles: true };
  // Off the live site the displayed tile IS the mirror, which serves CORS `*` -- so the
  // export path can read it straight from the canvas instead of re-fetching every tile.
  return LIVE_CHART_TILES ? options : { ...options, corsOk: true };
}

// Leaflet resolves a layer's pane by name and appends to it; an explicit `pane: undefined`
// is not the same as leaving it out, and boots into "cannot read properties of undefined".
// The picker's layers want the default pane, so the key must simply be absent for them.
const withPane = (opts, pane) => (pane ? { ...opts, pane } : opts);
// One definition per chart, used twice: once for the picker's layer and once for whatever
// the pilot puts UNDER it (underlayLayer below). `pane` is the only difference -- Leaflet
// will not hold one layer object in two places, and the pane is what decides which is on top.
const CHART_SPECS = {
  'CVFR': (pane) => (window.NavAidNativeTiles ? NavAidNativeTiles.tileLayer : L.tileLayer)(chartTileUrl('cvfr', 'https://flight-maps.com/tiles/cvfr/{z}/{x}/{y}.png',
    NAVAID_TILE_BASE + '/CVFR/{z}/{x}/{y}.png'),
    chartTileOptions(withPane({ ...TILE, attribution: FM_ATTR,
      exportUrl: NAVAID_TILE_BASE + '/CVFR/{z}/{x}/{y}.png' }, pane))),
  'Navigation': (pane) => (window.NavAidNativeTiles ? NavAidNativeTiles.tileLayer : L.tileLayer)(chartTileUrl('nav', 'https://flight-maps.com/tiles/nav/{z}/{x}/{y}.png',
    NAVAID_TILE_BASE + '/Israel-Navigation/{z}/{x}/{y}.png'),
    chartTileOptions(withPane({ ...TILE, attribution: FM_ATTR,
      exportUrl: NAVAID_TILE_BASE + '/Israel-Navigation/{z}/{x}/{y}.png' }, pane))),
  'Low Alt': (pane) => (window.NavAidNativeTiles ? NavAidNativeTiles.tileLayer : L.tileLayer)(chartTileUrl('la', 'https://flight-maps.com/tiles/la/{z}/{x}/{y}.png',
    NAVAID_TILE_BASE + '/LSA-Low-Altitude/{z}/{x}/{y}.png'),
    chartTileOptions(withPane({ ...TILE, attribution: FM_ATTR,
      exportUrl: NAVAID_TILE_BASE + '/LSA-Low-Altitude/{z}/{x}/{y}.png' }, pane))),
  'Helicopters': (pane) => (window.NavAidNativeTiles ? NavAidNativeTiles.tileLayer : L.tileLayer)(chartTileUrl('il-hel', 'https://flight-maps.com/tiles/il-hel/{z}/{x}/{y}.png',
    NAVAID_TILE_BASE + '/Israel-Helicopters/{z}/{x}/{y}.png'),
    chartTileOptions(withPane({ ...TILE, maxNativeZoom: 12, attribution: FM_ATTR,
      exportUrl: NAVAID_TILE_BASE + '/Israel-Helicopters/{z}/{x}/{y}.png' }, pane))),
  // The CAA's enroute sheet (ENR 6.1), the one chart here that is a single raster rather
  // than a tile set: it ships as one reprojected image (see scripts/warp-ats-chart.py), so
  // it is an imageOverlay wearing a base layer's hat. Leaflet treats it like any other
  // layer for add/remove/hasLayer, which is all the picker needs. Bounds are the graticule
  // frame of the sheet itself -- outside it whatever is underneath shows through, the same
  // as for the other charts that cover only the FIR. The corners are repeated from
  // data/ats-chart.json, which the warp script writes; ats-routes-layer.spec.js compares the
  // two, so a re-warp that moves them cannot leave this literal behind.
  // ...in the TILE pane, where a base chart belongs. An imageOverlay defaults to the overlay
  // pane, which is where the airfield plates are drawn -- so choosing this chart after an
  // approach plate covered the plate, because the later layer wins inside one pane. It is a
  // base map: it goes under everything drawn on top of the map.
  'ATS': (pane) => L.imageOverlay(navAssetBase('ats-img') + 'ats-routes.png?v=3',
    [[29.376677, 33.426611], [33.420846, 36.158314]],
    withPane({ attribution: 'CAAI · AIP ENR 6.1', className: 'ats-base-layer' },
             pane || 'tilePane')),
  'Satellite': (pane) => L.tileLayer(
    'https://services.arcgisonline.com/ArcGIS/rest/services/' +
    'World_Imagery/MapServer/tile/{z}/{y}/{x}',
    withPane({ minZoom: 6, maxZoom: MAP_MAX_ZOOM, attribution: 'Imagery © Esri' }, pane)),
  'OpenStreetMap': (pane) => L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    withPane({ minZoom: 4, maxZoom: MAP_MAX_ZOOM, subdomains: 'abc',
      attribution: '© OpenStreetMap contributors' }, pane)),
  // open flightmaps' aeronautical chart: about twenty regions, mostly European (Greece, Italy,
  // Croatia...) -- and nothing over Israel, where its tiles come back empty. The aero tiles
  // are transparent, drawn to be laid over a map, so what fills them in is the underlay
  // (Display -> under the chart). Published to z12; above that Leaflet scales z12 up rather
  // than asking for tiles that are blank. CORS is open, so an export can read the canvas.
  'OpenFlightMaps': (pane) => (window.NavAidNativeTiles ? NavAidNativeTiles.tileLayer : L.tileLayer)(
    'https://nwy-tiles-api.prod.newaydata.com/tiles/{z}/{x}/{y}.png?path=latest/aero/latest',
    // crossOrigin: the map reads its tiles to tell an area with no data (every tile the same
    // transparent PNG) from one with -- layerViewIsBlank, ui.js. The server sends CORS for all.
    withPane({ minZoom: 4, maxZoom: MAP_MAX_ZOOM, maxNativeZoom: 12, corsOk: true, crossOrigin: 'anonymous',
      attribution: '<a href="https://www.openflightmaps.org/" target="_blank" rel="noopener">© open flightmaps association</a>' }, pane)),
};
// The always-offline world map (world-offline.js) is drawn under every chart; as a chart of
// its own it is an empty layer, so what shows is that world map alone, zoomable out to a
// continent. Nothing to fetch, so nothing to download: it is offline by construction.
CHART_SPECS['World'] = () => L.layerGroup();
// Where a chart has nothing to show. open flightmaps does not cover Israel, so an offline area
// over the Israeli charts' own frame (the ATS sheet's, which spans the FIR) is refused with the
// reason. On the map itself an empty view is read from the tiles (layerViewIsBlank, ui.js).
const ISRAEL_CHART_FRAME = [[29.376677, 33.426611], [33.420846, 36.158314]];
const LAYER_NO_DATA_OVER_ISRAEL = new Set(['OpenFlightMaps']);
function layerHasNoDataHere(name, center) {
  if (!LAYER_NO_DATA_OVER_ISRAEL.has(name) || !center) return false;
  const [[s, w], [n, e]] = ISRAEL_CHART_FRAME;
  return center.lat >= s && center.lat <= n && center.lng >= w && center.lng <= e;
}
// The picker's layers: every chart, in its normal pane.
const layers = Object.fromEntries(
  Object.keys(CHART_SPECS).map(name => [name, CHART_SPECS[name](undefined)]));

// Is a base layer offered at all? CVFR always is -- it is the fallback everything else
// degrades to. The rest hang on gist-controlled tunables, so a layer can be pulled from
// (or restored to) the shipped app without a build.
function layerOffered(name) {
  if (name === 'CVFR') return true;
  const key = 'layerEnabled' + String(name || '').replace(/\s+/g, '');
  if (typeof NavAid === 'undefined' || !NavAid.tuningDefaults || !NavAid.tuningDefaults[key]) return true;
  // Bool tunable: the gist writes true/false, exactly as it reads.
  return tune(key) !== false && tune(key) !== 0;
}

// How far out the map goes. It used to stop at z8 on the Israeli charts, because further out
// they were a speck on an empty map. The world map is always underneath now, so zooming out is
// never to nothing: below z6 the charts drop away and the countries show, down to a continent
// in one screen (z2). Same floor on every chart; the gist can raise it (mapMinZoom).
const MAP_MIN_ZOOM = 2;
function mapMinZoomFor() {
  const v = typeof tune === 'function' ? Number(tune('mapMinZoom')) : NaN;
  return Number.isFinite(v) ? v : MAP_MIN_ZOOM;
}
const LAYER_KEY = 'navaid.layer';
let initialLayer = layers.CVFR;
try {
  let saved = localStorage.getItem(LAYER_KEY);
  if (saved === 'OSM') { saved = 'OpenStreetMap'; localStorage.setItem(LAYER_KEY, saved); }
  if (saved === 'Nav') { saved = 'Navigation'; localStorage.setItem(LAYER_KEY, saved); }
  if (saved === 'Heli') { saved = 'Helicopters'; localStorage.setItem(LAYER_KEY, saved); }
  // A saved layer that is no longer offered falls back to CVFR rather than resurrecting a
  // hidden chart from localStorage.
  if (saved && layers[saved] && layerOffered(saved)) initialLayer = layers[saved];
} catch (e) { /* storage unavailable */ }

// First-run view. z9 fitted the whole country but drew the CVFR chart at 0.13× --
// unreadable, and mostly off-chart, so a new user's first screen was a near-white
// page speckled with unlabelled reporting points. z11 is the first zoom where the
// chart reads as a chart. A saved navaid.view (see io.js) still wins on a return
// visit -- this is the first-run / rejected-save fallback. Gistable, so the landing
// view can be retuned without a build.
const _touchRotateGesture = () => {
  const v = (typeof tune === 'function') ? Number(tune('touchRotateGesture')) : 0;
  return v === 1;
};
const _initialView = (() => {
  const num = (k, d) => { const v = (typeof tune === 'function') ? Number(tune(k)) : NaN;
    return Number.isFinite(v) && v !== 0 ? v : d; };
  return { center: [num('defaultViewLat', 32.1), num('defaultViewLng', 34.95)], zoom: num('defaultViewZoom', 11) };
})();
const map = L.map('map', {
  center: _initialView.center,
  zoom: _initialView.zoom,
  minZoom: mapMinZoomFor(),
  maxZoom: MAP_MAX_ZOOM,
  layers: [initialLayer],
  zoomControl: false,
  zoomAnimation: false,        // keep the canvas overlay in sync
  zoomSnap: 0.25,
  zoomDelta: 0.5,
  wheelPxPerZoomLevel: 120,    // gentler scroll-wheel zoom (default 60)
  wheelDebounceTime: 60,
  worldCopyJump: false,
  rotate: true,                // map-rotate.js: enable map bearing
  // Two-finger ROTATION is off by default: on a phone every pinch-zoom twisted the
  // chart a few degrees, and nothing on screen says why north moved. Bearing is set
  // deliberately from the toolbar dial instead. Gistable, so the gesture can come
  // back without a build for anyone who wants it.
  touchRotate: _touchRotateGesture(),
});
// Leaflet's own button titles / aria-labels are English; the app's strings carry both languages.
L.control.zoom({ position: 'bottomright', zoomInTitle: S.zoomIn || 'Zoom in', zoomOutTitle: S.zoomOut || 'Zoom out' }).addTo(map);

// Trackpad pinch on a Mac. The app there is the iOS build in WebKit, which delivers a trackpad pinch
// as gesturestart/gesturechange (a scale), not as two touches -- and the app's user-scalable=no
// stops the page zoom it would otherwise do. Leaflet handles neither, so the pinch did nothing
// (reported). Turn the scale into a map zoom around the cursor. A touchscreen pinch (an iPhone,
// an iPad) sends touches with these events and stays Leaflet's: skipped while a finger is down.
// Safari can send ctrl+wheel for the same pinch; that is dropped while a gesture is driving.
(function trackpadPinchZoom() {
  const el = map.getContainer();
  let fingers = 0;
  let start = null;
  const count = e => { fingers = e.touches ? e.touches.length : 0; };
  for (const t of ['touchstart', 'touchend', 'touchcancel']) el.addEventListener(t, count, { passive: true });
  el.addEventListener('gesturestart', (e) => {
    if (fingers > 0) return;
    e.preventDefault();
    start = { zoom: map.getZoom(), at: map.mouseEventToContainerPoint(e) };
  });
  el.addEventListener('gesturechange', (e) => {
    if (!start) return;
    e.preventDefault();
    if (!(e.scale > 0)) return;
    const z = Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), start.zoom + Math.log2(e.scale)));
    map.setZoomAround(start.at, z, { animate: false });
  });
  el.addEventListener('gestureend', (e) => { if (start) { e.preventDefault(); start = null; } });
  el.addEventListener('wheel', (e) => {
    if (start && e.ctrlKey) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, { capture: true, passive: false });
})();
// Base layer is chosen from the toolbar (#layer-select, wired in ui.js).

// --- OpenStreetMap underlay -----------------------------------------
// The Israel chart tiles (CVFR / Nav / Low Alt / Heli) cover only the FIR, so
// the area around it is blank. Render OSM in a pane BELOW the chart tiles to
// fill the surroundings; the chart shows on top wherever it has coverage. Not
// needed for the already-global layers (Satellite / OpenStreetMap).
// map-rotate.js splits mapPane into rotatePane+norotatePane; custom panes default
// to mapPane and are skipped by rotation. Force into rotatePane when available.
map.createPane('basemapUnderlay', map._rotatePane || undefined);
map.getPane('basemapUnderlay').style.zIndex = 150;        // below tilePane (200)
// Wind-field (leaflet-velocity) pane: deliberately outside mapPane and its rotatePane.
// leaflet-velocity draws in bearing-aware container (screen) coordinates, so its canvas
// must stay screen-aligned. A mapPane child is not rotated, but it is still translated and
// composited with the tile panes during pans; Safari/Chromium could then leave an entire
// underlying tile column blank until the animated canvas was removed. A direct map-container
// child has exactly the coordinate system the library draws in. ui.js keeps its canvas at 0,0.
// zIndex sits above the chart tiles but below the app controls.
map.createPane('windfield', map.getContainer());
map.getPane('windfield').style.zIndex = 410;
// What sits UNDER the chart. It was always OSM, to fill in around the FIR-only charts. Any
// chart can take that place now -- "ATS over CVFR" and "ATS over Satellite" are the two the
// pilot asked for -- so the underlay is built from the same definitions as the picker's
// layers, in the pane below them. A layer object can only be on the map once, so these are
// their own instances: the loops that ask "which of `layers` is on the map?" to name the
// active chart keep answering about the chart on top, which is the one the datasets,
// waypoint source and NOTAM preferences belong to.
const _underlayCache = {};
function underlayLayer(name) {
  if (name === 'OpenStreetMap') {
    if (!_underlayCache[name]) {
      _underlayCache[name] = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
        { pane: 'basemapUnderlay', minZoom: 4, maxZoom: MAP_MAX_ZOOM, subdomains: 'abc',
          attribution: '© OpenStreetMap contributors' });
    }
  } else if (!_underlayCache[name]) {
    const spec = CHART_SPECS[name];
    if (!spec) return null;
    _underlayCache[name] = spec('basemapUnderlay');
  }
  const l = _underlayCache[name];
  if (l && l.setOpacity) l.setOpacity(tune('baseLayerOpacity'));
  return l;
}
// The pilot's choice, or the gist's default. 'none' draws nothing underneath.
const BASE_LAYER_KEY = 'navaid.baseLayer';
window.baseLayerName = (() => {
  try {
    const saved = localStorage.getItem(BASE_LAYER_KEY);
    if (saved) return saved;
  } catch (e) { /* storage unavailable */ }
  return tune('defaultBaseLayer');
})();
// OpenFlightMaps is an aeronautical layer on a transparent ground (airspace, airports and
// labels; no terrain), so on its own it is lines on the plain world map. As the floor it goes
// on top of OpenStreetMap: a real map with the aeronautical lines over it, the chart above both.
const UNDERLAY_STACKS = { OpenFlightMaps: ['OpenStreetMap', 'OpenFlightMaps'] };
function updateBasemapUnderlay() {
  let cur = null;
  for (const n in layers) if (map.hasLayer(layers[n])) cur = n;
  // Never the same chart twice: under itself it is invisible and costs a second set of tiles,
  // and under nothing at all there is no map to fill in.
  const wanted = (!baseLayerName || baseLayerName === 'none') ? []
    : (UNDERLAY_STACKS[baseLayerName] || [baseLayerName]).filter(n => n !== cur);
  for (const n in _underlayCache) {
    if (!wanted.includes(n) && map.hasLayer(_underlayCache[n])) map.removeLayer(_underlayCache[n]);
  }
  wanted.forEach((n, i) => {
    const l = underlayLayer(n);
    if (!l) return;
    if (typeof l.setZIndex === 'function') l.setZIndex(i + 1);        // bottom first
    if (!map.hasLayer(l)) l.addTo(map);
  });
}
window.updateBasemapUnderlay = updateBasemapUnderlay;
window.setBaseLayerName = function (name) {
  window.baseLayerName = name || 'none';
  try { localStorage.setItem(BASE_LAYER_KEY, baseLayerName); } catch (e) { /* storage off */ }
  updateBasemapUnderlay();
};
updateBasemapUnderlay();

// --- route overlay canvas -------------------------------------------
const overlay = document.getElementById('overlay');
// `var` (not `let`) so the binding is a real `window` property — same pattern
// as `magVar` above. Some harness paths resolve globals via `window` only.
var octx = overlay.getContext('2d');   // reassigned during PNG export
var dpr = 1;

function vw() { return map.getSize().x; }
function vh() { return map.getSize().y; }

function resizeOverlay() {
  dpr = window.devicePixelRatio || 1;
  overlay.width = Math.round(vw() * dpr);
  overlay.height = Math.round(vh() * dpr);
  overlay.style.width = vw() + 'px';
  overlay.style.height = vh() + 'px';
  octx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

// scene point: project a waypoint to overlay (container) pixels
function proj(wp) {
  const p = map.latLngToContainerPoint([wp.lat, wp.lng]);
  return { x: p.x, y: p.y };
}

// --- leg bookkeeping -------------------------------------------------
// --- report-point re-anchoring ---------------------------------------------
// Identification-point ovals anchor to a leg by INDEX ({leg, t}), so any splice
// that renumbers legs invalidates them. Rather than doing index arithmetic per
// splice shape (which got the delete case wrong — an anchor on the removed leg
// kept its index, and after the splice that index is the NEXT leg, so the marker
// jumped a segment forward), capture where each marker sits on the GROUND before
// the splice and re-anchor it to the nearest surviving leg afterwards. One
// mechanism, correct for delete / insert / merge, and it keeps the marker on the
// spot the pilot actually put it.
//
// Call captureReportPointGeo() before mutating waypoints/legs and pass the result
// to reanchorReportPoints() after syncLegs().

// Fraction of the way from A to B at which P sits (clamped 0..1). Planar is fine
// at leg scale — it only has to place a marker back onto a segment.
function legFractionAt(A, B, P) {
  if (!A || !B || !P) return 0;
  const dx = B.lng - A.lng, dy = B.lat - A.lat;
  const d2 = dx * dx + dy * dy;
  if (!d2) return 0;
  const t = ((P.lng - A.lng) * dx + (P.lat - A.lat) * dy) / d2;
  return Math.max(0, Math.min(1, t));
}

function captureReportPointGeo() {
  const out = [];
  if (!Array.isArray(state.notes)) return out;
  for (const n of state.notes) {
    if (!n || !n.rp || !Number.isInteger(n.rp.leg)) continue;
    const A = state.waypoints[n.rp.leg], B = state.waypoints[n.rp.leg + 1];
    if (!A || !B) continue;
    // Clamp exactly as reportPointGeom does, so the captured point is the pixel the
    // user actually sees. An out-of-range t (possible in a loaded/imported route)
    // would otherwise extrapolate past the leg end and re-anchor onto a neighbour.
    const raw = Number.isFinite(n.rp.t) ? n.rp.t : 0.5;
    const t = Math.max(0, Math.min(1, raw));
    // Keep the endpoint OBJECTS, not the index: waypoint objects survive a splice,
    // so identity is how we recognise the same segment afterwards. Comparing indexes
    // cannot work — that is the whole reason this helper exists.
    out.push({ n, A, B, t,
      lat: A.lat + (B.lat - A.lat) * t, lng: A.lng + (B.lng - A.lng) * t });
  }
  return out;
}

function reanchorReportPoints(captured) {
  if (!Array.isArray(captured) || !captured.length) return;
  for (const c of captured) {
    if (!c || !c.n || !c.n.rp) continue;
    // 1. Same segment still in the route (renumbered, or untouched)? Keep t exactly.
    let same = -1;
    for (let i = 0; i < state.legs.length; i++) {
      if (state.waypoints[i] === c.A && state.waypoints[i + 1] === c.B) { same = i; break; }
    }
    if (same >= 0) { c.n.rp.leg = same; c.n.rp.t = c.t; continue; }
    // 2. Segment is gone (a waypoint was deleted, or it was split). Prefer a leg
    //    that still shares one of the marker's own endpoints — after deleting B from
    //    A-B-C that is the merged A-C, which is where the marker belongs. Only if
    //    NEITHER endpoint survives do we consider the whole route.
    //
    //    Restricting the candidates matters: a route that loops back near itself (an
    //    out-and-back) has an unrelated leg passing closer to the old position than
    //    the merged one, and an unbounded nearest-leg search moved the marker there —
    //    where it looks plausible but prints a different leg's time on the nav log.
    //
    //    Deliberately no distance cut-off either way: dropping the marker when
    //    nothing is close (deleting the apex of a dogleg leaves only the far chord)
    //    silently destroys a named reporting point the pilot placed.
    const scan = (restrict) => {
      let best = -1, bestD = Infinity, bestT = 0.5;
      for (let i = 0; i < state.legs.length; i++) {
        const A = state.waypoints[i], B = state.waypoints[i + 1];
        if (!A || !B) continue;
        if (restrict && A !== c.A && B !== c.A && A !== c.B && B !== c.B) continue;
        const t = legFractionAt(A, B, c);
        const dLat = (A.lat + (B.lat - A.lat) * t) - c.lat;
        const dLng = (A.lng + (B.lng - A.lng) * t) - c.lng;
        const d = dLat * dLat + dLng * dLng;
        if (d < bestD) { bestD = d; best = i; bestT = t; }
      }
      return { best, bestT };
    };
    let hit = scan(true);
    if (hit.best < 0) hit = scan(false);
    if (hit.best >= 0) { c.n.rp.leg = hit.best; c.n.rp.t = hit.bestT; }
  }
}

function syncLegs() {
  const before = state.legs.length;
  const need = Math.max(0, state.waypoints.length - 1);
  while (state.legs.length < need) {
    const i = state.legs.length;
    const leg = newLeg();
    // Continue the route at the speed already being flown. Splitting a leg has always
    // inherited it (splitLegCopy), but appending reset to the default — so extending a
    // 110 kt route silently produced a 90 kt final leg, with the wrong ETE and fuel.
    const prev = i > 0 ? state.legs[i - 1] : null;
    if (prev && Number.isFinite(prev.flightSpeed) && prev.flightSpeed > 0) {
      leg.flightSpeed = prev.flightSpeed;
      leg.outboundSpeed = Number.isFinite(prev.outboundSpeed) && prev.outboundSpeed > 0
        ? prev.outboundSpeed : prev.flightSpeed;
      // Inheriting a hand-typed speed makes the appended leg hand-typed too, so a
      // later change of the default can't undercut the speed it was extended at.
      if (!prev._legSpeedAuto) delete leg._legSpeedAuto;
      if (!prev._legSpeedAutoRet) delete leg._legSpeedAutoRet;
    }
    state.legs.push(leg);
    applyLegAltitudeToLeg(i);
  }
  while (state.legs.length > need) state.legs.pop();
  // Last-resort prune for identification-point ovals left past the end of the
  // route (cleared / truncated / a loaded blob). Mid-route inserts and deletes
  // must NOT rely on this: pruning by index deleted markers whose segment still
  // existed and slid the survivors onto a different leg, so those call sites
  // re-anchor first — see captureReportPointGeo / reanchorReportPoints.
  if (Array.isArray(state.notes)) {
    state.notes = state.notes.filter(n => !n || !n.rp || n.rp.leg < need);
  }
  applyLegAltitudesToRoute();
  // A newly added leg should pick up live wind when the wind display is on
  // (the handler is debounced and no-ops when the wind display is off).
  if (state.legs.length > before && typeof onRouteLegsGrown === 'function') onRouteLegsGrown();
  // Auto plate-filter follows the route's first/last airfield.
  if (typeof onRouteChangedForPlates === 'function') onRouteChangedForPlates();
  // Whether the route doubles back can change with any edit, and with it whether the
  // leg-direction picker has anything to divide.
  if (typeof refreshLegDirEnabled === 'function') refreshLegDirEnabled();
  if (typeof refreshTurnDependentControls === 'function') refreshTurnDependentControls();
  // Route actions dim when there is not enough route for them (ui.js); draw() asks too, but a
  // tap can land before the next frame.
  if (typeof window.refreshRouteButtons === 'function') window.refreshRouteButtons();
}

// Canonical -- the same key whichever way the leg is flown. The graph stores a segment in
// whichever direction it walks first, so ~30% of rows come out reversed from one build to
// the next; a directional key made every lookup probe both orientations, and a future
// single-orientation lookup would have silently missed those rows. Orientation is decided
// where it matters: by comparing the leg's `from` with the row's own `from`.
function legAltitudeKey(from, to) {
  const a = String(from || '').trim();
  const b = String(to || '').trim();
  return a <= b ? a + '-' + b : b + '-' + a;
}
function legAltitudeDirectionsFromSegments(segments) {
  const out = [];
  for (const segment of segments || []) {
    if (!segment || typeof segment.from !== 'string' || typeof segment.to !== 'string') continue;
    if (Number.isInteger(segment.inboundAltitude)) {
      out.push({
        from: segment.from,
        to: segment.to,
        altitude: segment.inboundAltitude,
        segment: legAltitudeKey(segment.from, segment.to),
        field: 'inboundAltitude',
      });
    }
    if (Number.isInteger(segment.outboundAltitude)) {
      out.push({
        from: segment.to,
        to: segment.from,
        altitude: segment.outboundAltitude,
        segment: legAltitudeKey(segment.from, segment.to),
        field: 'outboundAltitude',
      });
    }
  }
  return out;
}
function syncLegAltitudeDatasetDirectionPool(data) {
  if (!data || !Array.isArray(data.segments)) return [];
  const pool = legAltitudeDirectionsFromSegments(data.segments);
  data.directionPool = pool;
  if (data === legAltitudeDataset) legAltitudeDirectionPool = pool;
  return pool;
}
function cloneLegAltitudeOrigin(segment) {
  return JSON.parse(JSON.stringify(segment || {}));
}
function resetLegAltitudeOrigins(segments) {
  const origins = {};
  for (const segment of segments || []) {
    if (!segment || !segment.from || !segment.to) continue;
    origins[legAltitudeKey(segment.from, segment.to)] = cloneLegAltitudeOrigin(segment);
  }
  legAltitudeOriginMap = origins;
}
function normalizeLegAltitudePairSegment(segment) {
  if (!segment) return;
  const nullCount = ['inboundAltitude', 'outboundAltitude']
    .filter(key => segment[key] === null).length;
  if (nullCount === 2) {
    delete segment.oneWay;
    segment.status = 'unknown';
  } else if (nullCount === 1) {
    segment.oneWay = true;
    if (segment.status === 'unknown') segment.status = 'candidate';
  } else {
    delete segment.oneWay;
    if (segment.status === 'unknown') segment.status = 'candidate';
  }
}
function syncLegAltitudeLookupSegment(segment) {
  if (!segment || !segment.from || !segment.to || !legAltitudeMap) return;
  const lookup = legAltitudeMap[legAltitudeKey(segment.from, segment.to)];
  if (!lookup || lookup === segment) return;
  lookup.from = segment.from;
  lookup.to = segment.to;
  lookup.distanceNm = segment.distanceNm;
  lookup.inboundAltitude = segment.inboundAltitude;
  lookup.outboundAltitude = segment.outboundAltitude;
  lookup.oneWay = segment.oneWay === true;
  lookup.status = segment.status || 'candidate';
}
function legAltitudeOriginSegment(segment) {
  if (!segment || !segment.from || !segment.to || !legAltitudeOriginMap) return null;
  return legAltitudeOriginMap[legAltitudeKey(segment.from, segment.to)] || null;
}
function legAltitudePairComparable(segment) {
  if (!segment) return null;
  return {
    inboundAltitude: segment.inboundAltitude === null ? null :
      (Number.isFinite(segment.inboundAltitude) ? Math.round(segment.inboundAltitude) : undefined),
    outboundAltitude: segment.outboundAltitude === null ? null :
      (Number.isFinite(segment.outboundAltitude) ? Math.round(segment.outboundAltitude) : undefined),
    oneWay: segment.oneWay === true,
    status: segment.status || '',
  };
}
function legAltitudePairDiffersFromOrigin(segment) {
  const origin = legAltitudeOriginSegment(segment);
  if (!origin) return false;
  return JSON.stringify(legAltitudePairComparable(segment)) !==
    JSON.stringify(legAltitudePairComparable(origin));
}
function restoreLegAltitudePairOrigin(segment) {
  const origin = legAltitudeOriginSegment(segment);
  if (!segment || !origin) return false;
  const before = JSON.stringify(legAltitudePairComparable(segment));
  const restored = cloneLegAltitudeOrigin(origin);
  for (const key of Object.keys(segment)) delete segment[key];
  Object.assign(segment, restored);
  normalizeLegAltitudePairSegment(segment);
  syncLegAltitudeLookupSegment(segment);
  syncLegAltitudeDatasetDirectionPool(legAltitudeDataset);
  return before !== JSON.stringify(legAltitudePairComparable(segment));
}
function legAltitudeKnownPointName(name) {
  const raw = String(name || '').trim();
  const candidates = [];
  const push = v => {
    const s = String(v || '').trim();
    if (s && !candidates.includes(s)) candidates.push(s);
  };
  push(raw);
  if (typeof canonicalNavWaypointName === 'function') push(canonicalNavWaypointName(raw));
  if (Array.isArray(airfields)) {
    for (const af of airfields) {
      if (!af) continue;
      if (raw && (af.name === raw || af.en === raw || af.he === raw)) push(af.name);
    }
  }
  if (!legAltitudePointIds) return candidates[0] || '';
  return candidates.find(v => legAltitudePointIds.has(v)) || '';
}
function legAltitudePointAtWaypoint(wp) {
  if (!wp) return '';
  const named = legAltitudeKnownPointName(wp.name);
  if (named) return named;
  if (!legAltitudePointIds) return '';
  let best = null;
  const visit = ref => {
    if (!ref || !legAltitudePointIds.has(ref.name)) return;
    const d = geo(wp, ref).dist;
    if (d <= 0.05 && (!best || d < best.dist)) best = { name: ref.name, dist: d };
  };
  if (Array.isArray(navWP)) navWP.forEach(visit);
  if (Array.isArray(airfields)) airfields.forEach(visit);
  return best ? best.name : '';
}
// A turning point of a bending CVFR leg (the graph's bend.via): on the route, but not a published
// point -- no name, never filed. Known by its mark or, off a share link, by where it is.
let _bendKeys = null, _bendGraph = null;
function isBend(wp) {
  if (!wp || wp.name) return false;
  if (wp._bend) return true;
  const g = typeof routeGraphDataSync === 'function' ? routeGraphDataSync('cvfr') : null;
  if (!g) return false;
  if (g !== _bendGraph) {
    _bendGraph = g; _bendKeys = new Set();
    for (const es of Object.values(g.edges)) for (const e of es) for (const p of (e.bend && e.bend.via) || []) _bendKeys.add(r5(p[0]) + ',' + r5(p[1]));
  }
  return _bendKeys.has(r5(wp.lat) + ',' + r5(wp.lng));
}
window.isBend = isBend;
// The two published points leg i lies between: its own ends, past any turning points.
function legPublishedEnds(i) {
  const w = state.waypoints; let a = i, b = i + 1;
  while (a > 0 && isBend(w[a])) a--;
  while (b < w.length - 1 && isBend(w[b])) b++;
  return [w[a], w[b]];
}
function legAltitudeDirectionalEdges() {
  const edges = {};
  const add = (from, to, altitude, distanceNm) => {
    if (!from || !to || !Number.isFinite(altitude) ||
        !Number.isFinite(distanceNm) || distanceNm <= 0) return;
    (edges[from] || (edges[from] = [])).push({ to, altitude, distanceNm });
  };
  const distanceBySegment = {};
  for (const segment of Object.values(legAltitudeMap || {})) {
    distanceBySegment[legAltitudeKey(segment.from, segment.to)] = segment.distanceNm;
  }
  if (Array.isArray(legAltitudeDirectionPool) && legAltitudeDirectionPool.length) {
    for (const dir of legAltitudeDirectionPool) {
      add(dir.from, dir.to, dir.altitude, distanceBySegment[dir.segment]);
    }
  } else {
    for (const segment of Object.values(legAltitudeMap || {})) {
      add(segment.from, segment.to, segment.inboundAltitude, segment.distanceNm);
      add(segment.to, segment.from, segment.outboundAltitude, segment.distanceNm);
    }
  }
  return edges;
}
function inferConsistentLegAltitude(from, to, directDistanceNm) {
  if (!from || !to || from === to || !Number.isFinite(directDistanceNm)) return null;
  const edges = legAltitudeDirectionalEdges();
  const maxDistance = directDistanceNm * tune('legAltInferMaxDistRatio') +
    tune('legAltInferMaxExtraNm');
  const queue = [{
    node: from,
    altitude: null,
    distanceNm: 0,
    hops: 0,
    path: [from],
  }];
  const bestDistance = {};
  const foundAltitudes = new Set();
  while (queue.length) {
    const cur = queue.shift();
    if (!cur || cur.hops >= tune('legAltInferMaxHops')) continue;
    for (const edge of edges[cur.node] || []) {
      if (cur.path.includes(edge.to)) continue;
      const altitude = cur.altitude === null ? edge.altitude : cur.altitude;
      if (cur.altitude !== null && edge.altitude !== cur.altitude) continue;
      const distanceNm = cur.distanceNm + edge.distanceNm;
      if (distanceNm > maxDistance) continue;
      if (edge.to === to) {
        foundAltitudes.add(altitude);
        continue;
      }
      // To an airfield, never through one, as routes are: Riding to Shefayim is not flown by way of Herzliya.
      if (Array.isArray(airfields) && airfields.some(a => a && a.name === edge.to)) continue;
      const key = edge.to + '|' + altitude;
      if (Number.isFinite(bestDistance[key]) && bestDistance[key] <= distanceNm) continue;
      bestDistance[key] = distanceNm;
      queue.push({
        node: edge.to,
        altitude,
        distanceNm,
        hops: cur.hops + 1,
        path: cur.path.concat(edge.to),
      });
    }
  }
  if (foundAltitudes.size !== 1) return null;
  return foundAltitudes.values().next().value;
}
function legAltitudeForLeg(i) {
  if (!legAltitudeMap || !state.waypoints[i] || !state.waypoints[i + 1]) return null;
  const [from, to] = legPublishedEnds(i).map(legAltitudePointAtWaypoint);
  if (!from || !to || from === to) return null;
  const resolveSegment = (segment, reverse) => {
    const inboundAltitude = reverse ? segment.outboundAltitude : segment.inboundAltitude;
    const outboundAltitude = reverse ? segment.inboundAltitude : segment.outboundAltitude;
    const inboundBlocked = inboundAltitude === null && segment.oneWay === true;
    const outboundBlocked = outboundAltitude === null && segment.oneWay === true;
    if (!Number.isFinite(inboundAltitude) && !Number.isFinite(outboundAltitude) &&
        !inboundBlocked && !outboundBlocked) {
      return null;
    }
    return {
      key: legAltitudeKey(segment.from, segment.to),
      inboundAltitude,
      outboundAltitude,
      inboundBlocked,
      outboundBlocked,
    };
  };
  const row = legAltitudeMap[legAltitudeKey(from, to)];
  if (row) {
    // Reversed when the leg is flown against the row's stored direction.
    const match = resolveSegment(row, row.from !== from);
    if (match) return match;
  }
  const directDistanceNm = geo(state.waypoints[i], state.waypoints[i + 1]).dist;
  const inferredInbound = inferConsistentLegAltitude(from, to, directDistanceNm);
  const inferredOutbound = inferConsistentLegAltitude(to, from, directDistanceNm);
  if (Number.isFinite(inferredInbound) || Number.isFinite(inferredOutbound)) {
    return {
      key: legAltitudeKey(from, to),
      inboundAltitude: Number.isFinite(inferredInbound) ? inferredInbound : null,
      outboundAltitude: Number.isFinite(inferredOutbound) ? inferredOutbound : null,
      inboundBlocked: false,
      outboundBlocked: false,
      inferred: true,
    };
  }
  return null;
}
function legAltitudePairMatchForLeg(i) {
  if (!legAltitudeMap || !state.waypoints[i] || !state.waypoints[i + 1]) return null;
  const [from, to] = legPublishedEnds(i).map(legAltitudePointAtWaypoint);
  if (!from || !to || from === to) return null;
  const key = legAltitudeKey(from, to);
  const segment = legAltitudeMap[key];
  if (segment) return { key, segment, reverse: segment.from !== from };
  return null;
}
function rawLegAltitudeSegment(key) {
  if (!legAltitudeDataset || !Array.isArray(legAltitudeDataset.segments)) return null;
  return legAltitudeDataset.segments.find(segment =>
    legAltitudeKey(segment && segment.from, segment && segment.to) === key) || null;
}
function setLegAltitudePairValue(segment, key, value) {
  if (!segment) return false;
  const next = Number.isFinite(value) ? Math.round(value) : null;
  const changed = segment[key] !== next;
  segment[key] = next;
  normalizeLegAltitudePairSegment(segment);
  syncLegAltitudeLookupSegment(segment);
  syncLegAltitudeDatasetDirectionPool(legAltitudeDataset);
  return changed;
}
function syncLegAltitudePairFromRouteLeg(i, key, value) {
  if (key !== 'inboundAltitude' && key !== 'outboundAltitude') return false;
  const match = legAltitudePairMatchForLeg(i);
  if (!match) return false;
  const pairKey = match.reverse
    ? (key === 'inboundAltitude' ? 'outboundAltitude' : 'inboundAltitude')
    : key;
  let changed = setLegAltitudePairValue(match.segment, pairKey, value);
  const raw = rawLegAltitudeSegment(match.key);
  if (raw && raw !== match.segment) {
    changed = setLegAltitudePairValue(raw, pairKey, value) || changed;
  }
  return changed;
}
function applyLegAltitudeToLeg(i) {
  const leg = state.legs[i];
  if (!leg || !leg._legAltitudeAuto) return false;
  if (legAltitudeMap === null) return false;
  // Pin gate at the deepest fill point: a route pinned to another layer's
  // prefix never takes values from the loaded table — not even for legs
  // freshly pushed by syncLegs' grow loop, which calls this directly and
  // used to bypass the route-level gate (mixing two layers' altitudes in
  // one route). Unfilled legs heal when the pinned layer's table returns.
  if (routeAltPrefix !== null && legAltitudeMapPrefix &&
      legAltitudeMapPrefix !== routeAltPrefix) return false;
  const match = legAltitudeForLeg(i);
  if (match) {
    const nextInbound = Number.isFinite(match.inboundAltitude)
      ? match.inboundAltitude
      : NaN;
    const nextOutbound = Number.isFinite(match.outboundAltitude)
      ? match.outboundAltitude
      : NaN;
    const changed = !sameAltitudeValue(leg.inboundAltitude, nextInbound) ||
      !sameAltitudeValue(leg.outboundAltitude, nextOutbound) ||
      leg._legAltitudeKey !== match.key ||
      Boolean(leg._legAltitudeInboundBlocked) !== Boolean(match.inboundBlocked) ||
      Boolean(leg._legAltitudeOutboundBlocked) !== Boolean(match.outboundBlocked) ||
      Boolean(leg._legAltitudeOneWay) !== Boolean(match.outboundBlocked);
    leg.inboundAltitude = nextInbound;
    leg.outboundAltitude = nextOutbound;
    leg._legAltitudeKey = match.key;
    if (match.inboundBlocked) leg._legAltitudeInboundBlocked = 1;
    else delete leg._legAltitudeInboundBlocked;
    if (match.outboundBlocked) {
      leg._legAltitudeOutboundBlocked = 1;
      leg._legAltitudeOneWay = 1;
    } else {
      delete leg._legAltitudeOutboundBlocked;
      delete leg._legAltitudeOneWay;
    }
    return changed;
  }
  const changed = !sameAltitudeValue(leg.inboundAltitude, NaN) ||
    !sameAltitudeValue(leg.outboundAltitude, NaN) ||
    Boolean(leg._legAltitudeKey) ||
    Boolean(leg._legAltitudeInboundBlocked) ||
    Boolean(leg._legAltitudeOutboundBlocked) ||
    Boolean(leg._legAltitudeOneWay);
  leg.inboundAltitude = NaN;
  leg.outboundAltitude = NaN;
  delete leg._legAltitudeKey;
  delete leg._legAltitudeInboundBlocked;
  delete leg._legAltitudeOutboundBlocked;
  delete leg._legAltitudeOneWay;
  return changed;
}
// Identity of a leg's two endpoints (rounded coords). Used to detect when a
// waypoint was moved/snapped to a different point so a hand-edited altitude
// doesn't carry the old leg's in/out onto the new one.
// Did the leg's endpoints actually MOVE, or just wobble? The signature is 5-dp coordinates,
// i.e. ~1 m, and `drag.moved` is set by a single pixel -- so comparing signature strings made
// a 2 px nudge at high zoom count as "the pilot pointed this leg somewhere else", which reverted
// the leg to auto and (for endpoints not on a charted segment, i.e. any hand-placed point)
// blanked a typed 3500 ft in the plan card, the nav log, the profile and the export.
// The threshold is the app's own "same point" tolerance, the one sameMapPoint and the snap
// suppression already use, so "same place" means one thing everywhere.
function legEndpointsMoved(oldSig, newSig) {
  if (!oldSig || !newSig) return oldSig !== newSig;
  const parse = sig => String(sig).split('|').map(p => {
    const [lat, lng] = p.split(',').map(Number);
    return { lat, lng };
  });
  const a = parse(oldSig), b = parse(newSig);
  if (a.length !== 2 || b.length !== 2) return oldSig !== newSig;
  for (let k = 0; k < 2; k++) {
    if (!Number.isFinite(a[k].lat) || !Number.isFinite(b[k].lat)) return oldSig !== newSig;
    if (!sameMapPoint(a[k], b[k])) return true;
  }
  return false;
}
function legEndpointSig(i) {
  const a = state.waypoints[i], b = state.waypoints[i + 1];
  if (!a || !b) return '';
  return r5(a.lat) + ',' + r5(a.lng) + '|' + r5(b.lat) + ',' + r5(b.lng);
}
function applyLegAltitudesToRoute() {
  // Pin: an emptied route unpins; a route pins to the prefix of the first
  // table applied to it; a table from any OTHER layer prefix never applies.
  // The per-leg gate lives in applyLegAltitudeToLeg (covers direct callers
  // like syncLegs' grow loop); this early-return is the route-level fast
  // path plus pin adoption/unpin bookkeeping — see routeAltPrefix.
  if (!state.legs.length) { routeAltPrefix = null; return false; }
  if (legAltitudeMap === null) return false;
  if (routeAltPrefix === null) {
    if (legAltitudeMapPrefix) routeAltPrefix = legAltitudeMapPrefix;
  } else if (legAltitudeMapPrefix && legAltitudeMapPrefix !== routeAltPrefix) {
    return false;                       // wrong layer's table — leave the route alone
  }
  let changed = false;
  for (let i = 0; i < state.legs.length; i++) {
    const leg = state.legs[i];
    const sig = legEndpointSig(i);
    if (leg && !leg._legAltitudeAuto) {
      // Manual altitude: keep it — unless the leg's endpoints changed (a
      // waypoint moved/snapped elsewhere), in which case re-derive from the
      // dataset rather than keeping the previous leg's in/out.
      if (leg._altSig === undefined) {
        leg._altSig = sig;                 // adopt current; don't clobber on load
      } else if (legEndpointsMoved(leg._altSig, sig)) {
        leg._legAltitudeAuto = 1;          // endpoints changed → back to auto
        if (applyLegAltitudeToLeg(i)) changed = true;
        leg._altSig = sig;
      } else if (leg._altSig !== sig) {
        leg._altSig = sig;                 // moved, but not far enough to mean anything
      }
      continue;
    }
    if (applyLegAltitudeToLeg(i)) changed = true;
    if (leg) leg._altSig = sig;
  }
  return changed;
}
function markLegAltitudeManual(i) {
  const leg = state.legs[i];
  if (!leg) return;
  delete leg._legAltitudeAuto;
  delete leg._legAltitudeKey;
  delete leg._legAltitudeInboundBlocked;
  delete leg._legAltitudeOutboundBlocked;
  delete leg._legAltitudeOneWay;
  leg._altSig = legEndpointSig(i);         // remember which endpoints this value is for
}
// Does leg i fly back down a leg already flown? True when its two waypoints are the same
// pair as an EARLIER leg's, reversed. Exact, and needs no guess about where a turnaround
// is: on an out-and-back this picks out precisely the return legs, and on a route that
// never retraces it is false everywhere, so the direction filter simply does nothing.
// A leg flown out and then flown back sits on exactly the same line: two legs, one stroke,
// and no way to see from the chart that there are two of them or to tell which arrow belongs
// to which. Each of the pair is drawn a little to its own right instead -- out on one side,
// back on the other -- so the sortie reads as a there-and-back rather than a single line.
//
// Returns the SIGNED number of pixels to move leg i perpendicular to its own direction, or
// 0 when the leg is not part of a retraced pair. Right of the direction of travel is the
// side each leg takes, which is what a pilot flying a circuit expects to see and means the
// two never land on the same side.
function legPairOffsetPx(i) {
  const wps = (typeof state !== 'undefined' && state.waypoints) || [];
  const a = wps[i], b = wps[i + 1];
  if (!a || !b) return 0;
  // Filtered to one direction, there is only one of the pair on screen, and a line that
  // sits off to the side of the track it describes would be worse than no offset at all.
  if (typeof legDirFilter === 'string' && legDirFilter !== 'both') return 0;
  // Switched off, both directions share one line, as they did before this existed.
  if (typeof tune === 'function' && tune('splitRetracedLegs') === false) return 0;
  const px = (typeof tune === 'function') ? tune('retracedLegOffsetPx') : 5;
  if (!(px > 0)) return 0;
  const same = (p, q) => p && q &&
    (typeof sameMapPoint === 'function' ? sameMapPoint(p, q) : (p.lat === q.lat && p.lng === q.lng));
  // Is this track flown the other way anywhere in the route? That is the case worth
  // separating: out and back on one line.
  //
  // Deliberately ONE leg back and no further. A route that goes over the same track a third
  // and fourth time leaves those passes on the two lines already drawn rather than fanning
  // out: a fan reads as several different tracks, and the offset is a drawing aid, not
  // geography -- the further a line sits from the track it describes, the more it lies.
  for (let j = 0; j < wps.length - 1; j++) {
    if (j === i) continue;
    if (same(wps[j], b) && same(wps[j + 1], a)) return px;
  }
  return 0;
}
if (typeof window !== 'undefined') window.legPairOffsetPx = legPairOffsetPx;
// The leg's ends in screen pixels, with that offset applied. Drawing and hit-testing both
// go through here: a line drawn to one side and selected on the other would be worse than
// the overlap it replaces.
function legScreenEnds(i) {
  const wps = (typeof state !== 'undefined' && state.waypoints) || [];
  const A = wps[i], B = wps[i + 1];
  if (!A || !B || typeof proj !== 'function') return null;
  const a = proj(A), b = proj(B);
  const off = legPairOffsetPx(i);
  if (!off) return { a, b };
  const dx = b.x - a.x, dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (!(len > 0.5)) return { a, b };
  const nx = -dy / len, ny = dx / len;            // right of travel in screen coordinates
  return { a: { x: a.x - nx * off, y: a.y - ny * off },
           b: { x: b.x - nx * off, y: b.y - ny * off } };
}
if (typeof window !== 'undefined') window.legScreenEnds = legScreenEnds;
// How far along its own leg a default kite steps, to keep repeated passes apart.
//
// The line offset separates the two DIRECTIONS. A track flown the same way more than once --
// a-b-a-b-a-a, a training circuit, a hold -- puts those passes on one line, and their kites
// landed on exactly the same point: one pile of arrows with one set of numbers readable.
// Each repeat now sits a kite's width further along the leg, so they read as a row.
// Returns pixels along the leg direction, 0 for a leg flown once.
// A track may be flown out and back -- once each way -- and no more. a-b-a is a sortie;
// a-b-a-b is the same two legs again on top of the two already drawn, and nothing on the
// chart can tell the third pass from the first: same line, same kites, same numbers. The
// out-and-back split (legPairOffsetPx) separates exactly one pair for that reason, so the
// route builder holds the route to what the map can honestly draw.
const TRACK_PASS_LIMIT = 2;
// How many legs in `wps` fly between these two points, either way round.
function trackPassCount(wps, a, b) {
  if (!Array.isArray(wps) || !a || !b) return 0;
  const same = (p, q) => p && q &&
    (typeof sameMapPoint === 'function' ? sameMapPoint(p, q) : (p.lat === q.lat && p.lng === q.lng));
  let n = 0;
  for (let i = 0; i < wps.length - 1; i++) {
    const p = wps[i], q = wps[i + 1];
    if ((same(p, a) && same(q, b)) || (same(p, b) && same(q, a))) n++;
  }
  return n;
}
if (typeof window !== 'undefined') window.trackPassCount = trackPassCount;
// The first track in `wps` flown more times than allowed, or null. Used to vet a route
// BEFORE it is adopted: the candidate array is built, checked, and only then stored.
function routeOverflownTrack(wps) {
  if (!Array.isArray(wps)) return null;
  for (let i = 0; i < wps.length - 1; i++) {
    const a = wps[i], b = wps[i + 1];
    if (trackPassCount(wps, a, b) > TRACK_PASS_LIMIT) return { i, a, b };
  }
  return null;
}
if (typeof window !== 'undefined') window.routeOverflownTrack = routeOverflownTrack;
// Would adding `next` after the current tail fly a track a third time?
function routeAllowsNextPoint(next, wps) {
  const list = Array.isArray(wps) ? wps
    : ((typeof state !== 'undefined' && state.waypoints) || []);
  if (!next || list.length < 1) return true;
  return !routeOverflownTrack(list.concat([next]));
}
if (typeof window !== 'undefined') window.routeAllowsNextPoint = routeAllowsNextPoint;

function legIsRetrace(i) {
  const wps = (typeof state !== 'undefined' && state.waypoints) || [];
  const a = wps[i], b = wps[i + 1];
  if (!a || !b) return false;
  const same = (p, q) => p && q &&
    (typeof sameMapPoint === 'function' ? sameMapPoint(p, q) : (p.lat === q.lat && p.lng === q.lng));
  for (let j = 0; j < i; j++) {
    if (same(wps[j], b) && same(wps[j + 1], a)) return true;
  }
  return false;
}
// Where the route turns for home. The FIRST retraced leg is the answer whenever there is
// one: a leg flown back down a track already flown is direct evidence of the turn, not an
// inference, and everything after it is the way home even where it takes a different path
// and retraces nothing further. On the route this was reported from --
//
//   LLHZ -> SFAIM -> TYONA -> NTAIM -> TYONA -> HTZUK -> KNTRY
//
// only NTAIM->TYONA reverses an earlier leg, so leg 3 is the turn and legs 3-5 are the
// return, which is how the pilot flying it describes the sortie.
//
// With nothing retraced at all, fall back to the waypoint furthest from the start -- a
// sortie that goes out one way and comes back another still has a turn, it just leaves no
// reversed leg to find it by.
// The turn: the start of the first retraced leg, or -1 when the route never doubles back.
// Proof, never a guess. An earlier version fell back to "the waypoint furthest from the
// start" when nothing retraced, which read plausibly and was wrong twice over: it invented
// a turn on a straight A->B->C route, and in the comm-change path that suppressed a real
// frequency change at an arbitrary point. With no retraced leg there is no turn, the
// direction filter has nothing to divide, and the picker says so by disabling itself.
// A retraced leg is PROOF, and proof outranks a mark. On a-b-a the route turns at b and
// nowhere else: a hand-set turn on some other point would describe a sortie nobody flew, and
// clearing the one at b would leave a route that visibly doubles back with no turn at all.
// So the mark is what a route without proof needs, and only that -- a loop repeats no
// waypoint, no leg retraces, and the pilot flying LLHZ -> SFAIM -> TYONA -> RIDNG -> HTZUK
// -> KNTRY -> LLHZ knows perfectly well that TYONA is the far end. Marked in the inspector.
function routeRetraceTurnIndex() {
  const wps = (typeof state !== 'undefined' && state.waypoints) || [];
  const legs = (typeof state !== 'undefined' && state.legs) || [];
  const n = Math.min(legs.length, wps.length - 1);
  for (let i = 0; i < n; i++) {
    if (legIsRetrace(i)) return i;
  }
  return -1;
}
if (typeof window !== 'undefined') window.routeRetraceTurnIndex = routeRetraceTurnIndex;
// True when the geometry settles the turn on its own, so it is not the pilot's to move.
function routeTurnIsDefinitive() { return routeRetraceTurnIndex() >= 0; }
if (typeof window !== 'undefined') window.routeTurnIsDefinitive = routeTurnIsDefinitive;
function legRetraceTurnIndex() {
  const proven = routeRetraceTurnIndex();
  if (proven >= 0) return proven;
  const wps = (typeof state !== 'undefined' && state.waypoints) || [];
  const legs = (typeof state !== 'undefined' && state.legs) || [];
  const n = Math.min(legs.length, wps.length - 1);
  for (let i = 0; i < wps.length; i++) {
    if (wps[i] && wps[i].turn) return Math.min(i, n);
  }
  return -1;
}
// Mark (or clear) the waypoint the route turns for home at. One per route: setting a new
// one clears the old, because a route has a single far end and two would make "outbound"
// meaningless.
function setTurnWaypoint(idx) {
  const wps = (typeof state !== 'undefined' && state.waypoints) || [];
  // Nothing to set or clear on a route that proves its own turn: the mark would be ignored
  // by legRetraceTurnIndex anyway, and storing one would quietly change where the route
  // turns the moment an edit removed the retrace.
  if (typeof routeTurnIsDefinitive === 'function' && routeTurnIsDefinitive()) return false;
  const was = wps[idx] && wps[idx].turn;
  for (const w of wps) { if (w) delete w.turn; }
  if (!was && wps[idx]) wps[idx].turn = 1;
  return !was;
}
// --- the route check ---------------------------------------------------------------------
// "Can I fly this plan, at the time I mean to fly it?" Five things can say no, and until now
// each of them answered only if you went and asked it: the airspace inspector knew the route
// crossed a CTR, the NOTAM list knew a field was closed, the SIGMET layer knew where the
// weather was, and the METAR knew the ceiling -- four surfaces, none of them looking at the
// plan, and none of them looking at WHEN.
//
// Time is the part that makes it a check rather than a list. A NOTAM that closes the field
// until 10:00 is not a warning on a flight that lands at 11:00, and a danger area live from
// 09:00 is not a warning on a leg flown at 08:20. Every finding here is tested against the
// window the aeroplane is actually in that piece of airspace, built from the departure time
// and the leg times the rest of the app already flies by (routeProfile).
//
// Pure: no DOM, no fetch, no clock of its own. Everything arrives in `input` so the same
// function answers for a plan on screen, a saved route, or a test.
const ROUTE_CHECK_SAMPLES = 24;          // points along a leg; a leg can cross without an end in
// Severity: `stop` is a rule ("closed", "inside controlled airspace"), `warn` is a condition
// worth knowing that is not in itself a refusal. Nothing here decides whether a flight is
// legal -- the pilot does, and the sheet says so.
function routeCheckWindows(legTimesH, departAtMs) {
  const out = [];
  let t = Number.isFinite(departAtMs) ? departAtMs : Date.now();
  for (const h of (legTimesH || [])) {
    const dur = Number.isFinite(h) && h > 0 ? h * 3600000 : 0;
    out.push({ from: t, to: t + dur });
    t += dur;
  }
  return out;
}
// Does [aFrom,aTo] overlap [bFrom,bTo]? An open end (null/NaN) is "always", which is what a
// NOTAM with no end and a permanent danger area both mean.
function routeCheckOverlaps(aFrom, aTo, bFrom, bTo) {
  const af = Number.isFinite(aFrom) ? aFrom : -Infinity;
  const at = Number.isFinite(aTo) ? aTo : Infinity;
  const bf = Number.isFinite(bFrom) ? bFrom : -Infinity;
  const bt = Number.isFinite(bTo) ? bTo : Infinity;
  return af <= bt && bf <= at;
}
// Points along a leg, ends included. A leg can pass clean through an area with neither end in
// it -- the airspace inspector samples for the same reason.
function routeCheckSamples(a, b, n) {
  const out = [];
  const steps = Math.max(2, n || ROUTE_CHECK_SAMPLES);
  for (let k = 0; k < steps; k++) {
    const t = k / (steps - 1);
    out.push({ lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t, t });
  }
  return out;
}
// The points of a leg to try against one area: close enough together that none steps over it. A
// fixed 24 a leg let a 30 NM leg pass through a 1 km circle unseen (A-17 has dozens of those).
// Nothing at all when the leg's box and the area's do not meet.
function airspaceLegSamples(area, a, b) {
  const ring = area && area.ring;
  if (!Array.isArray(ring) || !(area.areaNm2 > 0)) return routeCheckSamples(a, b);
  const box = area._box || (area._box = [0, 1].map(k => [Math.min(...ring.map(p => p[k])), Math.max(...ring.map(p => p[k]))]));
  if (Math.max(a.lat, b.lat) < box[0][0] || Math.min(a.lat, b.lat) > box[0][1]
    || Math.max(a.lng, b.lng) < box[1][0] || Math.min(a.lng, b.lng) > box[1][1]) return [];
  const step = Math.max(0.02, Math.sqrt(area.areaNm2) / 8);
  return routeCheckSamples(a, b, Math.min(1500, Math.max(ROUTE_CHECK_SAMPLES, Math.ceil(routeCheckNmBetween(a, b) / step))));
}
// Great-circle-ish distance in NM, good enough at Israeli scales for a radius test.
function routeCheckNmBetween(p, q) {
  const dLat = (q.lat - p.lat) * 60;
  const dLng = (q.lng - p.lng) * 60 * Math.cos((p.lat + q.lat) / 2 * Math.PI / 180);
  return Math.hypot(dLat, dLng);
}
// Comm failure: the published procedure for each of the three fields that have one, ranked by
// how far the aeroplane has to fly to reach it. Pure -- data and lookups in, options out -- so
// it can be checked without a map.
//
// Each field's options are its published entry points; the aeroplane is routed to one and on to
// the field at that entry's published altitude. The best entry is the one with the shortest
// TOTAL leg (here -> entry -> field), not the nearest entry: the nearest entry to a Haifa
// arrival from the south can be on the far side of the field.
//
// `wpAt(code)` and `fieldAt(icao)` return {lat, lng} or null. Anything that does not resolve is
// skipped rather than guessed at: an entry point missing from the graph must drop out, not
// become a point at 0,0.
// Which of `codes` (training-area numbers) the point lies in, by ray cast over the traced
// outlines in the field's `trainingAreas`; null when none, or when the field has no outlines.
function commFailAreaAt(training, codes, pos) {
  const polys = training && training.areas;
  if (!polys || !Array.isArray(codes)) return null;
  for (const code of codes) {
    const poly = polys[String(code)];
    if (!Array.isArray(poly) || poly.length < 3) continue;
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [yi, xi] = poly[i];
      const [yj, xj] = poly[j];
      if ((yi > pos.lat) !== (yj > pos.lat)
          && pos.lng < (xj - xi) * (pos.lat - yi) / (yj - yi) + xi) inside = !inside;
    }
    if (inside) return String(code);
  }
  return null;
}

function commFailOptions(data, pos, wpAt, fieldAt) {
  if (!data || !data.fields || !pos || !Number.isFinite(pos.lat) || !Number.isFinite(pos.lng)) return [];
  const best = [];
  for (const icao of Object.keys(data.fields)) {
    const f = data.fields[icao] || {};
    const field = fieldAt(icao);
    if (!field) continue;
    let pick = null;
    for (const e of (Array.isArray(f.entries) ? f.entries : [])) {
      const wp = e && wpAt(e.wp);
      if (!wp || !Number.isFinite(e.alt)) continue;
      const toEntryNm = routeCheckNmBetween(pos, wp);
      const totalNm = toEntryNm + routeCheckNmBetween(wp, field);
      // A second published altitude for the same entry, flown only from named training areas
      // (Herzliya's BAZRA: 1,600 from afar, 1,200 from areas 3, 8 and 9). Inside one of those
      // areas that entry is THE way back -- the chart draws the line from the areas to it --
      // so it wins whatever is nearer, at the areas' altitude.
      const fromAreas = e.fromAreas && Number.isFinite(e.fromAreas.alt) && Array.isArray(e.fromAreas.areas)
        ? { alt: e.fromAreas.alt, areas: e.fromAreas.areas.slice() } : null;
      const inArea = fromAreas ? commFailAreaAt(f.trainingAreas, fromAreas.areas, pos) : null;
      const better = !pick || (inArea && !pick.inArea) || (!pick.inArea && totalNm < pick.totalNm);
      if (!better) continue;
      pick = { icao, entry: e.wp, alt: inArea ? fromAreas.alt : e.alt,
        entryAt: { lat: wp.lat, lng: wp.lng }, fieldAt: { lat: field.lat, lng: field.lng },
        toEntryNm, totalNm, phone: typeof f.phone === 'string' ? f.phone : '', fromAreas, inArea };
    }
    if (pick) best.push(pick);
  }
  return best.sort((a, b) => a.totalNm - b.totalNm);
}

// A vertical band against a planned altitude. `base`/`top` null means "no stated limit" --
// surface and unlimited respectively, which is how both feeds write them.
function routeCheckAltInBand(altFt, baseFt, topFt) {
  if (!Number.isFinite(altFt)) return null;            // nothing planned: cannot say
  const lo = Number.isFinite(baseFt) ? baseFt : -Infinity;
  const hi = Number.isFinite(topFt) ? topFt : Infinity;
  return altFt >= lo && altFt <= hi;
}

// --- cloud along the route ------------------------------------------------------------------
// METAR and TAF are POINTS, at aerodromes. The cloud that traps a VFR flight is usually the
// cloud between them -- a sea-breeze layer over the coastal plain, a hill fog on the ridge --
// and no aerodrome report says anything about it.
//
// So the route is sampled along its own length and the air asked about at each point. The base
// is the classic spread rule: cloud forms where the parcel cools to its dew point, which is
// about 400 ft for every degree the surface temperature is above it. It is an ESTIMATE of a
// convective base, not an observation, and everything downstream says so -- a derived figure
// dressed as a METAR would be a wrong number wearing the shape of a right one.
const ROUTE_CHECK_SAMPLE_NM = 10;
// How near a field the route does not name has to be for its weather to count; the same 15 NM
// routecheck.js uses to choose which fields' METARs to send.
const ROUTE_CHECK_WX_NEAR_NM = 15;
// A base is only a CEILING when the sky is broken or worse. Broken starts at five eighths, so
// the cover has to be at least that before a base is worth a pilot's attention: below it there
// is a layer, but there is also a way through.
const ROUTE_CHECK_CEILING_COVER_PCT = 62;
const ROUTE_CHECK_FT_PER_DEG_SPREAD = 400;
const ROUTE_CHECK_FT_PER_M = 3.28084;

// Points along the whole route, one every `everyNm`, each carrying the leg it belongs to and
// how far along that leg it is -- which is what lets a time be put on it later.
function routeCheckSamplePoints(wps, everyNm) {
  const step = Number(everyNm) > 0 ? Number(everyNm) : ROUTE_CHECK_SAMPLE_NM;
  const out = [];
  if (!Array.isArray(wps) || wps.length < 2) return out;
  for (let i = 0; i + 1 < wps.length; i++) {
    const a = wps[i], b = wps[i + 1];
    if (!a || !b) continue;
    const legNm = routeCheckNmBetween(a, b);
    // Every leg contributes its start, however short it is: a two-mile leg is still a place the
    // aeroplane goes, and a sampler that skipped it would leave a hole in the route.
    const n = Math.max(1, Math.ceil(legNm / step));
    for (let k = 0; k < n; k++) {
      const t = k / n;
      out.push({
        lat: a.lat + (b.lat - a.lat) * t,
        lng: a.lng + (b.lng - a.lng) * t,
        leg: i,
        alongNm: legNm * t,
        legNm,
      });
    }
  }
  const last = wps[wps.length - 1];
  out.push({ lat: last.lat, lng: last.lng, leg: wps.length - 2, alongNm: null, legNm: null });
  return out;
}
// The spread rule. Rounded to the nearest hundred feet, because that is the precision the rule
// has -- printing 3,847 ft would claim an accuracy the method does not possess.
function routeCheckCloudBaseAglFt(tempC, dewC) {
  if (!Number.isFinite(tempC) || !Number.isFinite(dewC)) return null;
  const spread = tempC - dewC;
  if (spread < 0) return 0;                       // saturated at the surface: it is on the deck
  return Math.round(spread * ROUTE_CHECK_FT_PER_DEG_SPREAD / 100) * 100;
}
// One finding per leg, at its worst point, rather than one per sample: a 90 NM route sampled
// every ten miles is nine rows saying the same thing, which is a panel nobody reads.
function routeCheckCloudFindings(samples, legs, windows) {
  const worst = new Map();
  for (const s of (samples || [])) {
    if (!s || !Number.isFinite(s.baseFtAgl)) continue;
    if (!(Number(s.lowCoverPct) >= ROUTE_CHECK_CEILING_COVER_PCT)) continue;
    const elevFt = Number.isFinite(s.elevFt) ? s.elevFt : 0;
    const baseAmsl = s.baseFtAgl + elevFt;
    const legAlt = (legs && legs[s.leg] && Number.isFinite(legs[s.leg].inboundAltitude))
      ? legs[s.leg].inboundAltitude : null;
    // Same rule as the fields above: nothing planned is nothing to measure against, not a
    // reason to stay quiet.
    if (legAlt !== null && baseAmsl - legAlt >= 1000) continue;
    const had = worst.get(s.leg);
    if (!had || baseAmsl < had.baseFtAmsl) {
      worst.set(s.leg, {
        kind: 'cloudbase', severity: 'warn', leg: s.leg,
        baseFtAmsl: baseAmsl, baseFtAgl: s.baseFtAgl, groundFt: Math.round(elevFt),
        coverPct: Math.round(Number(s.lowCoverPct)), altFt: legAlt,
        noAltitude: legAlt === null,
        lat: s.lat, lng: s.lng, estimated: true,
        from: (windows && windows[s.leg] && windows[s.leg].from) || null,
        to: (windows && windows[s.leg] && windows[s.leg].to) || null,
      });
    }
  }
  return [...worst.values()];
}
if (typeof window !== 'undefined') {
  window.routeCheckSamplePoints = routeCheckSamplePoints;
  window.routeCheckCloudBaseAglFt = routeCheckCloudBaseAglFt;
  window.routeCheckCloudFindings = routeCheckCloudFindings;
}

// The check itself. `input` carries everything: the route, when it leaves, and the four
// datasets. Missing data is missing, not clear -- a source that could not be read says so
// rather than contributing a silent "nothing found", because "no NOTAMs" and "no NOTAM data"
// are opposite answers to a pilot.
function routeCheckFindings(input) {
  const o = input || {};
  const wps = Array.isArray(o.waypoints) ? o.waypoints : [];
  const legs = Array.isArray(o.legs) ? o.legs : [];
  // `unchecked` is a source nobody could read at all. `partial` is a source that answered, but
  // not completely -- a TAF whose raw text could not be parsed into periods, say. Both are the
  // opposite of "nothing found", and a sheet that blurs them tells a pilot the sky is clear
  // when what it means is that it could not look.
  const out = { findings: [], unchecked: [], partial: [], from: null, to: null };
  if (wps.length < 2 || !legs.length) return out;
  const windows = routeCheckWindows(o.legTimesH || [], o.departAtMs);
  out.from = windows.length ? windows[0].from : (o.departAtMs || null);
  out.to = windows.length ? windows[windows.length - 1].to : out.from;
  const altOf = (i) => {
    const v = legs[i] && legs[i].inboundAltitude;
    return Number.isFinite(v) ? v : null;
  };
  const add = (f) => { out.findings.push(f); };
  const legWindow = (i) => windows[i] || { from: out.from, to: out.to };

  // --- airspace ------------------------------------------------------------------------
  // Only what the route is INSIDE. Crossing above the top or below the base is the answer a
  // pilot planned for, and a check that shouted about it would be a check nobody reads.
  if (!Array.isArray(o.airspace)) out.unchecked.push('airspace');
  else {
    const edgeNm = typeof tune === 'function' && Number.isFinite(Number(tune('routeCheckAirspaceEdgeNm')))
      ? Number(tune('routeCheckAirspaceEdgeNm')) : 0.2;
    const ends = [wps[0], wps[wps.length - 1]].filter(Boolean);
    for (const a of o.airspace) {
      if (!a || typeof o.contains !== 'function') continue;
      // The CTR of the field the flight leaves from or lands at is where it is going, not
      // something it crosses: the pilot is talking to that tower anyway (reported on LLHZ-LLHA:
      // "we supposed to land in llha, not pass ctr"). Another field's CTR on the way still is.
      if (a.kind === 'ctr' && ends.some(p => o.contains(a, p))) continue;
      if (a.balloonsOnly) continue;                     // LLR31: closed to balloon flights, nobody else
      // On a small circle 0.2 NM is most of it: never more than a quarter of the way in.
      const edge = a.areaNm2 > 0 ? Math.min(edgeNm, Math.sqrt(a.areaNm2 / Math.PI) / 4) : edgeNm;
      for (let i = 0; i < legs.length; i++) {
        const w1 = wps[i], w2 = wps[i + 1];
        if (!w1 || !w2) continue;
        // Inside means further in than the edge tolerance: a published route that runs along an
        // area's boundary sits a few hundred feet either side of the drawn line, and flagging it
        // was wrong (reported: Habonim on LLHZ-LLHA, "we pass on its border, not inside" -- the
        // coastal route is ~0.08 NM in by the polygon).
        const hit = airspaceLegSamples(a, w1, w2).some(p => o.contains(a, p)
          && !(Array.isArray(a.ring) && routeCheckNmToRing(p, a.ring) <= edge));
        if (!hit) continue;
        const alt = altOf(i);
        const inBand = routeCheckAltInBand(alt, a.lowerFt, a.upperFt);
        if (inBand === false) continue;                 // over the top or under the base
        add({
          // A danger area is a hazard to weigh, not a closure.
          kind: 'airspace', severity: inBand === null || a.kind === 'danger' ? 'warn' : 'stop', leg: i,
          name: a.name || a.id || '', airspaceClass: a.class || '',
          lowerFt: a.lowerFt, upperFt: a.upperFt, altFt: alt,
          noAltitude: inBand === null,
          from: legWindow(i).from, to: legWindow(i).to,
        });
        break;                                          // one finding per area, not per leg
      }
    }
  }

  // --- NOTAMs --------------------------------------------------------------------------
  // Two ways a NOTAM lands on a plan: it sits on the route, or it names one of its fields.
  // Both are only findings while they are in force during the window the aeroplane is there.
  if (!Array.isArray(o.notams)) out.unchecked.push('notams');
  else {
    const fieldCodes = new Set();
    for (const k of [0, wps.length - 1]) {
      const n = (wps[k] && wps[k].name || '').trim().toUpperCase();
      if (/^[A-Z]{4}$/.test(n)) fieldCodes.add(n);
    }
    for (const n of o.notams) {
      if (!n) continue;
      const from = Date.parse(n.start), to = Date.parse(n.end);
      let leg = null;
      const g = n.geom;
      if (g && g.type === 'circle' && Number.isFinite(g.lat) && Number.isFinite(g.lng)) {
        for (let i = 0; i < legs.length; i++) {
          const w1 = wps[i], w2 = wps[i + 1];
          if (!w1 || !w2) continue;
          const near = routeCheckSamples(w1, w2)
            .some(p => routeCheckNmBetween(p, g) <= (Number(g.radiusNm) || 0));
          if (near) { leg = i; break; }
        }
      }
      const onField = fieldCodes.has((n.icao || '').trim().toUpperCase());
      if (leg === null && !onField) continue;
      const win = leg === null ? { from: out.from, to: out.to } : legWindow(leg);
      if (!routeCheckOverlaps(from, to, win.from, win.to)) continue;
      // Closed at the time the plan uses it -- the departure's, the arrival's -- stops the plan.
      const R = window.NavAid && NavAid.runwayRules;
      const shutAt = (k, t) => onField && R && Number.isFinite(t) && R.fieldShut(n, t) &&
        (wps[k].name || '').trim().toUpperCase() === (n.icao || '').trim().toUpperCase();
      const closed = shutAt(0, out.from) ? 'dep' : shutAt(wps.length - 1, out.to) ? 'arr' : null;
      add({
        kind: 'notam', severity: closed ? 'stop' : 'warn', closed, leg, id: n.id || '', icao: n.icao || '',
        text: n.text || '', onField, from, to,
      });
    }
  }

  // --- SIGMET / AIRMET ------------------------------------------------------------------
  // The hazard polygons the significant-weather chart draws, as data: a polygon, a band and a
  // validity. Crossed inside the band while it is in force is the only combination that is a
  // finding -- an area the route passes under is not one.
  if (!Array.isArray(o.hazards)) out.unchecked.push('hazards');
  else {
    for (const h of o.hazards) {
      if (!h || !Array.isArray(h.coords) || h.coords.length < 3) continue;
      const from = Number(h.validFrom) * 1000, to = Number(h.validTo) * 1000;
      for (let i = 0; i < legs.length; i++) {
        const w1 = wps[i], w2 = wps[i + 1];
        if (!w1 || !w2) continue;
        if (!routeCheckOverlaps(from, to, legWindow(i).from, legWindow(i).to)) continue;
        const hit = routeCheckSamples(w1, w2)
          .some(p => routeCheckPointInRing(p, h.coords));
        if (!hit) continue;
        const alt = altOf(i);
        if (routeCheckAltInBand(alt, h.base, h.top) === false) continue;
        add({
          kind: 'hazard', severity: 'warn', leg: i,
          hazard: h.hazard || '', qualifier: h.qualifier || '',
          baseFt: h.base, topFt: h.top, altFt: alt,
          from, to,
        });
        break;
      }
    }
  }

  // --- ceiling ---------------------------------------------------------------------------
  // CVFR requires clearance below BKN/OVC, not merely a planned altitude below the base.
  if (!Array.isArray(o.wx)) out.unchecked.push('ceiling');
  else {
    const names = new Set(wps.map(w => (w && w.name || '').trim().toUpperCase()));
    // The gatherer sends the fields within ROUTE_CHECK_WX_NEAR_NM of the route, not only the ones
    // it names: a route past Haifa cares what Haifa reports. Keeping only named fields here threw
    // those away, so BKN015 at LLHA under a 2,500 ft leg flown past it said nothing. A field the
    // route does not name counts when it is that close, and only against the legs passing it.
    const samples = routeCheckSamplePoints(wps, ROUTE_CHECK_SAMPLE_NM);
    const fieldPos = (icao) => {
      const af = (Array.isArray(window.airfields) ? window.airfields : [])
        .find(f => f && String(f.icao || f.name || '').trim().toUpperCase() === icao);
      return af && Number.isFinite(af.lat) && Number.isFinite(af.lng) ? af : null;
    };
    for (const st of o.wx) {
      if (!st) continue;
      const icao = (st.icao || '').trim().toUpperCase();
      let nearLegs = null;   // null = a field the route names: every leg, as before
      if (!names.has(icao)) {
        const pos = Number.isFinite(st.lat) && Number.isFinite(st.lng) ? st : fieldPos(icao);
        if (!pos) continue;
        nearLegs = new Set(samples
          .filter(p => routeCheckNmBetween(p, pos) <= ROUTE_CHECK_WX_NEAR_NM).map(p => p.leg));
        if (!nearLegs.size) continue;
      }
      // A field that published a TAF whose periods could not be worked out is a field this
      // check has only half looked at: the METAR is current weather, and the forecast is the
      // half a PLAN needs.
      if (st.tafUnreadable && !out.partial.includes('ceiling')) out.partial.push('ceiling');
      // What the field is reporting NOW, and what it is forecast to be while the flight is
      // there. Reported as one field's worst case in the window, not one row per TAF period:
      // a five-period TAF would otherwise fill the panel by itself.
      const sets = [{ clouds: st.clouds, forecast: false, from: out.from, to: out.to }];
      for (const p of (Array.isArray(st.taf) ? st.taf : [])) {
        if (!p || !Number.isFinite(p.from) || !Number.isFinite(p.to)
            || p.to <= out.from || p.from >= out.to) continue;
        sets.push({ clouds: p.clouds, forecast: true, from: p.from, to: p.to });
      }
      let worst = null;
      for (const set of sets) {
        for (let i = 0; i < legs.length; i++) {
          if (nearLegs && !nearLegs.has(i)) continue;
          const altitude = altOf(i);
          const flightWindow = legWindow(i);
          if (set.forecast && (set.to <= flightWindow.from || set.from >= flightWindow.to)) continue;
          for (const layer of routeCheckLayersBelow(set.clouds, altitude, st.elevationFt)) {
            // A ceiling takes precedence over scattered cloud.
            const better = !worst
              || (layer.ceiling && !worst.ceiling)
              || (layer.ceiling === worst.ceiling && layer.baseFt < worst.baseFt);
            if (better) worst = Object.assign({}, layer, set, { leg: i, altFt: altitude });
          }
        }
      }
      if (!worst) continue;
      add({
        // A ceiling is a lid; a scattered layer is not, and calling it one would be wrong in the
        // other direction. Two kinds, so the sheet can say which it is.
        kind: worst.ceiling ? 'ceiling' : 'layer',
        severity: 'warn', leg: worst.leg,
        icao: st.icao || '', ceilingFt: worst.baseFt, cover: worst.cover,
        forecast: !!worst.forecast, altFt: worst.altFt,
        noAltitude: !Number.isFinite(worst.altFt),
        from: worst.from, to: worst.to,
      });
    }
  }

  // --- cloud between the fields -----------------------------------------------------------
  // The same quantity as the ceiling above -- a cloud base -- from a different source, which is
  // why they are two sources and not one. That one is OBSERVED, at a point, by an aerodrome
  // that happens to be on the route. This one is ESTIMATED, everywhere along it, from a
  // forecast. Blending them would hide which is which, and a pilot weighs a METAR and a spread
  // rule differently. Sampled along the route, so a layer over the middle of a leg is found
  // where a METAR at either end would have said nothing.
  if (!Array.isArray(o.cloud)) out.unchecked.push('cloud');
  else for (const f of routeCheckCloudFindings(o.cloud, legs, windows)) add(f);

  out.findings.sort((a, b) => (a.severity === b.severity ? 0 : (a.severity === 'stop' ? -1 : 1))
    || ((a.leg === null ? 99 : a.leg) - (b.leg === null ? 99 : b.leg)));
  return out;
}
// Every reported layer that sits at or below a planned altitude, lowest first.
//
// The first version of this took only BROKEN and OVERCAST, on the grounds that scattered is not
// a ceiling. That is true as a definition and wrong as a rule: reported as "LLHZ to LLHA should
// notify on clouds, too low, SCT to BKN" -- and the TAF said SCT018 with PROB40 TEMPO BKN015
// while the METAR said CAVOK. A scattered layer at 1,800 ft under a leg planned at 3,000 is
// exactly what a VFR flight needs told; what it must not be told is that it is a ceiling.
function routeCheckLayersBelow(clouds, altFt, elevationFt = 0) {
  const out = [];
  if (!Array.isArray(clouds)) return out;
  // No planned altitude is no LIMIT, not "nothing qualifies". A leg nobody has typed an
  // altitude on cannot be called clear of the cloud under it -- the airspace check says
  // "crossed, and no altitude is planned for that leg" for exactly this reason, and cloud used
  // to go quiet instead: `Number.isFinite(null)` is false, so the guard returned an empty list
  // and the source row then read "nothing", which is not what it knew.
  const limit = Number.isFinite(altFt) ? altFt : Infinity;
  for (const c of clouds) {
    if (!c || !Number.isFinite(c.base)) continue;
    const cover = String(c.cover || '').toUpperCase();
    if (!['FEW', 'SCT', 'BKN', 'OVC'].includes(cover)) continue;
    const ceiling = cover === 'BKN' || cover === 'OVC';
    // A METAR's bases are above the FIELD; a planned altitude is above the sea.
    const baseFt = c.base + (Number.isFinite(elevationFt) ? elevationFt : 0);
    // The two tests differ on purpose. A ceiling is a lid, and VFR wants a thousand feet under
    // it, so a ceiling within 1,000 ft of the planned level is already a problem. Scattered is
    // not a lid -- there is a way through it -- so it is only worth saying when the flight
    // would actually be in it.
    if (ceiling ? baseFt - limit >= 1000 : baseFt > limit) continue;
    out.push({ baseFt, cover, ceiling });
  }
  return out.sort((a, b) => a.baseFt - b.baseFt);
}
// The ceiling: the lowest BROKEN or OVERCAST base. Few and scattered are not a ceiling -- that
// is the definition, which is why routeCheckLayersBelow above reports them as something else
// rather than as this.
function routeCheckCeilingFt(clouds) {
  if (!Array.isArray(clouds)) return null;
  let low = null;
  for (const c of clouds) {
    if (!c || (c.cover !== 'BKN' && c.cover !== 'OVC')) continue;
    if (!Number.isFinite(c.base)) continue;
    low = low === null ? c.base : Math.min(low, c.base);
  }
  return low;
}
// Ray casting on lat/lng directly: these polygons are a degree or two across, where the
// difference from a projected test is far below the width of the areas themselves.
// The distance in NM from a point to the nearest edge of a ring of [lat, lng] -- how far inside
// (or outside) an area the point is. Flat-earth per edge, which is exact enough at these sizes.
function routeCheckNmToRing(p, ring) {
  const kx = 60 * Math.cos(p.lat * Math.PI / 180), ky = 60;
  let best = Infinity;
  for (let j = 0; j < ring.length; j++) {
    const A = ring[j], B = ring[(j + 1) % ring.length];
    const ax = (A[1] - p.lng) * kx, ay = (A[0] - p.lat) * ky;
    const dx = (B[1] - A[1]) * kx, dy = (B[0] - A[0]) * ky;
    const L = dx * dx + dy * dy;
    const t = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}
function routeCheckPointInRing(pt, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const yi = ring[i][0], xi = ring[i][1], yj = ring[j][0], xj = ring[j][1];
    if ((yi > pt.lat) !== (yj > pt.lat)
      && pt.lng < (xj - xi) * (pt.lat - yi) / ((yj - yi) || 1e-12) + xi) inside = !inside;
  }
  return inside;
}
if (typeof window !== 'undefined') {
  window.routeCheckFindings = routeCheckFindings;
  window.routeCheckNmToRing = routeCheckNmToRing;
  window.routeCheckWindows = routeCheckWindows;
  window.routeCheckCeilingFt = routeCheckCeilingFt;
  window.routeCheckLayersBelow = routeCheckLayersBelow;
  window.routeCheckPointInRing = routeCheckPointInRing;
  window.routeCheckOverlaps = routeCheckOverlaps;
}

// Where the cumulative clock starts. Departure by default -- that is what a cumulative time IS
// -- but a pilot flying a leg of somebody else's plan, or picking the route up at a reporting
// point, wants the times counted from where they actually start. One per route: two origins
// would make "cumulative" mean nothing, the same reason there is one turning point.
function routeTimerIndex() {
  const wps = (typeof state !== 'undefined' && state.waypoints) || [];
  for (let i = 0; i < wps.length; i++) if (wps[i] && wps[i].timerStart) return i;
  return -1;
}
if (typeof window !== 'undefined') window.routeTimerIndex = routeTimerIndex;
// Set it, move it, or press it again to clear it. The departure point is not a mark: the clock
// already starts there, so asking for it is asking for the default and it clears instead.
function setTimerWaypoint(idx) {
  const wps = (typeof state !== 'undefined' && state.waypoints) || [];
  const was = !!(wps[idx] && wps[idx].timerStart);
  for (const w of wps) { if (w) delete w.timerStart; }
  if (!was && idx > 0 && wps[idx]) { wps[idx].timerStart = 1; return true; }
  return false;
}
if (typeof window !== 'undefined') window.setTimerWaypoint = setTimerWaypoint;

// Where the cumulative count restarts at zero: a landing at a field on the way, then the next
// part of the flight. Unlike the start mark above, any number of points can hold one, and the
// legs before a reset keep their times -- the count just begins again from there. Not on the
// departure (the count already starts there) or the destination (nothing follows it).
// A mid-route point on an airfield resets by default -- that is where a pilot lands on the way.
// The waypoint's timerReset overrides it either way: 1 resets, 0 does not, absent = automatic.
function timerResetAuto(w) {
  return !!(w && typeof airfieldAtWaypoint === 'function' && airfieldAtWaypoint(w));
}
function timerResetAt(idx) {
  const wps = (typeof state !== 'undefined' && state.waypoints) || [];
  const w = wps[idx];
  if (!w || idx <= 0 || idx >= wps.length - 1) return false;
  if (w.timerReset === 1) return true;
  if (w.timerReset === 0) return false;
  return timerResetAuto(w);
}
if (typeof window !== 'undefined') window.timerResetAt = timerResetAt;
function routeTimerResets() {
  const wps = (typeof state !== 'undefined' && state.waypoints) || [];
  const out = [];
  for (let i = 1; i < wps.length - 1; i++) if (timerResetAt(i)) out.push(i);
  return out;
}
if (typeof window !== 'undefined') window.routeTimerResets = routeTimerResets;
// Flip it at one point. Returns whether the point resets afterwards. An override is stored only
// while it differs from the automatic answer, so flipping back hands the point back to "auto".
function toggleTimerReset(idx) {
  const wps = (typeof state !== 'undefined' && state.waypoints) || [];
  const w = wps[idx];
  if (!w || idx <= 0 || idx >= wps.length - 1) return false;
  const next = !timerResetAt(idx);
  if (next === timerResetAuto(w)) delete w.timerReset;
  else w.timerReset = next ? 1 : 0;
  return next;
}
if (typeof window !== 'undefined') window.toggleTimerReset = toggleTimerReset;

// Is leg i off the cumulative clock? Two reasons, and they behave the same way: it lies inside
// the departure CTR, or it runs before the waypoint the pilot started the clock at. Off the
// clock means NO cumulative kite -- not a kite reading '--'. The departure airfield does not get
// one either, and a label that says nothing is a label to read and discard. One predicate, so
// the drawing and the hit test cannot disagree about which legs have a kite to grab.
function legOffCumClock(i) {
  if (typeof legInsideCtr === 'function' && legInsideCtr(i)) return true;
  const at = typeof routeTimerIndex === 'function' ? routeTimerIndex() : -1;
  return at > 0 && i < at;
}
if (typeof window !== 'undefined') window.legOffCumClock = legOffCumClock;

function legTurnaroundIndex() { return legRetraceTurnIndex(); }
// Should leg i be shown, given the direction filter? Everything from the turnaround
// on counts as the return -- not just the legs that literally retrace. This is the
// shared gate for every route-bound visual and hit target.
function legDirVisible(i) {
  const f = (typeof legDirFilter === 'string') ? legDirFilter : 'both';
  if (f !== 'out' && f !== 'back') return true;
  const t = legRetraceTurnIndex();
  if (t < 0) return true;             // no turn: nothing to divide, so hide nothing
  return f === 'out' ? i < t : i >= t;
}
function legDirVisibleIndexes() {
  const legs = (typeof state !== 'undefined' && state.legs) || [];
  const f = (typeof legDirFilter === 'string') ? legDirFilter : 'both';
  const t = (f === 'out' || f === 'back') ? legRetraceTurnIndex() : -1;
  const indexes = [];
  if (t < 0) {
    for (let i = 0; i < legs.length; i++) indexes.push(i);
    return indexes;
  }
  const start = f === 'back' ? t : 0;
  const end = f === 'out' ? t : legs.length;
  for (let i = start; i < end; i++) indexes.push(i);
  return indexes;
}
function legDirWaypointVisible(i) {
  const f = (typeof legDirFilter === 'string') ? legDirFilter : 'both';
  if (f !== 'out' && f !== 'back') return true;
  const t = legRetraceTurnIndex();
  if (t < 0) return true;
  return f === 'out' ? i <= t : i >= t;
}
function routeNoteDirVisible(note) {
  if (!note) return false;
  // A way-back callout belongs to the return path and shows only with it.
  if (note.ret && !(typeof returnCommOn === 'function' && returnCommOn())) return false;
  if (note.rp && Number.isInteger(note.rp.leg)) return legDirVisible(note.rp.leg);
  if (!note.cc || !Array.isArray(state.waypoints)) return true;
  const canonical = value => typeof canonicalNavWaypointName === 'function'
    ? canonicalNavWaypointName(value) : String(value || '').trim();
  const key = canonical(note.cc);
  let routeBound = false;
  for (let i = 0; i < state.waypoints.length; i++) {
    const wp = state.waypoints[i];
    if (!wp || canonical(wp.name) !== key) continue;
    routeBound = true;
    if (legDirWaypointVisible(i)) return true;
  }
  return !routeBound;
}
function routeSelectionDirVisible(selection) {
  if (!selection) return true;
  if (selection.type === 'leg') return legDirVisible(selection.index);
  if (selection.type === 'wp') return legDirWaypointVisible(selection.index);
  if (selection.type === 'note') return routeNoteDirVisible(state.notes[selection.index]);
  return true;
}
function legAllowsReturn(i) {
  const leg = state.legs[i];
  return !(leg && (leg._legAltitudeOutboundBlocked || leg._legAltitudeOneWay));
}
// The charted altitude for a leg, from the route graph's edges — read from
// the pristine ORIGIN map, never the live (route-editable) lookup. The leg
// inspector uses this for its default / reset-to-charted value so a hand-edited
// altitude elsewhere doesn't redefine what "charted" means in the inspector.
function legAltitudeOriginForLeg(i) {
  if (!legAltitudeOriginMap || !state.waypoints[i] || !state.waypoints[i + 1]) return null;
  const [from, to] = legPublishedEnds(i).map(legAltitudePointAtWaypoint);
  if (!from || !to || from === to) return null;
  const resolve = (segment, reverse) => {
    const inboundAltitude = reverse ? segment.outboundAltitude : segment.inboundAltitude;
    const outboundAltitude = reverse ? segment.inboundAltitude : segment.outboundAltitude;
    if (!Number.isFinite(inboundAltitude) && !Number.isFinite(outboundAltitude)) return null;
    return { inboundAltitude, outboundAltitude };
  };
  const row = legAltitudeOriginMap[legAltitudeKey(from, to)];
  if (row) { const m = resolve(row, row.from !== from); if (m) return m; }
  return null;
}
