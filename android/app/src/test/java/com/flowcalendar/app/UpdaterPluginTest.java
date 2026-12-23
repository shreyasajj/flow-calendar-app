package com.flowcalendar.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.Application;
import android.content.Intent;
import android.provider.Settings;
import org.robolectric.RuntimeEnvironment;
import com.getcapacitor.JSObject;
import java.io.File;
import java.nio.file.Files;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.annotation.Config;

/** The web layer's handle on self-updates: permission, release page, install. */
@RunWith(RobolectricTestRunner.class)
@Config(shadows = ShadowServiceWorkerController.class)
public class UpdaterPluginTest {

    private ActivityController<MainActivity> app;
    private UpdaterPlugin plugin;
    private final Application ctx = RuntimeEnvironment.getApplication();

    @Before
    public void setUp() {
        UpdaterPlugin.background = Runnable::run;
        app = FlowApp.launch(null);
        plugin = (UpdaterPlugin) app.get().getBridge().getPlugin("FlowUpdater").getInstance();
    }

    @After
    public void tearDown() {
        app.close();
        UpdaterPlugin.verifier = Updates::signedLikeThisApp;
    }

    private Intent nextActivity() {
        return shadowOf(ctx).getNextStartedActivity();
    }

    private String apkUrl() throws Exception {
        File f = Files.createTempFile("flow", ".apk").toFile();
        Files.write(f.toPath(), new byte[] { 1, 2, 3 });
        return f.toURI().toString();
    }

    @Test
    public void becomesTheActivePluginWhenLoaded() {
        assertSame(plugin, UpdaterPlugin.active);
    }

    @Test
    public void saysWhetherFlowMayInstallApps() {
        shadowOf(ctx.getPackageManager()).setCanRequestPackageInstalls(true);
        RecordingCall call = new RecordingCall("canInstall", new JSObject());
        plugin.canInstall(call);
        assertTrue(call.resolved.get(0).getBool("allowed"));

        shadowOf(ctx.getPackageManager()).setCanRequestPackageInstalls(false);
        call = new RecordingCall("canInstall", new JSObject());
        plugin.canInstall(call);
        assertFalse(call.resolved.get(0).getBool("allowed"));
    }

    @Test
    public void opensTheInstallUnknownAppsSwitchForFlow() {
        RecordingCall call = new RecordingCall("openInstallSettings", new JSObject());
        plugin.openInstallSettings(call);
        Intent intent = nextActivity();
        assertEquals(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, intent.getAction());
        assertEquals("package:" + ctx.getPackageName(), intent.getDataString());
        assertEquals(1, call.resolved.size());
    }

    @Test
    public void opensTheReleasePageInTheBrowser() {
        RecordingCall call = new RecordingCall("openUrl", new JSObject().put("url", "https://github.com/x/releases/latest"));
        plugin.openUrl(call);
        Intent intent = nextActivity();
        assertEquals(Intent.ACTION_VIEW, intent.getAction());
        assertEquals("https://github.com/x/releases/latest", intent.getDataString());
        assertEquals(1, call.resolved.size());
    }

    @Test
    public void openUrlAndInstallNeedAUrl() {
        RecordingCall open = new RecordingCall("openUrl", new JSObject());
        plugin.openUrl(open);
        assertEquals("url is required", open.rejected.get(0));
        RecordingCall install = new RecordingCall("install", new JSObject());
        plugin.install(install);
        assertEquals("url is required", install.rejected.get(0));
        assertNull(nextActivity());
    }

    @Test
    public void installsAnUpdateSignedWithFlowsKey() throws Exception {
        UpdaterPlugin.verifier = (c, apk) -> true;
        RecordingCall call = new RecordingCall("install", new JSObject().put("url", apkUrl()));
        plugin.install(call);
        assertEquals(1, call.resolved.size());
        assertEquals(1, ctx.getPackageManager().getPackageInstaller().getAllSessions().size());
    }

    @Test
    public void refusesAnUpdateSignedWithAnotherKey() throws Exception {
        RecordingCall call = new RecordingCall("install", new JSObject().put("url", apkUrl()));
        plugin.install(call); // the real check: these bytes are no APK signed by Flow
        assertEquals("The download is not signed with Flow's key, so it was not installed", call.rejected.get(0));
        assertFalse(new File(ctx.getCacheDir(), "flow-update.apk").exists());
        assertTrue(ctx.getPackageManager().getPackageInstaller().getAllSessions().isEmpty());
    }

    @Test
    public void aFailedDownloadIsReported() {
        RecordingCall call = new RecordingCall("install", new JSObject().put("url", "file:///nope/missing.apk"));
        plugin.install(call);
        assertTrue(call.rejected.get(0).startsWith("Update failed: "));
    }

    @Test
    public void installResultsBecomeEventsForTheWebLayer() throws Exception {
        JSObject failed = UpdaterPlugin.statusEvent(false, "INSTALL_FAILED_UPDATE_INCOMPATIBLE");
        assertFalse(failed.getBool("success"));
        assertEquals("INSTALL_FAILED_UPDATE_INCOMPATIBLE", failed.getString("message"));
        JSObject ok = UpdaterPlugin.statusEvent(true, null);
        assertTrue(ok.getBool("success"));
        assertEquals("", ok.getString("message"));
        plugin.report(true, null); // no web listener attached: must not fail
    }
}
