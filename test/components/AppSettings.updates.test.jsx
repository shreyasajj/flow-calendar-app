// The Updates section of the Android app's settings.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const updates = vi.hoisted(() => ({
  getAutoUpdate: vi.fn(), setAutoUpdate: vi.fn(), currentVersion: vi.fn(), checkNow: vi.fn(),
}));
vi.mock('../../src/updates.js', () => updates);
vi.mock('../../src/native.js', () => ({ isNative: true }));
vi.mock('@capacitor/local-notifications', () => ({ LocalNotifications: {} }));
const { default: AppSettings } = await import('../../src/AppSettings.jsx');

const setup = () => {
  const notify = vi.fn();
  render(<AppSettings notify={notify} />);
  return { notify };
};
const checkButton = () => screen.getByRole('button', { name: 'Check for updates' });

beforeEach(() => {
  vi.clearAllMocks();
  updates.getAutoUpdate.mockReturnValue(true);
  updates.currentVersion.mockResolvedValue({ build: 7, name: '1.0.7' });
  updates.checkNow.mockResolvedValue(null);
});

describe('<AppSettings> updates on Android', () => {
  it('shows the installed version and auto-update, on by default', async () => {
    setup();
    expect(screen.getByRole('heading', { name: '⬆️ Updates' })).toBeInTheDocument();
    expect(await screen.findByText(/This is Flow 1\.0\.7\./)).toBeInTheDocument();
    expect(screen.getByLabelText('Install updates automatically')).toBeChecked();
  });

  it('the version is simply left out when Android can\'t tell it', async () => {
    updates.currentVersion.mockRejectedValue(new Error('not implemented'));
    setup();
    await waitFor(() => expect(updates.currentVersion).toHaveBeenCalled());
    expect(screen.queryByText(/This is Flow/)).toBeNull();
  });

  it('auto-update can be switched off and on', async () => {
    setup();
    await userEvent.click(screen.getByLabelText('Install updates automatically'));
    expect(updates.setAutoUpdate).toHaveBeenLastCalledWith(false);
    expect(screen.getByLabelText('Install updates automatically')).not.toBeChecked();
    await userEvent.click(screen.getByLabelText('Install updates automatically'));
    expect(updates.setAutoUpdate).toHaveBeenLastCalledWith(true);
  });

  it('"Check for updates" says when Flow is current, or that it is installing', async () => {
    const { notify } = setup();
    await userEvent.click(checkButton());
    expect(notify).toHaveBeenLastCalledWith('Flow is up to date');
    updates.checkNow.mockResolvedValue({ update: { name: 'Flow 1.0.9' }, reason: 'installing' });
    await userEvent.click(checkButton());
    expect(notify).toHaveBeenLastCalledWith('Installing Flow 1.0.9…');
  });

  it('when the user must act, the update dialog takes over (no toast)', async () => {
    updates.checkNow.mockResolvedValue({ update: { name: 'Flow 1.0.9' }, reason: 'needs-permission' });
    const { notify } = setup();
    await userEvent.click(checkButton());
    expect(notify).not.toHaveBeenCalled();
  });

  it('shows why a check failed, and the button is busy while checking', async () => {
    let fail;
    updates.checkNow.mockReturnValue(new Promise((_, reject) => { fail = reject; }));
    const { notify } = setup();
    await userEvent.click(checkButton());
    expect(screen.getByRole('button', { name: 'Checking…' })).toBeDisabled();
    fail(new Error('GitHub responded 403'));
    await waitFor(() => expect(notify).toHaveBeenCalledWith('Couldn\'t check for updates: GitHub responded 403'));
    expect(checkButton()).toBeEnabled();
  });
});
