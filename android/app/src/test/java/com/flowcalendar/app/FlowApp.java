package com.flowcalendar.app;

import android.content.Intent;
import android.content.pm.PackageInfo;
import org.robolectric.Robolectric;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.shadows.ShadowWebView;

/** Starts the real MainActivity (with Capacitor's bridge) under Robolectric. */
final class FlowApp {

    private FlowApp() {}

    static ActivityController<MainActivity> launch(Intent intent) {
        // Capacitor checks the system WebView version on startup.
        PackageInfo webView = new PackageInfo();
        webView.packageName = "com.google.android.webview";
        webView.versionName = "140.0.7339.0";
        ShadowWebView.setCurrentWebViewPackage(webView);
        return Robolectric.buildActivity(MainActivity.class, intent).setup();
    }
}
