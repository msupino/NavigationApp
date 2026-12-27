package org.supino.navaid;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.view.View;

import java.util.List;

// The list a tap on the widget's airfield opens: the home base and the others the app sent
// (HomeWidgetPick). Only the list is seen, over the home screen; the app itself does not open.
public class HomeWidgetPickActivity extends Activity {
  static final String ICAO = "pickIcao", UNTIL = "pickUntil";

  @Override
  protected void onCreate(Bundle saved) {
    super.onCreate(saved);
    SharedPreferences p = getSharedPreferences(HomeWidgetPlugin.PREFS, Context.MODE_PRIVATE);
    long now = System.currentTimeMillis();
    String json = p.getString(HomeWidgetPlugin.KEY, null), was = now < p.getLong(UNTIL, 0) ? p.getString(ICAO, null) : null;
    List<String[]> all = HomeWidgetPick.choices(json);
    HomeWidgetData d = HomeWidgetData.fromJson(json, now);
    if (all.size() < 2) { finish(); return; }
    CharSequence[] rows = new CharSequence[all.size()];
    int on = 0;
    for (int i = 0; i < rows.length; i++) {
      rows[i] = HomeWidgetText.choice(d, all.get(i)[0], all.get(i)[1], i == 0);
      if (all.get(i)[0].equals(was)) on = i;
    }
    AlertDialog list = new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
        .setTitle(HomeWidgetText.pickTitle(d))
        .setSingleChoiceItems(rows, on, (dialog, i) -> {
          p.edit().putString(ICAO, i == 0 ? null : all.get(i)[0])
              .putLong(UNTIL, i == 0 ? 0 : System.currentTimeMillis() + HomeWidgetPick.STAYS_MS).apply();
          HomeWidgetProvider.redraw(getApplicationContext());
          dialog.dismiss();
        })
        .setOnDismissListener(x -> finish())
        .create();
    // The app's language decides the reading direction, not the phone's.
    if (list.getWindow() != null) list.getWindow().getDecorView().setLayoutDirection("he".equals(d.lang) ? View.LAYOUT_DIRECTION_RTL : View.LAYOUT_DIRECTION_LTR);
    list.show();
  }
}
