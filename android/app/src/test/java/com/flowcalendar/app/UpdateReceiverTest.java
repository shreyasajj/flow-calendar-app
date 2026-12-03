package com.flowcalendar.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.Application;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import org.robolectric.RuntimeEnvironment;
import org.junit.After;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.annotation.Config;

/** PackageInstaller's answers: show Android's confirmation, or pass the result on. */
@RunWith(RobolectricTestRunner.class)
@Config(shadows = ShadowServiceWorkerController.class)
public class UpdateReceiverTest {

    private final Application ctx = RuntimeEnvironment.getApplication();

    @After
    public void tearDown() {
        UpdaterPlugin.active = null;
    }

    private static Intent status(int status) {
        return new Intent().putExtra(PackageInstaller.EXTRA_STATUS, status);
    }

    @Test
    public void whenAndroidWantsConfirmationItsDialogIsShown() {
        Intent confirm = new Intent("android.content.pm.action.CONFIRM_INSTALL");
        new UpdateReceiver().onReceive(ctx, status(PackageInstaller.STATUS_PENDING_USER_ACTION).putExtra(Intent.EXTRA_INTENT, confirm));
        Intent started = shadowOf(ctx).getNextStartedActivity();
        assertEquals("android.content.pm.action.CONFIRM_INSTALL", started.getAction());
        assertTrue((started.getFlags() & Intent.FLAG_ACTIVITY_NEW_TASK) != 0);
    }

    @Test
    public void aConfirmationWithoutAnIntentIsIgnored() {
        new UpdateReceiver().onReceive(ctx, status(PackageInstaller.STATUS_PENDING_USER_ACTION));
        assertNull(shadowOf(ctx).getNextStartedActivity());
    }

    @Test
    public void resultsGoToTheRunningPlugin() {
        try (ActivityController<MainActivity> app = FlowApp.launch(null)) {
            assertTrue(UpdaterPlugin.active != null);
            new UpdateReceiver().onReceive(ctx, status(PackageInstaller.STATUS_FAILURE)
                .putExtra(PackageInstaller.EXTRA_STATUS_MESSAGE, "INSTALL_FAILED_UPDATE_INCOMPATIBLE"));
            new UpdateReceiver().onReceive(ctx, status(PackageInstaller.STATUS_SUCCESS));
            new UpdateReceiver().onReceive(ctx, new Intent()); // no status counts as a failure
            assertNull(shadowOf(ctx).getNextStartedActivity());
        }
    }

    @Test
    public void resultsWithoutARunningAppAreDropped() {
        UpdaterPlugin.active = null;
        new UpdateReceiver().onReceive(ctx, status(PackageInstaller.STATUS_SUCCESS));
        assertNull(shadowOf(ctx).getNextStartedActivity());
    }
}
