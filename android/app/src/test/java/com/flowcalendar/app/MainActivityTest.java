package com.flowcalendar.app;

import static org.junit.Assert.assertNotNull;

import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(shadows = ShadowServiceWorkerController.class)
public class MainActivityTest {

    @Test
    public void registersTheFlowPlugins() {
        try (ActivityController<MainActivity> app = FlowApp.launch(null)) {
            assertNotNull(app.get().getBridge().getPlugin("FlowIntent"));
            assertNotNull(app.get().getBridge().getPlugin("FlowWidget"));
        }
    }
}
