// The app's own screens read as a screen reader reads them (Phase 14, AA2), by the page's rules
// (flow_calendar_server web/test/components/a11y.test.jsx): every control has a name in words; the
// connect screen is one main with one h1; headings do not skip a level; App settings' blocks are named
// regions as Settings' own are; a failed connection is an alert and the server it is connected to a
// status; the update prompt is a modal dialog named by its heading that Escape closes.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { computeAccessibleName } from 'dom-accessibility-api';

const updates = vi.hoisted(() => ({ openReleasePage: vi.fn(), openInstallSettings: vi.fn(), dismiss: vi.fn() }));
vi.mock('../../src/updates.js', async (importOriginal) => ({ ...(await importOriginal()), ...updates }));
const native = vi.hoisted(() => ({ isNative: true, forgetPlan: vi.fn() }));
vi.mock('../../src/native.js', () => native);

const { default: ConnectScreen } = await import('../../src/ConnectScreen.jsx');
const { default: AppSettings } = await import('../../src/AppSettings.jsx');
const { default: UpdatePrompt } = await import('../../src/UpdatePrompt.jsx');

const NAMED_ROLES = ['button', 'link', 'textbox', 'checkbox', 'radio', 'combobox', 'listbox', 'spinbutton', 'switch'];

/** Every control without a name in words. */
const unnamed = (root = document.body) => NAMED_ROLES.flatMap((role) => within(root).queryAllByRole(role))
  .filter((el) => !/\p{L}|\p{N}/u.test(computeAccessibleName(el)))
  .map((el) => el.outerHTML.slice(0, 120));

/** Headings that skip a level, in document order. */
function skipped() {
  const levels = [...document.querySelectorAll('h1, h2, h3, h4, h5, h6')].map((h) => Number(h.tagName[1]));
  return levels.flatMap((level, i) => (level > (i === 0 ? level : levels[i - 1]) + 1 ? [`h${levels[i - 1]} then h${level}`] : []));
}

beforeEach(() => {
  vi.clearAllMocks();
  updates.openReleasePage.mockResolvedValue();
  native.forgetPlan.mockResolvedValue();
});

describe('the connect screen', () => {
  it('is one main with one h1, every control named, no heading skipped', () => {
    render(<ConnectScreen />);
    expect(screen.getAllByRole('main')).toHaveLength(1);
    expect(screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent)).toEqual(['◆ Flow']);
    expect(unnamed()).toEqual([]);
    expect(skipped()).toEqual([]);
  });

  it('a connection that fails is an alert', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    render(<ConnectScreen />);
    const input = screen.getByRole('textbox', { name: 'Server address' });
    await userEvent.clear(input);
    await userEvent.type(input, 'flow.example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not connect.');
  });
});

describe('App settings, inside Settings', () => {
  it('each block is a region named by its heading, every control named; the server connected to is a status', () => {
    localStorage.setItem('flow_server_url', 'https://flow.example.com');
    render(<div className="settings-body"><h1>Settings</h1><AppSettings notify={vi.fn()} /></div>);
    expect(screen.getAllByRole('region').map((r) => computeAccessibleName(r))).toEqual(['📡 Server', '🔔 Reminders', '⬆️ Updates']);
    expect(screen.getByRole('status')).toHaveTextContent('Connected to https://flow.example.com');
    expect(unnamed()).toEqual([]);
    expect(skipped()).toEqual([]);
  });
});

describe('the update prompt', () => {
  const update = { build: 9, name: 'Flow 1.0.9', page: 'https://example.test/v9' };
  const open = () => act(() => { window.dispatchEvent(new CustomEvent('flow:update', { detail: { update, reason: 'manual' } })); });

  it('is a modal dialog named by its heading, every control named', () => {
    render(<UpdatePrompt />);
    open();
    const dialog = screen.getByRole('dialog', { name: 'Update available' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(unnamed()).toEqual([]);
  });

  it('Escape closes it, another key does not, and the build is not snoozed (Later snoozes it)', async () => {
    render(<UpdatePrompt />);
    open();
    await userEvent.keyboard('{Enter}');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(updates.dismiss).not.toHaveBeenCalled();
  });
});
