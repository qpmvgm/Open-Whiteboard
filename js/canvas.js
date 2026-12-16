/* MVGM Procesbord – het whiteboard: tekenen, selecteren, slepen, verbinden */
(function () {
  'use strict';
  const WB = window.WB;
  const U = WB.util;
  const G = WB.shapes;
  const h = U.h;
  const s = U.s;
  const clone = U.clone;
  const clamp = U.clamp;

  const SEL = '#2F6FEB';
  const isNode = (el) => !!el && (el.type === 'shape' || el.type === 'sticky' || el.type === 'text');
  const isFrame = (el) => !!el && el.type === 'frame';
  const isConn = (el) => !!el && el.type === 'connector';
  const HANDLE_POS = { nw: [0, 0], n: [0.5, 0], ne: [1, 0], e: [1, 0.5], se: [1, 1], s: [0.5, 1], sw: [0, 1], w: [0, 0.5] };
  const HANDLE_CURSOR = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize' };
  const BUSY_MODES = ['move', 'resize', 'reconnect'];

  function hexA(hex, a) {
    const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
    if (!m) return hex;
    return `rgba(${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)},${a})`;
  }
  const isTyping = (el) => !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);

  class Canvas {
    constructor(root, model, hooks = {}) {
      this.root = root;
      this.model = model;
      this.hooks = hooks;
      this.view = { x: 0, y: 0, z: 1 };
      this.tool = 'select';
      this.sel = new Set();
      this.hover = null;
      this.mode = null;
      this.editing = null;
      this.doms = new Map();
      this.pointers = new Map();
      this.pinch = null;
      this.lastPointer = null;
      this.wheelMode = 'auto';
      this.guides = [];
      this.previewConn = null;
      this.active = true;
      this._build();
      this._bind();
      model.on('change', () => this.invalidate());
      model.on('load', () => {
        this.sel.clear();
        this.editing = null;
        this.invalidate();
      });
    }

    /* ================= opbouw ================= */
    _build() {
      this.root.innerHTML = '';
      this.vp = h('div', { class: 'viewport tool-select', tabindex: '0', 'aria-label': 'Whiteboard' });
      this.world = h('div', { class: 'world' });
      this.lFrames = h('div', { class: 'layer layer-frames' });
      this.connSvg = s('svg', { class: 'layer-conn' });
      this.defs = s('defs');
      this.connG = s('g');
      this.previewG = s('g');
      this.previewPath = s('path', { class: 'conn-preview' });
      this.previewG.append(this.previewPath);
      this.connSvg.append(this.defs, this.connG, this.previewG);
      this.lNodes = h('div', { class: 'layer layer-nodes' });
      this.lLabels = h('div', { class: 'layer layer-labels' });
      this.world.append(this.lFrames, this.connSvg, this.lNodes, this.lLabels);
      this.overlay = s('svg', { class: 'overlay' });
      this.ctx = h('div', { class: 'ctx-toolbar hidden' });
      this.vp.append(this.world, this.overlay, this.ctx);
      this.root.append(this.vp);
      this.markers = new Set();
    }

    _bind() {
      const vp = this.vp;
      vp.addEventListener('pointerdown', (e) => this._onDown(e));
      vp.addEventListener('pointermove', (e) => this._onMove(e));
      vp.addEventListener('pointerup', (e) => this._onUp(e, false));
      vp.addEventListener('pointercancel', (e) => this._onUp(e, true));
      vp.addEventListener('lostpointercapture', (e) => {
        if (this.mode && this.mode.pointerId === e.pointerId) this._onUp(e, false);
      });
      vp.addEventListener('pointerleave', () => {
        if (!this.mode && this.hover) {
          this.hover = null;
          this._renderOverlay();
        }
      });
      vp.addEventListener('dblclick', (e) => this._onDbl(e));
      vp.addEventListener('wheel', (e) => this._onWheel(e), { passive: false });
      vp.addEventListener('contextmenu', (e) => e.preventDefault());
      this.ctx.addEventListener('pointerdown', (e) => e.stopPropagation());
      this.ctx.addEventListener('dblclick', (e) => e.stopPropagation());
      window.addEventListener('keydown', (e) => this._onKey(e));
      window.addEventListener('keyup', (e) => {
        if (e.key === ' ') {
          this.spaceDown = false;
          this.vp.classList.remove('space');
        }
      });
      window.addEventListener('blur', () => {
        this.spaceDown = false;
        this.vp.classList.remove('space');
      });
      window.addEventListener('resize', () => this.applyView());
      document.addEventListener('copy', (e) => this._onCopy(e, false));
      document.addEventListener('cut', (e) => this._onCopy(e, true));
      document.addEventListener('paste', (e) => this._onPaste(e));
    }

    /* ================= coördinaten ================= */
    toWorld(cx, cy) {
      const r = this.vp.getBoundingClientRect();
      return { x: (cx - r.left - this.view.x) / this.view.z, y: (cy - r.top - this.view.y) / this.view.z };
    }
    toScreen(x, y) {
      return { x: x * this.view.z + this.view.x, y: y * this.view.z + this.view.y };
    }
    centerWorld() {
      return this.toWorld(this.vp.getBoundingClientRect().left + this.vp.clientWidth / 2, this.vp.getBoundingClientRect().top + this.vp.clientHeight / 2);
    }

    applyView() {
      const { x, y, z } = this.view;
      this.world.style.transform = `translate(${x}px, ${y}px) scale(${z})`;
      let g = 24 * z;
      while (g < 12) g *= 4;
      while (g > 80) g /= 4;
      this.vp.style.backgroundSize = `${g}px ${g}px`;
      this.vp.style.backgroundPosition = `${x}px ${y}px`;
      if (!this._viewRaf) {
        this._viewRaf = requestAnimationFrame(() => {
          this._viewRaf = 0;
          this._renderOverlay();
          this._renderCtx();
          this.hooks.onView && this.hooks.onView(this.view);
        });
      }
    }

    zoomAt(factor, cx, cy) {
      const z0 = this.view.z;
      const z = clamp(z0 * factor, 0.1, 4);
      const wx = (cx - this.view.x) / z0;
      const wy = (cy - this.view.y) / z0;
      this.view = { z, x: cx - wx * z, y: cy - wy * z };
      this.applyView();
    }
    zoomBy(f) {
      this.zoomAt(f, this.vp.clientWidth / 2, this.vp.clientHeight / 2);
    }
    zoomTo(z) {
      this.zoomBy(z / this.view.z);
    }

    fit(els) {
      els = els || this.model.all();
      const vw = this.vp.clientWidth || window.innerWidth;
      const vh = this.vp.clientHeight || window.innerHeight;
      if (!els.length) {
        this.view = { x: vw / 2, y: vh / 2, z: 1 };
        this.applyView();
        return;
      }
      const b = this.boundsOf(els);
      const padX = 90;
      const padTop = 90;
      const padBottom = 70;
      const z = clamp(Math.min((vw - padX * 2) / Math.max(b.w, 1), (vh - padTop - padBottom) / Math.max(b.h, 1)), 0.1, 1.2);
      this.view = { z, x: vw / 2 - (b.x + b.w / 2) * z, y: padTop + (vh - padTop - padBottom) / 2 - (b.y + b.h / 2) * z };
      this.applyView();
    }

    ensureVisible(el) {
      const b = this.boundsOf([el]);
      const a = this.toScreen(b.x, b.y);
      const c = this.toScreen(b.x + b.w, b.y + b.h);
      const vw = this.vp.clientWidth;
      const vh = this.vp.clientHeight;
      let dx = 0;
      let dy = 0;
      if (c.x > vw - 80) dx = vw - 80 - c.x;
      if (a.x + dx < 80) dx = 80 - a.x;
      if (c.y > vh - 80) dy = vh - 80 - c.y;
      if (a.y + dy < 90) dy = 90 - a.y;
      if (dx || dy) {
        this.view.x += dx;
        this.view.y += dy;
        this.applyView();
      }
    }

    boundsOf(els) {
      let x1 = Infinity;
      let y1 = Infinity;
      let x2 = -Infinity;
      let y2 = -Infinity;
      for (const el of els) {
        let b = el;
        if (isConn(el)) {
          const g = G.connectorGeometry(el, this.model.elements);
          if (!g) continue;
          b = g.bbox;
        }
        x1 = Math.min(x1, b.x);
        y1 = Math.min(y1, b.y);
        x2 = Math.max(x2, b.x + b.w);
        y2 = Math.max(y2, b.y + b.h);
      }
      if (x1 === Infinity) return { x: 0, y: 0, w: 0, h: 0 };
      return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
    }

    /* ================= tekenen ================= */
    invalidate() {
      if (this._raf) return;
      this._raf = requestAnimationFrame(() => this.render());
    }

    render() {
      if (this._raf) cancelAnimationFrame(this._raf);
      this._raf = 0;
      const els = this.model.elements;
      if (this.editing && !els[this.editing.id]) this.editing = null;
      const list = Object.values(els).sort((a, b) => (a.z || 0) - (b.z || 0) || (a.id < b.id ? -1 : 1));
      const seen = new Set();
      const geos = [];
      for (const el of list) {
        seen.add(el.id);
        if (isFrame(el)) this._renderFrame(el);
        else if (isNode(el)) this._renderNode(el);
        else if (isConn(el)) geos.push([el, G.connectorGeometry(el, els)]);
      }
      const pg = this.previewConn ? G.connectorGeometry(this.previewConn, els) : null;
      let x1 = Infinity;
      let y1 = Infinity;
      let x2 = -Infinity;
      let y2 = -Infinity;
      for (const [, g] of geos.concat(pg ? [[null, pg]] : [])) {
        if (!g) continue;
        x1 = Math.min(x1, g.bbox.x);
        y1 = Math.min(y1, g.bbox.y);
        x2 = Math.max(x2, g.bbox.x + g.bbox.w);
        y2 = Math.max(y2, g.bbox.y + g.bbox.h);
      }
      if (x1 === Infinity) {
        x1 = 0;
        y1 = 0;
        x2 = 1;
        y2 = 1;
      }
      const M = 40;
      const ox = Math.floor(x1 - M);
      const oy = Math.floor(y1 - M);
      Object.assign(this.connSvg.style, { left: ox + 'px', top: oy + 'px', width: Math.ceil(x2 - x1 + 2 * M) + 'px', height: Math.ceil(y2 - y1 + 2 * M) + 'px' });
      const tr = `translate(${-ox} ${-oy})`;
      this.connG.setAttribute('transform', tr);
      this.previewG.setAttribute('transform', tr);
      for (const [el, g] of geos) this._renderConn(el, g);
      if (pg) {
        this.previewPath.setAttribute('d', pg.d);
        this.previewPath.setAttribute('marker-end', this._marker(SEL));
        this.previewPath.style.display = '';
      } else this.previewPath.style.display = 'none';
      for (const id of [...this.doms.keys()]) {
        if (!seen.has(id)) {
          this._removeDom(id);
          this.sel.delete(id);
        }
      }
      this._reorder(list);
      this._renderOverlay();
      this._renderCtx();
      this.hooks.onRender && this.hooks.onRender();
    }

    _removeDom(id) {
      const d = this.doms.get(id);
      if (!d) return;
      d.root.remove();
      if (d.label) d.label.remove();
      this.doms.delete(id);
    }

    _reorder(list) {
      const want = { frame: [], node: [], conn: [] };
      for (const el of list) {
        const d = this.doms.get(el.id);
        if (d) want[d.layer].push(d.root);
      }
      const sync = (parent, arr) => {
        const kids = parent.children;
        let same = kids.length === arr.length;
        if (same) {
          for (let i = 0; i < arr.length; i++) {
            if (kids[i] !== arr[i]) {
              same = false;
              break;
            }
          }
        }
        if (!same) for (const n of arr) parent.append(n);
      };
      sync(this.lFrames, want.frame);
      sync(this.lNodes, want.node);
      sync(this.connG, want.conn);
    }

    _marker(color) {
      const id = 'ah-' + color.replace(/[^0-9a-z]/gi, '');
      if (!this.markers.has(id)) {
        const m = s('marker', { id, viewBox: '0 0 10 10', refX: '8.6', refY: '5', markerWidth: '12', markerHeight: '12', markerUnits: 'userSpaceOnUse', orient: 'auto-start-reverse' });
        m.append(s('path', { d: 'M0 0.6L10 5L0 9.4z', fill: color }));
        this.defs.append(m);
        this.markers.add(id);
      }
      return `url(#${id})`;
    }

    _renderNode(el) {
      let d = this.doms.get(el.id);
      if (!d || d.type !== el.type) {
        if (d) this._removeDom(el.id);
        const root = h('div', { class: 'node', 'data-id': el.id });
        let bg = null;
        let bgMain = null;
        let bgExtra = null;
        if (el.type === 'shape') {
          bg = s('svg', { class: 'node-bg' });
          bgMain = s('path', { class: 'bg-main' });
          bgExtra = s('path', { class: 'bg-extra' });
          bg.append(bgMain, bgExtra);
          root.append(bg);
        }
        const wrap = h('div', { class: 'node-wrap' });
        const txt = h('div', { class: 'node-text' });
        wrap.append(txt);
        root.append(wrap);
        d = { type: el.type, layer: 'node', root, bg, bgMain, bgExtra, wrap, txt, sig: '', fresh: true };
        this.doms.set(el.id, d);
        this.lNodes.append(root);
      }
      const editing = !!(this.editing && this.editing.id === el.id);
      const sig = [el.x, el.y, el.w, el.h, el.kind, el.color, el.text, el.fs, el.bold ? 1 : 0, editing ? 1 : 0].join('|');
      if (d.sig === sig) return;
      d.sig = sig;
      const r = d.root;
      r.className = `node node-t-${el.type}${el.kind ? ' kind-' + el.kind : ''}${editing ? ' editing' : ''}`;
      r.style.left = el.x + 'px';
      r.style.top = el.y + 'px';
      r.style.width = el.w + 'px';
      r.style.height = el.h + 'px';
      const col = G.color(el.color);
      if (el.type === 'shape') {
        d.bg.setAttribute('width', el.w);
        d.bg.setAttribute('height', el.h);
        d.bg.setAttribute('viewBox', `0 0 ${el.w} ${el.h}`);
        d.bgMain.setAttribute('d', G.shapePath(el.kind, el.w, el.h));
        d.bgMain.setAttribute('fill', col.fill);
        d.bgMain.setAttribute('stroke', col.stroke);
        d.bgExtra.setAttribute('d', G.shapeExtra(el.kind, el.w, el.h));
        d.bgExtra.setAttribute('stroke', col.stroke);
      } else if (el.type === 'sticky') {
        r.style.background = col.fill;
      }
      const pad = G.textPadding(el);
      d.wrap.style.padding = pad.map((v) => Math.round(v) + 'px').join(' ');
      d.txt.style.color = G.textColor(el);
      d.txt.style.fontWeight = el.bold ? '700' : '';
      if (!editing || d.fresh) d.txt.textContent = el.text || '';
      d.fresh = false;
      this._fit(d, el);
    }

    // Lettergrootte zo kiezen dat de tekst past zonder woorden middenin af te breken.
    _fit(d, el) {
      const t = d.txt;
      if (el.type === 'text' || el.fs) {
        t.style.overflowWrap = 'anywhere';
        t.style.fontSize = (el.fs || 20) + 'px';
        return;
      }
      const search = (checkWidth) => {
        let lo = 7;
        let hi = el.type === 'sticky' ? 26 : 18;
        let best = 0;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          t.style.fontSize = mid + 'px';
          const fits = t.scrollHeight <= t.clientHeight + 1 && (!checkWidth || t.scrollWidth <= t.clientWidth + 1);
          if (fits) {
            best = mid;
            lo = mid + 1;
          } else hi = mid - 1;
        }
        return best;
      };
      t.style.overflowWrap = 'normal';
      let best = search(true);
      if (!best) {
        t.style.overflowWrap = 'anywhere';
        best = search(false) || 7;
      }
      t.style.fontSize = best + 'px';
    }

    _renderFrame(el) {
      let d = this.doms.get(el.id);
      if (!d || d.type !== 'frame') {
        if (d) this._removeDom(el.id);
        const root = h('div', { class: 'frame' });
        const body = h('div', { class: 'frame-body' });
        const head = h('div', { class: 'frame-head', 'data-id': el.id, title: 'Dubbelklik om de naam te wijzigen' });
        const title = h('span', { class: 'frame-title' });
        head.append(title);
        root.append(body, head);
        d = { type: 'frame', layer: 'frame', root, body, head, title, sig: '' };
        this.doms.set(el.id, d);
        this.lFrames.append(root);
      }
      const sig = [el.x, el.y, el.w, el.h, el.color, el.text, el.style].join('|');
      if (d.sig === sig) return;
      d.sig = sig;
      const lane = el.style !== 'frame';
      d.root.className = 'frame ' + (lane ? 'is-lane' : 'is-box');
      Object.assign(d.root.style, { left: el.x + 'px', top: el.y + 'px', width: el.w + 'px', height: el.h + 'px' });
      const col = G.color(el.color);
      d.body.style.background = el.color === 'white' ? 'rgba(255,255,255,.75)' : hexA(col.fill, lane ? 0.42 : 0.28);
      d.body.style.borderColor = hexA(col.stroke, 0.55);
      d.head.style.background = lane ? col.fill : '';
      d.head.style.borderColor = hexA(col.stroke, 0.55);
      d.title.style.color = el.color === 'dark' ? '#fff' : '';
      d.title.textContent = el.text || (lane ? 'Lane' : 'Kader');
    }

    _renderConn(el, geo) {
      let d = this.doms.get(el.id);
      if (!d || d.type !== 'connector') {
        if (d) this._removeDom(el.id);
        const g = s('g', { class: 'conn', 'data-id': el.id });
        const hit = s('path', { class: 'conn-hit' });
        const line = s('path', { class: 'conn-line' });
        g.append(hit, line);
        this.connG.append(g);
        const label = h('div', { class: 'conn-label', 'data-id': el.id });
        const lt = h('span', { class: 'conn-label-text' });
        label.append(lt);
        this.lLabels.append(label);
        d = { type: 'connector', layer: 'conn', root: g, hit, line, label, lt, sig: '' };
        this.doms.set(el.id, d);
      }
      if (!geo) {
        d.root.style.display = 'none';
        d.label.style.display = 'none';
        d.sig = '';
        return;
      }
      const selected = this.sel.has(el.id);
      const editing = !!(this.editing && this.editing.id === el.id);
      const sig = [geo.d, el.color, el.dash ? 1 : 0, el.arrow, el.label, selected ? 1 : 0, editing ? 1 : 0].join('|');
      if (sig === d.sig) return;
      d.sig = sig;
      d.root.style.display = '';
      d.hit.setAttribute('d', geo.d);
      d.line.setAttribute('d', geo.d);
      const color = selected ? SEL : G.lineColor(el.color);
      d.line.setAttribute('stroke', color);
      if (el.dash) d.line.setAttribute('stroke-dasharray', '7 6');
      else d.line.removeAttribute('stroke-dasharray');
      const arrow = el.arrow || 'end';
      const mk = this._marker(color);
      if (arrow === 'none') d.line.removeAttribute('marker-end');
      else d.line.setAttribute('marker-end', mk);
      if (arrow === 'both') d.line.setAttribute('marker-start', mk);
      else d.line.removeAttribute('marker-start');
      d.root.classList.toggle('selected', selected);
      const show = (el.label && el.label.trim()) || editing;
      d.label.style.display = show ? '' : 'none';
      d.label.style.left = geo.mid.x + 'px';
      d.label.style.top = geo.mid.y + 'px';
      d.label.classList.toggle('editing', editing);
      d.label.classList.toggle('selected', selected);
      if (!editing) d.lt.textContent = el.label || '';
    }

    /* ---------- overlay (selectie, grepen, ankerpunten) ---------- */
    _selEls() {
      return [...this.sel].map((id) => this.model.get(id)).filter(Boolean);
    }

    _renderOverlay() {
      const z = this.view.z;
      const kids = [];
      const els = this._selEls();
      const single = els.length === 1 ? els[0] : null;
      const m = this.mode;
      const editingId = this.editing && this.editing.id;
      for (const el of els) {
        if (isConn(el)) continue;
        const p = this.toScreen(el.x, el.y);
        kids.push(s('rect', { class: 'sel-outline', x: p.x - 1.5, y: p.y - 1.5, width: el.w * z + 3, height: el.h * z + 3, rx: 3 }));
      }
      if (els.length > 1) {
        const b = this.boundsOf(els);
        const p = this.toScreen(b.x, b.y);
        kids.push(s('rect', { class: 'sel-bbox', x: p.x - 6, y: p.y - 6, width: b.w * z + 12, height: b.h * z + 12, rx: 4 }));
      }
      if (single && !isConn(single) && !editingId && (!m || m.kind === 'resize') && this.tool === 'select') {
        const p = this.toScreen(single.x, single.y);
        const w = single.w * z;
        const hh = single.h * z;
        for (const [k, [fx, fy]] of Object.entries(HANDLE_POS)) {
          if ((k === 'n' || k === 's') && w < 48) continue;
          if ((k === 'e' || k === 'w') && hh < 48) continue;
          const r = s('rect', { class: 'handle', x: p.x + fx * w - 5, y: p.y + fy * hh - 5, width: 10, height: 10, rx: 2, 'data-handle': k });
          r.style.cursor = HANDLE_CURSOR[k];
          kids.push(r);
        }
      }
      if (single && isConn(single) && !m && !editingId) {
        const g = G.connectorGeometry(single, this.model.elements);
        if (g) {
          for (const [end, pt] of [['from', g.a], ['to', g.b]]) {
            const p = this.toScreen(pt.x, pt.y);
            kids.push(s('circle', { class: 'end-handle', cx: p.x, cy: p.y, r: 6.5, 'data-end': end, 'data-conn': single.id }));
          }
        }
      }
      const hv = this.hover ? this.model.get(this.hover) : null;
      const connecting = m && (m.kind === 'connect' || m.kind === 'reconnect');
      if (hv && isNode(hv) && hv.id !== editingId && (this.tool === 'select' || this.tool === 'connector') && (!m || connecting)) {
        if (connecting) {
          const p = this.toScreen(hv.x, hv.y);
          kids.push(s('rect', { class: 'target-outline', x: p.x - 3, y: p.y - 3, width: hv.w * z + 6, height: hv.h * z + 6, rx: 5 }));
        }
        const off = connecting ? 0 : 22;
        for (const side of G.SIDES) {
          const a = G.anchor(hv, side);
          const p = this.toScreen(a.x, a.y);
          const dir = G.DIRS[side];
          const active = connecting && m.target && m.target.id === hv.id && m.target.side === side;
          kids.push(s('circle', { class: 'anchor' + (active ? ' active' : ''), cx: p.x + dir.x * off, cy: p.y + dir.y * off, r: connecting ? 5 : 6.5, 'data-anchor': side, 'data-node': hv.id }));
        }
      }
      if (m && m.kind === 'rubber' && m.moved) {
        const a = this.toScreen(Math.min(m.start.x, m.cur.x), Math.min(m.start.y, m.cur.y));
        kids.push(s('rect', { class: 'rubber', x: a.x, y: a.y, width: Math.abs(m.cur.x - m.start.x) * z, height: Math.abs(m.cur.y - m.start.y) * z }));
      }
      if (m && m.kind === 'create' && m.dragged) {
        const a = this.toScreen(Math.min(m.start.x, m.cur.x), Math.min(m.start.y, m.cur.y));
        kids.push(s('rect', { class: 'create-preview', x: a.x, y: a.y, width: Math.abs(m.cur.x - m.start.x) * z, height: Math.abs(m.cur.y - m.start.y) * z, rx: 4 }));
      }
      const vw = this.vp.clientWidth;
      const vh = this.vp.clientHeight;
      for (const gd of this.guides) {
        if (gd.x != null) {
          const x = this.toScreen(gd.x, 0).x;
          kids.push(s('line', { class: 'guide', x1: x, y1: 0, x2: x, y2: vh }));
        } else {
          const y = this.toScreen(0, gd.y).y;
          kids.push(s('line', { class: 'guide', x1: 0, y1: y, x2: vw, y2: y }));
        }
      }
      this.overlay.replaceChildren(...kids);
    }

    /* ---------- contextwerkbalk ---------- */
    _renderCtx() {
      const ctx = this.ctx;
      const els = this._selEls();
      const hide = !els.length || (this.mode && this.mode.kind !== 'pan' && this.mode.kind !== 'rubber') || this.editing || (this.mode && this.mode.kind === 'rubber');
      if (hide) {
        ctx.classList.add('hidden');
        this._ctxSig = '';
        return;
      }
      const sig =
        els.map((e) => [e.id, e.type, e.kind, e.color, e.fs, e.bold ? 1 : 0, e.route, e.arrow, e.dash ? 1 : 0, e.style].join(':')).join(',') + '|' + (this._ctxOpen || '');
      if (sig !== this._ctxSig) {
        this._ctxSig = sig;
        this._buildCtx(els);
      }
      ctx.classList.remove('hidden');
      const b = this.boundsOf(els);
      const p1 = this.toScreen(b.x, b.y);
      const p2 = this.toScreen(b.x + b.w, b.y + b.h);
      const vw = this.vp.clientWidth;
      const vh = this.vp.clientHeight;
      const cw = ctx.offsetWidth;
      const ch = ctx.offsetHeight;
      let left = (p1.x + p2.x) / 2 - cw / 2;
      let top = p1.y - ch - 16;
      if (top < 70) top = p2.y + 16;
      if (top + ch > vh - 10) top = Math.max(70, Math.min(vh - ch - 10, p1.y + 10));
      left = clamp(left, 70, Math.max(70, vw - cw - 10));
      ctx.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
    }

    _buildCtx(els) {
      const c = this.ctx;
      c.innerHTML = '';
      const row = h('div', { class: 'ctx-row' });
      c.append(row);
      const btn = (icon, title, fn, opts = {}) => {
        const b = h('button', { type: 'button', class: 'ctx-btn' + (opts.active ? ' active' : '') + (opts.danger ? ' danger' : ''), title, 'aria-label': title });
        if (typeof icon === 'string' && WB.icons[icon]) b.append(U.icon(icon, 18));
        else b.append(icon);
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          fn(b);
        });
        row.append(b);
        return b;
      };
      const sep = () => row.append(h('span', { class: 'ctx-sep' }));
      const nodes = els.filter(isNode);
      const frames = els.filter(isFrame);
      const conns = els.filter(isConn);
      const shapes = els.filter((e) => e.type === 'shape');
      const first = els[0];

      // kleur
      const curColor = first.color || (isConn(first) ? 'dark' : 'gray');
      const sw = h('span', { class: 'swatch', style: { background: isConn(first) ? G.lineColor(curColor) : G.color(curColor).fill, borderColor: G.color(curColor).stroke } });
      btn(sw, 'Kleur', () => {
        this._ctxOpen = this._ctxOpen === 'color' ? '' : 'color';
        this._renderCtx();
      }, { active: this._ctxOpen === 'color' });

      if (shapes.length && shapes.length === els.length) {
        const sel = h('select', { class: 'ctx-select', title: 'Vorm' });
        for (const k of G.KIND_ORDER) sel.append(h('option', { value: k }, G.KINDS[k].label));
        sel.value = shapes[0].kind;
        sel.addEventListener('change', () => {
          this._update(shapes, (n) => (n.kind = sel.value));
          this.vp.focus();
        });
        sel.addEventListener('pointerdown', (e) => e.stopPropagation());
        row.append(sel);
      }

      if (nodes.length && nodes.length === els.length) {
        sep();
        btn(h('span', { class: 'ctx-txt' }, 'A−'), 'Kleinere tekst', () => this._fontStep(nodes, -2));
        const auto = nodes.every((n) => n.type !== 'text' && !n.fs);
        if (nodes.some((n) => n.type !== 'text')) {
          btn(h('span', { class: 'ctx-txt sm' }, 'Auto'), 'Tekstgrootte automatisch passend maken', () => this._update(nodes.filter((n) => n.type !== 'text'), (n) => (n.fs = 0)), { active: auto });
        }
        btn(h('span', { class: 'ctx-txt' }, 'A+'), 'Grotere tekst', () => this._fontStep(nodes, 2));
        btn('bold', 'Vet', () => {
          const on = !nodes.every((n) => n.bold);
          this._update(nodes, (n) => (n.bold = on));
        }, { active: nodes.every((n) => n.bold) });
      }

      if (frames.length && frames.length === els.length) {
        sep();
        const lane = frames.every((f) => f.style !== 'frame');
        btn('lane', 'Swimlane (naam links)', () => this._update(frames, (f) => (f.style = 'lane')), { active: lane });
        btn('frame', 'Kader (naam boven)', () => this._update(frames, (f) => (f.style = 'frame')), { active: !lane });
        if (frames.length === 1) btn('label', 'Naam wijzigen', () => this._editFrameTitle(frames[0]));
      }

      if (conns.length && conns.length === els.length) {
        sep();
        const r = conns[0].route || 'elbow';
        btn('elbow', 'Haakse lijn', () => this._update(conns, (n) => (n.route = 'elbow')), { active: r === 'elbow' });
        btn('straight', 'Rechte lijn', () => this._update(conns, (n) => (n.route = 'straight')), { active: r === 'straight' });
        btn('curve', 'Gebogen lijn', () => this._update(conns, (n) => (n.route = 'curve')), { active: r === 'curve' });
        sep();
        const a = conns[0].arrow || 'end';
        btn('arrowEnd', 'Pijl aan het eind', () => this._update(conns, (n) => (n.arrow = 'end')), { active: a === 'end' });
        btn('arrowBoth', 'Pijlen aan beide kanten', () => this._update(conns, (n) => (n.arrow = 'both')), { active: a === 'both' });
        btn('arrowNone', 'Geen pijl', () => this._update(conns, (n) => (n.arrow = 'none')), { active: a === 'none' });
        btn('dash', 'Stippellijn', () => {
          const on = !conns.every((n) => n.dash);
          this._update(conns, (n) => (n.dash = on));
        }, { active: conns.every((n) => n.dash) });
        if (conns.length === 1) btn('label', 'Label toevoegen of wijzigen', () => this.startEditing(conns[0].id));
      }

      if (els.length > 1 && els.some((e) => !isConn(e))) {
        sep();
        btn('align', 'Uitlijnen en verdelen', (b) => {
          U.menu(b, [
            { label: 'Links uitlijnen', onClick: () => this.align('left') },
            { label: 'Horizontaal centreren', onClick: () => this.align('hcenter') },
            { label: 'Rechts uitlijnen', onClick: () => this.align('right') },
            '-',
            { label: 'Boven uitlijnen', onClick: () => this.align('top') },
            { label: 'Verticaal centreren', onClick: () => this.align('vcenter') },
            { label: 'Onder uitlijnen', onClick: () => this.align('bottom') },
            '-',
            { label: 'Horizontaal gelijk verdelen', onClick: () => this.align('hdist') },
            { label: 'Verticaal gelijk verdelen', onClick: () => this.align('vdist') },
          ]);
        });
      }

      sep();
      btn('front', 'Naar voren', () => this.bringFront());
      btn('back', 'Naar achteren', () => this.sendBack());
      btn('duplicate', 'Dupliceren (Ctrl+D)', () => this.duplicate());
      btn('trash', 'Verwijderen (Delete)', () => this.deleteSelection(), { danger: true });

      if (this._ctxOpen === 'color') {
        const cr = h('div', { class: 'ctx-colors' });
        for (const k of G.COLOR_ORDER) {
          const col = G.color(k);
          const isCur = els.every((e) => (e.color || (isConn(e) ? 'dark' : '')) === k);
          const b = h('button', { type: 'button', class: 'swatch-btn' + (isCur ? ' active' : ''), title: col.nl, 'aria-label': col.nl });
          b.append(h('span', { class: 'swatch', style: { background: conns.length === els.length ? G.lineColor(k) : col.fill, borderColor: col.stroke } }));
          b.addEventListener('click', (e) => {
            e.stopPropagation();
            this._update(els, (n) => (n.color = k));
          });
          cr.append(b);
        }
        c.append(cr);
      }
    }

    _update(els, fn) {
      const ups = [];
      for (const el of els) {
        const cur = this.model.get(el.id);
        if (!cur) continue;
        const n = clone(cur);
        fn(n);
        if (JSON.stringify(n) !== JSON.stringify(cur)) ups.push(n);
      }
      if (ups.length) this.model.apply({ upsert: ups });
      this.vp.focus({ preventScroll: true });
    }

    _fontStep(nodes, delta) {
      this._update(nodes, (n) => {
        let cur = n.fs;
        if (!cur) {
          const d = this.doms.get(n.id);
          cur = d ? parseFloat(d.txt.style.fontSize) || 16 : 16;
        }
        n.fs = clamp(Math.round(cur + delta), 8, 96);
      });
    }

    /* ================= muis en aanraking ================= */
    _hit(target) {
      if (!target || !target.closest) return { kind: 'empty' };
      let t = target.closest('[data-handle]');
      if (t) return { kind: 'handle', handle: t.getAttribute('data-handle') };
      t = target.closest('[data-anchor]');
      if (t) return { kind: 'anchor', id: t.getAttribute('data-node'), side: t.getAttribute('data-anchor') };
      t = target.closest('[data-end]');
      if (t) return { kind: 'end', id: t.getAttribute('data-conn'), end: t.getAttribute('data-end') };
      t = target.closest('[data-id]');
      if (t && this.vp.contains(t)) {
        const el = this.model.get(t.getAttribute('data-id'));
        if (el) return { kind: 'el', id: el.id, el };
      }
      return { kind: 'empty' };
    }

    _nodeAt(p, excludeId) {
      const pad = 4 / this.view.z;
      const list = this.model
        .all()
        .filter((e) => isNode(e) && e.id !== excludeId)
        .sort((a, b) => (b.z || 0) - (a.z || 0));
      for (const el of list) if (p.x >= el.x - pad && p.x <= el.x + el.w + pad && p.y >= el.y - pad && p.y <= el.y + el.h + pad) return el;
      return null;
    }

    _near(el, p, m) {
      return p.x >= el.x - m && p.x <= el.x + el.w + m && p.y >= el.y - m && p.y <= el.y + el.h + m;
    }

    _begin(e, m) {
      this.mode = m;
      m.pointerId = e.pointerId;
      try {
        this.vp.setPointerCapture(e.pointerId);
      } catch (err) {
        /* niet ondersteund */
      }
      this.vp.classList.toggle('panning', m.kind === 'pan');
      this._renderOverlay();
      this._renderCtx();
    }

    isBusy() {
      return !!this.mode && BUSY_MODES.includes(this.mode.kind);
    }

    _onDown(e) {
      if (e.target.closest && e.target.closest('.ctx-toolbar')) return;
      if (this.editing && this.editing.node && this.editing.node.contains(e.target)) return;
      if (this.editing) this.stopEditing(true);
      if (this.mode && e.pointerType !== 'touch') {
        // vorige interactie is nooit netjes afgesloten (bijv. muis buiten het venster losgelaten)
        this._onUp({ pointerId: this.mode.pointerId, clientX: e.clientX, clientY: e.clientY }, false);
      }
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pointers.size === 2) {
        this._startPinch();
        return;
      }
      if (this.pointers.size > 2 || this.mode) return;
      e.preventDefault();
      this.vp.focus({ preventScroll: true });
      document.querySelectorAll('.popmenu').forEach((m) => m._close && m._close());
      const p = this.toWorld(e.clientX, e.clientY);
      const hit = this._hit(e.target);
      const isTouch = e.pointerType === 'touch';
      if (e.button === 1 || e.button === 2 || this.spaceDown || this.tool === 'hand' || (isTouch && hit.kind === 'empty' && this.tool === 'select')) {
        this._begin(e, { kind: 'pan', sx: e.clientX, sy: e.clientY, vx: this.view.x, vy: this.view.y });
        return;
      }
      if (e.button !== 0) return;
      if (G.isCreateTool(this.tool)) {
        this._begin(e, { kind: 'create', tool: this.tool, start: p, cur: p, dragged: false });
        return;
      }
      if (this.tool === 'connector') {
        let from;
        if (hit.kind === 'anchor') from = { id: hit.id, side: hit.side };
        else {
          const n = this._nodeAt(p);
          from = n ? { id: n.id, side: G.sideNear(n, p, 24 / this.view.z) } : { x: p.x, y: p.y };
        }
        this._begin(e, { kind: 'connect', from, start: p, cur: p, target: null, createOnEmpty: false });
        return;
      }
      if (hit.kind === 'handle') {
        const el = this._selEls()[0];
        if (el) this._begin(e, { kind: 'resize', id: el.id, handle: hit.handle, orig: clone(el), start: p });
        return;
      }
      if (hit.kind === 'anchor') {
        this._begin(e, { kind: 'connect', from: { id: hit.id, side: hit.side }, start: p, cur: p, target: null, createOnEmpty: true });
        return;
      }
      if (hit.kind === 'end') {
        const el = this.model.get(hit.id);
        if (el) this._begin(e, { kind: 'reconnect', id: el.id, end: hit.end, orig: clone(el), start: p, target: null });
        return;
      }
      if (hit.kind === 'el') {
        const id = hit.id;
        let clickSelect = null;
        if (e.shiftKey || e.ctrlKey || e.metaKey) {
          if (this.sel.has(id)) {
            this.sel.delete(id);
            this._selChanged();
            return;
          }
          this.sel.add(id);
        } else if (!this.sel.has(id)) this.sel = new Set([id]);
        else if (this.sel.size > 1) clickSelect = id;
        this._selChanged();
        this._startMove(e, p, clickSelect);
        return;
      }
      if (!e.shiftKey && this.sel.size) {
        this.sel.clear();
        this._selChanged();
      }
      this._begin(e, { kind: 'rubber', start: p, cur: p, base: new Set(this.sel), moved: false });
    }

    _startMove(e, p, clickSelect) {
      const ids = new Set(this.sel);
      for (const id of [...ids]) {
        const el = this.model.get(id);
        if (isFrame(el)) for (const c of this._frameContents(el)) ids.add(c.id);
      }
      const orig = {};
      for (const id of ids) {
        const el = this.model.get(id);
        if (el) orig[id] = clone(el);
      }
      let snapId = null;
      let snapTargets = null;
      const moving = [...ids].map((id) => this.model.get(id));
      if (moving.length === 1 && isNode(moving[0])) {
        snapId = moving[0].id;
        snapTargets = this.model
          .all()
          .filter((x) => isNode(x) && x.id !== snapId)
          .map(G.center);
      }
      this._begin(e, { kind: 'move', start: p, ids: [...ids], orig, moved: false, snapId, snapTargets, clickSelect });
    }

    _frameContents(frame) {
      const out = [];
      const r = frame;
      for (const el of this.model.all()) {
        if (el.id === frame.id) continue;
        if (isNode(el)) {
          if (G.rectContains(r, G.center(el))) out.push(el);
        } else if (isFrame(el)) {
          if (el.x >= r.x && el.y >= r.y && el.x + el.w <= r.x + r.w && el.y + el.h <= r.y + r.h) out.push(el);
        } else if (isConn(el)) {
          const freeIn = (pt) => pt && pt.id == null && pt.x != null && G.rectContains(r, pt);
          if (freeIn(el.from) || freeIn(el.to)) out.push(el);
        }
      }
      return out;
    }

    _onMove(e) {
      if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pinch) {
        this._movePinch();
        return;
      }
      const p = this.toWorld(e.clientX, e.clientY);
      this.lastPointer = p;
      const m = this.mode;
      if (!m) {
        if (e.pointerType === 'touch') return;
        const hit = this._hit(e.target);
        let hv = null;
        if (hit.kind === 'el' && isNode(hit.el)) hv = hit.id;
        else if (hit.kind === 'anchor') hv = hit.id;
        else if (this.hover) {
          const el = this.model.get(this.hover);
          if (el && isNode(el) && this._near(el, p, 34 / this.view.z)) hv = this.hover;
        }
        if (this.tool !== 'select' && this.tool !== 'connector') hv = null;
        if (hv !== this.hover) {
          this.hover = hv;
          this._renderOverlay();
        }
        return;
      }
      if (m.pointerId !== e.pointerId) return;
      const z = this.view.z;
      switch (m.kind) {
        case 'pan':
          this.view.x = m.vx + (e.clientX - m.sx);
          this.view.y = m.vy + (e.clientY - m.sy);
          this.applyView();
          break;
        case 'create':
          m.cur = p;
          if (!m.dragged && Math.hypot((p.x - m.start.x) * z, (p.y - m.start.y) * z) > 8) m.dragged = true;
          this._renderOverlay();
          break;
        case 'rubber':
          m.cur = p;
          if (!m.moved && Math.hypot((p.x - m.start.x) * z, (p.y - m.start.y) * z) < 4) break;
          m.moved = true;
          this._rubberSelect(m);
          break;
        case 'move':
          this._doMove(m, p, e);
          break;
        case 'resize':
          this._doResize(m, p, e);
          break;
        case 'connect': {
          m.cur = p;
          const n = this._nodeAt(p, m.from.id);
          m.target = n ? { id: n.id, side: G.sideNear(n, p, 26 / z) } : null;
          this.hover = n ? n.id : null;
          this.previewConn = { type: 'connector', from: m.from, to: m.target ? { id: m.target.id, side: m.target.side } : { x: p.x, y: p.y }, route: 'elbow' };
          this.invalidate();
          break;
        }
        case 'reconnect': {
          const el = this.model.get(m.id);
          if (!el) break;
          const other = m.end === 'from' ? el.to : el.from;
          const n = this._nodeAt(p, other && other.id);
          m.target = n ? { id: n.id, side: G.sideNear(n, p, 26 / z) } : null;
          this.hover = n ? n.id : null;
          el[m.end] = n ? { id: n.id, side: m.target.side } : { x: p.x, y: p.y };
          this.invalidate();
          break;
        }
      }
    }

    _doMove(m, p, e) {
      let dx = p.x - m.start.x;
      let dy = p.y - m.start.y;
      if (!m.moved) {
        if (Math.hypot(dx * this.view.z, dy * this.view.z) < 4) return;
        m.moved = true;
        this._renderCtx();
      }
      this.guides = [];
      if (m.snapId && !e.altKey) {
        const o = m.orig[m.snapId];
        const thr = 7 / this.view.z;
        const cx = o.x + o.w / 2 + dx;
        const cy = o.y + o.h / 2 + dy;
        let bx = null;
        let by = null;
        let bdx = thr;
        let bdy = thr;
        for (const c of m.snapTargets) {
          const ddx = Math.abs(c.x - cx);
          if (ddx < bdx) {
            bdx = ddx;
            bx = c.x;
          }
          const ddy = Math.abs(c.y - cy);
          if (ddy < bdy) {
            bdy = ddy;
            by = c.y;
          }
        }
        if (bx != null) {
          dx += bx - cx;
          this.guides.push({ x: bx });
        }
        if (by != null) {
          dy += by - cy;
          this.guides.push({ y: by });
        }
      }
      for (const id of m.ids) {
        const o = m.orig[id];
        const el = this.model.get(id);
        if (!el || !o) continue;
        if (isConn(el)) {
          if (o.from && o.from.id == null && o.from.x != null) el.from = { x: o.from.x + dx, y: o.from.y + dy };
          if (o.to && o.to.id == null && o.to.x != null) el.to = { x: o.to.x + dx, y: o.to.y + dy };
        } else {
          el.x = Math.round(o.x + dx);
          el.y = Math.round(o.y + dy);
        }
      }
      this.invalidate();
    }

    _doResize(m, p, e) {
      const o = m.orig;
      const el = this.model.get(m.id);
      if (!el) return;
      const dx = p.x - m.start.x;
      const dy = p.y - m.start.y;
      const hd = m.handle;
      const minW = isFrame(o) ? 160 : 24;
      const minH = isFrame(o) ? 100 : 24;
      let x = o.x;
      let y = o.y;
      let w = o.w;
      let hh = o.h;
      if (hd.includes('e')) w = Math.max(minW, o.w + dx);
      if (hd.includes('s')) hh = Math.max(minH, o.h + dy);
      if (hd.includes('w')) {
        w = Math.max(minW, o.w - dx);
        x = o.x + o.w - w;
      }
      if (hd.includes('n')) {
        hh = Math.max(minH, o.h - dy);
        y = o.y + o.h - hh;
      }
      if ((e.shiftKey || el.type === 'sticky') && hd.length === 2) {
        const ratio = o.w / o.h;
        if (w / hh > ratio) w = hh * ratio;
        else hh = w / ratio;
        if (hd.includes('w')) x = o.x + o.w - w;
        if (hd.includes('n')) y = o.y + o.h - hh;
      }
      el.x = Math.round(x);
      el.y = Math.round(y);
      el.w = Math.round(w);
      el.h = Math.round(hh);
      this.invalidate();
    }

    _rubberSelect(m) {
      const r = { x: Math.min(m.start.x, m.cur.x), y: Math.min(m.start.y, m.cur.y), w: Math.abs(m.cur.x - m.start.x), h: Math.abs(m.cur.y - m.start.y) };
      const set = new Set(m.base);
      for (const el of this.model.all()) {
        let b = el;
        if (isConn(el)) {
          const g = G.connectorGeometry(el, this.model.elements);
          if (!g) continue;
          b = g.bbox;
        }
        if (isNode(el) || isConn(el)) {
          if (G.rectsOverlap(r, b) && (isConn(el) ? b.x >= r.x && b.y >= r.y && b.x + b.w <= r.x + r.w && b.y + b.h <= r.y + r.h : true)) set.add(el.id);
        } else if (b.x >= r.x && b.y >= r.y && b.x + b.w <= r.x + r.w && b.y + b.h <= r.y + r.h) set.add(el.id);
      }
      this.sel = set;
      this._selChanged();
    }

    _onUp(e, cancel) {
      this.pointers.delete(e.pointerId);
      if (this.pinch) {
        if (this.pointers.size < 2) this.pinch = null;
        return;
      }
      const m = this.mode;
      if (!m || m.pointerId !== e.pointerId) return;
      this.mode = null;
      try {
        this.vp.releasePointerCapture(e.pointerId);
      } catch (err) {
        /* niets */
      }
      this.vp.classList.remove('panning');
      this.guides = [];
      this.previewConn = null;
      const p = this.toWorld(e.clientX, e.clientY);
      switch (m.kind) {
        case 'move':
          if (m.moved) {
            if (cancel) this._restore(m.orig);
            else this.model.apply({ upsert: m.ids.map((id) => this.model.get(id)).filter(Boolean) }, { before: m.orig });
          } else if (m.clickSelect) {
            this.sel = new Set([m.clickSelect]);
            this._selChanged();
          }
          break;
        case 'resize':
        case 'reconnect': {
          const el = this.model.get(m.id);
          if (!el) break;
          if (cancel) this._restore({ [m.id]: m.orig });
          else if (JSON.stringify(el) !== JSON.stringify(m.orig)) this.model.apply({ upsert: [el] }, { before: { [m.id]: m.orig } });
          this.hover = null;
          break;
        }
        case 'create':
          if (!cancel) this._finishCreate(m);
          break;
        case 'connect':
          if (!cancel) this._finishConnect(m, p);
          this.hover = null;
          break;
        default:
          break;
      }
      this.invalidate();
      this.hooks.onIdle && this.hooks.onIdle();
    }

    _restore(origMap) {
      for (const [id, o] of Object.entries(origMap)) if (this.model.elements[id]) this.model.elements[id] = clone(o);
      this.invalidate();
    }

    _startPinch() {
      if (this.mode) {
        const m = this.mode;
        if (m.orig && m.kind === 'move') this._restore(m.orig);
        else if (m.orig && (m.kind === 'resize' || m.kind === 'reconnect')) this._restore({ [m.id]: m.orig });
        this.mode = null;
        this.previewConn = null;
      }
      const [a, b] = [...this.pointers.values()];
      this.pinch = { d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, z0: this.view.z, mid0: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, v0: { ...this.view } };
    }
    _movePinch() {
      const pts = [...this.pointers.values()];
      if (pts.length < 2) return;
      const [a, b] = pts;
      const pz = this.pinch;
      const r = this.vp.getBoundingClientRect();
      const z = clamp((pz.z0 * Math.hypot(a.x - b.x, a.y - b.y)) / pz.d0, 0.1, 4);
      const m0 = { x: pz.mid0.x - r.left, y: pz.mid0.y - r.top };
      const m1 = { x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top };
      const wx = (m0.x - pz.v0.x) / pz.z0;
      const wy = (m0.y - pz.v0.y) / pz.z0;
      this.view = { z, x: m1.x - wx * z, y: m1.y - wy * z };
      this.applyView();
    }

    _finishCreate(m) {
      let el;
      if (m.dragged) {
        const x = Math.min(m.start.x, m.cur.x);
        const y = Math.min(m.start.y, m.cur.y);
        el = G.newElement(m.tool, 0, 0, { x: Math.round(x), y: Math.round(y), w: Math.max(40, Math.round(Math.abs(m.cur.x - m.start.x))), h: Math.max(30, Math.round(Math.abs(m.cur.y - m.start.y))) });
      } else el = G.newElement(m.tool, m.start.x, m.start.y);
      el.id = U.uid();
      el.z = this.model.nextZ();
      this.model.apply({ upsert: [el] });
      this.sel = new Set([el.id]);
      this.setTool('select');
      if (isFrame(el)) {
        this.render();
        this._selChanged();
      } else this.startEditing(el.id);
    }

    _finishConnect(m, p) {
      const z = this.view.z;
      const dragDist = Math.hypot((p.x - m.start.x) * z, (p.y - m.start.y) * z);
      if (!m.target && dragDist < 12) return;
      if (!m.target && m.createOnEmpty && m.from.id) {
        this.createLinked(m.from.id, { at: p, fromSide: m.from.side });
        return;
      }
      const conn = {
        id: U.uid(),
        type: 'connector',
        from: clone(m.from),
        to: m.target ? { id: m.target.id, side: m.target.side } : { x: Math.round(p.x), y: Math.round(p.y) },
        route: 'elbow',
        arrow: 'end',
        color: 'dark',
        label: '',
        z: this.model.nextZ(),
      };
      this.model.apply({ upsert: [conn] });
      this.sel = new Set([conn.id]);
      this._selChanged();
    }

    _linkedTool(src) {
      if (src.type === 'sticky') return 'sticky';
      if (src.type === 'text') return 'text';
      return ['start', 'end', 'decision'].includes(src.kind) ? 'step' : src.kind;
    }

    _overlapsAny(r, ignore) {
      return this.model.all().some((e) => isNode(e) && !ignore.has(e.id) && G.rectsOverlap(r, e, 12));
    }

    // Nieuwe vorm die meteen verbonden is met de bronvorm (Tab, of slepen vanaf een ankerpunt naar een lege plek)
    createLinked(srcId, opts = {}) {
      const src = this.model.get(srcId);
      if (!src || !isNode(src)) return;
      const tool = this._linkedTool(src);
      const el = G.newElement(tool, 0, 0);
      if ((src.type === 'shape' && tool === src.kind) || (src.type === 'sticky' && tool === 'sticky')) {
        el.w = src.w;
        el.h = src.h;
        el.color = src.color;
      }
      let cx;
      let cy;
      let fromSide;
      let toSide;
      if (opts.at) {
        cx = opts.at.x;
        cy = opts.at.y;
        fromSide = opts.fromSide || 'auto';
        toSide = 'auto';
      } else if (opts.dir === 'down') {
        cx = src.x + src.w / 2;
        cy = src.y + src.h + 70 + el.h / 2;
        fromSide = 'b';
        toSide = 't';
      } else {
        cx = src.x + src.w + 80 + el.w / 2;
        cy = src.y + src.h / 2;
        fromSide = 'r';
        toSide = 'l';
      }
      el.x = Math.round(cx - el.w / 2);
      el.y = Math.round(cy - el.h / 2);
      if (!opts.at) {
        const ignore = new Set();
        let guard = 0;
        while (this._overlapsAny(el, ignore) && guard++ < 25) {
          if (opts.dir === 'down') el.x += el.w + 40;
          else el.y += el.h + 40;
        }
        if (guard > 0) {
          fromSide = 'auto';
          toSide = 'auto';
        }
      }
      el.id = U.uid();
      el.z = this.model.nextZ();
      const conn = { id: U.uid(), type: 'connector', from: { id: src.id, side: fromSide }, to: { id: el.id, side: toSide }, route: 'elbow', arrow: 'end', color: 'dark', label: '', z: el.z + 1 };
      this.model.apply({ upsert: [el, conn] });
      this.sel = new Set([el.id]);
      this.render();
      this.ensureVisible(el);
      this.startEditing(el.id);
    }

    _onDbl(e) {
      // Door pointer-capture is e.target hier altijd het canvas; zoek het echte element onder de muis.
      const target = document.elementFromPoint(e.clientX, e.clientY) || e.target;
      if (target.closest && target.closest('.ctx-toolbar')) return;
      if (this.editing && this.editing.node && this.editing.node.contains(target)) return;
      if (this.tool !== 'select') return;
      const hit = this._hit(target);
      if (hit.kind === 'el') {
        this.startEditing(hit.id);
        return;
      }
      if (hit.kind === 'empty') {
        const p = this.toWorld(e.clientX, e.clientY);
        const el = G.newElement('sticky', p.x, p.y);
        el.id = U.uid();
        el.z = this.model.nextZ();
        this.model.apply({ upsert: [el] });
        this.sel = new Set([el.id]);
        this.startEditing(el.id);
      }
    }

    _onWheel(e) {
      e.preventDefault();
      const r = this.vp.getBoundingClientRect();
      const cx = e.clientX - r.left;
      const cy = e.clientY - r.top;
      let dx = e.deltaX;
      let dy = e.deltaY;
      if (e.deltaMode === 1) {
        dx *= 16;
        dy *= 16;
      } else if (e.deltaMode === 2) {
        dx *= 400;
        dy *= 400;
      }
      const mouseLike = e.deltaMode !== 0 || (e.deltaX === 0 && Math.abs(e.deltaY) >= 50);
      const zoom = e.ctrlKey || e.metaKey || this.wheelMode === 'zoom' || (this.wheelMode === 'auto' && mouseLike && !e.shiftKey);
      if (zoom) {
        const k = e.ctrlKey && !mouseLike ? 0.01 : 0.0018;
        this.zoomAt(Math.exp(-dy * k), cx, cy);
      } else {
        if (e.shiftKey && dx === 0) {
          dx = dy;
          dy = 0;
        }
        this.view.x -= dx;
        this.view.y -= dy;
        this.applyView();
      }
    }

    /* ================= tekst bewerken ================= */
    startEditing(id) {
      const el = this.model.get(id);
      if (!el) return;
      if (isFrame(el)) {
        this._editFrameTitle(el);
        return;
      }
      this.stopEditing(true);
      this.sel = new Set([id]);
      const kind = isConn(el) ? 'label' : 'text';
      this.editing = { id, kind };
      this.render();
      const d = this.doms.get(id);
      if (!d) {
        this.editing = null;
        return;
      }
      const t = kind === 'label' ? d.lt : d.txt;
      this.editing.node = t;
      t.contentEditable = 'true';
      t.spellcheck = true;
      t.focus({ preventScroll: true });
      const range = document.createRange();
      range.selectNodeContents(t);
      const sl = window.getSelection();
      sl.removeAllRanges();
      sl.addRange(range);
      const onInput = () => {
        const cur = this.model.get(id);
        if (cur && kind === 'text') this._fit(d, cur);
      };
      const onKey = (ev) => {
        ev.stopPropagation();
        if (ev.key === 'Escape') {
          ev.preventDefault();
          this.stopEditing(true);
          this.vp.focus({ preventScroll: true });
        } else if (ev.key === 'Enter' && (kind === 'label' || ev.ctrlKey || ev.metaKey)) {
          ev.preventDefault();
          this.stopEditing(true);
          this.vp.focus({ preventScroll: true });
        } else if (ev.key === 'Tab' && kind === 'text') {
          ev.preventDefault();
          this.stopEditing(true);
          if (isNode(this.model.get(id))) this.createLinked(id, { dir: ev.shiftKey ? 'down' : 'right' });
        }
      };
      const onPaste = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const txt = (ev.clipboardData && ev.clipboardData.getData('text/plain')) || '';
        document.execCommand('insertText', false, txt);
      };
      const onBlur = () => {
        setTimeout(() => {
          if (this.editing && this.editing.node === t && document.activeElement !== t) this.stopEditing(true);
        }, 0);
      };
      t.addEventListener('input', onInput);
      t.addEventListener('keydown', onKey);
      t.addEventListener('paste', onPaste);
      t.addEventListener('blur', onBlur);
      this.editing.off = () => {
        t.removeEventListener('input', onInput);
        t.removeEventListener('keydown', onKey);
        t.removeEventListener('paste', onPaste);
        t.removeEventListener('blur', onBlur);
      };
      this._renderOverlay();
      this._renderCtx();
      this.hooks.onSelection && this.hooks.onSelection(this.sel);
    }

    stopEditing(commit = true) {
      const ed = this.editing;
      if (!ed) return;
      this.editing = null;
      const t = ed.node;
      if (ed.off) ed.off();
      if (t) t.contentEditable = 'false';
      const el = this.model.get(ed.id);
      if (el && commit && t) {
        let text = (t.innerText || '').replace(/ /g, ' ').replace(/\r/g, '');
        text = text.replace(/[\s]+$/, '');
        const key = ed.kind === 'label' ? 'label' : 'text';
        if (el.type === 'text' && !text.trim()) {
          this.model.apply({ remove: [el.id] });
        } else if ((el[key] || '') !== text) {
          const n = clone(el);
          n[key] = text;
          if (el.type === 'text') {
            const need = Math.ceil(t.scrollHeight) + 10;
            if (need > n.h) n.h = need;
          }
          this.model.apply({ upsert: [n] });
        }
      }
      const d = this.doms.get(ed.id);
      if (d) d.sig = '';
      const sl = window.getSelection();
      if (sl && t && sl.anchorNode && t.contains(sl.anchorNode)) sl.removeAllRanges();
      this.invalidate();
    }

    async _editFrameTitle(el) {
      const v = await U.prompt({ title: el.style === 'frame' ? 'Naam van het kader' : 'Naam van de swimlane', label: 'Naam (bijv. een rol of afdeling)', value: el.text || '' });
      if (v == null) return;
      const cur = this.model.get(el.id);
      if (!cur) return;
      const n = clone(cur);
      n.text = v.trim();
      this.model.apply({ upsert: [n] });
      this.vp.focus({ preventScroll: true });
    }

    /* ================= gereedschap en acties ================= */
    setTool(t) {
      if (this.editing) this.stopEditing(true);
      this.tool = t;
      this.vp.className = 'viewport tool-' + (G.isCreateTool(t) ? 'create' : t);
      if (t !== 'select' && t !== 'connector') this.hover = null;
      this._renderOverlay();
      this.hooks.onTool && this.hooks.onTool(t);
    }

    _selChanged() {
      this.invalidate();
      this._renderOverlay();
      this._renderCtx();
      this.hooks.onSelection && this.hooks.onSelection(this.sel);
    }

    select(ids) {
      this.sel = new Set(ids.filter((id) => this.model.get(id)));
      this._selChanged();
    }

    selectAll() {
      this.sel = new Set(this.model.all().map((e) => e.id));
      this._selChanged();
    }

    deleteSelection() {
      const ids = new Set(this.sel);
      if (!ids.size) return;
      for (const el of this.model.all()) {
        if (isConn(el) && ((el.from && el.from.id && ids.has(el.from.id)) || (el.to && el.to.id && ids.has(el.to.id)))) ids.add(el.id);
      }
      this.model.apply({ remove: [...ids] });
      this.sel.clear();
      this._ctxOpen = '';
      this._selChanged();
      this.vp.focus({ preventScroll: true });
    }

    undo() {
      this.stopEditing(true);
      if (this.model.undo()) this.select([...this.sel]);
    }
    redo() {
      this.stopEditing(true);
      if (this.model.redo()) this.select([...this.sel]);
    }

    bringFront() {
      let z = this.model.nextZ();
      const els = this._selEls().sort((a, b) => (a.z || 0) - (b.z || 0));
      this._update(els, (n) => (n.z = z++));
    }
    sendBack() {
      const els = this._selEls().sort((a, b) => (b.z || 0) - (a.z || 0));
      let z = this.model.minZ() - 1;
      this._update(els, (n) => (n.z = z--));
    }

    align(mode) {
      const els = this._selEls().filter((e) => !isConn(e));
      if (els.length < 2) return;
      const b = this.boundsOf(els);
      if (mode === 'hdist' || mode === 'vdist') {
        const key = mode === 'hdist' ? 'x' : 'y';
        const size = mode === 'hdist' ? 'w' : 'h';
        const sorted = [...els].sort((a, c) => a[key] + a[size] / 2 - (c[key] + c[size] / 2));
        const firstC = sorted[0][key] + sorted[0][size] / 2;
        const lastC = sorted[sorted.length - 1][key] + sorted[sorted.length - 1][size] / 2;
        const step = (lastC - firstC) / (sorted.length - 1);
        const pos = new Map(sorted.map((e, i) => [e.id, Math.round(firstC + step * i - e[size] / 2)]));
        this._update(els, (n) => (n[key] = pos.get(n.id)));
        return;
      }
      this._update(els, (n) => {
        if (mode === 'left') n.x = Math.round(b.x);
        if (mode === 'hcenter') n.x = Math.round(b.x + b.w / 2 - n.w / 2);
        if (mode === 'right') n.x = Math.round(b.x + b.w - n.w);
        if (mode === 'top') n.y = Math.round(b.y);
        if (mode === 'vcenter') n.y = Math.round(b.y + b.h / 2 - n.h / 2);
        if (mode === 'bottom') n.y = Math.round(b.y + b.h - n.h);
      });
    }

    /* ---------- kopiëren / plakken ---------- */
    _clipData(ids) {
      const set = new Set(ids);
      for (const id of [...set]) {
        const el = this.model.get(id);
        if (isFrame(el)) for (const c of this._frameContents(el)) set.add(c.id);
      }
      const out = [];
      for (const id of set) {
        const el = this.model.get(id);
        if (!el) continue;
        if (isConn(el) && ((el.from.id && !set.has(el.from.id)) || (el.to.id && !set.has(el.to.id)))) continue;
        out.push(clone(el));
      }
      for (const el of this.model.all()) {
        if (isConn(el) && !set.has(el.id) && el.from.id && el.to.id && set.has(el.from.id) && set.has(el.to.id)) out.push(clone(el));
      }
      return out;
    }

    pasteElements(els, at) {
      if (!els || !els.length) return;
      const map = new Map();
      for (const el of els) map.set(el.id, U.uid());
      const nodesOnly = els.filter((e) => !isConn(e));
      const b = this.boundsOf(nodesOnly.length ? nodesOnly : els);
      let dx = 30;
      let dy = 30;
      if (at) {
        dx = Math.round(at.x - (b.x + b.w / 2));
        dy = Math.round(at.y - (b.y + b.h / 2));
      }
      let z = this.model.nextZ();
      const sorted = [...els].sort((a, c) => (a.z || 0) - (c.z || 0));
      const ups = [];
      for (const o of sorted) {
        const n = clone(o);
        n.id = map.get(o.id);
        n.z = z++;
        delete n.t;
        delete n.by;
        if (isConn(n)) {
          for (const end of ['from', 'to']) {
            const pnt = n[end] || {};
            if (pnt.id) n[end] = map.has(pnt.id) ? { id: map.get(pnt.id), side: pnt.side || 'auto' } : null;
            else n[end] = { x: (pnt.x || 0) + dx, y: (pnt.y || 0) + dy };
          }
          if (!n.from || !n.to) continue;
        } else {
          n.x = Math.round((n.x || 0) + dx);
          n.y = Math.round((n.y || 0) + dy);
        }
        ups.push(n);
      }
      this.model.apply({ upsert: ups });
      this.select(ups.filter((e) => !isConn(e)).map((e) => e.id));
    }

    duplicate() {
      const data = this._clipData([...this.sel]);
      if (data.length) this.pasteElements(data);
    }

    _canClip() {
      return this.active && !WB.modalOpen && !this.editing && !isTyping(document.activeElement);
    }

    _onCopy(e, cut) {
      if (!this._canClip() || !this.sel.size) return;
      const data = { mvgmProcesbordClip: 1, elements: this._clipData([...this.sel]) };
      e.clipboardData.setData('text/plain', JSON.stringify(data));
      e.preventDefault();
      if (cut) this.deleteSelection();
    }

    _onPaste(e) {
      if (!this._canClip()) return;
      const text = (e.clipboardData && e.clipboardData.getData('text/plain')) || '';
      if (!text.trim()) return;
      e.preventDefault();
      const at = this.lastPointer && this._pointerInView() ? this.lastPointer : this.centerWorld();
      try {
        const obj = JSON.parse(text);
        if (obj && obj.mvgmProcesbordClip && Array.isArray(obj.elements)) {
          this.pasteElements(obj.elements, at);
          return;
        }
      } catch (err) {
        /* geen JSON: gewone tekst */
      }
      if (/"(formaat|stappen|verbindingen)"\s*:/.test(text) && this.hooks.onPasteAI) {
        this.hooks.onPasteAI(text);
        return;
      }
      const lines = text
        .split(/\r?\n/)
        .map((l) => l.replace(/^\s*([-*•]|\d+[.)])\s+/, '').trim())
        .filter(Boolean)
        .slice(0, 60);
      const cols = Math.min(6, Math.ceil(Math.sqrt(lines.length)));
      const ups = [];
      let z = this.model.nextZ();
      const W = 180;
      const GAP = 20;
      const rows = Math.ceil(lines.length / cols);
      const ox = at.x - (cols * (W + GAP) - GAP) / 2;
      const oy = at.y - (rows * (W + GAP) - GAP) / 2;
      lines.forEach((line, i) => {
        const el = G.newElement('sticky', 0, 0);
        el.x = Math.round(ox + (i % cols) * (W + GAP));
        el.y = Math.round(oy + Math.floor(i / cols) * (W + GAP));
        el.text = line;
        el.id = U.uid();
        el.z = z++;
        ups.push(el);
      });
      this.model.apply({ upsert: ups });
      this.select(ups.map((u) => u.id));
    }

    _pointerInView() {
      if (!this.lastPointer) return false;
      const s1 = this.toScreen(this.lastPointer.x, this.lastPointer.y);
      return s1.x >= 0 && s1.y >= 0 && s1.x <= this.vp.clientWidth && s1.y <= this.vp.clientHeight;
    }

    /* ---------- toetsenbord ---------- */
    _onKey(e) {
      if (!this.active || WB.modalOpen || this.editing) return;
      if (isTyping(document.activeElement)) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key;
      const lk = k.length === 1 ? k.toLowerCase() : k;
      if (k === ' ' && !mod) {
        if (!this.spaceDown) {
          this.spaceDown = true;
          this.vp.classList.add('space');
        }
        e.preventDefault();
        return;
      }
      if (mod) {
        if (lk === 'z') {
          e.preventDefault();
          if (e.shiftKey) this.redo();
          else this.undo();
        } else if (lk === 'y') {
          e.preventDefault();
          this.redo();
        } else if (lk === 'a') {
          e.preventDefault();
          this.selectAll();
        } else if (lk === 'd') {
          e.preventDefault();
          this.duplicate();
        } else if (lk === 's') {
          e.preventDefault();
          this.hooks.onSaveNow && this.hooks.onSaveNow();
        } else if (k === '=' || k === '+') {
          e.preventDefault();
          this.zoomBy(1.2);
        } else if (k === '-') {
          e.preventDefault();
          this.zoomBy(1 / 1.2);
        } else if (k === '0') {
          e.preventDefault();
          this.zoomTo(1);
        }
        return;
      }
      if (k === 'Delete' || k === 'Backspace') {
        if (this.sel.size) {
          e.preventDefault();
          this.deleteSelection();
        }
        return;
      }
      if (k === 'Escape') {
        if (this.tool !== 'select') this.setTool('select');
        else if (this.sel.size) {
          this.sel.clear();
          this._selChanged();
        }
        return;
      }
      if (k === 'Enter' && this.sel.size === 1) {
        e.preventDefault();
        this.startEditing([...this.sel][0]);
        return;
      }
      if (k === 'Tab' && this.sel.size === 1) {
        const el = this.model.get([...this.sel][0]);
        if (isNode(el)) {
          e.preventDefault();
          this.createLinked(el.id, { dir: e.shiftKey ? 'down' : 'right' });
        }
        return;
      }
      if (k.startsWith('Arrow') && this.sel.size) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = k === 'ArrowLeft' ? -step : k === 'ArrowRight' ? step : 0;
        const dy = k === 'ArrowUp' ? -step : k === 'ArrowDown' ? step : 0;
        const els = this._selEls();
        const ids = new Set(els.map((x) => x.id));
        for (const el of els) if (isFrame(el)) for (const c of this._frameContents(el)) ids.add(c.id);
        this._update(
          [...ids].map((id) => this.model.get(id)).filter((x) => x && !isConn(x)),
          (n) => {
            n.x += dx;
            n.y += dy;
          }
        );
        return;
      }
      if (e.shiftKey && e.code === 'Digit1') {
        e.preventDefault();
        this.fit();
        return;
      }
      if (e.shiftKey && e.code === 'Digit2' && this.sel.size) {
        e.preventDefault();
        this.fit(this._selEls());
        return;
      }
      if (e.altKey || e.shiftKey) return;
      const map = { v: 'select', h: 'hand', n: 'sticky', t: 'text', r: 'step', d: 'decision', o: 'start', e: 'end', l: 'connector', c: 'connector', f: 'lane' };
      if (map[lk]) {
        e.preventDefault();
        this.setTool(map[lk]);
        return;
      }
      if (k === '+' || k === '=') this.zoomBy(1.2);
      else if (k === '-') this.zoomBy(1 / 1.2);
    }

    /* ---------- afdrukken ---------- */
    printPrep(pageW, pageH) {
      const saved = { ...this.view };
      const els = this.model.all();
      const prevSel = new Set(this.sel);
      this.sel.clear();
      this.render();
      if (els.length) {
        const b = this.boundsOf(els);
        const z = Math.min((pageW - 20) / Math.max(b.w, 1), (pageH - 20) / Math.max(b.h, 1), 1.5);
        this.view = { z, x: (pageW - b.w * z) / 2 - b.x * z, y: (pageH - b.h * z) / 2 - b.y * z };
        this.world.style.transform = `translate(${this.view.x}px, ${this.view.y}px) scale(${z})`;
      }
      return () => {
        this.view = saved;
        this.sel = prevSel;
        this.applyView();
        this.invalidate();
      };
    }
  }

  WB.Canvas = Canvas;
})();
