// @ts-check
// #3232: GPX, KML and KMZ from other apps through Open -- routes (snapped to known airfields and
// reporting points) and tracks (saved and shown like a recording).
const { test, expect } = require('./_setup');

async function boot(page) {
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => window.NavAid && NavAid.geoImport && typeof draw === 'function' && typeof loadRouteLibrary === 'function');
  await page.evaluate(() => { window.askReplaceRoute = async () => true; window.__toasts = []; window.showToast = (m) => window.__toasts.push(String(m)); });
}
const open = (page, name, body) => page.locator('#file').setInputFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(body) });
const wps = (page) => page.evaluate(() => state.waypoints.map(w => [w.lat, w.lng, w.name]));
const tracks = (page) => page.evaluate(() => loadRouteLibrary().filter(e => e.kind === 'gps').map(e => ({ name: e.name, n: e.track.length, t0: e.track[0].t, alt0: e.track[0].alt })));

const GPX_RTE = `<?xml version="1.0"?><gpx xmlns="http://www.topografix.com/GPX/1/1" version="1.1"><rte><name>Hop</name>
<rtept lat="31.5" lon="34.5"><name>ONE</name></rtept><rtept lat="31.6" lon="34.6"><name>TWO</name></rtept><rtept lat="31.7" lon="34.5"/></rte></gpx>`;

test('a GPX route opens as the route, names kept', async ({ page }) => {
  await boot(page);
  await open(page, 'hop.gpx', GPX_RTE);
  await expect.poll(() => wps(page)).toEqual([[31.5, 34.5, 'ONE'], [31.6, 34.6, 'TWO'], [31.7, 34.5, '']]);
});

test('a point on a known airfield becomes that airfield', async ({ page }) => {
  await boot(page);
  const af = await page.evaluate(async () => { await loadAirfields(); return airfields.find(a => a.name === 'LLHZ') || airfields[0]; });
  // ~100 m off the published position, under a name from another app.
  const gpx = `<gpx xmlns="http://www.topografix.com/GPX/1/1"><rte>
    <rtept lat="${af.lat + 0.0008}" lon="${af.lng}"><name>WPT001</name></rtept><rtept lat="31.2" lon="34.9"><name>FAR</name></rtept></rte></gpx>`;
  await open(page, 'x.gpx', gpx);
  await expect.poll(() => wps(page).then(w => w[0])).toEqual([Math.round(af.lat * 1e5) / 1e5, Math.round(af.lng * 1e5) / 1e5, af.name]);
  expect((await wps(page))[1][2]).toBe('FAR');
});

test('a GPX track is saved to Saved routes and shown, with its times and heights', async ({ page }) => {
  await boot(page);
  const pts = Array.from({ length: 30 }, (_, i) => `<trkpt lat="${32 + i * 0.01}" lon="${34.8 + (i % 2) * 0.01}"><ele>${300 + i}</ele><time>2026-12-01T10:${String(i).padStart(2, '0')}:00Z</time></trkpt>`).join('');
  await open(page, 'flight.gpx', `<gpx xmlns="http://www.topografix.com/GPX/1/1"><trk><name>Morning</name><trkseg>${pts}</trkseg></trk></gpx>`);
  await expect.poll(() => tracks(page)).toEqual([expect.objectContaining({ name: 'Morning', t0: Date.parse('2026-12-01T10:00:00Z'), alt0: 300 })]);
  expect((await tracks(page))[0].n).toBeGreaterThan(10);
  expect(await page.evaluate(() => shownTracks.length)).toBe(1);
  expect(await page.evaluate(() => window.__toasts.join('|'))).toContain('Morning');
});

test('GPX waypoints alone (no route, no track) open as a route', async ({ page }) => {
  await boot(page);
  await open(page, 'w.gpx', `<gpx><wpt lat="31.1" lon="34.1"><name>A</name></wpt><wpt lat="31.2" lon="34.2"><name>B</name></wpt></gpx>`);
  await expect.poll(() => wps(page)).toEqual([[31.1, 34.1, 'A'], [31.2, 34.2, 'B']]);
});

const kml = (inner) => `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2"><Document><name>Doc</name>${inner}</Document></kml>`;

test('KML: placemark points open as a route; a short line too', async ({ page }) => {
  await boot(page);
  await open(page, 'p.kml', kml(`<Placemark><name>A</name><Point><coordinates>34.1,31.1,0</coordinates></Point></Placemark>
    <Placemark><name>B</name><Point><coordinates>34.2,31.2</coordinates></Point></Placemark>`));
  await expect.poll(() => wps(page)).toEqual([[31.1, 34.1, 'A'], [31.2, 34.2, 'B']]);
  await open(page, 'l.kml', kml(`<Placemark><LineString><coordinates>34.3,31.3 34.4,31.4 34.5,31.3</coordinates></LineString></Placemark>`));
  await expect.poll(() => wps(page)).toEqual([[31.3, 34.3, ''], [31.4, 34.4, ''], [31.3, 34.5, '']]);
});

test('KML: a long line and a gx:Track are tracks', async ({ page }) => {
  await boot(page);
  const long = Array.from({ length: 80 }, (_, i) => `${34.8 + (i % 3) * 0.002},${32 + i * 0.002},${100 + i}`).join(' ');
  await open(page, 'long.kml', kml(`<Placemark><LineString><coordinates>${long}</coordinates></LineString></Placemark>`));
  await expect.poll(() => tracks(page).then(t => t.length)).toBe(1);
  const gx = Array.from({ length: 5 }, (_, i) => `<when>2026-12-02T09:0${i}:00Z</when>`).join('') +
    Array.from({ length: 5 }, (_, i) => `<gx:coord>${34.8 + i * 0.01} ${32 + (i % 2) * 0.01} 500</gx:coord>`).join('');
  await open(page, 'gx.kml', kml(`<Placemark><gx:Track>${gx}</gx:Track></Placemark>`));
  await expect.poll(() => tracks(page).then(t => t.length)).toBe(2);
  expect((await tracks(page))[0]).toEqual(expect.objectContaining({ t0: Date.parse('2026-12-02T09:00:00Z'), alt0: 500 }));
});

test('KMZ: the KML inside, stored or deflated', async ({ page }) => {
  await boot(page);
  const doc = kml(`<Placemark><name>A</name><Point><coordinates>34.6,31.6</coordinates></Point></Placemark>
    <Placemark><name>B</name><Point><coordinates>34.7,31.7</coordinates></Point></Placemark>`);
  // A one-file zip built in the page: method 0 (stored) and 8 (deflate-raw).
  for (const method of [0, 8]) {
    const bytes = await page.evaluate(async ({ doc, method }) => {
      const enc = new TextEncoder(), name = enc.encode('doc.kml'), raw = enc.encode(doc);
      const data = method === 8 ? new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()) : raw;
      const lh = new DataView(new ArrayBuffer(30)); lh.setUint32(0, 0x04034b50, true); lh.setUint16(8, method, true);
      lh.setUint32(18, data.length, true); lh.setUint32(22, raw.length, true); lh.setUint16(26, name.length, true);
      const cd = new DataView(new ArrayBuffer(46)); cd.setUint32(0, 0x02014b50, true); cd.setUint16(10, method, true);
      cd.setUint32(20, data.length, true); cd.setUint32(24, raw.length, true); cd.setUint16(28, name.length, true); cd.setUint32(42, 0, true);
      const cdOff = 30 + name.length + data.length;
      const end = new DataView(new ArrayBuffer(22)); end.setUint32(0, 0x06054b50, true); end.setUint16(8, 1, true); end.setUint16(10, 1, true);
      end.setUint32(12, 46 + name.length, true); end.setUint32(16, cdOff, true);
      const parts = [new Uint8Array(lh.buffer), name, data, new Uint8Array(cd.buffer), name, new Uint8Array(end.buffer)];
      return Array.from(new Uint8Array(await new Blob(parts).arrayBuffer()));
    }, { doc, method });
    await page.evaluate(() => { state.waypoints = []; });
    await open(page, 'r.kmz', Buffer.from(bytes));
    await expect.poll(() => wps(page)).toEqual([[31.6, 34.6, 'A'], [31.7, 34.7, 'B']]);
  }
});

test('a file with nothing usable says so, and the route stays', async ({ page }) => {
  await boot(page);
  await open(page, 'hop.gpx', GPX_RTE);
  await expect.poll(() => wps(page).then(w => w.length)).toBe(3);
  const shown = [];
  page.on('dialog', d => d.dismiss());
  await page.evaluate(() => { window.__refused = []; window.refuse = (m) => window.__refused.push(String(m)); });
  await open(page, 'empty.kml', kml(''));
  await expect.poll(() => page.evaluate(() => window.__refused)).toEqual(['No route or track in that file']);
  expect((await wps(page)).length).toBe(3);
  await open(page, 'bad.gpx', '<gpx><rte>');
  await expect.poll(() => page.evaluate(() => window.__refused.length)).toBe(2);
  expect(shown).toEqual([]);
});

// "Open in NavAid": the installed app is handed a file URL (at launch, or while running).
async function bootNative(page, files, launch) {
  await page.addInitScript(({ files, launch }) => {
    window.__urlCbs = [];
    window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android', Plugins: {
      App: { addListener: async (ev, cb) => { if (ev === 'appUrlOpen') window.__urlCbs.push(cb); return { remove() {} }; },
        getLaunchUrl: async () => (launch ? { url: launch } : undefined) },
      Filesystem: { readFile: async ({ path }) => { if (!(path in files)) throw new Error('gone'); return { data: files[path] }; } },
    } };
  }, { files, launch });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => window.NavAid && NavAid.fileOpen && NavAid.geoImport && typeof draw === 'function');
  await page.evaluate(() => { window.askReplaceRoute = async () => true; });
}
const b64 = (s) => Buffer.from(s).toString('base64');

test('a GPX that launched the app opens (content:// URL, kind read from the bytes)', async ({ page }) => {
  await bootNative(page, { 'content://drive/doc/42': b64(GPX_RTE) }, 'content://drive/doc/42');
  await page.evaluate(() => NavAid.fileOpen.started);
  await page.evaluate(() => NavAid.fileOpen.openUrl('content://drive/doc/42'));   // a repeat of the same URL is ignored
  await expect.poll(() => wps(page)).toEqual([[31.5, 34.5, 'ONE'], [31.6, 34.6, 'TWO'], [31.7, 34.5, '']]);
});

test('a KML handed to the running app opens', async ({ page }) => {
  const doc = kml(`<Placemark><name>A</name><Point><coordinates>34.1,31.1</coordinates></Point></Placemark>
    <Placemark><name>B</name><Point><coordinates>34.2,31.2</coordinates></Point></Placemark>`);
  await bootNative(page, { 'file:///var/mobile/Inbox/club%20route.kml': b64(doc) });
  await page.evaluate(() => NavAid.fileOpen.started);
  await page.evaluate(() => window.__urlCbs.forEach(cb => cb({ url: 'file:///var/mobile/Inbox/club%20route.kml' })));
  await expect.poll(() => wps(page)).toEqual([[31.1, 34.1, 'A'], [31.2, 34.2, 'B']]);
});

test('the kind of a nameless file comes from its bytes; other links are left alone', async ({ page }) => {
  await bootNative(page, {});
  const r = await page.evaluate(() => {
    const k = (s) => NavAid.fileOpen.kindOf('content://x/1', new TextEncoder().encode(s));
    return [k('PK\u0003\u0004...'), k('<?xml version="1.0"?><kml>'), k('<gpx version="1.1">'), k('hello'),
      NavAid.fileOpen.kindOf('file:///a/b.KMZ', new Uint8Array(4))];
  });
  expect(r).toEqual(['file.kmz', 'file.kml', 'file.gpx', null, 'file.kmz']);
  expect(await page.evaluate(() => NavAid.fileOpen.openUrl('https://navaid.supino.org/?r=abc'))).toBe('skip');
});
