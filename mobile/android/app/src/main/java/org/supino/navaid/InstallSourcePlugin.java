package org.supino.navaid;

import android.content.Context;
import android.content.pm.InstallSourceInfo;
import android.os.Build;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

// Who installed this app: "com.android.vending" for Google Play, a package installer for an APK
// opened from the browser, "" when Android does not say. docs/app/ota.js reads it so an app from
// Google Play is never sent to download a GitHub APK (updates come through Play).
@CapacitorPlugin(name = "InstallSource")
public class InstallSourcePlugin extends Plugin {
  @PluginMethod
  public void get(PluginCall call) {
    String installer = "";
    try {
      Context ctx = getContext();
      String pkg = ctx.getPackageName();
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        InstallSourceInfo info = ctx.getPackageManager().getInstallSourceInfo(pkg);
        String who = info.getInstallingPackageName();
        if (who != null) installer = who;
      } else {
        @SuppressWarnings("deprecation")
        String who = ctx.getPackageManager().getInstallerPackageName(pkg);
        if (who != null) installer = who;
      }
    } catch (Exception e) {
      // Unknown: the page keeps its GitHub check, as for any APK.
    }
    JSObject r = new JSObject();
    r.put("installer", installer);
    call.resolve(r);
  }
}
