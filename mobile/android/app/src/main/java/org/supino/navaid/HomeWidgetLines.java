package org.supino.navaid;

import java.util.ArrayList;
import java.util.List;
import java.util.TimeZone;

// The widget's lines under the airfield's name, in order, as they are shown where the widget scrolls (asked:
// "if info doesn't fit in widget, can be scrolled?"). Colours and sizes are home_widget.xml's. Pure, for tests.
public final class HomeWidgetLines {
  public final String text;
  public final int color, sp;
  public final boolean bold;
  public final String notamsOf;     // a tap opens the NOTAM list of this airfield, or "route"; null: the app

  private HomeWidgetLines(String text, int color, int sp, boolean bold, String notamsOf) {
    this.text = text; this.color = color; this.sp = sp; this.bold = bold; this.notamsOf = notamsOf;
  }

  static String homeNotamsOf(HomeWidgetData d) { return d.hasHome && d.homeNotams > 0 ? d.icao : null; }
  static String routeNotamsOf(HomeWidgetData d) { return d.hasRoute && d.routeNotams > 0 ? "route" : null; }
  // What home-widget.js openLink reads.
  static String link(String notamsOf) { return "navaid://notams/" + notamsOf; }

  static final int PLAIN = 0xFFE3E7EC, WARN = 0xFFFFB300, AWAY = 0xFF9DC7FF;
  static int stateColor(HomeWidgetData d) { return "closed".equals(d.state) ? 0xFFFF8A80 : "open".equals(d.state) ? 0xFF8BD88F : 0xFFB0B8C4; }

  // One row high: no room for the refresh row besides the lines (dp; 0: not known). Its time is the last line instead.
  static boolean low(int heightDp) { return heightDp > 0 && heightDp < 120; }

  public static List<HomeWidgetLines> of(HomeWidgetData d, TimeZone tz, boolean low, long now) {
    List<HomeWidgetLines> out = new ArrayList<>();
    add(out, HomeWidgetText.away(d, tz), AWAY, 12, false);
    add(out, HomeWidgetText.status(d), stateColor(d), 14, true);
    // Before the weather: it must not start out of sight.
    add(out, HomeWidgetText.warning(d), WARN, 13, true);
    add(out, HomeWidgetText.weather(d), PLAIN, 13, false);
    add(out, HomeWidgetText.air(d), PLAIN, 13, false);
    add(out, HomeWidgetText.homeNotams(d), WARN, 13, false, homeNotamsOf(d));
    add(out, HomeWidgetText.route(d), PLAIN, 13, false, routeNotamsOf(d));
    if (low) add(out, HomeWidgetText.updated(d, tz, now), 0xFF9AA3AE, 11, false);
    return out;
  }
  private static void add(List<HomeWidgetLines> out, String text, int color, int sp, boolean bold) { add(out, text, color, sp, bold, null); }
  private static void add(List<HomeWidgetLines> out, String text, int color, int sp, boolean bold, String notamsOf) {
    if (text != null) out.add(new HomeWidgetLines(text, color, sp, bold, notamsOf));
  }
}
