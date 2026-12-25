package org.supino.navaid;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;
import android.graphics.Typeface;

// The home base's runway from its threshold, a plane climbing away over it (asked: "runway in the
// front, plane flies away from us"), its number on it, and a side wind as an arrow from the side it
// blows from, red over the app's crosswind limit (asked: "above 15kt should be in red"). Drawn in a 150 x 140 space, the same as the iPhone's (HomeWidgetModel.swift RunwayPicture).
final class HomeWidgetRunwayPicture {
  private HomeWidgetRunwayPicture() {}
  private static final int GREEN = 0xFF8BD88F, DARK = 0xFF12301A, WHITE = 0xFFFFFFFF;

  static final int WIDE = 124, SMALL = 88;
  // How wide to draw it on a widget of this size (dp), 0 for none. Two rows of a phone's home screen
  // are reported as some 160 to 190 dp: the whole width of the screen has room for the large one,
  // three cells for the small one.
  static int widthDp(int w, int h) {
    if (w >= 270) return h >= 160 ? WIDE : h >= 125 ? SMALL : 0;
    return w >= 190 && h >= 175 ? SMALL : 0;
  }

  // The bitmap carries its density, so the widget shows it `dp` wide.
  static Bitmap draw(String painted, HomeWidgetRunway r, boolean strong, boolean shut, int dp, int densityDpi) {
    float k = dp / 150f * densityDpi / 160f;
    Bitmap b = Bitmap.createBitmap(Math.round(150 * k), Math.round(140 * k), Bitmap.Config.ARGB_8888);
    b.setDensity(densityDpi);
    Canvas c = new Canvas(b);
    c.setDensity(Bitmap.DENSITY_NONE);
    c.scale(k, k);
    draw(c, painted, r, strong, shut);
    return b;
  }

  private static Paint fill(int color) {
    Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
    p.setColor(color);
    return p;
  }
  private static Paint stroke(int color, float w) {
    Paint p = fill(color);
    p.setStyle(Paint.Style.STROKE);
    p.setStrokeWidth(w);
    p.setStrokeJoin(Paint.Join.ROUND);
    p.setStrokeCap(Paint.Cap.ROUND);
    return p;
  }
  private static Path poly(float... xy) {
    Path p = new Path();
    p.moveTo(xy[0], xy[1]);
    for (int i = 2; i < xy.length; i += 2) p.lineTo(xy[i], xy[i + 1]);
    p.close();
    return p;
  }
  private static void both(Canvas c, Path p, int color) {
    c.drawPath(p, fill(color));
    c.drawPath(p, stroke(DARK, 1.1f));
  }

  // A cross lying on the runway between y0 and y1, following its edges.
  private static void cross(Canvas c, float y0, float y1, float w) {
    float a = .6f * (5 + (y0 - 62) / 76 * 52), b = .6f * (5 + (y1 - 62) / 76 * 52);
    c.drawLine(75 - a, y0, 75 + b, y1, stroke(WHITE, w));
    c.drawLine(75 + a, y0, 75 - b, y1, stroke(WHITE, w));
  }

  static void draw(Canvas c, String painted, HomeWidgetRunway r, boolean strong, boolean shut) {
    c.drawLine(6, 62, 144, 62, stroke(0xFF5D6875, 1));
    c.drawPath(poly(70, 62, 80, 62, 132, 138, 18, 138), fill(0xFF4A525E));
    c.drawLine(70, 62, 18, 138, stroke(0xFFE8ECF1, 1.6f));
    c.drawLine(80, 62, 132, 138, stroke(0xFFE8ECF1, 1.6f));
    // Past the number, an arrow the way the plane goes: a departure, not a landing (asked).
    if (!shut) c.drawPath(poly(75, 70, 83.5f, 84, 78, 84, 79.2f, 100, 70.8f, 100, 72, 84, 66.5f, 84), fill(GREEN));
    for (float x : new float[] { -46, -39, -32, 28.6f, 35.6f, 42.6f })
      c.drawPath(poly(75 + x * .93f, 128, 78 + x * .93f, 128, 78.4f + x, 136, 75 + x, 136), fill(WHITE));
    Paint t = fill(WHITE);
    t.setTypeface(Typeface.create(Typeface.DEFAULT, Typeface.BOLD));
    if (!shut) {
      t.setTextAlign(Paint.Align.CENTER);
      t.setTextSize(painted.length() > 3 ? 20 : 26);
      c.save();
      c.translate(75, 121);
      c.scale(1.25f, .85f);
      c.drawText(painted, 0, 0, t);
      c.restore();
    }

    if (shut) {
      // Closed: a white cross at each end, as ICAO marks it (asked), the far one smaller; and nothing
      // takes off. No number (asked).
      cross(c, 92, 123, 6);
      cross(c, 67, 81, 2.6f);
      return;
    }
    c.drawOval(new RectF(66, 64.5f, 84, 67.5f), fill(0x73000000));
    c.save();
    c.translate(75, 33);
    c.drawLine(-5, 8, -12, 17, stroke(GREEN, 2));
    c.drawLine(5, 8, 12, 17, stroke(GREEN, 2));
    for (int s : new int[] { -1, 1 }) c.drawOval(new RectF(s * 12.5f - 1.9f, 15.1f, s * 12.5f + 1.9f, 21.9f), fill(0xFF9AA3AE));
    both(c, poly(-46, -6.5f, 0, -9.5f, 46, -6.5f, 46, -4, 0, -5, -46, -4), GREEN);
    c.drawLine(-7, 8, -26, -5, stroke(0xFF5FAE66, 1.4f));
    c.drawLine(7, 8, 26, -5, stroke(0xFF5FAE66, 1.4f));
    c.drawOval(new RectF(-8, -7.5f, 8, 11.5f), fill(GREEN));
    c.drawOval(new RectF(-8, -7.5f, 8, 11.5f), stroke(DARK, 1.1f));
    c.drawPath(poly(-5.6f, -3.6f, 0, -5.8f, 5.6f, -3.6f, 4.6f, .6f, -4.6f, .6f), fill(0xFF2B3F4D));
    both(c, poly(-17, 3.2f, 17, 3.2f, 17, 5.4f, -17, 5.4f), GREEN);
    both(c, poly(-1.5f, 4, -1.1f, -17, 1.1f, -17, 1.5f, 4), GREEN);
    c.restore();

    if (r == null || r.side.isEmpty() || r.crossKt < 1) return;
    // The side wind, at the edge it comes from, blowing in over the runway.
    boolean left = r.side.equals("L");
    float a = left ? 4 : 146, z = left ? 36 : 114, s = left ? 1 : -1;
    int color = strong ? 0xFFFF5A4F : 0xFF9CC8FF;
    Paint w = stroke(color, strong ? 4 : 2.6f);
    c.drawLine(a, 76, z, 76, w);
    c.drawLine(z, 76, z - s * 7, 70, w);
    c.drawLine(z, 76, z - s * 7, 82, w);
    Paint k = fill(color);
    k.setTypeface(t.getTypeface());
    k.setTextSize(strong ? 15 : 13);
    k.setTextAlign(left ? Paint.Align.LEFT : Paint.Align.RIGHT);
    c.drawText(r.crossKt + " kt", left ? 3 : 147, strong ? 99 : 97, k);
  }
}
