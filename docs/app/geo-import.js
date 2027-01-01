'use strict';

// Open a GPX, KML or KMZ from another app (Files, Drive, mail, a club's route sheet, a track
// from another flight app): through Open on the web and in the app, and "Open in NavAid" in the
// installed app (file-open.js).
//
//   a route   GPX <rte>, or GPX waypoints (<wpt>, two or more, no track), or KML points, or a
//             short KML line (at most ROUTE_MAX_LINE_POINTS points: a drawn route, not a log).
//             Each point within MATCH_NM of an airfield or reporting point becomes that point
//             (its published position and name), as if it had been tapped on the chart.
//   a track   GPX <trk>, a KML gx:Track, or a long KML line: saved to Saved routes as a flown
//             track and shown on the map, like a recording.
// A file with both opens the route and keeps the track. Parsing works on the text alone
// (parseGpx / parseKml), so it is the same in a browser and in the app.
(function () {
  const ROUTE_MAX_LINE_POINTS = 60;
  const MATCH_NM = 0.25;
  const MAX_BYTES = 5 * 1024 * 1024;
  const r5 = (x) => Math.round(x * 1e5) / 1e5;
  const str = (k, d) => (typeof S === 'object' && S && S[k] != null) ? S[k] : d;

  // Elements by local name, whatever namespace prefix the file uses (gx:Track, kml:Placemark).
  const byName = (root, name) => Array.from(root.getElementsByTagNameNS('*', name));
  const childText = (el, name) => {
    const c = byName(el, name)[0];
    return c ? String(c.textContent || '').trim() : '';
  };
  const okLatLng = (lat, lng) => Number.isFinite(lat) && Number.isFinite(lng) &&
    lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;

  function parseXml(text) {
    const xml = new DOMParser().parseFromString(String(text || ''), 'application/xml');
    if (xml.getElementsByTagName('parsererror').length) throw new Error('not a valid XML file');
    return xml;
  }

  function gpxPoint(el, withName) {
    const lat = parseFloat(el.getAttribute('lat')), lng = parseFloat(el.getAttribute('lon'));
    if (!okLatLng(lat, lng)) return null;
    const p = { lat, lng };
    if (withName) p.name = childText(el, 'name').slice(0, 40);
    const ele = parseFloat(childText(el, 'ele'));
    if (Number.isFinite(ele)) p.alt = ele;
    const t = Date.parse(childText(el, 'time'));
    if (Number.isFinite(t)) p.t = t;
    return p;
  }

  // -> { name, route: [{lat,lng,name}] | null, track: [{lat,lng,alt?,t?}] | null }
  function parseGpx(text) {
    const xml = parseXml(text);
    const name = childText(xml.documentElement, 'name');
    const rtept = byName(xml, 'rtept').map(e => gpxPoint(e, true)).filter(Boolean);
    const track = byName(xml, 'trkpt').map(e => gpxPoint(e, false)).filter(Boolean);
    let route = rtept.length >= 2 ? rtept : null;
    if (!route && !track.length) {
      const wpt = byName(xml, 'wpt').map(e => gpxPoint(e, true)).filter(Boolean);
      if (wpt.length >= 2) route = wpt;
    }
    return { name, route: route && route.map(({ lat, lng, name }) => ({ lat, lng, name })),
      track: track.length >= 2 ? track : null };
  }

  // "lng,lat[,alt] lng,lat[,alt] ..." (KML order: longitude first).
  function kmlCoords(s) {
    return String(s || '').trim().split(/\s+/).map(t => {
      const [lng, lat, alt] = t.split(',').map(Number);
      if (!okLatLng(lat, lng)) return null;
      const p = { lat, lng };
      if (Number.isFinite(alt)) p.alt = alt;
      return p;
    }).filter(Boolean);
  }

  function parseKml(text) {
    const xml = parseXml(text);
    const doc = byName(xml, 'Document')[0] || xml.documentElement;
    const name = childText(doc, 'name');
    const points = [];
    let line = null, track = null;
    for (const pm of byName(xml, 'Placemark')) {
      const pmName = childText(pm, 'name').slice(0, 40);
      const gx = byName(pm, 'Track')[0];
      if (gx && !track) {
        const whens = byName(gx, 'when').map(w => Date.parse(w.textContent));
        const coords = byName(gx, 'coord').map((c, i) => {
          const [lng, lat, alt] = String(c.textContent).trim().split(/\s+/).map(Number);
          if (!okLatLng(lat, lng)) return null;
          const p = { lat, lng };
          if (Number.isFinite(alt)) p.alt = alt;
          if (Number.isFinite(whens[i])) p.t = whens[i];
          return p;
        }).filter(Boolean);
        if (coords.length >= 2) track = coords;
        continue;
      }
      const ls = byName(pm, 'LineString')[0];
      if (ls && !line) {
        const c = kmlCoords(childText(ls, 'coordinates'));
        if (c.length >= 2) line = c;
        continue;
      }
      const pt = byName(pm, 'Point')[0];
      if (pt) {
        const c = kmlCoords(childText(pt, 'coordinates'))[0];
        if (c) points.push({ lat: c.lat, lng: c.lng, name: pmName });
      }
    }
    let route = null;
    if (line && line.length <= ROUTE_MAX_LINE_POINTS) {
      route = line.map(p => ({ lat: p.lat, lng: p.lng, name: '' }));
    } else if (line && !track) {
      track = line;
    }
    if (!route && points.length >= 2) route = points;
    return { name, route, track };
  }

  // The first .kml inside a KMZ (a zip). Stored or deflated, read with the browser's own
  // DecompressionStream -- no zip library.
  async function kmzToKml(buf) {
    const b = new Uint8Array(buf);
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    let eocd = -1;
    for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('not a KMZ (zip) file');
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const dec = new TextDecoder();
    for (let n = 0; n < count && p + 46 <= b.length; n++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const method = dv.getUint16(p + 10, true);
      const csize = dv.getUint32(p + 20, true);
      const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
      const local = dv.getUint32(p + 42, true);
      const fname = dec.decode(b.subarray(p + 46, p + 46 + nlen));
      p += 46 + nlen + xlen + clen;
      if (!/\.kml$/i.test(fname)) continue;
      const lnlen = dv.getUint16(local + 26, true), lxlen = dv.getUint16(local + 28, true);
      const start = local + 30 + lnlen + lxlen;
      const data = b.subarray(start, start + csize);
      if (method === 0) return dec.decode(data);
      if (method !== 8 || typeof DecompressionStream !== 'function') throw new Error('this KMZ cannot be unpacked here');
      const out = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return await new Response(out).text();
    }
    throw new Error('no .kml inside the KMZ');
  }

  // A point that sits on an airfield or a reporting point becomes it.
  async function matchKnownPoints(wps) {
    try {
      if (typeof loadAirfields === 'function') await loadAirfields();
      if (typeof loadNavWaypoints === 'function') await loadNavWaypoints();
    } catch (e) { /* match what is loaded */ }
    const refs = [].concat(Array.isArray(window.airfields) ? window.airfields : [],
      Array.isArray(window.navWP) ? window.navWP : []);
    if (typeof geo !== 'function' || !refs.length) return wps;
    return wps.map(w => {
      let best = null, bestNm = MATCH_NM;
      for (const r of refs) {
        if (!r || !Number.isFinite(r.lat) || !Number.isFinite(r.lng)) continue;
        const d = geo(w, r).dist;
        if (d <= bestNm) { best = r; bestNm = d; }
      }
      return best ? { lat: r5(best.lat), lng: r5(best.lng), name: best.name } : { lat: r5(w.lat), lng: r5(w.lng), name: w.name || '' };
    });
  }

  async function applyRoute(route) {
    const wps = await matchKnownPoints(route);
    if (typeof askReplaceRoute === 'function' && !await askReplaceRoute()) return false;
    window.routeAltPrefix = null;
    window.currentRouteLibraryId = null;
    state.waypoints = wps;
    state.legs = [];
    state.notes = [];
    state.commChangeSuppressions = [];
    state.vorCourses = [];
    state.wind = { dir: 270, speed: 0 };
    syncLegs();
    state.selected = null;
    if (typeof showInspector === 'function') showInspector();
    if (typeof fitView === 'function') fitView();
    draw();
    return true;
  }

  function saveTrack(track, name) {
    const timed = track.every(p => Number.isFinite(p.t));
    const pts = timed ? thinRecording(track) : simplifyTrack(track, GPS_SIMPLIFY_EPS_DEG);
    const res = importRouteLibraryArray([{ kind: 'gps', name: (name || str('geoImportTrackName', 'Imported track')).slice(0, 80),
      ...(timed ? { detail: 1 } : {}),
      savedAt: new Date(Number.isFinite(track[0].t) ? track[0].t : Date.now()).toISOString(),
      track: pts.map(p => ({ lat: r5(p.lat), lng: r5(p.lng),
        ...(Number.isFinite(p.t) ? { t: p.t } : {}),
        ...(Number.isFinite(p.alt) ? { alt: Math.round(p.alt) } : {}) })) }]);
    if (!res || !res.added) return null;
    if (!persistRouteLibrary(res.merged)) { refuse(S.errRouteLibraryWriteFailed); return null; }
    const entry = res.merged[0];
    if (typeof showTrackOverlay === 'function') showTrackOverlay(entry);
    return entry;
  }

  // name: the file's name; text: its contents (a string, or an ArrayBuffer for a KMZ).
  // Returns what was opened: { route: bool, track: entry|null }, or null when nothing was.
  async function importGeoText(name, data) {
    const base = String(name || '').replace(/\.[^.]*$/, '');
    let parsed;
    try {
      if (/\.kmz$/i.test(name)) parsed = parseKml(await kmzToKml(data));
      else if (/\.kml$/i.test(name)) parsed = parseKml(data);
      else parsed = parseGpx(data);
    } catch (err) {
      refuse(S.errLoadFile + err.message);
      return null;
    }
    if (!parsed.route && !parsed.track) {
      refuse(str('geoImportNothing', 'No route or track in that file'));
      return null;
    }
    const title = parsed.name || base;
    let routeDone = false, entry = null;
    if (parsed.route) routeDone = await applyRoute(parsed.route);
    if (parsed.track) entry = saveTrack(parsed.track, title);
    if (entry && typeof showToast === 'function') {
      const f = S.geoImportTrackSaved;
      showToast(typeof f === 'function' ? f(entry.name) : 'Track saved to Saved routes: ' + entry.name);
    }
    return (routeDone || entry) ? { route: routeDone, track: entry } : null;
  }

  async function importGeoFile(file) {
    if (!file) return null;
    if (file.size > MAX_BYTES) {
      refuse(S.errLoadFile + 'file too large (' + (file.size / 1024 / 1024).toFixed(1) + ' MB; max 5 MB)');
      return null;
    }
    const data = /\.kmz$/i.test(file.name) ? await file.arrayBuffer() : await file.text();
    return importGeoText(file.name, data);
  }

  window.NavAid = window.NavAid || {};
  window.NavAid.geoImport = { parseGpx, parseKml, kmzToKml, importGeoText, importGeoFile, matchKnownPoints };
  window.importGeoFile = importGeoFile;
})();
