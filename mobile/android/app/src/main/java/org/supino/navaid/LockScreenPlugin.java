package org.supino.navaid;

import android.app.Activity;
import android.os.Build;
import android.view.WindowManager;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

// The live map over the lock screen, as Google Maps does while navigating: in flight the app shows
// on top of the keyguard, so the moving chart is there the moment the screen wakes, without
// unlocking. Anything that leaves the app (another app, settings) still asks for the unlock.
// device-extras.js turns it on while a position is showing and off when the flight ends.
@CapacitorPlugin(name = "LockScreen")
public class LockScreenPlugin extends Plugin {

  @PluginMethod
  public void setShowWhenLocked(PluginCall call) {
    final boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
    final Activity activity = getActivity();
    if (activity == null) { call.reject("no activity"); return; }
    activity.runOnUiThread(() -> {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
        activity.setShowWhenLocked(on);
      } else if (on) {
        activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED);
      } else {
        activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED);
      }
      JSObject r = new JSObject();
      r.put("on", on);
      call.resolve(r);
    });
  }
}
