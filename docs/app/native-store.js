// A native copy of everything NavAid keeps (every navaid.* key), in the installed app only.
//
// Routes, the saved-route library, the aircraft and every setting live in the web view's
// localStorage, which iOS may clear when the phone runs short of space -- and a pilot would find
// the app empty with no warning. So the app also keeps one snapshot of those keys in native
// storage (@capacitor/preferences: UserDefaults / SharedPreferences), which the system does not
// evict. Saved every SAVE_MS when something changed, and at once when the app goes to the
// background.
//
// Restore: a marker key goes into localStorage with the first snapshot. A launch that finds a
// snapshot but no marker means the web storage was wiped under the app: the snapshot is written
// back and the app reloads once, as it was. Clear store (Settings > Storage) forgets the
// snapshot too, so a deliberate wipe stays wiped. The web build has no native storage and does
// nothing here.
(function () {
  const SNAPSHOT_KEY = 'navaid.nativeSnapshot';      // in native storage, not in localStorage
  const MARKER = 'navaid.nativeStore';               // in localStorage: '1' once a snapshot exists
  const SAVE_MS = 15000;
  // Copies of remote data, refetched on every load: not worth keeping twice.
  const SKIP = /^navaid\.(gistCache)$/;

  const prefs = () => {
    const C = window.Capacitor;
    return (C && typeof C.isNativePlatform === 'function' && C.isNativePlatform() && C.Plugins && C.Plugins.Preferences) || null;
  };

  function collect() {
    const values = {};
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.indexOf('navaid.') === 0 && k !== MARKER && !SKIP.test(k)) values[k] = localStorage.getItem(k);
      }
    } catch (e) { /* storage unavailable */ }
    return values;
  }

  let last = null;          // the JSON last written, to skip unchanged saves
  let ready = false;        // true once the restore check has run (never save before it)
  async function save() {
    const p = prefs();
    if (!p || !ready || window.__clearingStore) return false;
    const json = JSON.stringify(collect());
    if (json === last) return false;
    try {
      await p.set({ key: SNAPSHOT_KEY, value: JSON.stringify({ v: 1, at: Date.now(), values: JSON.parse(json) }) });
      last = json;
      try { localStorage.setItem(MARKER, '1'); } catch (e) { /* storage unavailable */ }
      return true;
    } catch (e) { return false; }
  }

  // Returns 'restored' (and reloads), 'kept' or 'none'.
  async function start() {
    const p = prefs();
    if (!p) return 'none';
    let snap = null;
    try {
      const r = await p.get({ key: SNAPSHOT_KEY });
      const o = r && r.value ? JSON.parse(r.value) : null;
      if (o && o.v === 1 && o.values && typeof o.values === 'object') snap = o;
    } catch (e) { snap = null; }
    let marker = null;
    try { marker = localStorage.getItem(MARKER); } catch (e) { marker = null; }
    if (snap && !marker && Object.keys(snap.values).length) {
      try {
        for (const [k, v] of Object.entries(snap.values)) {
          if (k.indexOf('navaid.') === 0 && typeof v === 'string') localStorage.setItem(k, v);
        }
        localStorage.setItem(MARKER, '1');
      } catch (e) { /* full: keep what fitted */ }
      if (!window.__navaidNoReload) location.reload();
      return 'restored';
    }
    ready = true;
    await save();
    return snap ? 'kept' : 'none';
  }

  // Clear store: the snapshot goes too, or the next launch would bring everything back.
  async function forget() {
    const p = prefs();
    last = null;
    if (!p) return;
    try { await p.remove({ key: SNAPSHOT_KEY }); } catch (e) { /* gone */ }
  }

  const started = start();
  setInterval(save, SAVE_MS);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') save(); });
  window.addEventListener('pagehide', () => { save(); });

  // Its own global: it loads before core.js, which starts window.NavAid afresh.
  window.NavAidNativeStore = { save, forget, started, collect, SNAPSHOT_KEY, MARKER };
})();
