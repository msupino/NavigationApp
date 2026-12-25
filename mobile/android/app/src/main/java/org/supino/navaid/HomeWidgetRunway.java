package org.supino.navaid;

import java.util.Set;

// The runway end the wind favours: the most headwind, with the crosswind on it, as the app works it
// out (airfield-wind.js favouredEnd; held to it by mobile/testdata/home-widget-cases.json). It is
// not the runway in use: the tower decides that, and no feed says it. One closed for take-off by
// NOTAM is never called preferred: another into the wind is, or it is shown closed.
public final class HomeWidgetRunway {
  public final String end;      // "28", "08L"
  public final int crossKt;     // on the gust when there is one
  public final String side;     // "R" from the right, "L" from the left, "" none to speak of
  public final boolean closed;

  private HomeWidgetRunway(String end, int crossKt, String side, boolean closed) {
    this.end = end; this.crossKt = crossKt; this.side = side; this.closed = closed;
  }

  // Null when the wind picks none: calm, variable, or no runway in the data.
  static HomeWidgetRunway favoured(String[] pairs, Integer dir, int kt, Integer gust, double calmKt, Set<String> shut) {
    if (dir == null || kt <= calmKt) return null;
    double s = Math.max(kt, gust == null ? 0 : gust), best = Double.NEGATIVE_INFINITY, bestOpen = 0.01;
    HomeWidgetRunway any = null, open = null;
    for (String pair : pairs) for (String end : pair.split("/")) {
      double hdg;
      try { hdg = Integer.parseInt(end.replaceAll("[^0-9]", "")) * 10; } catch (NumberFormatException e) { continue; }
      double off = Math.toRadians(((dir - hdg + 540) % 360) - 180);     // + = from the right
      double head = s * Math.cos(off), cross = s * Math.sin(off);
      boolean closed = shut.contains(end);
      if (head <= best && (closed || head <= bestOpen)) continue;
      HomeWidgetRunway r = new HomeWidgetRunway(end, (int) Math.round(Math.abs(cross)), Math.abs(cross) < 0.5 ? "" : cross > 0 ? "R" : "L", closed);
      if (head > best) { best = head; any = r; }
      if (!closed && head > bestOpen) { bestOpen = head; open = r; }     // never one with a tailwind
    }
    return any != null && any.closed && open != null ? open : any;
  }

  // What is painted on the runway: the favoured end, or with none, a field's only one: both ends, or
  // the one still open.
  static String painted(HomeWidgetData d) {
    if (d.runway != null) return d.runway.end;
    if (d.windFrom != null || d.windKt == null || d.runways.length != 1) return null;
    String[] e = d.runways[0].split("/");
    if (e.length == 2 && d.closedEnds.contains(e[0]) != d.closedEnds.contains(e[1])) return d.closedEnds.contains(e[0]) ? e[1] : e[0];
    return d.runways[0];
  }

  // Shown closed: by NOTAM, or the whole field outside its hours.
  static boolean shut(HomeWidgetData d) {
    if (d.fieldClosed) return painted(d) != null;
    if (d.runway != null) return d.runway.closed;
    String p = painted(d);
    return p != null && d.closedEnds.contains(p.split("/")[0]);
  }
}
