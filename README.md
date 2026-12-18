# NavAid

Browser-based CVFR / Israel-area flight-route planner. Plain HTML +
CSS + JavaScript on top of Leaflet, no build step.

The repository also holds the store apps under `mobile/` (Capacitor), built from the same
`docs/` app: Android with a Wear OS watch app, and iPhone/iPad with an Apple Watch app.

## Links

- **Live (production):** https://navaid.supino.org/
- **Live (staging):** https://navaid-pr.supino.org/staging/
- **PR previews:** https://navaid-pr.supino.org/pr/&lt;n&gt;/ (one per open pull request)
- **iPhone / iPad (App Store):** https://apps.apple.com/app/id6824476911
- **Android (Google Play):** https://play.google.com/store/apps/details?id=org.supino.navaid
- **Repo:** https://github.com/msupino/NavigationApp
- **Wiki:** https://github.com/msupino/NavigationApp/wiki — full documentation / תיעוד מלא

## Install the iPhone / iPad app

NavAid is on the App Store: https://apps.apple.com/app/id6824476911 — search **NavAid** in the
App Store app, or open the link on the iPhone or iPad. Updates come through the App Store like
any other app. The App Store build carries the whole app and the CVFR chart tiles, so it opens
without a connection.

## Install the Android app

NavAid is on Google Play: https://play.google.com/store/apps/details?id=org.supino.navaid —
search **NavAid** in the Play Store app, or open the link on the phone. Updates come through
Google Play like any other app. The app carries the whole app and the CVFR chart (z7–z12), so it
starts without a network, and it takes web updates by itself: on Wi-Fi automatically, or on
mobile data from **Menu → App version → Download now**.

**Moving from the GitHub APK.** If you installed NavAid from an APK on GitHub Releases (directly
or with Obtainium) and Android won't install the Google Play version over it, it has to be
uninstalled first — and uninstalling erases the routes and settings on the phone. Back them up
first: **Saved routes → Sync with Google Drive** (or export each route from **Export → JSON**).
After installing from Google Play, sync again in **Saved routes**, and use **Restore this device
from backup** for your settings.

## Run locally

```bash
python3 -m http.server -d docs 8000
# http://localhost:8000
```

## Native mobile wrapper

```bash
cd mobile
npm install
npm run sync
npm run open:ios      # or: npm run open:android
```

The mobile workspace is intentionally separate from the root test package so
the web app remains a plain static deployment. Store releases (both platforms together, as
drafts) go through the **Release** workflow; see `mobile/README.md`.

## Local MBTiles tile server (dev)

To test downloaded Flight Maps MBTiles for the app's chart layers:

```bash
python3 scripts/local-mbtiles-server.py --extract
# http://127.0.0.1:8000/?localTiles=1
```

`--extract` writes XYZ PNG tiles to `~/Downloads/flight-maps-tiles/` before
starting the server. Existing files are skipped; use `--force-extract` to
overwrite them, or `--extract-only` to extract and exit.

The script expects:

- `~/Downloads/flight-maps-mbtiles/CVFR.mbtiles`
- `~/Downloads/flight-maps-mbtiles/Israel-Navigation.mbtiles`
- `~/Downloads/flight-maps-mbtiles/LSA-Low-Altitude.mbtiles`
- `~/Downloads/flight-maps-mbtiles/Israel-Helicopters.mbtiles`

## Development docs

- `CONTRIBUTING.md` — how to report a problem or contribute a change.
- `AGENTS.md` — required rules for AI and automation agents.
- `.ai/README.md` — AI handbook index for workflow, architecture, data,
  UI patterns, testing, and checklists.
- `.ai/navaid-dev.md` — detailed NavAid developer guide.

## License & data

NavAid is released under the [MIT License](LICENSE) — no warranty, no liability.

Charts © flight-maps.com / CAAI; imagery © Esri; map data © OpenStreetMap
contributors; VFR reporting points © ICAO / CAAI.

NavAid is a planning aid only and not certified for primary navigation.
