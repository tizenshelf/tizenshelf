// Written for TizenShelf (GPL-3.0).
package io.github.tizenshelf.tizenshelf.installer;

import android.content.res.Configuration;
import android.os.Bundle;
import android.os.SystemClock;
import androidx.activity.OnBackPressedCallback;
import androidx.core.splashscreen.SplashScreen;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

public class MainActivity extends BridgeActivity {
  /** The longest the splash waits for the page, should it never say it is ready. */
  private static final long SPLASH_WAIT_MS = 2000;

  private static volatile boolean pageReady = false;

  /** The page calls ready() once its first real view is on screen. */
  @CapacitorPlugin(name = "Launch")
  public static class LaunchPlugin extends Plugin {
    @PluginMethod
    public void ready(PluginCall call) {
      pageReady = true;
      call.resolve();
    }
  }

  @Override
  public void onCreate(Bundle savedInstanceState) {
    // The splash stays until the page has drawn its first view, so the person never sees the
    // WebView start up or a first view replaced by the step it resumes at.
    SplashScreen splash = SplashScreen.installSplashScreen(this);
    pageReady = false;
    long shown = SystemClock.uptimeMillis();
    splash.setKeepOnScreenCondition(() -> !pageReady && SystemClock.uptimeMillis() - shown < SPLASH_WAIT_MS);
    // Only the splash fades; the system's own exit moves the window, which reads as the page jumping.
    splash.setOnExitAnimationListener(
        (view) -> view.getView().animate().alpha(0f).setDuration(150).withEndAction(view::remove).start());
    registerPlugin(TcpSocketPlugin.class);
    registerPlugin(LaunchPlugin.class);
    super.onCreate(savedInstanceState);
    followFontScale();
    // Back goes to the step before; on the first step, or before the page is ready, it leaves the app.
    getOnBackPressedDispatcher()
        .addCallback(
            this,
            new OnBackPressedCallback(true) {
              @Override
              public void handleOnBackPressed() {
                bridge
                    .getWebView()
                    .evaluateJavascript(
                        "window.tizenshelfBack ? window.tizenshelfBack() : false",
                        (taken) -> {
                          if ("true".equals(taken)) return;
                          setEnabled(false);
                          getOnBackPressedDispatcher().onBackPressed();
                          setEnabled(true);
                        });
              }
            });
  }

  // The WebView keeps its text at 100% whatever the system's font size; the page follows it here,
  // also when the size changes while the app runs (the manifest keeps the activity for fontScale).
  @Override
  public void onConfigurationChanged(Configuration newConfig) {
    super.onConfigurationChanged(newConfig);
    followFontScale();
  }

  private void followFontScale() {
    if (bridge == null) return;
    float scale = getResources().getConfiguration().fontScale;
    bridge.getWebView().getSettings().setTextZoom(Math.round(scale * 100));
  }
}
