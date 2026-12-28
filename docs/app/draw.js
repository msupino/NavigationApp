'use strict';
/* NavAid — drawing: route, nav-waypoints, notes, page frame.
   Shares globals with core.js; loaded after it. */

// Default-kite offset helpers, shared by `drawLegs` (rendering),
// `legLabelCenter` / `cumLabelCenter` (interact.js hit-testing) and the
// drag-start materialisers. Offsets are CONSTANT (independent of leg length):
// each kite sits the same distance from its leg / waypoint — nav kite by its
// drawn half-height + margin, cum kite by the waypoint disc + its own
// half-height + margin. (Earlier the nav offset added a `(legLen/2)*tan(drift)`
// drift-cone term, which made the distance grow with leg length.)
function driftAngleRad() {
  return tune('driftAngleDeg') * Math.PI / 180;
}
// Draw scale for the leg kite: a fixed GROUND size (kitePrintHeightMm at
// 1:250,000, × the legArrowSize selector) so it matches its print size and
// scales with the map. Falls back to the plain zoom scale before the map is
// ready. Shared by drawLegArrow (drawing) and legDefaultLabelPerp (clearance)
// so the default offset always clears the actual drawn kite.
function kiteDrawScale() {
  const ppm = (typeof printPxPerMm === 'function') ? printPxPerMm() : 0;
  const sel = (typeof legArrowSize === 'number' && legArrowSize > 0) ? legArrowSize : 1;
  return ppm
    ? (tune('kitePrintHeightMm') * ppm / tune('legKiteHeightPx')) * sel
    : ((typeof legZoomScale === 'function') ? legZoomScale() : 1);
}
// The marks beside the kites (radial/DME arrows, frequency callouts, minute marks): their full size
// where a kite has it, and from there out they shrink with the ground as the kites do (reported: "it
// scales too much": one size on the screen, zoomed out they piled up over the route). Without the
// "Leg arrow size" slider; a print is the screen's copy.
function routeMarkScale() {
  const sel = (typeof legArrowSize === 'number' && legArrowSize > 0) ? legArrowSize : 1;
  return symbolZoomScale() * Math.min(1, kiteDrawScale() / sel);
}
window.routeMarkScale = routeMarkScale;
function legDefaultLabelPerp(legLenPx) {
  // Nav (direction) kite sits just OUTSIDE the drift lines so it never hides
  // them. The drift line reaches `legLen * driftLengthFactor` at the drift
  // angle, i.e. its perpendicular extent is that × sin(angle) — grows with leg
  // length. Add the kite's drawn half-height + a margin (both geographic, so
  // they scale with the kite). legLen defaults to 0 (fallback for hit-tests
  // that don't pass it → just the kite-half + margin clearance).
  const driftPerp = Math.max(0, legLenPx || 0) * tune('driftLengthFactor') * Math.sin(driftAngleRad());
  return driftPerp +
         (tune('legKiteHeightPx') * kiteDrawScale()) / 2 +
         tune('defaultLabelMarginPx') * kiteDrawScale();
}
// Cumulative-time kite draw scale (fixed ground size, its own print height).
function cumKiteDrawScale() {
  const ppm = (typeof printPxPerMm === 'function') ? printPxPerMm() : 0;
  const sel = (typeof legArrowSize === 'number' && legArrowSize > 0) ? legArrowSize : 1;
  return ppm
    ? (tune('cumKitePrintHeightMm') * ppm / tune('cumKiteHeightPx')) * sel
    : ((typeof legZoomScale === 'function') ? legZoomScale() : 1);
}
// Waypoint disc radius in screen px (ground-sized). `sizeSel` defaults to the live
// wpSize selector; pass 1 for the shipped size (see cumDefaultLabelPerp).
function waypointDiscRadiusPx(sizeSel) {
  const ppm = (typeof printPxPerMm === 'function') ? printPxPerMm() : 0;
  const wpSz = Number.isFinite(sizeSel) ? sizeSel
    : ((typeof wpSize === 'number') ? wpSize : 1);
  return ppm
    ? (tune('waypointPrintDiaMm') / 2) * ppm * wpSz
    : tune('waypointBaseRadiusPx') * wpSz *
        Math.max(tune('waypointMinZoomScale'), Math.pow(2, map.getZoom() - 12));
}
// Constant offset of the cum-time kite from its waypoint anchor: clear the
// waypoint disc + the cum kite's own half-length + a margin. Not leg-length
// dependent, so the cum kite sits the same distance from every waypoint.
// Closest the cum kite's ANCHOR may sit to its waypoint: the waypoint's own drawn radius
// (which follows the size slider and the zoom) plus the kite's half-length, so its tip
// stops at the edge of the circle rather than inside it. Used by the default offset and to
// clamp a dragged one -- one number, so a dragged kite and a default one obey the same rule.
function cumKiteMinAnchorDistPx(wpIdx) {
  const sc = cumKiteDrawScale();
  const halfLen = (tune('cumKiteCellWidthPx') + tune('cumKiteTriangleLenPx')) * sc / 2;
  let discR = waypointDiscRadiusPx();
  if (Number.isInteger(wpIdx) && typeof waypointGeom === 'function' && state.waypoints[wpIdx]) {
    const g = waypointGeom(wpIdx);
    if (g && Number.isFinite(g.r)) discR = g.r;
  }
  return discR + halfLen;
}

// Where a cumulative kite sits when the pilot has not placed it: cumDefaultLabelPerp away
// from the waypoint, at cumKiteAngleDeg measured from the nav kite's side towards the
// direction of flight. Shared with interact.js on purpose -- the hit box uses it too, and
// when only the renderer knew the angle the kite painted in one place and could be grabbed
// in another.
function cumDefaultLabelOffset() {
  // With the return path shown each direction keeps all its marks on its own side, so the
  // box joins the nav kite (cumKiteAngleReturnDeg); one way, it stays clear of it.
  const deg = (typeof tune === 'function'
    ? tune(returnCommOn() ? 'cumKiteAngleReturnDeg' : 'cumKiteAngleDeg') : 180) || 0;
  const rad = deg * Math.PI / 180;
  const d = cumDefaultLabelPerp();
  return { perp: Math.cos(rad) * d, along: Math.sin(rad) * d };
}

function cumDefaultLabelPerp() {
  // drawCumTimeArrow rotates the pentagon so its TIP points at the waypoint (flightAng
  // is atan2'd straight toward it) -- the tip sits L/2 further than this anchor point,
  // where L is the kite's own LENGTH (triangle + cell), not its height. This offset is
  // purely perpendicular (along=0 by default), so the tip's distance to the waypoint is
  // exactly (this return value) - L/2: clearing the disc means budgeting for L/2 here,
  // not the height. Using height instead (the previous bug) left the tip poking into --
  // on some legs clean through -- the waypoint disc, since a kite is normally far wider
  // (cell + triangle) than it is tall.
  //
  // The disc term is taken at the SHIPPED waypoint size, not the live one: the
  // cumulative arrow belongs to the leg-arrow controls, and reading the live wpSize made
  // it slide outwards whenever waypoints were resized -- one slider moving another
  // slider's marker.
  const sc = cumKiteDrawScale();
  const halfLen = (tune('cumKiteCellWidthPx') + tune('cumKiteTriangleLenPx')) * sc / 2;
  return waypointDiscRadiusPx(1) + halfLen + tune('defaultLabelMarginPx') * sc;
}
function legKiteAlongHalfPx(sc) {
  sc = sc ?? ((typeof legZoomScale === 'function') ? legZoomScale() : 1);
  return (tune('legKiteCellWidthPx') * 2 + tune('legKiteTriangleLenPx')) * sc / 2;
}

// --- drawing ---------------------------------------------------------
// Draws the own-ship symbol at pos {lat,lng} with true heading `hdg` (used for
// both the simulator aircraft and the live GPS position). Top-down airplane
// silhouette: nose up in local frame, rotated to (heading − map bearing) so it
// tracks correctly on a rotated map.
const OWN_SHIP_PATH = typeof Path2D === 'function' ? new Path2D(
  'M0,-15 C2.2,-15 2.6,-12 2.6,-9 L2.6,-5.2 L15,-4.6 C16,-4.5 16,-1.6 15,-1.5 L2.6,-1 L2,7'
  + ' L6.8,8.2 C7.6,8.4 7.6,10.6 6.8,10.8 L1.4,11.4 L0,14 L-1.4,11.4 L-6.8,10.8'
  + ' C-7.6,10.6 -7.6,8.4 -6.8,8.2 L-2,7 L-2.6,-1 L-15,-1.5 C-16,-1.6 -16,-4.5 -15,-4.6'
  + ' L-2.6,-5.2 L-2.6,-9 C-2.6,-12 -2.2,-15 0,-15 Z') : null;
function drawOwnShip(pos, hdg, gsKt) {
  if (!pos) return;
  // A frozen fix is drawn faded, and without the heading predictor: extrapolating a track
  // from a position that stopped updating is the one thing a stale fix must not do.
  const stale = typeof gpsFixStale === 'function' && gpsFixStale();
  if (!stale) drawHeadingLine(pos, hdg, gsKt, {
    trackKey: 'own', sampleTime: pos.t, receivedAt: pos.t,
    // A phone compass says where the device points, not how the aircraft's ground track is
    // changing. It may orient the stationary symbol, but it must not manufacture a turn.
    disableTurn: pos.hdgCompass === true,
  });   // predictor under the aircraft symbol, freezes lastOwnHeadingDeg
  const s = proj(pos);
  // Screen angle from a projected geographic offset in the heading direction,
  // so it stays correct under map rotation (map.setBearing) — same approach as
  // the wind/kite arrows. (The manual `heading − mapBearing` was only right at
  // north-up.) The silhouette's nose is up (−y) in local frame, hence +90°.
  // Same frozen-last-heading fallback as the predictor line, not a bare `|| 0`:
  // a missing/NaN heading is not "confirmed heading 0 (north)", and locking the
  // icon onto true north whenever the device drops course reporting (routine
  // while stationary/taxiing) was the actual bug, not just the line beneath it.
  const h = Number.isFinite(hdg) ? hdg : (Number.isFinite(lastOwnHeadingDeg) ? lastOwnHeadingDeg : 0);
  const to = h * Math.PI / 180;
  const eps = 0.02;   // ~1.2 NM; used for direction only
  const p2 = proj({
    lat: pos.lat + Math.cos(to) * eps,
    lng: pos.lng + Math.sin(to) * eps / Math.cos(pos.lat * Math.PI / 180),
  });
  const screenAngle = Math.atan2(p2.y - s.y, p2.x - s.x) + Math.PI / 2;
  const r = tune('liveAircraftRadiusPx');
  octx.save();
  // Inside the existing save/restore, on the overlay canvas the symbol is actually drawn on.
  if (stale) octx.globalAlpha = tune('ownShipStaleAlpha');
  octx.translate(s.x, s.y);
  octx.rotate(screenAngle);

  // A smooth high-wing silhouette, nose up, drawn at 1 unit = r/13.5 px (span ~2.4r), in the
  // app's blue with a white halo and a soft shadow so it lifts off light and dark charts alike.
  // The same outline, in a 24-unit box, is the follow-me / public-pilot mark (followme.js).
  const k = r / 13.5;
  octx.scale(k, k);
  octx.lineJoin = 'round';
  octx.shadowColor = colorWithAlpha(tune('ownShipShadowColor'), tune('ownShipShadowAlpha'));
  octx.shadowBlur = tune('ownShipShadowBlurPx');
  octx.shadowOffsetY = tune('ownShipShadowOffsetPx');
  octx.lineWidth = tune('ownShipHaloWidthPx');
  octx.strokeStyle = tune('ownShipHaloColor');
  octx.stroke(OWN_SHIP_PATH);
  octx.shadowColor = 'transparent';
  octx.fillStyle = tune('ownShipColor');
  octx.fill(OWN_SHIP_PATH);
  octx.restore();
}

// Heading predictor for the own-ship (live GPS + simulator). Successive timed track fixes
// estimate turn rate; a valid turn bends the predicted path into a constant-rate arc, capped
// at 90° by default, then continues tangent so the longer distance marks remain useful. With
// one fix, low speed, stale data or an implausible rate it remains the original straight line.
// It carries TWO sets of cross-tick marks: fixed distance (2/5/10 NM, each
// labelled with its own time-to-reach) and fixed time (2/5 minutes ahead, each labelled
// with the distance it works out to at the current groundspeed) -- both, not either/or.
// The NM marks draw regardless of speed (their position never depended on it); the
// minute marks need a groundspeed to derive a distance from and are simply omitted
// without one, same "omit rather than guess" rule the rest of this feature follows.
// Uses the same NM→geo offset as notamCirclePoints and projects every point, so it
// stays correct under map rotation. GPS course goes null at zero groundspeed, so the
// last valid heading is remembered and reused (the line freezes rather than flicker).
const HEADING_LINE_MARKS_NM = [2, 5, 10];
const HEADING_LINE_MARKS_MIN = [2, 5];
let lastOwnHeadingDeg = null;
const headingTurnSamples = new Map();
// Clear the frozen predictor heading when the own-ship SOURCE changes (live GPS
// start, sim start). Without this, restarting live location while parked (GPS
// course goes null at zero groundspeed → falls back to the last heading) points
// confidently at a stale course, and switching sim↔live leaks one source's
// heading into the other.
function resetHeadingPredictor() {
  lastOwnHeadingDeg = null;
  headingTurnSamples.clear();
}

function headingDeltaDeg(from, to) {
  return ((to - from + 540) % 360) - 180;
}

function finiteTuneNumber(key, fallback) {
  const value = Number(tune(key));
  return Number.isFinite(value) ? value : fallback;
}

function measuredHeadingTurnRate(key, heading, sampleTime, receivedAt, disableTurn) {
  key = key || 'own';
  if (disableTurn || !Number.isFinite(heading) || !Number.isFinite(sampleTime)) {
    headingTurnSamples.delete(key);
    return null;
  }
  const holdSec = Math.max(1, finiteTuneNumber('livePredictorTurnHoldSec', 6));
  const seenAt = Number.isFinite(receivedAt) ? receivedAt : sampleTime;
  let st = headingTurnSamples.get(key);
  // Re-drawing the SAME fix (same map redraw, no new GPS sample) must not add a point or
  // recompute -- it would stack duplicate samples and drag the slope. Return what the last
  // real sample produced, subject to the same freshness gate.
  if (st && st.lastT === sampleTime) {
    return Date.now() - st.seenAt <= holdSec * 1000 ? withGyro(key, st, st.rate, st.rawSlope) : null;
  }
  if (!st) {
    st = { points: [], rate: null, prevHeading: null, unwrapped: 0, lastT: null, seenAt };
    headingTurnSamples.set(key, st);
  }
  // Unwrap the heading against the previous one so a turn through north is a continuous
  // ramp (359 -> 1 is +2, not -358). The regression below needs a monotone angle, not a
  // value that jumps 360 at the wrap.
  if (st.prevHeading === null) {
    st.unwrapped = heading;
  } else {
    st.unwrapped += headingDeltaDeg(st.prevHeading, heading);
  }
  st.prevHeading = heading;
  const gapFromLast = st.points.length
    ? (sampleTime - st.points[st.points.length - 1].t) / 1000 : 0;
  // A gap longer than the hold time is a new observation, not evidence the aeroplane spent
  // the whole gap turning steadily: drop the history and start the window fresh.
  if (gapFromLast > holdSec) st.points = [];
  st.points.push({ t: sampleTime, a: st.unwrapped });
  // Keep only the last holdSec of samples. The turn rate is measured over THIS window, so a
  // turn that has stopped falls out of it within holdSec and the curve straightens on its own.
  const cutoff = sampleTime - holdSec * 1000;
  while (st.points.length > 2 && st.points[0].t < cutoff) st.points.shift();
  st.lastT = sampleTime;
  st.seenAt = seenAt;

  // Least-squares slope of angle-vs-time over the window, in deg/s. Two points give exactly
  // the 2-point derivative; many points average out the per-fix GPS-course jitter that a
  // 2-point estimate mistakes for a turn -- the whole reason this is windowed and not a
  // difference of the last two fixes.
  const n = st.points.length;
  const span = n >= 2 ? (st.points[n - 1].t - st.points[0].t) / 1000 : 0;
  let rate = null;
  let rawSlope = null;
  if (n >= 2 && span >= 0.25) {
    let st_ = 0, sa = 0;
    for (const p of st.points) { st_ += p.t; sa += p.a; }
    const mt = st_ / n, ma = sa / n;
    let num = 0, den = 0;
    for (const p of st.points) {
      const dtp = (p.t - mt) / 1000;
      num += dtp * (p.a - ma);
      den += dtp * dtp;
    }
    const slope = den > 0 ? num / den : null;   // deg/s
    rawSlope = slope;
    if (Number.isFinite(slope)) {
      const maxRate = Math.max(0.5, finiteTuneNumber('livePredictorTurnMaxDegSec', 4));
      const minRate = Math.max(0, finiteTuneNumber('livePredictorTurnMinDegSec', 1));
      if (Math.abs(slope) <= maxRate) {
        // Is it a turn? Above minRate, yes, as before. Below it, a fixed floor cannot tell a
        // gentle turn from GPS-course jitter -- which is why the floor went up to 1 deg/s, and
        // why a 5-degree-bank turn (~1 deg/s at 100 kt) drew a straight line. The pattern of
        // fixes can: a turn moves the course steadily one way, jitter scatters it about a flat
        // line. So down to livePredictorTurnGentleDegSec it is a turn when the slope stands
        // out from its own scatter -- at least livePredictorTurnSignificance standard errors,
        // over at least four fixes.
        let turning = Math.abs(slope) >= minRate;
        const gentle = Math.max(0, finiteTuneNumber('livePredictorTurnGentleDegSec', 0.25));
        const sigma = Math.max(0, finiteTuneNumber('livePredictorTurnSignificance', 3));
        if (!turning && n >= 4 && Math.abs(slope) >= gentle) {
          let rss = 0;
          for (const p of st.points) {
            const r = (p.a - ma) - slope * ((p.t - mt) / 1000);
            rss += r * r;
          }
          const se = Math.sqrt(rss / (n - 2) / den);
          turning = Math.abs(slope) >= sigma * se;
        }
        if (!turning) {
          rate = 0;      // not a turn: draw straight, do not decay a phantom curve
        } else {
          const smoothing = Math.max(0, Math.min(1,
            finiteTuneNumber('livePredictorTurnSmoothing', 0.5)));
          // Smooth successive slopes while turning, seeding with the raw slope when a turn
          // begins -- from straight flight too. Seeding from the straight-flight 0 made the
          // first curve 30% of the measured rate, which then fell back under the floor.
          rate = Number.isFinite(st.rate) && st.rate !== 0
            ? st.rate * smoothing + slope * (1 - smoothing) : slope;
        }
      }
      // An implausible slope (> maxRate) leaves rate null: a spike is not a turn.
    }
  }
  st.rate = rate;
  st.rawSlope = rawSlope;
  // A clear GPS turn teaches the gyro how it relates to the aircraft's turn (own ship on a real
  // fix only: the simulator's and a followed aircraft's turns are not this phone's).
  if (key === 'own' && ownGyroApplies() && n >= 2 && Number.isFinite(rawSlope)) {
    window.NavAidGyro.observe(rawSlope, st.points.map(p => p.t));
  }
  return Date.now() - seenAt <= holdSec * 1000 ? withGyro(key, st, rate, rawSlope) : null;
}
function ownGyroApplies() {
  return typeof window !== 'undefined' && window.NavAidGyro &&
    typeof gpsTrackingLive === 'function' && gpsTrackingLive() &&
    !(typeof simOn !== 'undefined' && simOn);
}
// The GPS rate with the gyro's head start (see gyro-turn.js): the turn is on the line the
// moment it is rolled into, and off it the moment it is rolled out of. The fusion takes the
// UNSMOOTHED GPS slope -- the gyro is fitted over the same fixes, so the two cancel exactly in
// a steady turn, and the smoothing's lag is what the gyro is there to remove. Same rules after
// the fusion as before it: nothing above maxRate, nothing under the gentle-turn floor.
function withGyro(key, st, gpsRate, gpsSlope) {
  if (key !== 'own' || !ownGyroApplies() || !st || st.points.length < 2) return gpsRate;
  const fused = window.NavAidGyro.fuse(Number.isFinite(gpsSlope) ? gpsSlope : gpsRate, st.points.map(p => p.t));
  if (fused == null) return gpsRate;
  const maxRate = Math.max(0.5, finiteTuneNumber('livePredictorTurnMaxDegSec', 4));
  const gentle = Math.max(0, finiteTuneNumber('livePredictorTurnGentleDegSec', 0.25));
  const r = Math.max(-maxRate, Math.min(maxRate, fused));
  return Math.abs(r) < gentle ? 0 : r;
}
// A canvas takes its paragraph direction from the interface language, so in Hebrew everything
// drawn on the map is laid out RTL -- and bidi then reorders any label that is a Latin or
// numeric run followed by another run. "5 nm" came out "nm 5"; "LLIB / ראש פינה" came out
// "ראש פינה / LLIB". Both are composed left to right on purpose: a reading off an instrument,
// and a chart code before the name it belongs to. The isolate pins that one label without
// touching the direction of anything around it.
//
// Canvas only. The same strings go into inspector inputs, where an invisible control character
// would end up in a value the pilot edits and saves.
function ltrIsolate(text) {
  const t = String(text == null ? '' : text);
  return t ? '\u2066' + t + '\u2069' : t;
}

function drawHeadingLine(pos, hdg, gsKt, opts) {
  if (!pos) return;
  const noFallback = opts && opts.noFallback === true;
  const h = Number.isFinite(hdg) ? hdg : (noFallback ? null : lastOwnHeadingDeg);
  if (!Number.isFinite(h)) return;          // no heading yet — nothing to draw
  if (!noFallback) lastOwnHeadingDeg = h;
  const haveSpeed = Number.isFinite(gsKt) && gsKt > 0;
  const hr = h * Math.PI / 180;
  const cosLat = Math.max(0.2, Math.cos(pos.lat * Math.PI / 180));
  const minTurnKt = Math.max(0, finiteTuneNumber('livePredictorTurnMinKt', 10));
  const sampleTime = Number.isFinite(opts && opts.sampleTime) ? opts.sampleTime : pos.t;
  const receivedAt = Number.isFinite(opts && opts.receivedAt) ? opts.receivedAt : sampleTime;
  const measuredRate = measuredHeadingTurnRate(opts && opts.trackKey, h, sampleTime,
    receivedAt, (opts && opts.disableTurn) || !haveSpeed || gsKt < minTurnKt);
  // Whether it is a turn was decided where it was measured (above the floor, or a clear
  // gentle turn below it); re-applying the floor here dropped every gentle one again.
  const turnRate = haveSpeed && gsKt >= minTurnKt && Number.isFinite(measuredRate) &&
    measuredRate !== 0 ? measuredRate : null;
  const speedNmSec = haveSpeed ? gsKt / 3600 : 0;
  const nmAtMin = (min) => gsKt * (min / 60);   // distance covered in `min` minutes at gsKt
  // Line reaches whichever mark set extends further -- the 10 NM mark, or the 5-minute
  // mark's own distance if that's farther out at the current speed (fast aircraft).
  const farNm = haveSpeed
    ? Math.max(HEADING_LINE_MARKS_NM[HEADING_LINE_MARKS_NM.length - 1],
                nmAtMin(HEADING_LINE_MARKS_MIN[HEADING_LINE_MARKS_MIN.length - 1]))
    : HEADING_LINE_MARKS_NM[HEADING_LINE_MARKS_NM.length - 1];
  // In a turn the WHOLE line is one arc: the same length and the same 2/5/10 NM and 2/5 min
  // marks as in straight flight, bending through lineDeg (a quarter circle) towards the turn.
  // Asked: "the curve line should look like 1/4 of a circle", over "same markers and length".
  // The bend shows which way the aircraft is turning, not where the turn rate would put it:
  // drawn at the real rate, 90 deg is under a mile -- a hook hidden by the aircraft symbol at
  // a normal zoom, with ten miles of straight line after it.
  const lineDeg = Math.max(1, Math.min(180, finiteTuneNumber('livePredictorTurnLineDeg', 90)));
  const lineSec = speedNmSec > 0 ? farNm / speedNmSec : 0;
  const bendRate = Number.isFinite(turnRate) && lineSec > 0 ? Math.sign(turnRate) * lineDeg / lineSec : 0;
  const turnRadSec = bendRate * Math.PI / 180;
  const arcLimitNm = turnRadSec ? farNm : Infinity;
  const geoAtNm = (nm) => {
    let northNm, eastNm, pathHeading = h;
    if (!turnRadSec || nm <= 0) {
      northNm = nm * Math.cos(hr);
      eastNm = nm * Math.sin(hr);
    } else {
      const arcNm = Math.min(nm, arcLimitNm);
      const arcSec = arcNm / speedNmSec;
      const endRad = hr + turnRadSec * arcSec;
      northNm = speedNmSec / turnRadSec * (Math.sin(endRad) - Math.sin(hr));
      eastNm = speedNmSec / turnRadSec * (Math.cos(hr) - Math.cos(endRad));
      pathHeading = h + bendRate * arcSec;
      if (nm > arcNm) {
        const straightNm = nm - arcNm;
        const endHeadingRad = pathHeading * Math.PI / 180;
        northNm += straightNm * Math.cos(endHeadingRad);
        eastNm += straightNm * Math.sin(endHeadingRad);
      }
    }
    return {
      lat: pos.lat + northNm / 60,
      lng: pos.lng + eastNm / (60 * cosLat),
      heading: ((pathHeading % 360) + 360) % 360,
    };
  };
  const pathAtNm = (nm) => {
    const geo = geoAtNm(nm);
    return { geo, screen: proj(geo), heading: geo.heading };
  };
  const frameAtNm = (nm) => {
    const point = pathAtNm(nm);
    const tr = point.heading * Math.PI / 180;
    const aheadGeo = {
      lat: point.geo.lat + (0.05 / 60) * Math.cos(tr),
      lng: point.geo.lng + (0.05 / 60) * Math.sin(tr) /
        Math.max(0.2, Math.cos(point.geo.lat * Math.PI / 180)),
    };
    const ahead = proj(aheadGeo);
    const dx = ahead.x - point.screen.x, dy = ahead.y - point.screen.y;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len, uy = dy / len;
    return { point, ux, uy, px: -uy, py: ux };
  };
  const s = proj(pos);
  const endFrame = frameAtNm(farNm);
  const end = endFrame.point.screen;
  const ux = endFrame.ux, uy = endFrame.uy;
  if (Math.hypot(end.x - s.x, end.y - s.y) < 1) return; // degenerate (extreme zoom-out)

  const pathDistances = [0];
  if (turnRadSec) {
    const curveNm = Math.min(farNm, arcLimitNm);
    const curveDeg = Math.abs(bendRate) * curveNm / speedNmSec;
    const segments = Math.max(2, Math.min(120, Math.ceil(curveDeg / 3)));
    for (let i = 1; i <= segments; i++) pathDistances.push(curveNm * i / segments);
    if (farNm > curveNm + 1e-6) pathDistances.push(farNm);
  } else {
    pathDistances.push(farNm);
  }

  octx.save();
  octx.lineCap = 'butt';
  octx.lineJoin = 'round';
  // the line — dashed so it reads clearly over a busy/coloured chart
  octx.beginPath();
  octx.moveTo(s.x, s.y);
  for (const nm of pathDistances.slice(1)) {
    const point = pathAtNm(nm).screen;
    octx.lineTo(point.x, point.y);
  }
  octx.strokeStyle = colorWithAlpha(tune('liveHeadingLineColor'), tune('liveHeadingLineAlpha'));
  octx.lineWidth = tune('liveHeadingLineWidthPx');
  octx.setLineDash([tune('liveHeadingDashPx'), tune('liveHeadingDashGapPx')]);
  octx.stroke();
  octx.setLineDash([]);   // solid ticks below

  // cross-ticks + upright two-row labels at a given geographic distance -- shared by
  // both the NM marks and the minute marks below, just with different label text.
  const tick = tune('liveHeadingTickPx'), gap = tune('liveHeadingLabelGapPx');
  const labelPx = tune('liveHeadingLabelPx');
  octx.font = 'bold ' + labelPx + 'px sans-serif';
  octx.textAlign = 'center';
  octx.textBaseline = 'middle';
  // A mark that falls on the aircraft symbol is not drawn: on the ground "2 min" is a few
  // metres ahead, and its label sat on the aeroplane in the mark's orange.
  const ownScreen = proj(pos);
  const clearOfAircraft = (m) => Math.hypot(m.x - ownScreen.x, m.y - ownScreen.y) > tune('liveAircraftRadiusPx') * 2.2;
  const drawnMarks = [];
  function drawMark(nm, primaryLabel, secondaryLabel, textColor) {
    const frame = frameAtNm(nm);
    const m = frame.point.screen;
    if (!clearOfAircraft(m)) return;
    drawnMarks.push(String(primaryLabel).replace(/[\u2066-\u2069]/g, ''));
    const px = frame.px, py = frame.py;
    octx.beginPath();
    octx.moveTo(m.x - px * tick, m.y - py * tick);
    octx.lineTo(m.x + px * tick, m.y + py * tick);
    octx.strokeStyle = colorWithAlpha(tune('liveHeadingLineColor'), tune('liveHeadingTickAlpha'));
    octx.lineWidth = tune('liveHeadingLineWidthPx');
    octx.stroke();
    const lx = m.x + px * (tick + gap), ly = m.y + py * (tick + gap);
    octx.lineWidth = tune('liveHeadingTickHaloWidthPx');
    octx.strokeStyle = colorWithAlpha(tune('liveHeadingTickHaloColor'), tune('liveHeadingTickHaloAlpha'));
    octx.strokeText(primaryLabel, lx, ly);
    octx.fillStyle = textColor || tune('liveHeadingTextColor');
    octx.fillText(primaryLabel, lx, ly);
    if (secondaryLabel == null) return;
    // Second row, straight below in screen space -- readable regardless of which
    // way the line itself runs (px/py only offset the row to the line's side).
    const ly2 = ly + labelPx + 2;
    octx.lineWidth = tune('liveHeadingTickHaloWidthPx');
    octx.strokeStyle = colorWithAlpha(tune('liveHeadingTickHaloColor'), tune('liveHeadingTickHaloAlpha'));
    octx.strokeText(secondaryLabel, lx, ly2);
    octx.fillStyle = textColor || tune('liveHeadingTextColor');
    octx.fillText(secondaryLabel, lx, ly2);
  }

  // Fixed-distance marks: "N nm" ("2 nm"/"5 nm"/"10 nm"). No secondary derived row --
  // a time-to-reach subtext was tried and reported as unwanted clutter ("it shows
  // 1:20 as well"); just the marks themselves.
  // In a turn too: the marks sit at their distance ALONG the path, so they follow the curve.
  for (const nm of HEADING_LINE_MARKS_NM) {
    if (nm <= farNm + 1e-9) drawMark(nm, ltrIsolate(nm + ' nm'), null, tune('liveHeadingNmTextColor'));
  }
  // Fixed-time marks: "N min". Needs a groundspeed to place at all (their distance is
  // derived from it); no secondary distance row either, same reasoning as above.
  // Not on the bent line: its quarter circle shows the turn's direction, not where the
  // aircraft will be in 2 or 5 minutes -- distance only there (asked: "hide the minutes when
  // bent, show only distance").
  if (haveSpeed && !turnRadSec) {
    for (const min of HEADING_LINE_MARKS_MIN) {
      if (nmAtMin(min) <= farNm + 1e-9) drawMark(nmAtMin(min), ltrIsolate(min + ' min'), null, tune('liveHeadingMinTextColor'));
    }
  }
  // Heading value at the far end of the line, past the last tick's own labels
  // rather than stacked on top of them. Magnetic + padded to 3 digits, same as
  // every other heading this app displays (leg kite, next-leg watch alert, VOR
  // radials) -- h itself is TRUE here (both gpsOwn.hdg from a real fix and
  // simAircraft.hdg from the sim feed are converted to true at their own source
  // now, see the comment where simAircraft.hdg is set in io.js), so this needs
  // the same toMagnetic() conversion every other heading label already gets.
  const headEnd = { x: end.x + ux * (tick + gap), y: end.y + uy * (tick + gap) };
  const hMag = typeof toMagnetic === 'function' ? toMagnetic(h) : h;
  const headingLabel = (typeof pad3 === 'function' ? pad3(Math.round(((hMag % 360) + 360) % 360)) :
    Math.round(hMag)) + '°';
  // Not drawn by default: the same magnetic heading is in the footer readout beside the speed
  // and altitude it belongs with, and out here it printed over the chart at the far end of the
  // line -- furthest from where the pilot is looking, on top of the ground being flown into.
  // liveHeadingEndLabel puts it back. The distance and time ticks are untouched either way.
  if (typeof tune === 'function' && tune('liveHeadingEndLabel') === true) {
    octx.lineWidth = tune('liveHeadingTickHaloWidthPx');
    octx.strokeStyle = colorWithAlpha(tune('liveHeadingTickHaloColor'), tune('liveHeadingTickHaloAlpha'));
    octx.strokeText(headingLabel, headEnd.x, headEnd.y);
    octx.fillStyle = tune('liveHeadingTextColor');
    octx.fillText(headingLabel, headEnd.x, headEnd.y);
  }
  octx.restore();
  if (typeof window !== 'undefined')
    window.__headingLine = { heading: h, marks: HEADING_LINE_MARKS_NM.slice(),
      minMarks: haveSpeed ? HEADING_LINE_MARKS_MIN.slice() : [], headingLabel,
      curved: !!turnRadSec, turnRate, lineDeg: turnRadSec ? lineDeg : null, lengthNm: farNm,
      drawnMarks,
      endHeading: endFrame.point.heading,
      path: pathDistances.map(nm => {
        const p = pathAtNm(nm);
        return { nm, lat: p.geo.lat, lng: p.geo.lng, heading: p.heading };
      }) };
}

// TOC / TOD markers along the route. A small dot + label at the point
// where climb/descent meets cruise on each affected leg.
function drawProfileMarkers() {
  if (typeof routeProfile !== 'function' || (state.legs || []).length === 0) return;
  const prof = routeProfile();
  const mark = (m, label, color) => {
    if (typeof legDirVisible === 'function' && !legDirVisible(m.leg)) return;
    const A = state.waypoints[m.leg], B = state.waypoints[m.leg + 1];
    if (!A || !B) return;
    const sa = proj(A), sb = proj(B);
    const x = sa.x + (sb.x - sa.x) * m.frac, y = sa.y + (sb.y - sa.y) * m.frac;
    octx.save();
    octx.fillStyle = color;
    octx.strokeStyle = tune('profileMarkerHaloColor');
    octx.lineWidth = tune('profileMarkerRingWidthPx');
    octx.beginPath();
    octx.arc(x, y, tune('profileMarkerRadiusPx'), 0, 2 * Math.PI);
    octx.fill();
    octx.stroke();
    octx.font = 'bold ' + mapTextPx('profileMarkerFontPx') + 'px sans-serif';
    octx.textAlign = 'left';
    octx.textBaseline = 'middle';
    octx.lineWidth = tune('profileMarkerTextHaloPx');
    octx.strokeStyle = colorWithAlpha(tune('profileMarkerHaloColor'), tune('profileMarkerHaloAlpha'));
    octx.strokeText(label, x + tune('profileMarkerLabelGapPx'), y);
    octx.fillStyle = color;
    octx.fillText(label, x + tune('profileMarkerLabelGapPx'), y);
    octx.restore();
  };
  for (const t of prof.tocs) mark(t, S.toc || 'TOC', tune('profileTocColor'));
}

// Terrain shading, against the altitude you are planning to fly.
//
// Colouring every hill by its height was the first attempt, and it was the wrong picture: the
// CVFR chart underneath already shows relief, so a second brown wash on top hid the chart to
// repeat what it said. What a pilot cannot read off the chart is whether the ground reaches
// the altitude THIS flight is planned at -- so that is the only thing painted:
//
//   red    ground at or above the planned altitude
//   amber  ground within msaBufferFt below it (the clearance the MSA figures use)
//   -      everything else: nothing at all, chart untouched
//
// On a route planned well above the terrain the layer paints nothing, which is the correct
// answer and leaves the map clean. The altitude compared against is the selected leg's, else
// the lowest planned altitude on the route: the one that decides whether the plan is flyable.
//
// SAFETY: a planning aid from a coarse grid (~1 km cells, MAX elevation per cell), not a
// terrain-awareness system. It cannot show a mast, a ridge narrower than a cell, or anything
// outside the covered box.
function terrainReferenceAltFt() {
  if (typeof state === 'undefined' || !Array.isArray(state.legs) || !state.legs.length) return null;
  const sel = state.selected;
  if (sel && sel.type === 'leg' && state.legs[sel.index]) {
    const a = state.legs[sel.index].inboundAltitude;
    if (Number.isFinite(a)) return a;
  }
  let min = null;
  for (const l of state.legs) {
    const a = l && l.inboundAltitude;
    if (!Number.isFinite(a)) continue;
    if (min == null || a < min) min = a;
  }
  return min;
}
function terrainShadeColor(groundFt, refFt) {
  // terrainWarnClearanceFt, not msaBufferFt. MSA is terrain + 1000 ft -- an obstacle-clearance
  // planning figure, not a limit -- and using it here painted every everyday CVFR leg: the
  // LLHZ->LLHA coast run at 1000 ft passes over ~200 ft of ground and came out flagged end to
  // end. Red means the ground is AT the planned altitude; amber means it is close enough that
  // the margin is thin. The inspector's MSA row is unchanged and still uses msaBufferFt.
  const clearance = (typeof tune === 'function') ? tune('terrainWarnClearanceFt') : 500;
  const alpha = tune('terrainTintAlpha');
  if (groundFt >= refFt) return colorWithAlpha(tune('terrainAlertColor'), alpha);
  if (groundFt + clearance >= refFt) return colorWithAlpha(tune('terrainCautionColor'), alpha * 0.75);
  return null;
}
function drawTerrainTint() {
  if (typeof terrainHasCoverage !== 'function' || !terrainHasCoverage()) return;
  const g = terrainGrid;
  if (!g || !Array.isArray(g.data) || !g.rows || !g.cols) return;
  const ref = terrainReferenceAltFt();
  if (!Number.isFinite(ref)) return;             // no planned altitude -> nothing to compare
  if (map.getZoom() < tune('terrainTintMinZoom')) return;
  const latStep = (g.north - g.south) / g.rows;
  const lngStep = (g.east - g.west) / g.cols;
  const b = map.getBounds().pad(0.15);
  const r0 = Math.max(0, Math.floor((g.north - Math.min(g.north, b.getNorth())) / latStep));
  const r1 = Math.min(g.rows - 1, Math.ceil((g.north - Math.max(g.south, b.getSouth())) / latStep));
  const c0 = Math.max(0, Math.floor((Math.max(g.west, b.getWest()) - g.west) / lngStep));
  const c1 = Math.min(g.cols - 1, Math.ceil((Math.min(g.east, b.getEast()) - g.west) / lngStep));
  const toFt = g.units === 'm' ? 3.28084 : 1;
  // Zoomed out, one grid cell is a pixel or two. Cells are merged into blocks big enough to
  // see, carrying the HIGHEST ground in the block -- rounding terrain down at a glance is the
  // one direction this must never round.
  const cellPx = (() => {
    const a = proj({ lat: g.north, lng: g.west });
    const d = proj({ lat: g.north - latStep, lng: g.west + lngStep });
    return Math.max(0.001, Math.hypot(d.x - a.x, d.y - a.y));
  })();
  const step = Math.max(1, Math.ceil(tune('terrainTintMinCellPx') / cellPx));
  const blockMax = (r, c) => {
    let m = null;
    for (let rr = r; rr < Math.min(r + step, g.rows); rr++) {
      const row = g.data[rr];
      if (!row) continue;
      for (let cc = c; cc < Math.min(c + step, g.cols); cc++) {
        const v = row[cc];
        if (v == null || !Number.isFinite(v)) continue;
        if (m == null || v > m) m = v;
      }
    }
    return m;
  };
  octx.save();
  let drawn = 0;
  for (let r = r0; r <= r1; r += step) {
    for (let c = c0; c <= c1; c += step) {
      const v = blockMax(r, c);
      if (v == null) continue;                    // a hole stays uncoloured
      const fill = terrainShadeColor(v * toFt, ref);
      if (!fill) continue;                        // ground safely below: chart left alone
      const north = g.north - r * latStep;
      const south = north - latStep * step;
      const west = g.west + c * lngStep;
      const east = west + lngStep * step;
      const p1 = proj({ lat: north, lng: west });
      const p2 = proj({ lat: north, lng: east });
      const p3 = proj({ lat: south, lng: east });
      const p4 = proj({ lat: south, lng: west });
      octx.fillStyle = fill;
      octx.beginPath();
      octx.moveTo(p1.x, p1.y); octx.lineTo(p2.x, p2.y);
      octx.lineTo(p3.x, p3.y); octx.lineTo(p4.x, p4.y);
      octx.closePath();
      octx.fill();
      drawn++;
    }
  }
  octx.restore();
  window.__terrainTintCells = drawn;              // test hook: blocks actually painted
}
if (typeof window !== 'undefined') {
  window.drawTerrainTint = drawTerrainTint;
  window.terrainShadeColor = terrainShadeColor;
  window.terrainReferenceAltFt = terrainReferenceAltFt;
}

// Which legs the plan does not clear: planned altitude below that leg's own MSA (terrain +
// msaBufferFt, the same figure the leg inspector shows). Drawn as a casing UNDER the route so
// the line, its kites and its labels stay exactly as they were -- this marks the plan, it does
// not redraw it -- and the waypoints at either end of such a leg get a ring, because those are
// the points a pilot reads when deciding what altitude to file.
function terrainUnclearedLegs() {
  const out = [];
  if (typeof state === 'undefined' || !Array.isArray(state.legs)) return out;
  if (typeof terrainMaxAlongLeg !== 'function') return out;
  const clearance = (typeof tune === 'function') ? tune('terrainWarnClearanceFt') : 500;
  for (let i = 0; i < state.legs.length; i++) {
    const leg = state.legs[i];
    const planned = leg && leg.inboundAltitude;
    if (!Number.isFinite(planned)) continue;      // nothing typed: nothing to contradict
    const ground = terrainMaxAlongLeg(state.waypoints[i], state.waypoints[i + 1]);
    if (!Number.isFinite(ground)) continue;       // no terrain answer for this leg
    // Measured against the GROUND plus a VFR margin, not against MSA. Flagging every leg
    // planned below terrain + 1000 ft marks routes flown every day, and a warning that fires
    // on the ordinary case is one nobody reads on the day it matters.
    // Two levels, as the shading has: the ground actually above the plan is a different fact
    // from a thin margin over it, and one colour for both makes the serious case ordinary.
    if (planned < ground) out.push({ i, planned, ground, level: 'alert' });
    else if (planned < ground + clearance) out.push({ i, planned, ground, level: 'caution' });
  }
  return out;
}
function drawTerrainWarnings() {
  if (typeof terrainHasCoverage !== 'function' || !terrainHasCoverage()) return;
  const bad = terrainUnclearedLegs();
  window.__terrainWarnLegs = bad.map(b => b.i);   // test hook
  if (!bad.length) return;
  const alpha = tune('terrainLegWarnAlpha');
  const alertColour = colorWithAlpha(tune('terrainAlertColor'), alpha);
  const cautionColour = colorWithAlpha(tune('terrainCautionColor'), alpha);
  octx.save();
  octx.lineWidth = tune('terrainLegWarnWidthPx');
  octx.lineCap = 'round';
  const wpSeen = new Map();
  for (const b of bad) {
    const a = state.waypoints[b.i], c = state.waypoints[b.i + 1];
    if (!a || !c) continue;
    const p = proj(a), q = proj(c);
    octx.strokeStyle = b.level === 'alert' ? alertColour : cautionColour;
    octx.beginPath();
    octx.moveTo(p.x, p.y);
    octx.lineTo(q.x, q.y);
    octx.stroke();
    // A waypoint on both a red and an amber leg reads as red: the worse fact wins.
    for (const idx of [b.i, b.i + 1]) {
      if (b.level === 'alert' || !wpSeen.has(idx)) wpSeen.set(idx, b.level);
    }
  }
  octx.lineWidth = tune('terrainWpWarnRingPx');
  for (const [idx, level] of wpSeen) {
    octx.strokeStyle = level === 'alert' ? alertColour : cautionColour;
    const wp = state.waypoints[idx];
    if (!wp) continue;
    const s = proj(wp);
    const r = (typeof waypointDiscRadiusPx === 'function' ? waypointDiscRadiusPx() : 9) +
      tune('terrainWpWarnRingPx');
    octx.beginPath();
    octx.arc(s.x, s.y, r, 0, Math.PI * 2);
    octx.stroke();
  }
  octx.restore();
}
if (typeof window !== 'undefined') {
  window.drawTerrainWarnings = drawTerrainWarnings;
  window.terrainUnclearedLegs = terrainUnclearedLegs;
}

// The terrain under a route profile: max elevation (ft) sampled at N points along the flown
// distance, as {d, ft} pairs. Returns null when the elevation grid has no coverage, and
// leaves ft null for individual samples outside it -- a gap in the silhouette is honest,
// whereas joining across it would draw ground that was never measured.
//
// The profile is drawn from `wpCum` (cumulative NM per waypoint), so distance maps back to a
// position by finding the segment that contains it and interpolating between its ends. That
// is the same straight line drawLegs() paints, so silhouette and map agree.
function profileTerrainSamples(prof, route) {
  if (typeof terrainHasCoverage !== 'function' || !terrainHasCoverage()) return null;
  if (!prof || !Array.isArray(prof.wpCum) || prof.wpCum.length < 2 || !(prof.totalDist > 0)) return null;
  // Same `route` escape as routeProfile: the ground under a saved route is not the ground
  // under whatever happens to be drawn on the map.
  const wps = (route && route.waypoints) || (typeof state !== 'undefined' && state.waypoints) || [];
  const idx = Array.isArray(prof.wpIndexes) ? prof.wpIndexes : [];
  const n = Math.max(2, Math.round(tune('profileTerrainSamples')));
  const out = [];
  let seg = 0;
  for (let i = 0; i <= n; i++) {
    const d = prof.totalDist * (i / n);
    while (seg < prof.wpCum.length - 2 && d > prof.wpCum[seg + 1]) seg++;
    const a = wps[idx[seg]], b = wps[idx[seg + 1]];
    if (!a || !b) { out.push({ d, ft: null }); continue; }
    const span = prof.wpCum[seg + 1] - prof.wpCum[seg];
    const t = span > 0 ? Math.min(1, Math.max(0, (d - prof.wpCum[seg]) / span)) : 0;
    const ft = terrainMaxAtLatLng(a.lat + (b.lat - a.lat) * t, a.lng + (b.lng - a.lng) * t);
    out.push({ d, ft: Number.isFinite(ft) ? ft : null });
  }
  return out;
}
if (typeof window !== 'undefined') window.profileTerrainSamples = profileTerrainSamples;

// Render the altitude-vs-distance profile strip onto a canvas context within
// (x,y,w,h). Used by the Flight Plan modal.
// A key for the strip, drawn INSIDE the canvas so the exported picture carries it too --
// a profile sent to someone else is exactly the one that cannot be explained in person.
// Entries are {color, dash, fill, text}; it lays them out in one row and stops when the row
// runs out, so a narrow panel drops the last entry rather than overprinting the plot.
function drawProfileLegend(ctx, x, y, w, items) {
  if (typeof tune === 'function' && tune('profileLegend') === false) return;
  const list = (items || []).filter(Boolean);
  if (!list.length) return;
  ctx.save();
  ctx.font = tune('profileFontPx') + 'px sans-serif';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  const swatch = tune('profileLegendSwatchPx'), gap = tune('profileLegendGapPx'), pad = tune('profileLegendPadPx');
  // Right to left in an RTL interface: the key reads with everything else on the page.
  const rtl = document.documentElement && document.documentElement.dir === 'rtl';
  let used = 0;
  const widths = list.map(it => swatch + gap + ctx.measureText(it.text).width + pad);
  const total = widths.reduce((a, b) => a + b, 0);
  let cursor = rtl ? x + w - Math.min(total, w) : x;
  for (let i = 0; i < list.length; i++) {
    if (used + widths[i] > w) break;
    const it = list[i];
    const cy = y + 4;
    if (it.fill) {
      ctx.fillStyle = colorWithAlpha(it.color, tune('profileTerrainAlpha'));
      ctx.fillRect(cursor, cy - 3, swatch, 6);
    } else {
      ctx.strokeStyle = it.color;
      ctx.lineWidth = it.width || tune('profileLineWidthPx');
      ctx.setLineDash(it.dash || []);
      ctx.beginPath();
      ctx.moveTo(cursor, cy + 0.5);
      ctx.lineTo(cursor + swatch, cy + 0.5);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.fillStyle = tune('profileTextColor');
    ctx.fillText(it.text, cursor + swatch + gap, cy);
    cursor += widths[i];
    used += widths[i];
  }
  ctx.restore();
}
if (typeof window !== 'undefined') window.drawProfileLegend = drawProfileLegend;

// What a recording actually did, as opposed to what a route was planned to do: altitude and
// ground speed against distance flown. Neither is planned -- the altitude is what the
// receiver reported and the speed is derived from consecutive fixes -- so nothing here is
// dashed to mean "assumed"; it is all measurement, with the gaps left as gaps.
//
// Returns { d, ft, kt } samples in track order, cumulative NM in `d`. Altitude arrives in
// metres from the Geolocation API (and is often absent entirely on a phone that has no
// barometer and a poor fix), so `ft` is null wherever the receiver said nothing.
// A recorded altitude is the receiver's GEOMETRIC height: metres above the WGS84 ellipsoid,
// which is not the number on the altimeter. Every other altitude in the app is put through
// gpsIndicatedAltitudeFt() before it is shown or compared -- the readout, the alerts, the
// altitude-off-plan watch -- so the profile has to be as well, or the same flight reads ~59 ft
// higher here than it did in the cockpit.
//
// The QNH of the day is not recorded, so the temperature term cannot be applied: passing an
// explicit null asks for the geoid part alone, which is the half that does not need it.
// `msl`: the point was recorded already above sea level (iOS, a Bluetooth receiver), so the
// geoid is not taken off it again -- the profile read ~59 ft low there (review).
function trackAltFt(metres, msl) {
  if (!Number.isFinite(metres)) return null;
  const ft = metres * 3.28084;
  return (typeof gpsIndicatedAltitudeFt === 'function') ? gpsIndicatedAltitudeFt(ft, null, !!msl) : ft;
}
if (typeof window !== 'undefined') window.trackAltFt = trackAltFt;

function trackProfileSamples(pts, smoothWindow) {
  const out = [];
  if (!Array.isArray(pts) || pts.length < 2) return out;
  const metres = (a, b) => (typeof _gpsMetres === 'function')
    ? _gpsMetres(a, b)
    : (typeof geo === 'function' ? geo(a, b).dist * 1852 : 0);
  let cum = 0;
  const raw = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (i > 0) cum += metres(pts[i - 1], p) / 1852;
    // Ground speed between this fix and the last: metres over seconds. A recording carries
    // no speed of its own -- the exported GPX does not either -- so it is derived, which is
    // exactly what the live readout does when the receiver gives no speed.
    let kt = null;
    if (i > 0 && Number.isFinite(p.t) && Number.isFinite(pts[i - 1].t)) {
      const dt = (p.t - pts[i - 1].t) / 1000;
      if (dt > 0) kt = (metres(pts[i - 1], p) / dt) * 1.943844;
    }
    raw.push({ d: cum, ft: trackAltFt(p.alt, p.msl), kt: kt });
  }
  // A GPS-derived speed is noisy: one fix landing a few metres off turns into a spike of
  // tens of knots. Smoothed over a short run of fixes, which is what makes the trace
  // readable as a flight rather than as receiver noise.
  const win = Math.max(1, Math.round(smoothWindow || 5));
  for (let i = 0; i < raw.length; i++) {
    let sum = 0, n = 0;
    for (let k = Math.max(0, i - win + 1); k <= i; k++) {
      if (raw[k].kt != null) { sum += raw[k].kt; n++; }
    }
    out.push({ d: raw[i].d, ft: raw[i].ft, kt: n ? sum / n : null });
  }
  return out;
}
if (typeof window !== 'undefined') window.trackProfileSamples = trackProfileSamples;

// The recorded-track profile. Same axes and the same colours as the planned one -- ft on
// the left, kt on the right, terrain filled underneath -- so the two read as the same
// picture of two different things. No TOC, no safe-altitude line and nothing dashed: a
// recording has no plan to be measured against, and marking one would invent it.
function drawTrackProfile(ctx, x, y, w, h, pts, opts) {
  const o = opts || {};
  const samples = (typeof trackProfileSamples === 'function')
    ? trackProfileSamples(pts, tune('trackProfileSmoothFixes')) : [];
  const flownDist = samples.length ? samples[samples.length - 1].d : 0;
  if (samples.length < 2 || !(flownDist > 0)) return false;
  const fts = samples.map(p => p.ft).filter(v => v != null);
  const kts = samples.map(p => p.kt).filter(v => v != null);
  // The plan this flight was flown against, when there is one. Both are drawn against
  // absolute distance from the start rather than each being stretched to the full width:
  // a flight that turned back early has to LOOK short against its plan, not be normalised
  // into agreeing with it.
  const plan = (o.plan && typeof routeProfile === 'function'
    && Array.isArray(o.plan.legs) && o.plan.legs.length)
    ? routeProfile(undefined, null, o.plan) : null;
  const planPts = (plan && plan.pts && plan.pts.length > 1 && plan.totalDist > 0) ? plan.pts : null;
  const totalDist = Math.max(flownDist, planPts ? plan.totalDist : 0);
  const axisH = tune('profileAxisHeightPx');
  const yPad = tune('profileYPadPx');
  const plotH = Math.max(10, h - axisH);
  const plotW = Math.max(10, w - yPad);
  const x0 = x + yPad;
  const baseY = y + plotH;
  const rtl = document.documentElement && document.documentElement.dir === 'rtl';
  const px = d => rtl ? x0 + plotW - (d / totalDist) * plotW : x0 + (d / totalDist) * plotW;
  // Terrain sets the scale as much as the flight does: a recording that passed 500 ft over
  // a 2000 ft ridge is the one picture worth having.
  const terrain = [];
  if (typeof terrainMaxAtLatLng === 'function' && typeof terrainHasCoverage === 'function'
      && terrainHasCoverage()) {
    const n = Math.max(2, Math.round(tune('profileTerrainSamples')));
    // Each terrain sample is plotted at a DISTANCE, so it has to be taken at that distance
    // along the flown line. Picking it by fix index put it wherever the fixes happened to
    // bunch up: fixes keep coming while parked or slow, so after a long ground stop every
    // ridge was drawn well away from where the flight trace crossed it.
    // (samples[] is one entry per fix, in order, with the cumulative distance in `d`.)
    let k = 1;
    for (let i = 0; i <= n; i++) {
      const frac = i / n;
      const want = flownDist * frac;
      while (k < samples.length - 1 && samples[k].d < want) k++;
      const d0 = samples[k - 1].d, d1 = samples[k].d;
      const f = d1 > d0 ? Math.min(1, Math.max(0, (want - d0) / (d1 - d0))) : 0;
      const a = pts[k - 1], b = pts[k];
      const ft = terrainMaxAtLatLng(a.lat + (b.lat - a.lat) * f, a.lng + (b.lng - a.lng) * f);
      // Terrain is sampled along the FLOWN line, so it spans the flown distance.
      terrain.push({ d: want, ft: Number.isFinite(ft) ? ft : null });
    }
  }
  const terrainFt = terrain.filter(t => t.ft != null).map(t => t.ft);
  const maxA = Math.max(
    (fts.length ? Math.max.apply(null, fts) : 0) * 1.1 + 100,
    planPts ? Math.max.apply(null, planPts.map(pp => pp.alt)) * 1.1 + 100 : 0,
    terrainFt.length ? Math.max.apply(null, terrainFt) + tune('profileHeadroomFt') : 0, 500);
  const minA = 0;
  const py = a => baseY - ((a - minA) / (maxA - minA || 1)) * plotH;

  ctx.save();
  ctx.fillStyle = tune('profileBgColor');
  ctx.fillRect(x, y, w, h);
  const niceSteps = [100, 200, 500, 1000, 2000, 5000, 10000, 20000];
  const yStep = niceSteps.find(st => (maxA - minA) / st <= 5) || 50000;
  ctx.textBaseline = 'middle';
  ctx.font = tune('profileFontPx') + 'px sans-serif';
  for (let a = 0; a <= maxA; a += yStep) {
    const gy = py(a);
    ctx.strokeStyle = colorWithAlpha(tune('profileGridColor'), tune('profileGridAlpha'));
    ctx.lineWidth = tune('profileGridWidthPx');
    ctx.beginPath(); ctx.moveTo(x0, gy + 0.5); ctx.lineTo(x + w, gy + 0.5); ctx.stroke();
    ctx.fillStyle = tune('profileTextColor');
    ctx.textAlign = 'right';
    ctx.fillText(String(a), x0 - tune('profileLabelGapPx'), gy);
  }
  ctx.fillStyle = tune('profileTextColor');
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('ft', x + tune('profileCaptionInsetPx'), y + tune('profileCaptionInsetPx'));
  ctx.strokeStyle = tune('profileGroundColor');
  ctx.lineWidth = tune('profileGridWidthPx');
  ctx.beginPath(); ctx.moveTo(x0, py(minA) + 0.5); ctx.lineTo(x + w, py(minA) + 0.5); ctx.stroke();
  if (terrain.length) {
    let run = [];
    const runs = [];
    for (const t of terrain) {
      if (t.ft == null) { if (run.length) runs.push(run); run = []; continue; }
      run.push(t);
    }
    if (run.length) runs.push(run);
    for (const r of runs) {
      if (r.length < 2) continue;
      ctx.beginPath();
      ctx.moveTo(px(r[0].d), py(minA));
      for (const t of r) ctx.lineTo(px(t.d), py(t.ft));
      ctx.lineTo(px(r[r.length - 1].d), py(minA));
      ctx.closePath();
      ctx.fillStyle = colorWithAlpha(tune('profileTerrainColor'), tune('profileTerrainAlpha'));
      ctx.fill();
    }
  }
  // The plan first, so the line that was actually flown sits on top of it. Dashed, in its
  // own colour: one of these is a measurement and the other is an intention, and a picture
  // that lets them be confused is worse than either alone.
  if (planPts) {
    ctx.save();
    ctx.strokeStyle = tune('profilePlanColor');
    ctx.lineWidth = tune('profilePlanWidthPx');
    ctx.setLineDash([tune('profilePlanDashOnPx'), tune('profilePlanDashOffPx')]);
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(px(planPts[0].d), py(planPts[0].alt));
    for (const pp of planPts) ctx.lineTo(px(pp.d), py(pp.alt));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }
  // Altitude, in runs: a receiver that reported no height leaves a gap rather than a line
  // drawn straight across ground it never measured.
  if (fts.length) {
    ctx.strokeStyle = tune('profileLineColor');
    ctx.lineWidth = tune('profileLineWidthPx');
    ctx.lineJoin = 'round';
    let open = false;
    ctx.beginPath();
    for (const p of samples) {
      if (p.ft == null) { if (open) { ctx.stroke(); open = false; } continue; }
      if (!open) { ctx.beginPath(); ctx.moveTo(px(p.d), py(p.ft)); open = true; continue; }
      ctx.lineTo(px(p.d), py(p.ft));
    }
    if (open) ctx.stroke();
  } else {
    ctx.fillStyle = tune('profileTextColor');
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = tune('profileMessageFontPx') + 'px sans-serif';
    ctx.fillText(S.trackProfileNoAlt || 'No altitude recorded', x + w / 2, y + plotH / 2);
  }
  // Ground speed, on its own scale, as one continuous line: unlike a planned leg this is a
  // measurement every few seconds, so it genuinely varies between samples.
  if (kts.length) {
    const maxV = Math.max.apply(null, kts) * 1.35 + 5;
    const pv = v => baseY - (v / (maxV || 1)) * plotH;
    ctx.strokeStyle = tune('profileSpeedColor');
    ctx.lineWidth = tune('profileSpeedWidthPx');
    ctx.setLineDash([tune('profileSpeedDashOnPx'), tune('profileSpeedDashOffPx')]);
    let open = false;
    for (const p of samples) {
      if (p.kt == null) { if (open) { ctx.stroke(); open = false; } continue; }
      if (!open) { ctx.beginPath(); ctx.moveTo(px(p.d), pv(p.kt)); open = true; continue; }
      ctx.lineTo(px(p.d), pv(p.kt));
    }
    if (open) ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = tune('profileSpeedColor');
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.font = tune('profileFontPx') + 'px sans-serif';
    const vStep = maxV > 240 ? 100 : maxV > 120 ? 50 : 25;
    for (let v = vStep; v < maxV; v += vStep) ctx.fillText(String(v), x + w - tune('profileSpeedLabelInsetPx'), pv(v));
    ctx.textBaseline = 'top';
    ctx.textAlign = 'right';
    ctx.fillText('kt', x + w - tune('profileCaptionInsetPx'), y + tune('profileCaptionInsetPx'));
  }
  if (typeof drawProfileLegend === 'function') {
    drawProfileLegend(ctx, x0, y + tune('profileCaptionInsetPx'), plotW - tune('profileLegendRightInsetPx'), [
      fts.length && { color: tune('profileLineColor'),
        text: planPts ? (S.profileLegendFlown || 'flown') : (S.profileLegendAlt || 'altitude') },
      planPts && { color: tune('profilePlanColor'), dash: [tune('profilePlanDashOnPx'), tune('profilePlanDashOffPx')], width: tune('profilePlanWidthPx'),
        text: S.profileLegendPlanned || 'planned' },
      kts.length && { color: tune('profileSpeedColor'), dash: [tune('profileSpeedDashOnPx'), tune('profileSpeedDashOffPx')], width: tune('profileSpeedWidthPx'),
        text: S.profileLegendGs || 'ground speed' },
      terrainFt.length && { color: tune('profileTerrainColor'), fill: true,
        text: S.profileLegendTerrain || 'terrain' },
    ]);
  }

  // Distance axis: this one has no waypoints to tick, so it is marked at round numbers.
  ctx.textBaseline = 'top';
  ctx.lineWidth = tune('profileGridWidthPx');
  const dSteps = [1, 2, 5, 10, 20, 50, 100];
  const dStep = dSteps.find(st => totalDist / st <= 6) || 200;
  for (let d = 0; d <= totalDist + 0.001; d += dStep) {
    const lx = px(d);
    ctx.strokeStyle = colorWithAlpha(tune('profileGridColor'), tune('profileGridXAlpha'));
    ctx.beginPath(); ctx.moveTo(lx, y); ctx.lineTo(lx, baseY); ctx.stroke();
    ctx.strokeStyle = tune('profileAxisColor');
    ctx.beginPath(); ctx.moveTo(lx, baseY + 0.5); ctx.lineTo(lx, baseY + 0.5 + tune('profileTickLenPx')); ctx.stroke();
    ctx.fillStyle = tune('profileNmTextColor');
    ctx.font = tune('profileFontPx') + 'px sans-serif';
    ctx.textAlign = d === 0 ? 'left' : 'center';
    ctx.fillText(String(Math.round(d)), lx, baseY + tune('profileAxisRow1Px'));
  }
  ctx.fillStyle = tune('profileTimeTextColor');
  ctx.font = tune('profileSmallFontPx') + 'px sans-serif';
  ctx.textAlign = rtl ? 'left' : 'right';
  ctx.fillText('NM', rtl ? x + tune('profileCaptionInsetPx') : x + w - tune('profileCaptionInsetPx'), baseY + tune('profileAxisRow1Px'));
  ctx.restore();
  return true;
}
if (typeof window !== 'undefined') window.drawTrackProfile = drawTrackProfile;

// `opts.route` profiles a route that is not the one on the map -- a saved entry, read out
// of the library and drawn without loading it. `opts.speed` adds the planned speed as a
// second trace on its own axis: altitude says how high, speed says how fast, and together
// they are what the leg was planned to be.
function drawVerticalProfile(ctx, x, y, w, h, opts) {
  if (typeof routeProfile !== 'function') return;
  const o = opts || {};
  const route = o.route || null;
  const srcLegs = (route ? route.legs : state.legs) || [];
  const srcWps = (route ? route.waypoints : state.waypoints) || [];
  // A saved route has no direction filter: every leg of it is the route.
  const visibleIndexes = route
    ? srcLegs.map((_, i) => i)
    : (typeof legDirVisibleIndexes === 'function'
      ? legDirVisibleIndexes() : srcLegs.map((_, i) => i));
  const prof = routeProfile(undefined, visibleIndexes, route || undefined);
  if (!prof.pts.length || prof.totalDist <= 0) return;
  const alts = prof.pts.map(p => p.alt);
  // Terrain first: it decides the vertical scale as much as the plan does. A route planned
  // at 2000 ft over ground that reaches 3000 would otherwise draw a silhouette clipped flat
  // at the top of the strip -- the one case the picture exists to show.
  const terrain = (typeof profileTerrainSamples === 'function') ? profileTerrainSamples(prof, route) : null;
  const terrainFt = terrain ? terrain.filter(t => t.ft != null).map(t => t.ft) : [];
  const msaBuf = (typeof tune === 'function') ? tune('msaBufferFt') : 1000;
  const headroom = (typeof tune === 'function') ? tune('profileHeadroomFt') : 400;
  const topOfTerrain = terrainFt.length ? Math.max.apply(null, terrainFt) + msaBuf + headroom : 0;
  const maxA = Math.max(Math.max.apply(null, alts) * 1.1 + 100, topOfTerrain);
  const minA = Math.min(0, Math.min.apply(null, alts));
  // Reserve a strip at the bottom for the X axis (NM + time per waypoint) and
  // a margin on the left for the altitude (Y) axis labels.
  const axisH = tune('profileAxisHeightPx');
  const yPad = tune('profileYPadPx');
  const plotH = Math.max(10, h - axisH);
  const plotW = Math.max(10, w - yPad);
  const x0 = x + yPad;                 // plot left edge (Y axis sits left of it)
  const baseY = y + plotH;
  // In RTL (Hebrew) the route reads right-to-left, so mirror the distance axis.
  const rtl = document.documentElement && document.documentElement.dir === 'rtl';
  const px = d => rtl ? x0 + plotW - (d / prof.totalDist) * plotW : x0 + (d / prof.totalDist) * plotW;
  const py = a => baseY - ((a - minA) / (maxA - minA || 1)) * plotH;
  ctx.save();
  ctx.fillStyle = tune('profileBgColor');
  ctx.fillRect(x, y, w, h);
  // Altitude (Y) axis: horizontal gridlines + ft labels at "nice" intervals.
  const niceSteps = [100, 200, 500, 1000, 2000, 5000, 10000, 20000];
  const range = maxA - minA;
  const yStep = niceSteps.find(s => range / s <= 5) || 50000;
  ctx.textBaseline = 'middle';
  ctx.font = tune('profileFontPx') + 'px sans-serif';
  for (let a = Math.ceil(minA / yStep) * yStep; a <= maxA; a += yStep) {
    const gy = py(a);
    ctx.strokeStyle = colorWithAlpha(tune('profileGridColor'), tune('profileGridAlpha'));
    ctx.lineWidth = tune('profileGridWidthPx');
    ctx.beginPath(); ctx.moveTo(x0, gy + 0.5); ctx.lineTo(x + w, gy + 0.5); ctx.stroke();
    ctx.fillStyle = tune('profileTextColor');
    ctx.textAlign = 'right';
    ctx.fillText(String(a), x0 - tune('profileLabelGapPx'), gy);
  }
  // Y axis unit caption.
  ctx.fillStyle = tune('profileTextColor');
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('ft', x + tune('profileCaptionInsetPx'), y + tune('profileCaptionInsetPx'));
  // ground line
  ctx.strokeStyle = tune('profileGroundColor');
  ctx.lineWidth = tune('profileGridWidthPx');
  ctx.beginPath(); ctx.moveTo(x0, py(minA) + 0.5); ctx.lineTo(x + w, py(minA) + 0.5); ctx.stroke();
  // Terrain, under everything the plan draws: filled to the baseline, in runs so a gap in
  // coverage stays a gap rather than a straight line across unmeasured ground. The
  // safe-altitude line above it is that terrain plus the same buffer legMsaFt() uses, so the
  // picture and the leg inspector cannot disagree about what is safe.
  if (terrain) {
    const runs = [];
    let run = [];
    for (const t of terrain) {
      if (t.ft == null) { if (run.length) runs.push(run); run = []; continue; }
      run.push(t);
    }
    if (run.length) runs.push(run);
    for (const r of runs) {
      if (r.length < 2) continue;
      ctx.beginPath();
      ctx.moveTo(px(r[0].d), py(minA));
      for (const t of r) ctx.lineTo(px(t.d), py(t.ft));
      ctx.lineTo(px(r[r.length - 1].d), py(minA));
      ctx.closePath();
      ctx.fillStyle = colorWithAlpha(tune('profileTerrainColor'), tune('profileTerrainAlpha'));
      ctx.fill();
      ctx.setLineDash([tune('profileMsaDashOnPx'), tune('profileMsaDashOffPx')]);
      ctx.lineWidth = tune('profileMsaWidthPx');
      ctx.strokeStyle = colorWithAlpha(tune('profileMsaColor'), tune('profileMsaAlpha'));
      ctx.beginPath();
      ctx.moveTo(px(r[0].d), py(r[0].ft + msaBuf));
      for (const t of r) ctx.lineTo(px(t.d), py(t.ft + msaBuf));
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
  // profile polyline + fill
  ctx.beginPath();
  ctx.moveTo(px(prof.pts[0].d), py(prof.pts[0].alt));
  for (const p of prof.pts) ctx.lineTo(px(p.d), py(p.alt));
  ctx.lineTo(px(prof.totalDist), py(minA));
  ctx.lineTo(px(0), py(minA));
  ctx.closePath();
  ctx.fillStyle = colorWithAlpha(tune('profileAreaColor'), tune('profileAreaAlpha'));
  ctx.fill();
  // Legs with no altitude typed are drawn at unknownProfileAltFt. Stroke those
  // segments dashed and caption the strip, so an invented height cannot be read
  // as a flown one — a solid confident line said "we are at 2000" for a route
  // the pilot had not given any altitude at all.
  ctx.strokeStyle = tune('profileLineColor');
  ctx.lineWidth = tune('profileLineWidthPx');
  ctx.lineJoin = 'round';
  // Stroke consecutive same-dash points as ONE path so the joins survive: drawing
  // a segment at a time left butt ends at every TOC kink. A run's dash state is
  // its points' own `assumed`, and the segment BETWEEN two runs is dashed if
  // either side is assumed — that boundary is half invented, so it must not read
  // as measured.
  let runStart = 0;
  const strokeRun = (from, to, dashed) => {
    if (to <= from) return;
    ctx.setLineDash(dashed ? [tune('profileAssumedDashOnPx'), tune('profileAssumedDashOffPx')] : []);
    ctx.beginPath();
    ctx.moveTo(px(prof.pts[from].d), py(prof.pts[from].alt));
    for (let k = from + 1; k <= to; k++) ctx.lineTo(px(prof.pts[k].d), py(prof.pts[k].alt));
    ctx.stroke();
  };
  for (let i = 1; i < prof.pts.length; i++) {
    const changed = !!prof.pts[i].assumed !== !!prof.pts[runStart].assumed;
    if (!changed) continue;
    strokeRun(runStart, i - 1, !!prof.pts[runStart].assumed);
    // The bridging segment: dashed when either end is assumed.
    ctx.setLineDash([tune('profileAssumedDashOnPx'), tune('profileAssumedDashOffPx')]);
    ctx.beginPath();
    ctx.moveTo(px(prof.pts[i - 1].d), py(prof.pts[i - 1].alt));
    ctx.lineTo(px(prof.pts[i].d), py(prof.pts[i].alt));
    ctx.stroke();
    runStart = i;
  }
  strokeRun(runStart, prof.pts.length - 1, !!prof.pts[runStart].assumed);
  ctx.setLineDash([]);
  if (prof.hasAssumed) {
    const note = S.profileAssumedNote
      ? S.profileAssumedNote(Math.round(_unknownProfileAltFt()))
      : 'No altitude set';
    ctx.font = 'bold ' + tune('profileBadgeFontPx') + 'px sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    // A route with no altitude is drawn at the top of the strip, so the caption
    // lands on the very line it is describing — give it a backdrop rather than
    // guessing at a corner that happens to be free.
    const nw = ctx.measureText(note).width;
    // The key runs along the same top band (from the right in an RTL interface, where it met
    // this caption and the two overprinted), so the caption takes the row under it.
    const noteH = tune('profileNoteBgHeightPx');
    const ny = tune('profileLegend') === false ? y : y + noteH + 1;
    ctx.fillStyle = colorWithAlpha(tune('profileBgColor'), tune('profileNoteBgAlpha'));
    ctx.fillRect(x + w - nw - 6, ny + 1, nw + 5, noteH);
    ctx.fillStyle = tune('profileTextColor');
    ctx.fillText(note, x + w - 3, ny + 2);
  }
  // TOC/TOD dots
  const dot = (m, color, label) => {
    let cum = 0;
    for (let i = 0; i < m.leg; i++) cum += prof.legs[i] ? prof.legs[i].dist : 0;
    const d = cum + (prof.legs[m.leg] ? prof.legs[m.leg].dist * m.frac : 0);
    const cx = px(d), cy = py(m.alt);
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.arc(cx, cy, tune('profileTocDotRadiusPx'), 0, 2 * Math.PI); ctx.fill();
    ctx.font = 'bold ' + tune('profileBadgeFontPx') + 'px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(label, cx, cy - tune('profileTocLabelGapPx'));
  };
  for (const t of prof.tocs) dot(t, tune('profileTocColor'), S.toc || 'TOC');

  // Planned speed, on its own scale, as a step: a leg is flown at one speed and changes at
  // the waypoint, so a sloped line between legs would draw an acceleration nobody planned.
  // Dotted and thin, because it is the second question the picture answers -- the altitude
  // trace and the terrain under it stay the first.
  if (o.speed) {
    const kt = [];
    for (let i = 0; i < prof.legs.length; i++) {
      const sourceIndex = prof.wpIndexes && Number.isInteger(prof.wpIndexes[i]) ? prof.wpIndexes[i] : i;
      const v = srcLegs[sourceIndex] && Number(srcLegs[sourceIndex].flightSpeed);
      kt.push(Number.isFinite(v) && v > 0 ? v : null);
    }
    const known = kt.filter(v => v != null);
    if (known.length) {
      const maxV = Math.max.apply(null, known) * 1.15 + 5;
      const pv = v => baseY - (v / (maxV || 1)) * plotH;
      ctx.save();
      ctx.strokeStyle = tune('profileSpeedColor');
      ctx.lineWidth = tune('profileSpeedWidthPx');
      ctx.setLineDash([tune('profileSpeedDashOnPx'), tune('profileSpeedDashOffPx')]);
      let cumD = 0;
      for (let i = 0; i < kt.length; i++) {
        const d0 = cumD;
        cumD += prof.legs[i] ? prof.legs[i].dist : 0;
        if (kt[i] == null) continue;            // a leg with no speed draws no claim
        ctx.beginPath();
        ctx.moveTo(px(d0), pv(kt[i]));
        ctx.lineTo(px(cumD), pv(kt[i]));
        ctx.stroke();
        // The riser to the next leg's speed, so the steps read as one trace.
        if (i + 1 < kt.length && kt[i + 1] != null) {
          ctx.beginPath();
          ctx.moveTo(px(cumD), pv(kt[i]));
          ctx.lineTo(px(cumD), pv(kt[i + 1]));
          ctx.stroke();
        }
      }
      ctx.setLineDash([]);
      // Right-hand axis: a couple of labels only. The trace is a shape to compare against
      // the altitude line, not a number to read off to the knot.
      ctx.textBaseline = 'middle';
      ctx.font = tune('profileFontPx') + 'px sans-serif';
      ctx.textAlign = 'left';
      ctx.fillStyle = tune('profileSpeedColor');
      const vStep = maxV > 240 ? 100 : maxV > 120 ? 50 : 25;
      for (let v = vStep; v < maxV; v += vStep) {
        ctx.fillText(String(v), x + w - tune('profileSpeedLabelInsetPx'), pv(v));
      }
      ctx.textBaseline = 'top';
      ctx.textAlign = 'right';
      ctx.fillText('kt', x + w - tune('profileCaptionInsetPx'), y + tune('profileCaptionInsetPx'));
      ctx.restore();
    }
  }

  // The key, along the top of the plot: the altitude line is the obvious one, the rest are
  // not -- a dashed red line and a dotted amber one are only guesses until they are named.
  if (typeof drawProfileLegend === 'function') {
    drawProfileLegend(ctx, x0, y + tune('profileCaptionInsetPx'), plotW - tune('profileLegendRightInsetPx'), [
      { color: tune('profileLineColor'), text: S.profileLegendAlt || 'altitude' },
      o.speed && { color: tune('profileSpeedColor'), dash: [tune('profileSpeedDashOnPx'), tune('profileSpeedDashOffPx')], width: tune('profileSpeedWidthPx'),
        text: S.profileLegendPlannedSpeed || 'planned speed' },
      terrain && { color: tune('profileMsaColor'), dash: [tune('profileMsaDashOnPx'), tune('profileMsaDashOffPx')], width: tune('profileMsaWidthPx'),
        text: S.profileLegendMsa || 'safe alt' },
      terrain && { color: tune('profileTerrainColor'), fill: true,
        text: S.profileLegendTerrain || 'terrain' },
    ]);
  }

  // X axis: at each waypoint a tick + cumulative NM + cumulative time, plus a
  // short waypoint id, with a faint gridline up through the plot so you can
  // read where each altitude change happens along the course.
  const cum = prof.wpCum || [];
  const tcum = prof.wpTime || [];
  const last = cum.length - 1;
  const gap = last > 0 ? plotW / last : plotW;  // px between adjacent waypoints (ticks span plotW, not full w)
  const wpId = i => {
    const sourceIndex = prof.wpIndexes && Number.isInteger(prof.wpIndexes[i]) ? prof.wpIndexes[i] : i;
    const wp = srcWps[sourceIndex];
    if (!wp) return '';
    return String(wp.code || wp.name || '').slice(0, 4).toUpperCase();
  };
  const fmtT = h => {                            // hours → "7m" or "1:05"
    const m = Math.round((h || 0) * 60);
    return m < 60 ? m + 'm' : Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0');
  };
  ctx.lineWidth = tune('profileGridWidthPx');
  ctx.textBaseline = 'top';
  for (let i = 0; i < cum.length; i++) {
    const lx = px(cum[i]);
    ctx.strokeStyle = colorWithAlpha(tune('profileGridColor'), tune('profileGridXAlpha'));
    ctx.beginPath(); ctx.moveTo(lx, y); ctx.lineTo(lx, baseY); ctx.stroke();
    ctx.strokeStyle = tune('profileAxisColor');
    ctx.beginPath(); ctx.moveTo(lx, baseY + 0.5); ctx.lineTo(lx, baseY + 0.5 + tune('profileTickLenPx')); ctx.stroke();
    ctx.textAlign = i === 0 ? 'left' : i === last ? 'right' : 'center';
    // NM (bright) then cumulative time (dimmer) stacked under the tick.
    ctx.fillStyle = tune('profileNmTextColor');
    ctx.font = tune('profileFontPx') + 'px sans-serif';
    ctx.fillText(String(Math.round(cum[i])), lx, baseY + tune('profileAxisRow1Px'));
    ctx.fillStyle = tune('profileTimeTextColor');
    ctx.font = tune('profileSmallFontPx') + 'px sans-serif';
    ctx.fillText(fmtT(tcum[i]), lx, baseY + tune('profileAxisRow2Px'));
    // Waypoint id (skip when ticks are too tight to avoid overlap).
    if (gap >= tune('profileWpIdMinGapPx')) {
      ctx.fillStyle = tune('profileTextColor');
      ctx.font = tune('profileSmallFontPx') + 'px sans-serif';
      ctx.fillText(wpId(i), lx, baseY + tune('profileAxisRow3Px'));
    }
  }
  // TOC/TOD also get an X-axis tick + NM/time readout in their marker colour,
  // so their along-route position is readable on the axis (not just the dot).
  const markAxis = (m, color) => {
    let dcum = 0;
    for (let k = 0; k < m.leg; k++) dcum += prof.legs[k] ? prof.legs[k].dist : 0;
    const segD = prof.legs[m.leg] ? prof.legs[m.leg].dist : 0;
    const segT = prof.legs[m.leg] ? prof.legs[m.leg].timeH : 0;
    const d = dcum + segD * m.frac;
    const t = (tcum[m.leg] || 0) + segT * m.frac;
    const lx = px(d);
    ctx.strokeStyle = color;
    ctx.lineWidth = tune('profileGridWidthPx');
    ctx.beginPath(); ctx.moveTo(lx, baseY + 0.5); ctx.lineTo(lx, baseY + 0.5 + tune('profileTocTickLenPx')); ctx.stroke();
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.font = tune('profileFontPx') + 'px sans-serif';
    ctx.fillText(String(Math.round(d)), lx, baseY + tune('profileAxisRow1Px'));
    ctx.font = tune('profileSmallFontPx') + 'px sans-serif';
    ctx.fillText(fmtT(t), lx, baseY + tune('profileAxisRow2Px'));
  };
  for (const t of prof.tocs) markAxis(t, tune('profileTocColor'));

  // Axis unit caption.
  ctx.fillStyle = tune('profileTextColor');
  ctx.font = tune('profileSmallFontPx') + 'px sans-serif';
  ctx.textAlign = rtl ? 'left' : 'right';
  ctx.textBaseline = 'bottom';
  ctx.fillText('NM / time', rtl ? x + tune('profileCaptionInsetPx') : x + w - tune('profileCaptionInsetPx'), y + h);
  ctx.restore();
}

// The measure line (ui.js, measureToggle): from the aircraft -- or the first tapped point -- to
// the tapped one, with distance, magnetic bearing and, while moving, the time at the current
// ground speed. Redrawn with every fix (and every glide step), so it follows the aircraft.
function measureEteText(nm, kt) {
  if (!(kt >= 20)) return '';                       // standing still: no time to speak of
  const min = Math.round(nm / kt * 60);
  if (typeof S.measureEte === 'function') return S.measureEte(min, Math.round(kt));
  return (min < 60 ? min + ' min' : Math.floor(min / 60) + ' h ' + String(min % 60).padStart(2, '0'))
    + ' at ' + Math.round(kt) + ' kt';
}
window.measureEteText = measureEteText;
// On screen the label is a DOM box over the map's symbols: painted on the overlay canvas, the
// airfield and waypoint markers sit above it, and zoomed out they piled on and hid it. The PNG
// export draws it on its own canvas, as before.
function measureLabelBox(show) {
  let el = document.getElementById('measure-label');
  if (!show) { if (el) el.hidden = true; return null; }
  if (!el) {
    el = document.createElement('div');
    el.id = 'measure-label';
    el.setAttribute('aria-live', 'polite');
    map.getContainer().appendChild(el);
  }
  el.hidden = false;
  return el;
}
// The part of the line a->b inside the rectangle v ({l, t, r, b}): { t0, t1 } along a->b (0 = a,
// 1 = b), or null when none of it is inside.
function measureClip(a, b, v) {
  const dx = b.x - a.x, dy = b.y - a.y;
  let t0 = 0, t1 = 1;
  for (const [p, q] of [[-dx, a.x - v.l], [dx, v.r - a.x], [-dy, a.y - v.t], [dy, v.b - a.y]]) {
    if (p === 0) { if (q < 0) return null; continue; }
    const r = q / p;
    if (p < 0) t0 = Math.max(t0, r); else t1 = Math.min(t1, r);
    if (t0 > t1) return null;
  }
  return { t0, t1 };
}
window.measureClip = measureClip;   // tests
function drawMeasure() {
  const m = window.measure;
  const onScreen = octx.canvas === overlay;
  if (onScreen) measureLabelBox(false);
  if (onScreen && typeof refreshMeasureControl === 'function') refreshMeasureControl();
  if (!m || !m.on) return;
  // Always from the aircraft (ui.js): no position, nothing drawn -- it returns with the position.
  const live = typeof measureLiveFrom === 'function' ? measureLiveFrom() : null;
  if (!live) return;
  const from = live;
  const to = m.to;
  const dot = (p, r) => { const s = proj(p); octx.beginPath(); octx.arc(s.x, s.y, r, 0, Math.PI * 2); octx.fill(); octx.stroke(); };
  octx.save();
  octx.fillStyle = tune('measureDotFill');
  octx.strokeStyle = tune('measureLineColor');
  octx.lineWidth = tune('measureDotRingWidthPx');
  if (!to) { octx.restore(); return; }
  const a = proj(from), b = proj(to);
  octx.setLineDash([tune('measureDashOnPx'), tune('measureDashOffPx')]);
  octx.lineWidth = tune('measureLineWidthPx');
  octx.beginPath(); octx.moveTo(a.x, a.y); octx.lineTo(b.x, b.y); octx.stroke();
  octx.setLineDash([]);
  octx.lineWidth = tune('measureDotRingWidthPx');
  dot(to, tune('measureDotRadiusPx'));
  const g = geo(from, to);
  const brg = typeof toMagnetic === 'function' ? toMagnetic(g.brg) : Math.round(g.brg);
  const kt = live && typeof gpsLastGS === 'number' ? gpsLastGS : NaN;
  const lines = [(g.dist < 10 ? g.dist.toFixed(1) : Math.round(g.dist)) + ' NM \u00b7 ' + String(brg).padStart(3, '0') + '\u00b0'];
  const ete = live ? measureEteText(g.dist, kt) : '';
  if (ete) lines.push(ete);
  if (to.name) lines.unshift(to.name);
  window.__measureLabel = lines.join(' | ');
  // The label beside the point, on the side away from the line, in the map buttons' dark glass.
  octx.font = 'bold ' + tune('measureLabelFontPx') + 'px system-ui, sans-serif';
  const w = Math.max(...lines.map(t => octx.measureText(t).width)) + 2 * tune('measureLabelPadXPx'), h = lines.length * tune('measureLabelLineHeightPx') + 2 * tune('measureLabelPadYPx');
  // Of the four corners around the point, the first that is on screen and clear of the map
  // buttons (the right-hand column, the edit column) -- preferring the side away from the line.
  const cr = octx.canvas.getBoundingClientRect();
  const box = (r) => ({ l: r.left - cr.left - 6, t: r.top - cr.top - 6, r: r.right - cr.left + 6, b: r.bottom - cr.top + 6 });
  // What of the map is actually seen: the phone's top strip and bottom bar, and the desktop
  // toolbar, sit over the canvas. A label placed under them was hidden -- a line leaving the top
  // of a phone screen put it under the strip.
  const view = { l: 4, t: 4, r: cr.width - 4, b: cr.height - 4 };
  const chrome = ['#deck-strip', '#deck-bar', '#toolbar'].map(sel => document.querySelector(sel))
    .filter(e => e && e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden')
    .map(e => e.getBoundingClientRect()).filter(r => r.width > cr.width / 2);
  for (const r of chrome) {
    if (r.top - cr.top < cr.height / 2) view.t = Math.max(view.t, r.bottom - cr.top + 4);
    else view.b = Math.min(view.b, r.top - cr.top - 4);
  }
  const blocks = [...document.querySelectorAll('.leaflet-control-container .leaflet-control')]
    .filter(e => e.getClientRects().length).map(e => box(e.getBoundingClientRect()));
  const fits = (x, y) => x >= view.l && y >= view.t && x + w <= view.r && y + h <= view.b
    && !blocks.some(k => x < k.r && x + w > k.l && y < k.b && y + h > k.t);
  // At the middle of the part of the line that is seen -- whether or not the end point is in
  // view -- so it sits toward the middle of the screen, not at an edge or on the end dot; where
  // the buttons leave no room there, at the nearest spot along the line that has it. No line
  // in view: no label.
  const seg = measureClip(a, b, { l: view.l + 4, t: view.t + 4, r: view.r - 4, b: view.b - 4 });
  if (!seg) { octx.restore(); return; }
  const right = b.x >= a.x, down = b.y >= a.y;
  const around = (p) => [[right, down], [right, !down], [!right, down], [!right, !down]]
    .map(([rt, dn]) => [rt ? p.x + tune('measureLabelGapXPx') : p.x - tune('measureLabelGapXPx') - w, dn ? p.y + tune('measureLabelGapYPx') : p.y - tune('measureLabelGapYPx') - h]);
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const step = 24 / len;
  const home = (seg.t0 + seg.t1) / 2;
  const ts = [home];
  for (let k = 1; home - k * step >= seg.t0 || home + k * step <= seg.t1; k++) {
    if (home - k * step >= seg.t0) ts.push(home - k * step);
    if (home + k * step <= seg.t1) ts.push(home + k * step);
  }
  let pick = null, first = null;
  for (const t of ts) {
    const tries = around({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    if (!first) first = tries[0];
    pick = tries.find(([tx, ty]) => fits(tx, ty));
    if (pick) break;
  }
  pick = pick || first;
  const x = Math.max(view.l, Math.min(view.r - w, pick[0])), y = Math.max(view.t, Math.min(view.b - h, pick[1]));
  if (onScreen) {
    const el = measureLabelBox(true), mr = map.getContainer().getBoundingClientRect();
    el.replaceChildren(...lines.map(t => { const d = document.createElement('div'); d.dir = 'auto'; d.textContent = t; return d; }));
    Object.assign(el.style, { left: Math.round(x + cr.left - mr.left) + 'px', top: Math.round(y + cr.top - mr.top) + 'px',
      minWidth: Math.round(w) + 'px', background: tune('measureLabelBg'), color: tune('measureLabelText') });
    octx.restore();
    return;
  }
  octx.fillStyle = tune('measureLabelBg');
  octx.beginPath();
  if (octx.roundRect) octx.roundRect(x, y, w, h, 8); else octx.rect(x, y, w, h);
  octx.fill();
  octx.fillStyle = tune('measureLabelText');
  // Text placed from the same tunables the box above is sized from (padding, line height).
  // It was written as +8 / +6 / 17 px, so a gist that changed the font, line height or padding
  // grew the box while the exported lines stayed put -- overflowing it or bunched in a corner.
  octx.textBaseline = 'middle';
  const padX = tune('measureLabelPadXPx'), padY = tune('measureLabelPadYPx');
  const lineH = tune('measureLabelLineHeightPx');
  // Each line in its own direction: the canvas takes the page's (rtl in Hebrew), which turned
  // "16 NM · 131°" into "NM · 131° 16". Numbers read left to right; a Hebrew line from the right.
  lines.forEach((t, i) => {
    const he = /[\u0590-\u05FF]/.test(t);
    octx.direction = he ? 'rtl' : 'ltr';
    octx.textAlign = he ? 'right' : 'left';
    octx.fillText(t, he ? x + w - padX : x + padX, y + padY + (i + 0.5) * lineH);
  });
  octx.restore();
}
function draw() {
  // Import and startup both render only after their complete route state is installed.
  pruneTurnCommChangeNotes();
  // Reclaims the legend's screen space on a phone while a position source is live
  // (recording, live location, or a connected simulator) -- reported live as "legend
  // should be hidden, to make screen place". Kept in sync here (every redraw, which
  // already runs on essentially every state change) rather than threaded through each
  // of the six start/stop functions individually, so an early-return or a failed
  // registration can't leave it stuck in the wrong state. The actual hiding is CSS,
  // scoped to mobile widths only (see .gps-tracking-active .map-legend in style.css) --
  // desktop has room for both.
  if (typeof document !== 'undefined' && typeof gpsMapLocked === 'function') {
    document.body.classList.toggle('gps-tracking-active', gpsMapLocked());
  }
  octx.clearRect(0, 0, vw(), vh());
  // Ground colouring first: it is the chart's own backdrop, so everything else -- airspace,
  // the route, the overlays -- draws on top of it rather than being tinted by it.
  if (window.showMsa) { drawTerrainTint(); drawTerrainWarnings(); }
  drawAirspace();               // AIP airspace (P/R/TMA) under everything else
  if (typeof drawAirways === 'function') drawAirways();   // AIP ATS routes (airways.js, deferred)
  drawAreas();                  // airspace bubbles under the waypoints
  if (showLsaBubbles) drawActivitySites();   // drop zones and launch points, with the bubbles
  // Review overlay (?graphlegs=1): under the waypoints and the route, so it never hides
  // what a pilot is actually looking at even with every segment drawn.
  if (typeof drawGraphLegs === 'function') drawGraphLegs();
  drawNavWaypoints();
  // Review overlay (?hotspots=1): which points the app considers junctions, on the whole
  // chart rather than only where a route happens to pass. Above the nav dots it rings, below
  // everything a pilot actually flies.
  if (typeof drawHotspotOverlay === 'function') drawHotspotOverlay();
  drawReportingBadges();
  drawCommChangeRings();
  drawAirfields();
  // Surface-wind barbs sit on top of the airfield triangles they belong to.
  if (typeof drawSurfaceWx === 'function') drawSurfaceWx();
  if (typeof drawAirfieldWind === 'function') drawAirfieldWind();
  if (typeof drawAirfieldCeiling === 'function') drawAirfieldCeiling();
  drawVors();
  drawVorCourseHere();   // a spot's course to / from a station (right-click menu), while its panel is open
  drawVorCourses();   // the pilot's courses out of a station: shown whether or not the stations are
  if (window.showNotam && Array.isArray(notams) && notams.length) drawNotams();
  if (window.showAirmet && typeof activeAirmets === 'function' && activeAirmets().length) drawAirmets();
  if (window.showSigmet && typeof activeSigmets === 'function' && activeSigmets().length) drawSigmets();
  // The edit column's hide-route toggle (window.routeHidden): skip everything the pilot drew --
  // legs, waypoint discs, notes and the labels/kites those draws queue -- for a clean look at the
  // chart underneath. The chart, airspace and overlays above stay. A transient peek, not persisted.
  if (!window.routeHidden) {
    // Clear of the discs: no line runs through a waypoint under its name (asked: "waypoint
    // circle should not show any lines inside, any waypoint").
    withWaypointDiscsClear(() => {
      drawLegs();
      drawClosedLegs();   // over the route line, under the waypoint discs
      drawConnectorLines();
      drawConnectorDraft();
    });
    drawWaypoints();
    drawVorFixLines();   // the CAAI radial/DME arrow at each waypoint, outside its disc
    // After the route and its discs, not before: drawn underneath, the line ran straight through
    // the marker and a route shorter than the lead time hid it completely under the departure
    // waypoint -- reported as "I still don't see the ATIS marker".
    if (typeof drawAtisMarker === 'function') drawAtisMarker();
    // NOTAM airport count badges on top of waypoints so a route waypoint on the
    // field doesn't cover them (and they stay clickable).
    if (window.showNotam && Array.isArray(notams) && notams.length) drawNotamAirportMarkers();
    drawNotes();
    drawAipRadioCallouts();
    if (typeof refreshFreqArrowPanel === 'function') refreshFreqArrowPanel();
    drawConnectorHandles();   // over the waypoint discs an end may sit on
  }
  flushKites();      // both kinds of kite, above the callouts -- see queueKite
  if (window.showProfile) drawProfileMarkers();
  if (typeof drawTracks === 'function') drawTracks();       // saved-track overlays (flown lines)
  if (typeof drawGpsTrack === 'function') drawGpsTrack();   // GPS breadcrumb + own-ship (recording or live location)
  if (!gpsRecording && !gpsLiveOn && simOn && simAircraft) drawOwnShip(simAircraft, simAircraft.hdg, simAircraft.ias);  // sim own-ship
  // The tour's sample aircraft (tour.js lineSpot): only while "Show the tour" previews the
  // in-flight controls with no position of its own, so its heading-line step has a line to show.
  else if (!gpsRecording && !gpsLiveOn && window.__tourDemoOwn && document.body.classList.contains('tour-live-preview')) {
    drawOwnShip(window.__tourDemoOwn, window.__tourDemoOwn.hdg, window.__tourDemoOwn.gs);
  }
  drawMeasure();
  // A follower gets the same dashed 2/5/10 NM predictor as an own-ship. Do not reuse the
  // own-ship's remembered heading when a remote fix omits track: silence is safer than a
  // confident line pointing in a different aircraft's direction.
  if (window.NavAid && NavAid.followMe && typeof NavAid.followMe.viewerFix === 'function') {
    const followed = NavAid.followMe.viewerFix();
    if (followed) {
      const watching = typeof NavAid.followMe.watching === 'function'
        ? NavAid.followMe.watching() : null;
      drawHeadingLine(followed, followed.trk, followed.kt, {
        noFallback: true,
        trackKey: 'follow:' + ((watching && watching.id) || 'viewer'),
        sampleTime: followed.t,
        receivedAt: watching && watching.at,
      });
    }
  }
  drawInfo();
  drawPageFrame();
  drawPlanCard();          // flight-plan card placed for PNG export
  // Keep the Flight Plan modal live with the route. The hook is null
  // when the modal isn't open, or after refresh detects a structural change
  // and closes it.
  if (refreshFlightPlan) refreshFlightPlan();
  // Keep the open print panel's route-gated "Place flight plan" checkbox live.
  if (typeof updateExportPlanCb === 'function') updateExportPlanCb();
  // Skip persist during a PNG export. The export modal flips overlay
  // toggles for the preview render, then restores them; without this guard
  // the debounced persist() would write the preview-state mutation to
  // localStorage if the user reopened the modal mid-export.
  if (!NavAid.exporting) persist();
}

// --- SIGMET hazard overlay (active international SIGMETs) ------------
// A scheduled GitHub Action fetches the NOAA AWC isigmet feed, filters it to
// the Israel region, and publishes sigmet.json to the `sigmet-data` branch
// for this static app to read directly. Same-origin data/sigmet.json is the
// offline / first-run fallback.
const SIGMET_URL =
  'https://raw.githubusercontent.com/msupino/NavigationApp/sigmet-data/sigmet.json';
// Israeli AIRMETs (Tel Aviv FIR mountain obscuration, IFR, surface wind) come from the IMS,
// which NOAA's SIGMET feed does not carry. A scheduled Action copies them to the
// `airmet-data` branch, exactly as the SIGMET and IMS-chart feeds are. data/airmet.json is
// the offline / first-run fallback.
const AIRMET_URL =
  'https://raw.githubusercontent.com/msupino/NavigationApp/airmet-data/airmet.json';
let airmets = null;
let airmetMeta = null;
// Declared here, beside the loader that writes it; read elsewhere as window.sigmetMeta.
let sigmetMeta = null;
window.airmets = airmets;
// NOTAMs: the hourly "Update NOTAMs" Action fetches the Israel Airports Authority's NOTAMs for
// the Israel FIR (LLLL) through a relay, normalises geometry (app/notam-iaa.js), and publishes
// notam.json to the `notam-data` branch. That is what a browser reads. The apps ask IAA
// directly first (NavAidNotamIaa.fetchIaaDirect, native HTTP from the pilot's connection) and
// read notam.json only when IAA does not answer. data/notam.json is the offline / first-run
// fallback for both.
const NOTAM_URL =
  'https://raw.githubusercontent.com/msupino/NavigationApp/notam-data/notam.json';
async function loadNotam(force) {
  if (notams !== null && !force) return notams;
  const parse = d => {
    notamMeta = { generatedAt: (d && d.generatedAt) || null, source: (d && d.source) || null };
    return Array.isArray(d && d.notams) ? d.notams.filter(n => n && n.id) : [];
  };
  const iaa = typeof window !== 'undefined' && window.NavAidNotamIaa;
  if (iaa && iaa.usable()) {
    try {
      notams = parse(await iaa.fetchIaaDirect());
      return notams;
    } catch (e) {
      console.warn('IAA NOTAMs directly failed; reading notam.json:', e && e.message);
    }
  }
  try {
    const res = await fetch(NOTAM_URL, { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    notams = parse(await res.json());
    return notams;
  } catch (e) {
    // A REFRESH of data we already hold must never downgrade it: the bundled data/notam.json
    // is an offline snapshot for first load, and [] is "no NOTAMs at all". Falling back to
    // either on a mid-flight re-poll (flaky link, raw.githubusercontent timeout) would replace
    // live hazards with stale or empty ones. Keep the last-good set and try again next poll.
    if (notams !== null) return notams;
    try {
      const res2 = await fetch('data/notam.json');
      notams = parse(await res2.json());
    } catch (e2) {
      notams = [];
      notamMeta = { generatedAt: null };
    }
    return notams;
  }
}
// Israel international border arcs (per neighbour), used to geocode prose
// "border buffer" NOTAMs ("FM LEBANON BOUNDARY TO 8KM SB") that carry no
// coordinates. The source NOTAM defines the area verbally against a national
// border, so we trace the border ourselves and offset it inland. Planning
// aid only; not survey-accurate.
async function loadNotamBorders() {
  if (notamBorders !== null) return notamBorders;
  try {
    const res = await fetch('data/notam-borders.json');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const d = await res.json();
    notamBorders = (d && d.borders) || {};
  } catch (e) {
    console.warn('Failed to load NOTAM borders:', e);
    notamBorders = {};
  }
  return notamBorders;
}
// Build a closed buffer polygon by offsetting a border arc inland (toward the
// Israel interior) by km. A border NOTAM is published as a line, and what it restricts is
// the strip beside it, so the polygon is ours to construct from the published arc.
const NOTAM_BORDER_INTERIOR = [31.4, 34.9];     // reference point inside Israel
const NOTAM_BORDER_SIMPLIFY_KM = 1.5;           // follow the border closely; small enough that the inland offset rarely self-folds
function notamKmBetween(p, q) {
  const latr = (p[0] + q[0]) / 2 * Math.PI / 180;
  return Math.hypot((q[0] - p[0]) * 110.57, (q[1] - p[1]) * 111.32 * Math.cos(latr));
}
function notamPerpKm(p, a, b) {                  // point→segment distance in km
  const kx = 111.32 * Math.cos(p[0] * Math.PI / 180), ky = 110.57;
  const ax = a[1] * kx, ay = a[0] * ky, bx = b[1] * kx, by = b[0] * ky, px = p[1] * kx, py = p[0] * ky;
  const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
  const t = L ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
// Ramer–Douglas–Peucker: a 6–8km buffer offset on a noisy border self-folds at
// every sub-buffer wiggle. Simplifying the arc first keeps the shape but removes
// the kinks that produce spikes.
function notamSimplify(pts, tolKm) {
  if (pts.length < 3) return pts.slice();
  let dmax = 0, idx = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = notamPerpKm(pts[i], pts[0], pts[pts.length - 1]);
    if (d > dmax) { dmax = d; idx = i; }
  }
  if (dmax > tolKm) {
    const l = notamSimplify(pts.slice(0, idx + 1), tolKm);
    const r = notamSimplify(pts.slice(idx), tolKm);
    return l.slice(0, -1).concat(r);
  }
  return [pts[0], pts[pts.length - 1]];
}
// Remove self-intersection loops from a ring. A one-sided inland buffer self-folds where the
// border salient is narrower than the offset (the Hermon spike, the Eilat convergence): the
// offset edge crosses itself and draws an arrow/triangle. At each crossing, splice in the
// crossing point and keep the larger-area sub-ring (the main strip), dropping the small spike
// loop. Planar km space (x = lng·cos(refLat), y = lat) is accurate enough at these extents.
function notamRingCross(p1, p2, p3, p4) {
  const d1x = p2[0] - p1[0], d1y = p2[1] - p1[1], d2x = p4[0] - p3[0], d2y = p4[1] - p3[1];
  const den = d1x * d2y - d1y * d2x;
  if (Math.abs(den) < 1e-12) return null;
  const t = ((p3[0] - p1[0]) * d2y - (p3[1] - p1[1]) * d2x) / den;
  const u = ((p3[0] - p1[0]) * d1y - (p3[1] - p1[1]) * d1x) / den;
  if (t > 1e-9 && t < 1 - 1e-9 && u > 1e-9 && u < 1 - 1e-9) return [p1[0] + t * d1x, p1[1] + t * d1y];
  return null;
}
function notamDeloop(ring) {
  if (!Array.isArray(ring) || ring.length < 4) return ring;
  const refLat = ring.reduce((a, p) => a + p[0], 0) / ring.length;
  const kx = 111.32 * Math.cos(refLat * Math.PI / 180) || 1e-6;
  let xy = ring.map(p => [p[1] * kx, p[0] * 110.57]);          // [x, y] km
  const area = r => { let a = 0; for (let k = 0; k < r.length - 1; k++) a += r[k][0] * r[k + 1][1] - r[k + 1][0] * r[k][1]; return Math.abs(a) / 2; };
  let guard = 0;
  while (guard++ < 4000) {
    const n = xy.length - 1; let hit = null;
    for (let i = 0; i < n && !hit; i++) {
      for (let j = i + 2; j < n; j++) {
        if (i === 0 && j === n - 1) continue;                   // shared closing vertex, not a crossing
        const ip = notamRingCross(xy[i], xy[i + 1], xy[j], xy[j + 1]);
        if (ip) { hit = [i, j, ip]; break; }
      }
    }
    if (!hit) break;
    const [i, j, ip] = hit;
    const inner = [ip].concat(xy.slice(i + 1, j + 1)); inner.push(ip);
    const outer = xy.slice(0, i + 1).concat([ip], xy.slice(j + 1));
    xy = area(outer) >= area(inner) ? outer : inner;
  }
  return xy.map(q => [q[1] / 110.57, q[0] / kx]);
}
function notamBorderBuffer(arc, km) {
  if (!Array.isArray(arc) || arc.length < 2 || !(km > 0)) return null;
  // Drop near-duplicate vertices (zero-length tangents), then simplify.
  const dedup = [arc[0]];
  for (let i = 1; i < arc.length; i++) if (notamKmBetween(dedup[dedup.length - 1], arc[i]) > 0.05) dedup.push(arc[i]);
  arc = notamSimplify(dedup, NOTAM_BORDER_SIMPLIFY_KM);
  if (arc.length < 2) return null;
  // Unit normals with CONSISTENT handedness (left of travel). Deciding inland
  // per-vertex against a far reference flips the side on wiggly borders and
  // self-intersects; instead pick one global side for the whole arc.
  const norm = [];
  let vote = 0;
  for (let i = 0; i < arc.length; i++) {
    const la = arc[i][0], ln = arc[i][1];
    const a = arc[Math.max(0, i - 1)], b = arc[Math.min(arc.length - 1, i + 1)];
    const cosl = Math.cos(la * Math.PI / 180) || 1e-6;
    const tlat = b[0] - a[0], tlng = (b[1] - a[1]) * cosl;
    const L = Math.hypot(tlat, tlng) || 1;
    const nlat = -tlng / L, nlng = tlat / L;     // rotate tangent +90° (fixed handedness)
    norm.push([nlat, nlng, cosl]);
    // accumulate which side points inland (toward the interior reference)
    vote += nlat * (NOTAM_BORDER_INTERIOR[0] - la) + nlng * (NOTAM_BORDER_INTERIOR[1] - ln) * cosl;
  }
  const s = vote >= 0 ? 1 : -1;                   // single inland side for the arc
  const off = [];
  for (let i = 0; i < arc.length; i++) {
    const [nlat, nlng, cosl] = norm[i];
    const dlat = km / 110.57, dlng = km / (111.32 * cosl);
    off.push([arc[i][0] + s * nlat * dlat, arc[i][1] + s * nlng * dlng]);
  }
  const ring = arc.concat(off.reverse());
  ring.push(arc[0]);
  return notamDeloop(ring);
}
// Parse a prose border NOTAM → buffer polygon. Matches e.g.
// "FM LEBANON BOUNDRAY TO 8KM SB" (BOUNDRAY is the source's spelling).
const NOTAM_BORDER_RE = /\b(LEBANON|SYRIA|EGYPT|JORDAN)\b\s+BOUND\w*\s+TO\s+(\d+(?:\.\d+)?)\s*KM/i;
function notamBorderArea(n) {
  if (!n || n.geom || !notamBorders) return null;
  const m = NOTAM_BORDER_RE.exec(String(n.text || ''));
  if (!m) return null;
  const arcs = notamBorders[m[1].toUpperCase()];
  if (!Array.isArray(arcs) || !arcs.length) return null;
  // Largest arc covers the main border stretch (some borders are split by
  // the West Bank / Dead Sea into several arcs).
  let arc = arcs[0];
  for (const a of arcs) if (a.length > arc.length) arc = a;
  const ring = notamBorderBuffer(arc, parseFloat(m[2]));
  return ring ? { type: 'polygon', coords: ring, _border: m[1].toUpperCase() } : null;
}
function buildNotamBorderAreas() {
  if (!Array.isArray(notams) || !notamBorders) return;
  for (const n of notams) {
    if (!n || n.geom) continue;
    const g = notamBorderArea(n);
    if (g) n.geom = g;
  }
}
async function loadSigmets(force) {
  if (sigmets !== null && !force) return sigmets;
  const parse = d => {
    const list = Array.isArray(d && d.sigmets) ? d.sigmets : [];
    sigmetMeta = { generatedAt: (d && d.generatedAt) || null };
    window.sigmetMeta = sigmetMeta;
    return list.filter(s => s && Array.isArray(s.coords));
  };
  try {
    const res = await fetch(SIGMET_URL, { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    sigmets = parse(await res.json());
    return sigmets;
  } catch (e) {
    if (sigmets !== null) return sigmets;    // refresh failed -> keep last-good (see loadNotam)
    try {
      const res2 = await fetch('data/sigmet.json');
      sigmets = parse(await res2.json());
    } catch (e2) {
      console.warn('Failed to load SIGMETs:', e, e2);
      sigmets = [];
      sigmetMeta = { generatedAt: null };
      window.sigmetMeta = sigmetMeta;
    }
    return sigmets;
  }
}
// SIGMET validity comes from NOAA as UNIX SECONDS (not an ISO string like the AIRMET's),
// so it is compared in that unit. Same rule: outside [from, to] it is not in force. A
// missing bound is open. Used to gate the SIGMET list button and the decoded list, so a
// SIGMET that has aged out of force -- but still sits in a not-yet-refreshed sigmet.json --
// is not offered as if current.
function sigmetActive(s, now) {
  const t = Number.isFinite(now) ? now : Date.now();
  // NOAA uses 0 for an absent bound; treat any non-positive value as open, not epoch.
  const from = (s && s.validFrom > 0) ? s.validFrom * 1000 : NaN;
  const to = (s && s.validTo > 0) ? s.validTo * 1000 : NaN;
  if (Number.isFinite(from) && t < from) return false;
  if (Number.isFinite(to) && t > to) return false;
  return true;
}
window.sigmetActive = sigmetActive;
function activeSigmets() {
  // The look-ahead time, like NOTAM and AIRMET: with the slider forward, a SIGMET that has
  // expired by then is neither drawn nor counted. It stayed on live "now" while the other two
  // hazard layers moved. null view time = live.
  const now = notamViewNow();
  return Array.isArray(sigmets) ? sigmets.filter(s => sigmetActive(s, now)) : [];
}
window.activeSigmets = activeSigmets;

// "Anything in the look-ahead?" -- whether a hazard feed has something in force at any time from
// now to the end of the look-ahead slider's range (24 h). The SIGMET / AIRMET / NOTAM controls dim
// when it has nothing: an empty list is not worth opening, and a layer that would draw nothing at
// every slider position is not worth looking at. Measured from live now, not the scrubbed time.
function hazardLookaheadEnd() {
  const el = document.getElementById('lookahead-time');
  const hr = el ? Number(el.max) : NaN;
  return Date.now() + (Number.isFinite(hr) && hr > 0 ? hr : 24) * 3600e3;
}
// from / to in ms; NaN = an open bound.
function inLookahead(from, to) {
  const now = Date.now(), end = hazardLookaheadEnd();
  return !(Number.isFinite(from) && from > end) && !(Number.isFinite(to) && to < now);
}
function sigmetsInLookahead() {
  return Array.isArray(sigmets) ? sigmets.filter(s => inLookahead(
    s && s.validFrom > 0 ? s.validFrom * 1000 : NaN, s && s.validTo > 0 ? s.validTo * 1000 : NaN)) : [];
}
window.sigmetsInLookahead = sigmetsInLookahead;

function drawSigmets() {
  octx.save();
  // Active ones whose polygon is usable (metAreaLatLngs); a SIGMET given only as a line or a
  // whole FIR has no area to draw and is read from the list.
  for (const s of activeSigmets()) {
    if (typeof metAreaLatLngs === 'function' && !metAreaLatLngs(s)) continue;
    const pts = (s.coords || [])
      .filter(c => Array.isArray(c) && c.length === 2 &&
                   Number.isFinite(c[0]) && Number.isFinite(c[1]))
      .map(c => proj({ lat: c[0], lng: c[1] }));
    if (pts.length < 3) continue;
    const col = sigmetHazardColor(s.hazard);
    octx.beginPath();
    octx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) octx.lineTo(pts[i].x, pts[i].y);
    octx.closePath();
    octx.fillStyle = colorWithAlpha(col, tune('sigmetFillAlpha'));
    octx.fill();
    octx.setLineDash([tune('sigmetDashOnPx'), tune('sigmetDashOffPx')]);
    octx.lineWidth = tune('sigmetLineWidthPx') + metFlashWidth(s);
    octx.strokeStyle = col;
    octx.stroke();
    octx.setLineDash([]);
    let cx = 0, cy = 0;
    for (const p of pts) { cx += p.x; cy += p.y; }
    cx /= pts.length; cy /= pts.length;
    const label = (String(s.hazard || '') +
                   (s.qualifier ? ' ' + s.qualifier : '')).trim();
    if (label) {
      octx.font = 'bold ' + mapTextPx('sigmetLabelFontPx') + 'px sans-serif';
      octx.textAlign = 'center';
      octx.lineWidth = tune('metLabelHaloWidthPx');
      octx.strokeStyle = colorWithAlpha(tune('overlayLabelHaloColor'), tune('metLabelHaloAlpha'));
      octx.strokeText(label, cx, cy);
      octx.fillStyle = col;
      octx.fillText(label, cx, cy);
    }
  }
  octx.textAlign = 'left';
  octx.restore();
}

// --- AIRMETs (IMS Tel Aviv FIR area hazards) --------------------------------
async function loadAirmets(force) {
  if (airmets !== null && !force) return airmets;
  const parse = d => {
    const list = Array.isArray(d && d.airmets) ? d.airmets : [];
    airmetMeta = { generatedAt: (d && d.generatedAt) || null };
    window.airmetMeta = airmetMeta;
    // The IMS feed carries the per-aerodrome AD/WS warnings in the same file.
    window.airfieldWarnings = (d && d.airfieldWarnings && typeof d.airfieldWarnings === 'object')
      ? d.airfieldWarnings : {};
    return list.filter(a => a && Array.isArray(a.coords));
  };
  try {
    const res = await fetch(AIRMET_URL, { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    airmets = parse(await res.json());
  } catch (e) {
    // Refresh failed -> keep last-good (see loadNotam). Re-publish it so window.airmets is
    // never left out of step with the module-local list this early return skips past.
    if (airmets !== null) { window.airmets = airmets; return airmets; }
    try {
      const res2 = await fetch('data/airmet.json');
      airmets = parse(await res2.json());
    } catch (e2) {
      airmets = [];
      airmetMeta = { generatedAt: null };
    }
  }
  window.airmets = airmets;
  return airmets;
}
window.loadAirmets = loadAirmets;

// The AD/WS (aerodrome / wind-shear) warnings in force for one field, by ICAO. An expired
// warning is not a current one: past validTo it is history, before validFrom it has not
// started, a missing bound is open. Self-contained so the airfield panel does not depend on
// the AIRMET layer's own validity helper.
function airfieldWarningInForce(w, now) {
  const t = Number.isFinite(now) ? now : Date.now();
  const from = w && w.validFrom ? Date.parse(w.validFrom) : NaN;
  const to = w && w.validTo ? Date.parse(w.validTo) : NaN;
  if (Number.isFinite(from) && t < from) return false;
  if (Number.isFinite(to) && t > to) return false;
  return true;
}
function airfieldWarningsFor(icao) {
  const all = (window.airfieldWarnings && window.airfieldWarnings[String(icao || '').toUpperCase()]) || [];
  return all.filter(w => airfieldWarningInForce(w));
}
window.airfieldWarningsFor = airfieldWarningsFor;

// The look-ahead time the timeline slider scrubs to, shared by every time-filtered hazard
// layer (AIRMET map/hit-test/count/list and NOTAM). null (slider at live) means "now".
// One definition keeps the layers in lockstep: change the look-ahead semantics here once,
// not in three inline copies that could silently diverge.
function notamViewNow() {
  return Number.isFinite(window.notamViewTime) ? window.notamViewTime : Date.now();
}
window.notamViewNow = notamViewNow;

// Which AIRMET areas contain a tapped point, smallest first -- so a tap opens the tightest
// hazard when they overlap. Mirrors airspaceAtLatLng.
// Which drawn SIGMET areas contain a tapped point, smallest first -- the SIGMET twin of
// airmetsAtLatLng (only the ones the layer draws: active, with a usable polygon).
function sigmetsAtLatLng(latlng) {
  if (!window.showSigmet || !latlng || typeof activeSigmets !== 'function') return [];
  const pt = proj(latlng);
  const out = [];
  for (const s of activeSigmets()) {
    const area = typeof metAreaLatLngs === 'function' ? metAreaLatLngs(s) : null;
    if (!area) continue;
    const poly = area.map(c => proj({ lat: c[0], lng: c[1] }));
    if (!notamPointInPoly(pt, poly)) continue;
    let a2 = 0;
    for (let j = 0; j < poly.length; j++) {
      const q = poly[(j + 1) % poly.length];
      a2 += poly[j].x * q.y - q.x * poly[j].y;
    }
    out.push({ s, size: Math.abs(a2) });
  }
  out.sort((x, y) => x.size - y.size);
  return out.map(h => h.s);
}
window.sigmetsAtLatLng = sigmetsAtLatLng;
function airmetsAtLatLng(latlng) {
  if (!window.showAirmet || !Array.isArray(airmets) || !airmets.length || !latlng) return [];
  const pt = proj(latlng);
  const out = [];
  const viewNow = notamViewNow();
  for (let i = 0; i < airmets.length; i++) {
    if (!airmetActive(airmets[i], viewNow)) continue;
    const poly = (airmets[i].coords || []).map(c => proj({ lat: c[0], lng: c[1] }));
    if (poly.length < 3 || !notamPointInPoly(pt, poly)) continue;
    let a2 = 0;
    for (let j = 0; j < poly.length; j++) {
      const q = poly[(j + 1) % poly.length];
      a2 += poly[j].x * q.y - q.x * poly[j].y;
    }
    out.push({ index: i, size: Math.abs(a2) });
  }
  out.sort((x, y) => x.size - y.size);
  return out.map(h => h.index);
}
window.airmetsAtLatLng = airmetsAtLatLng;

// AIRMETs are advisory, lower-severity than SIGMETs, and they all share one look here: a
// single tunable colour rather than the SIGMET per-hazard palette. The hazard word still
// labels each area, so an MT OBSC reads differently from an IFR without needing its own hue.
function airmetColor() {
  return (typeof tune === 'function' && tune('airmetColor')) || '#6b8e23';
}
// An AIRMET is only drawn while it is in force: past its validTo it is history, before its
// validFrom it has not started. The feed republishes on a cron, so airmet.json can still
// carry one that has just expired -- and a long-open tab would otherwise keep drawing it.
// Filtering here (as the NOTAM layer filters by its active window) means an expired area
// drops on the next redraw without waiting for the feed or a reload. A missing bound is open.
function airmetActive(a, now) {
  const t = Number.isFinite(now) ? now : Date.now();
  const from = a && a.validFrom ? Date.parse(a.validFrom) : NaN;
  const to = a && a.validTo ? Date.parse(a.validTo) : NaN;
  if (Number.isFinite(from) && t < from) return false;
  if (Number.isFinite(to) && t > to) return false;
  return true;
}
window.airmetActive = airmetActive;
// The active AIRMETs right now -- what the map, the hit-test, the count and the list all use.
// A SIGMET / AIRMET picked from its list is framed and flashed, as a NOTAM is: its outline
// pulses wider for a few seconds so the eye finds it among the rest.
let metFlash = null, metFlashRAF = 0;
const MET_FLASH_MS = 2600;
function flashMetArea(w, kind) {
  metFlash = { w, kind, start: performance.now() };
  if (metFlashRAF) cancelAnimationFrame(metFlashRAF);
  const step = () => {
    draw();
    if (metFlash && performance.now() - metFlash.start < MET_FLASH_MS) metFlashRAF = requestAnimationFrame(step);
    else { metFlash = null; metFlashRAF = 0; draw(); }
  };
  metFlashRAF = requestAnimationFrame(step);
}
window.flashMetArea = flashMetArea;
function metFlashWidth(w) {
  if (!metFlash || metFlash.w !== w) return 0;
  const t = (performance.now() - metFlash.start) / 400;
  return 3 + 3 * Math.abs(Math.sin(t * Math.PI));
}
function activeAirmets() {
  // Same look-ahead time the NOTAM layer scrubs to: with the timeline slider forward, an
  // AIRMET past its validTo drops out, exactly as a NOTAM does. null = live "now".
  const now = notamViewNow();
  return Array.isArray(window.airmets) ? window.airmets.filter(a => airmetActive(a, now)) : [];
}
window.activeAirmets = activeAirmets;
function airmetsInLookahead() {
  return Array.isArray(window.airmets) ? window.airmets.filter(a => inLookahead(
    a && a.validFrom ? Date.parse(a.validFrom) : NaN, a && a.validTo ? Date.parse(a.validTo) : NaN)) : [];
}
window.airmetsInLookahead = airmetsInLookahead;

function drawAirmets() {
  const active = activeAirmets();
  if (!active.length) return;
  octx.save();
  const col = airmetColor();
  for (const a of active) {
    const pts = (a.coords || [])
      .filter(c => Array.isArray(c) && c.length === 2 && Number.isFinite(c[0]) && Number.isFinite(c[1]))
      .map(c => proj({ lat: c[0], lng: c[1] }));
    if (pts.length < 3) continue;
    octx.beginPath();
    octx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) octx.lineTo(pts[i].x, pts[i].y);
    octx.closePath();
    octx.fillStyle = colorWithAlpha(col, tune('sigmetFillAlpha'));
    octx.fill();
    // Dotted, to read as distinct from the SIGMET dashes on the same map.
    octx.setLineDash([tune('airmetDotPx'), tune('sigmetDashOffPx')]);
    octx.lineWidth = tune('sigmetLineWidthPx') + metFlashWidth(a);
    octx.strokeStyle = col;
    octx.stroke();
    octx.setLineDash([]);
    let cx = 0, cy = 0;
    for (const p of pts) { cx += p.x; cy += p.y; }
    cx /= pts.length; cy /= pts.length;
    const label = String(a.hazard || 'AIRMET').trim();
    if (label) {
      octx.font = 'bold ' + mapTextPx('sigmetLabelFontPx') + 'px sans-serif';
      octx.textAlign = 'center';
      octx.lineWidth = tune('metLabelHaloWidthPx');
      octx.strokeStyle = colorWithAlpha(tune('overlayLabelHaloColor'), tune('metLabelHaloAlpha'));
      octx.strokeText(label, cx, cy);
      octx.fillStyle = col;
      octx.fillText(label, cx, cy);
    }
  }
  octx.textAlign = 'left';
  octx.restore();
}

// A ring of lat/lng points approximating a circle of radius `nm` around a
// centre — lets a point+radius NOTAM draw with the same polygon path as an
// area NOTAM.
function notamCirclePoints(lat, lng, nm, steps = 36) {
  const dLat = nm / 60;                          // 1 NM ≈ 1/60°
  const dLng = nm / 60 / Math.max(0.2, Math.cos(lat * Math.PI / 180));
  const out = [];
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * 2 * Math.PI;
    out.push([lat + dLat * Math.cos(a), lng + dLng * Math.sin(a)]);
  }
  return out;
}

// NOTAM areas: filled, dashed-outline polygons (point+radius → ring) with the
// NOTAM id labelled at the centroid. Free-text / FIR-wide NOTAMs without
// geometry are not drawn here — they live in the NOTAM list modal.
// A NOTAM is "active" within the displayed window if it hasn't expired (PERM /
// blank end = open-ended) and has already started. Used to filter the map +
// list so expired/future NOTAMs don't clutter.
function notamActive(n, now) {
  // A Date as well as ms: fplNotamClosedPairs passes one, and a Date failed Number.isFinite, so
  // every closure was judged at NOW whatever time it was asked about -- a corridor closed this
  // afternoon was open for a filing at 15:00 and on the map at the slider's 15:00.
  const t = now instanceof Date ? now.getTime() : (Number.isFinite(now) ? now : Date.now());
  const ms = s => { const d = Date.parse(s); return Number.isFinite(d) ? d : NaN; };
  const end = n && n.end;
  if (end && !/PERM/i.test(end)) { const e = ms(end); if (Number.isFinite(e) && e < t) return false; }
  const start = n && n.start;
  if (start) { const s = ms(start); if (Number.isFinite(s) && s > t) return false; }
  return true;
}
// Which chart a NOTAM belongs to. The feed is FIR-wide with no chart field, but
// the ultralight ones say so in their text ("ULTRALIGHT BUBBLE CLSD HAHULA
// (BHULA)") — those are the LSA chart's business and clutter a CVFR plan, which
// is what "separate NOTAMs between CVFR and LSA" asked for.
//
// A route closure belongs to the charts whose routes it names: "CVFR RTE CLSD" to CVFR,
// "HEL RTE CLSD" to the helicopter chart, "CVFR AND HEL RTE CLSD" to both -- the same two
// points can be a CVFR and a helicopter route, and closing one does not close the other
// (asked: "why cvfr layer and route shows ultralight notams?", "and ultralight layer shows
// ATC notams? why"). A bare HEL is not a signal: most HEL mentions are general closures that
// merely name it ("AD CLSD TO ALL FLT, DUE DRILL. OPS OF HEL AVBL"), and those stay on every
// chart, as does everything else not tagged. ULT?RA: the feed spells it "ULRALIGHT" too.
const NOTAM_ULTRALIGHT_RE = /ULT?RA ?LIGHT|POWERED PARA|PARAGLID|MICROLIGHT|HANG GLID/i;
const NOTAM_ROUTE_RE = /\b(?:RTE|ROUTE)S?\b/i;
// Airways and instrument procedures (standard ICAO wording): the ATS chart's business, not a
// VFR chart's (asked: "check ATC layer also, or ATS notams"). A navaid outage (VOR, DME,
// NDB) is not on this list -- VFR pilots fly radials too, so it stays on every chart.
const NOTAM_ATS_RE = /\bATS\s+(?:RTE|ROUTE)S?\b|\bAWY\b|\bAIRWAYS?\b|\bSID\b|\bSTAR\b|\bILS\b|\bLOC\b|\bGP\b|\bIAP\b|\b(?:INSTR|INSTRUMENT|RNP|RNAV)\s+APCH\b/i;
// null = every chart; otherwise the data prefixes ('cvfr' / 'lsa' / 'heli' / 'ats') it is for.
function notamCharts(n) {
  const text = (n && n.text) || '';
  // "CLSD TO ALL (DOM) FLT, EXC: ULTRALIGHT BUBBLE ..." closes it for everyone; naming the
  // exception must not hide it from the other charts.
  if (/\bALL\s+(?:DOM\s+)?FLT\b/i.test(text)) return null;
  const out = [];
  if (NOTAM_ATS_RE.test(text)) out.push('ats');
  if (NOTAM_ULTRALIGHT_RE.test(text)) out.push('lsa');
  if (NOTAM_ROUTE_RE.test(text)) {
    if (/\bCVFR\b/i.test(text)) out.push('cvfr');
    if (/\bHEL(?:ICOPTER)?\b/i.test(text)) out.push('heli');
  }
  return out.length ? out : null;
}
function notamOnChart(n, prefix) {
  const charts = notamCharts(n);
  return charts === null || charts.includes(prefix);
}
// opts.allCharts skips the chart filter, for callers that mean "the whole feed".
function activeNotams(opts) {
  // The timeline slider scrubs a look-ahead time; null = live "now".
  const now = (opts && opts.now) || notamViewNow();
  if (!Array.isArray(notams)) return [];
  const everyChart = !!(opts && opts.allCharts);
  const prefix = (typeof layerDataPrefix === 'function') ? layerDataPrefix() : 'cvfr';
  return notams.filter(n => notamActive(n, now) && (everyChart || notamOnChart(n, prefix)));
}
// The NOTAMs this chart shows at any time in the look-ahead (see inLookahead above).
function notamsInLookahead() {
  if (!Array.isArray(notams)) return [];
  const prefix = (typeof layerDataPrefix === 'function') ? layerDataPrefix() : 'cvfr';
  const ms = v => { const d = Date.parse(v); return Number.isFinite(d) ? d : NaN; };
  return notams.filter(n => notamOnChart(n, prefix) &&
    inLookahead(n.start ? ms(n.start) : NaN, n.end && !/PERM/i.test(n.end) ? ms(n.end) : NaN));
}
window.notamsInLookahead = notamsInLookahead;
// Resolve a NOTAM fix name (CVFR reporting point / airfield / VOR) → coords.
// Route-closure NOTAMs name fixes ("BTN NEGEV-HOVAV") instead of giving
// coordinates, so we look each one up in our own databases to draw a line.
function notamResolveFix(name) {
  const k = String(name || '').toUpperCase();
  if (!k) return null;
  if (Array.isArray(navWP)) {
    const w = navWP.find(p => String(p.name).toUpperCase() === k);
    if (w && Number.isFinite(w.lat) && Number.isFinite(w.lng)) return [w.lat, w.lng];
  }
  if (Array.isArray(airfields)) {
    const a = airfields.find(p => String(p.name).toUpperCase() === k);
    if (a && Number.isFinite(a.lat) && Number.isFinite(a.lng)) return [a.lat, a.lng];
  }
  if (Array.isArray(vors)) {
    const v = vors.find(p => String(p.ident).toUpperCase() === k);
    if (v && Number.isFinite(v.lat) && Number.isFinite(v.lng)) return [v.lat, v.lng];
  }
  return null;
}
// Parse route-closure / reroute lines out of a NOTAM's text. Fix chains are
// runs of name tokens joined by '-' (≥2 fixes). Chains before a DIVERTED/REROUTE
// marker are closures (only when the NOTAM says CLSD — availability/limit NOTAMs
// name routes too but aren't closed); chains after it are diversions. A chain is
// drawn only if ≥2 of its fixes resolve in our databases (IFR airway fixes that
// we don't carry are skipped). Result cached on n._routeLines.
const NOTAM_FIX_CHAIN = /\b([A-Z][A-Z0-9]{2,4}(?:-[A-Z][A-Z0-9]{2,4})+)\b/g;
function notamRouteLines(n) {
  if (!n || n._routeLines) return n && n._routeLines || [];
  n._routeLines = [];
  const txt = String(n.text || '');
  if (!/\bRTE\b|\bROUTE\b|\bAWY\b|\bAIRWAY\b/.test(txt)) return n._routeLines;
  const closed = /\bCLSD\b|\bCLOSED\b/.test(txt);
  const divIdx = txt.search(/DIVERT|RE-?ROUTE/i);
  let m;
  NOTAM_FIX_CHAIN.lastIndex = 0;
  while ((m = NOTAM_FIX_CHAIN.exec(txt))) {
    const diverted = divIdx >= 0 && m.index >= divIdx;
    if (!diverted && !closed) continue;            // availability/limit-only → no line
    const coords = m[1].split('-').map(notamResolveFix).filter(Boolean);
    if (coords.length >= 2) n._routeLines.push({ coords, kind: diverted ? 'diverted' : 'closed' });
  }
  return n._routeLines;
}
// Build route lines for all loaded NOTAMs (call once fix databases are ready).
function buildNotamRouteLines() {
  if (!Array.isArray(notams)) return;
  for (const n of notams) { if (n) { n._routeLines = null; notamRouteLines(n); } }
}
// --- NOTAM "flash" (blink a single NOTAM on the map) --------------------
// Clicking a NOTAM in the list pulses its area/line/airport badge for a couple
// of seconds so the eye can find it. State lives here; drawNotams reads it.
let notamFlashId = null, notamFlashStart = 0, notamFlashRAF = 0;
const NOTAM_FLASH_MS = 2600;
// Pulse alpha 0..1 for the currently flashing NOTAM, or 0 when idle.
function notamFlashPulse() {
  if (!notamFlashId) return 0;
  const t = performance.now() - notamFlashStart;
  return 0.35 + 0.65 * Math.abs(Math.sin(t / 170));
}
// Does a NOTAM have anything to show on the map (area / route line / a known
// Find an airfield by ICAO, case-insensitively — the NOTAM modal normalises
// icao with toUpperCase(), so the map side must too or the list/map disagree.
let airfieldsByIcao = null;              // built on first use, dropped when airfields reload
function airfieldByIcao(code) {
  const u = String(code || '').toUpperCase();
  if (!u || !Array.isArray(airfields)) return null;
  // Indexed rather than scanned: the NOTAM draw path calls this per marker, and the FPL
  // validation calls it once per waypoint, each scan re-upper-casing every name.
  if (!airfieldsByIcao || airfieldsByIcao._for !== airfields) {
    airfieldsByIcao = new Map(airfields.map(a => [String(a.name || '').toUpperCase(), a]));
    airfieldsByIcao._for = airfields;
  }
  return airfieldsByIcao.get(u) || null;
}
// airport for its ICAO)? FIR-wide (LLLL) ones don't.
function notamMappable(n) {
  if (!n) return false;
  if (n.geom) return true;
  if (Array.isArray(n._routeLines) && n._routeLines.length) return true;
  if (notamBubbleAreas(n).length) return true;
  if (n.icao && Array.isArray(airfields)) {
    const af = airfieldByIcao(n.icao);
    if (af && Number.isFinite(af.lat) && Number.isFinite(af.lng)) return true;
  }
  return false;
}
// Bubble-closure NOTAMs ("ULTRALIGHT BUBBLE CLSD HAHULA (BHULA), KARMIEL (BKRML)") carry
// no coordinates -- the bubble code IS the geometry. Resolve the codes named in the text
// against the loaded areas dataset so these NOTAMs get a map presence on the LSA chart.
//
// Performance: RegExp objects are precompiled once per area (WeakMap keyed on the area
// object, so they're collected when `areas` is replaced on layer change). The resolved
// match list is memoised on each NOTAM via a generation counter that bumps whenever
// `areas` loads, so each NOTAM pays the O(areas×codes) scan at most once per layer load.
var _notamBubbleGen = 0;                // bumped in loadAreas()
const _areaRegexes = new WeakMap();     // area object → RegExp[]
function _getAreaRegexes(a) {
  let rxs = _areaRegexes.get(a);
  if (!rxs) {
    const codes = [a.icao].concat(a.aliases || [])
      .map(c => String(c || '').toUpperCase())
      .filter(c => /^[A-Z0-9]{3,7}$/.test(c));
    rxs = codes.map(c => new RegExp('\\b' + c + '\\b'));
    _areaRegexes.set(a, rxs);
  }
  return rxs;
}
function notamBubbleAreas(n) {
  if (!n || !Array.isArray(areas) || !areas.length) return [];
  if (n._bubbleAreas && n._bubbleAreas.gen === _notamBubbleGen) return n._bubbleAreas.result;
  const txt = String(n.text || '').toUpperCase();
  // No text, nothing scanned, nothing to memoise -- caching the empty answer would pin
  // it until the next layer load even if the body arrives later in the session.
  if (!txt) return [];
  const out = [];
  for (const a of areas) {
    if (_getAreaRegexes(a).some(rx => rx.test(txt))) out.push(a);
  }
  n._bubbleAreas = { gen: _notamBubbleGen, result: out };
  return out;
}
// Collect a NOTAM's map points (polygon/line/circle perimeter, route lines, or
// its airport) so the view can be framed on it.
function notamLatLngs(n) {
  const out = [];
  const push = (lat, lng) => { if (Number.isFinite(lat) && Number.isFinite(lng)) out.push([lat, lng]); };
  const g = n && n.geom;
  if (g && g.type === 'polygon' && Array.isArray(g.coords)) g.coords.forEach(c => push(c[0], c[1]));
  else if (g && g.type === 'line' && Array.isArray(g.coords)) g.coords.forEach(c => push(c[0], c[1]));
  else if (g && g.type === 'circle' && Number.isFinite(g.lat) && Number.isFinite(g.lng) &&
           Number.isFinite(g.radiusNm)) notamCirclePoints(g.lat, g.lng, g.radiusNm).forEach(c => push(c[0], c[1]));
  if (Array.isArray(n && n._routeLines)) n._routeLines.forEach(rl => (rl.coords || []).forEach(c => push(c[0], c[1])));
  // Bubble areas, ALWAYS — drawNotams hatches every one of them regardless of what
  // else the NOTAM carries, and the frame has to cover what is actually drawn. Adding
  // them only when no geom exists left a NOTAM that has both a polygon and a matching
  // bubble name framed on the polygon alone, with the hatched bubble off-viewport; it
  // also returned NOTHING for a geom whose type none of the branches above handle.
  // Repeating a point costs nothing here: these coords only ever feed a bounding box.
  // notamBubbleAreas memoizes per NOTAM, so this is a cache hit on the draw path.
  notamBubbleAreas(n).forEach(a => { if (Array.isArray(a.coords)) a.coords.forEach(c => push(c[0], c[1])); });
  if (!out.length && n && n.icao && Array.isArray(airfields)) {
    const af = airfieldByIcao(n.icao);
    if (af) push(af.lat, af.lng);
  }
  return out;
}
function flashNotam(id) {
  if (!id) return;
  // Only flash a NOTAM that's currently drawn (active at the timeline position).
  // drawNotams iterates activeNotams(), so flashing an inactive one would pan
  // the map and spin the redraw loop with nothing to pulse.
  const act = (typeof activeNotams === 'function') ? activeNotams()
    : (Array.isArray(notams) ? notams : []);
  const n = act.find(x => x && x.id === id);
  if (!n) return;
  // Frame the map on the NOTAM so the highlight is actually in view.
  const pts = notamLatLngs(n);
  if (typeof map !== 'undefined' && map && pts.length) {
    if (pts.length === 1) {
      map.setView(pts[0], Math.max(map.getZoom(), tune('fitNotamPointZoom')), { animate: true });
    } else {
      map.fitBounds(L.latLngBounds(pts),
        fitOpts('fitNotamPaddingPx', 'fitNotamMaxZoom', { animate: true }));
    }
  }
  notamFlashId = id;
  notamFlashStart = performance.now();
  if (notamFlashRAF) cancelAnimationFrame(notamFlashRAF);
  const step = () => {
    draw();
    if (performance.now() - notamFlashStart < NOTAM_FLASH_MS) {
      notamFlashRAF = requestAnimationFrame(step);
    } else {
      notamFlashId = null; notamFlashRAF = 0; draw();
    }
  };
  notamFlashRAF = requestAnimationFrame(step);
}
window.flashNotam = flashNotam;
window.notamMappable = notamMappable;
function drawNotams() {
  octx.save();
  const col = tune('notamColor');
  const divCol = tune('notamDivertColor');
  const flashId = notamFlashId;
  const flashPulse = notamFlashPulse();
  const flashCol = tune('notamFlashColor');
  for (const n of activeNotams()) {
    // Resolved route lines (named-fix closures / diversions). Closed = solid
    // NOTAM colour; diverted = dashed divert colour, drawn distinctly.
    const rls = (n && Array.isArray(n._routeLines)) ? n._routeLines : [];
    for (const rl of rls) {
      const lp = rl.coords
        .filter(c => Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1]))
        .map(c => proj({ lat: c[0], lng: c[1] }));
      if (lp.length < 2) continue;
      octx.beginPath();
      octx.moveTo(lp[0].x, lp[0].y);
      for (let i = 1; i < lp.length; i++) octx.lineTo(lp[i].x, lp[i].y);
      if (rl.kind === 'diverted') {
        octx.setLineDash([tune('notamDivertDashOnPx'), tune('notamDivertDashOffPx')]); octx.strokeStyle = divCol;
        octx.lineWidth = tune('notamLineWidthPx');
      } else {
        octx.setLineDash([]); octx.strokeStyle = col;
        octx.lineWidth = tune('notamRouteWidthPx');
      }
      octx.lineJoin = 'round'; octx.lineCap = 'round';
      octx.stroke();
      octx.setLineDash([]);
      if (flashId && n.id === flashId) {
        octx.lineWidth = tune('notamRouteWidthPx') + 5;
        octx.strokeStyle = colorWithAlpha(flashCol, flashPulse);
        octx.stroke();
      }
      if (n.id) {
        const mid = lp[Math.floor(lp.length / 2)];
        octx.font = 'bold ' + mapTextPx('metLabelFontPx') + 'px sans-serif';
        octx.textAlign = 'center';
        octx.lineWidth = tune('metLabelHaloWidthPx');
        octx.strokeStyle = colorWithAlpha(tune('overlayLabelHaloColor'), tune('metLabelHaloAlpha'));
        octx.strokeText(n.id, mid.x, mid.y - 6);
        octx.fillStyle = rl.kind === 'diverted' ? divCol : col;
        octx.fillText(n.id, mid.x, mid.y - 6);
      }
    }
    // Bubble closures: hatch the named bubble(s) in NOTAM colour over the LSA chart.
    // The bubble outline itself stays with drawAreas; this is the closure marker.
    for (const a of notamBubbleAreas(n)) {
      const pts = a.coords
        .filter(c => Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1]))
        .map(c => proj({ lat: c[0], lng: c[1] }));
      if (pts.length < 3) continue;
      octx.beginPath();
      octx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) octx.lineTo(pts[i].x, pts[i].y);
      octx.closePath();
      octx.fillStyle = colorWithAlpha(col, tune('notamFillAlpha'));
      octx.fill();
      octx.setLineDash([tune('notamDashOnPx'), tune('notamDashOffPx')]);
      octx.lineWidth = tune('notamLineWidthPx');
      octx.strokeStyle = col;
      octx.stroke();
      octx.setLineDash([]);
      if (flashId && n.id === flashId) {
        octx.lineWidth = tune('notamLineWidthPx') + 5;
        octx.strokeStyle = colorWithAlpha(flashCol, flashPulse);
        octx.stroke();
      }
      if (n.id) {
        const c = areaCentroid(a.coords);
        const p = proj({ lat: c.lat, lng: c.lng });
        octx.font = 'bold ' + mapTextPx('metLabelFontPx') + 'px sans-serif';
        octx.textAlign = 'center';
        octx.lineWidth = tune('metLabelHaloWidthPx');
        octx.strokeStyle = colorWithAlpha(tune('overlayLabelHaloColor'), tune('metLabelHaloAlpha'));
        octx.strokeText(n.id, p.x, p.y - 14);
        octx.fillStyle = col;
        octx.fillText(n.id, p.x, p.y - 14);
      }
    }
    const g = n && n.geom;
    // Route closures (FAA LineString) → a thick dashed polyline, not a fill.
    if (g && g.type === 'line' && Array.isArray(g.coords)) {
      const lp = g.coords.filter(c => Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1]))
        .map(c => proj({ lat: c[0], lng: c[1] }));
      if (lp.length < 2) continue;
      octx.beginPath();
      octx.moveTo(lp[0].x, lp[0].y);
      for (let i = 1; i < lp.length; i++) octx.lineTo(lp[i].x, lp[i].y);
      octx.setLineDash([tune('notamClosureDashOnPx'), tune('notamClosureDashOffPx')]);
      octx.lineWidth = tune('notamLineWidthPx') + tune('notamClosureExtraWidthPx');
      octx.strokeStyle = col;
      octx.stroke();
      octx.setLineDash([]);
      if (flashId && n.id === flashId) {
        octx.lineWidth = tune('notamLineWidthPx') + 5;
        octx.strokeStyle = colorWithAlpha(flashCol, flashPulse);
        octx.stroke();
      }
      continue;
    }
    let ll = null;
    if (g && g.type === 'polygon' && Array.isArray(g.coords)) ll = g.coords;
    else if (g && g.type === 'circle' && Number.isFinite(g.lat) && Number.isFinite(g.lng) &&
             Number.isFinite(g.radiusNm)) ll = notamCirclePoints(g.lat, g.lng, g.radiusNm);
    if (!ll) continue;
    const pts = ll
      .filter(c => Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1]))
      .map(c => proj({ lat: c[0], lng: c[1] }));
    if (pts.length < 3) continue;
    octx.beginPath();
    octx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) octx.lineTo(pts[i].x, pts[i].y);
    octx.closePath();
    octx.fillStyle = colorWithAlpha(col, tune('notamFillAlpha'));
    octx.fill();
    // Border-buffer areas (FM <NEIGHBOUR> BOUNDARY TO NKM) trace the
    // international border, so draw their outline as a continuous solid line;
    // ordinary point/area NOTAMs keep the dashed outline.
    if (!(g && g._border)) octx.setLineDash([tune('notamDashOnPx'), tune('notamDashOffPx')]);
    octx.lineWidth = tune('notamLineWidthPx');
    octx.strokeStyle = col;
    octx.stroke();
    octx.setLineDash([]);
    if (flashId && n.id === flashId) {
      octx.lineWidth = tune('notamLineWidthPx') + 5;
      octx.strokeStyle = colorWithAlpha(flashCol, flashPulse);
      octx.stroke();
    }
    let cx = 0, cy = 0;
    for (const p of pts) { cx += p.x; cy += p.y; }
    cx /= pts.length; cy /= pts.length;
    if (n.id) {
      octx.font = 'bold ' + mapTextPx('metLabelFontPx') + 'px sans-serif';
      octx.textAlign = 'center';
      octx.lineWidth = tune('metLabelHaloWidthPx');
      octx.strokeStyle = colorWithAlpha(tune('overlayLabelHaloColor'), tune('metLabelHaloAlpha'));
      octx.strokeText(n.id, cx, cy);
      octx.fillStyle = col;
      octx.fillText(n.id, cx, cy);
    }
  }
  octx.textAlign = 'left';
  octx.restore();
  // Airport count badges are drawn separately (after waypoints) so a route
  // waypoint sitting on the field doesn't hide / block them — see draw().
}

// Most NOTAMs carry no coordinates (airport-procedural / FIR-wide) — the source
// gives none. For ones tied to a known airport, drop a count badge at the field
// so they're visible on the map; the full text is in the NOTAM list.
// Active NOTAMs for an airfield that MENTION a frequency. Deliberately a boolean-ish
// question, not an extraction: the published frequency stays what the app shows, and this
// only says "there is a NOTAM about a frequency here, go read it".
//
// Not parsing the value is the whole point. A NOTAM frequency is true today, not true in
// general -- baking one into airfields.json next to `clearance` would freeze a temporary
// claim into a file that means "published truth", which is exactly how closedHint and
// openFromHourHint ended up wrong. And a mis-parse here puts a pilot on the wrong
// frequency, which is worse than making them read two lines of NOTAM text.
//
// So: no value is read out, nothing is substituted, and the badge is a pointer.
const FREQ_MENTION_RE = /\b(?:FREQ|FREQUENCY|TWR|TOWER|AFIS|ATIS|RADIO|QDM)\b|\b1[0-3][0-9]\.[0-9]{1,3}\b/;
// The word TOWER is the one term above that is also a THING: "DRILLING TOWER ERECTED WI
// LLBG CTR" is an obstacle, not the ATC tower, and it was badging LLBG with a frequency
// NOTAM about a drilling rig. Decided on the Q-code subject rather than by blacklisting
// words, because the feed states what the NOTAM is about: A0720/26 is type OBCE -- subject
// OB (obstacle), condition CE (erected). An obstacle NOTAM never changes a frequency.
//
// Only obstacles are excluded, and only when the type says so. The rest of the loose match
// stays loose on purpose: over-inclusion costs the pilot two lines of reading, while
// under-inclusion loses a comms requirement. Of the 7 NOTAMs this matched across a live
// 95-NOTAM feed, exactly one was the obstacle; the other six -- a withdrawn VOR frequency,
// unavailable CTL frequencies, a new clearance frequency and two "requires radio" area
// NOTAMs -- are all genuine and are untouched by this.
const NOTAM_SUBJECT_OBSTACLE = /^OB/;
function airfieldFreqNotams(icao) {
  const code = String(icao || '').toUpperCase();
  if (!code || typeof activeNotams !== 'function') return [];
  return activeNotams().filter(function (n) {
    if (!n || String(n.icao || '').toUpperCase() !== code) return false;
    if (NOTAM_SUBJECT_OBSTACLE.test(String(n.type || '').toUpperCase())) return false;
    return FREQ_MENTION_RE.test(String(n.text || '').toUpperCase());
  });
}
// ...and the narrow case where a value CAN be read out, because the CAA writes it the same
// way every time. Two shapes are in the feed today:
//
//   A0685/26 LLHA  NEW FREQ INSTL FOR CLEARANCE BFR TAXI (CPT) 127.800MHZ.
//   C1574/26 LLHZ  TWR FREQ TEMPO CHG TO 125.600MHZ, CLEARANCE (CPT) FREQ CHG TO 118.550MHZ.
//
// The rule above still holds -- a mis-parse puts a pilot on the wrong frequency -- so this
// does not relax it, it narrows it: each pattern must name its service AND its frequency in
// one match, an unmatched NOTAM yields nothing and keeps the pointer badge, and what comes
// out is never written into the AIP row. It is shown as its own row, carrying the NOTAM id,
// and it exists only while that NOTAM is in the feed. When the NOTAM goes, so does the row,
// with no file to edit -- which is the difference between this and baking 127.80 into
// airfields.json, where it outlives the reason it was true.
const FREQ_MHZ = '(1[0-3][0-9]\\.[0-9]{1,3})\\s*MHZ';
const FREQ_PATTERNS = [
  // "TWR FREQ TEMPO CHG TO 125.600MHZ" / "TOWER FREQ CHANGED TO ..."
  { service: 'tower', re: new RegExp('\\b(?:TWR|TOWER)\\b[^.,;]{0,40}?\\bFREQ(?:UENCY)?\\b[^.,;]{0,40}?'
      + '\\bCHG?(?:ANGED)?\\s+TO\\s+' + FREQ_MHZ) },
  // "CLEARANCE (CPT) FREQ CHG TO 118.550MHZ"
  { service: 'clearance', re: new RegExp('\\bCLEARANCE\\b[^.,;]{0,40}?\\bFREQ(?:UENCY)?\\b[^.,;]{0,40}?'
      + '\\bCHG?(?:ANGED)?\\s+TO\\s+' + FREQ_MHZ) },
  // "NEW FREQ INSTL FOR CLEARANCE BFR TAXI (CPT) 127.800MHZ"
  { service: 'clearance', re: new RegExp('\\bNEW\\s+FREQ(?:UENCY)?\\b[^.,;]{0,20}?\\bFOR\\b[^.,;]{0,20}?'
      + '\\bCLEARANCE\\b[^.,;]{0,40}?' + FREQ_MHZ) },
];

// Trailing zeros are how the NOTAM writes it and not how the chart does: 127.800 is 127.80,
// and a row that disagrees with the AIP row's format reads as a different kind of number.
function freqTwoDecimals(mhz) {
  const n = Number(mhz);
  return Number.isFinite(n) ? n.toFixed(2) : String(mhz);
}

// [{ service, freq, id }] for one airfield, from the NOTAMs in force right now.
function airfieldFreqChanges(icao) {
  const out = [];
  for (const n of airfieldFreqNotams(icao)) {
    const text = String((n && n.text) || '').toUpperCase();
    for (const pat of FREQ_PATTERNS) {
      const m = pat.re.exec(text);
      // One row per service per NOTAM: a later NOTAM that repeats a service does not stack.
      if (m && !out.some(o => o.service === pat.service)) {
        out.push({ service: pat.service, freq: freqTwoDecimals(m[1]), id: n.id });
      }
    }
  }
  return out;
}

// An airfield's active NOTAMs, by ICAO, for its count badge -- ALL of them, including those
// also drawn as an area or a route line. The badge used to skip those, so LLBG showed "2"
// while its NOTAM list held 3, the third being a drilling-tower area near the field (reported).
// The badge says how many the field has; the area is still drawn where it applies.
function notamsByAirfield(act) {
  const byIcao = {};
  for (const n of act || []) {
    const c = n && n.icao;
    if (c) (byIcao[c] = byIcao[c] || []).push(n);
  }
  return byIcao;
}

function drawNotamAirportMarkers() {
  if (!Array.isArray(airfields) || !airfields.length) return;
  const byIcao = notamsByAirfield(activeNotams());
  const col = tune('notamColor');
  const flashId = notamFlashId;
  const flashPulse = notamFlashPulse();
  for (const code in byIcao) {
    const af = airfieldByIcao(code);
    if (!af || !Number.isFinite(af.lat) || !Number.isFinite(af.lng)) continue;   // FIR (LLLL) etc. → list only
    const p = proj({ lat: af.lat, lng: af.lng });
    if (flashId && byIcao[code].some(n => n.id === flashId)) {
      octx.beginPath();
      octx.arc(p.x, p.y + tune('notamBadgeOffsetPx'), tune('notamBadgeFlashRadiusPx'), 0, 2 * Math.PI);   // pulsing halo around the badge
      octx.lineWidth = tune('notamBadgeFlashWidthPx');
      octx.strokeStyle = colorWithAlpha(tune('notamFlashColor'), flashPulse);
      octx.stroke();
    }
    octx.beginPath();
    octx.arc(p.x, p.y + tune('notamBadgeOffsetPx'), tune('notamBadgeRadiusPx'), 0, 2 * Math.PI);    // offset below the field marker
    octx.fillStyle = colorWithAlpha(col, tune('notamBadgeFillAlpha'));
    octx.fill();
    octx.lineWidth = tune('notamBadgeRingWidthPx');
    octx.strokeStyle = colorWithAlpha(tune('overlayLabelHaloColor'), tune('metLabelHaloAlpha'));
    octx.stroke();
    octx.fillStyle = tune('notamBadgeTextColor');
    octx.font = 'bold ' + mapTextPx('notamBadgeFontPx') + 'px sans-serif';
    octx.textAlign = 'center';
    octx.textBaseline = 'middle';
    octx.fillText(String(byIcao[code].length), p.x, p.y + tune('notamBadgeOffsetPx'));
    octx.textBaseline = 'alphabetic';
  }
  octx.textAlign = 'left';
}

// Hit-test a map click against drawn NOTAMs, so areas/lines/badges open their
// text so a NOTAM on the map can be opened to view its information.
// All tests run in canvas/screen space via proj(), matching how drawNotams()
// renders, so what you see is what you can click.
function notamPointInPoly(pt, poly) {       // poly: [{x,y}], ray-cast
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y, xj = poly[j].x, yj = poly[j].y;
    if (((yi > pt.y) !== (yj > pt.y)) &&
        (pt.x < (xj - xi) * (pt.y - yi) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}
function notamDistToSeg(p, a, b) {           // point→segment distance (px)
  const dx = b.x - a.x, dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}
function notamsAtLatLng(latlng) {
  if (!window.showNotam || !latlng) return [];
  const act = (typeof activeNotams === 'function') ? activeNotams() : [];
  if (!act.length) return [];
  const pt = proj(latlng);
  const out = [];
  for (const n of act) {
    // Resolved route lines (closed/diverted) — near any segment counts.
    const rls = (n && Array.isArray(n._routeLines)) ? n._routeLines : [];
    let routeHit = false;
    for (const rl of rls) {
      const lp = rl.coords
        .filter(c => Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1]))
        .map(c => proj({ lat: c[0], lng: c[1] }));
      for (let i = 1; i < lp.length; i++) {
        if (notamDistToSeg(pt, lp[i - 1], lp[i]) <= 6) { routeHit = true; break; }
      }
      if (routeHit) break;
    }
    if (routeHit) { out.push(n); continue; }
    // Bubble closures: the hatched bubble polygon is the NOTAM's shape on the map,
    // so a click inside it opens the text like any drawn area.
    let bubbleHit = false;
    for (const a of notamBubbleAreas(n)) {
      const bp = a.coords
        .filter(c => Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1]))
        .map(c => proj({ lat: c[0], lng: c[1] }));
      if (bp.length >= 3 && notamPointInPoly(pt, bp)) { bubbleHit = true; break; }
    }
    if (bubbleHit) { out.push(n); continue; }
    const g = n && n.geom;
    if (g && g.type === 'line' && Array.isArray(g.coords)) {
      const lp = g.coords
        .filter(c => Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1]))
        .map(c => proj({ lat: c[0], lng: c[1] }));
      for (let i = 1; i < lp.length; i++) {
        if (notamDistToSeg(pt, lp[i - 1], lp[i]) <= 6) { out.push(n); break; }
      }
      continue;
    }
    let ll = null;
    if (g && g.type === 'polygon' && Array.isArray(g.coords)) ll = g.coords;
    else if (g && g.type === 'circle' && Number.isFinite(g.lat) && Number.isFinite(g.lng) &&
             Number.isFinite(g.radiusNm)) ll = notamCirclePoints(g.lat, g.lng, g.radiusNm);
    if (!ll) continue;
    const pts = ll
      .filter(c => Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1]))
      .map(c => proj({ lat: c[0], lng: c[1] }));
    if (pts.length >= 3 && notamPointInPoly(pt, pts)) out.push(n);
  }
  // Airport count badges (no-geom NOTAMs grouped by ICAO) — see
  // drawNotamAirportMarkers(): a notamBadgeRadiusPx disc notamBadgeOffsetPx below the field.
  if (Array.isArray(airfields) && airfields.length) {
    const byIcao = notamsByAirfield(act);
    for (const code in byIcao) {
      const af = airfieldByIcao(code);
      if (!af || !Number.isFinite(af.lat) || !Number.isFinite(af.lng)) continue;
      const p = proj({ lat: af.lat, lng: af.lng });
      // An area NOTAM under the same tap is already in the list once.
      if (notamBadgeHit(pt, p)) for (const n of byIcao[code]) if (!out.includes(n)) out.push(n);
    }
  }
  return out;
}

// Is screen point `pt` on the count badge of the airfield drawn at `p`? Read from the same
// tunables drawNotamAirportMarkers paints with. The tap target was written as +14 px / 11 px,
// so once a gist moved or resized the badge, tapping the visible badge missed it (and a tap
// on empty map where it used to be opened its NOTAMs). The ring width is the touch margin.
function notamBadgeHit(pt, p) {
  const r = tune('notamBadgeRadiusPx') + tune('notamBadgeRingWidthPx');
  return Math.hypot(pt.x - p.x, pt.y - (p.y + tune('notamBadgeOffsetPx'))) <= r;
}

// Just the airport count-badge NOTAMs under a point (the badge disc, see notamBadgeHit). Used to let the badge win a click over a route waypoint
// sitting on the same field, without area NOTAMs stealing waypoint clicks.
function notamBadgeNotamsAt(latlng) {
  if (!window.showNotam || !latlng || !Array.isArray(airfields) || !airfields.length) return [];
  const act = (typeof activeNotams === 'function') ? activeNotams() : [];
  if (!act.length) return [];
  const byIcao = notamsByAirfield(act);
  const pt = proj(latlng);
  for (const code in byIcao) {
    const af = airfieldByIcao(code);
    if (!af || !Number.isFinite(af.lat) || !Number.isFinite(af.lng)) continue;
    const p = proj({ lat: af.lat, lng: af.lng });
    if (notamBadgeHit(pt, p)) return byIcao[code];
  }
  return [];
}
window.notamBadgeNotamsAt = notamBadgeNotamsAt;

// --- nav-waypoint reference overlay ---------------------------------
// Lazy-loads the nav-waypoints projection of docs/data/cvfr-route-graph.json on first
// activation. Format:
// { waypoints:[{ name, en, he, lat, lng }] } contains 170 active reporting points.
// They project from 172 CVFR-layer members sourced from IAA CVFR chart page 113
// (2025 edition). validateNavWaypoints() requires every documented field;
// extras are silently allowed for forward-compat.
// --- per-layer dataset resolution ----------------------------------
// Each base layer can have its own data files (waypoints, comm-change, …).
// Naming: <prefix>-<kind>.json. Prefix by layer: 'Low Alt' -> lsa,
// 'Heli' -> heli, everything else -> cvfr. A layer without its own file for
// a given kind falls back to the cvfr file (see fetchLayerData).
function currentLayerName() {
  if (typeof layers === 'undefined' || typeof map === 'undefined') return '';
  for (const k in layers) if (map.hasLayer(layers[k])) return k;
  return '';
}
// Bumped by reloadLayerDatasets() on every base-layer switch. Each per-layer
// loader captures this at call time and re-checks it before committing its
// result — a fetch that resolves after a *later* layer switch has started is
// stale and must not overwrite state for the now-active layer.
var _layerGen = 0;
// Single authoritative prefix<->layer table; layerDataPrefix() derives the
// reverse direction from it rather than keeping a second hand-maintained
// inverse map that could drift. Layers not named here (Navigation /
// Satellite / OSM) share the CVFR datasets.
const _PREFIX_LAYER_NAME = { cvfr: 'CVFR', lsa: 'Low Alt', heli: 'Helicopters', ats: 'ATS' };
function layerDataPrefix() {
  // An explicit choice (View/Set -> "Nav waypoints from") wins over the base layer, so
  // Satellite / OSM / Navigation are no longer stuck on CVFR: they used to fall through
  // to 'cvfr' with no way to ask for the LSA or helicopter sets, even though both ship.
  if (typeof navDataPrefix === 'string' && _PREFIX_LAYER_NAME[navDataPrefix]) return navDataPrefix;
  const l = currentLayerName();
  for (const p in _PREFIX_LAYER_NAME) {
    if (_PREFIX_LAYER_NAME[p] === l) return p;
  }
  return 'cvfr';   // Navigation / Satellite / OSM follow the CVFR datasets by default
}
// Display label for a data-prefix ('cvfr'/'lsa'/'heli'), reusing the already
// -translated S.layerLabels dict (keyed by full layer name) instead of a
// second hand-written map that would need its own translations kept in sync.
function layerLabelForPrefix(pfx) {
  const layerName = _PREFIX_LAYER_NAME[pfx] || pfx;
  return (S.layerLabels && S.layerLabels[layerName]) || layerName;
}
// Map a data kind to its canonical cvfr URL (carries the ?v cache-bust).
const _CVFR_DATA_URL = {
  // nav-waypoints, comm-change and leg-altitude have no file: they are projected from
  // <layer>-route-graph.json above, and never reach this map.
  // No cvfr-areas.json exists (areas are lsa/heli-only) — this entry is only a
  // version carrier: _verOf() reads its ?v= to cache-bust data/<layer>-areas.json.
  // Bump ?v= whenever an *-areas.json changes. The cvfr fallback fetch never
  // runs (loadAreas skips the network on the cvfr prefix).
  'areas': () => 'data/cvfr-areas.json?v=6',
  // route-templates is a single shared file; templates self-tag with a `layer`.
};
function _verOf(url) { const m = /\?v=([^&]+)/.exec(url || ''); return m ? m[1] : '1'; }
// Fetch the active layer's file for `kind`; if that layer has no such file
// (HTTP not-ok / network error), fall back to the cvfr file. Returns
// { data, prefix } where prefix is the source actually used.
//
// Staleness is generation-based and lives entirely here: the settle handler
// re-checks _layerGen after the whole chain (fetch AND body parse — a switch
// during r.json() is caught too) and re-dispatches for the now-active layer.
// Unlike the earlier prefix comparison this also catches alias switches
// (Navigation→CVFR keeps prefix 'cvfr' but bumps the generation) and
// A→B→A round trips. Callers therefore always settle with data current for
// the active layer; the loaders' own gen re-enter is only a no-stomp guard
// for their global commit, not a second fetch (it joins via the memo).
//
// The memo keeps one network chain per (kind, generation): a superseded
// call's retry JOINS the new generation's in-flight fetch instead of racing
// it with a duplicate request.
const _layerFetchMemo = {};   // kind -> { gen, promise }
function fetchLayerData(kind) {
  const memo = _layerFetchMemo[kind];
  if (memo && memo.gen === _layerGen) return memo.promise;
  const gen = _layerGen;
  const settle = pass => res => {
    if (_layerFetchMemo[kind] && _layerFetchMemo[kind].promise === promise) {
      delete _layerFetchMemo[kind];
    }
    if (gen !== _layerGen) return fetchLayerData(kind);   // superseded — retry
    if (!pass) throw res;
    return res;
  };
  const promise = _fetchLayerDataRaw(kind).then(settle(true), settle(false));
  _layerFetchMemo[kind] = { gen, promise };
  return promise;
}
// The three per-layer datasets now live in one file each: <layer>-route-graph.json, which
// is fetched here and projected back into the shapes the loaders validate. The projection
// itself lives in app/route-graph-shapes.js, shared with the equivalence proof
// (scripts/legacy-from-graph.mjs) so the app cannot drift from what that proof checked.
const _graphMemo = {};
const _graphResolved = {};
function routeGraphData(prefix) {
  if (!_graphMemo[prefix]) {
    const url = 'data/' + prefix + '-route-graph.json?v=' + _verOf(S.routeGraphUrl);
    _graphMemo[prefix] = fetch(url)
      .then(r => (r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status))))
      .then(d => { _graphResolved[prefix] = d; return d; })
      .catch(e => { delete _graphMemo[prefix]; throw e; });
  }
  return _graphMemo[prefix];
}
// Synchronous accessor for callers that cannot await -- the comm-hint lookahead
// (commRouteAfterNames) runs inline during note-seeding/UI render, never as an async
// flow. Returns the already-resolved graph, or null if it hasn't loaded yet, in which
// case the caller falls back to its own non-graph-aware behaviour for that one pass --
// the fetch is already kicked off elsewhere (auto-route, corridor rendering) well
// before a pilot reaches the comm-note workflow in practice, and the next redraw/edit
// re-checks and picks it up once it resolves.
function routeGraphDataSync(prefix) {
  return _graphResolved[prefix] || null;
}

async function _fetchLayerDataRaw(kind) {
  // typeof-guarded: if app/route-graph-shapes.js failed to load, the graph-served kinds
  // fail at their own fetch below (404 on the retired URLs), but 'areas' and any future
  // file-backed kind stay alive instead of every call dying on a ReferenceError.
  if (typeof ROUTE_GRAPH_KINDS !== 'undefined' && ROUTE_GRAPH_KINDS[kind]) {
    // Same fall-back rule as the files had: the active layer's graph, else cvfr's.
    const pfx0 = layerDataPrefix();
    const order = pfx0 === 'cvfr' ? ['cvfr'] : [pfx0, 'cvfr'];
    let lastErr = null;
    for (const prefix of order) {
      try {
        return { data: routeShapeFromGraph(kind, await routeGraphData(prefix), prefix), prefix };
      } catch (e) { lastErr = e; }
    }
    throw lastErr || new Error('no route graph for ' + kind);
  }
  const cvfrUrl = (_CVFR_DATA_URL[kind] || (() => 'data/cvfr-' + kind + '.json'))();
  const v = _verOf(cvfrUrl);
  const pfx = layerDataPrefix();
  if (pfx !== 'cvfr') {
    try {
      const r = await fetch('data/' + pfx + '-' + kind + '.json?v=' + v);
      if (r.ok) return { data: await r.json(), prefix: pfx };
    } catch (e) { /* fall through to cvfr */ }
  }
  const r = await fetch(cvfrUrl);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return { data: await r.json(), prefix: 'cvfr' };
}

// Which OTHER charts' nav-waypoint sets know `token` (a code, an English name, a Hebrew name),
// as data prefixes. The search reads only the set in use -- the base chart's, or the one
// "Nav waypoints from" names -- so a code from another chart (an ATS point while the CVFR
// set is in use) used to be just "unknown" (reported). Only charts the app offers.
async function navWaypointOtherCharts(token) {
  const t = String(token || '').trim();
  if (!t) return [];
  const key = s => String(s || '').toUpperCase().replace(/[\s_-]+/g, '');
  const want = key(t);
  const current = layerDataPrefix();
  const out = [];
  for (const prefix of Object.keys(_PREFIX_LAYER_NAME)) {
    if (prefix === current) continue;
    if (typeof layerOffered === 'function' && !layerOffered(_PREFIX_LAYER_NAME[prefix])) continue;
    try {
      const d = routeShapeFromGraph('nav-waypoints', await routeGraphData(prefix), prefix);
      const arr = Array.isArray(d) ? d : (d.waypoints || d.points || []);
      if (arr.some(w => w && (key(w.name) === want || key(w.en) === want || (w.he && w.he === t)))) out.push(prefix);
    } catch (e) { /* that chart's data did not load: say nothing about it */ }
  }
  return out;
}
window.navWaypointOtherCharts = navWaypointOtherCharts;

async function loadNavWaypoints() {
  if (navWP !== null) return navWP;
  const gen = _layerGen;
  try {
    const { data: d, prefix } = await fetchLayerData('nav-waypoints');
    // Strict schema check only for the canonical CVFR dataset; layer datasets
    // (lsa/heli) use the looser { points:[…] } shape.
    if (prefix === 'cvfr') {
      const verr = validateNavWaypoints(d);
      if (verr) {
        console.warn('nav-waypoints schema error:', verr);
        refuse(S.errInvalidNavWaypoints(verr));
        return [];
      }
    }
    const arr = Array.isArray(d) ? d : (d.waypoints || d.points || []);
    const mapped = arr
      .filter(w => w && Number.isFinite(w.lat) && Number.isFinite(w.lng))
      .map(w => ({
        name: w.name || '',
        en: w.en || w.name || '',         // English label (name stays canonical code)
        he: w.he || '',                   // Hebrew label
        lat: w.lat,
        lng: w.lng,
        report: w.report || '',           // 'mandatory' | 'onRequest' | 'optional'
      }));
    if (prefix !== 'cvfr') {
      // No strict validator on this path — still surface the two defects
      // that would otherwise silently collide points in name-keyed lookups
      // (e.g. reportingFor()'s _reportIndex).
      const blank = mapped.filter(w => !w.name).length;
      const seen = new Set(); const dupes = new Set();
      for (const w of mapped) { if (w.name) { if (seen.has(w.name)) dupes.add(w.name); seen.add(w.name); } }
      if (blank || dupes.size) {
        console.warn('nav-waypoints (' + prefix + '): ' + blank + ' point(s) with a blank name, ' +
          dupes.size + ' duplicate name(s): ' + [...dupes].join(', '));
      }
    }
    // Superseded by a newer layer switch: don't stomp the new generation's
    // committed value — re-enter, which either returns it (memo-check above)
    // or joins the new generation's in-flight fetch (fetchLayerData memo),
    // so no duplicate request is issued.
    if (gen !== _layerGen) return loadNavWaypoints();
    navWP = mapped;
    // A shown instrument/ATS sheet's points (the LLHZ SID's SFAIM) were just dropped with the
    // old navWP; put them back so they stay tappable on every base layer, not only the one whose
    // dataset happens to carry them.
    if (typeof reapplyPlatePoints === 'function') reapplyPlatePoints();
    return navWP;
  } catch (e) {
    // Leave navWP === null so a subsequent toggle / search / snap call can
    // retry — assigning [] would make the early-return guard short-circuit
    // forever and disable nav waypoints for the whole session.
    console.warn('Failed to load nav waypoints:', e);
    return [];
  }
}

// Prohibited, restricted and danger areas (domestic AIP A-17, with AIP ENR 5.1) and the Ben-Gurion
// TMA sectors and CTRs (AIP). Loaded once, lazily, on the first draw that wants it: nobody who
// never opens the layer should pay for it.
var airspace = null;                 // null = not loaded
// Said once per outage, not once per retry: the draw loop asks again every frame.
var _airspaceWarned = false;
var _airspaceLoad = null;            // the in-flight fetch, so a second draw joins it
function loadAirspace() {
  if (airspace !== null) return Promise.resolve(airspace);
  // Joining the promise, NOT claiming the global with an empty array: the claim made a
  // caller that arrived while the fetch was still running receive [] and believe it.
  if (!_airspaceLoad) _airspaceLoad = _fetchAirspace();
  return _airspaceLoad;
}
async function _fetchAirspace() {
  try {
    // ?v= is hand-bumped when the dataset changes, like every other data file here.
    const r = await fetch('data/airspace.json?v=4');
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const d = await r.json();
    airspace = (d.areas || []).filter(a => a && Array.isArray(a.ring) && a.ring.length >= 3);
    if (document.documentElement.lang === 'he') for (const a of airspace) { a.name = a.nameHe || a.name; a.notes = a.notesHe || a.notes; }
  } catch (e) {
    // Leave airspace === null so the next draw retries -- the same rule loadNavWaypoints
    // documents. Assigning [] would satisfy the guard above forever: one dropped request on
    // a bad connection, and the layer is a checked box over an empty map until reload, with
    // nothing said about restricted airspace the pilot believes they are being shown.
    console.warn('Failed to load airspace:', e);
    airspace = null;
    _airspaceLoad = null;
    // ...and say so. A console warning is not a message to a pilot: the checkbox stays
    // ticked, the map stays empty, and the reading is "there is no restricted airspace
    // here" rather than "we could not find out". Once per run of failures, the same shape
    // the traffic outage uses -- what failed, and why, so the next question is answerable.
    if (!_airspaceWarned && typeof showToast === 'function') {
      _airspaceWarned = true;
      const why = (e && e.message) || '';
      showToast((S.airspaceUnavailable || 'Airspace unavailable') + (why ? ' (' + why + ')' : ''),
        { warn: true });
    }
    return [];
  }
  _airspaceLoad = null;
  _airspaceWarned = false;                  // it came back; a later outage is news again
  if (airspace.length) scheduleDraw();
  return airspace;
}
// Ticking the layer again is a fresh question, so it deserves a fresh answer. Without this
// the warning latched for the process: the pilot sees one toast, it fades, and every later
// look at a still-broken layer is a silent empty map -- the exact "there is no restricted
// airspace here" misreading this warning exists to prevent, just deferred.
function airspaceWarningReset() { _airspaceWarned = false; }
window.airspaceWarningReset = airspaceWarningReset;
window.loadAirspace = loadAirspace;

function airspaceColor(kind) {
  if (kind === 'prohibited') return tune('airspaceProhibitedColor');
  if (kind === 'danger') return tune('airspaceDangerColor');
  if (kind === 'tma') return tune('airspaceTmaColor');
  // A CTR is controlled like a TMA but it is the one you have to talk through to land, so
  // it gets its own colour rather than dissolving into the TMA sectors above it.
  if (kind === 'ctr') return tune('airspaceCtrColor');
  return tune('airspaceRestrictedColor');
}

// "0 – 3000" reads as feet without saying so twice; GND and UNL are the words a chart uses.
function airspaceLimitText(a) {
  const lo = a.lowerFt === 0 || a.lowerFt === null || a.lowerFt === undefined
    ? (S.airspaceGnd || 'GND') : String(a.lowerFt);
  const hi = a.upperFt === null || a.upperFt === undefined
    ? (S.airspaceUnl || 'UNL') : String(a.upperFt);
  return typeof S.airspaceLimits === 'function' ? S.airspaceLimits(hi, lo) : (lo + ' - ' + hi);
}

// Is this point inside this area? Geometry only -- no toggle, no visibility. The route
// check below must not change its answer because a layer is switched off: "your route is
// clear of it" is a safety statement, and one that depends on what is being drawn is worse
// than saying nothing.
function airspaceContains(area, latlng) {
  if (!area || !Array.isArray(area.ring) || !latlng) return false;
  const pt = proj(latlng);
  return notamPointInPoly(pt, area.ring.map(c => proj({ lat: c[0], lng: c[1] })));
}
window.airspaceContains = airspaceContains;

// Which areas contain this point, smallest first -- a sector inside a TMA inside a
// restricted area should offer the tightest one first, the way the bubbles do. This one IS
// gated on the toggle: it answers "what did the pilot just tap", and an invisible area is
// not something anyone tapped.
function airspaceAtLatLng(latlng) {
  if (!showAirspace || !Array.isArray(airspace) || !airspace.length || !latlng) return [];
  const pt = proj(latlng);
  const out = [];
  for (let i = 0; i < airspace.length; i++) {
    const poly = airspace[i].ring.map(c => proj({ lat: c[0], lng: c[1] }));
    if (!notamPointInPoly(pt, poly)) continue;
    let a2 = 0;
    for (let j = 0; j < poly.length; j++) {
      const q = poly[(j + 1) % poly.length];
      a2 += poly[j].x * q.y - q.x * poly[j].y;
    }
    out.push({ index: i, size: Math.abs(a2) });
  }
  out.sort((x, y) => x.size - y.size);
  return out.map(h => h.index);
}
window.airspaceAtLatLng = airspaceAtLatLng;

function drawAirspace() {
  if (!showAirspace) return;
  if (airspace === null) { loadAirspace(); return; }
  if (!airspace.length) return;
  const alpha = tune('airspaceFillAlpha');
  octx.save();
  octx.setLineDash([]);
  for (const a of airspace) {
    octx.beginPath();
    for (let i = 0; i < a.ring.length; i++) {
      const p = proj({ lat: a.ring[i][0], lng: a.ring[i][1] });
      if (i === 0) octx.moveTo(p.x, p.y); else octx.lineTo(p.x, p.y);
    }
    octx.closePath();
    const col = airspaceColor(a.kind);
    octx.fillStyle = cssRgba(col, alpha);
    octx.strokeStyle = col;
    octx.lineWidth = tune('airspaceLineWidthPx');
    octx.fill();
    octx.stroke();
  }
  // Identifier and vertical limits at the centroid, from a zoom where they can be read.
  // A country-wide view of stacked labels is not information, nor is one bigger than its area.
  if (map.getZoom() >= tune('airspaceLabelMinZoom')) {
    const px = Math.round(mapTextPx('airspaceLabelFontPx'));
    octx.font = 'bold ' + px + 'px sans-serif';
    octx.textAlign = 'center';
    octx.textBaseline = 'middle';
    for (const a of airspace) {
      let x = 0, y = 0, x0 = Infinity, x1 = -Infinity;
      for (const p of a.ring) { const s2 = proj({ lat: p[0], lng: p[1] }); x += s2.x; y += s2.y; x0 = Math.min(x0, s2.x); x1 = Math.max(x1, s2.x); }
      if (x1 - x0 < tune('airspaceLabelMinPx')) continue;
      x /= a.ring.length; y /= a.ring.length;
      const col = airspaceColor(a.kind);
      const lines = [a.short || a.id, airspaceLimitText(a)];
      for (let i = 0; i < lines.length; i++) {
        const ly = y + (i - 0.5) * (px + 2);
        octx.lineWidth = tune('airspaceLabelHaloWidthPx');
        octx.strokeStyle = colorWithAlpha(tune('airspaceLabelHaloColor'), tune('airspaceLabelHaloAlpha'));
        octx.strokeText(lines[i], x, ly);
        octx.fillStyle = col;
        octx.fillText(lines[i], x, ly);
      }
    }
  }
  octx.restore();
}
window.drawAirspace = drawAirspace;

// LSA airspace areas ("bubbles") overlay — filled rings drawn under the
// waypoints. Layer-aware via fetchLayerData('areas'): the Low Alt layer has
// data/lsa-areas.json; layers without an areas file simply draw nothing.
var areas = null;            // null = not loaded; [] or populated = loaded
// The LSA chart's activity sites: parachute drop zones and hang-glider / paraglider launch
// points (lsa-areas.json -> activity). Loaded with the bubbles, drawn with them.
var activitySites = [];
async function loadAreas() {
  if (areas !== null) return areas;
  const gen = _layerGen;
  // No cvfr-areas.json exists (areas are an lsa/heli-only overlay), so on the
  // cvfr-prefixed layers (CVFR/Navigation/Satellite/OSM) skip the network call
  // to avoid a guaranteed-404 (the 'areas' _CVFR_DATA_URL entry is only a
  // cache-bust version carrier, never actually fetched).
  if (layerDataPrefix() === 'cvfr') {
    areas = [];
    // The activity sites come from the same file as the bubbles, so they go with them:
    // leaving the previous layer's list made the LSA drop zones and launch points stay
    // painted (and exported) on the CVFR chart.
    activitySites = [];
    _notamBubbleGen++;
    if (typeof refreshLsaListBtn === 'function') refreshLsaListBtn();
    return areas;
  }
  try {
    const { data: d } = await fetchLayerData('areas');
    const arr = Array.isArray(d) ? d : (d.areas || []);
    const mapped = arr
      .filter(a => a && Array.isArray(a.coords) && a.coords.length >= 3)
      // `active`: 'weekend' bubbles are only in force on the Israel weekend
      // (Fri–Sat); everything else defaults to 'always'. Field is optional in
      // the data — absent means 'always'.
      .map(a => ({ coords: a.coords, name: a.name || '', en: a.en || '', he: a.he || '',
        icao: a.icao || '', lowFt: a.lowFt, highFt: a.highFt,
        // Alternate codes other publications use for the same bubble (the AIP prints
        // BMDEB where the chart says BMGEB) -- the NOTAM matcher honours both.
        aliases: Array.isArray(a.aliases) ? a.aliases : [],
        active: a.active === 'weekend' ? 'weekend' : 'always' }));
    if (gen !== _layerGen) return loadAreas();   // superseded — don't stomp; re-enter (joins via memo)
    activitySites = (d && Array.isArray(d.activity) ? d.activity : [])
      .filter(x => x && Number.isFinite(x.lat) && Number.isFinite(x.lng) &&
        (x.kind === 'parachute' || x.kind === 'paraglider'));
    areas = mapped;
    _notamBubbleGen++;                         // invalidate per-NOTAM bubble-match cache
  } catch (e) {
    // no areas file for this layer (or fetch failed) -- bump alongside, exactly as the
    // two success paths do, so no NOTAM keeps a match list built against the old areas.
    if (gen === _layerGen) { areas = []; activitySites = []; _notamBubbleGen++; }
  }
  if (areas && areas.length) scheduleDraw();
  if (typeof refreshLsaListBtn === 'function') refreshLsaListBtn();
  // A stored bubble selection waits for this dataset: every other loader retries the
  // pending restore, and this one not doing so left the bubble inspector permanently
  // unrestored whenever areas settled last.
  if (typeof retryPendingInspectorSelection === 'function') retryPendingInspectorSelection();
  return areas;
}
// Localized display name for an LSA bubble (Hebrew label on the he layer, else
// English/base). Empty when the bubble is unnamed.
function areaLabel(a) {
  if (!a) return '';
  const heFirst = (typeof S !== 'undefined' && S.airfieldLabelField === 'he');
  return (heFirst ? (a.he || a.name || a.en) : (a.en || a.name || a.he)) || '';
}
// Polygon centroid (area-weighted) for label placement; falls back to the
// vertex average for degenerate rings.
function areaCentroid(coords) {
  let a2 = 0, cx = 0, cy = 0;
  for (let i = 0, n = coords.length; i < n; i++) {
    const [y0, x0] = coords[i], [y1, x1] = coords[(i + 1) % n];
    const cross = x0 * y1 - x1 * y0;
    a2 += cross; cx += (x0 + x1) * cross; cy += (y0 + y1) * cross;
  }
  if (Math.abs(a2) < 1e-9) {
    const s = coords.reduce((p, c) => [p[0] + c[0], p[1] + c[1]], [0, 0]);
    return { lat: s[0] / coords.length, lng: s[1] / coords.length };
  }
  return { lat: cy / (3 * a2), lng: cx / (3 * a2) };
}
// The chart's own glyphs, simplified: a canopy with rigging lines; the drop zone also gets its
// dotted ring. Sized with the other chart symbols (symbolZoomScale).
function drawActivitySymbol(ctx, x, y, kind, r) {
  ctx.save();
  const isDropZone = kind === 'parachute';
  const col = tune(isDropZone ? 'activityParachuteColor' : 'activityParagliderColor');
  const canopyY = y - r * 0.15;
  if (isDropZone) {
    // The drop zone's dotted ring.
    ctx.setLineDash([tune('activityDropZoneDotPx'), tune('activityDropZoneGapPx')]);
    ctx.strokeStyle = col;
    ctx.lineWidth = tune('activityLineWidthPx');
    ctx.beginPath();
    ctx.arc(x, y, r * 2.1, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  // Canopy.
  ctx.fillStyle = col;
  ctx.beginPath();
  ctx.arc(x, canopyY, r, Math.PI, 0);
  ctx.closePath();
  ctx.fill();
  // Rigging lines, from the canopy's edge to the harness point below.
  ctx.strokeStyle = tune('inkColor');
  ctx.lineWidth = tune('activityRiggingWidthPx');
  ctx.beginPath();
  for (const dx of [-1, -0.5, 0, 0.5, 1]) {
    ctx.moveTo(x + dx * r, canopyY);
    ctx.lineTo(x, y + r * 1.15);
  }
  ctx.stroke();
  ctx.restore();
}
function drawActivitySites() {
  if (!activitySites.length || !layerShownAtZoom('activityMinZoom')) return;
  const r = tune('activitySymbolPx') * symbolZoomScale();
  for (const a of activitySites) {
    const s = proj(a);
    drawActivitySymbol(octx, s.x, s.y, a.kind, r);
  }
}
function drawAreas() {
  if (!showLsaBubbles) return;                    // "Show LSA bubbles" toggle (Extra layers)
  if (areas === null) { loadAreas(); return; }   // lazy-load on first draw
  if (!areas.length) return;
  octx.save();
  octx.setLineDash([]);                 // official legend uses solid outlines for both types
  for (const a of areas) {              // paint state (fill/stroke/width) is set per-polygon below
    octx.beginPath();
    for (let i = 0; i < a.coords.length; i++) {
      const s = proj({ lat: a.coords[i][0], lng: a.coords[i][1] });
      if (i === 0) octx.moveTo(s.x, s.y); else octx.lineTo(s.x, s.y);
    }
    octx.closePath();
    const hl = a === window.__lsaHighlight;   // chart "locate" highlight
    const wknd = a.active === 'weekend';      // the chart legend's tan class
    // Official legend colours: always = green outline + pale-green fill (in force
    // every day); weekend = black outline + tan fill (Fri–Sat only). The locate
    // highlight overrides both with the locate red every search highlight uses (it was amber,
    // which vanished on the yellow chart -- reported). The fill follows the tuned colour.
    octx.fillStyle = hl ? colorWithAlpha(tune('lsaHighlightColor'), tune('lsaHighlightFillAlpha')) : (wknd ? colorWithAlpha(tune('lsaWeekendFillColor'), tune('lsaWeekendFillAlpha')) : colorWithAlpha(tune('lsaAreaFillColor'), tune('lsaAreaFillAlpha')));
    octx.strokeStyle = hl ? tune('lsaHighlightColor')
      : (wknd ? tune('lsaWeekendColor') : tune('lsaAlwaysColor'));
    octx.lineWidth = hl ? tune('lsaHighlightWidthPx') : tune('lsaLineWidthPx');
    octx.fill();
    octx.stroke();
  }
  // Names, at each bubble's centroid. Hidden below zoom 10, the same threshold the
  // nav-waypoint names use -- the country-wide view stays a map, not a label cloud. Own
  // font tunables: a bubble label competes with a busy chart underneath, so it runs larger
  // than the VOR labels it used to borrow from.
  const showLabels = map.getZoom() >= (typeof tune === 'function' ? tune('lsaLabelMinZoom') : 10);
  if (showLabels) {
    // The tuned sizes are the size AT ZOOM 10 (the natural bubble-viewing zoom); the label
    // then breathes with the map -- gently, 1.3x per zoom step and clamped, not the 2x the
    // markers use, which would make text unreadable two steps out and comical two steps in.
    const zScale = Math.min(2, Math.max(0.55, Math.pow(1.3, map.getZoom() - 10)));
    const namePx = Math.round((typeof tune === 'function' ? mapTextPx('lsaLabelFontPx', false) : 15) * zScale);
    const metaPx = Math.round((typeof tune === 'function' ? mapTextPx('lsaMetaFontPx', false) : 12) * zScale);
    const nameFont = 'bold ' + namePx + 'px sans-serif';
    const metaFont = 'bold ' + metaPx + 'px sans-serif';
    octx.textAlign = 'center';
    octx.textBaseline = 'middle';
    octx.font = nameFont;
    for (const a of areas) {
      const nm = areaLabel(a);
      if (!nm) continue;
      const s = proj(areaCentroid(a.coords));
      const halo = txt => {
        octx.lineWidth = tune('overlayLabelHaloWidthPx');
        octx.strokeStyle = colorWithAlpha(tune('overlayLabelHaloColor'), tune('overlayLabelHaloAlpha'));
        octx.strokeText(txt.t, s.x, txt.y);
        octx.fillStyle = tune('lsaLabelColor');      // neutral: reads over green + tan fills
        octx.fillText(txt.t, s.x, txt.y);
      };
      // Second line: the altitude band and the chart's availability class -- the two facts
      // a pilot needs before planning through the bubble. The label states what the CHART
      // says (weekend-only for the tan class); the secondary source's weekday hour is an
      // inspector note, not a map fact.
      const bits = [];
      // Unit localised: 'ft' reads as a stray Latin token on the Hebrew chart -- 'רגל'.
      if (Number.isFinite(a.lowFt) && Number.isFinite(a.highFt)) {
        bits.push(a.lowFt + '-' + a.highFt + ' ' + (S.unitFeet || 'ft'));
      }
      if (a.active === 'weekend') bits.push(S.bubbleWeekendTag || 'weekend');
      if (bits.length) {
        const gap = Math.round((namePx + metaPx) / 3.2);
        halo({ t: nm, y: s.y - gap });
        octx.font = metaFont;                 // bold too: the band is why the label exists
        halo({ t: bits.join('  '), y: s.y + gap });
        octx.font = nameFont;
      } else {
        halo({ t: nm, y: s.y });
      }
    }
  }
  octx.restore();
}

// LSA bubbles under a map point -- ray-cast in screen space, like the NOTAM areas.
// Smallest bubble first, so a click inside nested/overlapping bubbles offers the one the
// pilot is most likely pointing at before the one that covers half the map.
function lsaAreasAtLatLng(latlng) {
  if (!showLsaBubbles || !Array.isArray(areas) || !areas.length || !latlng) return [];
  const pt = proj(latlng);
  const out = [];
  for (let i = 0; i < areas.length; i++) {
    const a = areas[i];
    if (!Array.isArray(a.coords) || a.coords.length < 3) continue;
    const poly = a.coords.map(c => proj({ lat: c[0], lng: c[1] }));
    if (notamPointInPoly(pt, poly)) {
      let area2 = 0;
      for (let j = 0; j < poly.length; j++) {
        const q = poly[(j + 1) % poly.length];
        area2 += poly[j].x * q.y - q.x * poly[j].y;
      }
      out.push({ index: i, size: Math.abs(area2) });
    }
  }
  out.sort((x, y) => x.size - y.size);
  return out.map(h => h.index);
}

// Lazy-loads the comm-change projection of docs/data/cvfr-route-graph.json — { callSigns:{...},
// points:[{name, commChange, callSigns, routeHints, note, source}] }.
// Builds an O(1) map keyed by ICAO `name` for the nav-waypoint overlay ring
// + inspector badge. A schema error installs an empty map because invalid data
// will not improve on retry. A fetch failure leaves commChangeMap null so a
// later call can retry; concurrent callers still share the in-flight request.
async function loadCommChange() {
  if (commChangeMap !== null) return commChangeMap;
  const gen = _layerGen;
  try {
    const { data: d } = await fetchLayerData('comm-change');
    const verr = validateCommChange(d);
    if (verr) {
      console.warn('comm-change schema error:', verr);
      if (gen === _layerGen) { commChangeMap = {}; commChangeCallSigns = {}; commAipRadio = {}; }
      return commChangeMap;
    }
    const callSigns = (d.callSigns && typeof d.callSigns === 'object' &&
      !Array.isArray(d.callSigns)) ? d.callSigns : {};
    const m = {};
    for (const pt of d.points) {
      if (pt && pt.name && pt.commChange) m[pt.name] = pt;
    }
    if (gen !== _layerGen) return loadCommChange();   // superseded — don't stomp; re-enter (joins via memo)
    commChangeCallSigns = callSigns;
    commAipRadio = (d.aipRadio && typeof d.aipRadio === 'object' && !Array.isArray(d.aipRadio)) ? d.aipRadio : {};
    commChangeMap = m;
    return commChangeMap;
  } catch (e) {
    // A FETCH failure is left retryable (state stays null): all three kinds now ride one
    // graph file, so the next draw's loadNavWaypoints() refetches it anyway and a success
    // there is a success for this kind too. Committing {} here is how one dropped request
    // used to kill the rings and the altitude table for the whole session while the
    // waypoints quietly recovered. Schema errors above still commit {} -- bad data does
    // not get better by asking again. No retry storm: concurrent callers join the shared
    // in-flight fetch via the memo.
    console.warn('Failed to load comm-change dataset:', e);
    return {};
  }
}

// Lazy-loads the leg-altitude projection of docs/data/cvfr-route-graph.json — { segments:[{from,to,
// inboundAltitude,outboundAltitude,status,oneWay,...}], directionPool:[...] }.
// The app uses it only as a reference table for freshly-created legs;
// saved/imported route JSON stays authoritative for existing leg values.
// The loader itself never touches the route: applying the table to legs is
// applyLegAltitudesToRoute()'s job, and that function gates every apply on
// the route's pinned altitude prefix (routeAltPrefix, see core.js) — so a
// passive layer switch or chart-modal open can never rewrite a route built
// against another layer's table, regardless of which call path loaded it.
// Empty-string degrade: on schema error / fetch failure the table becomes {}
// via resetLegAltitudeState so legs keep their defaults without retry storms.
function resetLegAltitudeState(prefix) {
  legAltitudeMap = {};
  legAltitudePointIds = new Set();
  legAltitudeDataset = null;
  legAltitudeOriginMap = null;
  legAltitudeDirectionPool = null;
  legAltitudeMapPrefix = prefix || null;
}
async function loadLegAltitudes() {
  if (legAltitudeMap !== null) return legAltitudeMap;
  const gen = _layerGen;
  try {
    const { data: d, prefix } = await fetchLayerData('leg-altitude');
    const verr = validateLegAltitudes(d);
    if (verr) {
      console.warn('leg-altitude schema error:', verr);
      if (gen === _layerGen) resetLegAltitudeState(prefix);
      return legAltitudeMap;
    }
    const directions = Array.isArray(d.directionPool)
      ? d.directionPool
      : legAltitudeDirectionsFromSegments(d.segments);
    const m = {};
    const ids = new Set();
    for (const segment of d.segments) {
      if (!segment || !segment.from || !segment.to) continue;
      m[legAltitudeKey(segment.from, segment.to)] = {
        from: segment.from,
        to: segment.to,
        distanceNm: segment.distanceNm,
        inboundAltitude: segment.inboundAltitude,
        outboundAltitude: segment.outboundAltitude,
        oneWay: segment.oneWay === true,
        status: segment.status || 'candidate',
      };
      ids.add(segment.from);
      ids.add(segment.to);
    }
    if (gen !== _layerGen) return loadLegAltitudes();   // superseded — don't stomp; re-enter (joins via memo)
    resetLegAltitudeOrigins(d.segments);
    legAltitudeMap = m;
    legAltitudePointIds = ids;
    legAltitudeDataset = d;
    legAltitudeDirectionPool = directions;
    legAltitudeMapPrefix = prefix;
    return legAltitudeMap;
  } catch (e) {
    // Same fetch-failure policy as loadCommChange, for the same reason: the kinds share
    // one file now, so leaving the state null lets the next shared fetch repopulate the
    // altitude table instead of freezing it empty for the session.
    console.warn('Failed to load leg-altitude dataset:', e);
    return {};
  }
}

function closestScreenReference(list, kind, latlng, pxThreshold, options = {}) {
  if (!Array.isArray(list) || !list.length || !latlng) return null;
  const t = map.latLngToContainerPoint([latlng.lat, latlng.lng]);
  let bestDist = Number.isFinite(pxThreshold) ? pxThreshold : Infinity;
  let best = null;
  for (const ref of list) {
    if (options.excludeLl && sameMapPoint(ref, options.excludeLl)) continue;
    if (Number.isInteger(options.skipOccupiedRouteIndex) &&
        routeOccupiesPoint(ref, options.skipOccupiedRouteIndex)) continue;
    const p = map.latLngToContainerPoint([ref.lat, ref.lng]);
    const d = Math.hypot(p.x - t.x, p.y - t.y);
    if (d < bestDist) { bestDist = d; best = ref; }
  }
  return best ? { kind, ref: best, dist: bestDist } : null;
}

// Closest nav waypoint within `pxThreshold` screen pixels of `latlng`,
// or null. Returns the {name, lat, lng} entry from the loaded JSON.
function nearestNavWaypoint(latlng, pxThreshold, excludeLl) {
  const hit = closestScreenReference(navWP, 'navwp', latlng, pxThreshold, { excludeLl });
  return hit && hit.ref;
}

// True if `name` matches a known nav waypoint (code, English, or Hebrew) — so we
// treat it as auto-snapped, not user-typed, and may overwrite on drag.
function isNavName(name) {
  if (!name || !navWP) return false;
  for (const wp of navWP) {
    if (wp.name === name || wp.en === name || wp.he === name) return true;
  }
  return false;
}

function canonicalNavWaypointName(name) {
  const s = String(name || '').trim();
  if (!s) return '';
  if (navWP) {
    for (const wp of navWP) {
      if (wp.name === s || wp.en === s || wp.he === s) return wp.name;
    }
  }
  return s;
}

// CVFR graph junctions: waypoint-kind nodes with more than two distinct
// BIDIRECTIONAL route neighbours in cvfr-route-graph.json. A one-way leg does
// not make either endpoint a branching hotspot. The dataset parity test keeps
// this generated list in sync.
// An own `hotspot` boolean always wins, including false.
const DEFAULT_HOTSPOT_WAYPOINTS = new Set(('AAKKO AFULA ALMOG ALUMT AMIOZ AMNON ARAVA ARRAD ' +
  'ASKLN AYLON BKAMA BMNUH BOKER BOREN BRORA BSEMS DESHE DIMON DUMIM EITAN ' +
  'ENGDI EVLYM FAZEL FRDIS GALIM GILAM GVARM HADRA HASID HAZVA HOVAV HTZUK ' +
  'HULAT KOYAR KRYON LIAAD LTRUN MMORR MOVIL MYTAR NASIH NCITY NITZA NMASD NOAAM ' +
  'NSHRM NTAIM NTVOT OMMER OSNAT PARDS PELEG RIDNG RUHOT SAMAR SFAIM ' +
  'SHAHR SHALM SHARO SIZFN SOKET SORES SOVAL TAVOR TIRAT TLLIM TYONA YAHEL YASFA YATED ' +
  'YOTVT ZALMN ZDAFA ZGOAL ZMGID ZOFAR ZOHAR ZZHOR').split(' '));
function waypointHotspot(wp) {
  if (!wp) return false;
  if (Object.prototype.hasOwnProperty.call(wp, 'hotspot')) return wp.hotspot === true;
  return DEFAULT_HOTSPOT_WAYPOINTS.has(canonicalNavWaypointName(wp.name).toUpperCase());
}

// Route hotspot visibility is tri-state: an inspector choice always wins,
// while the global option controls only graph-derived defaults.
function routeWaypointHotspot(wp) {
  if (!wp) return false;
  if (Object.prototype.hasOwnProperty.call(wp, 'hotspot')) return wp.hotspot === true;
  return showHotspots && waypointHotspot(wp);
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// True if `name` is the auto sequence label (`WP N`, `WPn`, or locale
// `S.wpPrefix` + digits). Same family as the dimmed inspector / flight-plan
// placeholder — not a user-chosen static name.
function isSequenceWaypointName(name) {
  const s = String(name || '').trim();
  if (!s) return false;
  if (/^wp\s*\d+$/i.test(s)) return true;
  const p = (typeof S !== 'undefined' && S && S.wpPrefix) ? String(S.wpPrefix) : 'WP ';
  const flags = /[^\u0000-\u007f]/.test(p) || /[^\u0000-\u007f]/.test(s) ? 'u' : '';
  if (new RegExp('^' + escapeRegExp(p) + '\\d+$', flags).test(s)) return true;
  const pt = p.trim();
  if (pt && new RegExp('^' + escapeRegExp(pt) + '\\s*\\d+$', flags).test(s)) return true;
  return false;
}

// Clear stored `wp.name` when it is only a sequence placeholder so the UI
// shows the dimmed placeholder (empty value) and snap logic applies.
function normalizeWaypointSequenceName(wp) {
  if (!wp) return;
  const t = String(wp.name || '').trim();
  if (t && isSequenceWaypointName(t)) wp.name = '';
}

// Resolve a stored waypoint name to the current locale. If the stored value
// is a nav-WP name (code or either language), return the locale-appropriate
// version.
// User-typed names are returned as-is.
function navName(stored) {
  if (!stored || !navWP) return stored || '';
  for (const nw of navWP) {
    if (nw.name === stored || nw.en === stored || nw.he === stored)
      return nw[S.navWpSearchField] || nw.en || nw.name;
  }
  return stored;
}

function isAutoSnapName(name) {
  return isAirfieldName(name) || isNavName(name) || isSequenceWaypointName(name);
}

function referenceCode(ref, kind) {
  if (!ref) return '';
  if (kind === 'vor') return ref.ident || ref.name || '';
  return ref.name || ref.ident || '';
}

function currentUiLang() {
  return (window.__navLang === 'he' ||
    (document.documentElement && document.documentElement.lang === 'he')) ? 'he' : 'en';
}

function referenceLocaleName(ref, kind) {
  if (!ref) return '';
  if (kind === 'airfield') {
    return ref[S.airfieldLabelField] || ref.en || ref.he || ref.name || '';
  }
  if (kind === 'vor') {
    return currentUiLang() === 'he'
      ? (ref.he || ref.name || ref.ident || '')
      : (ref.en || ref.name || ref.ident || '');
  }
  return ref[S.navWpSearchField] || ref.en || ref.he || ref.name || '';
}

function codeTitle(code, locale) {
  const c = String(code || '').trim();
  const l = String(locale || '').trim();
  return c + (l && l !== c ? ' / ' + l : '');
}

function referenceInspectorTitle(ref, kind) {
  return codeTitle(referenceCode(ref, kind), referenceLocaleName(ref, kind));
}

function referenceOverlayLabel(ref, kind) {
  const code = referenceCode(ref, kind);
  const locale = referenceLocaleName(ref, kind);
  if (kind === 'airfield') return codeTitle(code, locale);
  return locale || code;
}

function waypointDisplayLabel(wp, idx) {
  const n = navName((wp && wp.name || '').trim());
  if (n) return n;
  if (isBend(wp)) {
    let k = 1;
    while (idx - k >= 0 && isBend(state.waypoints[idx - k])) k++;
    return S.bendPoint + k;
  }
  // A closed route stores its return visit as a second waypoint at exactly the
  // same coordinates. If both visits are unnamed, reuse the first visit's
  // sequence number instead of inventing a phantom WP4 for a return to WP1.
  if (wp && typeof state !== 'undefined' && Array.isArray(state.waypoints)) {
    for (let i = 0; i < idx; i++) {
      const earlier = state.waypoints[i];
      if (earlier && earlier.lat === wp.lat && earlier.lng === wp.lng) {
        return waypointDisplayLabel(earlier, i);
      }
    }
    // Generated labels count distinct route points, not visits. Otherwise
    // WP1-WP2-WP3-WP1 makes the next new point WP5 even though WP4 has never
    // appeared. Named points still occupy their place in the route sequence;
    // only a repeated coordinate is skipped.
    let ordinal = 1;
    for (let i = 0; i < idx; i++) {
      const earlier = state.waypoints[i];
      let firstVisit = !isBend(earlier);
      for (let j = 0; j < i; j++) {
        const prior = state.waypoints[j];
        if (earlier && prior && earlier.lat === prior.lat && earlier.lng === prior.lng) {
          firstVisit = false;
          break;
        }
      }
      if (firstVisit) ordinal++;
    }
    return S.wpPrefix + ordinal;
  }
  return S.wpPrefix + (idx + 1);
}

function nearestReference(latlng, options = {}) {
  const pxThreshold = options.force ? Infinity :
    (Number.isFinite(options.pxThreshold) ? options.pxThreshold : 18);
  const common = {
    excludeLl: options.excludeLl,
    skipOccupiedRouteIndex: options.skipOccupiedRouteIndex,
  };
  const air = options.includeAirfields === false ? null :
    closestScreenReference(airfields, 'airfield', latlng, pxThreshold, common);
  const nav = options.includeNavWaypoints === false ? null :
    closestScreenReference(navWP, 'navwp', latlng, pxThreshold, common);
  if (options.force) {
    return [air, nav].filter(Boolean).sort((a, b) => a.dist - b.dist)[0] || null;
  }
  return air || nav;
}

// Decide where a waypoint should sit + what to call it given a target
// position and its current name. Used by both initial drop and drag.
//  - If the current name is user-typed (non-empty, not an auto-snap or
//    sequence label like "WP 6" / "WP6"):
//    leave the name alone; just move to the target latlng.
//  - Else if an airfield is within 18 px of the target (overlay on):
//    snap lat/lng + adopt its ICAO `name`.
//  - Else if a nav waypoint is within 18 px of the target (overlay on):
//    snap lat/lng + name to that nav waypoint.
//  - Else if the current name was an auto-snap or sequence label (no longer
//    near any):
//    clear it so the circle reverts to the sequence number.
// Airfields take priority because they're a much smaller set of strongly-
// known landmarks (16 vs 170 active nav-WPs); if both overlays sit on the same
// spot the airfield name is the more meaningful identifier.
function applyNavSnap(latlng, currentName, excludeLl) {
  const autoSnapped = isAutoSnapName(currentName);
  const userTyped = currentName && !autoSnapped;
  if (!showAirfields && !showNavWP) {
    return { lat: latlng.lat, lng: latlng.lng,
             name: autoSnapped ? '' : (currentName || '') };
  }
  // Force-snap mode lifts the 18 px radius so every click resolves to
  // the absolute nearest known point. Useful when the chart has many close
  // reporting points and the user wants the published coordinate regardless
  // of click precision.
  // Force-snap lifts the radius. Airfield-first priority is fine inside
  // the 18 px radius (both rarely sit there together), but at infinite radius
  // it would make the 16-airfield set always win and leave the nav-WPs
  // unreachable. So in force-snap mode pick the globally nearest across both
  // visible sets by screen distance instead of short-circuiting on airfields.
  const snap = nearestReference(latlng, {
    pxThreshold: 18,
    force: !!window.forceSnap,
    includeAirfields: showAirfields,
    includeNavWaypoints: showNavWP,
    excludeLl,
  });
  if (snap && snap.ref) {
    const name = userTyped ? currentName : snap.ref.name;
    return { lat: snap.ref.lat, lng: snap.ref.lng, name, code: snap.ref.name };
  }
  return { lat: latlng.lat, lng: latlng.lng,
           name: autoSnapped ? '' : (currentName || ''), code: '' };
}

// --- airfield reference overlay -------------------------------------
// Lazy-loads docs/data/airfields.json on first activation. Format:
// { airfields:[{ name, he, en, lat, lng, elev_ft, plates:[string] }] } —
// published Israeli airfields with matching BYOP plate filenames. `plates`
// drives the Airport charts modal (io.js: the per-airfield list, its prefetch
// and the overlay) -- the "data-only for now" this comment used to claim
// stopped being true when that shipped. Validated strictly by
// validateAirfields(): every documented field must be
// present and well-typed; extras are silently allowed for forward-compat.
async function loadAirfields() {
  if (airfields !== null) return airfields;
  try {
    const res = await fetch(S.airfieldsUrl);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const d = await res.json();
    const verr = validateAirfields(d);
    if (verr) {
      console.warn('airfields schema error:', verr);
      refuse(S.errInvalidAirfields(verr));
      return [];
    }
    airfields = d.airfields.map(a => ({
      name: a.name,
      he: a.he,
      en: a.en,
      lat: a.lat,
      lng: a.lng,
      elev_ft: a.elev_ft,
      atis: a.atis,
      clearance: a.clearance,
      plates: Array.isArray(a.plates) ? a.plates.slice() : [],
      runways: Array.isArray(a.runways) ? a.runways.slice() : null,
      // True runway ends (OpenStreetMap), so a close zoom draws them on the chart's own runway.
      runwayGeom: Array.isArray(a.runwayGeom) ? a.runwayGeom.map(r => r.slice()) : null,
      // The CVFR chart's own printed runway bar (ends + width in m), measured off the chart tiles.
      runwayChart: Array.isArray(a.runwayChart) ? a.runwayChart.map(r => r.slice()) : null,
      type: a.type === 'military' ? 'military' : 'civil',   // chart symbol: ◎ for a military field
      // The LSA chart legend's strip class and field block (see airfields.json _chartClass).
      chartClass: a.chartClass || null,
      runwayLengthM: Number.isFinite(a.runwayLengthM) ? a.runwayLengthM : null,
      // Each runway's published length and width in metres, from its AIP chart (section 9 / AD 2.12).
      runwayDims: Array.isArray(a.runwayDims) ? a.runwayDims.filter(r => r && typeof r.rwy === 'string'
        && Number.isFinite(r.lengthM) && Number.isFinite(r.widthM)).map(r => ({ rwy: r.rwy, lengthM: r.lengthM, widthM: r.widthM })) : null,
      lighting: a.lighting || null,
      hardRunway: a.hardRunway === true,
      // Prior-parking coordination the AIP requires at this field (address/phone + rule),
      // read by the flight plan's parking-request button. Absent for fields that ask nothing.
      parking: (a.parking && typeof a.parking === 'object') ? a.parking : null,
      circuit_overlay: a.circuit_overlay || null,
      training_overlay: a.training_overlay || null,
      cvfr_overlay: a.cvfr_overlay || null,
      heli_overlay: a.heli_overlay || null,
      commfail_overlay: a.commfail_overlay || null,
      adc_overlay: a.adc_overlay || null,
      ifr_overlays: Array.isArray(a.ifr_overlays) ? a.ifr_overlays.slice() : null,
    }));
    if (typeof populatePlateAirfieldSelect === 'function') populatePlateAirfieldSelect();
    return airfields;
  } catch (e) {
    // Leave airfields === null so a subsequent toggle / search call can
    // retry — assigning [] would make the early-return guard short-circuit
    // forever and disable the overlay for the whole session.
    console.warn('Failed to load airfields:', e);
    return [];
  }
}
// --- VOR/DME stations ------------------------------------------------
// Lazy-loads docs/data/vor.json: { vors:[{ ident, name, he?, freq, lat, lng,
// aipName?, type?, ch?, hours?, elevFt?, coverageNm?, remarks?, dmeOnly? }].
// Used by the overlay markers, the selectable reference for radial/DME
// readouts, and (later) the flight-plan radial/DME columns.
async function loadVors() {
  if (vors !== null) return vors;
  try {
    const res = await fetch(S.vorUrl);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const d = await res.json();
    const verr = typeof validateVors === 'function' ? validateVors(d) : null;
    if (verr) {
      console.warn('vor schema error:', verr);
      if (typeof S.errInvalidVors === 'function') refuse(S.errInvalidVors(verr));
      return [];
    }
    // Carry the published AIP detail through — the inspector shows type / channel /
    // hours / range / limits, and the range ring needs coverageNm. This mapping used
    // to whitelist six fields, so everything else was silently dropped.
    vors = d.vors.map(v => ({
      ident: v.ident, name: v.name, he: v.he,
      freq: v.freq, lat: v.lat, lng: v.lng,
      aipName: v.aipName, type: v.type, ch: v.ch, hours: v.hours,
      elevFt: v.elevFt, coverageNm: v.coverageNm, remarks: v.remarks,
      dmeOnly: v.dmeOnly === true,
    }));
    // An instrument sheet drawn before the stations arrived added its printed VORs as plate
    // waypoints (applyIfrPoints could not tell them apart yet). Now it can: drop them.
    if (Array.isArray(window.navWP)) {
      const idents = new Set(vors.map(v => v.ident));
      for (let i = navWP.length - 1; i >= 0; i--) {
        if (navWP[i] && navWP[i]._plate && idents.has(navWP[i].name)) navWP.splice(i, 1);
      }
    }
    return vors;
  } catch (e) {
    console.warn('Failed to load VORs:', e);
    return [];
  }
}
function vorByIdent(ident) {
  if (!ident || !vors) return null;
  return vors.find(v => v.ident === ident) || null;
}
// The currently-selected reference VOR object (or null).
function activeVor() { return vorByIdent(vorRef); }
// VOR2 is explicit-only: the station tuned, or nothing. No nearest-usable fallback (that is
// VOR1's behaviour), so a reading appears only for the one the pilot chose.
function activeVor2() { return vorByIdent(vorRef2); }
// Magnetic radial FROM the VOR to a point + DME (great-circle nm).
// Radial is magnetic (VOR radials are defined magnetic; matches the Hdg
// column). Returns { radial: '263', dme: '12.4' } strings, or null.
function vorRadialDme(vor, lat, lng) {
  if (!vor || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const g = geo({ lat: vor.lat, lng: vor.lng }, { lat, lng });
  if (!g || !Number.isFinite(g.brg) || !Number.isFinite(g.dist)) return null;
  return { radial: pad3(toMagnetic(g.brg)), dme: g.dist.toFixed(1) };
}

// Closest airfield within `pxThreshold` screen pixels of `latlng`, or null.
// Returns the {name, he, en, lat, lng, ...} entry from the loaded JSON.
function nearestAirfield(latlng, pxThreshold, excludeLl) {
  const hit = closestScreenReference(airfields, 'airfield', latlng, pxThreshold, { excludeLl });
  return hit && hit.ref;
}

// True if `name` matches a known airfield ICAO (its `name` field).
// Airfield labels are ICAO — the locale-specific Hebrew / English label
// is only shown next to the marker, never stored as the WP name.
function isAirfieldName(name) {
  if (!name || !airfields) return false;
  for (const af of airfields) if (af.name === name) return true;
  return false;
}

// Max |Δlat| and |Δlng| for treating a waypoint as "on" an airfield ARP when
// the label is not the ICAO code (renamed WP, older saved coords vs chart
// refresh, r5 rounding). ~0.002° ≈ 220 m at Israel lat — matches `isAirport`.
const AIRFIELD_POS_MATCH_EPS = 0.002;

// Airfield row from `airfields.json` for inspector runways / plates: prefer an
// exact ICAO name match, else ARP coords within `AIRFIELD_POS_MATCH_EPS` so a
// renamed label (or legacy share-link coords) still surfaces charts + runways.
function airfieldAtWaypoint(wp) {
  if (!wp || !airfields || !airfields.length) return null;
  const name = (wp.name || '').trim().toUpperCase();
  const byName = airfields.find(a => a.name === name);
  if (byName) return byName;
  const eps = AIRFIELD_POS_MATCH_EPS;
  return airfields.find(a =>
    Math.abs(a.lat - wp.lat) < eps && Math.abs(a.lng - wp.lng) < eps
  ) || null;
}


// A turning point only means something on an out-and-back: the route leaves an airfield and
// comes home to the same one, and the turn is where it starts back. On a route that ends
// somewhere else there is no "return" to separate from an "outbound", so the inspector dims
// the action rather than letting a pilot mark a far end that nothing can use.
function routeReturnsHome() {
  const wps = (typeof state !== 'undefined' && state.waypoints) || [];
  if (wps.length < 3) return false;
  const first = airfieldAtWaypoint(wps[0]);
  const last = airfieldAtWaypoint(wps[wps.length - 1]);
  return !!(first && last && first.name === last.name);
}
window.routeReturnsHome = routeReturnsHome;

// Airfield symbols as the CAAI CVFR chart's own legend draws them (the מקרא on the chart's east
// edge): a civil field is its runways, outlined in blue, with the aerodrome reference point
// (ARP) as a ringed cross; a military field is a double circle. The chart draws the outline
// to scale; the runway length is not in airfields.json, so here it is a fixed-size bar along
// the designator (a 12/30 bar lies along 120°/300°). A field with no runway data gets the ARP
// alone. Reporting points are the chart's triangles -- see drawReportingPointSymbol.
function runwayBearingsDeg(af) {
  const out = [];
  for (const rw of (af && Array.isArray(af.runways) ? af.runways : [])) {
    const n = parseInt(String(rw).split('/')[0], 10);   // '08/26' -> 80°; L/R/C suffixes ignored
    if (Number.isFinite(n) && n >= 1 && n <= 36) out.push(n * 10);
  }
  return out;
}
// Whether the field's symbol carries runway bars: designators, or else its runways' own ends.
function airfieldHasRunwaySymbol(af) {
  return runwayBearingsDeg(af).length > 0 || !!(af && Array.isArray(af.runwayGeom) && af.runwayGeom.length);
}
// Screen angle (radians) of each runway at this field. Runway designators are magnetic; the
// direction comes from a projected offset, as for the aircraft symbol, so the bars stay right
// on a rotated (heading-up) chart.
function runwayScreenAngles(af, s) {
  const mag = typeof fromMagnetic === 'function' ? fromMagnetic : (d => d);
  // No designators in the data (10 of the 19 civil fields: LLRS, LLEV, LLFK...): the runways'
  // own ends give the directions. Without this, zoomed out past the frames, such a field drew
  // only the small ARP crosshair while its neighbours kept their runway symbol -- "some
  // airfields disappear on zoom out, some stay".
  if (!runwayBearingsDeg(af).length && af && Array.isArray(af.runwayGeom) && af.runwayGeom.length) {
    return af.runwayGeom.map(([a1, o1, a2, o2]) => {
      const p = proj({ lat: a1, lng: o1 }), q = proj({ lat: a2, lng: o2 });
      return Math.atan2(q.y - p.y, q.x - p.x);
    });
  }
  return runwayBearingsDeg(af).map((deg) => {
    const to = mag(deg) * Math.PI / 180;
    const p2 = proj({ lat: af.lat + Math.cos(to) * 0.02,
                      lng: af.lng + Math.sin(to) * 0.02 / Math.cos(af.lat * Math.PI / 180) });
    return Math.atan2(p2.y - s.y, p2.x - s.x);
  });
}
// `angles` overrides the projected runway directions (the legend swatch has no map position).
function drawAirfieldSymbol(ctx, s, r, af, angles) {
  const blue = tune('airfieldFillColor');
  const ink = tune('airfieldOutlineColor');
  const halo = tune('airfieldCenterColor');
  const lw = tune('airfieldStrokeWidthPx');
  ctx.save();
  if (af && af.type === 'military') {
    // ש"ת צבאי: a double circle.
    for (const [rr, w] of [[r, lw + 2], [r, lw], [r * 0.5, lw]]) {
      ctx.beginPath();
      ctx.arc(s.x, s.y, rr, 0, Math.PI * 2);
      ctx.lineWidth = w;
      ctx.strokeStyle = w > lw ? halo : ink;
      ctx.stroke();
    }
    ctx.restore();
    return;
  }
  const rwys = Array.isArray(angles) ? angles : runwayScreenAngles(af, s);
  // Zoomed in, the runways themselves: where the field's real runway (OpenStreetMap ends, in
  // runwayGeom) would draw longer than the symbol, it is drawn at its true place, length and
  // direction -- on top of the chart's own runway -- instead of a fixed-size icon beside it.
  // The ARP crosshair below keeps its size. Not for the legend swatch (`angles` given).
  if (!Array.isArray(angles) && af && Array.isArray(af.runwayGeom) && af.runwayGeom.length
      && drawTrueRunways(ctx, af, r, blue, halo, lw)) {
    drawArp(ctx, s, r, true, ink, halo, lw);
    ctx.restore();
    return;
  }
  if (rwys.length) {
    // שדה תעופה: each runway a blue outline with a light inside.
    const len = r * 1.8;                 // half-length
    const wid = Math.max(2, r * 0.32);   // half-width
    ctx.lineJoin = 'miter';
    for (const a of rwys) {
      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.rotate(a);
      ctx.beginPath();
      ctx.rect(-len, -wid, len * 2, wid * 2);
      ctx.fillStyle = halo;
      ctx.fill();
      ctx.lineWidth = lw;
      ctx.strokeStyle = blue;
      ctx.stroke();
      ctx.restore();
    }
  }
  drawArp(ctx, s, r, rwys.length > 0, ink, halo, lw);
  ctx.restore();
}
// ARP: a ring with a cross through it, smaller when the runways carry the symbol.
function drawArp(ctx, s, r, withRunways, ink, halo, lw) {
  const ar = withRunways ? Math.max(2.5, r * 0.34) : r * 0.8;
  const tick = withRunways ? ar * 0.35 : ar * 0.45;
  ctx.beginPath();
  ctx.arc(s.x, s.y, ar, 0, Math.PI * 2);
  ctx.moveTo(s.x, s.y - ar - tick); ctx.lineTo(s.x, s.y + ar + tick);
  ctx.moveTo(s.x - ar - tick, s.y); ctx.lineTo(s.x + ar + tick, s.y);
  ctx.lineCap = 'round';
  ctx.lineWidth = lw + (withRunways ? 1 : 2);
  ctx.strokeStyle = halo;
  ctx.stroke();
  ctx.lineWidth = withRunways ? Math.max(1, lw * 0.8) : lw;
  ctx.strokeStyle = ink;
  ctx.stroke();
}
// Each runway between its true ends, when that is longer on screen than the symbol would be.
// Width: the real runway's (tunable, metres) or the symbol's, whichever is wider. Returns false
// (draw the symbol instead) while the true runway would be smaller than the icon.
function drawTrueRunways(ctx, af, r, blue, halo, lw) {
  // On the CVFR chart, the chart's own bar where it was measured ("match square to map"): its
  // ends and its width, so the drawing lies on what the pilot reads. On any other map (satellite
  // above all) the runway where it really is.
  const onChart = typeof currentLayerName === 'function' && currentLayerName() === 'CVFR';
  if (onChart && Array.isArray(af.runwayChart) && af.runwayChart.length) {
    return drawRunwayBars(ctx, af.runwayChart, r, blue, halo, lw, true);
  }
  return drawRunwayBars(ctx, af.runwayGeom, r, blue, halo, lw, false);
}
function drawRunwayBars(ctx, geom, r, blue, halo, lw, chartWidths) {
  let ends = geom.map(([a1, o1, a2, o2]) => [proj({ lat: a1, lng: o1 }), proj({ lat: a2, lng: o2 })]);
  const longest = Math.max(...ends.map(([p, q]) => Math.hypot(q.x - p.x, q.y - p.y)));
  // Zoomed out, the runways stop shrinking at a minimum size instead of collapsing into the
  // small symbol: the frame shrank with the map to ~25 px and then became a 4 px-wide sliver
  // (reported: "LLBG blue square resizes with zoom until it's way too small"). Held at that
  // size about their middle, in their own shape and direction (LLBG's crossing runways stay
  // crossed). Below airfieldRunwayMinZoom the symbol takes over, as before, for the
  // country-wide view.
  const minPx = Number(tune('airfieldRunwayMinPx')) || 20;
  // Metres to pixels at the map's true scale, before any stretching: the width is drawn from
  // this, so only the length is held at the minimum. Scaling the width by the same factor made
  // a short, wide-barred field balloon as the map zoomed out (reported: "some airfields grow
  // out of proportion to the zoom, LLBG looks ok" -- LLRS's frame was several times its chart
  // bar's width; LLBG's long runways never needed stretching).
  const g = geom[0];
  const pxPerM = Math.hypot(ends[0][1].x - ends[0][0].x, ends[0][1].y - ends[0][0].y)
    / Math.max(1, haversineM(g[0], g[1], g[2], g[3]));
  let k = 1;
  if (longest < minPx) {
    if (typeof map !== 'undefined' && map.getZoom && map.getZoom() < (Number(tune('airfieldRunwayMinZoom')) || 10)) return false;
    if (!(longest > 0)) return false;
    k = minPx / longest;
    let cx = 0, cy = 0;
    for (const [p, q] of ends) { cx += p.x + q.x; cy += p.y + q.y; }
    cx /= ends.length * 2; cy /= ends.length * 2;
    const at = (p) => ({ x: cx + (p.x - cx) * k, y: cy + (p.y - cy) * k });
    ends = ends.map(([p, q]) => [at(p), at(q)]);
  }
  ctx.lineJoin = 'miter';
  for (let i = 0; i < ends.length; i++) {
    const [p, q] = ends[i];
    // The chart bar's own width (measured, outline to outline); a real runway's 30 m otherwise.
    const wM = chartWidths && Number.isFinite(geom[i][4]) ? geom[i][4] : (tune('airfieldRunwayWidthM') || 30);
    const half = Math.max(Math.max(2, r * 0.32), wM * pxPerM / 2);
    const lwHere = chartWidths ? Math.max(lw, half * 0.45) : lw;     // the chart's thick blue frame
    const ang = Math.atan2(q.y - p.y, q.x - p.x), len = Math.hypot(q.x - p.x, q.y - p.y);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(ang);
    ctx.beginPath();
    // Inset by half the frame, so the frame's outer edge is the bar's outer edge.
    const inset = chartWidths ? lwHere / 2 : 0;
    ctx.rect(inset, -half + inset, len - inset * 2, half * 2 - inset * 2);
    ctx.fillStyle = halo;
    ctx.fill();
    ctx.lineWidth = lwHere;
    ctx.strokeStyle = blue;
    ctx.stroke();
    ctx.restore();
  }
  return true;
}
function haversineM(la1, lo1, la2, lo2) {
  const R = 6371000, t = Math.PI / 180;
  const a = Math.sin((la2 - la1) * t / 2) ** 2 + Math.cos(la1 * t) * Math.cos(la2 * t) * Math.sin((lo2 - lo1) * t / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
function drawAirfields() {
  if (!showAirfields || !airfields || airfields.length === 0) return;
  if (!layerShownAtZoom('airfieldMinZoom')) return;
  const showLabels = map.getZoom() >= tune('airfieldLabelMinZoom');
  const shrink = chartZoomOutScale();
  const r = tune('airfieldMarkerRadiusPx') * symbolZoomScale() * shrink;
  const labelOffset = tune('airfieldLabelOffsetPx') * shrink;
  for (const af of airfields) {
    if (routeOccupiesPoint(af)) continue;
    const s = proj(af);                  // no viewport cull: also drawn into
                                         // the larger PNG-export canvas
    drawAirfieldSymbol(octx, s, r, af);
    octx.font = `bold ${chartZoomOutTextPx(mapTextPx('airfieldLabelFontPx'))}px sans-serif`;
    octx.textAlign = 'left';
    octx.textBaseline = 'middle';
    if (showLabels) {
      const label = ltrIsolate(referenceOverlayLabel(af, 'airfield'));
      octx.lineWidth = tune('airfieldLabelHaloPx');
      octx.strokeStyle = colorWithAlpha(tune('overlayLabelHaloColor'), tune('overlayLabelHaloAlpha'));
      // Clear of the runway outlines, which reach past the ARP.
      const lx = s.x + (af.type !== 'military' && airfieldHasRunwaySymbol(af) ? r * 1.8 : r) + labelOffset;
      octx.strokeText(label, lx, s.y);
      octx.fillStyle = tune('airfieldOutlineColor');
      octx.fillText(label, lx, s.y);
    }
  }
  octx.lineWidth = 1;   // ctx reset
}

// ICAO reporting-point symbol: a filled triangle for a compulsory point, an open one for a
// point on request (and for the few with no class in the data).
function drawReportingPointSymbol(ctx, x, y, r, compulsory, fill) {
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.lineTo(x + r * 0.866, y + r * 0.5);
  ctx.lineTo(x - r * 0.866, y + r * 0.5);
  ctx.closePath();
  ctx.fillStyle = fill || (compulsory ? tune('inkColor') : tune('navWaypointDotColor'));
  ctx.fill();
  ctx.lineJoin = 'round';
  ctx.strokeStyle = tune('inkColor');
  ctx.stroke();
  ctx.lineJoin = 'miter';
}
// The chart's frequency-change symbol: the reporting-point triangle with a magenta dot in it
// ("נקודת מעבר קשר בין יחידות מבקרות", the CVFR and LSA legends alike). Drawn on the point
// itself, so a pilot sees where to change frequency before a route goes through it -- the
// callout arrow only appears on a route. commChangeDot turns it off.
function drawCommChangeDot(ctx, x, y, r) {
  ctx.beginPath();
  ctx.arc(x, y + r * 0.12, Math.max(1.5, r * 0.38), 0, Math.PI * 2);
  ctx.fillStyle = tune('commChangeDotColor');
  ctx.fill();
}
function commChangeDotsOn() {
  return !!(typeof showCommChange !== 'undefined' && showCommChange &&
    tune('commChangeDot') !== false && commChangeMap);
}
function isCommChangePointShown(wp) {
  if (!wp || !commChangeDotsOn()) return false;
  const point = commChangeMap[wp.name];
  if (!point || !point.commChange) return false;
  if (typeof isCommChangeSuppressed === 'function' && isCommChangeSuppressed(wp.name)) return false;
  return layerShownAtZoom('commChangeMinZoom');
}
function drawNavWaypoints() {
  if (!showNavWP || !navWP || navWP.length === 0) return;
  // Suppress nav-WP symbol when a route waypoint sits on it (by position),
  // regardless of whether the WP name was changed after snapping.
  if (!layerShownAtZoom('navWpMinZoom')) return;
  const showLabels = map.getZoom() >= tune('navWpLabelMinZoom');
  const shrink = chartZoomOutScale();
  const r = tune('reportingPointRadiusPx') * symbolZoomScale() * shrink;
  const labelOffset = tune('navWaypointLabelOffsetPx') * shrink;
  octx.font = `bold ${chartZoomOutTextPx(mapTextPx('navWaypointLabelFontPx'))}px sans-serif`;
  octx.textAlign = 'left';
  octx.textBaseline = 'middle';
  for (const wp of navWP) {
    if (routeOccupiesPoint(wp)) continue;
    const s = proj(wp);                  // no viewport cull: also drawn into
                                         // the larger PNG-export canvas
    octx.lineWidth = tune('navWaypointStrokeWidthPx');
    drawReportingPointSymbol(octx, s.x, s.y, r, wp.report === 'mandatory');
    if (isCommChangePointShown(wp)) drawCommChangeDot(octx, s.x, s.y, r);
    if (showLabels) {
      const label = ltrIsolate(referenceOverlayLabel(wp, 'navwp'));
      octx.lineWidth = tune('navWaypointLabelHaloPx');
      octx.strokeStyle = colorWithAlpha(tune('overlayLabelHaloColor'), tune('overlayLabelHaloAlpha'));
      octx.strokeText(label, s.x + labelOffset, s.y);
      octx.fillStyle = tune('inkColor');
      octx.fillText(label, s.x + labelOffset, s.y);
    }
  }
  octx.lineWidth = 1;   // ctx reset
}

// VOR/DME station overlay. Each station draws its chart symbol (see drawVorSymbol) with an
// ident + frequency label. The selected
// reference VOR is highlighted so it is obvious which one feeds the radial/
// DME readouts. Gated by the "Show VOR stations" toggle.
// `force` draws the stations regardless of the "Show VOR stations" toggle —
// used by the PNG export so the exported chart shows the stations and their
// ident/frequency labels whenever it carries VOR info (plan-card Radial/DME
// columns), even with the toggle off or below the normal label zoom threshold.
// The station symbol, in one place: the chart convention for what the station IS.
//   VOR        a hexagon (points left and right) with a centre dot
//   VOR/DME    a square with the hexagon inside it -- its corners cut across -- and the dot
//   DME        a square with a centre dot
// Shared with the map legend's swatch (ui.js paints it into a small canvas), so the key and
// the map cannot drift apart; stroke and dot are ratios of the radius. `r` is half the
// square's side (and the hexagon's point-to-centre distance). `tickLen` is unused since the
// compass-rose glyph went; kept so callers' arguments still line up.
function vorKind(type) {
  const t = String(type || '').toUpperCase();
  const vor = /VOR|VORTAC/.test(t);
  const dme = /DME|TACAN|VORTAC/.test(t);
  if (vor && dme) return 'vordme';
  if (dme) return 'dme';
  return 'vor';
}
function drawVorSymbol(ctx, x, y, r, col, lineWidth, tickLen, type) {
  const kind = vorKind(type === undefined ? 'VOR/DME' : type);
  ctx.save();
  ctx.strokeStyle = col;
  ctx.fillStyle = col;
  ctx.lineWidth = lineWidth;
  ctx.lineJoin = 'miter';
  ctx.beginPath();
  if (kind === 'vor') {
    // Regular hexagon, points at left and right.
    for (let i = 0; i < 6; i++) {
      const a = i * Math.PI / 3;
      const px = x + r * Math.cos(a), py = y + r * Math.sin(a);
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
  } else {
    ctx.rect(x - r, y - r, 2 * r, 2 * r);
    if (kind === 'vordme') {
      // The hexagon inside: its flat top and bottom are the square's, its points touch the
      // square's sides -- so only the four slanted edges are drawn, cutting the corners.
      ctx.moveTo(x - r / 2, y - r); ctx.lineTo(x - r, y); ctx.lineTo(x - r / 2, y + r);
      ctx.moveTo(x + r / 2, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x + r / 2, y + r);
    }
  }
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y, Math.max(1.5, r * 0.22), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawVors(force) {
  if ((!showVorStations && !force) || !vors || !vors.length) return;
  if (!force && !layerShownAtZoom('vorMinZoom')) return;
  const r = tune('vorMarkerRadiusPx') * (force ? 1 : symbolZoomScale());
  const showLabels = !!force || map.getZoom() >= tune('vorLabelMinZoom');
  octx.save();
  octx.textAlign = 'left';
  octx.textBaseline = 'middle';
  octx.font = `bold ${mapTextPx('vorLabelFontPx')}px sans-serif`;
  // Published coverage ring for the SELECTED station, drawn first so the marker and
  // label sit on top of it. Radius is the AIP ENR 4.1 coverage figure, so it shows
  // where the station is actually usable — several are far smaller than pilots
  // assume (BSA 15 NM, ROP 20 NM) and two publish none at all.
  // Selecting a station on the map rings it immediately — that is what a pilot is
  // asking when they tap it. The inspector-only override and the global reference
  // VOR also ring, in that order of precedence.
  let selectedStation = (state.selected && state.selected.type === 'vor' &&
    vors[state.selected.index]) ? vors[state.selected.index].ident : null;
  // ...unless the pilot cleared the reference on that very station (setReferenceVor): the
  // selection ring is an answer to "what does this one cover", and clearing is the pilot
  // saying they are done with it. Any other station still rings on selection.
  if (typeof vorRingSuppressed === 'function' && vorRingSuppressed(selectedStation)) {
    selectedStation = null;
  }
  const selIdent = selectedStation ||
    (typeof inspectorVorRef === 'string' && inspectorVorRef) || vorRef;
  // One reference ring, drawn for VOR 1 (the selected / inspector / tuned station) and again for
  // VOR 2's tuned station in its own colour, so both coverages read on the chart.
  function drawVorRing(v, color) {
    if (!v || !(v.coverageNm > 0) || typeof notamCirclePoints !== 'function') return;
    const pts = notamCirclePoints(v.lat, v.lng, v.coverageNm, tune('vorRangeRingSteps'))
      .map(c => proj({ lat: c[0], lng: c[1] }));
    // Guarded like every other polygon path here: the step count is a tuning key the gist can
    // set to 0, and pts[0] on an empty array threw inside draw(). Skip only the ring.
    if (pts.length < 3) return;
    octx.save();
    octx.beginPath();
    octx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) octx.lineTo(pts[i].x, pts[i].y);
    octx.closePath();
    octx.setLineDash([tune('vorRangeRingDashPx'), tune('vorRangeRingGapPx')]);
    octx.lineWidth = tune('vorRangeRingWidthPx');
    octx.strokeStyle = colorWithAlpha(color, tune('vorRangeRingAlpha'));
    octx.stroke();
    octx.setLineDash([]);
    if (tune('vorRangeRingLabel')) {
      const top = pts.reduce((a, b) => (b.y < a.y ? b : a), pts[0]);
      const txt = v.ident + ' ' + v.coverageNm + ' NM';
      octx.font = `bold ${mapTextPx('vorLabelFontPx')}px sans-serif`;
      octx.textAlign = 'center';
      octx.textBaseline = 'bottom';
      octx.lineWidth = tune('overlayLabelHaloWidthPx');
      octx.strokeStyle = colorWithAlpha(tune('overlayLabelHaloColor'), tune('overlayLabelHaloAlpha'));
      octx.strokeText(txt, top.x, top.y - tune('vorRangeRingLabelGapPx'));
      octx.fillStyle = colorWithAlpha(color, tune('vorRangeRingLabelAlpha'));
      octx.fillText(txt, top.x, top.y - tune('vorRangeRingLabelGapPx'));
    }
    octx.restore();
  }
  // Every reference rings, in its slot's colour, AND the selected station rings (what does it
  // cover) -- opening one station's inspector must not hide the others' rings (reported: opening
  // VOR 2 hid VOR 1's circle). A station tuned as VOR 2 always rings in VOR 2's colour, so
  // pressing "Use as VOR 2" recolours it at once rather than on inspector close. Deduped by ident.
  const ringColorFor = (id) => tune(id && typeof vorRef2 === 'string' && id === vorRef2
    ? 'vorRangeRingColor2' : 'vorRangeRingColor');
  const ringIds = [];
  const addRing = (id) => { if (id && typeof id === 'string' && !ringIds.includes(id)) ringIds.push(id); };
  addRing(selectedStation);                                              // the inspected station
  addRing(typeof inspectorVorRef === 'string' ? inspectorVorRef : null); // per-view override
  addRing(typeof vorRef === 'string' ? vorRef : null);                   // VOR 1
  addRing(typeof vorRef2 === 'string' ? vorRef2 : null);                 // VOR 2
  for (const id of ringIds) drawVorRing(vors.find(v => v.ident === id), ringColorFor(id));

  for (const v of vors) {
    const s = proj(v);
    const sel = v.ident === selIdent;
    // VOR2's tuned station gets its own colour, so both references read apart on the map. VOR1
    // wins when (improbably) the same station is both.
    const sel2 = !sel && typeof vorRef2 === 'string' && vorRef2 && v.ident === vorRef2;
    const col = sel ? tune('vorSelectedColor') : (sel2 ? tune('vorSelectedColor2') : tune('vorMarkerColor'));
    drawVorSymbol(octx, s.x, s.y, r, col, tune('vorMarkerWidthPx') * ((sel || sel2) ? 1.6 : 1), undefined, v.type);
    if (showLabels) {
      const label = v.ident + '  ' + (typeof vorEffectiveFreq === 'function' ? vorEffectiveFreq(v) : v.freq);
      const lx = s.x + r + 6, ly = s.y;
      octx.lineWidth = tune('overlayLabelHaloWidthPx');
      octx.strokeStyle = colorWithAlpha(tune('overlayLabelHaloColor'), tune('overlayLabelHaloAlpha'));
      octx.strokeText(label, lx, ly);
      octx.fillStyle = col;
      octx.fillText(label, lx, ly);
    }
  }
  octx.restore();
  octx.lineWidth = 1;   // ctx reset
}

// Courses out of a VOR (asked: "For each VOR, add an option to add a course from it, that will
// draw a line in that direction, until the vor distance circle"; "Length is the vor known
// length"). Each is a magnetic radial from the station out to its published coverage, on the
// same flat ring notamCirclePoints draws, so the line ends on the circle. A station with no
// published coverage (Ramon: its AIP ENR 4.1 row gives none) is drawn to the
// vorCourseUnpublishedNm default, and its inspector says so; asked "why ramon radial input is
// dimed?". A DME-only station has no radial, so no line. state.vorCourses holds them; they are
// part of the route.
function vorCourseLenNm(v) {
  if (!v || v.dmeOnly) return 0;
  return v.coverageNm > 0 ? v.coverageNm : Number(tune('vorCourseUnpublishedNm')) || 0;
}
window.vorCourseLenNm = vorCourseLenNm;
function vorCourseLines() {
  const list = Array.isArray(state.vorCourses) ? state.vorCourses : [];
  const out = [];
  list.forEach((c, i) => {
    const v = c && typeof vorByIdent === 'function' ? vorByIdent(c.vor) : null;
    const len = vorCourseLenNm(v);
    if (!(len > 0) || !Number.isFinite(c.crs)) return;
    const a = fromMagnetic(c.crs) * Math.PI / 180;
    const dLat = len / 60;
    const dLng = len / 60 / Math.max(0.2, Math.cos(v.lat * Math.PI / 180));
    out.push({ i, vor: v.ident, crs: c.crs, start: { lat: v.lat, lng: v.lng },
      end: { lat: v.lat + dLat * Math.cos(a), lng: v.lng + dLng * Math.sin(a) },
      label: v.ident + ' R-' + String(c.crs).padStart(3, '0') });
  });
  return out;
}
window.vorCourseLines = vorCourseLines;

function drawVorCourses() {
  const lines = vorCourseLines();
  if (!lines.length) return;
  const sc = typeof symbolZoomScale === 'function' ? Math.max(1, symbolZoomScale()) : 1;
  const col = tune('vorCourseColor');
  octx.save();
  octx.lineWidth = tune('vorCourseWidthPx') * sc;
  octx.lineCap = 'round';
  octx.font = `bold ${tune('vorCourseFontPx') * sc}px sans-serif`;
  octx.textBaseline = 'middle';
  for (const l of lines) {
    const a = proj(l.start), b = proj(l.end);
    octx.strokeStyle = col;
    octx.beginPath(); octx.moveTo(a.x, a.y); octx.lineTo(b.x, b.y); octx.stroke();
    // The label just past the outer end, along the line, so it reads where the course ends.
    const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
    const gap = 6 * sc;
    const lx = b.x + dx / len * gap, ly = b.y + dy / len * gap;
    octx.textAlign = dx >= 0 ? 'left' : 'right';
    octx.lineWidth = tune('overlayLabelHaloWidthPx');
    octx.strokeStyle = colorWithAlpha(tune('overlayLabelHaloColor'), tune('overlayLabelHaloAlpha'));
    octx.strokeText(l.label, lx, ly);
    octx.fillStyle = col;
    octx.fillText(l.label, lx, ly);
    octx.lineWidth = tune('vorCourseWidthPx') * sc;
  }
  octx.restore();
}
window.drawVorCourses = drawVorCourses;

// A VOR course from a spot (asked: "add to the right click menu a 'Course to VOR from here', with
// a dropdown to select a VOR", "with a TO/FROM dropdown", "TO does -180 to the radial"). FROM is
// the radial the spot is on; TO is that radial -180, the course to fly to the station. Shown while
// the spot's What's here panel carries it (state.selected.vorCrs), as an arrow: TO from the spot to the
// station, FROM out of the station through the spot.
// The stations a course can be read from, nearest the spot first: those with a radial (not
// DME-only) within the readout range.
function vorsNearPoint(lat, lng) {
  const maxNm = Number(tune('vorReadoutMaxNm')) || 200;
  const out = [];
  for (const v of (Array.isArray(vors) ? vors : [])) {
    if (v.dmeOnly) continue;
    const rd = vorRadialDme(v, lat, lng);
    if (rd && Number(rd.dme) <= maxNm) out.push({ v, dme: rd.dme });
  }
  return out.sort((a, b) => Number(a.dme) - Number(b.dme));
}
window.vorsNearPoint = vorsNearPoint;
// { crs: '087', dir, ident, dme, label } -- the course as the row and the map label read it.
function vorCourseHere(ident, dir, lat, lng) {
  const v = typeof vorByIdent === 'function' ? vorByIdent(ident) : null;
  const rd = v && !v.dmeOnly ? vorRadialDme(v, lat, lng) : null;
  if (!rd) return null;
  const r = Number(rd.radial);
  const to = dir !== 'from';
  // 1..360, as a course is said: 180 -180 is 360, not 000.
  const crs = String((to ? (r + 180) % 360 : r) || 360).padStart(3, '0');
  const label = S.vorCrsHereText ? S.vorCrsHereText(crs, to, v.ident, rd.dme)
    : crs + '°M ' + (to ? 'TO' : 'FROM') + ' ' + v.ident + ' · ' + rd.dme + ' NM';
  // Beyond the station's published coverage (AIP ENR 4.1): the course is still given, and the
  // panel warns that the station may not be received there.
  const cov = Number(v.coverageNm);
  const outOfRange = cov > 0 && Number(rd.dme) > cov;
  return { v, crs, dir: to ? 'to' : 'from', ident: v.ident, dme: rd.dme, label, coverageNm: cov > 0 ? cov : null, outOfRange };
}
window.vorCourseHere = vorCourseHere;
// The arrow on the map for the selected spot's course, or null.
function vorCourseHereLine() {
  const s = state.selected;
  if (!s || s.type !== 'coord' || !s.vorCrs || !Number.isFinite(s.lat) || !Number.isFinite(s.lng)) return null;
  const c = vorCourseHere(s.vorCrs.vor, s.vorCrs.dir, s.lat, s.lng);
  if (!c) return null;
  const spot = { lat: s.lat, lng: s.lng }, st = { lat: c.v.lat, lng: c.v.lng };
  return c.dir === 'to' ? { from: spot, to: st, label: c.label, spot: 'from' }
    : { from: st, to: spot, label: c.label, spot: 'to' };
}
window.vorCourseHereLine = vorCourseHereLine;
// Drawn as the VOR course lines are (their colour, width and label size), dashed so it reads as
// a reading rather than something on the route, with an arrowhead the way it is flown and the
// course along it, beside the spot.
// The spot What's here is open on (a held / right-clicked / typed position), or null. Shown
// as the filled dot whether or not a VOR course is chosen (asked: "show the dot if no VOR was
// selected"), and it drags either way.
function pointDetailsSpot() {
  const s = state.selected;
  return s && s.type === 'coord' && Number.isFinite(s.lat) && Number.isFinite(s.lng) ? { lat: s.lat, lng: s.lng } : null;
}
window.pointDetailsSpot = pointDetailsSpot;
function vorCourseSpotRadius(sc) { return Math.max(4, 2.5 * tune('vorCourseWidthPx') * sc); }
function drawSpotDot(p, r, w) {
  octx.beginPath(); octx.arc(p.x, p.y, r, 0, Math.PI * 2);
  octx.fillStyle = tune('vorCourseColor'); octx.fill();
  octx.lineWidth = Math.max(1, w * 0.75); octx.strokeStyle = tune('vorCourseSpotRingColor'); octx.stroke();
}
// Where the course's text goes: along the line from the spot's circle, on whichever end the spot is. Mid-line
// it was off the screen on a long course (asked: "i need to move map to see it"). Where the line leaves the
// screen too soon for it, on the other side of the spot; on a line shorter than the text, in its middle.
// p: the spot, q: the station (screen px); w: the text's width. -> { x, y, ang, align }
function vorCourseLabelAt(p, q, w, gap, size) {
  const len = Math.hypot(q.x - p.x, q.y - p.y) || 1, ux = (q.x - p.x) / len, uy = (q.y - p.y) / len;
  let ang = Math.atan2(uy, ux);
  const turned = ang > Math.PI / 2 || ang <= -Math.PI / 2;      // never upside down
  if (turned) ang += ang > 0 ? -Math.PI : Math.PI;
  if (len < gap + w) return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, ang, align: 'center' };
  const seen = (d) => { const x = p.x + ux * d, y = p.y + uy * d; return x >= 0 && y >= 0 && x <= size.x && y <= size.y; };
  const side = !seen(gap + w) && seen(-gap - w) ? -1 : 1;
  return { x: p.x + ux * gap * side, y: p.y + uy * gap * side, ang, align: (side > 0) === turned ? 'right' : 'left' };
}
window.vorCourseLabelAt = vorCourseLabelAt;
function drawVorCourseHere() {
  const l = vorCourseHereLine();
  const sc = typeof symbolZoomScale === 'function' ? Math.max(1, symbolZoomScale()) : 1;
  if (!l) {
    const sp = pointDetailsSpot();
    if (!sp) return;
    octx.save();
    drawSpotDot(proj(sp), vorCourseSpotRadius(sc), tune('vorCourseWidthPx') * sc);
    octx.restore();
    return;
  }
  const a = proj(l.from), b = proj(l.to);
  const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
  if (!(len > 1)) return;
  const ux = dx / len, uy = dy / len;
  const col = tune('vorCourseColor');
  const w = tune('vorCourseWidthPx') * sc;
  const ah = Math.max(8, 4 * w);
  // A circle on the spot (asked: "add a circle in the end of the vor dotted line"): the line's
  // start for TO, its end for FROM, where the arrowhead then stops at the circle's edge.
  const cr = vorCourseSpotRadius(sc);
  const spotAtEnd = l.spot === 'to';
  const tip = spotAtEnd ? { x: b.x - ux * cr, y: b.y - uy * cr } : b;
  const tail = spotAtEnd ? a : { x: a.x + ux * cr, y: a.y + uy * cr };
  octx.save();
  octx.strokeStyle = col; octx.fillStyle = col;
  octx.lineWidth = w; octx.lineCap = 'round';
  octx.setLineDash([tune('vorCourseDashPx') * sc, tune('vorCourseGapPx') * sc]);
  octx.beginPath(); octx.moveTo(tail.x, tail.y); octx.lineTo(tip.x - ux * ah, tip.y - uy * ah); octx.stroke();
  octx.setLineDash([]);
  octx.beginPath();
  octx.moveTo(tip.x, tip.y);
  octx.lineTo(tip.x - ux * ah - uy * ah * 0.45, tip.y - uy * ah + ux * ah * 0.45);
  octx.lineTo(tip.x - ux * ah + uy * ah * 0.45, tip.y - uy * ah - ux * ah * 0.45);
  octx.closePath(); octx.fill();
  const sp = spotAtEnd ? b : a;
  // Filled, and it drags (interact.js 'vorcrs'): a white ring keeps it apart from the chart.
  drawSpotDot(sp, cr, w);
  // The label beside the spot, turned along the line, on a halo over the chart.
  octx.font = `bold ${tune('vorCourseFontPx') * sc}px sans-serif`;
  const at = vorCourseLabelAt(sp, spotAtEnd ? a : b, octx.measureText(l.label).width, cr + (spotAtEnd ? ah : 0) + 4 * sc, map.getSize());
  octx.translate(at.x, at.y);
  octx.rotate(at.ang);
  octx.textAlign = at.align;
  octx.textBaseline = 'bottom';
  octx.direction = 'ltr';
  const ly = -4 * sc;
  octx.lineWidth = tune('overlayLabelHaloWidthPx');
  octx.strokeStyle = colorWithAlpha(tune('overlayLabelHaloColor'), tune('overlayLabelHaloAlpha'));
  octx.strokeText(l.label, 0, ly);
  octx.fillText(l.label, 0, ly);
  octx.restore();
}
window.drawVorCourseHere = drawVorCourseHere;
// The spot's circle under a screen point (a little larger than drawn, to grab with a mouse;
// `reach` px more for a finger).
function hitVorCourseSpot(x, y, reach) {
  const spot = pointDetailsSpot();
  if (!spot) return false;
  const sp = proj(spot);
  const sc = typeof symbolZoomScale === 'function' ? Math.max(1, symbolZoomScale()) : 1;
  const r = vorCourseSpotRadius(sc) + 5 + (reach || 0);
  return Math.hypot(sp.x - x, sp.y - y) <= r;
}
window.hitVorCourseSpot = hitVorCourseSpot;

// --- reporting-type overlay -------------------------------------------
// The CVFR chart's סוג דיווח class lives inline on each nav-waypoint as
// `report` ('mandatory' = חובה, 'onRequest' = דרישה). reportingFor() resolves
// a route-waypoint or nav-WP name (code or either locale label) to its class.
let _reportIndex = null;
let _reportIndexFor = null;
function reportingFor(name) {
  if (!name || !navWP || !navWP.length) return null;
  if (_reportIndexFor !== navWP) {
    _reportIndex = Object.create(null);
    for (const w of navWP) if (w.report) _reportIndex[w.name] = w.report;
    _reportIndexFor = navWP;
  }
  // `name` is guaranteed truthy by the guard above.
  const key = typeof canonicalNavWaypointName === 'function'
    ? canonicalNavWaypointName(name) : String(name).trim();
  return (key && _reportIndex[key]) || null;
}
// Small "M" badge on mandatory (חובה) reporting points so they stand out on
// the chart. Drawn as its own pass — independent of the nav-WP dot overlay —
// so it tracks the dedicated "Show mandatory reports" toggle. On-request
// points are not badged (they are the common case); the inspector still
// reports both classes for any selected waypoint.
// "Show mandatory reports": the chart's compulsory-report symbol (a filled triangle) beside
// every compulsory point, so it still shows where a route waypoint covers the point or the
// nav-waypoint layer is off. Where that layer already draws the point as a filled triangle,
// a second one beside it would say nothing more.
function drawReportingBadges() {
  if (!showReporting || !navWP || !navWP.length) return;
  const r = tune('reportBadgeRadiusPx');
  const off = tune('reportBadgeOffsetPx');
  octx.save();
  octx.lineWidth = tune('reportBadgeStrokeWidthPx');
  for (const wp of navWP) {
    if (wp.report !== 'mandatory') continue;
    if (showNavWP && !routeOccupiesPoint(wp)) continue;
    const s = proj(wp);
    drawReportingPointSymbol(octx, s.x + off, s.y - off, r, true);
  }
  octx.restore();
  octx.lineWidth = 1;   // ctx reset
}

// Comm-change rings. Drawn independently of the nav-WP
// dot layer: the "Show Comm Changes" toggle marks frequency-boundary points
// whether or not the full 173-dot reporting-point overlay is on. Positions
// come from the same navWP dataset, so navWP must be loaded when this layer
// is enabled (toggle handler + boot ensure that). When both layers are on,
// the dot is drawn by drawNavWaypoints() and the ring here — once each.
// Where the ATIS reminder will fire: walk back from the destination by the lead time at the
// legs' planned speeds, and mark that point on the route. It answers "when does this happen"
// before the flight rather than during it, which is when a pilot can still do something about
// it -- move the point by changing the lead time, or by planning a slower leg.
//
// Only drawn while a fix is driving the map (recording or Location), because that is when the
// reminder can actually fire: a marker for an alert that is not armed would be a promise the
// app is not keeping.
function atisAlertPoint() {
  // Any live position, the simulator included: from the map's point of view a sim feed and a
  // real fix are the same thing, and a flight tested in the sim must show what the flight will
  // show -- reported as the marker being missing in sim mode.
  if (typeof gpsPositionLive !== 'function' || !gpsPositionLive()) return null;
  if (typeof gpsDestinationAtis !== 'function' || !gpsDestinationAtis()) return null;
  const wps = (typeof state !== 'undefined' && state.waypoints) || [];
  const legs = (typeof state !== 'undefined' && state.legs) || [];
  if (wps.length < 2 || !legs.length) return null;
  const leadS = (typeof tune === 'function') ? tune('atisLeadSec') : 600;
  let remainingS = leadS;
  // Backwards from the destination, leg by leg, spending the lead time as we go.
  for (let i = legs.length - 1; i >= 0; i--) {
    const a = wps[i], b = wps[i + 1];
    // A leg with no speed of its own falls back to the route default rather than deleting the
    // marker: clearing one speed field made the whole thing vanish with no explanation, which
    // is worse than an estimate that is off by the difference between two cruise speeds.
    const speed = (legs[i] && legs[i].flightSpeed > 0) ? legs[i].flightSpeed
      : ((typeof tune === 'function') ? tune('defaultLegSpeedKt') : 0);
    if (!a || !b || !(speed > 0)) return null;
    const legS = (geo(a, b).dist / speed) * 3600;
    if (remainingS <= legS) {
      const t = legS > 0 ? 1 - (remainingS / legS) : 0;   // fraction along a->b
      return { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t, leadS };
    }
    remainingS -= legS;
  }
  // The whole route is shorter than the lead time: the reminder is due before the flight even
  // starts. Marked at the first waypoint, flagged so the drawing can keep it clear of that
  // waypoint's own disc instead of hiding underneath it.
  return { lat: wps[0].lat, lng: wps[0].lng, leadS, atStart: true };
}
// "Arrival 132.50 MHz / Departure 132.80 MHz" -> "132.50". The dataset carries the published
// wording, which is right in the inspector and far too long for a map label; the first
// frequency in it is the one a pilot arriving will tune.
function atisShortFreq(text) {
  const m = String(text || '').match(/\d{3}(?:\.\d{1,3})?/);
  return m ? m[0] : '';
}
function drawAtisMarker() {
  const p = atisAlertPoint();
  window.__atisMarker = p ? { lat: p.lat, lng: p.lng } : null;   // test hook
  if (!p) return;
  const s = proj(p);
  const r = tune('atisMarkerRadiusPx');
  // Sitting exactly on the departure waypoint, the marker would be inside that waypoint's disc.
  // Offset it clear, along the first leg, so both stay readable.
  if (p.atStart && state.waypoints && state.waypoints[1]) {
    const b = proj(state.waypoints[1]);
    const dx = b.x - s.x, dy = b.y - s.y;
    const len = Math.hypot(dx, dy) || 1;
    const push = (typeof waypointDiscRadiusPx === 'function' ? waypointDiscRadiusPx() : 9) + r + 4;
    s.x += (dx / len) * push;
    s.y += (dy / len) * push;
  }
  octx.save();
  octx.strokeStyle = tune('atisMarkerColor');
  octx.fillStyle = colorWithAlpha(tune('atisMarkerColor'), tune('atisMarkerFillAlpha'));
  octx.lineWidth = tune('atisMarkerWidthPx');
  octx.beginPath();
  octx.arc(s.x, s.y, r, 0, Math.PI * 2);
  octx.fill();
  octx.stroke();
  // A short tick out of the top of the circle, so the label has something to sit on and the
  // marker cannot be mistaken for a waypoint disc.
  octx.beginPath();
  octx.moveTo(s.x, s.y - r);
  octx.lineTo(s.x, s.y - r - 6);
  octx.stroke();
  // The frequency on the marker, not just the word: the point of seeing it on the map before
  // the flight is knowing WHAT you will be tuning and roughly where, and a bare "ATIS" makes
  // you open the airfield to find out.
  const base = (typeof S === 'object' && S && S.atisMarkerLabel) || 'ATIS';
  const atis = (typeof gpsDestinationAtis === 'function') ? gpsDestinationAtis() : null;
  const freq = atis ? atisShortFreq(atis.freq) : '';
  const label = freq ? base + ' ' + freq : base;
  octx.font = 'bold ' + mapTextPx('atisMarkerFontPx') + 'px sans-serif';
  octx.textAlign = 'center';
  octx.textBaseline = 'bottom';
  octx.lineWidth = tune('overlayLabelHaloWidthPx');
  octx.strokeStyle = colorWithAlpha(tune('overlayLabelHaloColor'), tune('overlayLabelHaloAlpha'));
  octx.strokeText(label, s.x, s.y - r - 8);
  octx.fillStyle = tune('inkColor');
  octx.fillText(label, s.x, s.y - r - 8);
  octx.restore();
}
if (typeof window !== 'undefined') {
  window.atisAlertPoint = atisAlertPoint;
  window.drawAtisMarker = drawAtisMarker;
  window.atisShortFreq = atisShortFreq;
}

function drawCommChangeRings() {
  // Test-inspection hook: every comm-change ring drawn this
  // frame is recorded here so Playwright can assert "ring drew at X"
  // without snapshotting overlay pixels. Built fresh every draw() so it
  // never accumulates stale names after a toggle off / pan away.
  const ringsDrawn = new Set();
  const ringRadii = {};                  // test hook: name -> drawn radius
  // commChangeMap may be null briefly during boot — guard so a fast first
  // paint can't NPE before loadCommChange resolves. The red rings are an
  // on-screen affordance only — omit them from the PNG export (NavAid.exporting).
  // The red ring is retired: that circle now means "hotspot" -- the pilot marks those, and
  // one symbol cannot mean both "look out here" and "change frequency here". A frequency
  // change already says so in words, in its own callout with the frequency in it, which is
  // more than a ring ever said. Kept behind a tunable rather than deleted: the drawing is
  // three lines and someone may want it back on a chart with no callouts.
  if (showCommChange && tune('commChangeRings') === true && layerShownAtZoom('commChangeMinZoom') &&
      commChangeMap && navWP && navWP.length &&
      !(window.NavAid && NavAid.exporting)) {
    const ringWidth = tune('commChangeRingWidthPx');
    octx.strokeStyle = tune('commChangeRingColor');
    octx.lineWidth = ringWidth;
    // If a route waypoint sits on the point, drawWaypoints() paints a
    // filled disc over this ring later in the frame — and with "show waypoint
    // names" on, waypointGeom() enlarges that disc to fit its label. Grow the
    // ring to enclose the disc (+ its 3px stroke) so it stays visible outside.
    for (const wp of navWP) {
      if (!commChangeMap[wp.name] || !commChangeMap[wp.name].commChange) continue;
      // A suppressed change is one the pilot has said does not apply to this route. The
      // callout goes, and the ring has to go with it: a red circle on the map is the app
      // saying "change frequency here", and leaving it drawn after the change was dismissed
      // says it about a point where nothing happens.
      if (isCommChangeSuppressed(wp.name)) continue;
      if (typeof routePointOnlyInHiddenDirection === 'function' &&
          routePointOnlyInHiddenDirection(wp)) continue;
      const s = proj(wp);                // no viewport cull: also drawn into
                                         // the larger PNG-export canvas
      let radius = tune('commChangeRingRadiusPx') * symbolZoomScale();
      const wi = routeWaypointAtPoint(wp);
      if (wi !== -1) {
        const selected = state.selected &&
                         state.selected.type === 'wp' && state.selected.index === wi;
        const discR = (selected ? waypointGeom(wi).r + 2 : waypointGeom(wi).r) + 2;
        if (discR + ringWidth > radius) radius = discR + ringWidth;
      }
      octx.beginPath();
      octx.arc(s.x, s.y, radius, 0, Math.PI * 2);
      octx.stroke();
      ringsDrawn.add(wp.name);
      ringRadii[wp.name] = radius;
    }
    octx.lineWidth = 1;   // ctx reset
  }
  window.__commChangeRingsDrawn = ringsDrawn;
  window.__commChangeRingRadii = ringRadii;
}

// Auto-seed a real note near any route waypoint that sits on a
// comm-change reporting point, so the frequency change shows on the printed
// plan. The note is a normal `state.notes` object (movable / editable /
// deletable) tagged with `cc: <ICAO>` for idempotency — a point is seeded
// at most once, and the tag survives reload / export / import, so re-draws
// or repeated snaps never duplicate it. The same pass also removes tagged
// notes whose route waypoint moved away from the referenced point. Seeding is
// driven ONLY from explicit placement/snap/toggle actions (drop, drag-end,
// search route-build, Show/add freq changes); it must not be called from
// draw() / load / import / undo or it would resurrect notes the user deleted.
// Returns true if any note was added, changed, or removed so the caller can
// persist / repaint.
function splitCommCalloutText(raw) {
  const s = String(raw || '').trim();
  const m = s.match(/^(.*?)(?:\s+(\d{3}(?:\.\d{1,3})?))$/);
  return {
    name: (m ? m[1] : s).trim(),
    freq: m ? commFormatFreq(m[2]) : '',
  };
}
function commFormatFreq(raw) {
  const s = String(raw || '').trim();
  if (/^\d{3}$/.test(s)) return s + '.00';
  if (/^\d{3}\.\d$/.test(s)) return s + '0';
  return s;
}
const COMM_FREQ_INPUT_MIN = '118';
const COMM_FREQ_INPUT_MAX = '136.975';
const COMM_FREQ_INPUT_STEP = '0.005';
function commNormalizeFreqInput(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (!/^\d{3}(?:\.\d{1,3})?$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n < Number(COMM_FREQ_INPUT_MIN) ||
      n > Number(COMM_FREQ_INPUT_MAX)) return null;
  return commFormatFreq(s);
}
function commConfigureFreqInput(input) {
  if (!input) return input;
  input.type = 'number';
  input.inputMode = 'decimal';
  input.min = COMM_FREQ_INPUT_MIN;
  input.max = COMM_FREQ_INPUT_MAX;
  input.step = COMM_FREQ_INPUT_STEP;
  return input;
}
// VORs live in the 108–117.975 MHz VHF nav band, below the comm band — they
// need their own validation so valid VOR freqs aren't flagged invalid.
const VOR_FREQ_INPUT_MIN = '108';
const VOR_FREQ_INPUT_MAX = '117.975';
function vorNormalizeFreqInput(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (!/^\d{3}(?:\.\d{1,3})?$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n < Number(VOR_FREQ_INPUT_MIN) ||
      n > Number(VOR_FREQ_INPUT_MAX)) return null;
  return commFormatFreq(s);
}
function vorConfigureFreqInput(input) {
  if (!input) return input;
  input.type = 'number';
  input.inputMode = 'decimal';
  input.min = VOR_FREQ_INPUT_MIN;
  input.max = VOR_FREQ_INPUT_MAX;
  input.step = '0.05';
  return input;
}
function commUseHebrewLabels() {
  const lang = (typeof window !== 'undefined' && window.__navLang) ||
    (typeof document !== 'undefined' && document.documentElement &&
      document.documentElement.lang) || '';
  return String(lang).toLowerCase().slice(0, 2) === 'he';
}
function commCallSignLabel(id, row) {
  if (commUseHebrewLabels() && row && typeof row.he === 'string' && row.he.trim()) {
    return row.he.trim();
  }
  if (row && typeof row.label === 'string' && row.label.trim()) return row.label.trim();
  return String(id || '').replace(/_/g, ' ').toLowerCase()
    .replace(/\b\w/g, c => c.toUpperCase());
}
function commCallSignOptionNames(opt) {
  if (!opt) return [];
  const row = (opt.row && typeof opt.row === 'object') ? opt.row : {};
  return [opt.id, opt.label, row.label, row.he]
    .filter(v => typeof v === 'string' && v.trim())
    .map(v => v.trim());
}
function commCallSignOptionMatches(opt, raw) {
  const needle = String(raw || '').trim().toLocaleLowerCase();
  if (!needle) return false;
  return commCallSignOptionNames(opt)
    .some(v => v.toLocaleLowerCase() === needle);
}
const COMM_FREQ_OVERRIDES_KEY = 'navaid.commFreqOverrides';
function commCallSignIdKey(id) {
  return String(id || '').trim().toUpperCase();
}
function commReadFreqOverrides() {
  try {
    const raw = localStorage.getItem(COMM_FREQ_OVERRIDES_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out = {};
    for (const [id, freq] of Object.entries(parsed)) {
      const key = commCallSignIdKey(id);
      const val = commFormatFreq(freq);
      if (key && val) out[key] = val;
    }
    return out;
  } catch (e) {
    return {};
  }
}
function commWriteFreqOverrides(overrides) {
  try {
    const clean = {};
    for (const [id, freq] of Object.entries(overrides || {})) {
      const key = commCallSignIdKey(id);
      const val = commFormatFreq(freq);
      if (key && val) clean[key] = val;
    }
    if (Object.keys(clean).length) {
      localStorage.setItem(COMM_FREQ_OVERRIDES_KEY, JSON.stringify(clean));
    } else {
      localStorage.removeItem(COMM_FREQ_OVERRIDES_KEY);
    }
  } catch (e) {}
}
function commCatalogCallSignRow(id) {
  const key = commCallSignIdKey(id);
  const catalog = (typeof commChangeCallSigns === 'object' && commChangeCallSigns) || {};
  return catalog[key] || catalog[id] || null;
}
function commCallSignDefaultFreq(row) {
  if (!row || typeof row !== 'object') return '';
  if (typeof row.primary === 'string' && row.primary.trim()) return commFormatFreq(row.primary);
  if (typeof row.freq === 'string' && row.freq.trim()) return commFormatFreq(row.freq);
  return '';
}
// The frequency the catalog publishes for this call sign, ignoring NOTAMs and overrides.
function commCallSignPublishedFreq(id, row) {
  return commCallSignDefaultFreq(row || commCatalogCallSignRow(id));
}

// Which aerodrome a call sign belongs to. The map lives in interact.js, which loads after
// this file, so it is read at call time rather than captured.
function commCallSignIcao(id) {
  const map = (typeof AIRFIELD_CALL_SIGN_IDS === 'object' && AIRFIELD_CALL_SIGN_IDS) || null;
  if (!map || !id) return '';
  const want = String(id).toUpperCase();
  for (const code in map) if (String(map[code] || '').toUpperCase() === want) return code;
  return '';
}

// A NOTAM that moved this call sign's tower frequency, if one is in force.
function commCallSignFreqChange(id) {
  if (typeof tune === 'function' && tune('featureNotamFreqRows') === false) return null;
  if (typeof airfieldFreqChanges !== 'function') return null;
  const icao = commCallSignIcao(commCallSignIdKey(id) || id);
  if (!icao) return null;
  return airfieldFreqChanges(icao).find(c => c.service === 'tower') || null;
}

// The frequency a fresh comm-change gets, and the one its reset button returns to.
//
// A NOTAM in force is the template, not a decoration on top of it. Herzliya's tower moved to
// 125.60 under C1574/26, and every waypoint that seeds its frequency from the HERZLIYA call
// sign -- Bnei Dror, Deror, the whole northern set -- would otherwise offer 122.20 and send
// a pilot to call a frequency nobody is on. One definition here reaches all of them: the
// waypoint inspector, the Freq column, the map callouts and the airfield panel.
function commCallSignTemplateFreq(id, row) {
  const change = commCallSignFreqChange(id);
  if (change) return change.freq;
  return commCallSignPublishedFreq(id, row);
}
function commCallSignOverrideFreq(id) {
  const key = commCallSignIdKey(id);
  return key ? (commReadFreqOverrides()[key] || '') : '';
}
function commCallSignEffectiveFreq(id, row) {
  return commCallSignOverrideFreq(id) || commCallSignTemplateFreq(id, row);
}
function commSetCallSignFreqOverride(id, freq) {
  const key = commCallSignIdKey(id);
  if (!key) return '';
  const formatted = commFormatFreq(freq);
  const template = commCallSignTemplateFreq(key);
  const overrides = commReadFreqOverrides();
  if (!formatted || (template && formatted === template)) delete overrides[key];
  else overrides[key] = formatted;
  commWriteFreqOverrides(overrides);
  if (NavAid.corrections) NavAid.corrections.frequency(key, commCallSignLabel(key, commCatalogCallSignRow(key)),
    commCallSignPublishedFreq(key), formatted, () => commCallSignOverrideFreq(key));      // the published one, not a NOTAM's
  return formatted || template || '';
}
function commApplyCallSignFreqOverride(id, freq) {
  const key = commCallSignIdKey(id);
  const effective = commSetCallSignFreqOverride(key, freq);
  if (!key || !effective || typeof state === 'undefined' || !Array.isArray(state.notes)) {
    return effective;
  }
  for (const n of state.notes) {
    const opt = commNoteCallSignOption(n);
    if (opt && commCallSignIdKey(opt.id) === key) {
      n.freq = effective;
      n.freqAuto = false;
    }
  }
  return effective;
}
function commResetCallSignFreqOverride(id) {
  const template = commCallSignTemplateFreq(id);
  return template ? commApplyCallSignFreqOverride(id, template) : '';
}
function commResetAllCallSignFreqOverrides() {
  const catalog = (typeof commChangeCallSigns === 'object' && commChangeCallSigns) || {};
  for (const id of Object.keys(catalog)) commResetCallSignFreqOverride(id);
  commWriteFreqOverrides({});
}
function commCallSignOptions(name) {
  const key = canonicalNavWaypointName(name);
  const cc = commChangeMap && key ? commChangeMap[key] : null;
  if (!cc || !Array.isArray(cc.callSigns)) return [];
  const catalog = (typeof commChangeCallSigns === 'object' && commChangeCallSigns) || {};
  const out = [];
  for (const rawId of cc.callSigns) {
    const id = String(rawId || '').trim();
    if (!id) continue;
    const row = catalog[id] || catalog[id.toUpperCase()] || null;
    out.push({
      id,
      label: commCallSignLabel(id, row),
      freq: commCallSignEffectiveFreq(id, row),
      templateFreq: commCallSignTemplateFreq(id, row),
      overrideFreq: commCallSignOverrideFreq(id),
      row,
    });
  }
  return out;
}
function commCallSignOptionById(name, id) {
  const needle = String(id || '').trim().toLocaleLowerCase();
  if (!needle) return null;
  return commCallSignOptions(name)
    .find(o => String(o.id || '').trim().toLocaleLowerCase() === needle) || null;
}
function commStaticCalloutDefaults(name) {
  const key = canonicalNavWaypointName(name);
  const cc = commChangeMap && key ? commChangeMap[key] : null;
  const fallback = (typeof S !== 'undefined' && S.commChangeNoteText) || 'Freq change';
  // A point the pilot placed has no station of its own: the callout says Freq change until
  // the pilot names one (never the internal id).
  if (isOwnCcKey(key)) return { freqName: fallback, freq: '' };
  const opt = commCallSignOptions(key)[0];
  // In Hebrew, the station's Hebrew name (commCallSignLabel already resolves it): the catalog
  // carries one for every call sign, and the callout was showing the English catalog id in a
  // Hebrew session. In English the id is what the chart prints -- TEYMAN, not Teyman -- so it
  // stays exactly as it was.
  if (opt) {
    const he = (typeof commUseHebrewLabels === 'function') && commUseHebrewLabels();
    return { freqName: (he ? opt.label : opt.id) || opt.label || fallback, freq: opt.freq || '' };
  }
  const raw = cc && (cc.to || cc.from || cc.note || cc.name || key);
  const d = splitCommCalloutText(raw || key || fallback);
  return { freqName: d.name || fallback, freq: d.freq };
}
function commNameKey(s) {
  return String(s || '').trim().toLocaleLowerCase()
    .replace(/[^0-9a-z\u0590-\u05ff]+/g, '');
}
function commNamesMatch(a, b) {
  const ak = commNameKey(a);
  const bk = commNameKey(b);
  if (!ak || !bk) return false;
  if (ak === bk) return true;
  return ak.length >= 4 && bk.length >= 4 &&
    (ak.includes(bk) || bk.includes(ak));
}
function commWaypointNameCandidates(wp) {
  const out = [];
  const push = v => {
    if (typeof v === 'string' && v.trim() && !out.includes(v.trim())) out.push(v.trim());
  };
  if (wp) push(wp.name);
  const key = canonicalNavWaypointName(wp && wp.name);
  push(key);
  if (Array.isArray(navWP) && key) {
    const ref = navWP.find(w => w && canonicalNavWaypointName(w.name) === key);
    if (ref) {
      push(ref.name);
      push(ref.en);
      push(ref.he);
    }
  }
  const af = typeof airfieldAtWaypoint === 'function' ? airfieldAtWaypoint(wp) : null;
  if (af) {
    push(af.name);
    push(af.en);
    push(af.he);
  }
  return out;
}
function commAllCallSignOptions() {
  const catalog = (typeof commChangeCallSigns === 'object' && commChangeCallSigns) || {};
  return Object.keys(catalog).map(id => ({
    id,
    label: commCallSignLabel(id, catalog[id]),
    freq: commCallSignEffectiveFreq(id, catalog[id]),
    templateFreq: commCallSignTemplateFreq(id, catalog[id]),
    overrideFreq: commCallSignOverrideFreq(id),
    row: catalog[id],
  }));
}
function commOptionPool(allowedIds) {
  const all = commAllCallSignOptions();
  if (!Array.isArray(allowedIds) || !allowedIds.length) return all;
  const allowed = new Set(allowedIds.map(id => String(id || '').toLocaleLowerCase()));
  return all.filter(o => allowed.has(String(o.id || '').toLocaleLowerCase()));
}
function commCallSignReferencePoints(opt, excludedNames) {
  const out = [];
  const excluded = new Set((Array.isArray(excludedNames) ? excludedNames : [])
    .map(canonicalNavWaypointName)
    .filter(Boolean));
  const add = p => {
    if (p && Number.isFinite(p.lat) && Number.isFinite(p.lng)) out.push(p);
  };
  if (Array.isArray(airfields)) {
    for (const af of airfields) {
      const names = [af.name, af.en, af.he].filter(v => typeof v === 'string' && v.trim());
      if (commCallSignOptionNames(opt).some(a =>
        names.some(b => commNamesMatch(a, b)))) add(af);
    }
  }
  if (commChangeMap && typeof commChangeMap === 'object') {
    for (const [name, row] of Object.entries(commChangeMap)) {
      const key = canonicalNavWaypointName(name);
      if (excluded.has(key)) continue;
      if (!row || !Array.isArray(row.callSigns)) continue;
      if (!row.callSigns.some(id => String(id || '').toLocaleLowerCase() ===
          String(opt.id || '').toLocaleLowerCase())) continue;
      add(commChangeReferencePoint(key));
    }
  }
  return out;
}
function commCallSignReferenceDistance(wp, opt, excludedNames) {
  if (!wp) return Infinity;
  let best = Infinity;
  for (const ref of commCallSignReferencePoints(opt, excludedNames)) {
    best = Math.min(best, geo(wp, ref).dist);
  }
  return best;
}
function commRouteContextName(index) {
  if (typeof state === 'undefined' || !Array.isArray(state.waypoints)) return '';
  const wp = state.waypoints[index];
  return canonicalNavWaypointName(wp && wp.name);
}
function commRouteHintName(raw) {
  return canonicalNavWaypointName(raw);
}
function commCallSignDefaultFromOption(opt) {
  return opt ? { freqName: opt.id, freq: opt.freq || '' } : null;
}
function commRouteAfterNames(entry) {
  // Every waypoint from here to the next comm-change point (inclusive of that point, exclusive
  // of anything past it) -- the span a call sign picked at `entry` is actually in force for.
  // A route sometimes has extra waypoints spliced in right after a comm-change point (auto-route
  // inserting a real corridor stop a hint's `after` was never written to expect -- NTAIM's
  // TEL_NOF hint said "after: SIRNI" and a route drawn NTAIM->SUPER->SIRNI missed it on the
  // immediate neighbour alone), so a fixed hop count is the wrong tolerance: the actual boundary
  // is the next place the frequency would change again, however many stops away that is.
  //
  // A pilot's DRAWN route can also skip a published point entirely rather than splice one in --
  // NTAIM's own "after: BOVED" hint never matched a route drawn NTAIM -> YAVNE directly, even
  // though the real published corridor between them passes through BOVED (same as
  // fplExpandRoute already fills in for the filed ICAO plan). Between each consecutive pair of
  // DRAWN waypoints in this span, the published corridor's own intermediate points (if the
  // route graph has loaded -- routeGraphDataSync is a synchronous best-effort read, since this
  // whole function runs inline during note-seeding/UI render, never as an async flow) are
  // folded in too, so an existing hint written for a corridor stop still fires even when the
  // pilot never drew that stop as its own waypoint.
  const names = [];
  if (typeof state === 'undefined' || !Array.isArray(state.waypoints)) return names;
  const graph = (typeof routeGraphDataSync === 'function') ? routeGraphDataSync('cvfr') : null;
  let prev = state.waypoints[entry.index];
  for (let i = entry.index + 1; i < state.waypoints.length; i++) {
    const wp = state.waypoints[i];
    let stopped = false;
    if (graph && prev && wp && typeof fplGraphPointAt === 'function' && typeof fplGraphChain === 'function') {
      const a = fplGraphPointAt(graph, prev);
      const b = fplGraphPointAt(graph, wp);
      const chain = (a && b) ? fplGraphChain(graph, a, b, { ignoreAvailability: true }) : null;
      if (chain && chain.length > 2) {
        for (const mid of chain.slice(1, -1)) {
          names.push(mid);
          const midRow = commChangeMap && commChangeMap[mid];
          if (midRow && midRow.commChange) { stopped = true; break; }
        }
      }
    }
    // The waypoint actually drawn next always counts, even when the published corridor to it
    // crosses another comm-change point on the way: a hint is written for the leg the pilot
    // flies. NMASD's southbound hint ("after: NITZA" -> Hagav North) never fired because the
    // corridor NMASD -> NITZA runs through ZDAFA, itself a comm-change point, and the span
    // stopped there -- so a drawn LLHZ -> LLBS route told the pilot to "change" to Palmachim
    // 135.55 at NMASD, the frequency already in use since TYONA.
    if (stopped) {
      if (i === entry.index + 1) {
        const first = canonicalNavWaypointName(wp && wp.name);
        if (first && !names.includes(first)) names.push(first);
      }
      break;
    }
    const nm = canonicalNavWaypointName(wp && wp.name);
    if (nm) names.push(nm);
    const row = commChangeMap && wp && commChangeMap[wp.name];
    if (row && row.commChange) break;
    prev = wp;
  }
  return names;
}
function commRouteHintDefault(entry) {
  if (!entry || !commChangeMap || typeof state === 'undefined' ||
      !Array.isArray(state.waypoints)) return null;
  const row = commChangeMap[entry.name];
  if (!row || !Array.isArray(row.routeHints) || !row.routeHints.length) return null;
  const before = commRouteContextName(entry.index - 1);
  const afterNames = commRouteAfterNames(entry);
  // Rank each matching hint by how soon its `after` target is actually crossed -- a
  // comm-change point can carry several routeHints, each written for a DIFFERENT possible
  // next leg, and the corridor lookahead (commRouteAfterNames) can put more than one of
  // their targets within range at once. NTAIM's own "after: BOVED" and "after: NSHRM"
  // hints both matched once a route drawn NTAIM -> BOVED -> ... -> NSHRM put both names in
  // afterNames -- treating them as EQUALLY valid produced two different call signs and gave
  // up (ambiguous -> null -> fell to the solver's unrelated guess), when only the nearer one
  // (BOVED, actually crossed first) is the leg in force right now. An unconstrained
  // before-only hint has no "after" distance to rank by, so it always stays in the running
  // alongside whichever after-based hint(s) are nearest.
  //
  // The before-only hints are therefore kept in a list of their own. They used to share the
  // ranking with rank -1, which beat every real rank (0 and up) and cleared the after-based
  // matches: a hint naming only the previous waypoint always won, even over one that also
  // matched the next waypoint, instead of standing alongside it.
  let bestRank = Infinity;
  const ranked = [];          // after-based hints at the nearest rank seen so far
  const unranked = [];        // before-only hints: no "after" distance, always in the running
  for (const hint of row.routeHints) {
    if (!hint || typeof hint !== 'object') continue;
    if (hint.before && commRouteHintName(hint.before) !== before) continue;
    let rank = -1;
    if (hint.after) {
      rank = afterNames.indexOf(commRouteHintName(hint.after));
      if (rank === -1) continue;   // this hint's target isn't in range at all
    }
    if (rank >= 0 && rank > bestRank) continue;   // a strictly-farther match than the best seen
    const opt = commCallSignOptionById(entry.name, hint.callSign);
    const key = opt && commCallSignIdKey(opt.id);
    if (!opt || !key) continue;
    if (rank < 0) { unranked.push(opt); continue; }
    if (rank < bestRank) { bestRank = rank; ranked.length = 0; }
    ranked.push(opt);
  }
  const candidates = [];
  const seen = new Set();
  for (const opt of unranked.concat(ranked)) {
    const key = commCallSignIdKey(opt.id);
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push(opt);
  }
  return candidates.length === 1 ? commCallSignDefaultFromOption(candidates[0]) : null;
}
function commInferRouteContextCallSignId(points, allowedIds, excludedNames) {
  const opts = commOptionPool(allowedIds);
  const pts = (Array.isArray(points) ? points : []).filter(Boolean);
  if (!pts.length || !opts.length) return '';
  for (const wp of pts) {
    const names = commWaypointNameCandidates(wp);
    for (const opt of opts) {
      if (commCallSignOptionNames(opt).some(a =>
        names.some(b => commNamesMatch(a, b)))) return opt.id;
    }
  }
  let best = null;
  let second = Infinity;
  for (const opt of opts) {
    let d = Infinity;
    for (const wp of pts) d = Math.min(d, commCallSignReferenceDistance(wp, opt, excludedNames));
    if (!Number.isFinite(d)) continue;
    if (!best || d < best.dist) {
      second = best ? best.dist : Infinity;
      best = { id: opt.id, dist: d };
    } else {
      second = Math.min(second, d);
    }
  }
  if (!best || best.dist > 25) return '';
  if (Number.isFinite(second) && second - best.dist < 0.75) return '';
  return best.id;
}
function commInferWaypointCallSignId(wp, allowedIds) {
  return commInferRouteContextCallSignId([wp], allowedIds, []);
}
function commRouteChangeEntries() {
  if (!commChangeMap || typeof state === 'undefined' ||
      !Array.isArray(state.waypoints)) return [];
  const out = [];
  for (let i = 0; i < state.waypoints.length; i++) {
    const wp = state.waypoints[i];
    const name = canonicalNavWaypointName(wp && wp.name);
    const row = name && commChangeMap[name];
    if (!row || !row.commChange || !commChangeWaypointInRange(wp, name)) continue;
    const options = commCallSignOptions(name).map(o => o.id).filter(Boolean);
    if (!options.length) continue;
    out.push({ index: i, name, options, set: new Set(options) });
  }
  return out;
}
function commRouteDomain(entries, pos) {
  const ids = [];
  const push = id => { if (id && !ids.includes(id)) ids.push(id); };
  if (pos === 0) entries[0].options.forEach(push);
  else if (pos === entries.length) entries[entries.length - 1].options.forEach(push);
  else {
    entries[pos - 1].options.forEach(push);
    entries[pos].options.forEach(push);
  }
  return ids;
}
function commRouteDomainHint(entries, pos, allowedIds) {
  if (!entries.length || !Array.isArray(state.waypoints)) return '';
  const start = pos === 0 ? 0 : entries[pos - 1].index + 1;
  const end = pos === entries.length ? state.waypoints.length : entries[pos].index;
  const points = state.waypoints.slice(start, end);
  const excluded = [];
  if (pos > 0) excluded.push(entries[pos - 1].name);
  if (pos < entries.length) excluded.push(entries[pos].name);
  return commInferRouteContextCallSignId(points, allowedIds, excluded);
}
function commSolveRouteCallSigns(entries) {
  const n = entries.length;
  if (!n) return [];
  const domains = [];
  for (let i = 0; i <= n; i++) domains.push(commRouteDomain(entries, i));
  const domainHints = domains.map((ids, i) => commRouteDomainHint(entries, i, ids));
  let states = new Map();
  for (const id of domains[0]) {
    const hint = domainHints[0];
    const cost = hint ? (id === hint ? 0 : 50) : 0;
    states.set(id, { cost, path: [id] });
  }
  for (let i = 0; i < n; i++) {
    const next = new Map();
    for (const [prevId, prev] of states.entries()) {
      for (const id of domains[i + 1]) {
        if (!entries[i].set.has(prevId) || !entries[i].set.has(id)) continue;
        let cost = prev.cost;
        if (prevId === id && entries[i].options.length > 1) cost += 10;
        const idx = entries[i].options.indexOf(id);
        cost += (idx < 0 ? 1 : idx * 0.01);
        const hint = domainHints[i + 1];
        if (hint) cost += id === hint ? 0 : 50;
        const old = next.get(id);
        if (!old || cost < old.cost) next.set(id, { cost, path: prev.path.concat(id) });
      }
    }
    states = next;
    if (!states.size) return [];
  }
  let best = null;
  for (const cur of states.values()) {
    if (!best || cur.cost < best.cost) best = cur;
  }
  return best ? best.path : [];
}
// `hinted` names the entries whose value came from an EXPLICIT maintainer routeHint
// (before/after -> callSign), as opposed to the general solve's tie-broken guess. The
// difference matters to at least one caller: suppressing a note because its computed
// frequency happens to match what came before it is only safe when that computation is
// grounded in a verified rule, not a coincidence produced by an ambiguous solve. Splicing
// an extra corridor point between two comm-change points (auto-route) is exactly what
// breaks a before/after match and pushes a point onto the lower-confidence solve path --
// so an unqualified "same as before" check would silently drop a note for a point whose
// actual frequency was never really known to agree.
function commRouteCalloutDefaultsMap() {
  const entries = commRouteChangeEntries();
  const path = commSolveRouteCallSigns(entries);
  const out = {};
  const hinted = new Set();
  for (let i = 0; i < entries.length; i++) {
    const routeHint = commRouteHintDefault(entries[i]);
    if (routeHint) {
      out[entries[i].name] = routeHint;
      hinted.add(entries[i].name);
      continue;
    }
    if (!path.length) continue;
    const id = path[i + 1];
    const opt = commCallSignOptionById(entries[i].name, id);
    if (opt) out[entries[i].name] = { freqName: opt.id, freq: opt.freq || '' };
  }
  return { defaults: out, hinted };
}
// `note` is the callout asking: a way-back one (ret) takes its default from the route flown home.
function commCalloutDefaults(name, note) {
  const key = canonicalNavWaypointName(name);
  const { defaults: routeDefaults } = note && note.ret
    ? withReturnRoute(commRouteCalloutDefaultsMap) : commRouteCalloutDefaultsMap();
  return (key && routeDefaults[key]) || commStaticCalloutDefaults(key);
}
function commNoteCallSignOption(n) {
  if (!n || !n.cc || typeof n.freqName !== 'string' || !n.freqName.trim()) return null;
  return commCallSignOptions(n.cc)
    .find(o => commCallSignOptionMatches(o, n.freqName)) || null;
}
function commNoteName(n) {
  const opt = commNoteCallSignOption(n);
  if (opt) return opt.label;
  if (n && typeof n.freqName === 'string' && n.freqName.trim()) {
    return n.freqName.trim();
  }
  if (n && n.cc) {
    const d = commCalloutDefaults(n.cc, n);
    const def = commCallSignOptions(n.cc)
      .find(o => commCallSignOptionMatches(o, d.freqName));
    return def ? def.label : d.freqName;
  }
  return '';
}
function commNoteFreq(n) {
  const opt = commNoteCallSignOption(n);
  if (opt && opt.overrideFreq &&
      (n.freqAuto === true || !n.freq || commFormatFreq(n.freq) === (opt.templateFreq || ''))) {
    return opt.overrideFreq;
  }
  if (n && typeof n.freq === 'string' && n.freq.trim()) return commFormatFreq(n.freq);
  if (opt && opt.freq) return opt.freq;
  if (n && n.cc) return commCalloutDefaults(n.cc, n).freq;
  return '';
}
// Identification / report point (נקי הזדהות): an oval note anchored to a leg
// at fraction t (0..1 from the leg's start waypoint). Its lat/lng is derived
// from the leg on every draw so it always sits on the track.
function reportPointGeom(n) {
  if (!n || !n.rp) return null;
  const i = n.rp.leg;
  const A = state.waypoints[i], B = state.waypoints[i + 1];
  if (!A || !B) return null;
  const t = Math.max(0, Math.min(1, Number.isFinite(n.rp.t) ? n.rp.t : 0.5));
  return { i, t, lat: A.lat + (B.lat - A.lat) * t, lng: A.lng + (B.lng - A.lng) * t };
}
// Planned time from the leg's start waypoint to the point, mm:ss. Uses the
// SAME still-air/TAS basis as the minute ticks (not GS), so the number in the
// oval always agrees with the tick it sits on. (Only the leg-total ETE in the
// kite is GS/wind-corrected.)
function reportPointTime(n) {
  const g = reportPointGeom(n);
  if (!g) return '';
  const leg = state.legs[g.i];
  const gg = geo(state.waypoints[g.i], state.waypoints[g.i + 1]);
  const h = leg && leg.flightSpeed > 0 ? (gg.dist * g.t) / leg.flightSpeed : 0;
  return h > 0 ? toHMS(h) : '0:00';
}
// Per-leg time as printed on the kite -- and in the flight plan, which reads the same
// model (io.js refresh: prof.legs[i].timeH). A leg with an altitude, i.e. every leg of
// a loaded template, costs climb/descent time, so still-air dist/speed put a different
// ETE on the chart than in the plan for the very same leg. Falls back to dist/speed
// when the profile engine is unavailable.
function legKiteTimeH(i, prof) {
  const A = state.waypoints[i], B = state.waypoints[i + 1];
  const leg = state.legs[i];
  if (!A || !B || !leg) return 0;
  const p = prof || ((typeof routeProfile === 'function') ? routeProfile() : null);
  if (p && p.legs[i]) return p.legs[i].timeH;
  return leg.flightSpeed > 0 ? geo(A, B).dist / leg.flightSpeed : 0;
}
// A frequency arrow the pilot put on the chart (`fa: 1`): the frequency-change callout's own
// arrow, with no waypoint behind it. Its point is the note's lat/lng; `rot` turns it clockwise
// on the chart from pointing left (it turns with the chart, as the callout does), `flen` is its
// length on the ground (degrees of latitude, so it grows with the chart as the callout does). It is
// drawn exactly as a callout is. The station name is always Hebrew, whatever the app's language.
// Two kinds, told apart by `fs` and never by comparing values:
//   a known station -- `fs` is its catalog id; name and frequency are looked up on every draw (the
//     pilot's change in the frequency table, then a NOTAM in force, then the published catalog);
//   custom -- no `fs`; `freqName` and `freq` are the pilot's own and nothing else changes them.
// Stored as a 'rect' note whose `text` says the same, so an app too old to know `fa` still opens
// the route and shows an ordinary note. That text is also what a station the catalog does not have
// (dropped from it, or not loaded yet) falls back to.
const FREQ_ARROW_NO_NAME = 'שם תחנה', FREQ_ARROW_NO_FREQ = '---.--';
function isFreqArrow(n) { return !!(n && n.fa); }
function freqArrowHebrew(row) { return (row && typeof row.he === 'string' && row.he.trim()) || ''; }
function freqArrowValues(n) {
  if (!n.fs) return { name: n.freqName || '', freq: n.freq || '', known: false };
  const row = commCatalogCallSignRow(n.fs), he = freqArrowHebrew(row);
  if (he) {
    const v = { name: he, freq: commCallSignEffectiveFreq(n.fs, row), known: true };
    n.text = v.name + '\n' + v.freq;
    return v;
  }
  const last = String(n.text || '').split('\n');
  return { name: last[0] || '', freq: last[1] || '', known: false };
}
// The note's text for a saved route: the same values, as an ordinary note shows them.
function freqArrowText(n) {
  const v = freqArrowValues(n);
  return n.fs ? v.name + '\n' + v.freq : [v.name, v.freq].filter(Boolean).join('\n');
}
// The station catalog otherwise loads with the frequency-change layer, which may be off.
let freqArrowCatalogAsked = -1;
function ensureFreqArrowCatalog() {
  if (commChangeMap !== null || freqArrowCatalogAsked === _layerGen) return;
  freqArrowCatalogAsked = _layerGen;                    // once a chart: a failure is not asked again on every draw
  Promise.resolve(loadCommChange()).then(() => draw());
}
function noteLines(n) {
  if (n && n.aip) return [String(n.freqName || '').toUpperCase(), n.freq || ''].filter(Boolean);
  if (isFreqArrow(n)) {
    const v = freqArrowValues(n);
    return [v.name || FREQ_ARROW_NO_NAME, v.freq || FREQ_ARROW_NO_FREQ];
  }
  if (n && n.cc) {
    const name = commNoteName(n);
    const freq = commNoteFreq(n);
    return [name ? name.toUpperCase() : '', freq].filter(Boolean);
  }
  if (n && n.rp) {                       // report point: auto time + optional label
    const label = (n.text || '').trim();
    const t = reportPointTime(n);
    return label ? [t, label] : [t];
  }
  return (n.text || '').split('\n');
}
function commCalloutTarget(n) {
  if (n && n.aip) return n.target || null;
  if (!n || !n.cc) return null;
  const key = canonicalNavWaypointName(n.cc);
  if (!key) return null;
  if (isOwnCcKey(key)) return ownCcWaypoint(key);
  const routeWp = state.waypoints.find(w => w &&
    canonicalNavWaypointName(w.name) === key);
  if (routeWp) return routeWp;
  const refWp = Array.isArray(navWP) ? navWP.find(w => w && w.name === key) : null;
  return refWp || null;
}
// Default position for a freq-change callout: offset from the waypoint to the
// LEFT of the direction of travel — the opposite side from the nav kites
// (which sit on the right / +nx). This flips with route direction instead of
// being a static compass offset, so on a north->south leg the callout no longer
// lands on the same side as the kites. Magnitude comes from the existing tune
// (its sign is ignored now — the side is derived from the leg).
// `wpsOverride` lets a route being BUILT (a template, before it reaches state)
// resolve the side from its own waypoint list.
function commCalloutDefaultTail(wp, idx, wpsOverride) {
  // A magnitude of 0 must mean 0. `Math.abs(x) || 0.09` silently restored the
  // shipped default when the slider (or a gist override) was set to zero, and
  // then applied it in BOTH axes via the bearing — an unfalsifiable control.
  const rawD = tune('commChangeNoteLngOffset');
  const D = Number.isFinite(rawD) ? Math.abs(rawD) : 0.09;
  let brg = null;
  const wps = Array.isArray(wpsOverride) ? wpsOverride : state.waypoints;
  // Derive the route index when the caller did not pass one. Callers that omit it
  // used to fall through to the static compass offset, which put the callout back
  // on the nav-kite side — and left it there permanently, because the reverse
  // handler's "is this still at default?" test compares against the bearing-derived
  // position and so classified it as user-dragged. Resolving the index here means a
  // caller cannot reintroduce that by forgetting the argument. A target that is not
  // on the route (a navWP reference) yields -1 and keeps the static fallback.
  if (!Number.isInteger(idx) && Array.isArray(wps) && wp) {
    const found = wps.indexOf(wp);
    if (found >= 0) idx = found;
  }
  if (Array.isArray(wps) && Number.isInteger(idx) && typeof geo === 'function') {
    const prev = wps[idx - 1], next = wps[idx + 1];
    if (prev && wp) brg = geo(prev, wp).brg;          // inbound leg preferred
    else if (wp && next) brg = geo(wp, next).brg;     // else outbound
  }
  if (brg == null) {                                  // no leg direction → keep the plain tune offset
    return {
      lat: r5(wp.lat + (tune('commChangeNoteLatOffset') || 0)),
      lng: r5(wp.lng + tune('commChangeNoteLngOffset')),
    };
  }
  // Signed angle from the direction of travel: positive left, negative right. It was a
  // hardcoded 90 (square left) -- the quarter the cumulative-time kite now sits in, so the
  // callout covered it. -230 (the same place as +130) puts it behind and to the left, clear
  // of that kite's quarter and of the nav kite ahead-right. With the return path shown,
  // commCalloutAngleReturnDeg (-130) puts it behind and to the RIGHT, the kites' side, as on
  // a hand-drawn chart: each direction's callout then sits on its own kites' side of the track.
  const ret = typeof returnCommOn === 'function' && returnCommOn();
  const fallback = ret ? -130 : -230;
  const away = (typeof tune === 'function') ? tune(ret ? 'commCalloutAngleReturnDeg' : 'commCalloutAngleDeg') : fallback;
  const th = (brg - (Number.isFinite(away) ? away : fallback)) * Math.PI / 180;
  const cosLat = Math.max(0.1, Math.cos(wp.lat * Math.PI / 180));
  return {
    lat: r5(wp.lat + D * Math.cos(th)),
    lng: r5(wp.lng + D * Math.sin(th) / cosLat),
  };
}
// A frequency change at a point with no chart name (a point the pilot placed: WP 2 / נק׳ 2, which
// renumbers as the route changes) links to an id saved on the point, `ccId` ('@' + up to 12
// lowercase letters and digits), instead of to its name. Made when the pilot adds the change.
const OWN_CC_ID_RE = /^@[a-z0-9]{1,12}$/;
function isOwnCcKey(key) { return typeof key === 'string' && OWN_CC_ID_RE.test(key); }
function ownCcWaypoint(key) {
  return isOwnCcKey(key) && Array.isArray(state.waypoints)
    ? state.waypoints.find(w => w && w.ccId === key) || null : null;
}
function ensureWaypointCcId(wp) {
  if (!wp) return '';
  if (isOwnCcKey(wp.ccId)) return wp.ccId;
  const taken = new Set((state.waypoints || []).map(w => w && w.ccId));
  let id;
  do { id = '@' + Math.random().toString(36).slice(2, 9); } while (taken.has(id) || !isOwnCcKey(id));
  wp.ccId = id;
  return id;
}
window.isOwnCcKey = isOwnCcKey;
window.ensureWaypointCcId = ensureWaypointCcId;
function commChangeReferencePoint(name) {
  const key = canonicalNavWaypointName(name);
  if (!key) return null;
  if (isOwnCcKey(key)) {
    const own = ownCcWaypoint(key);
    return own ? { name: key, lat: own.lat, lng: own.lng } : null;
  }
  const row = commChangeMap && commChangeMap[key];
  if (row && Number.isFinite(row.lat) && Number.isFinite(row.lng)) {
    return { name: key, lat: row.lat, lng: row.lng };
  }
  const refWp = Array.isArray(navWP)
    ? navWP.find(w => w && canonicalNavWaypointName(w.name) === key)
    : null;
  if (refWp) return refWp;
  const refAf = Array.isArray(airfields)
    ? airfields.find(a => a && a.name === key)
    : null;
  return refAf || null;
}
function knownRoutePointKey(name) {
  const key = canonicalNavWaypointName(name);
  if (!key) return '';
  if (Array.isArray(navWP) && navWP.some(w => w && canonicalNavWaypointName(w.name) === key)) {
    return key;
  }
  if (Array.isArray(airfields) && airfields.some(a => a && canonicalNavWaypointName(a.name) === key)) {
    return key;
  }
  return '';
}
function commChangeWaypointInRange(wp, name) {
  if (!wp || typeof map === 'undefined' || !map) return false;
  const key = canonicalNavWaypointName(name);
  if (!key) return false;
  // A point's own id is the point itself, wherever it has moved.
  if (isOwnCcKey(key)) return wp.ccId === key;
  const wpKey = canonicalNavWaypointName(wp.name);
  if (wpKey && wpKey !== key && knownRoutePointKey(wpKey)) return false;
  const ref = commChangeReferencePoint(key);
  // When there is no reference position, fall back to name equality.
  if (!ref) return wpKey === key;
  // Position is authoritative only for custom / renamed points — a known
  // route waypoint with a different code must not snap to a nearby comm point
  // at low zoom (e.g. HTZUK must not activate KNTRY).
  const a = map.latLngToContainerPoint([wp.lat, wp.lng]);
  const b = map.latLngToContainerPoint([ref.lat, ref.lng]);
  return Math.hypot(a.x - b.x, a.y - b.y) <= tune('commChangeSnapPx');
}
function hasActiveCommChangeWaypoint(name) {
  if (!Array.isArray(state.waypoints)) return false;
  const key = canonicalNavWaypointName(name);
  return !!key && state.waypoints.some(w => commChangeWaypointInRange(w, key));
}
function normalizeCommChangeSuppressions(raw) {
  const src = raw === undefined ? state.commChangeSuppressions : raw;
  const out = [];
  if (Array.isArray(src)) {
    for (const v of src) {
      // A way-back deletion keeps its prefix (see RET_COMM_SUP).
      const { ret, key: name } = commSupParts(v);
      const key = name ? (ret ? RET_COMM_SUP : '') + name : '';
      if (key && !out.includes(key)) out.push(key);
    }
  }
  state.commChangeSuppressions = out;
  return out;
}
function commSupKey(name) {
  const { ret, key } = commSupParts(name);
  return key ? (ret ? RET_COMM_SUP : '') + key : '';
}
function isCommChangeSuppressed(name) {
  const key = commSupKey(name);
  return !!key && normalizeCommChangeSuppressions().includes(key);
}
function suppressCommChange(name) {
  const key = commSupKey(name);
  if (!key) return false;
  const suppressions = normalizeCommChangeSuppressions();
  if (suppressions.includes(key)) return false;
  suppressions.push(key);
  state.commChangeSuppressions = suppressions;
  return true;
}
function unsuppressCommChange(name) {
  const key = commSupKey(name);
  if (!key) return false;
  const suppressions = normalizeCommChangeSuppressions()
    .filter(v => v !== key);
  if (suppressions.length === state.commChangeSuppressions.length) return false;
  state.commChangeSuppressions = suppressions;
  return true;
}
function pruneStaleCommChangeSuppressions() {
  if (!Array.isArray(state.commChangeSuppressions)) {
    state.commChangeSuppressions = [];
    return false;
  }
  const before = normalizeCommChangeSuppressions();
  const kept = before.filter(v => {
    const name = commSupParts(v).key;
    const row = commChangeMap && commChangeMap[name];
    return row && row.commChange && hasActiveCommChangeWaypoint(name);
  });
  if (kept.length === before.length) return false;
  state.commChangeSuppressions = kept;
  return true;
}
function pruneStaleCommChangeNotes() {
  if (!Array.isArray(state.notes)) return false;
  let changed = false;
  const selectedNote = state.selected && state.selected.type === 'note'
    ? state.notes[state.selected.index] : null;
  const kept = [];
  for (const n of state.notes) {
    if (n && n.cc && !hasActiveCommChangeWaypoint(n.cc)) {
      changed = true;
      continue;
    }
    kept.push(n);
  }
  if (!changed) return false;
  state.notes = kept;
  if (selectedNote) {
    const idx = state.notes.indexOf(selectedNote);
    state.selected = idx >= 0 ? { type: 'note', index: idx } : null;
  }
  return true;
}
function pruneTurnCommChangeNotes() {
  if (!Array.isArray(state.notes) || !Array.isArray(state.waypoints)) return false;
  const turnIdx = (typeof legRetraceTurnIndex === 'function') ? legRetraceTurnIndex() : -1;
  const turnWp = turnIdx >= 0 ? state.waypoints[turnIdx] : null;
  if (!turnWp) return false;
  const selectedNote = state.selected && state.selected.type === 'note'
    ? state.notes[state.selected.index] : null;
  const selectedFreqNote = state.selected && state.selected.type === 'wp' &&
    Number.isInteger(state.selected.freqNoteIndex)
    ? state.notes[state.selected.freqNoteIndex] : null;
  const kept = state.notes.filter(n => !(n && n.cc && commChangeWaypointInRange(turnWp, n.cc)));
  if (kept.length === state.notes.length) return false;
  state.notes = kept;
  if (selectedNote) {
    const idx = state.notes.indexOf(selectedNote);
    state.selected = idx >= 0 ? { type: 'note', index: idx } : null;
  } else if (state.selected && state.selected.type === 'wp' &&
      Number.isInteger(state.selected.freqNoteIndex)) {
    const idx = state.notes.indexOf(selectedFreqNote);
    if (idx >= 0) state.selected.freqNoteIndex = idx;
    else delete state.selected.freqNoteIndex;
  }
  return true;
}
// Seeds the way out's callouts and, with the return path shown, the way back's: each pass sees
// only its own direction's notes and deletions, so neither can claim, prune or un-delete the
// other's at a point both cross. A note keeps its place in state.notes; new ones are appended.
function seedCommChangeNotes() {
  if (typeof state === 'undefined' ||
      !Array.isArray(state.waypoints) || !Array.isArray(state.notes)) return false;
  const all = state.notes, sel = state.selected;
  const selNote = sel && sel.type === 'note' ? all[sel.index] : null;
  const selFreq = sel && sel.type === 'wp' && Number.isInteger(sel.freqNoteIndex)
    ? all[sel.freqNoteIndex] : null;
  const sups = normalizeCommChangeSuppressions();
  const fwdSup = [], retSup = [];
  for (const v of sups) {
    if (v.startsWith(RET_COMM_SUP)) retSup.push(v.slice(RET_COMM_SUP.length)); else fwdSup.push(v);
  }
  const retNotes = all.filter(n => n && n.ret);
  let changed = false;
  let outFwd, outRet = retNotes, outRetSup = retSup;
  try {
    state.selected = null;
    state.notes = all.filter(n => !(n && n.ret));
    state.commChangeSuppressions = fwdSup;
    if (seedCommChangeNotesOneWay()) changed = true;
    outFwd = state.notes;
    const outFwdSup = state.commChangeSuppressions;
    if (returnCommOn()) {
      state.notes = retNotes;
      state.commChangeSuppressions = retSup;
      if (withReturnRoute(seedCommChangeNotesOneWay)) changed = true;
      outRet = state.notes;
      for (const n of outRet) if (n && n.cc && !n.ret) n.ret = 1;
      outRetSup = state.commChangeSuppressions;
    }
    state.commChangeSuppressions = outFwdSup.concat(outRetSup.map(v => RET_COMM_SUP + v));
  } catch (e) {
    state.notes = all;
    state.commChangeSuppressions = sups;
    state.selected = sel;
    throw e;
  }
  if (!changed) {
    state.notes = all;
    state.selected = sel;
    return false;
  }
  const kept = new Set(outFwd.concat(outRet));
  state.notes = all.filter(n => kept.has(n)).concat(outFwd.concat(outRet).filter(n => !all.includes(n)));
  state.selected = sel;
  if (selNote) {
    const idx = state.notes.indexOf(selNote);
    state.selected = idx >= 0 ? { type: 'note', index: idx } : null;
  } else if (selFreq) {
    const idx = state.notes.indexOf(selFreq);
    if (idx >= 0) state.selected.freqNoteIndex = idx;
    else delete state.selected.freqNoteIndex;
  }
  return true;
}
function seedCommChangeNotesOneWay() {
  if (typeof state === 'undefined' ||
      !Array.isArray(state.waypoints) || !Array.isArray(state.notes)) return false;
  let changed = pruneTurnCommChangeNotes();
  if (!showCommChange || !commChangeMap) return changed;
  if (pruneStaleCommChangeNotes()) changed = true;
  if (pruneStaleCommChangeSuppressions()) changed = true;
  const { defaults: routeDefaults, hinted } = commRouteCalloutDefaultsMap();
  // A point that publishes ONE station is not a guess either: its frequency is certain, so a
  // repeat of the one already in effect is dropped exactly as a hinted one is. ZASHD (Palmachim
  // only) put a second Palmachim 135.55 callout right after TYONA's on a drawn LLHZ -> LLBS.
  // The hinted-only rule exists for the solver's uncertain picks at multi-station points.
  const certain = (name) => hinted.has(name) ||
    !!(commChangeMap[name] && Array.isArray(commChangeMap[name].callSigns) && commChangeMap[name].callSigns.length === 1);
  // The frequency actually in effect as the route is walked in order. Two DIFFERENT
  // comm-change points along the way can happen to publish the SAME frequency (e.g. two
  // adjacent reporting points share one call sign) -- crossing the second one is not a
  // change to make on the radio, so no note is worth seeding for it. Purely computed from
  // the route's own sequence on every pass, never persisted: drag a waypoint or reorder
  // the route and this re-evaluates on its own, same as everything else this function does.
  //
  // Suppressing only fires below when `hinted` names this point -- i.e. its callout came
  // from an EXPLICIT, maintainer-verified routeHint, not the general solve's tie-broken
  // guess. The solve's guesses have already been shown (this same session, on this same
  // corridor) to coincidentally repeat a preceding frequency where the real answer
  // differed -- suppressing on an uncertain match would have hidden that note instead of
  // surfacing the wrong one, which is worse.
  let routeFreq = '';
  // The waypoint the route turns at: the start of the first retraced leg (see
  // legTurnaroundIndex), i.e. the point flown out to and then straight back from.
  // legRetraceTurnIndex, NOT legTurnaroundIndex: only a genuinely retraced leg proves the
  // route turned here. legTurnaroundIndex falls back to the furthest waypoint, which is
  // fine for choosing which kites to draw but would suppress a real frequency change on a
  // straight route that never doubles back.
  const turnWpIdx = (typeof legRetraceTurnIndex === 'function') ? legRetraceTurnIndex() : -1;
  for (let wpIdx = 0; wpIdx < state.waypoints.length; wpIdx++) {
    const wp = state.waypoints[wpIdx];
    if (!wp) continue;
    // Resolve comm-change key: try stored name first, then fall back to
    // coordinate scan so a renamed waypoint at a known ICAO position still
    // triggers (e.g. move back to DEROR after rename → freq change shows).
    let nm = canonicalNavWaypointName(wp && wp.name);
    let cc = nm ? commChangeMap[nm] : null;
    if ((!cc || !cc.commChange) && Array.isArray(navWP) && typeof map !== 'undefined' && map) {
      for (const nwp of navWP) {
        const k = canonicalNavWaypointName(nwp.name);
        if (!k || !commChangeMap[k] || !commChangeMap[k].commChange) continue;
        const ref = commChangeReferencePoint(k);
        if (!ref) continue;
        const a = map.latLngToContainerPoint([wp.lat, wp.lng]);
        const b = map.latLngToContainerPoint([ref.lat, ref.lng]);
        if (Math.hypot(a.x - b.x, a.y - b.y) <= tune('commChangeSnapPx')) {
          nm = k; cc = commChangeMap[k]; break;
        }
      }
    }
    if (!nm || !cc || !cc.commChange) continue;
    if (!commChangeWaypointInRange(wp, nm)) continue;
    // The aircraft leaves the turn on the same frequency it arrived on. Reconciliation
    // above removes both automatic and manual callouts there, and this guard prevents
    // the seeding pass from recreating one.
    if (wpIdx === turnWpIdx) continue;
    const callout = routeDefaults[nm] || commStaticCalloutDefaults(nm);
    const calloutFreq = commFormatFreq(callout.freq);
    const existing = state.notes.find(n => n && canonicalNavWaypointName(n.cc) === nm);
    if (existing) {
      // An auto-generated note can become redundant AFTER it was seeded -- a route built
      // incrementally seeds NTAIM's note while its next waypoint (and so its callout) is
      // still unknown (static default), and only later grows a next waypoint that makes
      // NTAIM's own frequency match what TYONA already put in effect. Updating the note's
      // shown frequency (below) used to be as far as this went, leaving a now-pointless
      // note in place instead of removing it -- reported live: "when i set manually, it
      // starts NTAIM with TEL_NOF, after adding BOVED or NAGID, it changes, but doesn't
      // suppress". Same condition the "no existing note" branch below already uses to
      // skip CREATING one; applied retroactively here too. A note the pilot hand-created
      // or hand-edited (freqAuto !== true) is never removed this way.
      if (existing.freqAuto === true && calloutFreq && calloutFreq === routeFreq && certain(nm)) {
        const idx = state.notes.indexOf(existing);
        if (idx !== -1) { state.notes.splice(idx, 1); changed = true; }
        routeFreq = calloutFreq;
        continue;
      }
      if (unsuppressCommChange(nm)) changed = true;
      if (existing.cc !== nm) { existing.cc = nm; changed = true; }
      if (!existing.freqName) { existing.freqName = callout.freqName; changed = true; }
      if (!existing.freq) { existing.freq = callout.freq; changed = true; }
      if (existing.freqAuto === true &&
          (existing.freqName !== callout.freqName || existing.freq !== callout.freq)) {
        existing.freqName = callout.freqName;
        existing.freq = callout.freq;
        changed = true;
      }
      // Earlier auto-generated callouts were note boxes above the point.
      // Move only notes still sitting on those generated positions to the
      // chart-style west tail; user-dragged callouts keep their location.
      const oldLats = [r5(wp.lat + 0.012), r5(wp.lat + 0.07)];
      const oldLng = r5(wp.lng);
      if (oldLats.some(oldLat => Math.abs(existing.lat - oldLat) < 0.00002) &&
          Math.abs(existing.lng - oldLng) < 0.00002) {
        const tail = commCalloutDefaultTail(wp, wpIdx);
        existing.lat = tail.lat;
        existing.lng = tail.lng;
        changed = true;
      }
      // A note the pilot hand-edited wins over the computed default for what is actually
      // in effect from here on, same as it wins on screen.
      const shownFreq = commFormatFreq(existing.freq);
      if (shownFreq) routeFreq = shownFreq;
      continue;
    }
    if (isCommChangeSuppressed(nm)) {
      // A manual suppression hides the NOTE, not the radio environment -- the frequency
      // still changes here whether or not a callout says so, so later points still
      // compare against it.
      if (calloutFreq) routeFreq = calloutFreq;
      continue;
    }
    // Same frequency already in effect from an earlier point on the route: crossing this
    // one calls for no action on the radio, so no note is seeded for it. Gated on `hinted`
    // -- see the comment above the loop for why an unverified match must never suppress.
    if (calloutFreq && calloutFreq === routeFreq && certain(nm)) continue;
    const tail = commCalloutDefaultTail(wp, wpIdx);
    state.notes.push({
      lat: tail.lat,
      lng: tail.lng,
      text: (typeof S !== 'undefined' && S.commChangeNoteText) || 'Freq change',
      color: NOTE_DEFAULT_COLOR,
      shape: 'rect',
      cc: nm,
      freqName: callout.freqName,
      freq: callout.freq,
      freqAuto: true,
    });
    changed = true;
    if (calloutFreq) routeFreq = calloutFreq;
  }
  return changed;
}
window.seedCommChangeNotes = seedCommChangeNotes;

// The ATC unit the AIP names at fields without a tower (#3225 follow-up, asked: "a freq arrow
// mid leg when going out of these non towered fields"). Teyman's climb-out is with "Kedem",
// Masada's with "Hagav South", Kiryat Shmona's with "Pluto East"... none of them a CVFR
// reporting point, so the comm-change callouts never said so. A route that STARTS at one of
// them gets the same lightning-bolt callout on the middle of its first leg -- or, where the AIP
// wants the call BEFORE takeoff, pointing at the field and saying so; one that ENDS at a field
// whose AIP names the unit for the descent (Teyman) gets it on the middle of its last leg.
// Data: the CVFR graph's `aipRadio` (commAipRadio), read from each field's AIP chart.
// Drawn, not stored: it follows the route as it is edited, and the Map menu switch (with the
// freq changes shown) or the gist's featureAipRadio turns it off. Way-back legs are not covered.
const AIP_RADIO_KEY = 'navaid.aipRadio';
const AIP_RADIO_MATCH_KM = 1.5;      // a waypoint this close to the field is the field
function aipRadioOn() {
  if (typeof tune === 'function' && tune('featureAipRadio') === false) return false;
  if (!window.showCommChange) return false;
  try { return localStorage.getItem(AIP_RADIO_KEY) !== '0'; } catch (e) { return true; }
}
function aipRadioField(wp) {
  if (!wp || !commAipRadio) return null;
  for (const v of [wp.icao, wp.name]) {
    const k = String(v || '').trim().toUpperCase();
    if (k && commAipRadio[k]) return k;
  }
  if (!Number.isFinite(wp.lat) || !Number.isFinite(wp.lng)) return null;
  for (const [k, f] of Object.entries(commAipRadio)) {
    if (!f || !Number.isFinite(f.lat) || !Number.isFinite(f.lng)) continue;
    const dy = (wp.lat - f.lat) * 110.57;
    const dx = (wp.lng - f.lng) * 111.32 * Math.cos(f.lat * Math.PI / 180);
    if (Math.hypot(dx, dy) <= AIP_RADIO_MATCH_KM) return k;
  }
  return null;
}
function aipRadioStation(id, suffix) {
  const row = (commChangeCallSigns && commChangeCallSigns[id]) || null;
  if (!row) return null;
  const label = commCallSignLabel(id, row);
  return { freqName: suffix ? label + ' \u00b7 ' + suffix : label, freq: commCallSignEffectiveFreq(id, row) };
}
// Where the pilot dragged a callout's end: kept on the leg it marks (the first leg's
// aipTailDep, the last leg's aipTailArr) as an offset from the point it marks, in degrees, so
// it moves with the leg. Anything that is not two small finite numbers is no offset at all.
function sanitizeAipTail(v) {
  if (!v || typeof v !== 'object') return null;
  const dLat = Number(v.dLat), dLng = Number(v.dLng);
  if (!Number.isFinite(dLat) || !Number.isFinite(dLng) || Math.abs(dLat) > 1 || Math.abs(dLng) > 1) return null;
  return { dLat: Math.round(dLat * 1e5) / 1e5, dLng: Math.round(dLng * 1e5) / 1e5 };
}
window.sanitizeAipTail = sanitizeAipTail;
function aipRadioTailProp(kind) { return kind === 'arr' ? 'aipTailArr' : 'aipTailDep'; }
function aipRadioCallouts() {
  const wps = (state && Array.isArray(state.waypoints)) ? state.waypoints.filter(Boolean) : [];
  if (wps.length < 2 || !aipRadioOn()) return [];
  const T = typeof S !== 'undefined' ? S : {};
  const mid = (a, b) => ({ lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 });
  const out = [];
  const first = aipRadioField(wps[0]);
  const dep = first && commAipRadio[first].departure;
  if (dep) {
    const before = dep.when === 'before';
    const st = aipRadioStation(dep.callSign, before ? (T.aipRadioBefore || 'before takeoff') : '');
    if (st) {
      let target, tail, atWp = -1;
      if (before) {
        // At the field -- where the call is made. Its own comm-change callout (the field's
        // frequency) takes the default side; this one goes on the other.
        target = { lat: wps[0].lat, lng: wps[0].lng };
        atWp = 0;
        const t = commCalloutDefaultTail(wps[0], 0, wps);
        tail = { lat: 2 * target.lat - t.lat, lng: 2 * target.lng - t.lng };
      } else {
        // A call made after takeoff marks the next waypoint, not the field (whose own frequency
        // may already have a callout there) -- unless that waypoint has its own frequency change,
        // in which case it stays on the first leg: never two callouts on one point. Nor when the
        // next point is the destination: a direct LLBS -> LLHZ put Kedem on Herzliya, where
        // nobody calls Kedem (reported). Then it is the leg's.
        const nextHasOwn = Array.isArray(state.notes) && typeof commCalloutWaypointIndex === 'function'
          && state.notes.some(n => n && n.cc && commCalloutWaypointIndex(n) === 1);
        if (nextHasOwn || wps.length < 3) {
          target = mid(wps[0], wps[1]);
          tail = commCalloutDefaultTail(target, 1, [wps[0], target]);
        } else {
          target = { lat: wps[1].lat, lng: wps[1].lng };
          atWp = 1;
          tail = commCalloutDefaultTail(wps[1], 1, wps);
        }
      }
      const own = sanitizeAipTail(state.legs && state.legs[0] && state.legs[0].aipTailDep);
      if (own) tail = { lat: target.lat + own.dLat, lng: target.lng + own.dLng };
      // atWp: the waypoint it marks (-1: the middle of its leg). wpi: from which waypoint on it is
      // the frequency, for the legs' frequency (routeFreqSources): a mid-leg change is its leg's.
      out.push({ aip: true, field: first, kind: 'dep', leg: 0, atWp, wpi: atWp > 0 ? atWp : 0, when: before ? 'before' : 'after', target, lat: tail.lat, lng: tail.lng, ...st });
    }
  }
  const last = aipRadioField(wps[wps.length - 1]);
  const arr = last && commAipRadio[last].arrival;
  if (arr) {
    const st = aipRadioStation(arr.callSign, T.aipRadioDescent || 'descent');
    if (st) {
      const a = wps[wps.length - 2], b = wps[wps.length - 1];
      const target = mid(a, b);
      let tail = commCalloutDefaultTail(target, 1, [a, target]);
      const li = wps.length - 2;
      const own = sanitizeAipTail(state.legs && state.legs[li] && state.legs[li].aipTailArr);
      if (own) tail = { lat: target.lat + own.dLat, lng: target.lng + own.dLng };
      out.push({ aip: true, field: last, kind: 'arr', leg: li, atWp: -1, wpi: li, when: 'descent', target, lat: tail.lat, lng: tail.lng, ...st });
    }
  }
  return out;
}
// The AIP callouts as frequencies of the route, for the flight plan's list and the panels
// (asked: "change of freq not reflected in flight plan ... not reflected on waypoint"): where
// (the waypoint it marks, or "A → B" for its leg), the unit and the frequency.
function aipRadioRouteFreqs() {
  const wps = (state && Array.isArray(state.waypoints)) ? state.waypoints.filter(Boolean) : [];
  const label = (w, i) => (w && (w.name || w.icao)) || ('WP' + (i + 1));
  return aipRadioCallouts().map(c => ({
    kind: c.kind, wpi: c.wpi, atWp: c.atWp, leg: c.leg,
    where: c.atWp >= 0 ? label(wps[c.atWp], c.atWp)
      : label(wps[c.leg], c.leg) + ' → ' + label(wps[c.leg + 1], c.leg + 1),
    freqName: c.freqName, freq: c.freq,
  }));
}
window.aipRadioRouteFreqs = aipRadioRouteFreqs;
function drawAipRadioCallouts() {
  if (typeof layerShownAtZoom === 'function' && !layerShownAtZoom('commChangeMinZoom')) return;
  const dragging = (typeof drag !== 'undefined' && drag && drag.kind === 'aip') ? drag
    : (typeof touchDrag !== 'undefined' && touchDrag && touchDrag.kind === 'aip') ? touchDrag : null;
  for (const n of aipRadioCallouts()) {
    drawCommCallout(n, !!dragging && dragging.key === n.kind);
    if (typeof window.__aipDrawn === 'number') window.__aipDrawn++;
  }
}
window.aipRadioCallouts = aipRadioCallouts;
// The callout under a press, for the drag (interact.js): same hit area as a stored callout's.
function hitAipRadio(px, py) {
  if (typeof hitCommCallout !== 'function') return null;
  if (typeof layerShownAtZoom === 'function' && !layerShownAtZoom('commChangeMinZoom')) return null;
  const all = aipRadioCallouts();
  for (let i = all.length - 1; i >= 0; i--) if (hitCommCallout(px, py, all[i]) === true) return all[i];
  return null;
}
// Moves a callout's end to a map point; stored on its leg (see sanitizeAipTail).
function setAipRadioTail(kind, lat, lng) {
  const c = aipRadioCallouts().find(x => x.kind === kind);
  const leg = c && state.legs[c.leg];
  if (!leg) return false;
  const v = sanitizeAipTail({ dLat: lat - c.target.lat, dLng: lng - c.target.lng });
  if (!v) return false;
  leg[aipRadioTailProp(kind)] = v;
  return true;
}
window.hitAipRadio = hitAipRadio;
window.setAipRadioTail = setAipRadioTail;
window.suppressCommChange = suppressCommChange;
window.unsuppressCommChange = unsuppressCommChange;
window.normalizeCommChangeSuppressions = normalizeCommChangeSuppressions;

// Legs a NOTAM closes, painted on the route at the map's time -- the timeline slider's scrubbed
// time, or now. Asked: "if there is an active NOTAM on a blocked route, paint it" -- without
// having to run Route check, and following the slider as it moves. The closure rule is the
// one filing and auto-route already use (fplNotamClosedPairs: a corridor named CLSD in a
// NOTAM in force at that time). The NOTAM feed is fetched once if no layer has loaded it yet.
let _closedLegsFetch = false;
function closedLegIndexes(whenMs) {
  if (typeof fplNotamClosedPairs !== 'function') return [];
  const wps = state.waypoints || [];
  if (wps.length < 2) return [];
  if (notams === null) {
    if (!_closedLegsFetch && typeof loadNotam === 'function') {
      _closedLegsFetch = true;
      loadNotam().then(() => scheduleDraw()).catch(() => {});
    }
    return [];
  }
  const closed = fplNotamClosedPairs(new Date(whenMs));
  if (!closed.size) return [];
  const out = [];
  for (let i = 0; i < wps.length - 1; i++) {
    const [a, b] = legPublishedEnds(i).map(w => w && w.name);
    if (a && b && closed.has([String(a).toUpperCase(), String(b).toUpperCase()].sort().join('|'))) out.push(i);
  }
  return out;
}
// A CVFR leg whose published route bends while NavAid's line is straight (the graph's `bend`): the
// chart's distance, and the closed areas the route goes round and the line enters. Null when straight,
// off the CVFR data, or before the graph is in (which then redraws).
let _bendGraphAsked = false;
function legBend(i) {
  const a = state.waypoints[i], b = state.waypoints[i + 1];
  if (!a || !b || layerDataPrefix() !== 'cvfr') return null;
  const g = routeGraphDataSync('cvfr');
  if (!g) {
    if (!_bendGraphAsked) { _bendGraphAsked = true; routeGraphData('cvfr').then(() => scheduleDraw()).catch(() => { _bendGraphAsked = false; }); }
    return null;
  }
  if (!a.name || !b.name) return null;
  const e = (g.edges[canonicalNavWaypointName(a.name)] || []).find(x => x.to === canonicalNavWaypointName(b.name));
  return (e && e.bend) || null;
}
window.legBend = legBend;
// Puts the leg on its published route: its turning points go in as route points, so each straight
// part has its own arrow, heading and time. Returns how many.
function insertLegBend(i) {
  const via = (legBend(i) || {}).via || [];
  if (!via.length || !state.legs[i]) return 0;
  const rp = typeof captureReportPointGeo === 'function' ? captureReportPointGeo() : [];
  const src = state.legs[i];
  state.waypoints.splice(i + 1, 0, ...via.map(p => ({ lat: r5(p[0]), lng: r5(p[1]), name: '', _bend: 1 })));
  state.legs.splice(i, 1, ...Array.from({ length: via.length + 1 }, () => splitLegCopy(src)));
  if (typeof reanchorReportPoints === 'function') reanchorReportPoints(rp);
  syncLegs();
  return via.length;
}
window.insertLegBend = insertLegBend;
// ...into a prohibited area: painted like a closed leg, as nobody should fly the line as drawn.
const legBendClosed = (i) => { const b = legBend(i); return !!(b && (b.clears || []).some(id => /^LLP/.test(id))); };
function drawClosedLegs() {
  if (typeof tune === 'function' && tune('featureClosedLegs') === false) { window.closedLegs = []; return; }
  const when = (typeof notamViewNow === 'function') ? notamViewNow() : Date.now();
  const idx = closedLegIndexes(when);
  window.closedLegs = idx;
  // Tell the map clock when the route's closable state flips (route edited, NOTAMs arrived),
  // so the slider enables as a closable corridor appears and relaxes when it is gone -- without
  // re-running this on every draw. drawClosedLegs runs after each route/NOTAM change.
  const closable = routeHasClosableLeg();
  if (closable !== window.__routeClosable) {
    window.__routeClosable = closable;
    if (window.NavAid && typeof NavAid.refreshMapClock === 'function') NavAid.refreshMapClock();
  }
  const paint = [...new Set([...idx, ...state.legs.map((_, i) => i).filter(legBendClosed)])];
  if (!paint.length) return;
  octx.save();
  octx.strokeStyle = tune('closedLegColor');
  octx.lineWidth = tune('closedLegWidthPx');
  octx.globalAlpha = tune('closedLegAlpha');
  octx.setLineDash([tune('closedLegDashOnPx'), tune('closedLegDashOffPx')]);
  octx.lineCap = 'round';
  for (const i of paint) {
    const ends = (typeof legScreenEnds === 'function') ? legScreenEnds(i) : null;
    const a = ends ? ends.a : proj(state.waypoints[i]);
    const b = ends ? ends.b : proj(state.waypoints[i + 1]);
    if (!a || !b) continue;
    octx.beginPath(); octx.moveTo(a.x, a.y); octx.lineTo(b.x, b.y); octx.stroke();
  }
  octx.restore();
}
if (typeof window !== 'undefined') window.closedLegIndexes = closedLegIndexes;

// Does the route touch a corridor any route-closure NOTAM names, regardless of whether it is
// shut at the current clock? Time-independent on purpose: a leg closed now and a leg that will
// shut later both make the map clock a live consumer, so the slider stays usable to scrub to
// the hour the corridor opens or closes -- even with no Extra layer on. Reported: a closed
// route is painted without any layer, but the slider was disabled so you could not see when it
// opened.
function routeHasClosableLeg() {
  if (typeof fplNotamClosedPairs !== 'function') return false;
  const wps = state.waypoints || [];
  if (wps.length < 2) return false;
  if (typeof notams === 'undefined' || !Array.isArray(notams) || !notams.length) return false;
  const closable = fplNotamClosedPairs(null);   // null `when` -> every closure, in force or not
  if (!closable.size) return false;
  for (let i = 0; i < wps.length - 1; i++) {
    const [a, b] = legPublishedEnds(i).map(w => w && w.name);
    if (a && b && closable.has([String(a).toUpperCase(), String(b).toUpperCase()].sort().join('|'))) return true;
  }
  return false;
}
if (typeof window !== 'undefined') window.routeHasClosableLeg = routeHasClosableLeg;

function drawLegs() {
  const zoomScale = legZoomScale();

  // Pre-compute cumulative outbound times (walk legs in reverse so each
  // entry is "total return time from the last waypoint through leg i").
  const cumOutArr = new Array(state.legs.length).fill('--');
  if (showReturn) {
    let cumOut = 0;
    for (let j = state.legs.length - 1; j >= 0; j--) {
      const Aj = state.waypoints[j], Bj = state.waypoints[j + 1];
      if (!Aj || !Bj) continue;
      const gj = geo(Aj, Bj);
      const dur = state.legs[j].outboundSpeed > 0 ? gj.dist / state.legs[j].outboundSpeed : 0;
      // CTR legs stay off the return clock too, mirroring the outbound cum chain.
      const jPre = typeof legInsideCtr === 'function' && legInsideCtr(j);
      if (!jPre) cumOut += dur;
      cumOutArr[j] = jPre ? '---' : (cumOut > 0 ? toHMS(cumOut) : '--');
    }
  }

  // One model for every time on screen: the kites, the cumulative labels and the
  // flight-plan table all read per-leg times from here.
  const legProfile = (typeof routeProfile === 'function') ? routeProfile() : null;

  let cumInH = 0;  // running inbound cumulative time (hours)
  // Where the pilot asked the clock to start, if not the departure field. The legs before it
  // have no cumulative time to show, and the chain restarts on it -- the same mark and the same
  // rule the planning form's Cum time column reads.
  const timerAt = (typeof routeTimerIndex === 'function') ? routeTimerIndex() : -1;
  const timerResets = new Set((typeof routeTimerResets === 'function') ? routeTimerResets() : []);

  for (let i = 0; i < state.legs.length; i++) {
    const A = state.waypoints[i], B = state.waypoints[i + 1];
    if (!A || !B) continue;
    if (typeof legDirVisible === 'function' && !legDirVisible(i)) continue;
    const leg = state.legs[i];
    // Out-and-back legs step to their own right so the two are visible as two -- see
    // legScreenEnds. Everything hung off the leg (kite, drift cone, callouts) is built from
    // sa/sb below, so taking them from one place moves the whole leg together rather than
    // leaving its furniture behind on the old line. hitLeg reads the same helper.
    const ends = (typeof legScreenEnds === 'function') ? legScreenEnds(i) : null;
    const sa = ends ? ends.a : proj(A), sb = ends ? ends.b : proj(B);
    const selected = selectionVisible() && state.selected &&
                     state.selected.type === 'leg' &&
                     state.selected.index === i;

    const lw = (typeof legLineWidth === 'number' && legLineWidth > 0) ? legLineWidth : 1;
    octx.lineCap = 'round';
    octx.strokeStyle = selected ? tune('selectedColor') : tune('inkColor');
    octx.lineWidth = selected ? tune('routeSelectedLineWidthPx') * lw : tune('routeLineWidthPx') * lw;
    octx.beginPath();
    octx.moveTo(sa.x, sa.y);
    octx.lineTo(sb.x, sb.y);
    octx.stroke();
    octx.lineCap = 'butt';

    // The toolbar toggle sets the default; a leg can override it EITHER way (hide one cone
    // on a busy chart, or show one cone on an otherwise clean map). Nothing else about the
    // leg changes -- including the kite's offset, which keeps its usual drift-derived
    // position so that hiding the cone does not make the kite jump.
    if (typeof legDriftVisible === 'function' ? legDriftVisible(leg, showDrift, i)
        : (showDrift && !leg.hideDrift)) {
      drawDriftLines(sa, sb);
    }

    const { dist, brg } = geo(A, B);
    const durH = legKiteTimeH(i, legProfile);
    const durOut = leg.outboundSpeed > 0 ? dist / leg.outboundSpeed : 0;
    const magIn = toMagnetic(brg);
    const magOut = (magIn + 180) % 360;
    const timeStr = durH > 0 ? toHMS(durH) : '--';
    const timeStrOut = durOut > 0 ? toHMS(durOut) : '--';

    // The pilot can hide this leg's nav kite (both directions). Everything else the leg
    // draws is unaffected -- this is about an unreadable pile of kites in a busy area, not
    // about hiding the leg.
    const kiteOff = typeof legKiteVisible === 'function'
      ? !legKiteVisible(i, leg)
      : (typeof legKiteHidden === 'function' && legKiteHidden(leg));

    drawMinuteMarkers(sa, sb, durH, tune('minuteMarkerToColor'));
    // The return's own minutes, counted from B back to A, on the side right of ITS direction
    // -- the other side of the line -- in the return colour.
    if (showReturn && durOut > 0) drawMinuteMarkers(sb, sa, durOut, tune('minuteMarkerFromColor'), true);

    const ang = Math.atan2(sb.y - sa.y, sb.x - sa.x);
    const mid = { x: (sa.x + sb.x) / 2, y: (sa.y + sb.y) / 2 };
    let dx = sb.x - sa.x, dy = sb.y - sa.y;
    const len = Math.hypot(dx, dy) || 1;
    dx /= len; dy /= len;
    const nx = -dy, ny = dx;
    // Strict validator (`_normalizeLegLabel` + `syncLegs`) should keep
    // these defined in practice — every code path that touches a leg
    // stamps `inLabel`/`outLabel` via `_defaultLegLabels()`. Fallback
    // exists as a defensive guard for hand-edited / corrupted state.
    const defaults = (typeof _defaultLegLabels === 'function')
      ? _defaultLegLabels()
      : { inLabel: { a: 0, _default: 1, _m: 1 },
          outLabel: { a: 0, _default: 1, _m: 1 } };
    const inP = leg.inLabel || defaults.inLabel;
    const outP = leg.outLabel || defaults.outLabel;
    // A default (unmodified) kite sits just outside the drift
    // cone instead of at a fixed per-zoom pixel offset. The cone's
    // perpendicular extent at the leg midpoint comes from the configured
    // drift angle; a margin keeps the kite visibly clear of the dashed
    // drift lines at every zoom / leg length. User-dragged offsets
    // (no `_default` flag) keep the existing `p * legZoomScale()` path so
    // hand-positioned kites round-trip exactly according to the stored-offset design.
    const driftPerp = legDefaultLabelPerp(len);
    // Repeated passes down the same track step along it so their kites do not pile up on one
    // point; a kite the pilot has dragged keeps exactly where it was put.
    const inAlong  = (inP.a  || 0) * zoomScale;
    const outAlong = (outP.a || 0) * zoomScale;
    // A default kite also steps out of the way of an identification point's time (legKiteRpPush).
    const rpPush = (along, sign) => legKiteRpPush(i, mid.x + dx * along + nx * sign * driftPerp,
      mid.y + dy * along + ny * sign * driftPerp, dx, dy, nx * sign, ny * sign);
    const inPerp  = inP._default  ?  (driftPerp + rpPush(inAlong, 1)) : (inP.p  || 0) * zoomScale;
    const outPerp = outP._default ? -(driftPerp + rpPush(outAlong, -1)) : (outP.p || 0) * zoomScale;
    // Legs inside the departure field's CTR are flown on the field's procedure, not on the
    // route's stopwatch: the clock starts at the boundary reporting point (see
    // ctr-boundaries.json). Those legs add nothing and show no cumulative kite.
    const preClock = typeof legInsideCtr === 'function' && legInsideCtr(i);
    // The turn starts the clock again. A cumulative time that keeps climbing through the
    // way home answers a question nobody asks in the air -- what matters after the turn is
    // how long until you are back, not how long you have been out. The FILED plan is
    // untouched: field 15 and the nav log stay continuous, because a filing desk does want
    // the total. See legRetraceTurnIndex.
    if (typeof legRetraceTurnIndex === 'function' && i === legRetraceTurnIndex()) cumInH = 0;
    if (timerAt > 0 && i === timerAt) cumInH = 0;
    // A reset (a landing on the way): the count starts again here, the legs before keep theirs.
    if (timerResets.has(i) && i > timerAt) cumInH = 0;
    // Before the mark the clock is not running: nothing to add, and no kite -- the same
    // treatment a leg inside the departure CTR already gets. See legOffCumClock.
    const offClock = typeof legOffCumClock === 'function' ? legOffCumClock(i) : preClock;
    if (!offClock) cumInH += durH;
    const cumInStr = (!offClock && cumInH > 0) ? toHMS(cumInH) : '--';

    // A blocked inbound direction (one-way leg flown the disallowed way) has no
    // valid altitude to show — skip its nav kite entirely (the return kite is
    // already gated by legAllowsReturn).
    const inboundBlocked = typeof legAltitudeIsBlocked === 'function' &&
      legAltitudeIsBlocked(leg, 'inboundAltitude');
    if (!inboundBlocked && !kiteOff) queueLegArrow(mid.x + dx * inAlong + nx * inPerp,
      mid.y + dy * inAlong + ny * inPerp,
      ang, pad3(magIn), timeStr, kiteAltitudeLabel(leg.inboundAltitude, leg, 'inboundAltitude'),
      tune('inkColor'), tintFill(tune('legKiteFillColor'), tune('kiteNoteAlpha')), needsHalo(i, 'in'), zoomScale);
    // Cumulative inbound time: < [time], position driven by leg.cumLabel. By default it
    // sits opposite the nav kite (cumKiteAngleDeg 180). With the return path shown it joins
    // the nav kite (cumKiteAngleReturnDeg 0): every mark of one direction -- nav kite,
    // minute ticks, freq arrow, this -- on one side of the track, and the way back's all on
    // the other. The distance is the same at any angle, so it stays clear of the disc.
    const defCum = { a: 0, _default: 1, _m: 1 };
    // Default placement of the cumulative kite around its waypoint: an angle FROM the nav
    // kite's side (cumKiteAngleDeg), turned towards the direction of flight. The nav kite
    // sits at +n, so 0 lands on top of it, 180 opposite, 90 ahead along the leg. Distance
    // is the same whatever the angle, so the tip clears the disc from every direction.
    // Declared out here because the RETURN cum kite mirrors it, and that is drawn in the
    // return block below -- inside the inbound block it was out of scope there.
    const cumDef = cumDefaultLabelOffset();       // perp/along px, shared with the hit test
    // Not at a turning point: the running total is read at a published point, and round a bend the
    // flags landed on one another.
    if (showCumTime && !offClock && !isBend(state.waypoints[i + 1])) {
      const cumP = leg.cumLabel || defCum;
      const cumPerp  = cumP._default ? cumDef.perp : (cumP.p || 0) * zoomScale;
      const cumAlong = cumP._default ? cumDef.along : (cumP.a || 0) * zoomScale;
      const cumX = sb.x + dx * cumAlong + nx * cumPerp;
      const cumY = sb.y + dy * cumAlong + ny * cumPerp;
      queueCumTimeArrow(cumX, cumY,
        Math.atan2(sb.y - cumY, sb.x - cumX),
        cumInStr, tune('inkColor'), tintFill(tune('cumKiteFillColor'), tune('kiteNoteAlpha')), zoomScale,
        false, ang + Math.PI / 2);   // its leg's kite figures (drawLegArrow) -- the angle to read alike
    }

    // Belt and braces: the feature flag is checked at the draw site too, so a stored or
    // synced 'showReturn = true' cannot paint the mirrored path once it is switched off.
    const returnOn = showReturn &&
      (typeof showReturnFeatureOn !== 'function' || showReturnFeatureOn());
    if (returnOn && legAllowsReturn(i)) {
      if (!kiteOff) queueLegArrow(mid.x + dx * outAlong + nx * outPerp,
        mid.y + dy * outAlong + ny * outPerp, ang + Math.PI,
        pad3(magOut), timeStrOut, kiteAltitudeLabel(leg.outboundAltitude, leg, 'outboundAltitude'),
        tune('inkColor'), tintFill(tune('returnKiteFillColor'), tune('kiteNoteAlpha')), needsHalo(i, 'out'), zoomScale);
      // Inside a CTR the way back is off its clock too (cumOutArr '---'), and draws no
      // cumulative kite there, as the way out does not. Only the CTR: a leg before the
      // start-timer point is off the way OUT's clock but still on the way home's.
      if (showCumTime && cumOutArr[i] !== '---' && !isBend(state.waypoints[i])) {
        // Cumulative return time kite at A waypoint (return destination).
        // Own offset (cumLabelRet), anchored at A with the same +dx/+nx frame
        // as the inbound kite so its drag math is identical; default sits on
        // the opposite perpendicular side (-driftPerp).
        const cumRetP = leg.cumLabelRet || defCum;
        // The return kite mirrors it (angle + 180), so the pair never share a place.
        const cumRetPerp  = cumRetP._default ? -cumDef.perp : (cumRetP.p || 0) * zoomScale;
        const cumRetAlong = cumRetP._default ? -cumDef.along : (cumRetP.a || 0) * zoomScale;
        const cumRetX = sa.x + dx * cumRetAlong + nx * cumRetPerp;
        const cumRetY = sa.y + dy * cumRetAlong + ny * cumRetPerp;
        queueCumTimeArrow(cumRetX, cumRetY,
          Math.atan2(sa.y - cumRetY, sa.x - cumRetX),
          cumOutArr[i], tune('inkColor'), tintFill(tune('returnCumKiteFillColor'), tune('kiteNoteAlpha')), zoomScale, true,
          ang + Math.PI + Math.PI / 2);   // the way back's kite figures
      }
    }
    if (showMidLeg) drawDistanceBadge(mid.x, mid.y, dist, legMarksWithKites() ? ang + Math.PI / 2 : 0);

    // Wind arrow: show the wind that applies to each leg — the
    // route-wide wind, or a per-leg override where one is set. A leg that
    // overrides the route wind is drawn slightly bolder so the difference is
    // visible at a glance. Drawn at 30% along the leg (clear of the midpoint
    // distance badge and the minute-marker numbers).
    if (window.showWind && typeof legWindFor === 'function') {
      const lw2 = legWindFor(leg);
      if (lw2) {
        const f = 0.3;
        const px = sa.x + (sb.x - sa.x) * f, py = sa.y + (sb.y - sa.y) * f;
        const pll = { lat: A.lat + (B.lat - A.lat) * f,
                      lng: A.lng + (B.lng - A.lng) * f };
        const isOverride = !!(leg.wind &&
          (Number.isFinite(leg.wind.dir) || Number.isFinite(leg.wind.speed)));
        drawWindArrow(px, py, pll, lw2, isOverride);
      }
    }
  }
}

// Screen angle (radians) of the direction the wind BLOWS TOWARD at a given
// lat/lng. Computed by projecting a small geographic offset instead of using
// the compass angle directly so it stays correct under map rotation
// (map.setBearing) — same reasoning as the kite angles, which come from
// projected points.
function windScreenAngle(latlng, windDirFrom) {
  const to = ((windDirFrom + 180) * Math.PI) / 180;
  const eps = 0.02;                                   // ~1.2 NM; angle only
  const p1 = proj(latlng);
  const p2 = proj({
    lat: latlng.lat + Math.cos(to) * eps,
    lng: latlng.lng + Math.sin(to) * eps / Math.cos((latlng.lat * Math.PI) / 180),
  });
  return Math.atan2(p2.y - p1.y, p2.x - p1.x);
}

// Blue wind arrow + "dir/speed" label for a per-leg wind override.
function drawWindArrow(x, y, latlng, wind, emphasis) {
  const ang = windScreenAngle(latlng, wind.dir);
  // Shaft length scales with wind speed (≈ stronger wind = longer barb),
  // clamped so a light breeze is still visible and a gale doesn't span the
  // whole leg. Override legs draw a touch longer/bolder.
  const base = Math.max(16, Math.min(70, 12 + (wind.speed || 0) * 1.1));
  const len = emphasis ? base * 1.15 : base;
  const head = emphasis ? 11 : 9;
  const cx = Math.cos(ang), cy = Math.sin(ang);
  const x1 = x + cx * len / 2, y1 = y + cy * len / 2;
  octx.save();
  octx.strokeStyle = tune('windArrowColor');
  octx.fillStyle = tune('windArrowColor');
  octx.lineWidth = emphasis ? 3 : 2;
  // White halo so the arrow reads over busy chart tiles.
  octx.lineJoin = 'round';
  octx.beginPath();
  octx.moveTo(x - cx * len / 2, y - cy * len / 2);
  octx.lineTo(x1, y1);
  octx.save();
  octx.strokeStyle = colorWithAlpha(tune('windArrowHaloColor'), tune('windArrowHaloAlpha'));
  octx.lineWidth = (emphasis ? 3 : 2) + 3;
  octx.stroke();
  octx.restore();
  octx.stroke();
  octx.beginPath();                                   // arrow head
  octx.moveTo(x1, y1);
  octx.lineTo(x1 - Math.cos(ang - 0.4) * head, y1 - Math.sin(ang - 0.4) * head);
  octx.lineTo(x1 - Math.cos(ang + 0.4) * head, y1 - Math.sin(ang + 0.4) * head);
  octx.closePath();
  octx.fill();
  const label = pad3(wind.dir) + '/' + wind.speed;
  octx.font = 'bold ' + mapTextPx('windLabelFontPx') + 'px sans-serif';
  octx.lineWidth = tune('windTextHaloWidthPx');                                 // text halo
  octx.strokeStyle = colorWithAlpha(tune('windTextHaloColor'), tune('windTextHaloAlpha'));
  octx.strokeText(label, x1 + 6, y1 + 3);
  octx.fillText(label, x1 + 6, y1 + 3);
  octx.restore();
}

// Drift reference lines, one from each end, defaulting to half the leg length.
// Runs `fn` with the route's waypoint discs cut out of the canvas: the legs, their drift cones,
// minute marks and the way back all stop at each disc's edge instead of running through it
// under the name. An even-odd clip -- the whole view, then every disc -- so each line keeps its
// own geometry (an out-and-back leg's offset, a dragged kite) and nothing has to be shortened by
// hand. Kites are queued and drawn later, outside this. Gist: featureWaypointDiscClear.
function withWaypointDiscsClear(fn) {
  const wps = (state && Array.isArray(state.waypoints)) ? state.waypoints : [];
  if (!wps.length || (typeof tune === 'function' && tune('featureWaypointDiscClear') === false)) return fn();
  octx.save();
  try {
    octx.beginPath();
    octx.rect(0, 0, vw(), vh());
    for (let i = 0; i < wps.length; i++) {
      const wp = wps[i];
      if (!wp || !Number.isFinite(wp.lat) || !Number.isFinite(wp.lng)) continue;
      const p = proj(wp), r = waypointGeom(i).r;
      if (!(r > 0)) continue;
      octx.moveTo(p.x + r, p.y);
      octx.arc(p.x, p.y, r, 0, Math.PI * 2);
    }
    octx.clip('evenodd');
    return fn();
  } finally {
    octx.restore();
  }
}

// Radial/DME fix lines (CAAI drawing): with a reference VOR, each route waypoint gets an arrow
// that comes in from the station's direction and stops at its disc, labelled -- from the arrow
// back -- D-<DME>, the radial, and IDENT over FREQ at the far end. Asked: "if nav1 is defined,
// each waypoint should have a line like this, with name/freq, radial and d- for distance",
// "draggable", and "inspector can override the VOR, like today".
//
// The station for waypoint i: its own (wp.vorRef, set from its inspector's VOR 1 dropdown; ''
// means none), else the leg arriving at it or leaving it (leg.vorRef), else VOR 1 (vorRef).
// The far end can be dragged; where it was put is kept on the waypoint (wp.vorTail, an offset
// in degrees), so it moves with the waypoint. Chart switch navaid.vorFixLines; gist
// featureVorFixLines.
const VOR_FIX_KEY = 'navaid.vorFixLines';
function vorFixOn() {
  if (typeof tune === 'function' && tune('featureVorFixLines') === false) return false;
  try { return localStorage.getItem(VOR_FIX_KEY) !== '0'; } catch (e) { return true; }
}
// An identification point (a leg's oval, note.rp) has the same arrow: "add vor option to leg
// identification point, like a waypoint has". Its own station is note.vorRef, else its leg's.
// An arrow entry names its owner: l.i (a route waypoint) or l.ni (state.notes index).
function vorFixOwner(l) {
  return l && Number.isInteger(l.ni) ? (state.notes || [])[l.ni] : state.waypoints[l.i];
}
// Where the arrow points: the waypoint, or the identification point's spot on its leg.
function vorFixAnchor(l) {
  const o = vorFixOwner(l);
  if (!o) return null;
  if (Number.isInteger(l.ni)) {
    const g = typeof reportPointGeom === 'function' ? reportPointGeom(o) : null;
    return g ? { lat: g.lat, lng: g.lng } : null;
  }
  return Number.isFinite(o.lat) && Number.isFinite(o.lng) ? { lat: o.lat, lng: o.lng } : null;
}
// The direction of travel at the arrow's owner (deg true), as the frequency callout takes it: the
// leg in, else the leg out; an identification point takes its own leg. null with no leg.
// The leg an arrow belongs to, as flown: into its waypoint (else out of it, for the first);
// an identification point's own leg.
function vorFixLeg(l) {
  const wps = state.waypoints || [];
  let a = null, b = null;
  if (Number.isInteger(l.ni)) {
    const n = (state.notes || [])[l.ni];
    const k = n && n.rp ? n.rp.leg : null;
    if (Number.isInteger(k)) { a = wps[k]; b = wps[k + 1]; }
  } else if (wps[l.i - 1]) { a = wps[l.i - 1]; b = wps[l.i]; }
  else { a = wps[l.i]; b = wps[l.i + 1]; }
  return a && b ? [a, b] : null;
}
function vorFixTrack(l) {
  const leg = vorFixLeg(l);
  const a = leg && leg[0], b = leg && leg[1];
  if (!a || !b || typeof geo !== 'function') return null;
  const t = geo(a, b).brg;
  return Number.isFinite(t) ? t : null;
}
function vorFixStation(i, ni) {
  const isRp = Number.isInteger(ni);
  const wp = isRp ? (state.notes || [])[ni] : state.waypoints[i];
  if (!wp || typeof vorByIdent !== 'function') return null;
  if (typeof wp.vorRef === 'string') return wp.vorRef ? vorByIdent(wp.vorRef) : null;
  const legs = state.legs || [];
  const legRef = isRp ? (legs[wp.rp.leg] && legs[wp.rp.leg].vorRef)
    : ((legs[i - 1] && legs[i - 1].vorRef) || (legs[i] && legs[i].vorRef));
  if (legRef) return vorByIdent(legRef);
  return typeof activeVor === 'function' ? activeVor() : null;
}
function sanitizeVorTail(v) {
  if (!v || typeof v !== 'object') return null;
  const dLat = Number(v.dLat), dLng = Number(v.dLng);
  if (!Number.isFinite(dLat) || !Number.isFinite(dLng) || Math.abs(dLat) > 1 || Math.abs(dLng) > 1) return null;
  return { dLat: Math.round(dLat * 1e5) / 1e5, dLng: Math.round(dLng * 1e5) / 1e5 };
}
window.sanitizeVorTail = sanitizeVorTail;
function vorFixLines() {
  const wps = (state && Array.isArray(state.waypoints)) ? state.waypoints : [];
  if (!wps.length || !vorFixOn() || typeof vorRadialDme !== 'function') return [];
  const out = [];
  const add = (key, owner, at) => {
    if (!owner || !at || owner.vorFixHide) return;     // switched off in its inspector
    const v = vorFixStation(key.i, key.ni);
    if (!v) return;
    const rd = vorRadialDme(v, at.lat, at.lng);
    if (!rd || Number(rd.dme) < tune('vorFixMinDmeNm')) return;   // on the station itself
    const freq = typeof vorEffectiveFreq === 'function' ? vorEffectiveFreq(v) : (v.freq || '');
    out.push({ ...key, ident: v.ident, freq: freq || '', radial: v.dmeOnly ? '' : rd.radial,
      // One decimal, as the inspector reads it (R-254° / 3.4 NM -> D-3.4): "why is the D-3 rounded?"
      dme: 'D-' + Number(rd.dme).toFixed(1), vor: { lat: v.lat, lng: v.lng },
      tail: sanitizeVorTail(owner.vorTail) });
  };
  for (let i = 0; i < wps.length; i++) {
    const wp = wps[i];
    if (!wp || !Number.isFinite(wp.lat) || !Number.isFinite(wp.lng)) continue;
    add({ i }, wp, wp);
  }
  const notes = Array.isArray(state.notes) ? state.notes : [];
  for (let ni = 0; ni < notes.length; ni++) {
    const n = notes[ni];
    if (!n || !n.rp) continue;
    if (typeof routeNoteDirVisible === 'function' && !routeNoteDirVisible(n)) continue;
    add({ i: null, ni }, n, vorFixAnchor({ ni }));
  }
  return out;
}
window.vorFixLines = vorFixLines;
// Screen geometry: tip at the disc's edge, tail out along the station's direction (or where it
// was dragged), and the text frame -- along the line, turned to read upright.
// The three labels laid end to end (IDENT/FREQ, radial, D-) with their gaps, plus the arrowhead.
function vorFixFontPx(sc) {
  const k = (typeof vorTextScale === 'number' && vorTextScale > 0) ? vorTextScale : 1;
  return Math.max(1, tune('vorFixFontPx') * sc * k);
}
// The labels' columns, ONE fixed size for every arrow ("a static size ... something to match all"),
// measured from the widest labels there can be -- a three-letter ident over a 888.88 frequency, a
// 888 radial and D-88.8 -- so every arrow on the chart lines up, whatever it says.
function vorFixSlot(fontPx) {
  octx.save();
  octx.font = `bold ${fontPx}px sans-serif`;
  const w = (t) => octx.measureText(t).width;
  const side = Math.max(w('MMM'), w('888.88'), w('D-88.8'));
  const rad = w('888');
  const dme = w('D-88.8');
  octx.restore();
  const gap = fontPx * 0.6;
  return { side, rad, dme, gap, half: rad / 2 + gap + side + gap };
}
// Along the arrow from its far end (the CAAI drawing): the station column, a gap, the radial, a
// gap, then the arrow itself. The arrow is ONE fixed length -- room for a D-88.8 label above it, a
// small pad each side and its head ("the line below the distance ... should be a fixed size ... but
// the space between the elements should grow"; then "the line below D-??? is too long") -- so a
// longer drag widens the two gaps, evenly, and nothing else.
// D-88.8 is the widest there is ("no VOR is more than two digits and one ."), so every label fits.
function vorFixArrowLen(slot, sc) {
  return slot.dme + 2 * Math.max(0, tune('vorFixArrowPadPx')) * sc + tune('vorFixArrowPx') * sc;
}
function vorFixTextRun(_l, sc) {
  const slot = vorFixSlot(vorFixFontPx(sc));
  return slot.side + 2 * slot.gap + slot.rad + vorFixArrowLen(slot, sc);
}
// How far from the owner's centre the arrowhead stops, along (ux, uy): past the waypoint's disc,
// or past the identification point's oval -- an ellipse turned with the oval.
function vorFixStopPx(l, ux, uy) {
  const gap = Math.max(0, tune('vorFixTipGapPx')) * routeMarkScale();
  if (!Number.isInteger(l.ni)) return waypointGeom(l.i).r + waypointStrokePx() / 2 + gap;
  const n = state.notes[l.ni];
  const at = vorFixAnchor(l);
  if (at) { n.lat = at.lat; n.lng = at.lng; }
  const r = noteRect(l.ni);
  const a = Math.max(1, r.w / 2), b = Math.max(1, r.h / 2);
  const phi = Math.atan2(uy, ux) - (noteDrawAngle(n) || 0);
  const re = 1 / Math.sqrt((Math.cos(phi) / a) ** 2 + (Math.sin(phi) / b) ** 2);
  return re + reportStrokePx() / 2 + gap;
}
function vorFixGeom(l) {
  const wp = vorFixAnchor(l);
  if (!wp) return null;
  const c = proj(wp);
  const sc = routeMarkScale();
  let tail;
  if (l.tail) {
    tail = proj({ lat: wp.lat + l.tail.dLat, lng: wp.lng + l.tail.dLng });
    // Dragged shorter than its labels need, it stops there: every label stays whole and apart.
    const dx = tail.x - c.x, dy = tail.y - c.y, d = Math.hypot(dx, dy);
    if (d >= 1) {
      const min = vorFixTextRun(l, sc) + vorFixStopPx(l, dx / d, dy / d) + 4;
      if (d < min) tail = { x: c.x + dx / d * min, y: c.y + dy / d * min };
    }
  } else {
    // Undragged, the line runs out from the waypoint vorFixDefaultHeadingDeg clockwise from the
    // direction of travel ("like the freq arrow, 215 from viewer direction": behind, on the left);
    // with no leg, from north. -1 lays it from the VOR instead.
    const h = tune('vorFixDefaultHeadingDeg');
    let dx, dy;
    if (h >= 0) {
      const n = proj({ lat: wp.lat + 0.01, lng: wp.lng });
      const nl = Math.hypot(n.x - c.x, n.y - c.y) || 1;
      const nx = (n.x - c.x) / nl, ny = (n.y - c.y) / nl;   // north on the screen, however turned
      const b = (((vorFixTrack(l) || 0) + h) % 360) * Math.PI / 180;
      dx = nx * Math.cos(b) - ny * Math.sin(b);
      dy = ny * Math.cos(b) + nx * Math.sin(b);
    } else {
      const v = proj(l.vor);
      const d = Math.hypot(v.x - c.x, v.y - c.y) || 1;
      dx = (v.x - c.x) / d; dy = (v.y - c.y) / d;
    }
    // Long enough for its three labels side by side, never shorter than the tuned length.
    const L = Math.max(tune('vorFixLineLenPx') * sc, vorFixTextRun(l, sc) + vorFixStopPx(l, dx, dy) + 4);
    tail = { x: c.x + dx * L, y: c.y + dy * L };
  }
  const len = Math.hypot(tail.x - c.x, tail.y - c.y);
  if (len < 1) return null;
  const ux = (tail.x - c.x) / len, uy = (tail.y - c.y) / len;
  // The arrowhead stops a little short of the disc or oval (vorFixTipGapPx), not on its edge.
  const r = vorFixStopPx(l, ux, uy);
  if (len < r + 8) return null;
  const tip = { x: c.x + ux * r, y: c.y + uy * r };
  // Text runs tail -> tip when that reads left to right, else tip -> tail. With "Turn names with
  // the kites", the way round nearer the kite of the arrow's leg instead, as a frequency callout's
  // (asked: "VOR text should rotate like freq arrow") -- upright for the chart turned to fly it.
  let ang = Math.atan2(-uy, -ux);
  const leg = legMarksWithKites() ? vorFixLeg(l) : null;
  if (leg) {
    const pa = proj(leg[0]), pb = proj(leg[1]);
    ang = nearerWayRound(ang, Math.atan2(pb.y - pa.y, pb.x - pa.x) + Math.PI / 2);
  } else if (ang > Math.PI / 2 || ang < -Math.PI / 2) ang += Math.PI;
  const flip = Math.cos(ang) < 0;
  return { tip, tail, ux, uy, ang, flip, len: len - r, fontPx: vorFixFontPx(sc), sc };
}
window.vorFixGeom = vorFixGeom;
function drawVorFixLines() {
  const lines = vorFixLines();
  if (!lines.length) return;
  const dragging = (typeof drag !== 'undefined' && drag && drag.kind === 'vorfix') ? drag
    : (typeof touchDrag !== 'undefined' && touchDrag && touchDrag.kind === 'vorfix') ? touchDrag : null;
  // Its own colour, from Display (asked: "Add color selector in display for vor arrow").
  const ink = tune('vorFixColor');
  for (const l of lines) {
    const g = vorFixGeom(l);
    if (!g) continue;
    // Highlighted while dragged, and while its owner is selected -- as a frequency callout is
    // while its waypoint is.
    const s = state.selected;
    const ownerSel = !!s && (Number.isInteger(l.ni)
      ? (s.type === 'note' && s.index === l.ni)
      : (s.type === 'wp' && s.index === l.i));
    const sel = ownerSel || (!!dragging && dragging.i === l.i && (dragging.ni ?? null) === (l.ni ?? null));
    octx.save();
    // Selected, it keeps its colour and gets the frequency arrow's glow under it -- the same
    // colour, opacity and extra width (commChangeSelected*) -- instead of turning the highlight
    // yellow, which vanished on the yellow chart (asked: "dont change the color, like picking the
    // freq arrow").
    octx.strokeStyle = ink;
    octx.fillStyle = ink;
    octx.lineWidth = tune('vorFixLineWidthPx') * g.sc;
    octx.lineCap = 'round';
    // The CAAI drawing ("Distance should be above a line, the extended line of the right is not
    // like the standard"): the only long line is the arrow, from past the radial to the disc.
    // Nothing is drawn beyond the station at the far end; dragged longer, the arrow grows.
    const slot = vorFixSlot(g.fontPx);
    const s0 = Math.max(0, g.len - vorFixArrowLen(slot, g.sc));
    const pt = (s) => ({ x: g.tail.x - g.ux * s, y: g.tail.y - g.uy * s });
    const a1 = pt(Math.min(s0, g.len));
    const ah = tune('vorFixArrowPx') * g.sc;
    const bx = -g.ux, by = -g.uy, nx = -by, ny = bx;
    const shaft = () => { octx.beginPath(); octx.moveTo(a1.x, a1.y); octx.lineTo(g.tip.x, g.tip.y); };
    // Arrowhead at the disc, pointing in.
    const head = () => {
      octx.beginPath();
      octx.moveTo(g.tip.x, g.tip.y);
      octx.lineTo(g.tip.x - bx * ah + nx * ah * 0.45, g.tip.y - by * ah + ny * ah * 0.45);
      octx.lineTo(g.tip.x - bx * ah - nx * ah * 0.45, g.tip.y - by * ah - ny * ah * 0.45);
      octx.closePath();
    };
    if (sel) {
      const add = tune('commChangeSelectedWidthAddPx') * g.sc;
      octx.save();
      octx.globalAlpha = tune('commChangeSelectedAlpha');
      octx.strokeStyle = tune('commChangeSelectedColor');
      octx.lineJoin = 'round';
      octx.lineWidth = tune('vorFixLineWidthPx') * g.sc + add;
      shaft(); octx.stroke();
      octx.lineWidth = add;
      head(); octx.stroke();
      octx.restore();
    }
    shaft(); octx.stroke();
    head(); octx.fill();
    // Labels from the far end: IDENT over FREQ with their own short bar, the radial on its own,
    // then D- above the arrow's middle. `s` is px from the far end.
    const at = (s) => ({ x: g.tail.x - g.ux * s, y: g.tail.y - g.uy * s });
    octx.font = `bold ${g.fontPx}px sans-serif`;
    octx.textAlign = 'center';
    const tw = (t) => t ? octx.measureText(t).width : 0;
    const headW = Math.max(tw(l.ident), tw(l.freq));
    const sHead = slot.side / 2;
    const sRad = (slot.side + s0) / 2;           // midway: the two gaps grow together
    const sDme = (Math.min(s0, g.len) + g.len) / 2;
    // above: over the line; below: under it; on: centred in the line's break.
    const put = (txt, s, where) => {
      if (!txt) return;
      const p = at(s);
      const dy = (where === 'above' ? -2 : where === 'below' ? 2 : 0) * g.sc;
      octx.save();
      octx.translate(p.x, p.y);
      octx.rotate(g.ang);
      octx.textBaseline = where === 'above' ? 'bottom' : where === 'below' ? 'top' : 'middle';
      octx.lineWidth = g.fontPx / 4;
      octx.strokeStyle = tune('vorFixHaloColor');
      octx.strokeText(txt, 0, dy);
      octx.fillText(txt, 0, dy);
      octx.restore();
    };
    put(l.ident, sHead, 'above');   // IDENT over its own short bar...
    put(l.freq, sHead, 'below');    // ...FREQ under it
    if (l.ident && l.freq) {
      const b1 = at(sHead - headW / 2), b2 = at(sHead + headW / 2);
      octx.beginPath();
      octx.moveTo(b1.x, b1.y);
      octx.lineTo(b2.x, b2.y);
      octx.stroke();
    }
    put(l.radial, sRad, 'on');
    put(l.dme, sDme, 'above');
    octx.restore();
  }
}
// Press on a line or its labels, for the drag (interact.js).
function hitVorFix(px, py) {
  const lines = vorFixLines();
  for (let k = lines.length - 1; k >= 0; k--) {
    const g = vorFixGeom(lines[k]);
    if (!g) continue;
    const hit = Math.max(8, g.fontPx + (tune('hitWaypointExtraPx') || 0));
    if (distToSegment(px, py, g.tip, g.tail) <= hit) return lines[k];
  }
  return null;
}
// i: a route waypoint; ni (optional): an identification point's state.notes index instead.
function setVorFixTail(i, lat, lng, ni) {
  const key = Number.isInteger(ni) ? { ni } : { i };
  const owner = vorFixOwner(key), at = vorFixAnchor(key);
  if (!owner || !at) return false;
  const v = sanitizeVorTail({ dLat: lat - at.lat, dLng: lng - at.lng });
  if (!v) return false;
  owner.vorTail = v;
  return true;
}
window.hitVorFix = hitVorFix;
window.setVorFixTail = setVorFixTail;

function drawDriftLines(sa, sb) {
  const a = driftAngleRad();
  const c = Math.cos(a), s = Math.sin(a);
  const abx = sb.x - sa.x, aby = sb.y - sa.y;
  const bax = -abx, bay = -aby;
  const dlw = (typeof driftLineWidth === 'number' && driftLineWidth > 0) ? driftLineWidth : 1;
  const lenFactor = tune('driftLengthFactor');
  octx.save();
  octx.setLineDash([tune('driftDashOnPx'), tune('driftDashOffPx')]);
  octx.lineWidth = tune('driftStrokeWidthPx') * dlw;
  octx.strokeStyle = colorWithAlpha(tune('driftLineColor'), tune('driftLineAlpha'));
  octx.beginPath();
  octx.moveTo(sa.x, sa.y);
  octx.lineTo(sa.x + (abx * c - aby * s) * lenFactor, sa.y + (abx * s + aby * c) * lenFactor);
  octx.moveTo(sb.x, sb.y);
  octx.lineTo(sb.x + (bax * c - bay * s) * lenFactor, sb.y + (bax * s + bay * c) * lenFactor);
  octx.stroke();
  octx.restore();
}

// `flip`: the way back's digits, turned 180 degrees -- upright for a chart turned round to fly
// home, the same as the return kites' text.
function drawMinuteMarkers(sa, sb, durH, color, flip) {
  const totalMin = durH * 60;
  if (totalMin < 1) return;
  // With "Turn names with the kites": every number at its leg's kite-figure angle (sa -> sb is the
  // direction flown, the way back included), not level / turned round.
  const kiteAng = legMarksWithKites() ? Math.atan2(sb.y - sa.y, sb.x - sa.x) + Math.PI / 2 : null;
  let dx = sb.x - sa.x, dy = sb.y - sa.y;
  const len = Math.hypot(dx, dy) || 1;
  dx /= len; dy /= len;
  const nx = -dy, ny = dx;
  const k = ((typeof minuteMarkerSize === 'number' && minuteMarkerSize > 0) ? minuteMarkerSize : 1) * routeMarkScale();
  const ink = color || tune('inkColor');
  const fontPx = tune('minuteMarkerFontPx') * k;
  octx.font = `bold ${fontPx}px sans-serif`;
  octx.textAlign = 'center';
  octx.textBaseline = 'middle';
  const count = Math.floor(totalMin);
  for (let m = 1; m <= count; m++) {
    const f = m / totalMin;
    const px = sa.x + (sb.x - sa.x) * f;
    const py = sa.y + (sb.y - sa.y) * f;
    const even = m % 2 === 0;
    const tick = (even ? tune('minuteTickEvenPx') : tune('minuteTickOddPx')) * k;
    octx.strokeStyle = ink;
    octx.lineWidth = (even ? tune('minuteTickEvenWidthPx') : tune('minuteTickOddWidthPx')) * k;
    octx.beginPath();
    // CAAI standard: minute ticks sit on the RIGHT side of the leg (relative to
    // the direction of flight), starting on the track line and extending out to
    // the same side as the numbers — not straddling the track. +nx/+ny is
    // right-of-travel (holds under map rotation since it is screen-projected).
    octx.moveTo(px, py);
    octx.lineTo(px + nx * tick, py + ny * tick);
    octx.stroke();
    if (even) {                         // minute number past the tick end
      const tx = px + nx * (tick + tune('minuteLabelOffsetPx') * k);
      const ty = py + ny * (tick + tune('minuteLabelOffsetPx') * k);
      octx.fillStyle = ink;
      octx.font = `bold ${fontPx}px sans-serif`;
      if (kiteAng !== null || flip) {
        octx.save();
        octx.translate(tx, ty);
        octx.rotate(kiteAng !== null ? kiteAng : Math.PI);
        octx.fillText(String(m), 0, 0);
        octx.restore();
      } else {
        octx.fillText(String(m), tx, ty);
      }
    }
  }
  octx.textAlign = 'left';
}

// Highlight when altitude OR speed differs from the adjacent leg.
// 'in'  -> compare with previous leg's inbound altitude/speed.
// 'out' -> compare with next leg's outbound altitude/speed (return direction).
// The highlight says "this differs from the kite before it", so it compares with the nearest
// leg whose kite is actually drawn -- not one hidden inside a CTR. A route out of LLMG lit up
// AFULA -> TAVOR, the first kite on the chart, for differing from the departure leg nobody
// can see. No drawn kite before it (the way back: after it), nothing to differ from.
function needsHalo(i, which) {
  if (!highlightDiff) return false;
  const cur = state.legs[i];
  const shown = (j) => typeof legKiteVisible !== 'function' || legKiteVisible(j, state.legs[j]);
  if (which === 'in') {
    let j = i - 1;
    while (j >= 0 && !shown(j)) j--;
    if (j < 0) return false;
    const prev = state.legs[j];
    return !sameAltitudeValue(cur.inboundAltitude, prev.inboundAltitude) ||
           cur.flightSpeed     !== prev.flightSpeed;
  }
  let j = i + 1;
  while (j < state.legs.length && !shown(j)) j++;
  if (j >= state.legs.length) return false;
  const next = state.legs[j];
  return !sameAltitudeValue(cur.outboundAltitude, next.outboundAltitude) ||
         cur.outboundSpeed    !== next.outboundSpeed;
}

// Cumulative-time marker: < [time]
// A backward-pointing triangle (tip toward the leg origin) joined to a single
// rectangle cell showing the running total time from departure to this leg.
// Drawn on the opposite perpendicular side from the main inbound kite so both
// markers are always visible without overlap.
// Both kites are painted LAST, above the notes. A frequency-change callout is a filled box on
// a tail, and where it lands on the same stretch of leg it covered them -- so the numbers a
// pilot is still scanning for (what to fly, and when they reach the point) were hidden behind
// a label they had already read. Each queues during the leg pass and is flushed after
// drawNotes(); queued rather than drawn twice, because the fills are semi-transparent and a
// second pass would darken them.
let _kiteQueue = [];
function queueKite(fn, args) { _kiteQueue.push([fn, args]); }
function queueCumTimeArrow(...args) { queueKite(drawCumTimeArrow, args); }
function queueLegArrow(...args) { queueKite(drawLegArrow, args); }
function flushKites() {
  const queued = _kiteQueue;
  _kiteQueue = [];
  for (const [fn, args] of queued) fn(...args);
}
// Shared outline for cumulative-time markers and arrow-shaped text notes.
// Coordinates are centred on the full shape, with the point on the right.
function traceArrowBox(ctx, width, height, headLength) {
  const junction = width / 2 - headLength;
  ctx.beginPath();
  ctx.moveTo(-width / 2, -height / 2);
  ctx.lineTo(junction, -height / 2);
  ctx.lineTo(width / 2, 0);
  ctx.lineTo(junction, height / 2);
  ctx.lineTo(-width / 2, height / 2);
  ctx.closePath();
}
// `ret`: a way-back kite, its time upright for the chart turned round to fly home.
// `kiteTextAng`: the angle its leg's nav kite draws its figures at. With "Turn names with the
// kites" on, the time reads the same way as them -- asked: "cumulative times should also look the
// same, same orientation, unless the checkbox is off" -- instead of turning upright on the screen.
function drawCumTimeArrow(cx, cy, flightAng, cumTime, accent, fill, sc, ret, kiteTextAng) {
  sc = sc ?? 1;
  // Fixed GROUND size — cumKitePrintHeightMm tall at the 1:250,000 scale (× the
  // legArrowSize selector) — so it scales with the map like its position and
  // prints WYSIWYG at the intended physical height, keeping on-screen
  // proportions (so the time text fits). Falls back to the passed zoom scale
  // before the map is ready.
  const ppm = printPxPerMm();
  if (ppm) {
    const selc = (typeof legArrowSize === 'number' && legArrowSize > 0) ? legArrowSize : 1;
    sc = (tune('cumKitePrintHeightMm') * ppm / tune('cumKiteHeightPx')) * selc;
  }
  const W = tune('cumKiteHeightPx') * sc;
  const cell = tune('cumKiteCellWidthPx') * sc;
  const Lt = tune('cumKiteTriangleLenPx') * sc;
  const L = Lt + cell;
  // Pentagon: tip on the LEFT (= backward along flightAng), rectangle on right.
  octx.save();
  octx.translate(cx, cy);
  octx.rotate(flightAng);
  traceArrowBox(octx, L, W, Lt);
  octx.fillStyle = fill;
  octx.fill();
  octx.lineWidth = tune('cumKiteBorderPx') * sc;
  octx.strokeStyle = accent;
  octx.stroke();
  octx.restore();

  const fontPx = Math.max(4, Math.round(tune('cumKiteTextPx') * sc));
  const cos = Math.cos(flightAng), sin = Math.sin(flightAng);
  const textLx = -L / 2 + cell / 2;     // centre of the rectangle cell (excludes the triangle)
  const p = { x: cx + textLx * cos, y: cy + textLx * sin };
  octx.save();
  octx.translate(p.x, p.y);
  // Text orientation matches the navigation kite (flightAng+π = ang+π/2 when kite is at ang-π/2).
  let textAng = flightAng + Math.PI;
  if (legMarksWithKites() && Number.isFinite(kiteTextAng)) {
    // Along the arrow, whichever way round is nearer the kite's own figures (the arrow can be
    // dragged off square to its leg, so its text cannot always be exactly theirs).
    textAng = nearerWayRound(textAng, kiteTextAng);
  } else if (ret ? Math.cos(textAng) > 0 : Math.cos(textAng) < 0) textAng += Math.PI;
  octx.rotate(textAng);
  octx.font = `bold ${fontPx}px sans-serif`;
  octx.textAlign = 'center';
  octx.textBaseline = 'middle';
  octx.fillStyle = tune('kiteTextColor');
  octx.fillText(cumTime, 0, 0);
  octx.restore();
}

// Navigation leg marker: a two-cell rectangle (altitude, time) joined to a
// triangle (heading) pointing in the flight direction. Text runs across the
// marker and is locked to its orientation.
function drawLegArrow(cx, cy, flightAng, head, time, alt, accent, fill, halo, sc) {
  sc = sc ?? 1;
  // The whole kite is a fixed GROUND size — kitePrintHeightMm tall at the
  // 1:250,000 scale (× the legArrowSize selector) — so it scales with the map
  // like its position and prints WYSIWYG at the intended physical height, with
  // the on-screen proportions (triangle included). (Falls back to the passed
  // zoom scale before the map is ready.)
  if (printPxPerMm()) sc = kiteDrawScale();
  const W = tune('legKiteHeightPx') * sc;
  const cell = tune('legKiteCellWidthPx') * sc;
  const Lt = tune('legKiteTriangleLenPx') * sc;
  const Lr = cell * 2, L = Lr + Lt;
  const xb = -L / 2 + Lr;

  // Kite outline, reusable: clip() consumes the current path, so the halo pass
  // needs to lay it down more than once.
  const kitePath = () => {
    octx.beginPath();
    octx.moveTo(-L / 2, -W / 2);
    octx.lineTo(xb, -W / 2);
    octx.lineTo(L / 2, 0);
    octx.lineTo(xb, W / 2);
    octx.lineTo(-L / 2, W / 2);
    octx.closePath();
  };

  octx.save();
  octx.translate(cx, cy);
  octx.rotate(flightAng);
  if (halo) {                            // purple band around the marker
    // Only the OUTER half of the band should show: a stroke centred on the outline
    // would otherwise read as a second, internal highlight through the translucent
    // fill. Clip to everything OUTSIDE the kite (even-odd against a huge rect) and
    // stroke at double width, so the visible result is a halo-wide outer band.
    //
    // This deliberately ERASES NOTHING. Both earlier attempts used
    // destination-out: filling the whole path wiped every pixel already drawn
    // inside the kite (track line, drift lines, minute ticks), and clipping to the
    // interior and re-stroking merely narrowed that to a ring — still destructive,
    // because destination-out removes whatever is underneath, which during PNG
    // export is the background and the composited map tiles. Both left a
    // transparent hole (or ring) in the delivered image.
    octx.save();
    octx.beginPath();
    octx.rect(-1e5, -1e5, 2e5, 2e5);     // outer subpath …
    octx.moveTo(-L / 2, -W / 2);          // … minus the kite (even-odd)
    octx.lineTo(xb, -W / 2);
    octx.lineTo(L / 2, 0);
    octx.lineTo(xb, W / 2);
    octx.lineTo(-L / 2, W / 2);
    octx.closePath();
    octx.clip('evenodd');
    octx.lineJoin = 'round';
    // Centred stroke, inner half clipped away → the visible band is lineWidth/2,
    // which is exactly what the old erase-the-inside approach left. Do NOT double
    // it here or every haloed kite gets a band twice the shipped width.
    octx.lineWidth = tune('legKiteHaloPx') * sc;
    octx.strokeStyle = tune('legKiteHaloColor');
    kitePath();
    octx.stroke();
    octx.restore();
  }
  kitePath();
  octx.fillStyle = fill;
  octx.fill();
  octx.lineWidth = tune('legKiteBorderPx') * sc;
  octx.strokeStyle = accent;
  octx.stroke();
  octx.lineWidth = tune('legKiteDividerPx') * sc;
  for (const dx of [-L / 2 + cell, xb]) {
    octx.beginPath();
    octx.moveTo(dx, -W / 2);
    octx.lineTo(dx, W / 2);
    octx.stroke();
  }
  octx.restore();

  const fontPx = Math.max(4, Math.round(tune('legKiteTextPx') * sc));
  const fontPxH = Math.max(4, Math.round(tune('legKiteHeadingTextPx') * sc));
  const ta = flightAng + Math.PI / 2;
  const cos = Math.cos(flightAng), sin = Math.sin(flightAng);
  const at = lx => ({ x: cx + lx * cos, y: cy + lx * sin });
  const pAlt = at(-L / 2 + cell * 0.5);
  const pTime = at(-L / 2 + cell * 1.5);
  const pHead = at(xb + Lt * tune('legKiteHeadingAnchor'));
  drawRotText(pAlt.x, pAlt.y, ta, alt, `bold ${fontPx}px sans-serif`, tune('kiteTextColor'));
  drawRotText(pTime.x, pTime.y, ta, time, `bold ${fontPx}px sans-serif`, tune('kiteTextColor'));
  drawRotText(pHead.x, pHead.y, ta, head, `bold ${fontPxH}px sans-serif`, tune('kiteTextColor'));
}

function drawRotText(x, y, ang, text, font, color) {
  octx.save();
  octx.translate(x, y);
  octx.rotate(ang);
  octx.font = font;
  octx.textAlign = 'center';
  octx.textBaseline = 'middle';
  octx.fillStyle = color;
  octx.fillText(text, 0, 0);
  octx.restore();
}

// `ang`: the leg's kite-figure angle with "Turn names with the kites" on; 0 draws it level.
function drawDistanceBadge(cx, cy, dist, ang) {
  octx.beginPath();
  octx.arc(cx, cy, tune('distanceBadgeRadiusPx'), 0, Math.PI * 2);
  octx.fillStyle = tintFill(tune('distanceBadgeFillColor'));
  octx.fill();
  octx.lineWidth = tune('distanceBadgeBorderPx');
  octx.strokeStyle = tune('inkColor');
  octx.stroke();
  octx.fillStyle = tune('inkColor');
  octx.font = `bold ${tune('distanceBadgeFontPx')}px sans-serif`;
  octx.textAlign = 'center';
  octx.textBaseline = 'middle';
  if (ang) {
    octx.save(); octx.translate(cx, cy); octx.rotate(ang);
    octx.fillText(dist.toFixed(1), 0, 0);
    octx.restore();
  } else {
    octx.fillText(dist.toFixed(1), cx, cy);
  }
  octx.textAlign = 'left';
}

// Label to draw inside a waypoint circle, plus the radius and font px needed to
// fit it. The disc is a fixed GROUND size — waypointPrintDiaMm at the chart's
// 1:250,000 scale (× the wpSize selector) — so it scales with the map like its
// position and prints WYSIWYG at the intended physical mm. (Falls back to the
// base-px × zoom size before the map is ready.)
function waypointGeom(i) {
  const wp = state.waypoints[i];
  // Match wpLabel() / inspector placeholder ("WP N"), not a bare digit.
  const bend = isBend(wp);              // a small bare disc: nothing to report there
  const label = showWpNames && !bend ? waypointDisplayLabel(wp, i) : '';
  const ppm = printPxPerMm();
  const scale = ppm
    ? (tune('waypointPrintDiaMm') / 2) * ppm * wpSize / tune('waypointBaseRadiusPx')
    : wpSize * Math.max(tune('waypointMinZoomScale'), Math.pow(2, map.getZoom() - 12));
  // Every waypoint circle is the SAME size (radius depends only on the wpSize
  // slider × scale, never on the label). The text shrinks to fit instead of the
  // circle growing — so a 5-letter code and a single digit share one disc.
  const r = tune('waypointBaseRadiusPx') * scale * (bend ? tune('bendPointScale') : 1);
  let fontPx = Math.max(4, Math.round(tune('waypointFontPx') * scale));
  if (label) {
    octx.font = `bold ${fontPx}px sans-serif`;
    const w = octx.measureText(label).width;
    const maxW = 2 * r * tune('waypointTextFitFactor');   // usable text width inside the disc
    if (w > maxW && maxW > 0) fontPx = Math.max(4, Math.floor(fontPx * maxW / w));
  }
  return { label, fontPx, r };
}

// Selection highlight (stronger colour / thicker stroke) is an on-screen
// affordance only — never bake it into the PNG export (NavAid.exporting), so a
// selected waypoint/leg/note prints identically to the rest.
function selectionVisible() {
  return !(window.NavAid && NavAid.exporting);
}
// The angle a waypoint's name is drawn at (radians, screen), or 0 when it is drawn level. Asked:
// "make each wp label match the base of the nav arrow -- if it points 270, the label 360-180,
// regardless of the map orientation", so that "when I rotate a printed map, the text is always
// aligned with the nav kite arrow", along the kite's bottom line. The kite draws its figures at
// flightAng + 90° (along its base, drawLegArrowBody); the name takes the angle of the kite of the
// leg ARRIVING at the waypoint -- the name is read while flying in, with the chart turned for that
// leg; once over the point it is no longer needed (asked). The departure point has no leg in, so it
// takes its first leg out. Screen angles, so a turned map turns them with the kites. With the
// checkbox off: level, as before.
function wpNameAngle(i) {
  if (typeof autoWpNameAngle === 'undefined' || !autoWpNameAngle) return 0;
  const wps = state.waypoints;
  const a = i > 0 ? wps[i - 1] : wps[i], b = i > 0 ? wps[i] : wps[i + 1];
  if (!a || !b) return 0;
  const pa = proj(a), pb = proj(b);
  if (Math.hypot(pb.x - pa.x, pb.y - pa.y) < 1) return 0;
  return Math.atan2(pb.y - pa.y, pb.x - pa.x) + Math.PI / 2;
}
window.wpNameAngle = wpNameAngle;
// "Turn names with the kites" covers every mark that sits on a leg (asked: "cumulative times
// should also look the same ... and identification point ... and other leg marks"): with it on,
// each reads at its leg's kite-figure angle instead of turning upright on the screen.
function legMarksWithKites() { return typeof autoWpNameAngle !== 'undefined' && !!autoWpNameAngle; }
// Of a text's two ways round along its own line, the one nearer `want`.
function nearerWayRound(ang, want) {
  const off = (a) => Math.abs(Math.atan2(Math.sin(a - want), Math.cos(a - want)));
  return off(ang + Math.PI) < off(ang) ? ang + Math.PI : ang;
}
// The outlines' widths, with the Display menu's sliders over the tuned ones.
function waypointStrokePx() { return tune('waypointStrokeWidthPx') * wpLineWidth; }
function reportStrokePx() { return tune('noteStrokeWidthPx') * rpLineWidth; }
function drawWaypoints() {
  window.__hotspotWaypointIndexes = [];
  for (let i = 0; i < state.waypoints.length; i++) {
    if (typeof legDirWaypointVisible === 'function' && !legDirWaypointVisible(i)) continue;
    const wp = state.waypoints[i];
    if (!wp) continue;   // skip a null/hole (corrupt/partially-applied state) rather than throwing in proj()
    const s = proj(wp);
    const selected = selectionVisible() && state.selected &&
                     state.selected.type === 'wp' &&
                     state.selected.index === i;
    const { label, fontPx, r } = waypointGeom(i);
    const radius = selected ? r + tune('waypointSelectedRadiusAddPx') : r;
    const hotspot = routeWaypointHotspot(wp);

    if (hotspot) {
      window.__hotspotWaypointIndexes.push(i);
      octx.beginPath();
      octx.arc(s.x, s.y, radius + tune('waypointHotspotRingGapPx') + Math.max(0, waypointStrokePx() - tune('waypointStrokeWidthPx')) / 2, 0, Math.PI * 2);
      octx.lineWidth = tune('waypointHotspotRingWidthPx');
      octx.strokeStyle = tune('waypointHotspotRingColor');
      octx.stroke();
    }

    octx.beginPath();
    octx.arc(s.x, s.y, radius, 0, Math.PI * 2);
    octx.fillStyle = selected ? tune('selectedColor')
      : tintFill(tune(hotspot ? 'waypointHotspotFillColor' : 'waypointFillColor'));
    octx.fill();
    octx.lineWidth = waypointStrokePx();
    octx.strokeStyle = tune('inkColor');
    octx.stroke();

    octx.font = `bold ${fontPx}px sans-serif`;
    octx.fillStyle = tune('inkColor');
    octx.textAlign = 'center';
    octx.textBaseline = 'middle';
    // Along its leg's kite (wpNameAngle); the disc is round, so the name fits it at any angle.
    const ang = label ? wpNameAngle(i) : 0;
    if (ang) {
      octx.save();
      octx.translate(s.x, s.y);
      octx.rotate(ang);
      octx.fillText(label, 0, 0);
      octx.restore();
    } else {
      octx.fillText(label, s.x, s.y);
    }
    octx.textAlign = 'left';
  }
}

// --- notes (free-text annotation boxes) ------------------------------
// Per-note size multiplier (default 1, clamped). A default (size-1) note is a
// fixed GROUND size — notePrintHeightMm tall at the chart's 1:250,000 scale —
// so it scales with the map like its position and prints WYSIWYG at the intended
// physical mm. (Falls back to a plain zoom curve before the map is ready.)
function noteUserSize(n) {
  const s = Number(n && n.size);
  return Number.isFinite(s) && s > 0 ? Math.max(0.5, Math.min(s, 4)) : 1;
}
function noteScale(n) {
  const user = noteUserSize(n);
  const ppm = printPxPerMm();
  if (ppm) {
    const oneLinePx = tune('noteLineHeightPx') + tune('notePadYPx') * 2;
    return user * (tune('notePrintHeightMm') * ppm) / oneLinePx;
  }
  const zoom = (typeof map !== 'undefined' && map.getZoom)
    ? Math.max(0.35, Math.pow(2, map.getZoom() - 12)) : 1;
  return user * zoom;
}
function noteFont(n) {
  return `bold ${tune('noteFontPx') * noteScale(n)}px sans-serif`;
}

// Screen rotation applied to a note when it is drawn. Identification-point ovals
// align ACROSS the track (leg angle + 90°, per the standard's diagram), flipped
// 180° when the text would read upside-down; every other note is axis-aligned.
// SHARED with hitNote — when only drawNotes knew the angle, the clickable ellipse
// stayed axis-aligned while the painted one rotated, so on an east-west leg the
// two were 90° apart: clicking the visible oval missed it and clicking empty map
// beside it grabbed it.
function noteDrawAngle(n) {
  // The note's own angle, set from its inspector and belonging to nothing else: not the map
  // bearing, not the leg it sits beside. A note is a piece of paper laid on the chart, and
  // this is which way round the pilot laid it. Kept in degrees on the note so it survives
  // save/load and reads plainly in an exported route.
  const user = (n && Number.isFinite(n.rot)) ? n.rot * Math.PI / 180 : 0;
  if (!n || !n.rp) return user;
  const A = state.waypoints[n.rp.leg], B = state.waypoints[n.rp.leg + 1];
  if (!A || !B) return 0;
  const pa = proj(A), pb = proj(B);
  let ang = Math.atan2(pb.y - pa.y, pb.x - pa.x) + Math.PI / 2;
  // Upright on the screen -- unless "Turn names with the kites" is on: then exactly its leg's
  // kite figures (leg angle + 90°), so a chart turned to fly the leg reads it with them.
  if (!legMarksWithKites() && (ang > Math.PI / 2 || ang < -Math.PI / 2)) ang += Math.PI;
  // An identification-point oval is aligned ACROSS its leg by rule, so its own angle is
  // added to that rather than replacing it. hitNote shares this function, so the clickable
  // region turns with whatever is painted.
  return ang + user;
}

function noteRect(i) {
  const n = state.notes[i];
  if (n && n.shape === 'line') return null;
  if (n && (n.cc || n.fa)) return commCalloutRect(n);
  const s = proj(n);
  const sc = noteScale(n);
  const lines = noteLines(n);
  const lineH = tune('noteLineHeightPx') * sc;
  octx.font = noteFont(n);
  let maxW = 1;
  for (const l of lines) {
    const w = octx.measureText(l || ' ').width;
    if (w > maxW) maxW = w;
  }
  // Default box floor: notePrintWidthMm wide at the 1:250k scale (× the note's
  // own size). An oval uses the same default box as a rectangle so both note
  // shapes are the same size.
  const ppm = printPxPerMm();
  const minW = ppm
    ? tune('notePrintWidthMm') * ppm * noteUserSize(n)
    : tune('noteMinWidthPx') * sc;
  let w = Math.max(maxW + tune('notePadXPx') * sc * 2, minW);
  let h = Math.max(1, lines.length) * lineH + tune('notePadYPx') * sc * 2;
  const oval = n.rp ? true : n.shape === 'oval';
  // Identification-point ovals are a FIXED size (the hard-coded note print box)
  // — the box never grows with its text; the text is sized to fit it instead.
  if (n.rp && ppm) {
    w = tune('notePrintWidthMm') * ppm * noteUserSize(n);
    h = tune('notePrintHeightMm') * ppm * noteUserSize(n);
    return { x: s.x - w / 2, y: s.y - h / 2, w, h, lines, oval, fixed: true };
  }
  // Before the map is ready (no ppm) grow the ellipse by √2 so it bounds the
  // text; with the ground-sized box it already matches the rectangle.
  if (oval && !ppm) { w *= Math.SQRT2; h *= Math.SQRT2; }
  // Reserve a full rectangular text body, then add a pointer with the same
  // proportions as the cumulative-time arrow. Both use the same outline.
  const arrowHead = !n.rp && n.shape === 'arrow'
    ? h * tune('cumKiteTriangleLenPx') / tune('cumKiteHeightPx') : 0;
  w += arrowHead;
  return { x: s.x - w / 2, y: s.y - h / 2, w, h, lines, oval, arrowHead };
}

function commCalloutTextMetrics(lines) {
  const name = lines[0] || '';
  const freq = lines[1] || '';
  const sc = routeMarkScale();
  const namePx = Math.max(1, tune('commChangeNameFontPx') * sc);
  const freqPx = Math.max(1, tune('commChangeFreqFontPx') * sc);
  const oldFont = octx.font;
  octx.font = `bold ${namePx}px sans-serif`;
  const nameW = octx.measureText(name || ' ').width;
  octx.font = `bold ${freqPx}px sans-serif`;
  const freqW = octx.measureText(freq || ' ').width;
  octx.font = oldFont;
  return { name, freq, namePx, freqPx, nameW, freqW };
}

function colorWithAlpha(color, alpha) {
  const a = Math.max(0, Math.min(1, Number.isFinite(alpha) ? alpha : 1));
  const m = typeof color === 'string' && color.match(/^#([0-9a-f]{6})$/i);
  if (!m) return color;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

// Which way the tail lies from a frequency arrow's point, on the screen: east of it at rot 0,
// taken from the projection so it follows a turned chart. proj() rounds to whole pixels, so this
// and the scale below are measured over half a degree.
function freqArrowScreenAngle(n) {
  const a = proj({ lat: n.lat, lng: n.lng - 0.25 }), b = proj({ lat: n.lat, lng: n.lng + 0.25 });
  return Math.atan2(b.y - a.y, b.x - a.x);
}
function freqArrowGeom(n) {
  const sc = routeMarkScale();
  const lines = noteLines(n);
  const ang = freqArrowScreenAngle(n) + (Number.isFinite(n.rot) ? n.rot : 0) * Math.PI / 180;
  const ux = Math.cos(ang), uy = Math.sin(ang);
  const len = (n.flen > 0 ? n.flen : freqArrowStdLength()) * freqArrowPxPerDeg(n);
  const tp = proj(n);
  const g = commArrowShape(tp, { x: tp.x + ux * len, y: tp.y + uy * len }, ux, uy, sc);
  // Which way round the text reads, as the callout: with "Turn names with the kites", the way nearer
  // the kite figures of the leg it is closest to (asked: "rotated to route direction"), so a page
  // turned to fly that leg reads right all over; otherwise, or with no route, upright.
  const leg = legMarksWithKites() ? nearestLegOnScreen(tp) : null;
  const textAngle = leg ? nearerWayRound(g.textAngle, Math.atan2(leg[1].y - leg[0].y, leg[1].x - leg[0].x) + Math.PI / 2)
    : (Math.cos(g.textAngle) < -1e-6 ? g.textAngle + Math.PI : g.textAngle);
  return { ...g, targetCenter: tp, targetRadius: 0, startGap: 0, hebrew: true, textAngle,
    text: commCalloutTextMetrics(lines), lines };
}
// The route's leg nearest to a point of the screen, as its two ends there; the first of two as near
// (out and back over the same ground). Null with no route.
function nearestLegOnScreen(p) {
  let best = null, d = Infinity;
  const at = state.waypoints.map(w => proj(w));
  for (let i = 0; i + 1 < at.length; i++) {
    const a = at[i], b = at[i + 1];
    if (Math.hypot(b.x - a.x, b.y - a.y) < 1) continue;      // no direction to read
    const di = notamDistToSeg(p, a, b);
    if (di < d - 0.5) { d = di; best = [a, b]; }
  }
  return best;
}
// Screen px in a degree of latitude at the arrow's point.
function freqArrowPxPerDeg(n) {
  const a = proj({ lat: n.lat - 0.25, lng: n.lng }), b = proj({ lat: n.lat + 0.25, lng: n.lng });
  return Math.hypot(b.x - a.x, b.y - a.y) * 2;
}
// As long as a new callout, in degrees of latitude: a callout's offset from its waypoint, less the circle and gap it starts clear of (about 15% of it).
function freqArrowStdLength() { return Math.abs(tune('commChangeNoteLngOffset')) * 0.85; }
// Where a new arrow's tail goes: a callout's length, on the side of the map with more room, since
// the name and frequency sit at the tail. Far out that length is a stub and close in it runs off
// the screen, so it is kept between freqArrowMinLengthPx and 80% of the map's shorter side.
function freqArrowNewTail(at) {
  const perDeg = freqArrowPxPerDeg(at), size = map.getSize();
  const px = Math.min(0.8 * Math.min(size.x, size.y),
    Math.max(tune('freqArrowMinLengthPx'), freqArrowStdLength() * perDeg));
  const east = Math.cos(freqArrowScreenAngle(at)) >= 0 ? 1 : -1;   // the way rot 0 lays the tail
  return { flen: r5(px / perDeg), rot: (size.x / 2 - proj(at).x) * east >= 0 ? 0 : 180 };
}
// Turn and stretch a frequency arrow so its tail lies at `at`: the drag of its end handle. As
// when a callout is dragged, the line gets longer or shorter and the text keeps its size.
function setFreqArrowTail(n, at) {
  const p = proj(n), s = proj(at);
  const len = Math.hypot(s.x - p.x, s.y - p.y);
  if (len < tune('touchDragPx')) return;                 // on its own point: no direction to read
  const deg = (Math.atan2(s.y - p.y, s.x - p.x) - freqArrowScreenAngle(n)) * 180 / Math.PI;
  n.rot = ((Math.round(deg) % 360) + 360) % 360;
  n.flen = Math.max(1e-5, r5(len / freqArrowPxPerDeg(n)));
}

function commCalloutGeom(n) {
  if (isFreqArrow(n)) return freqArrowGeom(n);
  const target = commCalloutTarget(n);
  if (!target) return null;
  const lines = noteLines(n);
  const text = commCalloutTextMetrics(lines);
  const targetCenter = proj(target);
  const fp = proj(n);
  const dx = fp.x - targetCenter.x;
  const dy = fp.y - targetCenter.y;
  const len = Math.hypot(dx, dy);
  if (len < 4) return null;
  const ux = dx / len;
  const uy = dy / len;
  const key = canonicalNavWaypointName(n.cc);
  const routeIdx = state.waypoints.findIndex(w => w &&
    (canonicalNavWaypointName(w.name) === key || (isOwnCcKey(key) && w.ccId === key)));
  const targetRadius = routeIdx >= 0
    ? waypointGeom(routeIdx).r + waypointStrokePx() / 2
    : tune('commChangeRingRadiusPx') * symbolZoomScale() + tune('commChangeRingWidthPx') / 2;
  const sc = routeMarkScale();
  const startGap = Math.max(0, tune('commChangeArrowStartGapPx')) * sc;
  const startClear = Math.min(Math.max(0, len - 4), targetRadius + startGap);
  const tp = {
    x: targetCenter.x + ux * startClear,
    y: targetCenter.y + uy * startClear,
  };
  const shape = commArrowShape(tp, fp, ux, uy, sc);
  let textAngle = shape.textAngle;
  // With "Turn names with the kites", the way round nearer the kite of the leg flown INTO its
  // waypoint (the way back: its leg back into it); otherwise upright to read -- for a way-back
  // callout, upright on the chart turned round to fly home.
  const wps = state.waypoints;
  const legIn = routeIdx < 0 ? null : (n && n.ret
    ? (wps[routeIdx + 1] ? [wps[routeIdx + 1], wps[routeIdx]] : (wps[routeIdx - 1] ? [wps[routeIdx], wps[routeIdx - 1]] : null))
    : (wps[routeIdx - 1] ? [wps[routeIdx - 1], wps[routeIdx]] : (wps[routeIdx + 1] ? [wps[routeIdx], wps[routeIdx + 1]] : null)));
  if (legMarksWithKites() && legIn) {
    const pa = proj(legIn[0]), pb = proj(legIn[1]);
    textAngle = nearerWayRound(textAngle, Math.atan2(pb.y - pa.y, pb.x - pa.x) + Math.PI / 2);
  } else if (n && n.ret ? Math.cos(textAngle) > 0 : Math.cos(textAngle) < 0) textAngle += Math.PI;
  return { ...shape, textAngle, targetCenter, targetRadius, startGap, text, lines };
}
// The lightning arrow itself, point at `tp` and tail at `fp` ((ux, uy) runs from one to the
// other): its folds, head, and where its text sits. Shared by the callouts and the pilot's own
// frequency arrows; which way round the text reads is the caller's.
function commArrowShape(tp, fp, ux, uy, sc) {
  const nx = -uy, ny = ux;
  const dx = fp.x - tp.x;
  const dy = fp.y - tp.y;
  const pathLen = Math.hypot(dx, dy) || 1;
  const width = tune('commChangeArrowWidthPx') * sc;
  const halo = tune('commChangeArrowHaloPx') * sc;
  const bolt = tune('commChangeArrowBoltPx') * sc;
  const boltAngle = tune('commChangeArrowBoltAngleDeg') * Math.PI / 180;
  const boltX = ux * Math.cos(boltAngle) + nx * Math.sin(boltAngle);
  const boltY = uy * Math.cos(boltAngle) + ny * Math.sin(boltAngle);
  const bend1 = {
    x: tp.x + dx * tune('commChangeArrowBend1Along') + boltX * bolt,
    y: tp.y + dy * tune('commChangeArrowBend1Along') + boltY * bolt,
  };
  const bend2 = {
    x: tp.x + dx * tune('commChangeArrowBend2Along') - boltX * bolt,
    y: tp.y + dy * tune('commChangeArrowBend2Along') - boltY * bolt,
  };
  const bends = [bend1, bend2];
  const points = [tp, ...bends, fp];
  const segs = [];
  let totalPath = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const segLen = Math.hypot(b.x - a.x, b.y - a.y);
    if (segLen <= 0) continue;
    segs.push({ a, b, len: segLen });
    totalPath += segLen;
  }
  let want = totalPath * tune('commChangeTextAlong');
  let textSeg = segs[segs.length - 1];
  for (const seg of segs) {
    if (want <= seg.len) { textSeg = seg; break; }
    want -= seg.len;
  }
  const textT = textSeg ? Math.max(0, Math.min(1, want / textSeg.len)) : 0;
  const tx = textSeg ? textSeg.a.x + (textSeg.b.x - textSeg.a.x) * textT : fp.x;
  const ty = textSeg ? textSeg.a.y + (textSeg.b.y - textSeg.a.y) * textT : fp.y;
  const textAngle = textSeg ? Math.atan2(textSeg.b.y - textSeg.a.y, textSeg.b.x - textSeg.a.x)
                          : Math.atan2(uy, ux);
  const textGap = tune('commChangeTextGapPx') * sc;
  // "add a pointy arrow": a filled head at the circle end, aimed along the first stretch of line
  // (target <- bend1); the line starts at its base so the cap cannot blunt the point.
  let head = null;
  const headLen = Math.max(0, tune('commChangeArrowHeadLenPx')) * sc;
  if (headLen > 0) {
    const hx = tp.x - bend1.x, hy = tp.y - bend1.y, hl = Math.hypot(hx, hy);
    if (hl > headLen + 2) {
      const ax = hx / hl, ay = hy / hl, half = Math.max(1, tune('commChangeArrowHeadWidthPx')) * sc / 2;
      const base = { x: tp.x - ax * headLen, y: tp.y - ay * headLen };
      head = { tip: tp, base, l: { x: base.x - ay * half, y: base.y + ax * half }, r: { x: base.x + ay * half, y: base.y - ax * half } };
    }
  }
  return {
    target: tp, head, tail: fp, bends, bend1, bend2,
    ux, uy, nx, ny, len: pathLen, width, halo, textGap,
    textX: tx, textY: ty, textAngle, sc,
  };
}

function commCalloutRect(n) {
  const g = commCalloutGeom(n);
  if (!g) {
    const s = proj(n);
    return { x: s.x - 20, y: s.y - 20, w: 40, h: 40, lines: noteLines(n), oval: false, comm: true };
  }
  const maxTextW = Math.max(g.text.nameW, g.text.freqW);
  const textH = g.text.namePx + g.text.freqPx + g.width + g.textGap * 2;
  const pad = Math.max(g.width + g.halo * 2, 16) + 8;
  const xs = [g.tail.x, g.target.x, ...g.bends.map(p => p.x),
    g.textX - maxTextW / 2, g.textX + maxTextW / 2];
  const ys = [g.tail.y, g.target.y, ...g.bends.map(p => p.y),
    g.textY - textH / 2, g.textY + textH / 2];
  const minX = Math.min(...xs) - pad;
  const maxX = Math.max(...xs) + pad;
  const minY = Math.min(...ys) - pad;
  const maxY = Math.max(...ys) + pad;
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY, lines: g.lines, oval: false, comm: true };
}

function strokeCommCalloutShape(g, width, style, alpha) {
  octx.strokeStyle = style;
  octx.globalAlpha = alpha;
  octx.lineWidth = width;
  octx.lineCap = tune('commChangeArrowLineCap');
  octx.lineJoin = tune('commChangeArrowLineJoin');
  octx.miterLimit = tune('commChangeArrowMiterLimit');
  octx.beginPath();
  const start = g.head ? g.head.base : g.target;
  octx.moveTo(start.x, start.y);
  for (const p of g.bends) octx.lineTo(p.x, p.y);
  octx.lineTo(g.tail.x, g.tail.y);
  octx.stroke();
  if (g.head) {
    // The head: filled on the main pass; the halo and selection passes also stroke round it by
    // their extra width, so it carries the same outline as the line.
    octx.beginPath();
    octx.moveTo(g.head.tip.x, g.head.tip.y);
    octx.lineTo(g.head.l.x, g.head.l.y);
    octx.lineTo(g.head.r.x, g.head.r.y);
    octx.closePath();
    octx.fillStyle = style;
    if (width > g.width) {
      octx.lineWidth = width - g.width;
      octx.lineJoin = 'round';
      octx.stroke();
    }
    octx.fill();
  }
  octx.globalAlpha = 1;
}

function drawCommCalloutText(g) {
  const name = g.text.name ? g.text.name.toUpperCase() : '';
  const freq = g.text.freq || '';
  if (!name && !freq) return;
  octx.save();
  octx.translate(g.textX, g.textY);
  octx.rotate(g.textAngle);
  octx.textAlign = 'center';
  octx.lineJoin = 'round';
  const halo = colorWithAlpha(tune('commChangeTextHaloColor'), tune('commChangeTextHaloAlpha'));
  const textColor = tune('commChangeTextColor');
  if (name) {
    if (g.hebrew) octx.direction = 'rtl';   // the pilot's arrow: Hebrew order in any app language
    octx.font = `bold ${g.text.namePx}px sans-serif`;
    octx.textBaseline = 'bottom';
    const y = -g.width / 2 - g.textGap;
    octx.lineWidth = tune('commChangeNameHaloWidthPx') * g.sc;
    octx.strokeStyle = halo;
    octx.strokeText(name, 0, y);
    octx.fillStyle = textColor;
    octx.fillText(name, 0, y);
  }
  if (freq) {
    if (g.hebrew) octx.direction = 'ltr';
    octx.font = `bold ${g.text.freqPx}px sans-serif`;
    octx.textBaseline = 'top';
    const y = g.width / 2 + g.textGap;
    octx.lineWidth = tune('commChangeFreqHaloWidthPx') * g.sc;
    octx.strokeStyle = halo;
    octx.strokeText(freq, 0, y);
    octx.fillStyle = textColor;
    octx.fillText(freq, 0, y);
  }
  octx.restore();
}

function drawCommCallout(n, selected, arrowColor) {
  const g = commCalloutGeom(n);
  if (!g) return;
  octx.save();
  if (selected) {
    strokeCommCalloutShape(g, g.width + tune('commChangeSelectedWidthAddPx') * g.sc,
      tune('commChangeSelectedColor'), tune('commChangeSelectedAlpha'));
  }
  if (g.halo > 0) {
    const halo = colorWithAlpha(tune('commChangeArrowHaloColor'), tune('commChangeArrowHaloAlpha'));
    strokeCommCalloutShape(g, g.width + g.halo * 2, halo, 1);
  }
  strokeCommCalloutShape(g, g.width, arrowColor || tune('commChangeArrowColor'), 1);
  drawCommCalloutText(g);
  octx.restore();
}

// The way back's frequency changes. The callouts are chosen walking the route FORWARD: at a
// change point, the station flown INTO. Flying home the same point can call for another one,
// or none (LLHA -> LLIB: GILAM is Pluto East going, Haifa coming back; DESHE Rosh Pina going,
// Pluto East coming back). With the return path shown they are seeded the same way on the
// route reversed and kept as ordinary comm-change notes tagged `ret: 1` -- so the pilot drags,
// edits and deletes them exactly like the way out's. A deleted one is remembered in the same
// suppression list, prefixed RET_COMM_SUP. The way-out logic never sees them: every pass that
// seeds or prunes runs on one direction's notes at a time (seedCommChangeNotes).
const RET_COMM_SUP = '<';
function returnCommOn() {
  return typeof showReturn !== 'undefined' && !!showReturn
    && (typeof showReturnFeatureOn !== 'function' || showReturnFeatureOn());
}
// Run fn with the route reversed: the way home, as the comm-change code reads a route.
function withReturnRoute(fn) {
  const wps = state.waypoints;
  if (!Array.isArray(wps)) return fn();
  try {
    state.waypoints = wps.slice().reverse();
    return fn();
  } finally {
    state.waypoints = wps;
  }
}
// The suppression key a deleted callout leaves behind: its point, prefixed when on the way back.
function commNoteSupKey(note) {
  if (!note || !note.cc) return '';
  const key = canonicalNavWaypointName(note.cc);
  return key ? (note.ret ? RET_COMM_SUP : '') + key : '';
}
function commSupParts(v) {
  const s = String(v || '');
  const ret = s.startsWith(RET_COMM_SUP);
  return { ret, key: canonicalNavWaypointName(ret ? s.slice(RET_COMM_SUP.length) : s) };
}
window.returnCommOn = returnCommOn;
window.withReturnRoute = withReturnRoute;
window.commNoteSupKey = commNoteSupKey;
// A callout's default spot, worked out for the direction it is flown in.
function commNoteDefaultTail(note, wp) {
  return note && note.ret
    ? withReturnRoute(() => commCalloutDefaultTail(wp)) : commCalloutDefaultTail(wp);
}

function selectedCommCallout(i) {
  if (!state.selected) return false;
  if (state.selected.type === 'note' && state.selected.index === i) return true;
  return state.selected.type === 'wp' && state.selected.freqNoteIndex === i;
}

// Is something being dragged right now, and does this comm-change callout belong to it?
// The callout is an arrow from a waypoint to a label: while either end is moving it draws a
// black line sweeping across the chart, over the very ground the point is being dragged
// towards. It goes for the duration and comes back where it lands -- or does not come back,
// if the drop broke its link to the comm-change point, which is the existing rule.
function commCalloutDragging(noteIndex) {
  const note = state.notes[noteIndex];
  if (!note || !note.cc) return false;
  const active = (typeof drag !== 'undefined' && drag && drag.moved ? drag : null) ||
    (typeof touchDrag !== 'undefined' && touchDrag && touchDrag.moved ? touchDrag : null);
  if (!active) return false;
  // Dragging the callout ITSELF keeps it painted: it is the thing being aimed, and a label
  // you cannot see is a label you cannot place. Only the waypoint end hides it, because
  // there the sweeping arrow covers the ground the point is being dragged towards.
  if (active.kind === 'note') return false;
  // ...or the waypoint it points at is. Matched on the name the waypoint had when the drag
  // STARTED (drag.origName): applyNavSnap clears wp.name the moment the point leaves its
  // snap position, so by the first frame of the drag the live name is '' -- the one moment
  // this has to work is the one moment the live name cannot answer.
  if (active.kind !== 'wp') return false;
  const wp = state.waypoints[active.i];
  if (!wp) return false;
  const startName = typeof active.origName === 'string' ? active.origName : wp.name;
  const owner = typeof canonicalNavWaypointName === 'function'
    ? canonicalNavWaypointName(startName) : (startName || '');
  return (!!owner && owner === note.cc) || (isOwnCcKey(note.cc) && wp.ccId === note.cc);
}

// The underlined time beside an identification point's oval: its start x and size in the oval's
// frame, and the frame itself (centre, angle). One place, so the drawing (drawNotes) and the leg
// arrow keeping clear of it (legKiteRpPush) agree.
function reportTimeFrame(i) {
  const n = state.notes[i];
  if (!n || !n.rp) return null;
  const g = reportPointGeom(n);
  if (!g) return null;
  n.lat = g.lat; n.lng = g.lng;
  const r = noteRect(i);
  const txt = r.lines[0] || '';
  if (!txt) return null;
  const h = Math.min(tune('noteFontPx') * noteScale(n), r.h * 0.6);
  octx.save();
  octx.font = `bold ${h}px sans-serif`;
  const w = octx.measureText(txt).width;
  octx.restore();
  return { leg: g.i, cx: r.x + r.w / 2, cy: r.y + r.h / 2, ang: noteDrawAngle(n), x0: r.w / 2 + h * 0.4, w, h };
}
// "the nav arrow should be pushed to the right": a leg arrow at its default place steps further
// out from the leg (its own side) while its footprint -- the same box hitLegLabel grabs -- would
// cover the time beside an identification point's oval on that leg. Extra px to add to |perp|;
// 0 when nothing is in the way. reportTimeClearMaxPx 0 turns it off.
function legKiteRpPush(i, cx, cy, ux, uy, nx, ny) {
  const max = tune('reportTimeClearMaxPx');
  if (!(max > 0) || !Array.isArray(state.notes)) return 0;
  const sc = (typeof kiteDrawScale === 'function') ? kiteDrawScale() : legZoomScale();
  const m = tune('hitLegLabelMinPx') / 2;
  const halfL = (tune('legKiteCellWidthPx') * 2 + tune('legKiteTriangleLenPx')) * sc / 2 + m;
  const halfW = tune('legKiteHeightPx') * sc / 2 + m;
  const pts = [];
  for (let k = 0; k < state.notes.length; k++) {
    const n = state.notes[k];
    if (!n || !n.rp || n.rp.leg !== i) continue;
    if (typeof routeNoteDirVisible === 'function' && !routeNoteDirVisible(n)) continue;
    const f = reportTimeFrame(k);
    if (!f) continue;
    const c = Math.cos(f.ang), s = Math.sin(f.ang);
    for (const lx of [f.x0, f.x0 + f.w / 2, f.x0 + f.w]) {
      for (const ly of [-f.h / 2, 0, f.h / 2]) pts.push([f.cx + lx * c - ly * s, f.cy + lx * s + ly * c]);
    }
  }
  if (!pts.length) return 0;
  const covers = (d) => pts.some(([px, py]) => {
    const rx = px - (cx + nx * d), ry = py - (cy + ny * d);
    return Math.abs(rx * ux + ry * uy) <= halfL && Math.abs(rx * nx + ry * ny) <= halfW;
  });
  const step = Math.max(1, tune('reportTimeClearStepPx'));
  for (let d = 0; d <= max; d += step) if (!covers(d)) return d;
  return 0;
}
window.legKiteRpPush = legKiteRpPush;

function drawNotes() {
  for (let i = 0; i < state.notes.length; i++) {
    const n = state.notes[i];
    if (typeof routeNoteDirVisible === 'function' && !routeNoteDirVisible(n)) continue;
    if (n && n.cc && (!showCommChange || !layerShownAtZoom('commChangeMinZoom'))) continue;
    if (n && n.shape === 'line') continue;
    if (n && n.rp) {
      // Keep the anchored oval on its leg: recompute lat/lng from the anchor
      // every frame (the leg may have moved). Skip if the leg is gone.
      const g = reportPointGeom(n);
      if (!g) continue;
      n.lat = g.lat; n.lng = g.lng;
    }
    const r = noteRect(i);
    const selected = selectionVisible() && (n && n.cc
      ? selectedCommCallout(i)
      : state.selected &&
        state.selected.type === 'note' &&
        state.selected.index === i);
    // A black-and-white print draws every note white, whatever colour it was given on screen.
    // An identification point takes the Display menu's colour (rpNoteFillColor), not its own.
    const color = n.rp
      ? (tune('rpNoteFillColor') || NOTE_DEFAULT_COLOR)
      : ((NavAid.printOverride ? null : n.color) || tune('noteDefaultFillColor') || NOTE_DEFAULT_COLOR);
    if (n.fa) {
      if (n.fs) ensureFreqArrowCatalog();
      drawCommCallout(n, selected);
      continue;
    }
    if (n.cc) {
      if (!commCalloutDragging(i)) drawCommCallout(n, selected, n.ret ? tune('commChangeReturnArrowColor') : undefined);
      continue;
    }
    // Notes share the leg arrows' opacity; an identification point has its own (rpNoteAlpha).
    // A note's own opacity (its inspector) if it has one; else the Leg arrow opacity. An
    // identification point takes the Display menu's. A black-and-white print fills solid.
    const ownAlpha = !n.rp && Number.isFinite(n.alpha) && !NavAid.printOverride ? n.alpha : null;
    octx.fillStyle = tintFill(color, ownAlpha != null ? ownAlpha : tune(n.rp ? 'rpNoteAlpha' : 'kiteNoteAlpha'));
    // The note's frame can be switched off in its inspector. Off means off, selected too: the
    // note stays selected while its panel is open, so a selection outline hid the change until
    // the panel closed (asked: "frame checkbox has no affect until inspector is closed").
    const framed = !n.noFrame;
    octx.lineWidth = (selected ? tune('noteSelectedStrokeWidthPx') : tune('noteStrokeWidthPx')) * (n.rp ? rpLineWidth : 1);
    octx.strokeStyle = selected ? tune('selectedColor') : tune('inkColor');

    let lineH = tune('noteLineHeightPx') * noteScale(n);
    let fontPx = tune('noteFontPx') * noteScale(n);
    // Identification point (CAAI drawing): the underlined planned time sits BESIDE the oval, on
    // its right -- not inside it ("time of leg indicator should be to the right of the ellipse").
    // Only the pilot's own label, if any, is written in the oval.
    const rpTime = n.rp ? (r.lines[0] || '') : '';
    const rpTimePx = n.rp ? Math.min(fontPx, r.h * 0.6) : 0;
    if (n.rp) r.lines = r.lines.slice(1);
    // Fixed-size ovals (identification points): shrink the text to fit the box
    // instead of growing the box. Fit the widest line into the ellipse's usable
    // width and all lines into its usable height.
    if (r.fixed) {
      octx.font = `bold ${fontPx}px sans-serif`;
      let widest = 1;
      for (const l of r.lines) widest = Math.max(widest, octx.measureText(l || ' ').width);
      const fitW = (r.w * 0.72) / widest;                       // ellipse narrows → 0.72
      const fitH = (r.h * 0.78) / (Math.max(1, r.lines.length) * lineH);
      const k = Math.min(1, fitW, fitH);
      fontPx *= k; lineH *= k;
    }

    // Identification-point ovals align ACROSS the track; see noteDrawAngle, which
    // hitNote shares so the clickable region matches what is painted.
    const ang = noteDrawAngle(n);
    const cx0 = r.x + r.w / 2, cy0 = r.y + r.h / 2;
    octx.save();
    octx.translate(cx0, cy0);
    if (ang) octx.rotate(ang);
    if (r.arrowHead) {
      traceArrowBox(octx, r.w, r.h, r.arrowHead);
      octx.fill();
      if (framed) octx.stroke();
    } else if (r.oval) {
      octx.beginPath();
      octx.ellipse(0, 0, r.w / 2, r.h / 2, 0, 0, Math.PI * 2);
      octx.fill();
      if (framed) octx.stroke();
    } else {
      octx.fillRect(-r.w / 2, -r.h / 2, r.w, r.h);
      if (framed) octx.strokeRect(-r.w / 2, -r.h / 2, r.w, r.h);
    }
    // Frame off and selected: a dashed ring in the selection colour, a gap outside the note's
    // edge, marks which note is picked -- two notes with the same text stay distinguishable
    // (asked: "can i still distinguish between two notes with the same text?").
    if (!framed && selected) {
      const g = tune('noteSelectionGapPx');
      const dash = tune('noteSelectionDashPx');
      octx.save();
      octx.setLineDash([dash, dash]);
      if (r.arrowHead) {
        octx.scale((r.w + 2 * g) / r.w, (r.h + 2 * g) / r.h);
        traceArrowBox(octx, r.w, r.h, r.arrowHead);
        octx.restore(); octx.save(); octx.setLineDash([dash, dash]);
        octx.stroke();
      } else if (r.oval) {
        octx.beginPath();
        octx.ellipse(0, 0, r.w / 2 + g, r.h / 2 + g, 0, 0, Math.PI * 2);
        octx.stroke();
      } else {
        octx.strokeRect(-r.w / 2 - g, -r.h / 2 - g, r.w + 2 * g, r.h + 2 * g);
      }
      octx.restore();
    }

    octx.font = `bold ${fontPx}px sans-serif`;
    octx.fillStyle = tune('inkColor');
    octx.textAlign = 'center';
    octx.textBaseline = 'middle';
    const y0 = -(r.lines.length * lineH) / 2;
    for (let j = 0; j < r.lines.length; j++) {
      const ly = y0 + lineH / 2 + j * lineH;
      octx.fillText(r.lines[j], -(r.arrowHead || 0) / 2, ly);
    }
    // CAAI: the planned time on an identification point is underlined, to the right of the oval.
    if (rpTime) {
      octx.font = `bold ${rpTimePx}px sans-serif`;
      octx.textAlign = 'left';
      const tx = r.w / 2 + rpTimePx * 0.4 + Math.max(0, reportStrokePx() - tune('noteStrokeWidthPx')) / 2;
      octx.fillText(rpTime, tx, 0);
      const tw = octx.measureText(rpTime).width;
      const uy = rpTimePx * 0.6;
      octx.strokeStyle = tune('inkColor');
      octx.lineWidth = Math.max(1, tune('noteStrokeWidthPx'));
      octx.beginPath();
      octx.moveTo(tx, uy);
      octx.lineTo(tx + tw, uy);
      octx.stroke();
    }
    octx.restore();
    octx.textAlign = 'left';
  }
}

function drawConnectorLines() {
  for (let i = 0; i < state.notes.length; i++) {
    const n = state.notes[i];
    if (!n || n.shape !== 'line' ||
        (typeof routeNoteDirVisible === 'function' && !routeNoteDirVisible(n)) ||
        !Number.isFinite(n.endLat) || !Number.isFinite(n.endLng)) continue;
    const a = proj(n), b = proj({ lat: n.endLat, lng: n.endLng });
    const selected = selectionVisible() && state.selected &&
      state.selected.type === 'note' && state.selected.index === i;
    octx.save();
    octx.beginPath();
    octx.moveTo(a.x, a.y);
    octx.lineTo(b.x, b.y);
    // Its own gist width, scaled by the pilot's leg-width slider like the legs (drawLegs).
    const lw = (typeof legLineWidth === 'number' && legLineWidth > 0) ? legLineWidth : 1;
    const width = tune('connectorLineWidthPx') * lw;
    octx.lineCap = 'round';
    if (selected) {
      // Selected as a frequency-change callout is: a glow under the line, which keeps its own
      // colour -- painted over, the colour being picked in the inspector was not on the chart.
      octx.globalAlpha = tune('commChangeSelectedAlpha');
      octx.strokeStyle = tune('commChangeSelectedColor');
      octx.lineWidth = width + tune('commChangeSelectedWidthAddPx');
      octx.stroke();
      octx.globalAlpha = 1;
    }
    octx.strokeStyle = n.color || tune('connectorColor');
    octx.lineWidth = width;
    octx.stroke();
    octx.restore();
  }
}

// The selected connector's end handles: drag one to turn the line or change its length.
function drawConnectorHandles() {
  const n = selectionVisible() ? editableConnector() : null;
  const arrow = !n && selectionVisible() ? editableFreqArrow() : null;
  if (!n && !arrow) return;
  octx.save();
  octx.fillStyle = tune('overlayLabelHaloColor');
  octx.strokeStyle = tune('selectedColor');
  octx.lineWidth = tune('noteSelectedStrokeWidthPx');
  const ends = arrow ? [freqArrowGeom(arrow).tail]
    : [proj(n), proj({ lat: n.endLat, lng: n.endLng })];
  for (const s of ends) {
    octx.beginPath();
    octx.arc(s.x, s.y, tune('connectorHandleRadiusPx'), 0, Math.PI * 2);
    octx.fill();
    octx.stroke();
  }
  octx.restore();
}

function drawConnectorDraft() {
  if (!connectorDraft || !connectorDraft.start || !connectorDraft.end) return;
  const a = proj(connectorDraft.start);
  const b = proj(connectorDraft.end);
  octx.save();
  octx.beginPath();
  octx.moveTo(a.x, a.y);
  octx.lineTo(b.x, b.y);
  octx.strokeStyle = tune('selectedColor');
  octx.lineWidth = tune('noteSelectedStrokeWidthPx');
  octx.lineCap = 'round';
  octx.setLineDash([tune('noteStrokeWidthPx') * 2, tune('noteStrokeWidthPx') * 2]);
  octx.stroke();
  octx.restore();
}

function drawInfo() {
  // Totals come from routeProfile() -- the same model the flight plan's summary and
  // table use -- so the stats panel, the summary pill and the plan cannot print three
  // different ETEs for one route. (Per-leg kite times stay still-air/TAS on purpose:
  // they have to agree with the minute ticks they sit on.)
  const prof = (typeof routeProfile === 'function') ? routeProfile() : null;
  const legIndexes = typeof legDirVisibleIndexes === 'function'
    ? legDirVisibleIndexes() : state.legs.map((_, i) => i);
  let totalDist = 0, totalH = 0, totalFuel = 0;
  if (prof) {
    for (const i of legIndexes) {
      const p = prof.legs && prof.legs[i];
      if (!p) continue;
      if (Number.isFinite(p.dist)) totalDist += p.dist;
      if (!(typeof legInsideCtr === 'function' && legInsideCtr(i)) && Number.isFinite(p.timeH)) {
        totalH += p.timeH;
      }
      if (Number.isFinite(p.fuel)) totalFuel += p.fuel;
    }
  } else {
    for (const i of legIndexes) {
      const A = state.waypoints[i], B = state.waypoints[i + 1];
      if (!A || !B) continue;   // legs can transiently outnumber waypoints-1 mid-edit; guard like the sibling loops
      if (typeof legInsideCtr === 'function' && legInsideCtr(i)) { totalDist += geo(A, B).dist; continue; }
      const g = geo(A, B);
      totalDist += g.dist;
      if (state.legs[i].flightSpeed > 0) totalH += g.dist / state.legs[i].flightSpeed;
    }
  }
  // The VOR legend row only makes sense while the stations are on the map.
  const vorRow = document.getElementById('legend-row-vor');
  if (vorRow) vorRow.style.display = (typeof showVorStations !== 'undefined' && showVorStations) ? '' : 'none';
  // The LSA chart's own legend rows -- frequency change, the two bubble classes, the activity
  // sites -- show while that set is active, so the card keeps its size on the other charts.
  const lsaSet = typeof layerDataPrefix === 'function' && layerDataPrefix() === 'lsa';
  const commRow = document.getElementById('legend-row-comm');
  const commOn = lsaSet && commChangeDotsOn() && Object.keys(commChangeMap).length > 0;
  const lsaOn = lsaSet && typeof showLsaBubbles !== 'undefined' && showLsaBubbles;

  let legendRowsChanged = false;
  const showRow = (row, on) => {
    const v = on ? '' : 'none';
    if (row.style.display !== v) { row.style.display = v; legendRowsChanged = true; }
  };
  if (commRow) showRow(commRow, commOn);
  for (const row of document.querySelectorAll('.legend-row-lsa')) showRow(row, lsaOn);
  for (const row of document.querySelectorAll('.legend-row-activity')) {
    showRow(row, lsaOn && activitySites.some(x => x.kind === row.dataset.kind));
  }
  // The card changed height (a chart with more legend rows): keep it on screen.
  if (legendRowsChanged && typeof window.reconcileLegendPosition === 'function') window.reconcileLegendPosition();
  // The stats block that used to live at the bottom of the mobile menu is gone: the
  // legend card now carries the same totals at every width, and on a phone the two
  // were on screen together saying the same thing twice.
  drawSummaryPill(prof, totalDist, totalH, totalFuel, legIndexes);
  // Panning, zooming, editing the route or dragging the frame can all push the route
  // off the page — re-check here so the warning tracks whatever the map is showing.
  if (typeof refreshPrintFit === 'function') refreshPrintFit();
}

// Route totals, always on screen while a route exists. They lived only inside the
// mobile hamburger (and nowhere at all on desktop), so the headline numbers a pilot
// checks constantly -- distance, ETE, fuel -- meant opening a menu or the whole plan.
// The pill is as wide as its text. It used to keep the widest it had ever been (saved in
// navaid.legendPillW) so the old draggable legend card would not resize under the cursor;
// the card became the legend dock, and on desktop one oversized measurement then stretched
// the pill into a band across the map for good (reported 2026-12-22). The saved width is
// cleared so it cannot come back.
try { localStorage.removeItem('navaid.legendPillW'); } catch (e) { /* storage */ }

// The same text written again is still a DOM change, and a style recalculation, on every frame.
function setPillText(pill, t) { if (pill.textContent !== t) pill.textContent = t; }

function drawSummaryPill(prof, totalDist, totalH, totalFuel, legIndexes) {
  const pill = document.getElementById('route-summary');
  if (!pill) return;
  // No route: keep the row's BOX but hide its ink, the shape of a real summary, so the map
  // clock beside the dock does not jump when a route appears or is cleared.
  if (!state.legs.length || totalDist <= 0) {
    pill.style.display = '';
    pill.style.visibility = 'hidden';
    setPillText(pill, (typeof S.fpMobileSummary === 'function')
      ? S.fpMobileSummary(0, '0.0', '0:00', '0.0') : '0 NM');
    return;
  }
  pill.style.visibility = '';
  // Trip fuel includes the taxi/takeoff allowance when departing an airfield —
  // exactly the plan's rule (io.js taxiFuel), or the pill would read 1.1 gal light.
  // A fresh browser has no persisted aircraft object until the plan is opened,
  // but the plan already uses the tuning defaults in that state. Use the same
  // effective profile here so merely opening the plan cannot change this total.
  const summaryAircraft = (aircraft && typeof aircraft === 'object')
    ? aircraft : { gph: tune('defaultGph'), taxiGal: tune('defaultTaxiGal') };
  const firstLeg = legIndexes && legIndexes.length ? legIndexes[0] : 0;
  const taxi = (summaryAircraft.taxiGal > 0 && typeof isAirport === 'function' &&
    state.waypoints[firstLeg] && isAirport(state.waypoints[firstLeg])) ? summaryAircraft.taxiGal : 0;
  const gal = prof && totalFuel > 0 ? totalFuel + taxi : 0;
  const legCount = legIndexes ? legIndexes.length : state.legs.length;
  pill.style.display = '';
  setPillText(pill, (typeof S.fpMobileSummary === 'function')
    ? S.fpMobileSummary(legCount, totalDist.toFixed(1),
      totalH > 0 ? toHMS(totalH) : '--', gal.toFixed(1))
    : `${totalDist.toFixed(1)} NM`);
}

// --- print page frame -----------------------------------------------
// Landscape page coverage in nautical miles at 1:250,000.
const PAGE_NM = { A4: { w: 40.09, h: 28.35 }, A3: { w: 56.70, h: 40.09 },
                  // A4x2 = the A3 frame, exported as two A4 tiles.
                  A4x2: { w: 56.70, h: 40.09 } };

function metresPerPixel() {
  const y = vh() / 2;
  const a = map.containerPointToLatLng([0, y]);
  const b = map.containerPointToLatLng([200, y]);
  return map.distance(a, b) / 200;
}

// Screen pixels per paper-millimetre at the chart's 1:250,000 print scale
// (1 mm on paper = 250 m on the ground). Sizing a marker by this makes it a
// fixed GROUND size — it scales with the map exactly like its lat/lng position,
// so the arrangement you make on screen prints WYSIWYG, AND it comes out at the
// intended physical mm on a 1:250k A4/A3 export. Returns 0 before the map is
// ready so callers can fall back to a plain px size.
function printPxPerMm() {
  if (typeof map === 'undefined' || !map.getZoom) return 0;
  const mpp = metresPerPixel();
  return mpp > 0 ? 250 / mpp : 0;
}

function pageDims() {                   // page coverage (NM), oriented
  const p = PAGE_NM[pageSize];
  return pageOrient === 'portrait' ? { w: p.h, h: p.w } : { w: p.w, h: p.h };
}

function pageFrameRect() {
  if (!pageSize) return null;
  const mpp = metresPerPixel();
  const d = pageDims();
  const w = d.w * 1852 / mpp;
  const h = d.h * 1852 / mpp;
  const locked = tune('pageFrameLocked');
  return { x: (vw() - w) / 2 + (locked ? 0 : pageOffset.x),
           y: (vh() - h) / 2 + (locked ? 0 : pageOffset.y), w, h };
}

// With a page on, a zoom is about the page's centre, not the cursor or the fingers: the page is
// held on screen, so zooming anywhere else slid the chart under it and it framed other ground.
// Every zoom at a point goes through setZoomAround (wheel, double tap, trackpad) except the pinch,
// which reads its own option when it starts.
(function zoomAboutThePage() {
  const zoomAround = map.setZoomAround;
  map.setZoomAround = function (at, zoom, options) {
    const r = pageFrameRect();
    return zoomAround.call(this, r ? L.point(r.x + r.w / 2, r.y + r.h / 2) : at, zoom, options);
  };
  map.getContainer().addEventListener('touchstart', () => {
    map.options.touchZoom = pageSize ? 'center' : true;
  }, { capture: true, passive: true });
})();

// Every piece of INK the export will draw, as screen-space rectangles: waypoint discs,
// leg kites, cumulative kites (both directions), notes, comm callouts, report points
// and the flight-plan card. Testing waypoint coordinates alone was not enough -- a
// kite is ~18.5 x 33 mm of ink hanging off its leg, so a route whose waypoints all sit
// inside the frame can still print with its labels sliced off the edge.
function routeInkRects() {
  const rects = [];
  const wps = state.waypoints || [];
  const push = (x, y, w, h) => { if (Number.isFinite(x) && Number.isFinite(y)) rects.push({ x, y, w, h }); };
  // A rotated box (kite): take the axis-aligned bounds of its four corners.
  const pushRotated = (c, ax, ay, halfL, halfW) => {
    if (!c || !Number.isFinite(ax)) return;
    let dx = ax - c.x, dy = ay - c.y;
    const len = Math.hypot(dx, dy) || 1;
    dx /= len; dy /= len;
    const nx = -dy, ny = dx;
    const xs = [], ys = [];
    for (const sl of [-1, 1]) for (const sw of [-1, 1]) {
      xs.push(c.x + dx * halfL * sl + nx * halfW * sw);
      ys.push(c.y + dy * halfL * sl + ny * halfW * sw);
    }
    push(Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  };

  for (let i = 0; i < wps.length; i++) {
    if (typeof legDirWaypointVisible === 'function' && !legDirWaypointVisible(i)) continue;
    const p = proj(wps[i]);
    const g = (typeof waypointGeom === 'function') ? waypointGeom(i) : null;
    const r = g && Number.isFinite(g.r) ? g.r : 6;
    push(p.x - r, p.y - r, r * 2, r * 2);
  }
  // Size the leg kite at the scale drawLegArrow PAINTS it (kiteDrawScale, a fixed ground
  // size), not the zoom scale used for its offsets: the two differ ~3x at z11-12, so the
  // box was a third of the real kite and a kite hanging off the page went unreported.
  const sc = (typeof kiteDrawScale === 'function') ? kiteDrawScale()
    : ((typeof legZoomScale === 'function') ? legZoomScale() : 1);
  const halfL = (tune('legKiteCellWidthPx') * 2 + tune('legKiteTriangleLenPx')) * sc / 2;
  const halfW = tune('legKiteHeightPx') * sc / 2;
  const cum = (typeof _cumKiteHalfDims === 'function') ? _cumKiteHalfDims() : null;
  for (let i = 0; i < (state.legs || []).length; i++) {
    if (typeof legDirVisible === 'function' && !legDirVisible(i)) continue;
    const A = wps[i] && proj(wps[i]), B = wps[i + 1] && proj(wps[i + 1]);
    if (!A || !B) continue;
    // Only ink that is actually DRAWN may drive the clipping warning and "Fit page to
    // route" -- otherwise an invisible kite can claim the route hangs off the page, or
    // push the fit onto a larger sheet than the export needs. Mirror drawLegs()'s gates:
    // a hidden kite, a blocked one-way inbound, and the return direction.
    const legI = (state.legs || [])[i];
    // The EFFECTIVE gates, same as drawLegs: legKiteVisible covers both the explicit
    // hide/show flags and the CTR default, and a CTR leg draws no cum kite -- ink that is
    // never painted must not grow the fitted page or fire the clipping warning.
    const kiteOff = typeof legKiteVisible === 'function'
      ? !legKiteVisible(i, legI)
      : (typeof legKiteHidden === 'function' && legKiteHidden(legI));
    const preClock = typeof legInsideCtr === 'function' && legInsideCtr(i);
    const inBlocked = typeof legAltitudeIsBlocked === 'function' &&
      legAltitudeIsBlocked(legI, 'inboundAltitude');
    // The same endpoints drawLegs draws from and the hit tests measure from. An out-and-back
    // steps each direction to its own side (legScreenEnds), so a box oriented about the
    // unshifted waypoint is rotated about the wrong point -- and these kites are elongated, so
    // that is the wrong SHAPE of box, not merely one a few pixels out.
    const inkEnds = (typeof legScreenEnds === 'function') ? legScreenEnds(i) : null;
    const kA = inkEnds ? inkEnds.a : A, kB = inkEnds ? inkEnds.b : B;
    // ...and the same gate: the feature flag as well as the toggle, exactly as drawLegs reads
    // it. A gist can switch the return path off while a stored or synced `showReturn = true`
    // is still in effect, and the draw site defends against precisely that -- so ink counted
    // without the flag is ink for kites nobody paints, which is what this whole function
    // exists to avoid.
    const inkReturnOn = typeof showReturn !== 'undefined' && showReturn
      && (typeof showReturnFeatureOn !== 'function' || showReturnFeatureOn())
      && (typeof legAllowsReturn !== 'function' || legAllowsReturn(i));
    // The leg kite is drawn ALONG the leg (drawLegs rotates it to the leg's angle), so its
    // box must be oriented along the leg too. Aiming it from the kite at the waypoint tilted
    // it by the kite's perpendicular offset (~26 deg), so the box missed the kite's real
    // corners and a kite crossing the page edge could still count as inside.
    const legKiteBox = c => {
      if (!c) return;
      const ldx = kB.x - kA.x, ldy = kB.y - kA.y;
      // A zero-length leg is drawn at angle 0 (screen-aligned): orient the box the same way.
      if (Math.hypot(ldx, ldy)) pushRotated(c, c.x + ldx, c.y + ldy, halfL, halfW);
      else pushRotated(c, c.x + 1, c.y, halfL, halfW);
    };
    if (typeof legLabelCenter === 'function' && !kiteOff) {
      if (!inBlocked) legKiteBox(legLabelCenter(i, 'in'));
      if (inkReturnOn) legKiteBox(legLabelCenter(i, 'out'));
    }
    // Two kites, two gates -- they were under one, which was the inbound kite's. The return
    // kite is drawn whenever the return path is (draw.js nests it in showCumTime alone, and
    // hitCumLabelRet matches that), so counting it only when the INBOUND clock is running left
    // return kites painted outside the fitted page: not grown for, and no clipping warning.
    if (cum && typeof showCumTime !== 'undefined' && showCumTime) {
      const offClockHere = typeof legOffCumClock === 'function' ? legOffCumClock(i) : preClock;
      if (!offClockHere && !isBend(state.waypoints[i + 1]) && typeof cumLabelCenter === 'function') {
        pushRotated(cumLabelCenter(i), kB.x, kB.y, cum.halfL, cum.halfW);
      }
      if (inkReturnOn && !isBend(state.waypoints[i]) && !(typeof legInsideCtr === 'function' && legInsideCtr(i)) && typeof cumLabelRetCenter === 'function') {
        pushRotated(cumLabelRetCenter(i), kA.x, kA.y, cum.halfL, cum.halfW);
      }
    }
  }
  for (let i = 0; i < (state.notes || []).length; i++) {
    const n = state.notes[i];
    if (typeof routeNoteDirVisible === 'function' && !routeNoteDirVisible(n)) continue;
    const box = (n && n.cc && typeof commCalloutRect === 'function') ? commCalloutRect(n)
      : (typeof noteRect === 'function' ? noteRect(i) : null);
    if (box) push(box.x, box.y, box.w, box.h);
    // A comm callout also draws a leader to its anchor point.
    if (n && n.cc && typeof commCalloutGeom === 'function') {
      const g = commCalloutGeom(n);
      if (g && g.tail) push(g.tail.x - 2, g.tail.y - 2, 4, 4);
    }
    if (n && n.rp && typeof reportPointGeom === 'function') {
      const g = reportPointGeom(n);
      if (g) { const p = proj({ lat: g.lat, lng: g.lng }); push(p.x - 12, p.y - 12, 24, 24); }
    }
  }
  if (typeof planCardRect !== 'undefined' && planCardRect) {
    push(planCardRect.x, planCardRect.y, planCardRect.w, planCardRect.h);
  }
  return rects;
}

// Does everything the export draws sit inside the page frame? The frame is a fixed
// REAL-WORLD size (A4 is ~40x28 NM at 1:250,000), so a long route cannot fit however
// far you zoom -- and nothing said so: Print happily produced a page with two thirds
// of the route outside it. Reports what is inside so the UI can warn.
function routePageFit() {
  const r = pageFrameRect();
  const items = routeInkRects();
  if (!r || !items.length) return { fits: true, inside: items.length, total: items.length };
  let inside = 0;
  for (const it of items) {
    if (it.x >= r.x && it.x + it.w <= r.x + r.w &&
        it.y >= r.y && it.y + it.h <= r.y + r.h) inside++;
  }
  return { fits: inside === items.length, inside, total: items.length };
}

// Smallest page that holds the route, centred on it. Tries every size/orientation in
// increasing paper area and centres the map (locked frame) or paper (legacy unlocked
// frame) on the route midpoint. Pass false for a side-effect-free availability probe.
// Returns false when even the largest cannot hold it.
function fitPageToRoute(apply) {
  const wps = (state.waypoints || []);
  if (!wps.length) return false;
  // Fit the INK, not the waypoints: fitting to bare coordinates chose a page that
  // satisfied the old check while kites and notes still hung off the edge -- the
  // button would clear its own warning and still print a clipped sheet.
  const items = routeInkRects();
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const it of items) {
    minX = Math.min(minX, it.x); maxX = Math.max(maxX, it.x + it.w);
    minY = Math.min(minY, it.y); maxY = Math.max(maxY, it.y + it.h);
  }
  if (!Number.isFinite(minX)) return false;
  const need = { w: maxX - minX, h: maxY - minY };
  const mid = { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
  const mpp = metresPerPixel();
  const candidates = [];
  for (const size of ['A4', 'A4x2', 'A3']) {
    for (const orient of ['landscape', 'portrait']) {
      const p = PAGE_NM[size];
      const d = orient === 'portrait' ? { w: p.h, h: p.w } : { w: p.w, h: p.h };
      candidates.push({ size, orient, w: d.w * 1852 / mpp, h: d.h * 1852 / mpp });
    }
  }
  const pick = candidates.find(c => c.w >= need.w && c.h >= need.h);
  if (!pick) return false;
  if (apply === false) return { size: pick.size, orient: pick.orient };
  pageSize = pick.size;
  pageOrient = pick.orient;
  if (tune('pageFrameLocked')) {
    // The paper stays centred on screen. Put its content under it by moving the
    // Leaflet view to the route-ink midpoint instead of dragging the paper.
    pageOffset = { x: 0, y: 0 };
    const centre = map.containerPointToLatLng([mid.x, mid.y]);
    map.setView(centre, map.getZoom(), { animate: false });
  } else {
    // Legacy gist-tunable behaviour: centre the movable paper on the route.
    pageOffset = { x: mid.x - vw() / 2, y: mid.y - vh() / 2 };
  }
  return { size: pick.size, orient: pick.orient };
}

// True if (px,py) is on the page-frame border band — the drag grip.
function hitPageFrameEdge(px, py) {
  if (tune('pageFrameLocked')) return false;
  const r = pageFrameRect();
  if (!r) return false;
  const t = tune('pageFrameHitPx');
  const inOuter = px >= r.x - t && px <= r.x + r.w + t &&
                  py >= r.y - t && py <= r.y + r.h + t;
  const inInner = px >= r.x + t && px <= r.x + r.w - t &&
                  py >= r.y + t && py <= r.y + r.h - t;
  return inOuter && !inInner;
}

// Keep the frame centre on screen so it can always be grabbed back.
function clampPageOffset() {
  pageOffset.x = Math.max(-vw() / 2, Math.min(vw() / 2, pageOffset.x));
  pageOffset.y = Math.max(-vh() / 2, Math.min(vh() / 2, pageOffset.y));
}

// Render the flight-plan table onto a canvas at (x,y), auto-sizing columns to
// content. `w`/`h` are the available box; the table is anchored within it per
// `align` ('tl'|'tr'|'bl'|'br'|'center'). Returns the rendered { x, y, w, h }
// (or null when there's no route). Paper-print look — white bg, black text.
// Shared by the live export preview and the PNG render so they match exactly.
function flightPlanCardLegIndexes() {
  return typeof legDirVisibleIndexes === 'function'
    ? legDirVisibleIndexes() : (state.legs || []).map((_, i) => i);
}

function flightPlanCardHasVorInfo() {
  const legs = state.legs || [];
  const refVor = typeof activeVor === 'function' ? activeVor() : null;
  return !!refVor || flightPlanCardLegIndexes().some(i => legs[i] && legs[i].vorRef);
}

function drawFlightPlanTable(ctx, x, y, w, h, align) {
  const legs = state.legs || [];
  const wpts = state.waypoints || [];
  const legIndexes = flightPlanCardLegIndexes();
  if (!legIndexes.length || wpts.length < 2) return null;
  // Default to 8 gph when no aircraft is configured (matches the printed
  // flight plan) so the Fuel / Cum. fuel columns aren't just '--'.
  const ac = (typeof aircraft === 'object' && aircraft) ? aircraft : { gph: tune('defaultGph'), taxiGal: tune('defaultTaxiGal') };
  const firstLegIndex = legIndexes[0];
  const taxiFuel = ac && ac.taxiGal && typeof isAirport === 'function' &&
    isAirport(wpts[firstLegIndex]) ? ac.taxiGal : 0;
  const empty = S.fpVorRadialEmpty || '—';
  // Radial / DME of a waypoint from the leg's reference VOR (per-leg override,
  // else the global reference). Blank when no VOR is selected.
  const vorCells = (wp, lg) => {
    const v = (lg && lg.vorRef && typeof vorByIdent === 'function' ? vorByIdent(lg.vorRef) : null) ||
              (typeof activeVor === 'function' ? activeVor() : null);
    if (!v || !wp || typeof vorRadialDme !== 'function') return [empty, empty, null];
    const rd = vorRadialDme(v, wp.lat, wp.lng);
    return rd ? ['R-' + rd.radial, String(rd.dme), v] : [empty, empty, null];
  };
  // The station a pilot tunes to fly the radial: its ident and its (override-aware)
  // frequency, the same pair the chart prints beside the VOR.
  const vorTune = v => {
    const f = typeof vorEffectiveFreq === 'function' ? vorEffectiveFreq(v) : (v.freq || '');
    return v.ident + (f ? ' ' + f + ' MHz' : '');
  };
  const rows = [];
  let totTime = 0, totFuel = 0;
  for (let seq = 0; seq < legIndexes.length; seq++) {
    const i = legIndexes[seq];
    const A = wpts[i], B = wpts[i + 1];
    if (!A || !B) continue;
    const { dist, brg } = geo(A, B);
    const hdg = toMagnetic(brg);
    const dur = legs[i].flightSpeed > 0 ? dist / legs[i].flightSpeed : 0;
    let fuel = ac ? dur * ac.gph : 0;
    if (seq === 0 && taxiFuel) fuel += taxiFuel;
    // The printed kneeboard must say what the on-screen plan says: CTR legs read --- and
    // stay out of the running clock. Fuel is real either way.
    const cardPre = typeof legInsideCtr === 'function' && legInsideCtr(i);
    if (!cardPre) totTime += dur;
    totFuel += fuel;
    const fLabel = ac ? fuel.toFixed(1) + (seq === 0 && taxiFuel ? ' *' : '') : '--';
    const rd = vorCells(B, legs[i]);
    rows.push({ num: seq + 1, legIndex: i, from: waypointDisplayLabel(A, i),
      to: waypointDisplayLabel(B, i + 1),
      // Procedure legs at either end of the route have no timed/navigation leg
      // in the printed kneeboard. Keep Direction consistent with Time: the
      // airfield-to-first-point and last-point-to-airfield rows show neither.
      hdg: cardPre ? '---' : pad3(hdg) + '°M', dist: dist.toFixed(1),
      speed: String(legs[i].flightSpeed),
      // Guard non-finite (unknown) altitude like the kite + flight-plan modal do,
      // so the PNG plan card shows the unknown-label instead of the literal "NaN".
      alt: formatAltitudeValue(legs[i].inboundAltitude, legs[i], 'inboundAltitude'),
      time: cardPre ? '---' : (dur > 0 ? toHMS(dur) : '--'), fuel: fLabel,
      cumTime: cardPre ? '---' : (totTime > 0 ? toHMS(totTime) : '--'),
      cumFuel: ac ? totFuel.toFixed(1) : '--',
      radial: rd[0], dme: rd[1], vor: rd[2] });
  }
  if (!rows.length) return null;
  // Active comm frequency per leg — departure/arrival airfield freqs +
  // comm-change notes, carried forward (shared core logic, matches the
  // flight-plan modal so the printed table aligns with it).
  const freqSources = typeof routeFreqSources === 'function' ? routeFreqSources() : [];
  for (let r = 0; r < rows.length; r++) {
    rows[r].freq = typeof legActiveFreq === 'function' ? legActiveFreq(rows[r].legIndex, freqSources) : '';
  }
  const freqActive = rows.some(r => r.freq);
  // Fixed kneeboard column set: Destination, Direction, Altitude, Speed,
  // Time of leg, Fuel of leg, [Comm freq]. (Was #,From,To,Hdg,Dist,Spd,Alt,
  // Time,Fuel,CumTime,CumFuel,Radial,DME — trimmed to what a pilot reads.)
  // Radial / DME columns appear only when a reference VOR is selected (global
  // or any per-leg). A caption line above the table names the station a pilot tunes: its
  // ident and frequency ("VOR BGN 113.50 MHz"), outside the table so the Radial column stays as
  // narrow as its values. Legs on different stations (the flight plan's per-leg picker) list
  // each station there, and each radial cell names the station it is from.
  const vorActive = flightPlanCardHasVorInfo();
  const usedVors = [];
  for (const r of rows) if (r.vor && !usedVors.includes(r.vor)) usedVors.push(r.vor);
  const mixedVors = usedVors.length > 1;
  // Beyond the station's published coverage (AIP ENR 4.1, the ring the map draws): the radial and
  // DME printed for that point may not be receivable there. The DME cell is marked "!" and the
  // VOR line says all or some waypoints are beyond it, so the paper warns as the map's ring does. A station that publishes
  // no coverage is not judged.
  for (const r of rows) {
    const cov = r.vor && Number(r.vor.coverageNm);
    r.outOfRange = !!(cov > 0 && Number(r.dme) > cov);
    if (r.outOfRange) r.dme += ' !';
  }
  // "All" or "some" of the waypoints read from that station: the "!" cells say which.
  const vorLine = v => {
    const on = rows.filter(r => r.vor === v), out = on.filter(r => r.outOfRange);
    return vorTune(v) + (out.length
      ? ' ' + S.planVorOutOfRange(v.coverageNm, out.length === on.length) : '');
  };
  if (mixedVors) for (const r of rows) if (r.vor) r.radial = r.vor.ident + ' ' + r.radial;
  const headers = [
    '#',
    S.planColDestination || 'Destination',
    S.planColDirection || 'Direction',
    S.planColAltitude || 'Altitude',
    S.planColSpeed || 'Speed',
    S.planColLegTime || 'Time of leg',
    S.planColLegFuel || 'Fuel of leg',
  ];
  // One station: the Radial header keeps its ident ("Radial NAT"), as it always has. Several:
  // each radial cell names its own, so the header stays "Radial".
  if (vorActive) headers.push((S.planColRadial || 'Radial') + (usedVors.length === 1 ? ' ' + usedVors[0].ident : ''),
    S.planColDme || 'DME');
  const caption = usedVors.length
    ? (S.fpVorLabel || 'VOR') + ' ' + usedVors.map(vorLine).join(' \u00b7 ') : '';
  const capRows = caption ? 1 : 0;
  if (freqActive) headers.push(S.planColComm || 'Comm freq');
  const numCols = headers.length;
  const numRows = rows.length + 2;            // header + data + total
  // Derive the font FROM the row height (not an independent floor) so text
  // can never grow taller than its row → no vertical overlap at any size.
  const rowH = h / (numRows + capRows);
  const fontSize = Math.max(1, Math.min(rowH * 0.62, 22));
  const padX = Math.max(2, Math.round(fontSize * 0.5));
  const aligns = ['center', 'left', 'center', 'right', 'right', 'center', 'right'];
  if (vorActive) aligns.push('center', 'right');
  if (freqActive) aligns.push('center');
  const valsOf = rd => {
    const v = [String(rd.num), rd.to, rd.hdg, rd.alt, rd.speed, rd.time, rd.fuel];
    if (vorActive) v.push(rd.radial, rd.dme);
    if (freqActive) v.push(rd.freq || '');
    return v;
  };
  ctx.save();
  ctx.font = fontSize + 'px sans-serif';
  // Totals row: total time (Time-of-leg col 5) + total fuel (Fuel-of-leg col 6).
  const totVals = { 5: totTime > 0 ? toHMS(totTime) : '--', 6: ac ? totFuel.toFixed(1) : '--' };
  const colW = new Array(numCols).fill(0);
  ctx.font = 'bold ' + fontSize + 'px sans-serif';
  for (let mc = 0; mc < numCols; mc++) {
    colW[mc] = Math.max(colW[mc], ctx.measureText(String(headers[mc])).width);
    if (totVals[mc] !== undefined) colW[mc] = Math.max(colW[mc], ctx.measureText(String(totVals[mc])).width);
  }
  ctx.font = fontSize + 'px sans-serif';
  for (let mr = 0; mr < rows.length; mr++) {
    const mvals = valsOf(rows[mr]);
    for (let mc = 0; mc < numCols; mc++) colW[mc] = Math.max(colW[mc], ctx.measureText(String(mvals[mc])).width);
  }
  for (let mc = 0; mc < numCols; mc++) colW[mc] = Math.ceil(colW[mc] + 2 * padX);
  // A caption wider than the table widens the Destination column, so the card is one box.
  ctx.font = 'bold ' + fontSize + 'px sans-serif';
  const capW = caption ? Math.ceil(ctx.measureText(caption).width + 2 * padX) : 0;
  const sumW = colW.reduce((a, b) => a + b, 0);
  if (capW > sumW) colW[1] += capW - sumW;
  const colX = new Array(numCols + 1).fill(0);
  for (let mc = 0; mc < numCols; mc++) colX[mc + 1] = colX[mc] + colW[mc];
  const totalW = colX[numCols];
  // Hebrew: render the table right-to-left — column 0 (Destination) on the
  // right, text alignment mirrored.
  const rtl = (typeof window !== 'undefined' && window.__navLang === 'he') ||
    (typeof document !== 'undefined' && document.documentElement &&
     document.documentElement.dir === 'rtl');
  const colLeft = c => (rtl ? totalW - colX[c] - colW[c] : colX[c]);
  const HEADER_BG = tune('planCardHeaderBgColor');
  const TOTAL_BG = tune('planCardTotalBgColor');
  const STRIPE_BG = tune('planCardStripeBgColor');
  const GRID = tune('planCardGridColor');
  const TEXT = tune('planCardTextColor');
  const capH = Math.round(rowH * capRows);
  const tableH = Math.round(rowH * numRows) + capH;
  const al = align || 'tl';
  if (al === 'tr' || al === 'br') x = x + Math.max(0, w - totalW);
  if (al === 'bl' || al === 'br') y = y + Math.max(0, h - tableH);
  if (al === 'center') { x = x + Math.max(0, (w - totalW) / 2); y = y + Math.max(0, (h - tableH) / 2); }
  const top = y;
  if (caption) {
    // Plain text on the card's own paper: no header shading, no grid -- a title, not a row.
    ctx.fillStyle = tune('planCardBgColor');
    ctx.fillRect(x, y, totalW, capH);
    ctx.fillStyle = TEXT;
    ctx.font = 'bold ' + fontSize + 'px sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = rtl ? 'right' : 'left';
    ctx.fillText(caption, rtl ? x + totalW - padX : x + padX, y + capH / 2 + fontSize * 0.08);
    y += capH;
  }
  // Integer-snapped row boundaries so cell text and grid lines line up exactly
  // (fractional row heights otherwise drift the text off its row at small
  // sizes). Every row uses rowY[row]..rowY[row+1].
  const rowY = new Array(numRows + 1);
  for (let i = 0; i <= numRows; i++) rowY[i] = y + Math.round(i * rowH);
  const tableHActual = rowY[numRows] - y;
  ctx.fillStyle = tune('planCardBgColor');
  ctx.fillRect(x, y, totalW, tableHActual);
  function cell(row, col, text, bold, bg) {
    const cx = x + colLeft(col), cy = rowY[row], rh = rowY[row + 1] - rowY[row], cw = colW[col];
    if (bg) { ctx.fillStyle = bg; ctx.fillRect(cx, cy, cw, rh); }
    ctx.fillStyle = TEXT;
    ctx.font = (bold ? 'bold ' : '') + fontSize + 'px sans-serif';
    ctx.textBaseline = 'middle';
    let a = aligns[col];
    if (rtl) a = a === 'left' ? 'right' : a === 'right' ? 'left' : a;
    ctx.textAlign = a;
    const tx = a === 'right' ? cx + cw - padX : a === 'center' ? cx + cw / 2 : cx + padX;
    // 'middle' baseline centres the em-box, which reads slightly high; nudge
    // down a hair so glyphs sit visually centred in the row.
    ctx.fillText(text, tx, cy + rh / 2 + fontSize * 0.08);
  }
  ctx.fillStyle = HEADER_BG;
  ctx.fillRect(x, rowY[0], totalW, rowY[1] - rowY[0]);
  for (let c = 0; c < numCols; c++) cell(0, c, headers[c], true, null);
  for (let r = 0; r < rows.length; r++) {
    const vals = valsOf(rows[r]);
    for (let c2 = 0; c2 < numCols; c2++) cell(r + 1, c2, String(vals[c2]), false, r % 2 === 1 ? STRIPE_BG : null);
  }
  const tr = rows.length + 1;
  ctx.fillStyle = TOTAL_BG;
  ctx.fillRect(x, rowY[tr], totalW, rowY[tr + 1] - rowY[tr]);
  ctx.fillStyle = TEXT;
  ctx.font = 'bold ' + fontSize + 'px sans-serif';
  ctx.textAlign = rtl ? 'right' : 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(S.fpTotal,
    x + colLeft(1) + (rtl ? colW[1] - padX : padX),
    rowY[tr] + (rowY[tr + 1] - rowY[tr]) / 2 + fontSize * 0.08);
  for (let c4 = 0; c4 < numCols; c4++) if (totVals[c4] !== undefined) cell(tr, c4, String(totVals[c4]), true, null);
  ctx.strokeStyle = GRID;
  ctx.lineWidth = tune('fpTableBorderWidthPx');
  // One outline round the caption and the table: a single card on the paper.
  ctx.strokeRect(x + 0.5, top + 0.5, totalW - 1, tableHActual + capH - 1);
  if (capH) { ctx.beginPath(); ctx.moveTo(x, y + 0.5); ctx.lineTo(x + totalW, y + 0.5); ctx.stroke(); }
  ctx.lineWidth = tune('fpTableGridWidthPx');
  for (let gc = 1; gc < numCols; gc++) {
    const gx = Math.round(x + (rtl ? totalW - colX[gc] : colX[gc])) + 0.5;
    ctx.beginPath(); ctx.moveTo(gx, y); ctx.lineTo(gx, y + tableHActual); ctx.stroke();
  }
  for (let gr = 1; gr < numRows; gr++) {
    const gy = rowY[gr] + 0.5;
    ctx.beginPath(); ctx.moveTo(x, gy); ctx.lineTo(x + totalW, gy); ctx.stroke();
  }
  ctx.restore();
  return { x, y: top, w: totalW, h: tableHActual + capH };
}

// Draw the placed flight-plan card on the overlay (live preview + export).
// Row height scales with planCard.scale; the export scale then renders it
// crisp at print DPI. Updates planCardRect for hit-testing drag + resize.
function drawPlanCard() {
  if (!planCard) { window.planCardRect = null; return; }
  const scale = planCard.scale > 0 ? planCard.scale : 1;
  // + the VOR caption line, so it adds a row instead of shrinking every row.
  const numRows = flightPlanCardLegIndexes().length + 2 + (flightPlanCardHasVorInfo() ? 1 : 0);
  const h = numRows * tune('planCardBaseRowPx') * scale;
  window.planCardRect = drawFlightPlanTable(octx, planCard.x, planCard.y, 1e6, h, 'tl');
  // The resize grip is a UI handle — never bake it into the exported PNG.
  if (!planCardRect || (window.NavAid && NavAid.exporting)) return;
  // Resize grip — a triangle in the bottom-right corner, with diagonal ribs.
  const r = planCardRect, g = tune('planCardGripPx');
  const ex = r.x + r.w, ey = r.y + r.h;
  octx.save();
  octx.fillStyle = tune('planCardGripColor');
  octx.beginPath();
  octx.moveTo(ex - g, ey);
  octx.lineTo(ex, ey);
  octx.lineTo(ex, ey - g);
  octx.closePath();
  octx.fill();
  octx.strokeStyle = tune('planCardGripLineColor');
  octx.lineWidth = tune('planCardGripLineWidthPx');
  for (let i = 1; i <= 3; i++) {
    octx.beginPath();
    octx.moveTo(ex - i * 5, ey - 2);
    octx.lineTo(ex - 2, ey - i * 5);
    octx.stroke();
  }
  octx.restore();
}
// True if (px,py) is on the card's resize grip (a forgiving corner zone).
function planCardOnGrip(px, py) {
  const r = planCardRect;
  if (!r) return false;
  const z = tune('planCardGripPx') + 8;     // generous hit padding
  return px >= r.x + r.w - z && px <= r.x + r.w + 8 &&
         py >= r.y + r.h - z && py <= r.y + r.h + 8;
}

function drawPageFrame() {
  const r = pageFrameRect();
  if (!r) return;
  octx.save();
  octx.fillStyle = colorWithAlpha(tune('pageFrameScrimColor'), tune('pageFrameScrimAlpha'));
  octx.beginPath();
  octx.rect(0, 0, vw(), vh());
  octx.rect(r.x, r.y, r.w, r.h);
  octx.fill('evenodd');
  octx.strokeStyle = tune('selectedColor');
  octx.lineWidth = tune('pageFrameLineWidthPx');
  octx.setLineDash([tune('pageFrameDashOnPx'), tune('pageFrameDashOffPx')]);
  octx.strokeRect(r.x, r.y, r.w, r.h);
  // A4x2: dashed mid-line showing where the A3 frame is cut into the two A4
  // pages (vertical on a landscape frame, horizontal on a portrait one) —
  // matches the seam the exported tiles carry. Style is tunable (?tune=1,
  // "Page frame" group) and deliberately bolder than the frame border.
  if (pageSize === 'A4x2') {
    octx.strokeStyle = colorWithAlpha(tune('a4x2CutLineColor'), tune('a4x2CutLineAlpha'));
    octx.lineWidth = tune('a4x2CutLineWidthPx');
    octx.setLineDash([tune('a4x2CutDashOnPx'), tune('a4x2CutDashOffPx')]);
    octx.beginPath();
    if (r.w >= r.h) {
      octx.moveTo(r.x + r.w / 2, r.y);
      octx.lineTo(r.x + r.w / 2, r.y + r.h);
    } else {
      octx.moveTo(r.x,       r.y + r.h / 2);
      octx.lineTo(r.x + r.w, r.y + r.h / 2);
    }
    octx.stroke();
  }
  octx.restore();
}

// --- hotspots review overlay (?hotspots=1) ------------------------------------
// Rings every waypoint the app treats as a junction across the chart, except a route-bound
// hotspot that belongs only to the hidden outbound/return half. On the route a hotspot rings
// itself; the selected direction remains the visibility source of truth for that point.
//
// A review tool, like ?graphlegs=1: no toolbar entry, nothing persisted, invisible unless the
// flag is in the URL, and it draws whether or not the nav-waypoint layer is switched on --
// the layer being off is not a reason to hide the thing being reviewed.
function hotspotsOverlayEnabled() {
  try { return new URLSearchParams(location.search).get('hotspots') === '1'; }
  catch (e) { return false; }
}
function drawHotspotOverlay() {
  if (!hotspotsOverlayEnabled() || !navWP || !navWP.length) return;
  const dotRadius = tune('reportingPointRadiusPx');
  const gap = tune('waypointHotspotRingGapPx');
  const labels = map.getZoom() >= tune('navWpLabelMinZoom');
  octx.save();
  octx.lineWidth = tune('waypointHotspotRingWidthPx');
  octx.strokeStyle = tune('waypointHotspotRingColor');
  octx.font = `bold ${mapTextPx('navWaypointLabelFontPx')}px sans-serif`;
  octx.textAlign = 'left';
  octx.textBaseline = 'middle';
  let n = 0;
  for (const wp of navWP) {
    if (!waypointHotspot(wp)) continue;
    if (typeof routePointOnlyInHiddenDirection === 'function' &&
        routePointOnlyInHiddenDirection(wp)) continue;
    n++;
    const s = proj(wp);
    octx.beginPath();
    octx.arc(s.x, s.y, dotRadius + gap, 0, Math.PI * 2);
    octx.stroke();
    // With the nav layer off there is no dot underneath, so the ring would be an empty circle
    // on the chart: fill it in the hotspot colour so the point reads as a point.
    if (!showNavWP) {
      octx.save();
      octx.lineWidth = tune('navWaypointStrokeWidthPx');
      drawReportingPointSymbol(octx, s.x, s.y, dotRadius, false, tune('waypointHotspotFillColor'));
      octx.restore();
      if (labels) {
        const label = referenceOverlayLabel(wp, 'navwp');
        const off = tune('navWaypointLabelOffsetPx') + gap;
        octx.lineWidth = tune('navWaypointLabelHaloPx');
        octx.strokeStyle = colorWithAlpha(tune('overlayLabelHaloColor'), tune('overlayLabelHaloAlpha'));
        octx.strokeText(label, s.x + off, s.y);
        octx.fillStyle = tune('inkColor');
        octx.fillText(label, s.x + off, s.y);
        octx.strokeStyle = tune('waypointHotspotRingColor');
        octx.lineWidth = tune('waypointHotspotRingWidthPx');
      }
    }
  }
  octx.restore();
  // What the overlay is for: the count, so a dataset change can be seen without counting rings.
  window.__hotspotOverlayCount = n;
}

// --- graph-legs review overlay (?graphlegs=1) ---------------------------------
// Every published segment of the current layer's graph, drawn as it is STORED, so the
// stored direction can be read straight off the chart underneath it. A review tool, not a
// feature: no toolbar entry, nothing persisted, invisible unless the flag is in the URL.
//
// Deliberately not the leg kite. The kite answers "what altitude am I flying this leg at"
// for ONE leg of the pilot's route; this answers "what does the dataset claim" for all 271
// of them at once, and a kite per segment would bury the map it is meant to be checked
// against.
//
// It reads the same fields routing reads, so what is drawn is what fplGraphChain will do:
// a one-way arrow points the way the chain search may actually travel.
var _graphLegsGraph = null;
var _graphLegsLoading = false;
// Which layer's graph is cached above. Without it the first layer's graph was kept for the
// whole session: after switching layer the overlay went on drawing the old dataset.
var _graphLegsPrefix = null;
function graphLegsEnabled() {
  try { return new URLSearchParams(location.search).get('graphlegs') === '1'; }
  catch (e) { return false; }
}
// Class -> tuning key. The colours live in the registry (and therefore in the live gist)
// like every other presentation value in the drawing code; nothing here is a literal.
const GRAPH_LEG_COLOR_KEYS = {
  army:   'graphLegArmyColor',     // never routable
  atc:    'graphLegAtcColor',      // real-time clearance only
  closed: 'graphLegClosedColor',   // hinted shut
  oneWay: 'graphLegOneWayColor',
  plain:  'graphLegPlainColor',
};
const graphLegColor = (kind) => tune(GRAPH_LEG_COLOR_KEYS[kind] || 'graphLegPlainColor');
function drawGraphLegs() {
  if (!graphLegsEnabled()) return;
  const prefix = (typeof layerDataPrefix === 'function') ? layerDataPrefix() : 'cvfr';
  if (_graphLegsPrefix !== prefix) { _graphLegsGraph = null; _graphLegsPrefix = prefix; }
  if (!_graphLegsGraph && !_graphLegsLoading) {
    _graphLegsLoading = true;
    routeGraphData(prefix).then(g => {
      _graphLegsLoading = false;
      // A layer switch while this was loading: the next draw fetches the right one.
      if (_graphLegsPrefix === prefix) _graphLegsGraph = g || null;
      scheduleDraw();
    }).catch(() => { _graphLegsLoading = false; });
    return;
  }
  const g = _graphLegsGraph;
  if (!g || !g.nodes || !g.edges) return;
  const zoom = map.getZoom();
  const labels = zoom >= tune('graphLegLabelMinZoom');
  octx.save();
  octx.lineWidth = tune('graphLegWidthPx');
  octx.lineCap = 'round';
  octx.font = 'bold ' + mapTextPx('graphLegLabelFontPx') + 'px sans-serif';
  octx.textAlign = 'center';
  octx.textBaseline = 'middle';
  const seen = new Set();
  for (const [from, es] of Object.entries(g.edges)) {
    for (const e of es) {
      const key = [from, e.to].sort().join('|');
      if (seen.has(key)) continue;          // one line per undirected pair
      seen.add(key);
      const rev = (g.edges[e.to] || []).find(x => x.to === from);
      const a = g.nodes[from], b = g.nodes[e.to];
      if (!a || !b) continue;
      // The direction that may actually be flown, decided exactly as routing decides it.
      const fwdOpen = !e.blocked, revOpen = !!rev && !rev.blocked;
      const flown = fwdOpen ? e : rev;
      if (!flown) continue;
      const p = proj(fwdOpen ? a : b), q = proj(fwdOpen ? b : a);
      const kind = flown.armyAirway ? 'army' : flown.onAtcApproval ? 'atc'
        : flown.closedHint ? 'closed' : (fwdOpen && revOpen) ? 'plain' : 'oneWay';
      octx.strokeStyle = graphLegColor(kind);
      octx.setLineDash(kind === 'closed' ? [tune('graphLegClosedDashOnPx'), tune('graphLegClosedDashOffPx')] : []);
      octx.beginPath(); octx.moveTo(p.x, p.y); octx.lineTo(q.x, q.y); octx.stroke();
      octx.setLineDash([]);
      // Arrowheads: one per travellable direction, so a two-way leg reads <---> and a
      // one-way reads ---> without having to consult a legend.
      //
      // FILLED and large on purpose. This overlay is read while cross-checking a chart, at
      // whatever zoom the airspace happens to need, and two thin strokes could not be told
      // apart from the segment they sit on. A solid triangle survives a busy background.
      const ang = Math.atan2(q.y - p.y, q.x - p.x);
      const head = (x, y, dir) => {
        const s = tune('graphLegArrowPx'), spread = 0.42;
        octx.beginPath();
        octx.moveTo(x, y);
        octx.lineTo(x - s * Math.cos(dir - spread), y - s * Math.sin(dir - spread));
        octx.lineTo(x - s * 0.62 * Math.cos(dir), y - s * 0.62 * Math.sin(dir));
        octx.lineTo(x - s * Math.cos(dir + spread), y - s * Math.sin(dir + spread));
        octx.closePath();
        octx.fillStyle = graphLegColor(kind);
        octx.fill();
      };
      // Each arrowhead sits at the end its direction STARTS from, next to that
      // direction's altitude -- so an arrow and the figure it belongs to are read as one
      // mark. Putting the head at the far end instead left the pair split across the leg,
      // and on a two-way leg there was no way to tell which figure went with which arrow.
      // The head still POINTS the way of travel; only where it sits changed.
      const startFwd = 0.22, startRev = 0.78;
      head(p.x + (q.x - p.x) * startFwd, p.y + (q.y - p.y) * startFwd, ang);
      if (fwdOpen && revOpen) head(p.x + (q.x - p.x) * startRev, p.y + (q.y - p.y) * startRev, ang + Math.PI);
      if (!labels) continue;
      // The altitude of the direction being flown -- the same field the kite reads, so a
      // blank here is the dataset defect this overlay exists to make visible.
      // A two-way leg has TWO altitudes and they routinely differ (4000 one way, 3500 the
      // other). One label in the middle could only ever show one of them, and gave no clue
      // which -- so each altitude is drawn beside the end it is flown FROM, which is where
      // the published CVFR chart prints it. Matching the chart's own convention is the
      // point: this overlay is read side by side with it, and a figure in the other place
      // would have to be mentally re-mapped on every leg.
      //
      // Read off the entry for the direction concerned: inboundAltitude is always
      // "this entry's from -> to", so the p->q direction takes fwd.inboundAltitude and the
      // q->p direction takes the reverse entry's.
      const fwdEntry = fwdOpen ? e : rev;              // the p -> q direction
      const revEntry = fwdOpen ? rev : e;              // the q -> p direction
      const txt = (v) => Number.isFinite(v) ? String(v) : '—';
      const put = (x, y, label) => {
        octx.lineWidth = tune('overlayLabelHaloWidthPx') || 4;
        octx.strokeStyle = colorWithAlpha(tune('overlayLabelHaloColor'), tune('overlayLabelHaloAlpha'));
        octx.strokeText(label, x, y);
        octx.fillStyle = graphLegColor(kind);
        octx.fillText(label, x, y);
        octx.lineWidth = tune('graphLegWidthPx');
      };
      // Sit the labels just inside the arrowheads, offset perpendicular to the leg so they
      // clear the line itself whatever angle it runs at.
      const nx = -Math.sin(ang) * 9, ny = Math.cos(ang) * 9;
      const at = (t) => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
      const twoWay = fwdOpen && revOpen;
      if (twoWay) {
        // p->q starts at p; q->p starts at q.
        const a = at(0.30), b = at(0.70);
        put(a.x + nx, a.y + ny, txt(fwdEntry && fwdEntry.inboundAltitude));
        put(b.x + nx, b.y + ny, txt(revEntry && revEntry.inboundAltitude));
      } else {
        const a = at(0.30);          // the permitted direction runs p -> q, so it starts at p
        put(a.x + nx, a.y + ny, txt(flown.inboundAltitude));
      }
    }
  }
  octx.restore();
}
