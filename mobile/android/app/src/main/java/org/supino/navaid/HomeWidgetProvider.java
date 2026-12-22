package org.supino.navaid;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.view.View;
import android.widget.RemoteViews;

import java.util.TimeZone;

// The NavAid home-screen widget (#3226): the home base -- open or closed, wind and ceiling,
// new NOTAMs -- and the loaded route with its departure time and new NOTAMs, from the snapshot
// the app last handed over (HomeWidgetPlugin), with when that was. A tap opens the app.
public class HomeWidgetProvider extends AppWidgetProvider {

  private static void line(RemoteViews v, int id, String text) {
    v.setTextViewText(id, text == null ? "" : text);
    v.setViewVisibility(id, text == null ? View.GONE : View.VISIBLE);
  }

  @Override
  public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
    String json = ctx.getSharedPreferences(HomeWidgetPlugin.PREFS, Context.MODE_PRIVATE)
        .getString(HomeWidgetPlugin.KEY, null);
    HomeWidgetData d = HomeWidgetData.fromJson(json);
    Intent open = new Intent(ctx, MainActivity.class);
    open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
    PendingIntent tap = PendingIntent.getActivity(ctx, 0, open,
        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    for (int id : ids) {
      RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.home_widget);
      v.setTextViewText(R.id.hw_title, HomeWidgetText.title(d));
      line(v, R.id.hw_status, HomeWidgetText.status(d));
      line(v, R.id.hw_weather, HomeWidgetText.weather(d));
      line(v, R.id.hw_warning, HomeWidgetText.warning(d));
      line(v, R.id.hw_home_notams, HomeWidgetText.homeNotams(d));
      line(v, R.id.hw_route, HomeWidgetText.route(d));
      v.setTextViewText(R.id.hw_updated, HomeWidgetText.updated(d, TimeZone.getDefault()));
      // The app's language decides the reading direction, not the phone's.
      v.setInt(R.id.hw_root, "setLayoutDirection",
          "he".equals(d.lang) ? View.LAYOUT_DIRECTION_RTL : View.LAYOUT_DIRECTION_LTR);
      int col = "closed".equals(d.state) ? 0xFFFF8A80 : "open".equals(d.state) ? 0xFF8BD88F : 0xFFB0B8C4;
      v.setTextColor(R.id.hw_status, col);
      v.setOnClickPendingIntent(R.id.hw_root, tap);
      mgr.updateAppWidget(id, v);
    }
  }
}
