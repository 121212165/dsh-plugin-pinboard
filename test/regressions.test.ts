/** Round 3 audit regressions for pinboard. Each test targets one confirmed
 * defect; the suite is written before the fix and must fail on the snapshot.
 * @module test/regressions */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

import { addPin, findFacts, parseLibrary, parseLine, parseTags, removePin, type Pin } from '../src/pins.ts';
import { PinStore, expandHome } from '../src/plugin.ts';
import { makeHarness } from './harness.ts';

const line = (over: Record<string, unknown>): string =>
  JSON.stringify({ v: 1, id: '1', text: 'ok', at: '2026-10-01T00:00:00.000Z', source: 'user', ...over });

function assertReadableError(result: { kind: string; text: string }, includes: string): void {
  assert.equal(result.kind, 'error', result.text);
  assert.ok(result.text.includes(includes), result.text);
  assert.ok(!/EISDIR|EEXIST|ENOTDIR|EPERM/.test(result.text), `raw fs code leaked: ${result.text}`);
}

test('PB-REG-01 expandHome expands only bare ~, ~/… and ~\\…', () => {
  assert.equal(expandHome('~'), homedir());
  assert.equal(expandHome('~/pins.jsonl'), join(homedir(), 'pins.jsonl'));
  assert.equal(expandHome('~\\pins.jsonl'), join(homedir(), 'pins.jsonl'));
  assert.equal(expandHome('~foo'), '~foo');
  assert.equal(expandHome('~foo/pins.jsonl'), '~foo/pins.jsonl');
});

test('PB-REG-02 blocked dataPath surfaces readable errors instead of raw EISDIR/EEXIST or silent empty', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pinboard-reg-blocked-'));
  try {
    const dirPath = join(root, 'as-dir');
    mkdirSync(dirPath);
    const blocker = join(root, 'blocker');
    writeFileSync(blocker, 'occupied', 'utf8');
    const parentFilePath = join(blocker, 'pins.jsonl');

    for (const [dataPath, label] of [[dirPath, 'dataPath 不是文件'], [parentFilePath, 'dataPath 路径被文件占用']] as const) {
      const h = await (async () => {
        const harness = makeHarness();
        await harness.apply({ dataPath });
        return harness;
      })();
      assertReadableError(h.command('pins').handler({}), label);
      assertReadableError(h.command('pin').handler({ rawInput: '探针便签' }), label);
      assertReadableError(h.command('pins').handler({ rawInput: 'clean' }), label);
      assertReadableError(h.command('facts').handler({ rawInput: 'list' }), label);
      assertReadableError(h.command('facts').handler({ rawInput: 'save 探针事实 #x' }), label);
      const toolPin = await h.tool('pin_add').execute({ text: '探针工具便签' });
      assert.ok(toolPin.includes(label), toolPin);
      assert.ok(!/EISDIR|EEXIST|ENOTDIR|EPERM/.test(toolPin), toolPin);
      const toolSearch = await h.tool('fact_search').execute({ query: '探针' });
      assert.ok(toolSearch.includes(label), toolSearch);
      assert.ok(!/EISDIR|EEXIST|ENOTDIR|EPERM/.test(toolSearch), toolSearch);
      assert.equal(h.sectionText(), '');
    }

    const direct = new PinStore(dirPath);
    assert.throws(() => direct.load(), /dataPath 不是文件/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('PB-REG-03 parseLine rejects blank text/id and normalizes multiline text and tags; save keeps bad lines', () => {
  assert.equal(parseLine(line({ text: '   ' })), null);
  assert.equal(parseLine(line({ id: '   ' })), null);

  const multi = parseLine(line({ text: '第一行\n- 第二行', tags: [' 标签 '] }))!;
  assert.equal(multi.text, '第一行 - 第二行');
  assert.deepEqual(multi.tags, ['标签']);

  const badTags = parseLine(line({ text: '保留正文', tags: ['ok', ''] }))!;
  assert.equal(badTags.text, '保留正文');
  assert.equal(badTags.tags, undefined, 'malformed tags lose only the tags');

  const badExpiry = parseLine(line({ text: '坏过期', expiresAt: 12345 }))!;
  assert.equal(badExpiry.expiresAt, undefined);

  const parsed = parseLibrary([
    line({ id: '1', text: '好便签' }),
    line({ id: '2', text: '   ' }),
    line({ id: '3', text: 'line1\nline2' }),
  ].join('\n'));
  assert.equal(parsed.items.length, 2);
  assert.equal(parsed.skipped, 1);

  const dir = mkdtempSync(join(tmpdir(), 'pinboard-reg-badline-'));
  try {
    const path = join(dir, 'pins.jsonl');
    const badRaw = line({ id: '9', text: '   ' });
    writeFileSync(path, [line({ id: '1', text: 'existing' }), badRaw, '{broken'].join('\n') + '\n', 'utf8');
    const store = new PinStore(path);
    store.mutate((items) => {
      const result = addPin(items, 'new pin', 'user');
      return result.kind === 'added' ? result.items : items;
    });
    const after = readFileSync(path, 'utf8');
    assert.ok(after.includes(badRaw), 'blank-text raw line kept verbatim');
    assert.ok(after.includes('{broken'), 'broken raw line kept verbatim');
    assert.equal(parseLibrary(after).skipped, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('PB-REG-04 duplicate ids are identity-scoped in addPin and removePin', () => {
  const items: Pin[] = [
    { v: 1, id: '1', text: '便签', at: '2026-10-01T00:00:00.000Z', source: 'user' },
    { v: 1, id: '1', text: '事实', at: '2026-10-01T00:00:00.000Z', source: 'user', kind: 'fact' },
  ];
  const removed = removePin(items, '1', 'pin');
  assert.equal(removed.items.length, 1, 'unpin must not delete the fact sharing the id');
  assert.equal(removed.items[0]!.text, '事实');
  assert.equal(removed.items[0]!.kind, 'fact');

  const merged = addPin(items, '便签', 'user', undefined, { tags: ['标签'] });
  assert.equal(merged.kind, 'duplicate');
  if (merged.kind !== 'duplicate') return;
  assert.equal(merged.items?.length, 2);
  assert.deepEqual(merged.items?.[0]?.tags, ['标签']);
  assert.equal(merged.items?.[1]?.kind, 'fact', 'the fact keeps its kind');
  assert.equal(merged.items?.[1]?.tags, undefined, 'the fact keeps its own tags');
});

test('PB-REG-05 parseTags strips repeated leading # so the tag is searchable', () => {
  assert.deepEqual(parseTags('笔记 ##标签'), { text: '笔记', tags: ['标签'] });
  const rows: Pin[] = [
    { v: 1, id: '1', text: '笔记', at: '2026-10-01T00:00:00.000Z', source: 'user', kind: 'fact', tags: ['标签'] },
  ];
  assert.equal(findFacts(rows, '#标签').length, 1);
  assert.equal(findFacts(rows, '##标签').length, 1);
});

test('PB-REG-06 /facts import --from without a value errors instead of importing the default file', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pinboard-reg-import-'));
  try {
    const defaultFacts = join(root, 'default-facts.jsonl');
    writeFileSync(defaultFacts, JSON.stringify({ text: '默认文件事实' }) + '\n', 'utf8');
    const h = makeHarness();
    await h.apply({ factsPath: defaultFacts });

    for (const rawInput of ['import --from', 'import --from=']) {
      const bad = h.command('facts').handler({ rawInput });
      assertReadableError(bad, '用法：/facts import');
      assert.ok(h.command('facts').handler({ rawInput: 'list' }).text.includes('事实库是空的'), 'default facts were not imported');
    }

    const spacedDir = join(root, 'space dir');
    mkdirSync(spacedDir);
    const other = join(spacedDir, 'other facts.jsonl');
    writeFileSync(other, JSON.stringify({ text: '带空格路径事实', tags: ['导入'] }) + '\n', 'utf8');
    const ok = h.command('facts').handler({ rawInput: `import --from "${other}"` });
    assert.equal(ok.kind, 'success', ok.text);
    assert.ok(ok.text.includes('新增 1 条'), ok.text);
    assert.ok(h.command('facts').handler({ rawInput: 'find 带空格路径' }).text.includes('带空格路径事实'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('PB-REG-07 rename failure removes the temp file and releases the lock', { skip: process.platform !== 'win32' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'pinboard-reg-rename-'));
  const path = join(dir, 'pins.jsonl');
  const append = (text: string) => (items: Pin[]): Pin[] => {
    const result = addPin(items, text, 'user');
    return result.kind === 'added' ? result.items : items;
  };
  try {
    const store = new PinStore(path);
    store.mutate(append('first'));
    chmodSync(path, 0o444);
    assert.throws(() => store.mutate(append('second')), /EPERM|EACCES|EBUSY/);
    const leftovers = readdirSync(dir).filter((name) => name.startsWith('.pins-') && name.endsWith('.tmp'));
    assert.deepEqual(leftovers, [], 'failed rename must not leak a temp file');
    assert.equal(existsSync(`${path}.lock`), false, 'lock must be released');
    assert.equal(store.load().length, 1, 'original file remains intact');
  } finally {
    try { chmodSync(path, 0o666); } catch {}
    rmSync(dir, { recursive: true, force: true });
  }
});

test('PB-REG-08 equal-time fact order is deterministic (id desc) in findFacts and /facts list', async () => {
  const at = '2026-10-01T00:00:00.000Z';
  const mk = (id: string): Pin => ({ v: 1, id, text: '同分', at, source: 'user', kind: 'fact' });
  const rows = [mk('1'), mk('2'), mk('3')];
  const forward = findFacts(rows, '同分').map((entry) => entry.pin.id);
  const backward = findFacts([...rows].reverse(), '同分').map((entry) => entry.pin.id);
  assert.deepEqual(forward, ['3', '2', '1']);
  assert.deepEqual(backward, forward);

  for (const order of [[mk('1'), mk('2'), mk('3')], [mk('3'), mk('2'), mk('1')]]) {
    const h = makeHarness();
    writeFileSync(h.dataPath, order.map((pin) => JSON.stringify(pin)).join('\n') + '\n', 'utf8');
    await h.apply({});
    const listed = h.command('facts').handler({ rawInput: 'list' }).text;
    const ids = [...listed.matchAll(/\[#(\d+)\]/g)].map((match) => match[1]);
    assert.deepEqual(ids, ['3', '2', '1']);
  }
});