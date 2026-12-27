#!/usr/bin/env python3
"""Read the yellow altitude tags off a CVFR sheet and compare them with the route graph.

    python3 scripts/cvfr-sign-check.py cvfr-south.pdf            # report, both directions per edge
    python3 scripts/cvfr-sign-check.py cvfr-south.pdf --all      # every edge, not only mismatches
    python3 scripts/cvfr-sign-check.py --selftest

When the CVFR sheets watcher (scripts/cvfr-sheets.py) reports a new edition, this is the first
pass over it. It does not edit docs/data/cvfr-route-graph.json: it lists the edges whose printed
tags disagree with the graph, and a person looks at each one (scripts/cvfr-altitude-extraction.md).

How a tag is read:

  where  The sheet is georeferenced from its own graticule (`pdftotext -bbox` tick labels): the
         meridians meet at an apex, a parallel is a circle about it. Graph nodes are placed with
         that, so no coordinates are copied.
  value  The altitude is real text in the PDF. Rotated tags come out of pdftotext in pieces
         ("30", "00"), so the pieces inside the tag's box are joined in reading order.
  way    The tag is a yellow blob (rendered at 300 dpi). Along its long axis, a pointed end has
         the centre line reaching past the sides; a notched (swallow-tail) end has it falling
         short. One pointed end: an arrow, flown in that direction. Pointed at both ends: the same
         altitude both ways (the double-ended tag in the extraction notes). A holding-pattern
         oval (about 1.8:1, against 3:1 for a tag) is not a route tag and is skipped.
  army   Army airways (armyAirway in the graph) are left out: the tags beside their blue
         lines are not their altitudes.
  edge   A tag belongs to the nearest edge within 22 pt that it lies parallel to (|cos| > 0.88); a
         bending edge is followed through its turning points (bend.via). A dense junction can still
         give a tag to a neighbour, which is why the report shows every value it found.

Needs pdftoppm/pdftotext (poppler) and numpy + Pillow (scripts/requirements-georef.txt).
"""
import argparse
import html
import json
import math
import re
import subprocess
import sys
import tempfile
from collections import deque
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
GRAPH = ROOT / 'docs' / 'data' / 'cvfr-route-graph.json'
DPI = 300
WORD = re.compile(r'<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)</word>')
TICK = re.compile(r"^(\d{2})°(\d{2})'(?:0\")?([NE])$")
BAND_PT = 22          # how far off the node-to-node line a tag may sit
PARALLEL = 0.88       # |cos| between tag axis and edge


def _np():
    try:
        import numpy as np
        from PIL import Image
    except ModuleNotFoundError as exc:
        raise SystemExit(f"Missing Python dependency {exc.name!r}; run "
                         "python3 -m pip install -r scripts/requirements-georef.txt") from exc
    Image.MAX_IMAGE_PIXELS = None
    return np, Image


# ---------------------------------------------------------------- georeference

def words(bbox_html):
    for m in WORD.finditer(bbox_html):
        x0, y0, x1, y1 = map(float, m.groups()[:4])
        yield html.unescape(m.group(5)).strip(), (x0 + x1) / 2, (y0 + y1) / 2


class Sheet:
    """lat/lon -> PDF points, from the sheet's graticule ticks (conic: apex + circles)."""

    def __init__(self, bbox_html):
        np, _ = _np()
        mer, par = {}, {}
        ticks = [(m, x, y) for t, x, y in words(bbox_html) for m in [TICK.match(t)] if m]
        # The labels of the sheet's own frame are the outermost: parallels down its sides, meridians
        # along its top and foot. The north sheet carries an inset with a graticule of its own, whose
        # labels put every point some way off (25 disagreements that were not there).
        ys, xs = [y for m, _, y in ticks if m.group(3) == 'E'], [x for m, x, _ in ticks if m.group(3) == 'N']
        for m, x, y in ticks:
            if min(abs(y - min(ys)), abs(y - max(ys))) > 12 if m.group(3) == 'E' else min(abs(x - min(xs)), abs(x - max(xs))) > 12:
                continue
            v = int(m.group(1)) + int(m.group(2)) / 60
            (mer if m.group(3) == 'E' else par).setdefault(round(v, 4), []).append((x, y))
        mer = {k: v for k, v in mer.items() if len(v) >= 2}
        if len(mer) < 2 or len(par) < 2:
            raise SystemExit('graticule not found on this sheet')
        rows, rhs = [], []
        for pts in mer.values():
            pts = sorted(pts, key=lambda p: p[1])
            (x0, y0), (x1, y1) = pts[0], pts[-1]
            nx, ny = -(y1 - y0), x1 - x0
            n = math.hypot(nx, ny)
            rows.append([nx / n, ny / n])
            rhs.append((nx * x0 + ny * y0) / n)
        self.apex = np.linalg.lstsq(np.array(rows), np.array(rhs), rcond=None)[0]
        ax, ay = self.apex
        self.theta = sorted((k, math.atan2(np.mean([p[0] for p in v]) - ax, np.mean([p[1] for p in v]) - ay))
                            for k, v in mer.items())
        self.radius = sorted((k, float(np.mean([math.hypot(x - ax, y - ay) for x, y in v]))) for k, v in par.items())
        self.lat_range = (self.radius[0][0], self.radius[-1][0])
        self.lon_range = (self.theta[0][0], self.theta[-1][0])

    @staticmethod
    def _lerp(v, tab):
        ks = [k for k, _ in tab]
        i = 0 if v <= ks[0] else (len(ks) - 2 if v >= ks[-1] else max(j for j in range(len(ks) - 1) if ks[j] <= v))
        return tab[i][1] + (tab[i + 1][1] - tab[i][1]) * (v - ks[i]) / (ks[i + 1] - ks[i])

    def xy(self, lat, lon):
        r, t = self._lerp(lat, self.radius), self._lerp(lon, self.theta)
        return self.apex[0] + r * math.sin(t), self.apex[1] + r * math.cos(t)

    def covers(self, lat, lon):
        return self.lat_range[0] <= lat <= self.lat_range[1] and self.lon_range[0] <= lon <= self.lon_range[1]


# ---------------------------------------------------------------- tags

def tag_mask(rgb):
    """The tags' saturated gold, not the paler yellow of built-up areas."""
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    return (r > 235) & (g > 190) & (g < 222) & (b < 40)


def blobs(mask, min_px=800):
    np, _ = _np()
    h, w = mask.shape
    seen = np.zeros(mask.shape, bool)
    for y, x in zip(*np.nonzero(mask)):
        if seen[y, x]:
            continue
        seen[y, x] = True
        q, pts = deque([(y, x)]), []
        while q:
            cy, cx = q.popleft()
            pts.append((cy, cx))
            for ny, nx in ((cy + 1, cx), (cy - 1, cx), (cy, cx + 1), (cy, cx - 1),
                           (cy + 2, cx), (cy - 2, cx), (cy, cx + 2), (cy, cx - 2)):
                if 0 <= ny < h and 0 <= nx < w and mask[ny, nx] and not seen[ny, nx]:
                    seen[ny, nx] = True
                    q.append((ny, nx))
        if len(pts) >= min_px:
            yield np.array(pts, float)


def shape(pts, scale):
    """Centre, axis direction and kind of one tag blob (pixel coords -> points by `scale`)."""
    np, _ = _np()
    c = pts.mean(0)
    q = pts - c
    _, vec = np.linalg.eigh(q.T @ q / len(q))
    ax = vec[:, 1]                                   # (dy, dx), long axis
    perp = np.array([-ax[1], ax[0]])
    t, u = q @ ax, q @ perp
    width = u.max() - u.min()

    def end(sign):                                   # >0 pointed, <0 notched
        tt = t * sign
        cen, side = tt[np.abs(u) < width * 0.08], tt[np.abs(u) > width * 0.3]
        return (cen.max() if len(cen) else tt.max()) - (side.max() if len(side) else tt.max())

    a, b = end(1) / scale, end(-1) / scale
    d = ax if a > b else -ax
    return {'cx': c[1] / scale, 'cy': c[0] / scale, 'dx': float(d[1]), 'dy': float(d[0]),
            'len': (t.max() - t.min()) / scale, 'width': width / scale,
            'both': min(a, b) > 1.0, 'ends': [round(float(a), 2), round(float(b), 2)],
            # A holding-pattern oval (about 1.8:1) is not a route tag (3:1 and longer).
            'oval': (t.max() - t.min()) < 2.4 * width}


def tag_value(tag, digit_words):
    """Join the digit pieces inside the tag's box in reading order; an altitude or None."""
    ax, pp = (tag['dx'], tag['dy']), (-tag['dy'], tag['dx'])
    inside = []
    for t, x, y in digit_words:
        dx, dy = x - tag['cx'], y - tag['cy']
        along, across = dx * ax[0] + dy * ax[1], dx * pp[0] + dy * pp[1]
        if abs(along) <= tag['len'] / 2 + 1 and abs(across) <= tag['width'] / 2 + 1:
            inside.append((along, t))
    found = set()
    for sign in (1, -1):
        v = ''.join(t for _, t in sorted(inside, key=lambda z: sign * z[0]))
        if v.isdigit() and not v.startswith('0') and 500 <= int(v) <= 12000 and int(v) % 100 == 0:
            found.add(int(v))
    return found.pop() if len(found) == 1 else None


# ---------------------------------------------------------------- edges

def nearest(tag, paths):
    """The path (a list of points) the tag sits on: (how far off, its key, cos of the angle), or None."""
    best = None
    for key, pts in paths.items():
        for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
            length = math.hypot(x1 - x0, y1 - y0)
            if length < 1:
                continue
            ux, uy = (x1 - x0) / length, (y1 - y0) / length
            along = ((tag['cx'] - x0) * ux + (tag['cy'] - y0) * uy) / length
            off = abs((tag['cx'] - x0) * uy - (tag['cy'] - y0) * ux)
            cos = tag['dx'] * ux + tag['dy'] * uy
            if -0.03 < along < 1.03 and off < BAND_PT and abs(cos) > PARALLEL and (best is None or off < best[0]):
                best = (off, key, cos)
    return best


def edge_tags(tags, paths):
    """{key: (values flown along the path, values flown back)}, each tag given to one path."""
    out = {k: (set(), set()) for k in paths}
    for tg in tags:
        hit = None if tg['val'] is None or tg['oval'] else nearest(tg, paths)
        if hit:
            _, key, cos = hit
            for way in ((0, 1) if tg['both'] else (0,) if cos > 0 else (1,)):
                out[key][way].add(tg['val'])
    return {k: (sorted(f), sorted(b)) for k, (f, b) in out.items()}


def compare(graph, sheet, tags):
    """One row per graph edge whose both ends are on this sheet."""
    nodes, edges = graph['nodes'], {}
    on = lambda k: k in nodes and sheet.covers(nodes[k]['lat'], nodes[k]['lng'])
    for a, lst in sorted(graph['edges'].items()):
        for e in lst:
            if on(a) and on(e['to']) and (e['to'], a) not in edges:
                edges[(a, e['to'])] = e
    paths = {(a, b): [sheet.xy(nodes[a]['lat'], nodes[a]['lng']), *(sheet.xy(*p) for p in (e.get('bend') or {}).get('via', [])),
                      sheet.xy(nodes[b]['lat'], nodes[b]['lng'])] for (a, b), e in edges.items()}
    read, rows = edge_tags(tags, paths), []
    for (a, b), e in edges.items():
        # An army airway's altitudes are not the civil yellow tags beside its blue line
        # (LLHB-NASIH sits next to a 2000 tag it does not fly), so it is not compared.
        if e.get('armyAirway'):
            continue
        fwd, back = read[(a, b)]
        gi, go = e.get('inboundAltitude'), e.get('outboundAltitude')
        ok = (not fwd or gi in fwd) and (not back or go in back)
        rows.append({'edge': f'{a}-{b}', 'graph': [gi, go], 'chart': [fwd, back], 'status': e.get('status'),
                     'agrees': ok, 'unread': not fwd and not back})
    return rows


# ---------------------------------------------------------------- run

def read_sheet(pdf):
    np, Image = _np()
    with tempfile.TemporaryDirectory() as tmp:
        subprocess.run(['pdftotext', '-bbox', str(pdf), f'{tmp}/w.html'], check=True, stderr=subprocess.DEVNULL)
        bbox = Path(f'{tmp}/w.html').read_text(encoding='utf-8')
        subprocess.run(['pdftoppm', '-r', str(DPI), '-png', '-singlefile', str(pdf), f'{tmp}/r'],
                       check=True, stderr=subprocess.DEVNULL)
        rgb = np.asarray(Image.open(f'{tmp}/r.png').convert('RGB')).astype(np.int16)
    sheet = Sheet(bbox)
    digits = [(t, x, y) for t, x, y in words(bbox) if re.fullmatch(r'\d{1,5}', t)]
    tags = []
    for pts in blobs(tag_mask(rgb)):
        tg = shape(pts, DPI / 72)
        tg['val'] = tag_value(tg, digits)
        tags.append(tg)
    return sheet, tags


def selftest():
    """Synthetic tags: an arrow, a double-ended tag, split text, and an edge read from them."""
    np, Image = _np()
    from PIL import ImageDraw
    img = Image.new('RGB', (400, 200), (245, 240, 225))
    d = ImageDraw.Draw(img)
    gold = (255, 210, 0)
    d.polygon([(20, 40), (150, 40), (180, 60), (150, 80), (20, 80), (40, 60)], fill=gold)     # arrow east
    d.polygon([(220, 120), (350, 120), (380, 140), (350, 160), (220, 160), (190, 140)], fill=gold)  # both ends
    d.ellipse([240, 20, 330, 70], fill=gold)                                                         # holding oval
    rgb = np.asarray(img).astype(np.int16)
    found = sorted((shape(p, 1.0) for p in blobs(tag_mask(rgb), min_px=200)), key=lambda t: t['cx'])
    ovals = [t for t in found if t['oval']]
    found = [t for t in found if not t['oval']]
    ok = len(found) == 2 and len(ovals) == 1
    arrow, both = found if ok else ({}, {})
    ok = ok and arrow['dx'] > 0.9 and not arrow['both'] and both['both']
    if ovals:
        ovals[0]['val'] = 4000
    ok = ok and edge_tags(ovals, {1: [(200, 45), (380, 45)]})[1] == ([], [])                       # oval: ignored
    ok = ok and tag_value(arrow, [('30', 85, 60), ('00', 115, 60)]) == 3000
    ok = ok and tag_value(arrow, [('35', 85, 60), ('00', 115, 60), ('7', 300, 10)]) == 3500
    arrow['val'], both['val'] = 3000, 2000
    ok = ok and edge_tags([arrow], {1: [(0, 60), (200, 60)]})[1] == ([3000], [])
    ok = ok and edge_tags([arrow], {1: [(200, 60), (0, 60)]})[1] == ([], [3000])
    ok = ok and edge_tags([both], {1: [(180, 140), (400, 140)]})[1] == ([2000], [2000])
    ok = ok and edge_tags([arrow], {1: [(100, 0), (100, 200)]})[1] == ([], [])                   # crossing: ignored
    two = edge_tags([arrow], {'near': [(0, 62), (200, 62)], 'far': [(0, 75), (200, 75)]})
    ok = ok and two == {'near': ([3000], []), 'far': ([], [])}                       # one tag, one edge
    ok = ok and edge_tags([arrow], {1: [(0, 0), (20, 60), (200, 60)]})[1] == ([3000], [])  # round a bend
    print('ok' if ok else 'FAIL')
    return 0 if ok else 1


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    ap.add_argument('pdf', nargs='?')
    ap.add_argument('--all', action='store_true', help='list every edge, not only disagreements')
    ap.add_argument('--json', help='write the rows here as JSON')
    ap.add_argument('--selftest', action='store_true')
    args = ap.parse_args()
    if args.selftest:
        return selftest()
    if not args.pdf:
        ap.error('a sheet PDF is required')
    sheet, tags = read_sheet(args.pdf)
    rows = compare(json.loads(GRAPH.read_text(encoding='utf-8')), sheet, tags)
    unread_tags = sum(1 for t in tags if t['val'] is None)
    print(f'{len(tags)} tags ({unread_tags} without a readable value), {len(rows)} edges on this sheet')
    fmt = lambda v: '/'.join(map(str, v)) or '-'
    for r in rows:
        if args.all or not r['agrees']:
            mark = '  ' if r['agrees'] else '!!'
            print(f"{mark} {r['edge']:<12} graph {r['graph'][0]}/{r['graph'][1]}   "
                  f"chart {fmt(r['chart'][0])} / {fmt(r['chart'][1])}   {r['status']}")
    if args.json:
        Path(args.json).write_text(json.dumps(rows, indent=1) + '\n', encoding='utf-8')
    return 0


if __name__ == '__main__':
    sys.exit(main())
