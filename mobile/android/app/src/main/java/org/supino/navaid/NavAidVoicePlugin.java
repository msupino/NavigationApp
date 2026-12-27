package org.supino.navaid;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.os.Build;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

// Questions by voice (#3227; docs/app/voice-questions.js has the answers). Brings them in from outside
// the page: the app's shortcuts (res/xml/shortcuts.xml), and the voice button of a Bluetooth headset,
// which Android sends as VOICE_COMMAND to the app the pilot picked -- the .VoiceButton alias, off until
// the setting switches it on. And lets the recogniser hear the headset's microphone.
@CapacitorPlugin(name = "NavAidVoice")
public class NavAidVoicePlugin extends Plugin {
  static final String ACTION_ASK = "org.supino.navaid.ASK";
  static final String EXTRA_Q = "q";
  private static final String ALIAS = "org.supino.navaid.VoiceButton";

  @Override
  public void load() {
    handle(getActivity() == null ? null : getActivity().getIntent());
  }

  @Override
  protected void handleOnNewIntent(Intent intent) {
    super.handleOnNewIntent(intent);
    handle(intent);
  }

  // What an intent asks: a shortcut's question, "listen" for the headset's button, or null.
  static String question(String action, String q) {
    if (Intent.ACTION_VOICE_COMMAND.equals(action)) return "listen";
    return ACTION_ASK.equals(action) && q != null && q.matches("nearest|next|destination|listen") ? q : null;
  }

  private void handle(Intent intent) {
    if (intent == null) return;
    String q = question(intent.getAction(), intent.getStringExtra(EXTRA_Q));
    if (q == null) return;
    intent.setAction(Intent.ACTION_MAIN);       // asked once, not again when the screen is rebuilt
    notifyListeners("ask", new JSObject().put("q", q), true);     // kept until the page is there to hear it
  }

  // { on }: whether the headset's button asks NavAid. Sets it when given; always answers { on }.
  @PluginMethod
  public void headsetButton(PluginCall call) {
    Context ctx = getContext();
    PackageManager pm = ctx.getPackageManager();
    ComponentName alias = new ComponentName(ctx, ALIAS);
    Boolean on = call.getBoolean("on");
    if (on != null) {
      pm.setComponentEnabledSetting(alias, on ? PackageManager.COMPONENT_ENABLED_STATE_ENABLED
          : PackageManager.COMPONENT_ENABLED_STATE_DEFAULT, PackageManager.DONT_KILL_APP);
    }
    call.resolve(new JSObject().put("on", pm.getComponentEnabledSetting(alias) == PackageManager.COMPONENT_ENABLED_STATE_ENABLED));
  }

  // { on }: the microphone of a connected Bluetooth headset for the listen that follows, and back.
  // Answers { headset }: whether there is one; without it the phone's own microphone listens.
  @PluginMethod
  public void headsetMic(PluginCall call) {
    AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
    boolean on = Boolean.TRUE.equals(call.getBoolean("on", false)), headset = false;
    if (am != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      if (!on) am.clearCommunicationDevice();
      else for (AudioDeviceInfo d : am.getAvailableCommunicationDevices()) {
        if (d.getType() == AudioDeviceInfo.TYPE_BLUETOOTH_SCO || d.getType() == AudioDeviceInfo.TYPE_BLE_HEADSET) { headset = am.setCommunicationDevice(d); break; }
      }
    } else if (am != null && am.isBluetoothScoAvailableOffCall()) {
      if (on) { am.startBluetoothSco(); am.setBluetoothScoOn(true); headset = am.isBluetoothScoOn(); }
      else { am.setBluetoothScoOn(false); am.stopBluetoothSco(); }
    }
    final JSObject out = new JSObject().put("headset", headset);
    // The headset's audio link takes a moment to open: words said before it does are lost.
    if (headset) getBridge().getWebView().postDelayed(() -> call.resolve(out), 700); else call.resolve(out);
  }
}
