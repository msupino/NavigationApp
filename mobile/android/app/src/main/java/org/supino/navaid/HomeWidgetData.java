package org.supino.navaid;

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

  public static HomeWidgetData fromJson(String json) {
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
