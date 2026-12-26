// @ts-check
// The iPhone app's code changes only through the App Store (App Review 2.5.2); its data need not.
// Asked: "no way for iphone to get new files on start?". mobile/shell/data-refresh.js fetches the
// data files that changed since the app was built, checks them, and the next start reads them.
const { test, expect } = require('./_setup');
const { createHash } = require('crypto');
const { readFileSync, existsSync } = require('fs');
const { join } = require('path');
const { pathToFileURL } = require('url');

const root = join(__dirname, '..');
const read = (p) => readFileSync(join(root, p), 'utf8');
const forms = JSON.parse(read('docs/data/refresh.json'));
const sha = (t) => createHash('sha256').update(t).digest('hex');
const BUILT = '2026-12-01T00:00:00.000Z', LATER = '2026-12-26T00:00:00.000Z';
const NEW_VOR = JSON.stringify({ marker: 'new', stations: [] });

// The site as the app finds it: `files` differ from the app's own; `over` spoils the list.
async function site(page, { files = { 'vor.json': NEW_VOR }, builtAt = LATER, form = {}, list = {}, platform = 'ios' } = {}) {
  const asked = [];
  const live = { 'refresh.json': JSON.stringify({ files: Object.assign({}, forms.files, form) }), ...files };
  await page.addInitScript((p) => { window.Capacitor = window.Capacitor || { getPlatform: () => p, isNativePlatform: () => false, Plugins: {} }; }, platform);
  await page.addInitScript({ path: join(root, 'mobile/shell/data-refresh.js') });
  await page.unroute('**/bundle-manifest.json').catch(() => {});
  await page.route('**/bundle-manifest.json', (r) => r.fulfill({ json: { builtAt: BUILT,
    hashes: Object.fromEntries(Object.keys(forms.files).map((n) => ['data/' + n, sha(read('docs/data/' + n))])) } }));
  const names = Object.keys(forms.files);
  await page.route(/^https:\/\/navaid\.supino\.org\/(ota|data)\//, (r) => {
    const u = r.request().url(); asked.push(u.replace('https://navaid.supino.org/', ''));
    if (u.endsWith('/ota/manifest.json')) {
      const all = Object.fromEntries(names.map((n) => [n, sha(read('docs/data/' + n))]));
      for (const [n, t] of Object.entries(live)) all[n] = sha(t);
      Object.assign(all, list);
      return r.fulfill({ json: { builtAt, files: Object.entries(all).map(([n, h]) => ({ file_name: 'data/' + n, file_hash: h })) } });
    }
    const n = u.split('/').pop() || '';
    return live[n] !== undefined ? r.fulfill({ contentType: 'application/json', body: live[n] }) : r.fulfill({ status: 404 });
  });
  await page.goto('?lang=en&nogist');
  return asked;
}
const refresh = (page) => page.evaluate(() => /** @type {any} */ (window).NavAidData.refresh());
const vor = (page) => page.evaluate(() => fetch('data/vor.json?v=2').then((r) => r.json()).then((d) => d.marker || 'own'));

test('a changed file is fetched, used from the next start, and only that one', async ({ page }) => {
  const asked = await site(page);
  expect(await refresh(page)).toBe('ready for the next start: vor.json');
  expect(asked).toEqual(['ota/manifest.json', 'data/refresh.json', 'data/vor.json']);
  expect(await vor(page)).toBe('own');                       // never under a session
  await page.reload();
  expect(await vor(page)).toBe('new');
  expect(await page.evaluate(() => fetch('data/airspace.json').then((r) => r.json()).then((d) => d.areas.length))).toBeGreaterThan(90);
  asked.length = 0;
  expect(await refresh(page)).toBe('current');
  expect(asked).toEqual(['ota/manifest.json']);
});

test('all of one deploy or nothing: a damaged file leaves what was there', async ({ page }) => {
  await site(page, { files: { 'vor.json': NEW_VOR, 'commfail.json': '{"new":1}' }, list: { 'commfail.json': 'f'.repeat(64) } });
  expect(await refresh(page)).toContain('commfail.json: not the file the site lists');
  await page.reload();
  expect(await vor(page)).toBe('own');
});

test('a file that does not parse is refused', async ({ page }) => {
  await site(page, { files: { 'vor.json': '{"half":' } });
  expect(await refresh(page)).toContain('failed');
  await page.reload();
  expect(await vor(page)).toBe('own');
});

test('a form this app does not know keeps its own copy', async ({ page }) => {
  await site(page, { form: { 'vor.json': 2 } });
  expect(await refresh(page)).toBe('nothing changed');
  await page.reload();
  expect(await vor(page)).toBe('own');
});

test('a list older than the app changes nothing', async ({ page }) => {
  await site(page, { builtAt: '2026-11-01T00:00:00.000Z' });
  expect(await refresh(page)).toBe('the app is newer');
});

test('a new release of the app goes back to its own files', async ({ page }) => {
  await site(page);
  await refresh(page);
  await page.route('**/bundle-manifest.json', (r) => r.fulfill({ json: { builtAt: '2027-01-15T00:00:00.000Z', hashes: {} } }));
  await page.reload();
  expect(await vor(page)).toBe('own');
  expect(await page.evaluate(() => /** @type {any} */ (window).NavAidData.inUse())).toBeNull();
});

test('switched off in the gist: the fetched files go', async ({ page }) => {
  await site(page);
  await refresh(page);
  await page.waitForFunction(() => typeof setTune === 'function');
  await page.evaluate(() => setTune('featureDataRefresh', false));
  expect(await refresh(page)).toBe('off');
  await page.reload();
  expect(await vor(page)).toBe('own');
});

test('Android and the website are left alone', async ({ page }) => {
  await site(page, { platform: 'android' });
  expect(await page.evaluate(() => 'NavAidData' in window)).toBe(false);
});

test('the bundle carries it, before the app\'s own scripts', async () => {
  const bundle = await import(pathToFileURL(join(root, 'mobile/scripts/bundle-web.mjs')).href);
  const html = bundle.embeddedIndex(read('docs/index.html'));
  const at = html.indexOf('<script src="data-refresh.js">');
  expect(at).toBeGreaterThan(html.indexOf('window.__navaidEmbedded = true'));
  expect(at).toBeLessThan(html.indexOf('app/core.js'));
  expect(bundle.LEAVE_ON_THE_SERVER.join()).not.toMatch(/refresh|data-refresh/);
  expect(read('docs/index.html')).not.toContain('data-refresh.js');
});

// What the apps out there read in each file. A field missing here means one of them would break on
// the new file: give the file its next number in docs/data/refresh.json, and its new fields here.
const PROMISED = require('./fixtures/data-forms.json');
/** @param {any} v @param {string} path @param {Set<string>} out */
function fields(v, path, out, depth = 0) {
  if (depth > 4 || !v || typeof v !== 'object') return out;
  if (Array.isArray(v)) {
    const rows = v.filter((x) => x && typeof x === 'object' && !Array.isArray(x));
    if (!rows.length) return out;
    const all = rows.map((x) => fields(x, path + '[]', new Set(), depth + 1));
    for (const f of all[0]) if (all.every((s) => s.has(f))) out.add(f);       // in every record
    return out;
  }
  const keys = Object.keys(v);
  // A map of records (codes for keys): its records' common fields, not the codes.
  if (keys.length && keys.filter((k) => /^[A-Z][A-Z0-9_-]{2,}$/.test(k)).length > keys.length / 2) return fields(Object.values(v).flat(), path + '{}', out, depth);
  for (const k of keys) { out.add(path + '.' + k); fields(v[k], path + '.' + k, out, depth + 1); }
  return out;
}
test('each file still has the fields its form promises', () => {
  for (const [name, form] of Object.entries(forms.files)) {
    expect(existsSync(join(root, 'docs/data', name)), name).toBe(true);
    const now = [...fields(JSON.parse(read('docs/data/' + name)), '', new Set())].sort();
    if (process.env.WRITE_FORMS) { PROMISED[name] = { form, fields: now }; continue; }
    expect(PROMISED[name].form, name).toBe(form);
    expect(PROMISED[name].fields.filter((f) => !now.includes(f)), name + ': fields gone').toEqual([]);
  }
  if (process.env.WRITE_FORMS) require('fs').writeFileSync(join(__dirname, 'fixtures/data-forms.json'), JSON.stringify(PROMISED, null, 1) + '\n');
});
