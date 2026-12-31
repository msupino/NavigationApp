'use strict';

// "Open in NavAid" / "Open with NavAid": a GPX, KML or KMZ handed to the installed app by Files,
// Drive, mail or another app (Android intent filter, iOS document types). The app is told the
// file's URL (@capacitor/app appUrlOpen, or the launch URL when the file started the app); the
// bytes are read with @capacitor/filesystem (content:// on Android, the Inbox copy on iOS) and
// opened by geo-import.js exactly as Open would. An Android content:// URL carries no file
// name, so the kind is read from the bytes: a zip is a KMZ, <kml a KML, <gpx a GPX.
(function () {
  const plugins = () => {
    const C = window.Capacitor;
    return (C && typeof C.isNativePlatform === 'function' && C.isNativePlatform() && C.Plugins) || null;
  };
  const MAX_BYTES = 5 * 1024 * 1024;

  function looksLikeFile(url) {
    return /^(content|file):/i.test(String(url || ''));
  }

  function b64ToBytes(b64) {
    const bin = atob(String(b64).replace(/^data:[^,]*,/, ''));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  // -> 'name.ext' the importer understands, from the URL's name or else the bytes.
  function kindOf(url, bytes) {
    const m = /\.(gpx|kml|kmz)(?:$|[?#])/i.exec(decodeURIComponent(String(url || '')));
    if (m) return 'file.' + m[1].toLowerCase();
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) return 'file.kmz';
    const head = new TextDecoder().decode(bytes.subarray(0, 2048)).toLowerCase();
    if (head.includes('<kml')) return 'file.kml';
    if (head.includes('<gpx')) return 'file.gpx';
    return null;
  }

  const seen = new Set();
  async function openUrl(url) {
    const P = plugins();
    if (!P || !P.Filesystem || !looksLikeFile(url) || seen.has(url)) return 'skip';
    seen.add(url);
    let bytes;
    try {
      const r = await P.Filesystem.readFile({ path: url });
      bytes = b64ToBytes(r && r.data);
    } catch (e) {
      if (typeof refuse === 'function') refuse(S.errLoadFile + (e && e.message ? e.message : 'cannot read the file'));
      return 'unreadable';
    }
    if (bytes.length > MAX_BYTES) {
      if (typeof refuse === 'function') refuse(S.errLoadFile + 'file too large (max 5 MB)');
      return 'too-large';
    }
    const name = kindOf(url, bytes);
    if (!name) {
      if (typeof refuse === 'function') refuse((S && S.geoImportNothing) || 'No route or track in that file');
      return 'unknown';
    }
    const data = name.endsWith('.kmz') ? bytes.buffer : new TextDecoder().decode(bytes);
    const res = await NavAid.geoImport.importGeoText(name, data);
    return res ? 'opened' : 'nothing';
  }

  // A tap on the phone widget's NOTAM count comes the same way (home-widget.js). One listener for both: an
  // event from before the page was ready goes to the first listener only.
  // So does the Route sync QR code (live-route.js).
  const widgetLink = (url, launch) => !!((NavAid.homeWidget && NavAid.homeWidget.follow(url, launch))
    || (NavAid.liveRoute && NavAid.liveRoute.follow(url, launch)));

  async function start() {
    const P = plugins();
    if (!P || !P.App) return;
    try {
      const l = P.App.addListener && P.App.addListener('appUrlOpen', (e) => { if (!widgetLink(e && e.url)) openUrl(e && e.url); });
      if (l && l.catch) l.catch(() => {});
    } catch (e) { /* plugin gone */ }
    try {
      const launch = P.App.getLaunchUrl && await P.App.getLaunchUrl();
      if (launch && launch.url && !widgetLink(launch.url, true)) await openUrl(launch.url);
    } catch (e) { /* no launch url */ }
  }

  window.NavAid = window.NavAid || {};
  window.NavAid.fileOpen = { openUrl, kindOf, started: start() };
})();
