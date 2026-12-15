// @ts-check
// #3229: a Wi-Fi ADS-B / AHRS receiver (Stratux, Sentry, GDL 52, Dynon): its name, GPS fix,
// traffic count and attitude in the GPS details window, with a small attitude indicator.
const { test, expect } = require('./_setup');

async function boot(page, lang = 'en') {
  await page.goto('?lang=' + lang + '&nogist');
  await page.waitForFunction(() => window.NavAid && NavAid.gdl90 && NavAid.gpsStatus && typeof draw === 'function');
  // A framer in the page: id + payload -> 0x7E ... CRC (LSB first) ... 0x7E with 0x7D escaping.
  await page.evaluate(() => {
    window.__frame = (bytes) => {
      const crc = NavAid.gdl90.crc16(bytes);
      const body = [...bytes, crc & 0xff, crc >> 8];
      const out = [0x7e];
      for (const b of body) { if (b === 0x7e || b === 0x7d) out.push(0x7d, b ^ 0x20); else out.push(b); }
      out.push(0x7e);
      return out;
    };
    window.__i16 = (v) => [(v >> 8) & 0xff, v & 0xff];
    window.__ascii = (s, n) => Array.from({ length: n }, (_, i) => i < s.length ? s.charCodeAt(i) : 0);
  });
}
const feed = (page, fn) => page.evaluate((src) => NavAid.gdl90.feed(Uint8Array.from(new Function('return ' + src)()())), fn.toString());

test('a ForeFlight-format receiver: name, GPS fix, attitude', async ({ page }) => {
  await boot(page);
  await feed(page, () => [
    ...__frame([0x00, 0x81, 0, 0, 0, 0, 0]),                                                   // heartbeat, GPS valid
    ...__frame([0x65, 0x00, 1, ...__ascii('', 8), ...__ascii('Sentry', 8), ...__ascii('Sentry ADS-B', 16), 0, 0, 0, 0]),
    ...__frame([0x65, 0x01, ...__i16(-150), ...__i16(52), ...__i16(0x8000 | 950), 0xff, 0xff, 0xff, 0xff]),
    ...__frame([0x0b, ...__i16(700), 0, 0]),                                                   // GPS altitude 3500 ft
  ]);
  const s = await page.evaluate(() => NavAid.gdl90.status());
  expect(s).toEqual(expect.objectContaining({ device: 'Sentry ADS-B', gps: true, traffic: 0, geoAltFt: 3500 }));
  expect(s.ahrs).toEqual(expect.objectContaining({ roll: -15, pitch: 5.2, hdg: 95, hdgMag: true }));
});

test('Stratux\'s own AHRS format (0x4C) is read too', async ({ page }) => {
  await boot(page);
  await feed(page, () => [
    ...__frame([0x00, 0x01, 0, 0, 0, 0, 0]),
    ...__frame([0x4c, 0x45, 0x01, 0x01, ...__i16(200), ...__i16(-30), ...__i16(1800), ...__i16(0), ...__i16(0), ...__i16(12), 0, 0]),
  ]);
  const s = await page.evaluate(() => NavAid.gdl90.status());
  expect(s.device).toBe('Stratux');
  expect(s.gps).toBe(false);
  expect(s.ahrs).toEqual(expect.objectContaining({ roll: 20, pitch: -3, hdg: 180, g: 1.2 }));
});

test('the GPS details window shows the receiver and the attitude indicator', async ({ page }) => {
  await boot(page);
  await feed(page, () => [
    ...__frame([0x00, 0x81, 0, 0, 0, 0, 0]),
    ...__frame([0x65, 0x00, 1, ...__ascii('', 8), ...__ascii('Stratux', 8), ...__ascii('', 16), 0, 0, 0, 0]),
    ...__frame([0x65, 0x01, ...__i16(100), ...__i16(-20), ...__i16(450), 0xff, 0xff, 0xff, 0xff]),
  ]);
  await page.evaluate(() => NavAid.gpsStatus.open());
  const modal = page.locator('.gps-status-modal');
  await expect(modal).toContainText('ADS-B receiver');
  await expect(modal).toContainText('Stratux');
  await expect(modal).toContainText('GPS fix');
  await expect(modal).toContainText('bank 10° right');
  await expect(modal).toContainText('pitch −2°');
  await expect(modal).toContainText('045°T');
  await expect(modal.locator('.gps-status-attitude svg')).toHaveCount(1);
  await expect(modal.locator('.gps-status-attitude figcaption')).toContainText('not an instrument to fly by');
});

test('no receiver heard: no row; stale AHRS: no indicator', async ({ page }) => {
  await boot(page);
  expect(await page.evaluate(() => NavAid.gdl90.status())).toBeNull();
  await feed(page, () => [...__frame([0x00, 0x81, 0, 0, 0, 0, 0]), ...__frame([0x65, 0x01, ...__i16(0x7fff), ...__i16(0x7fff), 0xff, 0xff, 0xff, 0xff])]);
  expect((await page.evaluate(() => NavAid.gdl90.status())).ahrs).toBeNull();
});
