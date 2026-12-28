package org.supino.navaid;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.text.SpannableString;
import android.text.style.StyleSpan;
import android.util.TypedValue;
import android.view.View;
import android.widget.RemoteViews;

import java.util.TimeZone;

// The NavAid home-screen widget (#3226): the home base -- open or closed, wind and ceiling,
// new NOTAMs -- and the loaded route with its departure time and new NOTAMs, from the snapshot
// the app last handed over (HomeWidgetPlugin), with when that was. A tap opens the app.
// With the app closed: Android calls onUpdate every half hour (home_widget_info.xml), which redraws
// and asks HomeWidgetJob for fresh weather and NOTAMs; and an alarm redraws it when the field opens
// or closes, or the weather gets too old to show.
public class HomeWidgetProvider extends AppWidgetProvider {

  private static void line(RemoteViews v, int id, String text) {
    v.setTextViewText(id, text == null ? "" : text);
    v.setViewVisibility(id, text == null ? View.GONE : View.VISIBLE);
  }

  // The app on the NOTAM list of an airfield, or of the route's (home-widget.js openLink).
  private static Intent notams(Intent i, String of) { return i.setAction(Intent.ACTION_VIEW).setData(Uri.parse(HomeWidgetLines.link(of))); }
  private static PendingIntent notamsTap(Context ctx, Intent open, String of, PendingIntent otherwise) {
    return of == null ? otherwise : PendingIntent.getActivity(ctx, 5, notams(new Intent(open), of), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
  }

  // The lines as a list that scrolls, given to the widget whole (Android 12 on). A tap on one opens the app, as
  // on the rest of the card: a list's rows need an intent of their own, filled in, hence mutable.
  @androidx.annotation.RequiresApi(Build.VERSION_CODES.S)
  static void scrolling(Context ctx, RemoteViews v, HomeWidgetData d, Intent open, boolean low, long now) {
    RemoteViews.RemoteCollectionItems.Builder rows = new RemoteViews.RemoteCollectionItems.Builder().setHasStableIds(true).setViewTypeCount(1);
    int n = 0;
    for (HomeWidgetLines l : HomeWidgetLines.of(d, TimeZone.getDefault(), low, now)) {
      RemoteViews row = new RemoteViews(ctx.getPackageName(), R.layout.home_widget_line);
      SpannableString s = new SpannableString(l.text);
      if (l.bold) s.setSpan(new StyleSpan(Typeface.BOLD), 0, s.length(), 0);
      row.setTextViewText(R.id.hw_line, s);
      row.setTextColor(R.id.hw_line, l.color);
      row.setTextViewTextSize(R.id.hw_line, TypedValue.COMPLEX_UNIT_SP, l.sp);
      row.setInt(R.id.hw_line, "setLayoutDirection", "he".equals(d.lang) ? View.LAYOUT_DIRECTION_RTL : View.LAYOUT_DIRECTION_LTR);
      row.setOnClickFillInIntent(R.id.hw_line, l.notamsOf == null ? new Intent() : notams(new Intent(), l.notamsOf));
      rows.addItem(n++, row);
    }
    v.setRemoteAdapter(R.id.hw_list, rows.build());
    v.setPendingIntentTemplate(R.id.hw_list, PendingIntent.getActivity(ctx, 4, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE));
    // Back to the top: open or closed, and "Below minima", must not stay scrolled out of sight for another airfield.
    v.setScrollPosition(R.id.hw_list, 0);
    v.setViewVisibility(R.id.hw_list_box, View.VISIBLE);
    v.setViewVisibility(R.id.hw_refresh, low ? View.GONE : View.VISIBLE);
    v.setViewVisibility(R.id.hw_lines, View.GONE);
  }

  // Our own redraws (a new snapshot, a finished fetch, the alarm) carry this: only Android's own
  // half-hourly update may ask for a fetch, or a feed that keeps failing would be asked again at once.
  private static final String REDRAW_ONLY = "org.supino.navaid.REDRAW_ONLY";
  private boolean mayFetch = true;

  // The refresh button (asked). Straight away in the broadcast, not through the job, which Android
  // may put off; a broadcast has about ten seconds, so the feeds get four.
  private static final String ACTION_REFRESH = "org.supino.navaid.WIDGET_REFRESH";
  private static final int REFRESH_TIMEOUT_MS = 4000;

  private void refreshNow(Context ctx) {
    AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
    String json = ctx.getSharedPreferences(HomeWidgetPlugin.PREFS, Context.MODE_PRIVATE).getString(HomeWidgetPlugin.KEY, null);
    RemoteViews busy = new RemoteViews(ctx.getPackageName(), R.layout.home_widget);
    busy.setTextViewText(R.id.hw_updated, HomeWidgetText.refreshing(HomeWidgetData.fromJson(json, System.currentTimeMillis())));
    int[] ids = ids(ctx);
    if (ids.length > 0) mgr.partiallyUpdateAppWidget(ids, busy);
    PendingResult pending = goAsync();
    new Thread(() -> {
      try {
        HomeWidgetJob.refresh(ctx, REFRESH_TIMEOUT_MS, () -> false);
      } finally {
        redraw(ctx);        // nothing came: the old time again, not "Refreshing" for good
        pending.finish();
      }
    }, "home-widget-refresh").start();
  }

  @Override
  public void onReceive(Context ctx, Intent intent) {
    if (ACTION_REFRESH.equals(intent.getAction())) { refreshNow(ctx.getApplicationContext()); return; }
    mayFetch = !intent.getBooleanExtra(REDRAW_ONLY, false);
    super.onReceive(ctx, intent);
  }

  @Override
  public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
    String json = ctx.getSharedPreferences(HomeWidgetPlugin.PREFS, Context.MODE_PRIVATE)
        .getString(HomeWidgetPlugin.KEY, null);
    long now = System.currentTimeMillis();
    SharedPreferences p = ctx.getSharedPreferences(HomeWidgetPlugin.PREFS, Context.MODE_PRIVATE);
    HomeWidgetData d = HomeWidgetData.fromJson(HomeWidgetPick.shown(json, p.getString(HomeWidgetPickActivity.ICAO, null), p.getLong(HomeWidgetPickActivity.UNTIL, 0), now), now);
    Intent open = new Intent(ctx, MainActivity.class);
    open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
    PendingIntent tap = PendingIntent.getActivity(ctx, 0, open,
        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    for (int id : ids) {
      RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.home_widget);
      v.setTextViewText(R.id.hw_title, HomeWidgetText.title(d));
      line(v, R.id.hw_away, HomeWidgetText.away(d, TimeZone.getDefault()));
      // The airfield opens the list of others (HomeWidgetPickActivity); the rest opens the app.
      v.setViewVisibility(R.id.hw_pick, d.choices ? View.VISIBLE : View.GONE);
      if (d.choices) v.setContentDescription(R.id.hw_pick, HomeWidgetText.pickTitle(d));
      Intent pick = new Intent(ctx, HomeWidgetPickActivity.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
      v.setOnClickPendingIntent(R.id.hw_title_row, d.choices
          ? PendingIntent.getActivity(ctx, 3, pick, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE) : tap);
      line(v, R.id.hw_status, HomeWidgetText.status(d));
      line(v, R.id.hw_weather, HomeWidgetText.weather(d));
      line(v, R.id.hw_air, HomeWidgetText.air(d));
      line(v, R.id.hw_warning, HomeWidgetText.warning(d));
      line(v, R.id.hw_home_notams, HomeWidgetText.homeNotams(d));
      line(v, R.id.hw_route, HomeWidgetText.route(d));
      v.setTextViewText(R.id.hw_updated, HomeWidgetText.updated(d, TimeZone.getDefault(), now));
      // The app's language decides the reading direction, not the phone's.
      v.setInt(R.id.hw_root, "setLayoutDirection",
          "he".equals(d.lang) ? View.LAYOUT_DIRECTION_RTL : View.LAYOUT_DIRECTION_LTR);
      v.setTextColor(R.id.hw_status, HomeWidgetLines.stateColor(d));
      Bundle size = mgr.getAppWidgetOptions(id);
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) scrolling(ctx, v, d, open, HomeWidgetLines.low(size == null ? 0 : size.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT)), now);
      int wide = size == null ? 0 : HomeWidgetRunwayPicture.widthDp(
          size.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH), size.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT));
      String painted = wide > 0 ? HomeWidgetRunway.painted(d) : null;
      // Where they do not scroll: the lines wrap more beside it: one for the route where there is little height, so the refresh
      // row stays.
      boolean tight = wide < HomeWidgetRunwayPicture.WIDE || size.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT) < 180;
      v.setInt(R.id.hw_route, "setMaxLines", painted != null && tight ? 1 : 2);
      // The line that says until when takes the route's place where there is little room, and the QNH's
      // in the lowest widget.
      if (d.awayUntil > 0 && tight) v.setViewVisibility(R.id.hw_route, View.GONE);
      if (d.awayUntil > 0 && size != null && size.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 180) < 180) v.setViewVisibility(R.id.hw_air, View.GONE);
      v.setViewVisibility(R.id.hw_runway_box, painted == null ? View.GONE : View.VISIBLE);
      if (painted != null) {
        v.setImageViewBitmap(R.id.hw_runway, HomeWidgetRunwayPicture.draw(painted, d.runway, d.strongSide, HomeWidgetRunway.shut(d),
            wide, ctx.getResources().getDisplayMetrics().densityDpi));
        v.setContentDescription(R.id.hw_runway, HomeWidgetText.runwaySpoken(d));
        v.setTextViewText(R.id.hw_runway_text, HomeWidgetText.runway(d));
        v.setTextViewTextSize(R.id.hw_runway_text, TypedValue.COMPLEX_UNIT_SP, wide < HomeWidgetRunwayPicture.WIDE ? 11 : 12);
        v.setTextColor(R.id.hw_runway_text, HomeWidgetRunway.shut(d) ? 0xFFFF8A80 : 0xFFC3CAD3);
      }
      v.setOnClickPendingIntent(R.id.hw_root, tap);
      v.setOnClickPendingIntent(R.id.hw_home_notams, notamsTap(ctx, open, HomeWidgetLines.homeNotamsOf(d), tap));
      v.setOnClickPendingIntent(R.id.hw_route, notamsTap(ctx, open, HomeWidgetLines.routeNotamsOf(d), tap));
      Intent again = new Intent(ctx, HomeWidgetProvider.class);
      again.setAction(ACTION_REFRESH);
      again.addFlags(Intent.FLAG_RECEIVER_FOREGROUND);
      v.setOnClickPendingIntent(R.id.hw_refresh, PendingIntent.getBroadcast(ctx, 2, again,
          PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
      v.setContentDescription(R.id.hw_refresh_icon, HomeWidgetText.refresh(d));
      // Nothing to fetch without a home base: no button.
      v.setViewVisibility(R.id.hw_refresh_icon, d.hasHome ? View.VISIBLE : View.GONE);
      mgr.updateAppWidget(id, v);
    }
    scheduleRedraw(ctx, d, now);
    if (mayFetch && d.hasHome && now - d.at > FRESH_MS) HomeWidgetJob.schedule(ctx);
  }

  // Resized: the picture may fit now, or no longer.
  @Override
  public void onAppWidgetOptionsChanged(Context ctx, AppWidgetManager mgr, int id, Bundle options) {
    mayFetch = false;
    onUpdate(ctx, mgr, new int[] { id });
  }

  // The last widget is gone: nothing more to fetch or redraw.
  @Override
  public void onDisabled(Context ctx) {
    HomeWidgetJob.cancel(ctx);
    AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
    if (am != null) am.cancel(redrawIntent(ctx, new int[0]));
  }

  // A picture younger than this is not fetched again.
  private static final long FRESH_MS = 20 * 60_000L;

  private static int[] ids(Context ctx) {
    return AppWidgetManager.getInstance(ctx).getAppWidgetIds(new ComponentName(ctx, HomeWidgetProvider.class));
  }

  private static Intent update(Context ctx, int[] ids) {
    Intent i = new Intent(ctx, HomeWidgetProvider.class);
    i.setAction(AppWidgetManager.ACTION_APPWIDGET_UPDATE);
    i.putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids);
    i.putExtra(REDRAW_ONLY, true);
    return i;
  }

  private static PendingIntent redrawIntent(Context ctx, int[] ids) {
    return PendingIntent.getBroadcast(ctx, 1, update(ctx, ids), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
  }

  // Every placed widget, from the snapshot as it is now.
  static void redraw(Context ctx) {
    int[] ids = ids(ctx);
    if (ids.length > 0) ctx.sendBroadcast(update(ctx, ids));
  }

  // Not exact, and it does not wake the phone: a few minutes late is fine on a home screen.
  private static void scheduleRedraw(Context ctx, HomeWidgetData d, long now) {
    long next = HomeWidgetRefresh.nextChange(d, now);
    AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
    if (am != null && next > 0) am.set(AlarmManager.RTC, next + 1000, redrawIntent(ctx, ids(ctx)));
  }
}
