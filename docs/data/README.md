# Datasets

Where each file came from and which edition it is, so "are we current?" is answerable
without archaeology. `scripts/aip-drift.py` answers the same question for the chart PDFs in
`docs/byop/` and `docs/byop-enr/`.

`refresh.json` lists the files an installed iPhone app takes from the site between App Store releases,
each with the number of its form: raise it when apps already out there could not read the new file.

| File | Source | Edition |
|---|---|---|
| `aircraft-register.json` | Israeli civil aircraft register, data.gov.il (Ministry of Transport and Road Safety, open licence), by `scripts/build-aircraft-register.py` | 3 AUG 2025 |
| `airfields.json` | CAAI AIP AD 2 / per-airfield packs, plus hand-fitted overlay corners | AIP packs of May 2026 |
| `airspace.json` | Domestic AIP (PAMAT) A-17 (prohibited / restricted / danger) with AIP ENR 5.1 for the boundaries it refers to; ENR 2.1 (FIR, TMA), AD 2.17 (CTRs). Watched by the `A-17 airspace` workflow | A-17 update 2/26, 26 NOV 2026 · ENR 2.1 06 AUG 2026 · AD 2.17 2025–2026 |
| `ats-chart.json` | AIP ENR 6.1 ATS routes chart, warped by `scripts/warp-ats-chart.py` | amendment 2/25, effective 02 OCT 2025 |
| `ats-route-graph.json` · `ats-waypoints.json` | Reporting points read off the same ENR 6.1 sheet | amendment 2/25 |
| `ctr-boundaries.json` | Maintainer's per-field reporting-point lists (**not** geometry — the CTR polygons live in `airspace.json`) | 2026-08 |
| `cvfr-route-graph.json` · `heli-route-graph.json` · `lsa-route-graph.json` | Leg altitudes extracted from the published raster charts | per graph |
| `ifr-overlays.json` | AIP instrument charts, georeferenced by `scripts/build-ifr-overlays.py` | AIP packs of May 2026 |
| `lsa-areas.json` | LSA bubble polygons + altitude bands from the Low Alt chart legend | chart legend |
| `notam-borders.json` | geoBoundaries gbOpen ADM0, Israel-side arcs per neighbour | gbOpen |
| `notam.json` · `wx.json` · `sigmet.json` | Live feeds (IAA Mobile AeroInfo, NOAA AWC), refreshed by workflow into their own branches | continuous |
| `plate-titles.json` | Designations read from the CAA's AIP index by `scripts/aip-plate-titles.mjs` | refreshed daily |
| `route-templates.json` | In-repo, hand-maintained | — |
| `terrain.json` | SRTM elevation grid, downsampled for MSA / terrain tint | SRTM v3 |
| `ultralight-areas.json` | Domestic AIP (PAMAT) A-17, annex C, by `scripts/extract-a17.py`. Not shown in the app | update 2/26, 26 NOV 2026 |
| `vor.json` | AIP ENR 4.1 antenna positions + GEN 2.5 names; see the file's own `_source` | AIRAC 2024-10-31 |

## One chart is not a dataset

The **CVFR (AIP)** base layer ships no file here: it is a tile set, built by
`scripts/build-cvfr-tiles.py` from the CAA's own two CVFR sheets (AIP part II, northern and
southern) and served from `msupino.github.io/NavigationApp-owned-tiles/CVFR-AIP/`. The
`msupino/NavigationApp-owned-tiles` repository holds only layers NavAid generates itself;
the Flight Maps mirrors stay in `msupino/NavigationApp-tiles` (#2032). The sheets are vector
PDFs, so the leg distances, magnetic tracks and altitude flags survive the render. z8-13,
3,768 tiles.

Rebuilding it after an amendment, then publishing to the owned repository:

```bash
python3 scripts/build-cvfr-tiles.py cvfr-north.pdf cvfr-south.pdf --out CVFR-AIP
```

The panel boxes it cuts (title, notes, frequency table, legend, scale bars, and the north
sheet's Tel Aviv enlargement) are measured off the paper and live in the script's `PANELS`
table. A re-issued sheet that moves them needs that table re-measured; the script says how.

## Two files carry no header

`plate-titles.json` and `ifr-overlays.json` are keyed maps — every top-level key is a plate
or an ICAO, and readers iterate them. A `source` key there would read as another plate, so
their provenance lives in this table instead.

## Refreshing a chart

The CAA publishes **one pack per aerodrome**, not one file per plate: all 41 of our LLBG
plates are pages extracted from AD 2.5. So a refresh is: open the amended pack the drift
report names, find the page, extract it, re-render its previews, and — for any plate an
overlay is fitted to — re-run `scripts/georef-plate.py` and check the fit.

Automating that was tried and rejected. The plates it would be safest to automate (aprons,
parking, the SMAC) are the ones with almost no extractable text, so matching a local plate
to a page in the new pack scores 0.15 and ties between two different aprons — a guess
wearing a hash's confidence. `scripts/aip-drift.py` therefore names the pack and lists what
came out of it, and a person opens it.

## Known gaps

- **Obstacles.** AIP ENR 5.4 does not publish the obstacle table as readable text: the page
  is a single embedded object whose words extract out of order (`TheAviv table Industry
  lists Area obstacles known Chimney Bldg 4 3`). The AIP itself says the Area 1 database is
  available only by contacting the CAA, and that it "does not meet the quality requirements
  in ICAO Annex 15" and is incomplete. Salvaging heights out of that page would produce
  confident, wrong terrain data, so there is none.
- **ENR 5.3** is a paragraph about radar-altimeter interference — no geometry.
- **ENR 5.5** (aerial sporting) and **ENR 2.2** (other regulated airspace) both read `NIL`.
- **Bird concentration routes** (ENR 6.11A/B, 6.13, 6.14) are published as index charts only;
  nothing machine-readable yet.
