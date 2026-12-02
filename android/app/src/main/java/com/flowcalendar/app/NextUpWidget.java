package com.flowcalendar.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.text.format.DateFormat;
import android.view.View;
import android.widget.RemoteViews;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Home-screen widget: what Flow has planned next. The app pushes the next ~48h of
 * blocks/events here on every refresh; past items are dropped at render time so
 * the widget stays correct between refreshes.
 */
public class NextUpWidget extends AppWidgetProvider {

    static final String PREFS = "flow_widget";
    static final String KEY_ITEMS = "items";
    static final String KEY_UPDATED = "updated";
    private static final int MAX_ROWS = 3;

    private static final int[] ROW_IDS = { R.id.widget_row1, R.id.widget_row2, R.id.widget_row3 };

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        for (int id : ids) manager.updateAppWidget(id, render(context));
    }

    static void refreshAll(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, NextUpWidget.class));
        for (int id : ids) manager.updateAppWidget(id, render(context));
    }

    static List<JSONObject> upcoming(String json, long now) {
        List<JSONObject> out = new ArrayList<>();
        try {
            JSONArray arr = new JSONArray(json);
            for (int i = 0; i < arr.length() && out.size() < MAX_ROWS; i++) {
                JSONObject o = arr.getJSONObject(i);
                if (o.optLong("end", 0) > now) out.add(o);
            }
        } catch (Exception ignored) {
            // Corrupt/missing data → empty widget.
        }
        return out;
    }

    private static RemoteViews render(Context context) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_next_up);
        String json = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_ITEMS, "[]");
        long now = System.currentTimeMillis();
        List<JSONObject> items = upcoming(json, now);

        java.text.DateFormat fmt = DateFormat.getTimeFormat(context);
        for (int i = 0; i < ROW_IDS.length; i++) {
            if (i < items.size()) {
                JSONObject it = items.get(i);
                long start = it.optLong("start");
                String when = start <= now ? "Now" : fmt.format(new Date(start));
                views.setTextViewText(ROW_IDS[i], when + "  ·  " + it.optString("title", ""));
                views.setViewVisibility(ROW_IDS[i], View.VISIBLE);
            } else {
                views.setViewVisibility(ROW_IDS[i], View.GONE);
            }
        }
        views.setViewVisibility(R.id.widget_empty, items.isEmpty() ? View.VISIBLE : View.GONE);

        views.setOnClickPendingIntent(R.id.widget_root, launch(context, null, 0));
        views.setOnClickPendingIntent(R.id.widget_mic, launch(context, "voice", 1));
        views.setOnClickPendingIntent(R.id.widget_add, launch(context, "task", 2));
        return views;
    }

    static PendingIntent launch(Context context, String action, int requestCode) {
        Intent intent = new Intent(context, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (action != null) {
            intent.setAction(Intent.ACTION_VIEW);
            intent.setData(Uri.parse(FlowIntentPlugin.SCHEME + "://" + action));
        }
        return PendingIntent.getActivity(
            context, requestCode, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
