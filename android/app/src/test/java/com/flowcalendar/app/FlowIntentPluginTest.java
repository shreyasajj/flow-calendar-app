package com.flowcalendar.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.content.Intent;
import android.net.Uri;
import com.getcapacitor.JSObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.annotation.Config;

/** Share-sheet text and flow-action:// links become "open this dialog" requests for the web UI. */
@RunWith(RobolectricTestRunner.class)
@Config(shadows = ShadowServiceWorkerController.class)
public class FlowIntentPluginTest {

    private static Intent share(String type, String subject, String text) {
        Intent intent = new Intent(Intent.ACTION_SEND);
        if (type != null) intent.setType(type);
        if (subject != null) intent.putExtra(Intent.EXTRA_SUBJECT, subject);
        if (text != null) intent.putExtra(Intent.EXTRA_TEXT, text);
        return intent;
    }

    private static Intent link(String uri) {
        return new Intent(Intent.ACTION_VIEW, Uri.parse(uri));
    }

    private static FlowIntentPlugin plugin(ActivityController<MainActivity> app) {
        return (FlowIntentPlugin) app.get().getBridge().getPlugin("FlowIntent").getInstance();
    }

    @Test
    public void sharedTextWithASubjectJoinsBoth() {
        JSObject out = FlowIntentPlugin.extract(share("text/plain", " Dentist ", " book a cleaning "));
        assertEquals("voice", out.getString("modal"));
        assertEquals("Dentist — book a cleaning", out.getString("text"));
    }

    @Test
    public void sharedTextOnlyOrSubjectOnlyIsUsedAsIs() {
        assertEquals("call mom", FlowIntentPlugin.extract(share("text/plain", null, "call mom")).getString("text"));
        assertEquals("call mom", FlowIntentPlugin.extract(share("text/plain", "  ", "call mom")).getString("text"));
        assertEquals("Groceries", FlowIntentPlugin.extract(share("text/plain", "Groceries", "   ")).getString("text"));
        assertEquals("Groceries", FlowIntentPlugin.extract(share("text/plain", "Groceries", null)).getString("text"));
    }

    @Test
    public void blankOrNonTextSharesAreIgnoredAndLeftAlone() {
        Intent blank = share("text/plain", null, "   ");
        assertNull(FlowIntentPlugin.extract(blank));
        assertEquals(Intent.ACTION_SEND, blank.getAction());
        assertNull(FlowIntentPlugin.extract(share("image/png", null, "caption")));
        assertNull(FlowIntentPlugin.extract(share(null, null, "no type")));
    }

    @Test
    public void flowActionLinksOpenVoiceOrNewTask() {
        assertEquals("voice", FlowIntentPlugin.extract(link("flow-action://voice")).getString("modal"));
        assertEquals("task", FlowIntentPlugin.extract(link("flow-action://task")).getString("modal"));
    }

    @Test
    public void otherLinksAndIntentsAreIgnored() {
        assertNull(FlowIntentPlugin.extract(link("flow-action://delete-everything")));
        assertNull(FlowIntentPlugin.extract(link("https://voice")));
        assertNull(FlowIntentPlugin.extract(new Intent(Intent.ACTION_MAIN)));
        assertNull(FlowIntentPlugin.extract(null));
    }

    @Test
    public void aHandledIntentIsConsumedSoItIsNotReplayed() {
        Intent intent = link("flow-action://task");
        FlowIntentPlugin.extract(intent);
        assertEquals(Intent.ACTION_MAIN, intent.getAction());
        assertNull(intent.getData());
    }

    @Test
    public void theLaunchRequestIsReturnedOnceThenEmpty() {
        try (ActivityController<MainActivity> app = FlowApp.launch(link("flow-action://task"))) {
            RecordingCall call = new RecordingCall("getPending", new JSObject());
            plugin(app).getPending(call);
            plugin(app).getPending(call);
            assertEquals("task", call.resolved.get(0).getString("modal"));
            assertEquals(0, call.resolved.get(1).length());
        }
    }

    @Test
    public void aNormalLaunchHasNothingPending() {
        try (ActivityController<MainActivity> app = FlowApp.launch(null)) {
            RecordingCall call = new RecordingCall("getPending", new JSObject());
            plugin(app).getPending(call);
            assertEquals(0, call.resolved.get(0).length());
        }
    }

    @Test
    public void requestsWhileRunningNotifyTheUiOnlyWhenRecognised() {
        try (ActivityController<MainActivity> app = FlowApp.launch(null)) {
            RecordingCall listener = new RecordingCall("addListener", new JSObject().put("eventName", "open"));
            plugin(app).addListener(listener);
            app.newIntent(link("https://example.com"));
            assertTrue(listener.resolved.isEmpty());
            app.newIntent(share("text/plain", null, "water the plants"));
            assertEquals(1, listener.resolved.size());
            assertEquals("voice", listener.resolved.get(0).getString("modal"));
            assertEquals("water the plants", listener.resolved.get(0).getString("text"));
        }
    }
}
