package org.supino.navaid;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

// Reads the weather and NOTAM feeds for a placed home-screen widget, app closed or not (asked for
// by HomeWidgetProvider about every half hour; Android decides when, and only with a connection).
// The two files are public and the same for everyone: nothing about the pilot is sent.
public class HomeWidgetJob extends JobService {
  private static final int ID = 3226;
  private static final int TIMEOUT_MS = 15_000;
  private static final int MAX_BYTES = 4_000_000;
  private volatile boolean stopped = false;

  static void schedule(Context ctx) {
    JobScheduler js = (JobScheduler) ctx.getSystemService(Context.JOB_SCHEDULER_SERVICE);
    if (js == null || js.getPendingJob(ID) != null) return;
    js.schedule(new JobInfo.Builder(ID, new ComponentName(ctx, HomeWidgetJob.class))
        .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).build());
  }

  static void cancel(Context ctx) {
    JobScheduler js = (JobScheduler) ctx.getSystemService(Context.JOB_SCHEDULER_SERVICE);
    if (js != null) js.cancel(ID);
  }

  // Both feeds at once, into the saved snapshot, and the widgets redrawn if anything came. Blocks for
  // about `timeoutMs` a feed at the most to connect and as much again to read.
  static void refresh(Context ctx, int timeoutMs, java.util.function.BooleanSupplier stopped) {
    String[] got = new String[2];
    Thread other = new Thread(() -> got[1] = get(HomeWidgetRefresh.NOTAM_URL, timeoutMs));
    other.start();
    got[0] = get(HomeWidgetRefresh.WX_URL, timeoutMs);
    try { other.join(2L * timeoutMs); } catch (InterruptedException e) { return; }
    if (stopped.getAsBoolean()) return;
    // Read after the download: the app may have saved a newer snapshot meanwhile.
    SharedPreferences p = ctx.getSharedPreferences(HomeWidgetPlugin.PREFS, Context.MODE_PRIVATE);
    String merged = HomeWidgetRefresh.merge(p.getString(HomeWidgetPlugin.KEY, ""), got[0], got[1], System.currentTimeMillis());
    if (merged != null) {
      p.edit().putString(HomeWidgetPlugin.KEY, merged).apply();
      HomeWidgetProvider.redraw(ctx);
    }
  }

  private static String get(String url, int timeoutMs) {
    HttpURLConnection c = null;
    try {
      c = (HttpURLConnection) new URL(url).openConnection();
      c.setConnectTimeout(timeoutMs);
      c.setReadTimeout(timeoutMs);
      if (c.getResponseCode() != 200) return null;
      try (InputStream in = c.getInputStream()) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        for (int n; (n = in.read(buf)) > 0; ) {
          out.write(buf, 0, n);
          if (out.size() > MAX_BYTES) return null;
        }
        return new String(out.toByteArray(), StandardCharsets.UTF_8);
      }
    } catch (IOException e) {
      return null;
    } finally {
      if (c != null) c.disconnect();
    }
  }

  @Override
  public boolean onStartJob(JobParameters params) {
    new Thread(() -> {
      refresh(this, TIMEOUT_MS, () -> stopped);
      if (!stopped) {
        jobFinished(params, false);
      }
    }, "home-widget").start();
    return true;
  }

  @Override
  public boolean onStopJob(JobParameters params) {
    stopped = true;
    return false;         // the next half-hourly update asks again
  }
}
