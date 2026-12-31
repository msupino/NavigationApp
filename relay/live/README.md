# navaid-live-route

Cloudflare Worker behind **Live route** (`docs/app/live-route.js`): the route open on one of a
pilot's devices is open on the other. The phone passes it to the watch, as it always has.

- **Pairing:** one device makes a 12-character code, the other is given it. Both derive the same
  pair id and AES-GCM key from it (PBKDF2). The code and the key never leave the devices; the
  server gets the id.
- **Stored:** one Durable Object per pair: the newest route (encrypted) and its revision number.
  Deleted when a device stops, or after 30 days unused. No IP address, name or account.
- **Two devices at once:** a route is accepted only when made from the newest revision. A refused
  device gets the newest one back and asks the pilot which to keep.
- **Cost:** WebSockets with hibernation, so an open connection costs nothing while nobody edits.

Deploy (after the owner's OK): `cd relay/live && npx wrangler deploy`. Check: `GET /v1/status`.
The app's address for it is the `liveRouteUrl` tunable (`docs/app/core.js`); empty dims the button.

Try it locally: `npx wrangler dev --port 8790 --var DEV_ORIGIN:http://127.0.0.1:8046`.

Tests: `tests/live-route-worker.spec.js`, `tests/live-route.spec.js`.
