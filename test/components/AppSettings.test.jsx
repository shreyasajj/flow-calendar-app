import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AppSettings from '../../src/AppSettings.jsx';

describe('<AppSettings> (browser/PWA)', () => {
  it('shows the connected server and signs out cleanly', async () => {
    localStorage.setItem('flow_server_url', 'https://flow.example.com');
    localStorage.setItem('flow_token', 'tok');
    localStorage.setItem('flow_snapshot', '{}');
    const replace = vi.fn();
    vi.stubGlobal('location', { ...window.location, replace });
    render(<AppSettings notify={vi.fn()} />);
    expect(screen.getByText('https://flow.example.com')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /switch server/i }));
    expect(localStorage.getItem('flow_server_url')).toBeNull();
    expect(localStorage.getItem('flow_token')).toBeNull();
    expect(localStorage.getItem('flow_snapshot')).toBeNull();
    expect(replace).toHaveBeenCalledWith('/');
  });

  it('hides phone-only reminder settings in the browser', () => {
    render(<AppSettings notify={vi.fn()} />);
    expect(screen.queryByText(/Reminders/)).toBeNull();
  });
});
