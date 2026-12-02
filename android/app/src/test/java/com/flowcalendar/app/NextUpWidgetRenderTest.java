package com.flowcalendar.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.content.Intent;
import android.view.View;
import android.widget.TextView;
import org.robolectric.RuntimeEnvironment;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.shadows.ShadowAppWidgetManager;
import org.robolectric.shadows.ShadowPendingIntent;

/** The home-screen widget as drawn from the stored plan. */
@RunWith(RobolectricTestRunner.class)
public class NextUpWidgetRenderTest {

    private static final long MIN = 60 * 1000L;

    private Context ctx;
    private ShadowAppWidgetManager widgets;

    @Before
    public void setUp() {
        ctx = RuntimeEnvironment.getApplication();
        widgets = shadowOf(AppWidgetManager.getInstance(ctx));
    }

    private void store(String json) {
        ctx.getSharedPreferences(NextUpWidget.PREFS, Context.MODE_PRIVATE).edit().putString(NextUpWidget.KEY_ITEMS, json).commit();
    }

    private static String item(String title, long start, long end) {
        return "{\"title\":\"" + title + "\",\"start\":" + start + ",\"end\":" + end + "}";
    }

    private TextView view(int widgetId, int viewId) {
        return widgets.getViewFor(widgetId).findViewById(viewId);
    }

    @Test
    public void withNothingPlannedOnlyTheEmptyMessageShows() {
        int id = widgets.createWidget(NextUpWidget.class, R.layout.widget_next_up);
        assertEquals(View.VISIBLE, view(id, R.id.widget_empty).getVisibility());
        for (int row : new int[] { R.id.widget_row1, R.id.widget_row2, R.id.widget_row3 }) {
            assertEquals(View.GONE, view(id, row).getVisibility());
        }
    }

    @Test
    public void anItemInProgressSaysNow() {
        long now = System.currentTimeMillis();
        store("[" + item("Focus", now - 5 * MIN, now + 25 * MIN) + "]");
        int id = widgets.createWidget(NextUpWidget.class, R.layout.widget_next_up);
        assertEquals("Now  ·  Focus", view(id, R.id.widget_row1).getText().toString());
        assertEquals(View.VISIBLE, view(id, R.id.widget_row1).getVisibility());
        assertEquals(View.GONE, view(id, R.id.widget_row2).getVisibility());
        assertEquals(View.GONE, view(id, R.id.widget_empty).getVisibility());
    }

    @Test
    public void showsAtMostThreeUpcomingItemsWithTheirTimes() {
        long now = System.currentTimeMillis();
        StringBuilder json = new StringBuilder("[");
        for (int i = 1; i <= 4; i++) {
            if (i > 1) json.append(',');
            json.append(item("Task " + i, now + i * 60 * MIN, now + (i * 60 + 30) * MIN));
        }
        store(json.append(']').toString());
        int id = widgets.createWidget(NextUpWidget.class, R.layout.widget_next_up);
        String first = android.text.format.DateFormat.getTimeFormat(ctx).format(new java.util.Date(now + 60 * MIN));
        assertEquals(first + "  ·  Task 1", view(id, R.id.widget_row1).getText().toString());
        assertEquals(View.VISIBLE, view(id, R.id.widget_row3).getVisibility());
        assertTrue(view(id, R.id.widget_row3).getText().toString().endsWith("Task 3"));
    }

    @Test
    public void refreshingRedrawsEveryPlacedWidget() {
        int[] ids = widgets.createWidgets(NextUpWidget.class, R.layout.widget_next_up, 2);
        long now = System.currentTimeMillis();
        store("[" + item("Standup", now - MIN, now + 10 * MIN) + "]");
        NextUpWidget.refreshAll(ctx);
        for (int id : ids) assertEquals("Now  ·  Standup", view(id, R.id.widget_row1).getText().toString());
    }

    @Test
    public void theWidgetButtonsOpenFlowTheVoiceDialogOrANewTask() {
        ShadowPendingIntent open = shadowOf(NextUpWidget.launch(ctx, null, 0));
        Intent openIntent = open.getSavedIntent();
        assertTrue(open.isActivityIntent());
        assertEquals(MainActivity.class.getName(), openIntent.getComponent().getClassName());
        assertNull(openIntent.getAction());
        assertNull(openIntent.getData());
        assertEquals(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP, openIntent.getFlags());
        assertEquals(PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE, open.getFlags());

        Intent voice = shadowOf(NextUpWidget.launch(ctx, "voice", 1)).getSavedIntent();
        assertEquals(Intent.ACTION_VIEW, voice.getAction());
        assertEquals("flow-action://voice", voice.getDataString());
        assertEquals(2, shadowOf(NextUpWidget.launch(ctx, "task", 2)).getRequestCode());
        assertEquals("flow-action://task", shadowOf(NextUpWidget.launch(ctx, "task", 2)).getSavedIntent().getDataString());
    }
}
