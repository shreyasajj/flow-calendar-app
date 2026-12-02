package com.flowcalendar.app;

import android.content.Intent;
import android.net.Uri;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Hands "open Flow to do X" requests to the web UI:
 *  - text shared from another app (share sheet → "Add to Flow")  → { modal: "voice", text }
 *  - flow-action://voice  (launcher shortcut, widget mic, quick-settings tile) → { modal: "voice" }
 *  - flow-action://task   (launcher shortcut, widget "+")          → { modal: "task" }
 */
@CapacitorPlugin(name = "FlowIntent")
public class FlowIntentPlugin extends Plugin {

    public static final String SCHEME = "flow-action";

    private JSObject pending = null;

    @Override
    public void load() {
        pending = extract(getActivity().getIntent());
    }

    /** The request the app was launched with, if any. Returned once. */
    @PluginMethod
    public void getPending(PluginCall call) {
        JSObject ret = pending != null ? pending : new JSObject();
        pending = null;
        call.resolve(ret);
    }

    /** Requests that arrive while the app is already running. */
    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        JSObject data = extract(intent);
        if (data != null) notifyListeners("open", data, true);
    }

    static JSObject extract(Intent intent) {
        if (intent == null) return null;
        String action = intent.getAction();
        JSObject out = null;

        if (Intent.ACTION_SEND.equals(action) && intent.getType() != null && intent.getType().startsWith("text/")) {
            String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
            String text = intent.getStringExtra(Intent.EXTRA_TEXT);
            StringBuilder sb = new StringBuilder();
            if (subject != null && !subject.trim().isEmpty()) sb.append(subject.trim());
            if (text != null && !text.trim().isEmpty()) {
                if (sb.length() > 0) sb.append(" — ");
                sb.append(text.trim());
            }
            if (sb.length() > 0) {
                out = new JSObject();
                out.put("modal", "voice");
                out.put("text", sb.toString());
            }
        } else {
            Uri data = intent.getData();
            if (data != null && SCHEME.equals(data.getScheme())) {
                String host = data.getHost();
                if ("voice".equals(host) || "task".equals(host)) {
                    out = new JSObject();
                    out.put("modal", host);
                }
            }
        }

        // Consume it so a config change / activity re-creation doesn't replay it.
        if (out != null) {
            intent.setAction(Intent.ACTION_MAIN);
            intent.setData(null);
        }
        return out;
    }
}
