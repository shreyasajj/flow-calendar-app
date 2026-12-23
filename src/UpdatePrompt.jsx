import { useEffect, useState } from 'react';
import { openReleasePage, openInstallSettings, dismiss } from './updates.js';

const EXPLAIN = {
  'needs-permission': 'Flow can update itself once you let it install apps. Tap “Allow updates”, switch on “Allow from this source”, '
    + 'then come back: the update installs on its own from then on.',
  failed: 'The automatic update didn\'t finish. Download it from the release page, open the file and tap Update.',
  manual: 'Download it from the release page, open the file and tap Update.',
};

/** "Update available" dialog, opened by updates.js (a `flow:update` event). */
export default function UpdatePrompt() {
  const [prompt, setPrompt] = useState(null);

  useEffect(() => {
    const onUpdate = (e) => setPrompt(e.detail);
    window.addEventListener('flow:update', onUpdate);
    return () => window.removeEventListener('flow:update', onUpdate);
  }, []);

  // A dialog: named, closes with Escape; focus is not moved into it or kept in it. Escape does not
  // snooze the build (that is Later).
  useEffect(() => {
    if (!prompt) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setPrompt(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [prompt]);

  if (!prompt) return null;
  const { update, reason, message } = prompt;
  const close = () => setPrompt(null);
  const later = () => {
    dismiss(update.build);
    close();
  };

  return (
    <div className="modal-backdrop update-prompt">
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="update-title">
        <div className="modal-header">
          <h2 id="update-title">Update available</h2>
        </div>
        <p><b>{update.name}</b> is ready to install.</p>
        <p className="hint">{EXPLAIN[reason] || EXPLAIN.manual}</p>
        {message && <p className="hint">Android said: {message}</p>}
        <div className="modal-actions">
          <button type="button" className="btn" onClick={later}>Later</button>
          <span className="spacer" />
          {reason === 'needs-permission' && (
            <button type="button" className="btn primary" onClick={() => { openInstallSettings().catch(() => {}); close(); }}>
              Allow updates
            </button>
          )}
          <button
            type="button"
            className={`btn ${reason === 'needs-permission' ? '' : 'primary'}`}
            onClick={() => { openReleasePage(update).catch(() => {}); close(); }}
          >
            Open release page
          </button>
        </div>
      </div>
    </div>
  );
}
