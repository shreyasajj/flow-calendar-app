import { createRoot } from 'react-dom/client';
import App from '@flow/App.jsx';
import { getServerUrl } from '@flow/api.js';
import { setPlatform } from '@flow/platform.js';
import '@flow/styles.css';
import './app.css';
import ConnectScreen from './ConnectScreen.jsx';
import AppSettings, { signOut } from './AppSettings.jsx';
import { setupNative, isNative } from './native.js';
import UpdatePrompt from './UpdatePrompt.jsx';
import { startUpdateChecks } from './updates.js';

setPlatform({ SettingsExtra: AppSettings, onSignOut: signOut });

setupNative().finally(() => {
  createRoot(document.getElementById('root')).render(getServerUrl() ? <App /> : <ConnectScreen />);
  if (isNative) {
    // The Android app keeps itself up to date (see updates.js); the dialog lives outside Flow's own UI.
    const host = document.body.appendChild(Object.assign(document.createElement('div'), { id: 'update-root' }));
    createRoot(host).render(<UpdatePrompt />);
    startUpdateChecks();
  }
});

if (!isNative && 'serviceWorker' in navigator && !import.meta.env.DEV) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}
