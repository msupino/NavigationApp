// @ts-check
const { test, expect } = require('./_setup');
const fs = require('fs');
const path = require('path');

const TEMPLATES_PATH = path.join(__dirname, '..', 'docs', 'data', 'route-templates.json');
const AIRFIELDS_PATH = path.join(__dirname, '..', 'docs', 'data', 'airfields.json');
const { navWaypoints } = require('./_layerData');

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function routeSnapshotScript() {
  return {
    waypoints: state.waypoints.map(w => w.name),
    speeds: state.legs.map(l => [l.flightSpeed, l.outboundSpeed]),
    auto: state.legs.map(l => l._legAltitudeAuto === 1),
    alts: state.legs.map(l => [
      Number.isNaN(l.inboundAltitude) ? 'NaN' : l.inboundAltitude,
      Number.isNaN(l.outboundAltitude) ? 'NaN' : l.outboundAltitude,
    ]),
    notes: state.notes.map(n => ({
      cc: n.cc || '',
      freqName: n.freqName || '',
      freq: n.freq || '',
    })),
  };
}

// Pick a template the way a pilot does: From, then To, then Via where the pair has more than
// one route (asked: "From and To in different inputs, with all existing couples").
async function pickTemplate(page, id) {
  const t = await page.evaluate(async (id) => {
    const data = await (await fetch(S.routeTemplatesUrl)).json();
    const x = data.templates.find(t => t.id === id);
    return { from: x.waypoints[0], to: x.waypoints[x.waypoints.length - 1] };
  }, id);
  await page.locator('.route-template-from').selectOption(t.from);
  await page.locator('.route-template-to').selectOption(t.to);
  if (await page.locator('.route-template-via').isEnabled()) {
    await page.locator('.route-template-via').selectOption(id);
  }
}

async function boot(page, lang = 'en') {
  await page.addInitScript(() => {
    try {
      localStorage.clear();
      sessionStorage.clear();
      for (const s of ['build', 'view', 'display', 'charts', 'export', 'print', 'settings']) {
        localStorage.setItem('navaid.sec.' + s, '1');
      }
    } catch (e) {}
  });
  await page.goto('?lang=' + lang);
  await page.waitForFunction(() => typeof state !== 'undefined' &&
    typeof showRouteTemplatesModal === 'function');
}

test.describe('route templates', () => {
  test('templates carry NO altitude data (altitudes come from cvfr-leg-altitude.json)', async () => {
    const data = readJson(TEMPLATES_PATH);
    for (const t of data.templates) {
      // No leg/altitude fields at the template level.
      expect(t).not.toHaveProperty('legs');
      expect(t).not.toHaveProperty('inboundAltitude');
      expect(t).not.toHaveProperty('outboundAltitude');
      // ...nor nested in any leg-like array, just in case.
      for (const leg of (t.legs || [])) {
        expect(leg).not.toHaveProperty('inboundAltitude');
        expect(leg).not.toHaveProperty('outboundAltitude');
      }
    }
  });

  test('a set home base is the default From when the chooser opens', async ({ page }) => {
    await page.addInitScript(() => {
      try {
        localStorage.clear(); sessionStorage.clear();
        for (const s of ['build', 'view', 'display', 'charts', 'export', 'print', 'settings']) localStorage.setItem('navaid.sec.' + s, '1');
        localStorage.setItem('navaid.pilot.homeBase', 'LLIB');   // a template origin
      } catch (e) {}
    });
    await page.goto('?lang=en');
    await page.waitForFunction(() => typeof showRouteTemplatesModal === 'function');
    await page.locator('.tb-section[data-sec="charts"] #route-templates').click();
    await expect(page.locator('.route-template-modal')).toBeVisible();
    await expect(page.locator('.route-template-from')).toHaveValue('LLIB');
  });

  test('From and To are separate lists, in order, with only the pairs that exist', async ({ page }) => {
    await boot(page);
    await page.locator('.tb-section[data-sec="charts"] #route-templates').click();
    await expect(page.locator('.route-template-modal')).toBeVisible();
    const from = await page.locator('.route-template-from option').allTextContents();
    expect(from).toEqual([...from].sort((a, b) => a.localeCompare(b)));
    expect(from).toContain('Herzliya');
    // From Herzliya: the destinations that have a route from there, in order.
    await page.locator('.route-template-from').selectOption('LLHZ');
    const to = await page.locator('.route-template-to option').allTextContents();
    expect(to).toEqual([...to].sort((a, b) => a.localeCompare(b)));
    expect(to).toEqual(['Beer Sheva', 'Haifa', 'Masada', 'Megiddo', 'Rosh Pina']);
    // Via is always there, dimmed where a pair has one route: nothing to choose, no name for it.
    await page.locator('.route-template-to').selectOption('LLHA');
    await expect(page.locator('.route-template-via')).toBeVisible();
    await expect(page.locator('.route-template-via')).toBeDisabled();
    expect(await page.locator('.route-template-via option').allTextContents()).toEqual(['—']);
    // Rosh Pina to Haifa has two: Via appears, with both.
    await page.locator('.route-template-from').selectOption('LLIB');
    await page.locator('.route-template-to').selectOption('LLHA');
    await expect(page.locator('.route-template-via')).toBeEnabled();
    expect(await page.locator('.route-template-via option').allTextContents())
      .toEqual(['Hadera', 'the Galilee']);   // under the label "Via": the place alone
    // Every template is reachable through From / To / Via.
    const all = await page.evaluate(async () => (await (await fetch(S.routeTemplatesUrl)).json()).templates.length);
    let reachable = 0;
    for (const f of await page.locator('.route-template-from option').evaluateAll(os => os.map(o => o.value))) {
      await page.locator('.route-template-from').selectOption(f);
      for (const t of await page.locator('.route-template-to option').evaluateAll(os => os.map(o => o.value))) {
        await page.locator('.route-template-to').selectOption(t);
        reachable += await page.locator('.route-template-via option').count();
      }
    }
    expect(reachable).toBe(all);
  });

  test('loading a CVFR template on a non-matching layer warns instead of loading', async ({ page }) => {
    await boot(page);
    const dialogs = [];
    page.on('dialog', d => { dialogs.push(d.message()); d.dismiss(); });
    await page.evaluate(() => {
      window.__said = [];
      const real = window.showToast;
      window.showToast = (m, o) => { window.__said.push(String(m)); return real && real(m, o); };
    });
    const r = await page.evaluate(async () => {
      const all = await loadRouteTemplates();
      const tpl = all.find(t => t.layer === 'cvfr') || all[0];
      const setL = k => { for (const n in layers) if (map.hasLayer(layers[n])) map.removeLayer(layers[n]); map.addLayer(layers[k]); };
      // matching layer (CVFR) loads
      setL('CVFR');
      const okCvfr = await applyRouteTemplate(tpl, 90, null);
      // wrong layer (Low Alt) is blocked
      setL('Low Alt');
      const okLsa = await applyRouteTemplate(tpl, 90, null);
      return { okCvfr, okLsa, tplName: tpl.name };
    });
    expect(r.okCvfr).toBe(true);     // loads on its own layer
    expect(r.okLsa).toBe(false);     // blocked on Low Alt
    // The warning is a toast now; a WebView shows alert() only if the host implements it.
    const said = dialogs.concat(await page.evaluate(() => window.__said));
    expect(said.some(m => /Low Alt/.test(m) && new RegExp(r.tplName).test(m))).toBe(true);
  });

  test('dataset templates reference known points and keep altitude data shared', async () => {
    const data = readJson(TEMPLATES_PATH);
    const airfields = readJson(AIRFIELDS_PATH).airfields;
    const navWp = navWaypoints('cvfr').waypoints;
    const known = new Set([
      ...airfields.map(p => p.name),
      ...navWp.map(p => p.name),
    ]);
    expect(data.version).toBe(1);
    expect(Array.isArray(data.templates)).toBe(true);
    expect(data.templates.length).toBeGreaterThan(0);
    expect(data.templates.map(template => template.id)).toEqual(expect.arrayContaining([
      'llhz-llha-coastal',
      'llha-llhz-coastal',
      'llhz-llib-north',
      'llib-llhz-north',
      'llhz-llmz-dead-sea',
      'llhz-llbs-south',
      'llbs-llhz-south',
      'llmz-llhz-dead-sea',
    ]));
    for (const template of data.templates) {
      expect(typeof template.id).toBe('string');
      expect(typeof template.name).toBe('string');
      // The speed is the pilot's (Settings → Default speed), never the template's.
      expect(template).not.toHaveProperty('defaultSpeed');
      expect(template.waypoints.length).toBeGreaterThan(1);
      expect(Object.prototype.hasOwnProperty.call(template, 'legs')).toBe(false);
      for (const code of template.waypoints) expect(known.has(code)).toBe(true);
      for (const note of (template.notes || [])) {
        expect(note).not.toHaveProperty('lat');
        expect(note).not.toHaveProperty('lng');
        expect(note).not.toHaveProperty('freq');
      }
    }
  });

  // Asked: "why template keeps speed? its in input in the template chooser". The chooser's
  // speed starts at the pilot's own Default speed, not a number in the template file.
  test('the chooser starts at the Settings default speed', async ({ page }) => {
    await boot(page);
    await page.evaluate(() => {
      const el = document.getElementById('default-speed');
      el.value = '105'; el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(await page.evaluate(() => tune('defaultLegSpeedKt'))).toBe(105);
    await page.locator('.tb-section[data-sec="charts"] #route-templates').click();
    await pickTemplate(page, 'llhz-llha-coastal');
    await expect(page.locator('.route-template-speed')).toHaveValue('105');
  });

  test('a template without a speed loads; an old file that still has one does not change it', async ({ page }) => {
    await boot(page);
    const r = await page.evaluate(() => {
      const base = { name: 'X', waypoints: ['LLHZ', 'LLHA'] };
      const out = normalizeRouteTemplateData({ templates: [
        Object.assign({ id: 'a' }, base),
        Object.assign({ id: 'b', defaultSpeed: 70 }, base),
      ] });
      return out.map(t => t.id + ':' + (t.defaultSpeed === undefined ? '-' : t.defaultSpeed));
    });
    expect(r).toEqual(['a:-', 'b:-']);
  });

  test('user selects a speed and builds the Herzliya to Haifa route', async ({ page }) => {
    await boot(page);
    await expect(page.locator('.tb-section[data-sec="build"] #route-templates')).toHaveCount(0);
    const button = page.locator('.tb-section[data-sec="charts"] #route-templates');
    await expect(button).toBeVisible();
    await button.click();
    await expect(page.locator('.route-template-modal')).toBeVisible();
    await pickTemplate(page, 'llhz-llha-coastal');
    await expect(page.locator('.route-template-speed')).toHaveValue('90');
    await page.locator('.route-template-speed').fill('115');
    await page.locator('.route-template-modal button', { hasText: 'Build route' }).click();
    await expect(page.locator('.route-template-modal')).toHaveCount(0);
    const route = await page.evaluate(routeSnapshotScript);
    expect(route.waypoints).toEqual([
      'LLHZ', 'BAZRA', 'DEROR', 'SHARO', 'HADRA', 'FRDIS',
      'BOREN', 'HOTRM', 'DAROM', 'GALIM', 'LLHA',
    ]);
    expect(route.speeds.every(([a, b]) => a === 115 && b === 115)).toBe(true);
    expect(route.auto.every(Boolean)).toBe(true);
    expect(route.alts[0]).toEqual([800, 1200]);
    expect(route.alts[6]).toEqual([1500, 2000]);
    expect(route.notes).toEqual(expect.arrayContaining([
      { cc: 'DEROR', freqName: 'PLUTO_WEST', freq: '118.40' },
      { cc: 'DAROM', freqName: 'HAIFA', freq: '133.00' },
    ]));
  });

  for (const templateCase of [
    {
      id: 'llib-llha-north',
      name: 'Rosh Pina to Haifa',
      waypoints: [
        'LLIB', 'AMNON', 'DESHE', 'ZALMN', 'SEGEV', 'EVLYM', 'GILAM', 'LLHA',
      ],
      alts: {},
      notes: [
        { cc: 'DESHE', freqName: 'PLUTO_EAST', freq: '123.85' },
        { cc: 'GILAM', freqName: 'HAIFA', freq: '133.00' },
      ],
    },
    {
      id: 'llha-llib-valley',
      name: 'Haifa to Rosh Pina (via Hadera)',
      waypoints: [
        'LLHA', 'GALIM', 'DAROM', 'HOTRM', 'BOREN', 'FRDIS', 'HADRA',
        'EIRON', 'ZMGID', 'AFULA', 'TAVOR', 'DESHE', 'AMNON', 'LLIB',
      ],
      alts: {},
      // ZMGID's own hint (after:AFULA -> PLUTO_EAST) fires the frequency change here, not
      // AFULA -- crossing AFULA afterward is still on the same PLUTO_EAST ZMGID already put
      // in effect, so it's correctly suppressed (same-frequency, hinted). Matches the
      // "Herzliya to Rosh Pina" template below, which flies the same ZMGID->AFULA leg and
      // already expected ZMGID here. Confirmed against the real app.
      notes: [
        { cc: 'DAROM', freqName: 'PLUTO_WEST', freq: '118.40' },
        { cc: 'ZMGID', freqName: 'PLUTO_EAST', freq: '123.85' },
        { cc: 'DESHE', freqName: 'ROSH_PINA', freq: '118.45' },
      ],
    },
    {
      id: 'llha-llib-north',
      name: 'Haifa to Rosh Pina',
      waypoints: [
        'LLHA', 'GILAM', 'EVLYM', 'SEGEV', 'ZALMN', 'DESHE', 'AMNON', 'LLIB',
      ],
      alts: {},   // whatever the CVFR altitude table applies — pinned by other tests
      notes: [
        { cc: 'GILAM', freqName: 'PLUTO_EAST', freq: '123.85' },
        { cc: 'DESHE', freqName: 'ROSH_PINA', freq: '118.45' },
      ],
    },
    {
      id: 'llhz-llib-north',
      name: 'Herzliya to Rosh Pina',
      waypoints: [
        'LLHZ', 'BAZRA', 'DEROR', 'SHARO', 'HADRA', 'EIRON',
        'ZMGID', 'AFULA', 'TAVOR', 'DESHE', 'AMNON', 'LLIB',
      ],
      alts: {
        0: [800, 1200],
        1: [800, 2000],
        2: [1500, 2000],
        4: [2500, 3000],
        7: [2500, 3000],
        10: [2500, 3000],
      },
      notes: [
        { cc: 'DEROR', freqName: 'PLUTO_WEST', freq: '118.40' },
        { cc: 'ZMGID', freqName: 'PLUTO_EAST', freq: '123.85' },
        { cc: 'DESHE', freqName: 'ROSH_PINA', freq: '118.45' },
      ],
    },
    {
      id: 'llib-llhz-north',
      name: 'Rosh Pina to Herzliya',
      waypoints: [
        'LLIB', 'AMNON', 'DESHE', 'TAVOR', 'AFULA', 'ZMGID',
        'EIRON', 'HADRA', 'SHARO', 'DEROR', 'BAZRA', 'LLHZ',
      ],
      alts: {
        0: [3000, 2500],
        4: [3000, 2500],
        7: [2000, 1500],
        9: [2000, 800],
        10: [1200, 800],
      },
      notes: [
        { cc: 'DEROR', freqName: 'HERZLIYA', freq: '122.20' },
        { cc: 'ZMGID', freqName: 'PLUTO_WEST', freq: '118.40' },
        { cc: 'DESHE', freqName: 'PLUTO_EAST', freq: '123.85' },
      ],
    },
    {
      id: 'llha-llhz-coastal',
      name: 'Haifa to Herzliya',
      waypoints: [
        'LLHA', 'GALIM', 'DAROM', 'HOTRM', 'BOREN', 'FRDIS',
        'HADRA', 'SHARO', 'DEROR', 'BAZRA', 'LLHZ',
      ],
      alts: {
        0: [2000, 1500],
        3: [2000, 1500],
        8: [2000, 800],
        9: [1200, 800],
      },
      notes: [
        { cc: 'DAROM', freqName: 'PLUTO_WEST', freq: '118.40' },
        { cc: 'DEROR', freqName: 'HERZLIYA', freq: '122.20' },
      ],
    },
    {
      id: 'llhz-llmz-dead-sea',
      name: 'Herzliya to Masada',
      waypoints: ['LLHZ', 'SFAIM', 'RIDNG', 'CLORE', 'TYONA', 'NTAIM', 'SIRNI',
        'NSHRM', 'AYLON', 'LTRUN', 'SHARG', 'SORES', 'HAREL', 'HNINA', 'ANATA',
        'DUMIM', 'YRIHO', 'ALMOG', 'ZUKIM', 'SHALM', 'ENGDI', 'LLMZ'],
      alts: {
        0: [1200, 'NaN'],
        1: [800, 'NaN'],         // one leg southbound only: northbound the altitude changes at Hatzuk
        4: [800, 1200],
        14: [4500, 5000],
        15: [3500, 4000],
        16: [3500, 4000],
        20: [3500, 4000],
      },
      notes: [
        { cc: 'SFAIM', freqName: 'PLUTO_WEST', freq: '118.40' },
        { cc: 'LLMZ', freqName: 'MASADA', freq: '122.55' },
      ],
    },
    {
      id: 'llhz-llmz-negev',
      name: 'Herzliya to Masada (via Beer Sheva)',
      waypoints: ['LLHZ', 'SFAIM', 'APOLN', 'ARENA', 'HTZUK', 'RIDNG', 'CLORE', 'TYONA',
        'SUPER', 'NTAIM', 'BOVED', 'NAGID', 'YAVNE', 'ZASHD', 'NMASD', 'ZDAFA', 'NITZA',
        'HODYA', 'REVAH', 'NOAAM', 'BKAMA', 'ZLHAV', 'ZGOAL', 'NCITY', 'OMMER', 'SOKET',
        'MYTAR', 'TARAD', 'ARRAD', 'LLMZ'],
      alts: {},   // altitudes come from the shared CVFR table, pinned by other tests
      notes: [],
    },
    {
      id: 'llmz-llhz-negev',
      name: 'Masada to Herzliya (via Beer Sheva)',
      waypoints: ['LLMZ', 'MMORR', 'ARRAD', 'TARAD', 'MYTAR', 'SOKET', 'OMMER', 'NCITY',
        'ZGOAL', 'ZLHAV', 'BKAMA', 'NOAAM', 'REVAH', 'HODYA', 'NITZA', 'ZDAFA', 'NMASD',
        'ZASHD', 'YAVNE', 'NAGID', 'BOVED', 'NTAIM', 'SUPER', 'TYONA', 'CLORE', 'RIDNG',
        'HTZUK', 'KNTRY', 'LLHZ'],
      alts: {},
      notes: [],
    },
    {
      id: 'llhz-llbs-south',
      name: 'Herzliya to Teyman',
      waypoints: ['LLHZ', 'SFAIM', 'HTZUK', 'RIDNG', 'CLORE', 'TYONA', 'NTAIM',
        'BOVED', 'NAGID', 'YAVNE', 'ZASHD', 'NMASD', 'NITZA', 'HODYA', 'REVAH',
        'NOAAM', 'BKAMA', 'SOVAL', 'MINGV', 'NASIH', 'LLBS'],
      alts: {
        0: [1200, 'NaN'],
        1: [800, 1600],
        6: [800, 1200],
        12: [1500, 2000],
        17: [2500, 3000],
        19: [2000, 3000],
      },
      notes: [
        { cc: 'SFAIM', freqName: 'PLUTO_WEST', freq: '118.40' },
        { cc: 'LLBS', freqName: 'TEYMAN', freq: '122.50' },
      ],
    },
    {
      id: 'llbs-llhz-south',
      name: 'Teyman to Herzliya',
      waypoints: ['LLBS', 'NASIH', 'MINGV', 'SOVAL', 'BKAMA', 'NOAAM', 'REVAH',
        'HODYA', 'NITZA', 'NMASD', 'ZASHD', 'YAVNE', 'NAGID', 'BOVED', 'NTAIM',
        'TYONA', 'CLORE', 'RIDNG', 'HTZUK', 'KNTRY', 'LLHZ'],
      alts: {
        0: [3000, 2000],
        2: [3000, 2500],
        6: [2000, 1500],
        7: [2000, 1500],
        13: [1200, 800],
        17: [1200, 800],
        19: [1200, 'NaN'],
      },
      notes: [
        { cc: 'LLBS', freqName: 'TEYMAN', freq: '122.50' },
        { cc: 'KNTRY', freqName: 'HERZLIYA', freq: '122.20' },
      ],
    },
    {
      id: 'llmz-llhz-dead-sea',
      name: 'Masada to Herzliya',
      waypoints: ['LLMZ', 'ENGDI', 'SHALM', 'ZUKIM', 'ALMOG', 'YRIHO', 'DUMIM',
        'ANATA', 'HNINA', 'HAREL', 'SORES', 'SHARG', 'LTRUN', 'AYLON', 'NSHRM',
        'SIRNI', 'NTAIM', 'TYONA', 'CLORE', 'RIDNG', 'HTZUK', 'KNTRY', 'LLHZ'],
      alts: {
        0: [4000, 3500],
        4: [4000, 3500],
        5: [4000, 3500],
        6: [5000, 4500],
        19: [1200, 800],
        21: [1200, 'NaN'],
      },
      notes: [
        { cc: 'LLMZ', freqName: 'MASADA', freq: '122.55' },
        { cc: 'KNTRY', freqName: 'HERZLIYA', freq: '122.20' },
      ],
    },
  ]) {
    test(`user builds the ${templateCase.name} route template`, async ({ page }) => {
      await boot(page);
      await page.locator('#route-templates').click();
      await pickTemplate(page, templateCase.id);
      await page.locator('.route-template-speed').fill('105');
      await page.locator('.route-template-modal button', { hasText: 'Build route' }).click();
      await expect(page.locator('.route-template-modal')).toHaveCount(0);

      const route = await page.evaluate(routeSnapshotScript);

      expect(route.waypoints).toEqual(templateCase.waypoints);
      expect(route.speeds.every(([a, b]) => a === 105 && b === 105)).toBe(true);
      expect(route.auto.every(Boolean)).toBe(true);
      for (const [index, alts] of Object.entries(templateCase.alts)) {
        expect(route.alts[Number(index)]).toEqual(alts);
      }
      expect(route.notes).toEqual(expect.arrayContaining(templateCase.notes));
    });
  }
});

// Reversing a known template route takes the PUBLISHED return template, not a waypoint flip:
// the way back enters each CTR by that direction's own gate (the Negev return comes in over
// MMORR and leaves over KNTRY), which a flip of the outbound points would get wrong.
test('the toolbar reverse button loads the return template for a known route', async ({ page }) => {
  await boot(page);
  await page.locator('#route-templates').click();
  await pickTemplate(page, 'llhz-llmz-negev');
  await page.locator('.route-template-modal button', { hasText: 'Build route' }).click();
  await expect(page.locator('.route-template-modal')).toHaveCount(0);
  const fwd = await page.evaluate(() => state.waypoints.map(w => w.name));
  expect(fwd[0]).toBe('LLHZ');
  expect(fwd[fwd.length - 1]).toBe('LLMZ');
  await page.evaluate(() => document.getElementById('reverse').click());
  await page.waitForFunction(() => state.waypoints[0] && state.waypoints[0].name === 'LLMZ');
  const rev = await page.evaluate(() => state.waypoints.map(w => w.name));
  // The return TEMPLATE (llmz-llhz-negev), not fwd reversed.
  expect(rev[0]).toBe('LLMZ');
  expect(rev[rev.length - 1]).toBe('LLHZ');
  expect(rev).toContain('MMORR');     // the return's own entry; not in the outbound list
  expect(rev).toContain('KNTRY');
  expect(rev).not.toEqual(fwd.slice().reverse());
  expect(rev.length).toBe(29);
});

// Templates used to carry their own frequency-change notes, written by hand, and six of the
// eighteen had drifted from the chart (reported: "they seem not aligned with the CVFR map").
// They are now derived from the route graph like any drawn route, so none may come back.
test('no template carries hand-written frequency-change notes', async () => {
  const data = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'docs', 'data', 'route-templates.json'), 'utf8'));
  const withNotes = data.templates.filter(t => (t.notes || []).some(n => n && n.cc)).map(t => t.id);
  expect(withNotes).toEqual([]);
});

// NMASD's hints are per direction: southbound (next NITZA) Hagav North, northbound (next
// ZASHD) Palmachim. The corridor NMASD -> NITZA runs through ZDAFA, another comm-change
// point, and the look-ahead used to stop there -- so southbound fell to Palmachim 135.55, the
// frequency already in use since TYONA.
test('NMASD calls Hagav North southbound and Palmachim northbound', async ({ page }) => {
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof routeFromTemplate === 'function' && typeof seedCommChangeNotes === 'function');
  const got = await page.evaluate(async () => {
    const data = await (await fetch(S.routeTemplatesUrl)).json();
    const at = async (id) => {
      const t = data.templates.find(x => x.id === id);
      const r = await routeFromTemplate(t, 90);
      state.waypoints = r.waypoints; state.legs = r.legs; state.notes = [];
      state.commChangeSuppressions = r.commChangeSuppressions.slice();
      syncLegs(); seedCommChangeNotes();
      const n = state.notes.find(x => x.cc === 'NMASD');
      return n ? n.freqName + ' ' + n.freq : null;
    };
    return { south: await at('llhz-llbs-south'), north: await at('llbs-llhz-south') };
  });
  expect(got.south).toBe('HAGAV_NORTH 128.35');
  expect(got.north).toBe('PALMACHIM 135.55');
});

// Asked: "in route templates, remember last choice, and add a <> button to swap to and from".
const tplOpen = async (page) => {
  await page.evaluate(() => showRouteTemplatesModal());
  await expect(page.locator('.route-template-from')).toBeVisible();
};
const tplState = (page) => page.evaluate(() => ({
  from: document.querySelector('.route-template-from').value,
  to: document.querySelector('.route-template-to').value,
  path: document.querySelector('.route-template-path').textContent,
}));

test('route templates remember the last From / To / Via across opening and reloading', async ({ page }) => {
  // Cleared once, not on the reload: the reload is what is being tested.
  await page.addInitScript(() => { try { if (!sessionStorage.getItem('tplBooted')) { localStorage.clear(); sessionStorage.setItem('tplBooted', '1'); } } catch (e) {} });
  await page.goto('?lang=en');
  await page.waitForFunction(() => typeof state !== 'undefined' && typeof showRouteTemplatesModal === 'function');
  await tplOpen(page);
  await pickTemplate(page, 'llhz-llib-north');
  const picked = await tplState(page);
  await page.evaluate(() => document.querySelector('.route-template-modal .modal-close-x').click());
  await tplOpen(page);
  expect(await tplState(page)).toEqual(picked);
  await page.reload();
  await page.waitForFunction(() => typeof showRouteTemplatesModal === 'function');
  await tplOpen(page);
  expect(await tplState(page)).toEqual(picked);
});

test('the swap button turns From and To around, and the route with them', async ({ page }) => {
  await boot(page);
  await tplOpen(page);
  await pickTemplate(page, 'llhz-llha-coastal');
  const a = await tplState(page);
  const swap = page.locator('.route-template-swap');
  await expect(swap).toHaveAttribute('aria-label', /Swap/);
  await swap.click();
  const b = await tplState(page);
  expect([b.from, b.to]).toEqual([a.to, a.from]);
  expect(b.path.split(' → ').reverse().join(' → ')).toBe(a.path);
});

test('Hebrew: the swap button is labelled in Hebrew', async ({ page }) => {
  await boot(page, 'he');
  await tplOpen(page);
  expect(await page.locator('.route-template-swap').getAttribute('aria-label')).toMatch(/[֐-׿]/);
});
