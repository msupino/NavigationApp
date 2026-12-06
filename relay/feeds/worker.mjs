// NavAid data-feed trigger: a Cloudflare Worker that starts the repo's data workflows on time.
//
// Why: the workflows carry their own `schedule:` cron, but GitHub drops scheduled events when a
// repo's Actions queue is backed up, and this repo's PR CI backs it up hard -- measured Sep 1-2
// 2026, aviation-data ran 6-7 times a day against a */20 cron that asks for 72. Cloudflare's Cron
// Triggers have no such queue, so this Worker fires each workflow through workflow_dispatch and
// GitHub's own cron stays in the workflows as a fallback. (It replaces systemd timers that did the
// same from the homelab router.)
//
// It answers no web request: no route, no workers.dev address (wrangler.toml). Its only input is
// the cron schedule; its only output a workflow_dispatch and one log line per workflow.
//
// Secret: GH_TOKEN -- a fine-grained token on this one repository with "Actions: read and write"
// and nothing else (`npx wrangler secret put GH_TOKEN`).

export const REPO = 'msupino/NavigationApp';
export const REF = 'main';

// Cron expression (exactly as in wrangler.toml's [triggers] crons) -> the workflows it starts.
// Each matches the `schedule:` of the workflow file it names; a spec keeps the three in step.
export const SCHEDULE = {
  '*/20 * * * *': ['aviation-data'],   // SIGMET / METAR / TAF / AIRMET
  '17 * * * *': ['ims-charts'],
  '23 * * * *': ['notam'],
  '0 */3 * * *': ['charts-monitor'],
};

export const TRIES = 3;
export const RETRY_MS = 15000;           // 15 s, then 30 s: a GitHub API blip, not an outage

// A run in any of these states would be cancelled by a new dispatch: the data workflows use
// `concurrency: cancel-in-progress`, and two runs would race to force-push the same data branch.
const BUSY = new Set(['queued', 'in_progress', 'waiting', 'pending', 'requested']);

const API = 'https://api.github.com/repos/' + REPO + '/actions/workflows/';

function headers(token) {
  return {
    Authorization: 'Bearer ' + token,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'navaid-feeds-worker',   // GitHub refuses API calls without one
  };
}

// Whether a run of this workflow is still queued or going. If GitHub can't be asked, answer
// false and dispatch anyway: a missed refresh is worse than a rare overlap, which the workflow's
// own concurrency group settles.
export async function busy(wf, deps) {
  try {
    const res = await deps.fetch(API + wf + '.yml/runs?per_page=10', { headers: headers(deps.token) });
    if (!res.ok) return false;
    const body = await res.json();
    return (body.workflow_runs || []).some(r => BUSY.has(r.status));
  } catch (e) {
    return false;
  }
}

// Start one workflow on REF. Resolves to 'dispatched' | 'skip: ...' | 'failed: ...'.
export async function runFeed(wf, deps) {
  if (!deps.token) return 'failed: no GH_TOKEN secret';
  if (await busy(wf, deps)) return 'skip: a run is already queued or in progress';
  let last = '';
  for (let i = 1; i <= TRIES; i++) {
    try {
      const res = await deps.fetch(API + wf + '.yml/dispatches', {
        method: 'POST',
        headers: { ...headers(deps.token), 'Content-Type': 'application/json' },
        body: JSON.stringify({ ref: REF }),
      });
      if (res.status === 204 || res.ok) return 'dispatched (ref ' + REF + ')';
      last = 'HTTP ' + res.status + ' ' + (await res.text()).slice(0, 200);
      // A refused token or a missing workflow won't fix itself in 30 seconds.
      if (res.status === 401 || res.status === 403 || res.status === 404 || res.status === 422) break;
    } catch (e) {
      last = String(e && e.message || e);
    }
    if (i < TRIES) await deps.sleep(i * RETRY_MS);
  }
  return 'failed: ' + last;
}

// One cron firing: every workflow on that schedule, each logged on its own line.
export async function onSchedule(cron, deps) {
  const wfs = SCHEDULE[cron];
  if (!wfs) {
    deps.log('[navaid-feeds] no workflow for cron "' + cron + '"');
    return [];
  }
  const out = [];
  for (const wf of wfs) {
    const r = await runFeed(wf, deps);
    deps.log('[' + wf + '] ' + r);
    out.push([wf, r]);
  }
  return out;
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(onSchedule(event.cron, {
      fetch: (u, o) => fetch(u, o),
      token: env.GH_TOKEN,
      sleep: (ms) => new Promise(r => setTimeout(r, ms)),
      log: (s) => console.log(s),
    }));
  },
  // No routes and no workers.dev address, but answer plainly if one is ever added.
  async fetch() {
    return new Response('navaid-feeds: scheduled only\n', { status: 404 });
  },
};
