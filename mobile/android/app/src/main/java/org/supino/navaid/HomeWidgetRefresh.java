package org.supino.navaid;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

// The home-screen widget with the app closed (#3226): the home base's weather and NOTAMs worked out
// from the two public feeds the app itself reads, into the snapshot the app last saved. The rules
// are the app's (watch-extras.js wxOf, airfield-wind.js, ui.js notamIsNew); what depends on the
// pilot -- the variation, the runways, the minima, the NOTAMs already read -- comes in the
// snapshot's home.check. mobile/testdata/home-widget-cases.json holds this, the iPhone's
// (HomeWidgetModel.swift) and the app to the same answers. Pure, for tests; HomeWidgetJob fetches.
public final class HomeWidgetRefresh {
  private HomeWidgetRefresh() {}

  static final String WX_URL = "https://raw.githubusercontent.com/msupino/NavigationApp/wx-data/wx.json";
  static final String NOTAM_URL = "https://raw.githubusercontent.com/msupino/NavigationApp/notam-data/notam.json";
  private static final Pattern LEADING_NUMBER = Pattern.compile("^\\s*(\\d+(?:\\.\\d+)?)");

  static Double num(JSONObject o, String k) {
    if (o == null || !o.has(k) || o.isNull(k)) return null;
    Object v = o.opt(k);
    if (v instanceof Number) return ((Number) v).doubleValue();
    try { return Double.valueOf(String.valueOf(v)); } catch (NumberFormatException e) { return null; }
  }

  // One METAR into home.wind, home.ceilFt, home.below and home.wxAt.
  static void weather(JSONObject home, JSONObject metar, JSONObject check) throws JSONException {
    Double dirTrue = num(metar, "wdir"), kt = num(metar, "wspd"), gust = num(metar, "wgst");
    Long dir = null;
    Double var = num(check, "magVar");
    if (dirTrue != null) dir = Math.floorMod(Math.round(dirTrue + (var == null ? 0 : var)), 360L);

    Double ceil = null;
    JSONArray clouds = metar.optJSONArray("clouds");
    for (int i = 0; clouds != null && i < clouds.length(); i++) {
      JSONObject l = clouds.optJSONObject(i);
      Double base = num(l, "base");
      if (base != null && l.optString("cover").matches("BKN|OVC|VV") && (ceil == null || base < ceil)) ceil = base;
    }
    Double vis = null;
    if (metar.has("visib") && !metar.isNull("visib")) {
      Matcher m = LEADING_NUMBER.matcher(metar.optString("visib"));
      if (m.find()) vis = Double.valueOf(m.group(1));
    }
    // The crosswind on the end a pilot would use: the most headwind.
    Long cross = null;
    JSONArray ends = check == null ? null : check.optJSONArray("ends");
    if (dir != null && kt != null && ends != null) {
      double s = Math.max(Math.round(kt), gust == null ? 0 : Math.round(gust));
      double best = Double.NEGATIVE_INFINITY;
      for (int i = 0; i < ends.length(); i++) {
        double off = Math.toRadians(dir - ends.optDouble(i));
        double head = s * Math.cos(off);
        if (head > best) { best = head; cross = Math.round(Math.abs(s * Math.sin(off))); }
      }
    }
    if (kt == null) home.put("wind", JSONObject.NULL);
    else {
      JSONObject w = new JSONObject();
      w.put("dir", dir == null ? JSONObject.NULL : dir);
      w.put("kt", Math.round(kt));
      w.put("gust", gust == null ? JSONObject.NULL : Math.round(gust));
      home.put("wind", w);
    }
    home.put("ceilFt", ceil == null ? JSONObject.NULL : ceil);
    Double minCeil = num(check, "minCeilFt"), minVis = num(check, "minVisKm"), maxXw = num(check, "maxXwKt");
    home.put("below", (ceil != null && minCeil != null && ceil < minCeil) ||
        (vis != null && minVis != null && vis < minVis) ||
        (cross != null && maxXw != null && cross > maxXw));
    Double q = num(metar, "altim");
    home.put("qnh", q == null || q < 900 || q > 1100 ? JSONObject.NULL : q);
    Double obs = num(metar, "obsTime");
    home.put("wxAt", obs == null || obs <= 0 ? JSONObject.NULL : (long) (obs * 1000));
  }

  // The first of the home base's neighbours (nearest first) with a METAR younger than the limit.
  static String nearestCurrent(JSONObject stations, JSONArray near, double maxAgeMin, long now) {
    for (int i = 0; near != null && i < near.length(); i++) {
      JSONObject st = stations.optJSONObject(near.optString(i));
      Double obs = num(st == null ? null : st.optJSONObject("metar"), "obsTime");
      if (obs != null && obs > 0 && now < obs * 1000 + maxAgeMin * 60_000) return near.optString(i);
    }
    return null;
  }

  // The forecast hour nearest to now ([t, dir, kt, gust]); none within an hour and a half, null.
  static JSONArray forecastAt(JSONArray rows, long now) {
    JSONArray best = null;
    long gap = 90 * 60_000L;
    for (int i = 0; rows != null && i < rows.length(); i++) {
      JSONArray r = rows.optJSONArray(i);
      if (r == null || r.isNull(2)) continue;
      long g = Math.abs(r.optLong(0) - now);
      if (g < gap) { gap = g; best = r; }
    }
    return best;
  }

  private static Long time(JSONObject n, String k) {
    if (n.isNull(k)) return null;
    String v = n.optString(k);
    try { return Instant.parse(v).toEpochMilli(); } catch (RuntimeException e) { /* an offset, or not a time */ }
    try { return OffsetDateTime.parse(v).toInstant().toEpochMilli(); } catch (RuntimeException e) { return null; }
  }

  // NOTAMs in force at the field that the pilot has not read. seen null: none was ever read here,
  // so none is "new" (a new phone).
  static int newNotams(JSONArray list, String icao, JSONArray seen, long now) {
    if (seen == null || list == null) return 0;
    Set<String> read = new HashSet<>();
    for (int i = 0; i < seen.length(); i++) read.add(seen.optString(i));
    int n = 0;
    for (int i = 0; i < list.length(); i++) {
      JSONObject o = list.optJSONObject(i);
      if (o == null || o.optString("id").isEmpty() || read.contains(o.optString("id"))) continue;
      if (!o.optString("icao").toUpperCase(Locale.ROOT).equals(icao)) continue;
      Long start = time(o, "start"), end = time(o, "end");
      if ((start != null && start > now) || (end != null && end < now)) continue;
      n++;
    }
    return n;
  }

  // The runway ends a NOTAM closes for take-off, as home-widget.js closedEnds.
  private static final Pattern RWY_CLOSED = Pattern.compile(
      "(\\S+\\s+)?\\bRWY\\s*(\\d{2}[LRC]?)(?:\\s*/\\s*(\\d{2}[LRC]?))?\\s+(?:IS\\s+)?(?:CLSD|CLOSED)\\b([^.]*)");
  private static final Pattern FIELD_CLOSED = Pattern.compile("^\\W*(AD|AERODROME|AIRFIELD|AIRSTRIP)\\s+(IS\\s+)?(CLSD|CLOSED)\\b");
  private static final Pattern BIG_ONLY = Pattern.compile("\\bACFT\\b|WINGSPAN|MTOW");
  private static final Pattern LANDING = Pattern.compile("\\b(LDG|LANDING)\\b"), DEPARTING = Pattern.compile("TKOF|TAKE-?OFF|DEP");

  static List<String> closedEnds(JSONObject n, String icao, JSONArray runways) {
    List<String> out = new ArrayList<>(), all = new ArrayList<>();
    if (n == null || runways == null || !n.optString("icao").toUpperCase(Locale.ROOT).equals(icao)) return out;
    for (int i = 0; i < runways.length(); i++) all.addAll(Arrays.asList(runways.optString(i).split("/")));
    String t = n.optString("text").toUpperCase(Locale.ROOT);
    if (n.optString("type").startsWith("FA") && FIELD_CLOSED.matcher(t).find()) return all;
    Matcher m = RWY_CLOSED.matcher(t);
    while (m.find()) {
      if (m.group(1) != null && m.group(1).startsWith("OF")) continue;
      String tail = m.group(4);
      if (BIG_ONLY.matcher(tail).find() || (LANDING.matcher(tail).find() && !DEPARTING.matcher(tail).find())) continue;
      for (String e : new String[] { m.group(2), m.group(3) }) if (e != null && all.contains(e) && !out.contains(e)) out.add(e);
    }
    return out;
  }

  // Plain daily hours within a NOTAM's dates, as runway-rules.js daily(); null for none or for hours
  // with dates in them (the closure then holds throughout).
  private static final Pattern DAILY = Pattern.compile("(?i)^(DLY\\s+)?\\d{4}-\\d{4}([\\s,]+\\d{4}-\\d{4})*$"), WINDOW = Pattern.compile("(\\d\\d)(\\d\\d)-(\\d\\d)(\\d\\d)");
  static Object daily(JSONObject n) {
    String s = n.isNull("sched") ? "" : n.optString("sched").trim();
    if (!DAILY.matcher(s).find()) return JSONObject.NULL;
    JSONArray out = new JSONArray();
    Matcher m = WINDOW.matcher(s);
    while (m.find()) out.put(new JSONArray(Arrays.asList(Integer.parseInt(m.group(1)) * 60 + Integer.parseInt(m.group(2)), Integer.parseInt(m.group(3)) * 60 + Integer.parseInt(m.group(4)))));
    return out;
  }

  private static JSONArray closures(JSONArray list, String icao, JSONArray runways) throws JSONException {
    JSONArray out = new JSONArray();
    for (int i = 0; i < list.length(); i++) {
      JSONObject n = list.optJSONObject(i);
      List<String> ends = closedEnds(n, icao, runways);
      if (ends.isEmpty()) continue;
      Long from = time(n, "start"), to = time(n, "end");
      out.put(new JSONObject().put("ends", new JSONArray(ends)).put("from", from == null ? JSONObject.NULL : from).put("to", to == null ? JSONObject.NULL : to).put("day", daily(n)));
    }
    return out;
  }

  // The snapshot with what the feeds say now. A feed that did not come (null) changes nothing; the
  // "updated" time moves only when both did. Null when there is nothing to refresh.
  public static String merge(String json, String wx, String notams, long now) {
    try {
      JSONObject o = new JSONObject(json), feedWx = wx == null ? null : new JSONObject(wx), feedNotams = notams == null ? null : new JSONObject(notams);
      Boolean both = field(o.optJSONObject("home"), feedWx, feedNotams, now);
      if (both == null) return null;
      JSONArray others = o.optJSONArray("others");
      for (int i = 0; others != null && i < others.length(); i++) field(others.optJSONObject(i), feedWx, feedNotams, now);
      if (both) o.put("at", now);
      return o.toString();
    } catch (JSONException e) {
      return null;      // not a snapshot, or a broken feed: keep what is shown
    }
  }

  // One airfield of the snapshot. Null: nothing came for it; true: both feeds did.
  private static Boolean field(JSONObject home, JSONObject wx, JSONObject notams, long now) throws JSONException {
      JSONObject check = home == null ? null : home.optJSONObject("check");
      if (check == null) return null;
      String icao = home.optString("icao").toUpperCase(Locale.ROOT);
      boolean gotWx = false, gotNotams = false;
      if (wx != null) {
        JSONObject stations = wx.optJSONObject("stations");
        if (stations != null) {
          JSONObject st = stations.optJSONObject(icao);
          JSONObject metar = st == null ? null : st.optJSONObject("metar");
          if (metar != null) weather(home, metar, check);
          Double maxAge = num(check, "wxMaxAgeMin");
          String k = nearestCurrent(stations, check.optJSONArray("near"), maxAge == null ? 0 : maxAge, now);
          JSONObject near = null;
          if (k != null) {
            near = new JSONObject().put("icao", k);
            weather(near, stations.getJSONObject(k).getJSONObject("metar"), check);
            near.remove("below");     // the minima are for the home base's own weather
          }
          home.put("near", near == null ? JSONObject.NULL : near);
          gotWx = true;
        }
      }
      if (notams != null) {
        JSONArray list = notams.optJSONArray("notams");
        if (list != null) { home.put("notams", newNotams(list, icao, check.optJSONArray("seen"), now)); home.put("rwyClosed", closures(list, icao, check.optJSONArray("runways"))); gotNotams = true; }
      }
      return !gotWx && !gotNotams ? null : Boolean.valueOf(gotWx && gotNotams);
  }

  // When the picture next changes by itself: the field opens or closes, or the weather gets too old.
  public static long nextChange(HomeWidgetData d, long now) {
    long next = d.awayUntil > now ? d.awayUntil : Long.MAX_VALUE;
    for (long t : d.changes) if (t > now && t < next) next = t;
    return next == Long.MAX_VALUE ? 0 : next;
  }
}
