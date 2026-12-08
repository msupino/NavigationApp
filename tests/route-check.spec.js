// @ts-check
// "Can I fly this plan, at the time I mean to fly it?" Four things can say no, and each of
// them already knew its own half: the airspace inspector knew the route crossed a CTR, the
// NOTAM list knew a field was closed, the SIGMET layer knew where the weather was, the METAR
// knew the ceiling. None of them looked at the plan, and none of them looked at WHEN.
//
// Time is what makes this a check rather than a list, so most of what is tested here is time:
// a NOTAM that lifts before the aeroplane arrives is not a finding, and a danger area that
// goes live after it has passed is not one either.
const { test, expect } = require('./_setup');

const HOUR = 3600000;
const T0 = Date.UTC(2026, 8, 16, 8, 0, 0);

// A straight north-east run, three legs of roughly half an hour each.
const ROUTE = {
  waypoints: [
    { name: 'LLHZ', lat: 32.18, lng: 34.83 },
    { name: 'BAZRA', lat: 32.45, lng: 35.00 },
    { name: 'DEROR', lat: 32.70, lng: 35.25 },
    { name: 'LLIB', lat: 32.98, lng: 35.57 },
  ],
  legs: [
    { inboundAltitude: 3000 }, { inboundAltitude: 3000 }, { inboundAltitude: 3000 },
  ],
  legTimesH: [0.5, 0.5, 0.5],
  departAtMs: T0,
};

const run = (page, extra) => page.evaluate(
  (args) => routeCheckFindings(Object.assign({}, args.route, args.extra, {
    contains: (a, p) => routeCheckPointInRing(p, a.ring),
  })),
  { route: ROUTE, extra: extra || {} });

async function boot(page) {
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => typeof routeCheckFindings === 'function');
}

test('CVFR uses 1000 ft below BKN/OVC and converts station height to AMSL', async ({ page }) => {
  await boot(page);
  const got = await page.evaluate(() => ({
    close: routeCheckLayersBelow([{ cover: 'BKN', base: 2000 }], 1500, 0),
    boundary: routeCheckLayersBelow([{ cover: 'OVC', base: 2500 }], 1500, 0),
    elevated: routeCheckLayersBelow([{ cover: 'BKN', base: 2000 }], 1500, 600),
    scattered: routeCheckLayersBelow([{ cover: 'SCT', base: 2000 }], 1500, 0),
  }));
  expect(got.close).toHaveLength(1);
  expect(got.boundary).toEqual([]);
  expect(got.elevated).toEqual([]);
  expect(got.scattered).toEqual([]);
});

test('route check uses only visible legs and does not invent a return flight', async ({ page }) => {
  await boot(page);
  await page.waitForFunction(() => window.NavAid && NavAid.routeCheck);
  const got = await page.evaluate(async () => {
    state.waypoints = [{ name: 'LLHA', lat: 32.8, lng: 35 },
      { name: 'LLHZ', lat: 32.18, lng: 34.83 }, { name: 'LLHA', lat: 32.8, lng: 35 }];
    syncLegs();
    state.legs[0].inboundAltitude = 1500;
    state.legs[1].inboundAltitude = 2000;
    window.legDirFilter = 'out';
    const out = await NavAid.routeCheck.gather();
    window.legDirFilter = 'back';
    const back = await NavAid.routeCheck.gather();
    const outAltitudes = out.legs.map(l => l.inboundAltitude);
    const backAltitudes = back.legs.map(l => l.inboundAltitude);
    state.waypoints = state.waypoints.slice(0, 2);
    syncLegs();
    const oneWay = await NavAid.routeCheck.gather();
    return { out: outAltitudes, back: backAltitudes,
      indexes: back.legIndexes, names: back.waypoints.map(w => w.name),
      oneWay: { indexes: oneWay.legIndexes, names: oneWay.waypoints.map(w => w.name) } };
  });
  expect(got).toEqual({ out: [1500], back: [2000], indexes: [1], names: ['LLHZ', 'LLHA'],
    oneWay: { indexes: [0], names: ['LLHA', 'LLHZ'] } });
});

test('low departure legs do not hide cloud at the return-direction cruise altitude', async ({ page }) => {
  await boot(page);
  const input = {
    waypoints: [{ name: 'LLHA' }, { name: 'GALIM' }, { name: 'DAROM' }, { name: 'LLHZ' }],
    legs: [{ inboundAltitude: 800 }, { inboundAltitude: 2000 }, { inboundAltitude: 800 }],
    legTimesH: [0.1, 0.3, 0.1], departAtMs: T0,
    wx: [{ icao: 'LLHA', clouds: [{ cover: 'SCT', base: 2000 }] }],
  };
  const result = await page.evaluate(input => routeCheckFindings(input), input);
  expect(result.findings).toEqual([expect.objectContaining({ kind: 'layer', leg: 1, altFt: 2000 })]);
  input.legs[1].inboundAltitude = 1500;
  expect((await page.evaluate(input => routeCheckFindings(input), input)).findings).toEqual([]);
});

test('a forecast must overlap the high leg, not just a low leg earlier in the flight', async ({ page }) => {
  await boot(page);
  const result = await run(page, {
    legs: [{ inboundAltitude: 800 }, { inboundAltitude: 2000 }, { inboundAltitude: 800 }],
    wx: [{ icao: 'LLIB', clouds: [], taf: [{ from: T0, to: T0 + HOUR / 2,
      clouds: [{ cover: 'BKN', base: 1800 }] }] }],
  });
  expect(result.findings).toEqual([]);
});

for (const legacy of [false, true]) {
  test(`raw TAF validity reaches route warnings (${legacy ? 'cached' : 'new'} feed)`, async ({ page }) => {
    const { parseTaf } = await import('../scripts/parse-metar.mjs');
    const taf = parseTaf('TAF LLHA 170502Z 1706/1806 32004KT CAVOK PROB40 TEMPO 1802/1806 7000 RA BKN025',
      new Date('2026-09-17T06:00:00Z'));
    if (legacy) taf.fcsts.forEach(f => { delete f.timeTo; });
    await boot(page);
    await page.waitForFunction(() => window.NavAid && NavAid.routeCheck);
    const results = await page.evaluate(async taf => {
      state.waypoints = [{ name: 'LLHZ', lat: 32.18, lng: 34.83 }, { name: 'LLHA', lat: 32.8, lng: 35 }];
      syncLegs();
      state.legs[0].inboundAltitude = 3000;
      window.loadWxFile = async () => ({ stations: { LLHA: { metar: { clouds: [] }, taf } } });
      const input = await NavAid.routeCheck.gather();
      input.legTimesH = [1];
      return ['2026-09-18T03:00:00Z', '2026-09-18T06:00:00Z', '2026-09-18T12:00:00Z', '2026-09-20T12:00:00Z'].map(date => {
        input.departAtMs = Date.parse(date);
        return routeCheckFindings(input).findings.filter(f => f.kind === 'ceiling');
      });
    }, taf);
    expect(results.map(r => r.length)).toEqual([1, 0, 0, 0]);
    expect(results[0][0].to).toBe(Date.parse('2026-09-18T06:00:00Z'));
  });
}

test('with no data at all it says which sources it could not read', async ({ page }) => {
  await boot(page);
  const got = await run(page);
  expect(got.findings).toEqual([]);
  // "No NOTAMs" and "no NOTAM data" are opposite answers to a pilot.
  expect(got.unchecked.sort()).toEqual(['airspace', 'ceiling', 'cloud', 'hazards', 'notams']);
});

test('the window is the departure time plus the legs, not now', async ({ page }) => {
  await boot(page);
  const got = await run(page, { airspace: [], notams: [], hazards: [], wx: [], cloud: [] });
  expect(got.from).toBe(T0);
  expect(got.to).toBe(T0 + 1.5 * HOUR);
  expect(got.unchecked).toEqual([]);
});

test.describe('airspace', () => {
  // A box around the middle leg, surface to 4,500.
  const CTR = {
    name: 'TEL AVIV CTR', class: 'C', lowerFt: 0, upperFt: 4500,
    ring: [[32.4, 34.9], [32.4, 35.4], [32.8, 35.4], [32.8, 34.9]],
  };

  test('a leg inside the limits is a stop', async ({ page }) => {
    await boot(page);
    const got = await run(page, { airspace: [CTR] });
    const f = got.findings.filter(x => x.kind === 'airspace');
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe('stop');
    expect(f[0].name).toBe('TEL AVIV CTR');
    expect(f[0].altFt).toBe(3000);
  });

  test('crossing above the top is not a finding', async ({ page }) => {
    await boot(page);
    const low = Object.assign({}, CTR, { upperFt: 2000 });
    const got = await run(page, { airspace: [low] });
    expect(got.findings.filter(x => x.kind === 'airspace')).toEqual([]);
  });

  test('crossing below the base is not a finding either', async ({ page }) => {
    await boot(page);
    const high = Object.assign({}, CTR, { lowerFt: 5000, upperFt: 9000 });
    expect((await run(page, { airspace: [high] })).findings
      .filter(x => x.kind === 'airspace')).toEqual([]);
  });

  // The pilot has not said what they will fly it at, so nothing here can say they are clear.
  test('a leg with no planned altitude is a warning, not a verdict', async ({ page }) => {
    await boot(page);
    const got = await page.evaluate((args) => routeCheckFindings(Object.assign({}, args.route, {
      legs: [{}, {}, {}],
      airspace: [args.ctr],
      contains: (a, p) => routeCheckPointInRing(p, a.ring),
    })), { route: ROUTE, ctr: CTR });
    const f = got.findings.filter(x => x.kind === 'airspace');
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe('warn');
    expect(f[0].noAltitude).toBe(true);
  });

  test('an area the route misses says nothing', async ({ page }) => {
    await boot(page);
    const away = Object.assign({}, CTR, {
      ring: [[30.0, 34.0], [30.0, 34.5], [30.5, 34.5], [30.5, 34.0]],
    });
    expect((await run(page, { airspace: [away] })).findings).toEqual([]);
  });
});

test.describe('NOTAMs, and when they are in force', () => {
  const closure = (start, end) => ({
    id: 'A1234/26', icao: 'LLIB', type: 'AD', text: 'AD CLOSED', start, end,
  });
  const iso = (ms) => new Date(ms).toISOString();

  test('a field closed while the flight is there is a finding', async ({ page }) => {
    await boot(page);
    const got = await run(page, { notams: [closure(iso(T0), iso(T0 + 2 * HOUR))] });
    const f = got.findings.filter(x => x.kind === 'notam');
    expect(f).toHaveLength(1);
    expect(f[0].onField).toBe(true);
    expect(f[0].icao).toBe('LLIB');
  });

  // The whole point of the check: a closure that lifts before the aeroplane gets there is
  // not a warning, it is just news.
  test('a closure that lifts before arrival is not a finding', async ({ page }) => {
    await boot(page);
    const got = await run(page, {
      notams: [closure(iso(T0 - 3 * HOUR), iso(T0 - 1 * HOUR))],
    });
    expect(got.findings.filter(x => x.kind === 'notam')).toEqual([]);
  });

  test('a closure that starts after the flight has gone is not a finding', async ({ page }) => {
    await boot(page);
    const got = await run(page, {
      notams: [closure(iso(T0 + 4 * HOUR), iso(T0 + 6 * HOUR))],
    });
    expect(got.findings.filter(x => x.kind === 'notam')).toEqual([]);
  });

  test('a NOTAM with no end is in force until it is cancelled', async ({ page }) => {
    await boot(page);
    const got = await run(page, { notams: [closure(iso(T0 - 9 * HOUR), null)] });
    expect(got.findings.filter(x => x.kind === 'notam')).toHaveLength(1);
  });

  // A circle on the ground the route flies through, rather than a field it names.
  test('a circle on the route is caught even between waypoints', async ({ page }) => {
    await boot(page);
    const mid = { lat: 32.575, lng: 35.125 };            // the middle of leg 2, no waypoint there
    const got = await run(page, {
      notams: [{
        id: 'C1952/26', icao: 'LLLL', text: 'PARACHUTE JUMPING EXERCISE',
        start: new Date(T0).toISOString(), end: new Date(T0 + 2 * HOUR).toISOString(),
        geom: { type: 'circle', lat: mid.lat, lng: mid.lng, radiusNm: 3 },
      }],
    });
    const f = got.findings.filter(x => x.kind === 'notam');
    expect(f).toHaveLength(1);
    expect(f[0].leg).toBe(1);
    expect(f[0].onField).toBe(false);
  });

  test('a circle nowhere near the route says nothing', async ({ page }) => {
    await boot(page);
    const got = await run(page, {
      notams: [{
        id: 'X/26', icao: 'LLLL', text: 'FAR AWAY',
        start: new Date(T0).toISOString(), end: new Date(T0 + 2 * HOUR).toISOString(),
        geom: { type: 'circle', lat: 29.5, lng: 34.9, radiusNm: 3 },
      }],
    });
    expect(got.findings).toEqual([]);
  });
});

test.describe('the weather the significant-weather chart draws, as data', () => {
  // The shape the SIGMET feed actually publishes: a ring, a band, epoch seconds.
  const ts = (ms) => Math.round(ms / 1000);
  const TS = {
    hazard: 'TS', qualifier: 'EMBD', base: null, top: 34000,
    validFrom: ts(T0), validTo: ts(T0 + 4 * HOUR),
    coords: [[32.4, 34.9], [32.4, 35.4], [32.8, 35.4], [32.8, 34.9]],
  };

  test('a hazard crossed inside its band while in force is a finding', async ({ page }) => {
    await boot(page);
    const f = (await run(page, { hazards: [TS] })).findings.filter(x => x.kind === 'hazard');
    expect(f).toHaveLength(1);
    expect(f[0].hazard).toBe('TS');
    expect(f[0].qualifier).toBe('EMBD');
  });

  test('a hazard that has expired is not a finding', async ({ page }) => {
    await boot(page);
    const old = Object.assign({}, TS, { validFrom: ts(T0 - 6 * HOUR), validTo: ts(T0 - 4 * HOUR) });
    expect((await run(page, { hazards: [old] })).findings).toEqual([]);
  });

  // A band the route passes under: the chart draws it, the flight never enters it.
  test('a hazard the route flies under is not a finding', async ({ page }) => {
    await boot(page);
    const high = Object.assign({}, TS, { base: 10000, top: 34000 });
    expect((await run(page, { hazards: [high] })).findings).toEqual([]);
  });
});

test.describe('ceiling', () => {
  const station = (icao, clouds) => ({ icao, clouds });

  test('a broken layer below a planned leg is a finding', async ({ page }) => {
    await boot(page);
    const got = await run(page, {
      wx: [station('LLIB', [{ cover: 'BKN', base: 1800 }])],
    });
    const f = got.findings.filter(x => x.kind === 'ceiling');
    expect(f).toHaveLength(1);
    expect(f[0].ceilingFt).toBe(1800);
    expect(f[0].altFt).toBe(3000);
  });

  // Few and scattered are not a ceiling -- that is the definition, and calling them one would
  // cry wolf on an ordinary fair-weather day.
  test('scattered is not a ceiling', async ({ page }) => {
    await boot(page);
    const got = await run(page, {
      wx: [station('LLIB', [{ cover: 'FEW', base: 1200 }, { cover: 'SCT', base: 1500 }])],
    });
    expect(got.findings.filter(x => x.kind === 'ceiling')).toEqual([]);
  });

  test('a ceiling above every planned leg is not a finding', async ({ page }) => {
    await boot(page);
    const got = await run(page, { wx: [station('LLIB', [{ cover: 'OVC', base: 6000 }])] });
    expect(got.findings.filter(x => x.kind === 'ceiling')).toEqual([]);
  });

  test('a station that is not on this route is ignored', async ({ page }) => {
    await boot(page);
    const got = await run(page, { wx: [station('LLER', [{ cover: 'OVC', base: 500 }])] });
    expect(got.findings).toEqual([]);
  });

  test('the lowest broken layer is the ceiling', async ({ page }) => {
    await boot(page);
    const got = await run(page, {
      wx: [station('LLIB', [{ cover: 'OVC', base: 4000 }, { cover: 'BKN', base: 900 }])],
    });
    expect(got.findings.find(x => x.kind === 'ceiling').ceilingFt).toBe(900);
  });
});

// A stop before a warning, and earlier legs before later ones: the order a pilot reads.
test('the findings come out in the order they matter', async ({ page }) => {
  await boot(page);
  const got = await run(page, {
    airspace: [{
      name: 'CTR', lowerFt: 0, upperFt: 4500,
      ring: [[32.4, 34.9], [32.4, 35.4], [32.8, 35.4], [32.8, 34.9]],
    }],
    notams: [{
      id: 'A1/26', icao: 'LLIB', text: 'AD CLOSED',
      start: new Date(T0).toISOString(), end: new Date(T0 + 4 * HOUR).toISOString(),
    }],
    wx: [{ icao: 'LLIB', clouds: [{ cover: 'BKN', base: 1200 }] }],
    hazards: [],
  });
  expect(got.findings[0].severity).toBe('stop');
  expect(got.findings.map(f => f.kind)).toContain('notam');
  expect(got.findings.map(f => f.kind)).toContain('ceiling');
});

// Opening the real panel, shared by every describe below: three of them had grown their own
// copy of this because it started life inside one.
async function app(page) {
  await page.addInitScript(() => {
    try {
      for (const s of ['build', 'view', 'display', 'charts', 'export', 'print', 'settings']) {
        localStorage.setItem('navaid.sec.' + s, '1');
      }
    } catch (e) {}
  });
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => !!(window.NavAid && NavAid.routeCheck)
    && typeof draw === 'function');
  await page.evaluate(() => { if (window.clearBootLoading) clearBootLoading(); });
}

const drawRoute = (page) => page.evaluate(() => {
  state.waypoints = [
    { name: 'LLHZ', lat: 32.18, lng: 34.83 },
    { name: 'BAZRA', lat: 32.45, lng: 35.00 },
    { name: 'LLIB', lat: 32.98, lng: 35.57 },
  ];
  syncLegs();
  for (const l of state.legs) { l.inboundAltitude = 3000; l.flightSpeed = 90; }
  draw();
});


// The panel itself: the control a pilot presses, and what it says when the feeds answer.
test.describe('the panel', () => {
  test('weather reports include clear nearby stations and exclude unrelated stations', async ({ page }) => {
    await app(page);
    await drawRoute(page);
    await page.evaluate(() => {
      window.loadNotam = async () => [];
      window.loadSigmets = async () => [];
      window.loadAirmets = async () => [];
      window.airspace = [];
      window.loadWxFile = async () => ({ stations: {
        LLHZ: {
          metar: { rawOb: 'LLHZ clear observation', temp: 24, visib: 10 },
          taf: { rawTAF: 'LLHZ clear forecast', fcsts: [{ timeFrom: 1800000000, visib: 10 }] },
        },
        LLIB: { metar: { rawOb: 'LLIB observation', temp: 20 } },
        KJFK: { metar: { rawOb: 'unrelated station', temp: 25 } },
      } });
    });
    await NavAid_show(page);
    const weather = page.locator('.route-check-weather');
    await expect(weather).not.toHaveAttribute('open', '');
    await expect(weather.locator('.route-check-weather-report').first()).toBeHidden();
    await weather.locator('summary').click();
    await expect(weather.locator('.route-check-weather-report').first()).toBeVisible();
    await expect(weather).toContainText('LLHZ clear observation');
    await expect(weather).toContainText('Temperature 24°C');
    await expect(weather).toContainText('LLHZ clear forecast');
    await expect(weather).toContainText('Visibility');
    await expect(weather).toContainText('LLIB observation');
    await expect(weather).toContainText('could not be read');
    await expect(weather).not.toContainText('unrelated station');
    await expect(weather.locator('h4')).toHaveCount(2);
    await expect(page.locator('.route-check-item')).toHaveCount(0);
  });

  test('the toolbar offers it', async ({ page }) => {
    await app(page);
    await expect(page.locator('#route-check-btn')).toHaveText('Route check');
  });

  // Nothing to check is not the same as nothing found, and the panel must not claim the
  // second when it means the first.
  test('with no route it says so instead of opening a clear panel', async ({ page }) => {
    await app(page);
    const said = await page.evaluate(async () => {
      const spoken = [];
      const real = window.showToast;
      window.showToast = (m, o) => { spoken.push(String(m)); return real && real(m, o); };
      await NavAid.routeCheck.show();
      window.showToast = real;
      return spoken.join(' ');
    });
    expect(said).toMatch(/draw a route first/i);
    await expect(page.locator('.route-check-modal')).toHaveCount(0);
  });

  test('it opens, says which window it checked, and lists what it found', async ({ page }) => {
    await app(page);
    await drawRoute(page);
    // Stand in for the four feeds: this test is about the panel, not the network.
    await page.evaluate(() => {
      const now = Date.now();
      const iso = (ms) => new Date(ms).toISOString();
      window.loadNotam = async () => ([{
        id: 'A1234/26', icao: 'LLIB', text: 'AD CLOSED',
        start: iso(now - 3600000), end: iso(now + 6 * 3600000),
      }]);
      window.loadSigmets = async () => ([]);
      window.loadAirmets = async () => ([]);
      window.loadWxFile = async () => ({ stations: { LLIB: { metar: { clouds: [{ cover: 'BKN', base: 1500 }] } } } });
      window.airspace = [];
    });
    await NavAid_show(page);
    const panel = page.locator('.route-check-modal');
    await expect(panel).toBeVisible();
    await expect(panel.locator('.route-check-when')).toContainText('Checked for');
    // The closure and the ceiling, both against the planned window.
    await expect(panel.locator('.route-check-item')).toHaveCount(2);
    await expect(panel.locator('details[data-type="airspace"], details[data-type="hazards"]')).toHaveCount(0);
    await expect(panel.locator('.route-check-asked-row')).toHaveCount(5);
    await expect(panel.locator('details[data-type="weather"]')).toHaveCount(1);
    await expect(panel.locator('details.route-check-group[open]')).toHaveCount(0);
    const notams = panel.locator('details[data-type="notams"]');
    const clouds = panel.locator('details[data-type="ceiling"]');
    await expect(notams.locator('summary')).toContainText('1 found');
    await expect(notams.locator('.route-check-item')).toBeHidden();
    await notams.locator('summary').click();
    await expect(notams.locator('.route-check-item')).toBeVisible();
    await expect(clouds.locator('.route-check-item')).toBeHidden();
    await clouds.locator('summary').focus();
    await page.keyboard.press('Enter');
    await expect(clouds.locator('.route-check-item')).toBeVisible();
    await notams.locator('summary').click();
    await expect(notams.locator('.route-check-item')).toBeHidden();
    await expect(clouds.locator('.route-check-item')).toBeVisible();
    await expect(panel).toContainText('A1234/26');
    await expect(panel).toContainText('AD CLOSED');
    await expect(panel).toContainText('ceiling 2,384 ft AMSL');
  });

  // "No NOTAMs affect this route" and "I could not ask about NOTAMs" are opposite answers.
  test('a source it could not read is named, not counted as clear', async ({ page }) => {
    await app(page);
    await drawRoute(page);
    await page.evaluate(() => {
      window.loadNotam = async () => null;              // the feed is down
      window.loadSigmets = async () => ([]);
      window.loadAirmets = async () => ([]);
      window.loadWxFile = async () => ({ stations: {} });
      window.airspace = [];
      window.notams = null;
    });
    await NavAid_show(page);
    const panel = page.locator('.route-check-modal');
    // Every source is listed; the unreadable one is marked, the rest say what they found.
    await expect(panel.locator('.route-check-asked-row')).toHaveCount(5);
    const missingText = (await panel.locator('.route-check-asked-missing').allTextContents()).join(' | ');
    expect(missingText).toContain('NOTAMs');
    expect(missingText).not.toContain('airspace');
    await expect(panel.locator('details[data-type="notams"] > summary')).toContainText('could not be read');
    await expect(panel.locator('details[data-type="airspace"]')).toHaveCount(0);
  });

  // "Asking the four sources" said neither which sources nor the right number -- the forecast
  // along the route made five, and the line had gone stale without anyone noticing. It names
  // them now, and each one ticks off as it answers: a single line gives a pilot no way to tell
  // a slow feed from a dead one, and the slowest of these goes over the network.
  test('the sources are named, and each ticks off as it answers', async ({ page }) => {
    await app(page);
    await drawRoute(page);
    await page.evaluate(() => {
      // NOTAMs are held open; everything else answers at once. This is about the waiting.
      window.__release = null;
      window.loadNotam = () => new Promise((r) => { window.__release = () => r([]); });
      window.loadSigmets = async () => ([]);
      window.loadAirmets = async () => ([]);
      window.loadWxFile = async () => ({ stations: {} });
      window.airspace = [];
      window.fetch = async () => { throw new Error('offline'); };
      NavAid.routeCheck.show();
    });
    await page.waitForSelector('.route-check-progress');
    const said = await page.locator('.route-check-when').textContent();
    for (const src of ['airspace', 'NOTAM', 'SIGMET/AIRMET', 'aerodrome', 'forecast']) {
      expect(said, src + ' is named').toContain(src);
    }
    expect(said).not.toMatch(/four/i);
    // Five rows, one per source.
    await expect(page.locator('.route-check-step')).toHaveCount(5);
    // The four that answered are ticked; the one still out is not, which is the whole point.
    await expect(page.locator('.route-check-step-done')).toHaveCount(3);
    await expect(page.locator('.route-check-step-failed')).toHaveCount(1);   // the forecast
    await expect(page.locator('.route-check-step-asking')).toHaveCount(1);   // NOTAMs, still out
    // ...and when it answers, the panel moves on to the findings.
    await page.evaluate(() => window.__release());
    await page.waitForSelector('.route-check-clear, .route-check-item');
    await expect(page.locator('.route-check-progress')).toHaveCount(0);
  });

  // Long enough to be SEEN, not long enough to be read: the first version held the list for
  // the time it takes to read every word, which on this much text is eight seconds of staring
  // at an answer that is already in.
  test('the progress is held for a beat, not for a reading', async ({ page }) => {
    await app(page);
    await drawRoute(page);
    await page.evaluate(() => {
      window.loadNotam = async () => ([]);
      window.loadSigmets = async () => ([]);
      window.loadAirmets = async () => ([]);
      window.loadWxFile = async () => ({ stations: {} });
      window.airspace = [];
      window.fetch = async () => { throw new Error('offline'); };
    });
    const took = await page.evaluate(async () => {
      const t0 = Date.now();
      await NavAid.routeCheck.show();
      return Date.now() - t0;
    });
    // The beat is there -- the list does not flash past...
    expect(took).toBeGreaterThanOrEqual(700);
    // ...and it is a beat, not a paragraph. toastReadMs on this text is over eight seconds.
    expect(took).toBeLessThan(3000);
  });

  // A feed that is down is marked, not silently ticked: the findings do not cover it.
  test('a source that fails is marked as failed, not as answered', async ({ page }) => {
    await app(page);
    await drawRoute(page);
    await page.evaluate(() => {
      window.loadNotam = async () => { throw new Error('feed down'); };
      window.loadSigmets = async () => ([]);
      window.loadAirmets = async () => ([]);
      window.loadWxFile = async () => ({ stations: {} });
      window.airspace = [];
      window.fetch = async () => { throw new Error('offline'); };
    });
    await page.evaluate(() => NavAid.routeCheck.show());
    await page.waitForSelector('.route-check-when');
    // The panel has finished, and it says which sources it could not read.
    const missingText = (await page.locator('.route-check-asked-missing').allTextContents()).join(' | ');
    expect(missingText).toContain('NOTAMs');
    expect(missingText).toContain('forecast along the route');
  });

  test('a clean plan says so plainly', async ({ page }) => {
    await app(page);
    await drawRoute(page);
    await page.evaluate(() => {
      window.loadNotam = async () => ([]);
      window.loadSigmets = async () => ([]);
      window.loadAirmets = async () => ([]);
      window.loadWxFile = async () => ({ stations: {} });
      window.airspace = [];
    });
    await NavAid_show(page);
    await expect(page.locator('.route-check-clear')).toBeVisible();
    await expect(page.locator('.route-check-item')).toHaveCount(0);
  });
});

// Opening the panel is async (four feeds), so every panel test waits the same way.
async function NavAid_show(page) {
  await page.evaluate(() => NavAid.routeCheck.show());
  await page.waitForSelector('.route-check-modal .route-check-when');
}

// METAR and TAF are POINTS, at aerodromes. The cloud that traps a VFR flight is usually the
// cloud between them, and no aerodrome report says anything about it. So the route is sampled
// along its own length and the air asked about at each point.
test.describe('cloud between the fields', () => {
  async function boot2(page) {
    await page.goto('?lang=en&nogist');
    await page.waitForFunction(() => typeof routeCheckSamplePoints === 'function');
  }

  test('the route is sampled every ten miles, ends included', async ({ page }) => {
    await boot2(page);
    const got = await page.evaluate(() => {
      const wps = [{ lat: 32.0, lng: 35.0 }, { lat: 32.5, lng: 35.0 }];   // 30 NM due north
      const pts = routeCheckSamplePoints(wps, 10);
      return {
        n: pts.length,
        legNm: Math.round(pts[0].legNm),
        gaps: pts.slice(1, -1).map((p, i) => Math.round(routeCheckNmBetween(pts[i], p))),
        lastIsEnd: pts[pts.length - 1].lat === 32.5,
      };
    });
    expect(got.legNm).toBe(30);
    expect(got.gaps.every(g => g === 10)).toBe(true);
    expect(got.lastIsEnd).toBe(true);
  });

  // A two-mile leg is still a place the aeroplane goes.
  test('a leg shorter than the step still gets a point', async ({ page }) => {
    await boot2(page);
    const n = await page.evaluate(() => routeCheckSamplePoints(
      [{ lat: 32.0, lng: 35.0 }, { lat: 32.03, lng: 35.0 }], 10).length);
    expect(n).toBe(2);                 // its start, and the route's end
  });

  // Cloud forms where the parcel cools to its dew point: about 400 ft per degree of spread.
  test('the base is the spread rule, to the precision the rule has', async ({ page }) => {
    await boot2(page);
    const got = await page.evaluate(() => ({
      ten: routeCheckCloudBaseAglFt(30, 20),
      tight: routeCheckCloudBaseAglFt(15.5, 15),
      saturated: routeCheckCloudBaseAglFt(12, 14),
      unknown: routeCheckCloudBaseAglFt(null, 14),
    }));
    expect(got.ten).toBe(4000);
    expect(got.tight).toBe(200);
    expect(got.saturated).toBe(0);     // on the deck
    expect(got.unknown).toBeNull();
  });

  const sample = (leg, baseAgl, cover, elevFt) =>
    ({ lat: 32.4, lng: 35.1, leg, baseFtAgl: baseAgl, lowCoverPct: cover, elevFt: elevFt || 0 });

  test('a broken layer below a planned leg is a finding, in feet AMSL', async ({ page }) => {
    await boot2(page);
    const f = await page.evaluate(() => routeCheckCloudFindings(
      [{ lat: 32.4, lng: 35.1, leg: 0, baseFtAgl: 1500, lowCoverPct: 80, elevFt: 900 }],
      [{ inboundAltitude: 3000 }], [{ from: 1, to: 2 }]));
    expect(f).toHaveLength(1);
    expect(f[0].baseFtAmsl).toBe(2400);        // 1,500 above 900 ft of ground
    expect(f[0].groundFt).toBe(900);
    expect(f[0].estimated).toBe(true);
  });

  // Broken starts at five eighths. Below that there is a layer, but there is also a way through.
  test('scattered cover is not a ceiling', async ({ page }) => {
    await boot2(page);
    const f = await page.evaluate((s) => routeCheckCloudFindings(
      [s], [{ inboundAltitude: 3000 }], []), sample(0, 1200, 40));
    expect(f).toEqual([]);
  });

  test('a base above the planned leg is not a finding', async ({ page }) => {
    await boot2(page);
    const f = await page.evaluate((s) => routeCheckCloudFindings(
      [s], [{ inboundAltitude: 3000 }], []), sample(0, 6000, 90));
    expect(f).toEqual([]);
  });

  // Nine rows saying the same thing is a panel nobody reads.
  test('one finding per leg, at its worst point', async ({ page }) => {
    await boot2(page);
    const f = await page.evaluate(() => routeCheckCloudFindings([
      { lat: 32.1, lng: 35, leg: 0, baseFtAgl: 2500, lowCoverPct: 70, elevFt: 0 },
      { lat: 32.2, lng: 35, leg: 0, baseFtAgl: 1100, lowCoverPct: 90, elevFt: 0 },
      { lat: 32.3, lng: 35, leg: 0, baseFtAgl: 2000, lowCoverPct: 70, elevFt: 0 },
      { lat: 32.4, lng: 35, leg: 1, baseFtAgl: 1800, lowCoverPct: 75, elevFt: 0 },
    ], [{ inboundAltitude: 3000 }, { inboundAltitude: 3000 }], []));
    expect(f).toHaveLength(2);
    expect(f.find(x => x.leg === 0).baseFtAmsl).toBe(1100);
    expect(f.find(x => x.leg === 0).coverPct).toBe(90);
  });

  test('no cloud data is named, not counted as clear', async ({ page }) => {
    await boot2(page);
    const got = await page.evaluate(() => routeCheckFindings({
      waypoints: [{ name: 'A', lat: 32, lng: 35 }, { name: 'B', lat: 32.5, lng: 35 }],
      legs: [{ inboundAltitude: 3000 }],
      legTimesH: [0.5], departAtMs: Date.now(),
      airspace: [], notams: [], hazards: [], wx: [],
    }));
    expect(got.unchecked).toEqual(['cloud']);
  });

  // It is a spread rule on a forecast, not a report, and the row has to say so every time.
  test('the panel calls it an estimate and shows the cover it is based on', async ({ page }) => {
    await boot2(page);
    await page.waitForFunction(() => !!(window.NavAid && NavAid.routeCheck));
    const parts = await page.evaluate(() => NavAid.routeCheck.lineFor({
      kind: 'cloudbase', severity: 'warn', leg: 0,
      baseFtAmsl: 2400, baseFtAgl: 1500, groundFt: 900, coverPct: 85, altFt: 3000,
      from: Date.UTC(2026, 8, 16, 8, 0), to: Date.UTC(2026, 8, 16, 8, 30),
    }));
    expect(parts.head).toMatch(/Estimated cloud base/);
    expect(parts.head).toContain('2,400 ft');
    expect(parts.head).toContain('AGL 1,500 ft');
    expect(parts.detail).toContain('85%');
    expect(parts.when).toBe('08:00–08:30Z');
  });
});

// Reported with a screenshot of a real route: nine findings, the last of them hanging off the
// bottom of the window and over the map, with no scrollbar and no sign there was more. The
// panel had no scroller of its own -- the same mistake the planning form's header made.
test.describe('a panel full of findings', () => {
  async function loaded(page, count, text) {
    await page.setViewportSize({ width: 900, height: 700 });
    await page.goto('?lang=en&nogist');
    await page.waitForFunction(() => !!(window.NavAid && NavAid.routeCheck)
      && typeof draw === 'function');
    await page.evaluate(({ n, body }) => {
      clearBootLoading();
      state.waypoints = [{ name: 'LLHZ', lat: 32.18, lng: 34.83 },
        { name: 'LLIB', lat: 32.98, lng: 35.57 }];
      syncLegs();
      for (const l of state.legs) { l.inboundAltitude = 3000; l.flightSpeed = 90; }
      draw();
      const now = Date.now(), iso = (ms) => new Date(ms).toISOString();
      window.airspace = [];
      window.loadNotam = async () => Array.from({ length: n }, (_, k) => ({
        id: 'C' + (1900 + k) + '/26', icao: 'LLIB', text: body,
        start: iso(now - 3600000), end: iso(now + 6 * 3600000),
      }));
      window.loadSigmets = async () => ([]);
      window.loadAirmets = async () => ([]);
      window.loadWxFile = async () => ({ stations: {} });
      window.fetch = async () => { throw new Error('offline'); };
    }, { n: count, body: text });
    await page.evaluate(() => NavAid.routeCheck.show());
    await page.locator('details[data-type="notams"] > summary').click();
    await page.waitForSelector('.route-check-item');
  }

  const REAL = 'UAS/UAV ACT WILL TAKE PLACE AT OR-AKIVA INDUSTRY AREA. AN AREA BTN THE FLW PSN '
    + 'CLSD FM GND UP TO 500FT AMSL N323122E0345511 N323119E0345512. CTN ADZ.';

  test('scrolling inside a frame keeps its header visible', async ({ page }) => {
    await loaded(page, 20, REAL);
    const frame = page.locator('details[data-type="notams"]');
    const header = frame.locator('summary');
    await header.scrollIntoViewIfNeeded();
    const before = await header.boundingBox();
    const content = frame.locator('.route-check-group-content');
    await expect(content).toHaveCount(1);
    await content.evaluate(el => { el.scrollTop = el.scrollHeight; });
    expect(await content.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    expect((await header.boundingBox()).y).toBe(before.y);
    await expect(header).toBeInViewport();
    await expect(frame.locator('.route-check-item').last()).toBeInViewport();
  });

  test('the list scrolls and the window does not', async ({ page }) => {
    await loaded(page, 9, REAL);
    const got = await page.evaluate(() => {
      const box = document.querySelector('.route-check-modal');
      const body = document.querySelector('.route-check-body');
      return {
        bodyScrolls: body.scrollHeight > body.clientHeight + 1,
        boxScrolls: box.scrollHeight > box.clientHeight + 1,
        boxOverflowY: getComputedStyle(box).overflowY,
      };
    });
    expect(got.bodyScrolls, 'there is more than fits, and it is the body that holds it').toBe(true);
    expect(got.boxScrolls).toBe(false);
    expect(got.boxOverflowY).toBe('hidden');
  });

  test('the last finding can be reached, not just clipped', async ({ page }) => {
    await loaded(page, 9, REAL);
    const reach = await page.evaluate(async () => {
      const box = document.querySelector('.route-check-modal');
      const body = document.querySelector('.route-check-body');
      const items = document.querySelectorAll('.route-check-item');
      const last = items[items.length - 1];
      const before = last.getBoundingClientRect().bottom <= box.getBoundingClientRect().bottom;
      body.scrollTop = body.scrollHeight;
      const content = document.querySelector('details[data-type="notams"] .route-check-group-content');
      if (content) content.scrollTop = content.scrollHeight;
      await new Promise(r => setTimeout(r, 50));
      return {
        before,
        after: last.getBoundingClientRect().bottom <= box.getBoundingClientRect().bottom + 1,
      };
    });
    expect(reach.before, 'nine of them do not fit at once').toBe(false);
    expect(reach.after, 'and scrolling brings the last one inside the window').toBe(true);
  });

  // The title, its X, AND the window line stay put while the findings move under them. The
  // window is what every finding below is relative to -- a NOTAM valid 13:00-14:00 means
  // nothing without it -- so it was the worst line to let scroll away, and it did: it was the
  // first child of the scroller until it was moved out.
  test('the header and the window line do not scroll away with the list', async ({ page }) => {
    await loaded(page, 9, REAL);
    const pos = () => page.evaluate(() => {
      const x = document.querySelector('.route-check-modal .modal-close-x');
      const when = document.querySelector('.route-check-when');
      const box = document.querySelector('.route-check-modal');
      return {
        x: x ? Math.round(x.getBoundingClientRect().top) : null,
        when: when ? Math.round(when.getBoundingClientRect().top) : null,
        whenInside: when
          ? when.getBoundingClientRect().top >= box.getBoundingClientRect().top : null,
        whenText: when ? when.textContent : '',
      };
    });
    const before = await pos();
    expect(before.whenText).toMatch(/Checked for/);
    await page.evaluate(() => {
      const body = document.querySelector('.route-check-body');
      body.scrollTop = body.scrollHeight;
    });
    const after = await pos();
    expect(after.x).toBe(before.x);
    expect(after.when, 'the window line holds its place').toBe(before.when);
    expect(after.whenInside).toBe(true);
    // ...and it is not in the scroller at all, which is what makes that true at any scroll.
    expect(await page.evaluate(() =>
      !document.querySelector('.route-check-body').contains(
        document.querySelector('.route-check-when')))).toBe(true);
  });

  // NOTAM text is somebody else's, and it arrives with coordinate strings that have no break
  // opportunity in them.
  test('an unbreakable word breaks rather than widening the panel', async ({ page }) => {
    await loaded(page, 1, 'CLSD SEE N323122E0345511N323119E0345512N323119E0345515N323123E0345514REFAIPPARTA17PAGE10');
    const got = await page.evaluate(() => {
      const box = document.querySelector('.route-check-modal');
      const detail = document.querySelector('.route-check-detail');
      return {
        modalW: Math.round(box.getBoundingClientRect().width),
        detailRight: Math.round(detail.getBoundingClientRect().right),
        boxRight: Math.round(box.getBoundingClientRect().right),
        viewport: innerWidth,
      };
    });
    expect(got.detailRight).toBeLessThanOrEqual(got.boxRight);
    expect(got.modalW).toBeLessThanOrEqual(got.viewport);
  });

  // `ch` scales with the font, so a zoomed page took the panel as wide as the screen.
  test('a large base font cannot widen the panel past its cap', async ({ page }) => {
    await loaded(page, 3, REAL);
    const got = await page.evaluate(() => {
      const box = document.querySelector('.route-check-modal');
      const normal = Math.round(box.getBoundingClientRect().width);
      document.documentElement.style.fontSize = '32px';
      const zoomed = Math.round(box.getBoundingClientRect().width);
      document.documentElement.style.fontSize = '';
      return { normal, zoomed };
    });
    expect(got.zoomed).toBeLessThanOrEqual(got.normal + 2);
  });
});

// Reported on a real LLHZ -> LLHA plan: the check said nothing about cloud when it should have
// warned -- too low, SCT going to BKN. Both halves of that were mine. The live data at the time:
//
//   LLHA METAR: CAVOK                       -> clouds: []
//   LLHA TAF:   SCT018 ... PROB40 TEMPO BKN015 ... TEMPO SCT020
//
// The check read only the METAR, which was clear, and counted only BKN/OVC, which ignored the
// SCT. Both are fixed here.
test.describe('cloud at a field: what it is reporting, and what it is forecast', () => {
  const at = (h) => T0 + h * HOUR;

  test('a scattered layer below a planned leg is reported, and not called a ceiling', async ({ page }) => {
    await boot(page);
    const got = await run(page, {
      wx: [{ icao: 'LLIB', clouds: [{ cover: 'SCT', base: 1800 }] }],
    });
    const f = got.findings.filter(x => x.kind === 'layer' || x.kind === 'ceiling');
    expect(f).toHaveLength(1);
    expect(f[0].kind).toBe('layer');          // not a lid, and the sheet must not say it is
    expect(f[0].cover).toBe('SCT');
    expect(f[0].ceilingFt).toBe(1800);
    expect(f[0].forecast).toBe(false);
  });

  test('broken is still a ceiling', async ({ page }) => {
    await boot(page);
    const f = (await run(page, { wx: [{ icao: 'LLIB', clouds: [{ cover: 'BKN', base: 1500 }] }] }))
      .findings.filter(x => x.kind === 'ceiling');
    expect(f).toHaveLength(1);
    expect(f[0].cover).toBe('BKN');
  });

  // The case that was silent: clear now, cloud forecast for the hour the flight is there.
  test('a CAVOK field with a TAF is read from the TAF', async ({ page }) => {
    await boot(page);
    const got = await run(page, {
      wx: [{
        icao: 'LLIB',
        clouds: [],                                   // CAVOK
        taf: [
          { from: at(-2), to: at(0), clouds: [{ cover: 'SCT', base: 2500 }] },
          { from: at(0), to: at(3), clouds: [{ cover: 'BKN', base: 1500 }] },
        ],
      }],
    });
    const f = got.findings.filter(x => x.kind === 'ceiling' || x.kind === 'layer');
    expect(f).toHaveLength(1);
    expect(f[0].forecast).toBe(true);
    expect(f[0].ceilingFt).toBe(1500);
    expect(f[0].cover).toBe('BKN');
  });

  // A TAF period the flight is not there for is not a finding, same rule as every other source.
  test('a forecast outside the window is not a finding', async ({ page }) => {
    await boot(page);
    const got = await run(page, {
      wx: [{
        icao: 'LLIB', clouds: [],
        taf: [{ from: at(6), to: at(9), clouds: [{ cover: 'OVC', base: 800 }] }],
      }],
    });
    expect(got.findings.filter(x => x.kind === 'ceiling' || x.kind === 'layer')).toEqual([]);
  });

  // A five-period TAF must not fill the panel by itself.
  test('one row per field, at its worst in the window', async ({ page }) => {
    await boot(page);
    const got = await run(page, {
      wx: [{
        icao: 'LLIB', clouds: [{ cover: 'SCT', base: 2800 }],
        taf: [
          { from: at(0), to: at(1), clouds: [{ cover: 'SCT', base: 2000 }] },
          { from: at(1), to: at(2), clouds: [{ cover: 'BKN', base: 1200 }] },
          { from: at(2), to: at(3), clouds: [{ cover: 'SCT', base: 900 }] },
        ],
      }],
    });
    const f = got.findings.filter(x => x.kind === 'ceiling' || x.kind === 'layer');
    expect(f).toHaveLength(1);
    // The BKN wins over the lower SCT: one is a lid, the other is something to avoid.
    expect(f[0].kind).toBe('ceiling');
    expect(f[0].ceilingFt).toBe(1200);
  });

  test('cloud above every planned leg says nothing, forecast or not', async ({ page }) => {
    await boot(page);
    const got = await run(page, {
      wx: [{
        icao: 'LLIB', clouds: [{ cover: 'BKN', base: 6000 }],
        taf: [{ from: at(0), to: at(3), clouds: [{ cover: 'OVC', base: 7000 }] }],
      }],
    });
    expect(got.findings).toEqual([]);
  });

  test('the row says which it is, and whether it was reported or forecast', async ({ page }) => {
    await boot(page);
    await page.waitForFunction(() => !!(window.NavAid && NavAid.routeCheck));
    const parts = await page.evaluate(() => ({
      scattered: NavAid.routeCheck.lineFor({
        kind: 'layer', icao: 'LLHA', cover: 'SCT', ceilingFt: 1800, altFt: 3000,
        forecast: true, from: Date.UTC(2026, 8, 17, 8, 0), to: Date.UTC(2026, 8, 17, 11, 0),
      }),
      lid: NavAid.routeCheck.lineFor({
        kind: 'ceiling', icao: 'LLHA', cover: 'BKN', ceilingFt: 1500, altFt: 3000,
        forecast: false,
      }),
    }));
    expect(parts.scattered.head).toContain('SCT layer 1,800 ft');
    expect(parts.scattered.detail).toContain('forecast');
    expect(parts.scattered.when).toBe('08:00–11:00Z');
    expect(parts.lid.head).toContain('ceiling 1,500 ft');
    expect(parts.lid.detail).toContain('reported');
    expect(parts.lid.when).toBe('');            // an observation is for now, not for a window
  });
});

// The harness stubs api.open-meteo.com with a single-location ISA body carrying no `hourly`, so
// every test above reaches routeCheckCloudFindings with samples made by hand and the FETCH that
// builds those samples was never exercised. A shape change at the API would have gone unnoticed.
// These register their own route, which wins by later registration.
test.describe('reading the forecast off the wire', () => {
  const hours = (n) => Array.from({ length: n }, (_, i) =>
    new Date(Date.UTC(2026, 8, 17, i)).toISOString().slice(0, 16));

  // What the API actually returns for several points: an ARRAY, one entry each, every entry
  // carrying its own ground elevation -- which is what turns a base above ground into a height
  // above the sea a planned altitude can be compared with.
  const body = (n) => JSON.stringify(Array.from({ length: n }, (_, k) => ({
    latitude: 32 + k * 0.1, longitude: 34.9, elevation: 100 * (k + 1),
    hourly: {
      time: hours(24),
      temperature_2m: hours(24).map(() => 20),
      dew_point_2m: hours(24).map(() => 15),      // spread 5 -> 2,000 ft AGL
      cloud_cover_low: hours(24).map(() => 85),
    },
  })));

  async function withApi(page, payload) {
    await page.route('**api.open-meteo.com/**', (route) => route.fulfill({
      status: 200, contentType: 'application/json', body: payload,
    }));
    await page.goto('?lang=en&nogist');
    await page.waitForFunction(() => !!(window.NavAid && NavAid.routeCheck)
      && typeof draw === 'function');
    return page.evaluate(() => {
      state.waypoints = [{ name: 'A', lat: 32.0, lng: 34.9 }, { name: 'B', lat: 32.5, lng: 34.9 }];
      syncLegs();
      for (const l of state.legs) { l.inboundAltitude = 3000; l.flightSpeed = 90; }
      return NavAid.routeCheck.gather().then(i => ({
        cloud: i.cloud,
        n: Array.isArray(i.cloud) ? i.cloud.length : null,
      }));
    });
  }

  test('a multi-location answer becomes one sample per point', async ({ page }) => {
    const got = await withApi(page, body(4));
    expect(got.n).toBeGreaterThan(0);
    const s = got.cloud[0];
    // The spread rule on 20/15, and the ground the point stands on.
    expect(s.baseFtAgl).toBe(2000);
    expect(s.lowCoverPct).toBe(85);
    expect(Math.round(s.elevFt)).toBe(328);            // 100 m, in feet
  });

  // Every other source says so when it cannot be read; this one has to as well.
  test('a body with no hourly data is unchecked, not clear', async ({ page }) => {
    const got = await withApi(page, JSON.stringify({ latitude: 32, longitude: 34.9, elevation: 0 }));
    expect(got.cloud).toBeNull();
  });

  test('an error from the API is unchecked, not clear', async ({ page }) => {
    await page.route('**api.open-meteo.com/**', (route) => route.fulfill({ status: 500, body: '' }));
    await page.goto('?lang=en&nogist');
    await page.waitForFunction(() => !!(window.NavAid && NavAid.routeCheck)
      && typeof draw === 'function');
    const got = await page.evaluate(() => {
      state.waypoints = [{ name: 'A', lat: 32.0, lng: 34.9 }, { name: 'B', lat: 32.5, lng: 34.9 }];
      syncLegs();
      for (const l of state.legs) { l.inboundAltitude = 3000; l.flightSpeed = 90; }
      return NavAid.routeCheck.gather().then(i => i.cloud);
    });
    expect(got).toBeNull();
  });
});

// Reported as "I only see NOTAMs on the warning list for route". Four of the five sources had
// been asked and had nothing to say -- and a source that is silent looked exactly like one that
// was never consulted. The findings are what is wrong with the plan; this list is what was
// looked at, which is the other half of trusting the answer.
test.describe('what was looked at', () => {
  async function ran(page, feeds) {
    await app(page);
    await drawRoute(page);
    await page.goto('?lang=en&nogist');
    await page.waitForFunction(() => !!(window.NavAid && NavAid.routeCheck)
      && typeof draw === 'function');
    await page.evaluate(() => {
      if (window.clearBootLoading) clearBootLoading();
      state.waypoints = [
        { name: 'LLHZ', lat: 32.18, lng: 34.83 },
        { name: 'BAZRA', lat: 32.45, lng: 35.00 },
        { name: 'LLIB', lat: 32.98, lng: 35.57 },
      ];
      syncLegs();
      for (const l of state.legs) { l.inboundAltitude = 3000; l.flightSpeed = 90; }
      draw();
    });
    await page.evaluate((f) => {
      window.loadNotam = async () => (f.notams === null ? null : f.notams);
      window.loadSigmets = async () => ([]);
      window.loadAirmets = async () => ([]);
      window.loadWxFile = async () => ({ stations: f.stations || {} });
      window.airspace = [];
      window.fetch = async () => { throw new Error('offline'); };
    }, feeds);
    await page.evaluate(() => NavAid.routeCheck.show());
    await page.waitForSelector('.route-check-asked-row');
  }

  test('all five are listed, with what each of them said', async ({ page }) => {
    await ran(page, {
      notams: [{
        id: 'A1/26', icao: 'LLIB', text: 'AD CLOSED',
        start: new Date(Date.now() - 3600000).toISOString(),
        end: new Date(Date.now() + 6 * 3600000).toISOString(),
      }],
    });
    const rows = await page.evaluate(() =>
      [...document.querySelectorAll('.route-check-asked-row')].map(li => li.textContent));
    expect(rows).toHaveLength(5);
    expect(await page.locator('.route-check-asked').evaluate(el =>
      el.parentElement.firstElementChild === el)).toBe(true);
    // The one with something to say says how much...
    expect(rows.find(r => /NOTAM/.test(r))).toMatch(/1 found/);
    // ...and the ones with nothing say so, rather than being absent.
    expect(rows.find(r => /airspace/.test(r))).toMatch(/nothing/);
    expect(rows.find(r => /SIGMET/.test(r))).toMatch(/nothing/);
    // The forecast could not be reached here, and that is a third state again.
    expect(rows.find(r => /forecast along the route/.test(r))).toMatch(/could not be read/);
  });

  test('a clean plan still lists every source', async ({ page }) => {
    await ran(page, { notams: [] });
    await expect(page.locator('.route-check-asked-row')).toHaveCount(5);
    await expect(page.locator('.route-check-clear')).toBeVisible();
    expect(await page.locator('.route-check-asked').evaluate(el =>
      el.parentElement.firstElementChild === el)).toBe(true);
    // Nothing found anywhere is not the same as nothing looked at.
    const nothings = await page.evaluate(() =>
      [...document.querySelectorAll('.route-check-asked-row')]
        .filter(li => /nothing/.test(li.textContent)).length);
    expect(nothings).toBe(4);           // the fifth is the forecast, unreachable offline
  });
});

// A route drawn by clicking points has no altitudes typed on it yet. The airspace check already
// says "crossed, and no altitude is planned for that leg" in that case; cloud went silent
// instead, and the source list then read "nothing" -- which is not what it knew. Reported as
// not seeing the cloud alert at all.
test.describe('a route with no planned altitude', () => {
  const noAlt = (extra) => page => page.evaluate(
    (args) => routeCheckFindings(Object.assign({}, args.route, args.extra, {
      legs: [{}, {}, {}],                       // drawn, not planned
      contains: (a, p) => routeCheckPointInRing(p, a.ring),
    })),
    { route: ROUTE, extra });

  test('a field reporting cloud is still named', async ({ page }) => {
    await boot(page);
    const got = await noAlt({ wx: [{ icao: 'LLIB', clouds: [{ cover: 'BKN', base: 1500 }] }] })(page);
    const f = got.findings.filter(x => x.kind === 'ceiling' || x.kind === 'layer');
    expect(f).toHaveLength(1);
    expect(f[0].noAltitude).toBe(true);
    expect(f[0].ceilingFt).toBe(1500);
  });

  test('cloud along the route is still named', async ({ page }) => {
    await boot(page);
    const got = await noAlt({
      cloud: [{ lat: 32.4, lng: 35.0, leg: 1, baseFtAgl: 1200, lowCoverPct: 80, elevFt: 0 }],
    })(page);
    const f = got.findings.filter(x => x.kind === 'cloudbase');
    expect(f).toHaveLength(1);
    expect(f[0].noAltitude).toBe(true);
  });

  // ...and it says why it cannot judge, rather than implying it did.
  test('the row says there was nothing to judge it against', async ({ page }) => {
    await boot(page);
    await page.waitForFunction(() => !!(window.NavAid && NavAid.routeCheck));
    const parts = await page.evaluate(() => ({
      field: NavAid.routeCheck.lineFor({ kind: 'ceiling', icao: 'LLHA', cover: 'BKN',
        ceilingFt: 1500, altFt: null, noAltitude: true, forecast: false }),
      enroute: NavAid.routeCheck.lineFor({ kind: 'cloudbase', leg: 0, baseFtAmsl: 1200,
        baseFtAgl: 1200, coverPct: 80, altFt: null, noAltitude: true }),
    }));
    expect(parts.field.detail).toMatch(/no altitude planned/i);
    expect(parts.enroute.detail).toMatch(/no altitude planned/i);
    expect(parts.field.detail).not.toMatch(/lowest planned leg/i);
  });
});

// A TAF is published but its periods cannot be worked out -- no validity group, no FM/TEMPO
// markers in the raw text, so tafPeriods returns nothing. The field then contributed only its
// METAR, and the source list said "nothing": clear, to a pilot, when what it meant was that the
// forecast half could not be read.
test.describe('a forecast that could not be parsed', () => {
  const RAW_OK = 'TAF LLIB 162304Z 1700/1724 VRB04KT 9999 SCT018 '
    + 'PROB40 TEMPO 1700/1706 BKN015 BECMG 1707/1709 33010KT CAVOK';

  async function withTaf(page, taf) {
    await app(page);
    await drawRoute(page);
    await page.evaluate((t) => {
      window.loadNotam = async () => ([]);
      window.loadSigmets = async () => ([]);
      window.loadAirmets = async () => ([]);
      window.airspace = [];
      window.fetch = async () => { throw new Error('offline'); };
      window.loadWxFile = async () => ({ stations: { LLIB: { metar: { clouds: [] }, taf: t } } });
    }, taf);
    await page.evaluate(() => NavAid.routeCheck.show());
    await page.waitForSelector('.route-check-asked-row');
  }

  const fcsts = (hour) => ([{
    fcstChange: '', timeFrom: Math.round(Date.UTC(2026, 8, 17, hour) / 1000),
    clouds: [{ cover: 'BKN', base: 1500 }],
  }]);

  test('a TAF with no readable periods is marked, not counted as clear', async ({ page }) => {
    // fcsts present, but nothing in the raw text to bound them with.
    await withTaf(page, { rawTAF: 'TAF LLIB 162304Z NIL', fcsts: fcsts(0) });
    const row = await page.evaluate(() =>
      [...document.querySelectorAll('.route-check-asked-row')]
        .find(li => /aerodrome/.test(li.textContent)).textContent);
    expect(row).toMatch(/could not be read/i);
    expect(row).not.toMatch(/\bnothing\b/);
    await expect(page.locator('.route-check-asked-partial')).toHaveCount(1);
  });

  test('a TAF that parses is not marked', async ({ page }) => {
    await withTaf(page, { rawTAF: RAW_OK, fcsts: fcsts(0) });
    await expect(page.locator('.route-check-asked-partial')).toHaveCount(0);
  });

  // No TAF at all is not the same as an unreadable one: a field that published nothing has
  // nothing to fail at.
  test('a field with no TAF at all is not marked', async ({ page }) => {
    await withTaf(page, { rawTAF: 'TAF LLIB 162304Z NIL', fcsts: [] });
    await expect(page.locator('.route-check-asked-partial')).toHaveCount(0);
  });
});

// Reported on LLHZ to LLHA: the check named the Haifa CTR ("we are supposed to land in LLHA, not
// pass the CTR") and Habonim (LLR20), which the coastal route only runs along ("we pass on its
// border, not inside"). The route goes ~0.08 NM into R20 by the dataset's polygon.
test('the destination\'s own CTR is not a finding; another field\'s CTR still is', async ({ page }) => {
  await boot(page);
  const square = (lat, lng, d) => [[lat - d, lng - d], [lat - d, lng + d], [lat + d, lng + d], [lat + d, lng - d]];
  const r = await run(page, { airspace: [
    { id: 'LLIB-CTR', kind: 'ctr', name: 'Rosh Pina CTR', lowerFt: 0, upperFt: 4000, ring: square(32.98, 35.57, 0.08) },
    { id: 'LLHZ-CTR', kind: 'ctr', name: 'Herzliya CTR', lowerFt: 0, upperFt: 4000, ring: square(32.18, 34.83, 0.05) },
    { id: 'XX-CTR', kind: 'ctr', name: 'Other CTR', lowerFt: 0, upperFt: 4000, ring: square(32.70, 35.25, 0.05) },
  ] });
  const names = r.findings.filter(f => f.kind === 'airspace').map(f => f.name);
  expect(names).toEqual(['Other CTR']);
});

test('a leg that only grazes an area\'s edge is not inside it; one that goes in is', async ({ page }) => {
  await boot(page);
  // LLHZ -> BAZRA runs from (32.18,34.83) to (32.45,35.00). An area whose edge the leg just
  // touches (0.05 NM in), and one it crosses through.
  const graze = await page.evaluate(() => {
    const a = { lat: 32.18, lng: 34.83 }, b = { lat: 32.45, lng: 35.00 };
    const mid = { lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 };
    // Unit normal to the leg, in degrees (lng scaled by cos(lat)).
    const k = Math.cos(mid.lat * Math.PI / 180);
    const dx = (b.lng - a.lng) * k, dy = b.lat - a.lat, L = Math.hypot(dx, dy);
    const nx = -dy / L, ny = dx / L;            // left of the leg
    const off = (nm) => ({ lat: mid.lat + ny * nm / 60, lng: mid.lng + nx * nm / 60 / k });
    const along = (p, nm) => ({ lat: p.lat + (dy / L) * nm / 60, lng: p.lng + (dx / L) * nm / 60 / k });
    // A box on the left side whose near edge is 0.05 NM to the RIGHT of the leg: the leg is
    // 0.05 NM inside it along 4 NM.
    const near = off(0.05), far = off(-3);
    const ring = [along(near, -2), along(near, 2), along(far, 2), along(far, -2)].map(p => [p.lat, p.lng]);
    const deep = off(-1), far2 = off(3);
    const ring2 = [along(deep, -2), along(deep, 2), along(far2, 2), along(far2, -2)].map(p => [p.lat, p.lng]);
    return { ring, ring2 };
  });
  const r = await run(page, { airspace: [
    { id: 'LLR99', kind: 'restricted', name: 'Edge area', lowerFt: 0, upperFt: 12000, ring: graze.ring },
    { id: 'LLR98', kind: 'restricted', name: 'Crossed area', lowerFt: 0, upperFt: 12000, ring: graze.ring2 },
  ] });
  expect(r.findings.filter(f => f.kind === 'airspace').map(f => f.name)).toEqual(['Crossed area']);
});

test('LLHZ to LLHA on the coastal template: neither the Haifa CTR nor Habonim', async ({ page }) => {
  test.setTimeout(60000);
  await boot(page);
  await page.waitForFunction(() => typeof applyRouteTemplate === 'function' && typeof loadAirspace === 'function');
  const ids = await page.evaluate(async () => {
    if (typeof clearBootLoading === 'function') clearBootLoading();
    const list = await (await fetch('data/route-templates.json')).json();
    await applyRouteTemplate(list.templates.find(x => x.id === 'llhz-llha-coastal'), 90, false);
    const areas = await loadAirspace();
    const r = routeCheckFindings({ waypoints: state.waypoints, legs: state.legs,
      legTimesH: state.legs.map(() => 0.1), departAtMs: Date.now(), airspace: areas,
      contains: (a, p) => airspaceContains(a, p) });
    return r.findings.filter(f => f.kind === 'airspace').map(f => f.name);
  });
  expect(ids.some(n => /Haifa CTR|Habonim/.test(n))).toBe(false);
});
