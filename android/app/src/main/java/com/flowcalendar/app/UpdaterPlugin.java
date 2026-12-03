package com.flowcalendar.app;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.provider.Settings;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;

/** Lets the web layer install a newer release of Flow, or send the user to it. */
@CapacitorPlugin(name = "FlowUpdater")
public class UpdaterPlugin extends Plugin {

    /** The running plugin, so {@link UpdateReceiver} can report install results. */
    static UpdaterPlugin active;

    /** Downloads run off the main thread; tests swap in a direct executor. */
    static Executor background = Executors.newSingleThreadExecutor();

    /** Decides whether a downloaded APK may be installed. */
    interface Verifier {
        boolean verify(Context ctx, File apk) throws Exception;
    }

    static Verifier verifier = Updates::signedLikeThisApp;

    @Override
    public void load() {
        active = this;
    }

    /** Has the user allowed Flow to install apps ("Install unknown apps")? */
    @PluginMethod
    public void canInstall(PluginCall call) {
        call.resolve(new JSObject().put("allowed", getContext().getPackageManager().canRequestPackageInstalls()));
    }

    /** Open Android's "Install unknown apps" switch for Flow. */
    @PluginMethod
    public void openInstallSettings(PluginCall call) {
        Context ctx = getContext();
        Intent intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + ctx.getPackageName()));
        ctx.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        call.resolve();
    }

    /** Open a web page (the release page) in the browser. */
    @PluginMethod
    public void openUrl(PluginCall call) {
        String url = call.getString("url");
        if (url == null) {
            call.reject("url is required");
            return;
        }
        getContext().startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        call.resolve();
    }

    /**
     * Download the APK at `url` and install it, but only if it is Flow signed
     * with the same key as this copy. Resolves once Android has the update;
     * the result arrives as an "installStatus" event.
     */
    @PluginMethod
    public void install(PluginCall call) {
        String url = call.getString("url");
        if (url == null) {
            call.reject("url is required");
            return;
        }
        Context ctx = getContext();
        background.execute(() -> {
            try {
                File apk = Updates.download(url, new File(ctx.getCacheDir(), "flow-update.apk"));
                if (!verifier.verify(ctx, apk)) {
                    apk.delete();
                    call.reject("The download is not signed with Flow's key, so it was not installed");
                    return;
                }
                Updates.install(ctx, apk);
                call.resolve();
            } catch (Exception e) {
                call.reject("Update failed: " + e.getMessage());
            }
        });
    }

    void report(boolean success, String message) {
        notifyListeners("installStatus", statusEvent(success, message));
    }

    static JSObject statusEvent(boolean success, String message) {
        return new JSObject().put("success", success).put("message", message == null ? "" : message);
    }
}
