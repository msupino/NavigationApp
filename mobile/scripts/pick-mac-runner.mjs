#!/usr/bin/env node
// Where the iOS build runs: the owner's own Mac (a self-hosted runner labelled navaid-mac) when
// it is online, else GitHub's Mac pool (xcode-27). GitHub's pool queued and gave up on Dec 22
// ("The job was not acquired by Runner of type hosted even after multiple attempts").
//
// Run by the Linux job in front of the TestFlight job (.github/workflows/ios-testflight.yml):
//   node pick-mac-runner.mjs <mode>     mode: auto (default) | self-hosted | github
// Reads the repo's runner list with RUNNER_STATUS_TOKEN (a fine-grained token, this repository
// only, Administration: read): the workflow's own token cannot list runners. No token, or the
// API fails: GitHub's pool, as before. Prints runner=<JSON> for $GITHUB_OUTPUT.

export const SELF_HOSTED = ['self-hosted', 'navaid-mac'];
export const GITHUB_POOL = 'xcode-27';

// runners: the API's runners array, or null when unknown.
export function pickMacRunner({ runners, mode }) {
  if (mode === 'github') return GITHUB_POOL;
  if (mode === 'self-hosted') return SELF_HOSTED;
  // auto: online counts, busy or not (a busy Mac finishes sooner than GitHub's queue).
  const ours = (runners || []).filter(r => (r.labels || []).some(l => l.name === 'navaid-mac'));
  return ours.some(r => r.status === 'online') ? SELF_HOSTED : GITHUB_POOL;
}

async function listRunners(token, repo) {
  if (!token || !repo) return null;
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/actions/runners?per_page=100`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    });
    if (!res.ok) { console.error(`Runner list: HTTP ${res.status}; using GitHub's Mac pool.`); return null; }
    return (await res.json()).runners || [];
  } catch (e) {
    console.error(`Runner list failed (${e.message}); using GitHub's Mac pool.`);
    return null;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const mode = process.argv[2] || 'auto';
  const runners = mode === 'auto' ? await listRunners(process.env.RUNNER_STATUS_TOKEN, process.env.GITHUB_REPOSITORY) : null;
  const pick = pickMacRunner({ runners, mode });
  console.error(pick === GITHUB_POOL ? `iOS build on GitHub's Mac pool (${GITHUB_POOL}).` : 'iOS build on the own Mac (navaid-mac).');
  console.log(`runner=${JSON.stringify(pick)}`);
}
