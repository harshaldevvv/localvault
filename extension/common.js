// Shared helpers for the popup and the vault window.
export async function send(msg) {
  const r = await chrome.runtime.sendMessage(msg);
  if (r && r.error) throw new Error(r.error);
  return r;
}

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function hostOf(u) {
  if (!u) return '';
  try { return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(u) ? u : 'https://' + u).hostname.replace(/^www\./, ''); }
  catch { return ''; }
}

export function genPassword(len = 20, symbols = true) {
  const sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnopqrstuvwxyz', '23456789'];
  if (symbols) sets.push('!@#$%^&*-_=+?');
  const all = sets.join('');
  const pick = s => { const lim = 2 ** 32 - (2 ** 32 % s.length); const u = new Uint32Array(1);
    do crypto.getRandomValues(u); while (u[0] >= lim); return s[u[0] % s.length]; };
  for (;;) {
    let out = ''; for (let i = 0; i < len; i++) out += pick(all);
    if (sets.every(s => [...out].some(c => s.includes(c)))) return out;
  }
}

let toastTimer;
export function toast(text, isError = false) {
  let t = document.getElementById('toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
  t.textContent = text; t.className = isError ? 'show err' : 'show';
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.className = ''; }, 2600);
}

// Copies, then clears the clipboard after 30 s if it still holds the same text (only while this page is open).
export async function copy(text, what = 'Copied') {
  try {
    await navigator.clipboard.writeText(text);
    toast(what + ' (clipboard clears in 30 s)');
    setTimeout(async () => {
      try { if ((await navigator.clipboard.readText()) === text) await navigator.clipboard.writeText(''); } catch {}
    }, 30000);
  } catch (e) { toast('Copy failed: ' + e.message, true); }
}

// Renders the create-vault or unlock screen into `el`; calls onDone() when unlocked.
export async function renderLock(el, onDone) {
  let st;
  try { st = await send({ cmd: 'status' }); }
  catch (e) {
    el.innerHTML = `<div class="lock"><div class="logo">🔑</div><h1>LocalVault</h1>
      <p class="err">${esc(e.message)}</p></div>`;
    return;
  }
  if (st.unlocked) return onDone();
  if (!st.exists) {
    el.innerHTML = `<form class="lock" autocomplete="off">
      <div class="logo">🔑</div><h1>Create your vault</h1>
      <p class="muted">Pick one master password. It encrypts everything on this PC.</p>
      <p class="warn"><b>Write it down somewhere safe.</b> If you forget it, nobody can recover your passwords.</p>
      <label>Master password (min 10 characters; a short sentence is best)<input type="password" name="p1" minlength="10" required autofocus></label>
      <label>Repeat master password<input type="password" name="p2" minlength="10" required></label>
      <p class="err" hidden></p>
      <button class="btn primary wide">Create vault</button></form>`;
  } else {
    el.innerHTML = `<form class="lock" autocomplete="off">
      <div class="logo">🔑</div><h1>LocalVault is locked</h1>
      <label>Master password<input type="password" name="p1" required autofocus></label>
      <label hidden id="rkl">Recovery key (this PC has no device secret yet)<input name="rk" placeholder="XXXX-XXXX-XXXX-…" spellcheck="false"></label>
      <p class="err" hidden></p>
      <button class="btn primary wide">Unlock</button></form>`;
  }
  const form = el.querySelector('form'), err = el.querySelector('.err'), btn = el.querySelector('button');
  form.querySelector('input').focus();
  form.addEventListener('submit', async e => {
    e.preventDefault();
    err.hidden = true;
    const p1 = form.p1.value;
    if (!st.exists && p1 !== form.p2.value) { err.textContent = 'Passwords do not match.'; err.hidden = false; return; }
    btn.disabled = true; btn.textContent = st.exists ? 'Unlocking…' : 'Creating…';
    try {
      const rk = form.rk && form.rk.value.trim();
      const r = await send(st.exists ? { cmd: 'unlock', password: p1, recoveryKey: rk || undefined } : { cmd: 'create', password: p1 });
      if (r && r.recoveryKey) return showRecoveryKey(el, r.recoveryKey, onDone);
      onDone();
    } catch (ex) {
      if (ex.message === 'NEED_RECOVERY_KEY') {
        el.querySelector('#rkl').hidden = false;
        ex.message = 'This PC cannot read the device secret (new PC or reinstalled Windows). Enter your recovery key once.';
      }
      err.textContent = ex.message; err.hidden = false;
      btn.disabled = false; btn.textContent = st.exists ? 'Unlock' : 'Create vault';
      form.p1.select();
    }
  });
}

function showRecoveryKey(el, key, onDone) {
  el.innerHTML = `<div class="lock" id="recovery" style="max-width:420px">
    <div class="logo">🧾</div><h1>Your recovery key</h1>
    <p class="muted">Your vault needs <b>both</b> your master password and a secret key stored safely on this PC.
      If you move to a new PC or reinstall Windows, you will need this recovery key.</p>
    <p style="font-family:ui-monospace,Consolas,monospace;font-size:17px;text-align:center;background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:12px;word-break:break-all">${esc(key)}</p>
    <p class="warn"><b>Write it on paper</b> and keep it with your master password somewhere safe. Do not store it in this vault.
      You can show it again later in Settings.</p>
    <button class="btn" id="cp">Copy</button>
    <label style="display:flex;gap:8px;align-items:center;color:var(--text);margin-top:14px"><input type="checkbox" id="ok" style="width:auto"> I have written it down</label>
    <button class="btn primary wide" id="go" disabled>Open my vault</button></div>`;
  el.querySelector('#cp').onclick = () => copy(key, 'Recovery key copied');
  el.querySelector('#ok').onchange = e => { el.querySelector('#go').disabled = !e.target.checked; };
  el.querySelector('#go').onclick = () => onDone();
}

export const TYPES = {
  login: { label: 'Website login', icon: '🌐' },
  email: { label: 'Email account', icon: '✉️' },
  wifi: { label: 'Wi-Fi', icon: '📶' },
  card: { label: 'Bank / card', icon: '💳' },
  app: { label: 'App / software', icon: '🧩' },
  note: { label: 'Secure note / other', icon: '📝' },
};
