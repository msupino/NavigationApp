// @ts-check
// Asked: the waypoint panel's buttons never change order, and a button that does not apply here
// is dimmed with its reason, never hidden. Every route waypoint -- departure, destination, an
// airfield on the way, a plain point, the turn of a route that doubles back -- shows the same
// buttons in the same places.
const { test, expect } = require('./_setup');

const ORDER = ['insp-reset-name-btn', 'freq', 'insp-hotspot-btn', 'insp-turn-btn', 'insp-direct-to',
  'insp-timer-btn', 'insp-timer-reset-btn', 'insp-del-wp-btn'];

async function panels(page, codes) {
  return page.evaluate(async (codes) => {
    if (navWP === null) await loadNavWaypoints();
    state.waypoints = codes.map(c => {
      const p = findNavWpToken(c) || airfields.find(a => a.name === c);
      return { lat: p.lat, lng: p.lng, name: p.name };
    });
    state.legs = []; state.notes = []; syncLegs(); draw();
    const out = [];
    for (let i = 0; i < state.waypoints.length; i++) {
      state.selected = { type: 'wp', index: i };
      showInspector();
      out.push({
        name: state.waypoints[i].name,
        buttons: [...document.querySelectorAll('#insp-body .insp-actions button')].map(b => ({
          key: b.id || ([...b.classList].some(c => /freq/.test(c)) ? 'freq' : b.className),
          dim: !!b.disabled || b.getAttribute('aria-disabled') === 'true',
          title: b.title || '',
        })),
      });
    }
    return out;
  }, codes);
}

for (const [label, route] of [
  ['one-way with an airfield on the way', ['LLHZ', 'DEROR', 'LLMG', 'SHARO', 'LLIB']],
  ['a loop', ['LLHZ', 'DEROR', 'HADRA', 'SHARO', 'LLHZ']],
  ['out and back (the turn is fixed by the route)', ['LLHZ', 'DEROR', 'HADRA', 'DEROR', 'LLHZ']],
]) {
  test(`every waypoint shows the same buttons in the same order: ${label}`, async ({ page }) => {
    await page.goto('?lang=en&nogist');
    await page.waitForFunction(() => typeof showInspector === 'function' && typeof findNavWpToken === 'function'
      && Array.isArray(window.airfields) && window.airfields.length > 0);
    for (const p of await panels(page, route)) {
      expect(p.buttons.map(b => b.key), p.name).toEqual(ORDER);
      // A dimmed button says why.
      for (const b of p.buttons) if (b.dim) expect(b.title, `${p.name} ${b.key}`).not.toBe('');
    }
  });
}

test('the ones that do not apply are dimmed, not hidden', async ({ page }) => {
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof showInspector === 'function' && typeof findNavWpToken === 'function'
    && Array.isArray(window.airfields) && window.airfields.length > 0);
  const ps = await panels(page, ['LLHZ', 'DEROR', 'LLMG', 'SHARO', 'LLIB']);
  const dim = (i, k) => ps[i].buttons.find(b => b.key === k).dim;
  expect(dim(0, 'insp-timer-btn')).toBe(true);          // the clock already starts at departure
  expect(dim(0, 'insp-timer-reset-btn')).toBe(true);
  expect(dim(4, 'insp-timer-reset-btn')).toBe(true);    // nothing follows the destination
  expect(dim(2, 'insp-turn-btn')).toBe(true);           // an airfield
  expect(dim(1, 'insp-timer-reset-btn')).toBe(false);
  expect(dim(2, 'insp-timer-reset-btn')).toBe(false);
});
