package org.supino.navaid;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

// Another airfield in the home-screen widget, for a while (asked: "select airfield ? and restore to
// home after a while"). The app's snapshot carries the choices whole (home-widget.js `others`), so
// showing one is putting it where the home base is.
public final class HomeWidgetPick {
  private HomeWidgetPick() {}

  static final long STAYS_MS = 2 * 3600_000L;

  // The snapshot to show at `now`: the picked airfield as "home", with "awayUntil", until its time is
  // up; the home base itself after it, or when the pick is no longer among the choices.
  public static String shown(String json, String icao, long until, long now) {
    if (json == null || icao == null || now >= until) return json;
    try {
      JSONObject o = new JSONObject(json), base = o.optJSONObject("home");
      JSONArray others = o.optJSONArray("others");
      for (int i = 0; others != null && i < others.length(); i++) {
        JSONObject x = others.optJSONObject(i);
        if (x != null && icao.equals(x.optString("icao"))) {
          return o.put("home", x).put("awayUntil", until).put("base", base == null ? "" : base.optString("icao")).toString();
        }
      }
    } catch (JSONException e) { /* unreadable: as it is */ }
    return json;
  }

  // { code, name } of every choice, the home base first. Empty without a home base.
  public static List<String[]> choices(String json) {
    List<String[]> out = new ArrayList<>();
    try {
      JSONObject o = new JSONObject(json == null ? "" : json), home = o.optJSONObject("home");
      if (home == null) return out;
      out.add(new String[] { home.optString("icao"), home.optString("name") });
      JSONArray others = o.optJSONArray("others");
      for (int i = 0; others != null && i < others.length(); i++) {
        JSONObject x = others.optJSONObject(i);
        if (x != null) out.add(new String[] { x.optString("icao"), x.optString("name") });
      }
    } catch (JSONException e) { /* unreadable: none */ }
    return out;
  }
}
