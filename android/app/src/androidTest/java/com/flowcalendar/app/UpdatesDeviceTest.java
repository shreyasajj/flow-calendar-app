package com.flowcalendar.app;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.File;
import java.io.FileOutputStream;
import org.junit.Test;
import org.junit.runner.RunWith;

/** Runs on a real device/emulator: Android's own APK parsing and signature data. */
@RunWith(AndroidJUnit4.class)
public class UpdatesDeviceTest {

    private final Context ctx = InstrumentationRegistry.getInstrumentation().getTargetContext();

    @Test
    public void theInstalledApkIsSignedLikeThisApp() throws Exception {
        assertTrue(Updates.signedLikeThisApp(ctx, new File(ctx.getPackageCodePath())));
    }

    @Test
    public void aFileThatIsNotAnApkIsRefused() throws Exception {
        File junk = new File(ctx.getCacheDir(), "junk.apk");
        try (FileOutputStream out = new FileOutputStream(junk)) {
            out.write(new byte[] { 'P', 'K', 3, 4, 0, 0 });
        }
        assertFalse(Updates.signedLikeThisApp(ctx, junk));
    }
}
