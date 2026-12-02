package com.flowcalendar.app;

import android.webkit.ServiceWorkerClient;
import android.webkit.ServiceWorkerController;
import android.webkit.ServiceWorkerWebSettings;
import org.robolectric.annotation.Implementation;
import org.robolectric.annotation.Implements;

/**
 * Robolectric has no WebView provider, so ServiceWorkerController.getInstance()
 * throws. Capacitor's Bridge calls it on startup; hand it a no-op controller.
 */
@Implements(ServiceWorkerController.class)
public class ShadowServiceWorkerController {

    @Implementation
    protected static ServiceWorkerController getInstance() {
        return new ServiceWorkerController() {
            @Override
            public ServiceWorkerWebSettings getServiceWorkerWebSettings() {
                return null;
            }

            @Override
            public void setServiceWorkerClient(ServiceWorkerClient client) {}
        };
    }
}
