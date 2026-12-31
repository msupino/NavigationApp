'use strict';

// The QR code of a Route sync link (live-route.js). One size only, which is all that link needs:
// version 3, error correction L, bytes: 29 x 29 modules, up to 53 characters (ISO/IEC 18004).
(function () {
  const N = 29, DATA = 55, EC = 15, MAX = 53;

  // Reed-Solomon over GF(256), polynomial 0x11d.
  const EXP = [], LOG = [];
  for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x = x & 128 ? (x << 1) ^ 0x11d : x << 1; }
  const mul = (a, b) => (a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0);
  function checkBytes(data) {
    let gen = [1];
    for (let i = 0; i < EC; i++) {
      const next = gen.concat(0);
      gen.forEach((g, k) => { next[k + 1] ^= mul(g, EXP[i]); });
      gen = next;
    }
    const rest = data.concat(Array(EC).fill(0));
    for (let i = 0; i < data.length; i++) {
      const lead = rest[i];
      gen.forEach((g, k) => { rest[i + k] ^= mul(g, lead); });
    }
    return rest.slice(data.length);
  }

  function bitsOf(text) {
    const bytes = [...new TextEncoder().encode(text)];
    if (bytes.length > MAX) return null;
    const bits = [];
    const put = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push((v >> i) & 1); };
    put(4, 4); put(bytes.length, 8); bytes.forEach(b => put(b, 8)); put(0, 4);
    const words = [];
    for (let i = 0; i < bits.length; i += 8) words.push(parseInt(bits.slice(i, i + 8).join('').padEnd(8, '0'), 2));
    for (let pad = 0xec; words.length < DATA; pad ^= 0xec ^ 0x11) words.push(pad);
    return words.concat(checkBytes(words)).flatMap(w => [7, 6, 5, 4, 3, 2, 1, 0].map(i => (w >> i) & 1));
  }

  const MASKS = [(r, c) => (r + c) % 2, (r) => r % 2, (r, c) => c % 3, (r, c) => (r + c) % 3,
    (r, c) => ((r >> 1) + Math.floor(c / 3)) % 2, (r, c) => (r * c) % 2 + (r * c) % 3,
    (r, c) => ((r * c) % 2 + (r * c) % 3) % 2, (r, c) => ((r + c) % 2 + (r * c) % 3) % 2];

  function draw(bits, mask) {
    const m = Array.from({ length: N }, () => Array(N).fill(null));
    const set = (r, c, v) => { if (r >= 0 && c >= 0 && r < N && c < N) m[r][c] = v ? 1 : 0; };
    for (const [r0, c0] of [[0, 0], [0, N - 7], [N - 7, 0]]) {            // the three corners
      for (let r = -1; r < 8; r++) for (let c = -1; c < 8; c++) {
        const d = Math.max(Math.abs(r - 3), Math.abs(c - 3));
        set(r0 + r, c0 + c, d !== 2 && d < 4);
      }
    }
    for (let r = -2; r < 3; r++) for (let c = -2; c < 3; c++) set(22 + r, 22 + c, Math.max(Math.abs(r), Math.abs(c)) !== 1);
    for (let i = 8; i < N - 8; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    let f = (1 << 3 | mask) << 10;                                         // level L, the mask
    for (let i = 14, g = f; i >= 10; i--) { if (g >> i & 1) g ^= 0x537 << (i - 10); if (i === 10) f |= g; }
    f ^= 0x5412;
    for (let i = 0; i < 15; i++) {
      const b = f >> i & 1;
      if (i < 6) set(i, 8, b); else if (i < 8) set(i + 1, 8, b); else set(N - 15 + i, 8, b);
      if (i < 8) set(8, N - 1 - i, b); else if (i === 8) set(8, 7, b); else set(8, 14 - i, b);
    }
    set(N - 8, 8, 1);
    let k = 0;
    for (let c = N - 1, up = true; c > 0; c -= 2, up = !up) {
      if (c === 6) c--;
      for (let i = 0; i < N; i++) for (const x of [c, c - 1]) {
        const r = up ? N - 1 - i : i;
        if (m[r][x] === null) m[r][x] = (bits[k++] || 0) ^ (MASKS[mask](r, x) === 0 ? 1 : 0);
      }
    }
    return m;
  }
  // How hard a reader would find it: long runs, blocks, look-alikes of the corners, imbalance.
  function penalty(m) {
    let p = 0, dark = 0;
    for (const line of [...m, ...m.map((_, c) => m.map(row => row[c]))]) {
      const s = line.join('');
      for (const run of s.match(/0{5,}|1{5,}/g) || []) p += run.length - 2;
      p += 40 * (s.match(/(?=00001011101|10111010000)/g) || []).length;
    }
    m.forEach((row, r) => row.forEach((v, c) => {
      dark += v;
      if (r && c && v === m[r - 1][c] && v === row[c - 1] && v === m[r - 1][c - 1]) p += 3;
    }));
    return p + 10 * Math.floor(Math.abs(dark * 20 / (N * N) - 10));
  }
  function matrix(text) {
    const bits = bitsOf(text);
    return bits && MASKS.map((_, i) => draw(bits, i)).sort((a, b) => penalty(a) - penalty(b))[0];
  }

  // Black on white in both themes, with the white margin readers need.
  function svg(text, label) {
    const m = matrix(text);
    if (!m) return null;
    const NS = 'http://www.w3.org/2000/svg', size = N + 8;
    const e = document.createElementNS(NS, 'svg'), back = document.createElementNS(NS, 'path'), path = document.createElementNS(NS, 'path');
    e.setAttribute('viewBox', '0 0 ' + size + ' ' + size);
    e.setAttribute('shape-rendering', 'crispEdges');
    e.setAttribute('role', 'img');
    e.setAttribute('aria-label', label);
    back.setAttribute('d', 'M0 0h' + size + 'v' + size + 'H0z');
    back.setAttribute('fill', '#fff');
    path.setAttribute('d', m.flatMap((row, r) => row.map((v, c) => (v ? 'M' + (c + 4) + ' ' + (r + 4) + 'h1v1h-1z' : ''))).join(''));
    path.setAttribute('fill', '#000');
    e.append(back, path);
    return e;
  }

  window.NavAid = window.NavAid || {};
  NavAid.pairQr = { svg, matrix };
})();
