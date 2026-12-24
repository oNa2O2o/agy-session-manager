import test from 'node:test';
import assert from 'node:assert/strict';
import { initial } from '../src/model.mjs';
import { compareCandidates, pickBestPrefs, scanLogBuffer, uncompressSnappy } from '../scripts/prefs-sync.mjs';

function encodeVarint(n) {
  const out = [];
  let v = n;
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80);
    v = Math.floor(v / 128);
  }
  out.push(v);
  return Buffer.from(out);
}

function makeLogBatch(seq, entries) {
  const parts = [Buffer.alloc(12)];
  parts[0].writeBigUInt64LE(BigInt(seq), 0);
  parts[0].writeUInt32LE(entries.length, 8);
  for (const { key, val } of entries) {
    const kBuf = Buffer.from(key, 'latin1');
    const vBuf = Buffer.concat([Buffer.from([1]), Buffer.from(val, 'utf8')]);
    parts.push(Buffer.from([1]), encodeVarint(kBuf.length), kBuf, encodeVarint(vBuf.length), vBuf);
  }
  const payload = Buffer.concat(parts);
  const header = Buffer.alloc(7);
  header.writeUInt32LE(0, 0);
  header.writeUInt16LE(payload.length, 4);
  header[6] = 1; // FULL record
  return Buffer.concat([header, payload]);
}

test('未带时间戳的新空端口不会覆盖旧端口的分类数据', () => {
  const emptyNew = {
    source: 'window',
    origin: 'http://127.0.0.1:59001',
    seq: Number.MAX_SAFE_INTEGER,
    mtimeMs: 2000,
    prefs: { ...initial(), revision: 5, projectOf: { a: 'outside-of-project' } },
  };
  const organizedOld = {
    source: 'ldb',
    origin: 'http://127.0.0.1:52200',
    seq: 120,
    mtimeMs: 1000,
    prefs: {
      ...initial(),
      revision: 36,
      folders: { 'f-1': { projectId: 'p1', name: '奇点', createdAt: 1 } },
      folderOf: { s1: 'f-1' },
    },
  };
  assert.ok(compareCandidates(organizedOld, emptyNew) > 0);
  assert.equal(pickBestPrefs([emptyNew, organizedOld]).origin, 'http://127.0.0.1:52200');
});

test('两者均有 updatedAt 时以更新时间戳为准', () => {
  const older = {
    source: 'backup',
    origin: 'file',
    seq: 0,
    mtimeMs: 1000,
    prefs: {
      ...initial(),
      revision: 36,
      updatedAt: 10000,
      folders: { 'f-1': { projectId: 'p1', name: '旧分组', createdAt: 1 } },
    },
  };
  const newer = {
    source: 'log',
    origin: 'http://127.0.0.1:61234',
    seq: 200,
    mtimeMs: 2000,
    prefs: {
      ...initial(),
      revision: 37,
      updatedAt: 20000,
      folders: { 'f-1': { projectId: 'p1', name: '新分组', createdAt: 1 } },
    },
  };
  assert.equal(pickBestPrefs([older, newer]).prefs.folders['f-1'].name, '新分组');
});

test('LevelDB .log 解析可还原跨端口 asm:sidebar:v2 记录', () => {
  const prefs = {
    ...initial(),
    revision: 12,
    updatedAt: 99999,
    folders: { 'f-eve': { projectId: 'p1', name: 'EVE', createdAt: 1 } },
    folderOf: { 's-1': 'f-eve' },
  };
  const logBuf = makeLogBatch(42, [
    { key: '_http://127.0.0.1:54321\x00\x01asm:sidebar:v2', val: JSON.stringify(prefs) },
  ]);
  const records = scanLogBuffer(logBuf, 5000);
  assert.equal(records.length, 1);
  assert.equal(records[0].origin, 'http://127.0.0.1:54321');
  assert.equal(records[0].seq, 42);
  assert.equal(records[0].prefs.folders['f-eve'].name, 'EVE');
});

test('Snappy 解压正确还原 literal + copy 指令', () => {
  // Encodes "abcdabcd" (length 8): literal 4 bytes "abcd", then 1-byte copy len=4 offset=4
  const encoded = Buffer.from([8, 3 << 2, 97, 98, 99, 100, 0x01, 0x04]);
  assert.equal(uncompressSnappy(encoded).toString('utf8'), 'abcdabcd');
});
