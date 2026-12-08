import { send, esc, hostOf, genPassword, copy, toast, renderLock, TYPES } from './common.js';

const app = document.getElementById('app');
const COLORS = ['#4f46e5', '#0891b2', '#059669', '#d97706', '#dc2626', '#7c3aed', '#db2777', '#2563eb'];
const state = { entries: [], folders: [], path: '', view: { kind: 'all' }, q: '', sort: 'title', sel: null, editing: false, dirty: false };

async function start() { await renderLock(app, boot); }

async function boot() {
  await load();
  app.innerHTML = `<div class="app">
    <aside id="side"></aside>
    <div class="listcol">
      <div class="bar">
        <input type="search" id="q" placeholder="Search (Ctrl+F)" autocomplete="off">
        <select id="sort" title="Sort">
          <option value="title">A → Z</option><option value="updated">Recently changed</option>
          <option value="uses">Most used</option><option value="created">Newest</option></select>
        <button class="btn primary" id="new">＋ New</button>
      </div>
      <div class="list" id="list"></div>
    </div>
    <div class="detail" id="detail"></div></div>`;
  const q = app.querySelector('#q');
  q.value = state.q;
  q.addEventListener('input', () => { state.q = q.value; renderList(); });
  const sort = app.querySelector('#sort');
  sort.value = state.sort;
  sort.addEventListener('change', () => { state.sort = sort.value; renderList(); });
  app.querySelector('#new').onclick = () => newEntry();
  render();
}

async function load() {
  const d = await send({ cmd: 'getAll' });
  state.entries = d.entries; state.folders = d.folders; state.path = d.path;
}

function render() { renderSide(); renderList(); renderDetail(); }

// ---------- sidebar ----------
function count(fn) { return state.entries.filter(fn).length; }
function navBtn(label, icon, view, n, extra = '') {
  const on = state.view.kind === view.kind && state.view.value === view.value;
  return `<button class="nav${on ? ' on' : ''}" data-view='${esc(JSON.stringify(view))}'>
    <span>${icon}</span><span class="name">${esc(label)}</span><span class="n">${n}</span>${extra}</button>`;
}
function renderSide() {
  const side = app.querySelector('#side');
  const folders = [...new Set([...state.folders, ...state.entries.map(e => e.folder).filter(Boolean)])].sort((a, b) => a.localeCompare(b));
  side.innerHTML = `<div class="brand">🔑 LocalVault</div>
    ${navBtn('All items', '🗂️', { kind: 'all' }, state.entries.length)}
    ${navBtn('Favorites', '⭐', { kind: 'fav' }, count(e => e.favorite))}
    <h3>Types</h3>
    ${Object.entries(TYPES).map(([k, t]) => navBtn(t.label, t.icon, { kind: 'type', value: k }, count(e => e.type === k))).join('')}
    <h3>Folders <button id="addFolder" title="New folder">＋</button></h3>
    ${navBtn('No folder', '📥', { kind: 'folder', value: '' }, count(e => !e.folder))}
    ${folders.map(f => navBtn(f, '📁', { kind: 'folder', value: f }, count(e => e.folder === f),
      `<span class="fa"><span data-ren="${esc(f)}" title="Rename">✏️</span><span data-del="${esc(f)}" title="Delete folder">🗑️</span></span>`)).join('')}
    <h3>Vault</h3>
    <button class="nav" id="import"><span>📥</span><span class="name">Import CSV</span></button>
    <button class="nav" id="settings"><span>⚙️</span><span class="name">Security &amp; settings</span></button>
    <button class="nav" id="lockBtn"><span>🔒</span><span class="name">Lock now</span></button>
    <p class="muted" style="font-size:12px;padding:10px 8px">Tip: drag items onto a folder or ⭐ Favorites to organise them.</p>`;

  side.querySelectorAll('[data-view]').forEach(b => {
    const view = JSON.parse(b.dataset.view);
    b.addEventListener('click', ev => {
      if (ev.target.dataset.ren !== undefined) return renameFolder(ev.target.dataset.ren);
      if (ev.target.dataset.del !== undefined) return deleteFolder(ev.target.dataset.del);
      if (!confirmLeave()) return;
      state.view = view; state.sel = null; state.editing = false; render();
    });
    if (view.kind === 'folder' || view.kind === 'fav') {
      b.addEventListener('dragover', e => { e.preventDefault(); b.classList.add('drop'); });
      b.addEventListener('dragleave', () => b.classList.remove('drop'));
      b.addEventListener('drop', async e => {
        e.preventDefault(); b.classList.remove('drop');
        const id = e.dataTransfer.getData('text/x-localvault-id');
        if (!id) return;
        await act(() => send(view.kind === 'fav' ? { cmd: 'move', ids: [id], favorite: true } : { cmd: 'move', ids: [id], folder: view.value }),
          view.kind === 'fav' ? 'Added to favorites' : 'Moved to ' + (view.value || 'No folder'));
      });
    }
  });
  side.querySelector('#addFolder').onclick = async () => {
    const name = (prompt('New folder name:') || '').trim();
    if (name) await act(() => send({ cmd: 'folderAdd', name }), 'Folder created');
  };
  side.querySelector('#import').onclick = importCsv;
  side.querySelector('#settings').onclick = settings;
  side.querySelector('#lockBtn').onclick = async () => { if (confirmLeave()) { await send({ cmd: 'lock' }); } };
}

async function renameFolder(from) {
  const to = (prompt('Rename folder "' + from + '" to:', from) || '').trim();
  if (!to || to === from) return;
  await act(() => send({ cmd: 'folderRename', from, to }), 'Folder renamed');
  if (state.view.kind === 'folder' && state.view.value === from) { state.view.value = to; render(); }
}
async function deleteFolder(name) {
  if (!confirm('Delete folder "' + name + '"? Its items are kept and moved to "No folder".')) return;
  await act(() => send({ cmd: 'folderDelete', name }), 'Folder deleted');
  if (state.view.kind === 'folder' && state.view.value === name) { state.view = { kind: 'all' }; render(); }
}

// ---------- list ----------
function visibleEntries() {
  const v = state.view, q = state.q.trim().toLowerCase();
  let list = state.entries.filter(e =>
    v.kind === 'all' || (v.kind === 'fav' && e.favorite) || (v.kind === 'type' && e.type === v.value) || (v.kind === 'folder' && (e.folder || '') === v.value));
  if (q) list = list.filter(e => [e.title, e.username, e.url, e.folder, e.notes].some(s => (s || '').toLowerCase().includes(q)));
  const by = {
    title: (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }),
    updated: (a, b) => (b.updated || 0) - (a.updated || 0),
    created: (a, b) => (b.created || 0) - (a.created || 0),
    uses: (a, b) => (b.uses || 0) - (a.uses || 0) || a.title.localeCompare(b.title),
  }[state.sort];
  return list.sort((a, b) => (b.favorite - a.favorite) || by(a, b));
}
function avatar(e) {
  const c = COLORS[[...(e.title || '?')].reduce((s, ch) => s + ch.charCodeAt(0), 0) % COLORS.length];
  return `<div class="avatar" style="background:${c}">${esc((e.title || '?').trim()[0]?.toUpperCase() || '?')}</div>`;
}
function renderList() {
  const list = app.querySelector('#list');
  const items = visibleEntries();
  if (!items.length) {
    list.innerHTML = `<div class="empty">${state.entries.length ? 'Nothing here.' : 'Your vault is empty.<br><br>Click <b>＋ New</b> to add a password, use <b>Import CSV</b>, or just log in to websites — LocalVault will offer to save them.'}</div>`;
    return;
  }
  list.innerHTML = items.map(e => `<div class="row${e.id === state.sel ? ' sel' : ''}" draggable="true" data-id="${esc(e.id)}">
      ${avatar(e)}<div class="info"><div class="t">${esc(e.title)}</div>
      <div class="u">${TYPES[e.type]?.icon || ''} ${esc(e.username || '')}${e.username && e.url ? ' · ' : ''}${esc(hostOf(e.url))}</div></div>
      ${e.favorite ? '<span class="star">★</span>' : ''}</div>`).join('');
  list.querySelectorAll('.row').forEach(r => {
    r.addEventListener('click', () => { if (!confirmLeave()) return; state.sel = r.dataset.id; state.editing = false; renderList(); renderDetail(); });
    r.addEventListener('dragstart', e => { e.dataTransfer.setData('text/x-localvault-id', r.dataset.id); e.dataTransfer.effectAllowed = 'move'; });
  });
}

// ---------- detail / edit ----------
function confirmLeave() {
  if (state.editing && state.dirty && !confirm('Discard unsaved changes?')) return false;
  state.dirty = false;
  return true;
}
function newEntry() {
  if (!confirmLeave()) return;
  const v = state.view;
  state.sel = 'new'; state.editing = true;
  renderList();
  renderDetail({ type: v.kind === 'type' ? v.value : 'login', folder: v.kind === 'folder' ? v.value : '', favorite: v.kind === 'fav', password: genPassword() });
}
function strength(pw) {
  if (!pw) return 0;
  let pool = 0;
  if (/[a-z]/.test(pw)) pool += 26; if (/[A-Z]/.test(pw)) pool += 26; if (/\d/.test(pw)) pool += 10; if (/[^a-zA-Z0-9]/.test(pw)) pool += 32;
  return Math.min(1, (pw.length * Math.log2(pool || 1)) / 100);
}
function renderDetail(draft) {
  const d = app.querySelector('#detail');
  const e = draft || state.entries.find(x => x.id === state.sel);
  if (!e) { d.innerHTML = '<div class="placeholder">Select an item, or click <b>＋ New</b>.</div>'; return; }

  if (!state.editing) {
    d.innerHTML = `<h2>${avatar(e)} ${esc(e.title)} ${e.favorite ? '<span class="star" style="color:#f59e0b">★</span>' : ''}</h2>
      <div class="muted">${TYPES[e.type]?.icon} ${TYPES[e.type]?.label}${e.folder ? ' · 📁 ' + esc(e.folder) : ''}</div>
      ${e.url ? `<label>Website / location<div class="pw"><input readonly value="${esc(e.url)}">${/^https?:\/\//i.test(e.url) ? `<a class="btn" href="${esc(e.url)}" target="_blank" rel="noopener">Open</a>` : ''}</div></label>` : ''}
      <label>Username / email<div class="pw"><input readonly value="${esc(e.username)}"><button class="btn" data-copy="username">Copy</button></div></label>
      <label>Password<div class="pw"><input readonly type="password" id="pwv" value="${esc(e.password)}">
        <button class="btn icon" id="eye" title="Show/hide">👁</button><button class="btn" data-copy="password">Copy</button></div></label>
      ${e.notes ? `<label>Notes<textarea readonly rows="5">${esc(e.notes)}</textarea></label>` : ''}
      <div class="actions"><button class="btn primary" id="edit">Edit</button>
        <button class="btn" id="fav">${e.favorite ? '☆ Unfavorite' : '★ Favorite'}</button><span class="sp"></span>
        <button class="btn danger" id="del">Delete</button></div>
      <div class="meta">Created ${new Date(e.created).toLocaleString()} · Changed ${new Date(e.updated).toLocaleString()} · Used ${e.uses || 0}×</div>`;
    d.querySelectorAll('[data-copy]').forEach(b => b.onclick = () => copy(e[b.dataset.copy], b.dataset.copy === 'password' ? 'Password copied' : 'Username copied'));
    d.querySelector('#eye').onclick = () => { const i = d.querySelector('#pwv'); i.type = i.type === 'password' ? 'text' : 'password'; };
    d.querySelector('#edit').onclick = () => { state.editing = true; renderDetail(); };
    d.querySelector('#fav').onclick = () => act(() => send({ cmd: 'move', ids: [e.id], favorite: !e.favorite }));
    d.querySelector('#del').onclick = async () => {
      if (!confirm('Delete "' + e.title + '"? (A backup copy of the vault is kept on disk.)')) return;
      await act(() => send({ cmd: 'delete', id: e.id }), 'Deleted');
      state.sel = null; render();
    };
    return;
  }

  const folders = [...new Set([...state.folders, ...state.entries.map(x => x.folder).filter(Boolean)])];
  d.innerHTML = `<form id="f" autocomplete="off">
    <h2>${e.id ? 'Edit item' : 'New item'}</h2>
    <label>Title<input name="title" value="${esc(e.title || '')}" placeholder="e.g. Gmail, Home Wi-Fi, HDFC netbanking" autofocus></label>
    <div class="grid2">
      <label>Type<select name="type">${Object.entries(TYPES).map(([k, t]) => `<option value="${k}"${e.type === k ? ' selected' : ''}>${t.icon} ${t.label}</option>`).join('')}</select></label>
      <label>Folder<input name="folder" list="folders" value="${esc(e.folder || '')}" placeholder="(none)"></label>
    </div>
    <datalist id="folders">${folders.map(f => `<option value="${esc(f)}">`).join('')}</datalist>
    <label>Website / location<input name="url" value="${esc(e.url || '')}" placeholder="https://example.com  (used for autofill)"></label>
    <label>Username / email<input name="username" value="${esc(e.username || '')}"></label>
    <label>Password<div class="pw"><input name="password" type="password" value="${esc(e.password || '')}">
      <button type="button" class="btn icon" id="eye" title="Show/hide">👁</button>
      <button type="button" class="btn icon" id="gen" title="Generate strong password">🎲</button></div>
      <div class="strength"><i id="st"></i></div></label>
    <label>Notes<textarea name="notes" rows="5" placeholder="Security questions, PINs, recovery codes…">${esc(e.notes || '')}</textarea></label>
    <label style="display:flex;gap:8px;align-items:center;color:var(--text)"><input type="checkbox" name="favorite" style="width:auto"${e.favorite ? ' checked' : ''}> Favorite</label>
    <div class="actions"><button class="btn primary">Save</button><button type="button" class="btn" id="cancel">Cancel</button></div>
  </form>`;
  const f = d.querySelector('#f');
  const pw = f.password, st = d.querySelector('#st');
  const showStrength = () => { const s = strength(pw.value); st.style.width = (s * 100) + '%'; st.style.background = s < .4 ? '#dc2626' : s < .7 ? '#d97706' : '#059669'; };
  showStrength();
  f.addEventListener('input', () => { state.dirty = true; showStrength(); });
  d.querySelector('#eye').onclick = () => { pw.type = pw.type === 'password' ? 'text' : 'password'; };
  d.querySelector('#gen').onclick = () => { pw.value = genPassword(); pw.type = 'text'; state.dirty = true; showStrength(); };
  d.querySelector('#cancel').onclick = () => { state.dirty = false; state.editing = false; if (state.sel === 'new') state.sel = null; render(); };
  f.addEventListener('submit', async ev => {
    ev.preventDefault();
    const entry = { id: e.id, title: f.title.value, type: f.type.value, folder: f.folder.value, url: f.url.value,
      username: f.username.value, password: f.password.value, notes: f.notes.value, favorite: f.favorite.checked };
    if (!entry.title.trim() && !entry.url.trim() && !entry.username.trim()) { toast('Give it at least a title.', true); return; }
    const r = await act(() => send({ cmd: 'upsert', entry }), 'Saved');
    if (r) { state.sel = r.id; state.editing = false; state.dirty = false; render(); }
  });
}

// Runs a vault change, reloads data and redraws. Returns the result or null on error.
async function act(fn, okText) {
  try {
    const r = await fn();
    await load();
    renderSide(); renderList();
    if (!state.editing) renderDetail();
    if (okText) toast(okText);
    return r;
  } catch (e) { toast(e.message, true); return null; }
}

// ---------- CSV import (Chrome/Brave/Edge, Bitwarden, KeePassXC, LastPass exports) ----------
function parseCsv(text) {
  const rows = []; let row = [], cur = '', q = false;
  text = text.replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter(r => r.some(v => v.trim()));
}
function importCsv() {
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = '.csv,text/csv';
  inp.onchange = async () => {
    const file = inp.files[0]; if (!file) return;
    const rows = parseCsv(await file.text());
    if (rows.length < 2) return toast('No rows found in that file.', true);
    const head = rows[0].map(h => h.trim().toLowerCase());
    const col = (...names) => head.findIndex(h => names.includes(h));
    const ix = { title: col('name', 'title', 'account'), url: col('url', 'website', 'login_uri', 'web site', 'origin'),
      username: col('username', 'user name', 'login_username', 'login', 'email', 'user'),
      password: col('password', 'login_password', 'pass'), notes: col('notes', 'note', 'extra', 'comments', 'comment'),
      folder: col('folder', 'group', 'grouping', 'category') };
    if (ix.password < 0) return toast('Could not find a "password" column.', true);
    const g = (r, k) => ix[k] >= 0 ? (r[ix[k]] || '').trim() : '';
    const entries = rows.slice(1).map(r => ({ title: g(r, 'title'), url: g(r, 'url'), username: g(r, 'username'),
      password: r[ix.password] || '', notes: g(r, 'notes'), folder: g(r, 'folder').replace(/^Root\/?/i, ''), type: 'login' }))
      .filter(e => e.password || e.username);
    if (!confirm(`Import ${entries.length} items from ${file.name}?`)) return;
    await act(() => send({ cmd: 'bulkAdd', entries }), `Imported ${entries.length} items`);
    toast(`Imported ${entries.length} items. Now delete the CSV file — it is not encrypted.`);
  };
  inp.click();
}

// ---------- settings ----------
function settings() {
  const m = document.createElement('div');
  m.className = 'modal';
  m.innerHTML = `<div>
    <h2>⚙️ Security &amp; settings</h2>
    <p class="muted" style="font-size:13px">Your vault is encrypted with AES-256-GCM. The key is made from your master password
      (PBKDF2-SHA256, 1,000,000 rounds) <b>plus</b> a 256-bit device secret key protected by Windows. A stolen vault file is useless on its own.</p>
    <h3>Recovery key</h3>
    <p class="muted" style="font-size:13px">Needed to open this vault on another PC or after reinstalling Windows. Keep it on paper, offline.</p>
    <form id="rk"><div class="pw"><input type="password" name="p" placeholder="Master password" required><button class="btn">Show recovery key</button></div>
      <p id="rkout" style="font-family:ui-monospace,Consolas,monospace;font-size:15px;word-break:break-all"></p></form>
    <h3>Change master password</h3>
    <form id="cm" autocomplete="off">
      <input type="password" name="o" placeholder="Current master password" required>
      <input type="password" name="n1" placeholder="New master password (min 10 characters)" minlength="10" required style="margin-top:6px">
      <input type="password" name="n2" placeholder="Repeat new master password" minlength="10" required style="margin-top:6px">
      <button class="btn" style="margin-top:8px">Change</button></form>
    <h3>Storage</h3>
    <p class="muted" style="font-size:13px">Vault file: <code>${esc(state.path)}</code><br>
      A backup of the last 50 versions is kept in the <code>backups</code> folder next to it.<br>
      Auto-lock: when Windows is locked, after 30 min idle, or when the browser closes.</p>
    <div class="actions"><span class="sp"></span><button class="btn primary" id="close">Close</button></div></div>`;
  document.body.appendChild(m);
  m.querySelector('#close').onclick = () => m.remove();
  m.addEventListener('click', e => { if (e.target === m) m.remove(); });
  m.querySelector('#rk').addEventListener('submit', async e => {
    e.preventDefault();
    try {
      const r = await send({ cmd: 'showRecovery', password: e.target.p.value });
      m.querySelector('#rkout').textContent = r.recoveryKey;
    } catch (ex) { toast(ex.message, true); }
  });
  m.querySelector('#cm').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target;
    if (f.n1.value !== f.n2.value) return toast('New passwords do not match.', true);
    try { await send({ cmd: 'changeMaster', oldPassword: f.o.value, newPassword: f.n1.value }); toast('Master password changed'); f.reset(); }
    catch (ex) { toast(ex.message, true); }
  });
}

// ---------- live updates ----------
chrome.runtime.onMessage.addListener(async msg => {
  if (!msg || msg.cmd !== 'broadcast') return;
  if (msg.what === 'locked') { state.editing = false; state.dirty = false; start(); }
  if (msg.what === 'changed' && !app.querySelector('.app') && !app.querySelector('#recovery')) { start(); return; }
  if (msg.what === 'changed' && app.querySelector('.app')) {
    try { await load(); renderSide(); renderList(); if (!state.editing) renderDetail(); } catch {}
  }
});
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { const q = app.querySelector('#q'); if (q) { e.preventDefault(); q.focus(); } }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n' && app.querySelector('.app')) { e.preventDefault(); newEntry(); }
});
addEventListener('beforeunload', e => { if (state.editing && state.dirty) e.preventDefault(); });

start();
