package org.supino.navaid.wear

import android.content.Context

// The last picture from the phone, kept for the tile and the complication: they are drawn by the
// system with the app closed, so they read it from here (NavListenerService writes it).
object NavStore {
    private const val PREFS = "navaid-wear"
    private const val KEY_JSON = "nav"
    private const val KEY_AT = "receivedAt"

    fun save(ctx: Context, json: String, receivedAt: Long) {
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString(KEY_JSON, json).putLong(KEY_AT, receivedAt).apply()
    }

    fun clear(ctx: Context) {
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().apply()
    }

    fun glance(ctx: Context, now: Long = System.currentTimeMillis()): Glance? {
        val p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val nav = p.getString(KEY_JSON, null)?.let { NavState.parse(it) } ?: return null
        return glanceOf(nav, p.getLong(KEY_AT, 0L), now)
    }
}
