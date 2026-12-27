package org.supino.navaid;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

public class NavAidVoicePluginTest {
  @Test
  public void onlyItsOwnQuestionsAreAsked() {
    assertEquals("listen", NavAidVoicePlugin.question("android.intent.action.VOICE_COMMAND", null));
    assertEquals("nearest", NavAidVoicePlugin.question("org.supino.navaid.ASK", "nearest"));
    assertNull(NavAidVoicePlugin.question("org.supino.navaid.ASK", "alert(1)"));
    assertNull(NavAidVoicePlugin.question("org.supino.navaid.ASK", null));
    assertNull(NavAidVoicePlugin.question("android.intent.action.MAIN", "nearest"));
  }
}
