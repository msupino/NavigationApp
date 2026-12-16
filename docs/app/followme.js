// Follow me: a link that shows someone where the aeroplane is, with no server of ours.

// Two devices need a relay. This uses a PUBLIC MQTT broker over WebSocket, with no NavAid
// account or server. Positions use an unguessable topic and browser-side encryption.
// The key is in the link fragment, which browsers do not send to a server.

// The broker cannot read positions, but the test relay has no availability promise.
// The URL is a bearer capability. Its symmetric key can also create valid-looking packets.
// This accepted limit is disclosed before sharing; this is not authenticated safety tracking.

// What it is not: a tracking service. A public broker is best-effort and unauthenticated,
// there is no history, and a phone that loses signal simply stops publishing. The viewer is
// built around saying so -- see followMeAge -- because a map that quietly keeps drawing an
// aeroplane where it last was is worse than a map that admits it does not know.

// The MQTT client here is deliberately small and in-repo rather than a library from a CDN:
// positions use QoS 0; retained cleanup uses QoS 1 so Stop can wait for broker acknowledgement.
(function () {
  'use strict';
  const NS = (window.NavAid = window.NavAid || {});

  // --- MQTT 3.1.1 over WebSocket, the parts a position feed uses -------------
  const CONNECT = 1, CONNACK = 2, PUBLISH = 3, PUBACK = 4, SUBSCRIBE = 8, PINGREQ = 12;

  function encodeLength(n) {
    const out = [];
    do {
      let b = n % 128;
      n = Math.floor(n / 128);
      if (n > 0) b |= 0x80;
      out.push(b);
    } while (n > 0);
    return out;
  }
  function encodeString(s) {
    const bytes = new TextEncoder().encode(s);
    return [bytes.length >> 8, bytes.length & 0xff, ...bytes];
  }
  function encodeBytes(value) {
    const bytes = value || new Uint8Array(0);
    return [bytes.length >> 8, bytes.length & 0xff, ...bytes];
  }
  function packet(type, flags, body) {
    return new Uint8Array([(type << 4) | flags, ...encodeLength(body.length), ...body]);
  }
  // Remaining-length is a varint: read it before trusting any offset into the packet.
  function readLength(buf, at) {
    let mult = 1, value = 0, i = at, b;
    do {
      if (i >= buf.length) return null;
      b = buf[i++];
      value += (b & 127) * mult;
      mult *= 128;
    } while (b & 0x80);
    return { value, next: i };
  }

  // A phone in a cockpit loses its socket: the screen locks, the cell hands over, Android
  // dozes. A feed that ends there and never comes back is worse than useless -- the pilot
  // believes they are being followed. So the client owns its socket rather than being one:
  // it reconnects with backoff until close() is called, and re-runs onOpen each time so the
  // viewer re-subscribes and the publisher resumes on the next fix.
  function mqttConnect(url, opts) {
    const o = opts || {};
    const Impl = o.WebSocketImpl || window.WebSocket;
    const client = {
      ws: null, onMessage: null, onOpen: null, onClose: null, onPublishAck: null, ready: false,
    };
    let ping = 0, retry = 0, timer = 0, done = false;
    let packetId = 1;

    function backoffMs() {
      // 2s, 4s, 8s... capped: a broker that is down is not helped by a faster client.
      return Math.min(30000, 2000 * Math.pow(2, Math.min(Math.max(0, retry - 1), 4)));
    }

    function open() {
      const ws = new Impl(url, 'mqtt');
      client.ws = ws;
      ws.binaryType = 'arraybuffer';

      ws.onopen = () => {
        const keepalive = 30;
        const will = o.will && o.will.topic ? o.will : null;
        // A retained empty Last Will removes the last position if the app crashes or the
        // device disappears without completing Stop. Will QoS 0 is enough for this fallback;
        // deliberate Stop separately waits for a QoS 1 PUBACK.
        const connectFlags = 0x02 | (will ? 0x04 | (will.retain ? 0x20 : 0) : 0);
        const connectPayload = [
          // A fresh client id per attempt: a broker that still holds the old session would
          // otherwise kick the reconnecting client as a duplicate.
          ...encodeString((o.clientId || 'navaid') + '-' + Math.random().toString(36).slice(2, 8)),
        ];
        if (will) connectPayload.push(...encodeString(will.topic), ...encodeBytes(will.payload));
        ws.send(packet(CONNECT, 0, [
          ...encodeString('MQTT'), 4, connectFlags, keepalive >> 8, keepalive & 0xff,
          ...connectPayload,
        ]));
        // Public brokers drop a client that goes quiet. Half the keepalive, as the spec suggests.
        ping = setInterval(() => {
          try { ws.send(new Uint8Array([PINGREQ << 4, 0])); } catch (e) { /* closing */ }
        }, keepalive * 500);
      };
      ws.onclose = () => {
        clearInterval(ping);
        client.ready = false;
        if (client.onClose) client.onClose();
        if (done) return;
        retry += 1;
        timer = setTimeout(open, backoffMs());
      };
      ws.onerror = () => { /* onclose follows */ };
      ws.onmessage = (ev) => {
        const buf = new Uint8Array(ev.data);
        if (!buf.length) return;
        const type = buf[0] >> 4;
        if (type === CONNACK) {
          client.ready = true;
          retry = 0;                                  // this attempt worked; start over if it drops
          if (client.onOpen) client.onOpen();
          return;
        }
        if (type === PUBACK) {
          const len = readLength(buf, 1);
          if (!len || len.value !== 2 || len.next + 1 >= buf.length) return;
          const id = (buf[len.next] << 8) | buf[len.next + 1];
          if (client.onPublishAck) client.onPublishAck(id);
          return;
        }
        if (type !== PUBLISH) return;                 // SUBACK, PINGRESP: nothing to do
        const len = readLength(buf, 1);
        if (!len) return;
        const topicLen = (buf[len.next] << 8) | buf[len.next + 1];
        const topic = new TextDecoder().decode(buf.subarray(len.next + 2, len.next + 2 + topicLen));
        const payload = buf.subarray(len.next + 2 + topicLen, len.next + len.value);
        // The RETAIN bit, which the viewer needs to tell "the relay's stored copy, of unknown
        // age" from "this just happened" -- the one packet whose arrival time says anything
        // about the publisher's clock.
        const retained = (buf[0] & 0x01) === 1;
        if (client.onMessage) client.onMessage(topic, payload, retained);
      };
    }
    open();

    client.publish = (topic, payload, opts) => {
      if (!client.ready) return false;
      const qos = opts && opts.qos === 1 ? 1 : 0;
      // Bit 0 is RETAIN; QoS 1 occupies bit 1 and adds a packet id after the topic.
      const id = qos ? packetId++ : 0;
      if (packetId > 0xffff) packetId = 1;
      client.ws.send(packet(PUBLISH, (opts && opts.retain ? 1 : 0) | (qos << 1), [
        ...encodeString(topic), ...(qos ? [id >> 8, id & 0xff] : []), ...payload,
      ]));
      return qos ? id : true;
    };
    client.subscribe = (topic) => {
      if (!client.ready) return false;
      const id = packetId++;
      client.ws.send(packet(SUBSCRIBE, 2, [id >> 8, id & 0xff, ...encodeString(topic), 0]));
      return true;
    };
    client.close = () => {
      done = true;                                    // stop means stop: no reconnect after this
      clearInterval(ping); clearTimeout(timer);
      try { client.ws.close(); } catch (e) { /* already gone */ }
    };
    return client;
  }

  // --- the secret half ------------------------------------------------------
  // The broker is public, so the payload is encrypted before it reaches it. AES-GCM, key
  // generated on the aeroplane and never sent anywhere: it rides in the link's fragment,
  // which is not part of the request a browser makes.
  const b64url = {
    from: (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
    to: (s) => {
      const b = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
      return Uint8Array.from(b, c => c.charCodeAt(0));
    },
  };
  function randomBytes(n) { return crypto.getRandomValues(new Uint8Array(n)); }
  const importKey = (raw) => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);

  // The route JSON, gzipped before it is sealed -- compressing ciphertext buys nothing, and
  // this is JSON with the same keys repeated once per leg, which is the case gzip is best at:
  // a 20-waypoint plan with comm changes goes from 7.6 KB to about 0.6 KB. It matters because
  // the payload is RETAINED: it sits on a free public relay until the share stops, so the
  // smaller copy is the polite one.
  //
  // Old runtimes (iOS before 16.4) have no CompressionStream. A publisher there sends the
  // plain object and every viewer reads it; a viewer there cannot read a gzipped one, and
  // gets no route offer -- the position, which is the point of the link, is untouched.
  //
  // Which compressor, or none, is the gist's to say: a relay that dislikes a format, or a
  // fleet on a runtime whose CompressionStream misbehaves, is a config push rather than a
  // release. 'off' publishes the plain object, which every viewer can read.
  function routeZipFormat() {
    const raw = (typeof tune === 'function') ? String(tune('followMeRouteCompress') || '') : 'gzip';
    return (raw === 'gzip' || raw === 'deflate-raw') ? raw : (raw === 'off' ? '' : 'gzip');
  }
  // The format is carried in the packet, not assumed: a viewer that joins after the gist
  // changed it -- or reads a retained packet written under the old one -- must still inflate
  // what is actually there.
  const canDeflate = () => typeof CompressionStream === 'function' && !!routeZipFormat();
  const canInflate = () => typeof DecompressionStream === 'function';
  // Sanity ceiling on the way IN, so a hostile or corrupt packet cannot be inflated into
  // something the JSON parser chokes on.
  const ROUTE_INFLATE_MAX = 1024 * 1024;

  async function deflateText(text, format) {
    const stream = new Blob([text]).stream().pipeThrough(new CompressionStream(format));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  async function inflateText(bytes, format) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format));
    const out = await new Response(stream).arrayBuffer();
    if (out.byteLength > ROUTE_INFLATE_MAX) return null;
    return new TextDecoder().decode(out);
  }

  // --- who may WRITE to the topic -------------------------------------------------------
  // The AES key travels in the link so that everyone holding the link can READ. It follows
  // that everyone holding the link can also write -- a symmetric key is both halves -- so
  // until now a follower could publish a position of their own choosing under the pilot's
  // aeroplane, and nothing on the receiving side could tell.
  //
  // Asymmetric ENCRYPTION does not fix that, which is the trap: the viewer must be able to
  // decrypt, so the link must carry the decryption key, and from any standard private key
  // the matching encryption key falls out. Confidentiality and unforgeability are different
  // properties, and the one wanted here is the second. So the packet is SIGNED: the private
  // key never leaves the aeroplane's device, the link carries only the public half, and a
  // viewer verifies what it decrypts.
  //
  //   pilot   AES key + private signing key   publishes, and nobody else can
  //   viewer  AES key + public verify key     reads and verifies, never forges
  //   relay   neither                         ciphertext
  //
  // ECDSA P-256 rather than Ed25519: every WebView this app runs in has it today, including
  // the older iPads, and the cost is 88 base64 characters on a packet published every couple
  // of seconds.
  //
  // The signature rides INSIDE the sealed object, as one more field. Appending it to the
  // sealed bytes was the obvious shape and is the wrong one: AES-GCM decrypts everything
  // after the IV, so trailing bytes break the tag and every viewer that predates this would
  // stop reading the link it already has. A field is ignored by an old viewer and checked by
  // a new one, which is what "the link keeps working" has to mean.
  const SIGN_ALGO = { name: 'ECDSA', namedCurve: 'P-256' };
  const SIGN_PARAMS = { name: 'ECDSA', hash: 'SHA-256' };

  const canSign = () => !!(crypto && crypto.subtle && typeof crypto.subtle.sign === 'function');

  async function newSigningKeys() {
    const pair = await crypto.subtle.generateKey(SIGN_ALGO, true, ['sign', 'verify']);
    return {
      // The private half is stored as JWK beside the session, which is device-local and
      // excluded from settings sync -- it is the aeroplane's write capability, not a setting.
      privateJwk: await crypto.subtle.exportKey('jwk', pair.privateKey),
      publicB64: b64url.from(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))),
    };
  }
  async function importSigningKey(jwk) {
    try {
      return await crypto.subtle.importKey('jwk', jwk, SIGN_ALGO, false, ['sign']);
    } catch (e) { return null; }
  }
  async function importVerifyKey(b64) {
    try {
      return await crypto.subtle.importKey('raw', b64url.to(b64), SIGN_ALGO, false, ['verify']);
    } catch (e) { return null; }
  }

  // A link that carries a public key gets its packets verified, always. A link that does not
  // is from before this existed: it is read the way it always was, and the gist can refuse
  // those outright once enough of them have aged out.
  const requireSignedLinks = () => typeof tune === 'function'
    && tune('followMeRequireSignedLinks') === true;

  // ...with one thing the link cannot talk this device out of. Whether to verify is decided
  // by the address a viewer opened, which is a value from outside: hand someone the same
  // aeroplane's link with `&v=` cut off and their app would read forgeries as positions.
  // So the key is remembered per topic the first time one is seen, and a later link for that
  // topic is held to it. Downgrading then needs the device, not the address.
  // Everything out of a link is somebody else's text until it has been checked against the
  // shape this app actually mints. A topic id is 16 random bytes as base64url and a key is
  // 32 or 65; anything else is not ours, and letting it through reaches two places it has no
  // business in -- a property name on the map of remembered keys (`__proto__` is a topic id
  // as far as an object is concerned), and the decision about whether to verify at all.
  const SAFE_B64 = /^[A-Za-z0-9_-]{16,512}$/;
  const SAFE_ID = /^[A-Za-z0-9_-]{6,64}$/;
  // `__proto__` is a perfectly good base64url word and a terrible property name. The map of
  // remembered keys has no prototype to poison, but a topic id that names one is not an id
  // this app minted, and the cheapest place to say so is here.
  const RESERVED_ID = /^(?:__proto__|constructor|prototype)$/;
  const safeId = (s) => (typeof s === 'string' && SAFE_ID.test(s) && !RESERVED_ID.test(s)) ? s : '';
  const safeB64 = (s) => (typeof s === 'string' && SAFE_B64.test(s)) ? s : '';

  const VERIFY_SEEN_KEY = 'navaid.followVerified';
  // Built with no prototype and filled only from entries that match the shapes above: this
  // map is keyed by something that arrived in an address.
  function seenVerifyKeys() {
    const out = Object.create(null);
    let raw;
    try { raw = JSON.parse(localStorage.getItem(VERIFY_SEEN_KEY) || '{}'); }
    catch (e) { return out; }
    if (!raw || typeof raw !== 'object') return out;
    for (const key of Object.keys(raw)) {
      if (safeId(key) && safeB64(raw[key])) out[key] = raw[key];
    }
    return out;
  }
  function rememberVerifyKey(rawId, rawB64) {
    const id = safeId(rawId);
    const b64 = safeB64(rawB64);
    if (!id || !b64) return;
    try {
      const all = seenVerifyKeys();
      if (all[id] === b64) return;
      all[id] = b64;
      // One aeroplane per entry, and a bounded number of them: this is a note about links
      // this device has opened, not a history worth keeping.
      const ids = Object.keys(all);
      while (ids.length > 32) delete all[ids.shift()];
      localStorage.setItem(VERIFY_SEEN_KEY, JSON.stringify(Object.assign({}, all)));
    } catch (e) { /* private mode: the link's own key still verifies this session */ }
  }
  const rememberedVerifyKey = (rawId) => {
    const id = safeId(rawId);
    return id ? (seenVerifyKeys()[id] || '') : '';
  };

  // What is signed: the object as it is written on the wire, WITHOUT its own signature. The
  // field is added last, so a reader that removes it and re-serialises gets back exactly the
  // bytes that were signed -- JSON.stringify walks keys in insertion order, and the spread
  // below preserves it.
  const signedBytes = (obj) => new TextEncoder().encode(JSON.stringify(obj));

  async function seal(key, obj, signKey) {
    let body = obj;
    if (signKey) {
      const sig = new Uint8Array(await crypto.subtle.sign(SIGN_PARAMS, signKey, signedBytes(obj)));
      body = Object.assign({}, obj, { sig: b64url.from(sig) });
    }
    const iv = randomBytes(12);
    const data = new TextEncoder().encode(JSON.stringify(body));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data));
    const out = new Uint8Array(iv.length + ct.length);
    out.set(iv, 0); out.set(ct, iv.length);
    return out;
  }
  async function open(key, bytes, verifyKey) {
    if (!bytes || bytes.length < 13) return null;
    try {
      const iv = bytes.subarray(0, 12);
      const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, bytes.subarray(12));
      const msg = JSON.parse(new TextDecoder().decode(pt));
      if (verifyKey) {
        // A link that verifies accepts nothing unsigned: an unsigned packet on a signed
        // link is exactly what a follower with the AES key can produce.
        if (!msg || typeof msg.sig !== 'string') return null;
        const sig = b64url.to(msg.sig);
        const rest = Object.assign({}, msg);
        delete rest.sig;
        const ok = await crypto.subtle.verify(SIGN_PARAMS, verifyKey, sig, signedBytes(rest));
        if (!ok) return null;
      }
      return msg;
    } catch (e) {
      // Wrong key, or something that is not ours on the same topic. Silence is right: the
      // viewer's staleness readout already says nothing is arriving.
      return null;
    }
  }

  // The code arrives from another device, over a public broker: it is text from elsewhere and
  // is never trusted as markup, whoever encrypted it.
  function escapeHtml(v) {
    return String(v).replace(/[&<>"']/g, (c) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  const tune = (k, d) => (typeof window.tune === 'function' ? window.tune(k) : d);
  const brokerUrl = () => tune('followMeBroker', 'wss://broker.emqx.io:8084/mqtt');
  const topicFor = (id) => 'navaid/follow/' + id;
  // The plan travels beside the position, on its own retained topic. Two topics rather than
  // one packet because they change at completely different rates: a fix every couple of
  // seconds, a route once a flight. A viewer joining late gets the retained copy of each.
  const routeTopicFor = (id) => topicFor(id) + '/route';

  // --- public share -------------------------------------------------------------------
  // Asked for: a share every NavAid user can see, beside the private link. Off unless the
  // pilot ticks it (the Share dialog), and the private link is unchanged by it.
  //
  // PUBLIC means public: the relay is a public broker and these packets are NOT encrypted --
  // anyone on it reads the identifier, position, altitude and speed. They are SIGNED with the
  // share's own signing key and carry its public key, and a viewer holds each public id to the
  // first key it saw (the same rule as the private viewer): nobody else can move this aircraft
  // on everyone's map. Anyone can publish an aircraft of their own -- as on any public feed.
  //
  // One retained packet per public id, cleared on Stop. A share that ends without its Stop
  // (a crash, a dead phone) leaves its last packet retained; viewers age it out by its stamp.
  const PUBLIC_PREF = 'navaid.followMePublic';
  const PUBLIC_ID_KEY = 'navaid.followMePublicId';
  const publicTopicFor = (id) => 'navaid/public/v1/' + id;
  const PUBLIC_WILDCARD = 'navaid/public/v1/+';
  const publicFeatureOn = () => typeof tune !== 'function' || tune('featureFollowMePublic') !== false;
  function followMePublicOn() {
    try { return publicFeatureOn() && localStorage.getItem(PUBLIC_PREF) === '1'; } catch (e) { return false; }
  }
  // The public id IS the signing key's fingerprint: the first 16 bytes of the SHA-256 of the
  // public key, base64url. A viewer checks every packet's key against its id, so a packet for
  // this aircraft signed by anyone else is refused -- always, not only by viewers who happened
  // to see the real key first. (Trusting the first key seen was not enough: the relay keeps
  // only the LAST retained packet per id, so a forger's could be the first one a newcomer saw.)
  // Unrelated to the private link's topic, so the public feed says nothing about that one.
  async function publicIdForKey(pkB64) {
    if (typeof pkB64 !== 'string' || !pkB64 || !(crypto && crypto.subtle)) return null;
    const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(pkB64)));
    return b64url.from(d.subarray(0, 16));
  }
  // This device's public id for the share running now (null when not sharing). Remembered so
  // the layer can leave out this device's own aircraft.
  let ownPublicId = null;
  // This device's public ids, newest first (a new link is a new key and so a new id). A share
  // that ended without its Stop leaves its last packet on the relay under the OLD id, and this
  // device's own layer must not draw it as someone else.
  // Read once and kept: the layer asks on every packet from every aircraft. Written only here
  // (publicIdFor), and another tab's write reaches this one through the storage event.
  let ownIdsCache = null;
  function ownPublicIds() {
    if (ownIdsCache) return ownIdsCache;
    try {
      const raw = localStorage.getItem(PUBLIC_ID_KEY);
      const list = !raw ? [] : raw[0] === '[' ? JSON.parse(raw) : [raw];
      ownIdsCache = Array.isArray(list) ? list.filter(x => typeof x === 'string') : [];
    } catch (e) { ownIdsCache = []; }
    return ownIdsCache;
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', (e) => { if (!e || e.key === PUBLIC_ID_KEY || e.key === null) ownIdsCache = null; });
  }
  function followMePublicId() {
    return ownPublicId || ownPublicIds()[0] || null;
  }
  async function publicIdFor(s) {
    if (!s) return null;
    if (!s.publicId) s.publicId = await publicIdForKey(s.verifyB64);
    if (s.publicId) {
      ownPublicId = s.publicId;
      const list = [s.publicId].concat(ownPublicIds().filter(x => x !== s.publicId)).slice(0, 8);
      ownIdsCache = list;
      try { localStorage.setItem(PUBLIC_ID_KEY, JSON.stringify(list)); } catch (e) { /* private mode */ }
    }
    return s.publicId;
  }
  function followMeSetPublic(on) {
    const was = followMePublicOn();
    try { localStorage.setItem(PUBLIC_PREF, on ? '1' : '0'); } catch (e) { /* private mode */ }
    // Switched off during a share: take the aircraft off everyone's map now.
    if (was && !on) clearPublic(session);
    if (typeof window.refreshPublicPilotsFeature === 'function') window.refreshPublicPilotsFeature();
  }
  function clearPublic(s) {
    const id = s && s.publicId;
    if (!s || !s.client || !s.client.ready || !id) return false;
    try { s.client.publish(publicTopicFor(id), new Uint8Array(0), { retain: true, qos: 0 }); return true; }
    catch (e) { return false; }
  }
  async function publicPacket(s, pos) {
    if (!s || !s.signKey || !s.verifyB64 || !canSign()) return null;
    const obj = Object.assign({ v: 1, pk: s.verifyB64 }, pos);
    const sig = new Uint8Array(await crypto.subtle.sign(SIGN_PARAMS, s.signKey, signedBytes(obj)));
    return new TextEncoder().encode(JSON.stringify(Object.assign({}, obj, { sig: b64url.from(sig) })));
  }
  const routeSharingOn = () => typeof tune !== 'function' || tune('featureFollowMeRoute') !== false;

  // How old a fix has to be before the viewer stops calling it live. Not a guess about the
  // aeroplane -- a statement about what we know.
  function followMeAge(atMs, nowMs) {
    const now = Number.isFinite(nowMs) ? nowMs : Date.now();
    if (!Number.isFinite(atMs)) return null;
    return Math.max(0, Math.round((now - atMs) / 1000));
  }
  // How old the last fix is, in the VIEWER's clock rather than the publisher's.
  //
  // The packet is stamped by the aeroplane and read by a device whose clock is its own. Two
  // phones minutes apart -- one on a network clock, one set by hand -- turned a live feed into
  // "not moving, the feed has stopped" (viewer behind) or hid a genuinely dead feed behind an
  // age that never grew (viewer ahead). Worse, a viewer more than five minutes slow rejected
  // every packet as impossibly-future and drew nothing at all.
  //
  // A LIVE packet (not the relay's retained copy) crosses in milliseconds, so the difference
  // between its stamp and its arrival IS the clock offset. Transit only ever makes a stamp
  // look OLDER (stamp - arrival smaller), so the LARGEST offset seen is the best estimate --
  // a packet held back minutes in a backgrounded tab must not drag it down, or a dead feed
  // would read as live for those minutes. A retained packet says nothing about it -- its age
  // is exactly the unknown -- so the correction stays at zero until a live fix arrives.
  function followMeSkew(state) {
    return (state && Number.isFinite(state.skew)) ? state.skew : 0;
  }
  function followMeFixAge(state) {
    if (!state || !Number.isFinite(state.at)) return null;
    return followMeAge(state.at - followMeSkew(state));
  }

  // --- publishing -----------------------------------------------------------
  // One session = one random topic and one random key, made when the pilot starts sharing
  // and thrown away when they stop. Nothing is stored: a link that outlives the flight is a
  // link that tracks you next week, and the only way to be sure it cannot is to have no
  // way to resume it.
  let session = null;
  let startFailure = null;

  // The aircraft's code -- 4X-CDE, or whatever the pilot types. It is a LABEL, not an
  // identity: nothing checks it, and a pilot can type any registration they like. That is
  // the honest position for a feature with no accounts, and the viewer is worded to match.
  // Required, though: an instructor following three students needs to know which dot is
  // which, and an unnamed aeroplane on a shared link is a puzzle rather than information.
  const CODE_KEY = 'navaid.followMeCode';
  function followMeCode() {
    try { return (localStorage.getItem(CODE_KEY) || '').trim(); } catch (e) { return ''; }
  }
  function followMeSetCode(code) {
    // Every space goes, not just the ends. A phone keyboard with autocorrect on adds one
    // after the word it just completed -- so "4X-CDE" arrives as "4X-CDE " and, when the
    // pilot keeps typing, as "4X- CDE". Trimming the ends left the inner one, and the
    // identifier that went out on the link was not the one that was typed.
    const clean = String(code || '').replace(/\s+/g, '').toUpperCase().slice(0, 12);
    try { localStorage.setItem(CODE_KEY, clean); } catch (e) { /* storage unavailable */ }
    return clean;
  }

  // --- the session that survives a restart -----------------------------------
  // A phone dies mid-flight -- the app is force-quit, Android reclaims it, the battery goes
  // -- and the pilot starts it again. Without this the link everyone already has is dead,
  // and nobody re-shares a link at 2000 feet. So the topic and key are kept on the device.
  //
  // ONLY on the device: they are a capability to watch this aeroplane, not a preference, so
  // they are never synced to Drive (settings-sync-allowlist.spec.js holds this). And by
  // default they expire: a link that outlives the flight it was shared for is a link that
  // tracks you next week.
  const SESSION_KEY = 'navaid.followMeSession';
  const resumeMs = () => Math.max(1, Number(tune('followMeResumeHr', 12)) || 12) * 3600000;
  const persistLink = () => tune('featureFollowMePersist', false) === true;

  function checkedSession() {
    let text;
    try {
      text = localStorage.getItem(SESSION_KEY);
    } catch (e) {
      return { ok: false, value: null };
    }
    if (!text) return { ok: true, value: null };
    try {
      const raw = JSON.parse(text);
      if (!raw || !raw.id || !raw.k || !raw.reg) return { ok: true, value: null };
      // A key of the wrong size is a key from a broken write, not a session.
      if (b64url.to(raw.k).length !== 32) return { ok: true, value: null };
      raw.seq = Number.isSafeInteger(raw.seq) && raw.seq >= 0 ? raw.seq : 0;
      raw.pendingStop = raw.pendingStop === true;
      raw.on = raw.on === true;
      return { ok: true, value: raw };
    } catch (e) {
      // The store was readable. Malformed data cannot authorize a resume.
      return { ok: true, value: null };
    }
  }
  function rawSession() { return checkedSession().value; }
  function storedSession() {
    const raw = rawSession();
    try {
      if (!raw) return null;
      // A pending Stop owns the capability until it can clear the broker. Expiry must not
      // make that cleanup impossible; it is never eligible for ordinary sharing reuse.
      if (raw.pendingStop) return raw;
      if (!persistLink() && !(Date.now() - Number(raw.at) < resumeMs())) return null;
      return raw;
    } catch (e) {
      return null;                                  // storage off, or something not ours
    }
  }
  function saveSession(o) {
    try {
      localStorage.setItem(SESSION_KEY, JSON.stringify(o));
      return true;
    } catch (e) {
      return false;
    }
  }
  function clearSession() {
    try {
      localStorage.removeItem(SESSION_KEY);
      return localStorage.getItem(SESSION_KEY) === null;
    } catch (e) {
      return false;
    }
  }

  function refreshSessionControls() {
    if (typeof window.refreshFollowMeControl === 'function') window.refreshFollowMeControl();
    if (typeof window.refreshFollowMeMapControl === 'function') window.refreshFollowMeMapControl();
  }

  function sessionRecord(s, on, pendingStop) {
    return {
      id: s.id, k: s.rawKeyB64, reg: s.reg, at: s.lastActiveAt,
      seq: s.seq, on: on === true, pendingStop: pendingStop === true,
      // The write capability for this topic. It stays here -- device-local, never synced,
      // never in the link -- and a new link mints a new one.
      sk: s.signJwk || null, v: s.verifyB64 || '',
    };
  }

  function sessionAuthorized(s) {
    const checked = checkedSession();
    const stored = checked.value;
    return !!(s && stored && stored.on && !stored.pendingStop &&
      stored.id === s.id && stored.k === s.rawKeyB64);
  }

  function withFollowMeLock(action) {
    const locks = navigator.locks;
    if (locks && typeof locks.request === 'function') {
      return locks.request('navaid-follow-me-session', { mode: 'exclusive' }, action);
    }
    // Older embedded WebViews have no Web Locks. The shared-storage checks still fence
    // ordinary event ordering there; current browser and native runtimes take the lock.
    return Promise.resolve().then(action);
  }

  function withFollowMePublishLock(action) {
    const locks = navigator.locks;
    if (locks && typeof locks.request === 'function') {
      return locks.request('navaid-follow-me-publish', { mode: 'exclusive' }, action);
    }
    // The lifecycle authorization checks still prevent post-Stop sends. Web Locks add the
    // cross-tab ordering guarantee on every currently supported browser/native runtime.
    return Promise.resolve().then(action);
  }

  // How long a stop may wait on the relay before it stops here instead. Armed wherever a
  // stopPromise is created -- pressing Stop, and the boot that finds a stop half-finished --
  // because the half-finished one is the state a stuck device is already IN, and a bound that
  // only covers the button would never reach it.
  function armStopDeadline(s) {
    if (!s) return;
    clearTimeout(s.stopDeadlineTimer);
    s.stopDeadlineTimer = setTimeout(() => {
      if (session !== s || s.status !== 'stopping') return;
      s.forcedStop = true;
      finishStop(s);
    }, Math.max(1, Number(tune('followMeStopMaxSec')) || 25) * 1000);
  }

  function relinquishPublisher(s) {
    if (!s || session !== s) return;
    s.status = 'stopping';
    clearInterval(s.heartbeatTimer);
    clearTimeout(s.stopDeadlineTimer);
    clearTimeout(s.clearAckTimer);
    clearTimeout(s.revocationRetryTimer);
    s.client.close();
    if (s.resolveConnected) s.resolveConnected(false);
    if (s.resolveStop) s.resolveStop({ pending: true });
    session = null;
    refreshSessionControls();
  }

  function finishStop(s) {
    if (!s || session !== s) return;
    clearTimeout(s.stopDeadlineTimer);
    clearTimeout(s.clearAckTimer);
    clearTimeout(s.revocationRetryTimer);
    s.client.close();
    if (s.resolveConnected) s.resolveConnected(false);
    // The lifecycle lock is held until this acknowledgement resolves stopPromise. Re-check
    // identity anyway: a stale cleaner must never erase or deactivate a replacement session.
    const checked = checkedSession();
    const stored = checked.value;
    const ownsPending = !!(stored && stored.pendingStop && !stored.on &&
      stored.id === s.id && stored.k === s.rawKeyB64);
    const sameCapability = !!(stored && stored.id === s.id && stored.k === s.rawKeyB64);
    let durable = checked.ok;
    if (ownsPending) {
      durable = persistLink()
        ? (saveSession(sessionRecord(s, false, false)) || clearSession())
        : clearSession();
    } else if (sameCapability && stored.on) {
      // The pending-state write failed. Removing the old active consent is the safe fallback.
      durable = clearSession();
    }
    if (!durable) {
      // The broker deletion is acknowledged, but Stop is not complete until a reload also
      // sees consent revoked. Keep the owner and retry the durable local revocation.
      s.clearPacketId = null;
      s.revocationRetryTimer = setTimeout(() => finishStop(s), 1000);
      return;
    }
    clearInterval(s.heartbeatTimer);
    session = null;
    refreshSessionControls();
    if (s.resolveStop) s.resolveStop({ pending: false, forced: !!s.forcedStop });
  }

  function clearRetainedAndFinish(s) {
    if (!s || session !== s || !s.client.ready || s.clearPacketId) return false;
    let packetId = null;
    try {
      // The plan goes with the position: a link that no longer says where the aeroplane is
      // must not still hand out where it was going.
      try { s.client.publish(routeTopicFor(s.id), new Uint8Array(0), { retain: true, qos: 0 }); }
      catch (e) { /* the position tombstone below is the one that gates the stop */ }
      // Off everyone's map too, if this share was ever on it (the box may have been unticked
      // since, on another tab); a share that never went public sends nothing more.
      if (s.publicSent || followMePublicOn()) clearPublic(s);
      packetId = s.client.publish(
        topicFor(s.id), new Uint8Array(0), { retain: true, qos: 1 });
    } catch (e) { packetId = null; }
    if (!Number.isInteger(packetId) || packetId < 1) return false;
    s.clearPacketId = packetId;
    clearTimeout(s.clearAckTimer);
    s.clearAckTimer = setTimeout(() => {
      if (session !== s || s.status !== 'stopping' || s.clearPacketId !== packetId) return;
      // A silent broker is not confirmation. Closing forces the reconnect path to retry.
      s.clearPacketId = null;
      try { s.client.ws.close(); } catch (e) { /* onclose/reconnect handles it */ }
    }, 10000);
    return true;
  }

  async function openPublisher(raw, reg, pendingStop) {
    const id = raw.id;
    const rawKey = b64url.to(raw.k);
    const key = await importKey(rawKey);
    // Resumed from storage, or minted by followMeStart. A session from before signing exists
    // carries neither, and publishes unsigned exactly as it did -- the links people are
    // holding for it have no public key to verify against.
    const signKey = raw.sk ? await importSigningKey(raw.sk) : null;
    const client = mqttConnect(brokerUrl(), {
      clientId: 'navaid-pub-' + id.slice(0, 8),
      will: { topic: topicFor(id), payload: new Uint8Array(0), retain: true },
    });
    const s = {
      id, key, client, reg, rawKeyB64: raw.k, lastActiveAt: Number(raw.at) || Date.now(),
      signKey, signJwk: raw.sk || null, verifyB64: raw.v || '',
      seq: Number.isSafeInteger(raw.seq) ? raw.seq : 0,
      lastSentAt: 0, status: pendingStop ? 'stopping' : 'connecting', everConnected: false,
      resolveStop: null, stopPromise: null, clearPacketId: null, clearAckTimer: 0,
      stopDeadlineTimer: 0, forcedStop: false, lastRouteText: '',
      revocationRetryTimer: 0,
      heartbeatTimer: 0,
      resolveConnected: null, connectedPromise: null,
      // The public half rides in the fragment beside the key, so it reaches a viewer without
      // ever reaching the relay -- and a viewer verifies against the key from ITS OWN link,
      // never one offered inside a packet, which a forger would simply supply.
      link: publicAppUrl() + '?follow=' + id + '#k=' + raw.k
        + (raw.v ? '&v=' + raw.v : ''),
    };
    if (pendingStop) {
      s.stopPromise = new Promise(resolve => { s.resolveStop = resolve; });
      armStopDeadline(s);
    }
    s.connectedPromise = new Promise(resolve => { s.resolveConnected = resolve; });
    session = s;
    armHeartbeat(s);
    client.onOpen = () => {
      if (session !== s) return;
      s.everConnected = true;
      if (s.status === 'stopping') {
        clearRetainedAndFinish(s);
        return;
      }
      s.status = 'connected';
      // A viewer who opens the link before the aeroplane moves should still see the plan.
      publishRoute(true).catch(() => { /* the next route change retries */ });
      if (s.resolveConnected) {
        s.resolveConnected(true);
        s.resolveConnected = null;
      }
      refreshSessionControls();
    };
    client.onClose = () => {
      if (session !== s) return;
      clearTimeout(s.clearAckTimer);
      s.clearPacketId = null;
      if (s.status === 'stopping') return;
      s.status = s.everConnected ? 'reconnecting' : 'connecting';
      refreshSessionControls();
    };
    client.onPublishAck = (packetId) => {
      if (session === s && s.status === 'stopping' && packetId === s.clearPacketId) {
        clearTimeout(s.clearAckTimer);
        finishStop(s);
      }
    };
    refreshSessionControls();
    return s;
  }

  async function followMeStart(code) {
    startFailure = null;
    // One aeroplane per page. A page opened on someone else's link is watching THEM, and a
    // page that is both watching and sharing has two aircraft on it, two banners, and a
    // Follow-me control that means two different things. The way to share is to leave the
    // watch -- which is what the button offers to do.
    if (viewer && !shareWhileViewing()) { startFailure = 'viewing'; return null; }
    if (session && sessionAuthorized(session)) {
      return session.status === 'stopping' ? null : session.link;
    }
    if (session) relinquishPublisher(session);
    // Refuse rather than share an anonymous dot.
    // An identifier given (even an empty one) is the one meant: an emptied field used to fall
    // back to the stored name, sharing under a name the pilot had just deleted. Only no
    // argument at all means "the stored one". An empty one is refused and never stored.
    const want = typeof code === 'string' ? code : followMeCode();
    if (!String(want || '').replace(/\s+/g, '')) { startFailure = 'code'; return null; }
    const reg = followMeSetCode(want);
    return withFollowMeLock(async () => {
      if (session && sessionAuthorized(session)) {
        return session.status === 'stopping' ? null : session.link;
      }
      if (session) relinquishPublisher(session);
      // Re-read only after acquiring the device-wide lifecycle lock. Stop may have changed
      // consent while WebCrypto or another tab delayed this Start request.
      const prev = storedSession();
      if (prev && prev.pendingStop) return null;
      // One link per DEVICE by default, not per identifier. The identifier is a label for
      // whoever opens the link -- nothing verifies it, and a pilot renaming the aeroplane,
      // fixing a typo or flying a different one is not asking for a new link to hand round.
      // So the topic and key follow the device, and the name typed now is simply the name it
      // goes out under.
      //
      // The cost, stated plainly: a link shared under one identifier keeps working when the
      // next flight goes out under another. `New link` is what breaks that.
      //
      // A fleet that wants the opposite -- so a machine's followers cannot be carried to the
      // next machine by the phone that shared it -- turns followMeLinkPerName on, and a
      // different name mints a new topic and key again. That is all it does: one session is
      // stored per device, so it prevents inheritance rather than remembering a link per
      // aeroplane, and returning to an earlier name mints a third link.
      const perName = tune('followMeLinkPerName') === true;
      const reuse = !!prev && (!perName || prev.reg === reg);
      const id = reuse ? prev.id : b64url.from(randomBytes(16));
      const rawKeyB64 = reuse ? prev.k : b64url.from(randomBytes(32));
      // The signing pair belongs to the link: reusing the link keeps it, so the followers
      // already holding that link keep verifying, and `New link` mints both together.
      let sk = reuse ? (prev.sk || null) : null;
      let v = reuse ? (prev.v || '') : '';
      if (!sk && canSign()) {
        try {
          const pair = await newSigningKeys();
          sk = pair.privateJwk;
          v = pair.publicB64;
        } catch (e) { sk = null; v = ''; }   // no signing here: publish as before
      }
      const s = await openPublisher({
        id, k: rawKeyB64, at: Date.now(), seq: reuse ? prev.seq : 0, sk, v,
      }, reg, false);
      // `on` is the consent a restart reads back. Persist it inside the same lock as Stop.
      if (!saveSession(sessionRecord(s, true, false))) {
        startFailure = 'storage';
        relinquishPublisher(s);
        return null;
      }
      return s.link;
    });
  }
  function followMeStop() {
    if (!session) return Promise.resolve({ pending: false });
    const s = session;
    if (s.status === 'stopping') return s.stopPromise || Promise.resolve({ pending: true });
    // Clear the retained position before going: a zero-length retained payload is how MQTT
    // says "there is no last known value here". Without it the broker would hand the pilot's
    // final position to anyone opening the link days later, which is the opposite of a link
    // that dies when you stop sharing.
    s.status = 'stopping';
    s.stopPromise = new Promise(resolve => { s.resolveStop = resolve; });
    // Stopping waits for the relay to acknowledge the tombstone, and a relay that never
    // answers -- no signal, a broker down, a captive wifi -- left the button reading
    // "Stopping sharing…" for ever, disabled, with no way to press it again. Reported from
    // the phone: stop sharing is stuck, and the control above the lock does nothing (it is
    // the same button, refusing because the status was still 'stopping').
    //
    // The wait is bounded now. When it runs out, sharing stops HERE: consent is revoked on
    // this device, the publisher closes and nothing more goes out. What cannot be promised
    // is the retained position already on the relay, so the caller is told the stop was
    // forced and says so rather than claiming the link is dead.
    armStopDeadline(s);
    refreshSessionControls();
    broadcastRevocation(s);
    // Serialize the consent change and tombstone behind any publish already at its final
    // send boundary. Other tabs then see pendingStop before they can enter that boundary.
    withFollowMeLock(async () => {
      if (session !== s) return;
      if (!saveSession(sessionRecord(s, false, true))) clearSession();
      // If disconnected, mqttConnect keeps retrying. Its next CONNACK runs the same clear.
      clearRetainedAndFinish(s);
      // Keep the origin-wide lifecycle lock through PUBACK. Only one tab may own cleanup;
      // another pending-resume waits, re-reads storage, and sees that the work is finished.
      await s.stopPromise;
    }).catch(() => { /* keep stopping; a later reconnect/storage event can retry */ });
    return s.stopPromise;
  }

  // Throw the stored link away and, if sharing, come back on a fresh one. The escape hatch
  // for a persistent link that has been passed further than the pilot meant it to go.
  async function followMeNewLink() {
    const reg = followMeCode();
    const wasSharing = !!session;
    if (wasSharing) await followMeStop();
    clearSession();
    return wasSharing ? followMeStart(reg) : null;
  }

  // Called on boot. Resumes only what this device was already doing: a stored session marked
  // `on`, inside its window. Anything else -- a deliberate stop, an expired link, a device
  // that never shared -- starts nothing.
  async function followMeResume(options) {
    if (session) return null;
    const prev = storedSession();
    if (!prev) return null;
    // Opened on someone else's link: finish any half-done stop below, but never bring this
    // device's own sharing back up on a page that is about to watch.
    const asViewer = !!followMeLinkParams();
    if (asViewer && !prev.pendingStop && !shareWhileViewing()) return null;
    if (prev.pendingStop) {
      await withFollowMeLock(async () => {
        const current = rawSession();
        if (!current || !current.pendingStop || current.on ||
            current.id !== prev.id || current.k !== prev.k) return;
        const cleaner = await openPublisher(current, current.reg, true);
        await cleaner.stopPromise;
      });
      return null;
    }
    // Boot must not reconnect a publisher that has nothing to publish. Keep the stored
    // capability so turning Location/recording/simulator on and pressing Follow Me can
    // reuse the same link; pending retained-message cleanup above remains unconditional.
    if (options && options.resumeSharing === false) return null;
    if (prev.on !== true) return null;
    const link = await followMeStart(prev.reg);
    const s = session;
    if (!link || !s) return null;
    const connected = s.status === 'connected' ? true : await s.connectedPromise;
    return connected ? link : null;
  }
  // The pilot's own way out of a stop that is waiting on a relay that is not answering. Same
  // ending as the deadline, asked for rather than waited for: consent revoked here, publisher
  // closed, and the retained position on the relay left unclaimed.
  function followMeForceStop() {
    const s = session;
    if (!s || s.status !== 'stopping') return Promise.resolve({ pending: false, forced: false });
    s.forcedStop = true;
    const done = s.stopPromise || Promise.resolve({ pending: false, forced: true });
    finishStop(s);
    return done;
  }

  function followMeSharing() { return !!session && session.status !== 'stopping'; }
  // The public-pilots layer follows sharing (it shows others only while this device shares
  // publicly): look again whenever sharing may have started or stopped.
  // Sharing alone counts too: a pilot who chose See others during a public share sees everyone
  // until that share ends, and its end has to be noticed though the share was not public then.
  // Seeded with the state now, so the first tick is not a change: it used to be, and a refresh
  // with nothing switched on stops the pilots layer -- taking away a pilot drawn in the first two
  // seconds (the page's load handler has already applied the same state).
  let lastPublicSharing = String(followMeSharing()) + followMePublicOn();
  setInterval(() => {
    const now = String(followMeSharing()) + followMePublicOn();
    // A share started and ended between two ticks reads the same as before, so the state alone
    // misses it: a pilots layer still running with nothing allowing it is a change too.
    const P = window.NavAid && NavAid.publicPilots;
    const orphan = !!(P && P.running() && !P.allowed());
    if (now !== lastPublicSharing || orphan) {
      lastPublicSharing = now;
      if (typeof window.refreshPublicPilotsFeature === 'function') window.refreshPublicPilotsFeature();
    }
  }, 2000);
  function followMeStatus() { return session ? session.status : 'idle'; }

  // Called from the fix handler. Rate-limited: a public broker is a courtesy, and one
  // position a second is plenty to follow an aeroplane with.
  // The route as it stands, sealed with the same key. Retained, so it is waiting for whoever
  // opens the link an hour later, and re-sent when the plan changes -- a diversion agreed in
  // the air is exactly the thing a follower on the ground wants to see.
  //
  // Capped: a public relay is a courtesy, and a route past the cap is not published rather
  // than half-published. Nothing else stops working if it is refused.
  async function publishRoute(force) {
    const s = session;
    if (!s || s.status === 'stopping' || !routeSharingOn()) return false;
    if (!s.client.ready || !sessionAuthorized(s)) return false;
    if (typeof serializeRoute !== 'function' || typeof state === 'undefined') return false;
    const wps = (state && Array.isArray(state.waypoints)) ? state.waypoints : [];
    if (wps.length < 2) return false;                 // nothing that is a route yet
    let body;
    try { body = serializeRoute(); } catch (e) { return false; }
    const text = JSON.stringify(body);
    // Unchanged since the last send: the relay already has it, retained.
    if (!force && text === s.lastRouteText) return false;
    const envelope = {
      from: (wps[0] && wps[0].name) || '',
      to: (wps[wps.length - 1] && wps[wps.length - 1].name) || '',
      t: Date.now(),
    };
    const format = canDeflate() ? routeZipFormat() : '';
    if (format) {
      try {
        envelope.gz = b64url.from(await deflateText(text, format));
        envelope.zf = format;                      // say which, rather than let a reader guess
      } catch (e) { delete envelope.gz; delete envelope.zf; envelope.route = body; }
    } else {
      envelope.route = body;
    }
    // The cap is about what the relay has to hold, so it is measured on what is actually
    // sent. A plan too big to publish is not published at all rather than half-published,
    // and nothing else about the share stops working.
    const maxKb = Math.max(1, Number(tune('followMeRouteMaxKb')) || 64);
    const wire = envelope.gz ? envelope.gz.length : text.length;
    if (wire > maxKb * 1024) return false;
    s.lastRouteText = text;
    const payload = await seal(s.key, envelope, s.signKey);
    if (session !== s || s.status === 'stopping' || !s.client.ready) return false;
    try { s.client.publish(routeTopicFor(s.id), payload, { retain: true, qos: 0 }); }
    catch (e) { return false; }
    return true;
  }

  // Called wherever the route is persisted: one debounce, so dragging a waypoint does not
  // publish forty times.
  let routePublishTimer = 0;
  function followMeRouteChanged() {
    if (!session) return;
    clearTimeout(routePublishTimer);
    routePublishTimer = setTimeout(() => {
      publishRoute(false).catch(() => { /* the next change tries again */ });
    }, Math.max(0, Number(tune('followMeRouteDebounceMs')) || 1500));
  }

  // A packet with no position: "the aeroplane is still here, it just has nothing new to say".
  //
  // Publishing is fix-driven, so the feed goes quiet whenever fixes stop -- a phone in the bag,
  // an app the OS suspended, a spell of accuracy too poor to use. From the ground those look
  // exactly like a phone that died, and the follower cannot tell which they are watching. A
  // heartbeat separates them: the mark stays where it last was, honestly aged, and the banner
  // says the aircraft is still connected.
  //
  // Deliberately NOT retained. The retained packet on the relay is what a late joiner gets, and
  // a position-less one there would hand them an aeroplane with no position at all.
  // Sent only when nothing else has been: the publish gate below skips it if a real fix went
  // out inside the same window, so a flying aeroplane never sends one. The cadence has to sit
  // under the viewer's staleness threshold, or the banner would call the feed stopped in the
  // gaps between heartbeats.
  function heartbeatMs() {
    const v = Number(tune('followMeHeartbeatSec', 10));
    return (Number.isFinite(v) && v > 0 ? Math.max(2, v) : 10) * 1000;
  }
  function armHeartbeat(s) {
    clearInterval(s.heartbeatTimer);
    if (typeof tune === 'function' && tune('featureFollowMeHeartbeat') === false) return;
    s.heartbeatTimer = setInterval(() => {
      if (session !== s || s.status === 'stopping') return;
      if (Date.now() - s.lastSentAt < heartbeatMs()) return;   // a real fix already said it
      followMePublishHeartbeat().catch(() => { /* the next tick tries again */ });
    }, Math.max(1000, Math.round(heartbeatMs() / 2)));
  }
  async function followMePublishHeartbeat() {
    return followMePublish({ hb: true });
  }
  async function followMePublish(fix) {
    const heartbeat = !!(fix && fix.hb);
    if (!session || session.status === 'stopping' || !fix ||
        (!heartbeat && (!Number.isFinite(fix.lat) || !Number.isFinite(fix.lng)))) return false;
    const s = session;
    // localStorage is shared by same-origin tabs. A Stop or replacement session in another
    // tab revokes this publisher immediately, even before its storage event is delivered.
    if (!sessionAuthorized(s)) {
      relinquishPublisher(s);
      return false;
    }
    const every = Math.max(1, Number(tune('followMeRateSec', 2)) || 2) * 1000;
    const now = Date.now();
    if (now - s.lastSentAt < every) return false;
    s.lastSentAt = now;
    // Serialize the full publication across tabs so sequence order matches wire order. The
    // separate lifecycle lock is held only at the authorization boundaries, allowing Stop to
    // revoke a publication while WebCrypto is still working.
    return withFollowMePublishLock(async () => {
      const reserved = await withFollowMeLock(() => {
        if (session !== s || s.status === 'stopping' || !sessionAuthorized(s)) {
          if (session === s && s.status === 'stopping') return false;
          relinquishPublisher(s);
          return false;
        }
        const stored = rawSession();
        s.lastActiveAt = now;
        s.seq = Math.max(s.seq + 1, (stored ? stored.seq : 0) + 1, now);
        if (!saveSession(sessionRecord(s, true, false))) {
          relinquishPublisher(s);
          return false;
        }
        return true;
      });
      if (!reserved) return false;
      // Signed like any other packet: "still connected" is a claim about the aeroplane, and a
      // claim a follower acts on is one only the aeroplane may make.
      const payload = await seal(s.key, heartbeat ? {
        reg: s.reg,
        hb: 1,
        t: now,
        seq: s.seq,
      } : {
        // THE NUMBERS THE COCKPIT IS SHOWING, in the cockpit's own units, already rounded.
        //
        // The follower does no arithmetic on any of them. Every conversion the viewer used to
        // do was a way for the two screens to disagree about one aeroplane: metres rounded back
        // into feet came out a foot or two off, and a magnetic heading computed from a true
        // track used whichever variation the FOLLOWER's config happened to carry. A unit
        // conversion is a calculation, and the aeroplane is the only one entitled to make it.
        //
        // Inside the envelope: the broker relays the label without being able to read it.
        reg: s.reg,
        lat: Math.round(fix.lat * 1e5) / 1e5,
        lng: Math.round(fix.lng * 1e5) / 1e5,
        af: Number.isFinite(fix.af) ? Math.round(fix.af) : null,     // feet, as displayed
        kt: Number.isFinite(fix.kt) ? Math.round(fix.kt) : null,     // knots, as displayed
        mh: Number.isFinite(fix.mh) ? Math.round(fix.mh) : null,     // magnetic, as displayed
        hc: fix.hc ? 1 : null,          // the heading is the compass, not a course made good
        // The one field that is NOT a readout: the aeroplane's true track, which the follower's
        // map needs as geometry to point the icon with -- and which it must keep true, because
        // the map it is drawn on can be rotated.
        trk: Number.isFinite(fix.trk) ? Math.round(fix.trk) : null,
        t: now,
        seq: s.seq,
      }, s.signKey);
      // The same fix on the public channel, when the pilot chose to be seen by everyone: the
      // identifier and the readouts a traffic picture needs, signed, not encrypted.
      const pub = !heartbeat && followMePublicOn() ? await publicPacket(s, {
        reg: s.reg,
        lat: Math.round(fix.lat * 1e5) / 1e5,
        lng: Math.round(fix.lng * 1e5) / 1e5,
        af: Number.isFinite(fix.af) ? Math.round(fix.af) : null,
        kt: Number.isFinite(fix.kt) ? Math.round(fix.kt) : null,
        mh: Number.isFinite(fix.mh) ? Math.round(fix.mh) : null,     // magnetic, as displayed
        trk: Number.isFinite(fix.trk) ? Math.round(fix.trk) : null,
        t: now,
      }).catch(() => null) : null;
      const pubId = pub ? await publicIdFor(s).catch(() => null) : null;
      // Avoid waiting behind a Stop that deliberately holds the lifecycle lock through
      // PUBACK. Shared storage provides the cross-tab revocation signal synchronously here.
      if (session !== s || s.status === 'stopping' || !sessionAuthorized(s)) {
        if (!(session === s && s.status === 'stopping')) relinquishPublisher(s);
        return false;
      }
      return withFollowMeLock(() => {
        if (session !== s || s.status === 'stopping' || !sessionAuthorized(s)) {
          if (!(session === s && s.status === 'stopping')) relinquishPublisher(s);
          return false;
        }
        // The final authorization and retained send do not yield. A later Stop tombstone
        // therefore cannot be followed by this older retained position.
        const sent = s.client.publish(topicFor(s.id), payload, { retain: !heartbeat });
        if (pub && pubId && followMePublicOn()) {
          try { s.client.publish(publicTopicFor(pubId), pub, { retain: true }); s.publicSent = true; } catch (e) { /* the private feed went */ }
        }
        return sent;
      });
    });
  }

  // --- watching -------------------------------------------------------------
  // ?follow=<id> with the key in the fragment. The viewer holds the LAST fix and how old it
  // is, and nothing else: there is no history to replay and pretending otherwise would
  // invent a track the aeroplane may not have flown.
  let watch = null;
  function followMeWatching() { return watch ? watch.state : null; }

  // The plan the pilot is flying, offered rather than applied. Loading it REPLACES the route
  // on this map, and a viewer may well be looking at their own -- so it is a question, asked
  // once per plan. Answering no means no for that plan: a reconnect re-delivers the same
  // retained packet, and a second identical question is how a prompt gets dismissed unread.
  let routeOffered = '';
  // A plan is only worth offering while there is an aeroplane flying it. The retained route
  // outlives the position on the relay -- a forced stop (the relay never acknowledged the
  // tombstone) leaves it there, and a viewer subscribing afterwards was asked to load the
  // route of a flight that had already ended. So the route waits here until a live position
  // has arrived, and is thrown away with the watch.
  let routePending = null;
  async function onRouteMessage(key, payload, verifyKey) {
    if (!payload || !payload.length) {            // cleared: the pilot stopped sharing
      routePending = null;
      return;
    }
    if (!routeSharingOn()) return;
    const msg = await open(key, payload, verifyKey);
    if (!msg) return;
    let route = msg.route || null;
    if (!route && msg.gz) {
      // A publisher that could compress and a viewer that cannot inflate: no offer, and the
      // position -- which is what the link is for -- carries on regardless.
      if (!canInflate()) return;
      // An older publisher sent no format at all, and everything it sent was gzip.
      const format = msg.zf === 'deflate-raw' ? 'deflate-raw' : 'gzip';
      try {
        const text = await inflateText(b64url.to(msg.gz), format);
        route = text ? JSON.parse(text) : null;
      } catch (e) { return; }
    }
    if (!route) return;
    if (typeof validateRoute === 'function' && validateRoute(route) !== null) return;
    const fingerprint = JSON.stringify(route);
    if (fingerprint === routeOffered) return;
    const named = [msg.from, msg.to].filter(Boolean).join(' \u2192 ');
    routePending = { route, fingerprint, named };
    await offerPendingRoute();
  }

  // True while the link is showing an aeroplane that is actually moving -- the same test the
  // banner uses to call a feed stale. A route offered against a stale fix is a question about
  // a flight that is over.
  function followMeFixIsLive() {
    if (!watch || !watch.state || !watch.state.fix) return false;
    const age = followMeFixAge(watch.state);
    return age !== null && age <= followMeStaleSec();
  }

  // The route on the viewer's own map, compared the way a pilot would: the same waypoints,
  // in the same order, in the same places. A route that is already loaded is not a question.
  function sameAsCurrentRoute(route) {
    const mine = (typeof state === 'object' && state && Array.isArray(state.waypoints))
      ? state.waypoints : null;
    const theirs = route && Array.isArray(route.waypoints) ? route.waypoints : null;
    if (!mine || !theirs || !mine.length || mine.length !== theirs.length) return false;
    return mine.every((w, i) => {
      const o = theirs[i];
      return o && (w.name || '') === (o.name || '')
        && Math.abs(w.lat - o.lat) < 1e-6 && Math.abs(w.lng - o.lng) < 1e-6;
    });
  }

  // `routeOffered` lives in memory, so a reload asked about the same retained plan all over
  // again -- reported: refreshing the page asks whether to load the route that is already
  // loaded. Being already loaded is answered above; an answer of NO has to survive the
  // reload too, or the question is back on the next refresh. A digest rather than the plan
  // itself: this is a per-tab note that the question was asked, not a copy of the route.
  const ROUTE_ASKED_KEY = 'navaid.followRouteAsked';
  function routeDigest(id, fingerprint) {
    let h = 0x811c9dc5;
    const s = id + '|' + fingerprint;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return id.slice(0, 8) + ':' + h.toString(36) + ':' + s.length;
  }
  function routeAsked(digest) {
    try { return sessionStorage.getItem(ROUTE_ASKED_KEY) === digest; } catch (e) { return false; }
  }
  function noteRouteAsked(digest) {
    try { sessionStorage.setItem(ROUTE_ASKED_KEY, digest); } catch (e) { /* no storage */ }
  }

  async function offerPendingRoute() {
    const p = routePending;
    if (!p || !followMeFixIsLive()) return;
    if (p.fingerprint === routeOffered) { routePending = null; return; }
    routeOffered = p.fingerprint;
    routePending = null;
    // Already flying it: the answer would change nothing on this map.
    if (sameAsCurrentRoute(p.route)) return;
    const digest = routeDigest(watch && watch.state ? watch.state.id : '', p.fingerprint);
    if (routeAsked(digest)) return;
    noteRouteAsked(digest);          // before the question, so a reload mid-answer is quiet
    const S2 = window.S || {};
    const ask = S2.followMeRouteOffer
      ? S2.followMeRouteOffer(p.named)
      : ('The pilot is sharing a route' + (p.named ? ' (' + p.named + ')' : '')
         + '. Load it? This replaces the route on your map.');
    // No way to ask means no answer, and no answer means the viewer's own route stays exactly
    // as it is -- the opposite default to the share button, where the pilot pressing it IS
    // the answer.
    let take = false;
    try {
      take = typeof window.askYesNo === 'function'
        ? await window.askYesNo(S2.followMeAskTitle || 'Follow me', ask, S2.followMeRouteLoad || S2.ok || 'Load')
        : confirm(ask);
    } catch (e) { take = false; }
    if (!take) return;
    if (typeof applyRouteData !== 'function') return;
    applyRouteData(p.route);
    if (typeof draw === 'function') draw();
    if (typeof showToast === 'function') {
      showToast(S2.followMeRouteLoaded || 'Route loaded from the pilot you are following.');
    }
  }

  async function followMeWatch(id, rawKeyB64, opts, verifyB64) {
    // A link that carries a public key gets every packet verified against it -- a follower
    // can read this aeroplane, and cannot publish one. A link without it is from before
    // signing existed and is read the way it always was, unless the gist says otherwise.
    // The key this device already saw for this aeroplane wins over the link's: a link that
    // dropped the key cannot make this viewer stop checking, and a link carrying a DIFFERENT
    // one -- anyone holding the link could make one -- cannot swap in a key of its own and
    // have forged positions accepted. Such a link is refused, and said so.
    const known = rememberedVerifyKey(id);
    const linkB64 = safeB64(verifyB64);
    if (known && linkB64 && linkB64 !== known) {
      const S2 = window.S || {};
      if (typeof window.showToast === 'function') {
        window.showToast(S2.followMeKeyMismatch || 'Follow me: this link does not match the aeroplane this'
          + ' device already follows (a different signing key). It was not opened. Ask the pilot for a new link.',
          { warn: true });
      }
      return null;
    }
    if (watch) followMeUnwatch();
    const key = await importKey(b64url.to(rawKeyB64));
    const useB64 = known || linkB64;
    const verifyKey = useB64 ? await importVerifyKey(useB64) : null;
    if (verifyKey) rememberVerifyKey(id, useB64);
    const state = { id, fix: null, at: null, skew: null, aliveAt: null, connected: false,
                    lastOrder: -1, verified: !!verifyKey };
    const client = mqttConnect(brokerUrl(), Object.assign(
      { clientId: 'navaid-sub-' + id.slice(0, 8) }, opts || {}));
    client.onOpen = () => {
      state.connected = true;
      client.subscribe(topicFor(id));
      if (routeSharingOn()) client.subscribe(routeTopicFor(id));
    };
    client.onClose = () => { state.connected = false; };
    client.onMessage = async (topic, payload, retained) => {
      if (topic === routeTopicFor(id)) { await onRouteMessage(key, payload, verifyKey); return; }
      if (topic !== topicFor(id)) return;
      if (!payload || !payload.length) return;   // the cleared retained value: sharing stopped
      const msg = await open(key, payload, verifyKey);
      if (!msg) return;                       // not ours, or the wrong key
      const now = Date.now();
      // `seq` was added after the first Follow Me release. During a rolling cache update,
      // an older publisher can still send timestamp-only packets to a newer viewer. Its
      // millisecond timestamp is monotonic enough for that compatibility window and still
      // prevents an older retained packet replacing a newer one.
      const order = msg.seq == null ? msg.t : msg.seq;
      // A live packet is the clock comparison: it left the aeroplane milliseconds ago, so its
      // stamp minus its arrival is how far the two devices disagree. Largest wins -- transit
      // only ever subtracts from it, so a delayed packet reads low -- and it is learnt BEFORE
      // the sanity check below, so a viewer whose own clock is wrong is corrected rather than
      // left staring at an empty map.
      if (!retained && Number.isFinite(msg.t)) {
        const offset = msg.t - now;
        state.skew = Number.isFinite(state.skew) ? Math.max(state.skew, offset) : offset;
      }
      const alive = msg.hb === 1;
      if ((!alive && (!Number.isFinite(msg.lat) || msg.lat < -90 || msg.lat > 90 ||
                      !Number.isFinite(msg.lng) || msg.lng < -180 || msg.lng > 180)) ||
          !Number.isFinite(msg.t) || msg.t <= 0 ||
          msg.t - followMeSkew(state) > now + 300000 ||
          !Number.isSafeInteger(order) || order < 0 || order <= state.lastOrder) return;
      state.lastOrder = order;
      // A heartbeat says the aeroplane is still there and nothing more. It must not become the
      // fix: the mark stays where it last really was, and goes on aging from when it was sent.
      state.aliveAt = msg.t;
      if (alive) { followMeViewerRefresh(); return; }
      state.fix = msg;
      state.at = msg.t;
      state.aliveAt = msg.t;
      // A route that arrived before any position -- the usual order, since both are retained
      // and the route topic is the smaller one -- gets asked about now that there is an
      // aeroplane to attach it to.
      if (routePending) offerPendingRoute();
      followMeViewerDraw();
      if (typeof window.scheduleDraw === 'function') window.scheduleDraw();
    };
    watch = { client, state };
    return state;
  }
  function followMeUnwatch() {
    routeOffered = '';
    routePending = null;
    if (!watch) return;
    watch.client.close();
    watch = null;
  }

  // --- the viewer -----------------------------------------------------------
  // Opening ?follow=<id>#k=<key> puts the app in watching mode: one aeroplane, drawn where it
  // last said it was, with how long ago that was ALWAYS on screen. The age is the point. A
  // phone at low level loses signal constantly, and a map that keeps drawing an aeroplane at
  // its last position without saying so is not showing you where it is -- it is showing you
  // where it was, in a way that looks identical.
  let viewer = null;
  let viewerBannerLayout = null;

  function followMeStaleSec() {
    const v = Number(tune('followMeStaleSec', 30));
    return Number.isFinite(v) && v > 0 ? v : 30;
  }

  function followMeViewerPlaceBanner(el) {
    if (!el || !el.isConnected) return;
    // Below whatever the app has put at the top of the chart. That used to be the floating
    // menu; on a phone with the deck it is the data strip, and the menu is not on screen at
    // all -- so the banner was placed against a toolbar of zero height and drawn under the
    // strip. Reported: the viewer info is hidden by the top bar.
    const gap = 8;
    const below = (sel) => {
      const el2 = document.querySelector(sel);
      if (!el2) return 0;
      const box = el2.getBoundingClientRect();
      return (box.height && el2.getClientRects().length) ? box.bottom : 0;
    };
    const top = Math.max(below('#toolbar'), below('#deck-strip'));
    const belowToolbar = top ? top + gap : gap;
    // An expanded phone menu can consume nearly the whole viewport. Keep the status on-screen
    // in that case; its lower stacking level lets the toolbar remain the usable surface.
    const maxTop = Math.max(gap, window.innerHeight - el.offsetHeight - gap);
    el.style.top = Math.round(Math.min(belowToolbar, maxTop)) + 'px';
  }

  function followMeViewerWatchBanner(el) {
    if (viewerBannerLayout) return;
    let frame = 0;
    const place = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => followMeViewerPlaceBanner(el));
    };
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(place) : null;
    if (observer) {
      observer.observe(el);
      // Both of the things it sits under: the menu changes height as sections open, and the
      // strip changes height with the language and with whether its second line has anything
      // to say.
      for (const sel of ['#toolbar', '#deck-strip']) {
        const watched = document.querySelector(sel);
        if (watched) observer.observe(watched);
      }
    }
    window.addEventListener('resize', place);
    if (window.visualViewport) window.visualViewport.addEventListener('resize', place);
    viewerBannerLayout = { observer, frame: () => frame, place };
    place();
  }

  function followMeViewerClearBannerLayout() {
    if (!viewerBannerLayout) return;
    if (viewerBannerLayout.observer) viewerBannerLayout.observer.disconnect();
    cancelAnimationFrame(viewerBannerLayout.frame());
    window.removeEventListener('resize', viewerBannerLayout.place);
    if (window.visualViewport) window.visualViewport.removeEventListener('resize', viewerBannerLayout.place);
    viewerBannerLayout = null;
  }

  function followMeViewerBanner() {
    let el = document.getElementById('follow-me-banner');
    if (el) {
      followMeViewerWatchBanner(el);
      return el;
    }
    el = document.createElement('div');
    el.id = 'follow-me-banner';
    el.className = 'follow-me-banner';
    document.body.appendChild(el);
    followMeViewerWatchBanner(el);
    return el;
  }

  function followMeViewerRefresh() {
    if (!viewer) return;
    const S = window.S || {};
    const el = followMeViewerBanner();
    const st = viewer.state;
    const age = followMeFixAge(st);
    const stale = age === null || age > followMeStaleSec();
    const reg = (st.fix && st.fix.reg) ? String(st.fix.reg) : '';
    // What a follower on the ground wants to know, in the units a pilot reads: altitude in
    // feet (the fix carries metres), speed in knots, track, and the position itself. Only
    // fields the aeroplane actually sent -- a missing altitude is left out rather than
    // rendered as zero, which would read as "on the ground".
    const f = st.fix || {};
    const bits = [];
    // Printed, not computed. Each of these is the number the aeroplane's own readout showed;
    // the only thing done to it here is padding a heading to three digits and marking a
    // compass reading with `~`, which is how the same number is written in the cockpit.
    if (Number.isFinite(f.af)) bits.push(f.af + ' ft');
    if (Number.isFinite(f.kt)) bits.push(f.kt + ' kt');
    // The wire carries TRUE -- gpsCompassTrue() undoes the variation before publishing, and
    // the icon's rotation below is geometry that must stay true. The number is rendered by
    // the pilot's own readout formatter: magnetic, and marked `~` when it is the compass
    // rather than a course, which is what a stationary aeroplane sends.
    // `mh` is the magnetic heading the cockpit displayed. The viewer does not convert the true
    // track it also receives: magnetic = true + variation, and the variation the FOLLOWER's
    // config carries is not necessarily the one the aeroplane flew with. `~` marks a compass
    // reading rather than a course made good -- a stationary aeroplane has no course, and the
    // pilot's own readout marks it the same way.
    if (Number.isFinite(f.mh)) {
      const shown = (typeof pad3 === 'function') ? pad3(f.mh)
        : String(f.mh).padStart(3, '0');
      bits.push((f.hc ? '~' : '') + shown + '\u00b0');
    }
    // As sent: the aeroplane rounded these to five decimals, and five is what is shown.
    if (Number.isFinite(f.lat) && Number.isFinite(f.lng)) {
      bits.push(f.lat + ', ' + f.lng);
    }
    // Stale has two meanings and the follower has to be able to tell them apart: an aeroplane
    // that has stopped saying anything, and one still on the relay with nothing new to report
    // -- a phone in a bag, an app the OS put to sleep, a spell of poor accuracy. The heartbeat
    // is what separates them, so the wording does too.
    const aliveAge = followMeAge(Number.isFinite(st.aliveAt)
      ? st.aliveAt - followMeSkew(st) : NaN);
    const connected = aliveAge !== null && aliveAge <= followMeStaleSec();
    // Red is "nothing is arriving". An aeroplane whose position is old but whose heartbeat is
    // current is amber instead: something IS arriving, it just is not a new position.
    el.classList.toggle('stale', stale && !connected);
    el.classList.toggle('holding', stale && connected);
    const said = age === null
      ? (S.followMeWaiting || 'Follow me: waiting for a position…')
      : ((S.followMeLastFix ? S.followMeLastFix(age) : ('Last position ' + age + 's ago'))
         + (stale
           ? ' · ' + (connected
             ? (S.followMeNoNewFix || 'still connected — no new position')
             : (S.followMeStale || 'not moving — the feed has stopped'))
           : ''));
    // The code leads, because on a link shared into a group chat it is the only thing that
    // says WHICH aeroplane this is. Then what it is doing, then how old that is -- the age
    // goes last because it qualifies everything before it.
    // A single text node lets the Unicode BiDi algorithm move coordinates, track and the
    // Hebrew age sentence around each other. Keep every aviation value as its own LTR
    // isolate, and let the flex row order follow the page language.
    const bannerDir = document.documentElement.dir === 'rtl' ? 'rtl' : 'ltr';
    const segments = [reg, ...bits, said].filter(Boolean);
    el.dir = bannerDir;
    el.replaceChildren();
    segments.forEach((text, index) => {
      const group = document.createElement('span');
      group.className = 'follow-me-banner-segment';
      group.dir = bannerDir;
      if (index) {
        const separator = document.createElement('span');
        separator.className = 'follow-me-banner-separator';
        separator.setAttribute('aria-hidden', 'true');
        separator.textContent = '·';
        group.appendChild(separator);
      }
      const value = document.createElement('bdi');
      value.className = 'follow-me-banner-value';
      value.dir = index === segments.length - 1 ? bannerDir : 'ltr';
      value.textContent = text;
      group.appendChild(value);
      el.appendChild(group);
    });
    el.appendChild(followMeViewerLeaveButton());
    followMeViewerPlaceBanner(el);
    // The mark fades with the same three steps: solid on a fresh fix, half-faded while the
    // aeroplane is connected but not moving its position, faintest when nothing is arriving.
    if (viewer.markEl) viewer.markEl.style.opacity = !stale ? '1' : (connected ? '0.7' : '0.45');
  }

  // The way out of a watch, on the thing that says you are in one. Until this button the only
  // exit was pressing Follow me and agreeing to leave -- an exit through the door marked
  // "start sharing", which is not where anyone looks for it, and not available at all to a
  // viewer with no wish to share. The banner is pointer-events: none so the chart under it
  // stays draggable; the button turns them back on for itself alone.
  function followMeViewerLeaveButton() {
    const S = window.S || {};
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'follow-me-banner-leave';
    b.textContent = '\u2715';
    const label = S.followMeLeave || 'Stop following';
    b.title = label;
    b.setAttribute('aria-label', label);
    b.addEventListener('click', followMeViewerLeave);
    return b;
  }

  // No question asked: pressing an X on the banner IS the answer, and nothing is lost -- the
  // watch holds no state of the pilot's own. The reload is what actually leaves, because the
  // watch is wired into the page from the address it opened with.
  function followMeViewerLeave() {
    followMeViewerStop();
    const url = followMeUrlWithoutWatch();
    if (typeof window.navaidReloadTo === 'function') window.navaidReloadTo(url);
    else location.replace(url);
  }

  // The route, its waypoints and their names are painted on #overlay -- a canvas that sits
  // above the WHOLE Leaflet map, because the map pane is a z-index 400 stacking context and
  // the canvas is a sibling at the same 400, later in the document. Every Leaflet marker is
  // therefore under the chart furniture, which is how the followed aeroplane ended up drawn
  // beneath a reporting point's circle and its name. (The own-ship never had this problem:
  // draw.js paints it onto that same canvas.)
  //
  // So the aeroplane gets its own pane, hung off the map CONTAINER rather than the map pane,
  // which puts it outside that stacking context -- and is placed by hand, because a pane
  // outside the map pane does not receive Leaflet's transform. Above the canvas, below the
  // crosshair and the controls.
  const FOLLOW_ME_PANE_Z = 640;
  function followMePane() {
    let pane = map.getPane('followme');
    if (!pane) {
      pane = map.createPane('followme', map.getContainer());
      pane.style.zIndex = String(FOLLOW_ME_PANE_Z);
      pane.style.pointerEvents = 'none';
    }
    return pane;
  }
  // Glue the aeroplane to its fix in container coordinates. Cheap enough to run on every
  // map move, and it must: nothing else moves it.
  function followMePlaceMark() {
    if (!viewer || !viewer.markEl || !viewer.state.fix || typeof map === 'undefined') return;
    const f = viewer.state.fix;
    if (!Number.isFinite(f.lat) || !Number.isFinite(f.lng)) return;
    const p = map.latLngToContainerPoint([f.lat, f.lng]);
    viewer.markEl.style.left = p.x + 'px';
    viewer.markEl.style.top = p.y + 'px';
  }

  // A top-down aircraft whose unrotated nose points north. A font glyph has a device-specific
  // diagonal heading, so applying the reported track to it cannot produce a reliable bearing.
  // The own-ship's outline (draw.js OWN_SHIP_PATH) scaled into the 24-unit box, nose at (12,1.85).
  const FOLLOW_ME_PLANE = 'M12 1.85C13.54 1.85 13.82 3.95 13.82 6.05L13.82 8.71 22.5 9.13'
    + 'C23.2 9.2 23.2 11.23 22.5 11.3L13.82 11.65 13.4 17.25 16.76 18.09C17.32 18.23 17.32 19.77 16.76 19.91'
    + 'L12.98 20.33 12 22.15 11.02 20.33 7.24 19.91C6.68 19.77 6.68 18.23 7.24 18.09L10.6 17.25 10.18 11.65'
    + ' 1.5 11.3C0.8 11.23 0.8 9.2 1.5 9.13L10.18 8.71 10.18 6.05C10.18 3.95 10.46 1.85 12 1.85Z';

  function followMeViewerDraw() {
    if (!viewer || !viewer.state.fix || typeof L === 'undefined' || typeof map === 'undefined') return;
    const f = viewer.state.fix;
    // leaflet-rotate keeps divIcon content screen-upright. Apply the map bearing ourselves so
    // the aircraft nose still points along the geographic track on a rotated chart.
    if (typeof applyHeadingUp === 'function') applyHeadingUp();
    const mapTurn = typeof map.getBearing === 'function' ? map.getBearing() : 0;
    const screenTrack = Number.isFinite(f.trk) ? f.trk + mapTurn : mapTurn;
    const px = Math.round(Number(tune('followMePlanePx', 26)) || 26);
    const first = !viewer.markEl;
    if (first) {
      viewer.markEl = document.createElement('div');
      viewer.markEl.className = 'follow-me-mark';
      followMePane().appendChild(viewer.markEl);
    }
    const el = viewer.markEl;
    el.style.width = px + 'px';
    el.style.height = px + 'px';
    el.innerHTML = '<span class="follow-me-arrow" style="transform:rotate('
      + screenTrack + 'deg)">'
      + '<svg class="follow-me-plane" viewBox="0 0 24 24" width="' + px + '" height="' + px
      + '" aria-hidden="true"><path d="' + FOLLOW_ME_PLANE + '"/></svg></span>'
      + (f.reg ? '<span class="follow-me-label">' + escapeHtml(f.reg) + '</span>' : '');
    if (first) {
      map.setView([f.lat, f.lng], Math.max(map.getZoom(), 10));
    } else {
      // A Follow Me link is a live tracker: every new fix owns the map centre. An animated
      // pan can trail rapid updates, so place the reported fix in the centre immediately.
      map.setView([f.lat, f.lng], map.getZoom(), { animate: false });
    }
    followMePlaceMark();
    if (typeof refreshOrientControl === 'function') refreshOrientControl();
    followMeViewerRefresh();
  }

  // ?follow=<id> with #k=<key>. Returns the id when this page IS a viewer, else null.
  function followMeLinkParams(search, hash) {
    try {
      // Checked here, at the edge, rather than wherever they are eventually used: an id and
      // a key that are not the shape this app mints are not this app's link.
      const id = safeId(new URLSearchParams(search || location.search).get('follow'));
      const raw = hash || location.hash || '';
      const m = /(?:^#?|&)k=([A-Za-z0-9\-_]+)/.exec(raw);
      // The public half the packets are verified against, when the link carries one.
      const v = /(?:^#?|&)v=([A-Za-z0-9\-_]+)/.exec(raw);
      const key = m ? safeB64(m[1]) : '';
      return (id && key) ? { id, key, verify: v ? safeB64(v[1]) : '' } : null;
    } catch (e) { return null; }
  }

  async function followMeViewerStart(opts) {
    const p = followMeLinkParams(opts && opts.search, opts && opts.hash);
    if (!p) return null;
    // A share resumed from an earlier flight -- or still running in this tab -- must not
    // outlive the moment this page becomes a viewer: the pilot opened someone else's link,
    // and their own position going out from the same screen is not what they asked for.
    if (session && !shareWhileViewing()) {
      try { await followMeStop(); } catch (e) { /* stop is best-effort here */ }
    }
    if (!p.verify && !rememberedVerifyKey(p.id) && requireSignedLinks()) return null;
    const state = await followMeWatch(p.id, p.key, opts, p.verify);
    if (!state) return null;          // refused: a signing key that is not the one remembered
    viewer = { state, marker: null, timer: 0, rotateHandler: null };
    // Following an aircraft is not route onboarding. Drop any intro that was painted before
    // this async viewer started, and begin with route edits locked just like a live own-ship.
    if (typeof dismissRoutePriming === 'function') dismissRoutePriming();
    window.editUnlockOverride = false;
    document.body.classList.add('follow-me-viewing');
    if (typeof refreshEditLockControl === 'function') refreshEditLockControl();
    // The map's clock hides while a live aeroplane is on screen, and a follower is watching
    // one. It asks, so it has to be told when the answer changes.
    if (NavAid.refreshMapClock) NavAid.refreshMapClock();
    if (typeof map !== 'undefined' && map && map.on) {
      viewer.rotateHandler = () => { if (viewer) followMeViewerDraw(); };
      map.on('rotate rotateend', viewer.rotateHandler);
      // Nothing else moves the aeroplane: its pane is outside the map pane and gets no
      // transform, so every pan and zoom has to put it back over its fix.
      viewer.moveHandler = () => followMePlaceMark();
      map.on('move zoom zoomend viewreset resize', viewer.moveHandler);
    }
    followMeViewerRefresh();
    // The age has to keep counting even when nothing arrives -- especially then.
    viewer.timer = setInterval(followMeViewerRefresh, 1000);
    return state;
  }
  function followMeViewerStop() {
    if (!viewer) return;
    clearInterval(viewer.timer);
    if (viewer.rotateHandler && typeof map !== 'undefined' && map && map.off) {
      map.off('rotate rotateend', viewer.rotateHandler);
    }
    if (viewer.moveHandler && typeof map !== 'undefined' && map && map.off) {
      map.off('move zoom zoomend viewreset resize', viewer.moveHandler);
    }
    if (viewer.markEl && viewer.markEl.parentNode) viewer.markEl.parentNode.removeChild(viewer.markEl);

    viewer = null;
    window.editUnlockOverride = false;
    document.body.classList.remove('follow-me-viewing');
    if (NavAid.refreshMapClock) NavAid.refreshMapClock();
    if (typeof refreshEditLockControl === 'function') refreshEditLockControl();
    followMeViewerClearBannerLayout();
    const el = document.getElementById('follow-me-banner');
    if (el) el.remove();
    followMeUnwatch();
  }
  // One aeroplane per page is the default, and a fleet that wants otherwise says so through
  // the gist. Off, because a page that both watches and shares puts two aircraft on one chart
  // and points a Follow-me button at two meanings -- and because the link a viewer holds can
  // publish to the topic it is watching, which is a mistake better ruled out than documented.
  function shareWhileViewing() {
    return typeof tune === 'function' && tune('featureFollowMeShareWhileViewing') === true;
  }

  // The same page without the watch: the link's id and key out of the query and the hash,
  // everything else left as the pilot had it (language, tuning switches, a loaded route).
  function followMeUrlWithoutWatch() {
    const url = new URL(location.href);
    url.searchParams.delete('follow');
    const hash = (url.hash || '').replace(/^#/, '');
    const kept = hash.split('&').filter(part => part && !/^k=/.test(part));
    url.hash = kept.length ? '#' + kept.join('&') : '';
    return url.toString();
  }

  function followMeViewing() { return !!viewer; }

  // --- public pilots: everyone sharing publicly, as a layer ---------------------------------
  // Extra layers -> Show public NavAid pilots. Its own connection to the relay, subscribed to
  // every public id. Each aircraft is held to the first signing key seen for its id; a packet
  // signed by anyone else is dropped. Silent aircraft dim, then go (by their own stamp, so a
  // retained packet from a share that ended without its Stop does not linger for ever).
  const publicPilots = (function () {
    let client = null;
    const pilots = new Map();          // id -> { fix, at, pk, el }
    const keys = new Map();            // id -> first public key seen (b64)
    let timer = 0;
    const dimSec = () => Math.max(10, Number(tune('followMePublicDimSec', 120)) || 120);
    const dropSec = () => Math.max(60, Number(tune('followMePublicDropSec', 1800)) || 1800);
    function pane() {
      let p = map.getPane('publicPilots');
      if (!p) {
        p = map.createPane('publicPilots', map.getContainer());
        p.style.zIndex = String(FOLLOW_ME_PANE_Z - 1);
        p.style.pointerEvents = 'none';
      }
      return p;
    }
    function place(p) {
      if (!p.el || typeof map === 'undefined') return;
      const pt = map.latLngToContainerPoint([p.fix.lat, p.fix.lng]);
      p.el.style.left = pt.x + 'px';
      p.el.style.top = pt.y + 'px';
    }
    // Tapping a pilot opens its inspector, as an ADS-B aircraft does (asked: "an inspector for a
    // NavAid shared location, like ADS-B has"). The pane stays click-through; each mark is a
    // button of its own, its hit area at least 44 px (CSS) around an icon drawn smaller.
    function select(id) {
      if (typeof state === 'undefined' || typeof showInspector !== 'function') return;
      state.selected = { type: 'pilot', id };
      showInspector();
      if (typeof window.draw === 'function') window.draw();       // the app's map redraw
    }
    function draw(p) {
      if (!p.el) {
        p.el = document.createElement('div');
        p.el.className = 'follow-me-mark public-pilot-mark';
        p.el.setAttribute('role', 'button');
        p.el.tabIndex = 0;
        const id = p.id;
        // The pane lives in the map's container: without this the map took the press too (a drag
        // start, a tap on the map that closes the inspector) and the panel shut as it opened.
        if (typeof L !== 'undefined' && L.DomEvent) { L.DomEvent.disableClickPropagation(p.el); L.DomEvent.disableScrollPropagation(p.el); }
        p.el.addEventListener('click', (e) => { e.stopPropagation(); select(id); });
        p.el.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(id); }
        });
        pane().appendChild(p.el);
      }
      p.el.setAttribute('aria-label', (p.fix.reg || '?') + (typeof S !== 'undefined' && S.pilotMarkLabel ? ' \u00b7 ' + S.pilotMarkLabel : ''));
      const f = p.fix;
      // A little larger zoomed in, a little smaller zoomed out: at zoom 9 as set, ~12% a level,
      // within 80-160%. A fixed size read as too small close in and crowded far out.
      const grow = Number(tune('followMePublicZoomGrow', 0.12));
      const scale = Math.max(0.8, Math.min(1.6, 1 + (map.getZoom() - 9) * (Number.isFinite(grow) ? grow : 0.12)));
      const px = Math.round((Number(tune('followMePlanePx', 26)) || 26) * scale);
      p.el.style.fontSize = (12 * scale).toFixed(1) + 'px';      // the label's size (em below)
      const turn = (Number.isFinite(f.trk) ? f.trk : 0) + (typeof map.getBearing === 'function' ? map.getBearing() : 0);
      // Beside the icon: who, and what they are doing -- speed and altitude, as the pilot's own
      // screen shows them. No heading figure: the icon already points along the true track.
      // A silent aircraft says how long ago it was last heard: faded alone, 3 minutes and 25
      // looked the same.
      const silentMin = p.at ? Math.floor((Date.now() - p.at) / 60000) : 0;
      const quiet = p.at && (Date.now() - p.at) / 1000 > dimSec() ? Math.max(1, silentMin) + ' min' : null;
      const readout = [Number.isFinite(f.kt) ? f.kt + ' kt' : null,
                       Number.isFinite(f.af) ? f.af + ' ft' : null, quiet].filter(Boolean).join(' · ');
      p.el.style.width = px + 'px';
      p.el.style.height = px + 'px';
      p.el.innerHTML = '<span class="follow-me-arrow" style="transform:rotate(' + turn + 'deg)">'
        + '<svg class="follow-me-plane" viewBox="0 0 24 24" width="' + px + '" height="' + px
        + '" aria-hidden="true"><path d="' + FOLLOW_ME_PLANE + '"/></svg></span>'
        + '<span class="follow-me-label public-pilot-label" dir="ltr"><b>' + escapeHtml(f.reg || '?') + '</b>'
        + (readout ? '<small>' + escapeHtml(readout) + '</small>' : '') + '</span>';
      place(p);
    }
    function sweep() {
      // Sharing stopped, or went private: the other half goes with it.
      if (client && !allowed()) {
        stop();
        if (typeof window.refreshPublicPilotsFeature === 'function') window.refreshPublicPilotsFeature();
        return;
      }
      const now = Date.now();
      for (const [id, p] of pilots) {
        const age = (now - p.at) / 1000;
        if (age > dropSec()) { if (p.el) p.el.remove(); pilots.delete(id); continue; }
        if (p.el) {
          p.el.classList.toggle('public-pilot-stale', age > dimSec());
          if (age > dimSec()) draw(p);                 // its "N min" moves on
        }
      }
    }
    function remove(id) {
      const p = pilots.get(id);
      if (p && p.el) p.el.remove();
      pilots.delete(id);
      if (followId === id) followId = '';
      // An open inspector on a pilot that has gone takes itself away (as traffic's does): a last
      // altitude left on screen would read as current.
      if (typeof state !== 'undefined' && state.selected && state.selected.type === 'pilot'
          && state.selected.id === id && typeof showInspector === 'function') showInspector();
    }
    // Follow a pilot: the map keeps them in view as their fixes come in, until asked to stop.
    let followId = '';
    function toggleFollow(id) {
      const p = pilots.get(id);
      if (!p || followId === id) { followId = ''; return false; }
      followId = id;
      if (typeof _gpsUserMovedAt === 'number') _gpsUserMovedAt = 0;
      map.setView([p.fix.lat, p.fix.lng], map.getZoom());
      return true;
    }
    const MAX_PILOTS = 200;          // a flood of made-up ids must not bury the map
    const MAX_BYTES = 2048;          // a real packet is ~350 bytes; the relay would pass ~1 MB
    const verifyKeys = new Map();    // public key (b64) -> imported CryptoKey
    async function onMessage(topic, payload, retained) {
      const m = /^navaid\/public\/v1\/([A-Za-z0-9_-]{16,32})$/.exec(topic);
      if (!m) return;
      const id = m[1];
      if (id === ownPublicId || ownPublicIds().includes(id)) return;   // this device's own aircraft, now or before
      if (!payload || !payload.length) { remove(id); return; }
      if (payload.length > MAX_BYTES) return;          // not decoded at all
      let msg;
      try { msg = JSON.parse(new TextDecoder().decode(payload)); } catch (e) { return; }
      if (!msg || msg.v !== 1 || typeof msg.pk !== 'string' || typeof msg.sig !== 'string') return;
      if (!Number.isFinite(msg.lat) || msg.lat < -90 || msg.lat > 90 ||
          !Number.isFinite(msg.lng) || msg.lng < -180 || msg.lng > 180 || !Number.isFinite(msg.t)) return;
      // The id is the key's fingerprint: a packet whose key does not hash to its id is someone
      // else's, whatever it says.
      try {
        if (keys.get(id) !== msg.pk) {
          if ((await publicIdForKey(msg.pk)) !== id) return;
          // Bounded like the aircraft: keys of ids no longer drawn are forgotten first.
          if (keys.size >= MAX_PILOTS * 2) for (const k of [...keys.keys()]) if (!pilots.has(k)) keys.delete(k);
          keys.set(id, msg.pk);
        }
        const { sig, ...rest } = msg;
        let vk = verifyKeys.get(msg.pk);
        if (!vk) {
          vk = await importVerifyKey(msg.pk);
          if (vk) {
            if (verifyKeys.size >= MAX_PILOTS * 2) verifyKeys.clear();
            verifyKeys.set(msg.pk, vk);
          }
        }
        if (!vk || !(await crypto.subtle.verify(SIGN_PARAMS, vk, b64url.to(sig), signedBytes(rest)))) return;
      } catch (e) { return; }
      const now = Date.now();
      if ((now - msg.t) / 1000 > dropSec() || msg.t > now + 300000) return;   // long gone, or from the future
      if (!pilots.has(id) && pilots.size >= MAX_PILOTS) return;
      const p = pilots.get(id) || {};
      if (p.fix && msg.t <= p.fix.t) return;           // older than what is drawn
      p.fix = { reg: typeof msg.reg === 'string' ? msg.reg.slice(0, 16) : '', lat: msg.lat, lng: msg.lng,
                af: Number.isFinite(msg.af) ? msg.af : null, kt: Number.isFinite(msg.kt) ? msg.kt : null,
                mh: Number.isFinite(msg.mh) ? msg.mh : null,
                trk: Number.isFinite(msg.trk) ? msg.trk : null, t: msg.t };
      // How old it is: a live packet left the aeroplane just now, whatever its phone's clock says
      // (a clock running behind made a flying aircraft look silent). Only the relay's retained
      // copy -- possibly from a share that ended hours ago -- is aged by its own stamp.
      p.at = retained ? Math.min(now, msg.t) : now;
      p.id = id;
      pilots.set(id, p);
      draw(p);
      sweep();
      if (followId === id && (typeof gpsFollowSuspended !== 'function' || !gpsFollowSuspended())) {
        map.panTo([p.fix.lat, p.fix.lng], { animate: false });
      }
      // Its inspector, if open, reads the new fix.
      if (typeof state !== 'undefined' && state.selected && state.selected.type === 'pilot'
          && state.selected.id === id && typeof showInspector === 'function') showInspector();
      if (fitPending) { fitPending = false; setTimeout(fitAll, 1500); }
    }
    const onMove = () => { for (const p of pilots.values()) place(p); };
    const onTurn = () => { for (const p of pilots.values()) draw(p); };
    // Who may see everyone: a pilot who is sharing publicly right now -- seeing others is the
    // other half of being seen -- or a page opened with the secret viewing link
    // (?pilots=<secret>, its SHA-256 in publicPilotsViewHash). A gate in the app, not privacy:
    // the public channel itself is unencrypted on a public relay.
    let unlocked = false;
    try { unlocked = sessionStorage.getItem('navaid.publicPilotsUnlocked') === '1'; } catch (e) { /* private */ }
    // A pilot who was public and chose See others keeps seeing everyone until that share ends:
    // they were seen while they looked, and a new share starts the bargain again.
    // Held as the share it was granted in, so a later share -- private or public -- starts over.
    let keepSeeingFor = null;
    const keepingSeeing = () => !!keepSeeingFor && keepSeeingFor === session && followMeSharing();
    const allowed = () => unlocked || (followMeSharing() && (followMePublicOn() || keepingSeeing()));
    async function unlock(secret) {
      const want = String(tune('publicPilotsViewHash', '') || '').toLowerCase();
      if (!secret || !want || !(crypto && crypto.subtle)) return false;
      const got = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(secret)))))
        .map(b => b.toString(16).padStart(2, '0')).join('');
      if (got !== want) return false;
      unlocked = true;
      try { sessionStorage.setItem('navaid.publicPilotsUnlocked', '1'); } catch (e) { /* private */ }
      return true;
    }
    // Once, after the first packets of a secret-link page: the map fits everyone.
    let fitPending = false;
    function fitAll() {
      const pts = [...pilots.values()].map(p => [p.fix.lat, p.fix.lng]);
      if (!pts.length || typeof L === 'undefined') return;
      // Room for the map's own buttons (right) and the strip / tab bar (top, bottom): fitted
      // edge to edge, a phone put an aircraft under the zoom buttons.
      map.fitBounds(L.latLngBounds(pts), {
        maxZoom: 10, animate: false, paddingTopLeft: [40, 70], paddingBottomRight: [110, 130] });
    }
    function start() {
      if (client || typeof map === 'undefined' || !allowed()) return;
      client = mqttConnect(brokerUrl(), { clientId: 'navaid-pub-' + b64url.from(randomBytes(6)) });
      client.onOpen = () => client.subscribe(PUBLIC_WILDCARD);
      client.onMessage = (topic, payload, retained) => { onMessage(topic, payload, retained); };
      map.on('move zoom viewreset resize', onMove);
      map.on('rotate zoomend', onTurn);
      timer = setInterval(sweep, 10000);
    }
    function stop() {
      if (client) { try { client.close(); } catch (e) { /* gone */ } client = null; }
      if (typeof map !== 'undefined') { map.off('move zoom viewreset resize', onMove); map.off('rotate zoomend', onTurn); }
      clearInterval(timer);
      for (const id of [...pilots.keys()]) remove(id);
    }
    function setKeepSeeing(on) { keepSeeingFor = on && followMeSharing() ? session : null; }
    const get = (id) => { const p = pilots.get(id); return p && p.fix
      ? Object.assign({ id, at: p.at, stale: !!(p.el && p.el.classList.contains('public-pilot-stale')) }, p.fix) : null; };
    return { start, stop, running: () => !!client, allowed, unlock, unlocked: () => unlocked,
      get, toggleFollow, following: () => followId, select,
      keepSeeing: keepingSeeing, setKeepSeeing,
      fitNext: () => { fitPending = true; }, list: () => [...pilots.entries()].map(([id, p]) => ({ id, ...p.fix, stale: !!(p.el && p.el.classList.contains('public-pilot-stale')) })), _onMessage: onMessage, _sweep: sweep };
  }());
  NS.publicPilots = publicPilots;

  NS.followMe = {
    viewerStart: followMeViewerStart, viewerStop: followMeViewerStop, viewing: followMeViewing,
    viewerLeave: followMeViewerLeave,
    forceStop: followMeForceStop, urlWithoutWatch: followMeUrlWithoutWatch,
    routeChanged: followMeRouteChanged, publishRoute: publishRoute,
    shareWhileViewing: shareWhileViewing,
    viewerFix: () => (viewer && viewer.state && viewer.state.fix) || null,
    publishHeartbeat: followMePublishHeartbeat,
    viewerDraw: followMeViewerDraw, viewerRefresh: followMeViewerRefresh,
    linkParams: followMeLinkParams, staleSec: followMeStaleSec,
    start: followMeStart, stop: followMeStop, sharing: followMeSharing, status: followMeStatus,
    startFailure: () => startFailure,
    publish: followMePublish,
    code: followMeCode, setCode: followMeSetCode,
    newLink: followMeNewLink, resume: followMeResume, _stored: storedSession,
    watch: followMeWatch, unwatch: followMeUnwatch, watching: followMeWatching,
    _mqtt: mqttConnect, _seal: seal, _open: open, _b64url: b64url,
    _encodeLength: encodeLength, _readLength: readLength,
    age: followMeAge, topicFor, brokerUrl, importKey, randomBytes,
    publicOn: followMePublicOn, setPublic: followMeSetPublic, publicId: followMePublicId,
    publicTopicFor, _publicPacket: publicPacket, _publicIdForKey: publicIdForKey,
  };
  window.followMeAge = followMeAge;

  const revocationChannel = typeof BroadcastChannel === 'function'
    ? new BroadcastChannel('navaid-follow-me-revocation') : null;
  function broadcastRevocation(s) {
    if (!revocationChannel || !s) return;
    try { revocationChannel.postMessage({ id: s.id, k: s.rawKeyB64 }); } catch (e) { /* optional */ }
  }
  if (revocationChannel) {
    revocationChannel.onmessage = (event) => {
      const revoked = event && event.data;
      if (session && session.status !== 'stopping' && revoked &&
          revoked.id === session.id && revoked.k === session.rawKeyB64) {
        relinquishPublisher(session);
      }
    };
  }

  window.addEventListener('storage', (event) => {
    if (event.key === SESSION_KEY && session && !sessionAuthorized(session)) {
      relinquishPublisher(session);
    }
  });

  // A shared link is only a link: opening it has to put the app into watching mode by itself,
  // or the person following sees an ordinary map and concludes the feature is broken.
  // Deferred until the map exists, and only when the gist offers the feature at all.
  function followMeBoot() {
    // No feature-flag check here, deliberately. This runs on DOMContentLoaded and the tuning
    // gist lands AFTER it, so tune('featureFollowMe') still answered with the baked-in false
    // and the viewer never started -- the link opened an ordinary map. Exactly the trap the
    // sharing controls document, in the one place that had no refresh to fall back on.
    //
    // And a flag is the wrong question for this end anyway. featureFollowMe decides whether
    // a pilot is OFFERED sharing; whoever opens a link with a key in it has been handed the
    // answer already, by someone who did have the feature. Refusing them because a gist
    // elsewhere has not loaded yet helps nobody.
    if (followMeLinkParams()) {
      followMeViewerStart().catch(() => { /* bad link: the banner says nothing arrived */ });
      return;
    }
    // Not a viewer: this device may have been sharing when the app stopped running. Resume
    // only if a position source also resumed; otherwise "still sharing" would describe a
    // connected socket that cannot send a position. The stored link remains reusable.
    const hasRealPositionSource = typeof window.gpsTrackingLive === 'function' &&
      window.gpsTrackingLive();
    followMeResume({ resumeSharing: hasRealPositionSource }).then((link) => {
      if (!link) return;
      if (typeof window.refreshFollowMeControl === 'function') window.refreshFollowMeControl();
      if (typeof window.refreshFollowMeMapControl === 'function') window.refreshFollowMeMapControl();
      // Say so. Sharing that restarts itself invisibly is the kind of surprise this whole
      // feature is written to avoid.
      const S = window.S || {};
      if (typeof window.showToast === 'function') {
        window.showToast(
          S.followMeResumed || 'Follow me: still sharing — the same link as before still works.',
          { warn: true }
        );
      }
    }).catch(() => { /* nothing stored, or storage is off */ });
  }
  if (document.readyState === 'complete' || document.readyState === 'interactive') {
    setTimeout(followMeBoot, 0);
  } else {
    window.addEventListener('DOMContentLoaded', () => setTimeout(followMeBoot, 0));
  }
}());
