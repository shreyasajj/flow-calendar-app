// Starts the real Flow server with a throwaway data directory for e2e runs.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const serverDir = process.env.FLOW_SERVER_DIR;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flow-e2e-'));
const child = spawn(process.execPath, [path.join(serverDir, 'server/src/index.js')], {
  env: { ...process.env, DATA_DIR: dataDir, HOST: '127.0.0.1' },
  stdio: 'inherit',
});
const cleanup = () => fs.rmSync(dataDir, { recursive: true, force: true });
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
child.on('exit', (code) => { cleanup(); process.exit(code ?? 0); });
