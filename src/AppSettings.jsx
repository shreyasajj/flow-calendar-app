import { useEffect, useState } from 'react';
import { getServerUrl, apiUrl } from '@flow/api.js';
import { isNative, forgetPlan } from './native.js';
import { getAutoUpdate, setAutoUpdate, currentVersion, checkNow } from './updates.js';
import { getReminderPrefs, setReminderPrefs, ensureReminderPermission, sendTestReminder, syncReminders } from './reminders.js';

const LOGOUT_WAIT_MS = 3000;

/**
 * End the session on the server this device is connected to, then forget its token. Best effort,
 * for at most three seconds, and every failure is ignored (offline, or an older server without
 * sign-out), so the device forgets the token either way. Used when signing out and when switching
 * to another server.
 */
export async function endSession() {
  const token = localStorage.getItem('flow_token');
  if (token) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), LOGOUT_WAIT_MS);
    try {
      await fetch(apiUrl('/auth/logout'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-auth-token': token },
        body: '{}',
        signal: controller.signal,
      });
    } catch { /* not told; the token is forgotten below all the same */ }
    clearTimeout(timer);
  }
  localStorage.removeItem('flow_token');
}

/**
 * Forget the server and everything from it, after ending the session there (see endSession). The
 * widget and reminders are cleared first, while the old plan is still known to be the old one.
 */
export async function signOut() {
  await forgetPlan();
  await endSession();
  localStorage.removeItem('flow_snapshot');
  localStorage.removeItem('flow_server_url');
  window.location.replace('/');
}

/** The last load, as saved on this device (null before the first). */
const lastLoad = () => {
  try {
    return JSON.parse(localStorage.getItem('flow_snapshot') || 'null');
  } catch {
    return null;
  }
};

function RemindersSection({ notify }) {
  const [prefs, setPrefs] = useState(getReminderPrefs);
  // A server with nudges (7a) says what is worth a reminder and when, for every device: no minutes here.
  const [nudges] = useState(() => lastLoad()?.today?.can?.nudges === true);
  // While Home Assistant delivers (7b: the server's list says `alarms: false`), this phone sets none.
  const [delivered] = useState(() => nudges && lastLoad()?.nudges?.alarms === false);

  // The plugin can throw (e.g. notifications unavailable); treat that as blocked.
  const permitted = () => ensureReminderPermission().catch(() => false);

  const update = async (patch) => {
    const next = { ...prefs, ...patch };
    if (patch.enabled && !(await permitted())) {
      notify('Notifications are blocked — allow them in Android settings');
      return;
    }
    setPrefs(next);
    setReminderPrefs(next);
    // Re-plan reminders right away from the last data we loaded.
    const snap = lastLoad();
    if (snap) syncReminders(snap);
    notify(next.enabled ? 'Reminders updated' : 'Reminders off');
  };

  return (
    <section aria-labelledby="settings-app-reminders">
      <h2 id="settings-app-reminders" tabIndex={-1}>🔔 Reminders</h2>
      <p className="hint">
        {nudges
          ? 'A notification on this phone when Flow has something worth saying: when to leave, when owed work begins, the last moment that keeps a fixed date.'
          : 'A notification on this phone before each auto-scheduled block, so you know what to work on next.'}
      </p>
      {delivered && <p className="hint">Home Assistant delivers Flow's reminders on this phone.</p>}
      <label className="workday-toggle">
        <input type="checkbox" checked={prefs.enabled} onChange={(e) => update({ enabled: e.target.checked })} />
        Remind me before blocks
      </label>
      <label className="workday-toggle">
        <input
          type="checkbox"
          checked={prefs.events}
          disabled={!prefs.enabled}
          onChange={(e) => update({ events: e.target.checked })}
        />
        Also before calendar events
      </label>
      {!nudges && (
        <label>
          Minutes before
          <select value={prefs.minutes} disabled={!prefs.enabled} onChange={(e) => update({ minutes: Number(e.target.value) })}>
            {[0, 1, 5, 10, 15, 30].map((m) => <option key={m} value={m}>{m === 0 ? 'At start' : `${m} min`}</option>)}
          </select>
        </label>
      )}
      <div className="inline-row">
        <button
          type="button"
          className="btn"
          onClick={async () => {
            if (!(await permitted())) return notify('Notifications are blocked — allow them in Android settings');
            try {
              await sendTestReminder();
            } catch (e) {
              notify(`Couldn't send a test notification: ${e.message}`);
            }
          }}
        >
          Send test notification
        </button>
      </div>
    </section>
  );
}

function UpdatesSection({ notify }) {
  const [auto, setAuto] = useState(getAutoUpdate);
  const [version, setVersion] = useState('');
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    currentVersion().then((v) => setVersion(v.name)).catch(() => {});
  }, []);

  const toggle = (on) => {
    setAuto(on);
    setAutoUpdate(on);
  };

  const check = async () => {
    setChecking(true);
    try {
      const found = await checkNow();
      if (!found) notify('Flow is up to date');
      else if (found.reason === 'installing') notify(`Installing ${found.update.name}…`);
    } catch (e) {
      notify(`Couldn't check for updates: ${e.message}`);
    } finally {
      setChecking(false);
    }
  };

  return (
    <section aria-labelledby="settings-app-updates">
      <h2 id="settings-app-updates" tabIndex={-1}>⬆️ Updates</h2>
      <p className="hint">
        {version && <>This is Flow {version}. </>}
        Flow looks for a new release when it opens and every few hours, and only installs builds signed with the same
        key as this one.
      </p>
      <label className="workday-toggle">
        <input type="checkbox" checked={auto} onChange={(e) => toggle(e.target.checked)} />
        Install updates automatically
      </label>
      <div className="inline-row">
        <button type="button" className="btn" onClick={check} disabled={checking}>
          {checking ? 'Checking…' : 'Check for updates'}
        </button>
      </div>
    </section>
  );
}

export default function AppSettings({ notify }) {
  return (
    <>
      <section aria-labelledby="settings-app-server">
        <h2 id="settings-app-server" tabIndex={-1}>📡 Server</h2>
        <p className="hint" role="status">
          Connected to <b>{getServerUrl()}</b>
        </p>
        <div className="inline-row">
          <button type="button" className="btn" onClick={signOut}>Switch server / sign out</button>
        </div>
      </section>
      {isNative && <RemindersSection notify={notify} />}
      {isNative && <UpdatesSection notify={notify} />}
    </>
  );
}
