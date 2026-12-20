#!/usr/bin/env python3
"""Has the CAA posted a new CVFR North or South sheet?

The two CVFR chart sheets are not in the AIP index that aip-updates.py compares: the CAA posts
them as separate PDFs on gov.il pages, and a new edition goes up under a new URL. So this
watches them by URL, against scripts/cvfr-sheets.json:

  used    the copy NavAid's CVFR data was read from. Reported when it disappears or its
          bytes change: a new size, or a new Last-Modified with different bytes. gov.il re-stamps
          Last-Modified when it re-posts the same file, so with a recorded sha256 a moved date
          alone fetches the file and compares hashes; the same bytes are not a change.
  watch   other places the CAA has posted sheets ({year} is tried for this year and next).
          Reported when one serves a file that is not the copy we used and is newer than it.

Each URL is probed with a one-byte ranged GET (gov.il answers HEAD with 404 for files that
exist) and judged by its total size and Last-Modified. The used copy is downloaded only to
compare its hash, when its date moved and its size did not. A missing file can come back as an
HTML page with status 200, so only a PDF counts as served.

Usage:
    python3 scripts/cvfr-sheets.py [--md report.md]
    python3 scripts/cvfr-sheets.py --selftest
Exit 0 when nothing changed, 1 when something did (the report says what), 2 when no sheet
could be reached at all (gov.il down: not a change).
"""
import datetime
import email.utils
import hashlib
import json
import sys
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CONFIG = ROOT / 'scripts' / 'cvfr-sheets.json'
UA = 'NavAid/1.0 (+https://navaid.supino.org) cvfr-sheets'


def probe(url):
    """{'status', 'size', 'modified'} for url; status None when the server could not be reached."""
    req = urllib.request.Request(url, headers={'User-Agent': UA, 'Range': 'bytes=0-0'})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            status, h = r.status, r.headers
    except urllib.error.HTTPError as e:
        return {'status': e.code, 'size': None, 'modified': None}
    except Exception:
        return {'status': None, 'size': None, 'modified': None}
    if 'html' in (h.get('Content-Type') or '').lower():
        return {'status': 404, 'size': None, 'modified': None}
    size = None
    cr = h.get('Content-Range') or ''
    if '/' in cr and cr.rsplit('/', 1)[1].isdigit():
        size = int(cr.rsplit('/', 1)[1])
    elif status == 200 and (h.get('Content-Length') or '').isdigit():
        size = int(h['Content-Length'])
    modified = None
    if h.get('Last-Modified'):
        try:
            modified = email.utils.parsedate_to_datetime(h['Last-Modified']).date().isoformat()
        except Exception:
            pass
    return {'status': status, 'size': size, 'modified': modified}


def sha256_of(url):
    """The file's sha256, or None if it could not be fetched whole as a PDF."""
    try:
        req = urllib.request.Request(url, headers={'User-Agent': UA})
        with urllib.request.urlopen(req, timeout=60) as r:
            if 'pdf' not in (r.headers.get('Content-Type') or '').lower():
                return None
            h = hashlib.sha256()
            for chunk in iter(lambda: r.read(1 << 16), b''):
                h.update(chunk)
            return h.hexdigest()
    except Exception:
        return None


def expand(urls, year):
    out = []
    for u in urls:
        for y in ((year, year + 1) if '{year}' in u else (None,)):
            v = u.replace('{year}', str(y)) if y else u
            if v not in out:
                out.append(v)
    return out


def check(config, get, year, digest=None):
    """(findings, reached): findings are (sheet name, what, url, detail) tuples. digest(url) is
    the file's sha256 (None if unavailable), asked only when a dated re-post may be the same file."""
    findings, reached = [], 0
    for sheet in config['sheets'].values():
        name, used = sheet['name'], sheet['used']
        got = get(used['url'])
        if got['status'] is not None:
            reached += 1
        if got['status'] is None:
            pass
        elif got['status'] not in (200, 206):
            findings.append((name, 'gone', used['url'], 'the copy we used (%s) now answers HTTP %s'
                             % (used['edition'], got['status'])))
        elif got['size'] != used['size'] or (got['modified'] and got['modified'] != used['modified']):
            # Only the date moved: re-posted with the same bytes is not a change.
            same_bytes = (got['size'] == used['size'] and used.get('sha256') and digest is not None
                          and digest(used['url']) == used['sha256'])
            if not same_bytes:
                findings.append((name, 'replaced', used['url'], 'the copy we used (%s) changed: %s bytes, modified %s'
                                 % (used['edition'], got['size'], got['modified'])))
        for url in expand(sheet.get('watch', []), year):
            if url == used['url']:
                continue
            w = get(url)
            if w['status'] is not None:
                reached += 1
            if w['status'] not in (200, 206) or not w['size'] or w['size'] == used['size']:
                continue
            if w['modified'] and w['modified'] <= used['modified']:
                continue
            findings.append((name, 'newer', url, '%s bytes, modified %s; ours is %s, modified %s'
                             % (w['size'], w['modified'], used['edition'], used['modified'])))
    return findings, reached


def markdown(findings):
    lines = []
    for name, what, url, detail in findings:
        label = {'gone': 'no longer served', 'replaced': 'changed in place',
                 'newer': 'newer sheet posted'}[what]
        lines.append('- **%s: %s**: %s  \n  %s' % (name, label, detail, url))
    lines += ['', 'To refresh: run `scripts/cvfr-sign-check.py` on the new sheet to list the legs whose printed '
              'altitudes disagree with `docs/data/cvfr-route-graph.json`, check each one by eye '
              '(`scripts/cvfr-altitude-extraction.md`), then record the sheet as `used` in '
              '`scripts/cvfr-sheets.json` (url, edition, size, modified, sha256).']
    return '\n'.join(lines)


def selftest():
    cfg = {'sheets': {
        'n': {'name': 'N', 'used': {'url': 'u/n', 'edition': '1/25', 'size': 10, 'modified': '2025-01-01'},
              'watch': ['w/n-{year}']},
        's': {'name': 'S', 'used': {'url': 'u/s', 'edition': '1/23', 'size': 20, 'modified': '2023-01-01'},
              'watch': ['w/s', 'w/old']},
    }}
    ok200 = lambda size, mod: {'status': 206, 'size': size, 'modified': mod}
    miss = {'status': 404, 'size': None, 'modified': None}
    quiet = {'u/n': ok200(10, '2025-01-01'), 'u/s': ok200(20, '2023-01-01'), 'w/s': ok200(20, '2023-01-01'),
             'w/old': ok200(5, '2022-01-01')}
    f, r = check(cfg, lambda u: quiet.get(u, miss), 2026)
    ok = f == [] and r == 6
    busy = dict(quiet, **{'u/n': miss, 'w/n-2027': ok200(11, '2027-01-02'), 'w/s': ok200(30, '2025-10-02'),
                          'u/s': ok200(20, '2024-02-02')})
    f, _ = check(cfg, lambda u: busy.get(u, miss), 2026)
    ok = ok and sorted((x[0], x[1], x[2]) for x in f) == [
        ('N', 'gone', 'u/n'), ('N', 'newer', 'w/n-2027'), ('S', 'newer', 'w/s'), ('S', 'replaced', 'u/s')]
    down = {'status': None, 'size': None, 'modified': None}
    f, r = check(cfg, lambda u: down, 2026)
    ok = ok and f == [] and r == 0
    # Re-posted: same size, only Last-Modified moved. With a recorded sha256 the bytes decide
    # (gov.il re-stamped the South sheet three times in a week, #3211 #3315).
    cfg['sheets']['s']['used']['sha256'] = 'aa'
    repost = dict(quiet, **{'u/s': ok200(20, '2026-12-17')})
    f, _ = check(cfg, lambda u: repost.get(u, miss), 2026, digest=lambda u: 'aa')
    ok = ok and f == []
    f, _ = check(cfg, lambda u: repost.get(u, miss), 2026, digest=lambda u: 'bb')
    ok = ok and [(x[0], x[1]) for x in f] == [('S', 'replaced')]
    f, _ = check(cfg, lambda u: repost.get(u, miss), 2026, digest=lambda u: None)   # download failed
    ok = ok and [(x[0], x[1]) for x in f] == [('S', 'replaced')]
    print('ok' if ok else 'FAIL')
    return 0 if ok else 1


def main():
    if '--selftest' in sys.argv:
        return selftest()
    config = json.loads(CONFIG.read_text(encoding='utf-8'))
    findings, reached = check(config, probe, datetime.date.today().year, digest=sha256_of)
    if not reached:
        print('CVFR sheets: gov.il unreachable')
        return 2
    print('CVFR sheets: %d change%s' % (len(findings), '' if len(findings) == 1 else 's'))
    if not findings:
        return 0
    md = markdown(findings)
    print(md)
    if '--md' in sys.argv:
        Path(sys.argv[sys.argv.index('--md') + 1]).write_text(md + '\n', encoding='utf-8')
    return 1


if __name__ == '__main__':
    sys.exit(main())
