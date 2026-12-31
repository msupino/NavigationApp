// navaid-live-route -- keeps the open route the same on a pilot's own devices (docs/app/live-route.js).
//
//   GET /v1/pair/<id>   WebSocket. One Durable Object per pair of devices holds the newest route,
//                       encrypted by the device: this server has neither the key nor the code.
//   GET /v1/status      the deployed version.
//
// Text messages, JSON:
//   app -> server   {t:'put', base, data}   a new route, made from revision `base`
//                   {t:'bye'}               stop: the route is deleted, the other device is told
//                   'ping'                  answered 'pong' without waking the object
//   server -> app   {t:'state', rev, data}  on connecting, and when another device put one
//                   {t:'state', ..., stale:true}  a put made from an older revision was refused
//                   {t:'ok', rev}           the put is stored as `rev`
//                   {t:'peers', n}          devices connected now
//                   {t:'gone'}              a device stopped the pairing
//
// Stores no IP, name or account. A pair unused for 30 days is deleted (README.md).

export const ID_RE = /^[A-Za-z0-9_-]{22}$/;       // 16 bytes, base64url
export const DATA_RE = /^[A-Za-z0-9_-]+$/;
export const MAX_DATA = 256 * 1024;
export const MAX_SOCKETS = 4;
export const MAX_PER_MINUTE = 120;
export const KEEP_MS = 30 * 24 * 3600e3;
// An app pings every 25 s, once a minute from a tab in the background. Silent this long: gone.
export const SILENT_MS = 150e3;
const ORIGINS = ['https://navaid.supino.org', 'https://navaid-pr.supino.org', 'capacitor://localhost', 'https://localhost'];

const json = (status, obj) =>
  new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export class Pair {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.window = { minute: 0, n: 0 };
    if (typeof WebSocketRequestResponsePair !== 'undefined') {
      ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    }
  }

  async fetch() {
    const [client, server] = Object.values(new WebSocketPair());
    await this.join(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  // When this device was last heard: its last ping, or when it connected.
  heard(ws) {
    const t = this.ctx.getWebSocketAutoResponseTimestamp ? this.ctx.getWebSocketAutoResponseTimestamp(ws) : null;
    return Math.max(since(ws), t ? t.getTime() : 0);
  }
  say(ws, msg) { try { ws.send(JSON.stringify(msg)); } catch (e) { /* closing */ } }
  others(ws) { return this.ctx.getWebSockets().filter(s => s !== ws); }
  peers(leaving) {
    const all = this.others(leaving);
    for (const s of all) this.say(s, { t: 'peers', n: all.length });
  }
  async state() {
    const m = await this.ctx.storage.get(['rev', 'data', 'gone']);
    return { rev: m.get('rev') || 0, data: m.get('data') || null, gone: !!m.get('gone') };
  }

  async join(ws) {
    const cur = await this.state();
    this.ctx.acceptWebSocket(ws);
    ws.serializeAttachment({ at: Date.now() });
    // A phone that slept or lost its network leaves a dead socket behind. Those go first; the
    // computer, connected longest and still answering, must not be the one to make room.
    const rest = this.ctx.getWebSockets().filter(s => s !== ws).sort((a, b) => this.heard(a) - this.heard(b));
    while (rest.length && (rest.length >= MAX_SOCKETS || Date.now() - this.heard(rest[0]) > SILENT_MS)) {
      try { rest.shift().close(1013, 'too many devices'); } catch (e) { /* gone */ }
    }
    if (cur.gone) { this.say(ws, { t: 'gone' }); return; }
    if (cur.rev) await this.ctx.storage.setAlarm(Date.now() + KEEP_MS);
    this.say(ws, { t: 'state', rev: cur.rev, data: cur.data });
    this.peers(null);
  }

  tooFast() {
    const minute = Math.floor(Date.now() / 60e3);
    if (this.window.minute !== minute) this.window = { minute, n: 0 };
    return ++this.window.n > MAX_PER_MINUTE;
  }

  async webSocketMessage(ws, text) {
    if (this.tooFast()) { ws.close(1008, 'too many messages'); return; }
    let m;
    try { m = JSON.parse(typeof text === 'string' ? text : ''); } catch (e) { return; }
    if (!m || typeof m !== 'object') return;
    if (m.t === 'put') await this.put(ws, m);
    else if (m.t === 'bye') await this.bye(ws);
  }

  async put(ws, m) {
    if (typeof m.data !== 'string' || !m.data || m.data.length > MAX_DATA || !DATA_RE.test(m.data)) {
      this.say(ws, { t: 'refused' });
      return;
    }
    // Read and written in one transaction: two devices sending at once cannot both win.
    const res = await this.ctx.storage.transaction(async (tx) => {
      const got = await tx.get(['rev', 'data', 'gone']);
      const rev = got.get('rev') || 0;
      if (got.get('gone')) return { gone: true };
      if (m.base !== rev) return { stale: true, rev, data: got.get('data') || null };
      await tx.put({ rev: rev + 1, data: m.data });
      return { rev: rev + 1 };
    });
    if (res.gone) { this.say(ws, { t: 'gone' }); return; }
    if (res.stale) { this.say(ws, { t: 'state', rev: res.rev, data: res.data, stale: true }); return; }
    await this.ctx.storage.setAlarm(Date.now() + KEEP_MS);
    this.say(ws, { t: 'ok', rev: res.rev });
    for (const s of this.others(ws)) this.say(s, { t: 'state', rev: res.rev, data: m.data });
  }

  // The route goes at once; that it was stopped is kept, so a device that was off learns it too.
  async bye(ws) {
    await this.ctx.storage.deleteAll();
    await this.ctx.storage.put('gone', true);
    await this.ctx.storage.setAlarm(Date.now() + KEEP_MS);
    for (const s of this.ctx.getWebSockets()) {
      if (s !== ws) this.say(s, { t: 'gone' });
      try { s.close(1000, 'stopped'); } catch (e) { /* closed */ }
    }
  }

  async webSocketClose(ws, code) {
    try { ws.close(code === 1005 || code === 1006 ? 1000 : code); } catch (e) { /* closed */ }
    this.peers(ws);
  }
  async webSocketError(ws) { this.peers(ws); }
  async alarm() {
    // Still open on a device: in use, whatever the date of the last edit.
    if (this.ctx.getWebSockets().length) { await this.ctx.storage.setAlarm(Date.now() + KEEP_MS); return; }
    await this.ctx.storage.deleteAll();
  }
}
const since = (ws) => { try { return (ws.deserializeAttachment() || {}).at || 0; } catch (e) { return 0; } };

export async function handle(req, env) {
  const url = new URL(req.url);
  if (url.pathname === '/v1/status') {
    const meta = (env && env.CF_VERSION_METADATA) || {};
    return json(200, { service: 'navaid-live-route', version: meta.id || null, deployedAt: meta.timestamp || null });
  }
  const m = /^\/v1\/pair\/([^/]+)$/.exec(url.pathname);
  if (!m) return new Response('Not found', { status: 404 });
  if (!ID_RE.test(m[1])) return json(400, { error: 'id' });
  // Browsers always send Origin with a WebSocket: another site cannot use a visitor's browser here.
  const allowed = env && env.DEV_ORIGIN ? ORIGINS.concat(env.DEV_ORIGIN) : ORIGINS;
  if (!allowed.includes(req.headers.get('Origin') || '')) return json(403, { error: 'origin' });
  if ((req.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') return json(426, { error: 'websocket' });
  return env.PAIRS.get(env.PAIRS.idFromName(m[1])).fetch(req);
}

export default { fetch: handle };
