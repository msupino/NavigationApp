#!/usr/bin/env bash
# Tell the push worker (relay/push) that a feed changed, so it can push alerts within minutes.
#
#   push-publish.sh <notam|sigmet|airmet> <new-file> <previous-file> <commit-sha>
#
# Called by notam.yml / aviation-data.yml right after they push a data branch. Calls after every
# push, changed or not: the worker announces each item once, so an unchanged feed costs nothing,
# and a send that failed last run is retried now instead of waiting for the next change.
# <previous-file> is kept for the log only. The worker reads the feed itself at <commit-sha>
# (raw.githubusercontent.com caches the branch URL for minutes). It sends at most 40 a call and
# answers {"more":true} when there is more: called again, at most 10 rounds.
#
# Env: PUSH_HOOK_SECRET (repo secret). The worker URL is the tuning gist's pushWorkerUrl.
# Skips quietly while either is unset, and never fails the job.
set -u
KIND="$1" NEW="$2" PREV="$3" SHA="$4"
CONFIG_URL='https://gist.githubusercontent.com/msupino/12c6e9d9dfcd783ffbeaa06246783840/raw/navaid-config.json'

case "$KIND" in
  notam|sigmet|airmet) ;;
  *) echo "::warning::push-publish: unknown kind $KIND"; exit 0 ;;
esac

if [ -z "${PUSH_HOOK_SECRET:-}" ]; then echo "push-publish: no PUSH_HOOK_SECRET; skipping."; exit 0; fi
if [ -f "$PREV" ] && cmp -s <(jq -cS 'del(.generatedAt)' "$NEW" 2>/dev/null) <(jq -cS 'del(.generatedAt)' "$PREV" 2>/dev/null); then
  echo "push-publish: $KIND unchanged since the last run (calling anyway: retries)."
fi
URL=$(curl -fsS --max-time 20 "$CONFIG_URL" 2>/dev/null | jq -r '.pushWorkerUrl // empty' 2>/dev/null)
if [ -z "$URL" ]; then echo "push-publish: no pushWorkerUrl in the gist; skipping."; exit 0; fi

BODY=$(jq -cn --arg k "$KIND" --arg s "$SHA" '{kind: $k, sha: $s}')
SIG=$(printf '%s' "$BODY" | openssl dgst -sha256 -hmac "$PUSH_HOOK_SECRET" -r | cut -d' ' -f1)
for round in 1 2 3 4 5 6 7 8 9 10; do
  if ! OUT=$(curl -fsS --max-time 60 -X POST \
       -H 'content-type: application/json' \
       -H "X-NavAid-Signature: sha256=$SIG" \
       --data "$BODY" "${URL%/}/v1/publish"); then
    echo "::warning::push-publish: the push worker did not answer; alerts wait for the next publish."
    break
  fi
  echo "push-publish: $KIND round $round: $OUT"
  [ "$(printf '%s' "$OUT" | jq -r '.more // false' 2>/dev/null)" = "true" ] || break
done
exit 0
