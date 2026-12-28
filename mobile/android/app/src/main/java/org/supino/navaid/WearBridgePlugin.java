package org.supino.navaid;

import android.util.Log;

import java.nio.charset.StandardCharsets;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.wearable.MessageClient;
import com.google.android.gms.wearable.MessageEvent;
import com.google.android.gms.wearable.PutDataMapRequest;
import com.google.android.gms.wearable.PutDataRequest;
import com.google.android.gms.wearable.Wearable;

// Hands the live navigation picture to the NavAid watch app (mobile/android/wear) over the Wear OS
// Data Layer. The page (docs/app/wear.js) builds the JSON; this only carries it. Two items:
//   /navaid/nav   -- the per-fix picture: position, next waypoint, distance, ETE, GS, altitude
//   /navaid/route -- the route's points, sent only when the route changes
// A DataItem is the right carrier: it is kept, so a watch app opened mid-flight reads the latest
// picture at once, and a newer put replaces the older one instead of queueing behind it.
// Without a paired watch (or without Google Play services) the put fails quietly: the phone app
// never depends on it. A picture left from the last flight shows as stale on the watch: it carries
// its send time ("at").
// The other way, the watch sends a command as a message on /navaid/cmd (its Nearest page's "go
// direct"); it is handed to the page as a "command" event with the JSON (docs/app/wear.js).
@CapacitorPlugin(name = "NavAidWear")
public class WearBridgePlugin extends Plugin implements MessageClient.OnMessageReceivedListener {
  static final String PATH_NAV = "/navaid/nav";
  static final String PATH_ROUTE = "/navaid/route";
  // The home-base summary (docs/app/home-widget.js), shown by the tile and complication when
  // there is no flight.
  static final String PATH_HOME = "/navaid/home";
  static final String PATH_CMD = "/navaid/cmd";
  private static final String TAG = "NavAidWear";

  @Override
  public void load() {
    try {
      Wearable.getMessageClient(getContext()).addListener(this);
    } catch (Exception e) {
      Log.d(TAG, "no message client: " + e.getMessage());
    }
  }

  @Override
  protected void handleOnDestroy() {
    try {
      Wearable.getMessageClient(getContext()).removeListener(this);
    } catch (Exception e) { /* never attached */ }
  }

  @Override
  public void onMessageReceived(MessageEvent ev) {
    if (!PATH_CMD.equals(ev.getPath())) return;
    JSObject d = new JSObject();
    d.put("json", new String(ev.getData(), StandardCharsets.UTF_8));
    notifyListeners("command", d);
  }

  @PluginMethod
  public void publishNav(PluginCall call) {
    put(call, PATH_NAV);
  }

  @PluginMethod
  public void publishRoute(PluginCall call) {
    put(call, PATH_ROUTE);
  }

  // How many watches are connected right now. docs/app/wear.js sends nothing with none (a phone
  // without a watch spends nothing on it). Without Play services: 0.
  @PluginMethod
  public void publishHome(PluginCall call) {
    put(call, PATH_HOME);
  }

  @PluginMethod
  public void nodes(PluginCall call) {
    try {
      Wearable.getNodeClient(getContext()).getConnectedNodes()
          .addOnSuccessListener(list -> {
            JSObject r = new JSObject();
            r.put("count", list == null ? 0 : list.size());
            call.resolve(r);
          })
          .addOnFailureListener(e -> {
            JSObject r = new JSObject();
            r.put("count", 0);
            call.resolve(r);
          });
    } catch (Exception e) {
      JSObject r = new JSObject();
      r.put("count", 0);
      call.resolve(r);
    }
  }

  private void put(PluginCall call, String path) {
    String json = call.getString("json");
    if (json == null) {
      call.reject("json is required");
      return;
    }
    try {
      PutDataMapRequest req = PutDataMapRequest.create(path);
      req.getDataMap().putString("json", json);
      // A timestamp makes every put a change: the Data Layer drops a put identical to the last.
      req.getDataMap().putLong("at", System.currentTimeMillis());
      PutDataRequest pdr = req.asPutDataRequest();
      // Urgent: delivered now rather than batched for battery -- this is a live instrument.
      pdr.setUrgent();
      Wearable.getDataClient(getContext()).putDataItem(pdr)
          .addOnFailureListener(e -> Log.d(TAG, "put " + path + " failed: " + e.getMessage()));
      JSObject r = new JSObject();
      r.put("ok", true);
      call.resolve(r);
    } catch (Exception e) {
      // No Play services, no Wear API: nothing to send to. Not an error for the page.
      JSObject r = new JSObject();
      r.put("ok", false);
      call.resolve(r);
    }
  }
}
