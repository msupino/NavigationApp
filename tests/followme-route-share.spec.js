// @ts-check
// Asked for: when sharing a location, seed the route into MQTT as well, and ask the viewer
// whether to load it.
//
// Two topics, not one packet: a fix changes every couple of seconds and a route once a
// flight, and both are retained so whoever opens the link an hour later gets the current
// copy of each. The plan is offered, never applied -- loading it replaces the route on the
// viewer's map, and they may well be looking at their own.
const { test, expect } = require('./_setup');

async function boot(page) {
  await page.addInitScript(() => {
    // Sealing, opening and zipping a packet run on other threads and take as long as the machine
    // needs: fixed waits of 20-60 ms failed on a busy CI runner. __rest(ms) waits that long, and
    // then until none of them has been running for a moment.
    let busy = 0;
    const watch = (o, k) => {
      const real = o && o[k];
      if (typeof real !== 'function') return;
      o[k] = function (...args) {
        busy++;
        const r = real.apply(this, args);
        Promise.resolve(r).then(() => { busy--; }, () => { busy--; });
        return r;
      };
    };
    for (const k of ['encrypt', 'decrypt', 'digest', 'importKey', 'deriveKey', 'deriveBits', 'sign', 'verify', 'generateKey', 'exportKey']) watch(window.SubtleCrypto && SubtleCrypto.prototype, k);
    for (const k of ['arrayBuffer', 'text', 'json', 'blob']) watch(Response.prototype, k);
    window.__rest = async (ms) => {
      const nap = (t) => new Promise(r => setTimeout(r, t));
      await nap(ms);
      for (let calm = 0, i = 0; calm < 8 && i < 500; i++) { await nap(10); calm = busy ? 0 : calm + 1; }
    };
    window.__sent = [];
    window.__sockets = [];
    window.StubSocket = class {
      constructor(url, proto) {
        this.url = url; this.protocol = proto; this.binaryType = '';
        window.__sockets.push(this);
        setTimeout(() => this.onopen && this.onopen(), 0);
      }
      send(bytes) {
        const frame = new Uint8Array(bytes);
        window.__sent.push(Array.from(frame));
        if ((frame[0] >> 4) === 3 && ((frame[0] >> 1) & 3) === 1) {
          let at = 1, digit;
          do { digit = frame[at++]; } while (digit & 0x80);
          const topicLen = (frame[at] << 8) | frame[at + 1];
          const idAt = at + 2 + topicLen;
          const id = (frame[idAt] << 8) | frame[idAt + 1];
          setTimeout(() => this.deliver([0x40, 0x02, id >> 8, id & 0xff]), 0);
        }
      }
      close() { this.onclose && this.onclose(); }
      deliver(bytes) { this.onmessage && this.onmessage({ data: new Uint8Array(bytes).buffer }); }
      connack() { this.deliver([0x20, 0x02, 0x00, 0x00]); }
    };
    window.WebSocket = window.StubSocket;
  });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => !!(window.NavAid && window.NavAid.followMe)
    && typeof setTune === 'function' && typeof serializeRoute === 'function');
  await page.evaluate(() => {
    setTune('featureFollowMe', true);
    setTune('followMeRouteDebounceMs', 0);
    window.gpsLiveOn = true;
    state.waypoints = [{ lat: 32.18, lng: 34.83, name: 'LLHZ' },
                       { lat: 32.78, lng: 35.02, name: 'LLHA' }];
    syncLegs();
    draw();
    // A viewer entertains a route only once a LIVE position has arrived: the retained route
    // outlives the position on the relay (a forced stop never gets its tombstone away), and
    // a viewer who subscribed afterwards was asked to load the plan of a finished flight.
    // So every viewer test here delivers the fix packet first, as the relay would.
    window.__frames = () => window.__sent.filter(f => (f[0] >> 4) === 3).map(f => {
      let at = 1, digit;
      do { digit = f[at++]; } while (digit & 0x80);
      const len = (f[at] << 8) | f[at + 1];
      return { topic: String.fromCharCode(...f.slice(at + 2, at + 2 + len)), frame: f };
    });
    // The sealed route goes out a moment after the share connects: encryption is async, and a
    // fixed 60 ms was too short on a busy CI runner (the frame was not there yet). Wait for it.
    window.__routeFrame = async () => {
      for (let t = 0; t < 150; t++) {
        const r = window.__frames().find(p => p.topic.endsWith('/route'));
        if (r) return r;
        await new Promise(res => setTimeout(res, 20));
      }
      return undefined;
    };
    window.__fixFrame = async () => {
      await NavAid.followMe.publish({ lat: 32.2, lng: 34.85, trk: 10, kt: 90 });
      await window.__rest(20);
      return window.__frames().filter(p => !p.topic.endsWith('/route')).pop().frame;
    };
    // The question is the app's own dialog now, not the browser's confirm().
    window.__answer = (yes, sink) => {
      window.askYesNo = async (title, text) => { if (sink) sink(String(text)); return yes; };
      window.appConfirm = async (text) => { if (sink) sink(String(text)); return yes; };
    };
  });
}

// Every PUBLISH on the wire, as { topic, empty }.
const published = (page) => page.evaluate(() => window.__sent
  .filter(f => (f[0] >> 4) === 3)
  .map(f => {
    let at = 1, digit;
    do { digit = f[at++]; } while (digit & 0x80);
    const len = (f[at] << 8) | f[at + 1];
    const topic = String.fromCharCode(...f.slice(at + 2, at + 2 + len));
    const qos = (f[0] >> 1) & 3;
    const body = f.slice(at + 2 + len + (qos ? 2 : 0));
    return { topic, empty: body.length === 0 };
  }));

test('starting a share seeds the route on its own retained topic', async ({ page }) => {
  await boot(page);
  const id = await page.evaluate(async () => {
    const link = await NavAid.followMe.start('4X-RTE');
    window.__sockets[0].connack();
    await window.__rest(60);
    return new URL(link).searchParams.get('follow');
  });
  const out = await published(page);
  const route = out.filter(p => p.topic.endsWith('/route'));
  expect(route.length, 'no route was seeded').toBeGreaterThan(0);
  expect(route[0].topic).toBe('navaid/follow/' + id + '/route');
  expect(route[0].empty).toBe(false);
});

test('a route edit re-sends it, and an unchanged route does not', async ({ page }) => {
  await boot(page);
  await page.evaluate(async () => {
    await NavAid.followMe.start('4X-RTE');
    window.__sockets[0].connack();
    await window.__rest(60);
    window.__sent.length = 0;
  });
  const again = await page.evaluate(async () => {
    await NavAid.followMe.publishRoute(false);        // nothing changed
    return window.__sent.length;
  });
  expect(again, 'the relay already has it, retained').toBe(0);

  await page.evaluate(async () => {
    // A diversion agreed in the air is exactly what a follower wants to see.
    state.waypoints.push({ lat: 32.9, lng: 35.3, name: 'MEGID' });
    syncLegs();
    await NavAid.followMe.publishRoute(false);
  });
  const out = await published(page);
  expect(out.filter(p => p.topic.endsWith('/route')).length).toBe(1);
});

test('stopping clears the route as well as the position', async ({ page }) => {
  await boot(page);
  await page.evaluate(async () => {
    await NavAid.followMe.start('4X-RTE');
    window.__sockets[0].connack();
    await window.__rest(60);
    window.__sent.length = 0;
    await NavAid.followMe.stop();
  });
  const out = await published(page);
  const tombstones = out.filter(p => p.empty);
  // A link that no longer says where the aeroplane IS must not still hand out where it was
  // going.
  expect(tombstones.some(p => p.topic.endsWith('/route'))).toBe(true);
  expect(tombstones.some(p => !p.topic.endsWith('/route'))).toBe(true);
});

test('the viewer is asked, and yes loads the plan', async ({ page }) => {
  await boot(page);
  const got = await page.evaluate(async () => {
    const F = NavAid.followMe;
    const link = await F.start('4X-RTE');
    window.__sockets[0].connack();
    await window.__rest(60);
    // Keep the sealed route packet, then become a viewer with a different route drawn.
    const fixFrame = await window.__fixFrame();
    const routeFrame = await window.__routeFrame();
    state.waypoints = [{ lat: 31.2, lng: 34.6, name: 'MINE' }, { lat: 31.4, lng: 34.7, name: 'OWN' }];
    syncLegs();
    const url = new URL(link);
    const asked = [];
    window.__answer(true, (text) => asked.push(text));
    await F.viewerStart({ search: url.search, hash: url.hash });
    const sub = window.__sockets[window.__sockets.length - 1];
    sub.connack();
    await window.__rest(20);
    sub.deliver(fixFrame);
    await window.__rest(20);
    sub.deliver(routeFrame.frame);
    await window.__rest(60);
    return { asked, names: state.waypoints.map(w => w.name) };
  });
  // It says which flight, and that loading replaces what is there.
  expect(got.asked.length).toBe(1);
  expect(got.asked[0]).toMatch(/LLHZ/);
  expect(got.asked[0]).toMatch(/replaces/i);
  expect(got.names).toEqual(['LLHZ', 'LLHA']);
});

// Reported: stopping the share produced "the pilot is sharing a route -- load it?" on the
// device that was following. Both topics are retained, and the route outlives the position:
// the position tombstone is what the stop waits for, while a stop forced by a relay that
// never answers leaves BOTH retained -- and either way a viewer subscribing afterwards is
// handed a plan with no aeroplane flying it. The plan is an attachment to a live position.
test('a route with no live position behind it is not offered', async ({ page }) => {
  await boot(page);
  const got = await page.evaluate(async () => {
    const F = NavAid.followMe;
    const link = await F.start('4X-RTE');
    window.__sockets[0].connack();
    await window.__rest(60);
    const routeFrame = await window.__routeFrame();
    // Both packets are captured while this device is still the publisher -- becoming a
    // viewer stops the share, and a stopped publisher sends tombstones, not fixes.
    const fixFrame = await window.__fixFrame();
    state.waypoints = [{ lat: 31.2, lng: 34.6, name: 'MINE' }, { lat: 31.4, lng: 34.7, name: 'OWN' }];
    syncLegs();
    let asked = 0;
    window.__answer(true, () => { asked++; });
    const url = new URL(link);
    await F.viewerStart({ search: url.search, hash: url.hash });
    const sub = window.__sockets[window.__sockets.length - 1];
    sub.connack();
    await window.__rest(20);
    // What a relay hands a viewer after a stop: the route still sitting there retained, and
    // a position topic that has been cleared.
    sub.deliver(routeFrame.frame);
    await window.__rest(80);
    const afterDeadLink = { asked, names: state.waypoints.map(w => w.name) };
    // ...and the same route, once an aeroplane is actually on the link, IS offered: this is
    // a question of timing, not a channel that has been switched off.
    sub.deliver(fixFrame);
    await window.__rest(80);
    return { afterDeadLink, asked, names: state.waypoints.map(w => w.name) };
  });
  expect(got.afterDeadLink.asked, 'asked about the plan of a flight that has ended').toBe(0);
  expect(got.afterDeadLink.names).toEqual(['MINE', 'OWN']);
  expect(got.asked, 'the held route was never offered once a fix arrived').toBe(1);
  expect(got.names).toEqual(['LLHZ', 'LLHA']);
});

// Reported: refreshing the page asks whether to load the route -- the one already on the
// map. Both topics are retained, so every reload re-delivers the same plan, and `routeOffered`
// lives in memory. A question whose answer changes nothing is how a prompt gets dismissed
// unread, and here OK and Cancel genuinely did the same thing.
test('the plan already on the map is not offered again', async ({ page }) => {
  await boot(page);
  const asked = await page.evaluate(async () => {
    const F = NavAid.followMe;
    const link = await F.start('4X-RTE');
    window.__sockets[0].connack();
    await window.__rest(60);
    const routeFrame = await window.__routeFrame();
    const fixFrame = await window.__fixFrame();
    // The viewer is already flying the pilot's plan -- which is what the map looks like
    // after a reload, once the accepted route has been restored from storage.
    let n = 0;
    window.__answer(true, () => { n++; });
    const url = new URL(link);
    await F.viewerStart({ search: url.search, hash: url.hash });
    const sub = window.__sockets[window.__sockets.length - 1];
    sub.connack();
    await window.__rest(20);
    sub.deliver(fixFrame);
    await window.__rest(20);
    sub.deliver(routeFrame.frame);
    await window.__rest(80);
    return { n, names: state.waypoints.map(w => w.name) };
  });
  expect(asked.n, 'asked about the route already loaded').toBe(0);
  expect(asked.names).toEqual(['LLHZ', 'LLHA']);
});

// ...and a NO has to survive the reload as well, or the question is back on the next refresh.
test('a plan already declined is not asked about again after a restart', async ({ page }) => {
  await boot(page);
  const got = await page.evaluate(async () => {
    const F = NavAid.followMe;
    const link = await F.start('4X-RTE');
    window.__sockets[0].connack();
    await window.__rest(60);
    const routeFrame = await window.__routeFrame();
    const fixFrame = await window.__fixFrame();
    state.waypoints = [{ lat: 31.2, lng: 34.6, name: 'MINE' }, { lat: 31.4, lng: 34.7, name: 'OWN' }];
    syncLegs();
    let n = 0;
    window.__answer(false, () => { n++; });
    const url = new URL(link);
    const watchOnce = async () => {
      await F.viewerStart({ search: url.search, hash: url.hash });
      const sub = window.__sockets[window.__sockets.length - 1];
      sub.connack();
      await window.__rest(20);
      sub.deliver(fixFrame);
      await window.__rest(20);
      sub.deliver(routeFrame.frame);
      await window.__rest(80);
    };
    await watchOnce();
    const first = n;
    // A fresh watch in the same tab: what a reload does, with the in-memory note gone.
    F.viewerStop();
    await watchOnce();
    return { first, total: n, names: state.waypoints.map(w => w.name) };
  });
  expect(got.first).toBe(1);
  expect(got.total, 'asked again about a plan already declined').toBe(1);
  expect(got.names, 'the viewer\'s own route was replaced anyway').toEqual(['MINE', 'OWN']);
});

// A fix that stopped arriving is the same thing a beat later: the banner calls it stale, and
// a stale aeroplane is not flying the plan either.
test('a route held against a stale fix is still not offered', async ({ page }) => {
  await boot(page);
  const asked = await page.evaluate(async () => {
    const F = NavAid.followMe;
    setTune('followMeStaleSec', 30);
    const link = await F.start('4X-RTE');
    window.__sockets[0].connack();
    await window.__rest(60);
    const routeFrame = await window.__routeFrame();
    let n = 0;
    window.__answer(true, () => { n++; });
    const url = new URL(link);
    const st = await F.viewerStart({ search: url.search, hash: url.hash });
    const sub = window.__sockets[window.__sockets.length - 1];
    sub.connack();
    await window.__rest(20);
    // A fix from an hour ago, as a retained packet from a finished flight would be.
    st.fix = { lat: 32.1, lng: 34.8, t: Date.now() - 3600000 };
    st.at = st.fix.t;
    sub.deliver(routeFrame.frame);
    await window.__rest(80);
    return n;
  });
  expect(asked).toBe(0);
});

test('no means no, and the same plan is not asked about twice', async ({ page }) => {
  await boot(page);
  const got = await page.evaluate(async () => {
    const F = NavAid.followMe;
    const link = await F.start('4X-RTE');
    window.__sockets[0].connack();
    await window.__rest(60);
    const fixFrame = await window.__fixFrame();
    const routeFrame = await window.__routeFrame();
    state.waypoints = [{ lat: 31.2, lng: 34.6, name: 'MINE' }, { lat: 31.4, lng: 34.7, name: 'OWN' }];
    syncLegs();
    const asked = [];
    window.__answer(false, (text) => asked.push(text));
    const url = new URL(link);
    await F.viewerStart({ search: url.search, hash: url.hash });
    const sub = window.__sockets[window.__sockets.length - 1];
    sub.connack();
    await window.__rest(20);
    sub.deliver(fixFrame);
    await window.__rest(20);
    sub.deliver(routeFrame.frame);
    await window.__rest(40);
    sub.deliver(routeFrame.frame);           // a reconnect re-delivers the retained packet
    await window.__rest(40);
    return { asked: asked.length, names: state.waypoints.map(w => w.name) };
  });
  expect(got.asked, 'asked again about a plan already declined').toBe(1);
  expect(got.names, 'the viewer\'s own route was replaced anyway').toEqual(['MINE', 'OWN']);
});

test('the gist can withdraw the whole channel', async ({ page }) => {
  await boot(page);
  const out = await page.evaluate(async () => {
    setTune('featureFollowMeRoute', false);
    await NavAid.followMe.start('4X-RTE');
    window.__sockets[0].connack();
    await window.__rest(60);
    return window.__sent.filter(f => (f[0] >> 4) === 3).map(f => {
      let at = 1, digit;
      do { digit = f[at++]; } while (digit & 0x80);
      const len = (f[at] << 8) | f[at + 1];
      return String.fromCharCode(...f.slice(at + 2, at + 2 + len));
    });
  });
  expect(out.some(t => t.endsWith('/route'))).toBe(false);
});

// ---- gzip -----------------------------------------------------------------------------
// The payload is RETAINED: it sits on a free public relay until the share stops, so the
// smaller copy is the polite one. JSON with the same keys repeated once per leg is the case
// gzip is best at -- a 20-waypoint plan with comm changes goes from about 7.6 KB to 0.6 KB.
// Compressed BEFORE sealing, because compressing ciphertext buys nothing.
const routePublishSize = (page) => page.evaluate(() => {
  const frame = window.__sent.filter(f => (f[0] >> 4) === 3).map(f => {
    let at = 1, digit;
    do { digit = f[at++]; } while (digit & 0x80);
    const len = (f[at] << 8) | f[at + 1];
    return { topic: String.fromCharCode(...f.slice(at + 2, at + 2 + len)), size: f.length };
  }).find(p => p.topic.endsWith('/route'));
  return frame ? frame.size : 0;
});

const bigRoute = (page) => page.evaluate(() => {
  state.waypoints = Array.from({ length: 20 }, (_, i) => ({
    lat: 32 + i * 0.05, lng: 34.8 + i * 0.03, name: 'WPT' + String(i).padStart(2, '0') }));
  syncLegs();
  state.notes = state.waypoints.slice(0, 10).map((w) => ({
    lat: w.lat, lng: w.lng, text: 'CONTACT HERZLIYA TOWER 122.6 AT ' + w.name,
    cc: w.name, freqName: 'HERZLIYA TWR', freq: '122.600' }));
});

test('the plan goes out compressed, and is a fraction of the size', async ({ page }) => {
  await boot(page);
  await bigRoute(page);
  await page.evaluate(async () => {
    await NavAid.followMe.start('4X-GZ');
    window.__sockets[0].connack();
    await window.__rest(60);
  });
  const gz = await routePublishSize(page);

  // The same route with compression taken away, for comparison and for the old-runtime path.
  await page.evaluate(() => { window.__CS = window.CompressionStream; delete window.CompressionStream; });
  await page.evaluate(async () => {
    window.__sent.length = 0;
    await NavAid.followMe.publishRoute(true);
    await window.__rest(40);
  });
  const plain = await routePublishSize(page);
  expect(plain).toBeGreaterThan(4000);
  expect(gz, 'gzip bought nothing: ' + gz + ' vs ' + plain).toBeLessThan(plain / 3);
});

test('a viewer reads either form', async ({ page }) => {
  await boot(page);
  await bigRoute(page);
  const got = await page.evaluate(async () => {
    const F = NavAid.followMe;
    const link = await F.start('4X-GZ');
    window.__sockets[0].connack();
    await window.__rest(60);
    const grab = () => window.__sent.filter(f => (f[0] >> 4) === 3).map(f => {
      let at = 1, digit;
      do { digit = f[at++]; } while (digit & 0x80);
      const len = (f[at] << 8) | f[at + 1];
      return { topic: String.fromCharCode(...f.slice(at + 2, at + 2 + len)), frame: f };
    }).find(p => p.topic.endsWith('/route'));
    const zipped = grab().frame;
    const fixFrame = await window.__fixFrame();
    // ...and the same plan from a publisher that could not compress.
    window.__CS = window.CompressionStream;
    delete window.CompressionStream;
    window.__sent.length = 0;
    await F.publishRoute(true);
    await window.__rest(40);
    const flat = grab().frame;
    window.CompressionStream = window.__CS;

    const read = async (frame) => {
      state.waypoints = [{ lat: 31.2, lng: 34.6, name: 'MINE' }, { lat: 31.4, lng: 34.7, name: 'OWN' }];
      syncLegs();
      // This test is about reading the packet, not about how often the question is asked:
      // the two forms carry the SAME plan, which a tab is only ever asked about once.
      try { sessionStorage.removeItem('navaid.followRouteAsked'); } catch (e) { /* none */ }
      F.viewerStop();
      const url = new URL(link);
      window.__answer(true);
      await F.viewerStart({ search: url.search, hash: url.hash });
      const sub = window.__sockets[window.__sockets.length - 1];
      sub.connack();
      await window.__rest(20);
      sub.deliver(fixFrame);
      await window.__rest(20);
      sub.deliver(frame);
      await window.__rest(80);
      return state.waypoints.length;
    };
    return { fromGz: await read(zipped), fromPlain: await read(flat) };
  });
  expect(got.fromGz, 'the gzipped plan did not load').toBe(20);
  expect(got.fromPlain, 'the uncompressed plan did not load').toBe(20);
});

test('a viewer that cannot inflate is left with the position, not an error', async ({ page }) => {
  await boot(page);
  await bigRoute(page);
  const got = await page.evaluate(async () => {
    const F = NavAid.followMe;
    const link = await F.start('4X-GZ');
    window.__sockets[0].connack();
    await window.__rest(60);
    const frame = window.__sent.filter(f => (f[0] >> 4) === 3).map(f => {
      let at = 1, digit;
      do { digit = f[at++]; } while (digit & 0x80);
      const len = (f[at] << 8) | f[at + 1];
      return { topic: String.fromCharCode(...f.slice(at + 2, at + 2 + len)), frame: f };
    }).find(p => p.topic.endsWith('/route')).frame;
    delete window.DecompressionStream;             // an iOS before 16.4
    state.waypoints = [{ lat: 31.2, lng: 34.6, name: 'MINE' }, { lat: 31.4, lng: 34.7, name: 'OWN' }];
    syncLegs();
    let asked = 0;
    window.__answer(true, () => { asked++; });
    const url = new URL(link);
    await F.viewerStart({ search: url.search, hash: url.hash });
    const sub = window.__sockets[window.__sockets.length - 1];
    sub.connack();
    await window.__rest(20);
    sub.deliver(frame);
    await window.__rest(80);
    return { asked, names: state.waypoints.map(w => w.name), watching: F.viewing() };
  });
  // No offer it cannot honour, no thrown error, and the watch -- which is what the link is
  // for -- carries on.
  expect(got.asked).toBe(0);
  expect(got.names).toEqual(['MINE', 'OWN']);
  expect(got.watching).toBe(true);
});

// Which compressor, or none, is the gist's to say: a relay that dislikes a format, or a fleet
// on a runtime whose CompressionStream misbehaves, should be a config push and not a release.
const routeEnvelopeKeys = (page, link) => page.evaluate(async (shared) => {
  // Read our own packet back the way a viewer does -- with the key out of the link -- so this
  // asserts what is actually on the wire rather than what the publisher meant to send.
  const rawKey = Uint8Array.from(
    // The fragment carries the verify key beside the AES key now: take the k value.
    atob(/(?:^#?|&)k=([^&]+)/.exec(new URL(shared).hash)[1].replace(/-/g, '+').replace(/_/g, '/')),
    c => c.charCodeAt(0));
  const frame = window.__sent.filter(f => (f[0] >> 4) === 3).map(f => {
    let at = 1, digit;
    do { digit = f[at++]; } while (digit & 0x80);
    const len = (f[at] << 8) | f[at + 1];
    return { topic: String.fromCharCode(...f.slice(at + 2, at + 2 + len)),
             body: f.slice(at + 2 + len) };
  }).find(p => p.topic.endsWith('/route'));
  if (!frame) return null;
  const key = await crypto.subtle.importKey('raw', rawKey, 'AES-GCM', false, ['decrypt']);
  const bytes = new Uint8Array(frame.body);
  const pt = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: bytes.subarray(0, 12) }, key, bytes.subarray(12));
  return JSON.parse(new TextDecoder().decode(pt));
}, link);

for (const format of ['gzip', 'deflate-raw']) {
  test('the gist picks the compressor: ' + format, async ({ page }) => {
    await boot(page);
    await bigRoute(page);
    const link = await page.evaluate(async (f) => {
      setTune('followMeRouteCompress', f);
      const out = await NavAid.followMe.start('4X-ZF');
      window.__sockets[0].connack();
      await window.__rest(60);
      return out;
    }, format);
    const env = await routeEnvelopeKeys(page, link);
    expect(env.zf, 'the packet does not say how it was compressed').toBe(format);
    expect(env.gz).toBeTruthy();
    expect(env.route, 'both forms in one packet').toBeUndefined();
  });
}

test('the gist can turn the compressor off entirely', async ({ page }) => {
  await boot(page);
  await bigRoute(page);
  const link = await page.evaluate(async () => {
    setTune('followMeRouteCompress', 'off');
    const out = await NavAid.followMe.start('4X-ZF');
    window.__sockets[0].connack();
    await window.__rest(60);
    return out;
  });
  const env = await routeEnvelopeKeys(page, link);
  expect(env.gz).toBeUndefined();
  expect(env.route, 'nothing to read').toBeTruthy();
});

test('a viewer inflates what the packet says it is, whatever the gist says now', async ({ page }) => {
  await boot(page);
  await bigRoute(page);
  const got = await page.evaluate(async () => {
    const F = NavAid.followMe;
    setTune('followMeRouteCompress', 'deflate-raw');
    const link = await F.start('4X-ZF');
    window.__sockets[0].connack();
    await window.__rest(60);
    const frame = window.__sent.filter(f => (f[0] >> 4) === 3).map(f => {
      let at = 1, digit;
      do { digit = f[at++]; } while (digit & 0x80);
      const len = (f[at] << 8) | f[at + 1];
      return { topic: String.fromCharCode(...f.slice(at + 2, at + 2 + len)), frame: f };
    }).find(p => p.topic.endsWith('/route')).frame;
    // The gist changes its mind while a retained packet from before is still on the relay.
    setTune('followMeRouteCompress', 'gzip');
    state.waypoints = [{ lat: 31.2, lng: 34.6, name: 'MINE' }, { lat: 31.4, lng: 34.7, name: 'OWN' }];
    syncLegs();
    window.__answer(true);
    const fixFrame = await window.__fixFrame();
    const url = new URL(link);
    await F.viewerStart({ search: url.search, hash: url.hash });
    const sub = window.__sockets[window.__sockets.length - 1];
    sub.connack();
    await window.__rest(20);
    sub.deliver(fixFrame);
    await window.__rest(20);
    sub.deliver(frame);
    await window.__rest(80);
    return state.waypoints.length;
  });
  // The format travels in the packet, so a reader never has to guess -- or agree.
  expect(got).toBe(20);
});
