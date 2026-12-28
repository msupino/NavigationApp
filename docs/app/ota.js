'use strict';

// Over-the-air updates for the embedded builds: the APK and the App Store app.
//
// The web app loads the live site, so a deploy reaches it the moment it lands. The embedded
// builds cannot: they carry the app inside the package (see mobile/scripts/bundle-web.mjs and
// why) -- which is what lets them start with no network at all -- and without this every fixed
// typo would be a new APK, or a submission and a review. Every production deploy publishes the
// bundle this reads (.github/workflows/deploy.yml).
//
// App Review guideline 2.5.2 allows exactly this and no more: interpreted code -- the HTML,
// CSS and JavaScript a WebView runs -- may be updated, as long as the app stays the app it
// was reviewed as. So this ships the same `docs/` bundle the reviewer saw, never native code,
// and never anything that changes what NavAid is.
//
// Manual mode, not the plugin's automatic one. The site is static hosting: it answers GET and
// nothing else, while the plugin's own updater POSTs to an endpoint. Reading a small JSON
// file ourselves is the whole difference, and it leaves the decisions here where they can be
// read: when to check, what to accept, and -- the one that matters in an aeroplane -- when to
// swap.
(function () {
  const MANIFEST = 'https://navaid.supino.org/ota/manifest.json';

  const plugin = () => {
    const cap = window.Capacitor;
    if (!cap || typeof cap.isNativePlatform !== 'function' || !cap.isNativePlatform()) return null;
    return (cap.Plugins && cap.Plugins.CapacitorUpdater) || null;
  };
  // Only the embedded build has anything to update. The remote shell IS the live site.
  const embedded = () => window.__navaidEmbedded === true;
  const featureOn = () => typeof tune !== 'function' || tune('featureOtaUpdates') !== false;

  // An update that does not say it started is rolled back to the bundle before it after
  // appReadyTimeout -- ultimately to the one Apple reviewed. That is the entire safety story
  // of shipping this way, and it is only worth anything if "started" means the app WORKS.
  //
  // Saying so unconditionally at the top of a file throws it away: this file is one script
  // among twenty, the loader carries on past a script that failed, and an app with no map
  // and no menu would cheerfully report itself healthy and disable its own rollback. So the
  // check is what the app looks like when it is up -- the chart, the state, the strings, the
  // boot overlay gone -- and a boot-time exception disqualifies it outright.
  const READY_POLL_MS = 150;
  // The flag is armed in index.html before the first app script is appended -- this file is
  // the LAST one in that list, so anything registered here has already missed every
  // exception that matters. A listener is kept as well, for what throws after this point.
  let lateBreak = false;
  if (typeof window !== 'undefined') {
    window.addEventListener('error', () => { lateBreak = true; });
  }
  const bootBroke = () => lateBreak || window.__navaidBootBroke === true
    // A required script that never arrived paints this over everything. It is the loader's
    // own verdict, and it outranks anything the app looks like underneath it.
    || !!document.getElementById('boot-error');

  // Read through the bare names, not window.*: a top-level `let` in a classic script is a
  // lexical global and never a property of window, so window.state is undefined in a
  // perfectly healthy app. The boot overlay is not part of this either -- it is removed by a
  // load handler that a slow network can leave sitting there over a working chart.
  function appIsUp() {
    if (bootBroke()) return false;
    try {
      if (typeof draw !== 'function' || typeof syncLegs !== 'function') return false;
      if (typeof state === 'undefined' || !state || !Array.isArray(state.waypoints)) return false;
      if (typeof map === 'undefined' || !map || typeof map.getCenter !== 'function') return false;
      if (typeof S === 'undefined' || !S || !S.flightPlan) return false;   // this language's strings
      return !!document.getElementById('toolbar');
    } catch (e) { return false; }
  }

  // Bounded by the plugin's own rollback window, and deliberately short of it: a verdict that
  // arrives after the plugin has already given up is no verdict at all.
  function waitForApp(deadlineMs) {
    const until = Date.now() + Math.max(0, deadlineMs);
    return new Promise((resolve) => {
      const tick = () => {
        if (appIsUp()) { resolve(true); return; }
        if (Date.now() >= until) { resolve(false); return; }
        setTimeout(tick, READY_POLL_MS);
      };
      tick();
    });
  }

  // `waitMs` exists for the tests; nothing else should be choosing this number.
  async function notifyReady(opts) {
    const o = opts || {};
    const p = o.plugin || plugin();
    if (!p || typeof p.notifyAppReady !== 'function') return false;
    const ok = o.ready !== undefined ? o.ready : await waitForApp(o.waitMs === undefined ? 15000 : o.waitMs);
    // Not ready, or something threw on the way up: say nothing. The plugin rolls this bundle
    // back on its own, which is exactly the outcome wanted -- the pilot gets the bundle that
    // worked, and the broken one is not offered again.
    if (!ok) return false;
    try { await p.notifyAppReady(); return true; } catch (e) { return false; }
  }

  // A pilot on a phone in an aeroplane is not somewhere to be spending their data plan on a
  // 25 MB download.
  //
  // navigator.connection does not exist in WKWebView -- it is Chromium-only -- so asking it
  // on iOS returns "no information", and treating that as permission is how every iPhone
  // ends up downloading on cellular. The native Network plugin is the one that can answer
  // there, and when nothing can answer the download does not happen: for a question about
  // someone else's data plan, silence is not consent.
  async function onUnmeteredConnection() {
    const cap = window.Capacitor;
    const net = cap && cap.Plugins && cap.Plugins.Network;
    if (net && typeof net.getStatus === 'function') {
      try {
        const status = await net.getStatus();
        if (!status || status.connected === false) return false;
        return status.connectionType === 'wifi';
      } catch (e) { return false; }
    }
    const c = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    if (!c || c.saveData === true) return false;
    if (typeof c.type === 'string' && c.type) return c.type === 'wifi' || c.type === 'ethernet';
    return false;
  }

  // On Android the embedded app is served at navaid.supino.org itself (it keeps the site's saved
  // data that way), so a WebView fetch of the manifest is answered from the package -- 404.
  // The native HTTP client goes to the real server.
  async function getJson(url) {
    const cap = window.Capacitor;
    const http = cap && cap.Plugins && cap.Plugins.CapacitorHttp;
    if (http && typeof http.get === 'function') {
      const res = await http.get({ url: url + '?t=' + Date.now(), headers: { 'Cache-Control': 'no-cache' } });
      if (!res || res.status < 200 || res.status >= 300) return null;
      return typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
    }
    const res = await fetch(url, { cache: 'no-store' });
    return res.ok ? res.json() : null;
  }

  async function readManifest() {
    // A 404, a parse error, no network: all the same answer -- there is no update today.
    try {
      const data = await getJson(MANIFEST);
      if (!data || typeof data.version !== 'string' || typeof data.url !== 'string') return null;
      if (typeof data.checksum !== 'string' || !data.checksum) return null;
      return data;
    } catch (e) { return null; }
  }

  // What an update will really download. A delta (manifest.files) fetches only the files whose
  // content the phone does not already hold, and the running bundle lists its own by hash
  // (bundle-manifest.json, mobile/scripts/bundle-web.mjs). The row said the full zip -- 38 MB --
  // for an update that changed a few scripts (reported). A bundle from before the list, or a
  // manifest with no delta, answers the zip's size, which is what a full download costs.
  const deltaCache = new Map();
  async function updateBytes(manifest) {
    const full = Number(manifest && manifest.bytes) || 0;
    const files = manifest && Array.isArray(manifest.files) ? manifest.files : null;
    if (!files || !files.length || files.some((f) => !Number.isFinite(f && f.size))) return full;
    if (deltaCache.has(manifest.version)) return deltaCache.get(manifest.version);
    let have = null;
    try {
      const res = await fetch(new URL('bundle-manifest.json', document.baseURI).href, { cache: 'no-store' });
      const own = res.ok ? await res.json() : null;
      if (own && own.hashes && typeof own.hashes === 'object') have = new Set(Object.values(own.hashes));
    } catch (e) { /* no list: the full size */ }
    if (!have) return full;
    const need = files.reduce((sum, f) => sum + (have.has(f.file_hash) ? 0 : f.size), 0);
    deltaCache.set(manifest.version, need);
    return need;
  }

  async function currentBundle(p) {
    try {
      const current = await p.current();
      return (current && current.bundle) || null;
    } catch (e) { return null; }
  }

  async function runningVersion(p) {
    const bundle = await currentBundle(p);
    return (bundle && bundle.version) || null;
  }

  // `next()` alone is NOT "next launch". The plugin installs a pending bundle when the app
  // moves to the BACKGROUND (appMovedToBackground -> installNext), so answering a message
  // mid-flight and coming back would reload NavAid under the pilot. A `kill` delay condition
  // survives background and foreground and is cleared only when the app is actually
  // terminated, which is the cold start we want.
  // Order matters, and it is the opposite of the obvious one. next() is what arms the
  // install; the delay is what makes it safe. Arming first and then failing to set the delay
  // leaves a bundle that installs on the next backgrounding -- and cancelDelay() does not
  // help, because it clears delay CONDITIONS, not a pending bundle. So the delay goes on
  // first, and if arming then fails the delay is taken back off.
  async function armForColdStart(p, id) {
    if (typeof p.setMultiDelay !== 'function') {
      throw new Error('plugin cannot defer an install to a cold start');
    }
    await p.setMultiDelay({ delayConditions: [{ kind: 'kill' }] });
    try {
      await p.next({ id });
    } catch (e) {
      if (typeof p.cancelDelay === 'function') { try { await p.cancelDelay(); } catch (_) { /* ignore */ } }
      throw e;
    }
  }

  // Downloaded, verified, and armed for the next COLD START -- never swapped under a pilot
  // who is using the map, and never on the way back from another app.
  async function checkForUpdate(opts) {
    const o = opts || {};
    const p = o.plugin || plugin();
    if (!p || !embedded() || !featureOn()) return { checked: false, reason: 'not an embedded native build' };
    if (!o.force && !(await onUnmeteredConnection())) {
      return { checked: false, reason: 'not on an unmetered connection' };
    }
    // The CVFR tiles the APK carries live in its web files until they are copied into the
    // chart store (native-tiles.js). An update replaces those files, so none is taken until the
    // copy is done -- or the chart would go with them.
    const tiles = window.NavAidNativeTiles;
    if (tiles && typeof tiles.bundledSeeded === 'function' && !(await tiles.bundledSeeded())) {
      return { checked: false, reason: 'charts still being copied' };
    }
    const manifest = o.manifest || await readManifest();
    if (!manifest) return { checked: true, updated: false, reason: 'no manifest' };
    const running = await runningVersion(p);
    if ((running && running === manifest.version) || sameBuild(webVersion(), manifest.version)) {
      return { checked: true, updated: false, reason: 'already running it' };
    }
    // This version was installed once and did not come up -- the plugin rolled it back.
    // Fetching it again would be the same 26 MB and the same rollback on every launch. Only
    // a newer manifest, or the pilot's own Download, tries again.
    if (!o.force && failedVersion() === manifest.version) {
      return { checked: true, updated: false, reason: 'this version failed to start before' };
    }
    // Downloaded already and waiting for the next start (the automatic Wi-Fi check got there
    // first): not again -- it was 26 MB, and this time it might be on mobile data.
    try {
      const next = typeof p.getNextBundle === 'function' ? await p.getNextBundle() : null;
      if (next && next.id && next.status !== 'error' && next.version === manifest.version) {
        return { checked: true, updated: false, pending: true, version: manifest.version, reason: 'already downloaded' };
      }
    } catch (e) { /* nothing pending */ }
    // One download at a time. The automatic one on Wi-Fi runs in the background; pressing
    // Download meanwhile joins it rather than fetching the same 26 MB a second time (reported:
    // "it still allows me to trigger download" while one was already under way).
    if (active && active.version === manifest.version) return active.promise;
    const job = { version: manifest.version, pct: null, promise: null };
    active = job;
    // Set before anything is awaited, so a second caller always finds the promise to join.
    job.promise = (async () => {
      let handle = null;
      try {
        if (typeof p.addListener === 'function') {
          handle = await p.addListener('download', (e) => {
            const v = Math.max(0, Math.min(100, Math.round(Number(e && e.percent))));
            // 0 is "started", not progress: on iOS the plugin reports 0 when the download begins
            // and nothing more until the whole file is in (then 70, the unpacking, 100) -- so the
            // row sat at "0%" for the whole ~40 MB (reported). Until a real figure arrives the
            // row stays indeterminate, which it already draws as "Downloading..." with a moving bar.
            if (v === 0) return;
            if (Number.isFinite(v) && v !== job.pct) { job.pct = v; announce(); }
          });
        }
      } catch (e) { handle = null; }
      try {
        // A delta first when the manifest lists the files: the plugin reuses what it already
        // holds and fetches the rest (an update that touched the code costs about the code, not
        // the 40 MB of images). Anything wrong with that -- a file the site replaced meanwhile,
        // an older plugin -- and the full zip, as before.
        let bundle = null;
        if (Array.isArray(manifest.files) && manifest.files.length) {
          try {
            bundle = await p.download({ url: manifest.url, version: manifest.version, manifest: manifest.files });
          } catch (e) { bundle = null; }
        }
        if (!bundle || !bundle.id) {
          bundle = await p.download({
            url: manifest.url, version: manifest.version, checksum: manifest.checksum,
          });
        }
        if (!bundle || !bundle.id) return { checked: true, updated: false, reason: 'download failed' };
        await armForColdStart(p, bundle.id);
        return { checked: true, updated: true, version: manifest.version, id: bundle.id };
      } catch (e) {
        // A relay that is down, a half-written zip, a checksum that does not match: the app
        // carries on with the bundle it has. An update is never worth a broken launch.
        return { checked: true, updated: false, reason: (e && e.message) || 'download refused' };
      } finally {
        try { if (handle && handle.remove) await handle.remove(); } catch (e) { /* gone */ }
        if (active === job) active = null;
        announce();
      }
    })();
    announce();
    return job.promise;
  }

  // The download under way, automatic or asked for: its version and progress (0-100, or null
  // before the plugin's first report). Settings shows it, and says so, instead of offering
  // the same download again. Every change is announced as a 'navaid-ota-download' event.
  let active = null;
  function downloading() { return active ? { version: active.version, pct: active.pct } : null; }
  function announce() {
    try { window.dispatchEvent(new CustomEvent('navaid-ota-download', { detail: downloading() })); }
    catch (e) { /* no CustomEvent: the row catches up on its next look */ }
  }

  // A `kill` delay is not an install at startup. The plugin loads the CURRENT bundle
  // (initialLoad), then clears the kill condition -- and nothing installs the pending bundle
  // there. It waits for the next appMovedToBackground, which is a pilot switching apps
  // mid-flight and coming back to a reloaded NavAid. So the install happens here, explicitly,
  // at the one moment a reload costs nothing: while the app is still starting.
  const ATTEMPT_KEY = 'navaid.otaInstalling';
  const ATTEMPT_VERSION_KEY = 'navaid.otaInstallingVersion';
  // The manifest version of a bundle that was installed and rolled back. Nothing remembered it
  // before: the pending pointer is gone after a rollback, so the next check simply downloaded
  // the same version again, and installed it again, on every launch.
  const FAILED_KEY = 'navaid.otaFailedVersion';
  const RELOAD_GRACE_MS = 3000;
  function alreadyTried(id) {
    try { return localStorage.getItem(ATTEMPT_KEY) === id; } catch (e) { return false; }
  }
  function noteAttempt(id, version) {
    try {
      localStorage.setItem(ATTEMPT_KEY, id);
      localStorage.setItem(ATTEMPT_VERSION_KEY, String(version || ''));
    } catch (e) { /* private mode */ }
  }
  function clearAttempt() {
    try {
      localStorage.removeItem(ATTEMPT_KEY);
      localStorage.removeItem(ATTEMPT_VERSION_KEY);
    } catch (e) { /* private mode */ }
  }
  function failedVersion() {
    try { return localStorage.getItem(FAILED_KEY) || ''; } catch (e) { return ''; }
  }
  function noteFailedVersion(version) {
    if (!version) return;
    try { localStorage.setItem(FAILED_KEY, String(version)); } catch (e) { /* private mode */ }
  }
  // Nothing is pending any more, an install was attempted, and the bundle running is NOT the
  // one attempted: it was rolled back. (Running it means it worked.) An unreadable current
  // bundle proves nothing either way.
  function noteRollback(current) {
    let id = null, version = '';
    try { id = localStorage.getItem(ATTEMPT_KEY); version = localStorage.getItem(ATTEMPT_VERSION_KEY) || ''; }
    catch (e) { return; }
    if (id && current && current.id && current.id !== id) noteFailedVersion(version);
  }

  async function installPendingAtStartup(opts) {
    const o = opts || {};
    const p = o.plugin || plugin();
    if (!p || !embedded()) return { installed: false, reason: 'not an embedded native build' };
    if (typeof p.getNextBundle !== 'function' || typeof p.set !== 'function') {
      return { installed: false, reason: 'plugin cannot install a pending bundle' };
    }
    let pending;
    try { pending = await p.getNextBundle(); } catch (e) { return { installed: false, reason: 'no pending bundle' }; }
    if (!pending || !pending.id) {
      noteRollback(await currentBundle(p));
      clearAttempt();
      return { installed: false, reason: 'no pending bundle' };
    }
    // A bundle the plugin has already failed on is not tried again, and neither is one this
    // device tried and did not come back from: one attempt per bundle, or a bundle that
    // cannot be set becomes a reload loop on the launch screen.
    if (pending.status === 'error') {
      noteFailedVersion(pending.version);
      return { installed: false, reason: 'pending bundle failed before' };
    }
    // Already the bundle we are running: a pending pointer that outlived its install. Nothing
    // to do, and saying so is what stops the same update being installed on every launch.
    const before = await currentBundle(p);
    if (before && before.id === pending.id) {
      clearAttempt();
      return { installed: false, reason: 'pending bundle is already the one running' };
    }
    if (alreadyTried(pending.id)) return { installed: false, reason: 'already tried this bundle' };
    noteAttempt(pending.id, pending.version);
    try {
      // Installing on our terms, now -- so the condition that was holding it back goes.
      if (typeof p.cancelDelay === 'function') await p.cancelDelay();
      // reload() is the PENDING-AWARE path: it applies the queued bundle and then clears the
      // pointer (setNextBundle(nil)). set() + reload() looks equivalent and is not -- set()
      // makes the pending bundle current, so reload() no longer sees a pending one, takes the
      // plain path, and leaves the pointer behind to be installed again on the next launch.
      if (typeof p.reload !== 'function') return { installed: false, reason: 'plugin cannot apply a pending bundle' };
      // The call may never resolve: the WebView is being torn down under it. If it does come
      // back and nothing moved, the reload did not happen -- and this launch still has to be
      // vouched for, or a working bundle would be rolled back for standing still.
      await Promise.race([p.reload(), new Promise((r) => setTimeout(r, RELOAD_GRACE_MS))]);
      const after = await currentBundle(p);
      if (!after || after.id !== pending.id) return { installed: false, reason: 'reload did not take' };
      return { installed: true, id: pending.id, version: pending.version };
    } catch (e) {
      return { installed: false, reason: (e && e.message) || 'install refused' };
    }
  }

  // The web build this app is running, as the app states it ('1.0-<commit>'). The plugin's own
  // name for the bundle the APK shipped with is 'builtin', which matches no manifest -- so an
  // APK built from the very commit the site serves would download itself again.
  const webVersion = () => (window.NavAid && NavAid.version) || '';
  // Same commit, however short each side abbreviated it (git picks 7 or 8 characters).
  function sameBuild(a, b) {
    const sha = (v) => { const m = /-([0-9a-f]{7,40})$/i.exec(String(v || '')); return m ? m[1].toLowerCase() : ''; };
    const x = sha(a), y = sha(b);
    return !!x && !!y && (x.startsWith(y) || y.startsWith(x));
  }

  // What the App version row shows: 'current' | 'available' | 'pending' | 'unknown'.
  async function status(opts) {
    const o = opts || {};
    const p = o.plugin || plugin();
    if (!p || !embedded()) return { state: 'none' };
    if (active) return { state: 'downloading', version: active.version, pct: active.pct };
    try {
      const next = typeof p.getNextBundle === 'function' ? await p.getNextBundle() : null;
      if (next && next.id && next.status !== 'error') {
        const cur = await currentBundle(p);
        // Downloaded; the question to restart onto it waits while a position is live.
        if (!cur || cur.id !== next.id) return { state: 'pending', version: next.version || '', wait: inFlight() ? 'flight' : null };
      }
    } catch (e) { /* no pending bundle */ }
    const manifest = o.manifest || await readManifest();
    if (!manifest) return { state: 'unknown' };
    const running = await runningVersion(p);
    if (running === manifest.version || sameBuild(webVersion(), manifest.version)) {
      return { state: 'current', version: manifest.version };
    }
    // Why it has not simply downloaded on its own -- said in the row, not left as silence:
    // the automatic download waits for Wi-Fi, and for the bundled chart to finish copying.
    let wait = null;
    if (!(await onUnmeteredConnection())) wait = 'wifi';
    else {
      const tiles = window.NavAidNativeTiles;
      if (tiles && typeof tiles.bundledSeeded === 'function' && !(await tiles.bundledSeeded())) wait = 'charts';
    }
    return { state: 'available', version: manifest.version, bytes: await updateBytes(manifest), manifest, wait };
  }

  // The pilot asked for it: on mobile data too (the row asks first), and the packed chart is
  // copied now rather than waited for -- the one thing an update must not overtake.
  async function downloadNow(opts) {
    const o = opts || {};
    const tiles = window.NavAidNativeTiles;
    if (tiles && typeof tiles.seedBundled === 'function') {
      try { await tiles.seedBundled(); } catch (e) { /* the gate below says so */ }
    }
    return checkForUpdate({ ...o, force: true });
  }

  // --- Asking -----------------------------------------------------------------------------
  // A downloaded update installs at the next cold start on its own. Asking lets the pilot take
  // it now -- a reload of about two seconds that keeps the route and settings (they are stored
  // on the device, not in the bundle). Never while a position is live: recording, showing the
  // location or a connected simulator. Then the question waits until that stops, and a reload
  // can never happen in the air.
  const ASKED_KEY = 'navaid.otaAskedVersion';
  const APK_ASKED_KEY = 'navaid.apkAskedVersion';
  const GROUND_POLL_MS = 30000;
  const lsGetSafe = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const lsSetSafe = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } };
  const inFlight = () => typeof gpsPositionLive === 'function' && !!gpsPositionLive();
  function onTheGround(pollMs) {
    if (!inFlight()) return Promise.resolve();
    return new Promise((resolve) => {
      const t = setInterval(() => { if (!inFlight()) { clearInterval(t); resolve(); } }, pollMs || GROUND_POLL_MS);
    });
  }
  const ask = (title, text, ok, no) => (typeof window.askYesNo === 'function'
    ? window.askYesNo(title, text, ok, no) : Promise.resolve(false));

  // Apply the downloaded bundle now. The same pending-aware reload the startup install uses.
  async function restartNow(opts) {
    const r = await installPendingAtStartup(opts);
    if (!r.installed && typeof showToast === 'function' && r.reason !== 'no pending bundle') {
      showToast(typeof S.appUpdateFailed === 'function' ? S.appUpdateFailed(r.reason) : r.reason, { warn: true });
    }
    return r;
  }

  // --- Taking it quietly -----------------------------------------------------------------
  // Asked: "can the app load new code without restart?". Swapping scripts under a running map is
  // not safe, but the reload can come when it costs nothing: as the pilot comes back to NavAid
  // after being away a while. No question then. The gist has the switch (featureOtaQuietReload)
  // and the time (otaQuietReloadMinutes); off, the question below is asked as before.
  const quietOn = () => typeof tune === 'function' && tune('featureOtaQuietReload') === true;
  const RETURN_SETTLE_MS = 1000;
  // What a reload would interrupt or lose. '' when there is nothing.
  function busyWith() {
    if (inFlight()) return 'position live';
    if (window.NavAid.exporting) return 'exporting';
    if (window.NavAid.homeWidget && NavAid.homeWidget.opening()) return 'opening a list';     // tapped on the phone widget
    if (document.body.classList.contains('follow-me-viewing')) return 'following an aircraft';
    if (window.fpOpen || document.body.classList.contains('disclaimer-open')
      || document.querySelector('.modal-back, .sim-overlay:not(.hidden)')) return 'a window is open';
    const a = document.activeElement;
    if (a && (a.isContentEditable || a.matches('textarea, select, input:not([type="range"]):not([type="checkbox"]):not([type="button"])'))) return 'typing';
    return '';
  }
  // Something the return itself brought: a tap, a key, a picked file, a file opened from elsewhere.
  let lastTouch = 0;
  async function reloadOnReturn(awayMs, opts) {
    const o = opts || {};
    const p = o.plugin || plugin();
    if (!p || !quietOn()) return { installed: false, reason: 'off' };
    if (!(awayMs >= tune('otaQuietReloadMinutes') * 60000)) return { installed: false, reason: 'not away long enough' };
    const back = Date.now();
    await new Promise((r) => setTimeout(r, o.settleMs !== undefined ? o.settleMs : RETURN_SETTLE_MS));
    const why = document.hidden ? 'away again' : lastTouch >= back ? 'in use' : busyWith();
    if (why) return { installed: false, reason: why };
    // The route, the view and the selection come back by themselves; the undo steps are handed over.
    if (typeof flushPersist === 'function') flushPersist();
    if (typeof persistInspectorSelection === 'function') persistInspectorSelection();
    let pending = null;
    try { pending = await p.getNextBundle(); } catch (e) { /* nothing waiting */ }
    if (!pending || !pending.id) return { installed: false, reason: 'no pending bundle' };
    const hand = (steps) => { try { sessionStorage.setItem('navaid.quietReload', JSON.stringify(steps)); return true; } catch (e) { return false; } };
    if (!hand(typeof undoStack !== 'undefined' ? undoStack : [])) hand([]);     // too big: without them
    const r = await installPendingAtStartup({ plugin: p });
    if (!r.installed) { try { sessionStorage.removeItem('navaid.quietReload'); } catch (e) { /* */ } }
    return r;
  }

  // Once per version, unless the pilot just asked for the download (`always`).
  async function offerRestart(version, opts) {
    const o = opts || {};
    const v = String(version || '');
    if (!o.always && v && lsGetSafe(ASKED_KEY) === v) return false;
    await onTheGround(o.pollMs);
    lsSetSafe(ASKED_KEY, v);
    const yes = await ask(S.appUpdateReadyTitle || 'Update ready',
      typeof S.appUpdateReadyText === 'function' ? S.appUpdateReadyText(v)
        : 'A new version of NavAid has been downloaded. Restart now to use it? Your route and settings stay.',
      S.appUpdateRestart || 'Restart now', S.appUpdateLater || 'Later');
    if (yes) await restartNow(o);
    return yes;
  }

  // --- A new APK ----------------------------------------------------------------------------
  // Native changes (a plugin, a permission) cannot come over the air: they need the next APK.
  // The releases are on GitHub (android-vX.Y.Z); the installed one says its own version -- unless
  // Google Play installed it, which brings its own updates (below). When a
  // newer one is out, say so once and open its release page -- the browser downloads the APK
  // and Android's installer puts it over this one, keeping the data.
  const RELEASES = 'https://api.github.com/repos/msupino/NavigationApp/releases/latest';
  const verParts = (v) => (String(v || '').match(/\d+/g) || []).map(Number);
  function newerVersion(a, b) {
    const x = verParts(a), y = verParts(b);
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
      const d = (x[i] || 0) - (y[i] || 0);
      if (d) return d > 0;
    }
    return false;
  }
  async function latestApk() {
    try {
      const rel = await getJson(RELEASES);
      const tag = rel && typeof rel.tag_name === 'string' ? rel.tag_name : '';
      const m = /^android-v(\d+(?:\.\d+)*)$/.exec(tag);
      if (!m || rel.draft || rel.prerelease) return null;
      return { version: m[1], url: String(rel.html_url || '') };
    } catch (e) { return null; }
  }
  async function installedApkVersion() {
    const cap = window.Capacitor;
    const app = cap && cap.Plugins && cap.Plugins.App;
    if (!app || typeof app.getInfo !== 'function') return '';
    try { const i = await app.getInfo(); return (i && i.version) || ''; } catch (e) { return ''; }
  }
  // Who installed this app (InstallSource, a native plugin from the Play-era APK on). Google Play
  // is 'com.android.vending'. '' when unknown -- an older APK without the plugin -- which keeps
  // the GitHub check as it was for the APKs that were installed from GitHub.
  async function installerPackage() {
    const cap = window.Capacitor;
    const src = cap && cap.Plugins && cap.Plugins.InstallSource;
    if (!src || typeof src.get !== 'function') return '';
    try { const r = await src.get(); return (r && typeof r.installer === 'string') ? r.installer : ''; } catch (e) { return ''; }
  }
  const PLAY_INSTALLER = 'com.android.vending';
  function openOutside(url) {
    // Capacitor hands a navigation to another host to the system (ACTION_VIEW): the browser
    // opens the release page and downloads the APK from there.
    window.location.href = url;
  }
  async function checkForNewApk(opts) {
    const o = opts || {};
    const cap = window.Capacitor;
    const android = cap && typeof cap.getPlatform === 'function' && cap.getPlatform() === 'android';
    if (!o.force && !(android && cap.isNativePlatform && cap.isNativePlatform())) return { offered: false, reason: 'not the Android app' };
    // From Google Play, updates come through Play: never send its users to a GitHub APK (Play's
    // policy forbids updating outside it, and a differently signed APK would not install anyway).
    if ((o.installer !== undefined ? o.installer : await installerPackage()) === PLAY_INSTALLER) {
      return { offered: false, reason: 'installed from Google Play' };
    }
    const installed = o.installed || await installedApkVersion();
    const latest = o.latest || await latestApk();
    if (!installed || !latest || !/^https:\/\/github\.com\//.test(latest.url)) return { offered: false, reason: 'unknown' };
    if (!newerVersion(latest.version, installed)) return { offered: false, reason: 'up to date' };
    if (lsGetSafe(APK_ASKED_KEY) === latest.version) return { offered: false, reason: 'asked already' };
    await onTheGround(o.pollMs);
    lsSetSafe(APK_ASKED_KEY, latest.version);
    const yes = await ask(typeof S.apkUpdateTitle === 'function' ? S.apkUpdateTitle(latest.version) : 'NavAid ' + latest.version + ' is available',
      S.apkUpdateText || 'A new version of the app is out. Download it and install it over this one: your routes and settings stay. Do not uninstall first.',
      S.apkUpdateDownload || 'Download', S.appUpdateLater || 'Later');
    if (yes) (o.open || openOutside)(latest.url);
    return { offered: true, accepted: yes, version: latest.version };
  }

  // --- Google Play in-app update (flexible) -------------------------------------------------
  // Installed from Play, the next build arrives through Play, not a GitHub APK. Play's flexible
  // flow downloads it in the background and keeps the app usable; NavAid then asks to restart
  // onto it -- once per available version, and never while a position is live. The gist can turn
  // it off with featurePlayInAppUpdate. Uses @capawesome/capacitor-app-update (Android only; on
  // other platforms the plugin reports no update, so the installer check alone gates it).
  const PLAY_UPDATE_ASKED_KEY = 'navaid.playUpdateAskedVersion';
  const UPDATE_AVAILABLE = 2;     // AppUpdateAvailability.UPDATE_AVAILABLE
  const UPDATE_IN_PROGRESS = 3;   // ...DEVELOPER_TRIGGERED_UPDATE_IN_PROGRESS: started from here before
  const FETCHING = [1, 2, 3];     // AppUpdateInstallStatus PENDING, DOWNLOADING, INSTALLING
  const RESULT_OK = 0;            // AppUpdateResultCode.OK -- user accepted and the download finished
  const playFeatureOn = () => typeof tune !== 'function' || tune('featurePlayInAppUpdate') !== false;
  function appUpdatePlugin() {
    const cap = window.Capacitor;
    return (cap && cap.Plugins && cap.Plugins.AppUpdate) || null;
  }
  async function checkForPlayUpdate(opts) {
    const o = opts || {};
    const cap = window.Capacitor;
    const android = cap && typeof cap.getPlatform === 'function' && cap.getPlatform() === 'android';
    if (!o.force && !(android && cap.isNativePlatform && cap.isNativePlatform())) return { offered: false, reason: 'not the Android app' };
    if (!playFeatureOn()) return { offered: false, reason: 'disabled' };
    if ((o.installer !== undefined ? o.installer : await installerPackage()) !== PLAY_INSTALLER) {
      return { offered: false, reason: 'not Google Play' };
    }
    const plugin = o.plugin || appUpdatePlugin();
    if (!plugin || typeof plugin.getAppUpdateInfo !== 'function') return { offered: false, reason: 'no plugin' };
    let info;
    try { info = await plugin.getAppUpdateInfo(); } catch (e) { return { offered: false, reason: 'no info' }; }
    if (!info || (info.updateAvailability !== UPDATE_AVAILABLE && info.updateAvailability !== UPDATE_IN_PROGRESS)) return { offered: false, reason: 'up to date' };
    // From here on the answer carries `version`: Play has a newer one, whatever comes of it.
    const version = String(info.availableVersionCode || '');
    if (FETCHING.includes(Number(info.installStatus))) return { offered: false, reason: 'in progress', version, onItsWay: true };
    // Fetched before and left for later: Play puts it in when it sees fit.
    if (info.updateAvailability === UPDATE_IN_PROGRESS) return { offered: false, reason: 'asked already', version };
    if (!info.flexibleUpdateAllowed) return { offered: false, reason: 'flexible not allowed', version };
    if (version && lsGetSafe(PLAY_UPDATE_ASKED_KEY) === version) return { offered: false, reason: 'asked already', version };
    // Not in the air: Play's consent sheet and the restart both wait for the ground.
    await onTheGround(o.pollMs);
    lsSetSafe(PLAY_UPDATE_ASKED_KEY, version);
    let res;
    try { res = await plugin.startFlexibleUpdate(); } catch (e) { return { offered: true, accepted: false, reason: 'start failed', version }; }
    if (!res || res.code !== RESULT_OK) return { offered: true, accepted: false, reason: 'declined', version };
    const yes = await ask(S.playUpdateReadyTitle || 'Update downloaded',
      typeof S.playUpdateReadyText === 'function' ? S.playUpdateReadyText(version)
        : 'A new version of NavAid has been downloaded from Google Play. Restart now to use it? Your route and settings stay.',
      S.appUpdateRestart || 'Restart now', S.appUpdateLater || 'Later');
    if (yes) { try { await plugin.completeFlexibleUpdate(); } catch (e) { /* Play will finish it on next cold start */ } }
    return { offered: true, accepted: yes, version, onItsWay: true };
  }

  // The automatic look for something newer. Installed from Google Play, Play comes first: its version
  // brings the web app along, so downloading that over the air as well meant two downloads and two
  // restarts (reported: "if there is a new play store version, it still downloads and offers to
  // restart"). Play's on its way: nothing more this time. Play's declined, or asked before: the web
  // app is still kept fresh, but with no question -- it goes in at the next start.
  // Everywhere else: the web app, and only with nothing new there, the APK (when `apkToo`).
  async function autoCheck(opts) {
    const o = opts || {};
    const installer = o.installer !== undefined ? o.installer : await installerPackage();
    let quiet = false;
    if (installer === PLAY_INSTALLER) {
      const play = await checkForPlayUpdate({ installer, pollMs: o.pollMs });
      if (play.onItsWay) return { play };
      quiet = !!play.version;
    }
    const web = await checkForUpdate({ plugin: o.plugin });
    // Downloaded now, or earlier and still waiting: it goes in when the pilot comes back to the app
    // (reloadOnReturn), or with that switched off, on a question (once per version).
    if (web && (web.updated || web.pending)) {
      quiet = quiet || quietOn();
      if (!quiet) await offerRestart(web.version || '', { plugin: o.plugin, pollMs: o.pollMs });
      return { web, quiet };
    }
    // One question at a time, never both.
    if (o.apkToo && installer !== PLAY_INSTALLER) return { web, apk: await checkForNewApk({ installer }) };
    return { web };
  }

  window.NavAid = window.NavAid || {};
  NavAid.ota = {
    autoCheck, reloadOnReturn, busyWith,
    notifyReady, checkForUpdate, readManifest, appIsUp, installPendingAtStartup, MANIFEST,
    status, downloadNow, downloading, onUnmeteredConnection, sameBuild, updateBytes,
    restartNow, offerRestart, checkForNewApk, checkForPlayUpdate, newerVersion,
  };

  async function boot() {
    const p = plugin();
    if (!p) return;
    // First, because a reload during startup is the cheapest reload there is. If it installs,
    // the app comes back on the new bundle and runs this again with nothing pending.
    const installed = await installPendingAtStartup({ plugin: p });
    if (installed.installed) return;
    // This bundle is the one running, so it is the one to vouch for -- once it has actually
    // come up. A launch that reaches here having installed nothing and never becomes usable
    // says nothing, and the plugin puts the previous bundle back.
    const ok = await notifyReady({ plugin: p });
    if (ok) clearAttempt();          // this bundle works: let a later one be tried once too
    // Only then look for a newer one, and not while the chart is still being drawn.
    let lastCheck = 0;
    let checking = null;               // one check at a time; a second request joins it
    const check = (apkToo) => {
      if (checking) return checking;
      lastCheck = Date.now();
      checking = autoCheck({ plugin: p, apkToo }).catch(() => {}).finally(() => {
        checking = null;
        // Settings -> App version shows what it is waiting for: say it again now.
        if (window.NavAid && NavAid.appUpdate && typeof NavAid.appUpdate.refresh === 'function') NavAid.appUpdate.refresh();
      });
      return checking;
    };
    setTimeout(() => check(true), 15000);
    // Once at start was all it did: an app started away from Wi-Fi -- the normal case before a
    // flight -- never looked again until the next restart. Look again when Wi-Fi comes back,
    // and when the app comes back to the screen after a while.
    const net = window.Capacitor && Capacitor.Plugins && Capacitor.Plugins.Network;
    if (net && typeof net.addListener === 'function') {
      try {
        // Every time Wi-Fi comes on, however soon after the start-up check: a pilot who opens the
        // app and then joins the Wi-Fi a minute later was skipped by a 60 s guard, and nothing
        // looked again for half an hour. The single-flight above keeps it to one at a time.
        net.addListener('networkStatusChange', (s) => {
          if (s && s.connected && s.connectionType === 'wifi') check(false);
          else if (window.NavAid && NavAid.appUpdate && typeof NavAid.appUpdate.refresh === 'function') NavAid.appUpdate.refresh();
        });
      } catch (e) { /* no listener: the checks below still run */ }
    }
    const touched = () => { lastTouch = Date.now(); };
    for (const k of ['pointerdown', 'keydown', 'change']) document.addEventListener(k, touched, true);
    try { Capacitor.Plugins.App.addListener('appUrlOpen', touched); } catch (e) { /* no plugin */ }
    let hiddenAt = 0;
    document.addEventListener('visibilitychange', async () => {
      if (document.hidden) { hiddenAt = Date.now(); return; }
      const away = hiddenAt ? Date.now() - hiddenAt : 0;
      hiddenAt = 0;
      if (away && (await reloadOnReturn(away, { plugin: p })).installed) return;
      if (Date.now() - lastCheck > 30 * 60000) check(false);
    });
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'complete') boot();
    else window.addEventListener('load', () => boot());
  }
}());
