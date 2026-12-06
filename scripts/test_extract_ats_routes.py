import importlib.util
import json
import pathlib
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
SCRIPT = pathlib.Path(__file__).with_name('extract-ats-routes.py')
SPEC = importlib.util.spec_from_file_location('extract_ats_routes', SCRIPT)
mod = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(mod)

PDF = str(ROOT / 'docs/byop-enr/ENR-3.1_ATS-routes.pdf')
GRAPH = str(ROOT / 'docs/data/ats-route-graph.json')


class ParseEnr31(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.d = mod.parse_enr31(PDF)

    def seg(self, route, a, b):
        return next(s for s in self.d['segments'] if s['route'] == route and s['from'] == a and s['to'] == b)

    def test_route_count(self):
        self.assertGreaterEqual(len(self.d['routes']), 40)
        for r in ['H11', 'J10', 'L53', 'N134', 'P42', 'W13', 'Z91']:
            self.assertIn(r, self.d['routes'])

    def test_h11_one_way(self):
        s = self.seg('H11', 'NAT', 'DAFNA')
        self.assertEqual((s['trackMag'], s['distanceNm'], s['upper'], s['lower'], s['lateralNm']),
                         (284, 39.6, 'FL600', 5000, 10))
        self.assertTrue(s['oneWay'])
        self.assertIsNone(s['backward'])
        self.assertEqual(s['forward']['fl'], 'even')
        self.assertIn('ATC', s['forward']['when'])

    def test_j10_two_way(self):
        s = self.seg('J10', 'NAT', 'ADLOD')
        self.assertEqual((s['trackMag'], s['reverseTrackMag'], s['distanceNm'], s['upper'], s['lower']),
                         (138, 318, 24.2, 'FL370', 6000))
        self.assertEqual((s['forward']['fl'], s['backward']['fl']), ('odd', 'even'))
        self.assertFalse(s['oneWay'])

    def test_j10_spans_page_break(self):
        pts = self.d['routes']['J10']['points']
        self.assertEqual(pts[:2], ['NAT', 'ADLOD'])
        self.assertGreater(len(pts), 2)
        self.assertEqual(len([s for s in self.d['segments'] if s['route'] == 'J10']), len(pts) - 1)

    def test_mea_never_zero(self):
        self.assertFalse([s for s in self.d['segments'] if s['mea'] == 0])


class Build(unittest.TestCase):
    def test_nat_is_extra_point(self):
        data, _report = mod.build(PDF, GRAPH)
        self.assertAlmostEqual(data['extraPoints']['NAT']['lat'], 32.33389, places=4)
        self.assertAlmostEqual(data['extraPoints']['NAT']['lng'], 34.96889, places=4)

    def test_coord_mismatch_is_fatal(self):
        g = json.loads(pathlib.Path(GRAPH).read_text())
        g['nodes']['ADLOD']['lat'] += 0.01
        with tempfile.NamedTemporaryFile('w', suffix='.json', delete=False) as f:
            json.dump(g, f)
            tmp_graph = f.name
        with self.assertRaises(mod.CoordMismatch):
            mod.build(PDF, tmp_graph)


if __name__ == '__main__':
    unittest.main()
