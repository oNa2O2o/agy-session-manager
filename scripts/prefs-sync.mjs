// Cross-port persistence for ASM sidebar preferences.
// Antigravity binds a new loopback port (http://127.0.0.1:<port>) on each restart,
// which isolates Chromium localStorage by origin. This module recovers the newest
// valid ASM preference state across previous loopback origins in Chromium LevelDB
// and the local backup file, keeping both in sync without any background service.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { decode } from '../src/model.mjs';

const STORAGE_KEY = 'asm:sidebar:v2';
const LEGACY_KEY = 'asm:sidebar:v1';
const LEVELDB_MAGIC = '57fb808b247547db';
const BLOCK_SIZE = 32768;

export function defaultLevelDbDir() {
  if (process.platform === 'win32' && process.env.APPDATA) {
    return join(process.env.APPDATA, 'Antigravity', 'Local Storage', 'leveldb');
  }
  if (process.platform === 'darwin') {
    return join(homedir(), 'Library', 'Application Support', 'Antigravity', 'Local Storage', 'leveldb');
  }
  return join(homedir(), '.config', 'Antigravity', 'Local Storage', 'leveldb');
}

function readVarint(buf, pos) {
  let val = 0;
  let shift = 0;
  while (pos < buf.length) {
    const b = buf[pos++];
    val += (b & 0x7f) * Math.pow(2, shift);
    if (!(b & 0x80)) return [val, pos];
    shift += 7;
    if (shift > 56) throw Error('varint overflow');
  }
  throw Error('varint eof');
}

export function uncompressSnappy(buf) {
  let [len, pos] = readVarint(buf, 0);
  if (!Number.isSafeInteger(len) || len < 0 || len > 32 * 1024 * 1024) throw Error('invalid snappy length');
  const out = Buffer.allocUnsafe(len);
  let op = 0;
  while (pos < buf.length && op < len) {
    const tag = buf[pos++];
    const type = tag & 3;
    if (type === 0) {
      let l = tag >>> 2;
      if (l < 60) {
        l += 1;
      } else {
        const extra = l - 59;
        l = 0;
        for (let i = 0; i < extra; i++) l |= buf[pos++] << (8 * i);
        l += 1;
      }
      if (pos + l > buf.length || op + l > len) throw Error('snappy literal bounds');
      buf.copy(out, op, pos, pos + l);
      pos += l;
      op += l;
    } else {
      let l;
      let offset;
      if (type === 1) {
        l = ((tag >>> 2) & 7) + 4;
        offset = ((tag & 0xe0) << 3) | buf[pos++];
      } else if (type === 2) {
        l = (tag >>> 2) + 1;
        offset = buf[pos] | (buf[pos + 1] << 8);
        pos += 2;
      } else {
        l = (tag >>> 2) + 1;
        offset = (buf[pos] | (buf[pos + 1] << 8) | (buf[pos + 2] << 16) | (buf[pos + 3] << 24)) >>> 0;
        pos += 4;
      }
      if (offset === 0 || offset > op || op + l > len) throw Error('snappy copy bounds');
      for (let i = 0; i < l; i++) {
        out[op] = out[op - offset];
        op++;
      }
    }
  }
  return out.subarray(0, op);
}

function decodeStorageValue(val) {
  if (!val || val.length === 0) return '';
  if (val[0] === 0) return val.subarray(1).toString('utf16le');
  if (val[0] === 1) return val.subarray(1).toString('utf8');
  return val.toString('utf8');
}

function parseOriginKey(rawKey) {
  const text = rawKey.toString('latin1');
  if (!text.includes(STORAGE_KEY) && !text.includes(LEGACY_KEY)) return null;
  const m = text.match(/https?:\/\/127\.0\.0\.1:\d+/);
  if (!m) return null;
  const key = text.includes(STORAGE_KEY) ? STORAGE_KEY : LEGACY_KEY;
  return { origin: m[0], key };
}

function parseSstEntries(block) {
  if (block.length < 4) return [];
  const numRestarts = block.readUInt32LE(block.length - 4);
  const limit = block.length - 4 - numRestarts * 4;
  if (limit < 0 || limit > block.length) return [];
  let pos = 0;
  let lastKey = Buffer.alloc(0);
  const out = [];
  while (pos < limit) {
    let shared, nonShared, valLen;
    [shared, pos] = readVarint(block, pos);
    [nonShared, pos] = readVarint(block, pos);
    [valLen, pos] = readVarint(block, pos);
    if (shared > lastKey.length || pos + nonShared + valLen > limit) break;
    const key = Buffer.concat([lastKey.subarray(0, shared), block.subarray(pos, pos + nonShared)]);
    pos += nonShared;
    const val = block.subarray(pos, pos + valLen);
    pos += valLen;
    lastKey = key;
    out.push({ key, val });
  }
  return out;
}

export function scanLdbBuffer(buf, mtimeMs = 0) {
  const records = [];
  if (!buf || buf.length < 48) return records;
  if (buf.subarray(buf.length - 8).toString('hex') !== LEVELDB_MAGIC) return records;
  try {
    let p = buf.length - 48;
    [, p] = readVarint(buf, p);
    [, p] = readVarint(buf, p);
    const [idxOff, p3] = readVarint(buf, p);
    const [idxSize] = readVarint(buf, p3);
    const readBlock = (off, sz) => {
      if (off < 0 || sz < 0 || off + sz + 1 > buf.length) throw Error('block bounds');
      const type = buf[off + sz];
      const slice = buf.subarray(off, off + sz);
      return type === 1 ? uncompressSnappy(slice) : slice;
    };
    const idxBlock = readBlock(idxOff, idxSize);
    for (const entry of parseSstEntries(idxBlock)) {
      const [boff, bp] = readVarint(entry.val, 0);
      const [bsize] = readVarint(entry.val, bp);
      const dataBlock = readBlock(boff, bsize);
      for (const kv of parseSstEntries(dataBlock)) {
        if (kv.key.length < 8) continue;
        const trailer = kv.key.readBigUInt64LE(kv.key.length - 8);
        const valueType = Number(trailer & 0xffn);
        if (valueType !== 1) continue; // ignore tombstones
        const seq = Number(trailer >> 8n);
        const userKey = kv.key.subarray(0, kv.key.length - 8);
        const info = parseOriginKey(userKey);
        if (!info) continue;
        const raw = decodeStorageValue(kv.val);
        try {
          const prefs = decode(raw);
          records.push({ source: 'ldb', origin: info.origin, key: info.key, seq, mtimeMs, prefs });
        } catch {}
      }
    }
  } catch {}
  return records;
}

export function scanLogBuffer(buf, mtimeMs = 0) {
  const records = [];
  if (!buf || buf.length < 7) return records;
  let offset = 0;
  let chunks = [];
  const consumeBatch = payload => {
    if (payload.length < 12) return;
    try {
      const baseSeq = Number(payload.readBigUInt64LE(0));
      const count = payload.readUInt32LE(8);
      let p = 12;
      for (let i = 0; i < count && p < payload.length; i++) {
        const tag = payload[p++];
        let kLen;
        [kLen, p] = readVarint(payload, p);
        if (p + kLen > payload.length) break;
        const key = payload.subarray(p, p + kLen);
        p += kLen;
        if (tag === 1) {
          let vLen;
          [vLen, p] = readVarint(payload, p);
          if (p + vLen > payload.length) break;
          const val = payload.subarray(p, p + vLen);
          p += vLen;
          const info = parseOriginKey(key);
          if (!info) continue;
          const raw = decodeStorageValue(val);
          try {
            const prefs = decode(raw);
            records.push({ source: 'log', origin: info.origin, key: info.key, seq: baseSeq + i, mtimeMs, prefs });
          } catch {}
        } else if (tag !== 0) {
          break;
        }
      }
    } catch {}
  };

  while (offset + 7 <= buf.length) {
    const rem = BLOCK_SIZE - (offset % BLOCK_SIZE);
    if (rem < 7) {
      offset += rem;
      continue;
    }
    const len = buf.readUInt16LE(offset + 4);
    const type = buf[offset + 6];
    if (type === 0 && len === 0) {
      offset += rem;
      continue;
    }
    if (offset + 7 + len > buf.length) break;
    const data = buf.subarray(offset + 7, offset + 7 + len);
    offset += 7 + len;
    if (type === 1) {
      chunks = [];
      consumeBatch(data);
    } else if (type === 2) {
      chunks = [data];
    } else if (type === 3) {
      if (chunks.length) chunks.push(data);
    } else if (type === 4) {
      if (chunks.length) {
        chunks.push(data);
        consumeBatch(Buffer.concat(chunks));
        chunks = [];
      }
    } else {
      chunks = [];
    }
  }
  return records;
}

export function scanLevelDbDir(dir = defaultLevelDbDir()) {
  const records = [];
  if (!dir || !existsSync(dir)) return records;
  let names;
  try {
    names = readdirSync(dir);
  } catch {
    return records;
  }
  for (const name of names) {
    const full = join(dir, name);
    try {
      const st = statSync(full);
      if (!st.isFile() || st.size > 64 * 1024 * 1024) continue;
      if (/\.ldb$/i.test(name)) {
        records.push(...scanLdbBuffer(readFileSync(full), st.mtimeMs));
      } else if (/\.log$/i.test(name)) {
        records.push(...scanLogBuffer(readFileSync(full), st.mtimeMs));
      }
    } catch {}
  }
  return records;
}

export function richness(p) {
  if (!p || typeof p !== 'object') return 0;
  return (
    Object.keys(p.folders || {}).length * 10 +
    Object.keys(p.folderOf || {}).length * 3 +
    Object.keys(p.sessions || {}).length * 2 +
    Object.keys(p.projects || {}).length * 4 +
    Object.keys(p.projectNames || {}).length * 4 +
    Object.keys(p.sessionRanks || {}).length * 2
  );
}

export function hasUserOrganization(p) {
  return richness(p) > 0;
}

export function compareCandidates(a, b) {
  const pa = a.prefs;
  const pb = b.prefs;
  const aOrg = hasUserOrganization(pa);
  const bOrg = hasUserOrganization(pb);
  const aTs = Number.isFinite(pa.updatedAt) ? pa.updatedAt : 0;
  const bTs = Number.isFinite(pb.updatedAt) ? pb.updatedAt : 0;

  // When both records carry explicit updatedAt timestamps, the newer real edit wins
  // (ignoring untouched initial revision=0 placeholders).
  if (aTs > 0 && bTs > 0 && (pa.revision || 0) > 0 && (pb.revision || 0) > 0) {
    if (aTs !== bTs) return aTs - bTs;
  }

  // Never let an empty/auto-initialized state on a fresh port beat an organized legacy state.
  if (aOrg !== bOrg) return aOrg ? 1 : -1;

  // Prefer higher revision when comparing organized states (or legacy states without timestamps).
  const aRev = pa.revision || 0;
  const bRev = pb.revision || 0;
  if (aRev !== bRev) return aRev - bRev;

  const aRich = richness(pa);
  const bRich = richness(pb);
  if (aRich !== bRich) return aRich - bRich;

  if (aTs !== bTs) return aTs - bTs;
  if ((a.seq || 0) !== (b.seq || 0)) return (a.seq || 0) - (b.seq || 0);
  return (a.mtimeMs || 0) - (b.mtimeMs || 0);
}

export function pickBestPrefs(candidates) {
  const valid = (candidates || []).filter(c => c && c.prefs && c.prefs.v === 2);
  if (!valid.length) return null;
  let best = valid[0];
  for (let i = 1; i < valid.length; i++) {
    if (compareCandidates(valid[i], best) > 0) best = valid[i];
  }
  return best;
}

function writeAtomic(file, text) {
  mkdirSync(join(file, '..'), { recursive: true });
  const tmp = file + '.' + process.pid + '.tmp';
  writeFileSync(tmp, text, { mode: 0o600 });
  try {
    renameSync(tmp, file);
  } finally {
    rmSync(tmp, { force: true });
  }
}

export function loadBackupCandidate(backupFile) {
  if (!backupFile || !existsSync(backupFile)) return null;
  try {
    const st = statSync(backupFile);
    const prefs = decode(readFileSync(backupFile, 'utf8'));
    return { source: 'backup', origin: 'file', seq: 0, mtimeMs: st.mtimeMs, prefs };
  } catch {
    return null;
  }
}

export async function syncWindowPrefs(client, { backupFile, levelDbDir = defaultLevelDbDir() } = {}) {
  const state = await client.evaluate(`(() => ({
    origin: location.origin,
    raw: localStorage.getItem(${JSON.stringify(STORAGE_KEY)}) ?? localStorage.getItem(${JSON.stringify(LEGACY_KEY)})
  }))()`);

  const candidates = [];
  let currentCandidate = null;
  if (state?.raw) {
    try {
      currentCandidate = { source: 'window', origin: state.origin, seq: Number.MAX_SAFE_INTEGER, mtimeMs: Date.now(), prefs: decode(state.raw) };
      candidates.push(currentCandidate);
    } catch {}
  }

  const backupCand = loadBackupCandidate(backupFile);
  if (backupCand) candidates.push(backupCand);

  const ldbRecords = scanLevelDbDir(levelDbDir);
  candidates.push(...ldbRecords);

  const best = pickBestPrefs(candidates);
  if (!best) return { synced: false, source: null };

  const bestJson = JSON.stringify(best.prefs);
  let restoredToWindow = false;
  if (!currentCandidate || compareCandidates(best, currentCandidate) > 0) {
    const withTs = Number.isFinite(best.prefs.updatedAt) ? best.prefs : { ...best.prefs, updatedAt: Date.now() };
    const payload = JSON.stringify(withTs);
    await client.evaluate(`(() => { localStorage.setItem(${JSON.stringify(STORAGE_KEY)}, ${JSON.stringify(payload)}); return true; })()`);
    restoredToWindow = true;
    if (backupFile) writeAtomic(backupFile, payload);
    return {
      synced: true,
      restoredToWindow,
      source: best.source,
      origin: best.origin,
      revision: withTs.revision,
      folders: Object.keys(withTs.folders || {}).length,
    };
  }

  if (backupFile && (!backupCand || compareCandidates(best, backupCand) > 0)) {
    writeAtomic(backupFile, bestJson);
  }
  return {
    synced: false,
    restoredToWindow: false,
    source: best.source,
    origin: best.origin,
    revision: best.prefs.revision,
    folders: Object.keys(best.prefs.folders || {}).length,
  };
}
