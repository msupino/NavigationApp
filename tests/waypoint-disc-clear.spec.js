// @ts-check
// Asked (with a screenshot of BEIT KAMA): "waypoint circle should not show any lines inside, any
// waypoint". The route's lines -- the leg, its drift cone, the way back -- stop at every
// waypoint's disc instead of running through it under the name. Drawn with a clip that leaves
// out the discs (draw.js withWaypointDiscsClear); the gist's featureWaypointDiscClear restores
// the old drawing.
const { test, expect } = require('./_setup');

async function boot(page, tuneOver) {
  await page.addInitScript((t) => { if (t) window.__navaidTune = Object.assign(window.__navaidTune || {}, t); }, tuneOver || null);
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof state !== 'undefined' && typeof draw === 'function' && typeof waypointGeom === 'function');
}

// Overlay pixels inside the first waypoint's disc: halfway out ALONG the leg, and halfway out
// ACROSS it (where no line runs). With the lines kept out, the two read the same -- the disc's
// own fill over nothing.
async function sample(page) {
  return page.evaluate(() => {
    window.showWpNames = false;
    window.showDrift = false;
    state.waypoints = [{ name: 'A', lat: 32.0, lng: 34.8 }, { name: 'B', lat: 32.0, lng: 35.0 }];
    syncLegs();
    map.setView([32.0, 34.9], 11, { animate: false });
    draw();
    const c = octx.canvas, dpr = c.width / c.getBoundingClientRect().width;
    const p = proj(state.waypoints[0]), q = proj(state.waypoints[1]);
    const r = waypointGeom(0).r;
    const len = Math.hypot(q.x - p.x, q.y - p.y), ux = (q.x - p.x) / len, uy = (q.y - p.y) / len;
    const px = (x, y) => Array.from(octx.getImageData(Math.round(x * dpr), Math.round(y * dpr), 1, 1).data);
    return { along: px(p.x + ux * r * 0.5, p.y + uy * r * 0.5), across: px(p.x - uy * r * 0.5, p.y + ux * r * 0.5), r };
  });
}

test('no route line inside a waypoint disc', async ({ page }) => {
  await boot(page);
  const s = await sample(page);
  expect(s.r).toBeGreaterThan(6);
  for (let k = 0; k < 4; k++) expect(Math.abs(s.along[k] - s.across[k]), `channel ${k}`).toBeLessThanOrEqual(3);
});

test('the gist can put the old drawing back', async ({ page }) => {
  await boot(page, { featureWaypointDiscClear: false });
  const s = await sample(page);
  const diff = s.along.reduce((m, v, k) => Math.max(m, Math.abs(v - s.across[k])), 0);
  expect(diff).toBeGreaterThan(20);
});
