const { test, expect } = require('./_setup');

// The instructor station (docs/app/simcontrol.js): change the connected simulator during a flight.
// Asked: "professional simulators have an app to place plane on specific place on the map, set
// weather / wind etc, can we do something like this for x-plane", "all when 'connect to
// simulator' active", "i want instructor-style changes during a flight".
//
// The bridge is mocked here: GET / is the pose, GET /control what it can change, POST /control a
// change (navaid-sim-bridge's README, "Control API"). Every POST is recorded for the asserts.

const POSE = { latitude: 32.0, longitude: 34.5, altitude: 3000, heading: 90, ias: 100,
  wind_dir: 270, wind_speed: 8, qnh: 29.92, sim_ready: true };

async function mockBridge(page, opts = {}) {
  const bridge = {
    pose: Object.assign({}, POSE, opts.pose || {}),
    control: Object.assign({ control: true, api: 1, backend: 'plugin',
      caps: { place: true, airport: true, weather: true, time: true,
        fail: ['engine', 'vacuum', 'pitot', 'static', 'gps', 'radios', 'electrical'] },
      failed: [], weather: false, zulu_sec: 36000 }, opts.control || {}),
    old: !!opts.old,
    posts: [],
  };
  await page.route(/^http:\/\/localhost:2020\//, async route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json',
      headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(body) });
    if (req.method() === 'POST' && path === '/control') {
      const cmd = JSON.parse(req.postData() || '{}');
      bridge.posts.push(cmd);
      if (!bridge.control.control) return json({ error: 'control-off' }, 403);
      if (cmd.op === 'fail') {
        bridge.control.failed = bridge.control.failed.filter(f => f !== cmd.item);
        if (cmd.on) bridge.control.failed.push(cmd.item);
      }
      if (cmd.op === 'reset') bridge.control.failed = [];
      return json({ ok: true });
    }
    if (path === '/control' && !bridge.old) return json(bridge.control);
    return json(bridge.pose);       // the pose -- and what a bridge from before /control answers there
  });
  return bridge;
}

async function boot(page, lang = 'en') {
  await page.goto(`?lang=${lang}&nogist`);
  await page.waitForFunction(() => typeof simStart === 'function' && typeof window.openSimControl === 'function');
  await page.evaluate(() => {
    state.waypoints = [
      { name: 'LLHZ', lat: 32.1806, lng: 34.8347 },
      { name: 'FRDIS', lat: 32.5917, lng: 34.9467 },
      { name: 'LLHA', lat: 32.8094, lng: 35.0431 },
    ];
    state.legs = [];
    syncLegs();
    draw();
  });
}

async function connectAndOpen(page) {
  await page.evaluate(() => simStart());
  await page.waitForFunction(() => _simLastOk === true);
  await page.evaluate(() => window.openSimControl());
  await page.waitForFunction(() => window.__simControl.status && !window.__simControl.status.old);
}

test.describe('Instructor station', () => {
  // The Simulator window is no way in: once connected, the plane button at the foot disconnects
  // instead of opening it (reported). The way in is a map button at the top of the edit column,
  // above Quick layers, there only while a simulator answers -- hidden, never dimmed (asked).
  test('the Simulator window has no instructor button', async ({ page }) => {
    await mockBridge(page);
    await boot(page);
    await expect(page.locator('#sim-instructor')).toHaveCount(0);
  });

  test('a map button above Quick layers opens and closes the panel while a simulator answers, and is gone without one', async ({ page }) => {
    await mockBridge(page);
    await boot(page);
    const btn = page.locator('#sim-ctl-map');
    await expect(btn).toHaveCount(0);
    const layersTopBefore = await page.evaluate(() => document.getElementById('edit-col-layers').getBoundingClientRect().top);
    await page.evaluate(() => simStart());
    await expect(btn).toBeVisible();
    await expect(btn).not.toHaveAttribute('aria-disabled', 'true');
    // Beside Quick layers, on its row; the column does not move when it comes ("the instructor
    // button pushes down the entire row of icons").
    const at = () => page.evaluate(() => {
      const r = id => document.getElementById(id).getBoundingClientRect();
      const s = document.getElementById('sim-ctl-map');
      return { layersTop: r('edit-col-layers').top, layersRight: r('edit-col-layers').right,
        simTop: s ? r('sim-ctl-map').top : null, simLeft: s ? r('sim-ctl-map').left : null };
    });
    const pos = await at();
    expect(pos.simTop).toBeCloseTo(pos.layersTop, 0);
    expect(pos.simLeft).toBeGreaterThan(pos.layersRight);
    expect(pos.simLeft - pos.layersRight).toBeLessThan(16);
    expect(pos.layersTop).toBeCloseTo(layersTopBefore, 0);
    await btn.click();
    await expect(page.locator('#insp-title')).toHaveValue('Instructor station');
    await expect(btn).toHaveAttribute('aria-pressed', 'true');
    await btn.click();
    await expect(page.locator('#inspector')).toBeHidden();
    await expect(btn).toHaveAttribute('aria-pressed', 'false');
    // The plane button still disconnects, and the map button goes with the simulator.
    await page.evaluate(() => simStop());
    await expect(btn).toHaveCount(0);
  });

  test('the map button stays hidden, not dimmed, while the simulator does not answer', async ({ page }) => {
    await page.route(/^http:\/\/localhost:2020\//, r => r.abort());
    await boot(page);
    await page.evaluate(() => simStart());
    await page.waitForFunction(() => _simLastOk === false);
    await page.evaluate(() => window.simControlRefreshMapButton());
    await expect(page.locator('#sim-ctl-map')).toHaveCount(0);
  });

  // Asked: "how do i place a plane in a specific location ? right click map menu ?"
  test('Put the sim aircraft here: in the point details and the right-click menu, only while connected', async ({ page }) => {
    const bridge = await mockBridge(page);
    await boot(page);
    // Not connected: no such button in the point details.
    await page.evaluate(() => { state.selected = { type: 'coord', lat: 32.3, lng: 34.9, held: true }; showInspector(); });
    await expect(page.locator('#insp-sim-place')).toHaveCount(0);
    await connectAndOpen(page);
    // What's here (a long press on a phone): flying, it keeps its altitude and speed.
    await page.evaluate(() => { state.selected = { type: 'coord', lat: 32.3, lng: 34.9, held: true }; showInspector(); });
    await page.click('#insp-sim-place');
    await expect.poll(() => bridge.posts.at(-1)).toMatchObject({ op: 'place', lat: 32.3, lon: 34.9, alt_ft: 3000, kt: 100 });
    // The right-click menu on open map carries it too.
    const box = await page.locator('#map').boundingBox();
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.click(x, y, { button: 'right' });
    const item = page.locator('.ctx-menu .ctx-item', { hasText: 'Put the sim aircraft here' });
    await expect(item).toBeVisible();
    const want = await page.evaluate(([cx, cy]) => {
      const r = document.getElementById('map').getBoundingClientRect();
      return map.containerPointToLatLng([cx - r.left, cy - r.top]);
    }, [x, y]);
    await item.click();
    await expect.poll(() => bridge.posts.length).toBe(2);
    expect(bridge.posts[1].lat).toBeCloseTo(want.lat, 3);
    expect(bridge.posts[1].lon).toBeCloseTo(want.lng, 3);
  });

  test('Put the sim aircraft here lifts an aircraft that was on the ground into the air', async ({ page }) => {
    const bridge = await mockBridge(page, { pose: { ias: 0, altitude: 135 } });
    await boot(page);
    await connectAndOpen(page);
    await page.evaluate(() => { state.selected = { type: 'coord', lat: 32.3, lng: 34.9, held: true }; showInspector(); });
    await page.click('#insp-sim-place');
    await expect.poll(() => bridge.posts.at(-1)).toMatchObject({ op: 'place', alt_ft: 3000, kt: 90 });
  });

  test('before connecting, every control is dimmed and the panel says what to do', async ({ page }) => {
    await mockBridge(page);
    await boot(page);
    await page.evaluate(() => window.openSimControl());
    await expect(page.locator('#insp-body .sim-ctl-why')).toHaveText(/Connect to a simulator first/);
    for (const id of ['sim-ctl-apply-wx', 'sim-ctl-apply-time', 'sim-ctl-fail-engine', 'sim-ctl-place', 'sim-ctl-reset', 'sim-ctl-arm-add']) {
      await expect(page.locator('#' + id)).toBeDisabled();
    }
  });

  test('an old bridge, or one with control off, says how to fix it', async ({ page }) => {
    const bridge = await mockBridge(page, { old: true });
    await boot(page);
    await page.evaluate(() => simStart());
    await page.waitForFunction(() => _simLastOk === true);
    await page.evaluate(() => window.openSimControl());
    await expect(page.locator('#insp-body .sim-ctl-why')).toHaveText(/Update the X-Plane plugin to the latest navaid-sim-bridge/);

    bridge.old = false;
    bridge.control.control = false;
    await page.evaluate(() => window.__simControl.statusAt = 0);
    await page.evaluate(() => window.simControlOnConnection());
    await expect(page.locator('#insp-body .sim-ctl-why')).toHaveText(/Plugins > navaid-sim-bridge > Allow NavAid to control the sim/);
    // The menu path on its own left-to-right line, so it never wraps into the sentence around it.
    await expect(page.locator('#insp-body .sim-ctl-why .sim-ctl-path')).toHaveText('Plugins > navaid-sim-bridge > Allow NavAid to control the sim');
    await expect(page.locator('#insp-body .sim-ctl-why .sim-ctl-path')).toHaveAttribute('dir', 'ltr');
    await expect(page.locator('#sim-ctl-fail-engine')).toBeDisabled();

    bridge.control.backend = 'python';
    await page.evaluate(() => window.simControlOnConnection());
    await expect(page.locator('#insp-body .sim-ctl-why .sim-ctl-path')).toHaveText('--allow-control');
  });

  test('Hebrew: numbers with their units, times and codes in messages are left-to-right runs', async ({ page }) => {
    // Reported: the toast read "ft, 107 kt 88 :המטוס הועבר" -- the units ran into the Hebrew.
    await mockBridge(page);
    await boot(page, 'he');
    await page.evaluate(() => {
      window.__toasts = [];
      const orig = window.showToast;
      window.showToast = (m, o) => { window.__toasts.push(m); if (orig) orig(m, o); };
    });
    await connectAndOpen(page);
    const LRI = '\u2066', PDI = '\u2069';
    // "In the simulator now": each reading its own left-to-right run.
    await expect.poll(() => page.locator('#insp-body .sim-ctl-now').textContent()).toContain(LRI + '270°M/8 kt' + PDI);
    // The weather and time toasts.
    await page.click('#sim-ctl-apply-wx', { force: true });
    await page.fill('#sim-ctl-time', '14:30');
    await page.click('#sim-ctl-apply-time', { force: true });
    // Put the sim aircraft here: the numbers and units in one run.
    await page.evaluate(() => { state.selected = { type: 'coord', lat: 32.3, lng: 34.9, held: true }; showInspector(); });
    await page.click('#insp-sim-place');
    // Each by its own text: another message can be among the first three.
    for (const part of ['3000 ft', '14:30', '°M/']) {
      await expect.poll(() => page.evaluate((p) => window.__toasts.some(m => m.includes(p)), part), part).toBe(true);
    }
    const toasts = await page.evaluate(() => window.__toasts);
    expect(toasts.find(m => m.includes('3000 ft'))).toContain(LRI + '3000 ft, 100 kt' + PDI);
    expect(toasts.find(m => m.includes('14:30'))).toContain(LRI + '14:30' + PDI);
    const wx = toasts.find(m => m.includes('°M/'));
    expect(wx).toMatch(new RegExp(LRI + '\\d{3}°M/'));
    expect(wx.endsWith(PDI)).toBe(true);
  });

  test('Hebrew: the menu path and the flag are left-to-right lines of their own', async ({ page }) => {
    const bridge = await mockBridge(page, { control: { control: false } });
    await boot(page, 'he');
    await page.evaluate(() => simStart());
    await page.waitForFunction(() => _simLastOk === true);
    await page.evaluate(() => window.openSimControl());
    const path = page.locator('#insp-body .sim-ctl-why .sim-ctl-path');
    await expect(path).toHaveText('Plugins > navaid-sim-bridge > Allow NavAid to control the sim');
    await expect(path).toHaveAttribute('dir', 'ltr');
    await expect(page.locator('#insp-body .sim-ctl-why')).toContainText('השליטה כבויה');
    bridge.control.backend = 'python';
    await page.evaluate(() => { window.__simControl.statusAt = 0; window.simControlOnConnection(); });
    await expect(path).toHaveText('--allow-control');
    // On one line (a button's title, a toast) the flag is isolated left to right.
    await expect(page.locator('#sim-ctl-fail-engine')).toHaveAttribute('title', /\u2066--allow-control\u2069$/);
  });

  test('Set this weather sends the form, wind turned to true north and QNH to hPa', async ({ page }) => {
    const bridge = await mockBridge(page);
    await boot(page);
    await connectAndOpen(page);
    await expect(page.locator('#insp-body .sim-ctl-why')).toBeHidden();
    await page.fill('#sim-ctl-wdir', '250');
    await page.fill('#sim-ctl-wkt', '15');
    await page.fill('#sim-ctl-gust', '25');
    await page.fill('#sim-ctl-vis', '4');
    await page.selectOption('#sim-ctl-cover', 'BKN');
    await page.fill('#sim-ctl-base', '1800');
    await page.fill('#sim-ctl-temp', '22');
    const inHg = await page.evaluate(() => pressureUnit() !== 'hPa');
    await page.fill('#sim-ctl-qnh', inHg ? '29.50' : '999');
    await page.click('#sim-ctl-apply-wx');
    await expect.poll(() => bridge.posts.length).toBe(1);
    const cmd = bridge.posts[0];
    const wantTrue = await page.evaluate(() => fromMagnetic(250));
    expect(cmd).toMatchObject({ op: 'weather', wind_dir_true: wantTrue, wind_kt: 15, gust_kt: 25,
      vis_m: 4000, temp_c: 22, cloud_cover: 0.75, cloud_base_ft: 1800 });
    expect(cmd.cloud_top_ft).toBeGreaterThan(1800);
    expect(cmd.qnh_hpa).toBe(inHg ? Math.round(29.5 * 33.8639) : 999);
  });

  test('a weather the simulator cannot take is dimmed with the reason', async ({ page }) => {
    await mockBridge(page, { control: { caps: { place: false, airport: false, weather: false, time: true, fail: ['vacuum'] } } });
    await boot(page);
    await connectAndOpen(page);
    await expect(page.locator('#sim-ctl-apply-wx')).toBeDisabled();
    await expect(page.locator('#sim-ctl-apply-wx')).toHaveAttribute('title', /X-Plane 12\.3/);
    await expect(page.locator('#sim-ctl-place')).toBeDisabled();
    await expect(page.locator('#sim-ctl-fail-engine')).toBeDisabled();
    await expect(page.locator('#sim-ctl-fail-vacuum')).toBeEnabled();
    await expect(page.locator('#sim-ctl-apply-time')).toBeEnabled();
  });

  test('a failure toggles, and the button stays lit while the simulator says it is failed', async ({ page }) => {
    const bridge = await mockBridge(page);
    await boot(page);
    await connectAndOpen(page);
    const vac = page.locator('#sim-ctl-fail-vacuum');
    await expect(vac).toHaveAttribute('aria-pressed', 'false');
    await vac.click();
    await expect.poll(() => bridge.posts.at(-1)).toEqual({ op: 'fail', item: 'vacuum', on: true });
    await expect(vac).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#insp-body .val').first()).toContainText('Failed: Vacuum');
    await vac.click();
    await expect.poll(() => bridge.posts.at(-1)).toEqual({ op: 'fail', item: 'vacuum', on: false });
    await expect(vac).toHaveAttribute('aria-pressed', 'false');
  });

  test('Put the aircraft here sends the waypoint, heading along the leg; On the runway sends its field', async ({ page }) => {
    const bridge = await mockBridge(page);
    await boot(page);
    await connectAndOpen(page);
    await page.selectOption('#sim-ctl-target', '1');               // FRDIS
    await page.fill('#sim-ctl-alt', '4500');
    await page.fill('#sim-ctl-kt', '105');
    await page.click('#sim-ctl-place');
    await expect.poll(() => bridge.posts.length).toBe(1);
    const p = bridge.posts[0];
    expect(p).toMatchObject({ op: 'place', lat: 32.5917, lon: 34.9467, alt_ft: 4500, kt: 105 });
    // FRDIS -> LLHA runs roughly north-north-east.
    expect(p.hdg_true).toBeGreaterThan(10);
    expect(p.hdg_true).toBeLessThan(40);
    // FRDIS is no airfield: On the runway is dimmed. LLHZ is.
    await expect(page.locator('#sim-ctl-runway')).toBeDisabled();
    await page.selectOption('#sim-ctl-target', '0');
    await expect(page.locator('#sim-ctl-runway')).toHaveText(/^On the runway at \u2066?LLHZ\u2069?$/);
    await page.click('#sim-ctl-runway');
    await expect.poll(() => bridge.posts.at(-1)).toEqual({ op: 'airport', icao: 'LLHZ' });
  });

  test('an armed change fires once when the aircraft reaches its waypoint, and a disconnect drops the rest', async ({ page }) => {
    const bridge = await mockBridge(page);
    await boot(page);
    await connectAndOpen(page);
    await page.selectOption('#sim-ctl-arm-wp', '1');
    await page.selectOption('#sim-ctl-arm-what', 'fail:engine');
    await page.click('#sim-ctl-arm-add');
    await page.selectOption('#sim-ctl-arm-wp', '2');
    await page.click('#sim-ctl-arm-add');
    await expect(page.locator('#insp-body .sim-ctl-armed-item')).toHaveCount(2);
    expect(bridge.posts).toEqual([]);
    // Fly to FRDIS.
    bridge.pose.latitude = 32.592; bridge.pose.longitude = 34.947;
    await expect.poll(() => bridge.posts).toEqual([{ op: 'fail', item: 'engine', on: true }]);
    await expect(page.locator('#insp-body .sim-ctl-armed-item')).toHaveCount(1);
    await page.waitForTimeout(1500);                              // more polls there: it fires once
    expect(bridge.posts.length).toBe(1);
    await page.evaluate(() => simStop());
    await expect(page.locator('#insp-body .sim-ctl-armed-item')).toHaveCount(0);
  });

  test('Reset clears the armed changes and asks the bridge to reset', async ({ page }) => {
    const bridge = await mockBridge(page);
    await boot(page);
    await connectAndOpen(page);
    await page.click('#sim-ctl-arm-add');
    await expect(page.locator('#insp-body .sim-ctl-armed-item')).toHaveCount(1);
    await page.click('#sim-ctl-reset');
    await expect.poll(() => bridge.posts.at(-1)).toEqual({ op: 'reset' });
    await expect(page.locator('#insp-body .sim-ctl-armed-item')).toHaveCount(0);
  });

  test('Hebrew: the panel is in Hebrew, with units left to right', async ({ page }) => {
    await mockBridge(page);
    await boot(page, 'he');
    await connectAndOpen(page);
    await expect(page.locator('#insp-title')).toHaveValue('עמדת מדריך');
    await expect(page.locator('#sim-ctl-apply-wx')).toHaveText('קבע מזג אוויר זה');
    const dirs = await page.$$eval('#insp-body .sim-ctl-unit', us => us.map(u => u.dir));
    expect(dirs.length).toBeGreaterThan(5);
    expect(dirs.every(d => d === 'ltr')).toBe(true);
  });
});
