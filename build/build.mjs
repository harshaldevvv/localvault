// Builds release files into dist/:
//   LocalVault-Setup.exe          one file: installer + disk helper (Node single executable app, no Node needed)
//   LocalVault-<ver>-source.zip   extension + helper + install.js / install.cmd (needs Node.js 22+)
// Usage: node build/build.mjs     (Windows, Node 22+; uses npx postject)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist'), TMP = path.join(DIST, 'tmp');
const ver = JSON.parse(fs.readFileSync(path.join(ROOT, 'extension/manifest.json'), 'utf8')).version;
fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });

// 1. payload: every extension file, base64, keyed by path relative to the app folder
const payload = {};
const walk = (d) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); fs.statSync(p).isDirectory() ? walk(p) : payload[path.relative(ROOT, p).split(path.sep).join('/')] = fs.readFileSync(p).toString('base64'); } };
walk(path.join(ROOT, 'extension'));
fs.writeFileSync(path.join(TMP, 'payload.json'), JSON.stringify(payload));

// 2. one CommonJS file: the browser starts it with a chrome-extension:// origin argument -> disk helper, else installer
const wrap = (file) => `function (module, exports, require, __dirname) {\n${fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/^if \(require\.main === module\)[\s\S]*$/m, '')}\n}`;
fs.writeFileSync(path.join(TMP, 'main.cjs'), `'use strict';
const sea = require('node:sea');
const load = (fn) => { const m = { exports: {} }; fn(m, m.exports, require, __dirname); return m.exports; };
if (process.argv.some(a => a.startsWith('chrome-extension://'))) {
  load(${wrap('host/host.js')});
} else {
  const install = load(${wrap('install.js')});
  let code = 0;
  try { install({ payload: JSON.parse(sea.getAsset('payload.json', 'utf8')), isSea: true }); }
  catch (e) { console.error('Install failed: ' + e.message); code = 1; }
  if (!process.argv.includes('--quiet')) { console.log(); process.stdout.write('Press Enter to close...'); try { require('fs').readSync(0, Buffer.alloc(1)); } catch {} }
  process.exit(code);
}
`);
fs.writeFileSync(path.join(TMP, 'sea.json'), JSON.stringify({
  main: path.join(TMP, 'main.cjs'), output: path.join(TMP, 'sea.blob'),
  disableExperimentalSEAWarning: true, useCodeCache: false, assets: { 'payload.json': path.join(TMP, 'payload.json') },
}));
execFileSync(process.execPath, ['--experimental-sea-config', path.join(TMP, 'sea.json')], { stdio: 'inherit' });
const exe = path.join(DIST, 'LocalVault-Setup.exe');
fs.copyFileSync(process.execPath, exe);
try { execFileSync('signtool', ['remove', '/s', exe], { stdio: 'ignore' }); } catch {}
execFileSync('npx', ['--yes', 'postject@1.0.0-alpha.6', exe, 'NODE_SEA_BLOB', path.join(TMP, 'sea.blob'),
  '--sentinel-fuse', 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2'], { stdio: 'inherit', shell: true });

// 3. source zip
const src = path.join(TMP, `LocalVault-${ver}`);
for (const f of ['extension', 'host', 'install.js', 'install.cmd', 'README.md', 'LICENSE', 'SECURITY.md']) fs.cpSync(path.join(ROOT, f), path.join(src, f), { recursive: true });
const zip = path.join(DIST, `LocalVault-${ver}-source.zip`);
execFileSync('powershell', ['-NoProfile', '-Command', `Compress-Archive -Path '${src}' -DestinationPath '${zip}' -Force`], { stdio: 'inherit' });
fs.rmSync(TMP, { recursive: true, force: true });
for (const f of fs.readdirSync(DIST)) console.log(f, (fs.statSync(path.join(DIST, f)).size / 1048576).toFixed(1) + ' MB');
