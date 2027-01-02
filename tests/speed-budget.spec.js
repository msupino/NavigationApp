// @ts-check
// Guards against a speed regression, on what does not depend on the machine's speed: the bytes
// a first view must download before the chart can draw, the network going quiet after boot (a
// page that never does made PageSpeed give up: "RPC::DEADLINE_EXCEEDED"), and no layout shift
// while the app loads. The timing side (a Lighthouse score floor) is the `lighthouse` job in
// review.yml, on the median of three runs.
//
// Raising a budget is allowed -- it is one deliberate line in the PR, next to the reason.
const { test, expect } = require('./_setup');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const DOCS = path.join(ROOT, 'docs');

// KB, gzipped after the deploy's own minification -- what production sends before the first
// tile is asked for. 480 KB on 2026-11-01; 500.4 KB on 2026-11-12 after steady growth (date
// format, the extra airfield frequencies, and the Settings > Storage window, whose code only
// runs when that window is opened, not at boot). 512.0 KB on 2026-11-17 after the Google Play
// compliance work (the independence point in the launch notice and its in-app Terms/Privacy
// overlay, both of which load at boot in disclaimer.js). Raised to leave ~1.5% of room again.
// 520.3 KB on 2026-12-06 with the IFR Airways layer (#3128): its toggle, tunables and EN/HE
// inspector strings load at boot (~1 KB); the layer's code and data are deferred. 524 leaves
// ~0.7% of room -- the next raise should come with a trim.
// 523.8 KB on 2026-12-07 with pilot details, route templates' swap and the chart shrink on
// zoom-out, after the trim: alt-pair-directions.js moved to the second phase (-1 KB). 526
// leaves ~0.4% of room.
// 526.9 KB on 2026-12-08 with the airfield cloud-ceiling layer (#3169): its toggle, tunables and
// EN/HE strings load at boot (~1 KB, like the IFR Airways layer); the layer's own code -- the dot
// drawing, the inspector row and the flight-plan finding -- is deferred to the second phase. 529
// leaves ~0.4% of room again.
// 2026-12-14: the plugin round (#3233/#3236/#3237, #3232, #3228, #3235) adds their settings rows'
// and messages' EN/HE strings and gist switches at boot (~0.1-0.3 KB each); every module's code
// loads in the second phase (native-store, clipboard, orientation-keyboard, geo-import,
// file-open, speech-input, notam-badge, live-activity). 531 leaves ~0.3% of room.
// 2026-12-15: 531.4 KB with the clock reset at any waypoint (on by default at mid-route
// airfields: the model, the map / nav log / planning-form restarts and the panel button) and the
// "open the panel after adding a point" setting (#3257), after trimming their EN/HE strings
// (-0.2 KB). Both run at boot -- the route model and the panel are not deferrable. 533 leaves
// ~0.3% of room.
// 2026-12-20: the instructor station (#3326) adds its EN/HE strings (~70 each, +2.3 KB) and the
// Simulator window's button and panel CSS at boot; its code (simcontrol.js) loads in the second
// phase. 546 leaves ~0.1% of room.
// 2026-12-21: 546.04 KB with the traffic popup's registration row (#3336: its EN/HE label and the
// check against the callsign, at boot with the inspector). The watch's own navigation data
// (watch-extras.js routeExtras) loads in the second phase. 547 leaves ~0.2% of room.
// 2026-12-21: 548.2 KB with the right-click menu's VOR course from here (#3337: its EN/HE strings,
// the arrow and spot dot drawn with the map, What's here course row and the spot drag) -- all
// at boot with the map and the panel. 549 leaves ~0.15% of room.
// 2026-12-22: 549.6 KB with frequency changes at any route point (#3359: the point's own id in
// draw.js / interact.js / io.js, read, saved and shared with the route at boot).
// 2026-12-22: instant alerts (relay/push): the Settings switch, its four EN/HE strings and the
// worker-URL tunable load at boot (~0.4 KB); the module (push-alerts.js) loads in the second
// phase. 551 leaves ~0.1% of room -- the next raise should come with a trim.
// 2026-12-23: chart connector lines (#3361): the line tool, its drawing, drag and inspector
// load at boot (549.5 -> 551.1 KB, +1.6 KB).
// 2026-12-25: 553.4 KB with the landing card's EN/HE strings, switches and styles; the card and its
// rules (landing-card.js, runway-rules.js) load in the second phase. 554 leaves ~0.1% of room.
// 2026-12-25: 554.3 KB with the phone's Settings list (its styles, group names and two icons).
// 2026-12-25: 555.0 KB with the slider guard that holds a slider's change until the finger's way is known.
// 2026-12-25: 558.3 KB with frequency arrows placed on the chart: the tool, the line button's two
// choices, the arrow's geometry and drag, its station list and EN/HE strings. It is drawn, hit and
// edited with the route's other notes, so it loads with them. 559 leaves ~0.1%.
// 2026-12-26: 559.2 KB with danger areas (A-17): their colour, names and EN/HE strings, and the route
// check that tries a leg against small areas closely enough. 560 leaves ~0.1%.
// 2026-12-27: 560.4 KB with the legs whose route bends (their warning, EN/HE) and the button column
// that fits a short window. 561 leaves ~0.1%.
// 2026-12-27: 561.3 KB with the turning points of those legs. 562 leaves ~0.1%.
// 2026-12-27: 563.0 KB with the right-hand column that scrolls and the destinations of an airfield's
// ready-made routes (EN/HE). 564 leaves ~0.2%.
// 2026-12-27: just over 564.0 KB with the NOTAM list opened from the phone widget (new ones first, only those
// displayed marked read). 565 leaves ~0.1%.
// 2026-12-30: 573, for the upcoming frequency change in the airfield inspector (572.1 KB).
// 2026-12-30: 574, for the NOTAM list's two boxes and the blinking frequency line (573.1 KB).
// 2026-12-30: 575, for the inspector's cards and tiles, phone and desktop.
// 2026-12-30: 576, for the desktop menus as lists, like the phone's (575.1 KB).
// 2026-12-30: 577, for "Notify me" on saved routes and its explanation.
// 2026-12-31: 579, for Route sync's menu entry, window and texts (578.5 KB); its code loads later.
// 2026-12-31: 580, for the arrows' map distance and Route sync's texts (579.1 KB).
// 2027-01-01: 582, for the flight debrief's texts and styles and the recording kept for it; its code loads later.
// 2027-01-01: 583, for that and Pair with Google together (582.4 KB).
const CRITICAL_PATH_BUDGET_KB = 585;   // Jan 2: +the control zone of a closed field: its settings and label (584.2 KB; its drawing loads later); before: Jan 2: +a field a NOTAM closes, in the plan, the route check and the alerts (+0.9 KB; its panel and map code load later); before: Dec 31: +Pair with Google in Route sync (+0.5 KB); before: Dec 29: +our own map rotation, which was a plugin file not counted here (+2.3 KB); before: Dec 29: +one look for the windows and the assistant (+2 KB); before: Dec 28: +hide/show in the inspector, weather charts in the quick layers (+0.8 KB); before: +the widget's NOTAM list; before: +turning points (+0.8 KB); before: +bent legs, short-window column (+0.8 KB); before: +danger areas (+0.4 KB)

// The first phase of the loader (index.html `var srcs = [...]`): our own files only -- the
// Leaflet files (app/leaflet/) and the CDN's wind layer change only with a version bump.
function criticalPathFiles() {
  const html = fs.readFileSync(path.join(DOCS, 'index.html'), 'utf8');
  const list = /var srcs = \[([\s\S]*?)\];/.exec(html);
  if (!list) throw new Error('index.html: the loader list (var srcs = [...]) was not found');
  const files = [];
  for (const m of list[1].matchAll(/^\s*'([^']+)'(?:\s*\+\s*window\.__navLang\s*\+\s*'([^']+)')?/gm)) {
    if (/^https?:|^app\/leaflet\//.test(m[1])) continue;
    // 'i18n/' + window.__navLang + '/strings.js': Hebrew, the larger of the two.
    files.push(m[2] ? m[1] + 'he' + m[2] : m[1]);
  }
  return files.concat(['app/style.css']);
}

function minifiedCopy() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'navaid-budget-'));
  for (const d of ['app', 'i18n', 'data']) fs.cpSync(path.join(DOCS, d), path.join(dir, d), { recursive: true });
  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'minify-site.mjs'), dir], { stdio: 'pipe' });
  return dir;
}

test('the deploy and the budget minify with the same code', () => {
  const yaml = require('yaml');
  const wf = yaml.parse(fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'deploy.yml'), 'utf8'));
  const step = Object.values(wf.jobs).flatMap(j => j.steps || []).find(s => s.name === 'Install the minifier');
  expect(step, 'deploy.yml: the "Install the minifier" step').toBeTruthy();
  const inline = step.run.split("cat > minify.mjs <<'MINIFY'\n")[1].split(/^\s*MINIFY\s*$/m)[0];
  const strip = (s) => s.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('//')).join('\n');
  expect(strip(fs.readFileSync(path.join(ROOT, 'scripts', 'minify-site.mjs'), 'utf8'))).toBe(strip(inline));
  // ...and the same versions.
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).devDependencies;
  expect(step.run).toContain('terser@' + pkg.terser);
  expect(step.run).toContain('csso@' + pkg.csso);
});

test('the first view downloads no more than its budget', () => {
  const files = criticalPathFiles();
  expect(files.length, 'loader list parsed').toBeGreaterThan(15);
  const dir = minifiedCopy();
  try {
    const sizes = files.map(f => [f, zlib.gzipSync(fs.readFileSync(path.join(dir, f)), { level: 9 }).length]);
    const total = sizes.reduce((a, [, n]) => a + n, 0) / 1024;
    const top = sizes.sort((a, b) => b[1] - a[1]).slice(0, 6).map(([f, n]) => f + ' ' + Math.round(n / 1024) + ' KB').join(', ');
    console.log(`critical path: ${total.toFixed(1)} KB gzipped (budget ${CRITICAL_PATH_BUDGET_KB} KB); largest: ${top}`);
    expect(total, `critical path ${total.toFixed(1)} KB > budget ${CRITICAL_PATH_BUDGET_KB} KB (largest: ${top})`)
      .toBeLessThanOrEqual(CRITICAL_PATH_BUDGET_KB);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// After boot, with nobody touching it, the page settles: the feeds it polls do so every few
// minutes, not every second, and nothing large (a chart download) starts on its own.
test('the network goes quiet after boot', async ({ page }) => {
  test.setTimeout(45000);
  await page.goto('?lang=en&nogist');
  await page.waitForFunction(() => window.NavAid && NavAid.followMe && document.readyState === 'complete');
  await page.waitForTimeout(3000);                    // let the boot's own fetches finish
  const seen = [];
  page.on('request', r => seen.push(r.url()));
  await page.waitForTimeout(12000);
  console.log(`requests in a quiet 12 s: ${seen.length}` + (seen.length ? ' -- ' + seen.slice(0, 8).join(' ') : ''));
  expect(seen.length, seen.slice(0, 20).join('\n')).toBeLessThanOrEqual(QUIET_MAX_REQUESTS);
});
const QUIET_MAX_REQUESTS = 5;

for (const vp of [{ name: 'phone', width: 412, height: 823, mobile: true }, { name: 'desktop', width: 1350, height: 940, mobile: false }]) {
  test.describe(vp.name, () => {
    test.use({ viewport: { width: vp.width, height: vp.height }, isMobile: vp.mobile, hasTouch: vp.mobile });
    test(`no layout shift while the app loads (${vp.name})`, async ({ page }) => {
      // Slowed down like a phone (and a CI runner): paints then land between the loader's
      // scripts, which is where a control shows before it is moved.
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
      await page.addInitScript(() => {
        window.__cls = 0; window.__shifts = [];
        new PerformanceObserver((list) => {
          for (const e of list.getEntries()) {
            if (e.hadRecentInput) continue;
            window.__cls += e.value;
            window.__shifts.push(e.value.toFixed(4) + ' ' + (e.sources || []).map(s => s.node && (s.node.id || s.node.className)).join('|'));
          }
        }).observe({ type: 'layout-shift', buffered: true });
      });
      await page.goto('?lang=en&nogist');
      await page.waitForFunction(() => window.NavAid && NavAid.followMe && document.readyState === 'complete');
      await page.waitForTimeout(1000);
      const r = await page.evaluate(() => ({ cls: window.__cls, shifts: window.__shifts }));
      console.log(`${vp.name} CLS ${r.cls.toFixed(4)} ${r.shifts.join('; ')}`);
      expect(r.cls, r.shifts.join('\n')).toBeLessThan(0.01);
    });
  });
}
