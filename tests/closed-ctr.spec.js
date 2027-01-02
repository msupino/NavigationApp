// @ts-check
// Asked: "can a closed notam airodrome, show as a closed ctr?" The control zone of a field a NOTAM
// closes is hatched in red, with "AD closed" above it. Never "CTR closed": the NOTAM shuts the
// aerodrome, not the airspace around it.
const { test, expect } = require('./_setup');
test.use({ timezoneId: 'Asia/Jerusalem' });

const NOW = Date.UTC(2027, 0, 2, 5, 50);
const closure = (icao, over) => Object.assign({ id: 'A' + icao, icao, type: 'FALT', text: 'AD CLSD TO ALL FLT, EXC PPR FLT FM NOTAM OFFICE.',
  start: '2027-01-01T23:42:00Z', end: '2027-01-02T23:59:00Z', geom: null }, over);

async function boot(page, list, lang) {
  await page.clock.setFixedTime(new Date(NOW));
  await page.goto('?lang=' + (lang || 'en') + '&nogist');
  await page.waitForFunction(() => window.NavAid && NavAid.fieldClosed && NavAid.runwayRules && Array.isArray(airfields) && Array.isArray(notams));
  await page.evaluate(async (l) => {
    clearBootLoading();
    await loadAirspace();
    showAirspace = false; window.showNotam = false; showAirfields = true;
    map.setView([32.2, 34.9], 10, { animate: false });
    new Function('n', 'notams = n;')(l); draw();
  }, list);
}
const zones = (page) => page.evaluate(() => { draw(); return NavAid.fieldClosed.zones().map(z => z.code); });

test('each closed field with a control zone has it marked, the Airspace layer off; a strip without one keeps the cross', async ({ page }) => {
  await boot(page, ['LLBG', 'LLHA', 'LLHZ', 'LLER', 'LLIB', 'LLMZ'].map(c => closure(c)));
  expect((await zones(page)).sort()).toEqual(['LLBG', 'LLER', 'LLHA', 'LLHZ', 'LLIB']);
  expect(await page.evaluate(() => NavAid.fieldClosed.drawn())).toContain('LLMZ');
  expect(await page.evaluate(() => NavAid.fieldClosed.zones().find(z => z.code === 'LLER').rings)).toBe(2);
});

test('the zone is painted, and only inside its outline', async ({ page }) => {
  await boot(page, [closure('LLHA')]);
  const red = await page.evaluate(() => {
    map.setView([32.84, 35.04], 11, { animate: false });
    const ring = airspace.find(a => a.id === 'LLHA-CTR').ring.map(c => proj({ lat: c[0], lng: c[1] }));
    octx.clearRect(0, 0, vw(), vh());
    NavAid.fieldClosed.drawZones();
    const k = octx.canvas.width / vw(), d = octx.getImageData(0, 0, octx.canvas.width, octx.canvas.height).data;
    let inside = 0, far = 0;
    for (let y = 2; y < vh(); y += 3) for (let x = 2; x < vw(); x += 3) {
      if (!d[(Math.floor(y * k) * octx.canvas.width + Math.floor(x * k)) * 4 + 3]) continue;
      if (notamPointInPoly({ x, y }, ring)) inside++;
      else if (ring.every((p, i) => { const q = ring[(i + 1) % ring.length], l = (q.x - p.x) ** 2 + (q.y - p.y) ** 2;
        const t = Math.max(0, Math.min(1, ((x - p.x) * (q.x - p.x) + (y - p.y) * (q.y - p.y)) / l));
        return Math.hypot(x - p.x - t * (q.x - p.x), y - p.y - t * (q.y - p.y)) > 4; })) far++;
    }
    return { inside, far };
  });
  expect(red.inside).toBeGreaterThan(200);
  expect(red.far).toBe(0);
});

test('it follows the map time, its switch, and the cross it belongs to', async ({ page }) => {
  await boot(page, [closure('LLHA')]);
  expect(await zones(page)).toEqual(['LLHA']);
  await page.evaluate((t) => { window.notamViewTime = t; }, Date.UTC(2027, 0, 3, 8));
  expect(await zones(page)).toEqual([]);
  await page.evaluate(() => { window.notamViewTime = null; showAirfields = false; });
  expect(await zones(page)).toEqual([]);
  await page.evaluate(() => { showAirfields = true; });
  expect(await zones(page)).toEqual(['LLHA']);
  await page.evaluate(() => { const t = tune; window.tune = (k) => (k === 'featureClosedCtr' ? false : t(k)); });
  expect(await zones(page)).toEqual([]);
  expect(await page.evaluate(() => NavAid.fieldClosed.drawn())).toEqual(['LLHA']);
});

test('the label says the aerodrome is closed, until when, and about prior permission', async ({ page }) => {
  await boot(page, [closure('LLHA')]);
  const lines = () => page.evaluate(() => { draw(); return NavAid.fieldClosed.zones()[0].lines; });
  expect(await lines()).toEqual(['LLHA \u00b7 AD closed', 'until 02/01 23:59Z \u00b7 PPR']);
  await page.evaluate((n) => new Function('n', 'notams = n;')([n]), closure('LLHA', { end: 'PERM', text: 'AD CLSD TO ALL FLT.' }));
  expect(await lines()).toEqual(['LLHA \u00b7 AD closed']);
});

test('in Hebrew the label is Hebrew', async ({ page }) => {
  await boot(page, [closure('LLHA')], 'he');
  const l = (await page.evaluate(() => NavAid.fieldClosed.zones()[0].lines)).join(' ');
  expect(l).toContain('השדה סגור');
  expect(l).toContain('באישור מראש');
});

test('a tap on the label opens the NOTAM; the zone itself stays open to the map', async ({ page }) => {
  await boot(page, [closure('LLHA')]);
  const p = await page.evaluate(() => {
    map.setView([32.84, 35.04], 11, { animate: false }); draw();
    const b = NavAid.fieldClosed.zones()[0].box, r = map.getContainer().getBoundingClientRect();
    const zone = map.latLngToContainerPoint([32.90, 35.05]);
    const at = (x, y) => notamBadgeNotamsAt(map.containerPointToLatLng([x, y])).map(n => n.id);
    return { x: r.left + b.x + b.w / 2, y: r.top + b.y + b.h / 2, label: at(b.x + b.w / 2, b.y + b.h / 2), zone: at(zone.x, zone.y) };
  });
  expect(p.label).toEqual(['ALLHA']);
  expect(p.zone).toEqual([]);
  await page.mouse.click(p.x, p.y);
  await expect(page.locator('.notam-modal, .modal-back').first()).toContainText('ALLHA');
});
