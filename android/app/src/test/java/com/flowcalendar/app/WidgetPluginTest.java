package com.flowcalendar.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.widget.TextView;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowAppWidgetManager;

/** The web UI pushes the upcoming plan; the plugin stores it and redraws the widget. */
@RunWith(RobolectricTestRunner.class)
@Config(shadows = ShadowServiceWorkerController.class)
public class WidgetPluginTest {

    private static final long HOUR = 60 * 60 * 1000L;

    @Test
    public void storesTheItemsAndRedrawsTheWidget() throws Exception {
        try (ActivityController<MainActivity> app = FlowApp.launch(null)) {
            Context ctx = app.get();
            ShadowAppWidgetManager widgets = shadowOf(AppWidgetManager.getInstance(ctx));
            int id = widgets.createWidget(NextUpWidget.class, R.layout.widget_next_up);
            long now = System.currentTimeMillis();
            JSArray items = new JSArray();
            items.put(new JSObject().put("title", "Deep work").put("start", now - HOUR).put("end", now + HOUR));

            RecordingCall call = new RecordingCall("update", new JSObject().put("items", items));
            ((WidgetPlugin) app.get().getBridge().getPlugin("FlowWidget").getInstance()).update(call);

            SharedPreferences prefs = ctx.getSharedPreferences(NextUpWidget.PREFS, Context.MODE_PRIVATE);
            assertEquals(items.toString(), prefs.getString(NextUpWidget.KEY_ITEMS, null));
            assertTrue(prefs.getLong(NextUpWidget.KEY_UPDATED, 0) >= now);
            TextView row = widgets.getViewFor(id).findViewById(R.id.widget_row1);
            assertEquals("Now  ·  Deep work", row.getText().toString());
            assertEquals(1, call.resolved.size());
        }
    }

    @Test
    public void anUpdateWithoutItemsClearsTheWidget() {
        try (ActivityController<MainActivity> app = FlowApp.launch(null)) {
            RecordingCall call = new RecordingCall("update", new JSObject());
            ((WidgetPlugin) app.get().getBridge().getPlugin("FlowWidget").getInstance()).update(call);
            String stored = app.get().getSharedPreferences(NextUpWidget.PREFS, Context.MODE_PRIVATE).getString(NextUpWidget.KEY_ITEMS, null);
            assertEquals("[]", stored);
            assertEquals(1, call.resolved.size());
        }
    }
}
