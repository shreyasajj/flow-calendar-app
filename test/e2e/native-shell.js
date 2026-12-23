// A stand-in for the Android shell, for end-to-end tests of what the page hands the native side. It
// is installed before the page loads: Capacitor then sees an Android bridge and routes each plugin
// call to this script instead of Java. Local notifications are kept in a list the test reads
// (`alarms(page)`), and a test can tap a notification's button (`tap(page, actionId, notification, inputValue)`)
// as Android would. The widget, the launcher and the updater answer as a phone with nothing to say.
// It proves what the page asks of the phone; whether Android then rings is the device checklist's.

/** The plugins the app calls and their methods (a method missing here would throw "not implemented"). */
const PLUGINS = {
  LocalNotifications: ['checkPermissions', 'requestPermissions', 'getPending', 'cancel', 'schedule', 'createChannel', 'registerActionTypes', 'removeDeliveredNotificationsById', 'addListener', 'removeListener'],
  App: ['addListener', 'removeListener', 'getLaunchUrl', 'minimizeApp', 'getInfo'],
  SpeechRecognition: ['available', 'checkPermissions', 'requestPermissions', 'removeAllListeners', 'addListener', 'removeListener', 'start', 'stop'],
  FlowIntent: ['getPending', 'addListener', 'removeListener'],
  FlowWidget: ['update'],
  FlowUpdater: ['canInstall', 'install', 'openUrl', 'openInstallSettings', 'addListener', 'removeListener'],
};

function shell(plugins) {
  const pending = new Map(); // id → the notification, as scheduled
  const listeners = {}; // "Plugin:event" → callback
  const log = [];
  let callbacks = 0;
  const answers = {
    'LocalNotifications.checkPermissions': () => ({ display: 'granted' }),
    'LocalNotifications.requestPermissions': () => ({ display: 'granted' }),
    'LocalNotifications.getPending': () => ({ notifications: [...pending.values()].filter((n) => n.schedule) }),
    'LocalNotifications.schedule': ({ notifications }) => {
      for (const n of notifications) pending.set(n.id, n);
      return { notifications: notifications.map((n) => ({ id: n.id })) };
    },
    'LocalNotifications.cancel': ({ notifications }) => {
      for (const n of notifications) pending.delete(n.id);
      return {};
    },
    'App.getInfo': () => ({ name: '0.0.0-e2e', build: '0' }),
    'FlowUpdater.canInstall': () => ({ allowed: false }),
    'SpeechRecognition.available': () => ({ available: false }),
  };
  window.androidBridge = { postMessage() {} };
  window.Capacitor = {
    PluginHeaders: Object.entries(plugins).map(([name, methods]) => ({
      name, methods: methods.map((m) => ({ name: m, rtype: m === 'addListener' ? 'callback' : 'promise' })),
    })),
    nativePromise: async (plugin, method, options = {}) => {
      log.push({ plugin, method, options: JSON.parse(JSON.stringify(options ?? {})) });
      return answers[`${plugin}.${method}`]?.(options) ?? {};
    },
    nativeCallback: (plugin, method, options, callback) => {
      listeners[`${plugin}:${options.eventName}`] = callback;
      callbacks += 1;
      return String(callbacks);
    },
  };
  // Dates do not cross into the page's JSON: a scheduled time is read back as epoch milliseconds.
  window.__native = {
    log,
    alarms: () => [...pending.values()].map((n) => ({ ...n, at: n.schedule?.at ? new Date(n.schedule.at).getTime() : null })),
    tap: (actionId, notification, inputValue) => listeners['LocalNotifications:localNotificationActionPerformed']?.({ actionId, notification, ...(inputValue === undefined ? {} : { inputValue }) }),
  };
}

/** Make the next pages of `page` load as the Android app. Requests to GitHub (the updater) never leave. */
export async function installNativeShell(page) {
  await page.route('https://api.github.com/**', (route) => route.abort());
  await page.addInitScript(shell, PLUGINS);
}

/** What the page has set on the phone now: [{ id, title, body, channelId, actionTypeId, at, extra, … }]. */
export const alarms = (page) => page.evaluate(() => window.__native.alarms());

/**
 * Tap a button of a notification, as Android does; `inputValue`, the words typed in a button that
 * takes text (8a's Note). Resolves once the page has handled it.
 */
export const tap = (page, actionId, notification, inputValue) => page.evaluate(([a, n, v]) => window.__native.tap(a, n, v ?? undefined), [actionId, notification, inputValue ?? null]);
