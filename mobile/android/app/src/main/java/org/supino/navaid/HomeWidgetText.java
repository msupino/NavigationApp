package org.supino.navaid;

import java.util.Calendar;
import java.util.Locale;
import java.util.TimeZone;

// The home-screen widget's lines, in the app's language (the snapshot's `lang`), not the
// phone's: the pilot reads NavAid in one language everywhere. Labels are the app's own
// ("Pilot details" / "פרטי טייס"). Null = the line is left out.
public final class HomeWidgetText {
  private HomeWidgetText() {}

  private static boolean he(HomeWidgetData d) { return "he".equals(d.lang); }

  // Hebrew: a Latin or number run (a code, a time, "1800 ft") is isolated (LRI..PDI, Android 8+) so it keeps its own
  // order, and the line is marked right to left even when it starts with a code (RLM).
  private static String iso(HomeWidgetData d, String s) { return he(d) ? "\u2066" + s + "\u2069" : s; }
  private static String rtl(HomeWidgetData d, String s) { return s != null && he(d) ? "\u200F" + s : s; }

  public static String title(HomeWidgetData d) {
    if (!d.hasHome) return rtl(d, he(d) ? "הגדירו שדה בית בפרטי טייס" : "Set a home base in Pilot details");
    String code = iso(d, d.icao);
    return rtl(d, d.name == null || d.name.isEmpty() || d.name.equals(d.icao) ? code : code + " · " + d.name);
  }

  // Another airfield is shown: until when, and the home base that comes back.
  public static String away(HomeWidgetData d, TimeZone tz) {
    if (d.awayUntil <= 0) return null;
    Calendar c = Calendar.getInstance(tz);
    c.setTimeInMillis(d.awayUntil);
    String t = String.format(Locale.ROOT, "%02d:%02d", c.get(Calendar.HOUR_OF_DAY), c.get(Calendar.MINUTE));
    return rtl(d, (he(d) ? "חזרה ל-" : "Back to ") + iso(d, d.base + " " + t));
  }
  public static String pickTitle(HomeWidgetData d) { return rtl(d, he(d) ? "בחירת שדה תעופה" : "Choose an airfield"); }
  public static String choice(HomeWidgetData d, String icao, String name, boolean home) {
    String s = iso(d, icao) + (name == null || name.isEmpty() || name.equals(icao) ? "" : " · " + name);
    return rtl(d, home ? s + (he(d) ? " (שדה הבית)" : " (home base)") : s);
  }

  public static String status(HomeWidgetData d) {
    if (!d.hasHome) return null;
    boolean h = he(d);
    if ("open".equals(d.state)) return rtl(d, d.until != null ? (h ? "פתוח עד " : "Open until ") + iso(d, d.until) : (h ? "פתוח" : "Open"));
    if ("closed".equals(d.state)) return rtl(d, d.opens != null ? (h ? "סגור · נפתח ב-" : "Closed · opens ") + iso(d, d.opens) : d.byNotam ? (h ? "סגור לפי נוטאם" : "Closed by NOTAM") : (h ? "סגור" : "Closed"));
    return rtl(d, h ? "שעות הפעילות לא ידועות" : "Hours not known");
  }

  private static String from(HomeWidgetData d, String icao) { return icao == null ? "" : iso(d, icao) + ": "; }

  private static String ceiling(HomeWidgetData d) {
    return d.ceilFt == null ? null : (he(d) ? "תקרה " : "Ceiling ") + iso(d, d.ceilFt + " ft");
  }

  // The ceiling goes on the wind's line when both are from one METAR.
  private static boolean oneSource(HomeWidgetData d) {
    return d.windKt != null && !d.windForecast && (d.windFrom == null ? d.airFrom == null : d.windFrom.equals(d.airFrom));
  }

  public static String weather(HomeWidgetData d) {
    if (!d.hasHome) return null;
    boolean h = he(d);
    if (d.wxOld) return rtl(d, h ? "אין מזג אוויר עדכני" : "No current weather");
    if (d.windKt == null) return null;
    String dir = d.windDir == null ? "VRB" : String.format(Locale.ROOT, "%03d°", d.windDir);
    String spd = d.windKt + (d.gustKt != null ? "G" + d.gustKt : "") + " kt";
    String s = from(d, d.windFrom) + (h ? "רוח " : "Wind ") + iso(d, dir + " " + spd);
    if (d.windForecast) s += h ? " (תחזית)" : " (forecast)";
    else if (oneSource(d) && d.ceilFt != null) s += " · " + ceiling(d);
    return rtl(d, s);
  }

  // The QNH in the pilot's unit, and the ceiling when it is not on the wind's line.
  public static String air(HomeWidgetData d) {
    if (!d.hasHome) return null;
    String ceil = oneSource(d) ? null : ceiling(d);
    String q = d.qnh == null ? null : iso(d, "QNH " + (d.qnhInches
        ? String.format(Locale.ROOT, "%.2f\u2033", d.qnh / 33.8639) : Math.round(d.qnh) + " hPa"));
    if (ceil == null && q == null) return null;
    return rtl(d, from(d, d.airFrom) + (ceil == null ? q : q == null ? ceil : ceil + " · " + q));
  }

  // The refresh button, and its line while it works.
  public static String refresh(HomeWidgetData d) { return he(d) ? "רענון" : "Refresh"; }
  public static String refreshing(HomeWidgetData d) { return rtl(d, he(d) ? "מתעדכן…" : "Refreshing…"); }

  // Under the runway picture. "Favours", never "in use": the tower picks the runway.
  public static String runway(HomeWidgetData d) {
    if (HomeWidgetRunway.painted(d) == null) return null;
    boolean h = he(d);
    if (d.fieldClosed) return rtl(d, h ? "השדה סגור" : "Field closed");
    if (HomeWidgetRunway.shut(d)) return rtl(d, h ? "מסלול סגור" : "Runway closed");
    if (d.runway != null) return rtl(d, h ? "מסלול משוער: " + iso(d, d.runway.end) : "Wind favours " + d.runway.end);
    return rtl(d, d.windDir == null ? (h ? "רוח משתנה" : "Variable wind") : (h ? "רוח שקטה" : "Calm wind"));
  }

  // The picture in words, for a screen reader.
  public static String runwaySpoken(HomeWidgetData d) {
    String s = runway(d);
    if (s == null || d.runway == null || HomeWidgetRunway.shut(d) || d.runway.side.isEmpty() || d.runway.crossKt < 1) return s;
    boolean h = he(d), right = d.runway.side.equals("R");
    return s + (h ? ", רוח צד " + (d.strongSide ? "חזקה " : "") + d.runway.crossKt + " קשר " + (right ? "מימין" : "משמאל")
        : (d.strongSide ? ", strong crosswind " : ", crosswind ") + d.runway.crossKt + " kt from the " + (right ? "right" : "left"));
  }

  public static String warning(HomeWidgetData d) {
    if (!d.hasHome || !d.below) return null;
    return rtl(d, he(d) ? "מתחת למינימום" : "Below minima");
  }

  private static String notams(HomeWidgetData d, int n) {
    if (n <= 0) return null;
    if (he(d)) return n == 1 ? iso(d, "NOTAM") + " חדש" : n + " הודעות " + iso(d, "NOTAM") + " חדשות";
    return n == 1 ? "1 new NOTAM" : n + " new NOTAMs";
  }

  public static String homeNotams(HomeWidgetData d) {
    return d.hasHome ? rtl(d, notams(d, d.homeNotams)) : null;
  }

  public static String route(HomeWidgetData d) {
    if (!d.hasRoute || d.routeTitle == null || d.routeTitle.isEmpty()) return null;
    StringBuilder s = new StringBuilder(iso(d, d.routeTitle));
    if (d.etd != null) s.append(" · ").append(iso(d, "ETD " + d.etd));
    String n = notams(d, d.routeNotams);
    if (n != null) s.append(" · ").append(n);
    return rtl(d, s.toString());
  }

  // The time; with the day too when it was not today.
  public static String updated(HomeWidgetData d, TimeZone tz, long now) {
    if (d.at <= 0) return rtl(d, he(d) ? "פתחו את " + iso(d, "NavAid") + " לעדכון" : "Open NavAid to update");
    Calendar c = Calendar.getInstance(tz);
    c.setTimeInMillis(d.at);
    String t = String.format(Locale.ROOT, "%02d:%02d", c.get(Calendar.HOUR_OF_DAY), c.get(Calendar.MINUTE));
    Calendar today = Calendar.getInstance(tz);
    today.setTimeInMillis(now);
    if (c.get(Calendar.YEAR) != today.get(Calendar.YEAR) || c.get(Calendar.DAY_OF_YEAR) != today.get(Calendar.DAY_OF_YEAR)) {
      int day = c.get(Calendar.DAY_OF_MONTH), month = c.get(Calendar.MONTH) + 1;
      t = ("ymd".equals(d.dateFormat) ? String.format(Locale.ROOT, "%02d-%02d ", month, day)
        : "mdy".equals(d.dateFormat) ? String.format(Locale.ROOT, "%02d/%02d ", month, day)
        : String.format(Locale.ROOT, "%02d/%02d ", day, month)) + t;
    }
    return rtl(d, (he(d) ? "עודכן " : "Updated ") + iso(d, t));
  }
}
