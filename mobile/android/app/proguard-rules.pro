# NavAid release ProGuard/R8 rules.
#
# R8 (minifyEnabled true) shrinks and obfuscates the release build so Google Play's
# code-optimization metric is satisfied. Capacitor, its plugins, the bundled Facebook SDK
# and Google's Credential Manager all use reflection, so the classes they reach by name are
# kept below. If sign-in, Drive sync or a plugin breaks after enabling R8, the missing keep
# is almost always here.

# --- Attributes reflection and the JS bridge need -------------------------------------------
-keepattributes *Annotation*, Signature, InnerClasses, EnclosingMethod, Exceptions
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}

# --- Capacitor core + every plugin (bridge resolves plugins by annotation, reflectively) ----
-keep class com.getcapacitor.** { *; }
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }
-keep class * extends com.getcapacitor.Plugin { *; }
-keepclassmembers class * {
    @com.getcapacitor.annotation.PluginMethod <methods>;
    @com.getcapacitor.PluginMethod <methods>;
}
-keep class com.getcapacitor.plugin.** { *; }

# --- Capgo plugins: social-login (Google/Facebook) and updater ------------------------------
-keep class ee.forgr.capacitor.social.login.** { *; }
-keep class ee.forgr.capacitor_updater.** { *; }

# --- Facebook SDK (bundled by capacitor-social-login; heavy reflection) ---------------------
-keep class com.facebook.** { *; }
-keepnames class com.facebook.** { *; }
-dontwarn com.facebook.**

# --- Google Sign-In via Credential Manager (googleid credential read reflectively) ----------
-keep class com.google.android.libraries.identity.googleid.** { *; }
-keep class com.google.android.gms.auth.** { *; }
-dontwarn com.google.android.gms.**
-keep class androidx.credentials.** { *; }
-dontwarn androidx.credentials.**

# --- GSON model (de)serialization used by the plugins ---------------------------------------
-keepattributes AnnotatedElement
-keep class com.google.gson.** { *; }
-dontwarn com.google.gson.**

# @capacitor/background-runner (NOTAM alerts with the app closed). Its JS engine's native code
# (libJSEngine.so, libandroid_js_engine.so) finds these classes, methods and fields by their names
# through JNI, and the library ships an empty proguard.txt. Renamed by R8, the lookup failed and
# the app aborted at every start (ClassNotFoundException: io.ionic.android_js_engine.NativeWebAPI),
# for which Play rejected the watch app (Dec 18). The Android release launch check guards it.
-keep class io.ionic.android_js_engine.** { *; }
-keep class io.ionic.backgroundrunner.** { *; }
