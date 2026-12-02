package com.flowcalendar.app;

import android.content.Context;
import com.getcapacitor.JSArray;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Receives the upcoming plan from the web UI and refreshes the home-screen widget. */
@CapacitorPlugin(name = "FlowWidget")
public class WidgetPlugin extends Plugin {

    @PluginMethod
    public void update(PluginCall call) {
        JSArray items = call.getArray("items", new JSArray());
        Context ctx = getContext();
        ctx.getSharedPreferences(NextUpWidget.PREFS, Context.MODE_PRIVATE)
            .edit()
            .putString(NextUpWidget.KEY_ITEMS, items.toString())
            .putLong(NextUpWidget.KEY_UPDATED, System.currentTimeMillis())
            .apply();
        NextUpWidget.refreshAll(ctx);
        call.resolve();
    }
}
