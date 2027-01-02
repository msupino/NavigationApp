#!/usr/bin/env python3
"""Read the CAAI AIP's airspace sections into docs/data/airspace.json.

Sources (PDFs in docs/byop-enr/, pulled from the AIP index's own bundle):
  ENR 5.1 -- prohibited (LLP*) and restricted (LLR*) areas
  ENR 2.1 -- the Ben-Gurion TMA sectors

The AIP writes a boundary the way a controller reads it out: a list of corners,
sometimes a circle, sometimes "then a clockwise arc radius 47 NM centered on X".
This turns that prose into closed rings of lat/lng, because a route check needs
geometry rather than a description of one.

Refuses rather than guesses. An area whose boundary cannot be read exactly --
"along the Israel/Lebanon cease-fire line" is a border, not a bearing -- is
reported and left out, with its identifier printed, so nobody has to trust that
a missing area was noticed.

Usage:
    python3 scripts/extract-airspace.py            # report only
    python3 scripts/extract-airspace.py --write    # write docs/data/airspace.json
    python3 scripts/extract-airspace.py --ctr      # replace only the control zones in it

Then run scripts/extract-a17.py --write: the domestic AIP's chapter A-17 replaces the ENR 5.1
areas it also lists, and adds the many only it has.
"""
import json
import math
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PDF_DIR = ROOT / 'docs' / 'byop-enr'
OUT = ROOT / 'docs' / 'data' / 'airspace.json'

ENR51 = PDF_DIR / 'ENR-5.1_prohibited-restricted-danger.pdf'
ENR21 = PDF_DIR / 'ENR-2.1_FIR-TMA.pdf'
# One AD 2.17 "ATS Airspace" block per controlled aerodrome: the CTR every VFR flight in
# and out of that field has to talk its way through.
AD2 = [
    (PDF_DIR / 'AD-2.2_LLHA_Haifa.pdf', 'LLHA', 'Haifa CTR'),
    (PDF_DIR / 'AD-2.5_LLBG_Ben-Gurion.pdf', 'LLBG', 'Ben-Gurion CTR'),
    (PDF_DIR / 'AD-2.7_LLER_Eilat-Ramon.pdf', 'LLER', 'Eilat Ramon CTR'),
]

NM_M = 1852.0
KM_M = 1000.0


# The AIP prints these tables in three columns -- boundary, vertical limits, remarks --
# and a plain text dump interleaves them: the boundary of LLR20 reads "...arc radius H24
# 1.6 NM centered on", with the remarks column spliced into the middle of a sentence. So
# read word positions instead and cut the columns apart by x before reading a word of it.
WORD = re.compile(r'<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="[\d.]+" yMax="[\d.]+">([^<]*)</word>')
COL_LIMITS_X = 270.0        # boundary column ends here
COL_REMARKS_X = 395.0       # remarks column starts here


def _unescape(w):
    return (w.replace('&amp;', '&').replace('&lt;', '<').replace('&gt;', '>')
             .replace('&quot;', '"').replace('&apos;', "'"))


def pdf_columns(path):
    """[(boundary, limits, remarks)] -- one triple per printed line, in order."""
    xml = subprocess.run(['pdftotext', '-bbox-layout', str(path), '-'],
                         capture_output=True, text=True, check=True).stdout
    rows = []
    for page in xml.split('<page ')[1:]:
        words = [(float(x), float(y), _unescape(t)) for x, y, t in WORD.findall(page)]
        lines = {}
        for x, y, t in words:
            lines.setdefault(round(y / 3), []).append((x, t))
        for key in sorted(lines):
            line = sorted(lines[key])
            left = ' '.join(t for x, t in line if x < COL_LIMITS_X)
            mid = ' '.join(t for x, t in line if COL_LIMITS_X <= x < COL_REMARKS_X)
            right = ' '.join(t for x, t in line if x >= COL_REMARKS_X)
            rows.append((left, mid, right))
    return rows


def pdf_text(path):
    """The boundary column only, one line per printed line."""
    return '\n'.join(left for left, _, _ in pdf_columns(path))


# --- coordinates -------------------------------------------------------------
# Three spellings appear, sometimes in the same document:
#   325141N 0350521E     (DDMMSS)
#   32°19'17"N 34°37'14"E
#   3306N 03506E         (DDMM, the FIR outline)
DMS = re.compile(r"(\d{2})(\d{2})(\d{2})N\s*0?(\d{2,3})(\d{2})(\d{2})E")
DMS_SYM = re.compile(r"(\d{1,2})°\s*(\d{1,2})'\s*(\d{1,2})\"?N\s*0?(\d{1,3})°\s*(\d{1,2})'\s*(\d{1,2})\"?E")
DM = re.compile(r"\b(\d{2})(\d{2})N\s*0?(\d{2,3})(\d{2})E")


def _dms(d, m, s):
    return int(d) + int(m) / 60.0 + int(s) / 3600.0


def parse_points(text):
    """Every coordinate in `text`, in the order it is written."""
    found = []
    for m in DMS.finditer(text):
        found.append((m.start(), _dms(m.group(1), m.group(2), m.group(3)),
                      _dms(m.group(4), m.group(5), m.group(6))))
    for m in DMS_SYM.finditer(text):
        found.append((m.start(), _dms(m.group(1), m.group(2), m.group(3)),
                      _dms(m.group(4), m.group(5), m.group(6))))
    if not found:
        for m in DM.finditer(text):
            found.append((m.start(), _dms(m.group(1), m.group(2), 0),
                          _dms(m.group(3), m.group(4), 0)))
    found.sort()
    return [(round(lat, 6), round(lng, 6)) for _, lat, lng in found]


# --- arcs and circles --------------------------------------------------------
def _dest(lat, lng, bearing_deg, dist_m):
    """A point `dist_m` from (lat,lng) on `bearing_deg`. Spherical is plenty at
    these distances -- the AIP's own corners are given to the arc-second."""
    R = 6371000.0
    br = math.radians(bearing_deg)
    la1 = math.radians(lat)
    lo1 = math.radians(lng)
    la2 = math.asin(math.sin(la1) * math.cos(dist_m / R) +
                    math.cos(la1) * math.sin(dist_m / R) * math.cos(br))
    lo2 = lo1 + math.atan2(math.sin(br) * math.sin(dist_m / R) * math.cos(la1),
                           math.cos(dist_m / R) - math.sin(la1) * math.sin(la2))
    return (round(math.degrees(la2), 6), round((math.degrees(lo2) + 540) % 360 - 180, 6))


def _bearing(lat1, lng1, lat2, lng2):
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dl = math.radians(lng2 - lng1)
    y = math.sin(dl) * math.cos(p2)
    x = math.cos(p1) * math.sin(p2) - math.sin(p1) * math.cos(p2) * math.cos(dl)
    return (math.degrees(math.atan2(y, x)) + 360) % 360


def circle_ring(lat, lng, radius_m, steps=72):
    return [_dest(lat, lng, b * 360.0 / steps, radius_m) for b in range(steps)]


def arc_ring(centre, radius_m, start, end, clockwise, step_deg=2.0):
    """The points along an arc from `start` to `end` about `centre`. The AIP
    gives the two ends as ordinary corners and only names the arc between
    them, so both ends already exist in the vertex list; this fills the gap."""
    b0 = _bearing(centre[0], centre[1], start[0], start[1])
    b1 = _bearing(centre[0], centre[1], end[0], end[1])
    sweep = (b1 - b0) % 360 if clockwise else -((b0 - b1) % 360)
    n = max(2, int(abs(sweep) / step_deg))
    return [_dest(centre[0], centre[1], b0 + sweep * i / n, radius_m)
            for i in range(1, n)]


RADIUS = re.compile(r"radius\s+([\d.]+)\s*(NM|KM)", re.I)
CIRCLE = re.compile(r"A circle radius\s+([\d.]+)\s*(NM|KM)\s+centered on", re.I)
ARC = re.compile(r"(counter-clockwise|clockwise)\s+arc\s+radius\s+([\d.]+)\s*(NM|KM)\s+centered on", re.I)


def _metres(value, unit):
    return float(value) * (NM_M if unit.upper() == 'NM' else KM_M)


def build_ring(body):
    """A closed ring from one area's boundary prose, or (None, reason)."""
    if 'along' in body.lower() or 'border' in body.lower():
        return None, 'boundary follows a national border, not coordinates'

    circle = CIRCLE.search(body)
    if circle:
        pts = parse_points(body[circle.end():])
        if not pts:
            return None, 'circle with no centre'
        return circle_ring(pts[0][0], pts[0][1], _metres(circle.group(1), circle.group(2))), None

    # Vertices in written order, with arcs spliced in where the text names one.
    ring = []
    cursor = 0
    for arc in ARC.finditer(body):
        before = parse_points(body[cursor:arc.start()])
        ring.extend(before)
        after = parse_points(body[arc.end():])
        if not after or not ring:
            return None, 'arc without both ends'
        centre = after[0]
        nxt = after[1] if len(after) > 1 else ring[0]
        ring.extend(arc_ring(centre, _metres(arc.group(2), arc.group(3)),
                             ring[-1], nxt, arc.group(1).lower() == 'clockwise'))
        # The centre is not a corner: resume after it.
        m = DMS.search(body[arc.end():]) or DMS_SYM.search(body[arc.end():])
        cursor = arc.end() + (m.end() if m else 0)
    ring.extend(parse_points(body[cursor:]))

    # Dedupe consecutive repeats (the AIP repeats the first corner to close).
    out = []
    for p in ring:
        if not out or out[-1] != p:
            out.append(p)
    if len(out) > 2 and out[0] == out[-1]:
        out.pop()
    if len(out) < 3:
        return None, 'fewer than three corners'
    return out, None


# --- vertical limits ---------------------------------------------------------
FT = re.compile(r"(FL\s*\d+|\d[\d\s]*)\s*(FT)?\s*(ALT|AGL|AMSL)?", re.I)


def parse_level(token):
    t = token.strip().upper().replace(' ', '')
    if not t or t in ('GND', 'SFC'):
        return 0
    if t == 'UNL':
        return None
    fl = re.match(r"FL(\d+)", t)
    if fl:
        return int(fl.group(1)) * 100
    n = re.match(r"(\d+)", t)
    return int(n.group(1)) if n else None


def parse_limits(text):
    """"3000 FT ALT /0 FT" or "FL 400 /5000 FT ALT" -> (upper, lower)."""
    # LLP04 is printed "3000 FT ALT 0 FT/" -- the slash on the wrong side of the
    # lower figure. It is a typesetting slip in the source, not a different rule.
    m = re.search(r"(\d[\d ]*)\s*FT\s*(?:ALT|AGL|AMSL)?\s+(\d[\d ]*)\s*FT\s*/", text)
    if m:
        return parse_level(m.group(1)), parse_level(m.group(2))
    m = re.search(r"(FL\s*\d+|UNL|\d[\d ]*)\s*(?:FT)?\s*(?:ALT|AGL|AMSL)?\s*/\s*"
                  r"(FL\s*\d+|GND|\d[\d ]*)\s*(?:FT)?\s*(?:ALT|AGL|AMSL)?", text)
    if m:
        return parse_level(m.group(1)), parse_level(m.group(2))
    # The TMA sectors read "3 000 to 9 000 FT", and the lowest one starts at the ground.
    m = re.search(r"(GND|SFC|\d[\d ]*)\s*to\s*(\d[\d ]*)\s*FT", text, re.I)
    if m:
        return parse_level(m.group(2)), parse_level(m.group(1))
    return None, None


# --- ENR 5.1 -----------------------------------------------------------------
AREA_ID = re.compile(r"^\s{0,3}(LL[PRD]\d+)\b", re.M)


# --- remarks -----------------------------------------------------------------
# The remarks column carries three different things in one blob: what the area is for
# (TRG, PARACHUTE, FIRE...), when it is active ("H24", "Sun 04:00 (UTCW) - Thu 19:00
# (UTCW)"), and prose ("Habonim" parachuting area. Activated by NOTAM). A pilot deciding
# whether to route through wants them apart, so they are taken apart here rather than in
# the app -- one place to be wrong, and it is the place holding the source PDF.
ACTIVITY = ['TRG', 'MILOPS', 'MIL', 'PARACHUTE', 'FIRE', 'BALLOON', 'CIVIL', 'OTHER']
# "Sun 04:00 (UTCW) - Thu 19:00 (UTCW)" / "Sun SR - Sun SS" / "H24"
SCHEDULE = re.compile(
    r"(H24|(?:Sun|Mon|Tue|Wed|Thu|Fri|Sat)\s+(?:\d{1,2}:\d{2}(?:\s*\(UTCW\))?|SR|SS)"
    r"\s*-\s*(?:Sun|Mon|Tue|Wed|Thu|Fri|Sat)\s+(?:\d{1,2}:\d{2}(?:\s*\(UTCW\))?|SR|SS))")
QUOTED = re.compile(r'"([^"]{2,40})"')


def read_remarks(text):
    """-> (activity[], hours[], byNotam, title, prose)."""
    flat = ' '.join(text.split())
    activity = [a for a in ACTIVITY if re.search(r"\b" + a + r"\b", flat)]
    if 'MILOPS' in activity and 'MIL' in activity:
        activity.remove('MIL')                     # MILOPS already says it
    hours = []
    for m in SCHEDULE.finditer(flat):
        h = ' '.join(m.group(1).split())
        if h not in hours:
            hours.append(h)
    quoted = QUOTED.search(flat)
    prose = flat
    for token in activity:
        prose = re.sub(r"\b" + token + r"\b", ' ', prose)
    for h in hours:
        prose = prose.replace(h, ' ')
    # Removing the schedule and the activity words leaves their separators behind, and a
    # note that reads "; ; ; IDF/AF Training Areas" is a parser's leftovers, not prose.
    prose = '; '.join(p for p in (' '.join(x.split()) for x in prose.split(';'))
                      if p and re.search(r"[A-Za-z0-9]", p) and p not in ('/0', '/'))
    # The last area on a page runs on into the page's footer and the next page's column
    # header ("CAA; ENR-5.1 - 3; 26 NOV 2026; Upper limit / Lower Remarks; limit (time of
    # activity...); 2 3", or "AIRAC AMDT; AIP; ISRAEL; ... LEFT BLANK"): page furniture, not
    # a remark about the area. It always starts with one of these, and nothing of the area's
    # own follows it, so the note ends there (LLP15, LLP19, LLR36, LLR804, LLR921).
    kept = []
    for p in prose.split('; '):
        if re.match(r"(CAA|AIRAC AMDT|AIP|ISRAEL|ENR-\d|Upper limit|Lower limit|limit\b|limit /|"
                    r"Remarks|INTENTIONALLY|LEFT BLANK|\d{1,2} [A-Z]{3} \d{4}$)", p):
            break
        kept.append(p)
    prose = '; '.join(kept)
    return {
        'activity': activity,
        'hours': hours,
        'byNotam': bool(re.search(r"activated by NOTAM", flat, re.I)),
        'title': quoted.group(1) if quoted else '',
        'prose': prose,
    }


def ring_area_nm2(ring):
    """Planar shoelace in nautical miles. Good to a fraction of a percent at this
    latitude, and it is a sense of scale rather than a survey."""
    lat0 = sum(p[0] for p in ring) / len(ring)
    k = math.cos(math.radians(lat0))
    total = 0.0
    for i in range(len(ring)):
        x1, y1 = ring[i][1] * 60 * k, ring[i][0] * 60
        x2, y2 = ring[(i + 1) % len(ring)][1] * 60 * k, ring[(i + 1) % len(ring)][0] * 60
        total += x1 * y2 - x2 * y1
    return round(abs(total) / 2, 1)


def read_enr51(rows):
    """rows = pdf_columns(ENR 5.1). An area starts where the boundary column
    opens with its identifier; its limits and remarks are the other two columns
    of the same lines, which is why the columns were kept apart."""
    areas, skipped = [], []
    kind = 'prohibited'
    blocks = []                     # (ident, kind, boundary, limits, remarks)
    for left, mid, right in rows:
        head = re.match(r"\s*(LL[PRD]\d+)\b", left)
        section = re.match(r"\s*\d+\.\s+(PROHIBITED|RESTRICTED|DANGER) AREAS", left)
        if section:
            kind = section.group(1).lower()
            continue
        if head:
            # The identifier line's tail is kept apart: when the column edge falls in
            # the wrong place, the upper figure is printed there rather than in the
            # limits column, and further down this same column is only coordinates.
            blocks.append([head.group(1), kind, left[head.end():], mid, right, left[head.end():],
                           [(mid + ' ' + right).strip()]])
            continue
        if blocks:
            blocks[-1][2] += ' ' + left
            blocks[-1][3] += ' ' + mid
            blocks[-1][4] += ' ' + right
            blocks[-1][6].append((mid + ' ' + right).strip())

    seen = set()
    for ident, kind, boundary, limits, remarks, head_line, note_lines in blocks:
        if ident in seen:           # LLP05 is printed twice; keep the first
            continue
        ring, why = build_ring(boundary)
        if ring is None:
            skipped.append((ident, why))
            continue
        seen.add(ident)
        # The column edge is not the same on every page: sometimes the upper figure
        # sits with the boundary text and only "FT ALT /0 FT" lands in the middle
        # column. Read both, from the head of the block only -- past the first line
        # the boundary column is coordinates, which no level pattern matches anyway.
        upper, lower = parse_limits(head_line + ' ' + limits)
        # Remarks straddle the same moving edge: LLR500's "Sun 04:00" prints in the
        # limits column and the rest of its schedule in the remarks one, so read both
        # and strike out the vertical limits rather than losing half a schedule.
        blob = re.sub(r"(FL\s*\d+|UNL|\d[\d ]*)\s*(?:FT)?\s*(?:ALT|AGL|AMSL)?\s*/\s*"
                      r"(FL\s*\d+|GND|\d[\d ]*)\s*(?:FT)?\s*(?:ALT|AGL|AMSL)?", ' ',
                      ' | '.join(l for l in note_lines if l.strip()))
        # What is left of a line once the vertical limits are struck out is often nothing
        # at all -- the limits are printed once and the rest of the column is blank -- so
        # drop the empty pieces before joining, or the note reads "; ; ; IDF/AF Training".
        blob = re.sub(r"\b(FT|ALT|AGL|AMSL)\b", ' ', blob)
        pieces = [' '.join(p.split()) for p in blob.split('|')]
        pieces = [p for p in pieces if p and re.search(r"[A-Za-z0-9]", p) and p not in ('/0', '/')]
        blob = '; '.join(pieces)
        r = read_remarks(blob)
        areas.append({
            'id': ident,
            'kind': kind,
            'name': (r['title'] + ' (' + ident + ')') if r['title'] else ident,
            'upperFt': upper,
            'lowerFt': lower,
            'activity': r['activity'],
            'hours': r['hours'],
            'byNotam': r['byNotam'],
            'notes': r['prose'],
            'areaNm2': ring_area_nm2(ring),
            'source': 'AIP ENR 5.1',
            'ring': ring,
        })
    return areas, skipped


# --- ENR 2.1 (TMA sectors) ---------------------------------------------------
SECTOR = re.compile(r"^\s*([A-Z][A-Za-z \-]+Sector):\s*$", re.M)


def parse_band(text):
    """The TMA sectors' own spelling: "3 000 to 9 000 FT", "GND to 9 000 FT"."""
    m = re.search(r"(GND|SFC|\d[\d ]*)\s*to\s*(\d[\d ]*)\s*FT", text, re.I)
    if not m:
        return None, None
    return parse_level(m.group(2)), parse_level(m.group(1))


# The TMA's frequencies: who to call to cross it, which is the question a controlled
# airspace raises. They are printed once for the whole TMA, above the sector list, so
# every sector carries the same set.
FREQ = re.compile(r"(\d{3}\.\d{2,3})\s*MHZ(?:\s*/\s*(\w+))?", re.I)


CONTROL = re.compile(r"((?:APP/DEP|TMA|[A-Z][A-Za-z\-]*)\s+control)")


def read_tma_stations(rows, upto):
    """Frequency, and which position answers on it.

    The position is named on its own line ("APP/DEP control", "TMA control") and its
    frequencies print beside and below it, so each frequency takes the nearest named
    position in either direction. Scraping the words next to the number instead gave
    labels like "/APP ENG", which is the table's layout rather than a call sign."""
    freqs, controls, seen = [], [], set()
    for i, (left, mid, right) in enumerate(rows[:upto]):
        line = ' '.join((left + ' ' + mid + ' ' + right).split())
        c = CONTROL.search(line)
        if c:
            controls.append((i, c.group(1)))
        for m in FREQ.finditer(line):
            mhz = m.group(1)
            if mhz in seen:
                continue
            seen.add(mhz)
            freqs.append((i, mhz, (m.group(2) or '').capitalize()))
    out = []
    for i, mhz, purpose in freqs:
        name = ''
        if controls:
            name = min(controls, key=lambda c: abs(c[0] - i))[1]
        out.append({'mhz': mhz, 'name': name, 'purpose': purpose})
    return out


def read_enr21(rows):
    text = '\n'.join(left for left, _, _ in rows)
    areas, skipped = [], []
    tma = text.find('2.               TMA')
    if tma < 0:
        tma = text.find('TMA')
    body = text[tma:]
    marks = [(m.start(), m.group(1).strip()) for m in SECTOR.finditer(body)]
    # Everything printed above the first sector heading is the TMA's own header block.
    first_sector_line = next((i for i, (left, _, _) in enumerate(rows)
                              if SECTOR.match(left.strip() + '\n')), len(rows))
    # ...starting at the "2. TMA" heading: everything above it belongs to the FIR and its
    # sectors, whose frequencies are a different answer to a different question.
    tma_line = next((i for i, (left, _, _) in enumerate(rows)
                     if re.match(r"^\s*2\.\s+TMA\s*$", left)), 0)
    stations = read_tma_stations(rows[tma_line:first_sector_line], first_sector_line - tma_line)
    for i, (pos, name) in enumerate(marks):
        end = marks[i + 1][0] if i + 1 < len(marks) else len(body)
        chunk = body[pos:end]
        ring, why = build_ring(chunk)
        if ring is None:
            skipped.append(('Ben-Gurion TMA / ' + name, why))
            continue
        # Only the "2 000 to 8 000 FT" form here. The generic reader would otherwise
        # find the page footer's "AIRAC AMDT 003/2023" and report a sector running from
        # 2023 ft to 3 ft, which is both wrong and the kind of wrong that looks like data.
        upper, lower = parse_band(chunk)
        # A label on a chart has to fit on a chart: "BG TMA W" beats a truncated
        # "LLBG-TMA-WESTERNSECTO", which is what a sliced identifier looks like.
        words = [w for w in name.replace('Sector', '').split() if w]
        short = 'BG TMA ' + ''.join(w[0] for w in words).upper()
        areas.append({
            'id': 'LLBG-TMA-' + re.sub(r'[^A-Za-z]', '', name).upper()[:12],
            'short': short,
            'kind': 'tma',
            'name': 'Ben-Gurion TMA — ' + name,
            'upperFt': upper,
            'lowerFt': lower,
            'activity': [],
            'hours': ['H24'],
            'byNotam': False,
            'notes': '',
            'areaNm2': ring_area_nm2(ring),
            'source': 'AIP ENR 2.1',
            'stations': stations,
            'ring': ring,
        })
    return areas, skipped


# --- AD 2.17 (CTRs) ----------------------------------------------------------
# "SFC to 2 000 FT MSL", "SFC/MSL - 3 000 FT MSL (3 500 FT during weekends)",
# "CTR North - SFC to 4 000 FT MSL".
CTR_LIMITS = re.compile(r"(?:SFC(?:/MSL)?)\s*(?:to|-|–)\s*([\d ]+)\s*FT", re.I)
CTR_PART = re.compile(r"^\s*(CTR\s+\w+)\s*-\s*", re.M)


# Eilat's CTR is drawn partly along the international border: "295855N 0350540E southward
# along the Israel/Jordan border to 295335N 0350503E". The border is data we already carry
# (docs/data/notam-borders.json, used for prose NOTAM areas), so the arc between the two
# named points can be traced rather than guessed -- and if the border file cannot supply it,
# the area is refused like any other boundary we cannot read.
BORDERS = ROOT / 'docs' / 'data' / 'notam-borders.json'
ALONG = re.compile(r"along the Israel/\s*(\w+)\s*border", re.I)


def _border_arcs(name):
    try:
        data = json.loads(BORDERS.read_text(encoding='utf-8'))
    except Exception:
        return []
    return data.get('borders', {}).get(name.upper(), [])


def _nearest_on(arc, pt):
    best, at = None, None
    for i, p in enumerate(arc):
        d = (p[0] - pt[0]) ** 2 + (p[1] - pt[1]) ** 2
        if best is None or d < best:
            best, at = d, i
    return at, (best or 0) ** 0.5


def border_run(country, start, end):
    """The border vertices between two points, in the order the AIP walks them."""
    best = None
    for arc in _border_arcs(country):
        i, di = _nearest_on(arc, start)
        j, dj = _nearest_on(arc, end)
        if i is None or j is None:
            continue
        # Both ends have to actually sit on this border, or we are tracing the wrong one.
        # 0.08° is about 5 nm: the AIP's corner and geoBoundaries' vertex are never the
        # same point, but they are never a country apart either.
        if max(di, dj) > 0.08:
            continue
        run = arc[i:j + 1] if i <= j else list(reversed(arc[j:i + 1]))
        if best is None or len(run) < len(best):
            best = run
    return best or []


def ctr_ring_with_border(chunk):
    """A boundary that alternates coordinates and stretches of national border.

    The text reads as a walk: a corner, "southward along the Israel/Jordan border to",
    the next corner, then more corners. Each "along" is replaced by the border vertices
    between the corner before it and the corner after it."""
    pieces = []
    cursor = 0
    for m in ALONG.finditer(chunk):
        before = parse_points(chunk[cursor:m.start()])
        after = parse_points(chunk[m.end():])
        if not before or not after:
            return None, 'border stretch without a corner at both ends'
        pieces.append(('pts', before))
        pieces.append(('border', (m.group(1), before[-1], after[0])))
        cursor = m.end()
    pieces.append(('pts', parse_points(chunk[cursor:])))

    ring = []
    for kind, val in pieces:
        if kind == 'pts':
            ring.extend(val)
            continue
        country, a, b = val
        run = border_run(country, a, b)
        if not run:
            return None, 'border arc unavailable for Israel/' + country
        ring.extend((round(p[0], 6), round(p[1], 6)) for p in run)

    out = []
    for p in ring:
        if not out or out[-1] != p:
            out.append(p)
    if len(out) > 2 and out[0] == out[-1]:
        out.pop()
    return (out, None) if len(out) >= 3 else (None, 'fewer than three corners')


def read_ad2(path, icao, name):
    """The CTR(s) of one aerodrome. Eilat prints two (North and South); the others one."""
    rows = pdf_columns(path)
    text = '\n'.join(' '.join(p for p in r if p) for r in rows)
    start = text.find('AD 2.17')
    if start < 0:
        return [], [(icao, 'no AD 2.17 ATS Airspace block')]
    end = text.find('AD 2.18', start)
    block = text[start:end if end > 0 else start + 4000]
    # Cut at the next numbered row so the classification and call-sign lines stay out of
    # the boundary: "3 Airspace classification" is not a coordinate but it is full of digits.
    lateral = block.split('Vertical limits')[0]
    verticals = block[len(lateral):]

    parts = []
    marks = [(m.start(), m.group(1)) for m in CTR_PART.finditer(lateral)]
    if marks:
        for i, (pos, label) in enumerate(marks):
            stop = marks[i + 1][0] if i + 1 < len(marks) else len(lateral)
            parts.append((label.strip(), lateral[pos:stop]))
    else:
        parts.append(('', lateral))

    areas, skipped = [], []
    for label, chunk in parts:
        ring, why = build_ring(chunk)
        if ring is None and ALONG.search(chunk):
            ring, why = ctr_ring_with_border(chunk)
        if ring is None:
            skipped.append((icao + (' ' + label if label else ''), why))
            continue
        # Each half of a split CTR has its own ceiling, printed against its own label.
        upper = None
        if label:
            m = re.search(re.escape(label) + r"[^\n]*?(?:SFC(?:/MSL)?)\s*(?:to|-|–)\s*([\d ]+)\s*FT",
                          verticals, re.I)
            if m:
                upper = parse_level(m.group(1))
        if upper is None:
            m = CTR_LIMITS.search(verticals)
            upper = parse_level(m.group(1)) if m else None
        full = name + (' ' + label.replace('CTR ', '') if label else '')
        areas.append({
            'id': icao + '-CTR' + (label.replace('CTR ', '-').upper() if label else ''),
            'short': icao + ' CTR' + (' ' + label.replace('CTR ', '')[:1] if label else ''),
            'kind': 'ctr',
            'name': full,
            'upperFt': upper,
            'lowerFt': 0,                      # SFC, in every one of them
            'activity': [],
            'hours': ['H24'],
            'byNotam': False,
            'notes': '',
            'areaNm2': ring_area_nm2(ring),
            'source': 'AIP AD 2.17',
            'ring': ring,
        })
    return areas, skipped


# --- Domestic AIP (PAMAT), para 12 (CTRs) ------------------------------------
# Herzliya and Rosh Pina have no AD 2: their control zones are written in Hebrew in the domestic
# AIP's own page of each field, as a circle about the ARP with a part of it added or cut off. The
# two shapes are put together here from the figures the page prints; if it stops printing one of
# them (an amendment), the zone is refused rather than drawn from the old figure.
PAMAT = ROOT / 'docs' / 'byop'
GRAPH = ROOT / 'docs' / 'data' / 'cvfr-route-graph.json'
BIDI = re.compile('[\u200e\u200f\u202a-\u202e\u2066-\u2069]')
SYM = re.compile(r"(\d{2,3})°(\d{2})'([\d.]+)\"?\s*([NE])")


def _sym_points(text):
    v = [(int(d) + int(m) / 60.0 + float(s) / 3600.0, h) for d, m, s, h in SYM.findall(text)]
    return [(round(a[0], 6), round(b[0], 6)) for a, b in zip(v, v[1:]) if a[1] == 'N' and b[1] == 'E']


def _tangent(centre, radius_m, to, north):
    """Where the line from `to` touches the circle: the northern or the southern of the two."""
    k = math.cos(math.radians(centre[0]))
    dist = math.hypot(to[0] - centre[0], (to[1] - centre[1]) * k) * 60 * 1852
    half = math.degrees(math.acos(radius_m / dist))
    b = _bearing(centre[0], centre[1], to[0], to[1])
    ends = [_dest(centre[0], centre[1], b + s * half, radius_m) for s in (1, -1)]
    return (max if north else min)(ends)


def read_pamat(icao, name):
    text = BIDI.sub('', subprocess.run(['pdftotext', '-layout', str(PAMAT / (icao + '_airport_Chart.pdf')), '-'],
                                       capture_output=True, check=True).stdout.decode('utf-8'))
    m = re.search(r"\.12\s*אזור ה?פיקוח(.*?)\.13", text, re.S)
    arp = _sym_points(text)[:1]
    if not m or not arp:
        return [], [(icao, 'no para 12 control zone')]
    body, arp = m.group(1), arp[0]
    r = re.search(r'ברדיוס\s*(?:(\d+)\s*ק"מ|NM\s*(\d+))', body)
    top = re.search(r"ועד גובה\s*(\d \d{3})\s*רגל", body)
    if not r or not top:
        return [], [(icao, 'no radius or ceiling')]
    radius = _metres(r.group(1) or r.group(2), 'KM' if r.group(1) else 'NM')
    if icao == 'LLHZ':
        # The circle, and the wedge between it and the two reporting points: a tangent to Bazra,
        # the line to Ganei Am, and the southern tangent back.
        if '"בצרה"' not in body or not re.search(r'"גני\s+עם"', body):
            return [], [(icao, 'the reporting points are not named')]
        nodes = json.loads(GRAPH.read_text(encoding='utf-8'))['nodes']
        east = [(nodes[c]['lat'], nodes[c]['lng']) for c in ('BAZRA', 'GNYAM')]
        end, start = _tangent(arp, radius, east[0], True), _tangent(arp, radius, east[1], False)
        ring = [end] + east + [start]
    else:
        # The circle, cut in the east along road 888 through the three points printed.
        east = _sym_points(body.split('CTA')[0])
        if len(east) != 3:
            return [], [(icao, 'expected three corners in the east, read %d' % len(east))]
        end, start = east[0], east[-1]
        ring = list(east)
    ring += arc_ring(arp, radius, start, end, True, 5.0)
    ring = [(round(a, 6), round(b, 6)) for a, b in ring]
    return [{
        'id': icao + '-CTR', 'short': icao + ' CTR', 'kind': 'ctr', 'name': name,
        'upperFt': int(top.group(1).replace(' ', '')), 'lowerFt': 0, 'activity': [], 'hours': [],
        'byNotam': False, 'notes': '', 'areaNm2': ring_area_nm2(ring),
        'source': 'Domestic AIP (PAMAT), para 12', 'ring': ring,
    }], []


def write_ctrs(areas):
    """Replace the control zones alone, in the file as extract-a17.py leaves it (an area to a line)."""
    lines = OUT.read_text(encoding='utf-8').rstrip().split('\n')
    head = [ln for ln in lines if '"kind":"ctr"' not in ln][:-2]
    head[-1] = head[-1].rstrip(',')
    rows = ['  ' + json.dumps(a, ensure_ascii=False, separators=(',', ':')) for a in areas]
    OUT.write_text(',\n'.join(['\n'.join(head)] + rows) + '\n ]\n}\n', encoding='utf-8')
    print('wrote %d control zones to %s' % (len(areas), OUT.relative_to(ROOT)))


def main():
    write = '--write' in sys.argv
    for p in (ENR51, ENR21):
        if not p.exists():
            print('missing: %s' % p, file=sys.stderr)
            return 2

    p_areas, p_skip = read_enr51(pdf_columns(ENR51))
    t_areas, t_skip = read_enr21(pdf_columns(ENR21))
    c_areas, c_skip = [], []
    for path, icao, name in AD2:
        if not path.exists():
            c_skip.append((icao, 'no AD 2 snapshot in docs/byop-enr'))
            continue
        a, sk = read_ad2(path, icao, name)
        c_areas += a
        c_skip += sk
    for icao, name in (('LLHZ', 'Herzliya CTR'), ('LLIB', 'Rosh Pina CTR')):
        a, sk = read_pamat(icao, name)
        c_areas += a
        c_skip += sk
    if '--ctr' in sys.argv:
        if c_skip:
            print('left out: %s' % c_skip, file=sys.stderr)
            return 1
        write_ctrs(c_areas)
        return 0
    areas = p_areas + t_areas + c_areas
    skipped = p_skip + t_skip + c_skip

    by_kind = {}
    for a in areas:
        by_kind[a['kind']] = by_kind.get(a['kind'], 0) + 1
    print('read %d areas: %s' % (len(areas), by_kind))
    if skipped:
        print('left out (%d):' % len(skipped))
        for ident, why in skipped:
            print('  %-28s %s' % (ident, why))

    missing_limits = [a['id'] for a in areas if a['upperFt'] is None and a['lowerFt'] is None]
    if missing_limits:
        print('no vertical limits read: %s' % ', '.join(missing_limits))

    if write:
        doc = {
            'version': 1,
            'source': ('CAAI AIP ENR 5.1 (prohibited / restricted), ENR 2.1 (FIR, TMA) and '
                       'AD 2.17 (CTRs at LLHA, LLBG, LLER), domestic AIP para 12 (CTRs at LLHZ, LLIB), read by scripts/extract-airspace.py. '
                       'Areas whose boundary the AIP describes in prose rather than coordinates '
                       '(national borders) are deliberately absent -- see the script.'),
            'generatedBy': 'scripts/extract-airspace.py',
            'areas': areas,
        }
        OUT.write_text(json.dumps(doc, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
        print('wrote %s' % OUT.relative_to(ROOT))
    return 0


if __name__ == '__main__':
    sys.exit(main())
