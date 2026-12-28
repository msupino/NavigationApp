// Newer DATA for the iPhone app between App Store releases: airspace, airfields, the route graphs.
//
// Apple reviews the code and the app runs only that (App Review 2.5.2, #3293). These files are not
// code: JSON the app parses, the way it already reads the NOTAMs, the weather and the gist. So when
// the CAA changes an area, the iPhone need not wait for a release.
//
// On a start with a connection the app compares the site's list of files (the one the deploy
// publishes at /ota/manifest.json) with the one it was built with, and fetches those that changed.
// Each is kept only when its SHA-256 matches and it parses, and all of one deploy go in together or
// none do. The NEXT start reads them in place of the built-in copies: a session never changes data
// under a route. Never used: a file whose form this app does not know (docs/data/refresh.json), or a
// set older than the app itself. With anything wrong, the built-in copy is what loads.
//
// Embedded iOS builds only: bundle-web.mjs puts this script in their index.html; Android updates
// itself (docs/app/ota.js) and the website is always current.
(function () {
  const cap = window.Capacitor;
  if (!(cap && typeof cap.getPlatform === 'function' && cap.getPlatform() === 'ios')) return;
  const SITE = 'https://navaid.supino.org/';
  const FIRST_CHECK_MS = 10000, AGAIN_MS = 6 * 3600 * 1000, STORE_WAIT_MS = 2500;
  const realFetch = window.fetch.bind(window);

  // --- the store: one record, the whole set ------------------------------------------------
  function db(mode, run) {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open('navaid-data', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('set');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const tx = open.result.transaction('set', mode), req = run(tx.objectStore('set'));
        tx.oncomplete = () => { open.result.close(); resolve(req.result); };
        tx.onerror = tx.onabort = () => { open.result.close(); reject(tx.error); };
      };
    });
  }
  const load = () => db('readonly', (s) => s.get('now'));
  const save = (set) => db('readwrite', (s) => s.put(set, 'now'));
  const drop = () => db('readwrite', (s) => s.delete('now'));

  const own = async (path) => {
    const r = await realFetch(path);
    if (!r.ok) throw new Error(path + ': HTTP ' + r.status);
    return r.json();
  };
  let builtIn = null;            // { builtAt, hashes, forms } of this app
  const app = () => (builtIn = builtIn || Promise.all([own('bundle-manifest.json'), own('data/refresh.json')])
    .then(([b, f]) => ({ builtAt: b.builtAt, hashes: b.hashes, forms: f.files }))
    .catch((e) => { builtIn = null; throw e; }));

  // --- this session's set, settled once at the start ---------------------------------------
  const chosen = (async () => {
    const set = await load();
    if (!set) return null;
    const a = await app();
    const fits = Date.parse(set.builtAt) > Date.parse(a.builtAt)
      && Object.keys(set.files).every((n) => a.forms[n] === set.files[n].form);
    if (!fits) { await drop(); return null; }        // a newer app: its own copies are the newer ones
    return set;
  })().catch(() => null);
  // The app does not wait for a store that will not open.
  const inUse = Promise.race([chosen, new Promise((r) => setTimeout(() => r(null), STORE_WAIT_MS))]);

  const base = new URL('data/', document.baseURI).href;
  function dataName(input, init) {
    if (init && init.method && String(init.method).toUpperCase() !== 'GET') return '';
    if (typeof input !== 'string' && !(input instanceof URL)) return '';
    let u;
    try { u = new URL(String(input), document.baseURI); } catch (e) { return ''; }
    const href = u.href.split(/[?#]/)[0];
    const name = href.indexOf(base) === 0 ? href.slice(base.length) : '';
    return /^[a-z0-9-]+\.json$/.test(name) && name !== 'refresh.json' ? name : '';
  }
  window.fetch = function (input, init) {
    const name = dataName(input, init);
    if (!name) return realFetch(input, init);
    return inUse.then((set) => (set && set.files[name]
      ? new Response(set.files[name].text, { status: 200, headers: { 'Content-Type': 'application/json' } })
      : realFetch(input, init)));
  };

  // --- looking for newer ones ----------------------------------------------------------------
  async function sha256(bytes) {
    const d = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
  }
  async function verified(name, hash) {
    const r = await realFetch(SITE + 'data/' + name, { cache: 'no-store' });
    if (!r.ok) throw new Error(name + ': HTTP ' + r.status);
    const bytes = await r.arrayBuffer();
    if (await sha256(bytes) !== hash) throw new Error(name + ': not the file the site lists');
    const text = new TextDecoder().decode(bytes);
    JSON.parse(text);
    return text;
  }
  async function look() {
    if (typeof window.tune === 'function' && window.tune('featureDataRefresh') === false) { await drop(); return 'off'; }
    const a = await app();
    const r = await realFetch(SITE + 'ota/manifest.json', { cache: 'no-store' });
    if (!r.ok) throw new Error('list: HTTP ' + r.status);
    const live = await r.json();
    if (!(Date.parse(live.builtAt) > Date.parse(a.builtAt))) return 'the app is newer';
    const have = await load();
    if (have && have.builtAt === live.builtAt) return 'current';
    if (have && Date.parse(have.builtAt) > Date.parse(live.builtAt)) return 'an older list';
    const hashes = {};
    for (const f of live.files || []) if (f.file_name.indexOf('data/') === 0) hashes[f.file_name.slice(5)] = f.file_hash;
    if (!hashes['refresh.json']) return 'no list of data files';
    const forms = JSON.parse(await verified('refresh.json', hashes['refresh.json'])).files;
    const files = {};
    for (const name of Object.keys(a.forms)) {
      const hash = hashes[name];
      if (!hash || forms[name] !== a.forms[name] || hash === a.hashes['data/' + name]) continue;
      const old = have && have.files[name];
      files[name] = { hash, form: forms[name], text: old && old.hash === hash ? old.text : await verified(name, hash) };
    }
    const n = Object.keys(files).length;
    if (n) await save({ builtAt: live.builtAt, files }); else if (have) await drop();
    return n ? 'ready for the next start: ' + Object.keys(files).join(', ') : 'nothing changed';
  }
  let looking = null, lastOk = 0;
  function refresh() {
    looking = looking || look().then((r) => { lastOk = Date.now(); state.last = r; return r; },
      (e) => { state.last = 'failed: ' + ((e && e.message) || e); return state.last; }).finally(() => { looking = null; });
    return looking;
  }
  const state = window.NavAidData = { refresh, last: '', inUse: () => inUse.then((s) => (s ? { builtAt: s.builtAt, files: Object.keys(s.files) } : null)) };
  const due = () => { if (!document.hidden && Date.now() - lastOk > AGAIN_MS) refresh(); };
  window.addEventListener('load', () => setTimeout(due, FIRST_CHECK_MS));
  window.addEventListener('online', due);
  document.addEventListener('visibilitychange', due);
}());
