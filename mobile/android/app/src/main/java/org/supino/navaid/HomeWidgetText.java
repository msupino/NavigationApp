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

  public static String status(HomeWidgetData d) {
    if (!d.hasHome) return null;
    boolean h = he(d);
    if ("open".equals(d.state)) return rtl(d, d.until != null ? (h ? "פתוח עד " : "Open until ") + iso(d, d.until) : (h ? "פתוח" : "Open"));
    if ("closed".equals(d.state)) return rtl(d, d.opens != null ? (h ? "סגור · נפתח ב-" : "Closed · opens ") + iso(d, d.opens) : (h ? "סגור" : "Closed"));
    return rtl(d, h ? "שעות הפעילות לא ידועות" : "Hours not known");
  }

  public static String weather(HomeWidgetData d) {
    if (!d.hasHome) return null;
    boolean h = he(d);
    if (d.wxOld) return rtl(d, h ? "אין מזג אוויר עדכני" : "No current weather");
    if (d.windKt == null) return null;
    String from = d.wxFrom == null ? "" : iso(d, d.wxFrom) + ": ";
    String dir = d.windDir == null ? "VRB" : String.format(Locale.ROOT, "%03d°", d.windDir);
    String spd = d.windKt + (d.gustKt != null ? "G" + d.gustKt : "") + " kt";
    String s = from + (h ? "רוח " : "Wind ") + iso(d, dir + " " + spd);
    if (d.ceilFt != null) s += (h ? " · תקרה " : " · Ceiling ") + iso(d, d.ceilFt + " ft");
    return rtl(d, s);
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
      t = String.format(Locale.ROOT, "%02d/%02d ", c.get(Calendar.DAY_OF_MONTH), c.get(Calendar.MONTH) + 1) + t;
    }
    return rtl(d, (he(d) ? "עודכן " : "Updated ") + iso(d, t));
  }
}
