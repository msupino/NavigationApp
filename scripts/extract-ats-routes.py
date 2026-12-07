#!/usr/bin/env python3
"""Airways from the CAAI AIP ENR 3.1 (ATS routes) tables -> docs/data/ats-airways.json.

The tables are real text, so every value is the printed one: pdftotext -bbox hands over each
word with its box, words are grouped into rows, and rows are placed in columns whose x ranges
come from the header block repeated above every table (not from fixed offsets). Points name
their coordinates in print; segments sit between two points. A row the reader cannot place is
reported and skipped -- nothing is guessed.

Usage: extract-ats-routes.py [PDF] [--graph PATH] [--out PATH] [--check]
Exit: 0 ok; 1 --check and the output would change; 2 a point disagrees with the ATS graph.
"""
import argparse
import html
import json
import math
import pathlib
import re
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
DEFAULT_PDF = ROOT / 'docs/byop-enr/ENR-3.1_ATS-routes.pdf'
DEFAULT_GRAPH = ROOT / 'docs/data/ats-route-graph.json'
DEFAULT_OUT = ROOT / 'docs/data/ats-airways.json'

COORD_TOL_NM = 0.1
DIST_TOL_NM = 0.5
TRACK_TOL_DEG = 3.0
MAG_VAR_E = 5.0          # Israel, degrees east: magnetic = true - variation

# Misprints in the AIP itself, each proved from the AIP's own figures. Applied by exact printed
# string, so a corrected amendment simply stops matching; every use is in the run report.
ERRATA = {
    ('T99', 'GAFAZ', '0341732E'): ('0351732E',
        'T99 RAPIV (034 55 54E) -> GAFAZ is printed as track 089 (eastbound), which 034 17 32E '
        'contradicts; Z85 (p39) and the ENR 6.1 chart print 035 17 32E.'),
    ('L609', 'MZD', '0351729E'): ('0352330E',
        'L609 GEFEN -> MZD is printed as 119 deg / 7.5 NM, which 035 23 30E gives exactly (034 17 29E '
        'gives 161 deg / 4.3 NM); pages 4 and 28 and ENR 4.1 (vor.json) print 035 23 30E.'),
    ('Y142', 'MZD', '0352320E'): ('0352330E',
        'Pages 4 and 28 and ENR 4.1 (vor.json) print METZADA VOR/DME at 035 23 30E; this page alone '
        'prints 035 23 20E.'),
}

DESIG = re.compile(r'^[A-Z]{1,2}\d{1,3}$')
LAT = re.compile(r'^(\d{2})(\d{2})(\d{2}(?:\.\d+)?)([NS])$')
LNG = re.compile(r'^(\d{3})(\d{2})(\d{2}(?:\.\d+)?)([EW])$')
TRACK = re.compile(r'^(\d{3})°$')
UNIT = re.compile(r'\b(ACC|TMA|TWR|APP|DEP|Approach|Control|Radar)\b')
NOTE = re.compile(r'\((\d{1,2})\)')


def dms(m):
    v = int(m.group(1)) + int(m.group(2)) / 60 + float(m.group(3)) / 3600
    return round(-v if m.group(4) in 'SW' else v, 5)


def nm_between(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * 3440.065 * math.asin(math.sqrt(h))


def true_course(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    y = math.sin(lo2 - lo1) * math.cos(la2)
    x = math.cos(la1) * math.sin(la2) - math.sin(la1) * math.cos(la2) * math.cos(lo2 - lo1)
    return (math.degrees(math.atan2(y, x)) + 360) % 360


def read_rows(pdf):
    """[(page, y, [(x, text), ...])] in reading order, one entry per printed line."""
    out = subprocess.run(['pdftotext', '-bbox', str(pdf), '-'], capture_output=True, text=True, check=True).stdout
    rows = []
    for page, body in enumerate(re.split(r'<page ', out)[1:], 1):
        words = [(float(x0), float(y0), html.unescape(t)) for x0, y0, t in
                 re.findall(r'<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="[\d.]+" yMax="[\d.]+">(.*?)</word>', body)]
        words.sort(key=lambda w: (w[1], w[0]))
        page_rows = []
        for x, y, t in words:
            if page_rows and abs(page_rows[-1][1] - y) < 2.5:
                page_rows[-1][2].append((x, t))
            else:
                page_rows.append((page, y, [(x, t)]))
        for r in page_rows:
            r[2].sort()
        rows.extend(page_rows)
    return rows


def text(ws):
    return ' '.join(t for _, t in ws)


def is_running_head(ws):
    s = text(ws)
    return (s.startswith(('AIP', 'ISRAEL', 'CAA', 'ENR-3.1')) or 'AIRAC AMDT' in s
            or re.fullmatch(r'[\d\s\-A-Z]*\d{4}', s) is not None and len(ws) <= 4 and not DESIG.match(ws[0][1]))


def header_columns(block):
    """Column x ranges from one table header block (the rows from 'Route' to the arrow row)."""
    at = {}
    for _, _, ws in block:
        for x, t in ws:
            at.setdefault(t, x)
    left = at['Route']
    return {
        'left': left,
        'coord': at['Coordinates'],
        'dist': (at['Dist'] - 10, at['Upper'] - 10),
        'upper': (at['Upper'] - 10, at['Minimum'] - 5),
        'mea': (at['Minimum'] - 5, at['Lateral'] - 5),
        'lateral': (at['Lateral'] - 5, at['F'] - 25),
        'F': (at['F'] - 25, at['B'] - 20),
        'B': (at['B'] - 20, at['Controlling'] - 5),
        'remarks': at['Controlling'] - 5,
    }


def shift(cols, dx):
    out = {}
    for k, v in cols.items():
        out[k] = (v[0] + dx, v[1] + dx) if isinstance(v, tuple) else v + dx
    return out


def page_margins(rows):
    """Left edge of each page's running head: odd and even pages sit ~28 pt apart."""
    m = {}
    for page, y, ws in rows:
        if y < 50:
            m[page] = min(m.get(page, 1e9), ws[0][0])
    return m


def in_col(x, rng):
    return rng[0] <= x < rng[1]


def parse_number(s):
    s = s.strip()
    if re.fullmatch(r'FL\s*\d{2,3}', s):
        return 'FL' + re.sub(r'\D', '', s)
    if re.fullmatch(r'\d{1,3}(?:\s\d{3})?', s):
        return int(s.replace(' ', ''))
    return s or None


def parse_fl(words):
    """FL-series cell -> (fl, [note numbers]) or None when the column is empty."""
    s = ' '.join(words)
    m = re.search(r'\b(Odd|Even)\b', s, re.I)
    if not m:
        return None
    return m.group(1).lower(), sorted(set(NOTE.findall(s)), key=int)


def notes_from(s):
    """'(1) Only By ATC (2) H24' -> {'1': 'Only By ATC', '2': 'H24'}"""
    parts = NOTE.split(s)
    out = {}
    for i in range(1, len(parts) - 1, 2):
        body = parts[i + 1].strip(' ;.')
        if body and parts[i] not in out:
            out[parts[i]] = body
    return out


def segment(rows, route, a, b, report):
    """Build one segment from the rows printed between points a and b: [(row, cols)], each row
    with its own page's columns, since a segment can run across a page break."""
    tracks, dist, lim, mea, lat, F, B, rem = [], [], [], [], [], [], [], []
    for (page, y, ws), cols in rows:
        cells = {}
        for x, t in ws:
            if TRACK.match(t):
                tracks.append(int(TRACK.match(t).group(1)))
                continue
            for name in ('dist', 'upper', 'mea', 'lateral', 'F', 'B'):
                if in_col(x, cols[name]):
                    cells.setdefault(name, []).append(t)
                    break
            else:
                if x >= cols['remarks']:
                    cells.setdefault('rem', []).append(t)
                elif x >= cols['coord'] - 5:
                    report.append(f'SKIP {route} p{page}: unplaced "{t}" in {a}-{b}')
        dist += cells.get('dist', [])
        if 'upper' in cells:
            lim.append(' '.join(cells['upper']))
        if 'mea' in cells:
            mea.append(' '.join(cells['mea']))
        lat += cells.get('lateral', [])
        F += cells.get('F', [])
        B += cells.get('B', [])
        if 'rem' in cells:
            rem.append(' '.join(cells['rem']).strip())
    if not tracks or not dist or len(lim) < 2:
        report.append(f'SKIP {route}: {a}-{b} lacks track/distance/limits')
        return None
    fwd, bwd = parse_fl(F), parse_fl(B)
    unit, freq, klass, notes = split_remarks(rem)
    remarks = ' '.join(rem)
    seg = {
        'route': route, 'from': a, 'to': b,
        'distanceNm': float(dist[0]),
        'trackMag': tracks[0],
        'reverseTrackMag': tracks[1] if len(tracks) > 1 and bwd else None,
        'upper': parse_number(lim[0]),
        'lower': parse_number(lim[-1]),
        'mea': parse_number(mea[0]) if mea else None,
        'lateralNm': float(lat[0]) if lat else None,
        'forward': fwd, 'backward': bwd,
        'oneWay': bwd is None,
        'unit': unit, 'freq': freq, 'class': klass,
        'remarks': remarks,
        '_notes': notes,
    }
    if seg['mea'] == 0:
        seg['mea'] = None
    return seg


def split_remarks(lines):
    """Remarks-column lines -> (unit, [freq], class, {note: text}). A footnote runs on over the
    following lines until one names a unit, or starts a frequency, a class or another note."""
    unit, freq, klass, notes = [], [], [], {}
    cur, in_class = None, False
    for ln in lines:
        freq += re.findall(r'\b1\d{2}\.\d{2,3}\b', ln)
        if in_class or ln.startswith('{'):
            klass.append(ln.strip('{}'))
            in_class = '}' not in ln
            cur = None
            continue
        m = re.match(r'^((?:\(\d{1,2}\))+)\s*(.*)$', ln)
        if m:
            for n in NOTE.findall(m.group(1)):
                notes.setdefault(n, m.group(2))
            cur = NOTE.findall(m.group(1))
            continue
        if cur and not UNIT.search(ln) and not ln.startswith('Freq') and 'MHz' not in ln:
            for n in cur:
                if ln not in notes[n]:        # repeated after a page break
                    notes[n] = (notes[n] + ' ' + ln).strip()
            continue
        cur = None
        if ln.startswith('Freq') or 'MHz' in ln:
            continue
        unit.append(ln)
    clean = lambda t: re.sub(r'\s+', ' ', t).strip(' ;')
    uniq = lambda xs: list(dict.fromkeys(xs))     # a segment across a page break repeats its remarks
    unit, freq, klass = uniq(clean(u) for u in unit), uniq(freq), uniq(clean(k) for k in klass)
    return (' '.join(unit), freq, clean(' '.join(klass)).replace('Class ', ''),
            {k: clean(v) for k, v in notes.items()})


def resolve_when(seg, route_notes):
    local = seg.pop('_notes')
    for d in ('forward', 'backward'):
        v = seg[d]
        if v is None:
            continue
        fl, nums = v
        texts = [local.get(n) or route_notes.get(n) or f'note ({n}), see AIP' for n in nums]
        seg[d] = {'fl': fl, 'when': '; '.join(texts) if texts else 'H24'}


class CoordMismatch(Exception):
    pass


def parse_enr31(pdf):
    rows = read_rows(pdf)
    report = []
    routes, segments = {}, []
    points = {}                     # code -> (lat, lng, kind) as printed
    cols = None
    cols_page = None
    margins = page_margins(rows)
    route = None
    pending = []                    # rows since the last point of the current route
    last = None                     # last point code on the current route
    route_remark_rows = []
    in_route_remarks = False
    route_segs = []

    def close_route():
        if route is None:
            return
        notes = notes_from(' '.join(text(ws) for _, _, ws in route_remark_rows))
        rr = ' '.join(text(ws) for _, _, ws in route_remark_rows)
        routes[route]['remarks'] = re.sub(r'^Route Remarks:\s*', '', rr).strip()
        for s in route_segs:
            resolve_when(s, notes)
        routes[route]['usage'] = sorted({s[d]['when'] for s in route_segs for d in ('forward', 'backward')
                                         if s[d] and s[d]['when'] != 'H24'})

    i = 0
    while i < len(rows):
        page, y, ws = rows[i]
        first = ws[0][1]
        if first == 'Route' and i + 1 < len(rows) and rows[i + 1][2][0][1] == 'Designator':
            j = i
            while j < len(rows) and not any(t == '↑' for _, t in rows[j][2]):
                j += 1
            cols, cols_page = header_columns(rows[i:j + 1]), page
            i = j + 1
            continue
        if cols is not None and page != cols_page:
            cols, cols_page = shift(cols, margins.get(page, 0) - margins.get(cols_page, 0)), page
        if y < 55 or y > 775 or is_running_head(ws) or cols is None:
            i += 1
            continue
        if abs(ws[0][0] - cols['left']) < 4 and DESIG.match(first):
            close_route()
            route, last, pending, route_remark_rows, in_route_remarks, route_segs = first, None, [], [], False, []
            routes[route] = {'rnp': '', 'usage': [], 'remarks': '', 'points': [], 'skipped': []}
            i += 1
            continue
        if route is None:
            i += 1
            continue
        s = text(ws)
        if abs(ws[0][0] - cols['left']) < 4 and s.startswith('Route Remarks'):
            in_route_remarks = True
        if in_route_remarks:
            route_remark_rows.append(rows[i])
            i += 1
            continue
        if abs(ws[0][0] - cols['left']) < 4 and s.startswith('(RNAV') or s.startswith('(RNP'):
            routes[route]['rnp'] = s.strip('()').replace(' ONLY', ' only')
            i += 1
            continue
        lat_w = next(((x, t) for x, t in ws if LAT.match(t)), None)
        lng_w = next(((x, t) for x, t in ws if LNG.match(t)), None)
        if lat_w and lng_w:
            # The name is on the coordinates' own line or one close by -- but a squeezed table can
            # put the previous point's line within reach too, so take the nearest line with a name.
            near = sorted((r for r in rows[max(0, i - 3):i + 4] if r[0] == page and abs(r[1] - y) <= 12),
                          key=lambda r: abs(r[1] - y))
            name_words = []
            for r in near:
                ws_left = [t for x, t in r[2] if x < lat_w[0] - 2 and len(t) > 1]
                if r is not rows[i] and any(LAT.match(t) for _, t in r[2]):
                    continue            # another point's own line
                if any(re.fullmatch(r'[A-Z][A-Z\-]+|\([A-Z]{2,5}\)[A-Z]?', t) and t not in ('VOR/DME', 'NDB', 'DME')
                       for t in ws_left):
                    name_words = ws_left + [t for rr in near if rr is not r and abs(rr[1] - r[1]) <= 12
                                            and not any(LAT.match(q) for _, q in rr[2])
                                            for x, t in rr[2] if x < lat_w[0] - 2 and re.fullmatch(r'\([A-Z]{2,5}\)[A-Z]?|VOR/DME|NDB', t)]
                    break
            # '(MZD)I' on one page: a stray glyph after the ident is not part of it.
            ident = next((m.group(1) for m in (re.fullmatch(r'\(([A-Z]{2,5})\)[A-Z]?', t) for t in name_words) if m), None)
            names = [t for t in name_words if re.fullmatch(r'[A-Z][A-Z\-]+', t) and t not in ('VOR/DME', 'NDB', 'DME')]
            code = ident or (names[0] if names else None)
            if not code:
                report.append(f'SKIP {route} p{page}: point at {lat_w[1]} has no name')
                i += 1
                continue
            fix = ERRATA.get((route, code, lng_w[1])) or ERRATA.get((route, code, lat_w[1]))
            if fix:
                report.append(f'ERRATUM {route} {code}: printed {lng_w[1] if ERRATA.get((route, code, lng_w[1])) else lat_w[1]} '
                              f'read as {fix[0]} -- {fix[1]}')
                if LNG.match(fix[0]):
                    lng_w = (lng_w[0], fix[0])
                else:
                    lat_w = (lat_w[0], fix[0])
            kind = 'VOR/DME' if 'VOR/DME' in name_words else ('NDB' if 'NDB' in name_words else 'waypoint')
            p = (dms(LAT.match(lat_w[1])), dms(LNG.match(lng_w[1])), kind)
            if code in points and nm_between(points[code], p) > COORD_TOL_NM:
                raise CoordMismatch(f'{route}: {code} printed at two places in ENR 3.1 ({points[code][:2]} vs {p[:2]}); '
                                    'prove which is right and add an ERRATA entry')
            points.setdefault(code, p)
            # drop the name/ident rows the point itself owns from the segment data
            seg_rows = [(r, c) for r, c in pending
                        if not (r[0] == page and abs(r[1] - y) <= 12 and r[2][0][0] < lat_w[0])]
            if last is not None:
                sg = segment(seg_rows, route, last, code, report)
                if sg:
                    segments.append(sg)
                    route_segs.append(sg)
                else:
                    routes[route]['skipped'].append([last, code])
            routes[route]['points'].append(code)
            last, pending = code, []
            # A squeezed table prints the next segment's figures on the point's own line.
            rest = [(x, t) for x, t in ws if not (LAT.match(t) or LNG.match(t)) and x >= lat_w[0] - 2]
            if rest:
                pending.append(((page, y, rest), cols))
            i += 1
            continue
        pending.append((rows[i], cols))
        i += 1
    close_route()
    return {'routes': routes, 'segments': segments, 'points': points, 'report': report}


def build(pdf, graph_path):
    d = parse_enr31(pdf)
    report = list(d['report'])
    graph = json.loads(pathlib.Path(graph_path).read_text())
    nodes = graph.get('nodes', {})
    extra = {}
    coords = {}
    for code, (la, lo, kind) in sorted(d['points'].items()):
        n = nodes.get(code)
        if n is None:
            extra[code] = {'lat': la, 'lng': lo, 'kind': kind}
            report.append(f'EXTRA {code}: not in ATS graph, added from print')
        else:
            off = nm_between((n['lat'], n['lng']), (la, lo))
            if off > COORD_TOL_NM:
                raise CoordMismatch(f'{code}: ENR 3.1 prints {la},{lo}; ATS graph has {n["lat"]},{n["lng"]} ({off:.2f} NM apart)')
        coords[code] = (la, lo)
    for s in d['segments']:
        a, b = coords[s['from']], coords[s['to']]
        gc = nm_between(a, b)
        if abs(gc - s['distanceNm']) > DIST_TOL_NM:
            report.append(f"FLAG {s['route']} {s['from']}-{s['to']}: printed {s['distanceNm']} NM, great-circle {gc:.1f}")
        mag = (true_course(a, b) - MAG_VAR_E) % 360
        off = lambda t: abs((mag - t + 180) % 360 - 180)
        tag = f"{s['route']} {s['from']}-{s['to']}"
        # Some tables print the reverse track first; the forward one is whichever fits the course.
        if off(s['trackMag']) > 90 and s['reverseTrackMag'] is not None:
            s['trackMag'], s['reverseTrackMag'] = s['reverseTrackMag'], s['trackMag']
        if off(s['trackMag']) > TRACK_TOL_DEG:
            report.append(f"FLAG {tag}: printed {s['trackMag']}°, computed {mag:.0f}°")
    data = {
        'version': 1,
        'source': 'CAAI AIP ENR 3.1 ATS routes, read by scripts/extract-ats-routes.py from docs/byop-enr/ENR-3.1_ATS-routes.pdf. Values as printed; a row the reader could not place is left out, never guessed.',
        'edition': 'AIRAC AMDT 001/2025',
        'extraPoints': extra,
        'routes': d['routes'],
        'segments': d['segments'],
    }
    return data, report


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('pdf', nargs='?', default=str(DEFAULT_PDF))
    ap.add_argument('--graph', default=str(DEFAULT_GRAPH))
    ap.add_argument('--out', default=str(DEFAULT_OUT))
    ap.add_argument('--check', action='store_true')
    a = ap.parse_args()
    try:
        data, report = build(a.pdf, a.graph)
    except CoordMismatch as e:
        print('ERROR', e, file=sys.stderr)
        return 2
    for line in report:
        print(line)
    print(f"{len(data['routes'])} routes, {len(data['segments'])} segments, {len(data['extraPoints'])} extra points")
    out = json.dumps(data, indent=1, ensure_ascii=False) + '\n'
    p = pathlib.Path(a.out)
    if a.check:
        if not p.exists() or p.read_text() != out:
            print(f'{p} is out of date: run scripts/extract-ats-routes.py', file=sys.stderr)
            return 1
        return 0
    p.write_text(out)
    return 0


if __name__ == '__main__':
    sys.exit(main())
