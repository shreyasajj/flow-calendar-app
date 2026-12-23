package com.flowcalendar.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.Signature;
import org.robolectric.RuntimeEnvironment;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.List;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

/** Download, signature check and PackageInstaller hand-off of a self-update. */
@RunWith(RobolectricTestRunner.class)
public class UpdatesTest {

    private final Context ctx = RuntimeEnvironment.getApplication();

    @SuppressWarnings("deprecation")
    private static PackageInfo signed(String pkg, String... certs) {
        PackageInfo info = new PackageInfo();
        info.packageName = pkg;
        if (certs != null) {
            info.signatures = new Signature[certs.length];
            for (int i = 0; i < certs.length; i++) info.signatures[i] = new Signature(certs[i]);
        }
        return info;
    }

    private File apk(String content) throws Exception {
        File f = Files.createTempFile("flow", ".apk").toFile();
        Files.write(f.toPath(), content.getBytes(StandardCharsets.UTF_8));
        return f;
    }

    @Test
    public void downloadsAUrlToAFile() throws Exception {
        File src = apk("new version");
        File dest = Files.createTempFile("dest", ".apk").toFile();
        File out = Updates.download(src.toURI().toString(), dest);
        assertEquals(dest, out);
        assertArrayEquals(Files.readAllBytes(src.toPath()), Files.readAllBytes(dest.toPath()));
    }

    @Test
    public void onlyTheSamePackageWithTheSameCertificatesCounts() {
        String pkg = "com.flowcalendar.app";
        assertTrue(Updates.sameSigners(signed(pkg, "0a0b"), signed(pkg, "0a0b")));
        assertTrue(Updates.sameSigners(signed(pkg, "0a0b", "0c0d"), signed(pkg, "0c0d", "0a0b")));
        assertFalse("different key", Updates.sameSigners(signed(pkg, "0a0b"), signed(pkg, "0c0d")));
        assertFalse("extra key", Updates.sameSigners(signed(pkg, "0a0b"), signed(pkg, "0a0b", "0c0d")));
        assertFalse("other app", Updates.sameSigners(signed(pkg, "0a0b"), signed("com.evil", "0a0b")));
        assertFalse("unsigned update", Updates.sameSigners(signed(pkg, "0a0b"), signed(pkg, (String[]) null)));
        assertFalse("no signatures at all", Updates.sameSigners(signed(pkg, (String[]) null), signed(pkg, (String[]) null)));
        assertFalse("unreadable update", Updates.sameSigners(signed(pkg, "0a0b"), null));
        assertFalse(Updates.sameSigners(null, signed(pkg, "0a0b")));
    }

    @Test
    public void aFileThatIsNotAnApkIsRejected() throws Exception {
        assertFalse(Updates.signedLikeThisApp(ctx, apk("not an apk")));
    }

    @Test
    public void installCommitsASessionThatReportsToTheReceiver() throws Exception {
        int id = Updates.install(ctx, apk("apk bytes"));
        PackageInstaller installer = ctx.getPackageManager().getPackageInstaller();
        List<PackageInstaller.SessionInfo> sessions = installer.getAllSessions();
        assertEquals(1, sessions.size());
        assertEquals(id, sessions.get(0).getSessionId());
        assertEquals(ctx.getPackageName(), sessions.get(0).getAppPackageName());
        assertNotNull(installer.getSessionInfo(id));
    }

    @Test
    @Config(sdk = 30)
    public void installAlsoWorksBeforeAndroid12() throws Exception {
        int id = Updates.install(ctx, apk("apk bytes"));
        assertEquals(1, ctx.getPackageManager().getPackageInstaller().getAllSessions().size());
        assertNotNull(ctx.getPackageManager().getPackageInstaller().getSessionInfo(id));
    }
}
