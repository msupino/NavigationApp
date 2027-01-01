// @ts-check
// Public share: beside the private link, a pilot can tick Public, and every NavAid user with
// Extra layers -> NavAid pilots on Share & see sees the aircraft. Off unless ticked. The public
// packet is signed, not encrypted; a viewer holds each public id to the first key it saw.
const { test, expect } = require('./_setup');

async function boot(page) {
  await page.addInitScript(() => {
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
  await page.waitForFunction(() => !!(window.NavAid && NavAid.followMe && NavAid.publicPilots) && typeof setTune === 'function');
  // The page's load handler (ui.js) applies the pilots switch -- off here, so it stops the layer
  // and removes every pilot drawn. On a busy runner it ran after a test had already drawn one,
  // and the mark was gone before it could be tapped. Wait for it, and the tick it awaits.
  await page.waitForFunction(() => document.readyState === 'complete');
  await page.evaluate(() => new Promise(r => setTimeout(r, 0)));
  await page.evaluate(() => {
    setTune('featureFollowMe', true);
    window.gpsLiveOn = true;
    window.__pubs = () => window.__sent.filter(f => (f[0] >> 4) === 3).map(f => {
      let at = 1, digit;
      do { digit = f[at++]; } while (digit & 0x80);
      const len = (f[at] << 8) | f[at + 1];
      const qos = (f[0] >> 1) & 3;
      const body = f.slice(at + 2 + len + (qos ? 2 : 0));
      return { topic: String.fromCharCode(...f.slice(at + 2, at + 2 + len)), retain: f[0] & 1,
               text: new TextDecoder().decode(new Uint8Array(body)) };
    });
  });
}

async function share(page, isPublic) {
  return page.evaluate(async (pub) => {
    const F = NavAid.followMe;
    F.setPublic(pub);
    await F.start('4X-PUB');
    window.__sockets[0].connack();
    await new Promise(r => setTimeout(r, 20));
    await F.publish({ lat: 32.2, lng: 34.85, trk: 45, kt: 95, af: 2500 });
    await new Promise(r => setTimeout(r, 20));
    return window.__pubs();
  }, isPublic);
}

test('off by default: nothing goes on the public channel', async ({ page }) => {
  await boot(page);
  expect(await page.evaluate(() => NavAid.followMe.publicOn())).toBe(false);
  const pubs = await share(page, false);
  expect(pubs.some(p => p.topic.startsWith('navaid/public/'))).toBe(false);
  expect(pubs.some(p => p.topic.startsWith('navaid/follow/'))).toBe(true);   // the private link still works
});

test('public: a signed, readable, retained fix on the public channel -- and cleared on Stop', async ({ page }) => {
  await boot(page);
  const pubs = await share(page, true);
  const pub = pubs.find(p => p.topic.startsWith('navaid/public/v1/'));
  expect(pub).toBeTruthy();
  expect(pub.retain).toBe(1);
  const msg = JSON.parse(pub.text);                   // not encrypted: public means public
  expect(msg).toMatchObject({ v: 1, reg: '4X-PUB', lat: 32.2, lng: 34.85, af: 2500, kt: 95, trk: 45 });
  expect('mh' in msg).toBe(true);                     // the heading the pilot's screen shows
  expect(typeof msg.pk).toBe('string');
  expect(typeof msg.sig).toBe('string');
  // Its own id, not the private link's topic.
  const privateTopic = pubs.find(p => p.topic.startsWith('navaid/follow/')).topic;
  expect(privateTopic.includes(pub.topic.split('/').pop())).toBe(false);
  // Stop takes it off everyone's map.
  const after = await page.evaluate(async () => {
    window.__sent.length = 0;
    await NavAid.followMe.stop();
    return window.__pubs();
  });
  const cleared = after.find(p => p.topic === pub.topic);
  expect(cleared).toBeTruthy();
  expect(cleared.text).toBe('');
});

test('the layer draws signed public aircraft, refuses a forged one, and fades the silent', async ({ page }) => {
  await boot(page);
  const out = await page.evaluate(async () => {
    const F = NavAid.followMe, P = NavAid.publicPilots;
    // Two keys: the aircraft's own, and a forger's.
    const mk = async () => {
      const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
      return { signKey: pair.privateKey, verifyB64: F._b64url.from(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))) };
    };
    const own = await mk(), forger = await mk();
    const id = await F._publicIdForKey(own.verifyB64);   // the id is the key's fingerprint
    const topic = 'navaid/public/v1/' + id;
    const now = Date.now();
    const a = await F._publicPacket(own, { reg: '4X-AAA', lat: 32.1, lng: 34.9, af: 3000, kt: 100, mh: 45, trk: 50, t: now - 1000 });
    await P._onMessage(topic, a);
    const first = P.list();
    const forged = await F._publicPacket(forger, { reg: '4X-AAA', lat: 31.0, lng: 34.0, af: 0, kt: 0, trk: 0, t: now });
    await P._onMessage(topic, forged);
    const afterForge = P.list();
    const lab = document.querySelector('.public-pilot-mark .follow-me-label');
    const label = { who: lab.querySelector('b').textContent, readout: lab.querySelector('small').textContent };
    // Silent past the dim threshold.
    setTune('followMePublicDimSec', 10);
    const other = await mk();
    const otherId = await F._publicIdForKey(other.verifyB64);
    const old = await F._publicPacket(other, { reg: '4X-OLD', lat: 32.2, lng: 34.9, af: 3000, kt: 100, trk: 90, t: now - 60000 });
    await P._onMessage('navaid/public/v1/' + otherId, old, true);    // the relay's retained copy
    P._sweep();
    const stale = P.list().find(p => p.id === otherId).stale;
    const staleLabel = [...document.querySelectorAll('.public-pilot-mark small')].map(e => e.textContent).find(t => /min/.test(t));
    // Cleared by its owner: gone.
    await P._onMessage(topic, new Uint8Array(0));
    return { first, afterForge, label, stale, staleLabel, after: P.list().map(p => p.id), otherId };
  });
  expect(out.first).toHaveLength(1);
  expect(out.first[0]).toMatchObject({ reg: '4X-AAA', lat: 32.1, af: 3000 });
  expect(out.afterForge[0].lat).toBe(32.1);            // the forger did not move it
  expect(out.label).toEqual({ who: '4X-AAA', readout: '100 kt · 3000 ft' });   // the icon shows the direction
  expect(out.stale).toBe(true);
  expect(out.staleLabel).toBe('100 kt · 3000 ft · 1 min');   // how long ago it was last heard
  expect(out.after).toEqual([out.otherId]);
});

test('Extra layers has the switch, and the share dialog the Public option', async ({ page }) => {
  await boot(page);
  const box = await page.evaluate(() => {
    const cb = document.getElementById('public-pilots-cb');
    return { exists: !!cb, frameHidden: document.getElementById('public-pilots-frame').hidden };
  });
  expect(box).toEqual({ exists: true, frameHidden: false });
  await page.evaluate(() => { window.__answer = askFollowMeCode('4X-PUB'); });
  const dlg = page.locator('.follow-me-ask-modal');
  await expect(dlg.locator('.follow-me-public-cb')).not.toBeChecked();
  await dlg.locator('.follow-me-public-cb').check();
  await dlg.getByRole('button', { name: 'Share' }).click();
  expect(await page.evaluate(() => NavAid.followMe.publicOn())).toBe(true);
});

// Asked: "all users, not all pilots". Everyone with NavAid open can see a public share, so the
// switch, its tooltip and its toast say users, as the share dialog does.
for (const [lang, who, not] of [['en', 'every NavAid user', 'every NavAid pilot'], ['he', 'כל משתמשי NavAid', 'כל טייסי NavAid']]) {
  test(`Public says every user sees you, not every pilot (${lang})`, async ({ page }) => {
    await page.goto(`?lang=${lang}&nogist`);
    await page.waitForFunction(() => (document.querySelector('[data-i18n="tbFollowMePublic"]') || {}).textContent);
    const said = await page.evaluate(() => [
      document.querySelector('[data-i18n="tbFollowMePublic"]').textContent,
      document.querySelector('[data-i18n-title="tbFollowMePublicTitle"]').title,
      S.followMePublicOnToast, S.followMePublic, S.ppTipShare]);
    for (const s of said) {
      expect(s).toContain(who);
      expect(s).not.toContain(not);
    }
  });
}

test('others are shown only while this device shares publicly -- or on the secret link', async ({ page }) => {
  await boot(page);
  const out = await page.evaluate(async () => {
    const F = NavAid.followMe, P = NavAid.publicPilots;
    const before = P.allowed();
    F.setPublic(true);
    await F.start('4X-SEE');
    window.__sockets[0].connack();
    await new Promise(r => setTimeout(r, 20));
    const sharingPublic = P.allowed();
    F.setPublic(false);
    const sharingPrivate = P.allowed();
    await F.stop();
    // The secret viewing link: its SHA-256 is what the app holds.
    const secret = 'test-secret';
    const hex = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret))))
      .map(b => b.toString(16).padStart(2, '0')).join('');
    setTune('publicPilotsViewHash', hex);
    const wrong = await P.unlock('not-it');
    const right = await P.unlock(secret);
    return { before, sharingPublic, sharingPrivate, wrong, right, after: P.allowed() };
  });
  expect(out).toEqual({ before: false, sharingPublic: true, sharingPrivate: false, wrong: false, right: true, after: true });
});

// NavAid pilots is one control: Off / See others / Share & see. Seeing others is the other half
// of being seen, so "See others" alone is for a secret pilots link only -- dimmed, never hidden,
// and it says why.
// The control lives in Extra layers: open that menu, the way a pilot reaches it.
const openLayers = async (page) => {
  const sec = await page.evaluate(() => document.getElementById('public-pilots-frame').closest('.tb-section').dataset.sec);
  if (!(await page.locator('#public-pilots-mode').isVisible())) {
    await page.locator('.tb-section[data-sec="' + sec + '"] > .tb-section-head').click();
  }
  await expect(page.locator('#public-pilots-mode')).toBeVisible();
};
const mode = (page) => page.evaluate(() => [...document.querySelectorAll('#public-pilots-mode [data-mode]')]
  .filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.dataset.mode).join());

test('Off is chosen to begin with, and See others is dimmed with the reason', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => window.refreshPublicPilotsFeature());
  await openLayers(page);
  expect(await mode(page)).toBe('off');
  // The choice is said in words under the control.
  await expect(page.locator('#public-pilots-hint')).toHaveText('Other NavAid pilots are not shown, and they cannot see you.');
  const see = page.locator('#public-pilots-mode [data-mode="see"]');
  await expect(see).toBeVisible();
  await expect(see).toHaveClass(/is-dim/);
  await expect(see).toHaveAttribute('title', /Share & see/);
  await expect(page.locator('#public-pilots-mode [data-mode="share"]')).not.toHaveClass(/is-dim/);
  // Pressing it anyway (aria-disabled, so forced) changes nothing and says why.
  await see.click({ force: true });
  await expect(page.locator('.toast').last()).toContainText('Share & see');
  expect(await mode(page)).toBe('off');
});

test('Share & see starts a public share through the usual identifier step, and shows everyone', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => window.refreshPublicPilotsFeature());
  await openLayers(page);
  await page.locator('#public-pilots-mode [data-mode="share"]').click();
  const dlg = page.locator('.follow-me-ask-modal');
  await expect(dlg).toBeVisible();
  // The dialog's own Public box already says what was asked for.
  await expect(dlg.locator('.follow-me-public-cb')).toBeChecked();
  await dlg.locator('input[type="text"], input:not([type])').first().fill('4X-ONE');
  await dlg.getByRole('button', { name: 'Share' }).click();
  await page.waitForFunction(() => window.__sockets.length > 0);
  await page.evaluate(() => window.__sockets[0].connack());
  await expect.poll(() => page.evaluate(() => NavAid.followMe.sharing() && NavAid.followMe.publicOn())).toBe(true);
  await expect.poll(() => mode(page)).toBe('share');
  await expect(page.locator('#public-pilots-hint')).toHaveText(/and they see you/);
  await expect.poll(() => page.evaluate(() => NavAid.publicPilots.running())).toBe(true);
  expect(await page.evaluate(() => localStorage.getItem('navaid.showPublicPilots'))).toBe('1');
});

test('Share & see cancelled at the identifier leaves nothing switched on', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => window.refreshPublicPilotsFeature());
  await openLayers(page);
  await page.locator('#public-pilots-mode [data-mode="share"]').click();
  const dlg = page.locator('.follow-me-ask-modal');
  await expect(dlg).toBeVisible();
  await dlg.getByRole('button', { name: 'Cancel' }).click();
  await expect.poll(() => page.evaluate(() => ({
    sharing: NavAid.followMe.sharing(), pub: NavAid.followMe.publicOn(),
    view: document.getElementById('public-pilots-cb').checked }))).toEqual({ sharing: false, pub: false, view: false });
  expect(await mode(page)).toBe('off');
});

test('Off takes this aircraft off the public map and stops showing others; the private link goes on', async ({ page }) => {
  await boot(page);
  await page.evaluate(async () => {
    NavAid.followMe.setPublic(true);
    await NavAid.followMe.start('4X-OFF');
    window.__sockets[0].connack();
    document.getElementById('public-pilots-cb').checked = true;
    window.refreshPublicPilotsFeature();
  });
  await expect.poll(() => mode(page)).toBe('share');
  await openLayers(page);
  await page.locator('#public-pilots-mode [data-mode="off"]').click();
  expect(await page.evaluate(() => ({
    sharing: NavAid.followMe.sharing(), pub: NavAid.followMe.publicOn(), running: NavAid.publicPilots.running(),
  }))).toEqual({ sharing: true, pub: false, running: false });
  expect(await mode(page)).toBe('off');
});

test('See others works on a secret pilots link, without sharing', async ({ page }) => {
  await boot(page);
  await page.evaluate(async () => {
    const secret = 'test-secret';
    const hex = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret))))
      .map(b => b.toString(16).padStart(2, '0')).join('');
    setTune('publicPilotsViewHash', hex);
    await NavAid.publicPilots.unlock(secret);
    window.refreshPublicPilotsFeature();
  });
  await openLayers(page);
  const see = page.locator('#public-pilots-mode [data-mode="see"]');
  await expect(see).not.toHaveClass(/is-dim/);
  await see.click();
  expect(await mode(page)).toBe('see');
  await expect(page.locator('#public-pilots-hint')).toHaveText(/They do not see you/);
  expect(await page.evaluate(() => NavAid.followMe.sharing())).toBe(false);
  await expect.poll(() => page.evaluate(() => NavAid.publicPilots.running())).toBe(true);
});

test('the aircraft and its label grow a little zoomed in, and shrink a little zoomed out', async ({ page }) => {
  await boot(page);
  const out = await page.evaluate(async () => {
    const F = NavAid.followMe, P = NavAid.publicPilots;
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const k = { signKey: pair.privateKey, verifyB64: F._b64url.from(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))) };
    const size = async (z) => {
      map.setView([32.1, 34.9], z, { animate: false });
      await P._onMessage('navaid/public/v1/' + await F._publicIdForKey(k.verifyB64), await F._publicPacket(k, { reg: 'X', lat: 32.1, lng: 34.9, af: 1000, kt: 90, trk: 0, t: Date.now() + z }));
      const el = document.querySelector('.public-pilot-mark');
      return { icon: el.offsetWidth, font: parseFloat(getComputedStyle(el.querySelector('.follow-me-label')).fontSize) };
    };
    return { z7: await size(7), z9: await size(9), z12: await size(12) };
  });
  expect(out.z12.icon).toBeGreaterThan(out.z9.icon);
  expect(out.z9.icon).toBeGreaterThan(out.z7.icon);
  expect(out.z12.font).toBeGreaterThan(out.z9.font);
  expect(out.z12.icon / out.z9.icon).toBeLessThanOrEqual(1.6);
});

test('a packet under another pilot id is refused even by a viewer that never saw the real key', async ({ page }) => {
  await boot(page);
  const out = await page.evaluate(async () => {
    const F = NavAid.followMe, P = NavAid.publicPilots;
    const mk = async () => {
      const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
      return { signKey: pair.privateKey, verifyB64: F._b64url.from(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))) };
    };
    const victim = await mk(), forger = await mk();
    const victimId = await F._publicIdForKey(victim.verifyB64);
    // The forger's retained packet is the first thing a newcomer sees under the victim's id.
    await P._onMessage('navaid/public/v1/' + victimId, await F._publicPacket(forger, { reg: 'FAKE', lat: 31, lng: 34, t: Date.now() }), true);
    const afterForged = P.list().length;
    await P._onMessage('navaid/public/v1/' + victimId, await F._publicPacket(victim, { reg: 'REAL', lat: 32, lng: 35, t: Date.now() }));
    return { afterForged, list: P.list().map(p => p.reg) };
  });
  expect(out.afterForged).toBe(0);
  expect(out.list).toEqual(['REAL']);
});

test('a live packet from a phone whose clock runs behind is not shown as silent', async ({ page }) => {
  await boot(page);
  const stale = await page.evaluate(async () => {
    const F = NavAid.followMe, P = NavAid.publicPilots;
    setTune('followMePublicDimSec', 10);
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const k = { signKey: pair.privateKey, verifyB64: F._b64url.from(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))) };
    const id = await F._publicIdForKey(k.verifyB64);
    await P._onMessage('navaid/public/v1/' + id, await F._publicPacket(k, { reg: 'SLOW', lat: 32, lng: 35, t: Date.now() - 120000 }), false);
    P._sweep();
    return P.list()[0].stale;
  });
  expect(stale).toBe(false);
});

for (const form of ['?pilots=', '#pilots=']) {
  test(`the secret viewing link (${form}) is taken out of the address before anything can report it`, async ({ page }) => {
    await page.addInitScript(() => { window.__hrefAtGa = null; });
    // A secret whose hash the test sets as the gist would.
    const url = form === '?pilots=' ? '?lang=en&nogist&pilots=test-secret' : '?lang=en&nogist#pilots=test-secret';
    await page.goto(url);
    await page.waitForFunction(() => !!(window.NavAid && NavAid.publicPilots));
    const out = await page.evaluate(() => ({ href: location.href,
      stored: Object.keys(sessionStorage).concat(Object.keys(localStorage)).filter(k => /secret/i.test(k) || /test-secret/.test(String(sessionStorage.getItem(k) || localStorage.getItem(k)))) }));
    expect(out.stored).toEqual([]);                   // never written to storage
    expect(out.href).not.toContain('test-secret');
    expect(out.href).not.toContain('pilots=');
  });
}

test('the label reads in the dark theme too: light text on its dark backing', async ({ page }) => {
  await page.addInitScript(() => { try { localStorage.setItem('navaid.theme', 'dark'); } catch (e) {} });
  await boot(page);
  const c = await page.evaluate(async () => {
    const F = NavAid.followMe, P = NavAid.publicPilots;
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const k = { signKey: pair.privateKey, verifyB64: F._b64url.from(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))) };
    await P._onMessage('navaid/public/v1/' + await F._publicIdForKey(k.verifyB64), await F._publicPacket(k, { reg: 'QQQQ', lat: 32, lng: 35, kt: 41, af: 1049, t: Date.now() }));
    const cs = getComputedStyle(document.querySelector('.public-pilot-label'));
    const lum = (rgb) => { const [r, g, b] = rgb.match(/\d+(\.\d+)?/g).map(Number); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    return { text: lum(cs.color), bg: lum(cs.backgroundColor) };
  });
  expect(c.text - c.bg).toBeGreaterThan(120);   // light on dark, well apart
});

test('an oversized packet is not even decoded', async ({ page }) => {
  await boot(page);
  const n = await page.evaluate(async () => {
    const P = NavAid.publicPilots;
    const big = new TextEncoder().encode(JSON.stringify({ v: 1, pad: 'x'.repeat(5000) }));
    const realParse = JSON.parse; let parsed = 0;
    JSON.parse = (...a) => { parsed++; return realParse(...a); };
    await P._onMessage('navaid/public/v1/AbCdEfGhIjKlMnOpQrSt', big);
    JSON.parse = realParse;
    return parsed;
  });
  expect(n).toBe(0);
});

test('this device never draws its own aircraft -- not even under an older id from a previous link', async ({ page }) => {
  await boot(page);
  const out = await page.evaluate(async () => {
    const F = NavAid.followMe, P = NavAid.publicPilots;
    const mk = async () => {
      const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
      return { signKey: pair.privateKey, verifyB64: F._b64url.from(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))) };
    };
    const old = await mk();
    const oldId = await F._publicIdForKey(old.verifyB64);
    localStorage.setItem('navaid.followMePublicId', JSON.stringify([oldId]));   // a previous link's id
    // As another tab's write arrives. (A plain Event with the key set on it: CodeQL models the
    // StorageEvent constructor with one parameter and flags the init dictionary.)
    const ev = new Event('storage');
    Object.defineProperty(ev, 'key', { value: 'navaid.followMePublicId' });
    window.dispatchEvent(ev);
    await P._onMessage('navaid/public/v1/' + oldId, await F._publicPacket(old, { reg: 'ME-OLD', lat: 32, lng: 35, t: Date.now() }), true);
    return P.list().length;
  });
  expect(out).toBe(0);
});

test('Public can be switched on and off during a share, from the menu', async ({ page }) => {
  await boot(page);
  const out = await page.evaluate(async () => {
    const F = NavAid.followMe;
    await F.start('4X-MID');
    window.__sockets[0].connack();
    await new Promise(r => setTimeout(r, 20));
    refreshFollowMeControl();
    const cb = document.getElementById('follow-me-public-cb');
    const row = document.getElementById('follow-me-public-row');
    const before = { hidden: row.hidden, checked: cb.checked };
    window.__sent.length = 0;
    cb.checked = true; cb.dispatchEvent(new Event('change'));
    await F.publish({ lat: 32.2, lng: 34.85, trk: 45, kt: 95, af: 2500 });
    await new Promise(r => setTimeout(r, 20));
    const went = window.__pubs().some(p => p.topic.startsWith('navaid/public/v1/') && p.text);
    window.__sent.length = 0;
    cb.checked = false; cb.dispatchEvent(new Event('change'));
    await new Promise(r => setTimeout(r, 20));
    const cleared = window.__pubs().some(p => p.topic.startsWith('navaid/public/v1/') && !p.text);
    return { before, went, cleared, on: F.publicOn() };
  });
  expect(out.before).toEqual({ hidden: false, checked: false });
  expect(out.went).toBe(true);        // switched on mid-share: on the public channel from the next fix
  expect(out.cleared).toBe(true);     // switched off: taken off it at once
  expect(out.on).toBe(false);
});

// Public sharing turned on in the Follow me dialog, not here, is still Share & see: you are seen,
// so you see -- the control does not claim Off and "they cannot see you" (reported).
test('a public share started from the Follow me dialog shows as Share & see, with the others on the map', async ({ page }) => {
  await boot(page);
  await page.evaluate(async () => {
    NavAid.followMe.setPublic(true);
    await NavAid.followMe.start('4X-DLG');
    window.__sockets[0].connack();
    window.refreshPublicPilotsFeature();
  });
  await openLayers(page);
  await expect.poll(() => mode(page)).toBe('share');
  await expect(page.locator('#public-pilots-hint')).toHaveText(/and they see you/);
  await expect.poll(() => page.evaluate(() => NavAid.publicPilots.running())).toBe(true);
});

test('See others is open while sharing publicly: it hides you and keeps showing the others until the share ends', async ({ page }) => {
  await boot(page);
  await page.evaluate(async () => {
    NavAid.followMe.setPublic(true);
    await NavAid.followMe.start('4X-HIDE');
    window.__sockets[0].connack();
    window.refreshPublicPilotsFeature();
  });
  await openLayers(page);
  const see = page.locator('#public-pilots-mode [data-mode="see"]');
  await expect(see).not.toHaveClass(/is-dim/);
  await see.click();
  expect(await page.evaluate(() => ({
    sharing: NavAid.followMe.sharing(), pub: NavAid.followMe.publicOn(), running: NavAid.publicPilots.running(),
  }))).toEqual({ sharing: true, pub: false, running: true });
  expect(await mode(page)).toBe('see');
  await expect(page.locator('#public-pilots-hint')).toHaveText(/They do not see you/);
  // The share ends: so does seeing without being seen.
  // Noticed by itself (the share watch), not by a refresh from the test.
  await page.evaluate(async () => { await NavAid.followMe.stop(); });
  await expect.poll(() => page.evaluate(() => NavAid.publicPilots.running()), { timeout: 6000 }).toBe(false);
  expect(await mode(page)).toBe('off');
  await expect(see).toHaveClass(/is-dim/);
});

test('seeing without being seen does not carry over to the next share', async ({ page }) => {
  await boot(page);
  const out = await page.evaluate(async () => {
    const F = NavAid.followMe, P = NavAid.publicPilots;
    F.setPublic(true);
    await F.start('4X-ONE');
    window.__sockets[0].connack();
    P.setKeepSeeing(true);
    F.setPublic(false);
    const during = P.allowed();
    await F.stop();
    // The next share is private: the bargain starts over.
    await F.start('4X-TWO');
    window.__sockets[window.__sockets.length - 1].connack();
    return { during, next: P.allowed(), keep: P.keepSeeing() };
  });
  expect(out).toEqual({ during: true, next: false, keep: false });
});

test('Share & see during a private share goes public on the spot, with no dialog', async ({ page }) => {
  await boot(page);
  await page.evaluate(async () => {
    await NavAid.followMe.start('4X-PRIV');
    window.__sockets[0].connack();
    window.refreshPublicPilotsFeature();
  });
  await openLayers(page);
  await page.locator('#public-pilots-mode [data-mode="share"]').click();
  await expect(page.locator('.follow-me-ask-modal')).toHaveCount(0);
  expect(await page.evaluate(() => NavAid.followMe.sharing() && NavAid.followMe.publicOn())).toBe(true);
  await expect.poll(() => mode(page)).toBe('share');
  await expect.poll(() => page.evaluate(() => NavAid.publicPilots.running())).toBe(true);
});

// Asked: "an inspector for a NavAid shared location, like ADS-B has". Tapping a pilot opens a
// read-only panel -- registration, altitude, speed, track, heading, last heard, position -- with
// Follow; it follows the next fix, and goes when the pilot stops being heard.
test('tapping a NavAid pilot opens its inspector, which follows its fixes and goes with it', async ({ page }) => {
  await boot(page);
  const topic = await page.evaluate(async () => {
    const F = NavAid.followMe, P = NavAid.publicPilots;
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    window.__k = { signKey: pair.privateKey, verifyB64: F._b64url.from(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))) };
    const t = 'navaid/public/v1/' + await F._publicIdForKey(window.__k.verifyB64);
    // Sharing shows our own position, and the panel normally stays shut while it does; a pilot,
    // like an ADS-B aircraft, is the exception -- they show only while you share (gps.js).
    map.setView([32.1, 34.9], 10, { animate: false });
    await P._onMessage(t, await F._publicPacket(window.__k, { reg: '4X-CDO', lat: 32.1, lng: 34.9, af: 3500, kt: 105, mh: 40, trk: 45, t: Date.now() - 1000 }));
    return t;
  });
  const mark = page.locator('.public-pilot-mark');
  await expect(mark).toHaveAttribute('role', 'button');
  const box = await mark.boundingBox();
  expect(Math.max(box.width, box.height)).toBeGreaterThan(0);
  // The hit area is at least 44 px whatever the icon's size.
  const hit = await mark.evaluate(el => { const s = getComputedStyle(el, '::before'); return [parseFloat(s.width), parseFloat(s.height)]; });
  expect(Math.min(...hit)).toBeGreaterThanOrEqual(44);
  await mark.click();
  await expect(page.locator('#inspector')).toBeVisible();
  await expect(page.locator('#insp-title')).toHaveValue('4X-CDO');
  const rows = await page.locator('#insp-body').innerText();
  expect(rows).toMatch(/3500 ft/);
  expect(rows).toMatch(/105 kt/);
  expect(rows).toMatch(/°M · 045°T/);
  expect(rows).toMatch(/Last update/);
  // Follow, then a new fix: the panel reads it and the map keeps the pilot in view.
  await page.locator('#insp-pilot-follow').click();
  await expect(page.locator('#insp-pilot-follow')).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(async (t) => {
    const F = NavAid.followMe;
    await NavAid.publicPilots._onMessage(t, await F._publicPacket(window.__k, { reg: '4X-CDO', lat: 32.3, lng: 35.0, af: 4500, kt: 110, mh: 40, trk: 45, t: Date.now() }));
  }, topic);
  await expect(page.locator('#insp-body')).toContainText('4500 ft');
  const c = await page.evaluate(() => map.getCenter());
  expect(Math.abs(c.lat - 32.3)).toBeLessThan(0.01);
  // The pilot stops sharing: the panel goes.
  await page.evaluate(async (t) => { await NavAid.publicPilots._onMessage(t, new Uint8Array(0)); }, topic);
  await expect(page.locator('#inspector')).toBeHidden();
});

// Asked: "stopping share location should disable sharing". Turning Location off by its button
// stops Follow me too, with a note, so a link left open never shows a frozen aircraft as current.
// The simulator still flying one keeps it going.
test('turning Location off stops Follow me sharing, and says so', async ({ page }) => {
  await boot(page);
  await share(page, false);
  expect(await page.evaluate(() => NavAid.followMe.sharing())).toBe(true);
  await page.evaluate(() => { window.gpsLiveOn = true; if (typeof refreshGpsLiveButton === 'function') refreshGpsLiveButton(); });
  await page.evaluate(() => document.getElementById('gps-live').click());
  await expect.poll(() => page.evaluate(() => NavAid.followMe.sharing())).toBe(false);
  await expect(page.locator('.toast, #toast, [role="status"]').filter({ hasText: 'Follow me sharing stopped too' }).first()).toBeVisible();
});

test('with the simulator flying, turning Location off keeps Follow me sharing', async ({ page }) => {
  await boot(page);
  await share(page, false);
  await page.evaluate(() => { window.gpsLiveOn = true; window.simOn = true; });
  await page.evaluate(() => document.getElementById('gps-live').click());
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => NavAid.followMe.sharing())).toBe(true);
});
