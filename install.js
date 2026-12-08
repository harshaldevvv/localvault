// LocalVault installer.
//   From source:   node install.js [--profile="Profile 1"] [--browser=brave|chrome|edge] [--uninstall]
//   Release build: LocalVault-Setup.exe (same flags; the .exe is also the disk helper the browser starts)
// Copies the app to %LOCALAPPDATA%\LocalVault\app, registers the disk helper for Chromium browsers,
// and creates "LocalVault" shortcuts (Start Menu + Desktop). Your vault data in %APPDATA%\LocalVault is never touched.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { execFileSync } = require('child_process');

module.exports = function install({ payload, isSea } = {}) {
  if (process.platform !== 'win32') throw new Error('LocalVault currently supports Windows only.');
  const SRC = __dirname;
  const LAD = process.env.LOCALAPPDATA, PF = process.env.ProgramFiles || 'C:\\Program Files', PF86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const ROOT = path.join(LAD, 'LocalVault');
  const APP = path.join(ROOT, 'app');
  const EXT = path.join(APP, 'extension');
  const HOSTDIR = path.join(APP, 'host');
  const HOST_NAME = 'com.localvault.host';
  const REG_KEYS = ['Software\\Google\\Chrome', 'Software\\BraveSoftware\\Brave-Browser', 'Software\\Microsoft\\Edge', 'Software\\Chromium', 'Software\\Vivaldi'];
  const arg = (n) => process.argv.find(a => a.startsWith(`--${n}=`))?.slice(n.length + 3);
  const ps = (s, stdio = 'inherit') => execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', s], { stdio });
  const q = (s) => s.replace(/'/g, "''");
  const desktop = ps('[Environment]::GetFolderPath("Desktop")', 'pipe').toString().trim();
  const LINKS = [path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'LocalVault.lnk'), path.join(desktop, 'LocalVault.lnk')];
  const busy = (e) => { if (e.code === 'EBUSY' || e.code === 'EPERM') throw new Error('LocalVault files are in use. Close your browser and run the installer again.'); throw e; };

  // ---------- uninstall ----------
  if (process.argv.includes('--uninstall')) {
    for (const k of REG_KEYS) try { execFileSync('reg', ['delete', `HKCU\\${k}\\NativeMessagingHosts\\${HOST_NAME}`, '/f'], { stdio: 'ignore' }); } catch {}
    for (const l of LINKS) fs.rmSync(l, { force: true });
    try { fs.rmSync(APP, { recursive: true, force: true }); } catch (e) { busy(e); }
    console.log('LocalVault removed. Remove the extension in your browser too.\nYour encrypted vault is kept in ' + path.join(process.env.APPDATA, 'LocalVault') + ' (delete it yourself if you want it gone).');
    return;
  }

  // ---------- extension ID, unique to this PC (key kept in ROOT so reinstalls keep the same ID) ----------
  const keyFile = path.join(ROOT, 'extension-key.pem');
  fs.mkdirSync(ROOT, { recursive: true });
  if (!fs.existsSync(keyFile)) {
    const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    fs.writeFileSync(keyFile, privateKey.export({ type: 'pkcs8', format: 'pem' }));
  }
  const pub = crypto.createPublicKey(fs.readFileSync(keyFile)).export({ type: 'spki', format: 'der' });
  const EXT_ID = [...crypto.createHash('sha256').update(pub).digest('hex').slice(0, 32)]
    .map(c => String.fromCharCode(97 + parseInt(c, 16))).join('');

  // ---------- copy files ----------
  try { fs.rmSync(APP, { recursive: true, force: true }); } catch (e) { busy(e); }
  let hostPath;
  if (payload) {
    for (const [rel, b64] of Object.entries(payload)) {
      const dest = path.join(APP, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, Buffer.from(b64, 'base64'));
    }
  } else {
    fs.cpSync(path.join(SRC, 'extension'), EXT, { recursive: true });
    fs.cpSync(path.join(SRC, 'host'), HOSTDIR, { recursive: true });
  }
  fs.mkdirSync(HOSTDIR, { recursive: true });
  if (isSea) {
    hostPath = path.join(APP, 'LocalVault.exe');
    try { fs.copyFileSync(process.execPath, hostPath); } catch (e) { busy(e); }
  } else {
    hostPath = path.join(HOSTDIR, 'host.bat');
    fs.writeFileSync(hostPath, `@echo off\r\n"${process.execPath}" "%~dp0host.js" %*\r\n`);
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8'));
  manifest.key = pub.toString('base64');
  fs.writeFileSync(path.join(EXT, 'manifest.json'), JSON.stringify(manifest, null, 2));

  // ---------- icons (drawn here, no image libraries needed) ----------
  function iconRGBA(S) {
    const px = Buffer.alloc(S * S * 4), N = 4;
    const inRound = (x, y) => { const r = 0.22, cx = Math.min(Math.max(x, r), 1 - r), cy = Math.min(Math.max(y, r), 1 - r); return (x - cx) ** 2 + (y - cy) ** 2 <= r * r; };
    const inHole = (x, y) => {
      if ((x - 0.5) ** 2 + (y - 0.40) ** 2 <= 0.14 ** 2) return true;
      if (y >= 0.45 && y <= 0.76) { const t = (y - 0.45) / 0.31, hw = 0.06 + t * 0.06; return Math.abs(x - 0.5) <= hw; }
      return false;
    };
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
      let bg = 0, hole = 0;
      for (let a = 0; a < N; a++) for (let b = 0; b < N; b++) {
        const x = (i + (a + 0.5) / N) / S, y = (j + (b + 0.5) / N) / S;
        if (inRound(x, y)) { bg++; if (inHole(x, y)) hole++; }
      }
      const t = (i + j) / (2 * S);
      const r = 79 + (124 - 79) * t, g = 70 + (58 - 70) * t, bl = 229 + (237 - 229) * t; // #4f46e5 -> #7c3aed
      const h = hole / bg || 0, o = (j * S + i) * 4;
      px[o] = Math.round(r + (255 - r) * h); px[o + 1] = Math.round(g + (255 - g) * h); px[o + 2] = Math.round(bl + (255 - bl) * h);
      px[o + 3] = Math.round(255 * bg / (N * N));
    }
    return px;
  }
  function png(S) {
    const rgba = iconRGBA(S), raw = Buffer.alloc((S * 4 + 1) * S);
    for (let y = 0; y < S; y++) { raw[y * (S * 4 + 1)] = 0; rgba.copy(raw, y * (S * 4 + 1) + 1, y * S * 4, (y + 1) * S * 4); }
    const chunk = (type, data) => {
      const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
      const td = Buffer.concat([Buffer.from(type), data]);
      const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td));
      return Buffer.concat([len, td, crc]);
    };
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(S, 0); ihdr.writeUInt32BE(S, 4); ihdr[8] = 8; ihdr[9] = 6;
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
  }
  fs.mkdirSync(path.join(EXT, 'icons'), { recursive: true });
  for (const s of [16, 32, 48, 128]) fs.writeFileSync(path.join(EXT, 'icons', s + '.png'), png(s));
  const icoSizes = [16, 32, 48, 256], pngs = icoSizes.map(png);
  const icoHead = Buffer.alloc(6 + 16 * pngs.length); icoHead.writeUInt16LE(1, 2); icoHead.writeUInt16LE(pngs.length, 4);
  let off = icoHead.length;
  pngs.forEach((p, i) => {
    const o = 6 + 16 * i, s = icoSizes[i] % 256;
    icoHead[o] = s; icoHead[o + 1] = s; icoHead.writeUInt16LE(1, o + 4); icoHead.writeUInt16LE(32, o + 6);
    icoHead.writeUInt32LE(p.length, o + 8); icoHead.writeUInt32LE(off, o + 12); off += p.length;
  });
  const ICO = path.join(APP, 'LocalVault.ico');
  fs.writeFileSync(ICO, Buffer.concat([icoHead, ...pngs]));

  // ---------- native messaging host (Chrome key also covers Opera; Vivaldi/Chromium/Edge/Brave have their own) ----------
  const hostManifest = path.join(HOSTDIR, HOST_NAME + '.json');
  fs.writeFileSync(hostManifest, JSON.stringify({
    name: HOST_NAME, description: 'LocalVault disk helper', path: hostPath, type: 'stdio',
    allowed_origins: [`chrome-extension://${EXT_ID}/`],
  }, null, 2));
  for (const k of REG_KEYS) {
    execFileSync('reg', ['add', `HKCU\\${k}\\NativeMessagingHosts\\${HOST_NAME}`, '/ve', '/t', 'REG_SZ', '/d', hostManifest, '/f'], { stdio: 'ignore' });
  }

  // ---------- pick a browser for the app shortcut ----------
  const BROWSERS = [
    { id: 'brave', name: 'Brave', exe: [path.join(LAD, 'BraveSoftware\\Brave-Browser\\Application\\brave.exe'), path.join(PF, 'BraveSoftware\\Brave-Browser\\Application\\brave.exe')], data: path.join(LAD, 'BraveSoftware\\Brave-Browser\\User Data') },
    { id: 'chrome', name: 'Google Chrome', exe: [path.join(PF, 'Google\\Chrome\\Application\\chrome.exe'), path.join(LAD, 'Google\\Chrome\\Application\\chrome.exe'), path.join(PF86, 'Google\\Chrome\\Application\\chrome.exe')], data: path.join(LAD, 'Google\\Chrome\\User Data') },
    { id: 'edge', name: 'Microsoft Edge', exe: [path.join(PF86, 'Microsoft\\Edge\\Application\\msedge.exe'), path.join(PF, 'Microsoft\\Edge\\Application\\msedge.exe')], data: path.join(LAD, 'Microsoft\\Edge\\User Data') },
  ].map(b => ({ ...b, exe: b.exe.find(p => fs.existsSync(p)) })).filter(b => b.exe);
  const profileWith = (b) => {
    try {
      for (const d of fs.readdirSync(b.data)) for (const f of ['Secure Preferences', 'Preferences']) {
        const p = path.join(b.data, d, f);
        if (fs.existsSync(p) && fs.readFileSync(p, 'utf8').includes(EXT_ID)) return d;
      }
    } catch {}
    return null;
  };
  const lastUsed = (b) => { try { return JSON.parse(fs.readFileSync(path.join(b.data, 'Local State'), 'utf8')).profile.last_used || 'Default'; } catch { return 'Default'; } };
  let browser = BROWSERS.find(b => b.id === arg('browser'));
  let profile = browser && profileWith(browser);
  if (!browser) for (const b of BROWSERS) { const p = profileWith(b); if (p) { browser = b; profile = p; break; } }
  if (!browser) browser = BROWSERS[0];
  if (browser) profile = arg('profile') || profile || lastUsed(browser);

  if (browser) {
    const args = `--profile-directory="${profile}" --app=chrome-extension://${EXT_ID}/vault.html`;
    for (const lnk of LINKS) {
      ps(`$s=(New-Object -ComObject WScript.Shell).CreateShortcut('${q(lnk)}');` +
         `$s.TargetPath='${q(browser.exe)}';$s.Arguments='${q(args)}';` +
         `$s.IconLocation='${q(ICO)}';$s.Description='LocalVault password manager';$s.Save()`);
    }
  }

  const loaded = browser && profileWith(browser);
  console.log(`
LocalVault installed.
  Extension folder : ${EXT}
  Extension ID     : ${EXT_ID}
  Browser          : ${browser ? `${browser.name} (${profile})` : 'none found (Brave, Chrome or Edge needed)'}
  Your vault       : ${path.join(process.env.APPDATA, 'LocalVault')}
${loaded ? '\nThe extension is already loaded. Reload it on your extensions page to pick up this version.' : `
Last step (one time):
  1. Open your extensions page (brave://extensions, chrome://extensions or edge://extensions)
  2. Turn on "Developer mode"
  3. Click "Load unpacked" and pick:  ${EXT}
  4. Run this installer once more so the LocalVault shortcut opens the right browser profile.`}
`);
  if (!loaded) try { execFileSync('explorer.exe', [EXT], { stdio: 'ignore' }); } catch {}
};

if (require.main === module) {
  try { module.exports(); } catch (e) { console.error('Install failed: ' + e.message); process.exitCode = 1; }
}
