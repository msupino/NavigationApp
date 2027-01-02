// gps.js — device-GPS track recorder. Loaded after gdrive.js, before ui.js.
// Records the flown path, shows a live own-ship + breadcrumb, and on stop
// auto-saves a timestamped saved-route entry (simplified route + raw track).

var gpsRecording = false;
var gpsTrack = [];          // [{lat,lng,t,alt,acc}]
var gpsWatchId = null;
var gpsOwn = null;          // {lat,lng,hdg} last fix for own-ship rendering
var gpsWakeLock = null;     // Screen Wake Lock sentinel held while a position is on screen

// True while any own-ship position source is live: real GPS (recording or just showing
// location) or a connected simulator. interact.js's waypoint-drag handlers check this to
// freeze the route plan mid-flight -- moving a waypoint out from under an in-progress leg
// is exactly the edge case that can spuriously fire/miss the leg-approach and TOP alerts
// (see gpsCheckLegAlerts's own _gpsAlertMinDistNm comment). This gates the MOVE; whether a
// tap also opens the inspector is gpsTrackingLive's business, below.
// A position is driving the map: a recording, Location, or a connected simulator. Everything
// that exists BECAUSE the aircraft is moving hangs on this -- the in-flight control column,
// the ATIS marker, the layout lock -- because from the map's point of view a sim feed and a
// real fix are the same thing, and testing a flight in the sim should show what the flight
// will show.
function gpsPositionLive() {
  return !!(gpsRecording || gpsLiveOn || (typeof simOn !== 'undefined' && simOn));
}
function gpsMapLocked() {
  return gpsPositionLive();
}
// Airborne on a REAL fix -- recording a track, or just showing the position. Deliberately
// not the simulator: a sim session is someone at a desk, where opening a waypoint is the
// point. In the air it is the opposite -- a stray tap while flying used to cover the map
// with the inspector, which is the one thing a pilot is looking at.
function gpsTrackingLive() {
  const live = !!((gpsRecording && !gpsRecFromSim) || gpsLiveOn);
  // The "panel stays shut" notice is once per tracking session, not once per install.
  if (!live) window.__inspTrackingToldThisRun = false;
  return live;
}
// Whether the inspector may open at all right now. The gist can put the old behaviour back
// (featureInspectorWhileTracking) for anyone who wants a waypoint's details mid-flight.
// The pilot's own switch (View/Set), which outranks the gist default the way every other
// remembered choice does. Unset until it is touched, so a gist that turns the feature on
// still reaches a device that has never opened the menu.
const INSPECTOR_TRACKING_KEY = 'navaid.inspectorWhileTracking';
function inspectorWhileTrackingOn() {
  try {
    const saved = localStorage.getItem(INSPECTOR_TRACKING_KEY);
    if (saved === '1') return true;
    if (saved === '0') return false;
  } catch (e) { /* storage unavailable */ }
  return typeof tune === 'function' && tune('featureInspectorWhileTracking') === true;
}
window.inspectorWhileTrackingOn = inspectorWhileTrackingOn;

function inspectorAllowedNow(sel) {
  if (!gpsTrackingLive()) return true;
  // Traffic is the exception, with NavAid pilots: those marks exist (almost) only while a fix is
  // driving the map -- other pilots show while you share your own position -- so the rule that
  // keeps the panel off the chart in flight would mean nobody could ever read one. A tap on an
  // aircraft is the pilot asking for it by name.
  const s = sel || (typeof state !== 'undefined' && state.selected);
  if (s && (s.type === 'traffic' || s.type === 'pilot')) return true;
  return inspectorWhileTrackingOn();
}

// Keep the screen awake while recording so the phone doesn't sleep mid-track.
// Wake Lock is auto-released by the browser when the tab is hidden; we re-acquire
// on visibilitychange (see listener at end of file). Best-effort: silently
// no-op where unsupported (older Safari) or denied by policy.
// Recording, showing the position, or a connected simulator: all are the pilot watching the
// chart move, and a screen that blanks every 30 seconds is one the pilot has to keep waking with
// a hand that is otherwise flying. The simulator is a position source like the GPS (asked: "sim
// is like gps") -- the phone or tablet beside it is the chart -- so it keeps the screen on too.
function gpsWakeLockWanted() {
  return !!(gpsRecording || gpsLiveOn || (typeof simOn !== 'undefined' && simOn));
}
let _gpsWakeLockPending = false;
function gpsAcquireWakeLock() {
  if (gpsWakeLock || !gpsWakeLockWanted()) return;
  // Two overlapping requests (start, then a quick hide/show) both resolve with gpsWakeLock
  // still null, and the second assignment orphaned the first sentinel -- held until pagehide,
  // with nothing left pointing at it.
  if (_gpsWakeLockPending) return;
  if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) return;
  _gpsWakeLockPending = true;
  navigator.wakeLock.request('screen').then(function (wl) {
    // The request is async: by the time it resolves the pilot may have stopped, and a lock
    // nobody asked for any more would hold the screen on for the rest of the flight.
    if (!gpsWakeLockWanted() || gpsWakeLock) { wl.release().catch(function () {}); return; }
    gpsWakeLock = wl;
    // Only if it is still OUR sentinel: the system releasing a stale one used to clear the
    // variable tracking the live one, after which gpsReleaseWakeLock() did nothing and the
    // screen stayed awake past the end of the flight.
    wl.addEventListener('release', function () { if (gpsWakeLock === wl) gpsWakeLock = null; });
  }).catch(function () { /* denied / no user gesture — ignore */ })
    .then(function () { _gpsWakeLockPending = false; },
          function () { _gpsWakeLockPending = false; });
}

function gpsReleaseWakeLock() {
  if (!gpsWakeLock) return;
  var wl = gpsWakeLock; gpsWakeLock = null;
  wl.release().catch(function () {});
}

const GPS_SIMPLIFY_EPS_DEG = 0.0003;   // ~30 m
const GPS_MIN_MOVE_M = 10;             // de-jitter: drop sub-10 m steps
const GPS_MAX_ACC_M = 100;             // drop low-accuracy fixes
// A fix older than this is no longer "where you are". Nothing here timed a fix at all: a
// watch that stops delivering -- WebView backgrounded, indoor dropout, a native watcher that
// stalls -- left the own-ship symbol and the heading predictor frozen at the last known
// position, drawn exactly as if they were live, while the aircraft flew on. Neither
// watchPosition nor the native watcher raises an error in that case, so nothing else would
// ever notice.
const GPS_STALE_MS = 20000;           // grey the symbol and say how old the fix is
const GPS_STALE_TICK_MS = 2000;       // ...and notice it without waiting for a new fix
const GPS_MAX_POINTS = 50000;

// Douglas–Peucker simplification. eps in degrees. Endpoints always kept.
// Iterative (explicit-stack) implementation — overflow-safe for up to GPS_MAX_POINTS.
function simplifyTrack(points, eps) {
  if (!Array.isArray(points) || points.length < 3) return (points || []).slice();
  const n = points.length;
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const eps2 = eps * eps;
  // Flat lo/hi stack (no per-split tuple allocation). Squared perpendicular
  // distances in the inner loop — no sqrt/hypot per point (it ran O(n²) times
  // and dominated the worst-case zigzag). d > eps ⇔ d² > eps², so the kept set
  // is identical to the hypot version.
  const stack = [0, n - 1];
  while (stack.length) {
    const hi = stack.pop(), lo = stack.pop();
    if (hi - lo < 2) continue;
    const x1 = points[lo].lng, y1 = points[lo].lat;
    const dx = points[hi].lng - x1, dy = points[hi].lat - y1;
    const L2 = dx * dx + dy * dy;
    let maxD2 = -1, idx = -1;
    for (let i = lo + 1; i < hi; i++) {
      const px = points[i].lng - x1, py = points[i].lat - y1;
      let d2;
      if (L2 === 0) {
        d2 = px * px + py * py;
      } else {
        let t = (px * dx + py * dy) / L2;
        t = t < 0 ? 0 : (t > 1 ? 1 : t);
        const ex = px - t * dx, ey = py - t * dy;
        d2 = ex * ex + ey * ey;
      }
      if (d2 > maxD2) { maxD2 = d2; idx = i; }
    }
    if (maxD2 > eps2) { keep[idx] = 1; stack.push(lo, idx, idx, hi); }
  }
  const out = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(points[i]);
  return out;
}

// A recording, thinned so that it can still be replayed: a fix is dropped only when the ones
// kept say where the aircraft was AT THAT TIME, to recordKeepM, and how high, to recordKeepAltM.
// simplifyTrack keeps the shape alone: on a straight leg the climb and every change of speed went
// with the fixes between its ends.
function thinRecording(points) {
  const n = Array.isArray(points) ? points.length : 0;
  if (n < 3) return (points || []).slice();
  const posM = tune('recordKeepM'), altM = tune('recordKeepAltM');
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const mLat = 111320, mLng = mLat * Math.cos(points[0].lat * Math.PI / 180);
  const stack = [0, n - 1];
  while (stack.length) {
    const hi = stack.pop(), lo = stack.pop();
    if (hi - lo < 2) continue;
    const a = points[lo], b = points[hi], dt = b.t - a.t;
    const alts = a.alt != null && b.alt != null;
    let worst = 1, idx = -1;
    for (let i = lo + 1; i < hi; i++) {
      const p = points[i], f = dt > 0 ? (p.t - a.t) / dt : (i - lo) / (hi - lo);
      const x = (p.lng - a.lng - (b.lng - a.lng) * f) * mLng, y = (p.lat - a.lat - (b.lat - a.lat) * f) * mLat;
      let e = (x * x + y * y) / (posM * posM);
      // A height that comes or goes is kept where it does.
      if (alts !== (p.alt != null)) e = Math.max(e, 1.01);
      else if (alts) { const z = (p.alt - a.alt - (b.alt - a.alt) * f) / altM; e = Math.max(e, z * z); }
      if (e > worst) { worst = e; idx = i; }
    }
    if (idx >= 0) { keep[idx] = 1; stack.push(lo, idx, idx, hi); }
  }
  return points.filter((p, i) => keep[i]);
}

// Great-circle distance in metres between two {lat,lng}.
function _gpsMetres(a, b) {
  const R = 6371000, rad = x => x * Math.PI / 180;
  const dLa = rad(b.lat - a.lat), dLo = rad(b.lng - a.lng);
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(Math.min(1, h)));
}

// --- native (Capacitor APK) background watch ----------------------------
// In the APK, navigator.geolocation stops when the phone locks. The Capacitor
// background-geolocation plugin runs an Android foreground service (persistent
// notification), so fixes keep flowing with the screen off. Web/PWA builds
// don't have the plugin and fall back to plain watchPosition — unchanged.
function _bgGeo() {
  const C = typeof window !== 'undefined' && window.Capacitor;
  return (C && typeof C.isNativePlatform === 'function' && C.isNativePlatform() &&
          C.Plugins && C.Plugins.BackgroundGeolocation) || null;
}
// Start a position watch. Returns an opaque handle for gpsStopWatch().
// onPos always receives a GeolocationPosition-shaped fix ({coords, timestamp}).
function gpsStartWatch(onPos, onErr, title, message) {
  const bg = _bgGeo();
  if (!bg) {
    // `timeout` matters as much as accuracy: without it a watch that never delivers again
    // simply goes quiet, and onErr is never called.
    return { web: navigator.geolocation.watchPosition(onPos, onErr,
      { enableHighAccuracy: true, timeout: gpsStaleMs(), maximumAge: 0 }) };
  }
  const h = { native: null, stopped: false };
  // Android shows ONE permission dialog at a time and drops a second request made while it is
  // up. Location's first start asks for the notification permission (gpsRequestNotifyPermission)
  // just before this, and addWatcher asks for the location permission: together, the pilot saw
  // only the notification dialog, the location request failed, Location switched itself off,
  // and only a second tap asked for location. So while that dialog is up, register after it.
  if (_gpsNotifyAsking) {
    _gpsNotifyAsking.then(function () {
      if (h.stopped) return;
      try { gpsRegisterNativeWatch(bg, h, onPos, onErr, title, message); }
      catch (e) {
        if (e && typeof e === 'object') e._gpsRegistrationFailure = true;
        onErr(e);
      }
    });
    return h;
  }
  gpsRegisterNativeWatch(bg, h, onPos, onErr, title, message);
  return h;
}
function gpsRegisterNativeWatch(bg, h, onPos, onErr, title, message) {
  // addWatcher is typed Promise<string>, but on some runtimes (Capacitor 8
  // Android bridge accessed via Capacitor.Plugins) it returns the watcher id
  // SYNCHRONOUSLY — a plain string with no .then (the reported
  // "bg.addWatcher(...).then is not a function"). Promise.resolve() normalises
  // both a Promise and a bare id so registration never throws.
  const watcher = bg.addWatcher({
    backgroundTitle: title,
    backgroundMessage: message,
    requestPermissions: true,
    stale: false,
    distanceFilter: 0,
  }, function (loc, err) {
    if (err) { onErr(err); return; }
    if (!loc) return;
    onPos({
      coords: {
        latitude: loc.latitude, longitude: loc.longitude, accuracy: loc.accuracy,
        altitude: loc.altitude, altitudeAccuracy: loc.altitudeAccuracy, speed: loc.speed, heading: loc.bearing,
      },
      timestamp: loc.time || Date.now(),
    });
  });
  Promise.resolve(watcher).then(function (id) {
    // A stop that raced the async registration must still kill the watcher,
    // or the foreground service (and its notification) would leak.
    if (h.stopped) bg.removeWatcher({ id }).catch(function () {});
    else h.native = id;
  }).catch(function (e) {
    // This IS a registration failure -- addWatcher's own promise rejected, so
    // h.native never gets set and no watcher was ever created. Unlike the
    // synchronous-throw case, this one usually carries no `.code` either, and
    // without the tag it read exactly like a codeless MID-watch error (the
    // iOS CLError case) and was let through as "transient, keep going" even
    // though the watch had, in fact, never started.
    if (e && typeof e === 'object') e._gpsRegistrationFailure = true;
    onErr(e);
  });
}
function gpsStopWatch(h) {
  if (!h) return;
  h.stopped = true;
  if (h.native != null) {
    const bg = _bgGeo();
    if (bg) bg.removeWatcher({ id: h.native }).catch(function () {});
    h.native = null;
  } else if (h.web != null && navigator.geolocation) {
    navigator.geolocation.clearWatch(h.web);
  }
}

var gpsLiveOn = false;
var gpsLiveWatchId = null;
var _gpsLivePrev = null;
// Where the own-ship is, as of the last fix -- null before the first one. Traffic asks for a
// radius around this, and only this: the map centre is where you are LOOKING, which in
// flight is often somewhere else entirely.
function gpsLastFix() { return _gpsLivePrev ? { lat: _gpsLivePrev.lat, lng: _gpsLivePrev.lng } : null; }
if (typeof window !== 'undefined') window.gpsLastFix = gpsLastFix;

// Follow me, if the pilot is sharing: the same fix, encrypted, to a topic nobody can guess.
// Rate-limited inside; a failure here must never disturb the fix handling around it.
//
// One place, because there are TWO fix paths. onLivePosition stands down while a recording
// runs (that watch drives the own-ship), and the recording path never published -- so turning
// Record on mid-flight stopped the share while the button, the banner and the map control all
// still said it was running, and the follower was left on "waiting for a position".
function gpsPublishFollowMeFix(p, hdg, hdgFromCompass) {
  if (!(window.NavAid && NavAid.followMe && NavAid.followMe.sharing())) return;
  try {
    // WHAT THE COCKPIT IS SHOWING, in the cockpit's units. The follower prints these; it does
    // not convert them, because every conversion is a chance for the two screens to disagree
    // about one aeroplane -- and the aeroplane is the one entitled to do the arithmetic.
    //
    // Altitude: everything here that shows or compares an altitude goes through
    // gpsAltitudeForCompare() -- the geometric height less the ~59 ft geoid undulation over
    // Israel and less the ISA temperature term. The raw fix used to go on the wire instead, so
    // a follower read 60 ft high on a standard day and a few hundred on a hot one.
    const shownFt = (typeof gpsAltitudeForCompare === 'function') ? gpsAltitudeForCompare() : null;
    // Ground speed: the device omits `speed` when stationary and some chipsets never report it,
    // so both fix paths derive one from the last two positions for the readout. Publishing the
    // device field alone left a follower with no speed beside a cockpit reading 95 kt.
    const shownKt = (typeof gpsLastGS === 'number' && Number.isFinite(gpsLastGS)) ? gpsLastGS : null;
    // Heading: magnetic, as the readout writes it. The true track goes too, but only as the
    // geometry the follower's map points the icon with.
    const shownMag = (Number.isFinite(hdg) && typeof toMagnetic === 'function')
      ? toMagnetic(hdg) : null;
    NavAid.followMe.publish({
      lat: p.lat, lng: p.lng,
      af: Number.isFinite(shownFt) ? Math.round(shownFt) : null,
      kt: Number.isFinite(shownKt) ? Math.round(shownKt) : null,
      mh: Number.isFinite(shownMag) ? shownMag : null,
      // `hc` says the heading is the compass, not a course made good -- a stationary aeroplane
      // has no course, and a follower must not read one off a phone lying on a seat. It is the
      // same mark the pilot's own readout shows.
      hc: hdgFromCompass,
      trk: hdg,
    });
  } catch (e) { /* sharing is a courtesy, never a reason to lose a fix */ }
}
function onLivePosition(pos) {
  if (!gpsLiveOn || !pos || !pos.coords) return;
  // A connected Bluetooth GPS (ble-gps.js) is the better receiver: while it delivers, the
  // phone's own fixes are set aside rather than fighting it for the symbol.
  if (pos.source !== 'ble' && window.NavAid && NavAid.bleGps && NavAid.bleGps.fresh()) return;
  // Every fix, before the accuracy filter below: the status line shows a coarse fix as coarse.
  if (window.NavAid && NavAid.gpsStatus) NavAid.gpsStatus.noteFix(pos);
  const c = pos.coords;
  // Every recording rides on Location: this handler drives the map exactly as without one, and
  // adds each fix to the line. (A recording started by hand used to run a watch of its own,
  // without Location -- the position showed while the Location button sat unlit, and stopping
  // Location left the recording running. Record now turns Location on; see startGpsRecording.)
  if (c.accuracy != null && c.accuracy > gpsMaxAccM()) return;
  if (gpsRecording && !gpsRecFromSim) gpsAppendTrackPoint(pos);   // a simulator recording takes the simulator's
  const p = { lat: r5(c.latitude), lng: r5(c.longitude) };
  const t = pos.timestamp || Date.now();
  // NaN, not 0, when neither the device nor a previous fix can supply a heading --
  // 0 is a real compass value (due north) and Number.isFinite(0) is true, so a
  // literal 0 here reads downstream as "confirmed heading: north" rather than
  // "unknown," locking the own-ship icon AND the predictor line onto true north
  // for as long as the device fails to report a course (stationary/taxiing GPS
  // routinely omits it -- reported live as "the broken line in front of the
  // plane is showing true north"). NaN correctly fails Number.isFinite() and
  // lets drawHeadingLine's/drawOwnShip's own frozen-last-heading fallback run.
  // A bearing between two fixes only means something if the aircraft actually went from one
  // to the other. Parked, geo() still returns a finite number -- 0 for two identical points,
  // an arbitrary one for a metre of GPS jitter -- and that number used to win over the
  // compass from the second stationary fix onwards, swinging a phone pointing 090 round to
  // "355" and taking the heading-up map with it. Below the same movement threshold the track
  // recorder uses, there is no derived course and the compass answers instead.
  const movedM = _gpsLivePrev ? _gpsMetres(_gpsLivePrev, p) : 0;
  let hdg = (c.heading != null && !isNaN(c.heading)) ? c.heading
            : ((_gpsLivePrev && movedM >= gpsMinMoveM()) ? geo(_gpsLivePrev, p).brg : NaN);
  // ...and where even that is missing (stationary: no course, and no previous fix to take a
  // bearing from), the phone's own compass, if it is pointing at anything. See gpsCompassTrue.
  let hdgFromCompass = false;
  if (!Number.isFinite(hdg)) {
    const kt = (c.speed != null && !isNaN(c.speed) && c.speed >= 0) ? c.speed * 1.94384 : 0;
    const comp = gpsCompassTrue(kt);
    if (comp != null) { hdg = comp; hdgFromCompass = true; }
  }
  const isFirst = (_gpsLivePrev === null);
  const prev = _gpsLivePrev;
  // Groundspeed/altitude, same derivation onGpsPosition uses below -- gpsCheckLegAlerts()
  // needs both regardless of which live mode is running, and so does the footer readout
  // (gpsUpdateReadout, below -- used to stay position-only outside a recording, showing
  // nothing here; reported live: "show alt like gps mode shows alt in sim mode").
  let gsMs = (c.speed != null && !isNaN(c.speed) && c.speed >= 0) ? c.speed : null;
  if (gsMs == null && prev && prev.t) {
    const dt = (t - prev.t) / 1000;
    if (dt > 0) gsMs = _gpsMetres(prev, p) / dt;
  }
  gpsLastGS = gsMs != null ? gsMs * 1.94384 : null;             // m/s → kt
  gpsLastAlt = c.altitude != null ? c.altitude * 3.28084 : null; // m → ft
  gpsAltIsGeometric = true;
  gpsAltIsMsl = gpsFixAltitudeIsMsl(pos);
  _gpsLivePrev = { lat: p.lat, lng: p.lng, t };
  // Carry the fix time so everything downstream can tell live from frozen, and where the
  // heading came from so the readout can say (045m, not 045°).
  gpsOwn = { lat: p.lat, lng: p.lng, hdg, t, hdgCompass: hdgFromCompass };
  gpsNoteFixArrived();
  gpsRefreshQnh(p.lat, p.lng);
  gpsCheckLegAlerts();
  if (window.NavAid && NavAid.wear) NavAid.wear.publish();   // the watch companion (wear.js)
  gpsPublishFollowMeFix(p, hdg, hdgFromCompass);
  if (typeof gpsUpdateReadout === 'function') gpsUpdateReadout();
  // The compass needle and the track written under it are read from this fix, so they have
  // to be redrawn with it -- not only when the map is rotated or tracking starts.
  if (typeof refreshOrientControl === 'function') refreshOrientControl();
  scheduleDraw();
  if (typeof map !== 'undefined') {
    // The FIRST fix centres: there is nothing on screen to preserve yet, and a pilot who
    // opened the app to find out where they are should be shown -- unless they have
    // switched following off, which is a standing instruction, not a per-fix one.
    // ...and the first fix is also the moment to frame it. Turning Location on with follow
    // already on -- the default, and how most flights start -- never went through
    // gpsSetFollow, so the flying band was only ever applied by toggling the switch off and
    // on. A pilot who opened the app zoomed out over the whole route got their aeroplane
    // centred in that same country-wide view, which is the case the band exists for.
    if (isFirst && gpsOwnshipFollowActive()) {
      map.setView([p.lat, p.lng], gpsFollowZoom(map.getZoom(), p.lat, p.lng));
    }
    else if (gpsOwnshipFollowActive()) gpsFollowRecenter(p.lat, p.lng);
    gpsApplyHeadingUp();
  }
}

// Is the current own-ship fix stale? Age is measured from the fix's own timestamp, not from
// when we happened to receive it.
function gpsFixAgeMs() {
  if (!gpsOwn || !Number.isFinite(gpsOwn.t)) return null;
  return Math.max(0, Date.now() - gpsOwn.t);
}
function gpsFixStale() {
  const age = gpsFixAgeMs();
  return age != null && age > gpsStaleMs();
}
// No fix means no callback, so staleness cannot be noticed by the fix handler. This ticks
// while a live watch (or a recording) is on, and redraws once when the fix crosses from fresh
// to stale so the symbol and the readout change without waiting for data that is not coming.
var _gpsStaleTimer = null;
var _gpsWasStale = false;
function gpsNoteFixArrived() {
  if (_gpsWasStale) { _gpsWasStale = false; }
  _gpsGlideFixAt = Date.now();
  gpsGlideKick();
  if (_gpsStaleTimer) return;
  _gpsStaleTimer = setInterval(() => {
    if (!gpsLiveOn && !gpsRecording) { gpsStopStaleWatchdog(); return; }
    const stale = gpsFixStale();
    if (stale !== _gpsWasStale) {
      _gpsWasStale = stale;
      scheduleDraw();
      if (typeof gpsUpdateReadout === 'function') gpsUpdateReadout();
    }
  }, GPS_STALE_TICK_MS);
}
function gpsStopStaleWatchdog() {
  if (_gpsStaleTimer) { clearInterval(_gpsStaleTimer); _gpsStaleTimer = null; }
  _gpsWasStale = false;
}

function startLiveLocation() {
  if (gpsLiveOn) return;
  if (!navigator.geolocation && !_bgGeo()) { refuse(S.gpsUnsupported || 'GPS is not available in this browser.'); return; }
  gpsLiveOn = true; _gpsLivePrev = null;
  if (typeof clearPageFrameForLocation === 'function') clearPageFrameForLocation();
  gpsAcquireWakeLock();
  // A route unlocked by hand during the last session locks again for this one -- see
  // routeEditLocked() in ui.js.
  if (typeof window !== 'undefined') window.editUnlockOverride = false;
  gpsStartCompass();
  if (typeof refreshGpsFollowControl === 'function') refreshGpsFollowControl();
  if (typeof refreshOrientControl === 'function') refreshOrientControl();
  if (typeof refreshVoiceControl === 'function') refreshVoiceControl();
  if (typeof refreshEditLockControl === 'function') refreshEditLockControl();
  // Traffic follows the fix: it starts when one starts driving the map, and stops with it.
  if (typeof window.trafficRefresh === 'function') window.trafficRefresh();
  _gpsUserMovedAt = 0;              // a gesture from a previous session owns nothing here
  gpsWatchUserMapMoves();
  // Snap to wherever gpsOwn's last known position actually falls on the route, not a
  // blind reset to leg 0 -- this runs on every start, including the auto-resume-after-
  // reload path (below), where the aircraft's real position never went anywhere. A
  // blind reset here compared the live fix against a stale, wrong leg's planned
  // altitude the instant a resumed session's first fix arrived -- reported live: "it
  // said 1500 planned 800, planned is 1500" (aircraft genuinely on a later leg,
  // pointer forced back to an early one). gpsSnapLegAlertsToPosition() itself falls
  // back to plain gpsResetLegAlerts() when there is no prior gpsOwn to project (a
  // genuinely fresh start), so this is never worse than the old behaviour, only
  // better when a real prior position exists.
  if (typeof gpsSnapLegAlertsToPosition === 'function') gpsSnapLegAlertsToPosition();
  else gpsResetLegAlerts();
  gpsMaybeStartDriftTimer();
  // The permission is still asked for here -- the real alerts need it -- but nothing is
  // sent to prove it works. The "load a route" nudge that used to fire here was test
  // scaffolding from before the watch alerts were validated, and it outlived its purpose:
  // showing your position without a route drawn is an ordinary thing to do, and the app
  // has no business interrupting it. It also fired unbidden on the boot that RESUMES live
  // location (navaid.gpsLiveOn), so a pilot who had not touched anything got a
  // notification telling them to load a route.
  gpsRequestNotifyPermission();
  if (typeof resetHeadingPredictor === 'function') resetHeadingPredictor();
  try {
    gpsLiveWatchId = gpsStartWatch(onLivePosition, onGpsLiveError,
      S.gpsLiveNotifTitle || 'NavAid location', S.gpsLiveNotifText || 'Showing your position on the map');
  } catch (e) {
    // Same registration-failure handling as startGpsRecording: without this,
    // gpsLiveOn was already set true above, so a synchronous registration throw
    // (native plugin API mismatch) left the app believing live location was on
    // with no watch running and no error shown.
    if (e && typeof e === 'object') e._gpsRegistrationFailure = true;
    onGpsLiveError(e);
    return;
  }
  // Persisted so a full page reload (language switch's location.href, or any other) can
  // resume it -- see the auto-reconnect block beside the #gps-live button in ui.js. Only
  // written once the watch actually registered; onGpsLiveError's stopLiveLocation() below
  // clears it again on a registration failure.
  try { localStorage.setItem('navaid.gpsLiveOn', '1'); } catch (e) { /* */ }
  // Showing location records the flight too, unless the pilot switched that off -- or Record
  // itself is turning Location on, for a recording of its own (startGpsRecording).
  // A recording a reload interrupted (gpsResumeOrSaveRecording) carries on here, with its points.
  if (!gpsRecording && !_gpsRecStartingLive && (autoRecordOn() || _gpsPendingAutoResume)) {
    startGpsRecording({ auto: true, resume: _gpsPendingAutoResume || undefined });
  }
  _gpsPendingAutoResume = null;
  if (typeof window.refreshGpsLiveButton === 'function') window.refreshGpsLiveButton();
  scheduleDraw();
}

function stopLiveLocation() {
  _gpsLiveByRecord = false;          // stopping Location by hand: nothing left for Record to undo
  try { localStorage.setItem('navaid.gpsLiveOn', '0'); } catch (e) { /* */ }
  // A recording ends with Location -- it rides on Location's fixes: saved (an automatic one is
  // dropped when too short; one started with Record is always kept). Not one of the simulator's
  // flight, which never rode on Location.
  if (gpsRecording && !gpsRecFromSim) {
    stopGpsRecordingAndSave();
    if (typeof window.refreshRouteLibrary === 'function') window.refreshRouteLibrary();
  }
  gpsStopWatch(gpsLiveWatchId);
  gpsLiveWatchId = null;
  gpsLiveOn = false;
  if (!gpsRecording) gpsStopCompass();
  if (!gpsWakeLockWanted()) gpsReleaseWakeLock();    // a recording or the simulator may still want it
  // Alerts belong to the flight that queued them. With nothing left driving the map, one
  // still talking about the next leg is talking about a flight that has ended.
  if (!gpsRecording && !(typeof simOn !== 'undefined' && simOn)) gpsStopSpeaking();
  if (typeof refreshGpsFollowControl === 'function') refreshGpsFollowControl();
  if (typeof refreshOrientControl === 'function') refreshOrientControl();
  if (typeof refreshVoiceControl === 'function') refreshVoiceControl();
  if (typeof refreshEditLockControl === 'function') refreshEditLockControl();
  if (typeof window.trafficRefresh === 'function') window.trafficRefresh();
  _gpsLivePrev = null;
  if (!gpsRecording) gpsStopStaleWatchdog();
  if (!gpsRecording) gpsOwn = null;   // keep own-ship if a recording is still running
  // The watch hears it too: "no fix" now, rather than the last position going stale on the wrist.
  if (window.NavAid && NavAid.wear) NavAid.wear.publish(true);
  gpsMaybeStopDriftTimer();
  // Otherwise the last live speed/altitude reading sat in the readout forever -- same
  // refresh stopGpsRecording() already does on its own stop.
  if (!gpsRecording && typeof gpsUpdateReadout === 'function') gpsUpdateReadout();
  if (typeof window.refreshGpsLiveButton === 'function') window.refreshGpsLiveButton();
  scheduleDraw();
}

// Whether the map follows the own-ship at all. The pilot's own switch, on the map beside
// the rotation dial (see gpsFollowControl in ui.js) -- ON keeps the aircraft centred (after
// the pan/zoom grace below), OFF leaves the map exactly where it was put. Remembered per
// device: which one you want depends on how the phone is mounted, not on the route.
var gpsFollow = true;
const GPS_FOLLOW_KEY = 'navaid.gpsFollow';
try {
  const stored = localStorage.getItem(GPS_FOLLOW_KEY);
  if (stored !== null) gpsFollow = stored === '1';
} catch (e) { /* storage unavailable: the default stands */ }
// ADS-B follow temporarily owns the map center without changing the pilot's saved
// own-aircraft follow preference.
function gpsOwnshipFollowActive() {
  return gpsFollow && !(typeof window.trafficFollowTarget === 'function' && window.trafficFollowTarget());
}
function gpsSetFollow(on) {
  gpsFollow = !!on;
  try { localStorage.setItem(GPS_FOLLOW_KEY, gpsFollow ? '1' : '0'); } catch (e) { /* */ }
  // Turning it back on should act now rather than at the next fix -- and the pan that
  // preceded the tap must not hold the map hostage for its grace period either.
  if (gpsOwnshipFollowActive() && gpsOwn) {
    _gpsUserMovedAt = 0;
    gpsFollowRecenter(gpsOwn.lat, gpsOwn.lng,
      gpsFollowZoom(map && map.getZoom(), gpsOwn.lat, gpsOwn.lng));
  }
  if (typeof refreshGpsFollowControl === 'function') refreshGpsFollowControl();
  if (typeof refreshOrientControl === 'function') refreshOrientControl();
  if (typeof refreshVoiceControl === 'function') refreshVoiceControl();
  if (typeof refreshEditLockControl === 'function') refreshEditLockControl();
}
// A pan or zoom by hand is a request to look at something, and the next fix used to undo
// it: at 1 Hz the map snapped back before the pilot had read anything. Following pauses
// for a few seconds after the last gesture, then resumes on its own -- no button to
// remember to press again, which is the failure mode of a manual follow toggle in flight.
var _gpsUserMovedAt = 0;
function gpsFollowGraceMs() {
  return typeof tune === 'function' ? tune('followResumeMs') : 5000;
}
// Called from the map's own gesture listeners (wired in gpsWatchUserMapMoves).
function gpsNoteUserMapMove() { _gpsUserMovedAt = Date.now(); }
// True while a recent gesture still owns the view.
function gpsFollowSuspended() {
  return !!_gpsUserMovedAt && (Date.now() - _gpsUserMovedAt) < gpsFollowGraceMs();
}
// Recenter on the own-ship, unless the pilot has just moved the map themselves.
// Hold the map to the aircraft's heading, if that is the mode the pilot chose (ui.js).
function gpsApplyHeadingUp() {
  if (typeof applyHeadingUp === 'function') applyHeadingUp();
}
// The zoom to fly at, when follow is (re-)engaged. The pilot may have been reading the
// chart at a zoom that is no use for flying it -- out to see the whole route, or in on a
// circuit -- and re-centring at that zoom put the aircraft in the middle of a view they
// could not navigate from. Clamped, not set: a zoom already inside the band was a
// deliberate choice about how much chart to see, and this does not overrule it.
// Inside a control zone, geometry only. NOT airspaceAtLatLng, which is gated on the airspace
// LAYER being switched on: where the aeroplane is does not depend on what the pilot has
// chosen to draw. If the dataset has not been fetched yet this asks for it and answers false
// for now -- the next engage gets the real answer, and a fetch is not worth blocking a
// re-centre for.
function gpsInsideCtr(lat, lng) {
  if (typeof airspaceContains !== 'function') return false;
  if (!Array.isArray(airspace)) {
    if (typeof loadAirspace === 'function') loadAirspace();
    return false;
  }
  const at = { lat, lng };
  return airspace.some(a => a && a.kind === 'ctr' && airspaceContains(a, at));
}

// The zoom to fly at, when follow is (re-)engaged -- and how much chart that is depends on
// where the aeroplane is. In a CTR the questions are close-in ones (which reporting point,
// which runway, where the traffic is) and a 40-mile view answers none of them; en route the
// opposite. So the band is chosen by position, then the pilot's own zoom is clamped into it
// rather than replaced: a zoom already inside was a deliberate choice about how much chart
// to see, and this does not overrule it.
function gpsFollowZoom(current, lat, lng) {
  const ctr = Number.isFinite(lat) && Number.isFinite(lng) && gpsInsideCtr(lat, lng);
  const t = (k, d) => (typeof tune === 'function' ? tune(k) : d);
  const lo = ctr ? t('followZoomCtrFloor', 12) : t('followZoomFloor', 10);
  const hi = ctr ? t('followZoomCtrCeiling', 15) : t('followZoomCeiling', 14);
  if (!Number.isFinite(current)) return current;
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo > hi) return current;
  return Math.min(hi, Math.max(lo, current));
}
function gpsFollowRecenter(lat, lng, zoom) {
  if (typeof map === 'undefined' || !map) return false;
  if (gpsFollowSuspended()) return false;
  // Only an explicit zoom re-frames the view. Every fix-driven recentre keeps the zoom it
  // finds, or a pilot who deliberately zoomed in while following would be fought at 1 Hz.
  map.setView([lat, lng], Number.isFinite(zoom) ? zoom : map.getZoom());
  return true;
}
// Any gesture that moves the map counts, whatever it is: drag, wheel, pinch, double-tap,
// the zoom buttons, the keyboard. Listening for the raw input on the container catches all
// of them, and -- unlike Leaflet's move/zoom events -- cannot mistake our own setView for
// the pilot's hand.
function gpsWatchUserMapMoves() {
  if (typeof map === 'undefined' || !map || typeof map.getContainer !== 'function') return;
  const el = map.getContainer();
  if (!el || el.__gpsMoveWatch) return;
  el.__gpsMoveWatch = true;
  // Only gestures on the MAP SURFACE count. The controls live inside the same container --
  // zoom buttons, the rotation dial, the follow switch, the assistant launcher -- and this
  // listener runs in the capture phase, ahead of their disableClickPropagation, so without
  // this test merely opening the assistant stopped the map following the aircraft for five
  // seconds. Tapping a button is not asking to look somewhere else.
  const fromControl = (ev) => {
    const t = ev && ev.target;
    return !!(t && t.closest && t.closest('.leaflet-control, .leaflet-control-container'));
  };
  const note = (ev) => { if (!fromControl(ev)) gpsNoteUserMapMove(); };
  for (const ev of ['pointerdown', 'touchstart', 'wheel', 'keydown']) {
    el.addEventListener(ev, note, { passive: true, capture: true });
  }
}
if (typeof window !== 'undefined') window.gpsWatchUserMapMoves = gpsWatchUserMapMoves;
var gpsStartT = 0;
var gpsLastGS = null;   // current ground speed (kt), null if unknown
var gpsLastAlt = null;  // current GPS altitude (ft), null if unknown
// Whether gpsLastAlt is a GEOMETRIC height (a GNSS fix) or an altitude a simulator
// already reports the way an altimeter would. Only the former needs correcting -- running
// the geoid and temperature terms over a sim's own altitude would invent an error.
var gpsAltIsGeometric = true;
// Whether that GNSS height is already above MEAN SEA LEVEL rather than the WGS84 ellipsoid.
// Android reports the ellipsoid; iOS (CLLocation.altitude) and a Bluetooth receiver's NMEA
// GGA sentence already report MSL. Taking the ~59 ft geoid off those as well read them that
// much LOW. The temperature term still applies: MSL is a true altitude, not an indicated one.
var gpsAltIsMsl = false;
function gpsFixAltitudeIsMsl(pos) {
  if (pos && pos.altitudeMsl === true) return true;           // ble-gps.js: NMEA GGA
  try {
    const C = window.Capacitor;
    return !!(C && typeof C.getPlatform === 'function' && C.getPlatform() === 'ios');
  } catch (e) { return false; }
}

// --- phone compass (fallback heading) --------------------------------------------
// A GPS fix reports COURSE OVER GROUND, and only while moving: stationary, taxiing or in a
// slow turn the device sends nothing and the own-ship freezes at its last heading. The
// phone's magnetometer can say where it is pointing there.
//
// Strictly a fallback, and only that. Course and heading are different quantities -- they
// differ by the drift angle, which is the number the off-course alert is built on -- so a
// real GPS course always wins. And a phone is not the aircraft: it reads where it is
// clamped, through a steel airframe and a headset magnet, so it is worth a symbol on the
// ground and nothing more. The readout marks the difference (045m, not 045°) rather than
// passing a compass value off as a GPS one.
var gpsCompassMag = null;        // last compass reading, MAGNETIC degrees, or null
var _gpsCompassAt = 0;
var GPS_COMPASS_STALE_MS = 5000;      // a reading older than this is not "available"
var GPS_COMPASS_MAX_KT = 3;           // above taxi speed, the GPS course is the truth
function gpsCompassOn() {
  return typeof tune !== 'function' || tune('compassFallback') !== false;
}
// iOS reports the compass directly; Android gives alpha (counter-clockwise from north) and
// needs the screen's own rotation taken out, or a phone in landscape reads 90 degrees off.
function _gpsCompassFromEvent(e) {
  if (!e) return null;
  // webkitCompassHeading is measured from the device's top edge, not the screen's: in
  // landscape it read 90 degrees off and swung the heading-up map with it. The screen's own
  // rotation goes back on, iOS's window.orientation first -- the same order compass.js uses
  // (screen.orientation.angle was seen reporting 90 on an upright iPad).
  if (Number.isFinite(e.webkitCompassHeading)) {
    let rot = 0;
    if (typeof window !== 'undefined') {
      if (Number.isFinite(window.orientation)) rot = window.orientation;
      else if (window.screen && window.screen.orientation &&
               Number.isFinite(window.screen.orientation.angle)) rot = window.screen.orientation.angle;
    }
    return ((e.webkitCompassHeading + rot) % 360 + 360) % 360;
  }
  if (!Number.isFinite(e.alpha)) return null;
  // Earth-referenced or nothing. `absolute` must be TRUE, not merely "not false": a plain
  // deviceorientation event can carry a gyro-only alpha with no `absolute` field at all,
  // and that is a number drifting from an arbitrary start -- using it would print a
  // confident `045m` for a heading nobody measured.
  if (e.absolute !== true) return null;
  const screen = (typeof window !== 'undefined' && window.screen && window.screen.orientation &&
    Number.isFinite(window.screen.orientation.angle)) ? window.screen.orientation.angle : 0;
  return ((360 - e.alpha + screen) % 360 + 360) % 360;
}
function _gpsOnDeviceOrientation(e) {
  const mag = _gpsCompassFromEvent(e);
  if (mag == null) return;
  gpsCompassMag = ((mag % 360) + 360) % 360;
  _gpsCompassAt = Date.now();
}
var _gpsCompassWatching = false;
function gpsStartCompass() {
  // The gyro for the turn predictor starts with the same sensors and the same user gesture
  // (iOS asks once for motion and orientation). Independent of the compass fallback switch.
  if (typeof window !== 'undefined' && window.NavAidGyro) window.NavAidGyro.start();
  if (_gpsCompassWatching || !gpsCompassOn()) return Promise.resolve(false);
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
    return Promise.resolve(false);
  }
  const DO = window.DeviceOrientationEvent;
  if (!DO) return Promise.resolve(false);
  const listen = () => {
    if (_gpsCompassWatching) return true;
    _gpsCompassWatching = true;
    // 'deviceorientationabsolute' is the earth-referenced one where it exists (Android);
    // iOS fires plain 'deviceorientation' carrying webkitCompassHeading.
    window.addEventListener('deviceorientationabsolute', _gpsOnDeviceOrientation, true);
    window.addEventListener('deviceorientation', _gpsOnDeviceOrientation, true);
    return true;
  };
  // iOS 13+ needs an explicit grant, and only from a user gesture -- which starting
  // tracking is. A refusal is not an error here: the app simply has no compass.
  if (typeof DO.requestPermission === 'function') {
    return Promise.resolve(DO.requestPermission())
      .then(r => (r === 'granted' ? listen() : false))
      .catch(() => false);
  }
  return Promise.resolve(listen());
}
function gpsStopCompass() {
  if (typeof window !== 'undefined' && window.NavAidGyro) window.NavAidGyro.stop();
  if (!_gpsCompassWatching) return;
  _gpsCompassWatching = false;
  window.removeEventListener('deviceorientationabsolute', _gpsOnDeviceOrientation, true);
  window.removeEventListener('deviceorientation', _gpsOnDeviceOrientation, true);
  gpsCompassMag = null;
  _gpsCompassAt = 0;
}
// The compass heading as a TRUE bearing (everything downstream stores true), or null when
// there is nothing usable: switched off, stale, or moving fast enough that the GPS course
// is the better answer.
function gpsCompassTrue(groundSpeedKt) {
  if (!gpsCompassOn() || gpsCompassMag == null) return null;
  if (Date.now() - _gpsCompassAt > GPS_COMPASS_STALE_MS) return null;
  if (Number.isFinite(groundSpeedKt) && groundSpeedKt > gpsCompassMaxKt()) return null;
  const mv = (typeof currentMagVar === 'function') ? currentMagVar() : -5;
  // toMagnetic() adds the variation, so undo it to get back to true.
  return ((gpsCompassMag - mv) % 360 + 360) % 360;
}

// --- altimetry: what the altimeter would read ------------------------------------
// A GPS fix reports a GEOMETRIC height; an altimeter reports a PRESSURE height. Comparing
// one against a planned altitude produced "altitude off plan" calls on an aircraft flying
// exactly on plan. Two systematic differences, both correctable:
//
//   Geoid.       Android reports height above the WGS84 ELLIPSOID, not mean sea level.
//                Israel's geoid undulation is ~18 m, so every fix reads ~59 ft high --
//                a constant, and the FIR is small enough for one number (tunable).
//   Temperature. An altimeter reads true altitude only in ISA. In warmer air the true
//                altitude is HIGHER than indicated, by the standard ~4 ft per 1000 ft
//                per degree of ISA deviation -- ~110 ft at 2000 ft on a 30 degree day,
//                which alone exceeds the alert tolerance.
//
// QNH does not enter the correction (an altimeter set to QNH already reads altitude above
// MSL); it is fetched because a pilot glancing at the subscale setting beside their
// altitude gets more out of it than any correction, and shown in inches of mercury.
var gpsQnh = null;          // { inHg, hPa, tempC, elevFt, lat, lng, at } or null
var _gpsQnhFetching = false;
var GPS_QNH_TTL_MS = 15 * 60 * 1000;    // model output updates every 15 min
var GPS_QNH_MOVE_NM = 5;                // ...or once the aircraft has moved this far
// Read through tune() at the point of use, like the other in-flight constants, so a value
// pushed from the gist takes effect without a reload. The constants above stay as the
// shipped fallback for a build with no registry.
function gpsQnhTtlMs() {
  const m = (typeof tune === 'function') ? Number(tune('qnhMaxAgeMin')) : NaN;
  return Number.isFinite(m) && m > 0 ? m * 60 * 1000 : GPS_QNH_TTL_MS;
}
function gpsQnhMoveNm() {
  const nm = (typeof tune === 'function') ? Number(tune('qnhMoveNm')) : NaN;
  return Number.isFinite(nm) && nm > 0 ? nm : GPS_QNH_MOVE_NM;
}
// HPA_PER_INHG lives in core.js, beside fmtPressure (same constant, one definition).

function gpsAltimetryOn() {
  return typeof tune !== 'function' || tune('altimetryCorrection') !== false;
}
function gpsGeoidFt() {
  return typeof tune === 'function' ? tune('geoidUndulationFt') : 59;
}
// Pressure as a pilot sets it on the subscale: inches of mercury, two decimals.
function gpsFormatInHg(inHg) {
  return Number.isFinite(inHg) ? inHg.toFixed(2) : null;
}
// Is the cached reading still good for this position?
function _gpsQnhFresh(lat, lng) {
  if (!gpsQnh) return false;
  if (Date.now() - gpsQnh.at > gpsQnhTtlMs()) return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return true;
  const d = (typeof geo === 'function') ? geo(gpsQnh, { lat, lng }).dist : 0;
  return !Number.isFinite(d) || d <= gpsQnhMoveNm();
}
// Sea-level pressure and surface temperature for the position, from Open-Meteo (the
// forecast source this app already uses; no key, and it answers cross-origin). Best
// effort in every sense: a failure leaves gpsQnh alone, so the correction simply does
// not run and the readout says nothing about pressure.
function gpsRefreshQnh(lat, lng, opts) {
  const o = opts || {};
  if (!gpsAltimetryOn()) return Promise.resolve(null);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return Promise.resolve(gpsQnh);
  if (!o.force && _gpsQnhFresh(lat, lng)) return Promise.resolve(gpsQnh);
  if (_gpsQnhFetching) return Promise.resolve(gpsQnh);
  const doFetch = o.fetch || ((typeof fetch === 'function') ? fetch : null);
  if (!doFetch) return Promise.resolve(gpsQnh);
  _gpsQnhFetching = true;
  const url = 'https://api.open-meteo.com/v1/forecast?latitude=' + lat.toFixed(3) +
    '&longitude=' + lng.toFixed(3) +
    '&current=pressure_msl,temperature_2m&timezone=UTC';
  return Promise.resolve(doFetch(url))
    .then(r => (r && r.ok && typeof r.json === 'function') ? r.json() : null)
    .then(j => {
      const cur = j && j.current;
      const hPa = cur && Number(cur.pressure_msl);
      if (!Number.isFinite(hPa) || hPa <= 0) return gpsQnh;
      gpsQnh = {
        hPa,
        inHg: hPa / HPA_PER_INHG,
        tempC: Number.isFinite(Number(cur.temperature_2m)) ? Number(cur.temperature_2m) : null,
        elevFt: Number.isFinite(Number(j.elevation)) ? Number(j.elevation) * 3.28084 : 0,
        lat, lng, at: Date.now(),
      };
      if (typeof gpsUpdateReadout === 'function') gpsUpdateReadout();
      return gpsQnh;
    })
    .catch(() => gpsQnh)
    .finally(() => { _gpsQnhFetching = false; });
}
// ISA deviation at sea level, from the surface temperature at the station's own elevation.
function _gpsIsaDeviationC(q) {
  if (!q || !Number.isFinite(q.tempC)) return null;
  const elevFt = Number.isFinite(q.elevFt) ? q.elevFt : 0;
  const isaAtStation = 15 - 1.98 * (elevFt / 1000);
  return q.tempC - isaAtStation;
}
// GPS height -> what the altimeter shows. Returns null when there is nothing to correct.
function gpsIndicatedAltitudeFt(rawFt, q, alreadyMsl) {
  if (!Number.isFinite(rawFt)) return null;
  if (!gpsAltimetryOn()) return rawFt;
  const msl = alreadyMsl === true ? rawFt : rawFt - gpsGeoidFt();
  const dev = _gpsIsaDeviationC(q === undefined ? gpsQnh : q);
  if (dev == null) return msl;              // no temperature: the geoid part still stands
  // Warm air: true altitude exceeds indicated, so the indicated value is the lower one.
  return msl - 4 * (msl / 1000) * dev;
}
// The altitude every consumer should use: alerts, the readout, anything compared against
// a planned (pressure) altitude.
// Where the altitude comes from: the GPS (corrected to indicated, above), or the phone's own
// barometer with the QNH -- the same sum an altimeter does, so it reads what the altimeter
// reads, with far less noise than a GPS height. Settings -> Altitude from. The barometer
// needs a fresh reading (device-extras.js) and a QNH; without either it falls back to the
// GPS, and the GPS details say which one is in use. Static pressure in the cabin: close to
// outside in an unpressurised aeroplane, meaningless in a pressurised one.
const ALT_SOURCE_KEY = 'navaid.altSource';
function gpsAltSource() {
  let v = null;
  try { v = localStorage.getItem(ALT_SOURCE_KEY); } catch (e) { /* storage off */ }
  if (v !== 'gps' && v !== 'baro') v = (typeof tune === 'function' && tune('defaultAltSource')) || 'gps';
  return v === 'baro' ? 'baro' : 'gps';
}
function gpsBaroAltitudeFt() {
  const b = window.NavAid && NavAid.device && NavAid.device.baro;
  if (!b || !Number.isFinite(b.hPa) || !(Date.now() - b.at < 5000)) return null;
  const qnh = gpsQnh && gpsQnh.hPa;
  if (!Number.isFinite(qnh) || qnh <= 0) return null;
  return 145366.45 * (1 - Math.pow(b.hPa / qnh, 0.190284));
}
var gpsAltFrom = 'gps';            // which one the last altitude came from: 'gps' | 'baro'
function gpsAltitudeForCompare() {
  if (gpsAltSource() === 'baro') {
    const b = gpsBaroAltitudeFt();
    if (b != null) { gpsAltFrom = 'baro'; return b; }
  }
  gpsAltFrom = 'gps';
  if (gpsLastAlt == null) return null;
  return gpsAltIsGeometric ? gpsIndicatedAltitudeFt(gpsLastAlt, undefined, gpsAltIsMsl) : gpsLastAlt;
}
window.gpsAltSource = gpsAltSource;

// Live readout next to the toolbar button: points · elapsed · ground speed ·
// altitude (the last two only when the fix provides them). No-op if absent.
// The readout is measurements -- "18 kt · 390 ft" -- which must read left to right even
// in the RTL UI, where the bidi algorithm otherwise reorders the sequence and showed
// "kt · 390 ft 18". The stale-fix notice cannot simply come along for the ride: its
// Hebrew ("קליטת GPS מלפני") is two Hebrew words either side of a Latin one, and an LTR
// base reverses how they read. So the measurements are written into an LTR-isolated
// element and the notice carries dir="auto", taking its own base from its own text.
// Render the line, and if it does not fit, drop the least useful field and try again.
// The toolbar is a fixed 240px panel with overflow hidden, so a line that is too long is
// not wrapped -- it is CUT, and the tail it loses is the heading. Trimming a field the
// pilot can find elsewhere beats truncating one they cannot.
//
// `parts` is ordered as it reads; `droppable` names indices in the order they may go.
//
// How many fields are dropped is STICKY, not recomputed from scratch each second. Every
// value on this line changes width as it is flown -- "9 pts" becomes "10 pts", 990 ft
// becomes 1000 ft, the elapsed clock ticks, a stale notice counts up -- so a line sitting
// on the width limit would fit, overflow, fit again, and the pilot would watch the subscale
// setting and the point count blink in and out of a cockpit instrument. Reported: "the live
// location info keeps changing the info details".
//
// So a field goes when the line OVERFLOWS, and comes back only when it fits with
// gpsReadoutRefitPx to spare. The gap between those two thresholds is what stops a value one
// pixel wider than the last one from starting the cycle over.
let gpsFitKey = '';
let gpsFitWidth = -1;
let gpsFitDropped = 0;
// How wide the text actually is, and how much room it has. scrollWidth answers the first
// question only while the line is too long -- it never reports LESS than the box, so it
// cannot say how much room is left, which is the measurement the re-fit needs. A range over
// the element's own contents measures the text itself, short or long.
function gpsReadoutRoom(el) {
  const cs = getComputedStyle(el);
  const pad = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
  const range = document.createRange();
  range.selectNodeContents(el);
  return { text: range.getBoundingClientRect().width, avail: el.clientWidth - pad };
}
function gpsFitReadout(el, parts, staleText, droppable) {
  const order = Array.isArray(droppable) ? droppable.slice() : [];
  // Which line this is: the recording branch and the live branch offer different fields in
  // a different order, and a count of dropped fields means nothing across that change.
  // The panel's own width counts too -- a rotation or a resize is a different question, not
  // a continuation of the last one.
  const key = order.join(',') + '/' + parts.length;
  if (key !== gpsFitKey || el.clientWidth !== gpsFitWidth) {
    gpsFitKey = key;
    gpsFitWidth = el.clientWidth;
    gpsFitDropped = 0;
  }
  const render = (n) => {
    const shown = parts.slice();
    for (let i = 0; i < n && i < order.length; i++) shown[order[i]] = null;
    gpsSetReadout(el, shown.filter(p => p != null), staleText);
    return gpsReadoutRoom(el);
  };
  let room = render(gpsFitDropped);
  // clientWidth is 0 while the element is hidden (the desktop toolbar hides this line unless
  // a fix is driving the map); nothing to fit, and nothing to trim on a guess.
  if (!el.clientWidth) return;
  while (gpsFitDropped < order.length && room.text > room.avail + 1) room = render(++gpsFitDropped);
  // Room again -- but hand a field back only if it still leaves slack afterwards. A field
  // restored into the last pixel is taken away again by the next foot of climb, and that
  // blinking is what this whole mechanism is here to stop.
  const slack = (typeof tune === 'function' && tune('gpsReadoutRefitPx')) || 0;
  while (gpsFitDropped > 0) {
    const wider = render(gpsFitDropped - 1);
    if (wider.text > wider.avail - slack) { render(gpsFitDropped); break; }
    gpsFitDropped--;
  }
}
function gpsSetReadout(el, parts, staleText) {
  el.textContent = '';
  // The tilde is one character doing a job; the title says what it is for anyone who
  // wonders. Cleared when the heading is a real course, so a stale explanation cannot sit
  // on a line that no longer carries one.
  const compass = !!(typeof gpsOwn === 'object' && gpsOwn && gpsOwn.hdgCompass);
  el.title = compass ? ((typeof S === 'object' && S && S.gpsHeadingCompass)
    || 'Heading from the phone compass, not a GPS course') : '';
  const measured = parts.join(' · ');
  if (measured) el.appendChild(document.createTextNode(measured));
  if (!staleText) return;
  if (measured) el.appendChild(document.createTextNode(' · '));
  const span = document.createElement('span');
  span.dir = 'auto';
  span.textContent = staleText;
  el.appendChild(span);
}
function gpsStaleText() {
  return gpsFixStale()
    ? ((S && S.gpsFixStale) || 'GPS fix') + ' ' + Math.round(gpsFixAgeMs() / 1000) + 's'
    : '';
}
// The comm change (if any) attached to a waypoint. Reads the ROUTE'S OWN note rather than
// the static dataset: the note is what the pilot sees on the map and what the frequency
// pipeline may have overridden or suppressed for this particular route, so speaking
// anything else would be reading out a different frequency from the one drawn.
function gpsCommChangeAt(wp) {
  if (!wp || typeof state === 'undefined' || !Array.isArray(state.notes)) return null;
  const name = wp.name || '';
  const own = typeof isOwnCcKey === 'function' && isOwnCcKey(wp.ccId) ? wp.ccId : '';
  if (!name && !own) return null;
  const note = state.notes.find(n => n && n.cc && !n.ret && ((name && n.cc === name) || (own && n.cc === own)));
  if (!note) return null;
  if (!note.freqName && !note.freq) return null;
  return { freqName: note.freqName || '', freq: note.freq || '' };
}
// "118.4" -> "one one eight decimal four". Digit by digit, like a heading and for the same
// reason: a frequency misheard as a number is a frequency tuned wrong.
function gpsSpokenFreq(freq, lang) {
  const str = String(freq || '').trim();
  if (!str) return '';
  const dec = (typeof S !== 'undefined' && S.spokenDecimal) || 'decimal';
  return str.split('.')
    .map(part => gpsSpokenDigits(part, lang))
    .filter(Boolean)
    .join(' ' + dec + ' ');
}
// Magnetic heading for the readout, or null when the fix carries none (a stationary GPS
// reports no course at all). gpsOwn.hdg is TRUE in both paths -- the geolocation API is
// true-referenced, and the simulator bridge's magnetic value is converted to true in
// _simFetch -- so this is the one place it turns back into what a pilot reads off the DI.
// A true heading as a pilot reads it: magnetic, three digits, and marked when it came from
// the compass rather than from movement. The Follow me banner renders the same value for a
// follower on the ground, so this is one function and not two that can drift apart.
//
// A compass heading is where the phone points, not where the aircraft is going: it gets its
// own mark rather than being dressed up as a GPS course. The mark used to be a trailing 'm'
// -- for magnetic -- and was read as metres, beside an altitude in feet. The degree sign now
// stays on whatever the source, so the number is always plainly a heading, and a leading
// tilde says the instrument is approximate. One character, and this line has no width to
// spare.
// `mv` is the magnetic variation to use. Omitted, it is this device's own tune -- which is
// right for this device's own fix and wrong for someone else's: a Follow me viewer rendering a
// pilot's true track must use the variation the PILOT's readout used, or the two of them read
// different magnetic headings off one aeroplane.
function gpsHeadingText(trueDeg, fromCompass, mv) {
  if (!Number.isFinite(trueDeg)) return null;
  const mag = Number.isFinite(mv) ? (((Math.round(trueDeg + mv) % 360) + 360) % 360)
    : ((typeof toMagnetic === 'function') ? toMagnetic(trueDeg) : trueDeg);
  if (!Number.isFinite(mag)) return null;
  const r = ((Math.round(mag) % 360) + 360) % 360;
  const shown = (typeof pad3 === 'function') ? pad3(r) : String(r);
  return (fromCompass ? '~' : '') + shown + '\u00b0';
}
if (typeof window !== 'undefined') window.gpsHeadingText = gpsHeadingText;
function gpsReadoutHeading() {
  if (!gpsOwn) return null;
  return gpsHeadingText(gpsOwn.hdg, gpsOwn.hdgCompass);
}
// Altitude as the altimeter would read it, plus the subscale setting that goes with it.
// One helper so the recording and live branches cannot drift apart.
// Always two slots, `null` where there is nothing to say: the caller names fields by index
// when deciding what may be dropped on a narrow panel, and an index that moves depending on
// whether the QNH has arrived yet would drop the wrong one. Nulls are filtered on render.
function gpsPushAltitudeParts(parts) {
  const alt = gpsAltitudeForCompare();
  parts.push(alt != null ? Math.round(alt) + ' ft' : null);
  // The subscale setting, in the pilot's unit: 29.83" or 1010 hPa (Settings -> Pressure unit).
  parts.push(gpsQnh && Number.isFinite(gpsQnh.hPa) && typeof fmtPressure === 'function' ? fmtPressure(gpsQnh.hPa) : null);
}
// Ground speed for the readout, or a placeholder holding its place.
// The first fix of a session carries no speed unless the device reports one -- there is no
// previous fix to derive it from -- so the field used to be absent for a second and then
// appear, arriving after the altitude and the heading that came with the same fix and
// shoving them along the line. Reported: "speed shows up after all others". A dash says the
// number is not in yet without moving anything, and is replaced in place when it arrives.
function gpsSpeedPart() {
  return gpsLastGS != null ? Math.round(gpsLastGS) + ' kt' : '\u2014 kt';
}
function gpsUpdateReadout() {
  const el = document.getElementById('gps-readout');
  if (!el) return;
  // The compact desktop toolbar normally hides this text to save space. A live
  // GPS or simulator source is the exception: in a full-width/full-screen map,
  // heading, altitude and speed are cockpit information, not footer decoration.
  const liveActive = gpsRecording || gpsLiveOn ||
    (typeof simOn !== 'undefined' && simOn);
  el.classList.toggle('live-active', !!liveActive);
  if (gpsRecording) {
    const secs = gpsStartT ? Math.round((Date.now() - gpsStartT) / 1000) : 0;
    const mm = String(Math.floor(secs / 60)).padStart(2, '0');
    const ss = String(secs % 60).padStart(2, '0');
    // Ordered as it reads. The last two arguments say what may go, and in what order, when
    // the panel is too narrow: the subscale setting first (it is a setting, and the airfield
    // panel carries it too), then the point count, then the elapsed clock. Speed, altitude
    // and heading are the instrument and are never dropped.
    const parts = [gpsTrack.length + ' pts', mm + ':' + ss, gpsSpeedPart()];
    const altAt = parts.length;
    gpsPushAltitudeParts(parts);
    parts.push(gpsReadoutHeading());
    gpsFitReadout(el, parts, gpsStaleText(), [altAt + 1, 0, 1]);
    return;
  }
  // Not recording, but still a live position source (plain "show location", or a
  // connected simulator -- see the gpsUpdateReadout() call in io.js's _simFetch) --
  // same speed/altitude fields as a recording, just without the point-count/elapsed
  // -time prefix that only means something while actually building a track. Used to
  // show nothing at all outside a recording; reported live: "show alt like gps mode
  // shows alt in sim mode".
  if (liveActive) {
    const parts = [gpsSpeedPart()];
    const altAt = parts.length;
    gpsPushAltitudeParts(parts);
    // Same fields whether the position comes from the device GPS or a connected
    // simulator -- both land in gpsOwn, and this branch already serves both.
    parts.push(gpsReadoutHeading());
    gpsFitReadout(el, parts, gpsStaleText(), [altAt + 1]);
    return;
  }
  // Nothing active: a stale leftover fix is still worth saying (the map may still show
  // a frozen own-ship symbol with no other way to tell it stopped updating).
  gpsSetReadout(el, [], gpsStaleText());
}

// The last fix that did not move. Standing still for a while ends with it on the line, where the
// aircraft stood: without it a wait at the holding point replayed as a slow creep to the runway.
var _gpsRecHeld = null;
const GPS_HELD_MIN_MS = 5000;
function gpsPushHeldFix() {
  const last = gpsTrack[gpsTrack.length - 1], h = _gpsRecHeld;
  _gpsRecHeld = null;
  if (h && last && h.t - last.t >= GPS_HELD_MIN_MS) gpsTrack.push(h);
}

// One fix onto the recorded line (the caller has already applied the accuracy filter). Shared
// by a recording's own watch (onGpsPosition) and by Location's (onLivePosition), which feeds an
// automatic recording -- that one opens no watch of its own.
function gpsAppendTrackPoint(pos) {
  const c = pos.coords;
  const pt = { lat: r5(c.latitude), lng: r5(c.longitude), t: pos.timestamp || Date.now(),
               alt: c.altitude != null ? c.altitude : null,
               acc: c.accuracy != null ? c.accuracy : null };
  // Where the altitude is already above sea level (iOS, a Bluetooth receiver), the point says
  // so: a saved track is drawn on other devices too, where the platform no longer tells.
  if (pt.alt != null && gpsFixAltitudeIsMsl(pos)) pt.msl = 1;
  const prev = gpsTrack[gpsTrack.length - 1];
  // De-jitter decides whether this fix becomes a POINT ON THE LINE, and nothing more. It
  // used to return outright, so a stationary or slow-taxiing aircraft -- every fix inside
  // the threshold -- stopped updating altitude, speed, heading and the alert checks, and the
  // readout eventually called its own live recording stale.
  const jitter = !!(prev && _gpsMetres(prev, pt) < gpsMinMoveM());
  // At the cap, stop growing the track but keep the live display (own-ship,
  // GS/alt, readout, recenter) updating instead of freezing.
  if (jitter) _gpsRecHeld = Object.assign({}, pt, { lat: prev.lat, lng: prev.lng });
  else if (gpsTrack.length < GPS_MAX_POINTS) { gpsPushHeldFix(); gpsTrack.push(pt); }
  gpsSaveRecProgress();
  return { pt, prev, jitter };
}

function onGpsPosition(pos) {
  if (!gpsRecording || !pos || !pos.coords) return;
  if (pos.source !== 'ble' && window.NavAid && NavAid.bleGps && NavAid.bleGps.fresh()) return;   // the Bluetooth GPS leads
  if (window.NavAid && NavAid.gpsStatus) NavAid.gpsStatus.noteFix(pos);   // the status line, before the filter
  const c = pos.coords;
  if (c.accuracy != null && c.accuracy > gpsMaxAccM()) return;       // too imprecise
  const { pt, prev, jitter } = gpsAppendTrackPoint(pos);
  // Ground speed: device value (m/s) when present, else derived from the last
  // fix; altitude in feet. Both feed the live readout.
  let gsMs = (c.speed != null && !isNaN(c.speed) && c.speed >= 0) ? c.speed : null;
  if (gsMs == null && prev) {
    const dt = (pt.t - prev.t) / 1000;
    if (dt > 0) gsMs = _gpsMetres(prev, pt) / dt;
  }
  gpsLastGS = gsMs != null ? gsMs * 1.94384 : null;            // m/s → kt
  gpsLastAlt = c.altitude != null ? c.altitude * 3.28084 : null;  // m → ft
  gpsAltIsGeometric = true;
  gpsAltIsMsl = gpsFixAltitudeIsMsl(pos);
  // heading: device value when moving, else bearing from the previous point.
  // NaN (not 0 -- see onLivePosition's identical fallback for why) when neither
  // is available.
  let hdg = (c.heading != null && !isNaN(c.heading)) ? c.heading
            : ((prev && !jitter) ? geo(prev, pt).brg : NaN);   // see onLivePosition
  let hdgFromCompass = false;
  if (!Number.isFinite(hdg)) {
    const comp = gpsCompassTrue(gpsLastGS);
    if (comp != null) { hdg = comp; hdgFromCompass = true; }
  }
  // The first position on screen -- nothing to preserve yet. Showing location now starts a
  // recording, and while one runs this path, not onLivePosition, drives the map; without the
  // same first-fix rule a pan before the first fix left the map where it was.
  const isFirst = !gpsOwn;
  // Same fix time as the live path: a stalled RECORDING freezes the same symbol.
  gpsOwn = { lat: pt.lat, lng: pt.lng, hdg, t: pt.t, hdgCompass: hdgFromCompass };
  gpsNoteFixArrived();
  gpsRefreshQnh(pt.lat, pt.lng);
  gpsPublishFollowMeFix(pt, hdg, hdgFromCompass);
  gpsUpdateReadout();
  gpsCheckLegAlerts();
  if (window.NavAid && NavAid.wear) NavAid.wear.publish();   // the watch companion (wear.js)
  scheduleDraw();
  // As onLivePosition: the first fix centres and frames (the flying band); later ones follow.
  if (isFirst && gpsOwnshipFollowActive() && typeof map !== 'undefined') {
    map.setView([pt.lat, pt.lng], gpsFollowZoom(map.getZoom(), pt.lat, pt.lng));
  }
  else if (gpsOwnshipFollowActive()) gpsFollowRecenter(pt.lat, pt.lng);
  gpsApplyHeadingUp();
}

// Reset a footer GPS button's (hidden) label + icon without wiping its icon
// span — mirrors setFooterBtn() in ui.js.
function resetGpsFooterBtn(id, label, icon) {
  const b = document.getElementById(id);
  if (!b) return;
  const t = b.querySelector('.footer-link-text');
  if (t) t.textContent = label; else b.textContent = label;
  const ic = b.querySelector('.footer-link-icon');
  if (ic) setNavIcon(ic, icon);
  b.setAttribute('aria-pressed', 'false');
}
function gpsErrMsg(err) {
  return (S.gpsError || 'GPS error: ') + (err && err.message ? err.message : '');
}
// Per-watch error handlers: an error on one mode must not tear down the other
// (a transient live-watch error used to also kill — and discard — an active
// recording).
//
// Only a PERMISSION error tears a watch down. The web watch is registered with
// timeout: GPS_STALE_MS, so watchPosition reports TIMEOUT (code 3) after any
// 20-second fix gap — phone in the flight bag, brief dropout — and keeps
// watching afterwards. Tearing down there discarded a whole flight's recording
// over one quiet spell; the stale-fix indicator already shows the gap.
function gpsErrFatal(err) {
  const c = err && err.code;
  // A registration throw (native plugin API mismatch) is tagged by its catch block
  // below -- that watch never started, so it must tear down regardless of shape.
  if (err && err._gpsRegistrationFailure) return true;
  // Everything else with no code is a MID-WATCH async error, not a registration
  // failure: iOS's background-geolocation plugin forwards any CLError it doesn't
  // recognize (e.g. .network -- a transient GPS hiccup, the same kind of blip
  // Android reports as a TIMEOUT code) via `call.reject(message, nil, error)`,
  // which arrives here with no `code` at all. Treating that as fatal reintroduced
  // the "one quiet spell discards the flight" bug on iOS specifically.
  if (c === undefined || c === null) return false;
  return c === 1 || c === 'NOT_AUTHORIZED';   // web PERMISSION_DENIED / native plugin
}
function onGpsRecError(err) {
  if (!gpsRecording) return;
  if (!gpsErrFatal(err)) return;              // transient: the watch keeps trying
  stopGpsRecording();
  resetGpsFooterBtn('gps-record', S.tbGpsRecord, '⏺');
  refuse(gpsErrMsg(err));
}
function onGpsLiveError(err) {
  if (!gpsLiveOn) return;
  if (!gpsErrFatal(err)) return;
  stopLiveLocation();
  resetGpsFooterBtn('gps-live', S.tbGpsLive, '📍');
  refuse(gpsErrMsg(err));
}

// Toggle the top-right REC indicator (a pulsing red dot) AND the Record
// button's label/icon to match gpsRecording — both driven from here so they
// can never disagree. The button label used to be flipped by the click
// handler AFTER startGpsRecording() returned; if a later start step threw
// (e.g. the native background-geolocation watch on the APK), the dot came on
// but the label stayed "Start recording" — the reported "stuck on Start
// recording with the red indicator flashing" bug. Setting it here keeps
// start / stop / error paths consistent.
function updateGpsRecIndicator() {
  if (typeof document === 'undefined') return;
  // The follow switch lives or dies with tracking; this runs on every start and stop.
  if (typeof refreshGpsFollowControl === 'function') refreshGpsFollowControl();
  if (typeof refreshOrientControl === 'function') refreshOrientControl();
  if (typeof refreshVoiceControl === 'function') refreshVoiceControl();
  if (typeof refreshEditLockControl === 'function') refreshEditLockControl();
  const el = document.getElementById('gps-rec-indicator');
  if (el) el.hidden = !gpsRecording;
  const btn = document.getElementById('gps-record');
  if (btn) {
    const t = btn.querySelector('.footer-link-text');
    const label = gpsRecording ? (S.tbGpsStop || 'Stop recording')
                               : (S.tbGpsRecord || 'Start recording');
    if (t) t.textContent = label; else btn.textContent = label;
    const ic = btn.querySelector('.footer-link-icon');
    if (ic) setNavIcon(ic, gpsRecording ? 'stop' : 'record');
    btn.setAttribute('aria-pressed', gpsRecording ? 'true' : 'false');
  }
}

// opts.auto: started by showing location (see autoRecordOn) -- such a recording is dropped
// when too short. opts.resume: { startT, track } of a recording a reload interrupted.
var _gpsRecStartingLive = false;    // Record is turning Location on (no automatic recording then)
// A recording of the connected SIMULATOR's flight: Record with a simulator connected and
// Location off records the simulator's movement (io.js _simFetch feeds it), not the device GPS.
// Reported: "record when sim connected should record sim movement, not gps" -- the change that
// made Record turn Location on had made it record (and show) the desk's real GPS instead.
var gpsRecFromSim = false;
function gpsSimRecording() { return !!(gpsRecording && gpsRecFromSim); }
// The simulator connects while Record is running on a Location that Record itself turned on: the
// recording carries on from the simulator, and that Location goes off (asked: "if sim is
// connected after record, which activated location, should deactivate location and record from
// sim"). A Location the pilot turned on is theirs, and the real GPS keeps precedence then.
function gpsRecordingSwitchToSim() {
  if (!gpsRecording || gpsRecFromSim || !_gpsLiveByRecord || !gpsLiveOn) return false;
  gpsRecFromSim = true;             // first: stopLiveLocation keeps a simulator recording running
  _gpsLiveByRecord = false;
  stopLiveLocation();
  gpsStopCompass();                 // the simulator reports its own heading
  updateGpsRecIndicator();
  return true;
}
if (typeof window !== 'undefined') window.gpsRecordingSwitchToSim = gpsRecordingSwitchToSim;
if (typeof window !== 'undefined') window.gpsSimRecording = gpsSimRecording;
var _gpsLiveByRecord = false;       // ...and Location is on only because Record turned it on
function startGpsRecording(opts) {
  if (gpsRecording) return;
  if (!navigator.geolocation && !_bgGeo()) { refuse(S.gpsUnsupported || 'GPS is not available in this browser.'); return; }
  const o = opts || {};
  // A recording rides on Location's watch. An automatic one exists only because Location is
  // on; Record turns Location on first (its button lights up with it), and a Location that
  // will not start means no recording either.
  if (o.auto && !gpsLiveOn) return;
  const fromSim = !o.auto && !gpsLiveOn && typeof simOn !== 'undefined' && simOn;
  if (!o.auto && !gpsLiveOn && !fromSim) {
    _gpsRecStartingLive = true;
    try { startLiveLocation(); } finally { _gpsRecStartingLive = false; }
    if (!gpsLiveOn || gpsRecording) return;
    _gpsLiveByRecord = true;
  }
  gpsRecording = true;
  gpsAutoRec = !!o.auto;
  gpsRecFromSim = fromSim;
  if (typeof clearPageFrameForLocation === 'function') clearPageFrameForLocation();
  if (!fromSim) gpsStartCompass();       // the simulator reports its own heading
  _gpsUserMovedAt = 0;
  gpsWatchUserMapMoves();
  updateGpsRecIndicator();
  gpsTrack = o.resume && Array.isArray(o.resume.track) ? o.resume.track.slice() : [];
  if (!gpsLiveOn) gpsOwn = null;
  _gpsRecHeld = null;
  gpsStartT = o.resume && Number.isFinite(o.resume.startT) ? o.resume.startT : Date.now();
  _gpsRecSavedAt = 0;
  _gpsRecSimp = gpsTrack.slice(); _gpsRecSimpUpTo = gpsTrack.length;   // a resumed track is already simplified
  gpsResetLegAlerts();
  gpsRequestNotifyPermission();
  gpsMaybeStartDriftTimer();
  // Fed by Location's watch (onLivePosition): one receiver, one battery cost, and the map
  // behaves exactly as Location without a recording. (Location's own registration failure
  // already stops it -- see startLiveLocation -- and then the check above returns.)
  gpsAcquireWakeLock();
  gpsUpdateReadout();
  scheduleDraw();
  // The last reminder at the moment of flight (Settings -> Pilot): an expired document, said once
  // as the recording starts -- not on a resume after a reload, which is the same flight.
  if (!o.resume && typeof window.pilotDocStatus === 'function' && typeof showToast === 'function') {
    const ex = window.pilotDocStatus().filter(x => x.state === 'expired');
    if (ex.length) {
      const t = window.pilotIssuesText(ex);
      showToast(S.pilotInfoRecWarn ? S.pilotInfoRecWarn(t) : 'Recording — note: ' + t + '.',
        { warn: true, onClick: window.openPilotSettings });
    }
  }
}

// --- automatic recording ------------------------------------------------------
// Showing location starts a recording (navaid.autoRecord, the gist's defaultAutoRecord; the
// gist's featureAutoRecord can withdraw it). Such a recording is kept only once it is a
// flight: at least autoRecordMinSec long and autoRecordMinNm flown. A recording in progress
// is kept in storage as it grows, so a reload resumes it instead of losing it.
var gpsAutoRec = false;
var _gpsRecSavedAt = 0;
// The stored copy grows by simplifying only the fixes since the last save: re-simplifying the
// whole track every 10 s is seconds of work on a phone once a long flight nears the point cap.
var _gpsRecSimp = [], _gpsRecSimpUpTo = 0;
// An automatic recording a reload interrupted, waiting for Location to resume and take it up.
var _gpsPendingAutoResume = null;
const AUTO_REC_KEY = 'navaid.autoRecord';
const REC_PROGRESS_KEY = 'navaid.gpsRecInProgress';
function autoRecordOn() {
  if (typeof tune === 'function' && tune('featureAutoRecord') === false) return false;
  let v = null;
  try { v = localStorage.getItem(AUTO_REC_KEY); } catch (e) { /* storage unavailable */ }
  if (v === '1') return true;
  if (v === '0') return false;
  return typeof tune !== 'function' || tune('defaultAutoRecord') !== false;
}
function autoRecMinSec() { return typeof tune === 'function' ? tune('autoRecordMinSec') : 300; }
function autoRecMinNm() { return typeof tune === 'function' ? tune('autoRecordMinNm') : 1; }
function gpsRecordingLongEnough(track, startT) {
  if (!Array.isArray(track) || track.length < 2) return false;
  const end = track[track.length - 1].t || Date.now();
  const secs = (end - (Number.isFinite(startT) ? startT : track[0].t)) / 1000;
  return secs >= autoRecMinSec() && trackDistanceNm(track) >= autoRecMinNm();
}
function gpsSaveRecProgress(force) {
  if (!gpsRecording) return;
  const now = Date.now();
  if (!force && now - _gpsRecSavedAt < 10000) return;
  _gpsRecSavedAt = now;
  try {
    if (gpsTrack.length > _gpsRecSimpUpTo) {
      const from = Math.max(0, _gpsRecSimpUpTo - 1);          // overlap one fix so the pieces join
      const piece = thinRecording(gpsTrack.slice(from));
      _gpsRecSimp = _gpsRecSimp.concat(_gpsRecSimpUpTo > 0 ? piece.slice(1) : piece);
      _gpsRecSimpUpTo = gpsTrack.length;
    }
    const track = _gpsRecSimp;
    localStorage.setItem(REC_PROGRESS_KEY, JSON.stringify({ startT: gpsStartT, auto: gpsAutoRec, savedAt: now, track }));
  } catch (e) { /* storage full or unavailable: the live recording goes on regardless */ }
}
function gpsClearRecProgress() {
  try { localStorage.removeItem(REC_PROGRESS_KEY); } catch (e) { /* storage unavailable */ }
}
// On boot: a recording a reload cut short carries on where it was -- unless it was left for
// longer than recordResumeMin, when it is saved as it stands (or dropped, if automatic and too
// short) and the next one starts fresh.
function gpsResumeOrSaveRecording() {
  let p = null;
  try { p = JSON.parse(localStorage.getItem(REC_PROGRESS_KEY) || 'null'); } catch (e) { p = null; }
  if (!p || !Array.isArray(p.track)) return null;
  const last = p.track.length ? p.track[p.track.length - 1].t : p.savedAt;
  const gapMin = typeof tune === 'function' ? tune('recordResumeMin') : 30;
  let liveWillResume = false;
  try { liveWillResume = localStorage.getItem('navaid.gpsLiveOn') === '1'; } catch (e) { /* */ }
  const fresh = Number.isFinite(last) && Date.now() - last < gapMin * 60000;
  // An automatic recording carries on with the Location that started it (it has no watch of
  // its own); if Location is not coming back, it is saved as it stands.
  if (fresh && p.auto && liveWillResume) { _gpsPendingAutoResume = p; return 'pending'; }
  if (fresh && !p.auto) {
    startGpsRecording({ resume: p });
    return gpsRecording ? 'resumed' : null;
  }
  gpsClearRecProgress();
  if (p.track.length < 2) return null;                 // nothing worth saving, and nothing to say
  gpsTrack = p.track; gpsStartT = p.startT; gpsAutoRec = !!p.auto; gpsRecording = true;
  const entry = stopGpsRecordingAndSave();
  return entry ? 'saved' : 'dropped';
}
if (typeof window !== 'undefined') {
  window.autoRecordOn = autoRecordOn;
  window.gpsResumeOrSaveRecording = gpsResumeOrSaveRecording;
  // A page going away saves the last stretch now, not up to 10 s later.
  window.addEventListener('pagehide', () => gpsSaveRecProgress(true));
}

function gpsTrackName() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return 'Record - ' + d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate())
       + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}

// Stop recording AND save. Returns the new library entry, or null.
// A recording is stored as a TRACK (a line), not a waypoint route: it keeps a
// thinned fix list (thinRecording: true in place, time and height) so a long
// flight doesn't bloat localStorage / the Drive payload. On the map it's an
// overlay drawn on top of whatever route (if any) is loaded — see the
// saved-track overlay section below.
function stopGpsRecordingAndSave() {
  gpsPushHeldFix();
  const raw = gpsTrack.slice();
  const auto = gpsAutoRec, startT = gpsStartT;
  stopGpsRecording();
  // An automatic recording that never became a flight -- the phone on the desk, a walk to the
  // hangar -- is not kept: showing location would otherwise fill the library with them.
  if (auto && !gpsRecordingLongEnough(raw, startT)) {
    if (typeof showToast === 'function') {
      showToast(typeof S.gpsAutoRecShort === 'function'
        ? S.gpsAutoRecShort(Math.round(autoRecMinSec() / 60), autoRecMinNm())
        : 'Short automatic recording not kept');
    }
    return null;
  }
  if (raw.length < 2) { refuse(S.gpsNoTrack || 'No track recorded.'); return null; }
  const fixes = (list) => list.map(p => ({ lat: r5(p.lat), lng: r5(p.lng), t: p.t,
    ...(p.alt != null ? { alt: Math.round(p.alt) } : {}),
    ...(p.acc != null ? { acc: Math.round(p.acc) } : {}),
    ...(p.msl ? { msl: 1 } : {}) }));
  const entry = {
    id: routeLibraryId(),
    name: gpsTrackName(),
    savedAt: new Date().toISOString(),
    kind: 'gps',
    track: fixes(thinRecording(raw)),
    detail: 1,                        // thinned in time and height too: fit for the debrief
  };
  // The route on the map, as it was flown against: the debrief compares with it.
  const plan = gpsRecordingPlan();
  if (plan) entry.plan = plan;
  const list = loadRouteLibrary();
  list.unshift(entry);
  if (!persistRouteLibrary(list, { quiet: true })) {
    // No room for the detail: the flown line alone rather than no recording at all.
    entry.track = fixes(simplifyTrack(raw, GPS_SIMPLIFY_EPS_DEG));
    delete entry.detail; delete entry.plan;
    if (!persistRouteLibrary(list)) return null;
  }
  showTrackOverlay(entry);            // surface the flown line immediately
  return entry;
}

function gpsRecordingPlan() {
  if (typeof serializeRoute !== 'function' || !state.waypoints || state.waypoints.length < 2) return null;
  const r = serializeRoute();
  return { waypoints: r.waypoints, legs: r.legs, notes: [] };      // a whole route to validateRoute
}

// --- saved-track overlays --------------------------------------------------
// A recorded GPS track is shown as a coloured polyline overlay, independent of
// the waypoint route. One track is shown at a time (showing another replaces
// it); the shown id is persisted so the overlay survives a reload.
var shownTracks = [];                 // [{ id, name, points:[{lat,lng,alt,t}], color }]
// Palette for recorded GPS tracks. Driven by the gistable `gpsTrackColors` knob
// (comma-separated); the literal list is only the fallback before tune() exists.
const TRACK_COLORS_FALLBACK = ['#e6194b', '#3cb44b', '#4363d8', '#f58231', '#911eb4', '#008080', '#9a6324', '#000075'];  // FALLBACK only
function trackColors() {
  const raw = (typeof tune === 'function') ? tune('gpsTrackColors') : '';
  const list = String(raw || '').split(',').map(c => c.trim()).filter(Boolean);
  return list.length ? list : TRACK_COLORS_FALLBACK;
}
const SHOWN_TRACKS_KEY = 'navaid.tracks.shown';
var _shownTracksBooted = false;

// A freshly-shown track is zoomed-to and glows for TRACK_HIGHLIGHT_MS so the
// user can spot the flown line before it settles into a plain overlay.
const TRACK_HIGHLIGHT_MS = 10000;
var _trackHighlightId = null;
var _trackHighlightUntil = 0;
var _trackHighlightTimer = null;

// Points to draw for an entry. New entries carry `track`; old ones only had a
// synthetic waypoint route (entry.data) — render those waypoints as the line.
function trackPointsFromEntry(entry) {
  if (entry && Array.isArray(entry.track) && entry.track.length) {
    return entry.track.filter(p => p && Number.isFinite(p.lat) && Number.isFinite(p.lng));
  }
  if (entry && entry.data && Array.isArray(entry.data.waypoints)) {
    return entry.data.waypoints
      .filter(w => w && Number.isFinite(w.lat) && Number.isFinite(w.lng))
      .map(w => ({ lat: w.lat, lng: w.lng }));
  }
  return [];
}
function isTrackShown(id) { return shownTracks.some(t => t.id === id); }
function _nextTrackColor() {
  const used = new Set(shownTracks.map(t => t.color));
  const pal = trackColors();
  return pal.find(c => !used.has(c)) || pal[shownTracks.length % pal.length];
}
function _addTrackOverlay(entry) {
  if (!entry || isTrackShown(entry.id)) return false;
  const points = trackPointsFromEntry(entry);
  if (points.length < 2) return false;
  shownTracks.push({ id: entry.id, name: entry.name || '', points, color: _nextTrackColor() });
  return true;
}
function showTrackOverlay(entry) {
  if (!entry) return;
  // Only one recorded track is shown at a time — showing one hides the rest.
  // But don't wipe the current overlay if the new entry has nothing to draw
  // (<2 finite points): a degenerate/legacy track must not blank the map.
  if (!isTrackShown(entry.id)) {
    const prev = shownTracks;
    shownTracks = [];
    if (!_addTrackOverlay(entry)) { shownTracks = prev; return; }
    persistShownTrackIds();
  }
  // Always re-zoom + glow the target (also when it was already the shown one).
  highlightTrack(entry.id);
}
// Zoom the map to a shown track and glow it for TRACK_HIGHLIGHT_MS, then revert.
function highlightTrack(id) {
  const t = shownTracks.find(x => x.id === id);
  if (!t) { scheduleDraw(); return; }
  const ll = t.points
    .filter(p => Number.isFinite(p.lat) && Number.isFinite(p.lng))
    .map(p => [p.lat, p.lng]);
  if (typeof map !== 'undefined' && ll.length) {
    if (ll.length === 1) {
      map.setView(ll[0], Math.max(map.getZoom(), tune('fitTrackPointZoom')), { animate: true });
    } else {
      map.fitBounds(L.latLngBounds(ll),
        fitOpts('fitTrackPaddingPx', 'fitTrackMaxZoom', { animate: true }));
    }
  }
  _trackHighlightId = id;
  _trackHighlightUntil = Date.now() + TRACK_HIGHLIGHT_MS;
  clearTimeout(_trackHighlightTimer);
  _trackHighlightTimer = setTimeout(() => {
    _trackHighlightId = null;
    _trackHighlightUntil = 0;
    if (typeof scheduleDraw === 'function') scheduleDraw();
  }, TRACK_HIGHLIGHT_MS);
  scheduleDraw();
}
function hideTrackOverlay(id) {
  const before = shownTracks.length;
  shownTracks = shownTracks.filter(t => t.id !== id);
  if (shownTracks.length !== before) {
    // Cancel a pending highlight for the track being hidden so its timer can't
    // fire a stale redraw and _trackHighlightId can't dangle past the overlay.
    if (_trackHighlightId === id) {
      _trackHighlightId = null; _trackHighlightUntil = 0; clearTimeout(_trackHighlightTimer);
    }
    persistShownTrackIds(); scheduleDraw();
  }
}
function toggleTrackOverlay(entry) {
  if (!entry) return false;
  if (isTrackShown(entry.id)) { hideTrackOverlay(entry.id); return false; }
  showTrackOverlay(entry);
  return isTrackShown(entry.id);
}
function persistShownTrackIds() {
  try { localStorage.setItem(SHOWN_TRACKS_KEY, JSON.stringify(shownTracks.map(t => t.id))); } catch (e) { /* */ }
  _refreshClearForTracks();
}
// Clear map also removes a shown track, so its dim ("the map is already empty") must follow
// the overlay being shown or hidden, not only route edits.
function _refreshClearForTracks() {
  if (typeof window !== 'undefined' && typeof window.refreshEditColumn === 'function') window.refreshEditColumn();
}
function loadShownTrackOverlays() {
  _shownTracksBooted = true;
  let ids = [];
  try { ids = JSON.parse(localStorage.getItem(SHOWN_TRACKS_KEY) || '[]'); } catch (e) { /* */ }
  if (!Array.isArray(ids) || !ids.length) return;
  const lib = (typeof loadRouteLibrary === 'function') ? loadRouteLibrary() : [];
  shownTracks = [];
  // Single track at a time: restore just the first still-existing id.
  for (const id of ids) { const e = lib.find(x => x.id === id); if (e && _addTrackOverlay(e)) break; }
  // Heal the stored key when it drifted from what we restored (an old multi-id
  // list, or ids whose entries were since deleted), so it matches reality.
  if (ids.length !== shownTracks.length) persistShownTrackIds();
  if (shownTracks.length) { _refreshClearForTracks(); scheduleDraw(); }
}

// Total great-circle length of a track (NM) — for library row meta.
function trackDistanceNm(points) {
  let m = 0;
  for (let i = 1; i < points.length; i++) m += _gpsMetres(points[i - 1], points[i]);
  return m / 1852;
}

// Draw all shown track overlays as coloured polylines with start/end dots.
function drawTracks() {
  if (!_shownTracksBooted) loadShownTrackOverlays();
  if (!Array.isArray(shownTracks) || !shownTracks.length) {
    // The counter is what tests read to tell a drawn line from a remembered one. Left at its
    // last value it went on reporting a track that had just been hidden.
    if (typeof window !== 'undefined') window.__tracksDrawn = 0;
    return;
  }
  octx.save();
  octx.lineCap = 'round'; octx.lineJoin = 'round';
  const highlightOn = _trackHighlightId && Date.now() < _trackHighlightUntil;
  for (const t of shownTracks) {
    const pts = t.points.map(proj);
    if (pts.length < 2) continue;
    octx.beginPath();
    octx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) octx.lineTo(pts[i].x, pts[i].y);
    if (highlightOn && t.id === _trackHighlightId) {   // glow halo under the line
      octx.save();
      // Wide soft amber outer glow + a tighter brighter ring so the freshly
      // shown track pops on both the light and dark base maps for 10s.
      octx.lineWidth = tune('gpsBreadcrumbWidthPx') + tune('gpsTrackGlowOuterAddPx');
      octx.strokeStyle = colorWithAlpha(tune('gpsTrackGlowColor'), tune('gpsTrackGlowOuterAlpha'));
      octx.stroke();
      octx.lineWidth = tune('gpsBreadcrumbWidthPx') + tune('gpsTrackGlowInnerAddPx');
      octx.strokeStyle = colorWithAlpha(tune('gpsTrackGlowColor'), tune('gpsTrackGlowInnerAlpha'));
      octx.stroke();
      octx.restore();
    }
    octx.lineWidth = tune('gpsBreadcrumbWidthPx');
    octx.strokeStyle = t.color;
    octx.stroke();
    const dot = (p, c) => {
      octx.beginPath(); octx.arc(p.x, p.y, tune('gpsTrackDotRadiusPx'), 0, 2 * Math.PI);
      octx.fillStyle = c; octx.fill();
      octx.lineWidth = tune('gpsTrackDotRingWidthPx'); octx.strokeStyle = tune('gpsTrackOutlineColor'); octx.stroke();
    };
    dot(pts[0], tune('gpsTrackStartColor'));       // start
    dot(pts[pts.length - 1], tune('gpsTrackEndColor'));  // end
  }
  octx.restore();
  if (typeof window !== 'undefined') window.__tracksDrawn = shownTracks.length;
}

// Export a saved track as GPX (<trk>), the natural format for a flown path.
function gpsTrackToGpx(entry) {
  const pts = trackPointsFromEntry(entry);
  const esc = escapeXml;                 // one escaper, defined in core.js
  const seg = pts.map(p =>
    '      <trkpt lat="' + p.lat + '" lon="' + p.lng + '">' +
    (p.alt != null ? '<ele>' + p.alt + '</ele>' : '') +  // p.alt is already metres (Geolocation altitude); GPX <ele> is metres
    (p.t ? '<time>' + new Date(p.t).toISOString() + '</time>' : '') +
    '</trkpt>').join('\n');
  return '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<gpx xmlns="http://www.topografix.com/GPX/1/1" version="1.1" creator="NavAid">\n' +
    '  <trk>\n    <name>' + esc(entry.name || 'GPS track') + '</name>\n    <trkseg>\n' +
    seg + '\n    </trkseg>\n  </trk>\n</gpx>\n';
}
function downloadGpsTrackGpx(entry) {
  const blob = new Blob([gpsTrackToGpx(entry)], { type: 'application/gpx+xml' });
  saveFile(blob, (entry.name || 'track').replace(/[^\w\-]+/g, '_') + '.gpx');
}
function downloadGpsTrackJson(entry) {
  // A single-entry LIBRARY array, not a bare entry: that is the shape load()
  // recognises, so an exported track can be imported back. A lone object went
  // through the single-route validator and failed with "root.waypoints: missing".
  const blob = new Blob([JSON.stringify([entry], null, 2)], { type: 'application/json' });
  saveFile(blob, (entry.name || 'track').replace(/[^\w\-]+/g, '_') + '.json');
}

// --- glide: the aircraft moves between fixes -------------------------------------
// The phone gives about one fix a second. At 500 km/h that is ~140 m a fix, and the symbol --
// and, while following, the whole map -- jumped by it. Between fixes the symbol is now drawn
// where the aircraft is by now: the last fix carried along its true track at the measured
// ground speed for the time since it arrived. The next fix corrects it; in steady flight that
// correction is a pixel or two. The redraw rate follows the ground speed and the zoom, aiming
// at a step of a couple of pixels: up to gpsGlideMaxHz when fast and close, once per fix (the
// glide simply stops) when slow or zoomed out -- no battery spent where nothing would move.
var _gpsGlideFixAt = 0;
var _gpsGlideTimer = null;
const GPS_GLIDE_HOLD_MS = 2500;     // a late fix: hold the symbol rather than fly on into nothing
function gpsGlideOn() {
  if (typeof tune === 'function' && tune('gpsGlide') === false) return false;
  if (!(gpsRecording || gpsLiveOn) || !gpsOwn || gpsOwn.hdgCompass) return false;
  if (!Number.isFinite(gpsOwn.hdg) || !Number.isFinite(gpsLastGS)) return false;
  const minKt = (typeof tune === 'function') ? Number(tune('gpsGlideMinKt')) : 30;
  return gpsLastGS >= (Number.isFinite(minKt) ? minKt : 30) && !gpsFixStale();
}
// Where the aircraft is now, by dead reckoning from the last fix; the fix itself when the
// glide is off. Carries the fix's own time and heading, so the predictor and the stale test
// read the same fix they always did.
function gpsShownOwn() {
  if (!gpsOwn || !gpsGlideOn() || !_gpsGlideFixAt) return gpsOwn;
  const dt = Math.min(Date.now() - _gpsGlideFixAt, GPS_GLIDE_HOLD_MS) / 1000;
  if (!(dt > 0)) return gpsOwn;
  const dist = gpsLastGS * 0.514444 * dt;                     // metres flown since the fix
  const brg = gpsOwn.hdg * Math.PI / 180, R = 6371008.8;
  const lat1 = gpsOwn.lat * Math.PI / 180, lng1 = gpsOwn.lng * Math.PI / 180, d = dist / R;
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(brg));
  const lng2 = lng1 + Math.atan2(Math.sin(brg) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
  return Object.assign({}, gpsOwn, { lat: lat2 * 180 / Math.PI, lng: lng2 * 180 / Math.PI });
}
// How often to redraw: a step of ~2 px at this zoom, between gpsGlideMaxHz and once a second.
function gpsGlideIntervalMs() {
  if (typeof map === 'undefined' || !map || !gpsOwn) return 1000;
  const mpp = 40075016.686 * Math.cos(gpsOwn.lat * Math.PI / 180) / Math.pow(2, map.getZoom() + 8);
  const pxPerSec = (gpsLastGS * 0.514444) / mpp;
  const maxHz = (typeof tune === 'function') ? Number(tune('gpsGlideMaxHz')) : 10;
  const floor = 1000 / (Number.isFinite(maxHz) && maxHz > 0 ? maxHz : 10);
  return pxPerSec > 0 ? Math.max(floor, Math.min(1000, 2000 / pxPerSec)) : 1000;
}
function gpsGlideTick() {
  _gpsGlideTimer = null;
  if (!gpsGlideOn()) return;
  const wait = gpsGlideIntervalMs();
  if (wait >= 1000) return;                                   // nothing visible to gain: once per fix
  if (Date.now() - _gpsGlideFixAt <= GPS_GLIDE_HOLD_MS) {
    const p = gpsShownOwn();
    if (gpsOwnshipFollowActive() && typeof gpsFollowRecenter === 'function') gpsFollowRecenter(p.lat, p.lng);
    scheduleDraw();
  }
  _gpsGlideTimer = setTimeout(gpsGlideTick, wait);
}
function gpsGlideKick() {
  if (_gpsGlideTimer || !gpsGlideOn()) return;
  _gpsGlideTimer = setTimeout(gpsGlideTick, gpsGlideIntervalMs());
}
window.gpsShownOwn = gpsShownOwn;

// Breadcrumb of the in-progress recording, drawn on the overlay.
function drawGpsTrack() {
  if (!gpsRecording && !gpsLiveOn) return;
  if (gpsRecording && gpsTrack.length > 1) {
    octx.save(); octx.beginPath();
    for (let i = 0; i < gpsTrack.length; i++) { const s = proj(gpsTrack[i]); if (i === 0) octx.moveTo(s.x, s.y); else octx.lineTo(s.x, s.y); }
    octx.lineWidth = tune('gpsBreadcrumbWidthPx'); octx.strokeStyle = tune('gpsBreadcrumbColor');
    octx.lineCap = 'round'; octx.lineJoin = 'round'; octx.stroke(); octx.restore();
    if (typeof window !== 'undefined') window.__gpsBreadcrumbDrawn = (window.__gpsBreadcrumbDrawn || 0) + 1;
  }
  if (gpsOwn && (gpsRecording || gpsLiveOn)) drawOwnShip(gpsShownOwn(), gpsOwn.hdg, gpsLastGS);
}

// Stop watching without saving. (Save handled in a later task.)
function stopGpsRecording() {
  gpsStopWatch(gpsWatchId);
  gpsWatchId = null;
  gpsRecording = false;
  gpsRecFromSim = false;
  // Record turned Location on for this recording (startGpsRecording): stopping the recording
  // puts Location back as it found it, once the rest of the stop below has run. A Location the
  // pilot had on already stays on.
  const undoLive = _gpsLiveByRecord && gpsLiveOn;
  _gpsLiveByRecord = false;
  gpsAutoRec = false;
  gpsClearRecProgress();
  if (!gpsLiveOn) gpsStopCompass();
  updateGpsRecIndicator();
  if (!gpsWakeLockWanted()) gpsReleaseWakeLock();     // Location or the simulator may still want it
  if (!gpsLiveOn && !(typeof simOn !== 'undefined' && simOn)) gpsStopSpeaking();     // see stopLiveLocation
  gpsLastGS = null; gpsLastAlt = null;
  if (!gpsLiveOn) gpsOwn = null;
  gpsMaybeStopDriftTimer();
  gpsUpdateReadout();
  scheduleDraw();
  if (undoLive) stopLiveLocation();
}

// The browser drops the wake lock whenever the tab is backgrounded; re-arm it
// when the page becomes visible again and a position is still on screen.
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && gpsWakeLockWanted()) gpsAcquireWakeLock();
  });
}

// --- watch alerts: leg approach + altitude off plan -----------------------
// "Prepare for next leg" / "altitude off plan" as local device notifications. A paired
// Garmin watch (or any other) picks these up the same way it picks up SMS/WhatsApp --
// Garmin Connect mirrors ordinary OS notifications ("Smart Notifications"), so no
// Garmin-specific integration is needed, just a real notification to mirror. Runs
// automatically whenever a live fix is flowing -- from onGpsPosition (recording),
// onLivePosition (live-only), and io.js's connected-simulator poll (_simFetch) -- via
// gpsCheckLegAlerts(); no separate on/off setting. The simulator path doubles as a way to
// test (or just use) these alerts without a phone or a real flight.
var GPS_LEG_ETA_S = 120;          // shipped default; legEtaLeadSec overrides it live
// Read through tune() at the point of use, not once at load: a gist override that landed
// after boot would otherwise be ignored until a reload.
function gpsAtisLeadS() {
  return (typeof tune === 'function') ? tune('atisLeadSec') : 600;
}
function gpsLegEtaLeadS() { return (typeof tune === 'function') ? tune('legEtaLeadSec') : GPS_LEG_ETA_S; }
function gpsLegCaptureNm() { return (typeof tune === 'function') ? tune('legCaptureNm') : GPS_LEG_CAPTURE_NM; }
function gpsAltToleranceFt() { return (typeof tune === 'function') ? tune('altToleranceFt') : GPS_ALT_TOLERANCE_FT; }
function gpsAltMaxPerLeg() { return (typeof tune === 'function') ? tune('altMaxAlertsPerLeg') : GPS_ALT_MAX_PER_LEG; }
function gpsDriftErrorDeg() { return (typeof tune === 'function') ? tune('driftTrackErrorDeg') : GPS_DRIFT_TRACK_ERROR_DEG; }
function gpsDriftCheckMs() { return ((typeof tune === 'function') ? tune('driftCheckSec') : 120) * 1000; }
function gpsConeUnknownMs() { return ((typeof tune === 'function') ? tune('coneUnknownSec') : 15) * 1000; }
function gpsMaxAccM() { return (typeof tune === 'function') ? tune('gpsMaxAccuracyM') : GPS_MAX_ACC_M; }
function gpsMinMoveM() { return (typeof tune === 'function') ? tune('gpsMinMoveM') : GPS_MIN_MOVE_M; }
function gpsStaleMs() { return ((typeof tune === 'function') ? tune('gpsStaleSec') : 20) * 1000; }
function gpsCompassMaxKt() { return (typeof tune === 'function') ? tune('compassMaxKt') : GPS_COMPASS_MAX_KT; }
var GPS_LEG_CAPTURE_NM = 0.3;     // ...or this close, whichever comes first
var GPS_ALT_TOLERANCE_FT = 100;
var gpsAlertLegIndex = 0;         // forward-only pointer into state.legs/state.waypoints
var _gpsAlertMinDistNm = Infinity;
var _gpsAlertLegFired = false;    // leg-approach alert already sent for gpsAlertLegIndex
var _gpsAlertAltDeviated = false; // currently inside an altitude-deviation episode
// How many altitude calls this leg has already made. The episode latch alone stops a
// CONTINUOUS deviation repeating, but an aircraft riding the tolerance -- a bumpy leg, a
// slow drift, a climb settling -- crosses the line again and again, and each crossing is a
// fresh episode and a fresh alarm. After a couple of calls the pilot knows; more of them is
// just noise in the cockpit, and noise is what gets alerts switched off.
var _gpsAlertAltCount = 0;
var GPS_ALT_MAX_PER_LEG = 2;
// Physical capture-circle latch for TOP. The cone tracker can select the just-completed
// final leg again after gpsAlertLegIndex advances past the route, so the pointer alone is
// not a one-shot guard. Keep the captured coordinates latched until the aircraft actually
// leaves that waypoint's circle; a later return is then a fresh crossing and may alert.
var _gpsTopCapturePoint = null;   // {lat,lng} while still inside the last TOP circle
// Whether gpsAlertLegIndex has ever been verified against a REAL waypoint, not just
// inferred from geometry. gpsSnapLegAlertsToPosition() picks a leg from an along-track
// projection alone -- a reasonable best guess on the very first fix (start mid-route,
// resume a session, a page reload), but still a guess: an imprecise or early fix could
// project onto the wrong leg, and every alert type (ETA, altitude, drift) reads
// gpsAlertLegIndex as ground truth. All three stay silent until a fix has actually
// landed within capture radius of a real waypoint -- true confirmation, not an
// inference -- same "don't alert on a guess" rule requested live after the false
// "planned 800 ft" alarm this fix's own snap change could otherwise still produce on
// an unlucky first fix. Only the CAPTURE-RADIUS branch of the TOP block below counts;
// the "passed abeam, never got close" branch advances the pointer (still needed to
// keep tracking) but does not confirm it.
var _gpsAlertConfirmed = false;
// The ATIS reminder fires once per arrival: a hold, a go-around or a lap of the circuit must
// not repeat it, and it is reset with the rest of the alert state when tracking restarts.
var _gpsAtisAlerted = false;
// The last-landing warning, once per flight like the ATIS reminder.
var _gpsLastLandingAlerted = false;
var _gpsDestClosedAlerted = false;
function gpsLastLandingMarginMin() {
  return (typeof tune === 'function') ? tune('lastLandingMarginMin') : 15;
}

// Called whenever tracking (re)starts, so a pointer left over from a previous flight or
// route can't silently suppress real alerts on this one. Plain reset to leg 0 -- correct
// when there is no fix yet (nothing to snap to) or the route is being drawn fresh.
function gpsResetLegAlerts() {
  gpsAlertLegIndex = 0;
  _gpsAlertMinDistNm = Infinity;
  _gpsAlertLegFired = false;
  _gpsAlertAltDeviated = false;
  _gpsAlertAltCount = 0;
  _gpsAlertConfirmed = false;
  _gpsAtisAlerted = false;
  _gpsLastLandingAlerted = false;
  _gpsDestClosedAlerted = false;
  _gpsTopCapturePoint = null;
  _gpsLastTopAt = 0;
  // Cone/off-route state belongs to the same episode: a fresh session must not inherit a
  // half-elapsed unknown timer or a stale recovery heading from the last one.
  _gpsConeOutsideSince = null;
  _gpsConeAlertedHdg = null;
  _gpsConeAlertedAt = 0;
  gpsRouteUnknown = false;
}
// Along-track / cross-track projection of p onto great-circle segment a->b, in nm.
// alongNm is distance from a toward b (negative = short of a, > leg length = past b);
// crossNm is signed perpendicular distance off the line. Null if a and b coincide.
function _gpsTrackProjection(a, b, p) {
  const ab = geo(a, b);
  if (!Number.isFinite(ab.dist) || ab.dist <= 0) return null;
  const ap = geo(a, p);
  if (!Number.isFinite(ap.dist)) return null;
  const R = 3440.065;   // earth radius, nm
  if (ap.dist <= 0) return { alongNm: 0, crossNm: 0 };
  const d13 = ap.dist / R;
  const brg13 = ap.brg * Math.PI / 180, brg12 = ab.brg * Math.PI / 180;
  const crossRad = Math.asin(Math.sin(d13) * Math.sin(brg13 - brg12));
  const alongRad = Math.acos(Math.min(1, Math.cos(d13) / Math.cos(crossRad)));
  return { alongNm: alongRad * R, crossNm: crossRad * R };
}
// A route can be loaded WHILE already tracking, and not necessarily from its own start --
// a pilot picking a plan mid-flight is already somewhere along it. gpsResetLegAlerts()
// alone would leave the pointer at leg 0 no matter where that is: gpsCheckLegAlerts only
// advances ONE leg per call, so a single immediate check afterward would not catch up over
// several legs. A "nearest endpoint" heuristic is not enough here: right next to a shared
// waypoint, the leg ending there and the leg starting there look equally close, and picking
// wrong there is exactly the common case (loading a route near where you already are, i.e.
// near one of its waypoints). Projects onto each leg's actual track instead, and picks the
// leg the position falls WITHIN (along-track distance between 0 and the leg's length,
// smallest cross-track error breaking a tie); falls back to nearest single leg by endpoint
// distance only if the position doesn't project onto any leg at all (e.g. off the route
// entirely).
function gpsSnapLegAlertsToPosition() {
  gpsResetLegAlerts();
  if (!gpsOwn || typeof state === 'undefined' || typeof geo !== 'function') return;
  const wps = state.waypoints || [];
  const legs = state.legs || [];
  const n = Math.min(legs.length, wps.length - 1);
  let onTrack = -1, onTrackCross = Infinity;
  let nearest = 0, nearestD = Infinity;
  for (let i = 0; i < n; i++) {
    const a = wps[i], b = wps[i + 1];
    if (!a || !b) continue;
    // The cone test, not an along-track range check: _gpsTrackProjection derives alongNm
    // through acos, so it is never negative and a position squarely BEHIND the start reads
    // as that same distance ALONG the leg (3 NM short of A and 3 NM past A are literally
    // the same number). _gpsLegConeContains measures the two bearings instead and is the
    // one place that gets this right -- so the snap uses it too, and cross-track distance
    // is left to do what it is good for: breaking ties between legs that both contain us.
    if (_gpsLegConeContains(a, b, gpsOwn)) {
      const proj = _gpsTrackProjection(a, b, gpsOwn);
      const absCross = proj ? Math.abs(proj.crossNm) : Infinity;
      if (absCross < onTrackCross) { onTrackCross = absCross; onTrack = i; }
    }
    const d = Math.min(geo(gpsOwn, a).dist, geo(gpsOwn, b).dist);
    if (d < nearestD) { nearestD = d; nearest = i; }
  }
  gpsAlertLegIndex = onTrack >= 0 ? onTrack : nearest;
}

// --- cone-based leg tracking (2026-08-13-cone-leg-tracking-design.md) --------------
// Which leg is the aircraft on? The old answer was a forward-only pointer over an
// UNBOUNDED perpendicular corridor, so every position belonged to some leg and the app
// could never say "I do not know where you are relative to this route" -- it always
// answered, even when the answer was meaningless, and the altitude and off-course alerts
// were then measured against a leg the aircraft was nowhere near.
//
// A leg is now the OVERLAP of a 90-degree cone from each of its ends: +/-45 degrees from A
// toward B, and +/-45 degrees from B back toward A. The region is a diamond -- a point at
// each waypoint, widest (half the leg length) at the midpoint. Since tan(45) = 1, the test
// reduces to a comparison with no trigonometry:
//
//     0 <= along <= legLen   and   |cross| <= min(along, legLen - along)
//
// A single cone anchored at A was rejected: it widens without bound, so near B a position a
// whole leg-length off to the side still reads as "on the leg", and the unknown state would
// almost never trigger on a long leg -- defeating the point.
var GPS_CONE_UNKNOWN_MS = 15000;      // continuously outside every cone before we say so
var GPS_CONE_SECTOR_DEG = 45;         // recovery target preferred within this of the nose
var GPS_CONE_REPEAT_DEG = 15;         // re-speak once the recovery heading moves this far
var GPS_CONE_REPEAT_MS = 60000;       // ...and never more often than this
var _gpsConeOutsideSince = null;      // when we first fell outside every cone, or null
var _gpsConeAlertedHdg = null;        // heading given by the last recovery call
var _gpsConeAlertedAt = 0;            // when that call was made
var gpsRouteUnknown = false;          // true while outside every cone (after the debounce)

function _gpsLegConeContains(a, b, p) {
  const ab = geo(a, b);
  if (!Number.isFinite(ab.dist) || ab.dist <= 0) return false;
  const ap = geo(a, p);
  const bp = geo(b, p);
  if (!Number.isFinite(ap.dist) || !Number.isFinite(bp.dist)) return false;
  // Standing ON a waypoint has no meaningful bearing from it; that is the cone's apex, so
  // it counts as inside rather than as a division by zero.
  if (ap.dist <= 0 || bp.dist <= 0) return true;
  // The angle form, not an along/cross comparison: _gpsTrackProjection derives alongNm
  // through acos, so it is never negative, and a position squarely BEHIND the start read
  // as a small positive along-track distance -- i.e. inside the cone. Measuring the two
  // bearings directly is both correct there and exactly what the spec describes.
  const fromA = Math.abs(_gpsAngleDiff(ap.brg, ab.brg));
  const fromB = Math.abs(_gpsAngleDiff(bp.brg, geo(b, a).brg));
  return fromA <= GPS_CONE_SECTOR_DEG && fromB <= GPS_CONE_SECTOR_DEG;
}

// Recomputed every fix. Returns the leg index, or -1 when no cone contains the position.
// Hysteresis first: if the CURRENT leg still contains us, keep it. That is what stops
// flapping where adjacent diamonds overlap around a shared waypoint.
function gpsLegByCone() {
  const wps = (typeof state !== 'undefined' && state.waypoints) || [];
  const legs = (typeof state !== 'undefined' && state.legs) || [];
  const n = Math.min(legs.length, wps.length - 1);
  if (!gpsOwn || n <= 0) return -1;
  const cur = gpsAlertLegIndex;
  if (cur >= 0 && cur < n && wps[cur] && wps[cur + 1] &&
      _gpsLegConeContains(wps[cur], wps[cur + 1], gpsOwn)) {
    return cur;
  }
  let best = -1, bestCross = Infinity;
  for (let i = 0; i < n; i++) {
    const a = wps[i], b = wps[i + 1];
    if (!a || !b || !_gpsLegConeContains(a, b, gpsOwn)) continue;
    const proj = _gpsTrackProjection(a, b, gpsOwn);
    const cross = proj ? Math.abs(proj.crossNm) : Infinity;
    if (cross < bestCross) { bestCross = cross; best = i; }
  }
  return best;
}

// Where to fly to get back on. Candidates are the waypoints still AHEAD on the route --
// never simply the nearest by distance: after drifting off late in a leg, or on a route
// that doubles back, the closest waypoint is routinely one already overflown, and "direct
// ALPHA" when ALPHA is behind tells a pilot to turn around to resume a route that
// continues ahead. Among those, the nearest one within +/-45 degrees of the current
// heading wins -- least turn, and the one a pilot would pick by eye. If none is in the
// sector the nearest candidate is named anyway, with the turn direction, because "you are
// off route" with no target is the unhelpful message this exists to avoid.
function gpsRouteRecovery() {
  const wps = (typeof state !== 'undefined' && state.waypoints) || [];
  if (!gpsOwn || wps.length < 2) return null;
  const from = Math.min(Math.max(gpsAlertLegIndex, 0) + 1, wps.length - 1);
  const hdg = Number.isFinite(gpsOwn.hdg) ? gpsOwn.hdg : null;
  let inSector = null, nearest = null;
  for (let i = from; i < wps.length; i++) {
    const wp = wps[i];
    if (!wp) continue;
    const g = geo(gpsOwn, wp);
    if (!Number.isFinite(g.dist)) continue;
    const cand = { index: i, wp: wp, distNm: g.dist, brg: g.brg };
    if (!nearest || cand.distNm < nearest.distNm) nearest = cand;
    if (hdg != null && Math.abs(_gpsAngleDiff(g.brg, hdg)) <= GPS_CONE_SECTOR_DEG) {
      if (!inSector || cand.distNm < inSector.distNm) inSector = cand;
    }
  }
  const pick = inSector || nearest;
  if (!pick) return null;
  // Only worth naming a turn when the target is NOT already ahead of the nose.
  let turn = null;
  if (!inSector && hdg != null) turn = _gpsAngleDiff(pick.brg, hdg) >= 0 ? 'right' : 'left';
  return { index: pick.index, wp: pick.wp, distNm: pick.distNm, brg: pick.brg, turn: turn };
}

// Debounced: a wide turn at a waypoint and ordinary GPS scatter both put a fix briefly
// outside, and an alert that cried wolf there would be turned off. Timed, not counted in
// fixes -- fix rate varies with the source, and a count would mean a different grace
// period on a 1 Hz phone fix than on a simulator poll.
function gpsCheckRouteUnknown(insideCone) {
  if (insideCone) {
    _gpsConeOutsideSince = null;
    _gpsConeAlertedHdg = null;
    gpsRouteUnknown = false;
    return;
  }
  const now = Date.now();
  if (_gpsConeOutsideSince == null) { _gpsConeOutsideSince = now; return; }
  if (now - _gpsConeOutsideSince < gpsConeUnknownMs()) return;
  gpsRouteUnknown = true;
  const rec = gpsRouteRecovery();
  if (!rec) return;
  const hdgMag = (typeof toMagnetic === 'function') ? toMagnetic(rec.brg) : rec.brg;
  const hdg = Math.round(hdgMag);
  // A heading given once goes stale the moment the aircraft turns, so this repeats -- but
  // only when the course has genuinely moved, and never more often than once a minute.
  // Flying straight at the target produces no repeats.
  if (_gpsConeAlertedHdg != null) {
    const moved = Math.abs(_gpsAngleDiff(hdg, _gpsConeAlertedHdg));
    if (moved < GPS_CONE_REPEAT_DEG || now - _gpsConeAlertedAt < GPS_CONE_REPEAT_MS) return;
  }
  _gpsConeAlertedHdg = hdg;
  _gpsConeAlertedAt = now;
  const label = gpsPlaceLabel(rec.wp, rec.index);
  const hdg3 = (typeof pad3 === 'function') ? pad3(hdg) : String(hdg);
  const nm = Math.round(rec.distNm * 10) / 10;
  gpsSendWatchAlert(
    (S && S.watchAlertOffRouteTitle) || 'Off route',
    (S && S.watchAlertOffRouteBody) ? S.watchAlertOffRouteBody(label, hdg3, nm, rec.turn)
      : ('Direct ' + label + ', heading ' + hdg3 + ', ' + nm + ' NM'),
    // Spoken form only once the voice feature is present -- these two land independently,
    // and an undefined helper here would take the notification down with it.
    (S && S.speakAlertOffRoute && typeof gpsSpokenDigits === 'function')
      ? S.speakAlertOffRoute(gpsSpokenWaypoint(rec.wp, label,
            (typeof window !== 'undefined' && window.__navLang) || 'en'),
          gpsSpokenDigits(hdg3, (typeof window !== 'undefined' && window.__navLang) || 'en'),
          nm, rec.turn)
      : null);
}

// The destination's ATIS, when it publishes one. Reads the same airfields.json row the
// inspector shows, so what is announced is what the field publishes -- nothing is invented for
// a field that has no ATIS, which is most of them.
function gpsDestinationAtis() {
  const wps = (typeof state !== 'undefined' && state.waypoints) || [];
  const dest = wps[wps.length - 1];
  if (!dest || typeof airfieldAtWaypoint !== 'function') return null;
  const af = airfieldAtWaypoint(dest);
  if (!af || !af.atis) return null;
  // The dataset carries the published wording ("Arrival 132.50 MHz / Departure 132.80 MHz"),
  // which belongs in the inspector and is far too long for an alert read at a glance. `freq`
  // is the arriving pilot's frequency; `published` keeps the full text for anywhere that wants
  // it.
  const published = String(af.atis);
  const short = (typeof atisShortFreq === 'function') ? atisShortFreq(published) : '';
  // Two names for the field: the ICAO code, and what to call it in the interface language.
  // Say the name in either language -- "Rosh Pina" and "ראש פינה" are what a pilot calls the
  // place, and a spelled code is what you fall back to when the dataset has no name for it.
  const he = (typeof window !== 'undefined' && window.__navLang === 'he');
  const code = af.name || dest.name || '';
  const label = (he ? (af.he || af.en) : (af.en || af.he)) || code;
  return { field: code, label, freq: short || published, published, wp: dest };
}
// Distance (NM) from a point to the end of the route, walked leg by leg. Straight-line to the
// destination would understate a route that turns -- and the reminder is about how much TIME
// is left, which only the flown distance can answer.
function gpsDistanceToDestinationNm(from, fromLegIdx) {
  const wps = (typeof state !== 'undefined' && state.waypoints) || [];
  if (!from || wps.length < 2) return null;
  const i = Number.isInteger(fromLegIdx) ? Math.max(0, Math.min(fromLegIdx, wps.length - 2)) : 0;
  let total = geo(from, wps[i + 1]).dist;
  for (let k = i + 1; k < wps.length - 1; k++) total += geo(wps[k], wps[k + 1]).dist;
  return total;
}
// What to fly on leg i (the one starting at wps[i]): planned altitude, magnetic wind-corrected
// heading and planned time -- the same figures the leg's kite shows. Shared by the next-leg call
// (two minutes out, as prep) and the after-TOP checklist (the moment to fly them).
function gpsLegFigures(legs, wps, i) {
  const nextLeg = legs[i];
  const nextLegKiteVisible = (typeof legKiteVisible !== 'function') ||
    legKiteVisible(i, nextLeg);
  let nextLegAlt = null;
  let nextLegHdg = null;
  let nextLegTime = null;
  let nextLegHms = null;    // {h,m,s} of the SAME figure the kite shows, for speech
  if (nextLegKiteVisible) {
    nextLegAlt = (nextLeg && Number.isFinite(nextLeg.inboundAltitude))
      ? Math.round(nextLeg.inboundAltitude) : null;
    const afterNext = wps[i + 1];
    const nextLegGeo = afterNext ? geo(wps[i], afterNext) : null;
    // Magnetic AND wind-corrected -- the leg inspector's own "With wind" readout
    // (interact.js) shows toMagnetic(windTriangle(brg, leg.flightSpeed, wind).hdgTrue),
    // not the plain course; this reported the uncorrected course, which read off by
    // however many degrees of WCA the leg's wind produced (reported live: leg inspector
    // said 6°, this said 5°). windTriangle() itself returns null for calm/no-wind/an
    // unflyable crosswind, in which case the plain course is the right answer anyway.
    if (nextLegGeo && Number.isFinite(nextLegGeo.brg) && typeof toMagnetic === 'function') {
      const nextWind = (nextLeg && typeof legWindFor === 'function') ? legWindFor(nextLeg) : null;
      const fx = (nextWind && typeof windTriangle === 'function' && nextLeg)
        ? windTriangle(nextLegGeo.brg, nextLeg.flightSpeed, nextWind) : null;
      // Three digits, same as every other heading the app displays (pad3 -- the leg
      // kite, the wind-effect readout, VOR radials): "004", not "4".
      nextLegHdg = (typeof pad3 === 'function')
        ? pad3(toMagnetic(fx ? fx.hdgTrue : nextLegGeo.brg)) : toMagnetic(fx ? fx.hdgTrue : nextLegGeo.brg);
    }
    // Planned time for the next leg -- its own distance at its own PLANNED speed, same
    // "route plan is the only source of truth ... ignore any drift" rule as the ETA
    // trigger and the wind-corrected heading above: not an estimate of how long it will
    // actually take given how the flight is actually going, just what the plan says.
    if (nextLegGeo && Number.isFinite(nextLegGeo.dist) && nextLeg && nextLeg.flightSpeed > 0 &&
        typeof toHMS === 'function') {
      nextLegTime = toHMS(nextLegGeo.dist / nextLeg.flightSpeed);
      // Whole minutes for the SPOKEN form -- seconds are false precision on a planned
      // time, and they lengthen the phrase at the moment the pilot is busiest.
      // Speak the figure the kite ALREADY shows rather than deriving a second one.
      // toHMS floors the minutes and quantises the seconds to 5s, so rounding its
      // result again to whole minutes both loses information and disagrees with the
      // map: a 12:30 leg was being spoken as "13 minutes".
      const _hms = nextLegTime.split(':').map(Number);
      nextLegHms = _hms.length === 3
        ? { h: _hms[0], m: _hms[1], s: _hms[2] }
        : { h: 0, m: _hms[0], s: _hms[1] };
    }
  }
  return { alt: nextLegAlt, hdg: nextLegHdg, time: nextLegTime, hms: nextLegHms };
}

function gpsCheckLegAlerts() {
  if (!gpsOwn || typeof state === 'undefined' || typeof geo !== 'function') return;
  const wps = state.waypoints || [];
  const legs = state.legs || [];
  // Re-arm TOP only on the physical exit edge, before any cone/unknown early return. This
  // also lets a route revisit the same waypoint later without repeating while loitering
  // inside it now.
  if (_gpsTopCapturePoint) {
    const fromCaptured = geo(gpsOwn, _gpsTopCapturePoint).dist;
    if (!Number.isFinite(fromCaptured) || fromCaptured > gpsLegCaptureNm()) {
      _gpsTopCapturePoint = null;
    }
  }
  // The cone decides which leg we are on, every fix -- not a forward-only pointer. This is
  // what lets a pilot rejoin mid-route, fly it backwards, or skip a leg and still be
  // tracked, and what makes "I do not know where you are" expressible at all.
  const coneLeg = gpsLegByCone();
  if (coneLeg >= 0) {
    if (coneLeg !== gpsAlertLegIndex) {
      // A different leg means that leg's one-shot alerts are owed again -- rejoining a leg
      // you had left should give you its approach call. The hysteresis in gpsLegByCone is
      // what keeps this from re-arming on every wobble at a cone boundary.
      gpsAlertLegIndex = coneLeg;
      _gpsAlertLegFired = false;
      _gpsAlertAltDeviated = false;
      _gpsAlertAltCount = 0;              // a new leg owes its own calls
      _gpsAlertMinDistNm = Infinity;
    }
    // Being inside a cone IS confirmation: it is a positional fact about a bounded region,
    // not the nearest-leg guess the old gate was protecting against. Alerts therefore start
    // working as soon as the aircraft is demonstrably on a leg, instead of waiting for the
    // first waypoint capture -- which used to cost the FIRST waypoint of every session its
    // approach call, since the capture that confirmed was the same event that fired TOP.
    _gpsAlertConfirmed = true;
  }
  gpsCheckRouteUnknown(coneLeg >= 0);
  // Outside every cone there is no trustworthy leg to measure against, and an altitude
  // "deviation" from a leg the aircraft is not flying is noise. The off-route alert
  // supersedes them; normal alerting resumes on re-entry.
  if (gpsRouteUnknown) return;
  if (gpsAlertLegIndex >= legs.length || gpsAlertLegIndex + 1 >= wps.length) return;
  const next = wps[gpsAlertLegIndex + 1];
  if (!next) return;
  const { dist } = geo(gpsOwn, next);
  if (!Number.isFinite(dist)) return;
  // GPS scatter at a turn can briefly put the aircraft back in the completed leg's
  // cone. That leg targets the waypoint whose capture circle we are still inside, so
  // treating the cone change as a fresh approach repeats "Approaching <waypoint>" on
  // every wobble. TOP already uses this physical-circle latch; the approach alert must
  // honor it too. Leaving the circle clears the latch above, allowing a real later
  // return to announce the waypoint again.
  const sameTopCapture = !!(_gpsTopCapturePoint &&
    _gpsTopCapturePoint.lat === next.lat && _gpsTopCapturePoint.lng === next.lng);

  // ETA is measured against the CURRENT leg's own PLANNED speed, not gpsLastGS -- the route
  // plan is the source of truth for how fast this leg is flown, not whatever the live fix
  // happens to report right now (a pilot running faster or slower than planned still gets
  // the alert relative to the plan, matching what the leg kite itself already shows).
  const curLeg = legs[gpsAlertLegIndex];
  const planSpeed = (curLeg && curLeg.flightSpeed > 0) ? curLeg.flightSpeed : null;
  if (_gpsAlertConfirmed && !_gpsAlertLegFired && !sameTopCapture && planSpeed) {
    // A leg shorter than the standard 2-minute lead time would otherwise fire the alert
    // essentially at the moment the leg starts (or never usefully "N minutes before" at
    // all) -- half the lead time instead, once the CURRENT leg's own planned duration is
    // under the standard threshold.
    let etaThreshold = gpsLegEtaLeadS();
    const start = wps[gpsAlertLegIndex];
    const legDurationS = start ? (geo(start, next).dist / planSpeed) * 3600 : Infinity;
    if (Number.isFinite(legDurationS) && legDurationS < gpsLegEtaLeadS()) {
      etaThreshold = gpsLegEtaLeadS() / 2;
    }
    const etaS = (dist / planSpeed) * 3600;
    if (etaS <= etaThreshold) {
      _gpsAlertLegFired = true;
      const label = gpsPlaceLabel(next, gpsAlertLegIndex + 1);
      // What to fly on the leg AFTER this waypoint -- the one starting here, not the one
      // just being finished -- so the alert doubles as prep for the turn, not just a
      // "you're nearly there" ping. Either can be unavailable (last leg: no next leg at
      // all; no altitude entered on it; the pilot hid that leg's nav kite -- legKiteVisible,
      // same effective-visibility rule the kite itself uses, so a leg deliberately
      // decluttered on the map doesn't get its numbers read out here either) and is simply
      // omitted, never guessed.
      // What to fly on the leg AFTER this waypoint (gpsLegFigures: the kite's own figures).
      const fig = gpsLegFigures(legs, wps, gpsAlertLegIndex + 1);
      const nextLegAlt = fig.alt, nextLegHdg = fig.hdg, nextLegTime = fig.time, nextLegHms = fig.hms;
      const lang = (typeof window !== 'undefined' && window.__navLang) || 'en';
      // A frequency change always happens AT a waypoint, so it belongs in the call that names
      // that waypoint rather than in a second alert of its own: two notifications a minute
      // apart, both about the same point, is one interruption too many in the cockpit. The
      // point identifies the moment; which unit answers there is on the map callout already.
      const ccAt = gpsCommChangeAt(next);
      const ccFreq = ccAt ? ccAt.freq : '';
      // Clock to map to ground (ש.מ.ש): the two-minute call is also the cue to find the waypoint --
      // clock, map, then outside. It heads the call: the title of the notification, the first
      // words spoken. One call, not a second alert a few seconds apart about the same point.
      const cmg = (typeof tune !== 'function' || tune('legClockMapGround') !== false);
      const legSpeech = (S && S.speakAlertLeg)
        ? S.speakAlertLeg(gpsSpokenWaypoint(next, label, lang), nextLegAlt,
            nextLegHdg == null ? null : gpsSpokenDigits(nextLegHdg, lang),
            nextLegHms, ccFreq ? gpsSpokenFreq(ccFreq, lang) : null)
        : null;
      gpsSendWatchAlert(
        (cmg && S && S.watchAlertLegTitleCmg) || (S && S.watchAlertLegTitle) || 'Next leg',
        (S && S.watchAlertLegBody)
          ? S.watchAlertLegBody(label, nextLegAlt, nextLegHdg, nextLegTime, ccFreq)
          : ('Approaching ' + label),
        legSpeech && cmg && S.speakAlertClockMapGround ? S.speakAlertClockMapGround + ' ' + legSpeech : legSpeech);
    }
  }

  // ATIS, a set time out from the destination. Timed rather than distance-based on purpose:
  // the reminder exists so there is room to tune, hear a full cycle and copy the numbers
  // before the arrival gets busy, and that is a duration whatever the groundspeed. Planned
  // speed, like every other alert here, so a headwind cannot silently make it late.
  //
  // Once per arrival: a hold, a go-around or a lap of the circuit must not repeat it.
  if (_gpsAlertConfirmed && !_gpsAtisAlerted && planSpeed) {
    const atis = gpsDestinationAtis();
    if (atis) {
      const toGo = gpsDistanceToDestinationNm(gpsOwn, gpsAlertLegIndex);
      const etaDestS = Number.isFinite(toGo) ? (toGo / planSpeed) * 3600 : null;
      if (etaDestS != null && etaDestS <= gpsAtisLeadS()) {
        _gpsAtisAlerted = true;
        const lang = (typeof window !== 'undefined' && window.__navLang) || 'en';
        // Field and frequency, nothing else. The lead time is why the alert fired, not
        // something the pilot has to read back off the screen.
        // Spoken the way it is written: the code spelled out, a name said as a name.
        const spokenField = (atis.label === atis.field)
          ? gpsSpokenPlace(atis.field, lang) : atis.label;
        gpsSendWatchAlert((S && S.watchAlertAtisTitle) || 'ATIS',
          (S && S.watchAlertAtisBody) ? S.watchAlertAtisBody(atis.label, atis.freq)
            : (atis.label + ' ATIS ' + atis.freq),
          (S && S.speakAlertAtis)
            ? S.speakAlertAtis(spokenField, gpsSpokenFreq(atis.freq, lang))
            : null);
      }
    }
  }

  // The arrival, at the planned speed like every alert here (#667), against the destination's
  // published hours. Two findings, each said once per flight:
  //   - closed by a NOTAM, or outside its published hours, at the arrival: the plan does not work;
  //   - near or after the field's last landing of the day: said a margin early
  //     (lastLandingMarginMin), while there is still time to make it or to turn back.
  // (window.__navaidNoDayAlerts: the test suite, whose other alert specs must not depend on the
  // hour they happen to run at -- see tests/_setup.js.)
  if (_gpsAlertConfirmed && planSpeed && (!_gpsLastLandingAlerted || !_gpsDestClosedAlerted)
      && !(typeof window !== 'undefined' && window.__navaidNoDayAlerts)) {
    const wps = state.waypoints;
    const dest = wps[wps.length - 1];
    const toGo = gpsDistanceToDestinationNm(gpsOwn, gpsAlertLegIndex);
    if (dest && Number.isFinite(toGo)) {
      const now = new Date(Number.isFinite(gpsOwn.t) ? gpsOwn.t : Date.now());
      const eta = new Date(now.getTime() + (toGo / planSpeed) * 3600000);
      const lang = (typeof window !== 'undefined' && window.__navLang) || 'en';
      const af = typeof airfieldAtWaypoint === 'function' ? airfieldAtWaypoint(dest) : null;
      const code = (af && af.name) || dest.name || '';
      const label = af ? ((lang === 'he' ? (af.he || af.en) : (af.en || af.he)) || code) : code;
      const spoken = label === code && code ? gpsSpokenPlace(code, lang) : label;
      // Local clocks: what the pilot's watch and the published tables say.
      const etaC = typeof etaClock === 'function' ? etaClock(eta, false) : '';
      if (!_gpsDestClosedAlerted && typeof fieldHoursAt === 'function') {
        if (window.NavAid && NavAid.airfieldHours) NavAid.airfieldHours.load();
        const hrs = fieldHoursAt(dest, eta);
        const shut = window.NavAid && NavAid.fieldClosed && NavAid.fieldClosed.atWaypoint(dest, eta);
        if (shut) {
          _gpsDestClosedAlerted = true;
          gpsSendWatchAlert(S.watchAlertDestShutTitle, S.watchAlertDestShutBody(label, etaC, shut.n.id || ''), S.speakAlertDestShut(spoken, etaC));
        } else if (hrs && hrs.state === 'closed') {
          _gpsDestClosedAlerted = true;
          gpsSendWatchAlert((S && S.watchAlertDestClosedTitle) || 'Destination hours',
            (S && S.watchAlertDestClosedBody) ? S.watchAlertDestClosedBody(label, etaC, hrs.opens || '')
              : (label + ' outside published hours at ' + etaC),
            (S && S.speakAlertDestClosed) ? S.speakAlertDestClosed(spoken, etaC) : null);
        }
      }
      if (!_gpsLastLandingAlerted && typeof lastLandingAt === 'function') {
        const ll = lastLandingAt(dest, now);
        if (ll && eta.getTime() > ll.at.getTime() - gpsLastLandingMarginMin() * 60000) {
          _gpsLastLandingAlerted = true;
          const llClock = (ll.approx ? '~' : '') + etaClock(ll.at, false);
          gpsSendWatchAlert((S && S.watchAlertLastLandingTitle) || 'Last landing',
            (S && S.watchAlertLastLandingBody) ? S.watchAlertLastLandingBody(label, llClock, etaC)
              : (label + ' last landing ' + llClock + ' ETA ' + etaC),
            (S && S.speakAlertLastLanding) ? S.speakAlertLastLanding(spoken, etaClock(ll.at, false), etaC) : null);
        }
      }
    }
  }

  // Altitude vs. the CURRENT leg's planned altitude -- same field routeProfile() treats
  // as the leg's planned altitude. One-shot per deviation episode: fires once on the way
  // out past tolerance, clears once back inside it, so a second real drift fires again.
  const planned = legs[gpsAlertLegIndex].inboundAltitude;
  // The CORRECTED altitude: `planned` is a pressure altitude off the chart, and the raw
  // fix is a geometric height. See gpsIndicatedAltitudeFt.
  const flownAlt = gpsAltitudeForCompare();
  // Still inside the circle of the waypoint just captured, the cone puts the aircraft back
  // on the completed leg every fix, which re-arms that leg's altitude latch and budget --
  // and the capture below then advances again. Checked there, a deviation of 100 ft or more
  // was called on EVERY fix inside the circle. The approach call already honours this
  // latch; the altitude call does too.
  if (_gpsAlertConfirmed && !sameTopCapture && Number.isFinite(planned) && flownAlt != null) {
    const off = Math.abs(flownAlt - planned);
    if (off >= gpsAltToleranceFt()) {
      if (!_gpsAlertAltDeviated) {
        _gpsAlertAltDeviated = true;
        // Latched either way: crossing back and forth still counts as episodes, so the
        // cap cannot be dodged by the aircraft settling briefly inside tolerance.
        _gpsAlertAltCount++;
        if (_gpsAlertAltCount <= gpsAltMaxPerLeg()) {
          gpsSendWatchAlert((S && S.watchAlertAltTitle) || 'Altitude',
            (S && S.watchAlertAltBody)
              ? S.watchAlertAltBody(Math.round(flownAlt), Math.round(planned))
              : (Math.round(flownAlt) + ' ft, planned ' + Math.round(planned) + ' ft'),
            (S && S.speakAlertAlt)
              ? S.speakAlertAlt(Math.round(flownAlt), Math.round(planned)) : null);
        }
      }
    } else {
      _gpsAlertAltDeviated = false;
    }
  }

  // Advance the leg pointer: within the capture radius of the next waypoint, or the
  // distance to it has started growing again after shrinking (passed abeam it). This IS
  // the "overhead the waypoint" moment -- CVFR radio phraseology's own "TOP <point>" call --
  // so it fires here, once per physical circle entry. The cone tracker may select a
  // completed leg again (notably at the final waypoint), so gpsAlertLegIndex is not enough
  // to suppress repeats; _gpsTopCapturePoint remains latched until the aircraft exits.
  if (dist < _gpsAlertMinDistNm) _gpsAlertMinDistNm = dist;
  const captured = dist <= gpsLegCaptureNm();
  if (captured || dist > _gpsAlertMinDistNm + gpsLegCaptureNm()) {
    // A genuine capture -- a fix actually landed within radius of a real waypoint --
    // is what confirms gpsAlertLegIndex is right, not just an inferred snap. The
    // "passed abeam without ever getting close" branch still advances the pointer
    // (needed to keep tracking a route flown well off one waypoint), but does not
    // confirm it -- if this is the FIRST advance since a snap, its own TOP alert
    // (and every other alert type, gated above) stays silent too.
    if (captured) _gpsAlertConfirmed = true;
    const sameCapture = captured && sameTopCapture;
    if (_gpsAlertConfirmed && !sameCapture) {
      if (captured) _gpsTopCapturePoint = { lat: next.lat, lng: next.lng };
      // Just "TOP" -- no waypoint name. The leg-approach alert already named it
      // seconds earlier; repeating it here only added characters to a small watch screen.
      // Passing a waypoint is also the moment the drift check must go quiet for a while:
      // see _gpsLastTopAt in gpsCheckDrift.
      _gpsLastTopAt = Date.now();
      // Then the essential checks for the new leg (asked; Hebrew בד"ח צא כיוון -- כז״גמ״ד):
      // heading, time, altitude, instruments, report (English: FREDA) -- with the new leg's figures, the same ones the two-minute call gave as prep.
      // Not at the last waypoint: there is no leg to set up, so it stays a plain TOP.
      const checklist = (typeof tune !== 'function' || tune('topChecklist') !== false) &&
        !!wps[gpsAlertLegIndex + 2] && S && S.watchAlertTopChecklistBody;
      if (checklist) {
        const fig = gpsLegFigures(legs, wps, gpsAlertLegIndex + 1);
        const lang = (typeof window !== 'undefined' && window.__navLang) || 'en';
        // A frequency change happens at this waypoint: the radio/report item names it.
        const cc = gpsCommChangeAt(next);
        const freq = cc ? cc.freq : '';
        gpsSendWatchAlert(S.watchAlertTopTitle || 'TOP',
          S.watchAlertTopChecklistBody(fig.hdg, fig.time, fig.alt, freq),
          S.speakAlertTopChecklist
            ? S.speakAlertTopChecklist(fig.hdg == null ? null : gpsSpokenDigits(fig.hdg, lang), fig.hms, fig.alt,
                freq ? gpsSpokenFreq(freq, lang) : null)
            : null);
      } else {
        gpsSendWatchAlert((S && S.watchAlertTopTitle) || 'TOP',
          (S && S.watchAlertTopBody) || 'TOP',
          (S && S.speakAlertTop) ? S.speakAlertTop() : null);
      }
    }
    gpsAlertLegIndex++;
    _gpsAlertMinDistNm = Infinity;
    _gpsAlertLegFired = false;
    _gpsAlertAltDeviated = false;
    _gpsAlertAltCount = 0;
  }
}

// --- spoken alerts (APK) -------------------------------------------------
// A heading is read digit by digit -- "zero zero four", never "four". Every heading this
// app displays is already three-digit padded (pad3), and a TTS engine handed "004" says
// "four", which is a different heading to anyone listening.
var _GPS_DIGIT_WORDS = {
  en: ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'],
  he: ['אפס', 'אחת', 'שתיים', 'שלוש', 'ארבע', 'חמש', 'שש', 'שבע', 'שמונה', 'תשע'],
};
function gpsSpokenDigits(value, lang) {
  if (value == null) return '';
  const words = _GPS_DIGIT_WORDS[lang] || _GPS_DIGIT_WORDS.en;
  const out = [];
  const s = String(value);
  for (let i = 0; i < s.length; i++) {
    const d = s.charCodeAt(i) - 48;
    if (d >= 0 && d <= 9) out.push(words[d]);
  }
  return out.join(' ');
}
window.gpsSpokenDigits = gpsSpokenDigits;

// An ICAO code is letters, not a word: "LLHA" read as one runs together into something a
// pilot has to decode, and the whole point of speaking an alert is that it lands without
// being decoded. Spelled out, with digits read individually the way frequencies already are,
// so "LLHA" becomes "L L H A" and "4X-ABC" becomes "4 X A B C".
function gpsSpokenCode(value, lang) {
  if (value == null) return '';
  const digits = _GPS_DIGIT_WORDS[lang] || _GPS_DIGIT_WORDS.en;
  const out = [];
  const s = String(value).toUpperCase();
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    const d = ch.charCodeAt(0) - 48;
    if (d >= 0 && d <= 9) out.push(digits[d]);
    else if (/[A-Z]/.test(ch)) out.push(ch);
    // punctuation and spaces are dropped: a hyphen is not something to say
  }
  // Commas, not spaces. Space-separated letters are run back together by every engine tried --
  // "L L I B" comes out as "lib" -- and a comma is the one separator that reliably makes a
  // speech engine pause between them.
  return out.join(', ');
}
window.gpsSpokenCode = gpsSpokenCode;

// A place name for speech. An ICAO code or a reporting-point code is spelled (LLIB -> "L, L,
// I, B", which is what a controller says and what a pilot hears); a real name is left alone,
// because "Herzliya" spelled out would be worse than useless. The test is the shape of the
// word: all-caps letters and digits with no lower case is a code, anything else is a name.
function gpsSpokenPlace(text, lang) {
  const t = String(text == null ? '' : text).trim();
  if (!t) return '';
  return /^[A-Z0-9][A-Z0-9\- ]*$/.test(t) && /[A-Z]/.test(t)
    ? gpsSpokenCode(t, lang) : t;
}
window.gpsSpokenPlace = gpsSpokenPlace;

// What to CALL a waypoint in an alert. The map draws an airfield by its ICAO code, because
// that is what the chart prints -- but an alert is a sentence, and "מתקרב אל LLIB" is a
// Hebrew sentence with an English word in it. Alerts therefore use the dataset's name for the
// field in the interface language, exactly as the ATIS reminder does, and fall back to the
// code only when the dataset has no name at all. Nav waypoints need none of this: navName()
// already returned them in the right language, and a reporting point genuinely IS its code.
//
// This is the WRITTEN form, shared by every alert that names a place; gpsSpokenWaypoint()
// below is its spoken counterpart.
function gpsAirfieldName(wp, lang) {
  const af = (wp && typeof airfieldAtWaypoint === 'function') ? airfieldAtWaypoint(wp) : null;
  if (!af) return '';
  const he = String(lang || '').toLowerCase().slice(0, 2) === 'he';
  return (he ? (af.he || af.en) : (af.en || af.he)) || '';
}
function gpsPlaceLabel(wp, idx) {
  const lang = (typeof window !== 'undefined' && window.__navLang) || 'en';
  return gpsAirfieldName(wp, lang) ||
    ((typeof waypointDisplayLabel === 'function') ? waypointDisplayLabel(wp, idx)
      : ((wp && wp.name) || ''));
}
window.gpsPlaceLabel = gpsPlaceLabel;

// The spoken form of the same place: a name is said as a name, a bare code is spelled
// ("L, L, I, B", which is what a controller says and what a pilot hears).
function gpsSpokenWaypoint(wp, label, lang) {
  return gpsAirfieldName(wp, lang) || gpsSpokenPlace(label, lang);
}
window.gpsSpokenWaypoint = gpsSpokenWaypoint;

// Native TTS, same access pattern as _nativeNotify()/_bgGeo(): the injected Capacitor
// bridge exposes any synced plugin at window.Capacitor.Plugins.*. On the website (no
// native plugin) gpsSpeak() falls back to window.speechSynthesis below -- but that
// fallback is a TESTING aid only, never the in-flight path: browsers suspend
// speechSynthesis when the page is backgrounded, which is exactly the cockpit case
// (phone locked, background geolocation still feeding fixes). A voice that goes quiet
// precisely when it is needed is worse than none, because it is trusted. The APK's
// native plugin does not have that failure mode and stays the reliable path in flight.
function _nativeTts() {
  const C = typeof window !== 'undefined' && window.Capacitor;
  return (C && typeof C.isNativePlatform === 'function' && C.isNativePlatform() &&
          C.Plugins && C.Plugins.TextToSpeech) || null;
}
function gpsVoiceAlertsOn() {
  return typeof window !== 'undefined' && window.voiceAlerts === true;
}
// Resolved once per session: asking the engine on every alert would put a round trip in
// front of speech that is already late by the time it matters.
var _gpsVoiceLang = null;
function _gpsResolveVoiceLang(tts) {
  if (_gpsVoiceLang) return Promise.resolve(_gpsVoiceLang);
  const want = (typeof window !== 'undefined' && window.__navLang === 'he') ? 'he-IL' : 'en-US';
  if (want === 'en-US') { _gpsVoiceLang = want; return Promise.resolve(want); }
  if (typeof tts.getSupportedLanguages !== 'function') {
    _gpsVoiceLang = want;
    return Promise.resolve(want);
  }
  return tts.getSupportedLanguages().then(function (res) {
    const list = (res && res.languages) || [];
    // A device with no Hebrew voice speaks the English phrasing rather than nothing: a
    // missing voice must never mean a missed alert.
    _gpsVoiceLang = list.some(function (l) { return String(l).toLowerCase().indexOf('he') === 0; })
      ? want : 'en-US';
    return _gpsVoiceLang;
  }).catch(function () { _gpsVoiceLang = 'en-US'; return _gpsVoiceLang; });
}
// Web speechSynthesis fallback, used only when there is no native plugin (see the
// comment above _nativeTts). Resolves the returned promise on 'end' so the speak chain
// still queues correctly, and also resolves on 'error' -- an engine that never calls
// back must not hang the chain forever. Absence of either global is a silent no-op, same
// as the rest of gpsSpeak.
function _webSpeak(text, lang) {
  if (typeof window === 'undefined' || !window.speechSynthesis ||
      typeof window.SpeechSynthesisUtterance !== 'function') {
    return Promise.resolve();
  }
  return new Promise(function (resolve) {
    const u = new window.SpeechSynthesisUtterance(text);
    u.lang = lang;
    u.onend = function () { resolve(); };
    u.onerror = function () { resolve(); };
    window.speechSynthesis.speak(u);
  });
}
// Chained, never interrupted: a TOP firing seconds after a leg-approach alert waits its
// turn rather than cutting it off mid-word.
window.__gpsSpeakChain = Promise.resolve();
// Bumped whenever speech is switched off or every source stops. A queued alert carries the
// epoch it was queued in and stays silent if it no longer matches -- the pilot who just
// turned the voice off means this alert too, not merely the next one.
window.__gpsSpeakEpoch = 0;
function gpsStopSpeaking() {
  window.__gpsSpeakEpoch = (window.__gpsSpeakEpoch || 0) + 1;
  const tts = _nativeTts();
  if (tts && typeof tts.stop === 'function') { try { tts.stop(); } catch (e) { /* */ } }
  try {
    if (typeof speechSynthesis !== 'undefined' && speechSynthesis.cancel) speechSynthesis.cancel();
  } catch (e) { /* */ }
}
window.gpsStopSpeaking = gpsStopSpeaking;
function gpsSpeak(text) {
  if (!text || !gpsVoiceAlertsOn()) return;
  const epoch = window.__gpsSpeakEpoch;
  // Checked again at the moment of speaking, not only when queued: alerts are chained, so
  // one that waited its turn could otherwise still be talking after the voice was switched
  // off, or after the flight it belonged to had stopped.
  const stillWanted = () => epoch === window.__gpsSpeakEpoch && gpsVoiceAlertsOn();
  const tts = _nativeTts();
  const lang = (typeof window !== 'undefined' && window.__navLang === 'he') ? 'he-IL' : 'en-US';
  if (tts && typeof tts.speak === 'function') {
    window.__gpsSpeakChain = window.__gpsSpeakChain.then(function () {
      if (!stillWanted()) return null;
      return _gpsResolveVoiceLang(tts).then(function (voiceLang) {
        if (!stillWanted()) return null;
        return tts.speak({
          text: text,
          lang: voiceLang,
          // iOS audio-session category; ignored on Android. 'playback', NOT the plugin's
          // 'ambient' default: the plugin's own docs say 'playback' is what plays audio
          // "even when the app is in the background", and backgrounded is precisely when
          // these alerts matter -- phone locked in a cockpit, background geolocation still
          // feeding fixes. An 'ambient' session would go silent exactly then, which is the
          // failure mode this whole feature exists to avoid.
          category: 'playback',
        });
      });
    }).catch(function () { /* best-effort: never let a TTS failure break the chain */ });
    return;
  }
  // No native plugin -- website testing path.
  window.__gpsSpeakChain = window.__gpsSpeakChain.then(function () {
    if (!stillWanted()) return null;
    return _webSpeak(text, lang);
  }).catch(function () { /* best-effort: never let a TTS failure break the chain */ });
}
window.gpsSpeak = gpsSpeak;

// Stop whatever the engine is saying, without touching the in-flight alert epoch (unlike
// gpsStopSpeaking, which also silences queued alerts). Shared by the on-demand reader below.
function _ttsStopEngine() {
  const tts = _nativeTts();
  if (tts && typeof tts.stop === 'function') { try { tts.stop(); } catch (e) { /* */ } }
  try {
    if (typeof speechSynthesis !== 'undefined' && speechSynthesis.cancel) speechSynthesis.cancel();
  } catch (e) { /* */ }
}
// Is any speech engine available at all? Native plugin in the APK, or the browser's
// speechSynthesis on the web. Lets a UI dim its speak button when neither exists.
function ttsAvailable() {
  if (_nativeTts()) return true;
  return typeof window !== 'undefined' && !!window.speechSynthesis &&
    typeof window.SpeechSynthesisUtterance === 'function';
}
window.ttsAvailable = ttsAvailable;
// On-demand speech for a UI button (reading a METAR/TAF aloud), independent of the in-flight
// voice-alerts setting: pressing the button IS the intent, so it speaks whether or not the
// automatic cockpit alerts are enabled. Interrupts anything already speaking (a second press,
// or a fresh read, stops the previous one). Same native-first, web-fallback path and language
// resolution as gpsSpeak. Returns a promise that resolves when the utterance finishes, so the
// caller can flip its button back from "stop" to "speak".
// Stop only a read this module started. Tracked so a stop cannot silence a cockpit alert.
var _onDemandActive = false;
function speakOnDemand(text, lang) {
  // Queue behind an in-flight COCKPIT ALERT rather than cancelling it. Both share one engine,
  // so the old unconditional stop truncated a leg-approach/altitude/TOP alert mid-sentence
  // whenever the pilot tapped a chart's read-aloud -- and the alert's chain then moved on as
  // if it had been spoken. Interrupting another on-demand READ is still wanted, so only that
  // is stopped here; the alert chain is awaited instead.
  _onDemandStop();
  if (!text) return Promise.resolve();
  const chain = (typeof window !== 'undefined' && window.__gpsSpeakChain) || Promise.resolve();
  return chain.catch(function () { /* a failed alert must not block a read */ })
    .then(function () { return _speakOnDemandNow(text, lang); });
}
// The actual utterance, once nothing else is talking.
function _speakOnDemandNow(text, lang) {
  _onDemandActive = true;                  // a stop from here on is ours to honour
  const done = function (v) { _onDemandActive = false; return v; };
  const tts = _nativeTts();
  // A caller can force the voice language (the METAR/TAF reader passes 'en-US': the decoded
  // text is always English, so a Hebrew-session voice would only mispronounce it). Otherwise
  // follow the interface language, as the in-flight alerts do.
  const fallback = (typeof window !== 'undefined' && window.__navLang === 'he') ? 'he-IL' : 'en-US';
  const useLang = lang || fallback;
  if (tts && typeof tts.speak === 'function') {
    // With a forced language, use it directly; otherwise resolve against the device's voices.
    const resolveLang = lang ? Promise.resolve(useLang) : _gpsResolveVoiceLang(tts);
    return resolveLang
      .then(function (voiceLang) { return tts.speak({ text: text, lang: voiceLang, category: 'playback' }); })
      .then(done, done);   // clear the flag whether it spoke or failed
  }
  return _webSpeak(text, useLang).then(done, done);
}
window.speakOnDemand = speakOnDemand;
function _onDemandStop() { if (_onDemandActive) { _onDemandActive = false; _ttsStopEngine(); } }
function speakOnDemandStop() { _onDemandStop(); }
window.speakOnDemandStop = speakOnDemandStop;
window.gpsVoiceAlertsOn = gpsVoiceAlertsOn;

// Native (APK) local-notifications plugin, mirroring _bgGeo()'s access pattern -- the
// injected Capacitor bridge exposes any synced plugin at window.Capacitor.Plugins.*.
function _nativeNotify() {
  const C = typeof window !== 'undefined' && window.Capacitor;
  return (C && typeof C.isNativePlatform === 'function' && C.isNativePlatform() &&
          C.Plugins && C.Plugins.LocalNotifications) || null;
}
// No point prompting for, or sending, a WEB notification on a desktop browser during a
// REAL flight -- nothing is going to mirror it to a watch, and there's no phone to show it
// on either. The APK path (_nativeNotify above) is unaffected: it's definitionally a phone
// already. Prefers the modern, non-sniffing signal (userAgentData.mobile) where Chromium
// exposes it; the UA string is a fallback for engines that don't (Firefox, Safari).
//
// Exempt while connected to a flight simulator (simOn, io.js): that's either dev/testing
// (the whole point is seeing the alert on the machine you're testing from, however it's
// wired up) or a real home-sim setup where the desktop IS where a pilot would watch for
// it -- neither belongs behind a "you're not on a phone" gate meant for an actual flight.
function _gpsIsMobileDevice() {
  if (typeof simOn !== 'undefined' && simOn) return true;
  if (typeof navigator === 'undefined') return false;
  if (navigator.userAgentData && typeof navigator.userAgentData.mobile === 'boolean') {
    return navigator.userAgentData.mobile;
  }
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
}
var _watchNotifyPermAsked = false;
// The native notification permission dialog, while it is up (null otherwise): gpsStartWatch
// waits for it before asking for location -- see there.
var _gpsNotifyAsking = null;
// Ask once per tracking session, not once per alert -- a denial should not re-prompt on
// every fix. Best-effort: a silent no-op on an unsupported/denied context is the correct
// behaviour here, not an error the pilot needs to see.
// Returns a promise so a caller that wants to send an alert RIGHT AFTER asking (the
// no-route test nudge below) can wait for the answer -- the browser/native permission
// prompt is async and waits on the user, so a synchronous gpsSendWatchAlert() call right
// after this one used to read the still-'default' permission and silently drop the very
// first alert of a session, exactly when a pilot had just clicked Allow.
function gpsRequestNotifyPermission() {
  if (_watchNotifyPermAsked) return Promise.resolve();
  _watchNotifyPermAsked = true;
  const nn = _nativeNotify();
  if (nn) {
    let req;
    try { req = Promise.resolve(nn.requestPermissions()); } catch (e) { req = Promise.resolve(); }
    const asking = req.catch(function () {})
      .then(function () { if (_gpsNotifyAsking === asking) _gpsNotifyAsking = null; });
    _gpsNotifyAsking = asking;
    return asking;
  }
  if (!_gpsIsMobileDevice()) return Promise.resolve();
  if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
    return Notification.requestPermission().catch(function () {});
  }
  return Promise.resolve();
}
var _watchAlertId = 1;
// The alerts' own Android channel, "Flight alerts", at high importance: it pops up on the
// phone and buzzes a paired watch, and the pilot can tune or silence it apart from anything
// else NavAid ever posts (it shared the plugin's anonymous "Default" channel). Created once;
// resolves to its id, or to null when the platform has no channels (iOS) or creating it
// failed -- a notification naming a channel that does not exist is dropped by Android, so
// then it goes out without one, on the default channel, as before.
var _alertChannel = null;
function gpsAlertChannel(nn) {
  if (_alertChannel) return _alertChannel;
  const id = 'flight-alerts';
  _alertChannel = (nn && typeof nn.createChannel === 'function')
    ? Promise.resolve(nn.createChannel({
        id: id,
        name: (window.S && S.alertChannelName) || 'Flight alerts',
        description: (window.S && S.alertChannelDescription) || 'In-flight alerts: next leg, altitude, TOP, off route',
        importance: 4,                    // high: heads-up on the phone, a buzz on the watch
        visibility: 1,                    // public: readable on the lock screen
        vibration: true,
      })).then(function () { return id; }, function () { return null; })
    : Promise.resolve(null);
  return _alertChannel;
}
// An in-flight alert is about NOW: approaching a waypoint, overhead it, off plan. Ten
// minutes later it is history, but Android keeps a notification in the shade until someone
// swipes it -- so a two-hour sortie lands with a stack of stale calls to clear, and the one
// that matters is buried among them. Each is therefore withdrawn after alertNotifyTtlSec.
//
// There is no "expire" field to set: Android's own timeoutAfter is not exposed by the
// plugin, and the web Notification API has nothing at all. So each path withdraws what it
// posted -- cancel by id (native), close the notification object (web) -- which also means
// a notification already dismissed by the pilot costs nothing.
function gpsNotifyTtlMs() {
  const sec = (typeof tune === 'function') ? tune('alertNotifyTtlSec') : 15;
  return Math.max(0, sec) * 1000;
}
function gpsExpireNative(nn, id) {
  const ms = gpsNotifyTtlMs();
  if (!ms || !nn || typeof nn.cancel !== 'function') return;
  setTimeout(function () {
    try { nn.cancel({ notifications: [{ id: id }] }); } catch (e) { /* already gone */ }
  }, ms);
}
function gpsExpireWeb(n) {
  const ms = gpsNotifyTtlMs();
  if (!ms || !n || typeof n.close !== 'function') return;
  setTimeout(function () { try { n.close(); } catch (e) { /* already gone */ } }, ms);
}
// The service-worker path posts through the registration, so the handle comes back from
// getNotifications() rather than from showNotification() itself.
function gpsExpireSwTag(reg, tag) {
  const ms = gpsNotifyTtlMs();
  if (!ms || !reg || typeof reg.getNotifications !== 'function') return;
  setTimeout(function () {
    Promise.resolve(reg.getNotifications({ tag: tag })).then(function (list) {
      (list || []).forEach(function (n) { try { n.close(); } catch (e) { /* */ } });
    }).catch(function () { /* nothing to withdraw */ });
  }, ms);
}

function gpsSendWatchAlert(title, body, speech) {
  // Speech first, and independent: it is fire-and-forget, and the notification below has
  // its own return paths (native plugin, service worker, plain constructor) that must not
  // decide whether the pilot hears the alert.
  gpsSpeak(speech);
  // ...and felt: a vibration reaches a pilot whose phone is on the kneeboard under a headset.
  if (window.NavAid && NavAid.device) NavAid.device.haptic('alert');
  // ...and read, in the app: a bubble at the bottom with the same words, so an alert spoken over
  // engine noise (or with the voice off) is on screen while the app is. The notification below
  // still goes out -- it is what the lock screen and a paired watch show.
  if (typeof showToast === 'function' && !(typeof document !== 'undefined' && document.hidden)) {
    showToast(body ? title + ': ' + body : title, { warn: true });
  }
  const nn = _nativeNotify();
  if (nn) {
    const id = _watchAlertId++;
    gpsAlertChannel(nn).then(function (channelId) {
      const n = { id: id, title: title, body: body,
        autoCancel: true,                 // tapping it clears it, rather than leaving it up
        // What a paired watch shows beside the words: NavAid's own mark, not Android's grey
        // "i" (the plugin's fallback when no icon is named). An APK built before the drawable
        // existed finds no such resource and falls back to that "i" as before.
        smallIcon: 'ic_stat_navaid', iconColor: tune('alertIconColor'),
        // One stack on the phone and the watch, not a column of separate cards.
        group: 'navaid-flight-alerts',
        schedule: { at: new Date(Date.now() + 100) } };
      if (channelId) n.channelId = channelId;
      return nn.schedule({ notifications: [n] });
    }).catch(function () {});
    gpsExpireNative(nn, id);
    return;
  }
  if (!_gpsIsMobileDevice()) return;
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  const tag = 'navaid-alert-' + (_watchAlertId++);
  const plain = function () {
    try { gpsExpireWeb(new Notification(title, { body: body, tag: tag })); }
    catch (e) { /* unsupported context */ }
  };
  const sw = (typeof navigator !== 'undefined') ? navigator.serviceWorker : null;
  if (!sw || typeof sw.ready === 'undefined') { plain(); return; }
  // Android Chrome refuses the bare `new Notification()` constructor once a service worker
  // is registered for the page -- throws "Illegal constructor", silently swallowed by
  // plain()'s catch, which is exactly why this app's alerts worked on a desktop browser but
  // never appeared on an Android one. Route through the service worker's showNotification()
  // instead, which works everywhere. Raced against a short timeout so an environment with no
  // ACTIVE worker (a test harness; a page that never got past `?nogist`-style early boot)
  // still falls back promptly instead of hanging on a `.ready` that never resolves.
  let settled = false;
  const timeout = setTimeout(function () { if (!settled) { settled = true; plain(); } }, 800);
  sw.ready.then(function (reg) {
    if (settled) return;
    settled = true;
    clearTimeout(timeout);
    if (reg && typeof reg.showNotification === 'function') {
      reg.showNotification(title, { body: body, tag: tag })
        .then(function () { gpsExpireSwTag(reg, tag); })
        .catch(plain);
    } else plain();
  }).catch(function () {
    if (settled) return;
    settled = true;
    clearTimeout(timeout);
    plain();
  });
}

// --- watch alert: drifted off the leg's course line -----------------------
// Checked on its own 2-minute timer, not per-fix like the leg/altitude alerts above --
// this is a "how are we doing" periodic check, not a one-shot event, and re-fires every
// interval as long as the drift persists (no one-shot suppression here; 2 minutes is
// already the pacing).
var GPS_DRIFT_CHECK_MS = 120000;
var GPS_DRIFT_TRACK_ERROR_DEG = 10;   // fire once track-angle error reaches this
// Overhead a waypoint the aircraft is turning onto the next leg, so its track is honestly
// nothing like that leg's course -- track-angle error is huge and shrinking, and calling
// that "off course" is crying wolf at the one moment the pilot is busiest and least wrong.
// Reported live: the drift alert "shoots too early" after TOP. Stay quiet until the turn
// has had time to settle.
var GPS_DRIFT_AFTER_TOP_MS = 30000;
var _gpsLastTopAt = 0;
var _gpsDriftTimer = null;

// A connected simulator's own clock can run faster than real time (navaid-sim-bridge's
// speed_factor field, captured onto window.simSpeedFactor in io.js's _simFetch) -- a fixed
// REAL-TIME interval has no idea, and a 2-real-minute wait against a 10x-fast aircraft
// checks 10x too rarely relative to how quickly it's actually covering ground. Real GPS
// (simOn false) always uses the standard cadence -- there is no "sped up" real flight.
function _gpsDriftIntervalMs() {
  const sf = (typeof simOn !== 'undefined' && simOn && typeof window !== 'undefined' &&
    Number.isFinite(window.simSpeedFactor) && window.simSpeedFactor > 0)
    ? window.simSpeedFactor : 1;
  return gpsDriftCheckMs() / sf;
}
// setTimeout, not setInterval: re-reads the (possibly just-changed) speed factor on every
// reschedule, so a factor that changes mid-session -- reconnecting to a differently-tuned
// bridge, or simply disconnecting the simulator and falling back to real GPS -- takes
// effect on the very next check instead of only once the OLD interval is torn down and
// restarted.
function _gpsDriftTick() {
  gpsCheckDrift();
  if (_gpsDriftTimer !== null) _gpsDriftTimer = setTimeout(_gpsDriftTick, _gpsDriftIntervalMs());
}
function gpsMaybeStartDriftTimer() {
  if (_gpsDriftTimer !== null) return;
  _gpsDriftTimer = setTimeout(_gpsDriftTick, _gpsDriftIntervalMs());
}
// Only actually stops once NONE of the three position sources (recording, live-only,
// connected simulator) are still running -- called from all three teardown paths, each of
// which may fire while another is still active (e.g. stopping a recording with live
// location still on).
function gpsMaybeStopDriftTimer() {
  if (gpsRecording || gpsLiveOn || (typeof simOn !== 'undefined' && simOn)) return;
  if (_gpsDriftTimer !== null) { clearTimeout(_gpsDriftTimer); _gpsDriftTimer = null; }
}

// Signed angular difference a-b, wrapped to (-180, 180].
function _gpsAngleDiff(a, b) {
  return ((a - b + 540) % 360) - 180;
}

function _gpsMagHeadingDigits(trueDeg) {
  const mag = (typeof toMagnetic === 'function') ? toMagnetic(trueDeg) : trueDeg;
  const normalized = ((Math.round(mag) % 360) + 360) % 360;
  return (typeof pad3 === 'function') ? pad3(normalized) : String(normalized);
}

function gpsCheckDrift() {
  if (!gpsOwn || typeof state === 'undefined' || typeof geo !== 'function') return;
  // Reads gpsAlertLegIndex as the reference leg to measure track error against --
  // meaningless (or actively wrong) before a real waypoint has confirmed it, same
  // "don't alert on a guess" rule gpsCheckLegAlerts' own three alert types follow.
  if (!_gpsAlertConfirmed) return;
  // Outside every leg's cone the off-route alert has the floor, and the leg pointer is not
  // a leg the aircraft is flying: an "off course, heading X to intercept" on top of it is a
  // second, conflicting instruction. gpsCheckLegAlerts stands down the same way.
  if (gpsRouteUnknown) return;
  // Just passed a waypoint: the turn onto the new leg has not settled yet (see
  // GPS_DRIFT_AFTER_TOP_MS).
  if (_gpsLastTopAt && Date.now() - _gpsLastTopAt < GPS_DRIFT_AFTER_TOP_MS) return;
  const wps = state.waypoints || [];
  if (gpsAlertLegIndex + 1 >= wps.length) return;
  const start = wps[gpsAlertLegIndex], end = wps[gpsAlertLegIndex + 1];
  if (!start || !end) return;
  const leg = geo(start, end);
  if (!Number.isFinite(leg.dist) || leg.dist <= 0) return;
  const flown = geo(start, gpsOwn);
  if (!Number.isFinite(flown.dist)) return;
  // Track-angle error: how far the bearing FROM the leg's start TO here has diverged from
  // the planned course -- not a full cross-track projection, just the angle a pilot would
  // read off a compass/HSI against the planned course.
  const trackErrorDeg = _gpsAngleDiff(flown.brg, leg.brg);
  if (Math.abs(trackErrorDeg) < gpsDriftErrorDeg()) return;
  const label = gpsPlaceLabel(end, gpsAlertLegIndex + 1);
  // Written and spoken forms of the same place: the notification shows the label, speech
  // spells a bare code rather than reading it as a word (see gpsSpokenWaypoint).
  const spokenLabel = gpsSpokenWaypoint(end, label,
    (typeof window !== 'undefined' && window.__navLang) || 'en');
  if (flown.dist < leg.dist / 2) {
    // Before the leg's midpoint: worth rejoining the original line. Classic "double the
    // error" intercept. Give the pilot the resulting magnetic heading to fly, not the
    // relative correction they would otherwise have to apply mentally to the course.
    const driftOut = Math.round(Math.abs(trackErrorDeg));
    const interceptHdg = _gpsMagHeadingDigits(leg.brg - trackErrorDeg);
    const spokenHdg = (typeof gpsSpokenDigits === 'function')
      ? gpsSpokenDigits(interceptHdg, (typeof window !== 'undefined' && window.__navLang) || 'en')
      : interceptHdg;
    gpsSendWatchAlert((S && S.watchAlertDriftTitle) || 'Off course',
      (S && S.watchAlertDriftBody) ? S.watchAlertDriftBody(driftOut, interceptHdg, label)
        : (driftOut + '° off course, heading ' + interceptHdg + '° to intercept toward ' + label),
      (S && S.speakAlertDrift) ? S.speakAlertDrift(driftOut, spokenHdg, spokenLabel) : null);
  } else {
    // Past the midpoint: rejoining the original line buys nothing this close to the
    // waypoint -- report the magnetic heading direct to it instead of a relative angle.
    const direct = geo(gpsOwn, end);
    const directHdg = _gpsMagHeadingDigits(direct.brg);
    const spokenHdg = (typeof gpsSpokenDigits === 'function')
      ? gpsSpokenDigits(directHdg, (typeof window !== 'undefined' && window.__navLang) || 'en')
      : directHdg;
    gpsSendWatchAlert((S && S.watchAlertDriftTitle) || 'Off course',
      (S && S.watchAlertDriftDirectBody) ? S.watchAlertDriftDirectBody(directHdg, label)
        : ('Heading ' + directHdg + '° direct ' + label),
      (S && S.speakAlertDriftDirect) ? S.speakAlertDriftDirect(spokenHdg, spokenLabel) : null);
  }
}
