package com.flowcalendar.app;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.os.Build;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

/**
 * Self-update: download a newer APK, make sure it is signed with the same key
 * as this app, and hand it to Android's PackageInstaller. On Android 12+ we ask
 * for no confirmation; Android grants that once Flow is the app that installed
 * itself (so after the first in-app update), otherwise it shows its own prompt.
 */
final class Updates {

    private Updates() {}

    /** Download `url` (following redirects) into `dest`. */
    static File download(String url, File dest) throws IOException {
        try (InputStream in = new URL(url).openStream(); OutputStream out = new FileOutputStream(dest)) {
            copy(in, out);
        }
        return dest;
    }

    private static void copy(InputStream in, OutputStream out) throws IOException {
        byte[] buf = new byte[64 * 1024];
        for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
    }

    /** True when both packages are signed by exactly the same certificates. */
    static boolean sameSigners(PackageInfo installed, PackageInfo update) {
        if (installed == null || update == null) return false;
        if (!installed.packageName.equals(update.packageName)) return false;
        Set<Signature> a = signers(installed);
        return !a.isEmpty() && a.equals(signers(update));
    }

    @SuppressWarnings("deprecation") // GET_SIGNATURES works on every supported Android version
    private static Set<Signature> signers(PackageInfo info) {
        return info.signatures == null ? new HashSet<>() : new HashSet<>(Arrays.asList(info.signatures));
    }

    /** Is the APK at `apk` this app, signed with this app's key? */
    @SuppressWarnings("deprecation")
    static boolean signedLikeThisApp(Context ctx, File apk) throws PackageManager.NameNotFoundException {
        PackageManager pm = ctx.getPackageManager();
        PackageInfo installed = pm.getPackageInfo(ctx.getPackageName(), PackageManager.GET_SIGNATURES);
        PackageInfo update = pm.getPackageArchiveInfo(apk.getPath(), PackageManager.GET_SIGNATURES);
        return sameSigners(installed, update);
    }

    /** Start installing `apk`; the outcome arrives at {@link UpdateReceiver}. Returns the session id. */
    static int install(Context ctx, File apk) throws IOException {
        PackageInstaller installer = ctx.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(ctx.getPackageName());
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
            flags |= PendingIntent.FLAG_MUTABLE; // the installer adds the status to the intent
        }
        int id = installer.createSession(params);
        try (PackageInstaller.Session session = installer.openSession(id)) {
            try (InputStream in = new FileInputStream(apk); OutputStream out = session.openWrite("flow.apk", 0, apk.length())) {
                copy(in, out);
                session.fsync(out);
            }
            Intent done = new Intent(ctx, UpdateReceiver.class);
            session.commit(PendingIntent.getBroadcast(ctx, id, done, flags).getIntentSender());
        }
        return id;
    }
}
