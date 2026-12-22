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

  public static String title(HomeWidgetData d) {
    if (!d.hasHome) return he(d) ? "הגדירו שדה בית בפרטי טייס" : "Set a home base in Pilot details";
    return d.name == null || d.name.isEmpty() || d.name.equals(d.icao) ? d.icao : d.icao + " · " + d.name;
  }

  public static String status(HomeWidgetData d) {
    if (!d.hasHome) return null;
    boolean h = he(d);
    if ("open".equals(d.state)) return d.until != null ? (h ? "פתוח עד " : "Open until ") + d.until : (h ? "פתוח" : "Open");
    if ("closed".equals(d.state)) return d.opens != null ? (h ? "סגור · נפתח ב-" : "Closed · opens ") + d.opens : (h ? "סגור" : "Closed");
    return h ? "שעות הפעילות לא ידועות" : "Hours not known";
  }

  public static String weather(HomeWidgetData d) {
    if (!d.hasHome || d.windKt == null) return null;
    boolean h = he(d);
    String dir = d.windDir == null ? "VRB" : String.format(Locale.ROOT, "%03d°", d.windDir);
    String spd = d.windKt + (d.gustKt != null ? "G" + d.gustKt : "") + " kt";
    String s = (h ? "רוח " : "Wind ") + dir + " " + spd;
    if (d.ceilFt != null) s += (h ? " · תקרה " : " · Ceiling ") + d.ceilFt + " ft";
    return s;
  }

  public static String warning(HomeWidgetData d) {
    if (!d.hasHome || !d.below) return null;
    return he(d) ? "מתחת למינימום" : "Below minima";
  }

  private static String notams(HomeWidgetData d, int n) {
    if (n <= 0) return null;
    if (he(d)) return n == 1 ? "NOTAM חדש" : n + " הודעות NOTAM חדשות";
    return n == 1 ? "1 new NOTAM" : n + " new NOTAMs";
  }

  public static String homeNotams(HomeWidgetData d) {
    return d.hasHome ? notams(d, d.homeNotams) : null;
  }

  public static String route(HomeWidgetData d) {
    if (!d.hasRoute || d.routeTitle == null || d.routeTitle.isEmpty()) return null;
    StringBuilder s = new StringBuilder(d.routeTitle);
    if (d.etd != null) s.append(" · ETD ").append(d.etd);
    String n = notams(d, d.routeNotams);
    if (n != null) s.append(" · ").append(n);
    return s.toString();
  }

  public static String updated(HomeWidgetData d, TimeZone tz) {
    if (d.at <= 0) return he(d) ? "פתחו את NavAid לעדכון" : "Open NavAid to update";
    Calendar c = Calendar.getInstance(tz);
    c.setTimeInMillis(d.at);
    String t = String.format(Locale.ROOT, "%02d:%02d", c.get(Calendar.HOUR_OF_DAY), c.get(Calendar.MINUTE));
    return (he(d) ? "עודכן " : "Updated ") + t;
  }
}
