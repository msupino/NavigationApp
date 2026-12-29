// @ts-check
// Reported from a phone: the zoom buttons cover the lat/long box. The readouts are floated
// to the LEFT of the bottom-right control column by a fixed clearance written for the
// DESKTOP column (30px buttons). The touch pass later grew those buttons to 44px, so on
// every phone the readout's right edge slid underneath them — a box you cannot read while
// the map is the only thing on screen.
const { test, expect } = require('./_setup');

const PHONE = { width: 390, height: 780 };

async function boot(page, size) {
  await page.setViewportSize(size);
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof map !== 'undefined' &&
    !!document.getElementById('coord-readout'));
}

// Show all three readouts with representative content; they are hidden until the pointer
// has been over the map, which a touch device never does on its own.
const showReadouts = (page) => page.evaluate(() => {
  const put = (id, text) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.style.display = 'block';
    el.textContent = text;
  };
  put('coord-readout', "N 32°10.5' E 034°50.1'");
  put('vor-readout', 'BGN R-215 12.4');
  put('wind-readout', '270/15');
});

const boxes = (page) => page.evaluate(() => {
  const r = (sel) => {
    const e = document.querySelector(sel);
    if (!e) return null;
    const b = e.getBoundingClientRect();
    return b.width && b.height ? { x: b.left, y: b.top, r: b.right, b: b.bottom } : null;
  };
  const overlap = (a, c) => !!a && !!c && !(a.r <= c.x || a.x >= c.r || a.b <= c.y || a.y >= c.b);
  const zoom = r('.leaflet-control-zoom');
  const dial = r('#rotate-dial');
  const out = {};
  for (const [name, sel] of [['coord', '#coord-readout'], ['vor', '#vor-readout'], ['wind', '#wind-readout']]) {
    const box = r(sel);
    out[name] = box ? { overZoom: overlap(box, zoom), overDial: overlap(box, dial), right: box.r } : null;
  }
  out.zoomLeft = zoom ? zoom.x : null;
  return out;
});

test('on a phone the readouts clear the zoom column', async ({ page }) => {
  await boot(page, PHONE);
  await showReadouts(page);
  const out = await boxes(page);
  expect(out.coord).not.toBeNull();
  expect(out.coord.overZoom).toBe(false);
  expect(out.coord.overDial).toBe(false);
  // Not merely "not overlapping": it must sit fully to the LEFT of the column, which is
  // what keeps it readable when the buttons grow again.
  expect(out.coord.right).toBeLessThanOrEqual(out.zoomLeft);
  for (const name of ['vor', 'wind']) {
    if (!out[name]) continue;
    expect(out[name].overZoom, name + ' readout overlaps the zoom column').toBe(false);
    expect(out[name].overDial, name + ' readout overlaps the rotation dial').toBe(false);
  }
});

test('the desktop layout is unchanged', async ({ page }) => {
  await boot(page, { width: 1280, height: 800 });
  await showReadouts(page);
  const out = await boxes(page);
  expect(out.coord.overZoom).toBe(false);
  expect(out.coord.overDial).toBe(false);
});

// Reported with a picture: "propose a different layout for lat long, it looks bad on mobile", and "vor1 and
// vor2 are stacked on it when active". One small card: the VOR lines, then the coordinates.
for (const lang of ['en', 'he']) for (const theme of ['light', 'dark']) {
  test(`phone, ${lang}, ${theme}: the coordinates and both VOR lines are one card, clear of what is around it`, async ({ page }) => {
    await page.addInitScript((t) => { localStorage.setItem('navaid.theme', t); window.__navaidNoDisclaimer = true; }, theme);
    await page.setViewportSize(PHONE);
    await page.goto(`?lang=${lang}&nogist`);
    await page.waitForFunction(() => document.body.classList.contains('deck-on') && typeof vors !== 'undefined' && vors && vors.length > 3);
    const look = () => page.evaluate(() => {
      const r = (s) => { const e = document.querySelector(s); return e && e.getClientRects().length ? e.getBoundingClientRect() : null; };
      const hit = (a, b) => !!(a && b && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom);
      const card = r('.pos-card'), c = r('#coord-readout'), v = r('#vor-readout');
      const inside = (a) => a.left >= card.left && a.right <= card.right && a.top >= card.top && a.bottom <= card.bottom;
      const bg = (s) => getComputedStyle(document.querySelector(s)).backgroundColor;
      return { h: Math.round(card.height), inside: inside(c) && (!v || inside(v)), order: !v || v.bottom <= c.top + 1, vor: !!v,
        flat: ['#coord-readout', '#vor-readout'].every((s) => bg(s) === 'rgba(0, 0, 0, 0)'), like: bg('.pos-card') === bg('.zoom-readout'),
        hits: ['.leaflet-control-zoom', '.zoom-readout', '#legend-toggle', '.edit-col-ctrl', '#deck-bar', '#route-summary', '#wind-readout'].filter((s) => hit(card, r(s))) };
    });
    await page.evaluate(() => { setReferenceVor(''); setReferenceVor2(''); state.waypoints = [{ lat: 32.18, lng: 34.83, name: 'LLHZ' }, { lat: 32.6, lng: 35.23, name: 'LLMG' }]; syncLegs();
      state.wind = { dir: 270, speed: 15 }; window.showWind = true; refreshWindReadout(); draw(); map.setView([32, 34.9], 10, { animate: false }); showCenterCoord(); });
    await page.waitForTimeout(300);
    const one = await look();
    expect(one).toMatchObject({ inside: true, vor: false, flat: true, like: true, hits: [] });
    expect(one.h).toBeLessThanOrEqual(32);
    await page.evaluate(() => { setReferenceVor('BGN'); setReferenceVor2('NAT'); showCenterCoord(); });
    await expect.poll(async () => (await look()).hits).toEqual([]);
    const three = await look();
    expect(three).toMatchObject({ inside: true, vor: true, order: true, flat: true });
    expect(three.h).toBeLessThanOrEqual(72);
  });
}
