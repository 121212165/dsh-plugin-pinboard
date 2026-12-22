/** Store-level lock semantics: 8 real child processes each keep their pin,
 * a stale lock is taken over, a fresh foreign lock fails the write loudly and
 * is left alone (no silent unlocked fallback). @module test/plugin.lock */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

import { addPin, LOCK_STALE_MS, LOCK_TIMEOUT_MS, PinStore } from '../src/plugin.ts';
import type { Pin } from '../src/pins.ts';

const tempDirs: string[] = [];

function newStore(): PinStore {
  const dir = mkdtempSync(join(tmpdir(), 'pinboard-lock-'));
  tempDirs.push(dir);
  return new PinStore(join(dir, 'pins.jsonl'));
}

after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

const writeThrough = (text: string) => (items: Pin[]): Pin[] => {
  const result = addPin(items, text, 'user');
  return result.kind === 'added' ? result.items : items;
};

test('mutate adds under a clean lock and removes the lock afterwards', () => {
  const store = newStore();
  store.warn = (message) => assert.fail(`unexpected warning: ${message}`);
  store.mutate(writeThrough('第一条锁内便签'));
  assert.ok(store.load().some((pin) => pin.text === '第一条锁内便签'));
  assert.ok(!existsSync(`${store.path}.lock`), 'lock must be released');
});

test('8 concurrent child processes each keep their pin line', async () => {
  const store = newStore();
  const markers = Array.from({ length: 8 }, (_, index) => `LOCK-C${index + 1}`);
  const children = markers.map((marker) =>
    spawn(process.execPath, [join(import.meta.dirname, 'mutate-worker.mjs'), store.path, marker], { stdio: 'pipe' }),
  );
  await Promise.all(
    children.map((child) => new Promise<void>((resolve, reject) => {
      let stderr = '';
      child.stderr?.on('data', (chunk) => { stderr += chunk; });
      child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`worker exit ${code}: ${stderr}`))));
      child.on('error', reject);
    })),
  );
  const text = readFileSync(store.path, 'utf8');
  for (const marker of markers) assert.ok(text.includes(marker), `missing ${marker}`);
});

test('a stale lock is taken over', (t) => {
  const now = Date.parse('2026-11-06T00:00:00.000Z');
  t.mock.method(Date, 'now', () => now);
  t.mock.method(Atomics, 'wait', () => 'timed-out' as const);
  const store = newStore();
  const lockPath = `${store.path}.lock`;
  writeFileSync(lockPath, 'held by a dead process');
  const old = new Date(now - LOCK_STALE_MS - 1000);
  utimesSync(lockPath, old, old);
  store.mutate(writeThrough('接管陈锁后的便签'));
  assert.ok(store.load().some((pin) => pin.text === '接管陈锁后的便签'));
  assert.ok(!existsSync(lockPath), 'stale lock must not survive');
});

test('a fresh foreign lock fails the write after the deadline and is left alone', (t) => {
  const start = Date.parse('2026-11-06T00:00:00.000Z');
  let now = start;
  t.mock.method(Date, 'now', () => now);
  const wait = t.mock.method(Atomics, 'wait', () => { now += 10; return 'timed-out' as const; });
  const store = newStore();
  const lockPath = `${store.path}.lock`;
  writeFileSync(lockPath, 'held by a live process');
  utimesSync(lockPath, new Date(start), new Date(start));
  try {
    assert.throws(() => store.mutate(writeThrough('不该写进去的便签')), /store is locked/);
    assert.equal(now - start, LOCK_TIMEOUT_MS, 'must wait out the deadline');
    assert.equal(wait.mock.callCount(), LOCK_TIMEOUT_MS / 10);
    assert.equal(store.load().length, 0, 'nothing was saved without the lock');
    assert.ok(existsSync(lockPath), 'a failed write must not delete a foreign lock');
  } finally {
    rmSync(lockPath, { force: true });
  }
});

test('deleted ids are never recycled: the high-water sidecar survives a restart', () => {
  const store = newStore();
  store.mutate((items) => {
    const result = addPin(items, '第一条', 'user', undefined, { floor: store.highWater() });
    if (result.kind === 'added') store.raiseHighWater(Number.parseInt(result.pin.id, 10));
    return result.kind === 'added' ? result.items : items;
  });
  store.mutate((items) => items.filter((item) => item.id !== '1')); // delete #1
  assert.equal(store.load().length, 0);
  assert.equal(store.highWater(), 1);
  let allocated = '';
  store.mutate((items) => {
    const result = addPin(items, '删除之后的新便签', 'user', undefined, { floor: store.highWater() });
    if (result.kind === 'added') {
      allocated = result.pin.id;
      store.raiseHighWater(Number.parseInt(result.pin.id, 10));
      return result.items;
    }
    return items;
  });
  assert.equal(allocated, '2', 'id 1 is not reused after deletion');
  assert.equal(store.highWater(), 2);
});
