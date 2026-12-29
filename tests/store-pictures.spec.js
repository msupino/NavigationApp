// @ts-check
// The store screenshots: checked before anything is written, then put in place of the old ones on the
// App Store and Google Play (mobile/scripts/store-pictures.mjs), against fakes of both.
const { test, expect } = require('./_setup');
const fs = require('fs');
const os = require('os');
const path = require('path');
const SCRIPTS = path.join(__dirname, '..', 'mobile', 'scripts');
const load = () => import(path.join(SCRIPTS, 'store-pictures.mjs'));

// Only what the check reads of a PNG: its size and colour type (2 = no transparency).
function png(w, h, colour = 2) {
  const b = Buffer.alloc(40); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); b[25] = colour; b[39] = Math.random() * 256;
  return b;
}
function folder(kinds, n = 6, make = png) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-pics-'));
  for (const k of kinds) for (const lang of ['en', 'he']) {
    fs.mkdirSync(path.join(dir, k.dir, lang), { recursive: true });
    for (let i = 1; i <= n; i++) fs.writeFileSync(path.join(dir, k.dir, lang, `${i}-${lang}.png`), make(k.px[0], k.px[1]));
  }
  return dir;
}

// One set a kind and language, its pictures in order; ten at most, as Apple has it.
function fakeApple(sets) {
  const s = { sets, shots: {}, n: 0, puts: 0, max: 0 };
  s.api = async (method, url, body) => {
    const [, kind, id, rel] = url.split('?')[0].match(/^\/v1\/(\w+)(?:\/([\w-]+))?(?:\/(\w+))?$/);
    if (method === 'GET' && rel === 'appScreenshotSets') return { data: s.sets.filter((x) => x.loc === id).map((x) => ({ id: x.id, attributes: { screenshotDisplayType: x.kind } })) };
    if (method === 'GET' && rel === 'appScreenshots') return { data: s.sets.find((x) => x.id === id).shots.map((x) => ({ id: x, attributes: { fileName: x } })) };
    if (method === 'POST' && kind === 'appScreenshotSets') {
      // One watch size a version, as Apple answered on Dec 28.
      const want = body.data.attributes.screenshotDisplayType;
      if (/WATCH/.test(want) && s.sets.some((y) => /WATCH/.test(y.kind) && y.kind !== want)) throw new Error('HTTP 409: a different Apple Watch device type in the same version');
      const x = { id: 'S' + (++s.n), loc: body.data.relationships.appStoreVersionLocalization.data.id, kind: body.data.attributes.screenshotDisplayType, shots: [] };
      s.sets.push(x); return { data: { id: x.id } };
    }
    if (method === 'POST' && kind === 'appScreenshots') {
      const x = s.sets.find((y) => y.id === body.data.relationships.appScreenshotSet.data.id), sid = 'N' + (++s.n);
      x.shots.push(sid); s.max = Math.max(s.max, x.shots.length); s.shots[sid] = { name: body.data.attributes.fileName };
      const size = body.data.attributes.fileSize;
      return { data: { id: sid, attributes: { uploadOperations: [{ offset: 0, length: 10 }, { offset: 10, length: size - 10 }] } } };
    }
    if (method === 'PATCH' && kind === 'appScreenshots') { expect(body.data.attributes.sourceFileChecksum).toMatch(/^[0-9a-f]{32}$/); s.shots[id].up = true; return null; }
    if (method === 'GET' && kind === 'appScreenshots') return { data: { attributes: { assetDeliveryState: s.refuse ? { state: 'FAILED', errors: [{ code: 'BAD' }] } : { state: 'COMPLETE' } } } };
    if (method === 'DELETE' && kind === 'appScreenshots') { for (const x of s.sets) x.shots = x.shots.filter((y) => y !== id); return null; }
    if (method === 'DELETE' && kind === 'appScreenshotSets') { s.sets = s.sets.filter((x) => x.id !== id); return null; }
    throw new Error(`unexpected ${method} ${url}`);
  };
  return s;
}
const LOCS = [{ id: 'en', attributes: { locale: 'en-US' } }, { id: 'he', attributes: { locale: 'he' } }];

test('App Store: new pictures in order replace the old, in each language, and the old small-phone set goes', async () => {
  const m = await load();
  const sets = m.applePictures(folder(m.APPLE));
  const asc = fakeApple([
    { id: 'A', loc: 'en', kind: 'APP_IPHONE_67', shots: ['o1', 'o2', 'o3', 'o4', 'o5'] },
    { id: 'B', loc: 'en', kind: 'APP_IPHONE_61', shots: ['p1'] },
    { id: 'C', loc: 'en', kind: 'APP_DESKTOP', shots: ['d1'] },
    { id: 'D', loc: 'he', kind: 'APP_WATCH_SERIES_7', shots: ['w1'] },
  ]);
  await m.appleUpload({ api: asc.api, locs: LOCS, sets, put: async () => { asc.puts++; }, wait: 0, log: () => {} });
  const at = (loc, kind) => asc.sets.filter((x) => x.loc === loc && x.kind === kind);
  for (const loc of ['en', 'he']) for (const k of ['APP_IPHONE_67', 'APP_IPAD_PRO_3GEN_129', 'APP_WATCH_ULTRA']) {
    expect(at(loc, k)).toHaveLength(1);
    expect(at(loc, k)[0].shots.map((x) => asc.shots[x].name)).toEqual([1, 2, 3, 4, 5, 6].map((i) => `${i}-${loc}.png`));
  }
  expect(at('en', 'APP_IPHONE_61')).toEqual([]);
  expect(at('he', 'APP_WATCH_SERIES_7')).toEqual([]);
  expect(at('en', 'APP_DESKTOP')[0].shots).toEqual(['d1']);
  expect(asc.max).toBeLessThanOrEqual(10);
  expect(asc.puts).toBe(2 * 3 * 6 * 2);       // every picture in the parts Apple asked for
});

test('App Store: a picture Apple refuses stops it, with the old ones still there', async () => {
  const m = await load();
  const asc = fakeApple([{ id: 'A', loc: 'en', kind: 'APP_IPHONE_67', shots: ['o1', 'o2'] }]);
  asc.refuse = true;
  const sets = m.applePictures(folder([m.APPLE[0]]));
  await expect(m.appleUpload({ api: asc.api, locs: [LOCS[0]], sets, put: async () => {}, wait: 0, log: () => {} })).rejects.toThrow(/refused iphone\/en\/1-en.png: BAD/);
  expect(asc.sets[0].shots).toEqual(expect.arrayContaining(['o1', 'o2']));
});

test('a wrong size, transparency or a missing language is refused before anything is written', async () => {
  const m = await load();
  expect(() => m.playPictures(folder([m.PLAY[0]], 3, (w, h) => png(w, h + 1)))).toThrow(/android-phone\/en\/1-en.png is 1200x2401, not 1200x2400/);
  expect(() => m.playPictures(folder([m.PLAY[3]], 3, (w, h) => png(w, h, 6)))).toThrow(/transparency/);
  expect(() => m.playPictures(folder([m.PLAY[0]], 9))).toThrow(/9 pictures/);
  expect(() => m.applePictures(folder([m.PLAY[0]]))).toThrow(/No pictures/);
});

test('an alpha channel nothing uses is dropped with the pixels kept; a see-through pixel is refused', async ({ page }) => {
  const m = await load();
  // A real picture from the browser: every row filter an encoder picks, solid or with one clear pixel.
  const shot = (clear) => page.evaluate((c) => {
    const el = document.createElement('canvas'); el.width = 422; el.height = 514;
    const x = el.getContext('2d'), g = x.createLinearGradient(0, 0, 422, 514);
    g.addColorStop(0, '#103050'); g.addColorStop(1, '#f0c040'); x.fillStyle = g; x.fillRect(0, 0, 422, 514);
    x.fillStyle = '#fff'; x.font = '40px sans-serif'; x.fillText('NATANYA 4.5', 40, 200);
    if (c) x.clearRect(5, 5, 1, 1);
    return el.toDataURL('image/png').split(',')[1];
  }, clear).then((b) => Buffer.from(b, 'base64'));
  const pixels = (png) => page.evaluate(async (b) => {
    const i = new Image(); i.src = 'data:image/png;base64,' + b; await i.decode();
    const el = document.createElement('canvas'); el.width = i.width; el.height = i.height;
    const x = el.getContext('2d'); x.drawImage(i, 0, 0);
    const h = await crypto.subtle.digest('SHA-256', x.getImageData(0, 0, i.width, i.height).data);
    return i.width + 'x' + i.height + ' ' + [...new Uint8Array(h)].join();
  }, png.toString('base64'));
  await page.goto('?lang=en&nogist');
  const solid = await shot(false);
  expect(solid[25]).toBe(6);
  const [set] = m.applePictures(folder([m.APPLE[2]], 2, () => solid));
  expect(set.en[0].bytes[25]).toBe(2);
  expect(await pixels(set.en[0].bytes)).toBe(await pixels(solid));
  const holed = await shot(true);
  expect(() => m.applePictures(folder([m.APPLE[2]], 2, () => holed))).toThrow(/transparency/);
});

test('Google Play: each language gets its own, the old ones cleared, in the one edit that is committed', async () => {
  const m = await load();
  const { uploadListing } = await import(path.join(SCRIPTS, 'play-listing.mjs'));
  const calls = [];
  const api = async (method, url, body) => {
    calls.push([method, url, body]);
    if (url === '/edits') return { id: 'E' };
    return url.endsWith('/listings') ? { listings: [] } : {};
  };
  const text = { title: 't', shortDescription: 's', fullDescription: 'f' };
  await uploadListing({ api, listing: { 'en-US': text, 'iw-IL': text }, pictures: m.playPictures(folder(m.PLAY, 2)), log: () => {} });
  for (const lang of ['en-US', 'iw-IL']) for (const { kind } of m.PLAY) {
    const mine = calls.filter(([, u]) => u === `/edits/E/listings/${lang}/${kind}`);
    expect(mine.map(([x]) => x)).toEqual(['DELETE', 'POST', 'POST']);
    expect(Buffer.isBuffer(mine[1][2])).toBe(true);
  }
  expect(calls.filter(([, u]) => u.includes(':commit'))).toEqual([['POST', '/edits/E:commit?changesInReviewBehavior=ERROR_IF_IN_REVIEW', undefined]]);
  expect(calls[calls.length - 1][1]).toContain(':commit');
});

test('the workflow uploads nothing unless given a run, and the sizes made are the sizes asked for', async () => {
  const m = await load();
  const { DEVICES } = await import('../scripts/appstore-screenshots.mjs');
  for (const k of [...m.APPLE, ...m.PLAY]) if (DEVICES[k.dir]) expect(DEVICES[k.dir].pixels).toBe(k.px.join('x'));
  const yml = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'store-submit.yml'), 'utf8');
  expect(yml.match(/\$\{INPUT_RUN:\+--pictures/g)).toHaveLength(2);
});
