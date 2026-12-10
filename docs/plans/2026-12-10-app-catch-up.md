# App catch-up: the phone keeps P1–P3's promises itself — Implementation Plan

> Execute task by task, in the order given under "Task order and independence". Steps use checkbox (`- [ ]`) syntax for tracking. Every task is test-first and ends as one conventional commit with all suites green.

**Goal:** A thought shared or spoken on the phone is stored on the phone at once and delivered without Flow being opened. The widget and reminders stay current while Flow is closed and say so when they could not. One-tap actions do not open the app. A server release reaches the phone by itself.

**Why:** The audit in the server repository, `flow_calendar_server/docs/APP.md` (findings F1–F13), shows that every native surface works by starting the WebView and that nothing native can reach the server. Read that document first; this plan implements its rows for P1, P2 and P3.

**Architecture:** Four small native pieces, all Java, all without new dependencies: a copy of the session the phone can read (`FlowSession`), an outbox delivered by a system-scheduled job (`CaptureOutbox`, `ActionOutbox`, `DeliveryJobService`), a plan cache refreshed by a second job (`PlanCache`, `PlanSyncJobService`), and one HTTP client for the handful of endpoints these use (`FlowApi`). On top of them: a share activity with no screen, a small quick-capture sheet, native reminder alarms with receiver buttons, and a status line on the widget. The Capacitor page remains the only place with screens for reviewing, editing and settings.

**Tech stack:** as today. JavaScript: React 19, Vite, Vitest, React Testing Library, Playwright. Android: Java, platform APIs only (`HttpURLConnection`, `JobScheduler`, `AlarmManager`, `SpeechRecognizer`, `MediaRecorder`, `org.json`), Robolectric and JaCoCo for tests. **No new npm or Gradle dependency.** `JobScheduler` is used directly instead of WorkManager: with `minSdk 26` WorkManager is a wrapper around the same system service, and it would add a library, a database and an initialiser for two jobs. If a third job with chained work ever appears, revisit.

**Design references:** `flow_calendar_server/docs/APP.md`; `docs/API.md` §1.1, §1.4, §1.5, §2, §3, §4; `docs/ROADMAP.md` P1–P3; `docs/ARCHITECTURE.md` §8.2, §9. Requirement rows: R-05-06 to R-05-09, R-32-12, R-29-12, R-25-02, R-32-14, R-32-15, R-24-06, R-24-07, R-24-09, R-32-10, R-23-10; scenarios S-13, S-14, S-15, S-19, S-24.

## Global constraints

- **Prerequisites.** `feat/session-tokens` is merged to this repository's `master`. The server's P1 and P2 are on the server's `master`: this repository's CI compiles the server's `master` (`SERVER_REF` in `.github/workflows/ci.yml`), and tasks 5 onwards import from `@flow/capture.js`, which exists only from P1. If the server branches are not merged yet, the pull request sets `SERVER_REF` to the server branch in its own first commit and reverts it in its last; it must not be merged with the override.
- **Branch** `feat/app-catch-up` off `master`. One pull request per group (see "Task order"), each releasable by itself.
- Conventional commit messages (`feat:`, `fix:`, `refactor:`, `test:`, `docs:`, `ci:`). No tool or assistant attribution in commits, pull requests, code or docs, and no `Co-Authored-By` or "Generated with" lines.
- Test first: write the listed tests, run them, see them fail for the stated reason, then implement.
- **Coverage stays at 100%** on both gates of `.github/ci-report.json`: the unit suite alone covers the files in its `scope`, and all suites together cover every file under `src/` and every Java class. A new pure JavaScript module is added to `scope` in the task that creates it. No ignore comments; code no test can reach is deleted.
- **Test levels**, named per task:
  - **Unit** (`test/unit`, Vitest): pure logic and plugin glue with every Capacitor plugin faked, as `test/unit/native-bridge.test.js` does. Unhappy paths live here.
  - **Component** (`test/components`, React Testing Library): what is rendered.
  - **Android JVM** (`android/app/src/test`, Robolectric): all Java, happy and unhappy paths; a fake Flow server is the JDK's own `com.sun.net.httpserver.HttpServer` on a free local port (no new test dependency). If Robolectric's class loader does not expose it, run the HTTP tests with plain JUnit (no Robolectric runner) and keep `FlowApi` free of Android classes so that works.
  - **Android instrumented** (`android/app/src/androidTest`): only where a real intent, receiver or job registration is the point.
  - **End-to-end** (`test/e2e`, Playwright against the real server): the browser has no native layer, so for native tasks this level is a **contract test**: the exact requests the Java client sends, replayed with Playwright's `request` against the real server. The request shapes live once, in `test/fixtures/native-requests.json`, read by both the Java tests and the Playwright tests, so the two cannot drift.
  - Where a level does not fit a task, the task says so in one line.
- **No JDK on the development machine.** Java cannot be compiled or tested locally. For every task that touches `android/`: write the tests and the code, push the branch, and treat the task as done only when the CI `android` job (Android lint with `abortOnError`, Robolectric tests, JaCoCo) and the `report` job are green; `gh run watch` shows the result. The `Android device tests` workflow runs the instrumented tests on an emulator for any change under `android/`. What only a real phone shows is in the "Device checklist" and stays unverified until the owner has run it. (Installing a JDK 21 locally would shorten the loop; that is the owner's choice and nothing here depends on it.)
- **Older servers keep working.** A native surface uses a new endpoint only when the page has told it the server has it; otherwise, and on a `404`, it does what it does today (opens the dialog). Each such fallback has a test.
- **Nothing is lost.** Once words have been heard or received, only an explicit **Discard** by the owner or delivery to the server removes them from the phone. A reply counts as delivery only when it is JSON with `capture.id` (a captive portal answers `200` with a web page).
- **The visible surface stays small.** This plan adds: one status line on the widget, one small capture sheet, one row in Settings that appears only when something is waiting. No new setting.
- The token is never logged, never put in a notification, never in an intent extra.

Commands: `UNIT` = `npx vitest run test/unit`; `ALL` = `npx vitest run --coverage`; `LINT` = `npm run lint`; `E2E` = `npx playwright test` (needs the sibling server checkout); `CI-ANDROID` = the pushed branch's `android` and `report` jobs green.

## Decisions this plan takes, for the owner to confirm or overturn

1. **Share saves without a review.** "Add to Flow" stores the text and returns to the app the owner was in. The dialog with the text prefilled is no longer shown (it still is on a server without the inbox). The inbox is where a wrong share is deleted.
2. **Quick capture saves after three seconds unless Discard is tapped.** Speaking is the commitment; there is no Save button to find.
3. **Quick capture works on the lock screen, write-only.** Anyone holding the phone can add a thought; nobody can read anything. No setting.
4. **Native code uses the session token**, not a separate device token (see `APP.md` §6 for when to reconsider).
5. **Reminders move from the notification plugin to native alarms** so that their buttons work without opening Flow and they can be refreshed in the background. The plugin stays installed for the permission prompt and to cancel what it had scheduled; it is removed in P14.
6. **Task 9 (recording for Whisper) is built only if the owner's server has Whisper configured.** Without it, a Whisper server keeps today's dialog for voice and gets everything else.

## File map

| File | Status | Task |
|---|---|---|
| `src/native.js`, `src/AppSettings.jsx`, `src/reminders.js` | change | 1, 3, 5, 11, 12 |
| `src/updates.js`, `.github/workflows/release.yml`, `.github/workflows/ci.yml`, `.github/scripts/server-changed.mjs` (+ `.test.mjs`) | change / new | 2 |
| `src/session.js`, `src/outbox.js` | new | 3, 5 |
| `src/upcoming.js`, `test/unit/upcoming.test.js` | deleted | 12 |
| `android/…/FlowSession.java`, `SessionPlugin.java` | new | 3 |
| `android/…/FlowApi.java`, `CaptureOutbox.java`, `Delivery.java`, `DeliveryJobService.java`, `CapturePlugin.java` | new | 4 |
| `android/…/OutboxNotice.java` | new | 5 |
| `android/…/ShareCaptureActivity.java`; `FlowIntentPlugin.java` (shared-text helper) | new / change | 6 |
| `android/…/QuickCaptureActivity.java`, `Dictation.java`, `res/layout/activity_quick_capture.xml`; `VoiceTileService.java`, `NextUpWidget.java`, `res/xml/shortcuts.xml` | new / change | 7, 8 |
| `android/…/VoiceNote.java` | new | 9 |
| `res/layout/widget_next_up.xml`, `NextUpWidget.java`, `res/values/strings.xml` | change | 10, 14 |
| `android/…/Upcoming.java`, `PlanCache.java`; `WidgetPlugin.java` | new / change | 11 |
| `android/…/Reminders.java`, `ReminderScheduler.java`, `ReminderReceiver.java`, `ReminderActionReceiver.java`, `BootReceiver.java`, `ActionOutbox.java`, `RemindersPlugin.java` | new | 12 |
| `android/…/PlanSync.java`, `PlanSyncJobService.java` | new | 13 |
| `android/app/src/main/AndroidManifest.xml`, `MainActivity.java`, `android/app/build.gradle` (test resources only) | change | 3, 4, 6, 7, 12, 13 |
| `test/fixtures/native-requests.json`, `test/fixtures/upcoming-cases.json` | new | 4, 11 |
| `test/e2e/native-contract.spec.js` | new | 4, 8, 12, 13 |
| `.github/ci-report.json`, `README.md` | change | 3, 5, 15 |

`android/…` is `android/app/src/main/java/com/flowcalendar/app`. Java tests mirror the class names under `android/app/src/test/java/com/flowcalendar/app`.

---

## Task 1: Signing out leaves no plan or reminders on the phone (F8)

**Files:** Modify `src/reminders.js`, `src/native.js`, `src/AppSettings.jsx`; tests `test/unit/reminders-native.test.js`, `test/unit/native-bridge.test.js`, `test/components/AppSettings.native.test.jsx`, `test/components/ConnectScreen.native.test.jsx`.

**Behaviour**

- `reminders.js` gains `cancelReminders()`: cancels every pending notification, snoozes included; errors are swallowed.
- `native.js` gains `forgetPlan()`: `FlowWidget.update({ items: [] })` and `cancelReminders()`. No-op in the browser.
- `AppSettings.signOut()` and the "another server" branch of `ConnectScreen` call `forgetPlan()` before they clear storage.
- The shared UI's own **Sign out** button has no hook. It removes `flow_snapshot`; so `setupNative()` at start, and a new `CapApp` `pause` listener, call `forgetPlan()` when `flow_server_url` is set and `flow_snapshot` is absent. A session that merely expired keeps its snapshot and therefore its reminders.

**Tests**

- **Unit:** `cancelReminders cancels everything pending, snoozes included`; `…does nothing when nothing is pending`; `…swallows a plugin error`; `with no saved plan at start, the widget is emptied and reminders are cancelled`; `leaving the app after signing out in the shared UI clears them`; `a saved plan is left alone`; `in the browser forgetPlan does nothing`.
- **Component:** `switch server / sign out empties the widget and cancels reminders before forgetting the server`; `connecting to another server does the same; reconnecting to the same one does not`.
- **Android JVM / instrumented:** not applicable; no Java changes.
- **End-to-end:** not applicable; the browser has neither a widget nor reminders.

- [ ] Steps: tests fail (functions missing) → implement → `ALL`, `LINT` → commit `fix: signing out leaves no plan or reminders on the phone`.

---

## Task 2: A server change reaches the phone, and updates stop depending on the tag's shape (F1, F11)

**Files:** Modify `src/updates.js`, `.github/workflows/release.yml`, `.github/workflows/ci.yml`; create `.github/scripts/server-changed.mjs`, `.github/scripts/server-changed.test.mjs`; tests `test/unit/updates.test.js`.

**Behaviour**

- `release.yml` writes two machine-readable lines at the end of the release body: `flow-build: <versionCode>` and `flow-server: <commit of the server checkout>`. It gains a `workflow_dispatch` input `server_ref` (default `master`).
- `updates.js`: `latestRelease()` takes the build from `flow-build: N` in the release body; when the line is absent (every release so far) it falls back to `buildFromTag`. The APK's `versionCode` stays the run number, so the comparison keeps working whatever the tag looks like.
- `ci.yml`: one new job `release-when-server-changed`, only on the nightly `schedule` event, `needs` every required job, `permissions: actions: write`. It runs `server-changed.mjs`, which reads the latest release body through `gh api`, compares its `flow-server:` line with the server `master` commit the nightly run tested, and prints `true` when they differ (or the line is missing). On `true` the job runs `gh workflow run release.yml --ref master`. So a server merge reaches the phone within a day, after this repository's suites have passed against it, with no secret shared between repositories.
- Third-party actions stay pinned to a commit SHA; no new action is needed.

**Tests**

- **Unit** (`updates.test.js`): `the build number is read from the release notes`; `a release without the line falls back to the tag`; `a semantic tag with the line still updates` (`v1.4.0`, `flow-build: 57`, installed 56 → update found); `a semantic tag without the line is not an update` (documents the old failure); `a malformed line is ignored`.
- **Unit, workflow script** (`node --test`, as `ci-report.test.mjs` is run by the `lint` job): `a different server commit asks for a build`; `the same commit does not`; `a release without the line asks for a build`; `an unreadable release fails the job instead of guessing`.
- **Component:** not applicable; the update dialog is unchanged (`UpdatePrompt.test.jsx` passes unchanged).
- **Android JVM / instrumented:** not applicable.
- **End-to-end:** not applicable; GitHub is not part of the e2e environment. The first nightly run after merging is the check: it must cut exactly one build, and the next night none.

- [ ] Steps: tests fail → implement → `ALL`, `LINT`, `node --test '.github/scripts/*.test.mjs'` → commit `ci: cut a build when the shared UI changes, and read the build number from the release`.

---

## Task 3: The phone keeps its own copy of the server address and session (F9)

**Files:** Create `android/…/FlowSession.java`, `SessionPlugin.java`, `src/session.js`; modify `MainActivity.java` (register), `src/native.js`, `.github/ci-report.json` (`scope` gains `src/session.js`); tests `FlowSessionTest.java`, `SessionPluginTest.java`, `test/unit/session.test.js`, `test/unit/native-bridge.test.js`.

**Behaviour**

- `FlowSession` wraps `SharedPreferences("flow_session")` (app-private; backups are already off in the manifest): `url`, `token`, `capture` (`1`, `0` or absent = not known yet), `whisper`, `needsSignIn`. Static readers for other Java classes; `set(partial)` merges only the keys given and writes with `commit()`. Setting a different `token` or `url` clears `needsSignIn`. `markSignInNeeded()` is called by `FlowApi` users on a `401`.
- Plugin `FlowSession`: `set({ url?, token?, capture?, whisper? })`, `get()` → `{ url, signedIn, needsSignIn }` (never the token).
- `src/session.js`: `mirrorSession(data?)` reads `flow_server_url` and `flow_token` from `localStorage`; with `data` (from `platform.onData`) it adds `capture: Boolean(data.captures)` and `whisper: Boolean(data.settings?.whisper?.url)`; calls the plugin; swallows errors.
- `native.js` calls it in `setupNative()` (after the sign-in deep link is handled), in `onData`, on the `flow:unauthorized` window event (token now absent), and on `pause`.
- A server without authentication has no token: native requests then send no `x-auth-token`, which is correct.

**Tests**

- **Unit:** `the address and token are copied at start`; `after a load the server's abilities are copied too` (`captures` present → `capture: true`; `null` → `false`; Whisper URL → `whisper: true`); `an expired sign-in is copied as no token`; `a missing plugin does not break start`; `nothing is called in the browser`.
- **Component:** not applicable; nothing is rendered.
- **Android JVM:** `set merges and keeps what was not mentioned`; `a new token clears "sign-in needed"`; `the same token does not`; `a new address clears it`; `get never returns the token`; `an empty store reads as not connected`.
- **Android instrumented:** not applicable; preferences behave the same under Robolectric.
- **End-to-end:** not applicable.

- [ ] Steps: tests fail → implement → `ALL`, `LINT`, `CI-ANDROID` → commit `feat(android): the phone keeps its own copy of the server address and session`.

---

## Task 4: An outbox on the phone that delivers captures by itself (F2, F4)

**Files:** Create `android/…/FlowApi.java`, `CaptureOutbox.java`, `Delivery.java`, `DeliveryJobService.java`, `CapturePlugin.java`, `test/fixtures/native-requests.json`, `test/e2e/native-contract.spec.js`; modify `AndroidManifest.xml` (the job service with `android.permission.BIND_JOB_SERVICE`, not exported), `MainActivity.java`, `android/app/build.gradle` (`sourceSets.test.resources.srcDir '../../test/fixtures'`, and the same for `androidTest`).

**Behaviour**

- **Entry:** `{ key, kind: "text", text, source, captured_at, held_until? }`. `key` is 32 hex characters from `SecureRandom`, the idempotency key for the life of the entry.
- **`CaptureOutbox`** (`SharedPreferences("flow_outbox")`, JSON, every write `commit()`, methods synchronized): `add(text, source)` trims, refuses empty text and text over 8,000 characters (returns the reason), refuses when 500 are waiting; `waiting()`, `refused()`, `remove(key)`, `refuse(key, reason)`, `takeRefused()`, `release(key)`. Entries with `held_until` in the future are skipped by delivery (task 7 uses this); one older than ten seconds counts as released.
- **`FlowApi`**: plain `HttpURLConnection`, 10-second connect and read timeouts, no Android classes. `postCapture(entry)` sends exactly the `capture` shape in the fixture: `POST <url>/api/capture`, headers `Content-Type: application/json`, `x-auth-token` (when a token is held), `Idempotency-Key`, body `{ text, source, idempotency_key, captured_at, wait_ms: 0 }`. Outcome:

  | Reply | Outcome |
  |---|---|
  | `200` or `201` with JSON containing `capture.id` | `DELIVERED` |
  | `200`/`201` with anything else (a captive portal, a proxy page) | `LATER` |
  | `400` whose `fields` names only `captured_at` | retried once without `captured_at` (a clock far off), as `web/src/capture.js` does |
  | Other `400`, `413` | `REFUSED` with the server's `error` |
  | `401` | `SIGN_IN` |
  | `404`, `405` | `UNSUPPORTED` (a server older than the inbox) |
  | Anything else, a timeout, no connection | `LATER` |

- **`Delivery.run(context)`**: nothing to do without an address. Oldest first; `DELIVERED` → remove; `REFUSED` → move to the refused list; `SIGN_IN` → `FlowSession.markSignInNeeded()`, stop; `UNSUPPORTED` → `FlowSession.set(capture=false)`, stop; `LATER` → stop. Returns whether anything is still waiting and worth retrying. Notifies `CapturePlugin` (if the page is alive) with event `delivered` and asks the widget to redraw.
- **`DeliveryJobService`** (job id 1): any network required, persisted across reboots, exponential backoff from 30 seconds. `onStartJob` runs `Delivery.run` on a single background thread and reports `jobFinished(params, stillWaiting)`. `Delivery.kick(context)` tries once immediately on that thread and schedules the job if something remains.
- **Plugin `FlowCapture`:** `enqueue({ entries: [{ key, text, source, queued_at }] })` (keeps the page's key and time; an existing key is ignored) → `{ accepted: [keys] }` and kicks delivery; `status()` → `{ waiting, refused, needsSignIn, supported }`; `takeRefused()` → `{ entries }`; `flush()`.

**Tests**

- **Unit / component:** not applicable; no JavaScript changes in this task.
- **Android JVM:**
  - `CaptureOutboxTest`: `what is added survives a new instance`; `empty and over-long text are refused with the reason`; `the 501st is refused`; `a held entry is skipped until released, and counts as released after ten seconds`; `a key already present is not added twice`; `corrupt storage reads as empty and is not overwritten until something is added`.
  - `FlowApiTest` (fake server): one case per row of the outcome table, including `a web page answering 200 is not a delivery`; `the request is exactly the fixture's` (method, path, the three headers, the five body fields); `without a token no auth header is sent`; `a trailing slash in the address does not double`.
  - `DeliveryTest`: `everything waiting is delivered oldest first`; `a refused capture is set aside and the rest go`; `a 401 marks sign-in needed and keeps everything`; `an older server keeps everything and is remembered`; `no network keeps everything and asks to be run again`; `a second run after a lost reply sends the same key` (the fake answers `duplicate: true`; one entry removed).
  - `DeliveryJobServiceTest` (Robolectric's job scheduler shadow): `kick schedules a persisted job that needs a network`; `the job reports "again" while something waits`; `nothing waiting schedules nothing`.
  - `CapturePluginTest`: `enqueue keeps the page's key and time`; `status counts`; `takeRefused empties the list`.
- **Android instrumented:** `DeliveryJobRegistrationTest`: on a real device the job is accepted by the system scheduler (the manifest entry and permission are right).
- **End-to-end** (`native-contract.spec.js`, real server): `the phone's capture request is accepted` (the fixture's request with a real session token → `201`, `capture.id` present, source and `created_at` as sent); `delivering it again creates nothing` (same key and text → `200`, `duplicate: true`, one capture in `GET /api/captures`); `a capture with a clock a year and a day off is accepted on the second try without the time`; `without a session it is 401`.

- [ ] Steps: tests fail → implement → `CI-ANDROID`, `E2E` → commit `feat(android): an outbox on the phone that delivers captures by itself`.

---

## Task 5: What waits in the app is handed to the phone's outbox, and can be seen (F4, F5)

**Files:** Create `src/outbox.js`, `android/…/OutboxNotice.java`; modify `src/native.js`, `src/AppSettings.jsx`, `.github/ci-report.json` (`scope` gains `src/outbox.js`); tests `test/unit/outbox.test.js`, `test/unit/native-bridge.test.js`, `test/components/AppSettings.native.test.jsx`, `OutboxNoticeTest.java`.

**Behaviour**

- `outbox.js`:
  - `handOver()`: reads the shared UI's device queue (`QUEUE_KEY` from `@flow/capture.js`), calls `FlowCapture.enqueue`, then removes from the queue exactly the keys the plugin accepted. Any failure leaves the queue as it is, and the shared UI's own sending keeps working as today.
  - `collectRefused()`: `FlowCapture.takeRefused()` → appended to `UNSENT_KEY` (skipping keys already there), so the Inbox's existing "Not sent" list shows them with Copy and Discard.
  - `outboxStatus()`: the plugin's `status()`, or `{ waiting: 0 }` when it fails.
- `native.js`: `handOver()` and `collectRefused()` in `setupNative()` before the page renders, in `onData`, and on `pause` (the moment that matters: said offline, then the app is left). Plugin event `delivered` → `window.dispatchEvent(new Event('flow:refresh'))`.
- `AppSettings.jsx` (Android only): a section **📥 On this phone**, rendered only when `waiting > 0`: "2 thoughts are waiting to be sent." with **Send now** (`flush()`, then re-read). When sign-in is needed: "…They will be sent after you sign in." When the server is older than the inbox: "…This server cannot take them yet. They stay on this phone."
- `OutboxNotice`: when delivery ends in `SIGN_IN` with at least one entry waiting, one notification on a new low-importance channel `flow-status`: "Flow is signed out on this phone" / "2 thoughts are waiting. Open Flow to sign in." It opens the app, is posted once per sign-in-needed period, never repeats, and is cancelled when the outbox empties or the token changes. Without notification permission nothing is posted (the widget line of task 10 still says it).

**Tests**

- **Unit:** `the page's queue is handed over and emptied`; `only what the phone accepted leaves the page's queue`; `a failing plugin leaves the queue untouched`; `refused captures appear in the "Not sent" list once`; `hand-over runs at start, after each load and on leaving the app`; `a delivery in the background reloads the open page`.
- **Component:** `nothing is shown when nothing waits`; `the count is shown and "Send now" sends`; `signed out says so`; `an older server says so`; `the section is absent in the browser`.
- **Android JVM:** `a notice is posted once when sign-in is needed and something waits`; `nothing waiting posts nothing`; `it is withdrawn when the token changes`; `without permission nothing is posted and nothing throws`.
- **Android instrumented:** not applicable.
- **End-to-end:** not applicable to the hand-over (no plugin in a browser); the existing e2e suite passes unchanged, which shows the shared UI's own queue still works where there is no phone.

- [ ] Steps: tests fail → implement → `ALL`, `LINT`, `CI-ANDROID` → commit `feat: what waits in the app is handed to the phone's outbox, and can be seen`.

---

## Task 6: Share → Flow saves at once and returns you to what you were doing (F2, F10)

**Files:** Create `android/…/ShareCaptureActivity.java`; modify `AndroidManifest.xml` (the `SEND text/plain` filter and its label move from `MainActivity` to the new activity, theme `@android:style/Theme.NoDisplay`, `excludeFromRecents`, `noHistory`), `FlowIntentPlugin.java` (the subject-and-text joining becomes a static `sharedText(Intent)` both use); tests `ShareCaptureActivityTest.java`, `FlowIntentPluginTest.java` (JVM and instrumented).

**Behaviour**

1. Build the text as today: subject, " — ", text; nothing usable → finish silently.
2. If `FlowSession.capture` is `0` (a server older than the inbox) or not known yet (never loaded since this build was installed): start `MainActivity` with the same intent, which opens the dialog prefilled exactly as today. Finish.
3. Otherwise `CaptureOutbox.add(text, "share")`, `Delivery.kick`, one toast, finish. The owner is back in the app they shared from; Flow never comes to the front.
   - Stored: "Saved to Flow".
   - No server connected, or no network: "Saved on this phone. Flow will send it when it can reach your server."
   - Sign-in needed: "Saved on this phone. Sign in to Flow to send it."
   - Refused locally (over 8,000 characters, outbox full): the reason, and `MainActivity` is opened with the text so it is not lost.

**Tests**

- **Unit / component:** not applicable; no JavaScript changes (the existing `a share launch opens voice with the text` stays, it is the fallback path).
- **Android JVM:** `shared text is stored with source share and nothing is opened`; `subject and text are joined as before`; `an empty share stores nothing`; `a server without the inbox gets the dialog as before`; `before the first load the dialog is used`; `with no server connected the text is still kept`; `too long: the app opens with the text and nothing is dropped`; one case per toast wording.
- **Android instrumented:** `a real SEND intent resolves to the share activity and leaves an entry in the outbox`.
- **End-to-end:** covered by task 4's contract test with `source: "share"` (add the case `a shared text is stored with its source`); the existing PWA share-target case passes unchanged.

- [ ] Steps: tests fail → implement → `CI-ANDROID`, emulator workflow → commit `feat(android): sharing to Flow saves at once and returns to the other app`.

---

## Task 7: One tap to say or type a thought without opening Flow (F12, F10)

**Files:** Create `android/…/QuickCaptureActivity.java`, `Dictation.java` (interface plus the platform implementation over `android.speech.SpeechRecognizer`), `res/layout/activity_quick_capture.xml`, a dialog theme in `res/values/styles.xml`, strings; modify `AndroidManifest.xml`, `VoiceTileService.java`, `NextUpWidget.java` (microphone), `res/xml/shortcuts.xml` (voice shortcut) so all three start `QuickCaptureActivity`; tests `QuickCaptureActivityTest.java`, `DictationTest.java`, updated `VoiceTileServiceTest.java`, `NextUpWidgetRenderTest.java`.

**Behaviour**

- **Which door.** `QuickCaptureActivity` is the single target. If the inbox is not known to exist (`capture` not `1`), or the server uses Whisper and task 9 is not built, it forwards to `MainActivity` with `flow-action://voice` (today's dialog) and finishes.
- **The sheet.** A small card at the bottom of the screen over whatever was there, also over the lock screen (`setShowWhenLocked(true)`, `setTurnScreenOn(true)`). Contents: the words as they are heard; a microphone state line; a text field; **Discard**.
- **Listening starts at once** when the microphone permission is granted and a recogniser exists. On Android 12+ the on-device recogniser is preferred when available, so it works with no network; otherwise the default one. Language: the phone's.
- **When speech ends** with words: `CaptureOutbox.add(text, "voice")` immediately with `held_until = now + 3 s`, and the sheet shows the text with "Saving…". After three seconds: `release`, `Delivery.kick`, "Saved", close. **Discard** removes the entry. Tapping the text stops the countdown and makes it editable; **Save** then replaces the entry's text and releases it. Back, a tap outside, the screen turning off or the process dying during the countdown all leave the entry to be sent: once heard, only Discard throws words away.
- **Nothing heard:** "Didn't catch that" with the microphone to try again and the keyboard to type.
- **No microphone permission:** unlocked → the system prompt, then listen; locked → the text field and "Open Flow once to allow the microphone".
- **No recogniser, or it fails:** the text field with the same explanations `explainSpeechError` gives in `src/native.js` (ported as strings), and **Save**.
- **Locked:** nothing from the server is ever shown; confirmations are "Saved" only.
- The wording of "Saved" follows task 6 (on this phone / sign in).
- Source: `voice` for recognised words (also when edited afterwards), `app` for text that was only typed.

**Tests**

- **Unit / component:** not applicable; no JavaScript changes (`a voice launch without text opens voice empty` stays for the fallback).
- **Android JVM** (a fake `Dictation` injected): `it listens as soon as it opens`; `heard words are stored at once, held, and released after three seconds`; `Discard removes them`; `closing during the countdown keeps them`; `editing replaces the text before it is released`; `silence offers to try again or type`; `typed text is saved with source app`; `without permission and locked it offers typing only`; `without a recogniser it offers typing with the reason`; `a server without the inbox opens the old dialog`; `a Whisper server opens the old dialog`; `locked: the confirmation is the plain word`; tile and widget: `the tile opens quick capture and collapses the shade` (API 33 and 34 paths, as today), `the widget microphone opens quick capture`. `DictationTest`: `the on-device recogniser is used when there is one`; `partial and final results are passed on`; `each recogniser error becomes the matching explanation`.
- **Android instrumented:** `the activity starts from flow-action://voice and from the tile's intent`.
- **End-to-end:** task 4's contract test gains `a spoken thought is stored with source voice`.

- [ ] Steps: tests fail → implement → `CI-ANDROID`, emulator workflow → commit `feat(android): one tap to say or type a thought without opening Flow`.

---

## Task 8: Quick capture answers "what's next" when the phone is unlocked (P2)

**Files:** Modify `FlowApi.java` (`say`), `QuickCaptureActivity.java`, `test/fixtures/native-requests.json`, `test/e2e/native-contract.spec.js`; tests `FlowApiTest.java`, `QuickCaptureActivityTest.java`.

**Behaviour**

- Only when unlocked, a server address is set and sign-in is not needed. After the three-second hold (or **Save**), instead of leaving the entry to the job, the sheet calls `POST /api/say` with the entry's key: `{ text, source, device: "phone", idempotency_key, wait_ms: 4000 }`, client timeout 8 seconds, and shows "Asking Flow…".
- Reply with `spoken` → the entry is removed, the sentence is shown for six seconds or until tapped, then the sheet closes. This is the server's own confirmation ("Saved. I added 1 task.") or its answer ("Next: …").
- `404` (a server with P1 only), `401`, any failure or timeout → the entry stays in the outbox and is delivered through `/api/capture` by the job with the same key; the sheet shows the "Saved on this phone" wording. If the server did receive the first request, the second is recognised as the same sentence (`docs/API.md` §1.4, §3).
- Locked → this task changes nothing: plain capture, "Saved".
- `follow_up` and `approval_required` are ignored until P9.

**Tests**

- **Unit / component:** not applicable.
- **Android JVM:** `unlocked, the server's sentence is shown and nothing stays in the outbox`; `a question is answered on the sheet`; `locked, nothing is asked and nothing from the plan is shown`; `a server without the endpoint falls back to the outbox`; `a timeout falls back to the outbox with the same key`; `signed out falls back and marks sign-in needed`; `the say request is exactly the fixture's`.
- **Android instrumented:** not applicable.
- **End-to-end:** `the phone's say request is answered with a sentence`; `"what's next" is answered without a model`; `a thought sent through say and then again through capture with the same key exists once`; `a question sent through say and then through capture with the same key creates nothing new`. The last two are the assumption this task rests on; if either fails, stop and raise it against the server rather than work around it.

- [ ] Steps: tests fail → implement → `CI-ANDROID`, `E2E` → commit `feat(android): quick capture gets Flow's own answer when the phone is unlocked`.

---

## Task 9: With Whisper set up, quick capture records and the owner's server writes it down (F3; decision 6)

**Files:** Create `android/…/VoiceNote.java`; modify `CaptureOutbox.java` (entry `kind: "audio"`, `file`), `FlowApi.java` (`transcribe`), `Delivery.java`, `QuickCaptureActivity.java`, fixture, contract spec.

**Behaviour**

- When `FlowSession.whisper` is set, the sheet records instead of recognising: `MediaRecorder`, AAC in an `.m4a` file under the app's private `files/voice/<key>.m4a`, a timer, **Stop**, at most two minutes. On stop the entry `{ kind: "audio", file, key, source: "voice", captured_at }` is in the outbox and the sheet says "Saved. Your server will write it down."
- Delivery of an audio entry: `POST /api/ai/transcribe` with `Content-Type: audio/mp4` and the file as the body → `{ text }`. The entry is rewritten as a text entry with the same key **before** the capture is posted, so a crash between the two steps repeats only the second. The file is deleted when the capture is delivered. `502` or no connection → `LATER`. Empty text → refused with "A recording from 14:05 had no words Flow could hear"; the file is deleted.
- A recording shorter than half a second is dropped at once ("Didn't catch that").
- Task 8 does not apply to recordings (the text is not known on the phone).

**Tests**

- **Unit / component:** not applicable.
- **Android JVM** (Robolectric's `MediaRecorder` shadow; fake server): `a recording is in the outbox before the sheet closes`; `it is transcribed, then captured with the same key, then deleted`; `Whisper down keeps the recording`; `a crash after transcription repeats only the capture`; `silence is set aside with the time it was recorded`; `two minutes stops by itself`; `a tap shorter than half a second stores nothing`.
- **Android instrumented:** not applicable (an emulator has no useful microphone).
- **End-to-end:** not appropriate: the e2e server has no Whisper. The transcribe request's shape is asserted in `FlowApiTest` against the fixture; the real endpoint is on the device checklist.

- [ ] Steps: tests fail → implement → `CI-ANDROID` → commit `feat(android): with Whisper set up, quick capture records and the server writes it down`.

---

## Task 10: The widget says what it knows (F5, F6)

**Files:** Modify `res/layout/widget_next_up.xml` (one `TextView` `widget_status` under the rows), `NextUpWidget.java`, `res/values/strings.xml`; `Delivery.java`, `FlowSession.java` and `WidgetPlugin.java` call `NextUpWidget.refreshAll`; tests `NextUpWidgetRenderTest.java`, `NextUpWidgetTest.java`.

**Behaviour:** one status line, hidden when there is nothing to say. The first that applies:

1. Sign-in needed: "Sign in to Flow" plus " · 2 waiting" when the outbox is not empty.
2. Outbox not empty: "2 waiting to send".
3. The plan was last stored more than two hours ago: "As of 14:05" (with the weekday when it was not today).

The empty text becomes "Nothing scheduled soon." when the data is fresh, and "Flow has not synced since Tue 14:05. Open Flow." when the list ran out because it is old. A row for something in progress shows its end: "Now – 15:30 · Deep work". Tapping anywhere but the microphone opens Flow, as today.

**Tests**

- **Unit / component / end-to-end:** not applicable; Java and layout only.
- **Android JVM:** one render test per line and per precedence (`signed out wins over waiting`, `waiting wins over age`); `fresh data shows no status`; `an in-progress row shows when it ends`; `the two empty texts`; `a delivery redraws the widget`.
- **Android instrumented:** not applicable.

- [ ] Steps: tests fail → implement → `CI-ANDROID` → commit `feat(android): the widget says what is waiting and how old its plan is`.

---

## Task 11: The plan-to-"next up" logic lives once, in Java

**Files:** Create `android/…/Upcoming.java`, `PlanCache.java`, `test/fixtures/upcoming-cases.json`; modify `WidgetPlugin.java`, `NextUpWidget.java`, `src/native.js` (`updateWidget`), `test/unit/upcoming.test.js` (reads the fixture), `test/unit/native-bridge.test.js`.

**Behaviour**

- `Upcoming.items(plan, now, until, includeEvents)` is a line-for-line port of `src/upcoming.js` (merge back-to-back chunks of one task, skip done tasks and all-day events, keep what is in progress, sort by start), and `stableId` (FNV-1a, 31 bits).
- `upcoming-cases.json` holds inputs and expected outputs. The existing Vitest file and the new JUnit test both run every case, so the two implementations cannot differ while both exist (the JavaScript one is deleted in task 12).
- `PlanCache` (`SharedPreferences("flow_plan")`): `{ tasks: [{ id, title, status }], events: [{ id, title, start_ts, end_ts, all_day }], blocks: [{ task_id, start_ts, end_ts }], issues, fetched_at }`.
- `FlowWidget.update({ plan })`: the page sends the tasks its blocks refer to, the events and the blocks of the next 48 hours, unmerged. The widget renders through `Upcoming`. The old `{ items }` form is removed (page and plugin ship in one APK).

**Tests**

- **Unit:** `upcoming.test.js` runs the fixture cases; `native-bridge`: `the next 48 hours of raw plan are pushed on each load` (replaces `pushes the next 48h to the widget…`), `widget errors are swallowed` unchanged.
- **Component / end-to-end:** not applicable.
- **Android JVM:** `UpcomingTest` runs the same fixture cases plus `stableId matches the JavaScript values` (three constants taken from the current implementation); `PlanCacheTest`: round trip, corrupt data reads as empty; `WidgetPluginTest` and `NextUpWidgetRenderTest` updated to the new payload, same visible results as today.
- **Android instrumented:** not applicable.

- [ ] Steps: tests fail → implement → `ALL`, `LINT`, `CI-ANDROID` → commit `refactor(android): the widget works out what is next from the plan itself`.

---

## Task 12: Reminders are set by the phone; Done and Snooze work without opening Flow (F7, F13)

**Files:** Create `android/…/Reminders.java`, `ReminderScheduler.java`, `ReminderReceiver.java`, `ReminderActionReceiver.java`, `BootReceiver.java`, `ActionOutbox.java`, `RemindersPlugin.java`; modify `FlowApi.java` (`send(action)`), `Delivery.java` (flushes actions after captures), `WidgetPlugin.java` (a new plan reschedules), `AndroidManifest.xml` (three receivers, not exported; `BootReceiver` on `BOOT_COMPLETED`), `MainActivity.java`, `src/reminders.js`, `src/native.js`, `src/AppSettings.jsx`; delete `src/upcoming.js` and `test/unit/upcoming.test.js` (the fixture stays for Java); fixture and contract spec.

**Behaviour**

- `Reminders.build(plan, prefs, now)`: the port of `buildReminders` (48 hours, at most 60, lead minutes, events optional, the same titles and bodies, ids from `stableId`).
- `ReminderScheduler.replace(list)`: compares with the stored list; cancels alarms that are gone or moved, sets new ones with `setExactAndAllowWhileIdle` (falling back to `setAndAllowWhileIdle` when exact alarms are not allowed), stores the list. Snoozed alarms are kept. Disabled or no notification permission → everything cancelled.
- `ReminderReceiver`: posts the notification on the existing channel id `flow-reminders` (so the owner's Android settings for it carry over). Tapping it opens Flow. Task reminders have **✓ Mark done** and **Snooze 10 min** as broadcast intents. A public version ("Flow: next block at 14:00", no title) is set for lock screens that hide content.
- `ReminderActionReceiver`:
  - **Done:** dismiss the notification; mark the task done in `PlanCache` and redraw the widget; `ActionOutbox.add({ key, method: "PATCH", path: "/api/tasks/<id>", body: { status: "done" } })`; `Delivery.kick`. No `version` is sent, so it cannot overwrite another device's edit (`docs/API.md` §4.2). Outcomes: `2xx` → removed; `404` → removed (the task is gone); `401` → sign-in needed, kept; anything else → kept for the job.
  - **Snooze:** dismiss, set one alarm ten minutes on with the same content.
- Waiting actions count in the widget's and Settings' "waiting" number.
- `BootReceiver`: re-arms alarms from the stored list (anything missed while off fires at once, as the plugin does today) and schedules the jobs.
- Plugin `FlowReminders`: `setPrefs({ enabled, minutes, events })` (reschedules from `PlanCache`), `test()`.
- `src/reminders.js` shrinks to the preferences, the permission helpers (still `LocalNotifications.checkPermissions` / `requestPermissions`) and calls to the plugin. One migration step, once (`flow_reminders_native` in `localStorage`): cancel everything the old plugin had pending.
- `forgetPlan()` of task 1 becomes: empty plan to `FlowWidget`, which cancels every alarm.

**Tests**

- **Unit:** `preferences are passed to the phone`; `turning reminders on asks for permission first`; `the old plugin's reminders are cancelled once`; `signing out clears the plan and with it every alarm`. The old scheduling and action tests are removed with the code they covered.
- **Component:** `AppSettings.native.test.jsx` cases unchanged in what they assert on screen; they now expect the plugin calls.
- **Android JVM:** `RemindersTest`: fixture-driven (lead time, the 30-second floor, the cap of 60, events off); `ReminderSchedulerTest` (alarm manager shadow): `a block that moved loses its old alarm and gets a new one`; `an unchanged plan touches nothing`; `a snooze survives a new plan`; `disabled cancels all`; `without exact alarms an inexact one is set`. `ReminderReceiverTest`: `the notification has both buttons and a safe public version`; `an event reminder has no buttons`. `ReminderActionReceiverTest`: `Done queues one field, updates the widget and starts nothing on screen`; `Done offline stays queued and is sent by the job`; `Done for a deleted task is dropped quietly`; `Done while signed out waits for sign-in`; `Snooze rings again in ten minutes`. `BootReceiverTest`: `alarms are back after a restart`.
- **Android instrumented:** `the Done broadcast is delivered to the receiver with the app not running` (real `PendingIntent`).
- **End-to-end:** contract: `Done from the phone completes the task` (the fixture's `PATCH` without a version on a task whose version is 3 → `200`, status done); `Done for an unknown task is 404`.

- [ ] Steps: tests fail → implement → `ALL`, `LINT`, `CI-ANDROID`, `E2E`, emulator workflow → commit `feat(android): reminders are set by the phone, and their buttons work without opening Flow`.

---

## Task 13: The widget and reminders refresh while Flow is closed (F6) — revision check after server P3 lands

**Files:** Create `android/…/PlanSync.java`, `PlanSyncJobService.java`; modify `FlowApi.java` (`get`), `AndroidManifest.xml`, `MainActivity.java` and `BootReceiver.java` (schedule), `Delivery.java` (ask for a sync after a delivered action); fixture and contract spec.

**Behaviour**

- `PlanSyncJobService` (job id 2): periodic, every 30 minutes with the system's flexibility, any network, persisted. Scheduled idempotently at app start and at boot. Each run first calls `Delivery.run` (so the outbox is retried at least this often), then `PlanSync.run`.
- `PlanSync.run`: nothing without an address or while sign-in is needed.
  1. `GET /api/revision`. Same number as last time and the cache is younger than six hours → stop: one small request.
  2. `404` (a server before P3) → carry on with the full fetch every run.
  3. Changed, old or unknown: `GET /api/tasks`, `/api/events`, `/api/schedule` → `PlanCache` (with `issues` counted from `schedule.issues`, absent on older servers) → widget redraw → `ReminderScheduler.replace`.
  4. `401` → sign-in needed. Any other failure → the cache is left as it is; the widget's "As of" line does the telling.
- The page's own loads keep writing the cache as before; whichever is newer wins by `fetched_at`.
- Honest limits, to be stated in the README: Android decides when the job runs; in Doze, or when Flow is rarely opened, it can be hours. A force stop ends it until Flow is opened.

**Tests**

- **Unit / component:** not applicable.
- **Android JVM:** `an unchanged revision costs one request`; `a changed revision reloads the plan, redraws the widget and moves the alarms`; `a server without the revision reloads every time`; `after six hours the plan is reloaded anyway`; `signed out does nothing but mark it`; `a failure keeps the old plan`; `the job is periodic, persisted and needs a network`; `each run also delivers what waits`; `a task removed on the server loses its alarm`.
- **Android instrumented:** `the periodic job is accepted by the system`.
- **End-to-end:** contract, skipped when `GET /api/revision` answers `404` (the server under test is older than P3): `the revision moves when a task is added and not when the plan is read`; `the three lists have the fields the phone reads` (ids, titles, status, `start_ts`, `end_ts`, `all_day`, `task_id`).

- [ ] Steps: tests fail → implement → `CI-ANDROID`, `E2E` → commit `feat(android): the widget and reminders refresh while Flow is closed`.

---

## Task 14: The widget says when something cannot meet its deadline — after server P3 lands

**Files:** Modify `NextUpWidget.java`, `PlanCache.java`, `src/native.js` (passes `schedule.issues` to the cache), strings; tests as below.

**Behaviour:** the status line of task 10 gains a fourth case, after "waiting" and before "As of": "1 task cannot meet its deadline" when `issues` contains kinds `hard_deadline_miss` or `window_too_small` (`docs/API.md` §4.1). Other kinds, unknown kinds and a server without `issues` show nothing. Tapping opens Flow, where the task shows the reasons and options.

**Tests**

- **Unit:** `the issues of each load are passed to the phone; an older server passes none`.
- **Component:** not applicable.
- **Android JVM:** `one and several late tasks are worded correctly`; `other kinds are not counted`; `waiting to send is shown first`.
- **Android instrumented:** not applicable.
- **End-to-end:** contract, skipped before P3: `a task that cannot meet its hard deadline is reported with a kind the phone counts`.

- [ ] Steps: tests fail → implement → `ALL`, `CI-ANDROID`, `E2E` → commit `feat(android): the widget says when a task cannot meet its deadline`.

---

## Task 15: Documents and release

- [ ] `README.md`: the "What the app adds" table (share saves at once; quick capture; what the widget shows; reminders' buttons; background refresh and its limits; "On this phone"); the Layout tree; the Tests table (the contract tests; the fixtures); a short "When Flow is closed" section: what still happens, that Android decides when, and that a force stop ends it until Flow is opened.
- [ ] `.github/ci-report.json`: suite notes name the new areas.
- [ ] In the server repository: update `docs/APP.md` §1 (per-surface table), mark findings fixed, and set the traceability rows named at the top of this plan (test column `A`).
- [ ] Commit `docs: what the phone now does by itself`.
- [ ] Merge; confirm the release workflow published a signed build whose notes carry `flow-build` and `flow-server`; confirm on the phone that Settings → Updates shows it.
- [ ] Run the device checklist below and record the result in the pull request.

---

## Task order and independence

| Group (one pull request each) | Tasks | Depends on | Needs CI for Java | Needs the phone to be sure |
|---|---|---|---|---|
| A. Small fixes | 1, 2 | Nothing; independent of each other and of everything else | No | 2: the first nightly build |
| B. Thoughts are safe | 3 → 4 → 5 → 6 → 7 | In that order | 3–7 | 6, 7 |
| C. The phone's own door | 8; 9 | Each needs 7; independent of each other; 9 only on decision 6 | Yes | 8, 9 |
| D. A truthful glance | 10; 11 → 12 → 13 → 14 | 10 needs 3 and 4. 11 needs nothing from B. 12 needs 4 (delivery) and 11. 13 needs 3, 11, 12. 14 needs 13 | Yes | 12, 13 |
| E. Close | 15 | All built groups | No | The checklist |

A linear order that always works: 1, 2, 3, 4, 5, 6, 7, 8, (9), 10, 11, 12, 13, 14, 15. Group D may be started in parallel with B by a second person once task 3 and task 4 are merged. Tasks marked "after server P3 lands" (13's revision check, 14) are built and tested against fakes now; their contract tests skip until the server under test has P3.

## Review focus

- **Is anything dropped?** Walk every outcome of `FlowApi` and every exit of the two new activities and ask where the words are afterwards. A `200` that is not Flow's JSON must not count as delivered. Discard is the only deliberate loss.
- **The hold in quick capture.** The entry is written before the countdown, not after; process death during the three seconds keeps it.
- **The token.** Never in logs, intents, notifications, the plugin's `get()`, or exception messages (`HttpURLConnection` errors can quote the URL; the address is fine, headers are not).
- **Lock screen.** With the keyguard up: no `/api/say`, no plan text, no permission prompt. One test per rule.
- **Older servers.** `capture` unknown or `0` → today's dialog. `/api/say` `404` → capture. `/api/revision` `404` → full fetch. No `issues` → no line.
- **Double sending.** The page's queue and the outbox must not both send an entry in normal running: hand-over removes exactly what was accepted. If both do, the key makes it harmless; the contract tests prove that against the real server.
- **Alarms.** A plan that did not change sets and cancels nothing (count the calls). A moved block never leaves its old alarm.
- **Receivers start no activity.** Android 12+ forbids it and the owner asked for it.
- **One logic.** After task 12 there is no reminder or "next up" calculation left in JavaScript; after task 11 the fixture is the specification.
- **No new dependency** in `package.json` or any `build.gradle`; no new permission in the manifest beyond what is there (`RECORD_AUDIO`, `POST_NOTIFICATIONS`, `RECEIVE_BOOT_COMPLETED`, exact alarms are already declared).
- **Android lint** is a build failure here: exported flags, pending-intent mutability, `MissingPermission` around the recogniser and recorder.
- **Wording.** Every confirmation is true at the moment it is shown: "Saved to Flow" only when stored; "on this phone" whenever it is known it cannot be sent now.

## Device checklist (owner, on the real phone; record each line in the pull request)

- [ ] Share a text from the browser with Flow force-stopped: toast, back in the browser, the capture is in the inbox marked as shared.
- [ ] Airplane mode: share, and speak from the tile. Both say "on this phone"; the widget says "2 waiting to send". Leave airplane mode and do not open Flow: both arrive. Note how long it took.
- [ ] Away from the home network with a LAN-only address: the same, arriving after returning home. Note how long.
- [ ] Locked phone: pull down the shade, tap the tile. The sheet appears over the lock screen, listens, saves, and shows nothing from the plan.
- [ ] Does the phone have an on-device recogniser (quick capture works in airplane mode by voice)? If not, typing is the offline path; note it.
- [ ] End the session (restart the server with a changed `APP_PASSWORD`, or wait for an Authelia session to end): the widget says "Sign in to Flow", a thought spoken now waits, one notice appears, and everything is sent after signing in.
- [ ] Reminder with Flow force-stopped: **Done** marks the task done on the server and Flow does not come to the front. **Snooze** rings again in ten minutes. On a paired watch, if there is one: both buttons work.
- [ ] Add a task from another device with Flow closed: note when the widget shows it.
- [ ] Leave the phone idle overnight: the morning's first reminder fires on time; the widget's "As of" line is truthful.
- [ ] Reboot: reminders still fire.
- [ ] With Whisper configured (task 9 only): record in airplane mode, reconnect, and the text is in the inbox.
- [ ] Settings → Updates shows the new build after the release.

## How this is proven to work

| Promise | Unit / component | Android JVM | Contract against the real server | Only the phone can show |
|---|---|---|---|---|
| A shared text is stored before anything else and Flow does not come to the front (F2) | – | `ShareCaptureActivityTest` | `a shared text is stored with its source` | The toast and the return to the other app |
| A thought waits through no network, a dead app, a sign-in, and is delivered once (F4, S-14, S-19) | `outbox.test.js` | `DeliveryTest`, `DeliveryJobServiceTest`, `FlowApiTest` | `the phone's capture request is accepted`, `delivering it again creates nothing` | Android running the job by itself; the delay |
| A reply that is not Flow's is not a delivery | – | `a web page answering 200 is not a delivery` | – | A real captive portal |
| What waits is visible (F5) | `AppSettings.native.test.jsx` | `NextUpWidgetRenderTest`, `OutboxNoticeTest` | – | – |
| One tap, speak, done; only Discard discards (F12) | – | `QuickCaptureActivityTest`, `DictationTest` | `a spoken thought is stored with source voice` | The real recogniser; the lock screen |
| Nothing is read out on a locked phone (R-24-06) | – | The "locked" cases of tasks 7, 8 and 12 | – | The lock screen itself |
| The phone's own "Flow, …" (P2) | – | Task 8 cases | The four `say` cases | – |
| A Whisper server's privacy choice is kept and a recording survives offline (F3) | – | Task 9 cases | – | The real endpoint and microphone |
| Native surfaces follow the session (F9) | `session.test.js` | `FlowSessionTest`, the `401` cases everywhere | `without a session it is 401` | – |
| Signing out leaves nothing behind (F8) | Task 1 cases | Task 12 `signing out…` | – | – |
| The widget is current or says how old it is (F6) | – | `PlanSync` cases, widget render cases | `the revision moves…`, `the three lists have the fields the phone reads` | When Android really runs the job |
| A moved block's old reminder does not fire (S-24, first part) | – | `ReminderSchedulerTest` | – | – |
| Done and Snooze without opening Flow; no overwrite of another device's edit (F7, S-15) | – | `ReminderActionReceiverTest` | `Done from the phone completes the task` | Flow staying in the background; the watch |
| One implementation of "what is next" | `upcoming.test.js` until task 12 | `UpcomingTest`, `RemindersTest` on the same fixture | – | – |
| A server release reaches the phone; updates survive a change of tag style (F1, F11) | `updates.test.js`, `server-changed.test.mjs` | – | – | The first nightly build; the update arriving |
| Older servers | `a missing plugin…`, fallbacks in `native-bridge` | Every "older server" case | The suite itself, run against the server's `master` and its newest branch | – |
| Coverage | Both gates of `.github/ci-report.json` at 100% | JaCoCo at 100% in the `android` job | – | – |

## Out of scope (do not add)

Anything in `APP.md` §6: the assistant role, push services, a review step for shares, a permanent capture notification, spoken answers from quick capture, widget options or extra widget buttons, offline editing, native copies of screens, location or activity collection, a watch app, kept audio, a device token. Also: the shared-UI fixes S1–S4 (they belong to the server repository and its tests); `GET /api/today` on the widget, the countdown and "Start my day" (P4, P5); Start and session notifications (P6); the server's notification list, acknowledgement verbs, escalation channels (P7); a follow-up turn or approvals in quick capture (P9); removing `@capacitor/local-notifications` (P14); any new setting.
