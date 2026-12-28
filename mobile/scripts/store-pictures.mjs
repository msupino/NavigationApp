// The store listings' screenshots, for asc-submit.mjs and play-listing.mjs (--pictures DIR). DIR holds
// <device>/<en|he>/<n>-<name>.png, as the "store-pictures" artifact of store-submit.yml. A device's
// pictures replace all of that kind in each language the store has; a kind DIR lacks is left alone.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { crc32, deflateSync, inflateSync } from 'node:zlib';

// kind: what the store calls it. px: the size it must have.
export const APPLE = [
  { dir: 'iphone', kind: 'APP_IPHONE_67', px: [1320, 2868] },
  { dir: 'ipad', kind: 'APP_IPAD_PRO_3GEN_129', px: [2064, 2752] },
  // One Apple Watch size for the whole version, in every language: Apple refuses a second (HTTP 409).
  { dir: 'watch-ultra', kind: 'APP_WATCH_ULTRA', px: [422, 514] },
];
export const PLAY = [
  { dir: 'android-phone', kind: 'phoneScreenshots', px: [1200, 2400] },
  { dir: 'android-7', kind: 'sevenInchScreenshots', px: [1200, 1920] },
  { dir: 'android-10', kind: 'tenInchScreenshots', px: [1600, 2560] },
  { dir: 'wear', kind: 'wearScreenshots', px: [384, 384] },
];
const APPLE_MAX = 10, PLAY_MAX = 8;
const list = (r) => (r && Array.isArray(r.data) ? r.data : []);
const langOf = (locale) => (/^(he|iw)\b/.test(locale) ? 'he' : 'en');

// A Mac's renderer saves the watch pictures with an alpha channel although every pixel is solid, and Apple
// refuses the channel itself. Such a picture without it, same pixels; null when any pixel is see-through.
export function withoutAlpha(png) {
  if (png[24] !== 8 || png[25] !== 6 || png[28] !== 0) return null;      // 8-bit RGBA, not interlaced
  const w = png.readUInt32BE(16), h = png.readUInt32BE(20), kept = [], idat = [];
  for (let p = 8; p < png.length;) {
    const n = png.readUInt32BE(p), type = png.toString('latin1', p + 4, p + 8);
    if (type === 'IDAT') idat.push(png.subarray(p + 8, p + 8 + n));
    else if (['sRGB', 'iCCP', 'gAMA', 'cHRM', 'pHYs'].includes(type)) kept.push(png.subarray(p, p + 12 + n));
    p += 12 + n;
  }
  const raw = inflateSync(Buffer.concat(idat)), row = w * 4, out = Buffer.alloc(h * (w * 3 + 1));
  if (raw.length !== h * (row + 1)) return null;
  let up = Buffer.alloc(row);
  for (let y = 0; y < h; y++) {
    const filter = raw[y * (row + 1)], cur = raw.subarray(y * (row + 1) + 1, (y + 1) * (row + 1));
    for (let i = 0; i < row; i++) {
      const a = i >= 4 ? cur[i - 4] : 0, b = up[i], c = i >= 4 ? up[i - 4] : 0;
      let add = 0;
      if (filter === 1) add = a;
      else if (filter === 2) add = b;
      else if (filter === 3) add = (a + b) >> 1;
      else if (filter === 4) {
        const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
        add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      cur[i] = (cur[i] + add) & 255;
    }
    for (let x = 0; x < w; x++) {
      if (cur[x * 4 + 3] !== 255) return null;
      cur.copy(out, y * (w * 3 + 1) + 1 + x * 3, x * 4, x * 4 + 3);
    }
    up = cur;
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]), b = Buffer.alloc(body.length + 8);
    b.writeUInt32BE(data.length, 0); body.copy(b, 4); b.writeUInt32BE(crc32(body), body.length + 4);
    return b;
  };
  const head = Buffer.from(png.subarray(16, 29)); head[9] = 2;
  return Buffer.concat([png.subarray(0, 8), chunk('IHDR', head), ...kept, chunk('IDAT', deflateSync(out)), chunk('IEND', Buffer.alloc(0))]);
}

// Every picture read and checked before anything is written to a store.
export function readPictures(dir, kinds, max) {
  const sets = [];
  for (const k of kinds) {
    if (!existsSync(join(dir, k.dir))) continue;
    const set = { ...k, en: [], he: [] };
    for (const lang of /** @type {const} */ (['en', 'he'])) {
      for (const name of readdirSync(join(dir, k.dir, lang)).filter((f) => f.endsWith('.png')).sort()) {
        let bytes = readFileSync(join(dir, k.dir, lang, name));
        const px = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
        if (px.join() !== k.px.join()) throw new Error(`${k.dir}/${lang}/${name} is ${px.join('x')}, not ${k.px.join('x')}`);
        if (bytes[25] === 6) bytes = withoutAlpha(bytes) || bytes;
        if (bytes[25] === 4 || bytes[25] === 6) throw new Error(`${k.dir}/${lang}/${name} has transparency, which the stores refuse`);
        set[lang].push({ name, bytes });
      }
      if (set[lang].length < 2 || set[lang].length > max) throw new Error(`${k.dir}/${lang} has ${set[lang].length} pictures; 2-${max} are wanted`);
    }
    sets.push(set);
  }
  if (!sets.length) throw new Error(`No pictures for this store in ${dir}`);
  return sets;
}
export const applePictures = (dir) => readPictures(dir, APPLE, APPLE_MAX);
export const playPictures = (dir) => readPictures(dir, PLAY, PLAY_MAX);

const family = (kind) => (/^APP_(IPHONE|IPAD|WATCH)/.exec(kind) || [])[1];

// locs: the version's languages. put(operation, bytes) sends one part to Apple's upload address.
export async function appleUpload({ api, locs, sets, put = putPart, wait = 3000, log = console.log }) {
  const setsOf = async (loc) => list(await api('GET', `/v1/appStoreVersionLocalizations/${loc.id}/appScreenshotSets?limit=50`));
  // Another watch size goes first, in every language: Apple takes no new one beside it.
  const watch = sets.find((s) => family(s.kind) === 'WATCH');
  for (const loc of watch ? locs : []) {
    for (const h of await setsOf(loc)) {
      const kind = h.attributes.screenshotDisplayType;
      if (family(kind) !== 'WATCH' || kind === watch.kind) continue;
      await api('DELETE', `/v1/appScreenshotSets/${h.id}`);
      log(`${loc.attributes.locale} ${kind}: old set removed.`);
    }
  }
  for (const loc of locs) {
    const lang = langOf(loc.attributes.locale);
    const have = await setsOf(loc);
    for (const set of sets) {
      let target = have.find((h) => h.attributes.screenshotDisplayType === set.kind);
      if (!target) {
        target = (await api('POST', '/v1/appScreenshotSets', { data: { type: 'appScreenshotSets', attributes: { screenshotDisplayType: set.kind },
          relationships: { appStoreVersionLocalization: { data: { type: 'appStoreVersionLocalizations', id: loc.id } } } } })).data;
      }
      const old = list(await api('GET', `/v1/appScreenshotSets/${target.id}/appScreenshots?limit=50`));
      // Ten at most in a set: only as many old ones go first as the new ones need room for.
      while (old.length + set[lang].length > APPLE_MAX) await api('DELETE', `/v1/appScreenshots/${old.shift().id}`);
      const added = [];
      for (const pic of set[lang]) {
        const shot = (await api('POST', '/v1/appScreenshots', { data: { type: 'appScreenshots', attributes: { fileName: pic.name, fileSize: pic.bytes.length },
          relationships: { appScreenshotSet: { data: { type: 'appScreenshotSets', id: target.id } } } } })).data;
        for (const op of shot.attributes.uploadOperations) await put(op, pic.bytes.subarray(op.offset, op.offset + op.length));
        await api('PATCH', `/v1/appScreenshots/${shot.id}`, { data: { type: 'appScreenshots', id: shot.id,
          attributes: { uploaded: true, sourceFileChecksum: createHash('md5').update(pic.bytes).digest('hex') } } });
        added.push({ id: shot.id, name: pic.name });
      }
      for (const a of added) {
        for (let i = 0; ; i++) {
          const st = (await api('GET', `/v1/appScreenshots/${a.id}`)).data.attributes.assetDeliveryState || {};
          if (st.state === 'COMPLETE') break;
          if (st.state === 'FAILED') throw new Error(`Apple refused ${set.dir}/${lang}/${a.name}: ${(st.errors || []).map((e) => e.description || e.code).join('; ')}`);
          if (i >= 60) throw new Error(`Apple is still processing ${set.dir}/${lang}/${a.name}: run again in a few minutes`);
          await new Promise((r) => setTimeout(r, wait));
        }
      }
      for (const o of old) await api('DELETE', `/v1/appScreenshots/${o.id}`);
      log(`${loc.attributes.locale} ${set.kind}: ${added.length} pictures.`);
    }
    // Smaller devices show the largest one's pictures, unless they still have a set of their own: the
    // old one goes. Only within a family (iPhone, iPad, Watch) that has just had new pictures.
    for (const h of have) {
      const kind = h.attributes.screenshotDisplayType;
      if (sets.some((s) => s.kind === kind) || !sets.some((s) => family(s.kind) === family(kind))) continue;
      await api('DELETE', `/v1/appScreenshotSets/${h.id}`);
      log(`${loc.attributes.locale} ${kind}: old set removed.`);
    }
  }
}

async function putPart(op, bytes) {
  const res = await fetch(op.url, { method: op.method, body: bytes,
    headers: Object.fromEntries((op.requestHeaders || []).map((h) => [h.name, h.value])) });
  if (!res.ok) throw new Error(`Uploading a picture to Apple: HTTP ${res.status}`);
}

// Inside an open edit E: nothing shows until the caller commits it.
export async function playUpload({ api, E, languages, sets, log = console.log }) {
  for (const language of languages) {
    for (const set of sets) {
      const p = `${E}/listings/${language}/${set.kind}`;
      await api('DELETE', p);
      for (const pic of set[langOf(language)]) await api('POST', p, pic.bytes);
      log(`${language} ${set.kind}: ${set[langOf(language)].length} pictures.`);
    }
  }
}

// What the stores hold now, read only: { language: { kind: count } }.
export async function appleCounts({ api, locs }) {
  const out = {};
  for (const loc of locs) {
    const row = out[loc.attributes.locale] = {};
    for (const h of list(await api('GET', `/v1/appStoreVersionLocalizations/${loc.id}/appScreenshotSets?limit=50`))) {
      row[h.attributes.screenshotDisplayType] = list(await api('GET', `/v1/appScreenshotSets/${h.id}/appScreenshots?limit=50`))
        .map((s) => s.attributes.fileName);
    }
  }
  return out;
}
export async function playCounts({ api, E, languages }) {
  const out = {};
  for (const language of languages) {
    out[language] = {};
    for (const { kind } of PLAY) out[language][kind] = ((await api('GET', `${E}/listings/${language}/${kind}`)).images || []).length;
  }
  return out;
}
