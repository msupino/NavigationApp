package org.supino.navaid;

import android.content.Context;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

// The home-screen widget's data (#3226): docs/app/home-widget.js hands its snapshot here whenever
// the app runs. Kept in SharedPreferences, then every placed NavAid widget is redrawn
// (HomeWidgetProvider), which keeps its weather and NOTAMs current while the app is closed.
@CapacitorPlugin(name = "HomeWidget")
public class HomeWidgetPlugin extends Plugin {
  static final String PREFS = "navaid-home-widget";
  static final String KEY = "json";

  @PluginMethod
  public void update(PluginCall call) {
    String json = call.getString("json", "");
    Context ctx = getContext();
    ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, json).apply();
    HomeWidgetProvider.redraw(ctx);
    call.resolve();
  }
}
