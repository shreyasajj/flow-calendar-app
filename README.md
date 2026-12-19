# ◆ Flow — app (PWA + Android)

The Flow Calendar client app. It connects to your self-hosted
**[Flow server](https://github.com/shreyasajj/flow-calander)** and runs as:

- **an Android app** (Capacitor), and
- **an installable PWA / website** you can host anywhere (static files only).

The server still serves its own built-in web UI. This app reuses that same UI code
(`flow_calendar_server/web/src`) instead of copying it, so a UI change shows up everywhere.

On first launch you enter your server's address (e.g. `https://flow.example.com`,
`http://192.168.1.20:3000`, or a Tailscale name). The app checks it's a Flow server,
then signs in with the server's `APP_PASSWORD` if it has one. Signing in returns a session token, kept
on this device; **Switch server / sign out** in Settings, or connecting to another server from the connect
screen, also ends that session on the old server. That is best
effort: if the server can't be reached within three seconds, or is too old to know sign-out, the app
forgets the token all the same. On Android, signing out or switching server also empties the widget and
cancels every pending reminder, so the old plan does not stay on the phone; so does the shared UI's own
**Sign out**, the next time the app starts or is left. A session that merely expired keeps both.

## Install

You need a running Flow server first. The quickest way is Docker: see
[Install the server](https://github.com/shreyasajj/flow-calander#install-the-server-docker)
(prebuilt images are on the [server releases page](https://github.com/shreyasajj/flow-calander/releases/latest)).

### Android

1. On your phone, download **[flow-android.apk](https://github.com/shreyasajj/flow-calendar-app/releases/latest/download/flow-android.apk)**
   from the [latest release](https://github.com/shreyasajj/flow-calendar-app/releases/latest).
2. Open the downloaded file. If Android asks, allow your browser or Files app to
   **install unknown apps**, then tap **Install**.
3. Open **Flow** and enter your server's address (for example `https://flow.example.com`,
   `http://192.168.1.20:3000` or a Tailscale name), then the server's password if it has one.

To update, install the newer APK over the old one. Builds are only signed with a stable
key when the release-signing secrets are set (see [CI/CD](#cicd)); otherwise Android may
refuse the update, so uninstall the old app first. Your tasks live on the server, so
nothing is lost.

### PWA (browser / iPhone)

The server's own web UI is already an installable PWA: open your server's address in the
browser and choose *Add to Home Screen*. To host this app's PWA on its own domain instead,
unzip `flow-pwa.zip` from the [latest release](https://github.com/shreyasajj/flow-calendar-app/releases/latest)
onto any static HTTPS host and see [Server setup](#server-setup).

## What the app adds

| Feature | Where |
|---|---|
| **Connect to any Flow server**, switch servers / sign out from Settings | PWA + Android |
| **Offline view**: shows your last synced plan when the server can't be reached, retries automatically | PWA + Android (also in the server's web UI) |
| **Native voice capture**: Android's own speech recognition (browser speech recognition doesn't work in Android's WebView). If the server has Whisper set up, that's used instead. Works for the whole AI conversation: creating tasks and (repeating) events, changing existing events, and answering the AI's follow-up questions | Android |
| **Reminders**: a notification N minutes before each scheduled block (and optionally each event, including every occurrence of a repeating event), with **✓ Mark done** and **Snooze 10 min** buttons. With a server from P5 on, a task among the first deadlines adds its date ("must be done by Fri 12:00" for a hard one, "due Fri 12:00" for a soft one) (never a date that has passed by the time the notification shows, and never "start now": the notification is set ahead, and what is true now may not be then). These are rebuilt whenever the app reloads the plan: when the server says something changed, and at least hourly. With a server from 6a on, **✓ Mark done** is followed by one quiet notification ("‘Write report’ marked done", no sound, on its own low-importance channel "Undo after a change") with **Undo** for two minutes; Undo takes it back, and a refusal is said in the same notification in the server's words. The page posts and removes it, so it needs Flow to have run (the reminder's action opens it for a moment). The two minutes are not guaranteed: the offer is posted and taken down by the page, so when Android suspends the WebView it may not appear, or may stay past its two minutes (an Undo tapped late is then refused or takes back what it still can, as the server decides); Settings → Changes always has the change | Android |
| **Reminders from what Flow will say** (a server from 7a on, `today.can.nudges`): instead of a reminder for every block, the phone rings for what the server decided is worth an interruption: when to leave, when owed work begins, the last moment that keeps a fixed date, and a fixed date that no longer fits; a block of work without a date shows without a sound. Each alarm has the server's words (the title, then the sentence with the task's or event's name) and its buttons: **Start**, **Not now**, **Done** on work; **OK** on leaving; **Start**, **Let it slip** on a last call; **OK**, **Let it slip** on a date that no longer fits; **It's here**, **Ask in a week** on a follow-up you asked for (a server from 8b on: a task that waits on someone, with "Ask me on" set). **Not now** never asks for how long: Flow says back, in one quiet notification, when it will speak again. A fixed date at stake rings on its own channel, "Fixed dates" (the loudest; its sound is set in Android's settings). The "Minutes before" control is gone: the server keeps one lead for every device, and a value other than 5 set here before is handed to it once. An older server gets the reminders above, unchanged; never both | Android |
| **Home-screen widget "Next up"**: your next 3 blocks and breaks, plus 🎤 and ＋ buttons. A break never sets off a reminder | Android |
| **Quick-settings tile "Flow voice"** and **long-press shortcuts** (Voice add / New task) | Android |
| **Opens on Today** (a server from P5 on): what to do now, whether this is free time and until when. The **"What now?"** shortcut (long-press the installed PWA's icon) opens it; on an older server the app opens on the calendar as before | PWA + Android |
| **"Start my day" shortcut**: long-press the installed PWA's icon; with day shape on (a server from P4 on) it starts the day as the calendar's button does, and does nothing otherwise | Installed PWA |
| **"Reset my day" shortcut** (a server from 6a on): long-press the installed PWA's icon; Flow opens on Today, plans the rest of today again once, says what moved, and shows the undo line. On an older server it does nothing. The Android launcher shortcut for it needs the Java side (see below) | Installed PWA |
| **Share → Flow**: share text from any app (email, chat, browser) to *Add to Flow* and the AI capture opens with it filled in. The text is kept on the device the moment it arrives, so a sign-in, the "could not reach the server" retry or closing the app does not lose it: it is offered again until it is saved (closing the dialog saves it to the inbox, marked as shared) or discarded | Android + installed PWA (`share_target`) |
| **Remembered** (a server from 9a on, `today.can.memory`): what you told Flow to keep, word for word, in the Inbox's second tab, to find, change, delete or forget. The **"Remember…"** shortcut (long-press the installed PWA's icon) opens it with its field ready; on an older server it opens the dialog, as the microphone does. Text shared into Flow has **Remember this** beside **Save for later**; with no connection it is saved on the device as a thought instead, and the line says so. "Remember that …" said or typed with no connection waits on the device as any thought does, and the server makes it a memory when it arrives. The Android launcher shortcut needs the Java side (AJ8, see below) | Installed PWA (Android: the page's parts) |
| **Waiting on this device**: a thought saved while the server can't be reached is counted on the Inbox and listed under *Waiting on this device*. It is sent the next time Flow is open and can reach the server; nothing sends it while Flow is closed | PWA + Android (also in the server's web UI) |
| **Navigate** (a server from 12a on, `today.can.places`): when Today's next commitment has a place (the event's own location text), a link **Navigate** beside it, `geo:0,0?q=<the text>`, hands that text to the phone's maps app, which searches it. The app sets the shared page's `platform.navigate` in its shell; in a browser the page offers it on Android only. Never in a notification; no location permission; the app collects nothing and Flow sends the text nowhere. **Not seen on a device:** whether this WebView passes a `geo:` link on to Android's app chooser is unverified (no device, no JDK here); if it does not, the link does nothing in the app and AJ12 (unbuilt) is the fix | Android (app and browser) |
| **Back button** closes dialogs before leaving the app | Android |

## What the page tells the native side

Native code does not talk to the server yet; the page pushes what the native side shows. These shapes are the contract for the Java side (`WidgetPlugin.java`, `FlowIntentPlugin.java`). Fields are only ever added; a native build that does not know a field ignores it.

**`FlowWidget.update(payload)`**, after every full load of the plan and every re-read of Today (`src/native.js`), and with `{ items: [] }` when signing out or switching server:

```json
{ "items": [
    { "title": "Write report", "start": 1893999600000, "end": 1894008600000, "kind": "task" },
    { "title": "Break",        "start": 1894008600000, "end": 1894011300000, "kind": "break" },
    { "title": "Dentist",      "start": 1894015800000, "end": 1894019400000, "kind": "event" } ],
  "day": { "can_start": true, "started": false, "day": "2030-01-07", "until": 1894075200000 },
  "today": {
    "as_of": 1893999600000, "valid_until": 1894003200000, "estimated": false,
    "next": { "kind": "task", "line": "Write report", "why": "It should have been started by 13:00." },
    "until": { "at": 1894010400000, "line": "then leave for “Dentist”", "firm": true },
    "commitment": { "line": "Dentist 18:00 · leave by 17:15" },
    "home": { "line": "At home: trash, dishes · 10 min" }, "easy": false } }
```

- `items`: the next 48 hours, at most 20, in start order; `start`/`end` are epoch milliseconds. `kind` is `task`, `event` or (from a P4 server) `break`: a `recovery` row of the plan's `shape`, always titled "Break". Transitions and travel are not listed.
- `day` (from P4): `can_start` is whether the server has day shape on; `started` whether today has been started (`started_at` of today's entry of `GET /api/day`); `day` today's date by the server's rollover (04:00); `until` when that day ends (epoch ms), so a widget can tell that what it knows is about a day that is over. With an older server, or no entry for today, it is `{ "can_start": false }`, and the signing-out payload has no `day`: absent means "cannot start".

- `today` (from P5): the glance of `GET /api/today`, in the same words as the page's Today screen (`src/today.js`, `glanceOf`), or `null` with an older server. It is worked out when the page loads the plan, and again when the page re-reads Today because its answer ran out (`valid_until`); the native side never asks the server.
  - `as_of`: the server's `now` for this answer (epoch ms). `valid_until`: the first of the end of the recommendation (`next_action.until`), the next necessary transition (`next_transition.at`) and the start of the next planned block (`next_block.start_ts`, from a server that sends it), or `null` when nothing ends it. **After that moment the glance is no longer true and the widget must not show it** (it falls back to the list).
  - `estimated`: `true` when the server's answer is an estimate (something it cannot see: unsorted captures, an open inbox, a calendar that failed to sync, a stale plan) or thoughts are waiting on this phone, unsent.
  - `next`: what to do now: `kind` is the server's `next_action.kind` (`task`, `event`, `prepare`, `rest`, `free`, `idle`), `line` one short line ("Write report", "Take a break until 15:00", "This time is yours until 18:30.", "Working hours until 17:00. Nothing is planned."), `why` its first reason as one sentence, or `null`. `null` as a whole when this build does not know the kind.
  - `until`: the next necessary transition, the thing a countdown counts down to: `at` (epoch ms), `line` what happens then ("then leave for “Dentist”", "then work starts", "then start “Report” to be safe for its date"), `firm` whether it is fixed (an event, a pin, a hard date, fixed hours) rather than a soft date. `{ "at": null, "line": null, "firm": false }` when nothing comes today; `line` is `null` for a kind this build does not know.
  - `commitment`: the next timed event as `{ "line": "Dentist 18:00 · leave by 17:15" }`, or `null`.
  - `home` (from Phase 10): what is due at home today, as Today's line says it, `{ "line": "At home: trash, dishes · 10 min" }`, only while the next action is `free` or `idle` (nothing else asks for the time) and today's session holds something; else `null`. `easy`: `true` when the owner said today is a tired day (`today.energy.low`). With an older server: `home: null`, `easy: false`. The widget draws neither yet (AJ10, unbuilt): until then it ignores both, which is assumed, not seen on a phone.
  - The signing-out payload has no `today`: absent means "nothing to show".

- `session` (from 6b, only when the server says `can.focus`): the running focus session, or `null` when none runs; on an older server, and in the signing-out payload, the key is absent. The Java side (A7) will draw its countdown and buttons from it; today the page draws the notification below.

```json
"session": { "id": "f1", "title": "Write report", "state": "running", "pause_kind": null,
  "started_at": 1893999600000, "until": 1894008600000, "paused_at": null,
  "active_minutes": 72, "step_minutes": 30, "held": true, "as_of": 1894003920000,
  "resume_next": "Next time I need to send it to Sam" }
```

  `state` is `running` or `paused` (`pause_kind`: `pause` or `interruption`); `until` is when the time it holds ends (`null` once a pause has given that time back, `held: false`); `active_minutes` is what it had run at `as_of` (the server's `now` for this answer), so a countdown counts on from there while `running`; `step_minutes` is what **+30 min** asks for. `resume_next` (8a, only when the server says `can.projects`; absent otherwise) is where the session's task was left: the resume's next step, else the note's first twelve words with "…", or `null` when nothing was noted. `src/session.js` `sessionPayload`.

**The session notification (6b A5, drawn by the page).** While a session runs, after every load the page posts one notification (fixed id 3, the quiet channel, ongoing, not removed by a tap), replaces it, or takes it away when the session ends or Flow signs out. Running: "Write report · until 16:00" with **Done**, **+30 min**, **Pause** (action type `FLOW_SESSION`); paused: "Write report · paused since 14:30" with **Resume** and **Done** (`FLOW_SESSION_PAUSED`). Each button posts the matching `/api/focus/…` naming the session (+30 min also the `until` it showed). A refused extension rewrites the text with why ("Not now: “Dentist” needs you from 16:15. 15 min would fit.") and, when something shorter fits, **What fits** and **Done** (`FLOW_SESSION_FITS`). A refusal stays said after the reload it causes, until the session or its `until` changes. After **Done** the undo offer of "Mark done" follows; **Done** on a notification whose session had already ended says so ("That session had already ended, so nothing was marked done.") in a notification of its own. With each post the page also sets a replacement of the same id for `until` ("Write report · was due to end at 16:00", "Open Flow to see whether it went on.", not ongoing), so a session that ends while Flow is not running does not leave a notification that still says "until 16:00". **8a (A1, a server with `can.projects`).** A running session's body is "Last time: <resume_next>" when there is one, else "Focus session" as before; with titles hidden from the phone (the settings' `notify.homeAssistant.titles` off) it stays "Focus session", so the owner's words are not on a locked screen. The paused notification gains a third button, **Note** (`FLOW_SESSION_PAUSED_NOTE`, an action with `input: true`): the words typed on it are posted as `POST /api/checkpoints { id, session_id, text, source: "phone" }` (`id` made on the phone and handed to the note field with the words, so a note whose reply was lost and is kept again from there is kept once), then a quiet notification of its own says "Kept for ‘Write report’."; offline it says "Flow could not reach your server. Your note was not kept: <the words>", and a refusal "Flow did not keep your note (<why>): <the words>", with the whole words in its expanded text; a tap on it opens Flow on the note field with the words in it, to keep them from there. The words are held only by that notification: swiped away before that, they are gone (the phone stores no copy). The same words tapped twice while the first is on its way are sent once. With no words (a device that shows no text field) the tap opens Flow on the note field (`flow:open { modal: "checkpoint" }`). That the plugin shows a text field on Android was read in its Android source (a `RemoteInput` per action with `input`), not tried on a device. Against an older server: two buttons and the old body, as before. The cases are in `test/fixtures/session-cases.json`, for A7's Java test to draw the same lines. While a session holds its time no "Up next" reminder is set for a task's block that starts before its `until` (a later block of its own task still has one; events are still announced). On a server with sessions a task's reminder offers **Start**, **Mark done**, **Snooze** (`FLOW_BLOCK_START`); Start begins a session on that task and the session notification takes over (no undo offer after it); a failure says so in a notification.

**Honest limit until A7 is built:** the plugin hands a tap on these buttons to the page, so Flow opens for a moment; and the notification is only as fresh as the last time the page ran (swiped away for an hour, it may show an old time until Flow is opened).

**`FlowIntent` → page.** A launch request `{ "modal": "voice", "text"? }`, `{ "modal": "task" }`, `{ "modal": "start-day" }`, `{ "modal": "reset-day" }` (6a), `{ "modal": "today" }`, `{ "modal": "remember" }` (9a) or `{ "modal": "week" }` (Phase 11) (from `getPending()` at launch, or the `open` event while running). At launch it becomes `/?share=…`, `/?new=task`, `/?action=start-day`, `/?action=reset-day`, `/?view=today`, `/?do=remember` or `/?do=week` (`start-day` and `reset-day` also set the shared UI's `platform.launch`, so the page knows the app asked: a plain link to that address does nothing and is removed; the PWA's "Start my day" and "Reset my day" shortcuts set it the same way); while running it is dispatched to the page as the `flow:open` event with the same object. `start-day` starts the day once the page has loaded, only when the calendar would offer "Start my day" (day shape on, today not started, online); otherwise nothing happens. `reset-day` plans the rest of today again once the page knows the server can (a server from 6a on, online), shows Today with what moved and the undo line; on an older server, or offline, nothing happens. `today` opens Today (a view, not a dialog): while running it reaches the page as `flow:open` with `{ "view": "today" }`, and the PWA's "What now?" shortcut opens `/?view=today`; on a server before P5 the page shows the calendar. `remember` opens the Inbox's Remembered tab with its field focused on a server with `today.can.memory`, and the dialog on an older one; while running it reaches the page as `flow:open` with `{ "modal": "remember" }`. `week` opens Today with the brief open and the last seven days read, on a server with `today.can.week`; on an older one Flow opens as it would anyway, and offline Today opens and the week is not asked for (the brief is not shown offline). Nothing is stored on the device. While running it reaches the page as `flow:open` with `{ "modal": "week" }`; a link to `/?do=week` (a Home Assistant dashboard button, a bookmark) does the same. The plugin does not send `week` yet: that is AJ11, unbuilt (no JDK where it was written). Any other `modal` is ignored.

**The alarms of what Flow will say (7a A1, set by the page).** On a server with `today.can.nudges`, after every full load the page reads `GET /api/nudges/pending` (what the server will say in the next 48 hours, at most 60) and hands it on as `data.nudges` (`null` when it could not be read). `src/nudges.js` `buildNudgeAlarms` makes one alarm per nudge: id `stableId("nudge:<id>")`, at the time the server predicts (`alarm.at`, after night, time off, quiet, the session's end and the budget; on `flow-quiet` when `alarm.sound` is false; none when `alarm` is `null`), or, from a server without `alarm`, at its `due_at` (a held one at `held.until`, none when that is unknown), nothing new in the next 30 seconds, channel by level (0 `flow-quiet`, 1 and 2 `flow-reminders`, 3 `flow-urgent` "Fixed dates", importance 5, created by the page), title `title`, body `detail`, action type by its verbs (`FLOW_NUDGE_TASK`, `FLOW_NUDGE_ACK`, `FLOW_NUDGE_CALL`, `FLOW_NUDGE_RISK`, and from 8b `FLOW_NUDGE_WAIT` for a follow-up: **It's here** `arrived`, **Ask in a week** `later`; a set this build does not know rings without buttons, so an app build from before 8b rings a follow-up with none), `extra: { flow: true, kind: "nudge", nudgeId, verbs, title }`. None when `alarms` is `false` or Reminders is off; with "Also before calendar events" off, leaving for an event is left out. Each alarm carries a signature of its time, channel, words and buttons (`extra.sig`); a load cancels and sets again only the alarms whose signature changed and leaves the rest, one about to ring included, so an alarm for a nudge the server withdrew is gone at the next load; the page's own reminders and their snoozes are not set on such a server. When the list could not be read the alarms already set stay as they are (the page's own reminders are not set in their place). A button posts `POST /api/nudges/answer { id, verb, via: "phone" }`, then the page reads again: Start hands over to the session notification; Done offers undo as Mark done does; Not now, Let it slip, It's here and Ask in a week say what Flow said back in one quiet notification (fixed id 4) that replaces itself ("OK. ‘Report’ no longer waits.", "OK. I'll ask on Wednesday 23 December."); an alarm for a nudge that no longer applies says "That one no longer applies." (with "Nothing was changed." when the server no longer has it or its task is closed); offline says nothing was changed.

**What these alarms cannot do, honestly.** A closed app keeps the alarms it had. They are the ones known when Flow last ran on the phone (the page sets them whenever it loads, 48 hours ahead): a nudge the server decides after that does not ring, and one it withdrew since (a block moved, a task done elsewhere) still rings until the page runs again; tapping its button then says it no longer applies and, for OK, Not now and Let it slip, changes nothing (Start and Done still do what they name, as the server answers every client). A button opens Flow for a moment. The phone's **Show titles** switch (`notify.homeAssistant.titles`) applies to these alarms as to the session notification: off, each alarm says the server's `body`, which names no task, event or person ("Something you are waiting for: has it come?"); on, its `detail`, which does (a locked screen then shows it as far as Android's own setting lets it). A periodic refresh with Flow closed (AJ1), buttons that answer without opening Flow (AJ2) and a locked-screen version of each alarm (AJ3) need native code and are not built.

**When Home Assistant delivers (7b A4, set by the page).** On a server whose Home Assistant channel is on (Settings → "When Flow is closed", in the server's web UI), `GET /api/nudges/pending` answers `alarms: false`: at its next load the page sets no nudge alarm, cancels the ones it held, tells the server it holds none (`POST /api/nudges/alarms` with an empty set), and Reminders in Settings says "Home Assistant delivers Flow's reminders on this phone.". The notification and its buttons are then Home Assistant's companion app's, not Flow's. Switched off again, the next load sets the alarms again and reports them. The page asks nothing new of the native side: no Java changed for this.

**What that means while the native pieces are missing (AJ1–AJ4, none built).** AJ1 (a periodic job that reads `GET /api/nudges/pending` with Flow closed and replaces the alarms), AJ2 (buttons that answer through a native outbox without opening Flow), AJ3 (a locked-screen version of each alarm, `title` and `body` only, and the `flow-urgent` channel made natively) and AJ4 (the widget's first line is the waiting nudge) need Java and a JDK and are not built. For the owner: **a closed app keeps the alarms it set when it last ran.** So when the channel is switched on from a desktop, a phone whose app has not run since still rings what it holds (the server leaves those to the phone and gives Home Assistant only the rest: one nudge, one sound) until Flow is opened on the phone; and **an app build from before 7b (which does not report what it holds) can ring beside Home Assistant for up to two days**, the reach of its alarms. Update the app before switching the channel on; the fold says so until a phone has reported.

**Phase 9a's Java parts (AJ8, AJ9), not built (no JDK where they were written).** AJ8: a launcher shortcut "Remember…" and `FlowIntentPlugin.java` accepting `remember` (the page side and the installed PWA's shortcut work today). AJ9: the tile's and the widget's microphone posting the sentence to `/api/say` through the phone's outbox without opening Flow, and showing Flow's answer (a question's options as buttons) as a notification that replaces itself. Until then the tile and the widget open the dialog, which asks the rule first.

**Not built on the native side yet (Java; needs a JDK or the `android` CI job).** For 6b, A7 (`SessionNotifier.java`, `SessionActionReceiver.java`, `WidgetPlugin.java` storing `session`, `NextUpWidget.java` showing it as the first line, `VoiceTileService.java` naming it, a system-drawn countdown to `until`, buttons that work with Flow closed through a native outbox) and A8 (the session sentences on the quick-capture sheet, `QuickCaptureActivity.java`) are not built: the session notification above is the page's, with its limit. A10 (the release) is the owner's. `FlowIntentPlugin.java` passes on only `voice`, `task` and shared text: the `start-day` (Phase 4 A3), `today` (Phase 5 A3) and `reset-day` (6a A2) launches reach the page from the PWA shortcuts and from `flow:open`, but there is no Android launcher shortcut or widget button for them until the plugin accepts those hosts and `res/xml/shortcuts.xml` lists them. The undo offer after Mark done is posted by the page (`src/reminders.js`), so it works only while the page can run; a native outbox (catch-up tasks 3, 4, 12) would let it work with Flow closed.

## Layout

```
flow_calendar_app/
├── src/
│   ├── main.jsx          # shows the connect screen, or the shared Flow UI
│   ├── ConnectScreen.jsx # enter and verify the server URL
│   ├── AppSettings.jsx   # "Server" + "Reminders" sections added to Settings
│   ├── native.js         # Android: speech, share/shortcut/widget/tile intents, back button
│   ├── reminders.js      # local notifications before blocks/events, Start/Done/Snooze actions
│   ├── nudges.js         # 7a: the alarms of what Flow will say, from GET /api/nudges/pending
│   ├── session.js        # a running focus session: the widget payload and its one notification
│   └── upcoming.js       # "what's next" logic shared by reminders and the widget
├── public/               # PWA manifest, service worker, icons
├── android/              # Capacitor Android project (committed)
│   └── app/src/main/java/com/flowcalendar/app/
│       ├── FlowIntentPlugin.java  # share sheet, flow-action://voice|task
│       ├── NextUpWidget.java      # home-screen widget (+ WidgetPlugin.java)
│       └── VoiceTileService.java  # quick-settings tile
├── capacitor.config.json
└── vite.config.js        # alias @flow → ../flow_calendar_server/web/src
```

The build expects the [server repo](https://github.com/shreyasajj/flow-calander) checked out
**next to** this folder as `flow_calendar_server`:

```bash
git clone https://github.com/shreyasajj/flow-calander.git flow_calendar_server
git clone https://github.com/shreyasajj/flow-calendar-app.git flow_calendar_app
```

If it's somewhere else, set `FLOW_SERVER_DIR=/path/to/flow_calendar_server`.

## Authelia / OIDC login

Flow servers can enable Authelia using `OIDC_ISSUER`, `OIDC_CLIENT_ID`,
`OIDC_CLIENT_SECRET` and `OIDC_REDIRECT_URI`. See the
[server's Authelia setup](https://github.com/shreyasajj/flow-calander#authelia--openid-connect-login)
for the matching client configuration.

The server's built-in web app/PWA supports OIDC browser sessions. When you connect
this separate app to an OIDC-only server, it offers **Open Flow with Authelia** so
you can use the server web app in your browser. It keeps your existing server and
sign-in until you connect to a server supported by this client.

To use this app's Android features or a separately hosted PWA, also configure
`APP_PASSWORD` on the server. You can then connect and use password login as before;
Authelia remains available on the server web app. Browser SSO cookies do not transfer
to the Android WebView or a different PWA origin.

## Server setup

The server always accepts requests from the Android app's origins (`https://localhost`,
`capacitor://localhost`). If you **host the PWA on its own domain**, allow that domain too:

```yaml
# flow_calendar_server/docker-compose.yml
environment:
  - CORS_ORIGINS=https://flow-app.example.com
```

Auth uses the `x-auth-token` header, not cookies, so allowing an origin gives it no access by
itself. Callers still need to sign in, and send the session token they get back.

## Develop

```bash
npm install
npm run dev            # http://localhost:5174
```

In dev, `/api` is proxied to `http://localhost:3000` (override with `FLOW_SERVER=http://host:port`).
On the connect screen, enter `http://localhost:5174` and no CORS setup is needed.

## Build the PWA

```bash
npm run build          # → dist/  (static; host it on any web server / Pages / Netlify)
```

HTTPS is required for installing the PWA and using the microphone.

## Build the Android app

Requirements: Android Studio (it includes the JDK and SDK). Gradle downloads a Java 21
toolchain automatically if needed.

```bash
npm run android:sync   # build web + copy into android/
npm run android:open   # open in Android Studio → Run ▶ on a device/emulator
# or, from the command line:
npm run android:apk    # → android/app/build/outputs/apk/debug/app-debug.apk
npm run android:run    # build and install on a connected device
```

If `java` isn't on your PATH, point Gradle at Android Studio's JDK:

```bash
export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"   # macOS
```

**Plain-HTTP servers** (e.g. `http://192.168.1.20:3000` on your LAN) work on Android:
cleartext and mixed content are enabled in `capacitor.config.json`. For anything reachable
from the internet, use HTTPS.

### Release build

1. Create a keystore: `keytool -genkey -v -keystore flow-release.jks -alias flow -keyalg RSA -keysize 2048 -validity 10000`
2. Android Studio → *Build → Generate Signed App Bundle / APK*, or configure `signingConfigs`
   in `android/app/build.gradle`. Keystores are git-ignored, so keep yours backed up.

## Tests

| Command | Kind | What it runs |
|---|---|---|
| `npm run lint` | Lint | ESLint (recommended rules + React's rules of hooks) on the app's code and tests |
| `node --test '.github/scripts/*.test.mjs'` | Unit | The CI report script and the nightly "has the server changed since the last build" check |
| `npm test` | Unit + component: **happy and unhappy paths** | Reminder scheduling and its Android plugin calls (permission denied, plugin errors, "Mark done" while offline), widget data, URL handling, the connect screen (timeouts, server errors, not-a-Flow-server), and the settings screen in the browser and on Android |
| `npx playwright test` | End-to-end integration: **happy paths only** | A real `flow_calendar_server` with a fresh database, the built PWA served from another origin (so CORS is real), and Chromium in desktop and Pixel 7 layouts: connect, sign in, create and complete tasks, share target, switch servers, sign out (the old session is refused), a Home Assistant token created in Settings (accepted for captures, refused elsewhere, dead once revoked), text shared while signed out reaching the inbox exactly once after signing in, a thought saved while the server is unreachable shown as waiting and then sent once, day shape and day types, Today (`today.spec.js`: it opens first, "could I take time off?" changes nothing, a block that may still move says why it is there, extra hours taken and removed), and taking things back (`undo.spec.js`, a server from 6a on, run in a zone where it is just past noon so that "tonight" is always ahead: a task deleted and taken back from the undo line, recent changes and an undo from there, "Plan the rest of today again" and its undo giving back the plan of before, the "Reset my day" shortcut acting once, "undo that" said to Flow, and "Take it" for tonight in its yes, yes-but and no-anyway forms). With `E2E_OLD_SERVER_DIR` naming a checkout of an older server (with its dependencies installed) the same build also runs against it: a server from before P4 (for example `2b206a4`) for the day-shape pair, one from P4 (`d032015`) for the Today pair (it opens on the calendar, with no Today tab and no control of P5 left dead), one from P5 (the `feat/freedom` branch) for the 6a pair (no undo line, no Changes in Settings, no reset link and no Take it, and marking done still works); one from 7a (the `feat/nudges` branch) for the 7b pair in `reach.spec.js` (no "When Flow is closed" fold and no brief); one from Phase 11 (`8abd3f5`) for the 12a pair in `travel.spec.js` (no Where, no "as last time", no Navigate, no Ways there, the event form sending what it sent, and no request to `/api/places`); one from 12a (`1e06939`) for the 12b pair in `signals.spec.js` (no list of what Flow knows, no line on Today, the day started by the button as before, and no request to `/api/signals`); Phase 13 changes no file of the page and adds no route; its case in `nudges.spec.js` starts a server of its own pinned to a Monday at 9:15:30 AM UTC, hours open all day, makes an hour due 11:30 AM and an hour due 12:30 PM through the routes, and waits for the server's own pass to say the first one's last call for the planner's own moment (level 3, at once, as the plan keeps the second where it is); the bell list shows it with **Start** first, and **Start** begins the session and leaves the row without buttons. Its pair runs the same against a server from 12b (`944651f`): no last call is said while that server's own moment is an hour away, and the page asks for nothing the server lacks; given as `E2E_OLD_SERVER_DIR`, every other pair above skips itself, as none needs a server that new; a pair whose server is not older than it needs skips itself. `travel.spec.js` (12a) starts a server of its own at a pinned instant per test, writes imported events into its database as a sync leaves them (there is no feed), and covers a way given once and had by the next event at the place, **Add the way there** and **None needed**, a different number and **Use … for every event** with its undo, **Clear** and the switch in Settings, **Where** on an event made in Flow with its undo, and **Navigate** as a `geo:` link on the phone layout only; that a real phone hands it to a maps app is not shown by it. `signals.spec.js` (12b) starts a server of its own at a pinned morning per test, day shape on, and posts readings as a token of the scope `signals`, the way the documented Home Assistant automation would send them (the automation itself is not run, and no phone or Home Assistant is involved): bed and computer within minutes start the day with nothing tapped and nothing sounded, Today saying so once with **Undo**; **Undo** brings **Start my day** back and the same two readings again start nothing; the phone alone, with both its keys, starts nothing; a day started by readings at 7:42 becomes the owner's when the shortcut starts it at 9:10, and the line goes; Settings lists what Flow knows, **That's wrong** marks a line and **Clear** empties the list and the block goes; with no reading Settings shows nothing new. The older page against the newer server is the server's own `signals-compat.test.js`. `reach.spec.js` (7b, desktop only) runs the server repository's own fake Home Assistant (`server/test/support/fakes.js`): the fold set up from empty to working with the test's button relayed through a notify token, a refused token, an address that does not answer, a nudge delivered once and cleared when answered in the page, no alarm on the phone while the channel is on and the alarms back when it is off, and the day in brief; the fake proves Flow, never Home Assistant The suite runs on one worker and refuses more: one server and one database serve every spec file and both projects, so a second worker's writes land in the state another test is counting on (a revision it counts requests against, a token row of the same name, a title made in the same millisecond), and a server and a browser per worker would cost memory the machines it runs on do not have. Run it as `npx playwright test`, without `--workers` |
| `cd android && ./gradlew testDebugUnitTest jacocoTestReport lintDebug` | Unit: **happy and unhappy paths** | JVM tests with Robolectric: share-sheet text and launcher shortcuts, the home-screen widget, the quick-settings tile on Android 13 and 14, plus coverage (JaCoCo) and Android lint |
| `cd android && ./gradlew connectedDebugAndroidTest` | Instrumented | Tests on a connected phone or emulator (real Intents and URIs) |

Against the Phase 13 server only the export pair runs; the fifteen 'against a server from …' cases skip (each needs a server older than Phase 13) and were last run in the phase that wrote them. `nudges.spec.js` 'the same against the older server' has not passed against any server available. Phase 14 adds `a11y.spec.js` (the keyboard alone: Today's next action, the voice dialog, Settings' jump link to Your data reached with Tab) and `export.spec.js` (**Download my data** saves a file that parses and holds no calendar password, no token's secret and not the page's session; the Android shell stand-in draws no button; against the Phase 13 server Settings has no Your data and asks for nothing it lacks), each starting server and page at a pinned Monday 9:00 UTC.

Failure handling (wrong password, offline, unreachable or wrong servers) is tested at the component level, where each failure can be forced on demand. End-to-end tests cover the flows users take when everything is working. The shared UI's own component tests live in the server repo's [`web/test`](https://github.com/shreyasajj/flow-calander/tree/master/web/test).

Every PR gets a **CI report comment**, updated on each push, with every check, lint results, test counts per suite, and coverage of the files each unit suite owns and overall (across all of the app's source files, with a per-file breakdown).

**Coverage.** CI requires 100% line, statement, function and branch coverage of the app's own code, and the report fails the PR below that. Code that no test can reach is deleted rather than excluded. There are two gates:

- **Unit tests own the pure-logic files** listed as `scope` in `.github/ci-report.json` (`native.js`, `oidc.js`, `reminders.js`, `today.js`, `upcoming.js`, and all of the Android Java for the JVM tests) and must cover them 100% by themselves. A new pure module goes on that list.
- **All suites together** must cover every source file 100%. The report's Tests table shows, for the other suites, how much code each reaches on its own; a partial number there is expected.

- **JavaScript (`src/`):** `npx vitest run --coverage` measures the unit and component tests in one run; `npx vitest run test/unit --coverage` measures the unit tests alone.
- **Android Java:** `cd android && ./gradlew testDebugUnitTest jacocoTestReport` writes `app/build/reports/jacoco/jacocoTestReport/`.
- **End-to-end tests aren't measured.** Chromium drops a page's coverage once the test navigates away, and the production bundle doesn't line up with the test build. Code they reach still needs a unit or component test.

## CI/CD

- **CI on every PR** (all required for `master`):
  - `lint` (ESLint), `test`, `e2e` and `android` (Android lint, JVM tests, APK build)
  - `report`: the PR report and its 100% coverage gate
  - `audit` (npm audit) and `dependency-review`
  - `codeql` for JavaScript, Java/Kotlin and workflow files; fails on open high or critical alerts
- CI checks out `flow_calendar_server` next to the app. A nightly CI run catches breakage caused by server-side UI changes.
- **Build when the server changes:** the nightly CI run, once every required job has passed against the server's `master`, compares that server commit with the `flow-server:` line of the latest release and, when they differ (or the line is missing), starts a build from exactly that commit. So a server merge reaches the phone within a day without a push here. (`.github/scripts/server-changed.mjs`, tested by the `lint` job.)
- **Build on every merge to `master`:** a [GitHub Release](https://github.com/shreyasajj/flow-calendar-app/releases) `v1.0.N` with the APK (`flow-android.apk`), a zip of the PWA (`flow-pwa.zip`) and install steps. The notes end with `flow-build: N` (the APK's version code, which the installed app compares with its own, whatever the tag looks like) and `flow-server: <commit>` (the server commit compiled in). A build can be started by hand from any server ref (`server_ref`). The APK is release-signed if the `FLOW_KEYSTORE_BASE64`, `FLOW_KEYSTORE_PASSWORD`, `FLOW_KEY_ALIAS` and `FLOW_KEY_PASSWORD` secrets are set, and debug-signed otherwise.
- **Emulator tests** (`android-device.yml`) run the instrumented tests on an Android emulator. This isn't a required check because emulators are slow to start.
- **Dependabot** (npm, Gradle, Actions): PRs that pass CI are merged automatically, followed by a build. **Auto-fix** runs nightly: it opens `npm audit fix` PRs, and fixes CodeQL alerts with Claude when the `ANTHROPIC_API_KEY` secret is set.

### Changing the app id or name

`appId` / `appName` in `capacitor.config.json`, `applicationId` in `android/app/build.gradle`,
and `android/app/src/main/res/values/strings.xml`.
