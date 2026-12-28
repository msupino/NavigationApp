# Google Play listing

The title, short and full description, in English and Hebrew, are in `play-listing.json`.
"Store submit" with `listing: upload` puts them on Play; `listing: read` prints what Play has.

The "Official data sources" block and the independence statement in both languages are what the
Misleading Claims policy (government information) requires: a clear, valid source link for every
piece of government information, and an easy-to-see statement that the app does not represent a
government entity. Do not remove them (`tests/play-listing.spec.js` checks).
