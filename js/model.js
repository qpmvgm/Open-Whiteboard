/* MVGM Procesbord – datamodel van een bord: elementen, ongedaan maken en samenvoegen */
(function () {
  'use strict';
  const WB = (window.WB = window.WB || {});
  const U = WB.util;
  const clone = U.clone;
  const TOMBSTONE_TTL = 30 * 24 * 3600 * 1000; // verwijderd-markeringen 30 dagen bewaren

  WB.emptyState = function (title = '') {
    return { epoch: U.uid(10), title, titleT: U.now(), elements: {}, deleted: {} };
  };

  WB.normalizeState = function (st) {
    if (!st || typeof st !== 'object') st = WB.emptyState();
    if (!st.epoch) st.epoch = U.uid(10);
    if (!st.elements || typeof st.elements !== 'object') st.elements = {};
    if (!st.deleted || typeof st.deleted !== 'object') st.deleted = {};
    if (typeof st.title !== 'string') st.title = '';
    let max = st.titleT || 0;
    for (const id of Object.keys(st.elements)) {
      const el = st.elements[id];
      if (!el || typeof el !== 'object' || !el.type) {
        delete st.elements[id];
        continue;
      }
      el.id = id;
      if (el.t > max) max = el.t;
    }
    for (const t of Object.values(st.deleted)) if (t > max) max = t;
    U.observeTime(max);
    return st;
  };

  class Model {
    constructor() {
      this.state = WB.emptyState();
      this.user = '';
      this.localVersion = 0;
      this.savedVersion = 0;
      this.undoStack = [];
      this.redoStack = [];
      this.handlers = {};
    }
    on(ev, fn) {
      (this.handlers[ev] = this.handlers[ev] || []).push(fn);
    }
    emit(ev, arg) {
      for (const f of this.handlers[ev] || []) f(arg);
    }

    loadState(state) {
      this.state = WB.normalizeState(state);
      this.localVersion = 0;
      this.savedVersion = 0;
      this.undoStack = [];
      this.redoStack = [];
      this.emit('load');
      this.emit('change', { load: true });
    }

    get elements() {
      return this.state.elements;
    }
    get(id) {
      return this.state.elements[id];
    }
    all() {
      return Object.values(this.state.elements);
    }
    isEmpty() {
      return Object.keys(this.state.elements).length === 0;
    }
    nextZ() {
      let z = 0;
      for (const el of this.all()) if ((el.z || 0) > z) z = el.z || 0;
      return z + 1;
    }
    minZ() {
      let z = Infinity;
      for (const el of this.all()) if ((el.z || 0) < z) z = el.z || 0;
      return z === Infinity ? 0 : z;
    }

    isDirty() {
      return this.localVersion > this.savedVersion;
    }
    markSaved(v) {
      this.savedVersion = Math.max(this.savedVersion, v);
    }

    snapshotForSave() {
      const st = this.state;
      const cutoff = Date.now() - TOMBSTONE_TTL;
      for (const [id, t] of Object.entries(st.deleted)) if (t < cutoff) delete st.deleted[id];
      st.savedBy = this.user;
      st.savedAt = Date.now();
      return clone(st);
    }

    setTitle(title) {
      title = String(title || '').slice(0, 120);
      if (title === this.state.title) return;
      this.state.title = title;
      this.state.titleT = U.now();
      this.localVersion++;
      this.emit('title');
      this.emit('local');
    }

    /**
     * Wijzigingen doorvoeren als één stap (voor ongedaan maken).
     * changes = { upsert: [elementen], remove: [id's] }
     * opts.before = { id: oorspronkelijk element } als elementen al tijdelijk zijn aangepast (slepen)
     */
    apply(changes, opts = {}) {
      const els = this.state.elements;
      const before = opts.before || {};
      const prev = {};
      const t = U.now();
      // eerst verwijderen, dan toevoegen: staat een id in beide, dan wint de nieuwe versie
      for (const id of changes.remove || []) {
        if (!els[id] && !(id in before)) continue;
        if (!(id in prev)) prev[id] = id in before ? clone(before[id]) : clone(els[id]);
        delete els[id];
        this.state.deleted[id] = t;
      }
      for (const el of changes.upsert || []) {
        if (!el || !el.id) continue;
        if (!(el.id in prev)) prev[el.id] = el.id in before ? clone(before[el.id]) : els[el.id] ? clone(els[el.id]) : null;
        const n = clone(el);
        n.t = t;
        n.by = this.user;
        els[el.id] = n;
        delete this.state.deleted[el.id];
      }
      if (!Object.keys(prev).length) return false;
      if (opts.undo !== false) {
        this.undoStack.push(prev);
        if (this.undoStack.length > 200) this.undoStack.shift();
        this.redoStack = [];
      }
      this.localVersion++;
      this.emit('change', { local: true });
      this.emit('local');
      return true;
    }

    canUndo() {
      return this.undoStack.length > 0;
    }
    canRedo() {
      return this.redoStack.length > 0;
    }
    undo() {
      const entry = this.undoStack.pop();
      if (!entry) return false;
      this.redoStack.push(this._revert(entry));
      return true;
    }
    redo() {
      const entry = this.redoStack.pop();
      if (!entry) return false;
      this.undoStack.push(this._revert(entry));
      return true;
    }
    _revert(entry) {
      const els = this.state.elements;
      const t = U.now();
      const inverse = {};
      for (const [id, prevEl] of Object.entries(entry)) {
        inverse[id] = els[id] ? clone(els[id]) : null;
        if (prevEl) {
          const n = clone(prevEl);
          n.t = t;
          n.by = this.user;
          els[id] = n;
          delete this.state.deleted[id];
        } else if (els[id]) {
          delete els[id];
          this.state.deleted[id] = t;
        }
      }
      this.localVersion++;
      this.emit('change', { local: true });
      this.emit('local');
      return inverse;
    }

    /**
     * Samenvoegen met de versie van collega's: per element wint de laatste wijziging.
     * Een verwijdering wint als die later is dan de laatste wijziging.
     */
    mergeRemote(remote) {
      remote = WB.normalizeState(remote);
      const L = this.state;
      const R = remote;
      const ids = new Set([...Object.keys(L.elements), ...Object.keys(R.elements), ...Object.keys(L.deleted), ...Object.keys(R.deleted)]);
      const elements = {};
      const deleted = {};
      for (const id of ids) {
        const a = L.elements[id];
        const b = R.elements[id];
        let e = a;
        if (b && (!a || b.t > a.t || (b.t === a.t && JSON.stringify(b) > JSON.stringify(a)))) e = b;
        const d = Math.max(L.deleted[id] || 0, R.deleted[id] || 0);
        if (d && (!e || d >= e.t)) deleted[id] = d;
        else if (e) elements[id] = e;
      }
      if ((R.titleT || 0) > (L.titleT || 0)) {
        L.title = R.title;
        L.titleT = R.titleT;
        this.emit('title');
      }
      L.elements = elements;
      L.deleted = deleted;
      if (R.savedAt && (!L.savedAt || R.savedAt >= L.savedAt)) {
        L.savedBy = R.savedBy;
        L.savedAt = R.savedAt;
      }
      this.emit('change', { remote: true });
    }
  }

  WB.Model = Model;
})();
