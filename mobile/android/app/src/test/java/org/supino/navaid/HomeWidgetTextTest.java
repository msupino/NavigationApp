package org.supino.navaid;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.TimeZone;

import org.junit.Test;

// The home-screen widget's lines (#3226), from the snapshot the app hands it (home-widget.js),
// in the app's language -- not the phone's.
public class HomeWidgetTextTest {
  private static HomeWidgetData home() {
    HomeWidgetData d = new HomeWidgetData();
    d.lang = "en";
    d.at = 0;
    d.hasHome = true;
    d.icao = "LLHZ";
    d.name = "Herzliya";
    return d;
  }

  @Test
  public void titleIsTheHomeBase() {
    assertEquals("LLHZ · Herzliya", HomeWidgetText.title(home()));
  }

  @Test
  public void openUntilClosedOpensOrUnknown() {
    HomeWidgetData d = home();
    d.state = "open"; d.until = "18:00";
    assertEquals("Open until 18:00", HomeWidgetText.status(d));
    d.until = null;
    assertEquals("Open", HomeWidgetText.status(d));
    d.state = "closed"; d.opens = "07:00";
    assertEquals("Closed · opens 07:00", HomeWidgetText.status(d));
    d.state = null;
    assertEquals("Hours not known", HomeWidgetText.status(d));
  }

  @Test
  public void windCeilingAndBelowMinima() {
    HomeWidgetData d = home();
    d.windDir = 270; d.windKt = 12; d.gustKt = 20; d.ceilFt = 1200;
    assertEquals("Wind 270° 12G20 kt · Ceiling 1200 ft", HomeWidgetText.weather(d));
    d.gustKt = null; d.windDir = null; d.ceilFt = null;
    assertEquals("Wind VRB 12 kt", HomeWidgetText.weather(d));
    d.windKt = null;
    assertNull(HomeWidgetText.weather(d));
    d.below = true;
    assertEquals("Below minima", HomeWidgetText.warning(d));
  }

  @Test
  public void notamCounts() {
    HomeWidgetData d = home();
    d.homeNotams = 0;
    assertNull(HomeWidgetText.homeNotams(d));
    d.homeNotams = 1;
    assertEquals("1 new NOTAM", HomeWidgetText.homeNotams(d));
    d.homeNotams = 3;
    assertEquals("3 new NOTAMs", HomeWidgetText.homeNotams(d));
  }

  @Test
  public void routeLine() {
    HomeWidgetData d = home();
    d.hasRoute = true; d.routeTitle = "LLHZ → LLIB"; d.etd = "09:30"; d.routeNotams = 2;
    assertEquals("LLHZ → LLIB · ETD 09:30 · 2 new NOTAMs", HomeWidgetText.route(d));
    d.etd = null; d.routeNotams = 0;
    assertEquals("LLHZ → LLIB", HomeWidgetText.route(d));
    d.hasRoute = false;
    assertNull(HomeWidgetText.route(d));
  }

  @Test
  public void noHomeBasePointsAtPilotInfo() {
    HomeWidgetData d = new HomeWidgetData();
    d.lang = "en";
    assertEquals("Set a home base in Pilot details", HomeWidgetText.title(d));
    assertNull(HomeWidgetText.status(d));
  }

  @Test
  public void updatedTimeInLocalClock() {
    HomeWidgetData d = home();
    TimeZone tz = TimeZone.getTimeZone("UTC");
    d.at = 14 * 3600_000L + 5 * 60_000L;
    assertEquals("Updated 14:05", HomeWidgetText.updated(d, tz, d.at));
    d.at = 0;
    assertEquals("Open NavAid to update", HomeWidgetText.updated(new HomeWidgetData(), tz, 0));
  }

  @Test
  public void hebrewFollowsTheApp() {
    HomeWidgetData d = home();
    d.lang = "he"; d.name = "הרצליה"; d.state = "closed"; d.opens = "07:00"; d.homeNotams = 2;
    assertEquals("\u200F\u2066LLHZ\u2069 · הרצליה", HomeWidgetText.title(d));
    assertTrue(HomeWidgetText.status(d).startsWith("\u200Fסגור"));
    assertTrue(HomeWidgetText.status(d).contains("07:00"));
    assertEquals("\u200F2 הודעות \u2066NOTAM\u2069 חדשות", HomeWidgetText.homeNotams(d));
    HomeWidgetData none = new HomeWidgetData();
    none.lang = "he";
    assertEquals("\u200Fהגדירו שדה בית בפרטי טייס", HomeWidgetText.title(none));
  }

  // Hebrew lines are read right to left even when they start with a code, and every Latin or
  // number run (codes, times, wind, "1800 ft") is isolated so it keeps its own order.
  @Test
  public void hebrewLinesAreRightToLeftWithLatinRunsIsolated() {
    HomeWidgetData d = home();
    d.lang = "he"; d.name = "הרצליה"; d.state = "closed"; d.opens = "06:00";
    d.windDir = 290; d.windKt = 12; d.gustKt = 22; d.ceilFt = 1800;
    d.hasRoute = true; d.routeTitle = "LLHZ - LLMG"; d.etd = "09:30"; d.routeNotams = 3;
    assertEquals("\u200Fסגור · נפתח ב-\u206606:00\u2069", HomeWidgetText.status(d));
    assertEquals("\u200Fרוח \u2066290° 12G22 kt\u2069 · תקרה \u20661800 ft\u2069", HomeWidgetText.weather(d));
    assertEquals("\u200F\u2066LLHZ - LLMG\u2069 · \u2066ETD 09:30\u2069 · 3 הודעות \u2066NOTAM\u2069 חדשות", HomeWidgetText.route(d));
    // English is untouched.
    d.lang = "en";
    assertEquals("Wind 290° 12G22 kt · Ceiling 1800 ft", HomeWidgetText.weather(d));
  }
}
