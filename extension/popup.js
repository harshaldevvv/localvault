import { send, esc, hostOf, genPassword, copy, toast, renderLock } from './common.js';

const app = document.getElementById('app');
const saveTab = new URLSearchParams(location.search).get('save');
let all = [];
let tab = null;

async function main() {
  await renderLock(app, afterUnlock);
}

async function afterUnlock() {
  if (saveTab) {
    try {
      await send({ cmd: 'completeSave', tabId: Number(saveTab) });
      app.innerHTML = '<div class="done">✔ Password saved</div>';
    } catch (e) {
      app.innerHTML = `<div class="done">${esc(e.message)}</div>`;
    }
    setTimeout(() => window.close(), 1200);
    return;
  }
  if (new URLSearchParams(location.search).has('unlockOnly') || (await chrome.windows.getCurrent()).type === 'popup') {
    // Opened as a separate window from a page's "Unlock" button: done once unlocked.
    window.close();
    return;
  }
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const [{ items }, data] = await Promise.all([send({ cmd: 'matches', url: tab?.url }), send({ cmd: 'getAll' })]);
  all = data.entries;

  app.innerHTML = `
    <header><h1>🔑 LocalVault</h1>
      <button class="btn" id="open" title="Open the full vault">Open vault</button>
      <button class="btn icon" id="lock" title="Lock">🔒</button></header>
    <section>
      <h2>This site${tab?.url ? ' · ' + esc(hostOf(tab.url)) : ''}</h2>
      <div id="site"></div>
    </section>
    <section>
      <input id="q" type="search" placeholder="Search all ${all.length} items…" autocomplete="off">
      <div id="results"></div>
    </section>
    <section>
      <h2>Password generator</h2>
      <div class="gen"><input id="gen" readonly><button class="btn icon" id="regen" title="New password">↻</button>
        <button class="btn" id="copygen">Copy</button></div>
    </section>`;

  const site = app.querySelector('#site');
  site.innerHTML = items.length ? '' : '<div class="empty">No saved logins for this site. Log in normally and LocalVault will offer to save it.</div>';
  for (const m of items) site.appendChild(row(all.find(e => e.id === m.id), true));

  const q = app.querySelector('#q'), results = app.querySelector('#results');
  q.addEventListener('input', () => {
    const s = q.value.trim().toLowerCase();
    results.replaceChildren();
    if (!s) return;
    const hits = all.filter(e => [e.title, e.username, e.url, e.folder, e.notes].some(v => (v || '').toLowerCase().includes(s))).slice(0, 8);
    if (!hits.length) results.innerHTML = '<div class="empty">No matches.</div>';
    for (const e of hits) results.appendChild(row(e, items.some(m => m.id === e.id)));
  });
  results.style.marginTop = '8px';

  const gen = app.querySelector('#gen');
  const regen = () => { gen.value = genPassword(); };
  regen();
  app.querySelector('#regen').onclick = regen;
  app.querySelector('#copygen').onclick = () => copy(gen.value, 'Password copied');
  app.querySelector('#open').onclick = openVault;
  app.querySelector('#lock').onclick = async () => { await send({ cmd: 'lock' }); main(); };
  q.focus();
}

function row(e, canFill) {
  const d = document.createElement('div');
  d.className = 'item';
  d.innerHTML = `<div class="info"><div class="t">${esc(e.title)}</div><div class="u">${esc(e.username || '(no username)')}</div></div>
    ${canFill ? '<button class="btn primary" data-a="fill">Fill</button>' : ''}
    <button class="btn icon" data-a="user" title="Copy username">👤</button>
    <button class="btn icon" data-a="pass" title="Copy password">🔑</button>`;
  d.addEventListener('click', async ev => {
    const a = ev.target.dataset.a;
    if (a === 'fill') {
      try { await send({ cmd: 'fill', tabId: tab.id, id: e.id }); window.close(); }
      catch (err) { toast(/Receiving end|establish connection/.test(err.message) ? 'Reload the page once, then try again.' : err.message, true); }
    }
    if (a === 'user') copy(e.username, 'Username copied');
    if (a === 'pass') copy(e.password, 'Password copied');
  });
  return d;
}

async function openVault() {
  const url = chrome.runtime.getURL('vault.html');
  const [existing] = await chrome.tabs.query({ url });
  if (existing) { await chrome.tabs.update(existing.id, { active: true }); await chrome.windows.update(existing.windowId, { focused: true }); }
  else await chrome.windows.create({ url, type: 'popup', width: 1100, height: 720 });
  window.close();
}

main();
