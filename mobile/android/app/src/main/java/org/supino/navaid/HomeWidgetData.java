package org.supino.navaid;

import org.json.JSONArray;
import org.json.JSONObject;

// The snapshot the app hands the home-screen widget (docs/app/home-widget.js), read once per
// widget update. Plain fields so the widget's text (HomeWidgetText) is testable without Android.
public class HomeWidgetData {
  public String lang = "en";
  public long at = 0;                 // when the app made it (ms); 0 = never
  public boolean hasHome = false;
  public String icao = "";
  public String name = "";
  public String state = null;         // "open" | "closed" | null (not known)
  public String until = null;         // "HH:MM", open until
  public String opens = null;         // "HH:MM", closed, opens at
  public Integer windDir = null;      // degrees magnetic; null = variable
  public Integer windKt = null;
  public Integer gustKt = null;
  public Integer ceilFt = null;
  public boolean below = false;       // below the watch minima (ceiling, visibility, crosswind)
  public int homeNotams = 0;
  public boolean wxOld = false;       // there was a METAR, but it is too old to show as current
  public long[] changes = new long[0]; // when this picture changes by itself (hours, weather age)
  public boolean hasRoute = false;
  public String routeTitle = "";
  public String etd = null;
  public int routeNotams = 0;

  private static Integer num(JSONObject o, String k) {
    return o != null && o.has(k) && !o.isNull(k) ? Integer.valueOf((int) Math.round(o.optDouble(k))) : null;
  }
  private static String str(JSONObject o, String k) {
    return o != null && o.has(k) && !o.isNull(k) ? o.optString(k, null) : null;
  }

  // The verdict at `now` from the hours the app worked out ahead: the last change before it. Past
  // the end of those, the hours are not known (never a stale "Open"). A snapshot from an older app
  // has none: its own verdict stands, as before.
  private void hoursAt(JSONObject h, long now) {
    JSONArray hours = h.optJSONArray("hours");
    if (hours == null || hours.length() == 0) return;
    state = null; until = null; opens = null;
    long to = h.optLong("hoursTo", 0);
    if (now > to) return;
    for (int i = 0; i < hours.length(); i++) {
      JSONObject x = hours.optJSONObject(i);
      if (x == null || x.optLong("t", 0) > now) break;
      state = str(x, "state"); until = str(x, "until"); opens = str(x, "opens");
    }
  }

  private static long[] changes(JSONObject h, long wxGone) {
    JSONArray hours = h.optJSONArray("hours");
    int n = hours == null ? 0 : hours.length();
    long[] out = new long[n + 2];
    for (int i = 0; i < n; i++) out[i] = hours.optJSONObject(i) == null ? 0 : hours.optJSONObject(i).optLong("t", 0);
    out[n] = n > 0 ? h.optLong("hoursTo", 0) + 1 : 0;
    out[n + 1] = wxGone;
    return out;
  }

  public static HomeWidgetData fromJson(String json, long now) {
    HomeWidgetData d = new HomeWidgetData();
    if (json == null || json.isEmpty()) return d;
    try {
      JSONObject o = new JSONObject(json);
      d.lang = "he".equals(o.optString("lang")) ? "he" : "en";
      d.at = o.optLong("at", 0);
      JSONObject h = o.optJSONObject("home");
      if (h != null) {
        d.hasHome = true;
        d.icao = h.optString("icao", "");
        d.name = h.optString("name", "");
        d.state = str(h, "state");
        d.until = str(h, "until");
        d.opens = str(h, "opens");
        JSONObject w = h.optJSONObject("wind");
        if (w != null) { d.windDir = num(w, "dir"); d.windKt = num(w, "kt"); d.gustKt = num(w, "gust"); }
        d.ceilFt = num(h, "ceilFt");
        d.below = h.optBoolean("below", false);
        d.homeNotams = h.optInt("notams", 0);
        d.hoursAt(h, now);
        // Weather past its age is not shown as if it were current.
        JSONObject check = h.optJSONObject("check");
        long wxAt = h.optLong("wxAt", 0), maxMin = check == null ? 0 : check.optLong("wxMaxAgeMin", 0);
        long gone = wxAt > 0 && maxMin > 0 ? wxAt + maxMin * 60_000L : 0;
        if (gone > 0 && now >= gone) {
          d.wxOld = true;
          d.windDir = null; d.windKt = null; d.gustKt = null; d.ceilFt = null; d.below = false;
        }
        d.changes = changes(h, gone);
      }
      JSONObject r = o.optJSONObject("route");
      if (r != null) {
        d.hasRoute = true;
        d.routeTitle = r.optString("title", "");
        d.etd = str(r, "etd");
        d.routeNotams = r.optInt("notams", 0);
      }
    } catch (Exception e) {
      // An unreadable snapshot is no snapshot: the widget asks to open the app.
    }
    return d;
  }
}
