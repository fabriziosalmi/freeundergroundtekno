import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const FILES = ['package.json', 'CITATION.cff', 'scripts/sync-citation.mjs'];
const release = (text) => text.replace(/"version": ".*"/, '"version": "9.8.7"');

const run = (root, ...args) =>
  spawnSync(process.execPath, [join(root, 'scripts/sync-citation.mjs'), ...args], { encoding: 'utf8' });
const lines = (root) => readFileSync(join(root, 'CITATION.cff'), 'utf8').split('\n');
const today = () => new Date().toISOString().slice(0, 10);

/** Run `body` on a copy of the files the script reads, changed by `edits`. */
function inCopy(edits, body) {
  const root = mkdtempSync(join(tmpdir(), 'citation-'));
  try {
    for (const name of FILES) {
      mkdirSync(dirname(join(root, name)), { recursive: true });
      cpSync(name, join(root, name));
    }
    for (const [name, edit] of Object.entries(edits)) {
      const before = readFileSync(name, 'utf8');
      const after = edit(before);
      assert.notEqual(after, before, `the edit of ${name} changes nothing`);
      writeFileSync(join(root, name), after);
    }
    body(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** The release moves the two lines to 9.8.7 and one of `days`, and no other line. */
function assertMoved(root, days) {
  assert.equal(run(root, '--check').status, 1);
  assert.equal(run(root).status, 0);
  const day = lines(root).find((line) => line.startsWith('date-released:')).split('"')[1];
  assert.ok(days.includes(day), `${day} is not one of ${days}`);
  assert.deepEqual(lines(root), lines('.').map((line) =>
    line.startsWith('version:') ? 'version: "9.8.7"'
    : line.startsWith('date-released:') ? `date-released: "${day}"`
    : line));
  assert.equal(run(root, '--check').status, 0);
}

test('the citation names the current release', () => {
  const result = run('.', '--check');
  assert.equal(result.status, 0, result.stderr);
});

test('a release without a day takes today', () => {
  const before = today();
  inCopy({ 'package.json': release }, (root) => assertMoved(root, [before, today()]));
});

test('a version already cited keeps its day', () => {
  inCopy({
    'CITATION.cff': (text) => text.replace(/^date-released: .*/m, 'date-released: "2001-01-01"'),
  }, (root) => {
    const before = lines(root);
    assert.equal(run(root).status, 0);
    assert.deepEqual(lines(root), before);
  });
});

test('a missing or repeated line is an error, not a silent pass', () => {
  for (const field of ['version', 'date-released']) {
    for (const count of [0, 2]) {
      const edit = (text) => text.replace(new RegExp(`^${field}: .*\\n`, 'm'), (line) => line.repeat(count));
      inCopy({ 'CITATION.cff': edit }, (root) => {
        for (const result of [run(root, '--check'), run(root)]) {
          assert.equal(result.status, 1);
          assert.match(result.stderr, new RegExp(`${count} lines like ${field}`));
        }
      });
    }
  }
});
