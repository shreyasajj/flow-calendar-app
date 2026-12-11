// Self-update: finding a newer GitHub release, installing it, or asking the user.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const cap = vi.hoisted(() => ({
  FlowUpdater: { canInstall: vi.fn(), install: vi.fn(), openUrl: vi.fn(), openInstallSettings: vi.fn(), addListener: vi.fn() },
  App: { getInfo: vi.fn(), addListener: vi.fn() },
}));
vi.mock('@capacitor/core', () => ({ registerPlugin: (name) => cap[name] }));
vi.mock('@capacitor/app', () => ({ App: cap.App }));

const U = cap.FlowUpdater;
const H = 60 * 60 * 1000;
const release = (fields = {}) => ({
  tag_name: 'v1.0.9',
  name: 'Flow 1.0.9',
  html_url: 'https://github.com/shreyasajj/flow-calendar-app/releases/tag/v1.0.9',
  assets: [
    { name: 'flow-pwa.zip', browser_download_url: 'https://example.test/flow-pwa.zip' },
    { name: 'flow-android.apk', browser_download_url: 'https://example.test/flow-android.apk' },
  ],
  ...fields,
});
const github = (body, status = 200) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })));
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A fresh copy of updates.js (it remembers the update being installed). */
const load = async () => {
  vi.resetModules();
  return import('../../src/updates.js');
};

let prompts;
const onPrompt = (e) => prompts.push(e.detail);

beforeEach(() => {
  vi.clearAllMocks();
  prompts = [];
  window.addEventListener('flow:update', onPrompt);
  cap.App.getInfo.mockResolvedValue({ build: '7', version: '1.0.7' });
  cap.App.addListener.mockResolvedValue({ remove: vi.fn() });
  U.addListener.mockResolvedValue({ remove: vi.fn() });
  U.canInstall.mockResolvedValue({ allowed: true });
  U.install.mockResolvedValue();
  U.openUrl.mockResolvedValue();
  U.openInstallSettings.mockResolvedValue();
  github(release());
});
afterEach(() => {
  window.removeEventListener('flow:update', onPrompt);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('versions', () => {
  it('reads the build number from a release tag', async () => {
    const { buildFromTag } = await load();
    expect(buildFromTag('v1.0.12')).toBe(12);
    expect(buildFromTag('1.0.3')).toBe(3);
    expect(buildFromTag('nightly')).toBeNull();
    expect(buildFromTag(undefined)).toBeNull();
  });

  it('describes the latest release: build, name, page and APK', async () => {
    const { latestRelease } = await load();
    expect(await latestRelease()).toEqual({
      build: 9, name: 'Flow 1.0.9',
      page: 'https://github.com/shreyasajj/flow-calendar-app/releases/tag/v1.0.9',
      apk: 'https://example.test/flow-android.apk',
    });
    expect(fetch.mock.calls[0][0]).toBe('https://api.github.com/repos/shreyasajj/flow-calendar-app/releases/latest');
  });

  it('a release without an APK, name or page still makes sense', async () => {
    github({ tag_name: 'v1.0.9' });
    const { latestRelease, RELEASES_URL } = await load();
    expect(await latestRelease()).toEqual({ build: 9, name: 'v1.0.9', page: RELEASES_URL, apk: null });
  });

  it('a GitHub error is thrown', async () => {
    github({ message: 'API rate limit exceeded' }, 403);
    const { latestRelease } = await load();
    await expect(latestRelease()).rejects.toThrow('GitHub responded 403');
  });

  it('an update is only a newer build', async () => {
    const { findUpdate, currentVersion } = await load();
    expect(await currentVersion()).toEqual({ build: 7, name: '1.0.7' });
    expect((await findUpdate()).build).toBe(9);
    cap.App.getInfo.mockResolvedValue({ build: '9', version: '1.0.9' });
    expect(await findUpdate()).toBeNull();
    github(release({ tag_name: 'latest' }));
    expect(await findUpdate()).toBeNull();
  });
});

describe('the build number in the release notes', () => {
  const notes = (...lines) => ['## Install on Android', '', 'Built from abc.', '', ...lines].join('\n');

  it('the build number is read from the release notes', async () => {
    github(release({ body: notes('flow-build: 41', 'flow-server: 0123abc') }));
    const { latestRelease } = await load();
    expect((await latestRelease()).build).toBe(41);
  });

  it('a release without the line falls back to the tag', async () => {
    github(release({ body: notes() }));
    const { latestRelease } = await load();
    expect((await latestRelease()).build).toBe(9);
  });

  it('a semantic tag with the line still updates', async () => {
    cap.App.getInfo.mockResolvedValue({ build: '56', version: '1.0.56' });
    github(release({ tag_name: 'v1.4.0', name: 'Flow 1.4.0', body: notes('flow-build: 57', 'flow-server: 0123abc') }));
    const { findUpdate } = await load();
    expect(await findUpdate()).toMatchObject({ build: 57, name: 'Flow 1.4.0' });
  });

  it('a semantic tag without the line is not an update (why the line exists)', async () => {
    cap.App.getInfo.mockResolvedValue({ build: '56', version: '1.0.56' });
    github(release({ tag_name: 'v1.4.0', body: notes() }));
    const { findUpdate } = await load();
    expect(await findUpdate()).toBeNull();
  });

  it('a malformed line is ignored', async () => {
    for (const line of ['flow-build: soon', 'flow-build:', 'flow-build: 12a', 'see flow-build: 99 below', 'flow-build: -3']) {
      github(release({ body: notes(line) }));
      const { latestRelease } = await load();
      expect((await latestRelease()).build).toBe(9);
    }
  });

  it('notes written on Windows are read too', async () => {
    github(release({ body: 'Built from abc.\r\nflow-build: 41\r\nflow-server: 0123abc\r\n' }));
    const { latestRelease } = await load();
    expect((await latestRelease()).build).toBe(41);
  });
});

describe('autoInstall', () => {
  const update = { build: 9, apk: 'https://example.test/flow-android.apk' };

  it('installs by itself when allowed', async () => {
    const { autoInstall } = await load();
    expect(await autoInstall(update)).toBe('installing');
    expect(U.install).toHaveBeenCalledWith({ url: update.apk });
  });

  it('needs the "Install unknown apps" permission first', async () => {
    U.canInstall.mockResolvedValue({ allowed: false });
    const { autoInstall } = await load();
    expect(await autoInstall(update)).toBe('needs-permission');
    expect(U.install).not.toHaveBeenCalled();
  });

  it('falls back to the release page when it is off, there is no APK, or installing fails', async () => {
    const { autoInstall, setAutoUpdate, getAutoUpdate } = await load();
    expect(await autoInstall({ build: 9, apk: null })).toBe('manual');
    U.install.mockRejectedValue(new Error('The download is not signed with Flow\'s key'));
    expect(await autoInstall(update)).toBe('manual');
    expect(getAutoUpdate()).toBe(true);
    setAutoUpdate(false);
    expect(getAutoUpdate()).toBe(false);
    U.install.mockClear();
    expect(await autoInstall(update)).toBe('manual');
    expect(U.install).not.toHaveBeenCalled();
    setAutoUpdate(true);
    expect(getAutoUpdate()).toBe(true);
  });
});

describe('links and dismissals', () => {
  it('opens the release page and the install permission screen', async () => {
    const { openReleasePage, openInstallSettings, RELEASES_URL } = await load();
    await openReleasePage({ page: 'https://example.test/v9' });
    await openReleasePage();
    await openInstallSettings();
    expect(U.openUrl.mock.calls).toEqual([[{ url: 'https://example.test/v9' }], [{ url: RELEASES_URL }]]);
    expect(U.openInstallSettings).toHaveBeenCalledOnce();
  });

  it('"Later" snoozes that build for 12 hours', async () => {
    const { dismiss, wasDismissed } = await load();
    const now = Date.now();
    expect(wasDismissed(9, now)).toBe(false);
    dismiss(9, now);
    expect(wasDismissed(9, now + 11 * H)).toBe(true);
    expect(wasDismissed(9, now + 13 * H)).toBe(false);
    expect(wasDismissed(10, now)).toBe(false); // a newer build asks again
    dismiss(9);
    expect(wasDismissed(9)).toBe(true);
    localStorage.setItem('flow_update_dismissed', '{broken');
    expect(wasDismissed(9)).toBe(false);
  });
});

describe('checkNow (Settings)', () => {
  it('says when Flow is up to date', async () => {
    cap.App.getInfo.mockResolvedValue({ build: '9', version: '1.0.9' });
    const { checkNow } = await load();
    expect(await checkNow()).toBeNull();
    expect(prompts).toEqual([]);
  });

  it('installs, or asks even if the user said "Later" before', async () => {
    const mod = await load();
    expect((await mod.checkNow()).reason).toBe('installing');
    expect(prompts).toEqual([]);
    U.canInstall.mockResolvedValue({ allowed: false });
    mod.dismiss(9);
    const result = await mod.checkNow();
    expect(result.reason).toBe('needs-permission');
    expect(prompts).toEqual([{ update: result.update, reason: 'needs-permission' }]);
  });
});

describe('startUpdateChecks', () => {
  it('checks at start, every 6 hours and when the app comes back, one check at a time', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    U.canInstall.mockResolvedValue({ allowed: false });
    const { startUpdateChecks, CHECK_EVERY_MS } = await load();
    const stop = startUpdateChecks();
    await flush();
    expect(prompts).toHaveLength(1);
    expect(prompts[0].reason).toBe('needs-permission');

    const resume = cap.App.addListener.mock.calls.find(([name]) => name === 'resume')[1];
    resume();
    resume(); // still busy with the first: ignored
    await flush();
    expect(prompts).toHaveLength(2);

    vi.advanceTimersByTime(CHECK_EVERY_MS);
    await flush();
    expect(prompts).toHaveLength(3);
    stop();
    vi.advanceTimersByTime(CHECK_EVERY_MS);
    await flush();
    expect(prompts).toHaveLength(3);
  });

  it('doesn\'t nag about a build the user put off, and survives being offline', async () => {
    U.canInstall.mockResolvedValue({ allowed: false });
    const mod = await load();
    mod.dismiss(9);
    mod.startUpdateChecks()();
    await flush();
    expect(prompts).toEqual([]);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    const resume = cap.App.addListener.mock.calls.find(([name]) => name === 'resume')[1];
    await resume();
    expect(prompts).toEqual([]);
  });

  it('a failed install falls back to the dialog; other results are ignored', async () => {
    const { startUpdateChecks } = await load();
    startUpdateChecks()();
    await flush();
    const status = U.addListener.mock.calls[0][1];
    status({ success: true, message: '' });
    expect(prompts).toEqual([]);
    status({ success: false, message: 'INSTALL_FAILED_UPDATE_INCOMPATIBLE' });
    expect(prompts).toEqual([{ update: expect.objectContaining({ build: 9 }), reason: 'failed', message: 'INSTALL_FAILED_UPDATE_INCOMPATIBLE' }]);
  });

  it('a failure before anything was installed is ignored, and missing plugins don\'t break startup', async () => {
    U.addListener.mockRejectedValue(new Error('not implemented'));
    cap.App.addListener.mockRejectedValue(new Error('not implemented'));
    cap.App.getInfo.mockResolvedValue({ build: '9', version: '1.0.9' });
    const { startUpdateChecks } = await load();
    startUpdateChecks()();
    await flush();
    U.addListener.mock.calls[0][1]({ success: false, message: 'x' });
    expect(prompts).toEqual([]);
  });
});
