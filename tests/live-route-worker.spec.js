// @ts-check
// The Route sync server (relay/live/, a Cloudflare Worker): one Durable Object per pair of devices
// keeps the newest encrypted route. Run here in Node on a stand-in for the object's storage and
// sockets; nothing goes to the network.
const { test, expect } = require('./_setup');
const path = require('path');
const load = () => import(path.join(__dirname, '..', 'relay', 'live', 'worker.mjs'));

function fakeCtx() {
  const kv = new Map(), sockets = [];
  const storage = {
    alarm: 0,
    get: async (k) => (Array.isArray(k) ? new Map(k.filter(x => kv.has(x)).map(x => [x, kv.get(x)])) : kv.get(k)),
    put: async (k, v) => { if (typeof k === 'object') for (const [a, b] of Object.entries(k)) kv.set(a, b); else kv.set(k, v); },
    deleteAll: async () => kv.clear(),
    setAlarm: async (t) => { storage.alarm = t; },
    transaction: (fn) => fn(storage),
  };
  return { kv, storage, sockets, acceptWebSocket: (ws) => sockets.push(ws), getWebSockets: () => sockets.filter(s => !s.closed) };
}
const socket = () => {
  const ws = { got: [], closed: 0, att: null, send: (s) => ws.got.push(JSON.parse(s)), close: (c) => { ws.closed = c || 1000; },
    serializeAttachment: (a) => { ws.att = a; }, deserializeAttachment: () => ws.att };
  ws.last = (t) => ws.got.filter(m => m.t === t).pop();
  return ws;
};
async function pairOf(n) {
  const { Pair } = await load();
  const ctx = fakeCtx(), pair = new Pair(ctx, {}), ws = [];
  for (let i = 0; i < n; i++) { ws.push(socket()); await pair.join(ws[i]); }
  const say = (s, m) => pair.webSocketMessage(s, typeof m === 'string' ? m : JSON.stringify(m));
  return { ctx, pair, ws, say };
}

test('live server: a route put by one device reaches the other, and one that connects later', async () => {
  const { pair, ws: [a, b], say, ctx } = await pairOf(2);
  expect(a.got[0]).toEqual({ t: 'state', rev: 0, data: null });
  expect(a.last('peers').n).toBe(2);
  await say(a, { t: 'put', base: 0, data: 'AAAA' });
  expect(a.last('ok')).toEqual({ t: 'ok', rev: 1 });
  expect(b.last('state')).toEqual({ t: 'state', rev: 1, data: 'AAAA' });
  expect(a.got.filter(m => m.t === 'state')).toHaveLength(1);      // not its own back
  const c = socket(); await pair.join(c);
  expect(c.got[0]).toEqual({ t: 'state', rev: 1, data: 'AAAA' });
  expect(ctx.storage.alarm).toBeGreaterThan(Date.now() + 29 * 24 * 3600e3);
});

test('live server: a route made from an older one is refused with the newest', async () => {
  const { ws: [a, b], say, ctx } = await pairOf(2);
  await say(a, { t: 'put', base: 0, data: 'AAAA' });
  await say(b, { t: 'put', base: 0, data: 'BBBB' });
  expect(b.last('state')).toEqual({ t: 'state', rev: 1, data: 'AAAA', stale: true });
  expect(ctx.kv.get('data')).toBe('AAAA');
  await say(b, { t: 'put', base: 1, data: 'BBBB' });
  expect(a.last('state')).toEqual({ t: 'state', rev: 2, data: 'BBBB' });
});

test('live server: stop deletes the route at once and tells a device that was off', async () => {
  const { pair, ws: [a, b], say, ctx } = await pairOf(2);
  await say(a, { t: 'put', base: 0, data: 'AAAA' });
  await say(a, { t: 'bye' });
  expect(ctx.kv.has('data')).toBe(false);
  expect(b.last('gone')).toBeTruthy();
  expect(a.closed && b.closed).toBeTruthy();
  const late = socket(); await pair.join(late);
  expect(late.got).toEqual([{ t: 'gone' }]);
  await say(late, { t: 'put', base: 0, data: 'CCCC' });
  expect(ctx.kv.has('data')).toBe(false);
});

test('live server: junk is refused or ignored, and a flood is cut off', async () => {
  const m = await load();
  const { ws: [a], say, ctx } = await pairOf(1);
  for (const data of ['', 'not base64!', 5, 'A'.repeat(m.MAX_DATA + 1)]) {
    a.got.length = 0;
    await say(a, { t: 'put', base: 0, data });
    expect(a.last('refused')).toBeTruthy();
  }
  await say(a, 'nonsense'); await say(a, 'null');
  expect(ctx.kv.size).toBe(0);
  for (let i = 0; i <= m.MAX_PER_MINUTE; i++) await say(a, 'x');
  expect(a.closed).toBe(1008);
});

test('live server: an unused pair is deleted, one still open is not; the oldest socket makes room', async () => {
  const m = await load();
  const { pair, ws, say, ctx } = await pairOf(m.MAX_SOCKETS);
  await say(ws[0], { t: 'put', base: 0, data: 'AAAA' });
  await pair.alarm();
  expect(ctx.kv.get('data')).toBe('AAAA');
  ws.forEach((s, i) => { s.att = { at: Date.now() - 1000 + i }; });
  await pair.join(socket());
  expect(ws[0].closed).toBe(1013);
  expect(ws[1].closed).toBe(0);
  ctx.sockets.forEach(s => { s.closed = 1000; });
  await pair.alarm();
  expect(ctx.kv.size).toBe(0);
});

test('live server: only NavAid pages, only a well-formed id, only a WebSocket', async () => {
  const { handle } = await load();
  const env = { PAIRS: { idFromName: (n) => n, get: (id) => ({ fetch: async () => new Response(id) }) } };
  const id = 'A'.repeat(22);
  const go = (p, h) => handle(new Request('https://x.example' + p, { headers: h }), env);
  const ok = { Origin: 'https://navaid.supino.org', Upgrade: 'websocket' };
  // Node's Request drops Origin and Upgrade as forbidden headers: read them from a plain object.
  const ask = (p, h) => handle({ url: 'https://x.example' + p, headers: { get: (k) => h[k] || null } }, env);
  expect(await (await ask('/v1/pair/' + id, ok)).text()).toBe(id);
  expect((await ask('/v1/pair/' + id, { ...ok, Origin: 'https://evil.example' })).status).toBe(403);
  expect((await ask('/v1/pair/' + id, { Upgrade: 'websocket' })).status).toBe(403);
  expect((await ask('/v1/pair/short', ok)).status).toBe(400);
  expect((await ask('/v1/pair/' + id, { Origin: ok.Origin })).status).toBe(426);
  expect((await go('/nothing', {})).status).toBe(404);
  expect((await (await go('/v1/status', {})).json()).service).toBe('navaid-live-route');
});

test('live server: dead connections make room, never the one that still answers', async () => {
  const m = await load();
  const { pair, ws: [pc, ...dead], ctx } = await pairOf(m.MAX_SOCKETS);
  const pings = new Map();
  ctx.getWebSocketAutoResponseTimestamp = (s) => (pings.has(s) ? new Date(pings.get(s)) : null);
  // The computer connected first, hours ago, and pinged a moment ago; the phone's old ones are silent.
  pc.att = { at: Date.now() - 5 * 3600e3 }; pings.set(pc, Date.now() - 5000);
  dead[0].att = { at: Date.now() - 60e3 };
  for (const d of dead.slice(1)) d.att = { at: Date.now() - m.SILENT_MS - 1000 };
  const back = socket(); await pair.join(back);
  expect(pc.closed).toBe(0);
  expect(dead[0].closed).toBe(0);                                  // connected a minute ago: may be alive
  for (const d of dead.slice(1)) expect(d.closed).toBeTruthy();
  expect(pc.last('peers').n).toBe(3);
});
