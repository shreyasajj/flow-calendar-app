// A guard on the real clock in the app's test files (Phase 14, AA1), with the rules of the server's
// (flow_calendar_server server/test/unit/clock-guard.test.js). A test that reads the real clock can
// answer differently on a Saturday night than on a Monday morning. Every file of test/ that still
// reads it is on a list, with how many times and why; a file not on the list fails, a count that
// rose fails, and a count that fell must be lowered, so the list only ever shrinks.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '../..');
const LIST = path.join(here, 'fixtures', 'clock-allowlist.json');
/** Files of test/ still `pending`: only ever lowered. */
const PENDING_APP = 14;
const WHY = new Set(['window', 'pin', 'pending']);
// Spelt in two parts, so this file's own examples are not uses of the clock.
const D = 'Date';
const P = 'performance';

/** `text` without its comments; strings and their contents are kept, so a use inside one counts. */
export function withoutComments(text) {
  let out = '';
  let i = 0;
  let quote = null;
  while (i < text.length) {
    const c = text[i];
    const next = text[i + 1];
    if (quote) {
      out += c;
      if (c === '\\') { out += next ?? ''; i += 2; continue; }
      if (c === quote) quote = null;
      i += 1;
    } else if (c === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') i += 1;
    } else if (c === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      const stop = end < 0 ? text.length : end + 2;
      // Lines are kept, so a use is reported on the line it is on.
      out += text.slice(i, stop).replace(/[^\n]/g, ' ');
      i = stop;
    } else {
      if (c === '"' || c === "'" || c === '`') quote = c;
      out += c;
      i += 1;
    }
  }
  return out;
}

const USE = /new Date\(\s*\)|\bDate\.now\b|\bperformance\.timeOrigin\b/g;

/** The lines (1-based) of each reading of the real clock in `text`. */
export function usesOf(text) {
  const lines = [];
  withoutComments(text).split('\n').forEach((line, i) => {
    for (let n = (line.match(USE) ?? []).length; n > 0; n -= 1) lines.push(i + 1);
  });
  return lines;
}

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  if (e.name === 'node_modules') return [];
  const full = path.join(dir, e.name);
  return e.isDirectory() ? walk(full) : /\.(m?js|jsx)$/.test(e.name) ? [full] : [];
});

/** Every file under `dir` (below ROOT) with uses. → { 'test/…': [line, …] } */
export function scan(dir, root = ROOT) {
  const found = {};
  for (const file of walk(path.join(root, dir))) {
    const lines = usesOf(fs.readFileSync(file, 'utf8'));
    if (lines.length) found[path.relative(root, file).split(path.sep).join('/')] = lines;
  }
  return found;
}

/** What is wrong with `found` against `list` ({ files: { path: { uses, why, note } } }). → [sentence, …] */
export function judge(found, list, { exists = (p) => fs.existsSync(path.join(ROOT, p)) } = {}) {
  const wrong = [];
  for (const [file, entry] of Object.entries(list.files)) {
    if (!WHY.has(entry.why)) wrong.push(`${file}: why is ${JSON.stringify(entry.why)}, not one of ${[...WHY].join(', ')}`);
    if (typeof entry.note !== 'string' || !entry.note.trim()) wrong.push(`${file}: no note`);
    if (!exists(file)) wrong.push(`${file}: listed, but there is no such file; take it off the list`);
    const n = found[file]?.length ?? 0;
    if (exists(file) && n > entry.uses) wrong.push(`${file}: ${n} readings of the real clock, ${entry.uses} allowed (lines ${found[file].join(', ')})`);
    if (exists(file) && n < entry.uses) wrong.push(`${file}: lower the number to ${n}`);
  }
  for (const [file, lines] of Object.entries(found)) {
    if (!list.files[file]) wrong.push(`${file}: reads the real clock and is not on the list (lines ${lines.join(', ')})`);
  }
  return wrong;
}

describe('the reader of a test file', () => {
  it('a call in a comment is not a use', () => {
    expect(usesOf(`// ${D}.now()\n/* new ${D}() */\nconst a = 1;`)).toEqual([]);
  });

  it(`${D}.now passed as a function is a use; new ${D}(2030, 0, 7) is not`, () => {
    expect(usesOf(`run({ now: ${D}.now });\nconst t = ${D}.now();\nconst a = new ${D}(2030, 0, 7);\nconst c = new ${D}( );`)).toEqual([1, 2, 4]);
  });

  it(`${P}.timeOrigin is a use; a use inside a string is still one`, () => {
    expect(usesOf(`const b = ${P}.timeOrigin + ${P}.now();\nconst u = 'http://x'; run(\`\${${D}.now()}\`);`)).toEqual([1, 2]);
  });
});

describe('the judge', () => {
  const entry = (uses, why = 'pending', note = 'n') => ({ uses, why, note });

  it('a file not on the list fails with its lines', () => {
    expect(judge({ 'test/a.test.js': [3, 9] }, { files: {} }, { exists: () => true })).toEqual(['test/a.test.js: reads the real clock and is not on the list (lines 3, 9)']);
  });

  it('a count that rose fails; a count that fell must be lowered; a file gone must leave the list', () => {
    expect(judge({ 'a.js': [1, 2, 3] }, { files: { 'a.js': entry(2) } }, { exists: () => true })[0]).toMatch(/3 readings of the real clock, 2 allowed \(lines 1, 2, 3\)/);
    expect(judge({ 'a.js': [1] }, { files: { 'a.js': entry(2) } }, { exists: () => true })).toEqual(['a.js: lower the number to 1']);
    expect(judge({}, { files: { 'a.js': entry(2) } }, { exists: () => false })).toEqual(['a.js: listed, but there is no such file; take it off the list']);
  });

  it('each entry has a why of three words and a note', () => {
    expect(judge({ 'a.js': [1] }, { files: { 'a.js': entry(1, 'later', '') } }, { exists: () => true })).toEqual(['a.js: why is "later", not one of window, pin, pending', 'a.js: no note']);
  });
});

describe('the app\'s test files', () => {
  const list = JSON.parse(fs.readFileSync(LIST, 'utf8'));

  it('no test file reads the real clock outside the list, and the list holds no more than it must', () => {
    expect(judge(scan('test'), list)).toEqual([]);
  });

  it('the files still pending are PENDING_APP, a number only ever lowered', () => {
    const pending = Object.entries(list.files).filter(([, e]) => e.why === 'pending').map(([f]) => f);
    expect(pending.length, `pending: ${pending.join(', ')}`).toBe(PENDING_APP);
  });
});
