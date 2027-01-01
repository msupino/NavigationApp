// @ts-check
// Route sync (docs/app/live-route.js): the route open on the computer is the route open on the
// phone. Two browsers, joined by the server's own code (relay/live) running here in the test.
const { test, expect } = require('./_setup');
const path = require('path');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=', 'base64');
const load = () => import(path.join(__dirname, '..', 'relay', 'live', 'worker.mjs'));

// The server: every pair id has its Pair, on a stand-in for the Durable Object's storage.
async function server() {
  const { Pair, ID_RE } = await load();
  const pairs = new Map(), hub = { down: false, puts: 0, blobs: [], links: new Set() };
  function pairFor(id) {
    if (!pairs.has(id)) {
      const kv = new Map(), sockets = new Set();
      const storage = {
        get: async (k) => new Map(k.filter(x => kv.has(x)).map(x => [x, kv.get(x)])),
        put: async (k, v) => { for (const [a, b] of typeof k === 'object' ? Object.entries(k) : [[k, v]]) kv.set(a, b); },
        deleteAll: async () => kv.clear(), setAlarm: async () => {}, transaction: (fn) => fn(storage),
      };
      pairs.set(id, { sockets, kv, pair: new Pair({ storage, acceptWebSocket: (s) => sockets.add(s), getWebSockets: () => [...sockets] }, {}) });
    }
    return pairs.get(id);
  }
  hub.attach = (context, who) => context.routeWebSocket(/navaid-live-route|live\.example/, (page) => {
    const id = page.url().split('/').pop();
    if (hub.down === true || hub.down === who || !ID_RE.test(id)) { page.close(); return; }
    const p = pairFor(id);
    let att = null, queue;
    const sock = { send: (s) => page.send(s), close: () => { p.sockets.delete(sock); page.close(); },
      serializeAttachment: (a) => { att = a; }, deserializeAttachment: () => att };
    queue = p.pair.join(sock);
    hub.links.add(sock);
    page.onMessage((text) => {
      if (text === 'ping') { const pong = () => page.send('pong'); if (hub.hold) hub.hold.push(pong); else pong(); return; }
      if (String(text).includes('"put"')) { hub.puts++; hub.blobs.push(String(text)); }
      queue = queue.then(() => p.pair.webSocketMessage(sock, text));
    });
    page.onClose(() => { p.sockets.delete(sock); hub.links.delete(sock); queue = queue.then(() => p.pair.webSocketClose(sock, 1000)); });
  });
  hub.cut = () => { hub.down = true; for (const l of [...hub.links]) l.close(); };
  hub.pairs = pairs;
  return hub;
}

// Two or three full starts of the app each, more than one page's 15 s allows on a busy runner.
test.describe.configure({ timeout: 45000 });

async function device(browser, hub, o = {}) {
  const context = await browser.newContext({ viewport: o.phone ? { width: 390, height: 844 } : { width: 1280, height: 800 },
    hasTouch: !!o.phone, isMobile: !!o.phone, baseURL: test.info().project.use.baseURL });
  // These contexts are the test's own, so _setup.js does not guard them: nothing leaves the machine.
  await context.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, r => (r.request().resourceType() === 'image'
    ? r.fulfill({ status: 200, contentType: 'image/png', body: PNG, headers: { 'access-control-allow-origin': '*' } }) : r.abort()));
  await hub.attach(context, o.phone ? 'phone' : 'pc');
  await context.addInitScript((o) => {
    window.__navaidNoDisclaimer = window.__navaidNoTour = window.__navaidNoPilotNudge = window.__navaidNoDayAlerts = window.__navaidNoGistSnapshot = true;
    try { if (o.speed) localStorage.setItem('navaid.defaultSpeed', String(o.speed)); } catch (e) { /* */ }
    window.__navaidTune = Object.assign(window.__navaidTune || {}, { liveRouteUrl: o.url === undefined ? 'https://live.example' : o.url });
  }, o);
  const page = await context.newPage();
  await page.goto('?lang=' + (o.lang || 'en') + '&nogist');
  await ready(page);
  return page;
}
const ready = (page) => page.waitForFunction(() => window.NavAid && NavAid.liveRoute && typeof persist === 'function');
const A = [['LLHZ', 32.18, 34.83], ['LLHA', 32.81, 35.04]];
const B = [['LLHZ', 32.18, 34.83], ['LLIB', 32.98, 35.57]];
// An edit as the pilot makes one: a touch, then the change.
const edit = (page, pts) => page.evaluate((pts) => {
  window.dispatchEvent(new PointerEvent('pointerdown'));
  state.waypoints = pts.map(([name, lat, lng]) => ({ name, lat, lng }));
  state.legs = []; syncLegs(); draw(); persist();
}, pts);
const names = (page) => page.evaluate(() => state.waypoints.map(w => w.name).join(' '));
const live = (page) => page.evaluate(() => NavAid.liveRoute._state());
const settled = (page) => expect.poll(async () => { const s = await live(page); return s.up && !s.st.dirty && !s.inflight; }).toBe(true);

async function paired(browser, o = {}) {
  const hub = await server();
  const pc = await device(browser, hub, { ...o, ...o.pc });
  const phone = await device(browser, hub, { ...o, ...o.phone, phone: true });
  if (o.route !== null) await edit(pc, o.route || A);
  await pc.evaluate(() => NavAid.liveRoute.open());
  await pc.locator('.live-route-body > .follow-me-ask-ok').click();
  const code = await pc.locator('.live-route-code').textContent();
  await settled(pc);
  await phone.evaluate(() => NavAid.liveRoute.open());
  await phone.locator('.live-route-join input').fill(code.toLowerCase().replace(/-/g, ' '));
  await phone.locator('.live-route-join button').click();
  return { hub, pc, phone, code };
}
const closeAll = (...pages) => Promise.all(pages.map(p => p.context().close()));

test('live route: a code pairs two devices, and an edit on either one shows on the other', async ({ browser }) => {
  const { hub, pc, phone, code } = await paired(browser);
  expect(code).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
  await expect.poll(() => names(phone)).toBe('LLHZ LLHA');
  // Connected: the window closes by itself on both, with a word about it.
  for (const p of [pc, phone]) {
    await expect(p.locator('.live-route-modal')).toHaveCount(0);
    await expect(p.locator('#toast-stack')).toContainText('In sync: both devices are connected');
    await expect(p.locator('#live-route')).toHaveAttribute('data-live', 'live');
  }
  // Opened again to look, it stays.
  await pc.evaluate(() => NavAid.liveRoute.open());
  await expect(pc.locator('.live-route-status')).toHaveText('In sync: both devices are connected');
  await edit(phone, B);
  await expect.poll(() => names(pc)).toBe('LLHZ LLIB');
  await pc.evaluate(() => { window.dispatchEvent(new PointerEvent('pointerdown')); state.legs[0].outboundAltitude = 2300; persist(); });
  await expect.poll(() => phone.evaluate(() => state.legs[0].outboundAltitude)).toBe(2300);
  // What passed through the server is not readable there: no name, no code.
  expect(hub.blobs.length).toBeGreaterThan(1);
  for (const b of hub.blobs) { expect(b).not.toContain('LLHZ'); expect(b).not.toContain(code.replace(/-/g, '')); }
  expect([...hub.pairs.keys()].join()).not.toContain(code.replace(/-/g, ''));
  await closeAll(pc, phone);
});

test('live route: two devices with different settings do not keep correcting each other', async ({ browser }) => {
  const { hub, pc, phone } = await paired(browser, { pc: { speed: 90 }, phone: { speed: 120 } });
  await expect.poll(() => names(phone)).toBe('LLHZ LLHA');
  await edit(pc, B);
  await expect.poll(() => names(phone)).toBe('LLHZ LLIB');
  await settled(pc); await settled(phone);
  const n = hub.puts;
  await pc.waitForTimeout(2500);
  expect(hub.puts).toBe(n);
  await closeAll(pc, phone);
});

test('live route: a new route leaves the map where it is, and Undo brings the old one back', async ({ browser }) => {
  const { pc, phone } = await paired(browser);
  await expect.poll(() => names(phone)).toBe('LLHZ LLHA');
  await phone.evaluate(() => map.setView([31.5, 34.9], 11, { animate: false }));
  const before = await phone.evaluate(() => [map.getZoom(), map.getCenter().lat.toFixed(3)]);
  await phone.evaluate(() => { state.selected = { type: 'wp', index: 1 }; });
  await edit(pc, B);
  await expect.poll(() => names(phone)).toBe('LLHZ LLIB');
  expect(await phone.evaluate(() => [map.getZoom(), map.getCenter().lat.toFixed(3)])).toEqual(before);
  expect(await phone.evaluate(() => state.selected)).toEqual({ type: 'wp', index: 1 });      // still open
  await phone.evaluate(() => { window.dispatchEvent(new PointerEvent('pointerdown')); undo(); });
  expect(await names(phone)).toBe('LLHZ LLHA');
  await expect.poll(() => names(pc)).toBe('LLHZ LLHA');
  await closeAll(pc, phone);
});

test('live route: with a position live, a new route waits for Load', async ({ browser }) => {
  const { pc, phone } = await paired(browser);
  await expect.poll(() => names(phone)).toBe('LLHZ LLHA');
  await phone.evaluate(() => { window.gpsPositionLive = () => true; document.querySelector('.modal-back')?.remove(); });
  await edit(pc, B);
  const bar = phone.locator('.live-route-offer');
  await expect(bar).toBeVisible();
  expect(await names(phone)).toBe('LLHZ LLHA');
  await bar.getByRole('button', { name: 'Later' }).click();
  await expect(bar).toHaveCount(0);
  await expect(phone.locator('#live-route')).toHaveAttribute('data-live', 'waiting');
  await edit(pc, [...B, ['LLHA', 32.81, 35.04]]);              // a newer one: offered again, the newest
  await expect(bar).toBeVisible();
  await bar.getByRole('button', { name: 'Load' }).click();
  expect(await names(phone)).toBe('LLHZ LLIB LLHA');
  await closeAll(pc, phone);
});

for (const pick of ['This device', 'The other device']) {
  test('live route: changed on both while apart, the pilot picks one and both have it: ' + pick, async ({ browser }) => {
    const { hub, pc, phone } = await paired(browser);
    await expect.poll(() => names(phone)).toBe('LLHZ LLHA');
    await settled(phone);
    hub.cut();
    await expect.poll(async () => (await live(phone)).up || (await live(pc)).up).toBe(false);
    await edit(pc, B);
    await edit(phone, [['LLBG', 32.0, 34.88], ['LLBS', 31.29, 34.72]]);
    await expect.poll(async () => (await live(phone)).st.dirty && (await live(pc)).st.dirty).toBe(true);
    hub.down = 'phone';                                         // the computer is back first
    await pc.evaluate(() => window.dispatchEvent(new Event('online')));
    await settled(pc);
    hub.down = false;
    await phone.evaluate(() => window.dispatchEvent(new Event('online')));
    const ask = phone.locator('.live-route-choose');
    await expect(ask).toBeVisible();
    expect(await names(phone)).toBe('LLBG LLBS');
    await ask.getByRole('button', { name: pick }).click();
    const want = pick === 'This device' ? 'LLBG LLBS' : 'LLHZ LLIB';
    await expect.poll(async () => [await names(phone), await names(pc)]).toEqual([want, want]);
    await closeAll(pc, phone);
  });
}

test('live route: pairing a device that has its own route asks before replacing it', async ({ browser }) => {
  const hub = await server();
  const pc = await device(browser, hub), phone = await device(browser, hub, { phone: true });
  await edit(pc, A); await edit(phone, B);
  await pc.evaluate(() => NavAid.liveRoute.pair('0123456789AB'));
  await settled(pc);
  await phone.evaluate(() => NavAid.liveRoute.pair('0123456789AB'));
  await expect(phone.locator('.live-route-choose')).toBeVisible();
  expect(await names(phone)).toBe('LLHZ LLIB');
  await closeAll(pc, phone);
});

test('live route: the pairing outlives a reload, and what changed meanwhile arrives', async ({ browser }) => {
  const { pc, phone } = await paired(browser);
  await expect.poll(() => names(phone)).toBe('LLHZ LLHA');
  await settled(phone);
  await phone.waitForTimeout(700);                              // the route itself is stored
  await phone.goto('about:blank');
  await edit(pc, B);
  await settled(pc);
  await phone.goto('?lang=en&nogist');
  await ready(phone);
  await expect.poll(() => names(phone)).toBe('LLHZ LLIB');
  await expect(phone.locator('.live-route-choose')).toHaveCount(0);
  await closeAll(pc, phone);
});

test('live route: Stop ends it on both, each keeps its route, and the server drops it', async ({ browser }) => {
  const { hub, pc, phone } = await paired(browser);
  await expect.poll(() => names(phone)).toBe('LLHZ LLHA');
  await expect(phone.locator('.live-route-modal')).toHaveCount(0);
  await phone.evaluate(() => NavAid.liveRoute.open());
  await phone.locator('.live-route-body').getByRole('button', { name: 'Stop' }).click();
  await expect.poll(async () => (await live(pc)).st).toBe(null);
  expect((await live(phone)).st).toBe(null);
  expect(await pc.evaluate(() => localStorage.getItem('navaid.liveRoute'))).toBe(null);
  expect([await names(pc), await names(phone)]).toEqual(['LLHZ LLHA', 'LLHZ LLHA']);
  expect([...hub.pairs.values()][0].kv.has('data')).toBe(false);
  await closeAll(pc, phone);
});

test('live route: a wrong code is refused, look-alike letters are not; no server says so', async ({ browser }) => {
  const hub = await server();
  const page = await device(browser, hub);
  expect(await page.evaluate(() => ['o1il-2345 6789', '0123', '0123456789AU', '\u20660123-4567-89AB\u2069'].map(NavAid.liveRoute._cleanCode)))
    .toEqual(['011123456789', null, null, '0123456789AB']);
  await page.evaluate(() => NavAid.liveRoute.open());
  await page.locator('.live-route-join input').fill('12');
  await page.locator('.live-route-join button').click();
  await expect(page.locator('.live-route-join [role=alert]')).toHaveText(/12 letters and digits/);
  expect((await live(page)).st).toBe(null);
  const off = await device(browser, hub, { url: '' });
  await off.evaluate(() => NavAid.liveRoute.open());
  await expect(off.locator('.live-route-modal')).toHaveCount(0);
  await expect(off.locator('#live-route')).toHaveCount(1);       // dimmed, not hidden
  await closeAll(page, off);
});

test('live route: the QR code is a link with the code after the #, and goes once connected', async ({ browser }) => {
  const hub = await server();
  const pc = await device(browser, hub), phone = await device(browser, hub, { phone: true });
  await pc.evaluate(() => { const f = NavAid.pairQr.svg; NavAid.pairQr.svg = (t, l) => { window.__qr = t; return f(t, l); }; NavAid.liveRoute.open(); });
  await pc.locator('.live-route-body > .follow-me-ask-ok').click();
  await expect(pc.locator('.live-route-qr')).toBeVisible();
  const code = (await pc.locator('.live-route-code').textContent()).replace(/-/g, '');
  const link = await pc.evaluate(() => window.__qr);
  expect(link).toBe('https://navaid.supino.org/pair?lang=en#' + code);
  // The phone's camera opens the app with it. Nothing happens before Connect.
  expect(await phone.evaluate((l) => NavAid.liveRoute.follow(l), link)).toBe(true);
  const ask = phone.locator('.live-route-ask');
  await expect(ask).toContainText(code.slice(0, 4));
  expect((await live(phone)).st).toBe(null);
  await ask.getByRole('button', { name: 'Connect' }).click();
  await expect(pc.locator('#live-route')).toHaveAttribute('data-live', 'live');
  await expect(pc.locator('.live-route-qr')).toHaveCount(0);
  await closeAll(pc, phone);
});

test('live route: other links are not ours, and the launch link asks once', async ({ browser }) => {
  const page = await device(browser, await server());
  const r = await page.evaluate(() => ['https://navaid.supino.org/privacy', 'https://evil.example/pair#0123456789AB', 'content://x/route.gpx', 'junk']
    .map(l => NavAid.liveRoute.follow(l)));
  expect(r).toEqual([false, false, false, false]);
  const again = () => page.evaluate(() => NavAid.liveRoute.follow('https://navaid.supino.org/pair?lang=en#0123456789AB', true));
  await again();
  await page.locator('.live-route-ask').getByRole('button', { name: 'Cancel' }).click();
  await again();                                                // the page reloaded: the same launch link
  await expect(page.locator('.live-route-ask')).toHaveCount(0);
  expect((await live(page)).st).toBe(null);
  await page.context().close();
});

test('live route: without the app the QR page shows the code, and hands it to the browser\'s NavAid', async ({ browser }) => {
  const page = await device(browser, await server(), { phone: true });
  for (const [lang, dir] of [['en', 'ltr'], ['he', 'rtl']]) {
    await page.goto('about:blank');
    await page.goto('pair.html?lang=' + lang + '#0123456789AB');
    await expect(page.locator('#code')).toHaveText('0123-4567-89AB');
    expect(await page.evaluate(() => document.documentElement.dir)).toBe(dir);
  }
  expect(await page.content()).not.toMatch(/gtag|googletagmanager/);
  await page.locator('#here').click();
  await ready(page);
  expect(page.url()).not.toContain('0123');
  await expect(page.locator('.live-route-ask')).toContainText('0123-4567-89AB');
  await page.goto('about:blank');
  await page.goto('pair.html?lang=en#nope');
  await expect(page.locator('#bad')).toBeVisible();
  await page.context().close();
});

test('live route: the QR code itself, and the phones that open the app with it', async ({ page }) => {
  // The picture for this link, read back by an independent reader (jsQR) when it was written.
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => window.NavAid && NavAid.pairQr);
  const bits = await page.evaluate(() => NavAid.pairQr.matrix('https://navaid.supino.org/pair?lang=en#0123456789AB').map(r => r.join('')).join(''));
  expect(require('crypto').createHash('sha256').update(bits).digest('hex')).toBe('ed828ff54a16bc1fc9b9505e5b58d91ff9cfb4b170477f0a5f0f8a1037b9d5eb');
  const read = (f) => require('fs').readFileSync(path.join(__dirname, '..', f), 'utf8');
  expect(read('mobile/android/app/src/main/AndroidManifest.xml')).toMatch(/autoVerify="true"[\s\S]{0,500}navaid\.supino\.org"[\s\S]{0,60}android:path="\/pair"/);
  expect(JSON.parse(read('docs/.well-known/assetlinks.json'))[0].target.package_name).toBe('org.supino.navaid');
  expect(read('mobile/ios/App/App/App.entitlements')).toContain('<string>applinks:navaid.supino.org</string>');
  expect(JSON.parse(read('docs/.well-known/apple-app-site-association')).applinks.details[0].components[0]['/']).toBe('/pair');
  const deploy = read('.github/workflows/deploy.yml');
  expect(deploy).toContain("'/.well-known/apple-app-site-association' '  Content-Type: application/json'");
  expect(deploy).toContain('s/__APPLE_TEAM_ID__/$APPLE_TEAM_ID/');
});

const look = (page) => page.evaluate(() => ({ arrow: legArrowSize, wp: wpSize, color: tune('waypointFillColor'), alpha: tune('kiteNoteAlpha'),
  zoom: mapTextZoomOn, stored: ['legArrowSize', 'wpSize', 'waypointColor', 'legArrowAlpha', 'mapTextZoom'].map(k => localStorage.getItem('navaid.' + k)) }));
const turn = (page, id, v) => page.evaluate(([id, v]) => {
  const e = document.getElementById(id);
  if (e.type === 'checkbox') { e.checked = v; e.dispatchEvent(new Event('change', { bubbles: true })); } else { e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); }
}, [id, v]);

test('live route: the Display settings go with it, both ways, and then it is quiet', async ({ browser }) => {
  const hub = await server();
  const pc = await device(browser, hub), phone = await device(browser, hub, { phone: true });
  await turn(pc, 'leg-arrow-size', '1.4'); await turn(phone, 'leg-arrow-size', '0.6'); await turn(phone, 'wp-size', '1.7');
  // The phone made the code: still, on the first meeting it takes the computer's.
  await phone.evaluate(() => NavAid.liveRoute.pair('0123456789AB')); await settled(phone);
  await pc.evaluate(() => NavAid.liveRoute.pair('0123456789AB'));
  await expect.poll(async () => (await look(phone)).arrow).toBe(1.4);
  expect((await look(phone)).stored).toEqual(['1.4', null, null, null, null]);
  expect((await look(pc)).arrow).toBe(1.4);
  for (const [id, v] of [['waypoint-color', '#123456'], ['kite-alpha', '80'], ['map-text-zoom-cb', false]]) await turn(pc, id, v);
  await expect.poll(async () => { const l = await look(phone); return [l.color, l.alpha, l.zoom]; }).toEqual(['#123456', 0.8, false]);
  await turn(phone, 'leg-arrow-size', '0.8');
  await expect.poll(async () => (await look(pc)).arrow).toBe(0.8);
  await expect(pc.locator('#leg-arrow-size')).toHaveValue('0.8');
  await pc.evaluate(() => document.getElementById('waypoint-color').parentElement.querySelector('.slider-reset').click());
  await expect.poll(async () => (await look(phone)).stored[2]).toBe(null);
  expect((await look(phone)).color).toBe((await look(pc)).color);
  await settled(pc); await settled(phone);
  const n = hub.puts;
  await pc.waitForTimeout(2500);
  expect(hub.puts).toBe(n);
  expect((await look(pc)).stored).toEqual((await look(phone)).stored);
  await closeAll(pc, phone);
});

test('live route: display settings changed on both while apart are joined; junk is not applied', async ({ browser }) => {
  const { hub, pc, phone } = await paired(browser);
  await expect.poll(() => names(phone)).toBe('LLHZ LLHA'); await settled(phone);
  hub.cut();
  await expect.poll(async () => (await live(phone)).up || (await live(pc)).up).toBe(false);
  await turn(pc, 'leg-arrow-size', '1.5'); await turn(phone, 'wp-size', '1.3');
  hub.down = false;
  for (const p of [pc, phone]) await p.evaluate(() => window.dispatchEvent(new Event('online')));
  for (const p of [pc, phone]) await expect.poll(async () => { const l = await look(p); return [l.arrow, l.wp]; }).toEqual([1.5, 1.3]);
  await expect(phone.locator('.live-route-choose')).toHaveCount(0);
  await pc.evaluate(() => { localStorage.setItem('navaid.legArrowSize', '99'); localStorage.setItem('navaid.waypointColor', 'red;x'); NavAid.liveRoute.routeChanged(); });
  await expect.poll(async () => (await look(pc)).stored.slice(0, 3)).toEqual(['1.5', '1.3', null]);
  expect((await look(phone)).arrow).toBe(1.5);
  await closeAll(pc, phone);
});

test('live route: in flight the settings apply, the route still waits and is offered once', async ({ browser }) => {
  const { pc, phone } = await paired(browser);
  await expect.poll(() => names(phone)).toBe('LLHZ LLHA');
  await phone.evaluate(() => { window.gpsPositionLive = () => true; });
  await edit(pc, B);
  const bar = phone.locator('.live-route-offer');
  await bar.getByRole('button', { name: 'Later' }).click();
  await turn(pc, 'leg-arrow-size', '1.6');
  await expect.poll(async () => (await look(phone)).arrow).toBe(1.6);
  await expect(bar).toHaveCount(0);
  expect(await names(phone)).toBe('LLHZ LLHA');
  await closeAll(pc, phone);
});

test('live route: a pair that met says disconnected, not waiting, and only after a real break', async ({ browser }) => {
  const { hub, pc, phone } = await paired(browser, { lang: 'he' });
  const tag = pc.locator('#live-route .live-route-state');
  await expect(tag).toHaveText('פעיל');
  hub.down = 'phone';
  await phone.goto('about:blank');
  await expect.poll(async () => (await live(pc)).peers).toBe(1);
  await expect(tag).toHaveText('פעיל');                          // a moment without it is not shown
  await expect(tag).toHaveText('מנותק', { timeout: 9000 });
  await pc.evaluate(() => NavAid.liveRoute.open());
  await expect(pc.locator('.live-route-status')).toContainText('המכשיר השני מנותק');
  await expect(pc.locator('.live-route-qr')).toHaveCount(0);
  await closeAll(pc, phone);
});

test('live route: an answer read late after sleep does not drop the connection', async ({ browser }) => {
  const hub = await server();
  const pc = await device(browser, hub);
  await pc.clock.install();
  await pc.evaluate(() => NavAid.liveRoute.pair('0123456789AB'));
  await expect.poll(async () => { await pc.clock.runFor(100); return (await live(pc)).up; }).toBe(true);
  const links = hub.links.size;
  hub.hold = [];
  await pc.clock.runFor(26e3);                                     // asked, and asleep before the answer is read
  await expect.poll(() => hub.hold.length).toBe(1);
  await pc.clock.fastForward(5 * 60e3);                            // awake: the timer is long overdue
  expect((await live(pc)).up).toBe(true);
  hub.hold.splice(0).forEach(f => f()); hub.hold = null;
  await pc.waitForTimeout(200);
  await pc.clock.runFor(12e3);
  expect((await live(pc)).up).toBe(true);
  // No answer at all is still a dead connection.
  hub.hold = [];
  expect(hub.links.size).toBe(links);
  hub.down = true;
  for (let i = 0; i < 8; i++) await pc.clock.runFor(5e3);
  expect((await live(pc)).up).toBe(false);
  await closeAll(pc);
});

// Pair with Google: the code goes through the pilot's own Drive. Google's sign-in is stood in
// for; the Drive calls are the app's own, answered by one folder both devices share.
function drive() {
  const d = { files: [], n: 0, fail: 0, slow: 0 };
  const json = (r, body, status = 200) => r.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
  d.attach = async (page) => {
    await page.context().route(/^https:\/\/www\.googleapis\.com\//, async (r) => {
      const q = r.request(), u = new URL(q.url()), id = u.pathname.split('/files/')[1];
      if (q.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
      if (d.fail) return json(r, {}, d.fail);
      if (q.method() === 'POST') {
        const f = { id: 'f' + (++d.n), createdTime: new Date(1e12 + d.n).toISOString(), code: JSON.parse(/\{"code".*?\}/.exec(q.postData() || '')[0]).code };
        d.files.push(f);
        return json(r, { id: f.id });
      }
      if (!id) {
        expect(u.searchParams.get('q')).toBe("name='navaid-route-sync.json'");
        const files = d.files.map(({ id, createdTime }) => ({ id, createdTime }));
        if (d.slow) await new Promise(ok => setTimeout(ok, d.slow));      // both look before either saves
        return json(r, { files });
      }
      const f = d.files.find(x => x.id === id);
      if (!f) return json(r, {}, 404);
      if (q.method() === 'DELETE') { d.files.splice(d.files.indexOf(f), 1); return r.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*' } }); }
      return json(r, { code: f.code });
    });
    await page.evaluate(() => { _gdriveToken = { access_token: 'test', expiry: Date.now() + 3600e3 }; });
  };
  return d;
}
const byGoogle = async (page) => {
  await page.evaluate(() => NavAid.liveRoute.open());
  await page.locator('.live-route-google').click();
};
// The code found in Drive is asked about before it is used.
const found = (page) => page.locator('.live-route-ask');
const joinFound = (page) => found(page).getByRole('button', { name: 'Connect' }).click();
async function two(browser, o) {
  const hub = await server(), d = drive();
  const pc = await device(browser, hub, o), phone = await device(browser, hub, { ...o, phone: true });
  await d.attach(pc); await d.attach(phone);
  return { hub, d, pc, phone };
}

test('live route: Pair with Google on both devices pairs them, with nothing to type', async ({ browser }) => {
  const { hub, d, pc, phone } = await two(browser);
  await edit(pc, A);
  await byGoogle(pc);
  await expect(pc.locator('.live-route-google-next')).toContainText('press Pair with Google');
  await expect(pc.locator('.live-route-qr')).toBeVisible();       // the QR code stays
  await settled(pc);
  await byGoogle(phone);
  await expect(found(phone)).toContainText('Found a Route sync code in your Google Drive');
  expect((await live(phone)).st).toBe(null);                      // nothing before the answer
  await joinFound(phone);
  await expect.poll(() => names(phone)).toBe('LLHZ LLHA');
  for (const p of [pc, phone]) await expect(p.locator('#live-route')).toHaveAttribute('data-live', 'live');
  expect(d.files.map(f => f.code)).toEqual([(await live(pc)).st.code]);
  expect([...hub.pairs.keys()].join()).not.toContain(d.files[0].code);
  await closeAll(pc, phone);
});

test('live route: Pair with Google pressed on both at the same moment still gives one code', async ({ browser }) => {
  const { d, pc, phone } = await two(browser);
  d.slow = 600;
  await Promise.all([byGoogle(pc), byGoogle(phone)]);
  await Promise.race([joinFound(pc), joinFound(phone)]);          // the later of the two is asked
  await expect(pc.locator('#live-route')).toHaveAttribute('data-live', 'live');
  await expect(phone.locator('#live-route')).toHaveAttribute('data-live', 'live');
  expect(d.n).toBe(2);
  expect(d.files).toHaveLength(1);
  await closeAll(pc, phone);
});

test('live route: after Stop, the dead code in Google Drive is replaced by itself', async ({ browser }) => {
  const { d, pc, phone } = await two(browser);
  await byGoogle(pc); await settled(pc); await byGoogle(phone); await joinFound(phone);
  await expect(pc.locator('#live-route')).toHaveAttribute('data-live', 'live');
  const first = d.files[0].code;
  await pc.evaluate(() => NavAid.liveRoute.stop());
  await expect.poll(async () => (await live(phone)).st).toBe(null);
  await byGoogle(phone); await joinFound(phone);
  await expect(phone.locator('body')).toContainText('That Route sync was stopped, so a new code was made.');
  await expect.poll(async () => { const s = await live(phone); return s.up && s.st.code !== first; }).toBe(true);
  await byGoogle(pc); await joinFound(pc);
  await expect(pc.locator('#live-route')).toHaveAttribute('data-live', 'live');
  expect(d.files).toHaveLength(1);
  expect(d.files[0].code).not.toBe(first);
  await closeAll(pc, phone);
});

test('live route: a pair made by code saves its code to Google for the next device', async ({ browser }) => {
  const { hub, pc, phone, code } = await paired(browser);
  const d = drive();
  await expect(pc.locator('#live-route')).toHaveAttribute('data-live', 'live');
  await d.attach(pc);
  d.files.push({ id: 'old', createdTime: '2020-01-01T00:00:00Z', code: '0123456789AB' });
  await byGoogle(pc);
  await expect.poll(() => d.files.map(f => f.code)).toEqual([code.replace(/-/g, '')]);
  await expect(pc.locator('.live-route-google')).toHaveCount(0);
  const third = await device(browser, hub);
  await d.attach(third);
  await byGoogle(third); await joinFound(third);
  await expect.poll(async () => (await live(third)).peers).toBe(3);
  await closeAll(pc, phone, third);
});

test('live route: a code found in Google Drive can be refused, or replaced with a new one', async ({ browser }) => {
  const hub = await server(), d = drive();
  const pc = await device(browser, hub);
  await d.attach(pc);
  d.files.push({ id: 'old', createdTime: '2027-01-01T12:20:00Z', code: '0123456789AB' });
  for (const [zulu, clock] of [['0', await pc.evaluate(() => etaClock(new Date('2027-01-01T12:20:00Z'), false))], ['1', '12:20Z']]) {
    await pc.evaluate(z => setEtaZulu(z === '1'), zulu);
    await byGoogle(pc);
    await expect(found(pc)).toContainText(clock);
    await expect(found(pc)).toContainText('0123-4567-89AB');
    await found(pc).getByRole('button', { name: 'Cancel' }).click();
    await expect(found(pc)).toHaveCount(0);
    expect((await live(pc)).st).toBe(null);
    expect(d.files.map(f => f.code)).toEqual(['0123456789AB']);
  }
  await byGoogle(pc);
  await found(pc).getByRole('button', { name: 'New code' }).click();
  await settled(pc);
  const code = (await live(pc)).st.code;
  expect(code).not.toBe('0123456789AB');
  expect(d.files.map(f => f.code)).toEqual([code]);
  await expect(pc.locator('.live-route-google-next')).toBeVisible();
  await closeAll(pc);
});

test('live route: when Google fails it says so, and typing a code still works', async ({ browser }) => {
  const { d, pc, phone } = await two(browser);
  d.fail = 500;
  await pc.evaluate(() => NavAid.liveRoute.open());
  await pc.locator('.live-route-join input').fill('0123');
  await pc.locator('.live-route-google').click();
  await expect(pc.locator('.live-route-by-google [role=alert]')).toHaveText(/Google did not connect/);
  await expect(pc.locator('.live-route-google')).toBeEnabled();
  await expect(pc.locator('.live-route-join input')).toHaveValue('0123');
  expect((await live(pc)).st).toBe(null);
  await closeAll(pc, phone);
});
