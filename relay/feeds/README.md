# navaid-feeds — starts the data workflows on time

A Cloudflare Worker on Cron Triggers. Each firing starts one of the repo's data workflows with
`workflow_dispatch`:

| Cron (UTC) | Workflow | Publishes |
|---|---|---|
| `*/20 * * * *` | `aviation-data.yml` | SIGMET, METAR / TAF, AIRMET |
| `17 * * * *` | `ims-charts.yml` | IMS charts |
| `23 * * * *` | `notam.yml` | NOTAMs |
| `0 */3 * * *` | `charts-monitor.yml` | chart-edition check |

**Why:** the workflows have their own `schedule:`, but GitHub drops scheduled events when the
repo's Actions queue is backed up, and PR CI backs it up. On Sep 1–2 2026 aviation-data ran 6–7
times a day against the 72 its cron asks for. Cloudflare's scheduler has no such queue. GitHub's
own cron stays in the workflows as a fallback. (This replaces systemd timers that did the same
from the homelab router.)

**Each firing:**

- skips if a run of that workflow is already queued or in progress — the workflows use
  `concurrency: cancel-in-progress`, so a new dispatch would cancel the run under way;
- dispatches on `main`, retrying twice (after 15 s, then 30 s) on a network error or 5xx;
  a 401 / 403 / 404 / 422 is not retried;
- logs one line per workflow, e.g. `[notam] dispatched (ref main)` (dashboard → Workers →
  navaid-feeds → Logs).

It serves no web request: `workers_dev = false` and no route.

## Deploy

1. **Token.** GitHub → Settings → Developer settings → Fine-grained tokens → Generate:
   - Repository access: *Only select repositories* → `msupino/NavigationApp`
   - Permissions → Repository → **Actions: Read and write** (Metadata: read is added for you)
   - nothing else
2. **Worker** (same Cloudflare login as `relay/traffic`):

   ```bash
   cd relay/feeds
   npx wrangler deploy
   npx wrangler secret put GH_TOKEN      # paste the token
   ```

3. **Check.** After the next :00/:20/:40, `gh run list --workflow=aviation-data.yml --limit 3`
   shows a `workflow_dispatch` run, and the Worker's log says `dispatched`.

When the token expires, make a new one and run `npx wrangler secret put GH_TOKEN` again.

## Limits

Workers Free allows 5 Cron Triggers per account (this uses 4) and 10 ms of CPU per firing; the
waits on GitHub are not CPU time.

## Changing a schedule

Change it in all three places — `wrangler.toml` `crons`, `SCHEDULE` in `worker.mjs`, and the
workflow's own `schedule:` — then `npx wrangler deploy`. `tests/feeds-worker.spec.js` fails if
they disagree.
