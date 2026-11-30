// Production request log, for `wrangler pages deployment tail` (see ../README.md).
// The site is static; without a Function there is nothing to tail. This middleware serves every
// request unchanged from the static assets and writes one JSON line per request. Asset folders
// are kept out by ../_routes.json, so the Workers free-plan request quota is spent on page loads
// and small files only.
// No IP address and no query string are logged: both can carry personal data.

export async function onRequest(context) {
  const { request, next } = context;
  const t0 = Date.now();
  const url = new URL(request.url);
  const cf = request.cf || {};
  const entry = {
    m: request.method,
    p: url.pathname,
    host: url.host,
    country: cf.country || null,
    colo: cf.colo || null,
    ua: (request.headers.get('user-agent') || '').slice(0, 160),
    ref: refHost(request.headers.get('referer')),
  };
  try {
    const res = await next();
    entry.s = res.status;
    entry.ms = Date.now() - t0;
    (res.status >= 500 ? console.error : console.log)(JSON.stringify(entry));
    return res;
  } catch (err) {
    entry.s = 'threw';
    entry.ms = Date.now() - t0;
    entry.err = String(err && err.message || err).slice(0, 300);
    console.error(JSON.stringify(entry));
    throw err;
  }
}

// Only the referring host: a full referer can carry a query string.
function refHost(ref) {
  if (!ref) return null;
  try { return new URL(ref).host; } catch (e) { return null; }
}
