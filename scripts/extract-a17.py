#!/usr/bin/env python3
"""Read the domestic AIP (PAMAT) chapter A-17's coordinate tables.

A-17 is the governing publication for domestic flights: every prohibited (LLP), restricted (LLR)
and danger (LLD) area, and the LLU circles closed to drones, light sport and off-route helicopters.
AIP ENR 5.1 (scripts/extract-airspace.py) carries only some of them.

Input: scripts/a17/*.pdf, annexes B, C and D cut from the full book the CAA posts on
https://www.gov.il/he/pages/aip (`qpdf book.pdf --pages . 64-81 -- annexes.pdf`).

The table is read cell by cell: the ruled lines across it are found on the rendered page and each
area is read between two of them, so a row cannot slip into its neighbour. What the table gets
wrong, or says in words, is in FIXES with the reason. An area that cannot be read stops the script.

Needs poppler (pdftotext, pdftoppm), numpy and Pillow.

Usage:
    python3 scripts/extract-a17.py            # report only
    python3 scripts/extract-a17.py --write    # ultralight-areas.json, and A-17 into airspace.json
"""
import importlib.util
import json
import math
import re
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
PDF = ROOT / 'scripts' / 'a17' / 'A-17_annexes-B-C-D_2-26.pdf'
EDITION = 'update 2/26, 26 NOV 2026'
NAMES = ROOT / 'scripts' / 'a17' / 'names.json'
AIRSPACE = ROOT / 'docs' / 'data' / 'airspace.json'
LLU = ROOT / 'docs' / 'data' / 'ultralight-areas.json'
PAGES_B, PAGES_C, PAGE_D = range(1, 14), range(14, 18), 18
DPI = 100

_spec = importlib.util.spec_from_file_location('enr', ROOT / 'scripts' / 'extract-airspace.py')
enr = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(enr)

WORD = re.compile(r'<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)</word>')
CODE = re.compile(r'^LL[PRDU]\d+[AB]?$')
HEB = re.compile('[֐-׿]')
KM = 'ק"מ'


def words(page):
    out = subprocess.run(['pdftotext', '-bbox', '-f', str(page), '-l', str(page), str(PDF), '-'],
                         capture_output=True, text=True, check=True).stdout
    got = []
    for x0, y0, x1, y1, t in WORD.findall(out):
        t = t.replace('&quot;', '"').replace('&apos;', "'").replace('&amp;', '&')
        got.append((float(x0), (float(y0) + float(y1)) / 2, float(x1), t[::-1] if HEB.search(t) else t))
    return got


def cells(page):
    """The words between each two ruled lines that cross the whole table."""
    with tempfile.TemporaryDirectory() as d:
        subprocess.run(['pdftoppm', '-r', str(DPI), '-gray', '-f', str(page), '-l', str(page), '-singlefile',
                        str(PDF), d + '/p'], check=True, stderr=subprocess.DEVNULL)
        ink = np.array(Image.open(d + '/p.pgm')) < 150
    ys = []
    for y in np.nonzero(ink.sum(1) > 0.56 * ink.shape[1])[0]:
        if ys and y - ys[-1] <= 3:
            ys[-1] = y
        else:
            ys.append(y)
    ys = [y * 72 / DPI for y in ys]
    ws = words(page)
    return [c for c in ([w for w in ws if a < w[1] < b] for a, b in zip(ys, ys[1:])) if c]


def lines(ws):
    out = []
    for w in sorted(ws, key=lambda w: w[1]):
        if out and abs(out[-1][0] - w[1]) < 3.2:
            out[-1][1].append(w)
        else:
            out.append((w[1], [w]))
    return [sorted(l) for _, l in out]


def point(text):
    n = re.findall(r'\d+(?:\.\d+)?', text)
    if len(n) != 6 or not re.search('[NE]', text):
        return None
    v = [float(x) for x in n]
    p = (v[0] + v[1] / 60 + v[2] / 3600, v[3] + v[4] / 60 + v[5] / 3600)
    return p if 29 < p[0] < 34 and 33 < p[1] < 36.5 else None


def tidy(text):
    """Decimals the PDF took apart: `17' . 13 00"` is 17' 13.00", and "4 . 5" is 4.5."""
    text = re.sub(r"' \. (\d+) (\d+)\"", r"' \1.\2\"", text)
    return re.sub(r'(\d) \. (\d)', r'\1.\2', text)


def radius_m(text):
    m = re.search(r'\d+(?:\.\d+)?', text)
    if m and ('מטר' in text or " מ' " in text):
        return float(m.group())
    if m and 'מייל ימי' in ' '.join(reversed(text.split())):
        return float(m.group()) * enr.NM_M
    if KM not in text:
        return None
    return 1000 * (float(m.group()) if m else 1 if 'אחד' in text else 0.5)


def limit(tokens):
    t = ' '.join(tokens)
    m = re.search(r'\d+', t.replace(',', ''))
    if 'UNL' in t:
        return None
    if m:
        return (-1 if '(-)' in t else 1) * int(m.group())
    return 0 if 'GND' in t or 'MSL' in t else 'unread'


def read_b():
    """{code: {'pts': [...], 'circle': (centre, metres) or None, 'enr': bool, 'lower', 'upper'}}"""
    out = {}
    for page in PAGES_B:
        cs = cells(page)
        # Everything right of the coordinates is limits, name, code.
        edge = max(w[2] for c in cs for w in c if w[3] == 'E' and any(CODE.match(x[3]) for x in c))
        for c in cs:
            code = [w[3] for w in c if CODE.match(w[3]) and w[0] > edge]
            if not code:
                continue
            a = out.setdefault(code[0], {'pts': [], 'circle': None, 'enr': False, 'text': []})
            r = None
            for l in lines([w for w in c if w[0] < edge]):
                t = tidy(' '.join(w[3] for w in l))
                p = point(t)
                if p and r:
                    a['circle'], r = (p, r), None
                elif p:
                    a['pts'].append(p)
                else:
                    a['text'].append(t)
                    a['enr'] = a['enr'] or 'ENR5.1' in t
                    r = radius_m(t) or r
            right = sorted((w for w in c if w[0] >= edge and re.search(r'GND|MSL|UNL|^\(?-?\)?\d+$', w[3])), key=lambda w: w[0])
            low = [w[3] for w in right if w[0] < right[0][0] + 12]
            a['lower'], a['upper'] = limit(low), limit([w[3] for w in right if w[0] >= right[0][0] + 12])
    return out


def read_c():
    out = []
    for page in PAGES_C:
        for c in cells(page):
            code = next((w for w in c if CODE.match(w[3])), None)
            if not code:
                continue
            ns, es = ([w for w in sorted(c, key=lambda w: w[1]) if re.search(r'\d"' + k + '$', w[3])] for k in 'NE')
            pts = [point(n[3] + ' ' + e[3]) for n, e in zip(ns, es)]
            if not pts or None in pts or len(ns) != len(es):
                raise SystemExit('%s: coordinates not read' % code[3])
            right = [w for w in c if w[0] > es[0][2] and w is not code]
            unit = next((w for w in right if 'מטר' in w[3]), None)
            digits = num = None
            # The name is the column next to the code; between it and the coordinates is the radius,
            # or the words "airspace 1" / "airspace 2" of an area given by corners.
            part = [w for w in right if w[3] in ('מרחב', 'אווירי', "מס'") or (not unit and w[3].isdigit())]
            left = max([w[2] for w in ([unit] if unit else part)])
            name = ' '.join(w[3] for l in lines([w for w in right if w[0] >= left]) for w in sorted(l, key=lambda w: -w[0]))
            if unit:
                digits = re.search(r'\d+', unit[3])      # "1000" and its unit are sometimes one word
                if digits:                               # reversed with the Hebrew: put it back
                    r = int(digits.group()[::-1])
                else:
                    num = min((w for w in right if w[3].isdigit()), key=lambda w: abs(w[0] - unit[0]))
                    r = int(num[3])
                    name = name[:-len(num[3])].strip() if name.endswith(' ' + num[3]) else name
                if r not in (100, 150, 200, 250, 300, 500, 1000, 1500, 2000):
                    raise SystemExit('%s: radius read as %s' % (code[3], r))
                out.append({'code': code[3], 'name': name, 'lat': round(pts[0][0], 5), 'lng': round(pts[0][1], 5), 'radius_m': r})
                continue
            zones = split_zones(pts) if code[3] == 'LLU22' else [pts]
            for n, z in enumerate(zones):
                out.append({'code': code[3] + ('AB'[n] if len(zones) > 1 else ''), 'name': name,
                            'ring': [[round(a, 5), round(b, 5)] for a, b in z]})
    return out


def split_zones(pts):
    """LLU22 is two airspaces in one cell; the second starts where the first corner is repeated."""
    k = pts.index(pts[0], 1)
    return [pts[:k], pts[k:]]


def read_d():
    out = {}
    for c in cells(PAGE_D):
        code = next((w[3] for w in c if CODE.match(w[3])), None)
        if not code:
            continue
        t = [w[3] for w in sorted(c)]
        n = enr.DMS.search(re.sub(r'(\d) N', r'\1N', re.sub(r'(\d) E', r'\1E', ' '.join(t))).replace('N ', 'N 0'))
        if not n:
            raise SystemExit('%s: no centre read (%s)' % (code, t))
        g = n.groups()
        nm = float(next(x for x in t if re.match(r'^0\.\d+$', x)))
        top = int(next(x for x in t if re.match(r'^\d,\d{3}$', x)).replace(',', ''))
        out[code] = {'pts': [], 'circle': ((enr._dms(*g[:3]), enr._dms(*g[3:])), nm * enr.NM_M), 'enr': False,
                     'text': [], 'lower': 0, 'upper': top}
    return out


# --- where the table is not enough ----------------------------------------------------------
# Boundary taken from AIP ENR 5.1, which has it whole: A-17 prints LLP12's corners out of order,
# describes the others with an arc or the Egyptian border, or leaves a corner of LLR801 out. Every
# corner A-17 does print must still lie on that boundary (within ENR_TOLERANCE_M).
FROM_ENR = {'LLP12', 'LLP15', 'LLR20', 'LLR27', 'LLR801'}
ENR_TOLERANCE_M = 60


def fix(code, a, b, was):
    """The ring for an area A-17 words or misprints, or None when the cell can be taken as it is."""
    pts, circle = a['pts'], a['circle']
    if code == 'LLP16':       # the last corner printed belongs after the fifth
        return pts[:5] + pts[-1:] + pts[5:-1]
    if code == 'LLP41':       # its other two corners are printed inside LLP42's cell
        return pts + b['LLP42']['pts']
    if code == 'LLP42':
        return enr.circle_ring(*circle[0], circle[1])
    if code == 'LLR803':      # the corner on LLR801's edge is printed last (AIP ENR 5.1 has the same)
        return [pts[i] for i in (0, 1, 4, 3, 2)]
    if code in ('LLP172', 'LLP173'):    # from the first corner along LLP13's circle to the second, anticlockwise
        centre, r = b['LLP13']['circle']
        ring = pts[:1] + enr.arc_ring(centre, r, pts[0], pts[1], False) + pts[1:]
        if code == 'LLP172':  # one corner is printed again after the area has closed
            return ring[:ring.index(pts[0], 1)]
        # LLP173's last two corners are missing from A-17; AIP ENR 5.1 has them, and 40 sq NM with them
        last = [tuple(p) for p in was['ring'][-2:]]
        if [tuple(round(v, 3) for v in p) for p in last] != [(31.548, 34.928), (31.665, 34.995)]:
            raise SystemExit('LLP173: AIP ENR 5.1 changed, look at its last corners again')
        return ring + last
    if code in ('LLD37', 'LLD38'):      # a circle about the first point, cut by the line between the other two
        centre, north, south = pts[0], pts[1], circle[0]
        return enr.arc_ring(centre, circle[1], *((north, south) if code == 'LLD37' else (south, north)), False)
    if code == 'LLR31':       # half a circle, facing east
        return [enr._dest(*circle[0], d, circle[1]) for d in range(0, 181, 5)]
    if code == 'LLD28':       # half a circle, to the north; its cut along road 4 has no coordinates: left whole
        return [enr._dest(*circle[0], d, circle[1]) for d in range(-90, 91, 5)]
    return None


# The chapter's text governs over its table. LLP11: closed at any height (the table's 8000 ft is for
# airline flights in the TMA).
UPPER = {'LLP11': None}
FIRING = 'Firing area: active Sun 06:00 - Thu 21:00 local (eve of a holiday until 14:00), or as NOTAM'
NOTES = {'LLR30': FIRING, 'LLR100': FIRING, 'LLR900': FIRING,
         'LLP18': 'Up to 4000 ft for flights other than air carriers',
         'LLR31': 'Closed to balloon flights only',
         'LLD28': 'Parachuting. Cut on its east side along road 4 and the railway; drawn whole',
         'LLD29': 'Parachuting', 'LLD37': 'Parachuting', 'LLD38': 'Parachuting'}
FIRING_HE = 'שטח אש: פעיל מיום ראשון 06:00 עד יום חמישי 21:00 (ערב חג עד 14:00), או לפי NOTAM'
NOTES_HE = {'LLR30': FIRING_HE, 'LLR100': FIRING_HE, 'LLR900': FIRING_HE,
            'LLP18': 'עד 4000 רגל לטיסות שאינן של מוביל אווירי', 'LLR31': 'סגור לטיסת בלונים בלבד',
            'LLD28': 'הצנחה. קטום במזרח לאורך כביש 4 ומסילת הרכבת; מצויר במלואו',
            'LLD29': 'הצנחה', 'LLD37': 'הצנחה', 'LLD38': 'הצנחה'}
KIND = {'P': 'prohibited', 'R': 'restricted', 'D': 'danger'}


def metres_to(p, ring):
    k = 111320 * math.cos(math.radians(p[0]))
    best = 1e9
    for a, c in zip(ring, ring[1:] + ring[:1]):
        ax, ay, bx, by = (a[1] - p[1]) * k, (a[0] - p[0]) * 111320, (c[1] - p[1]) * k, (c[0] - p[0]) * 111320
        dd = (bx - ax) ** 2 + (by - ay) ** 2
        t = 0 if not dd else max(0, min(1, -(ax * (bx - ax) + ay * (by - ay)) / dd))
        best = min(best, math.hypot(ax + t * (bx - ax), ay + t * (by - ay)))
    return best


def crosses_itself(ring):
    def side(a, b, c):
        return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    n = len(ring)
    e = [(ring[i], ring[(i + 1) % n]) for i in range(n)]
    return any(side(*e[i], e[j][0]) * side(*e[i], e[j][1]) < 0 and side(*e[j], e[i][0]) * side(*e[j], e[i][1]) < 0
               for i in range(n) for j in range(i + 2, n) if not (i == 0 and j == n - 1))


def build(enr_areas):
    b = {**read_b(), **read_d()}
    names = json.loads(NAMES.read_text(encoding='utf-8'))
    old = {a['id']: a for a in enr_areas}
    out = []
    for code, a in b.items():
        was = old.get(code)
        if a['enr'] or code in FROM_ENR:
            if not was:
                raise SystemExit('%s: A-17 refers to AIP ENR 5.1, which has no boundary for it' % code)
            ring = was['ring']
            off = [round(metres_to(p, ring)) for p in a['pts']]
            if off and max(off) > ENR_TOLERANCE_M:
                raise SystemExit('%s: A-17 corners are %s m off the AIP boundary' % (code, off))
        else:
            ring = fix(code, a, b, was) or a['pts'] or enr.circle_ring(*a['circle'][0], a['circle'][1])
        ring = [[round(p[0], 6), round(p[1], 6)] for p in ring]
        if ring[0] == ring[-1]:
            ring.pop()
        if len(ring) < 3 or crosses_itself(ring):
            raise SystemExit('%s: not a closed area' % code)
        upper = UPPER.get(code, a['upper'])
        if 'unread' in (a['lower'], upper):
            raise SystemExit('%s: heights not read' % code)
        out.append({'id': code, 'kind': KIND[code[2]], 'name': '%s (%s)' % (names[code]['en'], code),
                    'nameHe': '%s (%s)' % (names[code]['he'], code),
                    'upperFt': upper, 'lowerFt': a['lower'],
                    'activity': was['activity'] if was else [], 'hours': was['hours'] if was else [],
                    'byNotam': code == 'LLR27' or bool(was and was['byNotam']),
                    'notes': NOTES.get(code) or (was['notes'] if was else ''),
                    **({'notesHe': NOTES_HE[code]} if code in NOTES_HE else {}),
                    **({'balloonsOnly': True} if code == 'LLR31' else {}),
                    'areaNm2': round(enr.ring_area_nm2(ring), 2), 'source': 'A-17 ' + EDITION, 'ring': ring})
    return out


def main():
    p_areas, _ = enr.read_enr51(enr.pdf_columns(enr.ENR51))
    a17 = build(p_areas)
    llu = read_c()
    codes = {a['id'] for a in a17}
    only_aip = [a for a in p_areas if a['id'] not in codes]
    print('A-17 %s: %d areas, %d LLU; only in AIP ENR 5.1: %s'
          % (EDITION, len(a17), len(llu), ', '.join(a['id'] for a in only_aip)))
    if '--write' not in sys.argv:
        return 0
    doc = json.loads(AIRSPACE.read_text(encoding='utf-8'))
    # The controlled airspace (TMA, CTR) stays as extract-airspace.py wrote it.
    doc['areas'] = a17 + only_aip + [a for a in doc['areas'] if a['kind'] in ('tma', 'ctr')]
    doc['source'] = ('Prohibited, restricted and danger areas: CAAI domestic AIP (PAMAT) A-17, %s, read by '
                     'scripts/extract-a17.py, with AIP ENR 5.1 for the boundaries it refers to. TMA and CTR: AIP '
                     'ENR 2.1, AD 2.17 and, for LLHZ and LLIB, the domestic AIP, read by scripts/extract-airspace.py.' % EDITION)
    doc['generatedBy'] = 'scripts/extract-airspace.py, then scripts/extract-a17.py'
    # One area to a line: a changed area is one changed line, and the file is half the size.
    head = {k: v for k, v in doc.items() if k != 'areas'}
    AIRSPACE.write_text(json.dumps(head, ensure_ascii=False, indent=1)[:-2] + ',\n "areas": [\n'
                        + ',\n'.join('  ' + json.dumps(a, ensure_ascii=False, separators=(',', ':')) for a in doc['areas'])
                        + '\n ]\n}\n', encoding='utf-8')
    was = json.loads(LLU.read_text(encoding='utf-8'))
    was.update(_comment=was['_comment'].replace('Each is a CIRCLE:', 'Each is a circle (LLU22A, LLU22B and LLU55: a ring of corners):'),
               source='CAAI domestic AIP (PAMAT) A-17, annex C (%s), read by scripts/extract-a17.py' % EDITION,
               shape='circle, or ring for an area given by corners', generatedAt='2026-12-26', count=len(llu), areas=llu)
    LLU.write_text(json.dumps(was, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print('wrote %s, %s' % (AIRSPACE.relative_to(ROOT), LLU.relative_to(ROOT)))
    return 0


if __name__ == '__main__':
    sys.exit(main())
