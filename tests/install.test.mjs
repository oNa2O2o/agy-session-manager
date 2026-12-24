import test from 'node:test';
import assert from 'node:assert/strict';
import { buildConfig, detectWaitPorts, extractLocalPort, mergeBackupEntries, parseArgs } from '../scripts/install.mjs';

test('默认安装参数开启替换原有快捷方式', () => {
  const opts = parseArgs([]);
  assert.equal(opts.command, 'install');
  assert.equal(opts.replaceShortcuts, true);
  assert.equal(opts.autoDetectArmorPort, true);
  assert.equal(opts.waitPorts, null);

  const keep = parseArgs(['install', '--keep-original', '--wait-ports=50100,10808,50100']);
  assert.equal(keep.replaceShortcuts, false);
  assert.deepEqual(keep.waitPorts, [50100, 10808]);
});

test('自动解析本地代理端口且忽略远端或非法 URL', () => {
  assert.equal(extractLocalPort('http://127.0.0.1:10808'), 10808);
  assert.equal(extractLocalPort('http://localhost:7890'), 7890);
  assert.equal(extractLocalPort('https://example.com:443'), null);
  assert.equal(extractLocalPort('not-a-url'), null);

  const ports = detectWaitPorts({
    startupProxyInfo: { path: 'x' },
    armorConfig: { divert: { port: 50100, proxy: 'http://127.0.0.1:10808' } },
  });
  assert.deepEqual(ports, [50100, 10808]);

  const noArmor = detectWaitPorts({ appExe: '', startupProxyInfo: null, armorConfig: null });
  assert.deepEqual(noArmor, []);
});

test('重复安装时不覆盖原始快捷方式备份，也不把启动器自身记作原目标', () => {
  const launcher = 'C:\\Users\\u\\AppData\\Local\\AntigravitySessionManager\\AntigravityLauncher.exe';
  const origDesktop = {
    path: 'C:\\Users\\u\\Desktop\\Antigravity.lnk',
    targetPath: 'C:\\Users\\u\\AppData\\Local\\Programs\\antigravity\\Antigravity.exe',
    workingDirectory: 'C:\\Users\\u\\AppData\\Local\\Programs\\antigravity',
    arguments: '',
    iconLocation: 'C:\\Users\\u\\AppData\\Local\\Programs\\antigravity\\Antigravity.exe,0',
    description: '',
  };
  const first = mergeBackupEntries({}, [origDesktop], launcher);
  const key = origDesktop.path.toLowerCase();
  assert.equal(first[key].targetPath, origDesktop.targetPath);

  // Re-install sees the shortcut already pointing to launcher
  const second = mergeBackupEntries(
    first,
    [{ ...origDesktop, targetPath: launcher }],
    launcher
  );
  assert.equal(second[key].targetPath, origDesktop.targetPath);

  const cfg = buildConfig({ appExe: origDesktop.targetPath, asmDir: 'C:\\asm', nodeExe: 'node.exe', waitPorts: [50100, 50100, -1] });
  assert.deepEqual(cfg.waitPorts, [50100]);
});
