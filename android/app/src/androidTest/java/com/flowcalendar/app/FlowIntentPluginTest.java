package com.flowcalendar.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import android.content.Intent;
import android.net.Uri;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import com.getcapacitor.JSObject;
import org.junit.Test;
import org.junit.runner.RunWith;

/** Runs on a real device/emulator: real Intents, real Uri parsing. */
@RunWith(AndroidJUnit4.class)
public class FlowIntentPluginTest {

    @Test
    public void sharedTextOpensVoiceCaptureWithText() {
        Intent intent = new Intent(Intent.ACTION_SEND)
            .setType("text/plain")
            .putExtra(Intent.EXTRA_SUBJECT, "Dentist")
            .putExtra(Intent.EXTRA_TEXT, "book a cleaning next week");
        JSObject out = FlowIntentPlugin.extract(intent);
        assertEquals("voice", out.getString("modal"));
        assertEquals("Dentist — book a cleaning next week", out.getString("text"));
        // Consumed so it isn't replayed on activity re-creation.
        assertEquals(Intent.ACTION_MAIN, intent.getAction());
    }

    @Test
    public void actionUrisOpenTheRightDialog() {
        assertEquals("voice", FlowIntentPlugin.extract(new Intent(Intent.ACTION_VIEW, Uri.parse("flow-action://voice"))).getString("modal"));
        assertEquals("task", FlowIntentPlugin.extract(new Intent(Intent.ACTION_VIEW, Uri.parse("flow-action://task"))).getString("modal"));
    }

    @Test
    public void ignoresUnrelatedIntents() {
        assertNull(FlowIntentPlugin.extract(new Intent(Intent.ACTION_MAIN)));
        assertNull(FlowIntentPlugin.extract(new Intent(Intent.ACTION_VIEW, Uri.parse("flow-action://delete-everything"))));
        assertNull(FlowIntentPlugin.extract(new Intent(Intent.ACTION_VIEW, Uri.parse("https://example.com"))));
        assertNull(FlowIntentPlugin.extract(new Intent(Intent.ACTION_SEND).setType("image/png")));
        assertNull(FlowIntentPlugin.extract(null));
    }
}
