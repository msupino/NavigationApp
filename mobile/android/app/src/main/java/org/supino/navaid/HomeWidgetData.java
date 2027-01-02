package org.supino.navaid;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

// The snapshot the app hands the home-screen widget (docs/app/home-widget.js), read once per
// widget update. Plain fields so the widget's text (HomeWidgetText) is testable without Android.
public class HomeWidgetData {
  public String lang = "en";
  public String dateFormat = "dmy";   // Settings -> Date format: dmy, mdy or ymd
  public long at = 0;                 // when the app made it (ms); 0 = never
  public boolean hasHome = false;
  public long awayUntil = 0;          // another airfield is shown until then (HomeWidgetPick); 0 = the home base
  public String base = "";            // the home base's code, while another is shown
  public boolean choices = false;     // there are others to pick
  public String icao = "";
  public String name = "";
  public String state = null;         // "open" | "closed" | null (not known)
  public String until = null;         // "HH:MM", open until
  public String opens = null;         // "HH:MM", closed, opens at
  public Integer windDir = null;      // degrees magnetic; null = variable
  public Integer windKt = null;
  public Integer gustKt = null;
  public Integer ceilFt = null;
  public String[] runways = new String[0]; // "10/28", the home base's
  public Set<String> closedEnds = new HashSet<>(); // runway ends closed for take-off by NOTAM now
  public boolean byNotam = false;     // closed because a NOTAM closes every runway now
  public boolean fieldClosed = false;     // outside its hours and not yet time to start engines, or every runway closed by NOTAM
  public boolean strongSide = false;       // the side wind is over the app's crosswind limit
  public HomeWidgetRunway runway = null;   // the end the home base's wind favours; null = none
  public boolean below = false;       // below the watch minima (ceiling, visibility, crosswind)
  public int homeNotams = 0;
  public String windFrom = null;      // the airfield the wind is from, when not the home base
  public boolean windForecast = false; // the wind is the forecast at the home base, not a METAR
  public String airFrom = null;       // the airfield the ceiling and QNH are from, likewise
  public Double qnh = null;           // hPa
  public boolean qnhInches = true;    // the pilot's pressure unit
  public boolean wxOld = false;       // no current METAR, at the home base or near it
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
    fieldClosed = "closed".equals(state);
    if (hours == null || hours.length() == 0) return;
    state = null; until = null; opens = null; fieldClosed = false;
    long to = h.optLong("hoursTo", 0);
    if (now > to) return;
    for (int i = 0; i < hours.length(); i++) {
      JSONObject x = hours.optJSONObject(i);
      if (x == null || x.optLong("t", 0) > now) break;
      state = str(x, "state"); until = str(x, "until"); opens = str(x, "opens");
    }
    fieldClosed = "closed".equals(state);
    for (int i = 0; i < hours.length(); i++) {
      JSONObject x = hours.optJSONObject(i);
      if (x != null && "open".equals(str(x, "state")) && x.optLong("t", 0) > now && x.optLong("t", 0) - startMs(h) <= now) fieldClosed = false;
    }
  }

  private void wind(JSONObject o) {
    JSONObject w = o.optJSONObject("wind");
    if (w != null) { windDir = num(w, "dir"); windKt = num(w, "kt"); gustKt = num(w, "gust"); }
  }
  private void air(JSONObject o) {
    ceilFt = num(o, "ceilFt");
    qnh = HomeWidgetRefresh.num(o, "qnh");
  }

  private static long startMs(JSONObject h) {
    JSONObject check = h.optJSONObject("check");
    return (check == null ? 0 : check.optLong("startMin", 0)) * 60_000L;
  }

  // A closure in force at t: within its dates and, when it has them, its daily hours ([from, to] in
  // minutes UTC; from after to is over midnight).
  private static boolean holds(JSONObject x, long t) {
    if ((!x.isNull("from") && x.optLong("from") > t) || (!x.isNull("to") && x.optLong("to") < t)) return false;
    JSONArray day = x.optJSONArray("day");
    if (day == null) return true;
    long m = Math.floorMod(Math.floorDiv(t, 60_000L), 1440L);
    for (int i = 0; i < day.length(); i++) {
      JSONArray w = day.optJSONArray(i);
      if (w == null) continue;
      long a = w.optLong(0), b = w.optLong(1);
      if (a <= b ? m >= a && m < b : m >= a || m < b) return true;
    }
    return false;
  }
  private static Set<String> endsShut(JSONArray shut, long t) {
    Set<String> out = new HashSet<>();
    for (int i = 0; shut != null && i < shut.length(); i++) {
      JSONObject x = shut.optJSONObject(i);
      JSONArray e = x == null ? null : x.optJSONArray("ends");
      if (e == null || !holds(x, t)) continue;
      for (int k = 0; k < e.length(); k++) out.add(e.optString(k));
    }
    return out;
  }
  private boolean allShut(JSONArray shut, long t) {
    Set<String> ends = endsShut(shut, t);
    for (String pair : runways) for (String end : pair.split("/")) if (!ends.contains(end)) return false;
    return runways.length > 0;
  }
  // When the field next opens by its hours; 0 when they do not say.
  private static long nextOpen(JSONObject h, long now) {
    JSONArray hours = h.optJSONArray("hours");
    for (int i = 0; hours != null && i < hours.length(); i++) {
      JSONObject x = hours.optJSONObject(i);
      if (x != null && x.optLong("t", 0) > now && "open".equals(str(x, "state"))) return x.optLong("t");
    }
    return 0;
  }
  // Where the daily hours start and end, today and tomorrow.
  private static List<Long> dayEdges(JSONArray shut, long now) {
    List<Long> out = new ArrayList<>();
    long midnight = Math.floorDiv(now, 86_400_000L) * 86_400_000L;
    for (int i = 0; shut != null && i < shut.length(); i++) {
      JSONArray day = shut.optJSONObject(i) == null ? null : shut.optJSONObject(i).optJSONArray("day");
      for (int k = 0; day != null && k < day.length(); k++) {
        for (int e = 0; e < 4; e++) out.add(midnight + (e / 2) * 86_400_000L + day.optJSONArray(k).optLong(e % 2) * 60_000L);
      }
    }
    return out;
  }

  private static long[] changes(JSONObject h, long wxGone, long nearGone, long now) {
    JSONArray hours = h.optJSONArray("hours");
    int n = hours == null ? 0 : hours.length();
    JSONArray shut = h.optJSONArray("rwyClosed");
    int m = shut == null ? 0 : shut.length();
    List<Long> day = dayEdges(shut, now);
    long[] out = new long[2 * n + 3 + 2 * m + day.size()];
    for (int i = 0; i < day.size(); i++) out[2 * n + 3 + 2 * m + i] = day.get(i);
    for (int i = 0; i < m; i++) {
      JSONObject x = shut.optJSONObject(i);
      out[n + 3 + 2 * i] = x == null ? 0 : x.optLong("from", 0);
      out[n + 4 + 2 * i] = x == null ? 0 : x.optLong("to", 0) + 1;
    }
    for (int i = 0; i < n; i++) out[i] = hours.optJSONObject(i) == null ? 0 : hours.optJSONObject(i).optLong("t", 0);
    // Engine start, a little before it opens.
    for (int i = 0; i < n; i++) out[n + 3 + 2 * m + i] = out[i] == 0 ? 0 : out[i] - startMs(h);
    out[n] = n > 0 ? h.optLong("hoursTo", 0) + 1 : 0;
    out[n + 1] = wxGone;
    out[n + 2] = nearGone;
    return out;
  }

  public static HomeWidgetData fromJson(String json, long now) {
    HomeWidgetData d = new HomeWidgetData();
    if (json == null || json.isEmpty()) return d;
    try {
      JSONObject o = new JSONObject(json);
      d.lang = "he".equals(o.optString("lang")) ? "he" : "en";
      d.dateFormat = o.optString("dateFormat", "dmy");
      d.at = o.optLong("at", 0);
      d.awayUntil = o.optLong("awayUntil", 0);
      d.base = o.optString("base", "");
      d.choices = o.optJSONArray("others") != null && o.optJSONArray("others").length() > 0;
      JSONObject h = o.optJSONObject("home");
      if (h != null) {
        d.hasHome = true;
        d.icao = h.optString("icao", "");
        d.name = h.optString("name", "");
        d.state = str(h, "state");
        d.until = str(h, "until");
        d.opens = str(h, "opens");
        d.homeNotams = h.optInt("notams", 0);
        d.hoursAt(h, now);
        JSONObject check = h.optJSONObject("check");
        long wxAt = h.optLong("wxAt", 0), maxMin = check == null ? 0 : check.optLong("wxMaxAgeMin", 0);
        long gone = wxAt > 0 && maxMin > 0 ? wxAt + maxMin * 60_000L : 0;
        JSONObject near = h.optJSONObject("near");
        long nearAt = near == null ? 0 : near.optLong("wxAt", 0);
        long nearGone = nearAt > 0 && maxMin > 0 ? nearAt + maxMin * 60_000L : 0;
        // The home base's own METAR while it is current; else the nearest airfield's, under its own
        // code and never judged against the minima; else said to be missing. (No times at all: a
        // snapshot from an older app, shown as it is.)
        if (gone > 0 ? now < gone : check == null) {
          d.wind(h);
          d.air(h);
          d.below = h.optBoolean("below", false);
        } else {
          // The wind stays the home base's own: its forecast (asked: "wind on home field"). QNH and
          // ceiling have none to take: the nearest airfield's. Its wind only without a forecast.
          boolean nearby = nearGone > 0 && now < nearGone;
          JSONArray fc = HomeWidgetRefresh.forecastAt(h.optJSONArray("fc"), now);
          if (nearby) { d.air(near); d.airFrom = str(near, "icao"); }
          if (fc != null) {
            d.windForecast = true;
            d.windDir = fc.isNull(1) ? null : Integer.valueOf((int) Math.round(fc.optDouble(1)));
            d.windKt = Integer.valueOf((int) Math.round(fc.optDouble(2)));
            d.gustKt = fc.isNull(3) ? null : Integer.valueOf((int) Math.round(fc.optDouble(3)));
          } else if (nearby) {
            d.wind(near);
            d.windFrom = d.airFrom;
          }
          d.wxOld = fc == null && !nearby;
        }
        JSONArray rw = check == null ? null : check.optJSONArray("runways");
        if (rw != null) {
          d.runways = new String[rw.length()];
          for (int i = 0; i < d.runways.length; i++) d.runways[i] = rw.optString(i);
        }
        JSONArray shut = h.optJSONArray("rwyClosed");
        d.closedEnds = endsShut(shut, now);
        // Every runway closed by NOTAM: closed, whatever its hours say (not "open until 20:00" beside
        // a closed runway).
        boolean allShut = d.allShut(shut, now);
        if (allShut) { if (!"closed".equals(d.state)) d.opens = null; d.state = "closed"; d.until = null; d.fieldClosed = true; }
        // No opening is promised that a NOTAM cancels: one published after the app last ran leaves the
        // app's "opens 09:00" in the hours it worked out.
        long opening = nextOpen(h, now);
        if (d.opens != null && opening > 0 && d.allShut(shut, opening)) d.opens = null;
        d.byNotam = allShut && d.opens == null;
        // Only the home base's own wind, reported or forecast, picks its runway.
        if (d.windFrom == null && d.windKt != null) d.runway = HomeWidgetRunway.favoured(d.runways, d.windDir, d.windKt, d.gustKt, check == null ? 2 : check.optDouble("calmKt", 2), d.closedEnds);
        d.strongSide = d.runway != null && check != null && d.runway.crossKt > check.optDouble("maxXwKt", 15);
        d.qnhInches = check == null || !"hPa".equals(check.optString("qnhUnit"));
        d.changes = changes(h, gone, nearGone, now);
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
