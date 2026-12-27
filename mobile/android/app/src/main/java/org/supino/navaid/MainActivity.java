package org.supino.navaid;

import android.content.Intent;
import android.os.Bundle;
import android.util.Log;
import android.webkit.WebView;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginHandle;

import ee.forgr.capacitor.social.login.GoogleProvider;
import ee.forgr.capacitor.social.login.ModifiedMainActivityForSocialLoginPlugin;
import ee.forgr.capacitor.social.login.SocialLoginPlugin;

// @capgo/capacitor-social-login requires the host Activity to implement this
// marker interface and forward Google's authorization Activity result back to
// the plugin whenever extra OAuth scopes are requested (we ask for the Drive
// scope). Without it the plugin rejects login with "You CANNOT use scopes
// without modifying the main activity. Please follow the docs!".
public class MainActivity extends BridgeActivity
    implements ModifiedMainActivityForSocialLoginPlugin {

  @Override
  public void onCreate(Bundle savedInstanceState) {
    // Back from the recent apps, not from the widget: Android hands the first intent over again, and the
    // NOTAM list a tap on the widget asked for once would open each time.
    Intent first = getIntent();
    if (first != null && "navaid".equals(first.getScheme())
        && (savedInstanceState != null || (first.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0)) {
      setIntent(new Intent(first).setAction(Intent.ACTION_MAIN).setData(null));
    }
    registerPlugin(XPlaneDiscoveryPlugin.class);
    registerPlugin(GnssStatusPlugin.class);
    registerPlugin(BarometerPlugin.class);
    registerPlugin(Gdl90Plugin.class);
    registerPlugin(NavAidPrintPlugin.class);
    registerPlugin(InstallSourcePlugin.class);
    registerPlugin(WearBridgePlugin.class);
    registerPlugin(LockScreenPlugin.class);
    registerPlugin(HomeWidgetPlugin.class);
    registerPlugin(NavAidVoicePlugin.class);
    super.onCreate(savedInstanceState);
    applySystemFontScale();
  }

  // The phone's font size (Settings -> Display -> Font size), applied to ALL of the app's text.
  // Left to itself the WebView enlarged some blocks and not others (its text autosizer picks
  // blocks by width), so one pilot saw large buttons beside small menu rows, and the buttons
  // overflowed. textZoom scales every font the same; the page turns the autosizer off
  // (text-size-adjust: 100% in style.css). Read again on resume: the setting can change while
  // the app is in the background.
  private void applySystemFontScale() {
    try {
      WebView webView = getBridge() != null ? getBridge().getWebView() : null;
      if (webView == null) return;
      float scale = getResources().getConfiguration().fontScale;
      int zoom = Math.round(Math.max(0.85f, Math.min(2.0f, scale)) * 100);
      if (webView.getSettings().getTextZoom() != zoom) webView.getSettings().setTextZoom(zoom);
    } catch (Exception e) {
      Log.w("MainActivity", "could not apply the system font scale", e);
    }
  }

  @Override
  public void onResume() {
    super.onResume();
    applySystemFontScale();
  }

  @Override
  public void onActivityResult(int requestCode, int resultCode, Intent data) {
    super.onActivityResult(requestCode, resultCode, data);

    // The scope-consent screen is launched with a request code in
    // [REQUEST_AUTHORIZE_GOOGLE_MIN, REQUEST_AUTHORIZE_GOOGLE_MAX). Hand those
    // results straight to the SocialLogin plugin so it can resolve the pending
    // login future with the granted access token.
    if (requestCode >= GoogleProvider.REQUEST_AUTHORIZE_GOOGLE_MIN
        && requestCode < GoogleProvider.REQUEST_AUTHORIZE_GOOGLE_MAX) {
      PluginHandle handle = getBridge().getPlugin("SocialLogin");
      if (handle == null) {
        Log.i("MainActivity", "SocialLogin plugin handle is null");
        return;
      }
      Plugin plugin = handle.getInstance();
      if (!(plugin instanceof SocialLoginPlugin)) {
        Log.i("MainActivity", "SocialLogin plugin instance is not SocialLoginPlugin");
        return;
      }
      ((SocialLoginPlugin) plugin).handleGoogleLoginIntent(requestCode, data);
    }
  }

  // Marker method that proves the Activity was modified as the plugin requires.
  @Override
  public void IHaveModifiedTheMainActivityForTheUseWithSocialLoginPlugin() {}
}
