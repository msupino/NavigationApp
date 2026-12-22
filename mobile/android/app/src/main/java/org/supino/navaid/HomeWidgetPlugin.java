package org.supino.navaid;

import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

// The home-screen widget's data (#3226): docs/app/home-widget.js hands its snapshot here whenever
// the app runs. Kept in SharedPreferences, then every placed NavAid widget is redrawn
// (HomeWidgetProvider). The widget itself runs no app code.
@CapacitorPlugin(name = "HomeWidget")
public class HomeWidgetPlugin extends Plugin {
  static final String PREFS = "navaid-home-widget";
  static final String KEY = "json";

  @PluginMethod
  public void update(PluginCall call) {
    String json = call.getString("json", "");
    Context ctx = getContext();
    ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, json).apply();
    AppWidgetManager m = AppWidgetManager.getInstance(ctx);
    int[] ids = m.getAppWidgetIds(new ComponentName(ctx, HomeWidgetProvider.class));
    if (ids.length > 0) {
      Intent i = new Intent(ctx, HomeWidgetProvider.class);
      i.setAction(AppWidgetManager.ACTION_APPWIDGET_UPDATE);
      i.putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids);
      ctx.sendBroadcast(i);
    }
    call.resolve();
  }
}
