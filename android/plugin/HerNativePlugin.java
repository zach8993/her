package app.her.zach;

import android.app.ActivityManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Environment;
import android.os.StatFs;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.List;
import java.util.Locale;

// Her's powers on Android: read the phone's real memory and storage, list apps, open things.
@CapacitorPlugin(name = "HerNative")
public class HerNativePlugin extends Plugin {
    private static final double GB = 1024.0 * 1024.0 * 1024.0;

    @PluginMethod
    public void sys(PluginCall call) {
        Context ctx = getContext();
        ActivityManager am = (ActivityManager) ctx.getSystemService(Context.ACTIVITY_SERVICE);
        ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
        am.getMemoryInfo(mi);
        StatFs sf = new StatFs(Environment.getDataDirectory().getPath());
        BatteryManager bm = (BatteryManager) ctx.getSystemService(Context.BATTERY_SERVICE);
        JSObject r = new JSObject();
        r.put("totalRAM", mi.totalMem / GB);
        r.put("freeRAM", mi.availMem / GB);
        r.put("model", Build.MANUFACTURER + " " + Build.MODEL);
        r.put("android", Build.VERSION.RELEASE);
        r.put("storageFree", sf.getAvailableBytes() / GB);
        r.put("storageTotal", sf.getTotalBytes() / GB);
        r.put("battery", bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY));
        r.put("charging", bm.isCharging());
        call.resolve(r);
    }

    private List<ResolveInfo> launchable() {
        Intent i = new Intent(Intent.ACTION_MAIN);
        i.addCategory(Intent.CATEGORY_LAUNCHER);
        return getContext().getPackageManager().queryIntentActivities(i, 0);
    }

    @PluginMethod
    public void apps(PluginCall call) {
        PackageManager pm = getContext().getPackageManager();
        JSArray a = new JSArray();
        for (ResolveInfo ri : launchable()) a.put(ri.loadLabel(pm).toString());
        JSObject r = new JSObject();
        r.put("apps", a);
        call.resolve(r);
    }

    @PluginMethod
    public void open(PluginCall call) {
        String t = call.getString("target", "").trim();
        JSObject r = new JSObject();
        try {
            if (t.startsWith("http://") || t.startsWith("https://")) {
                Intent v = new Intent(Intent.ACTION_VIEW, Uri.parse(t));
                v.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(v);
                r.put("result", "Opened " + t);
                call.resolve(r);
                return;
            }
            PackageManager pm = getContext().getPackageManager();
            String want = t.toLowerCase(Locale.ROOT);
            for (ResolveInfo ri : launchable()) {
                String label = ri.loadLabel(pm).toString();
                if (label.toLowerCase(Locale.ROOT).contains(want)) {
                    Intent li = pm.getLaunchIntentForPackage(ri.activityInfo.packageName);
                    if (li != null) {
                        li.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        getContext().startActivity(li);
                        r.put("result", "Opened " + label);
                        call.resolve(r);
                        return;
                    }
                }
            }
            r.put("result", "I couldn't find an app called \"" + t + "\" on this phone.");
        } catch (Exception e) {
            r.put("result", "Couldn't open that: " + e.getMessage());
        }
        call.resolve(r);
    }
}
