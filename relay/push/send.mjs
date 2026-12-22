// Delivery: FCM HTTP v1 (Android) and APNs (iOS). send(device, {kind, title, body}, ctx) ->
// 'ok' | 'gone' (token no longer valid: drop the device) | 'error' (try again next publish).
export async function send() { return 'error'; }
