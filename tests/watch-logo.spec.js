// @ts-check
// NavAid's logo on the watches, and the NavAid watch face. Both watches (the user: "any watch
// feature should work on both types"): the opening screen and the logo on the complications;
// the Pixel tile and the Pixel-only watch face (Apple Watch has no third-party faces).
// The native halves have their own tests (Wear: OpeningTest, ScreenshotTest; NavAidWatchKit:
// OpeningTests, run by swift test on CI); this pins the wiring and the watch face, which has no
// code to unit-test (Watch Face Format XML, also checked against Google's validator by hand).
const { test, expect } = require('./_setup');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const r = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const WEAR = 'mobile/android/wear/src/main/';
const FACE = 'mobile/android/watchface/';

test('opening screen on both watches: the logo with the plane circling, same timing', () => {
  const kt = r(WEAR + 'java/org/supino/navaid/wear/ui/Opening.kt');
  const swift = r('mobile/ios/NavAidWatchKit/Sources/NavAidWatchKit/Opening.swift');
  for (const [k, v] of [['OPENING_MIN_MS', 900], ['OPENING_MAX_MS', 2500], ['ORBIT_MS', 1500]]) {
    expect(kt).toMatch(new RegExp(`${k} = ${String(v).replace(/(\d)(\d{3})$/, '$1_?$2')}L`));
  }
  expect(swift).toMatch(/minMs: Int64 = 900\b/);
  expect(swift).toMatch(/maxMs: Int64 = 2_500\b/);
  expect(swift).toMatch(/orbitMs: Int64 = 1_500\b/);
  expect(r(WEAR + 'java/org/supino/navaid/wear/ui/NavAidWearApp.kt')).toMatch(/OpeningOverlay\(loaded/);
  expect(r(WEAR + 'java/org/supino/navaid/wear/MainActivity.kt')).toContain('repo.loaded');
  expect(r('mobile/ios/App/NavAidWatch/NavAidWatchApp.swift')).toContain('.overlay { OpeningOverlay() }');
});

test('the logo on the complications of both watches and on the Pixel tile', () => {
  const comp = r(WEAR + 'java/org/supino/navaid/wear/NavComplicationService.kt');
  // Every complication the Pixel sends carries the one-colour mark.
  expect((comp.match(/\.setTapAction\(/g) || []).length).toBe((comp.match(/\.setMonochromaticImage\(mark\(\)\)/g) || []).length);
  expect(comp).toContain('R.drawable.ic_navaid_mono');
  const tile = r(WEAR + 'java/org/supino/navaid/wear/NavTileService.kt');
  expect(tile).toContain('R.drawable.ic_navaid_logo');
  expect(tile).toMatch(/RES = "2"/);
  for (const d of ['ic_navaid_mono', 'ic_navaid_logo', 'ic_navaid_plane']) {
    expect(fs.existsSync(path.join(ROOT, WEAR, `res/drawable/${d}.xml`))).toBe(true);
  }
  // The mono mark is white (tinted by the face) and dashes its route in segments.
  const mono = r(WEAR + 'res/drawable/ic_navaid_mono.xml');
  expect(mono).not.toMatch(/#FF(?!FFFFFF)[0-9A-F]{6}/i);
  expect((mono.match(/ M/g) || []).length).toBeGreaterThan(2);
  // Apple: round and rectangular complications draw the mark; inline cannot (text and symbols only).
  const ext = r('mobile/ios/App/NavAidWatchWidgets/NavAidWatchWidgets.swift');
  expect((ext.match(/mark\(1\d\)/g) || []).length).toBe(4);
  expect(ext).toContain('NavAidMarkView()');
  expect(ext).toContain('.widgetAccentable()');
});

test('the watch face: its own code-free package, in the build', () => {
  expect(r('mobile/android/settings.gradle')).toMatch(/^include ':watchface'$/m);
  const gradle = r(FACE + 'build.gradle');
  expect(gradle).toContain('applicationId "org.supino.navaid.watchface"');
  expect(gradle).toMatch(/minSdkVersion 33/);
  expect(gradle).toMatch(/buildConfig = false/);
  expect(gradle).toMatch(/minifyEnabled true\s+shrinkResources false/);
  expect(gradle).not.toMatch(/^\s*(implementation|api)\b/m);
  expect(fs.existsSync(path.join(ROOT, FACE, 'src/main/java'))).toBe(false);
  expect(fs.existsSync(path.join(ROOT, FACE, 'src/main/kotlin'))).toBe(false);
  const man = r(FACE + 'src/main/AndroidManifest.xml');
  expect(man).toContain('android:hasCode="false"');
  expect(man).toContain('com.google.wear.watchface.format.version');
  expect(man).toContain('android.hardware.type.watch');
  expect(man).toMatch(/format\.version"\s+android:value="1"/);
  expect(man).toMatch(/wearable\.standalone"\s+android:value="true"/);
});

test('the watch face: layout as proposed, NavAid complications by default, every image present', () => {
  const xml = r(FACE + 'src/main/res/raw/watchface.xml');
  expect(xml).toMatch(/<WatchFace width="450" height="450">/);
  // Local time, and Zulu: the same clock in UTC.
  expect(xml).toMatch(/<DigitalClock[\s\S]*?format="hh:mm" hourFormat="SYNC_TO_DEVICE"/);
  // Zulu: a second DigitalClock localized to UTC (the documented way: Localization is a child of
  // DigitalClock). On a Group it was ignored and [HOUR_0_23_Z] read the watch's own zone, so the
  // "Z" time matched local time in Israel (reported Dec 22).
  const zulu = xml.match(/<DigitalClock[^>]*>\s*<Localization timeZone="UTC"\/>[\s\S]*?<\/DigitalClock>/);
  expect(zulu, 'Zulu DigitalClock').toBeTruthy();
  expect(zulu[0]).toMatch(/<TimeText[^>]*format="hh:mm" hourFormat="24"/);
  expect(xml).not.toMatch(/\[HOUR_0_23_Z\]|\[MINUTE_Z\]/);
  expect(xml).not.toMatch(/<Group[^>]*>\s*<Localization/);
  expect(xml).toMatch(/<PartText[^>]*name="zulu-z"[\s\S]{0,300}<Template>Z<\/Template>/);
  // The plane is the seconds hand, flying the dashed route; gone in always-on.
  expect(xml).toMatch(/<Group name="plane"[\s\S]{0,200}<Transform target="angle" value="\[SECOND_MILLISECOND\] \* 6"\/>\s*<Variant mode="AMBIENT" target="alpha" value="0"\/>/);
  expect(xml).toMatch(/dashIntervals="8 8"/);
  // Three slots, at most eight allowed; NavAid's complication first on two, its QNH on the
  // third. The battery is drawn by the face itself (the user: "keep battery somewhere on the
  // screen as well"), so the QNH slot falls back to empty, not to a second battery.
  const slots = xml.match(/<ComplicationSlot /g) || [];
  expect(slots.length).toBe(3);
  const navaid = 'primaryProvider="org.supino.navaid/org.supino.navaid.wear.NavComplicationService"';
  expect(xml.split(navaid).length - 1).toBe(2);
  expect(xml).toMatch(/name="QNH"[\s\S]{0,300}defaultSystemProvider="EMPTY"[^>]*primaryProvider="org\.supino\.navaid\/org\.supino\.navaid\.wear\.QnhComplicationService"/);
  expect(xml).not.toContain('WATCH_BATTERY');
  // The battery level, always on screen: below the bottom slot, inside the bezel ticks, in
  // always-on too.
  const batt = xml.match(/<PartText x="(\d+)" y="(\d+)" width="(\d+)" height="(\d+)" name="battery">[\s\S]*?<\/PartText>/);
  expect(batt, 'battery PartText').toBeTruthy();
  expect(batt[0]).toContain('[BATTERY_PERCENT]');
  expect(batt[0]).not.toMatch(/mode="AMBIENT" target="alpha" value="0"/);
  const [bx, by, bw, bh] = batt.slice(1, 5).map(Number);
  expect(by).toBeGreaterThanOrEqual(372);            // under the bottom slot (y 322 + 50)
  expect(by + bh).toBeLessThanOrEqual(408);          // above the 6 o'clock tick (y 409)
  // A battery outline filled to the level, then the number: the pair about centred.
  const icon = xml.match(/<PartDraw x="(\d+)" y="(\d+)" width="(\d+)" height="(\d+)" name="battery-icon">/);
  expect(icon, 'battery icon').toBeTruthy();
  expect(xml).toMatch(/name="battery-fill">[\s\S]{0,200}<Transform target="width" value="\[BATTERY_PERCENT\] \* 0\.21"\/>/);
  const [ix, , iw] = icon.slice(1, 4).map(Number);
  expect(bx).toBeGreaterThanOrEqual(ix + iw);
  expect(Math.abs((ix + bx + 22) / 2 - 225)).toBeLessThanOrEqual(6);   // two digits ~22 px
  expect(batt[0]).not.toContain('%%');
  expect(bw).toBeGreaterThanOrEqual(40);              // room for "100" at size 18
  // The providers the face names exist, exported, with the types the slots ask for.
  const wearMan = r(WEAR + 'AndroidManifest.xml');
  expect(wearMan).toMatch(/\.NavComplicationService"[\s\S]{0,200}android:exported="true"/);
  expect(wearMan).toMatch(/\.QnhComplicationService"[\s\S]{0,200}android:exported="true"/);
  expect(wearMan).toMatch(/SUPPORTED_TYPES" android:value="SHORT_TEXT,LONG_TEXT"/);
  // Every slot's complication types are drawn.
  for (const s of xml.split('<ComplicationSlot ').slice(1)) {
    const types = (s.match(/supportedTypes="([^"]+)"/) || [])[1].split(' ');
    for (const t of types) expect(s).toContain(`<Complication type="${t}"`);
  }
  // Every image the face names is in drawable-nodpi; the preview too.
  for (const [, res] of xml.matchAll(/<Image resource="([a-z_]+)"\/>/g)) {
    expect(fs.existsSync(path.join(ROOT, FACE, `src/main/res/drawable-nodpi/${res}.png`))).toBe(true);
  }
  expect(fs.existsSync(path.join(ROOT, FACE, 'src/main/res/drawable-nodpi/preview.png'))).toBe(true);
  // Hebrew name for the face picker.
  expect(r(FACE + 'src/main/res/values-iw/strings.xml')).toContain('NavAid');
});
