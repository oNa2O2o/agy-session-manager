// Static, read-only inventory. Never loads code from the host, contacts the renderer,
// stops a process, or installs anything. A known build still needs a live smoke test.
import { openSync, closeSync, readSync, fstatSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

function inventory(file) {
  const fd = openSync(file, 'r');
  try {
    const start = fstatSync(fd, { bigint: true });
    const read = (offset, length, max) => {
      if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 1 || length > max || BigInt(offset + length) > start.size) throw Error('invalid ASAR bounds');
      const out = Buffer.alloc(length);
      let n = 0;
      while (n < length) {
        const got = readSync(fd, out, n, length - n, offset + n);
        if (!got) throw Error('incomplete read');
        n += got;
      }
      return out;
    };
    const prefix = read(0, 16, 16);
    const base = 8 + prefix.readUInt32LE(4);
    const len = prefix.readUInt32LE(12);
    if (base < 16 + len || base > 24 + len) throw Error('invalid header');
    const { files } = JSON.parse(read(16, len, 16 * 1024 * 1024).toString());
    const pkg = files['package.json'];
    if (!pkg || pkg.unpacked || !/^\d+$/.test(pkg.offset)) throw Error('missing package');
    const { name, version } = JSON.parse(read(base + Number(pkg.offset), pkg.size, 1024 * 1024).toString());
    if (name !== 'antigravity' || typeof version !== 'string') throw Error('unexpected package');
    const dist = files.dist?.files ?? {};
    const hash = createHash('sha256');
    const chunk = 1024 * 1024;
    for (let offset = 0; offset < Number(start.size); offset += chunk) {
      hash.update(read(offset, Math.min(chunk, Number(start.size) - offset), chunk));
    }
    for (const end of [fstatSync(fd, { bigint: true }), statSync(file, { bigint: true })]) {
      if (['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs'].some(k => start[k] !== end[k])) throw Error('package changed, retry after update');
    }
    return { version, sha256: hash.digest('hex'), meterRendererPresent: !!dist['meter-renderer.js'], meterCollectorPresent: !!dist['meter-collector.js'] };
  } finally { closeSync(fd); }
}

try {
  const file = process.argv[2] ?? join(process.env.LOCALAPPDATA, 'Programs', 'Antigravity', 'resources', 'app.asar');
  console.log(JSON.stringify({ ...inventory(file), check: 'static-only', runtimeCompatibility: 'unverified', recommendation: 'keep-native' }, null, 2));
} catch (e) {
  console.error(JSON.stringify({ error: e.message, recommendation: 'keep-native' }));
  process.exitCode = 1;
}
