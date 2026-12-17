// End-to-end: a real browser runs the built PWA, which talks cross-origin
// (real CORS) to a real flow_calendar_server with its own SQLite database.
import { defineConfig, devices } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverDir = path.resolve(here, process.env.FLOW_SERVER_DIR || '../flow_calendar_server');
const SERVER_PORT = 3987;
const APP_PORT = 4187;
const APP_ORIGIN = `http://127.0.0.1:${APP_PORT}`;

export const E2E = { serverUrl: `http://127.0.0.1:${SERVER_PORT}`, password: 'e2e-password', serverDir, appOrigin: APP_ORIGIN };

export default defineConfig({
  testDir: 'test/e2e',
  fullyParallel: false,
  // One server and one database for every test: more than one worker is refused (global-setup.js).
  workers: 1,
  globalSetup: path.join(here, 'test/e2e/global-setup.js'),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI
    ? [
        ['list'],
        ['html', { open: 'never' }],
        // JUnit results for the PR report (see .github/workflows/ci.yml).
        ...(process.env.REPORTS ? [['junit', { outputFile: `${process.env.REPORTS}/tests/e2e.xml` }]] : []),
      ]
    : 'list',
  use: {
    baseURL: APP_ORIGIN,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
  webServer: [
    {
      // Fresh database every run.
      command: `node test/e2e/run-server.mjs`,
      url: `${E2E.serverUrl}/api/health`,
      env: {
        FLOW_SERVER_DIR: serverDir,
        PORT: String(SERVER_PORT),
        APP_PASSWORD: E2E.password,
        CORS_ORIGINS: APP_ORIGIN,
        TZ: 'UTC',
        // Every test signs in from the same address, faster than a person could: lift the
        // per-minute limit meant for real clients so the suite does not trip it.
        RATE_LIMIT_PER_MINUTE: '10000',
      },
      reuseExistingServer: false,
      timeout: 30000,
    },
    {
      command: `npx vite build && npx vite preview --host 127.0.0.1 --port ${APP_PORT} --strictPort`,
      url: APP_ORIGIN,
      reuseExistingServer: false,
      timeout: 120000,
    },
  ],
});
