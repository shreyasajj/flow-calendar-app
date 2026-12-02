package com.flowcalendar.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import java.util.List;
import org.json.JSONObject;
import org.junit.Test;

public class NextUpWidgetTest {

    private static final long NOW = 1_800_000_000_000L;
    private static final long MIN = 60_000L;

    private static String item(String title, long start, long end) {
        return "{\"title\":\"" + title + "\",\"start\":" + start + ",\"end\":" + end + "}";
    }

    @Test
    public void dropsFinishedItemsAndKeepsInProgressOnes() {
        String json = "[" +
            item("finished", NOW - 60 * MIN, NOW - MIN) + "," +
            item("in progress", NOW - 10 * MIN, NOW + 20 * MIN) + "," +
            item("later", NOW + 60 * MIN, NOW + 90 * MIN) + "]";
        List<JSONObject> out = NextUpWidget.upcoming(json, NOW);
        assertEquals(2, out.size());
        assertEquals("in progress", out.get(0).optString("title"));
        assertEquals("later", out.get(1).optString("title"));
    }

    @Test
    public void capsAtThreeRows() {
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < 6; i++) {
            if (i > 0) sb.append(',');
            sb.append(item("t" + i, NOW + i * 60 * MIN, NOW + (i * 60 + 30) * MIN));
        }
        sb.append(']');
        List<JSONObject> out = NextUpWidget.upcoming(sb.toString(), NOW);
        assertEquals(3, out.size());
        assertEquals("t0", out.get(0).optString("title"));
    }

    @Test
    public void corruptDataGivesEmptyList() {
        assertTrue(NextUpWidget.upcoming("not json", NOW).isEmpty());
        assertTrue(NextUpWidget.upcoming("[]", NOW).isEmpty());
    }
}
