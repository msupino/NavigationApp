package org.supino.navaid;

import static org.junit.Assert.assertEquals;

import android.graphics.drawable.GradientDrawable;
import android.view.View;
import android.view.ViewGroup;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import app.cash.paparazzi.DeviceConfig;
import app.cash.paparazzi.EnvironmentKt;
import app.cash.paparazzi.Paparazzi;

import com.android.ide.common.rendering.api.SessionParams;

import org.json.JSONObject;
import org.junit.Rule;
import org.junit.Test;

import java.util.TimeZone;

// The wiki's picture of the home-screen widget, English and Hebrew (wiki-screenshots.yml): the
// widget's own layout, words and runway, filled in as HomeWidgetProvider does on Android 12 and
// later. Four of them: open, closed by NOTAM, and two small ones. Invented weather and NOTAMs.
public class WidgetPictureTest {
  @Rule
  public Paparazzi paparazzi = new Paparazzi(EnvironmentKt.detectEnvironment(), DeviceConfig.PIXEL_5,
      "android:Theme.Material.NoActionBar", SessionParams.RenderingMode.SHRINK);

  private static final long NOW = 1798185600000L;     // 2026-12-25 08:00Z, 10:00 in Israel
  private static final TimeZone TZ = TimeZone.getTimeZone("Asia/Jerusalem");

  private static HomeWidgetData data(String lang, boolean closed, boolean route, String opens) throws Exception {
    boolean he = "he".equals(lang);
    JSONObject home = new JSONObject("{\"icao\":\"LLHZ\",\"state\":\"open\",\"until\":\"16:30\",\"wind\":{\"dir\":250,\"kt\":12},\"ceilFt\":3500,\"qnh\":1016,"
        + "\"check\":{\"wxMaxAgeMin\":90,\"calmKt\":2,\"maxXwKt\":15,\"qnhUnit\":\"inHg\",\"runways\":[\"10/28\"]}}")
        .put("name", he ? "הרצליה" : "Herzliya").put("wxAt", NOW - 20 * 60_000).put("notams", closed ? 1 : 2);
    if (closed) home.put("rwyClosed", new org.json.JSONArray("[{\"ends\":[\"10\",\"28\"],\"from\":null,\"to\":null}]"));
    if (opens != null) home.put("state", "closed").put("opens", opens);
    JSONObject o = new JSONObject().put("v", 1).put("at", NOW - 4 * 60_000).put("lang", lang).put("home", home)
        .put("choices", new org.json.JSONArray("[{\"icao\":\"LLHA\"}]"));
    if (route) o.put("route", new JSONObject().put("title", "LLHZ → LLHA").put("etd", "11:15").put("notams", 1));
    return HomeWidgetData.fromJson(o.toString(), NOW);
  }

  private int dp(View v, int n) { return Math.round(n * v.getResources().getDisplayMetrics().density); }

  // As HomeWidgetProvider.onUpdate and scrolling.
  private View widget(HomeWidgetData d, int w, int h) {
    LinearLayout v = paparazzi.inflate(R.layout.home_widget);
    v.setLayoutDirection("he".equals(d.lang) ? View.LAYOUT_DIRECTION_RTL : View.LAYOUT_DIRECTION_LTR);
    this.<TextView>in(v, R.id.hw_title).setText(HomeWidgetText.title(d));
    in(v, R.id.hw_pick).setVisibility(View.VISIBLE);
    this.<TextView>in(v, R.id.hw_updated).setText(HomeWidgetText.updated(d, TZ, NOW));
    LinearLayout lines = in(v, R.id.hw_lines);
    lines.removeAllViews();
    lines.setLayoutParams(new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
    for (HomeWidgetLines l : HomeWidgetLines.of(d, TZ, HomeWidgetLines.low(h), NOW)) {
      TextView t = paparazzi.inflate(R.layout.home_widget_line);
      t.setText(l.text);
      t.setTextColor(l.color);
      t.setTextSize(l.sp);
      if (l.bold) t.setTypeface(null, android.graphics.Typeface.BOLD);
      lines.addView(t, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
    }
    int wide = HomeWidgetRunwayPicture.widthDp(w, h);
    String painted = wide > 0 ? HomeWidgetRunway.painted(d) : null;
    if (painted != null) {
      in(v, R.id.hw_runway_box).setVisibility(View.VISIBLE);
      this.<ImageView>in(v, R.id.hw_runway).setImageBitmap(HomeWidgetRunwayPicture.draw(painted, d.runway, d.strongSide, HomeWidgetRunway.shut(d),
          wide, v.getResources().getDisplayMetrics().densityDpi));
      TextView t = in(v, R.id.hw_runway_text);
      t.setText(HomeWidgetText.runway(d));
      t.setTextColor(HomeWidgetRunway.shut(d) ? 0xFFFF8A80 : 0xFFC3CAD3);
    }
    return v;
  }
  private <T extends View> T in(View v, int id) { return v.findViewById(id); }

  private void picture(String lang) throws Exception {
    HomeWidgetData open = data(lang, false, true, null), closed = data(lang, true, true, null),
        small = data(lang, false, false, null), night = data(lang, false, false, "06:00");
    boolean he = "he".equals(lang);
    assertEquals(he ? "\u200Fהשדה סגור" : "Field closed", HomeWidgetText.runway(closed));
    // The app's manifest has it; without it nothing is mirrored here.
    paparazzi.getContext().getApplicationInfo().flags |= android.content.pm.ApplicationInfo.FLAG_SUPPORTS_RTL;
    LinearLayout wall = new LinearLayout(paparazzi.getContext());
    wall.setOrientation(LinearLayout.VERTICAL);
    wall.setBackground(new GradientDrawable(GradientDrawable.Orientation.TL_BR, new int[] { 0xFF2E4A6E, 0xFF6C8FB3 }));
    int gap = dp(wall, 12);
    wall.setPadding(gap, gap, gap, 0);
    add(wall, widget(open, 360, 190), 360, 190, gap);
    add(wall, widget(closed, 360, 190), 360, 190, gap);
    LinearLayout row = new LinearLayout(paparazzi.getContext());
    row.setLayoutDirection(he ? View.LAYOUT_DIRECTION_RTL : View.LAYOUT_DIRECTION_LTR);
    add(row, widget(small, 174, 190), 174, 190, 0);
    row.addView(new View(row.getContext()), new LinearLayout.LayoutParams(gap, 1));
    add(row, widget(night, 174, 190), 174, 190, 0);
    add(wall, row, 360, 190, gap);
    paparazzi.snapshot(wall, lang);
  }
  private void add(LinearLayout wall, View v, int w, int h, int gap) {
    LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(dp(wall, w), dp(wall, h));
    p.bottomMargin = gap;
    wall.addView(v, p);
  }

  @Test public void english() throws Exception { picture("en"); }
  @Test public void hebrew() throws Exception { picture("he"); }
}
