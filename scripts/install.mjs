// Windows launcher compiler & shortcut installer for ASM (agy-session-manager).
// Default behavior: compiles src/launcher/Launch.cs into %LOCALAPPDATA%\AntigravitySessionManager\AntigravityLauncher.exe
// and replaces existing Antigravity.lnk shortcuts (Desktop, Start Menu, Taskbar) while backing up originals for clean uninstall.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_DIR = resolve(fileURLToPath(new URL('../', import.meta.url)));
const LAUNCHER_SRC = join(REPO_DIR, 'src', 'launcher', 'Launch.cs');
const STATE_DIR = join(homedir(), '.antigravity-session-manager');
const BACKUP_FILE = join(STATE_DIR, 'shortcut-backup.json');

export function parseArgs(argv = []) {
  const opts = {
    command: 'install',
    replaceShortcuts: true,
    createDesktopIfMissing: true,
    waitPorts: null, // null = auto-detect
    autoDetectArmorPort: true,
  };
  for (const arg of argv) {
    if (['install', 'uninstall', 'status'].includes(arg)) {
      opts.command = arg;
    } else if (arg === '--keep-original') {
      opts.replaceShortcuts = false;
    } else if (arg === '--no-create') {
      opts.createDesktopIfMissing = false;
    } else if (arg === '--no-wait-ports') {
      opts.waitPorts = [];
      opts.autoDetectArmorPort = false;
    } else if (arg.startsWith('--wait-ports=')) {
      const list = arg
        .slice('--wait-ports='.length)
        .split(',')
        .map(s => Number(s.trim()))
        .filter(n => Number.isInteger(n) && n > 0 && n <= 65535);
      opts.waitPorts = [...new Set(list)];
    } else if (arg === '--help' || arg === '-h') {
      opts.command = 'help';
    } else {
      throw Error('未知参数：' + arg);
    }
  }
  return opts;
}

export function extractLocalPort(urlStr) {
  if (!urlStr || typeof urlStr !== 'string') return null;
  try {
    const u = new URL(urlStr);
    if (!['127.0.0.1', 'localhost', '::1'].includes(u.hostname)) return null;
    const port = Number(u.port);
    return Number.isInteger(port) && port > 0 && port <= 65535 ? port : null;
  } catch {
    return null;
  }
}

export function detectWaitPorts({ appExe, startupProxyInfo = null, armorConfig = null } = {}) {
  const ports = [];
  const add = p => {
    if (Number.isInteger(p) && p > 0 && p <= 65535 && !ports.includes(p)) ports.push(p);
  };
  const armorBackup = appExe ? join(dirname(appExe), 'resources', 'app.asar.armor-orig') : '';
  const hasArmor = Boolean((armorBackup && existsSync(armorBackup)) || startupProxyInfo);

  if (armorConfig && typeof armorConfig === 'object') {
    const divertPort = Number(armorConfig?.divert?.port);
    if (hasArmor || divertPort) add(divertPort || 50100);
    const upstreamPort = extractLocalPort(armorConfig?.divert?.proxy);
    if (upstreamPort) add(upstreamPort);
  } else if (hasArmor) {
    add(50100);
  }
  return ports;
}

export function mergeBackupEntries(existing = {}, found = [], launcherExe = '') {
  const out = { ...existing };
  const launcherNorm = launcherExe.toLowerCase();
  for (const item of found) {
    if (!item?.path) continue;
    const key = item.path.toLowerCase();
    if (out[key]) continue; // never overwrite original backup on reinstall
    if (item.targetPath && item.targetPath.toLowerCase() === launcherNorm) continue;
    out[key] = {
      path: item.path,
      targetPath: item.targetPath || '',
      arguments: item.arguments || '',
      workingDirectory: item.workingDirectory || '',
      iconLocation: item.iconLocation || '',
      description: item.description || '',
      backedUpAt: new Date().toISOString(),
    };
  }
  return out;
}

export function buildConfig({ appExe, asmDir, nodeExe, waitPorts, autoDetectArmorPort = true }) {
  return {
    appExe,
    asmDir,
    nodeExe,
    waitPorts: [...new Set((waitPorts || []).filter(p => Number.isInteger(p) && p > 0 && p <= 65535))],
    autoDetectArmorPort: Boolean(autoDetectArmorPort),
  };
}

function runPsJson(scriptBody, inputObj = {}) {
  const payloadB64 = Buffer.from(JSON.stringify(inputObj), 'utf8').toString('base64');
  const script = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$InputJson = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${payloadB64}'))
$Data = if ($InputJson) { $InputJson | ConvertFrom-Json } else { @{} }
${scriptBody}
`;
  const out = execFileSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', script],
    { windowsHide: true, encoding: 'utf8', timeout: 20000 }
  ).trim();
  return out ? JSON.parse(out) : null;
}

function discoverShortcuts() {
  return runPsJson(`
$w = New-Object -ComObject WScript.Shell
$dirs = @(
  [Environment]::GetFolderPath('Desktop'),
  (Join-Path $env:APPDATA 'Microsoft\\Windows\\Start Menu\\Programs'),
  (Join-Path $env:APPDATA 'Microsoft\\Internet Explorer\\Quick Launch\\User Pinned\\TaskBar')
)
$found = @()
foreach ($d in $dirs) {
  if (-not (Test-Path -LiteralPath $d)) { continue }
  Get-ChildItem -LiteralPath $d -Filter '*.lnk' -Recurse -Depth 2 -ErrorAction SilentlyContinue | ForEach-Object {
    if ($_.Name -ieq 'Antigravity.lnk') {
      $s = $w.CreateShortcut($_.FullName)
      $found += [pscustomobject]@{
        path = $_.FullName
        targetPath = $s.TargetPath
        arguments = $s.Arguments
        workingDirectory = $s.WorkingDirectory
        iconLocation = $s.IconLocation
        description = $s.Description
      }
    }
  }
}
$startupLink = Join-Path ([Environment]::GetFolderPath('Startup')) 'Antigravity-Armor-Proxy.lnk'
$armor = $null
if (Test-Path -LiteralPath $startupLink) {
  $as = $w.CreateShortcut($startupLink)
  $armor = [pscustomobject]@{
    path = $startupLink
    workingDirectory = $as.WorkingDirectory
    arguments = $as.Arguments
  }
}
[pscustomobject]@{
  desktopDir = [Environment]::GetFolderPath('Desktop')
  shortcuts = @($found)
  armorStartup = $armor
} | ConvertTo-Json -Depth 5 -Compress
`);
}

function writeShortcut(spec) {
  runPsJson(`
$w = New-Object -ComObject WScript.Shell
$targetFile = $Data.path
$dir = Split-Path -Parent $targetFile
if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
$saveTo = $targetFile
$useTemp = $false
try {
  $s = $w.CreateShortcut($saveTo)
  $s.TargetPath = [string]$Data.targetPath
  $s.Arguments = [string]$Data.arguments
  $s.WorkingDirectory = [string]$Data.workingDirectory
  if ($Data.iconLocation) { $s.IconLocation = [string]$Data.iconLocation }
  if ($Data.description) { $s.Description = [string]$Data.description }
  $s.Save()
} catch {
  $useTemp = $true
}
if ($useTemp) {
  $tmp = Join-Path $env:TEMP ('asm-lnk-' + $PID + '.lnk')
  $s = $w.CreateShortcut($tmp)
  $s.TargetPath = [string]$Data.targetPath
  $s.Arguments = [string]$Data.arguments
  $s.WorkingDirectory = [string]$Data.workingDirectory
  if ($Data.iconLocation) { $s.IconLocation = [string]$Data.iconLocation }
  if ($Data.description) { $s.Description = [string]$Data.description }
  $s.Save()
  [IO.File]::Copy($tmp, $targetFile, $true)
  Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
}
'{"ok":true}'
`, spec);
}

function findCsc() {
  const windir = process.env.windir || 'C:\\Windows';
  const candidates = [
    join(windir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    join(windir, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  throw Error('未找到 .NET Framework 4 编译器 (csc.exe)');
}

function loadBackupFile() {
  if (!existsSync(BACKUP_FILE)) return {};
  try {
    return JSON.parse(readFileSync(BACKUP_FILE, 'utf8')) || {};
  } catch {
    return {};
  }
}

function saveBackupFile(obj) {
  mkdirSync(STATE_DIR, { recursive: true });
  const tmp = BACKUP_FILE + '.' + process.pid + '.tmp';
  writeFileSync(tmp, JSON.stringify(obj, null, 2), { mode: 0o600 });
  try {
    renameSync(tmp, BACKUP_FILE);
  } finally {
    rmSync(tmp, { force: true });
  }
}

function compileLauncher(installDir, launcherExe) {
  mkdirSync(installDir, { recursive: true });
  const csc = findCsc();
  const tmpExe = join(installDir, `AntigravityLauncher.${process.pid}.tmp.exe`);
  try {
    execFileSync(
      csc,
      [
        '/nologo',
        '/optimize+',
        '/codepage:65001',
        '/target:winexe',
        `/out:${tmpExe}`,
        '/r:System.Windows.Forms.dll',
        '/r:System.Drawing.dll',
        '/r:System.Runtime.Serialization.dll',
        LAUNCHER_SRC,
      ],
      { windowsHide: true, encoding: 'utf8', timeout: 25000 }
    );
    renameSync(tmpExe, launcherExe);
  } finally {
    rmSync(tmpExe, { force: true });
  }
}

function readArmorConfig(armorStartup) {
  const wd = armorStartup?.workingDirectory;
  if (!wd) return null;
  const cfgFile = join(wd, 'agarmor.config.json');
  if (!existsSync(cfgFile)) return null;
  try {
    return JSON.parse(readFileSync(cfgFile, 'utf8'));
  } catch {
    return null;
  }
}

function ensureWindows() {
  if (process.platform !== 'win32') {
    throw Error('快捷方式安装器目前仅支持 Windows');
  }
}

function install(opts) {
  ensureWindows();
  const localAppData = process.env.LOCALAPPDATA;
  if (!localAppData) throw Error('缺少 LOCALAPPDATA 环境变量');
  const installDir = join(localAppData, 'AntigravitySessionManager');
  const launcherExe = join(installDir, 'AntigravityLauncher.exe');
  const configFile = join(installDir, 'launcher.json');

  const env = discoverShortcuts();
  const shortcuts = Array.isArray(env?.shortcuts) ? env.shortcuts : [];
  const defaultAppExe = join(localAppData, 'Programs', 'antigravity', 'Antigravity.exe');
  const existingBackup = loadBackupFile();

  // Resolve real Antigravity.exe path (prefer existing shortcut or backup, fallback to standard path)
  let appExe = defaultAppExe;
  if (!existsSync(appExe)) {
    const fromShortcut = shortcuts.find(
      s => s.targetPath && /antigravity\.exe$/i.test(s.targetPath) && existsSync(s.targetPath)
    );
    const fromBackup = Object.values(existingBackup).find(
      b => b.targetPath && /antigravity\.exe$/i.test(b.targetPath) && existsSync(b.targetPath)
    );
    appExe = fromShortcut?.targetPath || fromBackup?.targetPath || defaultAppExe;
  }
  if (!existsSync(appExe)) {
    throw Error('未找到 Antigravity.exe：' + appExe);
  }

  const armorConfig = readArmorConfig(env?.armorStartup);
  const waitPorts =
    opts.waitPorts !== null
      ? opts.waitPorts
      : detectWaitPorts({ appExe, startupProxyInfo: env?.armorStartup, armorConfig });

  const cfg = buildConfig({
    appExe,
    asmDir: REPO_DIR,
    nodeExe: process.execPath,
    waitPorts,
    autoDetectArmorPort: opts.autoDetectArmorPort,
  });

  compileLauncher(installDir, launcherExe);
  writeFileSync(configFile, JSON.stringify(cfg, null, 2), 'utf8');

  const updated = [];
  if (opts.replaceShortcuts) {
    const eligible = shortcuts.filter(s => {
      const t = (s.targetPath || '').toLowerCase();
      return !t || t.endsWith('\\antigravity.exe') || t === launcherExe.toLowerCase() || t.includes('antigravitylaunchwait');
    });
    const mergedBackup = mergeBackupEntries(existingBackup, eligible, launcherExe);
    saveBackupFile(mergedBackup);

    for (const s of eligible) {
      writeShortcut({
        path: s.path,
        targetPath: launcherExe,
        arguments: '',
        workingDirectory: installDir,
        iconLocation: `${appExe},0`,
        description: 'Antigravity (ASM 侧栏自动启动)',
      });
      updated.push({ path: s.path, action: 'replaced' });
    }

    const hasDesktop = eligible.some(s => dirname(s.path).toLowerCase() === (env.desktopDir || '').toLowerCase());
    if (!hasDesktop && opts.createDesktopIfMissing && env.desktopDir) {
      const desktopLink = join(env.desktopDir, 'Antigravity.lnk');
      writeShortcut({
        path: desktopLink,
        targetPath: launcherExe,
        arguments: '',
        workingDirectory: installDir,
        iconLocation: `${appExe},0`,
        description: 'Antigravity (ASM 侧栏自动启动)',
      });
      updated.push({ path: desktopLink, action: 'created' });
    }
  } else if (env.desktopDir) {
    const extraLink = join(env.desktopDir, 'Antigravity (ASM).lnk');
    writeShortcut({
      path: extraLink,
      targetPath: launcherExe,
      arguments: '',
      workingDirectory: installDir,
      iconLocation: `${appExe},0`,
      description: 'Antigravity (ASM 侧栏自动启动)',
    });
    updated.push({ path: extraLink, action: 'created' });
  }

  let checkExit = 0;
  try {
    execFileSync(launcherExe, ['--check'], { windowsHide: true, timeout: 10000 });
  } catch (e) {
    checkExit = e.status ?? 1;
  }

  return {
    mode: 'installed',
    launcherExe,
    configFile,
    waitPorts: cfg.waitPorts,
    replacedDefault: opts.replaceShortcuts,
    shortcuts: updated,
    backupFile: BACKUP_FILE,
    checkExit,
  };
}

function uninstall() {
  ensureWindows();
  const localAppData = process.env.LOCALAPPDATA;
  const installDir = join(localAppData, 'AntigravitySessionManager');
  const launcherExe = join(installDir, 'AntigravityLauncher.exe');
  const defaultAppExe = join(localAppData, 'Programs', 'antigravity', 'Antigravity.exe');
  const backup = loadBackupFile();
  const restored = [];

  for (const entry of Object.values(backup)) {
    if (!entry?.path || !entry?.targetPath) continue;
    writeShortcut({
      path: entry.path,
      targetPath: entry.targetPath,
      arguments: entry.arguments || '',
      workingDirectory: entry.workingDirectory || dirname(entry.targetPath),
      iconLocation: entry.iconLocation || `${entry.targetPath},0`,
      description: entry.description || '',
    });
    restored.push(entry.path);
  }

  // Fallback: if backup was empty, still restore any Antigravity.lnk pointing to our launcher
  if (!restored.length && existsSync(defaultAppExe)) {
    const env = discoverShortcuts();
    for (const s of env?.shortcuts || []) {
      if ((s.targetPath || '').toLowerCase() === launcherExe.toLowerCase()) {
        writeShortcut({
          path: s.path,
          targetPath: defaultAppExe,
          arguments: '',
          workingDirectory: dirname(defaultAppExe),
          iconLocation: `${defaultAppExe},0`,
          description: '',
        });
        restored.push(s.path);
      }
    }
  }

  rmSync(installDir, { recursive: true, force: true });
  rmSync(BACKUP_FILE, { force: true });
  return { mode: 'uninstalled', restored };
}

function status() {
  ensureWindows();
  const localAppData = process.env.LOCALAPPDATA;
  const installDir = join(localAppData, 'AntigravitySessionManager');
  const launcherExe = join(installDir, 'AntigravityLauncher.exe');
  const configFile = join(installDir, 'launcher.json');
  const env = discoverShortcuts();
  const config = existsSync(configFile) ? JSON.parse(readFileSync(configFile, 'utf8')) : null;
  return {
    installed: existsSync(launcherExe),
    launcherExe,
    config,
    shortcuts: (env?.shortcuts || []).map(s => ({
      path: s.path,
      targetPath: s.targetPath,
      usesAsmLauncher: (s.targetPath || '').toLowerCase() === launcherExe.toLowerCase(),
    })),
    backupExists: existsSync(BACKUP_FILE),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.command === 'help') {
      console.log(`用法: node scripts/install.mjs [install|uninstall|status] [--keep-original] [--wait-ports=50100,10808] [--no-wait-ports]`);
    } else if (opts.command === 'uninstall') {
      console.log(JSON.stringify(uninstall(), null, 2));
    } else if (opts.command === 'status') {
      console.log(JSON.stringify(status(), null, 2));
    } else {
      console.log(JSON.stringify(install(opts), null, 2));
    }
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
