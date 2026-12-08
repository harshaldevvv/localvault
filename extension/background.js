// LocalVault background service worker: holds the unlocked key, does all crypto, talks to the disk helper.
const HOST = 'com.localvault.host';
const ITER = 1000000;                // PBKDF2-SHA256 iterations
const EXT_ORIGIN = chrome.runtime.getURL('');
const PENDING_TTL = 3 * 60 * 1000;

let key = null;      // CryptoKey (AES-GCM 256)
let vault = null;    // { entries: [], folders: [], neverSave: [] }
let meta = null;     // { rev, salt, iter, path }
let restoring = null;
let writeChain = Promise.resolve();
const pending = new Map();   // tabId -> { host, username, password, time, shows }
const lastUser = new Map();  // tabId -> { username, time }

// ---------- encoding / crypto ----------
const te = new TextEncoder(), td = new TextDecoder();
function b64(buf) {
  const u = new Uint8Array(buf); let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return btoa(s);
}
function unb64(s) {
  const b = atob(s); const u = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
  return u;
}
// Vault key = HKDF-SHA256( PBKDF2(master password, 1M rounds) || 256-bit device secret ).
// Without the device secret (DPAPI-protected on this PC, or the printed recovery key) the vault file cannot be attacked.
async function deriveKey(password, salt, iter, secret) {
  if (!(secret instanceof Uint8Array) || secret.length !== 32) throw new Error('Device secret missing.');
  const base = await crypto.subtle.importKey('raw', te.encode(password), 'PBKDF2', false, ['deriveBits']);
  const pw = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256' }, base, 256));
  const ikm = new Uint8Array(64); ikm.set(pw, 0); ikm.set(secret, 32);
  const hk = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveKey']);
  pw.fill(0); ikm.fill(0);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: te.encode('LocalVault v2 vault key') },
    hk, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
}
async function secretCheck(secret) {
  return b64(await crypto.subtle.digest('SHA-256', secret)).slice(0, 12);
}

// Recovery key = device secret in base32, grouped: XXXX-XXXX-... (52 chars)
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function toRecovery(bytes) {
  let bits = 0, val = 0, out = '';
  for (const b of bytes) { val = (val << 8) | b; bits += 8; while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += B32[(val << (5 - bits)) & 31];
  return out.match(/.{1,4}/g).join('-');
}
function fromRecovery(text) {
  const s = String(text || '').toUpperCase().replace(/0/g, 'O').replace(/1/g, 'I').replace(/8/g, 'B').replace(/[^A-Z2-7]/g, '');
  if (s.length !== 52) throw new Error('A recovery key has 52 letters/digits. Check what you typed.');
  const out = new Uint8Array(32); let bits = 0, val = 0, i = 0;
  for (const c of s) { val = (val << 5) | B32.indexOf(c); bits += 5; if (bits >= 8) { out[i++] = (val >>> (bits - 8)) & 255; bits -= 8; } }
  return out;
}
async function getDeviceSecret() {
  const r = await native({ cmd: 'secretGet' });
  if (!r.ok) throw new Error(r.error);
  return r.secret ? unb64(r.secret) : null;
}
async function encryptObj(k, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, te.encode(JSON.stringify(obj)));
  return { iv: b64(iv), ct: b64(ct) };
}
async function decryptObj(k, file) {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(file.iv) }, k, unb64(file.ct));
  return JSON.parse(td.decode(pt));
}

// ---------- site matching ----------
const SLD = new Set(['co', 'com', 'net', 'org', 'gov', 'ac', 'edu', 'or', 'ne', 'go']);
// Sites owned by the same company that sign in on another domain (e.g. Gmail -> accounts.google.com).
const ALIASES = {'gmail.com': 'google.com', 'youtube.com': 'google.com', 'google.co.in': 'google.com', 'google.co.uk': 'google.com', 'blogger.com': 'google.com', 'outlook.com': 'live.com', 'hotmail.com': 'live.com', 'microsoft.com': 'live.com', 'microsoftonline.com': 'live.com', 'office.com': 'live.com', 'office365.com': 'live.com', 'xbox.com': 'live.com', 'skype.com': 'live.com', 'bing.com': 'live.com', 'msn.com': 'live.com', 'onedrive.com': 'live.com', 'icloud.com': 'apple.com', 'me.com': 'apple.com', 'amazon.in': 'amazon.com', 'amazon.co.uk': 'amazon.com', 'amazon.de': 'amazon.com', 'amazon.ca': 'amazon.com', 'amazon.com.au': 'amazon.com', 'primevideo.com': 'amazon.com', 'messenger.com': 'facebook.com', 'threads.net': 'instagram.com', 'threads.com': 'instagram.com', 'twitter.com': 'x.com', 'yahoo.co.in': 'yahoo.com', 'yahoo.co.uk': 'yahoo.com', 'ymail.com': 'yahoo.com', 'rocketmail.com': 'yahoo.com', 'protonmail.com': 'proton.me', 'protonmail.ch': 'proton.me', 'zoho.in': 'zoho.com', 'zoho.eu': 'zoho.com', 'atlassian.net': 'atlassian.com', 'bitbucket.org': 'atlassian.com', 'trello.com': 'atlassian.com', 'steamcommunity.com': 'steampowered.com', 'unrealengine.com': 'epicgames.com', 'fortnite.com': 'epicgames.com', 'sonyentertainmentnetwork.com': 'playstation.com', 'adobelogin.com': 'adobe.com', 'behance.net': 'adobe.com', 'unity3d.com': 'unity.com', 'ubi.com': 'ubisoft.com', 'blizzard.com': 'battle.net', 'origin.com': 'ea.com', 'discordapp.com': 'discord.com', 'paypal.me': 'paypal.com', 'wp.com': 'wordpress.com'};
function hostOf(u) {
  if (!u) return '';
  try {
    return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(u) ? u : 'https://' + u).hostname.toLowerCase().replace(/^www\./, '');
  } catch { return ''; }
}
function siteOf(h) {
  if (!h || /^[\d.]+$/.test(h) || h.includes(':') || !h.includes('.')) return h;
  const p = h.split('.');
  const n = (p.length > 2 && p[p.length - 1].length === 2 && SLD.has(p[p.length - 2])) ? 3 : 2;
  const site = p.slice(-n).join('.');
    return ALIASES[site] || site;
}
function isWebUrl(u) { return /^https?:\/\//i.test(u || ''); }
function matchesFor(url) {
  if (!vault || !isWebUrl(url)) return [];
  const s = siteOf(hostOf(url));
  if (!s) return [];
  return vault.entries
    .filter(e => e.url && e.password && siteOf(hostOf(e.url)) === s)
    .sort((a, b) => (b.uses || 0) - (a.uses || 0) || a.title.localeCompare(b.title));
}
const summary = e => ({ id: e.id, title: e.title, username: e.username });

// ---------- disk helper ----------
async function native(msg) {
  let r;
  try { r = await chrome.runtime.sendNativeMessage(HOST, msg); }
  catch (e) { throw new Error('Cannot reach the LocalVault helper (' + e.message + '). Re-run the installer.'); }
  if (!r) throw new Error('No reply from the LocalVault helper.');
  return r;
}
async function readFile() {
  const r = await native({ cmd: 'read' });
  if (!r.ok) throw new Error(r.error);
  return { file: r.file, path: r.path };
}

// ---------- state ----------
function normalize(v) {
  v = v || {};
  v.entries = Array.isArray(v.entries) ? v.entries : [];
  v.folders = Array.isArray(v.folders) ? v.folders : [];
  v.neverSave = Array.isArray(v.neverSave) ? v.neverSave : [];
  return v;
}
async function rememberKey() {
  await chrome.storage.session.set({ k: b64(await crypto.subtle.exportKey('raw', key)) });
}
async function restore() {
  if (key && vault) return true;
  if (!restoring) restoring = (async () => {
    const { k } = await chrome.storage.session.get('k');
    if (!k) return false;
    const { file, path } = await readFile();
    if (!file) { await lock(); return false; }
    const kk = await crypto.subtle.importKey('raw', unb64(k), 'AES-GCM', true, ['encrypt', 'decrypt']);
    try {
      vault = normalize(await decryptObj(kk, file));
      key = kk;
      meta = { rev: file.rev, salt: file.salt, iter: file.iter, check: file.check, path };
      return true;
    } catch { await lock(); return false; }
  })().finally(() => { restoring = null; });
  return restoring;
}
async function lock() {
  key = null; vault = null; meta = null;
  await chrome.storage.session.remove('k');
  chrome.action.setBadgeText({ text: '' });
  broadcast('locked');
}
function broadcast(what) {
  chrome.runtime.sendMessage({ cmd: 'broadcast', what }).catch(() => {});
}
function persist() {
  const p = writeChain.then(async () => {
    if (!key || !vault) throw new Error('Vault is locked.');
    const body = await encryptObj(key, vault);
    const file = { format: 'localvault', version: 2, rev: meta.rev + 1, salt: meta.salt, iter: meta.iter, check: meta.check, ...body };
    const r = await native({ cmd: 'write', expectRev: meta.rev, file });
    if (!r.ok) {
      if (r.error === 'conflict') {
        const { file: latest } = await readFile();
        try {
          vault = normalize(await decryptObj(key, latest));
          meta.rev = latest.rev;
        } catch { await lock(); }
        broadcast('changed');
        throw new Error('The vault was changed somewhere else. Latest copy reloaded; please redo your last change.');
      }
      throw new Error(r.error);
    }
    meta.rev = file.rev;
    broadcast('changed');
  });
  writeChain = p.catch(() => {});
  return p;
}
function requireUnlocked() { if (!vault) throw new Error('Vault is locked.'); }

// ---------- entry operations ----------
const TYPES = ['login', 'email', 'wifi', 'card', 'app', 'note'];
const str = (v, max = 10000) => (typeof v === 'string' ? v : v == null ? '' : String(v)).slice(0, max);
function cleanEntry(e) {
  return {
    title: str(e.title, 300).trim(), url: str(e.url, 2000).trim(), username: str(e.username, 500),
    password: str(e.password, 2000), notes: str(e.notes, 20000), folder: str(e.folder, 200).trim(),
    type: TYPES.includes(e.type) ? e.type : 'login', favorite: !!e.favorite,
  };
}
function addFolder(name) { if (name && !vault.folders.includes(name)) vault.folders.push(name); }
function upsert(input) {
  const c = cleanEntry(input);
  if (!c.title) c.title = hostOf(c.url) || c.username || 'Untitled';
  const now = Date.now();
  const existing = input.id && vault.entries.find(e => e.id === input.id);
  if (existing) Object.assign(existing, c, { updated: now });
  else vault.entries.push({ id: crypto.randomUUID(), ...c, created: now, updated: now, uses: 0 });
  addFolder(c.folder);
  return existing ? existing.id : vault.entries[vault.entries.length - 1].id;
}
function savePending(p) {
  const site = siteOf(p.host);
  const ex = vault.entries.find(e => siteOf(hostOf(e.url)) === site && e.username === p.username);
  if (ex) { ex.password = p.password; ex.updated = Date.now(); }
  else upsert({ title: p.host, url: 'https://' + p.host, username: p.username, password: p.password, type: 'login' });
}

// ---------- message handling ----------
async function handlePage(msg) {
  switch (msg.cmd) {
    case 'status': {
      if (await restore()) return { exists: true, unlocked: true };
      const { file } = await readFile();
      return { exists: !!file, unlocked: false };
    }
    case 'create': {
      const { file } = await readFile();
      if (file) throw new Error('A vault already exists.');
      if (str(msg.password).length < 10) throw new Error('Use at least 10 characters for the master password.');
      let secret = await getDeviceSecret();
      if (!secret) {
        const c = await native({ cmd: 'secretCreate' });
        if (!c.ok) throw new Error(c.error);
        secret = await getDeviceSecret();
        if (!secret) throw new Error('Could not create the device secret.');
      }
      const salt = crypto.getRandomValues(new Uint8Array(16));
      key = await deriveKey(msg.password, salt, ITER, secret);
      vault = normalize({});
      meta = { rev: 0, salt: b64(salt), iter: ITER, check: await secretCheck(secret) };
      try { await persist(); } catch (e) { key = vault = meta = null; throw e; }
      meta.path = (await readFile()).path;
      await rememberKey();
      return { ok: true, recoveryKey: toRecovery(secret) };
    }
    case 'unlock': {
      const { file, path } = await readFile();
      if (!file) throw new Error('No vault yet.');
      let secret = await getDeviceSecret(), fromRecoveryKey = false;
      if (msg.recoveryKey) { secret = fromRecovery(msg.recoveryKey); fromRecoveryKey = true; }
      if (!secret) throw new Error('NEED_RECOVERY_KEY');
      if (file.check && file.check !== await secretCheck(secret)) {
        throw new Error(fromRecoveryKey ? 'That recovery key does not belong to this vault.' : 'NEED_RECOVERY_KEY');
      }
      const k = await deriveKey(str(msg.password), unb64(file.salt), file.iter, secret);
      let v;
      try { v = await decryptObj(k, file); } catch { throw new Error('Wrong master password.'); }
      if (fromRecoveryKey) {
        const r = await native({ cmd: 'secretRestore', secret: b64(secret) });
        if (!r.ok && r.error !== 'Device secret already exists') throw new Error(r.error);
      }
      key = k; vault = normalize(v); meta = { rev: file.rev, salt: file.salt, iter: file.iter, check: file.check, path };
      await rememberKey();
      refreshActiveBadge();
      broadcast('changed');
      return { ok: true };
    }
    case 'lock': await lock(); return { ok: true };
  }

  if (!(await restore())) throw new Error('Vault is locked.');
  switch (msg.cmd) {
    case 'getAll': return { entries: vault.entries, folders: vault.folders, path: meta.path };
    case 'matches': return { items: matchesFor(msg.url).map(summary) };
    case 'upsert': { const id = upsert(msg.entry || {}); await persist(); return { id }; }
    case 'delete': vault.entries = vault.entries.filter(e => e.id !== msg.id); await persist(); return { ok: true };
    case 'bulkAdd': {
      const list = Array.isArray(msg.entries) ? msg.entries : [];
      for (const e of list) upsert({ ...e, id: undefined });
      await persist();
      return { added: list.length };
    }
    case 'move': {
      const ids = new Set(msg.ids || []);
      for (const e of vault.entries) if (ids.has(e.id)) {
        if (msg.favorite !== undefined) e.favorite = !!msg.favorite;
        else { e.folder = str(msg.folder, 200).trim(); }
        e.updated = Date.now();
      }
      if (msg.folder) addFolder(str(msg.folder, 200).trim());
      await persist(); return { ok: true };
    }
    case 'folderAdd': addFolder(str(msg.name, 200).trim()); await persist(); return { ok: true };
    case 'folderRename': {
      const from = str(msg.from), to = str(msg.to, 200).trim();
      if (!to) throw new Error('Folder name is empty.');
      vault.folders = vault.folders.map(f => f === from ? to : f).filter((f, i, a) => a.indexOf(f) === i);
      for (const e of vault.entries) if (e.folder === from) e.folder = to;
      await persist(); return { ok: true };
    }
    case 'folderDelete': {
      vault.folders = vault.folders.filter(f => f !== msg.name);
      for (const e of vault.entries) if (e.folder === msg.name) e.folder = '';
      await persist(); return { ok: true };
    }
    case 'showRecovery': {
      const secret = await verifyMaster(msg.password);
      return { recoveryKey: toRecovery(secret) };
    }
    case 'changeMaster': {
      const secret = await verifyMaster(msg.oldPassword);
      if (str(msg.newPassword).length < 10) throw new Error('Use at least 10 characters for the master password.');
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const prev = { key, salt: meta.salt, iter: meta.iter };
      key = await deriveKey(msg.newPassword, salt, ITER, secret);
      meta.salt = b64(salt); meta.iter = ITER;
      try { await persist(); } catch (e) { key = prev.key; meta.salt = prev.salt; meta.iter = prev.iter; throw e; }
      await rememberKey();
      return { ok: true };
    }
    case 'fill': {
      const e = vault.entries.find(x => x.id === msg.id);
      const tab = await chrome.tabs.get(msg.tabId);
      if (!e || !matchesFor(tab.url).includes(e)) throw new Error('This login does not belong to the current site.');
      await fillTab(tab.id, e);
      return { ok: true };
    }
    case 'completeSave': {
      const p = pending.get(msg.tabId);
      if (!p) throw new Error('Nothing to save any more.');
      savePending(p); pending.delete(msg.tabId);
      await persist(); return { ok: true };
    }
  }
  throw new Error('Unknown command.');
}

// Re-checks the master password; returns the device secret.
async function verifyMaster(password) {
  const secret = await getDeviceSecret();
  if (!secret) throw new Error('Device secret is not readable on this PC.');
  const k = await deriveKey(str(password), unb64(meta.salt), meta.iter, secret);
  const a = b64(await crypto.subtle.exportKey('raw', k)), b = b64(await crypto.subtle.exportKey('raw', key));
  if (a !== b) throw new Error('Master password is wrong.');
  return secret;
}

async function fillTab(tabId, e) {
  e.uses = (e.uses || 0) + 1;
  persist().catch(() => {});
  await chrome.tabs.sendMessage(tabId, { cmd: 'fill', site: siteOf(hostOf(e.url)), username: e.username, password: e.password });
}

// Requests from content scripts on web pages. The site is ALWAYS taken from the sender, never from the message.
async function handleContent(msg, sender) {
  const tabId = sender.tab && sender.tab.id;
  const host = hostOf(sender.url);
  if (!isWebUrl(sender.url) || !host) return null;
  const unlocked = await restore().catch(() => false);

  switch (msg.cmd) {
    case 'cs:matches': {
      if (!unlocked) {
        const { file } = await readFile().catch(() => ({}));
        return { locked: true, exists: !!file, items: [] };
      }
      return { locked: false, items: matchesFor(sender.url).map(summary) };
    }
    case 'cs:fill': {
      if (!unlocked) return null;
      const e = matchesFor(sender.url).find(x => x.id === msg.id);
      if (!e) return null;
      e.uses = (e.uses || 0) + 1; persist().catch(() => {});
      return { username: e.username, password: e.password };
    }
    case 'cs:captured': {
      const username = str(msg.username, 500).trim(), password = str(msg.password, 2000);
      if (!password) { if (username) lastUser.set(tabId, { username, time: Date.now() }); return null; }
      let user = username;
      const lu = lastUser.get(tabId);
      if (!user && lu && Date.now() - lu.time < PENDING_TTL) user = lu.username;
      if (unlocked) {
        if (vault.neverSave.includes(siteOf(host))) return null;
        const same = matchesFor(sender.url).find(e => e.username === user && e.password === password);
        if (same) return null;
      }
      pending.set(tabId, { host, username: user, password, time: Date.now(), shows: 0 });
      return null;
    }
    case 'cs:pending': {
      const p = pending.get(tabId);
      if (!p || Date.now() - p.time > PENDING_TTL || siteOf(p.host) !== siteOf(host)) return null;
      if (++p.shows > 2) return null;
      const update = unlocked && matchesFor('https://' + p.host).some(e => e.username === p.username);
      return { host: p.host, username: p.username, update, locked: !unlocked };
    }
    case 'cs:decide': {
      const p = pending.get(tabId);
      if (!p) return null;
      if (msg.action === 'save') {
        if (!unlocked) { openUnlockWindow('save=' + tabId); return { opened: true }; }
        savePending(p); pending.delete(tabId); await persist(); return { saved: true };
      }
      if (msg.action === 'never' && unlocked) { vault.neverSave.push(siteOf(p.host)); await persist(); }
      pending.delete(tabId);
      return { ok: true };
    }
    case 'cs:openUnlock': openUnlockWindow(''); return null;
  }
  return null;
}

function openUnlockWindow(query) {
  chrome.windows.create({ url: 'popup.html' + (query ? '?' + query : ''), type: 'popup', width: 400, height: 600 });
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg || typeof msg.cmd !== 'string' || msg.cmd === 'broadcast' || sender.id !== chrome.runtime.id) return false;
  const fromExtPage = typeof sender.url === 'string' && sender.url.startsWith(EXT_ORIGIN);
  const work = fromExtPage ? handlePage(msg) : (msg.cmd.startsWith('cs:') ? handleContent(msg, sender) : Promise.resolve(null));
  work.then(r => reply(r), e => reply({ error: e.message || String(e) }));
  return true;
});

// ---------- badge, shortcut, auto-lock ----------
chrome.action.setBadgeBackgroundColor({ color: '#4f46e5' });
async function setBadge(tabId, url) {
  const n = vault ? matchesFor(url).length : 0;
  chrome.action.setBadgeText({ tabId, text: n ? String(n) : '' }).catch(() => {});
}
async function refreshActiveBadge() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (tab) setBadge(tab.id, tab.url);
}
chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  if (!(await restore().catch(() => false))) return;
  chrome.tabs.get(tabId).then(t => setBadge(t.id, t.url)).catch(() => {});
});
chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  if (info.status !== 'complete') return;
  if (await restore().catch(() => false)) setBadge(tabId, tab.url);
});
chrome.tabs.onRemoved.addListener(tabId => { pending.delete(tabId); lastUser.delete(tabId); });

chrome.commands.onCommand.addListener(async cmd => {
  if (cmd !== 'fill-login') return;
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab) return;
  if (!(await restore().catch(() => false))) { openUnlockWindow(''); return; }
  const m = matchesFor(tab.url);
  if (m.length) fillTab(tab.id, m[0]).catch(() => {});
});

// Lock when the PC is locked or idle for 30 minutes. Browser restart also locks (session storage is cleared).
chrome.idle.setDetectionInterval(30 * 60);
chrome.idle.onStateChanged.addListener(state => { if (state !== 'active') lock(); });
