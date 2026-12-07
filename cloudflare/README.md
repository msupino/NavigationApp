# Cloudflare Pages: production request log

Production (`navaid.supino.org`) is a static Cloudflare Pages site. `functions/_middleware.js`
serves every request unchanged and logs one JSON line for it, so the live traffic can be tailed:

```bash
npx wrangler pages deployment tail --project-name navaid --environment production
# only errors:
npx wrangler pages deployment tail --project-name navaid --environment production --status error
# one path:
npx wrangler pages deployment tail --project-name navaid --environment production --format json \
  | jq -c 'select(.logs[]?.message[]? | tostring | contains("/sw.js"))'
```

`wrangler login` (or a `CLOUDFLARE_API_TOKEN` with Pages read access) is needed first.

Each line: `m` method, `p` path, `host`, `s` status, `ms` time, `country`, `colo`, `ua`
(cut to 160 characters), `ref` (the referring host only). No IP address and no query string.

## Quota

Every request a Function handles counts against the Workers free plan (100,000 a day). Past it,
those requests fail, and with them the site. `_routes.json` keeps the asset folders (app code,
data, chart images) out of the Function: they are served from the static files and never count.
A new top-level asset folder belongs in its `exclude` list (at most 100 rules in all).

`_headers` does not apply to a Function's response, so a file that relies on it (`/sw.js` and
`/ota/manifest.json`, which must never be cached) is excluded too, and is not in the log.

## Deploy

`.github/workflows/deploy.yml` (job `deploy-cloudflare`, main only) checks out this folder, copies
`_routes.json` into the site and runs `wrangler pages deploy` from here, which is how wrangler
finds `functions/`.
