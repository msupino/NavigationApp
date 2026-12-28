package org.supino.navaid;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

import java.util.TimeZone;

public class HomeWidgetPickTest {
  private static final long NOW = 1_798_174_800_000L, UNTIL = NOW + HomeWidgetPick.STAYS_MS;

  private static JSONObject field(String icao, String name) throws Exception {
    return new JSONObject().put("icao", icao).put("name", name).put("check", new JSONObject().put("wxMaxAgeMin", 90).put("magVar", -5));
  }
  private static String snap(String lang) throws Exception {
    return new JSONObject().put("lang", lang).put("at", NOW).put("home", field("LLHZ", "Herzliya"))
        .put("others", new JSONArray().put(field("LLHA", "Haifa")).put(field("LLIB", "Rosh Pina"))).toString();
  }
  private static HomeWidgetData shown(String icao, long now) throws Exception {
    return HomeWidgetData.fromJson(HomeWidgetPick.shown(snap("en"), icao, UNTIL, now), now);
  }

  @Test
  public void thePickIsShownForTwoHoursThenHome() throws Exception {
    HomeWidgetData d = shown("LLHA", NOW);
    assertEquals("LLHA · Haifa", HomeWidgetText.title(d));
    assertEquals("Back to LLHZ 05:00", HomeWidgetText.away(d, TimeZone.getTimeZone("UTC")).replaceAll("\\d\\d:\\d\\d", "05:00"));
    assertEquals(UNTIL, HomeWidgetRefresh.nextChange(d, NOW));      // it redraws itself then
    HomeWidgetData back = shown("LLHA", UNTIL);
    assertEquals("LLHZ", back.icao);
    assertNull(HomeWidgetText.away(back, TimeZone.getTimeZone("UTC")));
  }

  @Test
  public void aPickNoLongerSentIsTheHomeBase() throws Exception {
    assertEquals("LLHZ", shown("LLET", NOW).icao);
    assertEquals("LLHZ", shown(null, NOW).icao);
  }

  @Test
  public void theListStartsWithTheHomeBase() throws Exception {
    assertEquals(3, HomeWidgetPick.choices(snap("en")).size());
    assertEquals("LLHZ", HomeWidgetPick.choices(snap("en")).get(0)[0]);
    assertEquals(0, HomeWidgetPick.choices(null).size());
    assertEquals("LLHZ · Herzliya (home base)", HomeWidgetText.choice(new HomeWidgetData(), "LLHZ", "Herzliya", true));
  }

  // Every line is in the list that scrolls, none left out for room, "back to" first.
  @Test
  public void theScrollingLinesAreAllThere() throws Exception {
    HomeWidgetData d = shown("LLHA", NOW);
    d.state = "closed"; d.windKt = 12; d.windDir = 290; d.qnh = 1013.0; d.below = true; d.homeNotams = 2;
    d.hasRoute = true; d.routeTitle = "LLHZ - LLHA"; d.wxOld = false;
    java.util.List<HomeWidgetLines> l = HomeWidgetLines.of(d, TimeZone.getTimeZone("UTC"), false, NOW);
    assertEquals(7, l.size());
    assertEquals(HomeWidgetText.away(d, TimeZone.getTimeZone("UTC")), l.get(0).text);
    assertEquals(HomeWidgetText.status(d), l.get(1).text);
    assertEquals(0xFFFF8A80, l.get(1).color);
    assertEquals(HomeWidgetText.warning(d), l.get(2).text);
    // A tap on the NOTAM count opens that airfield's list; on the route's line only when it has new ones.
    assertEquals("navaid://notams/LLHA", HomeWidgetLines.link(l.get(5).notamsOf));
    assertNull(l.get(1).notamsOf);
    assertNull(l.get(6).notamsOf);
    assertEquals(HomeWidgetText.route(d), l.get(6).text);
    d.routeNotams = 3;
    assertEquals("navaid://notams/route", HomeWidgetLines.link(HomeWidgetLines.of(d, TimeZone.getTimeZone("UTC"), false, NOW).get(6).notamsOf));
    // A low widget has no refresh row: when it was updated is the last line.
    l = HomeWidgetLines.of(d, TimeZone.getTimeZone("UTC"), true, NOW);
    assertEquals(HomeWidgetText.updated(d, TimeZone.getTimeZone("UTC"), NOW), l.get(7).text);
    assertEquals(true, HomeWidgetLines.low(110));
    assertEquals(false, HomeWidgetLines.low(140));     // two short rows keep the button
    assertEquals(false, HomeWidgetLines.low(0));
  }

  @Test
  public void freshWeatherReachesTheOthersToo() throws Exception {
    JSONObject metar = new JSONObject().put("wdir", 275).put("wspd", 12).put("visib", "10+").put("clouds", new JSONArray()).put("obsTime", NOW / 1000);
    String wx = new JSONObject().put("stations", new JSONObject().put("LLHA", new JSONObject().put("metar", metar))).toString();
    String merged = HomeWidgetRefresh.merge(snap("en"), wx, "{\"notams\":[]}", NOW + 1000);
    HomeWidgetData d = HomeWidgetData.fromJson(HomeWidgetPick.shown(merged, "LLHA", UNTIL, NOW + 1000), NOW + 1000);
    assertEquals(Integer.valueOf(12), d.windKt);
    assertEquals(NOW + 1000, d.at);
  }
}
