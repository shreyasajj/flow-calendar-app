// Tests for the nightly "has the server changed since the last build" check: node --test .github/scripts/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serverOf, serverChanged, latestRelease, main } from './server-changed.mjs';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const release = (...lines) => ({ tag_name: 'v1.0.40', body: ['## Install on Android', '', 'Built from x.', '', ...lines].join('\n') });

test('a different server commit asks for a build', () => {
  assert.equal(serverChanged(release('flow-build: 40', `flow-server: ${A}`), B), true);
});

test('the same commit does not', () => {
  assert.equal(serverChanged(release('flow-build: 40', `flow-server: ${A}`), A), false);
  assert.equal(serverChanged({ tag_name: 'v1', body: `flow-server: ${A}\r\n` }, A), false);
});

test('a release without the line asks for a build', () => {
  assert.equal(serverChanged(release(), A), true);
  assert.equal(serverChanged({ tag_name: 'v1.0.3', body: null }, A), true);
  assert.equal(serverOf(`see flow-server: ${A} above`), null);
  assert.equal(serverOf('flow-server: abc'), null);
});

test('an unreadable release fails the job instead of guessing', () => {
  for (const bad of [null, 'text', {}, { body: `flow-server: ${A}` }]) {
    assert.throws(() => serverChanged(bad, A), /Could not read the latest release/);
  }
  assert.throws(() => latestRelease('o/r', () => '<html>rate limited</html>'), /Could not read the latest release/);
  assert.throws(() => latestRelease('o/r', () => { throw new Error('gh: Not Found (HTTP 404)'); }), /Not Found/);
});

test('a missing or malformed server commit fails the job', () => {
  assert.throws(() => serverChanged(release(), undefined), /Not a commit/);
  assert.throws(() => serverChanged(release(), 'master'), /Not a commit/);
});

test('the latest release is read with gh api', () => {
  const calls = [];
  const out = latestRelease('owner/app', (...args) => { calls.push(args); return '{"tag_name":"v1.0.1"}'; });
  assert.deepEqual(out, { tag_name: 'v1.0.1' });
  assert.deepEqual(calls[0].slice(0, 2), ['gh', ['api', 'repos/owner/app/releases/latest']]);
});

test('the command line prints the answer, or the reason with exit code 1', () => {
  const printed = [];
  const errors = [];
  const io = { log: (s) => printed.push(s), fail: (s) => errors.push(s) };
  assert.equal(main([B, 'owner/app'], { ...io, read: () => release(`flow-server: ${A}`) }), 0);
  assert.equal(main([A, 'owner/app'], { ...io, read: () => release(`flow-server: ${A}`) }), 0);
  assert.deepEqual(printed, ['true', 'false']);
  assert.equal(main([A, 'owner/app'], { ...io, read: () => { throw new Error('gh failed'); } }), 1);
  assert.deepEqual(errors, ['::error::gh failed']);
});

test('run as a script, a bad commit exits with 1 before calling GitHub', () => {
  const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'server-changed.mjs');
  assert.throws(() => execFileSync(process.execPath, [script, 'master', 'owner/app'], { stdio: 'pipe' }), (e) => e.status === 1 && /Not a commit/.test(String(e.stderr)));
});
