// LocalVault content script: login dropdown, filling, and "save password?" prompt.
(() => {
  if (window.__localVaultLoaded) return;
  window.__localVaultLoaded = true;

  const SLD = new Set(['co', 'com', 'net', 'org', 'gov', 'ac', 'edu', 'or', 'ne', 'go']);
  // Sites owned by the same company that sign in on another domain (e.g. Gmail -> accounts.google.com).
  const ALIASES = {'gmail.com': 'google.com', 'youtube.com': 'google.com', 'google.co.in': 'google.com', 'google.co.uk': 'google.com', 'blogger.com': 'google.com', 'outlook.com': 'live.com', 'hotmail.com': 'live.com', 'microsoft.com': 'live.com', 'microsoftonline.com': 'live.com', 'office.com': 'live.com', 'office365.com': 'live.com', 'xbox.com': 'live.com', 'skype.com': 'live.com', 'bing.com': 'live.com', 'msn.com': 'live.com', 'onedrive.com': 'live.com', 'icloud.com': 'apple.com', 'me.com': 'apple.com', 'amazon.in': 'amazon.com', 'amazon.co.uk': 'amazon.com', 'amazon.de': 'amazon.com', 'amazon.ca': 'amazon.com', 'amazon.com.au': 'amazon.com', 'primevideo.com': 'amazon.com', 'messenger.com': 'facebook.com', 'threads.net': 'instagram.com', 'threads.com': 'instagram.com', 'twitter.com': 'x.com', 'yahoo.co.in': 'yahoo.com', 'yahoo.co.uk': 'yahoo.com', 'ymail.com': 'yahoo.com', 'rocketmail.com': 'yahoo.com', 'protonmail.com': 'proton.me', 'protonmail.ch': 'proton.me', 'zoho.in': 'zoho.com', 'zoho.eu': 'zoho.com', 'atlassian.net': 'atlassian.com', 'bitbucket.org': 'atlassian.com', 'trello.com': 'atlassian.com', 'steamcommunity.com': 'steampowered.com', 'unrealengine.com': 'epicgames.com', 'fortnite.com': 'epicgames.com', 'sonyentertainmentnetwork.com': 'playstation.com', 'adobelogin.com': 'adobe.com', 'behance.net': 'adobe.com', 'unity3d.com': 'unity.com', 'ubi.com': 'ubisoft.com', 'blizzard.com': 'battle.net', 'origin.com': 'ea.com', 'discordapp.com': 'discord.com', 'paypal.me': 'paypal.com', 'wp.com': 'wordpress.com'};
  const siteOf = h => {
    h = (h || '').toLowerCase().replace(/^www\./, '');
    if (!h || /^[\d.]+$/.test(h) || h.includes(':') || !h.includes('.')) return h;
    const p = h.split('.');
    const n = (p.length > 2 && p[p.length - 1].length === 2 && SLD.has(p[p.length - 2])) ? 3 : 2;
    const site = p.slice(-n).join('.');
    return ALIASES[site] || site;
  };
  const send = msg => chrome.runtime.sendMessage(msg).catch(() => null);
  const TEXTY = ['text', 'email', 'tel'];
  const USERISH = /user|email|e-mail|login|account|identifier|phone|mobile|uid/i;

  const visible = el => {
    if (!el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const s = getComputedStyle(el);
    return s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0';
  };
  const pwFields = (scope = document) => [...scope.querySelectorAll('input[type=password]')].filter(visible);
  const textFields = (scope = document) => [...scope.querySelectorAll('input')].filter(i => TEXTY.includes(i.type) && visible(i));

  function userFieldFor(pw) {
    let best = null;
    for (const i of textFields(pw.form || document)) {
      if (i.compareDocumentPosition(pw) & Node.DOCUMENT_POSITION_FOLLOWING) best = i;
    }
    return best;
  }
  function isLoginField(el) {
    if (!(el instanceof HTMLInputElement) || el.disabled || el.readOnly) return false;
    if (el.type === 'password') return true;
    if (!TEXTY.includes(el.type)) return false;
    const ac = (el.autocomplete || '').toLowerCase();
    if (ac.includes('username')) return true;
    const pw = pwFields(el.form || document)[0];
    if (pw) return userFieldFor(pw) === el;
    return USERISH.test(el.name + ' ' + el.id + ' ' + ac + ' ' + (el.placeholder || '')) && !!el.form;
  }
  function isNewPassword(el) {
    if (el.type !== 'password') return false;
    return /new-password/i.test(el.autocomplete || '') || pwFields(el.form || document).length >= 2;
  }

  function setValue(el, v) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    el.focus();
    setter.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function fill(username, password, anchor) {
    const scope = (anchor && anchor.form) || document;
    const pw = (anchor && anchor.type === 'password') ? anchor : pwFields(scope)[0] || pwFields()[0];
    if (pw) {
      const u = userFieldFor(pw);
      if (u && username) setValue(u, username);
      setValue(pw, password);
      return true;
    }
    // Multi-step login (username page only)
    const u = (anchor && TEXTY.includes(anchor.type)) ? anchor : textFields().find(i => isLoginField(i));
    if (u && username) { setValue(u, username); return true; }
    return false;
  }
  function genPassword(len = 20) {
    const sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnopqrstuvwxyz', '23456789', '!@#$%^&*-_=+?'];
    const all = sets.join('');
    const pick = s => { const lim = 2 ** 32 - (2 ** 32 % s.length); const u = new Uint32Array(1);
      do crypto.getRandomValues(u); while (u[0] >= lim); return s[u[0] % s.length]; };
    for (;;) {
      let out = ''; for (let i = 0; i < len; i++) out += pick(all);
      if (sets.every(s => [...out].some(c => s.includes(c)))) return out;
    }
  }

  // ---------- UI in a closed shadow root ----------
  let root = null, shadow = null, dd = null, banner = null, anchor = null;
  function ensureUi() {
    if (root && root.isConnected) return;
    root = document.createElement('localvault-ui');
    root.style.cssText = 'all:initial;position:fixed;top:0;left:0;width:0;height:0;z-index:2147483647;';
    shadow = root.attachShadow({ mode: 'closed' });
    shadow.innerHTML = `<style>
      :host{all:initial}
      *{box-sizing:border-box;font:13px/1.35 system-ui,-apple-system,"Segoe UI",sans-serif}
      .dd{position:fixed;min-width:240px;max-width:360px;background:#fff;color:#111827;border:1px solid #d1d5db;border-radius:10px;
          box-shadow:0 10px 30px rgba(0,0,0,.18);padding:4px;overflow:hidden}
      .hd{display:flex;align-items:center;gap:6px;padding:6px 8px 4px;color:#4f46e5;font-weight:600;font-size:11px;letter-spacing:.04em;text-transform:uppercase}
      .it{display:block;width:100%;text-align:left;border:0;background:none;padding:7px 9px;border-radius:7px;cursor:pointer;color:inherit}
      .it:hover,.it:focus{background:#eef2ff;outline:none}
      .t{font-weight:600;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .u{color:#6b7280;font-size:12px;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .bn{position:fixed;top:16px;right:16px;width:330px;background:#fff;color:#111827;border:1px solid #d1d5db;border-radius:12px;
          box-shadow:0 12px 36px rgba(0,0,0,.22);padding:14px}
      .bn p{margin:0 0 4px}.bn .u{margin-bottom:12px}
      .row{display:flex;gap:8px;justify-content:flex-end}
      .b{border:1px solid #d1d5db;background:#fff;color:#111827;border-radius:8px;padding:6px 12px;cursor:pointer}
      .b.p{background:#4f46e5;border-color:#4f46e5;color:#fff}
      .x{position:absolute;top:6px;right:8px;border:0;background:none;font-size:18px;color:#6b7280;cursor:pointer}
      @media (prefers-color-scheme:dark){
        .dd,.bn{background:#1f2937;color:#f9fafb;border-color:#374151}.u{color:#9ca3af}
        .it:hover,.it:focus{background:#312e81}.b{background:#111827;color:#f9fafb;border-color:#374151}.hd{color:#a5b4fc}}
    </style><div class="dd" hidden></div><div class="bn" hidden></div>`;
    dd = shadow.querySelector('.dd');
    banner = shadow.querySelector('.bn');
    dd.addEventListener('mousedown', e => e.preventDefault()); // keep focus in the field
    document.documentElement.appendChild(root);
  }
  const hideDropdown = () => { if (dd) dd.hidden = true; };
  function item(title, sub, onClick) {
    const b = document.createElement('button');
    b.className = 'it';
    const t = document.createElement('span'); t.className = 't'; t.textContent = title; b.appendChild(t);
    if (sub) { const u = document.createElement('span'); u.className = 'u'; u.textContent = sub; b.appendChild(u); }
    b.addEventListener('click', onClick);
    return b;
  }

  async function showDropdown(el) {
    const res = await send({ cmd: 'cs:matches' });
    if (!res || document.activeElement !== el) return;
    const rows = [];
    if (res.locked && res.exists) rows.push(item('🔒 Unlock LocalVault', 'to fill this login', () => { hideDropdown(); send({ cmd: 'cs:openUnlock' }); }));
    for (const m of res.items) {
      rows.push(item(m.username || '(no username)', m.title, async () => {
        hideDropdown();
        const c = await send({ cmd: 'cs:fill', id: m.id });
        if (c) fill(c.username, c.password, el);
      }));
    }
    if (isNewPassword(el)) {
      rows.push(item('🎲 Use a strong password', 'generated just now; saved when you submit', () => {
        hideDropdown();
        const p = genPassword();
        for (const f of pwFields(el.form || document)) setValue(f, p);
      }));
    }
    if (!rows.length) return hideDropdown();
    ensureUi();
    dd.replaceChildren();
    const hd = document.createElement('div'); hd.className = 'hd'; hd.textContent = '🔑 LocalVault'; dd.appendChild(hd);
    rows.slice(0, 8).forEach(r => dd.appendChild(r));
    const r = el.getBoundingClientRect();
    dd.style.left = Math.max(4, Math.min(r.left, innerWidth - 250)) + 'px';
    dd.style.top = (r.bottom + 4 + 260 > innerHeight && r.top > 260 ? r.top - 4 - Math.min(260, 40 + rows.length * 46) : r.bottom + 4) + 'px';
    dd.style.minWidth = Math.max(240, Math.min(r.width, 360)) + 'px';
    dd.hidden = false;
  }

  document.addEventListener('focusin', e => {
    const el = e.composedPath()[0];
    if (root && e.composedPath().includes(root)) return;
    if (el instanceof HTMLInputElement && isLoginField(el)) { anchor = el; showDropdown(el); }
    else hideDropdown();
  }, true);
  document.addEventListener('focusout', () => setTimeout(() => {
    if (!anchor || document.activeElement !== anchor) hideDropdown();
  }, 150), true);
  addEventListener('scroll', hideDropdown, true);
  addEventListener('resize', hideDropdown);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') hideDropdown(); }, true);

  // ---------- capture credentials for the save prompt ----------
  function capture(scope) {
    scope = scope || document;
    const pws = pwFields(scope).filter(p => p.value);
    if (pws.length) {
      // [old, new] (change-password) -> new; [pw, confirm] -> pw; [old, new, confirm] -> new
      const pw = pws.length >= 3 ? pws[1] : (pws.length === 2 && pws[0].value !== pws[1].value ? pws[1] : pws[0]);
      const u = userFieldFor(pws[0]);
      send({ cmd: 'cs:captured', username: u ? u.value.trim() : '', password: pw.value });
      setTimeout(askPending, 1500);
      return;
    }
    const t = textFields(scope).find(i => i.value && (USERISH.test(i.name + ' ' + i.id + ' ' + i.autocomplete) || i.type === 'email'));
    if (t) send({ cmd: 'cs:captured', username: t.value.trim(), password: '' });
  }
  document.addEventListener('submit', e => capture(e.target), true);
  document.addEventListener('click', e => {
    if (root && e.composedPath().includes(root)) return;
    const b = e.target.closest && e.target.closest('button,input[type=submit],input[type=button],[role=button]');
    if (!b) return;
    const label = (b.textContent || '') + ' ' + (b.value || '') + ' ' + (b.getAttribute('aria-label') || '') + ' ' + (b.id || '');
    if (b.type === 'submit' || /log\s?in|sign\s?(in|up|on)|continue|next|submit|register|create|save|update|change|confirm|verify|enter/i.test(label)) {
      capture(b.form || b.closest('form'));
    }
  }, true);
  document.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target instanceof HTMLInputElement) capture(e.target.form);
  }, true);

  let bannerOpen = false;
  async function askPending() {
    if (bannerOpen) return;
    const p = await send({ cmd: 'cs:pending' });
    if (!p) return;
    bannerOpen = true;
    ensureUi();
    banner.replaceChildren();
    const x = document.createElement('button'); x.className = 'x'; x.textContent = '×'; x.title = 'Not now';
    const title = document.createElement('p');
    title.innerHTML = '🔑 <b></b>';
    title.querySelector('b').textContent = (p.update ? 'Update password for ' : 'Save password for ') + p.host + '?';
    const u = document.createElement('div'); u.className = 'u'; u.textContent = p.username ? 'User: ' + p.username : 'No username detected';
    const row = document.createElement('div'); row.className = 'row';
    const never = document.createElement('button'); never.className = 'b'; never.textContent = 'Never for this site';
    const save = document.createElement('button'); save.className = 'b p'; save.textContent = p.locked ? 'Unlock & save' : (p.update ? 'Update' : 'Save');
    row.append(never, save);
    banner.append(x, title, u, row);
    banner.hidden = false;
    const close = () => { banner.hidden = true; bannerOpen = false; };
    x.onclick = () => { send({ cmd: 'cs:decide', action: 'dismiss' }); close(); };
    never.onclick = () => { send({ cmd: 'cs:decide', action: 'never' }); close(); };
    save.onclick = async () => {
      const r = await send({ cmd: 'cs:decide', action: 'save' });
      if (r && r.saved) { title.querySelector('b').textContent = '✔ Saved to LocalVault'; row.remove(); u.remove(); setTimeout(close, 1500); }
      else close();
    };
  }
  if (window === window.top) setTimeout(askPending, 800);

  // ---------- fill requests from popup / keyboard shortcut ----------
  chrome.runtime.onMessage.addListener(msg => {
    if (msg && msg.cmd === 'fill' && siteOf(location.hostname) === msg.site) {
      const active = document.activeElement instanceof HTMLInputElement && isLoginField(document.activeElement) ? document.activeElement : null;
      fill(msg.username, msg.password, active);
    }
  });
})();
