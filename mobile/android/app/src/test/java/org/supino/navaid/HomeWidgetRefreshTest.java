package org.supino.navaid;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.TimeZone;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

// The widget with the app closed (#3226): the same answers as the app, from the shared cases
// (mobile/testdata/home-widget-cases.json), and never an old picture shown as current.
public class HomeWidgetRefreshTest {
  private static JSONObject cases() throws Exception {
    return new JSONObject(new String(Files.readAllBytes(Paths.get("../../testdata/home-widget-cases.json")), StandardCharsets.UTF_8));
  }

  @Test
  public void weatherAsTheApp() throws Exception {
    JSONArray all = cases().getJSONArray("weather");
    assertTrue(all.length() >= 8);
    for (int i = 0; i < all.length(); i++) {
      JSONObject c = all.getJSONObject(i), want = c.getJSONObject("expect"), home = new JSONObject();
      HomeWidgetRefresh.weather(home, c.getJSONObject("metar"), c.getJSONObject("check"));
      String name = c.getString("name");
      assertEquals(name, want.getBoolean("below"), home.getBoolean("below"));
      assertEquals(name, HomeWidgetRefresh.num(want, "ceilFt"), HomeWidgetRefresh.num(home, "ceilFt"));
      assertEquals(name, HomeWidgetRefresh.num(want, "qnh"), HomeWidgetRefresh.num(home, "qnh"));
      assertEquals(name, want.isNull("wind"), home.isNull("wind"));
      if (!want.isNull("wind")) for (String k : new String[] { "dir", "kt", "gust" })
        assertEquals(name + " " + k, HomeWidgetRefresh.num(want.getJSONObject("wind"), k), HomeWidgetRefresh.num(home.getJSONObject("wind"), k));
    }
  }

  @Test
  public void hoursMoveOnByThemselves() throws Exception {
    JSONArray all = cases().getJSONArray("hours");
    for (int i = 0; i < all.length(); i++) {
      JSONObject c = all.getJSONObject(i), want = c.getJSONObject("expect");
      JSONObject home = new JSONObject().put("icao", "LLHZ").put("state", "open").put("until", "09:99")
          .put("hours", c.getJSONArray("hours")).put("hoursTo", c.getLong("hoursTo"));
      HomeWidgetData d = HomeWidgetData.fromJson(new JSONObject().put("home", home).toString(), c.getLong("now"));
      assertEquals(c.getString("name"), want.isNull("state") ? null : want.getString("state"), d.state);
      assertEquals(c.getString("name"), want.isNull("until") ? null : want.getString("until"), d.until);
      assertEquals(c.getString("name"), want.isNull("opens") ? null : want.getString("opens"), d.opens);
    }
  }

  @Test
  public void newNotamsAsTheApp() throws Exception {
    JSONArray all = cases().getJSONArray("notams");
    for (int i = 0; i < all.length(); i++) {
      JSONObject c = all.getJSONObject(i);
      assertEquals(c.getString("name"), c.getInt("expect"),
          HomeWidgetRefresh.newNotams(c.getJSONArray("list"), c.getString("icao"), c.optJSONArray("seen"), c.getLong("now")));
    }
  }

  private static final long NOW = 1798106400000L;
  private static String snap() throws Exception {
    return new JSONObject().put("v", 1).put("at", NOW - 7200_000).put("lang", "en")
        .put("home", new JSONObject().put("icao", "LLHZ").put("notams", 0).put("wxAt", NOW - 7200_000)
            .put("wind", new JSONObject().put("dir", 90).put("kt", 30)).put("below", true)
            .put("check", new JSONObject().put("magVar", -5).put("ends", new JSONArray("[100,280]")).put("minCeilFt", 1500)
                .put("minVisKm", 5).put("maxXwKt", 15).put("wxMaxAgeMin", 90).put("seen", new JSONArray())))
        .put("route", new JSONObject().put("title", "LLHZ → LLIB").put("notams", 4)).toString();
  }
  private static final String WX = "{\"stations\":{\"LLHZ\":{\"metar\":{\"wdir\":275,\"wspd\":12,\"visib\":\"10+\",\"clouds\":[],\"obsTime\":1798105800}}}}";
  private static final String NOTAMS = "{\"notams\":[{\"id\":\"C1/26\",\"icao\":\"LLHZ\"}]}";

  @Test
  public void oldWeatherIsNotShownAsCurrent() throws Exception {
    HomeWidgetData d = HomeWidgetData.fromJson(snap(), NOW);
    assertTrue(d.wxOld);
    assertFalse(d.below);
    assertEquals("No current weather", HomeWidgetText.weather(d));
    d.lang = "he";
    assertEquals("‏אין מזג אוויר עדכני", HomeWidgetText.weather(d));
    assertEquals("Wind 090° 30 kt", HomeWidgetText.weather(HomeWidgetData.fromJson(snap(), NOW - 7000_000)));
  }

  @Test
  public void bothFeedsRefreshTheHomeBaseAndTheTime() throws Exception {
    HomeWidgetData d = HomeWidgetData.fromJson(HomeWidgetRefresh.merge(snap(), WX, NOTAMS, NOW), NOW);
    assertEquals("Wind 270° 12 kt", HomeWidgetText.weather(d));
    assertEquals("1 new NOTAM", HomeWidgetText.homeNotams(d));
    assertNull(HomeWidgetText.warning(d));
    assertEquals(NOW, d.at);
    assertEquals(4, d.routeNotams);                  // the route's count waits for the app
  }

  @Test
  public void oneFeedMissingKeepsTheOldTime() throws Exception {
    HomeWidgetData d = HomeWidgetData.fromJson(HomeWidgetRefresh.merge(snap(), WX, null, NOW), NOW);
    assertEquals(Integer.valueOf(12), d.windKt);
    assertEquals(NOW - 7200_000, d.at);
  }

  @Test
  public void nothingToRefreshChangesNothing() throws Exception {
    assertNull(HomeWidgetRefresh.merge(snap(), null, null, NOW));
    assertNull(HomeWidgetRefresh.merge(snap(), "<html>", null, NOW));
    assertNull(HomeWidgetRefresh.merge("", WX, NOTAMS, NOW));
    assertNull(HomeWidgetRefresh.merge("{\"home\":null}", WX, NOTAMS, NOW));
    // A snapshot from an app that did not send what the refresh needs.
    assertNull(HomeWidgetRefresh.merge("{\"home\":{\"icao\":\"LLHZ\"}}", WX, NOTAMS, NOW));
  }

  @Test
  public void theNextChangeIsTheHoursOrTheWeatherGettingOld() throws Exception {
    JSONObject o = new JSONObject(snap());
    JSONObject h = o.getJSONObject("home");
    h.put("wxAt", NOW - 600_000);
    assertEquals(NOW - 600_000 + 90 * 60_000L, HomeWidgetRefresh.nextChange(HomeWidgetData.fromJson(o.toString(), NOW), NOW));
    h.put("hours", new JSONArray("[{\"t\":0,\"state\":\"open\"},{\"t\":" + (NOW + 60_000) + ",\"state\":\"closed\"}]")).put("hoursTo", NOW + 9e8);
    assertEquals(NOW + 60_000, HomeWidgetRefresh.nextChange(HomeWidgetData.fromJson(o.toString(), NOW), NOW));
    assertEquals(0, HomeWidgetRefresh.nextChange(new HomeWidgetData(), NOW));
  }

  @Test
  public void updatedNamesTheDayWhenItWasNotToday() throws Exception {
    HomeWidgetData d = HomeWidgetData.fromJson(snap(), NOW);
    TimeZone utc = TimeZone.getTimeZone("UTC");
    assertEquals("Updated 08:00", HomeWidgetText.updated(d, utc, NOW));
    assertEquals("Updated 24/12 08:00", HomeWidgetText.updated(d, utc, NOW + 86_400_000L));
    d.dateFormat = "mdy";
    assertEquals("Updated 12/24 08:00", HomeWidgetText.updated(d, utc, NOW + 86_400_000L));
    d.dateFormat = "ymd";
    assertEquals("Updated 12-24 08:00", HomeWidgetText.updated(d, utc, NOW + 86_400_000L));
  }

  @Test
  public void theNearestCurrentStationAsTheApp() throws Exception {
    JSONArray all = cases().getJSONArray("near");
    for (int i = 0; i < all.length(); i++) {
      JSONObject c = all.getJSONObject(i);
      assertEquals(c.getString("name"), c.isNull("expect") ? null : c.getString("expect"),
          HomeWidgetRefresh.nearestCurrent(c.getJSONObject("stations"), c.getJSONArray("near"), c.getDouble("maxAgeMin"), c.getLong("now")));
    }
  }

  // Herzliya with a forecast only (seen on a phone): Ben Gurion's weather, under its own code, and
  // no "Below minima" from another field.
  @Test
  public void noMetarAtHomeShowsTheNearestUnderItsCode() throws Exception {
    JSONObject o = new JSONObject(snap());
    o.getJSONObject("home").getJSONObject("check").put("near", new JSONArray("[\"LLBG\"]"));
    String wx = WX.replace("\"LLHZ\"", "\"LLHZ\":{\"taf\":{}},\"LLBG\"").replace("\"clouds\":[]", "\"clouds\":[{\"cover\":\"BKN\",\"base\":900}]");
    HomeWidgetData d = HomeWidgetData.fromJson(HomeWidgetRefresh.merge(o.toString(), wx, NOTAMS, NOW), NOW);
    assertEquals("LLBG: Wind 270° 12 kt · Ceiling 900 ft", HomeWidgetText.weather(d));
    assertNull(HomeWidgetText.warning(d));
    d.lang = "he";
    assertEquals("\u200F\u2066LLBG\u2069: רוח \u2066270° 12 kt\u2069 · תקרה \u2066900 ft\u2069", HomeWidgetText.weather(d));
    // It gets old too, and then there is none.
    assertTrue(HomeWidgetData.fromJson(HomeWidgetRefresh.merge(o.toString(), wx, NOTAMS, NOW), NOW + 90 * 60_000L).wxOld);
    // The home base's own comes first while it is current.
    HomeWidgetData own = HomeWidgetData.fromJson(HomeWidgetRefresh.merge(o.toString(), wx, NOTAMS, NOW), NOW - 7000_000);
    assertNull(own.windFrom);
    assertNull(own.airFrom);
  }

  @Test
  public void theForecastHourAsShared() throws Exception {
    JSONArray all = cases().getJSONArray("forecast");
    for (int i = 0; i < all.length(); i++) {
      JSONObject c = all.getJSONObject(i);
      JSONArray r = HomeWidgetRefresh.forecastAt(c.getJSONArray("rows"), c.getLong("now"));
      assertEquals(c.getString("name"), c.isNull("expect") ? null : Long.valueOf(c.getLong("expect")), r == null ? null : Long.valueOf(r.getLong(0)));
    }
  }

  // The wind is the home base's own even without a METAR; the QNH and ceiling the nearest airfield's.
  @Test
  public void homeForecastWindWithTheNearestQnh() throws Exception {
    JSONObject o = new JSONObject(snap());
    JSONObject h = o.getJSONObject("home").put("wind", JSONObject.NULL).put("wxAt", JSONObject.NULL).put("below", false)
        .put("fc", new JSONArray("[[" + NOW + ",290,12,20]]"))
        .put("near", new JSONObject("{\"icao\":\"LLBG\",\"wind\":{\"dir\":90,\"kt\":3},\"ceilFt\":900,\"qnh\":1015.2,\"wxAt\":" + NOW + "}"));
    HomeWidgetData d = HomeWidgetData.fromJson(o.toString(), NOW);
    assertEquals("Wind 290° 12G20 kt (forecast)", HomeWidgetText.weather(d));
    assertEquals("LLBG: Ceiling 900 ft · QNH 29.98\u2033", HomeWidgetText.air(d));
    d.lang = "he";
    assertEquals("\u200Fרוח \u2066290° 12G20 kt\u2069 (תחזית)", HomeWidgetText.weather(d));
    assertEquals("\u200F\u2066LLBG\u2069: תקרה \u2066900 ft\u2069 · \u2066QNH 29.98\u2033\u2069", HomeWidgetText.air(d));
    h.getJSONObject("check").put("qnhUnit", "hPa");
    assertEquals("LLBG: Ceiling 900 ft · QNH 1015 hPa", HomeWidgetText.air(HomeWidgetData.fromJson(o.toString(), NOW)));
    // No forecast: the nearest airfield's wind, on one line with its ceiling.
    h.put("fc", JSONObject.NULL);
    d = HomeWidgetData.fromJson(o.toString(), NOW);
    assertEquals("LLBG: Wind 090° 3 kt · Ceiling 900 ft", HomeWidgetText.weather(d));
    assertEquals("LLBG: QNH 1015 hPa", HomeWidgetText.air(d));
    // Its own METAR: no code anywhere.
    h.put("wxAt", NOW).put("wind", new JSONObject("{\"dir\":270,\"kt\":9}")).put("ceilFt", 1800).put("qnh", 1016);
    d = HomeWidgetData.fromJson(o.toString(), NOW);
    assertEquals("Wind 270° 9 kt · Ceiling 1800 ft", HomeWidgetText.weather(d));
    assertEquals("QNH 1016 hPa", HomeWidgetText.air(d));
  }

  @Test
  public void theFavouredRunwayAsTheApp() throws Exception {
    JSONArray all = cases().getJSONArray("runway");
    for (int i = 0; i < all.length(); i++) {
      JSONObject c = all.getJSONObject(i), w = c.getJSONObject("wind");
      String[] rw = new String[c.getJSONArray("runways").length()];
      for (int k = 0; k < rw.length; k++) rw[k] = c.getJSONArray("runways").getString(k);
      HomeWidgetRunway r = HomeWidgetRunway.favoured(rw, w.isNull("dir") ? null : w.getInt("dir"), w.getInt("kt"), w.isNull("gust") ? null : w.getInt("gust"), c.getDouble("calmKt"), new java.util.HashSet<String>());
      String name = c.getString("name");
      if (c.isNull("expect")) { assertNull(name, r); continue; }
      JSONObject want = c.getJSONObject("expect");
      assertEquals(name, want.getString("end"), r.end);
      assertEquals(name, want.getInt("xwKt"), r.crossKt);
      assertEquals(name, want.getString("xwSide"), r.side);
    }
  }

  @Test
  public void theRunwayPictureSaysWhatTheWindDoes() throws Exception {
    JSONObject o = new JSONObject(snap());
    JSONObject h = o.getJSONObject("home").put("wxAt", NOW).put("wind", new JSONObject("{\"dir\":310,\"kt\":12}"));
    h.getJSONObject("check").put("runways", new JSONArray("[\"10/28\"]"));
    HomeWidgetData d = HomeWidgetData.fromJson(o.toString(), NOW);
    assertEquals("28", HomeWidgetRunway.painted(d));
    assertEquals("Wind favours 28", HomeWidgetText.runway(d));
    assertEquals("Wind favours 28, crosswind 6 kt from the right", HomeWidgetText.runwaySpoken(d));
    d.lang = "he";
    assertEquals("\u200Fמסלול משוער: \u206628\u2069", HomeWidgetText.runway(d));
    // Over the limit (15 kt), not at it: marked.
    h.put("wind", new JSONObject("{\"dir\":0,\"kt\":15}"));
    assertFalse(HomeWidgetData.fromJson(o.toString(), NOW).strongSide);
    h.put("wind", new JSONObject("{\"dir\":0,\"kt\":10,\"gust\":16}"));
    d = HomeWidgetData.fromJson(o.toString(), NOW);
    assertTrue(d.strongSide);
    assertEquals("Wind favours 28, strong crosswind 16 kt from the right", HomeWidgetText.runwaySpoken(d));
    h.put("wind", new JSONObject("{\"dir\":310,\"kt\":1}"));
    d = HomeWidgetData.fromJson(o.toString(), NOW);
    assertEquals("10/28", HomeWidgetRunway.painted(d));
    assertEquals("Calm wind", HomeWidgetText.runway(d));
    // Another airfield's wind says nothing about this runway.
    h.put("wxAt", JSONObject.NULL).put("near", new JSONObject("{\"icao\":\"LLBG\",\"wind\":{\"dir\":90,\"kt\":9},\"wxAt\":" + NOW + "}"));
    assertNull(HomeWidgetText.runway(HomeWidgetData.fromJson(o.toString(), NOW)));
  }

  @Test
  public void runwayClosuresAsTheApp() throws Exception {
    JSONArray all = cases().getJSONArray("closures");
    for (int i = 0; i < all.length(); i++) {
      JSONObject c = all.getJSONObject(i);
      assertEquals(c.getString("name"), c.getJSONArray("expect").toString(),
          new JSONArray(HomeWidgetRefresh.closedEnds(c.getJSONObject("notam"), c.getString("icao"), c.getJSONArray("runways"))).toString());
    }
  }

  @Test
  public void aClosedRunwayIsNeverPreferred() throws Exception {
    JSONArray all = cases().getJSONArray("closedRunway");
    for (int i = 0; i < all.length(); i++) {
      JSONObject c = all.getJSONObject(i), o = new JSONObject(snap()), h = o.getJSONObject("home");
      h.put("wxAt", NOW).put("wind", c.getJSONObject("wind")).put("rwyClosed", new JSONArray().put(new JSONObject().put("ends", c.getJSONArray("closed")).put("from", NOW - 1000).put("to", NOW + 1000)));
      h.getJSONObject("check").put("runways", c.getJSONArray("runways")).put("calmKt", 2);
      HomeWidgetData d = HomeWidgetData.fromJson(o.toString(), NOW);
      assertEquals(c.getString("name"), c.getString("painted"), HomeWidgetRunway.painted(d));
      assertEquals(c.getString("name"), c.getBoolean("shut"), HomeWidgetRunway.shut(d));
      // Every runway closed: the field is.
      if (c.getBoolean("shut")) assertEquals(c.getString("name"), c.getJSONArray("closed").length() == 2 * c.getJSONArray("runways").length() ? "Field closed" : "Runway closed", HomeWidgetText.runwaySpoken(d));
      // Once it is over, it is open again by itself.
      assertFalse(HomeWidgetRunway.shut(HomeWidgetData.fromJson(o.toString(), NOW + 2000)));
    }
  }

  @Test
  public void aRefreshFindsAClosure() throws Exception {
    JSONObject o = new JSONObject(snap());
    o.getJSONObject("home").getJSONObject("check").put("runways", new JSONArray("[\"10/28\"]"));
    String feed = "{\"notams\":[{\"id\":\"C9/26\",\"icao\":\"LLHZ\",\"type\":\"MRLC\",\"text\":\"RWY 10/28 CLSD.\"}]}";
    HomeWidgetData d = HomeWidgetData.fromJson(HomeWidgetRefresh.merge(o.toString(), WX, feed, NOW), NOW);
    assertEquals("Field closed", HomeWidgetText.runway(d));     // its only runway
    d.lang = "he";
    assertEquals("\u200Fהשדה סגור", HomeWidgetText.runway(d));
  }

  // Outside its hours the field is shown closed, until engine start 15 minutes before it opens.
  @Test
  public void aClosedFieldUntilEngineStart() throws Exception {
    JSONArray all = cases().getJSONArray("fieldClosed");
    for (int i = 0; i < all.length(); i++) {
      JSONObject c = all.getJSONObject(i), o = new JSONObject(snap()), h = o.getJSONObject("home");
      long now = c.getLong("now");
      h.put("hours", c.getJSONArray("hours")).put("hoursTo", c.getLong("hoursTo")).put("wxAt", now).put("wind", new JSONObject("{\"dir\":280,\"kt\":9}"));
      h.getJSONObject("check").put("startMin", c.getInt("startMin")).put("runways", new JSONArray("[\"10/28\"]"));
      HomeWidgetData d = HomeWidgetData.fromJson(o.toString(), now);
      assertEquals(c.getString("name"), c.getBoolean("expect"), HomeWidgetRunway.shut(d));
      assertEquals(c.getString("name"), c.getBoolean("expect") ? "Field closed" : "Wind favours 28", HomeWidgetText.runway(d));
    }
    // ...and the widget redraws itself at that minute.
    JSONObject c = all.getJSONObject(1), o = new JSONObject(snap()), h = o.getJSONObject("home");
    h.put("hours", c.getJSONArray("hours")).put("hoursTo", c.getLong("hoursTo")).put("wxAt", JSONObject.NULL);
    h.getJSONObject("check").put("startMin", 15);
    long now = c.getLong("now");
    assertEquals(now + 60_000, HomeWidgetRefresh.nextChange(HomeWidgetData.fromJson(o.toString(), now), now));
  }

  // Closed by NOTAM, and no opening promised that it cancels; its daily hours followed. Shared cases.
  @Test
  public void closedByNotamAsShared() throws Exception {
    JSONArray all = cases().getJSONArray("closedByNotam");
    for (int i = 0; i < all.length(); i++) {
      JSONObject c = all.getJSONObject(i), o = new JSONObject(snap()), h = o.getJSONObject("home"), want = c.getJSONObject("expect");
      h.put("hours", c.getJSONArray("hours")).put("hoursTo", c.getLong("hoursTo")).put("rwyClosed", new JSONArray().put(c.getJSONObject("closure")));
      h.put("wxAt", c.getLong("now")).put("wind", new JSONObject("{\"dir\":280,\"kt\":9}"));
      h.getJSONObject("check").put("runways", c.getJSONArray("runways")).put("startMin", 15);
      HomeWidgetData d = HomeWidgetData.fromJson(o.toString(), c.getLong("now"));
      assertEquals(c.getString("name"), want.getString("state"), d.state);
      assertEquals(c.getString("name"), want.isNull("opens") ? null : want.getString("opens"), d.opens);
      assertEquals(c.getString("name"), want.getString("status"), HomeWidgetText.status(d));
      // The sign under the runway: the field, not its runway, is what the NOTAM closes.
      assertEquals(c.getString("name"), want.getBoolean("fieldClosed"), d.fieldClosed);
      if (d.fieldClosed) assertEquals(c.getString("name"), "Field closed", HomeWidgetText.runway(d));
    }
    JSONArray day = cases().getJSONArray("dailyHours");
    for (int i = 0; i < day.length(); i++) {
      JSONObject c = day.getJSONObject(i);
      assertEquals(c.optString("sched"), String.valueOf(c.get("expect")), String.valueOf(HomeWidgetRefresh.daily(c)));
    }
    // The widget redraws itself where a daily closure starts.
    JSONObject c = all.getJSONObject(7), o = new JSONObject(snap()), h = o.getJSONObject("home");
    h.put("rwyClosed", new JSONArray().put(c.getJSONObject("closure"))).put("wxAt", JSONObject.NULL);
    assertEquals(c.getLong("now") + 3 * 3600_000L, HomeWidgetRefresh.nextChange(HomeWidgetData.fromJson(o.toString(), c.getLong("now")), c.getLong("now")));
  }

  // The reported case: a NOTAM that came out with the app closed.
  @Test
  public void aNotamFoundOvernightCancelsTheOpening() throws Exception {
    JSONObject c = cases().getJSONArray("closedByNotam").getJSONObject(0), o = new JSONObject(snap()), h = o.getJSONObject("home");
    long now = c.getLong("now");
    h.put("hours", c.getJSONArray("hours")).put("hoursTo", c.getLong("hoursTo"));
    h.getJSONObject("check").put("runways", new JSONArray("[\"10/28\"]"));
    assertEquals("Closed · opens 07:00", HomeWidgetText.status(HomeWidgetData.fromJson(o.toString(), now)));
    String feed = "{\"notams\":[{\"id\":\"C6/27\",\"icao\":\"LLHZ\",\"type\":\"FALT\",\"text\":\"AD CLSD TO ALL FLT, EXC PPR FLT.\"}]}";
    HomeWidgetData d = HomeWidgetData.fromJson(HomeWidgetRefresh.merge(o.toString(), WX, feed, now), now);
    assertEquals("Closed by NOTAM", HomeWidgetText.status(d));
    d.lang = "he";
    assertEquals("\u200Fסגור לפי נוטאם", HomeWidgetText.status(d));
  }

  // The whole field closed by NOTAM inside its hours: the status says so too.
  @Test
  public void everyRunwayClosedIsAClosedField() throws Exception {
    JSONObject o = new JSONObject(snap()), h = o.getJSONObject("home");
    h.put("hours", new JSONArray("[{\"t\":0,\"state\":\"open\",\"until\":\"20:00\"}]")).put("hoursTo", NOW + 1_000_000);
    h.getJSONObject("check").put("runways", new JSONArray("[\"15/33\"]"));
    for (String ends : new String[] {"[\"15\"]", "[\"15\",\"33\"]"}) {
      h.put("rwyClosed", new JSONArray().put(new JSONObject().put("ends", new JSONArray(ends)).put("from", NOW - 1000).put("to", NOW + 1000)));
      boolean all = ends.contains("33");
      HomeWidgetData d = HomeWidgetData.fromJson(o.toString(), NOW);
      assertEquals(ends, all ? "closed" : "open", d.state);
      assertEquals(ends, all ? null : "20:00", d.until);
      assertEquals("open", HomeWidgetData.fromJson(o.toString(), NOW + 2000).state);
    }
  }

  // Full width and two rows (some 185 dp reported) showed no picture: seen on a phone.
  @Test
  public void theRunwayFitsAWidgetOfTwoRows() {
    assertEquals(HomeWidgetRunwayPicture.WIDE, HomeWidgetRunwayPicture.widthDp(370, 185));
    assertEquals(HomeWidgetRunwayPicture.WIDE, HomeWidgetRunwayPicture.widthDp(370, 300));
    assertEquals(HomeWidgetRunwayPicture.SMALL, HomeWidgetRunwayPicture.widthDp(370, 130));
    assertEquals(HomeWidgetRunwayPicture.SMALL, HomeWidgetRunwayPicture.widthDp(225, 185));
    assertEquals(0, HomeWidgetRunwayPicture.widthDp(225, 150));
    assertEquals(0, HomeWidgetRunwayPicture.widthDp(150, 300));
  }
}
