// Native (Android) integrations, wired into the shared UI through its
// platform hooks. Everything here is a no-op in the browser/PWA.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { SpeechRecognition } from '@capacitor-community/speech-recognition';
import { setPlatform } from '@flow/platform.js';
import { getServerUrl } from '@flow/api.js';
import { startAppLogin, finishAppLogin } from './oidc.js';
import { openExternal } from './updates.js';
import { syncReminders, listenForReminderActions, cancelReminders } from './reminders.js';
import { upcomingItems } from './upcoming.js';
import { glanceOf } from './today.js';
import { sessionPayload, dropSession } from './session.js';
import { queuedCaptures } from '@flow/capture.js';

export const isNative = Capacitor.isNativePlatform();

// Small plugins in android/app/src/main/java/com/flowcalendar/app/
const FlowIntent = registerPlugin('FlowIntent'); // share sheet, shortcuts, widget & tile buttons
const FlowWidget = registerPlugin('FlowWidget'); // home-screen "Next up" widget

/**
 * What the widget needs to know about today (`data.day` is `GET /api/day` from a server from P4 on,
 * `null` or absent before): whether the day can be started, whether it has been, and when it ends,
 * so the widget can tell that what it knows is about a day that is over. An older widget ignores it.
 */
function widgetDay(info) {
  const today = info?.days?.find((d) => d.day === info.today);
  if (!today) return { can_start: false };
  return { can_start: Boolean(info.shape?.on), started: Boolean(today.started_at), day: today.day, until: today.to };
}

/**
 * Push the next items, the day and Today's glance to the home-screen widget (it drops past items
 * itself). `today` is null with a server before P5. `session` (a server from 6b on, `can.focus`) is
 * the running focus session or null; on an older server the key is absent. A native build that does
 * not know it ignores it.
 */
function updateWidget(data) {
  const now = Date.now();
  const items = upcomingItems(data, { now, until: now + 48 * 60 * 60 * 1000 })
    .slice(0, 20)
    .map(({ title, start, end, kind }) => ({ title, start, end, kind }));
  const today = glanceOf(data.today, { queued: queuedCaptures().length });
  const session = data.today?.can?.focus === true ? { session: sessionPayload(data.today) } : {};
  return FlowWidget.update({ items, day: widgetDay(data.day), today, ...session }).catch(() => {});
}

/**
 * Take the old plan off the phone: empty the widget and cancel every reminder. Used when signing
 * out or switching server. Nothing to do in the browser.
 */
export async function forgetPlan() {
  if (!isNative) return;
  await Promise.all([FlowWidget.update({ items: [] }).catch(() => {}), cancelReminders(), dropSession()]);
}

/**
 * The shared UI's own Sign out has no hook, but it removes the saved plan. Connected to a server
 * with no saved plan means signed out (or never loaded): forget what the phone still shows. A
 * session that merely expired keeps its saved plan, and with it its reminders.
 */
function forgetPlanIfSignedOut() {
  if (localStorage.getItem('flow_server_url') && !localStorage.getItem('flow_snapshot')) forgetPlan();
}

/** Launches the shared UI acts on only when the app itself asked (platform.launch). */
const LAUNCHES = ['start-day', 'reset-day'];

/** Turn a native "open" request into URL params (at launch) the shared UI understands. */
function launchUrlFor({ modal, text }) {
  if (modal === 'voice') return `/?share=${encodeURIComponent(text || '')}`;
  if (modal === 'task') return '/?new=task';
  if (modal === 'start-day') return '/?action=start-day';
  if (modal === 'reset-day') return '/?action=reset-day';
  if (modal === 'today') return '/?view=today';
  // 9a: Remembered with its field focused; the page opens the dialog instead on an older server.
  if (modal === 'remember') return '/?do=remember';
  // Phase 11: Today with the last seven days read; the page opens Flow as it would on an older server.
  if (modal === 'week') return '/?do=week';
  return null;
}

/** Android's recognizer errors are terse; say what to do instead. Exported for tests. */
export function explainSpeechError(message = '') {
  if (/client side|not available|no recognition|recognizer busy|bind/i.test(message)) {
    return 'This phone has no working speech-recognition service (for example the Google app is disabled, or another '
      + 'app like Home Assistant is the default). Type your task instead, or set up a Whisper server under '
      + 'Settings → Local speech-to-text for fully local voice input.';
  }
  if (/network/i.test(message)) return 'Speech recognition needs a network connection on this phone. Try again or type instead.';
  if (/permission|insufficient/i.test(message)) return 'Microphone permission was denied. Allow it in Android Settings → Apps → Flow.';
  return message || 'Speech recognition failed';
}

const nativeSpeech = {
  async available() {
    try {
      const { available } = await SpeechRecognition.available();
      return available;
    } catch {
      return false;
    }
  },

  async listen({ onPartial }) {
    let { speechRecognition } = await SpeechRecognition.checkPermissions();
    if (speechRecognition !== 'granted') ({ speechRecognition } = await SpeechRecognition.requestPermissions());
    if (speechRecognition !== 'granted') throw new Error('Microphone permission was denied.');

    await SpeechRecognition.removeAllListeners();
    let latest = '';
    return new Promise((resolve, reject) => {
      const done = () => {
        SpeechRecognition.removeAllListeners();
        resolve(latest);
      };
      SpeechRecognition.addListener('partialResults', ({ matches }) => {
        if (matches?.[0]) {
          latest = matches[0];
          onPartial?.(latest);
        }
      });
      SpeechRecognition.addListener('listeningState', ({ status }) => status === 'stopped' && done());
      SpeechRecognition.start({
        language: navigator.language || 'en-US',
        maxResults: 1,
        partialResults: true,
        popup: false,
      }).catch((e) => {
        SpeechRecognition.removeAllListeners();
        // "No match" just means silence — return what we have.
        if (/no match/i.test(e.message || '')) resolve(latest);
        else reject(new Error(explainSpeechError(e.message)));
      });
    });
  },

  stop() {
    return SpeechRecognition.stop().catch(() => {});
  },
};

/** Closes the top-most modal of the shared UI, if any. */
function closeTopModal() {
  const backdrops = document.querySelectorAll('.modal-backdrop');
  const top = backdrops[backdrops.length - 1];
  if (!top) return false;
  const close = top.querySelector('.modal-header .icon-btn');
  if (close) close.click();
  return true;
}

export async function setupNative() {
  // The PWA's "Start my day" and "Reset my day" shortcuts open /?action=start-day and
  // /?action=reset-day: the app's own launch, so the shared UI may act on it (a link to the server's
  // own pages never does).
  const action = new URLSearchParams(window.location.search).get('action');
  if (!isNative && LAUNCHES.includes(action)) setPlatform({ launch: action });
  if (!isNative) return;

  setPlatform({
    speech: nativeSpeech,
    onData: (data) => {
      syncReminders(data);
      updateWidget(data);
    },
    oidcLogin: () => startAppLogin(getServerUrl(), openExternal),
    // 12a: Navigate on Today is a geo: link the phone hands to its maps app. Whether this WebView passes
    // it on was not seen on a device (no JDK here): the device checklist's first item; AJ12 if it does not.
    navigate: true,
    // 14: the page's Settings draws no "Download my data" here: a download from this WebView was never
    // seen to work, and a file of everything told to Flow does not belong in the phone's downloads.
    shell: true,
  });

  // Back from Authelia in the browser (com.flowcalendar.app://auth?code=…).
  const onAppLink = (url) => finishAppLogin(url).then(
    (signedIn) => signedIn && window.location.reload(),
    (error) => window.alert(error.message),
  );
  CapApp.addListener('appUrlOpen', ({ url }) => onAppLink(url));
  // …or launched by it, if Android closed the app meanwhile.
  try {
    const launch = await CapApp.getLaunchUrl();
    if (launch?.url) await onAppLink(launch.url);
  } catch { /* no launch URL */ }

  listenForReminderActions().catch(() => {});

  forgetPlanIfSignedOut();
  // Leaving the app is the moment a sign-out in the shared UI is acted on.
  CapApp.addListener('pause', forgetPlanIfSignedOut).catch(() => {});

  // Launched from share sheet / shortcut / widget / tile → open the right dialog.
  try {
    const pending = await FlowIntent.getPending();
    const url = pending?.modal && launchUrlFor(pending);
    if (url) window.history.replaceState(null, '', url);
    if (LAUNCHES.includes(pending?.modal)) setPlatform({ launch: pending.modal });
  } catch { /* plugin missing on this build */ }
  // …and while already running.
  // Today is a view, not a dialog: the page is asked for { view: 'today' }.
  FlowIntent.addListener('open', (detail) => {
    if (detail?.modal === 'today') window.dispatchEvent(new CustomEvent('flow:open', { detail: { view: 'today' } }));
    else if (detail?.modal) window.dispatchEvent(new CustomEvent('flow:open', { detail }));
  }).catch(() => {});

  // Android back button: close a modal first, otherwise background the app.
  CapApp.addListener('backButton', () => {
    if (!closeTopModal()) CapApp.minimizeApp();
  });
}
