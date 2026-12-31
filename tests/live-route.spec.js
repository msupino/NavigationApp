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
      if (text === 'ping') { page.send('pong'); return; }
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
  await pc.locator('.live-route-body > button').click();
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
  await pc.locator('.live-route-body > button').click();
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
