# CVFR Altitude Extraction Notes

This is the breadcrumb trail for updating the altitude fields in
`docs/data/cvfr-route-graph.json` from the Israeli CVFR map PDFs. The graph is
the runtime source of truth; waypoint and altitude datasets are projections
created in memory by the app.

## Inputs

- North chart: `CVFR North 2025`
  `https://www.gov.il/BlobFolder/generalpage/idcunim-2025/he/%D7%91'-03%20CVFR%20%D7%A6%D7%A4%D7%95%D7%A0%D7%99-.pdf`
- South chart: `CVFR South 2/25` (2 Oct 2025; it replaced 1/23, May 2023)
  `https://www.gov.il/BlobFolder/guide/aip/he/aip_%D7%91%27-03%20CVFR%20%D7%93%D7%A8%D7%95%D7%9E%D7%99.pdf`
- `scripts/cvfr-sheets.json` records these two as the copies in use; the `CVFR sheets` workflow
  (`.github/workflows/cvfr-sheets.yml`) opens an issue when the CAA posts a newer sheet.
- Point coordinates come from `docs/data/cvfr-route-graph.json` (`nodes`) and
  `docs/data/airfields.json`. Do not duplicate point coordinates in edge records.

## A New Edition

When the `CVFR sheets` workflow opens its issue, start with the sign checker:

    python3 scripts/cvfr-sign-check.py new-sheet.pdf          # legs that disagree
    python3 scripts/cvfr-sign-check.py new-sheet.pdf --all    # every leg on the sheet

It places the graph's nodes on the sheet from the sheet's own graticule, finds each yellow tag,
takes its value from the PDF text and its direction from its shape, and lists the legs whose
tags disagree with `docs/data/cvfr-route-graph.json`. Look at every listed leg by eye before
changing it: on curved routes and in dense junctions a neighbouring leg's tag can land inside
the corridor, so the report shows every value it found. Then record the sheet as `used` in
`scripts/cvfr-sheets.json`.

Things the 2/25 South pass taught:

- Army airways (`armyAirway: true`, the blue lines, e.g. LLHB-NASIH and LLOV-SIZFN) do not
  take their altitudes from the yellow tags printed beside them; keep their values from the
  airway table. The checker leaves them out.
- A tag pointed at both ends (hexagonal) is one altitude both ways. KUVSH-LLBS carries one;
  reading it as an arrow had given the leg a different altitude for the return.
- A yellow oval with a small arrow at MYTAR, MMORR and ZOHAR is a holding pattern, not a leg's
  tag. The checker skips it.
- A leg that runs straight through another point (LLMZ-ZOHAR through MMORR) takes the tags on
  that line, which its two shorter legs also carry.
- A changed distance label is not proof the leg moved. 2/25 prints LLNV-DIMON as 7.8 (1/23:
  8.7, our coordinates 8.76) and ARRAD-LLNV as 9.5 (1/23 and our coordinates: 10.1). Keep
  `chartDistanceNm` unless the endpoints moved; `tests/route-graph.spec.js` holds it within
  0.6 NM of the coordinates.
- Edition changes that need no graph edit still matter to read: 2/25 drops the one-way arrow
  on LLHB-TZHOT (now a double-ended 2000) and prints tags 1/23 left off (MYTAR->SOKET 4000,
  ENGDI->LLMZ 3500), and the EILOT and OVDA VOR/DME are gone from the sheet
  (`docs/data/vor.json` already reflects that).

## Direction Convention

For each segment, `inboundAltitude` means `from -> to` and
`outboundAltitude` means `to -> from`. If the app later looks up a route leg
in the reverse order, swap the stored values.

Each entry in `cvfr-route-graph.json` under `edges.<from>[]` is one adjacency.
The two altitude fields describe directions relative to that stored edge.

Every segment must have reciprocal adjacency entries. When changing
`edges.<from>[] -> to`, also update `edges.<to>[] -> from` and swap
`inboundAltitude` with `outboundAltitude`. For a one-way segment, retain both
entries, set `oneWay: true` on both, and put `blocked: true` on the adjacency
whose `from -> to` direction is disallowed. The blocked direction's
`inboundAltitude` is `null`; the reciprocal entry therefore has a null
`outboundAltitude`. Run the reciprocal-edge assertion in
`tests/route-graph.spec.js` after every graph edit.

Some CVFR paths are one-way. In `docs/data/cvfr-route-graph.json`, one-way rows
set `oneWay: true` and use `null` for the disallowed direction; the non-null
altitude is the allowed direction.

Candidate sign labels in the review artifacts used:

- `IN`: yellow altitude arrow points from `from` to `to`.
- `OUT`: yellow altitude arrow points from `to` to `from`.
- Bidirectional/same-altitude marker: a yellow altitude tag with pointed ends
  on both sides, like the 1200 marker in the maintainer screenshot, applies the
  same altitude in both directions when it is on the same green route.

## Working Artifacts

The extraction pass for PR #576 used these temporary paths:

- PDFs: `/tmp/navaid-cvfr-pdf/cvfr-north.pdf`,
  `/tmp/navaid-cvfr-pdf/cvfr-south.pdf`
- Extracted SVG/text: `/tmp/navaid-cvfr-pdf/north.svg`,
  `/tmp/navaid-cvfr-pdf/south.svg`,
  `/tmp/navaid-cvfr-pdf/north-bbox.html`,
  `/tmp/navaid-cvfr-pdf/south-bbox.html`
- Segment crops: `/tmp/navaid-altitude-extract/<FROM>_<TO>.png`
- Candidate metadata: `/tmp/navaid-altitude-extract/review-meta.json`
- Contact sheets: `/tmp/navaid-altitude-extract/review-sheet-01.jpg` ...
  `/tmp/navaid-altitude-extract/review-sheet-09.jpg`
- Yellow sign sheets: `/tmp/navaid-altitude-signs/sign-sheet-01.jpg` ...
  `/tmp/navaid-altitude-signs/sign-sheet-14.jpg`
- Yellow sign labels: `/tmp/navaid-altitude-signs/labels.txt`

These paths are not expected to exist forever; they document the reproducible
shape of the review output.

## Process

1. Download the current north/south PDFs and render them at high resolution.
2. Use `docs/data/cvfr-route-graph.json` nodes and `docs/data/airfields.json` as the only
   point source. Candidate edge endpoints are point ids, not copied coordinates.
3. Detect likely green CVFR route segments by sampling the chart between known
   endpoints. Store `detection.greenScore`, `detection.maxGap`, and
   `detection.samples` for triage only.
4. Crop each candidate segment with a blue `from -> to` line overlaid.
5. Detect yellow altitude signs near the crop and score them by arrow direction
   against the segment line.
6. Generate full segment review sheets and enlarged yellow-sign sheets.
7. Manually assign each altitude pair from same-route yellow arrows, using the
   rules below.
8. Keep `status: "candidate"` unless the value has maintainer-provided evidence
   or a second independent manual review. Record that evidence in
   `scripts/cvfr-altitude-extraction-notes.json`; do not infer review status
   from a historical count or example segment.
9. Update both reciprocal graph entries as described above, then run the
   reciprocal-edge assertion in `tests/route-graph.spec.js`.

## Review Rules

- In dense terminal areas, prefer the continuous green route and printed route
  number over nearest-pixel distance to a yellow sign.
- For very short connectors, use a sign just before or after the endpoint only
  when it is clearly on the same continuous green route.
- Do not reject equal inbound/outbound altitudes by default. Some CVFR route
  markers publish the same altitude both ways, especially the double-ended
  yellow tags; keep equal values when the same-route crop or an independent
  airway table supports them.
- Do not invent a reverse altitude for one-way paths. Encode the blocked
  direction as `null` and set `oneWay: true`.
- Ignore labels from crossing blue, magenta, airport, or nearby green branches
  even when they are closer to the review line.
- Treat OCR as a hint, not proof. Full-crop review corrected bad early OCR on
  `AFFEK-LLHA` from `3000/4500` to `2000/1500`.
- Keep route endpoints stable; if a point moves in `cvfr-route-graph.json` or
  `airfields.json`, rerun green-route detection rather than patching
  coordinates into the route-graph edge.

## Known Tricky Areas

- Haifa / LLHA: `AFFEK-LLHA`, `KRYON-LLHA`, and nearby labels overlap. Use
  route continuity.
- Herzliya coast: `ARENA-HTZUK`, `HTZUK-KNTRY`, `IKKEA-LLRS`, and
  `LLBG-PARDS` have short connectors where neighboring signs are easy to steal.
- Beer Sheba: `KUVSH-LLBS`, `KUVSH-NCITY`, `NCITY-OMMER`, and `NCITY-ZGOAL`
  have many overlapping arrows and waypoint labels.
- Coastal strip: `OLGAH`, `PELEG`, `SDTYM`, and `VINGT` use a mix of
  `500`, `800`, and `1500`; inspect the full continuous route before assigning.
- Arad / Metzada: `ARRAD-LLMZ` and `ARRAD-TARAD` share visual space with
  vertical branches near `MOR` / `LLMZ`.

See `scripts/cvfr-altitude-extraction-notes.json` for the per-segment review
ledger and evidence notes.
