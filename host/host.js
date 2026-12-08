// LocalVault native messaging helper.
// Stores the ALREADY-ENCRYPTED vault blob on disk. It never sees the master password or plaintext.
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const DIR = path.join(process.env.APPDATA || os.homedir(), 'LocalVault');
const FILE = path.join(DIR, 'vault.json');
const SECRET = path.join(DIR, 'device.key');
const BACKUPS = path.join(DIR, 'backups');
const KEEP_BACKUPS = 50;

function send(obj) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length, 0);
  process.stdout.write(Buffer.concat([head, body]));
}

function readCurrent() {
  try {
    return JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw new Error('Vault file is unreadable (' + e.message + '). Restore one from ' + BACKUPS);
  }
}

function validFile(f) {
  return f && f.format === 'localvault' && Number.isInteger(f.rev) && f.rev > 0 &&
    Number.isInteger(f.iter) && f.iter >= 100000 &&
    typeof f.salt === 'string' && typeof f.iv === 'string' && typeof f.ct === 'string' && f.ct.length > 0;
}

function stamp() {
  return new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
}

function pruneBackups() {
  const files = fs.readdirSync(BACKUPS).filter(n => /^vault-.*\.json$/.test(n)).sort();
  for (const n of files.slice(0, Math.max(0, files.length - KEEP_BACKUPS))) {
    fs.unlinkSync(path.join(BACKUPS, n));
  }
}

function handle(msg) {
  if (msg.cmd === 'read') return { ok: true, file: readCurrent(), path: FILE };

  if (msg.cmd === 'write') {
    const f = msg.file;
    if (!validFile(f)) return { ok: false, error: 'Refused: invalid vault data' };
    const cur = readCurrent();
    const curRev = cur ? cur.rev : 0;
    // Optimistic lock: never overwrite a vault the caller has not seen.
    if (msg.expectRev !== curRev) return { ok: false, error: 'conflict', rev: curRev };
    if (f.rev !== curRev + 1) return { ok: false, error: 'Refused: bad revision' };

    fs.mkdirSync(BACKUPS, { recursive: true });
    if (cur) {
      fs.copyFileSync(FILE, path.join(BACKUPS, 'vault-' + stamp() + '-r' + curRev + '.json'));
      pruneBackups();
    }
    const tmp = FILE + '.tmp';
    const fd = fs.openSync(tmp, 'w');
    fs.writeSync(fd, JSON.stringify(f));
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fs.renameSync(tmp, FILE); // atomic replace
    return { ok: true, rev: f.rev };
  }

  // Device secret: 32 random bytes, stored only DPAPI-encrypted (bound to this Windows user account).
  if (msg.cmd === 'secretGet') {
    if (!fs.existsSync(SECRET)) return { ok: true, secret: null };
    try { return { ok: true, secret: dpapi('Unprotect', fs.readFileSync(SECRET, 'utf8').trim()) }; }
    catch { return { ok: true, secret: null, unreadable: true }; }
  }
  if (msg.cmd === 'secretCreate') {
    if (fs.existsSync(SECRET)) return { ok: false, error: 'Device secret already exists' };
    writeSecret(crypto.randomBytes(32).toString('base64'));
    return { ok: true };
  }
  if (msg.cmd === 'secretRestore') {
    // Only allowed when there is no readable secret (new PC / reinstalled Windows). Caller has already
    // proven the key by decrypting the vault with it.
    if (typeof msg.secret !== 'string' || Buffer.from(msg.secret, 'base64').length !== 32) return { ok: false, error: 'Bad secret' };
    if (fs.existsSync(SECRET)) {
      let readable = true;
      try { dpapi('Unprotect', fs.readFileSync(SECRET, 'utf8').trim()); } catch { readable = false; }
      if (readable) return { ok: false, error: 'Device secret already exists' };
      fs.renameSync(SECRET, SECRET + '.unreadable-' + stamp());
    }
    writeSecret(msg.secret);
    return { ok: true };
  }

  return { ok: false, error: 'Unknown command' };
}

function writeSecret(b64) {
  fs.mkdirSync(DIR, { recursive: true });
  const prot = dpapi('Protect', b64);
  if (dpapi('Unprotect', prot) !== b64) throw new Error('DPAPI self-check failed');
  fs.writeFileSync(SECRET, prot, { flag: 'wx' });
}

// Windows DPAPI (CurrentUser scope) through PowerShell; data goes over stdin, never the command line.
function dpapi(op, b64) {
  const ps = 'Add-Type -AssemblyName System.Security;' +
    '$in=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim());' +
    '$e=[Text.Encoding]::UTF8.GetBytes("LocalVault device secret v1");' +
    '[Console]::Out.Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::' + op + '($in,$e,"CurrentUser")))';
  const out = execFileSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps],
    { input: b64, windowsHide: true, timeout: 20000, stdio: ['pipe', 'pipe', 'pipe'] });
  const s = out.toString('utf8').trim();
  if (!s) throw new Error('DPAPI ' + op + ' failed');
  return s;
}

let buf = Buffer.alloc(0);
process.stdin.on('data', chunk => {
  buf = Buffer.concat([buf, chunk]);
  while (buf.length >= 4) {
    const len = buf.readUInt32LE(0);
    if (buf.length < 4 + len) break;
    const raw = buf.subarray(4, 4 + len);
    buf = buf.subarray(4 + len);
    let reply;
    try {
      reply = handle(JSON.parse(raw.toString('utf8')));
    } catch (e) {
      reply = { ok: false, error: String((e && e.message) || e) };
    }
    send(reply);
  }
});
process.stdin.on('end', () => process.exit(0));
