package org.supino.navaid;

// The runway end the wind favours: the most headwind, with the crosswind on it, as the app works it
// out (airfield-wind.js favouredEnd; held to it by mobile/testdata/home-widget-cases.json). It is
// not the runway in use: the tower decides that, and no feed says it.
public final class HomeWidgetRunway {
  public final String end;      // "28", "08L"
  public final int crossKt;     // on the gust when there is one
  public final String side;     // "R" from the right, "L" from the left, "" none to speak of

  private HomeWidgetRunway(String end, int crossKt, String side) { this.end = end; this.crossKt = crossKt; this.side = side; }

  // Null when the wind picks none: calm, variable, or no runway in the data.
  static HomeWidgetRunway favoured(String[] pairs, Integer dir, int kt, Integer gust, double calmKt) {
    if (dir == null || kt <= calmKt) return null;
    double s = Math.max(kt, gust == null ? 0 : gust), best = Double.NEGATIVE_INFINITY;
    HomeWidgetRunway out = null;
    for (String pair : pairs) for (String end : pair.split("/")) {
      double hdg;
      try { hdg = Integer.parseInt(end.replaceAll("[^0-9]", "")) * 10; } catch (NumberFormatException e) { continue; }
      double off = Math.toRadians(((dir - hdg + 540) % 360) - 180);     // + = from the right
      double head = s * Math.cos(off), cross = s * Math.sin(off);
      if (head > best) {
        best = head;
        out = new HomeWidgetRunway(end, (int) Math.round(Math.abs(cross)), Math.abs(cross) < 0.5 ? "" : cross > 0 ? "R" : "L");
      }
    }
    return out;
  }

  // What is painted on the runway: the favoured end, or with none, both ends of a field's only one.
  static String painted(HomeWidgetData d) {
    if (d.runway != null) return d.runway.end;
    return d.windFrom == null && d.windKt != null && d.runways.length == 1 ? d.runways[0] : null;
  }
}
