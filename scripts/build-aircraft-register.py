#!/usr/bin/env python3
"""The Israeli civil aircraft register, for docs/data/aircraft-register.json.

Source: data.gov.il, "נתוני כלי טיס ישראליים" (Ministry of Transport and Road Safety), read through
the portal's own API. Kept: registration, maker, model, year, maximum weight. Left out: the serial
number, which the app has no use for. Nothing about owners is in the source.

The ICAO type designator is ours: only where the registered model leaves no doubt (TYPES). The
rest carry none, and the app then says what the register says and leaves the type to the pilot.

Usage:
    python3 scripts/build-aircraft-register.py [--from saved-response.json] --write
"""
import json
import re
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'docs' / 'data' / 'aircraft-register.json'
RESOURCE = 'bc00ed41-75d0-4d0f-9eca-3cd0a2c332cc'
API = 'https://data.gov.il/api/3/action/'
UA = 'NavAid/1.0 (+https://navaid.supino.org) aircraft-register'

# (maker, model, designator). Model patterns match the whole model, spaces and hyphens removed.
TYPES = [
    (r'CESSNA', r'F?\.?A?150[A-M]?', 'C150'), (r'CESSNA', r'F?\.?A?152', 'C152'),
    (r'CESSNA', r'F?\.?R?172[A-S]', 'C172'), (r'CESSNA', r'172', 'C172'),
    (r'CESSNA', r'172RG', 'C72R'), (r'CESSNA', r'177[AB]?', 'C177'), (r'CESSNA', r'177RG', 'C77R'),
    (r'CESSNA', r'F?\.?182[A-T]?', 'C182'), (r'CESSNA', r'[UPT]*206[A-H]?', 'C206'), (r'CESSNA', r'208B?', 'C208'),
    (r'PIPER', r'PA28(140|150|151|160|161|180|181)', 'PA28'),      # listed in the app under this code
    (r'PIPER', r'PA18("?1\d\d"?)?', 'PA18'), (r'PIPER', r'J3C?\d*', 'J3'), (r'PIPER', r'PA32(260|300|301)', 'PA32'),
    (r'DIAMOND', r'DA40.*', 'DA40'), (r'CIRRUS', r'SR22', 'SR22'), (r'CIRRUS', r'SR20', 'SR20'),
    (r'AERO', r'AT3.*', 'AT3'), (r'IKARUS|COMCO', r'C42.*', 'C42'), (r'EVEKTOR', r'EV97.*', 'EV97'),
    (r'ROBINSON', r'R22.*', 'R22'), (r'ROBINSON', r'R44.*', 'R44'), (r'ROBINSON', r'R66.*', 'R66'),
    (r'BEECH', r'(BEECH)?A36', 'BE36'),
]
LEGAL = re.compile(r"[,\s]+(INC|CORP|CORPORATION|CO|LTD|LIMITED|GMBH|S\.?R\.?L|S\.?R\.?O|S\.?A|LLC|AIRCRAFT CO|"
                   r"AIRCRAFT CORPORATION|DESIGN CORP|FRANCE|POLAND)\.?$", re.I)


def maker(name):
    name = re.sub(r'\s+', ' ', name or '').strip()
    while True:
        cut = LEGAL.sub('', name).strip(' ,.')
        if cut == name or not cut:
            return name
        name = cut


def designator(make, model):
    m = re.sub(r'[\s-]+', '', (model or '').upper())
    for mk, md, icao in TYPES:
        if re.search(mk, (make or '').upper()) and re.fullmatch(md, m):
            return icao
    return ''


def get(path):
    with urllib.request.urlopen(urllib.request.Request(API + path, headers={'User-Agent': UA}), timeout=60) as r:
        return json.load(r)


def build(records, updated):
    out = {}
    for x in records:
        reg = re.fullmatch(r'4X-?([A-Z]{3})', (x['Expr1'] or '').strip().upper())
        if not reg:
            print('left out, not a 4X registration: %r' % x['Expr1'], file=sys.stderr)
            continue
        make, model = maker(x['SHM_ITZRN_MTOS']), re.sub(r'\s+', ' ', x['SHM_DGM_MTOS'] or '').strip()
        model = re.sub(r'[\s-]*"(\d+)"', r'-\1', model)          # PA-18"150"
        # "F.172P" of a "REIMS CESSNA", "BEECH A36" of a "BEECHCRAFT": as registered.
        out[reg.group(1)] = [make, model, int(x['SHNT_IITZOR_MTOS'] or 0), int(x['FLIGHT_WEIGHT_KG'] or 0),
                             designator(x['SHM_ITZRN_MTOS'], model)]
    return {'_note': '4X-XXX: [maker, model, year built, maximum weight kg (0: not given), ICAO type or ""]',
            'source': 'data.gov.il, Israeli aircraft data (Ministry of Transport and Road Safety)',
            'updated': updated, 'aircraft': dict(sorted(out.items()))}


def main():
    if '--from' in sys.argv:
        records = json.loads(Path(sys.argv[sys.argv.index('--from') + 1]).read_text(encoding='utf-8'))['result']['records']
    else:
        res = get('datastore_search?resource_id=%s&limit=5000' % RESOURCE)['result']
        records = res['records']
        if len(records) != res['total']:
            raise SystemExit('got %d of %d records' % (len(records), res['total']))
    updated = (get('resource_show?id=%s' % RESOURCE)['result'].get('last_modified') or '')[:10]
    doc = build(records, updated)
    typed = sum(1 for v in doc['aircraft'].values() if v[4])
    print('%d aircraft, %d with a certain ICAO type, updated %s' % (len(doc['aircraft']), typed, updated))
    if '--write' in sys.argv:
        body = ',\n'.join('  %s: %s' % (json.dumps(k), json.dumps(v, ensure_ascii=False, separators=(',', ':')))
                          for k, v in doc['aircraft'].items())
        head = {k: v for k, v in doc.items() if k != 'aircraft'}
        OUT.write_text(json.dumps(head, ensure_ascii=False, indent=1)[:-2] + ',\n "aircraft": {\n' + body + '\n }\n}\n',
                       encoding='utf-8')
        print('wrote %s' % OUT.relative_to(ROOT))


if __name__ == '__main__':
    main()
