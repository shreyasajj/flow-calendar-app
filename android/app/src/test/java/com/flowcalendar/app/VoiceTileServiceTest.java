package com.flowcalendar.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.robolectric.Shadows.shadowOf;

import android.app.PendingIntent;
import android.content.Intent;
import android.service.quicksettings.Tile;
import android.service.quicksettings.TileService;
import org.robolectric.RuntimeEnvironment;
import org.junit.After;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.Implementation;
import org.robolectric.annotation.Implements;

/** Quick-settings tile: tapping it opens Flow's voice dialog and collapses the shade. */
@RunWith(RobolectricTestRunner.class)
public class VoiceTileServiceTest {

    /** A TileService the system hasn't handed a tile yet. */
    @Implements(TileService.class)
    public static class ShadowTileServiceWithoutTile {
        @Implementation
        protected final Tile getQsTile() {
            return null;
        }
    }

    /** Android 14's PendingIntent overload needs the system tile service; record the call instead. */
    @Implements(TileService.class)
    public static class ShadowCollapsingTileService {
        static PendingIntent collapsedWith;

        @Implementation(minSdk = 34)
        protected void startActivityAndCollapse(PendingIntent pendingIntent) {
            collapsedWith = pendingIntent;
        }
    }

    @After
    public void tearDown() {
        ShadowCollapsingTileService.collapsedWith = null;
    }

    private static VoiceTileService tile() {
        return Robolectric.buildService(VoiceTileService.class).create().get();
    }

    private static void assertOpensVoice(Intent intent) {
        assertEquals(MainActivity.class.getName(), intent.getComponent().getClassName());
        assertEquals(Intent.ACTION_VIEW, intent.getAction());
        assertEquals("flow-action://voice", intent.getDataString());
        assertEquals(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP,
            intent.getFlags() & (Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP));
    }

    @Test
    public void theTileShowsAsReadyWhenTheShadeOpens() {
        VoiceTileService service = tile();
        service.onStartListening();
        assertEquals(Tile.STATE_INACTIVE, service.getQsTile().getState());
    }

    @Test
    @Config(shadows = ShadowTileServiceWithoutTile.class)
    public void withoutATileYetListeningDoesNothing() {
        VoiceTileService service = tile();
        service.onStartListening();
        assertEquals(null, service.getQsTile());
    }

    @Test
    @Config(sdk = 33)
    public void beforeAndroid14TappingStartsTheVoiceDialog() {
        tile().onClick();
        Intent started = shadowOf(RuntimeEnvironment.getApplication()).getNextStartedActivity();
        assertNotNull(started);
        assertOpensVoice(started);
    }

    @Test
    @Config(sdk = 34, shadows = ShadowCollapsingTileService.class)
    public void onAndroid14TappingCollapsesTheShadeWithAPendingIntent() {
        tile().onClick();
        PendingIntent pending = ShadowCollapsingTileService.collapsedWith;
        assertNotNull(pending);
        assertEquals(3, shadowOf(pending).getRequestCode());
        assertOpensVoice(shadowOf(pending).getSavedIntent());
    }
}
