#!/usr/bin/env python3
"""Turning points for CVFR legs whose published route bends (the route graph's `bend`).

The CAA's corridor layer (data.gov.il, dataset "cvfr", CVFR_SHP: one polygon, about 1.5 km wide, in the
Israeli grid) is traced along its middle between the leg's two points: the corridor is drawn on a 40 m
grid, the way found is the one that keeps farthest from its edges, and it is reduced to the fewest
corners that stay within a few hundred metres of it (TRACES). The length is compared with the distance printed on the
chart; one that disagrees by more than LENGTH_NM or 3% is not written.

Usage:
    python3 scripts/cvfr-bends.py CVFR_MOT.shp [--write]
"""
import heapq
import json
import math
import struct
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
GRAPH = ROOT / 'docs' / 'data' / 'cvfr-route-graph.json'
CELL_M, LENGTH_NM = 40.0, 0.3
# Few long parts first; a finer trace only where that cuts too much
# off the length or into an area the route goes round.
TRACES = ((330.0, 1.2), (170.0, 0.8), (90.0, 0.5))      # metres off the middle, shortest part in NM
NM = 1852.0

# Israeli TM Grid (EPSG:2039): GRS80, its false origin, and the seven parameters to WGS-84.
A, F = 6378137.0, 1 / 298.257222101
E2 = F * (2 - F)
K0, LON0, LAT0 = 1.0000067, math.radians(35.20451694444445), math.radians(31.73439361111111)
FE, FN = 219529.584, 626907.39
SHIFT = (-24.0024, -17.1032, -17.8444, -0.33077, -1.85269, 1.66969, 5.4248)


def meridian(p):
    e = E2
    return A * ((1 - e / 4 - 3 * e * e / 64 - 5 * e**3 / 256) * p - (3 * e / 8 + 3 * e * e / 32 + 45 * e**3 / 1024) * math.sin(2 * p)
                + (15 * e * e / 256 + 45 * e**3 / 1024) * math.sin(4 * p) - (35 * e**3 / 3072) * math.sin(6 * p))


def itm_to_wgs(x, y):
    e = E2
    mu = (meridian(LAT0) + (y - FN) / K0) / (A * (1 - e / 4 - 3 * e * e / 64 - 5 * e**3 / 256))
    e1 = (1 - math.sqrt(1 - e)) / (1 + math.sqrt(1 - e))
    p = mu + (3 * e1 / 2 - 27 * e1**3 / 32) * math.sin(2 * mu) + (21 * e1 * e1 / 16) * math.sin(4 * mu) + (151 * e1**3 / 96) * math.sin(6 * mu)
    ep = e / (1 - e)
    c, t = ep * math.cos(p)**2, math.tan(p)**2
    n, r = A / math.sqrt(1 - e * math.sin(p)**2), A * (1 - e) / (1 - e * math.sin(p)**2)**1.5
    d = (x - FE) / (n * K0)
    la = p - (n * math.tan(p) / r) * (d * d / 2 - (5 + 3 * t + 10 * c - 4 * c * c - 9 * ep) * d**4 / 24)
    lo = LON0 + (d - (1 + 2 * t + c) * d**3 / 6 + (5 - 2 * c + 28 * t) * d**5 / 120) / math.cos(p)
    tx, ty, tz, rx, ry, rz, ppm = SHIFT
    n = A / math.sqrt(1 - E2 * math.sin(la)**2)
    X, Y, Z = n * math.cos(la) * math.cos(lo), n * math.cos(la) * math.sin(lo), n * (1 - E2) * math.sin(la)
    s = math.pi / 648000
    rx, ry, rz, m = rx * s, ry * s, rz * s, 1 + ppm * 1e-6
    X, Y, Z = tx + m * (X - rz * Y + ry * Z), ty + m * (rz * X + Y - rx * Z), tz + m * (-ry * X + rx * Y + Z)
    q = math.hypot(X, Y)
    b = math.atan2(Z, q * (1 - E2))
    for _ in range(6):
        b = math.atan2(Z + E2 * A / math.sqrt(1 - E2 * math.sin(b)**2) * math.sin(b), q)
    return math.degrees(b), math.degrees(math.atan2(Y, X))


def corridor(path):
    """The polygon's rings, as (lat, lng)."""
    b = Path(path).read_bytes()
    c = b[108:]
    if struct.unpack('<i', c[:4])[0] != 5:
        raise SystemExit('not a polygon layer')
    parts, points = struct.unpack('<2i', c[36:44])
    starts = list(struct.unpack('<%di' % parts, c[44:44 + 4 * parts])) + [points]
    at = 44 + 4 * parts
    pts = [itm_to_wgs(*struct.unpack('<2d', c[at + 16 * i:at + 16 * i + 16])) for i in range(points)]
    return [pts[i:j] for i, j in zip(starts, starts[1:])]


def trace(rings, a, b, chart_nm, keep_out, margin_km=9):
    """The middle of the corridor from a to b, as (lat, lng), or None."""
    kx, ky = 111320 * math.cos(math.radians((a[0] + b[0]) / 2)), 111320.0
    x0, y0 = min(a[1], b[1]) * kx - margin_km * 1000, min(a[0], b[0]) * ky - margin_km * 1000
    w = int((max(a[1], b[1]) * kx + margin_km * 1000 - x0) / CELL_M)
    h = int((max(a[0], b[0]) * ky + margin_km * 1000 - y0) / CELL_M)
    xy = lambda p: ((p[1] * kx - x0) / CELL_M, (p[0] * ky - y0) / CELL_M)
    mask = np.zeros((h, w), bool)
    for r in rings:                                     # even-odd: the holes come out again
        q = [xy(p) for p in r]
        if max(p[0] for p in q) < 0 or min(p[0] for p in q) > w or max(p[1] for p in q) < 0 or min(p[1] for p in q) > h:
            continue
        im = Image.new('1', (w, h))
        ImageDraw.Draw(im).polygon(q, fill=1)
        mask ^= np.array(im)
    # How far in from the edge, in cells, by peeling.
    depth, cur, k = np.zeros((h, w), np.int16), mask.copy(), 0
    while cur.any() and k < 40:
        k += 1
        depth[cur] = k
        n = cur.copy()
        n[1:] &= cur[:-1]; n[:-1] &= cur[1:]; n[:, 1:] &= cur[:, :-1]; n[:, :-1] &= cur[:, 1:]
        if k % 2:                                        # every other peel takes the corners too: rounder
            n[1:, 1:] &= cur[:-1, :-1]; n[:-1, :-1] &= cur[1:, 1:]; n[1:, :-1] &= cur[:-1, 1:]; n[:-1, 1:] &= cur[1:, :-1]
        cur = n
    (sx, sy), (tx, ty) = [tuple(int(v) for v in xy(p)) for p in (a, b)]
    best, prev, heap = {(sx, sy): 0.0}, {}, [(0.0, sx, sy)]
    while heap:
        d, x, y = heapq.heappop(heap)
        if (x, y) == (tx, ty):
            break
        if d > best[(x, y)]:
            continue
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                u, v = x + dx, y + dy
                if (dx or dy) and 0 <= u < w and 0 <= v < h:
                    near = math.hypot(u - sx, v - sy) < 20 or math.hypot(u - tx, v - ty) < 20
                    g = depth[v, u]
                    if not g and not near:
                        continue
                    nd = d + math.hypot(dx, dy) * (1 + (12 / max(g, 1))**2)
                    if nd < best.get((u, v), 1e18):
                        best[(u, v)], prev[(u, v)] = nd, (x, y)
                        heapq.heappush(heap, (nd, u, v))
    if (tx, ty) not in prev:
        return None
    way, p = [], (tx, ty)
    while p != (sx, sy):
        way.append(p)
        p = prev[p]
    way = [((x + 0.5) * CELL_M, (y + 0.5) * CELL_M) for x, y in reversed(way)]
    way = [tuple(v * CELL_M for v in xy(a))] + way[3:-3] + [tuple(v * CELL_M for v in xy(b))]
    for tol, part in TRACES:
        out = corners(way, tol, part)
        nm = sum(math.dist(p, q) for p, q in zip(out, out[1:])) / NM
        geo = [((y + y0) / ky, (x + x0) / kx) for x, y in out]
        if near_length(nm, chart_nm) and not enters(geo, keep_out):
            break
    return geo, nm, mask, (lambda p: tuple(int(v) for v in xy(p)))


def near_length(nm, chart_nm):
    return abs(nm - chart_nm) <= max(LENGTH_NM, 0.03 * chart_nm)


def enters(way, areas):
    def inside(p, ring):
        c = False
        for (y1, x1), (y2, x2) in zip(ring, ring[1:] + ring[:1]):
            if (y1 > p[0]) != (y2 > p[0]) and p[1] < (x2 - x1) * (p[0] - y1) / (y2 - y1) + x1:
                c = not c
        return c
    return any(inside((p[0] + (q[0] - p[0]) * i / 200, p[1] + (q[1] - p[1]) * i / 200), r)
               for r in areas for p, q in zip(way, way[1:]) for i in range(201))


def corners(way, tol, part):
    keep = simplify(way, tol)
    # Corners closer together than a short part are one turn: their middle.
    out = [keep[0]]
    for p in keep[1:-1]:
        if len(out) > 1 and math.dist(out[-1], p) < part * NM:
            out[-1] = ((out[-1][0] + p[0]) / 2, (out[-1][1] + p[1]) / 2)
        elif math.dist(p, keep[0]) > part * NM * 0.6 and math.dist(p, keep[-1]) > part * NM * 0.6:
            out.append(p)
    out.append(keep[-1])
    return out


def simplify(pts, tol):
    if len(pts) < 3:
        return pts
    (ax, ay), (bx, by) = pts[0], pts[-1]
    L = math.hypot(bx - ax, by - ay) or 1
    far, at = max((abs((bx - ax) * (ay - y) - (ax - x) * (by - ay)) / L, i) for i, (x, y) in enumerate(pts))
    if far <= tol:
        return [pts[0], pts[-1]]
    return simplify(pts[:at + 1], tol)[:-1] + simplify(pts[at:], tol)


def main():
    rings = corridor(next(a for a in sys.argv[1:] if not a.startswith('--')))
    text = GRAPH.read_text(encoding='utf-8')
    g = json.loads(text)
    nodes, done = g['nodes'], 0
    areas = {a['id']: [tuple(p[:2]) for p in a['ring']]
             for a in json.loads((GRAPH.parent / 'airspace.json').read_text(encoding='utf-8'))['areas'] if a.get('ring')}
    for a, edges in g['edges'].items():
        for e in edges:
            if 'bend' not in e or a > e['to']:
                continue
            p, q = nodes[a], nodes[e['to']]
            keep_out = [areas[i] for i in e['bend'].get('clears', []) ]
            got = trace(rings, (p['lat'], p['lng']), (q['lat'], q['lng']), e['bend']['nm'], keep_out)
            if not got:
                print('%s-%s: no way through the corridor' % (a, e['to']))
                continue
            way, nm, mask, cell = got
            out = sum(1 for m, n in zip(way, way[1:]) for i in range(61)
                      for x, y in [cell((m[0] + (n[0] - m[0]) * i / 60, m[1] + (n[1] - m[1]) * i / 60))] if not mask[y, x]) / (61 * (len(way) - 1))
            ok = near_length(nm, e['bend']['nm']) and not enters(way, keep_out)
            print('%-13s chart %5.1f  traced %5.2f  straight %5.2f  turns %d  outside %2d%%  %s'
                  % (a + '-' + e['to'], e['bend']['nm'], nm, e['distanceNm'], len(way) - 2, out * 100, 'ok' if ok else 'NOT WRITTEN'))
            if not ok or len(way) < 3:
                continue
            done += 1
            via = [[round(v, 5) for v in w] for w in way[1:-1]]
            e['bend']['via'] = via
            back = next(x for x in edges_of(g, e['to']) if x['to'] == a)
            back['bend']['via'] = via[::-1]
    print('%d legs' % done)
    if '--write' in sys.argv:
        GRAPH.write_text(json.dumps(g, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


def edges_of(g, code):
    return g['edges'].get(code, [])


if __name__ == '__main__':
    main()
