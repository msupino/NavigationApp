// @ts-check
// Production's request log (cloudflare/functions/_middleware.js, for `wrangler pages deployment
// tail`). Every request it handles counts against the Workers free plan; past the daily quota those
// requests fail. cloudflare/_routes.json keeps the asset folders out -- a new top-level folder
// under docs/ must be listed there (or here, as one the log is meant to see).
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const routes = JSON.parse(fs.readFileSync(path.join(ROOT, 'cloudflare/_routes.json'), 'utf8'));
// Folders whose requests the log is meant to show: the language entry pages and the update
// manifest. Everything else under docs/ is an asset folder.
const LOGGED_DIRS = ['en', 'he', 'ota'];

test('_routes.json: the Function sees everything but the asset folders, within Pages\' limits', () => {
  expect(routes.version).toBe(1);
  expect(routes.include).toEqual(['/*']);
  expect(routes.include.length + routes.exclude.length).toBeLessThanOrEqual(100);
  const dirs = fs.readdirSync(path.join(ROOT, 'docs'), { withFileTypes: true })
    .filter(d => d.isDirectory()).map(d => d.name);
  const unlisted = dirs.filter(d => !LOGGED_DIRS.includes(d) && !routes.exclude.includes('/' + d + '/*'));
  expect(unlisted, 'asset folders missing from cloudflare/_routes.json exclude').toEqual([]);
  // _headers does not apply to a Function's response: the files whose no-cache it sets (a stale
  // sw.js or update manifest keeps phones on an old build) must stay out of the Function.
  const headers = [...fs.readFileSync(path.join(ROOT, '.github/workflows/deploy.yml'), 'utf8')
    .matchAll(/'(\/[^' ]+)' '  Cache-Control/g)].map(m => m[1]);
  expect(headers).toEqual(expect.arrayContaining(['/sw.js', '/ota/manifest.json']));
  for (const h of headers) expect(routes.exclude, h + ' carries _headers; keep it static').toContain(h);
});

test('the middleware passes the response through and logs one line, without query or full referer', async () => {
  const src = fs.readFileSync(path.join(ROOT, 'cloudflare/functions/_middleware.js'), 'utf8');
  const mod = await import('data:text/javascript;base64,' + Buffer.from(src).toString('base64'));
  const lines = [];
  const orig = { log: console.log, error: console.error };
  console.log = (s) => lines.push(['log', s]);
  console.error = (s) => lines.push(['error', s]);
  try {
    const res = new Response('ok', { status: 200 });
    const request = new Request('https://navaid.supino.org/he/?token=secret', {
      headers: { 'user-agent': 'x'.repeat(400), referer: 'https://example.com/page?id=secret' },
    });
    const out = await mod.onRequest({ request, next: async () => res });
    expect(out).toBe(res);
    const fail = await mod.onRequest({ request, next: async () => new Response('', { status: 503 }) });
    expect(fail.status).toBe(503);
    await expect(mod.onRequest({ request, next: async () => { throw new Error('boom'); } })).rejects.toThrow('boom');
  } finally {
    console.log = orig.log; console.error = orig.error;
  }
  expect(lines.map(l => l[0])).toEqual(['log', 'error', 'error']);
  const first = JSON.parse(lines[0][1]);
  expect(first).toMatchObject({ m: 'GET', p: '/he/', host: 'navaid.supino.org', s: 200, ref: 'example.com' });
  expect(first.ua.length).toBe(160);
  expect(lines.map(l => l[1]).join('\n')).not.toContain('secret');
  expect(JSON.parse(lines[2][1])).toMatchObject({ s: 'threw', err: 'boom' });
});
