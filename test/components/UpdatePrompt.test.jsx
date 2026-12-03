// The "Update available" dialog the Android app shows when it can't update itself.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const updates = vi.hoisted(() => ({ openReleasePage: vi.fn(), openInstallSettings: vi.fn(), dismiss: vi.fn() }));
vi.mock('../../src/updates.js', () => updates);
const { default: UpdatePrompt } = await import('../../src/UpdatePrompt.jsx');

const update = { build: 9, name: 'Flow 1.0.9', page: 'https://example.test/v9' };
const open = (detail) => act(() => { window.dispatchEvent(new CustomEvent('flow:update', { detail })); });

beforeEach(() => {
  vi.clearAllMocks();
  updates.openReleasePage.mockResolvedValue();
  updates.openInstallSettings.mockResolvedValue();
});

describe('<UpdatePrompt>', () => {
  it('stays hidden until an update needs the user', () => {
    render(<UpdatePrompt />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('sends the user to the release page', async () => {
    render(<UpdatePrompt />);
    open({ update, reason: 'manual' });
    expect(screen.getByRole('dialog', { name: 'Update available' })).toBeInTheDocument();
    expect(screen.getByText('Flow 1.0.9')).toBeInTheDocument();
    expect(screen.getByText(/Download it from the release page/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Allow updates' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Open release page' }));
    expect(updates.openReleasePage).toHaveBeenCalledWith(update);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('asks for the install permission so later updates install by themselves', async () => {
    render(<UpdatePrompt />);
    open({ update, reason: 'needs-permission' });
    expect(screen.getByText(/switch on “Allow from this source”/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Allow updates' }));
    expect(updates.openInstallSettings).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('explains a failed automatic update with Android\'s reason', () => {
    render(<UpdatePrompt />);
    open({ update, reason: 'failed', message: 'INSTALL_FAILED_UPDATE_INCOMPATIBLE' });
    expect(screen.getByText(/automatic update didn't finish/)).toBeInTheDocument();
    expect(screen.getByText('Android said: INSTALL_FAILED_UPDATE_INCOMPATIBLE')).toBeInTheDocument();
  });

  it('"Later" snoozes this build; an unknown reason reads like a manual update', async () => {
    render(<UpdatePrompt />);
    open({ update, reason: 'something-new' });
    expect(screen.getByText(/Download it from the release page/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Later' }));
    expect(updates.dismiss).toHaveBeenCalledWith(9);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a link that fails to open still closes the dialog', async () => {
    updates.openReleasePage.mockRejectedValue(new Error('no browser'));
    updates.openInstallSettings.mockRejectedValue(new Error('no settings'));
    render(<UpdatePrompt />);
    open({ update, reason: 'needs-permission' });
    await userEvent.click(screen.getByRole('button', { name: 'Allow updates' }));
    open({ update, reason: 'manual' });
    await userEvent.click(screen.getByRole('button', { name: 'Open release page' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
