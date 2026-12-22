#!/usr/bin/env bash
# Tell the push worker (relay/push) that a feed changed, so it can push alerts within minutes.
#
#   push-publish.sh <notam|sigmet> <new-file> <previous-file> <commit-sha>
#
# Called by notam.yml / aviation-data.yml right after they push a data branch. <previous-file>
# is the branch's file before this push (may be missing: then it counts as changed). Calls only
# when the NOTAM ids / SIGMET texts differ -- the timestamp moves every run. The worker reads
# the feed itself at <commit-sha> (raw.githubusercontent.com caches the branch URL for minutes).
#
# Env: PUSH_HOOK_SECRET (repo secret). The worker URL is the tuning gist's pushWorkerUrl.
# Skips quietly while either is unset, and never fails the job.
set -u
KIND="$1" NEW="$2" PREV="$3" SHA="$4"
CONFIG_URL='https://gist.githubusercontent.com/msupino/12c6e9d9dfcd783ffbeaa06246783840/raw/navaid-config.json'

case "$KIND" in
  notam)  KEYS='[.notams[]?.id] | sort' ;;
  sigmet) KEYS='[.sigmets[]?.raw] | sort' ;;
  *) echo "::warning::push-publish: unknown kind $KIND"; exit 0 ;;
esac

if [ -z "${PUSH_HOOK_SECRET:-}" ]; then echo "push-publish: no PUSH_HOOK_SECRET; skipping."; exit 0; fi
if [ -f "$PREV" ] && [ "$(jq -c "$KEYS" "$NEW" 2>/dev/null)" = "$(jq -c "$KEYS" "$PREV" 2>/dev/null)" ]; then
  echo "push-publish: $KIND unchanged; no call."; exit 0
fi
URL=$(curl -fsS --max-time 20 "$CONFIG_URL" 2>/dev/null | jq -r '.pushWorkerUrl // empty' 2>/dev/null)
if [ -z "$URL" ]; then echo "push-publish: no pushWorkerUrl in the gist; skipping."; exit 0; fi

BODY=$(jq -cn --arg k "$KIND" --arg s "$SHA" '{kind: $k, sha: $s}')
SIG=$(printf '%s' "$BODY" | openssl dgst -sha256 -hmac "$PUSH_HOOK_SECRET" -r | cut -d' ' -f1)
if curl -fsS --max-time 60 -X POST \
     -H 'content-type: application/json' \
     -H "X-NavAid-Signature: sha256=$SIG" \
     --data "$BODY" "${URL%/}/v1/publish"; then
  echo; echo "push-publish: $KIND sent."
else
  echo "::warning::push-publish: the push worker did not answer; alerts wait for the next publish."
fi
exit 0
