package com.agentmartlab.vibloom;

import android.os.Build;
import android.os.Process;
import android.os.SystemClock;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Tells the web app how long ago this launch began.
 *
 * On Android 12+ the system launch splash plays one turn of the flower (drawable-v31/splash_icon_animated.xml)
 * as soon as the user taps the icon. The web app uses this to keep that splash up until the turn has finished
 * and only then reveal the app, so the flower always completes its spin before the app opens.
 */
@CapacitorPlugin(name = "LaunchTiming")
public class LaunchTimingPlugin extends Plugin {

    @PluginMethod
    public void elapsed(PluginCall call) {
        long sinceProcessStartMs = -1;
        // Process.getStartElapsedRealtime() needs API 24; the app supports API 23.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            sinceProcessStartMs = SystemClock.elapsedRealtime() - Process.getStartElapsedRealtime();
        }
        JSObject result = new JSObject();
        result.put("sdk", Build.VERSION.SDK_INT);
        result.put("sinceProcessStartMs", sinceProcessStartMs);
        call.resolve(result);
    }
}
