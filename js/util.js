/* MVGM Procesbord – algemene hulpfuncties */
(function () {
  'use strict';
  const WB = (window.WB = window.WB || {});
  const U = (WB.util = {});

  /* ---------- id's en tijd ---------- */
  const ALPHA = 'abcdefghijkmnopqrstuvwxyz0123456789';
  U.uid = function (n = 12) {
    const bytes = crypto.getRandomValues(new Uint8Array(n));
    let s = '';
    for (let i = 0; i < n; i++) s += ALPHA[bytes[i] % ALPHA.length];
    return s;
  };

  // Monotone klok: tijdstempels lopen altijd op, ook als klokken van collega's iets afwijken.
  let lastT = 0;
  U.now = function () {
    const t = Math.max(Date.now(), lastT + 1);
    lastT = t;
    return t;
  };
  U.observeTime = function (t) {
    if (typeof t === 'number' && t > lastT && t < Date.now() + 864e5) lastT = t;
  };

  U.clone = (o) => (o == null ? o : JSON.parse(JSON.stringify(o)));
  U.clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  /* ---------- DOM ---------- */
  U.h = function (tag, attrs, ...children) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v == null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
        else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else if (k === 'text') el.textContent = v;
        else if (k === 'html') el.innerHTML = v; // alleen voor vaste, eigen markup
        else el.setAttribute(k, v === true ? '' : v);
      }
    }
    for (const c of children.flat(Infinity)) {
      if (c == null || c === false) continue;
      el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return el;
  };
  const SVGNS = 'http://www.w3.org/2000/svg';
  U.s = function (tag, attrs) {
    const el = document.createElementNS(SVGNS, tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v);
    return el;
  };

  U.icon = function (name, size = 20) {
    const span = document.createElement('span');
    span.className = 'ico';
    span.innerHTML = (WB.icons && WB.icons[name]) || '';
    const svg = span.firstElementChild;
    if (svg) {
      svg.setAttribute('width', size);
      svg.setAttribute('height', size);
    }
    return span;
  };

  /* ---------- meldingen ---------- */
  U.toast = function (msg, type = 'info', ms = 3800) {
    let host = document.getElementById('toasts');
    if (!host) {
      host = U.h('div', { id: 'toasts', 'aria-live': 'polite' });
      document.body.append(host);
    }
    const t = U.h('div', { class: 'toast toast-' + type, role: 'status' }, msg);
    host.append(t);
    requestAnimationFrame(() => t.classList.add('show'));
    setTimeout(() => {
      t.classList.remove('show');
      setTimeout(() => t.remove(), 300);
    }, ms);
  };

  /* ---------- dialogen ---------- */
  WB.modalOpen = 0;
  U.modal = function ({ title, body, buttons = [], width = 540, onClose, dismissable = true, className = '' }) {
    const back = U.h('div', { class: 'modal-back' });
    const box = U.h('div', { class: 'modal ' + className, role: 'dialog', 'aria-modal': 'true', 'aria-label': title });
    box.style.width = `min(${width}px, calc(100vw - 32px))`;
    const head = U.h(
      'div',
      { class: 'modal-head' },
      U.h('h2', null, title),
      dismissable ? U.h('button', { class: 'icon-btn modal-x', type: 'button', title: 'Sluiten', 'aria-label': 'Sluiten', onclick: () => close() }, '×') : null
    );
    const content = U.h('div', { class: 'modal-body' }, body);
    const foot = U.h('div', { class: 'modal-foot' });
    let closed = false;
    const api = { close, root: box, body: content, foot, setButtons, setBusy };
    function setButtons(btns) {
      foot.innerHTML = '';
      for (const b of btns) {
        if (b.spacer) {
          foot.append(U.h('span', { class: 'spacer' }));
          continue;
        }
        const el = U.h('button', { type: 'button', class: 'btn ' + (b.kind || ''), onclick: () => b.onClick && b.onClick(api, el) }, b.label);
        if (b.id) el.id = b.id;
        if (b.disabled) el.disabled = true;
        foot.append(el);
      }
      foot.style.display = btns.length ? '' : 'none';
    }
    function setBusy(busy) {
      box.classList.toggle('busy', !!busy);
      foot.querySelectorAll('button').forEach((b) => (b.disabled = !!busy));
    }
    const onKey = (e) => {
      if (e.key === 'Escape' && dismissable && back === document.querySelector('.modal-back:last-of-type')) {
        e.stopPropagation();
        close();
      }
    };
    function close() {
      if (closed) return;
      closed = true;
      back.remove();
      document.removeEventListener('keydown', onKey, true);
      WB.modalOpen = Math.max(0, WB.modalOpen - 1);
      onClose && onClose();
    }
    setButtons(buttons);
    box.append(head, content, foot);
    back.append(box);
    document.body.append(back);
    document.addEventListener('keydown', onKey, true);
    WB.modalOpen++;
    setTimeout(() => {
      const f = box.querySelector('[autofocus]') || box.querySelector('input:not([type=hidden]):not([disabled]), textarea, select');
      if (f) f.focus();
    }, 30);
    return api;
  };

  U.confirm = function ({ title, message, confirmLabel = 'OK', cancelLabel = 'Annuleren', danger = false }) {
    return new Promise((resolve) => {
      let done = false;
      const finish = (v) => {
        if (!done) {
          done = true;
          resolve(v);
        }
      };
      U.modal({
        title,
        width: 460,
        body: typeof message === 'string' ? U.h('p', null, message) : message,
        buttons: [
          { label: cancelLabel, onClick: (m) => { finish(false); m.close(); } },
          { label: confirmLabel, kind: danger ? 'danger' : 'primary', onClick: (m) => { finish(true); m.close(); } },
        ],
        onClose: () => finish(false),
      });
    });
  };

  U.prompt = function ({ title, label, value = '', confirmLabel = 'Opslaan', multiline = false }) {
    return new Promise((resolve) => {
      let done = false;
      const finish = (v) => {
        if (!done) {
          done = true;
          resolve(v);
        }
      };
      const input = multiline ? U.h('textarea', { rows: 4 }) : U.h('input', { type: 'text' });
      input.value = value;
      const m = U.modal({
        title,
        width: 440,
        body: U.h('label', { class: 'field' }, U.h('span', null, label), input),
        buttons: [
          { label: 'Annuleren', onClick: (m) => { finish(null); m.close(); } },
          { label: confirmLabel, kind: 'primary', onClick: (m) => { finish(input.value); m.close(); } },
        ],
        onClose: () => finish(null),
      });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !multiline) {
          e.preventDefault();
          finish(input.value);
          m.close();
        }
      });
      setTimeout(() => input.select(), 40);
    });
  };

  /* ---------- menu's ---------- */
  U.menu = function (anchor, items, { align = 'left' } = {}) {
    document.querySelectorAll('.popmenu').forEach((m) => m._close && m._close());
    const menu = U.h('div', { class: 'popmenu', role: 'menu' });
    for (const it of items) {
      if (it === '-') {
        menu.append(U.h('div', { class: 'popmenu-sep' }));
        continue;
      }
      if (it.header) {
        menu.append(U.h('div', { class: 'popmenu-head' }, it.header));
        continue;
      }
      const b = U.h(
        'button',
        { type: 'button', class: 'popmenu-item' + (it.danger ? ' danger' : ''), role: 'menuitem', disabled: it.disabled || null },
        it.icon ? U.icon(it.icon, 18) : null,
        U.h('span', { class: 'popmenu-label' }, it.label, it.sub ? U.h('small', null, it.sub) : null),
        it.kbd ? U.h('kbd', null, it.kbd) : null
      );
      b.addEventListener('click', () => {
        close();
        it.onClick && it.onClick();
      });
      menu.append(b);
    }
    document.body.append(menu);
    const r = anchor.getBoundingClientRect();
    const mw = menu.offsetWidth;
    let left = align === 'right' ? r.right - mw : r.left;
    left = U.clamp(left, 8, window.innerWidth - mw - 8);
    menu.style.left = left + 'px';
    menu.style.top = r.bottom + 6 + 'px';
    const onDoc = (e) => {
      if (!menu.contains(e.target) && !anchor.contains(e.target)) close();
    };
    const onKey = (e) => {
      if (e.key === 'Escape') close();
    };
    function close() {
      menu.remove();
      document.removeEventListener('pointerdown', onDoc, true);
      document.removeEventListener('keydown', onKey, true);
    }
    menu._close = close;
    setTimeout(() => {
      document.addEventListener('pointerdown', onDoc, true);
      document.addEventListener('keydown', onKey, true);
    }, 0);
    return { close };
  };

  /* ---------- bestanden & klembord ---------- */
  U.download = function (name, text, mime = 'application/json') {
    const blob = new Blob([text], { type: mime + ';charset=utf-8' });
    const a = U.h('a', { href: URL.createObjectURL(blob), download: name });
    document.body.append(a);
    a.click();
    setTimeout(() => {
      URL.revokeObjectURL(a.href);
      a.remove();
    }, 1500);
  };

  U.copyText = async function (text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (e) {
      const ta = U.h('textarea', { style: { position: 'fixed', left: '-9999px', top: '0' } });
      ta.value = text;
      document.body.append(ta);
      ta.select();
      let ok = false;
      try {
        ok = document.execCommand('copy');
      } catch (e2) {
        ok = false;
      }
      ta.remove();
      return ok;
    }
  };

  U.readFile = function (file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => reject(new Error('Bestand kon niet worden gelezen.'));
      r.readAsText(file);
    });
  };

  U.pickFile = function (accept) {
    return new Promise((resolve) => {
      const inp = U.h('input', { type: 'file', accept, style: { display: 'none' } });
      inp.addEventListener('change', () => {
        resolve(inp.files && inp.files[0] ? inp.files[0] : null);
        inp.remove();
      });
      document.body.append(inp);
      inp.click();
    });
  };

  /* ---------- base64 ---------- */
  U.bytesToB64 = function (bytes) {
    let s = '';
    const CH = 0x8000;
    for (let i = 0; i < bytes.length; i += CH) s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
    return btoa(s);
  };
  U.b64ToBytes = function (b64) {
    const s = atob(String(b64).replace(/\s+/g, ''));
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  };
  U.utf8ToB64 = (str) => U.bytesToB64(new TextEncoder().encode(str));
  U.b64ToUtf8 = (b64) => new TextDecoder().decode(U.b64ToBytes(b64));

  /* ---------- tekst ---------- */
  U.slug = (s) =>
    String(s || 'bord')
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-zA-Z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase()
      .slice(0, 50) || 'bord';
  U.fmtTime = (t) => {
    const d = new Date(t);
    return d.toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  };
  U.fmtDate = (t) => new Date(t).toISOString().slice(0, 10);
  U.initials = (name) =>
    String(name || '?')
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((p) => p[0] || '')
      .join('')
      .toUpperCase() || '?';

  /* ---------- opslag in browser (veilig) ---------- */
  U.ls = {
    get(k, def = null) {
      try {
        const v = localStorage.getItem(k);
        return v == null ? def : JSON.parse(v);
      } catch (e) {
        return def;
      }
    },
    set(k, v) {
      try {
        localStorage.setItem(k, JSON.stringify(v));
      } catch (e) {
        /* opslag niet beschikbaar */
      }
    },
    del(k) {
      try {
        localStorage.removeItem(k);
      } catch (e) {
        /* niets */
      }
    },
  };
  U.ss = {
    get(k, def = null) {
      try {
        const v = sessionStorage.getItem(k);
        return v == null ? def : JSON.parse(v);
      } catch (e) {
        return def;
      }
    },
    set(k, v) {
      try {
        sessionStorage.setItem(k, JSON.stringify(v));
      } catch (e) {
        /* niets */
      }
    },
    del(k) {
      try {
        sessionStorage.removeItem(k);
      } catch (e) {
        /* niets */
      }
    },
  };
})();
