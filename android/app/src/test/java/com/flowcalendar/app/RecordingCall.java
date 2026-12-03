package com.flowcalendar.app;

import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import java.util.ArrayList;
import java.util.List;

/** A plugin call from the web UI that records what the plugin resolves it with. */
final class RecordingCall extends PluginCall {

    final List<JSObject> resolved = new ArrayList<>();
    final List<String> rejected = new ArrayList<>();

    RecordingCall(String method, JSObject data) {
        super(null, "test", "cb-" + method, method, data);
    }

    @Override
    public void resolve(JSObject data) {
        resolved.add(data);
    }

    @Override
    public void resolve() {
        resolved.add(new JSObject());
    }

    @Override
    public void reject(String msg) {
        rejected.add(msg);
    }
}
