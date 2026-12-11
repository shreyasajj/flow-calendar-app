// Self-update for the Android app. Every master build is a GitHub release whose
// notes end with "flow-build: <build>", where <build> is the APK's versionCode;
// releases from before that line are tagged v1.0.<build>. The app
// looks for a newer release when it starts, when it comes back to the front
// and every few hours. If it may, it downloads and installs the update itself
// (the native side refuses any APK not signed with Flow's key); otherwise it
// asks the user and sends them to the release page.
import { registerPlugin } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';

export const REPO = 'shreyasajj/flow-calendar-app';
export const RELEASES_URL = `https://github.com/${REPO}/releases/latest`;
const LATEST_API = `https://api.github.com/repos/${REPO}/releases/latest`;
export const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
const SNOOZE_MS = 12 * 60 * 60 * 1000;
const AUTO_KEY = 'flow_auto_update';
const DISMISS_KEY = 'flow_update_dismissed';

const FlowUpdater = registerPlugin('FlowUpdater'); // android/…/UpdaterPlugin.java

export const getAutoUpdate = () => localStorage.getItem(AUTO_KEY) !== '0';
export const setAutoUpdate = (on) => localStorage.setItem(AUTO_KEY, on ? '1' : '0');

/** 'v1.0.12' → 12, the build number; null for anything else. */
export function buildFromTag(tag) {
  const m = /^v?\d+\.\d+\.(\d+)$/.exec(String(tag ?? ''));
  return m ? Number(m[1]) : null;
}

/** The build number from a "flow-build: N" line of the release notes; null without one. */
export function buildFromNotes(body) {
  const m = /^flow-build: (\d+)\r?$/m.exec(String(body ?? ''));
  return m ? Number(m[1]) : null;
}

/** The newest release on GitHub: { build, name, page, apk }. */
export async function latestRelease() {
  const res = await fetch(LATEST_API, { headers: { Accept: 'application/vnd.github+json' } });
  if (!res.ok) throw new Error(`GitHub responded ${res.status}`);
  const r = await res.json();
  const apk = (r.assets || []).find((a) => a.name === 'flow-android.apk');
  return {
    // The notes say it whatever the tag looks like; older releases only have it in the tag.
    build: buildFromNotes(r.body) ?? buildFromTag(r.tag_name),
    name: r.name || r.tag_name,
    page: r.html_url || RELEASES_URL,
    apk: apk?.browser_download_url ?? null,
  };
}

/** This app's version: { build, name }. */
export async function currentVersion() {
  const info = await CapApp.getInfo();
  return { build: Number(info.build), name: info.version };
}

/** A newer release than this app, or null. */
export async function findUpdate() {
  const [current, latest] = await Promise.all([currentVersion(), latestRelease()]);
  return latest.build && latest.build > current.build ? latest : null;
}

/**
 * Try to install `update` without bothering the user. Returns
 * 'installing', 'needs-permission' (Android's "Install unknown apps" is off
 * for Flow) or 'manual' (auto-update is off, or it can't be done).
 */
export async function autoInstall(update) {
  if (!getAutoUpdate() || !update.apk) return 'manual';
  try {
    const { allowed } = await FlowUpdater.canInstall();
    if (!allowed) return 'needs-permission';
    await FlowUpdater.install({ url: update.apk });
    return 'installing';
  } catch {
    return 'manual';
  }
}

/** Open a web page in the phone's browser. */
export const openExternal = (url) => FlowUpdater.openUrl({ url });
export const openReleasePage = (update) => openExternal(update?.page || RELEASES_URL);
export const openInstallSettings = () => FlowUpdater.openInstallSettings();

/** Ask the UI to show the "Update available" dialog. */
export function showPrompt(detail) {
  window.dispatchEvent(new CustomEvent('flow:update', { detail }));
}

/** "Later" on the dialog: don't ask again about this build for a while. */
export function dismiss(build, now = Date.now()) {
  localStorage.setItem(DISMISS_KEY, JSON.stringify({ build, at: now }));
}

export function wasDismissed(build, now = Date.now()) {
  try {
    const d = JSON.parse(localStorage.getItem(DISMISS_KEY) || 'null');
    return d?.build === build && now - d.at < SNOOZE_MS;
  } catch {
    return false;
  }
}

let installing = null; // the update handed to Android, so a failure can fall back to the dialog

async function run({ manual }) {
  const update = await findUpdate();
  if (!update) return null;
  const reason = await autoInstall(update);
  if (reason === 'installing') installing = update;
  else if (manual || !wasDismissed(update.build)) showPrompt({ update, reason });
  return { update, reason };
}

/** "Check for updates" in Settings: null when up to date, else { update, reason }. */
export const checkNow = () => run({ manual: true });

/** Check now, every CHECK_EVERY_MS and on every return to the app. Returns a stop function. */
export function startUpdateChecks() {
  let busy = false;
  const check = async () => {
    if (busy) return;
    busy = true;
    try {
      await run({ manual: false });
    } catch {
      // Offline or GitHub unreachable: the next check will try again.
    } finally {
      busy = false;
    }
  };
  FlowUpdater.addListener('installStatus', ({ success, message }) => {
    if (!success && installing) showPrompt({ update: installing, reason: 'failed', message });
  }).catch(() => {});
  CapApp.addListener('resume', check).catch(() => {});
  const timer = setInterval(check, CHECK_EVERY_MS);
  check();
  return () => clearInterval(timer);
}
