import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
// The UI is shared with the server's built-in web app — one codebase, two shells.
// Expects flow_calendar_server checked out next to this folder; override with
// FLOW_SERVER_DIR=/path/to/flow_calendar_server if it lives elsewhere.
const serverDir = path.resolve(here, process.env.FLOW_SERVER_DIR || '../flow_calendar_server');
const sharedUi = path.join(serverDir, 'web/src');
if (!fs.existsSync(path.join(sharedUi, 'App.jsx'))) {
  throw new Error(`Shared Flow UI not found at ${sharedUi}. Clone flow_calendar_server next to this folder or set FLOW_SERVER_DIR.`);
}

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '@flow': sharedUi },
    // Shared files live outside this folder; make sure they use *our* React.
    dedupe: ['react', 'react-dom'],
  },
  server: {
    port: 5174,
    fs: { allow: [here, sharedUi] },
    // Dev convenience: connect to http://localhost:5174 and calls are proxied
    // to a local flow_calendar_server, no CORS setup needed.
    proxy: { '/api': process.env.FLOW_SERVER || 'http://localhost:3000' },
  },
  build: { outDir: 'dist', emptyOutDir: true },
  test: {
    environment: 'jsdom',
    setupFiles: ['./test/setup.js'],
    include: ['test/unit/**/*.test.{js,jsx}', 'test/components/**/*.test.{js,jsx}'],
    restoreMocks: true,
    // `--coverage` (CI) measures every file under src/, tested or not.
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{js,jsx}'],
      reporter: ['text-summary', 'json', 'json-summary'],
    },
  },
});
