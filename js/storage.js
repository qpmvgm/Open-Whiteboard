/* MVGM Procesbord – opslag (GitHub of lokaal) en synchronisatie tussen collega's */
(function () {
  'use strict';
  const WB = (window.WB = window.WB || {});
  const U = WB.util;
  const C = WB.crypto;
  const S = (WB.storage = {});

  const APP = 'mvgm-procesbord';
  const BOARD_FILE = 'board.json';
  const REGISTRY_FILE = 'boards.json';
  const DEMO_KEY = 'mvgm-procesbord-demo';
  const DATA_README =
    '# Gegevens MVGM Procesbord\n\nDeze branch bevat de versleutelde inhoud van één procesbord. ' +
    'Niet handmatig wijzigen. Zonder de bordcode is de inhoud niet leesbaar.\n';

  S.BOARD_FILE = BOARD_FILE;
  S.REGISTRY_FILE = REGISTRY_FILE;

  // Eigenaar/repository afleiden uit https://<eigenaar>.github.io/<repository>/
  S.detectRepo = function () {
    const m = /^([a-z0-9-]+)\.github\.io$/i.exec(location.hostname);
    if (!m) return { owner: '', repo: '' };
    const seg = location.pathname.split('/').filter(Boolean);
    const first = seg[0] && !/\.html?$/i.test(seg[0]) ? seg[0] : null;
    return { owner: m[1], repo: first || `${m[1]}.github.io` };
  };

  S.isLocalFile = () => location.protocol === 'file:';

  S.fetchRegistry = async function () {
    if (S.isLocalFile()) {
      const e = new Error('Je opent de app als lokaal bestand. Zet de site op GitHub Pages om borden met een code te openen, of probeer de demo.');
      e.local = true;
      throw e;
    }
    let res;
    try {
      res = await fetch(`${REGISTRY_FILE}?t=${Date.now()}`, { cache: 'no-store' });
    } catch (e) {
      throw new Error('De bordenlijst kon niet worden geladen. Controleer je internetverbinding.');
    }
    if (res.status === 404) return { app: APP, version: 1, salt: null, boards: [] };
    if (!res.ok) throw new Error('De bordenlijst kon niet worden geladen (' + res.status + ').');
    try {
      return await res.json();
    } catch (e) {
      throw new Error('De bordenlijst (boards.json) is beschadigd.');
    }
  };

  async function findEntry(code) {
    const reg = await S.fetchRegistry();
    if (!reg.salt || !Array.isArray(reg.boards) || !reg.boards.length) {
      throw new Error('Er is nog geen bord aangemaakt op deze site, of GitHub Pages is nog bezig met bijwerken. Probeer het over een minuut opnieuw.');
    }
    const { lookupId, key } = await C.deriveFromCode(code, reg.salt, reg.iterations || C.ITER);
    const entry = reg.boards.find((b) => b.id === lookupId);
    if (!entry) {
      const e = new Error('Onbekende bordcode. Controleer de code. Is het bord net aangemaakt? Wacht dan een minuut en probeer opnieuw.');
      e.unknown = true;
      throw e;
    }
    const info = await C.decryptJSON(key, entry.box);
    return { reg, lookupId, key, info };
  }

  S.encodeBoard = async (key, state) => JSON.stringify({ app: APP, v: 1, box: await C.encryptJSON(key, state, { compress: true }) });
  S.decodeBoard = async (key, text) => {
    const o = JSON.parse(text);
    return WB.normalizeState(await C.decryptJSON(key, o.box));
  };

  /* ================= GitHub-opslag ================= */
  class GitHubBackend {
    constructor(info, key, lookupId) {
      this.kind = 'github';
      this.info = info;
      this.key = key;
      this.lookupId = lookupId;
      this.gh = new WB.GitHubClient(info);
      this.sha = null;
      this.etag = null;
    }
    get name() {
      return this.info.name || 'Procesbord';
    }
    async load() {
      const f = await this.gh.getFile(BOARD_FILE, this.info.branch);
      this.sha = f.sha;
      this.etag = f.etag;
      return S.decodeBoard(this.key, f.text);
    }
    async poll() {
      const f = await this.gh.getFile(BOARD_FILE, this.info.branch, this.etag);
      if (f.notModified) return null;
      this.etag = f.etag;
      if (f.sha === this.sha) return null;
      this.sha = f.sha;
      return S.decodeBoard(this.key, f.text);
    }
    async fetchLatest() {
      this.etag = null;
      return this.load();
    }
    async save(state) {
      const text = await S.encodeBoard(this.key, state);
      try {
        // Bewust een algemene commit-tekst: namen en inhoud blijven versleuteld.
        const r = await this.gh.putFile(BOARD_FILE, text, { branch: this.info.branch, sha: this.sha, message: 'Procesbord bijgewerkt' });
        this.sha = r.sha;
        this.etag = null;
      } catch (e) {
        if (e.status === 409 || (e.status === 422 && /sha/i.test(e.message || ''))) e.conflict = true;
        throw e;
      }
    }
    // Bord legen: branch vervangen door één nieuwe commit; de oude geschiedenis valt weg.
    async reset(state) {
      const text = await S.encodeBoard(this.key, state);
      const shas = await this.gh.writeOrphanBranch(this.info.branch, { [BOARD_FILE]: text, 'README.md': DATA_README }, 'Procesbord leeggemaakt');
      this.sha = shas[BOARD_FILE] || null;
      this.etag = null;
      if (!this.sha) await this.fetchLatest();
    }
    // Bord definitief verwijderen: uit de bordenlijst halen en de data-branch wissen.
    async destroy() {
      for (let attempt = 0; attempt < 3; attempt++) {
        const f = await this.gh.getFile(REGISTRY_FILE, this.info.siteBranch);
        const reg = JSON.parse(f.text);
        reg.boards = (reg.boards || []).filter((b) => b.id !== this.lookupId);
        try {
          await this.gh.putFile(REGISTRY_FILE, JSON.stringify(reg, null, 2) + '\n', { branch: this.info.siteBranch, sha: f.sha, message: 'Procesbord verwijderd' });
          break;
        } catch (e) {
          if (e.status !== 409 || attempt === 2) throw e;
        }
      }
      await this.gh.deleteBranch(this.info.branch);
    }
  }

  /* ================= Lokale demo-opslag ================= */
  let memoryDemo = null;
  const demoGet = () => {
    try {
      return localStorage.getItem(DEMO_KEY);
    } catch (e) {
      return memoryDemo;
    }
  };
  const demoSet = (v) => {
    try {
      if (v == null) localStorage.removeItem(DEMO_KEY);
      else localStorage.setItem(DEMO_KEY, v);
    } catch (e) {
      memoryDemo = v;
    }
  };

  class LocalBackend {
    constructor() {
      this.kind = 'local';
      this.info = { name: 'Demobord' };
      this.lastSeen = null;
    }
    get name() {
      return 'Demobord';
    }
    async load() {
      let raw = demoGet();
      if (!raw) {
        const st = WB.emptyState('Demobord');
        raw = JSON.stringify(st);
        demoSet(raw);
      }
      this.lastSeen = raw;
      return WB.normalizeState(JSON.parse(raw));
    }
    async poll() {
      const raw = demoGet();
      if (!raw || raw === this.lastSeen) return null;
      this.lastSeen = raw;
      return WB.normalizeState(JSON.parse(raw));
    }
    async fetchLatest() {
      return this.load();
    }
    async save(state) {
      const raw = JSON.stringify(state);
      demoSet(raw);
      this.lastSeen = raw;
    }
    async reset(state) {
      await this.save(state);
    }
    async destroy() {
      demoSet(null);
    }
  }
  S.LocalBackend = LocalBackend;
  S.GitHubBackend = GitHubBackend;

  /* ================= Bord openen / beheer ================= */
  S.openWithCode = async function (code) {
    const { key, lookupId, info } = await findEntry(code);
    return new GitHubBackend(info, key, lookupId);
  };

  S.createBoard = async function ({ owner, repo, siteBranch, token, name, code, createdBy }, progress = () => {}) {
    const gh = new WB.GitHubClient({ owner, repo, token });
    progress('Repository en token controleren…');
    const repoInfo = await gh.getRepo();
    const branch = siteBranch || (repoInfo.data && repoInfo.data.default_branch) || 'main';
    progress('Bordenlijst ophalen…');
    let reg = null;
    let regSha = null;
    try {
      const f = await gh.getFile(REGISTRY_FILE, branch);
      reg = JSON.parse(f.text);
      regSha = f.sha;
    } catch (e) {
      if (e.status !== 404) throw e;
    }
    if (!reg || typeof reg !== 'object') reg = { app: APP, version: 1, salt: null, iterations: C.ITER, boards: [] };
    if (!reg.salt) {
      reg.salt = U.bytesToB64(crypto.getRandomValues(new Uint8Array(16)));
      reg.iterations = C.ITER;
    }
    if (!Array.isArray(reg.boards)) reg.boards = [];
    progress('Sleutel afleiden uit de bordcode…');
    const { lookupId, key } = await C.deriveFromCode(code, reg.salt, reg.iterations || C.ITER);
    if (reg.boards.some((b) => b.id === lookupId)) throw new Error('Deze bordcode is al in gebruik voor een ander bord. Kies een andere code.');
    const boardId = U.uid(12);
    const info = { v: 1, boardId, name, owner, repo, branch: 'procesbord/' + boardId, siteBranch: branch, token, createdBy, createdAt: Date.now() };
    progress('Leeg bord aanmaken op GitHub…');
    const state = WB.emptyState(name);
    state.savedBy = createdBy;
    state.savedAt = Date.now();
    await gh.writeOrphanBranch(info.branch, { [BOARD_FILE]: await S.encodeBoard(key, state), 'README.md': DATA_README }, 'Nieuw procesbord aangemaakt', { isNew: true });
    progress('Bord registreren…');
    const entry = { id: lookupId, box: await C.encryptJSON(key, info) };
    for (let attempt = 0; attempt < 3; attempt++) {
      reg.boards.push(entry);
      try {
        await gh.putFile(REGISTRY_FILE, JSON.stringify(reg, null, 2) + '\n', { branch, sha: regSha, message: 'Procesbord geregistreerd' });
        break;
      } catch (e) {
        if (e.status !== 409 || attempt === 2) {
          await gh.deleteBranch(info.branch).catch(() => {});
          throw e;
        }
        const f = await gh.getFile(REGISTRY_FILE, branch);
        reg = JSON.parse(f.text);
        regSha = f.sha;
      }
    }
    return new GitHubBackend(info, key, lookupId);
  };

  S.replaceToken = async function ({ code, token }, progress = () => {}) {
    progress('Bord zoeken met de code…');
    const { key, lookupId, info } = await findEntry(code);
    const gh = new WB.GitHubClient({ owner: info.owner, repo: info.repo, token });
    progress('Nieuwe token controleren…');
    await gh.getRepo();
    await gh.getFile(BOARD_FILE, info.branch);
    info.token = token;
    progress('Bordenlijst bijwerken…');
    for (let attempt = 0; attempt < 3; attempt++) {
      const f = await gh.getFile(REGISTRY_FILE, info.siteBranch);
      const reg = JSON.parse(f.text);
      const idx = (reg.boards || []).findIndex((b) => b.id === lookupId);
      if (idx < 0) throw new Error('Dit bord staat niet meer in de bordenlijst.');
      reg.boards[idx].box = await C.encryptJSON(key, info);
      try {
        await gh.putFile(REGISTRY_FILE, JSON.stringify(reg, null, 2) + '\n', { branch: info.siteBranch, sha: f.sha, message: 'Token van procesbord vernieuwd' });
        return info.name;
      } catch (e) {
        if (e.status !== 409 || attempt === 2) throw e;
      }
    }
    return info.name;
  };

  /* ================= Synchronisatie ================= */
  class Sync {
    constructor(backend, model, hooks = {}) {
      this.backend = backend;
      this.model = model;
      this.hooks = hooks;
      const local = backend.kind === 'local';
      this.minInterval = local ? 400 : 20000; // GitHub: max. ±500 opslagacties per uur per token
      this.debounce = local ? 250 : 2500;
      this.pollMs = local ? 1500 : 8000;
      this.lastSave = 0;
      this.lastSync = Date.now();
      this.saving = false;
      this.timer = null;
      this.pollTimer = null;
      this.blockedUntil = 0;
      this.status = 'saved';
      this.detail = '';
      this.stopped = false;
      this.pendingRemote = null;
      this.notFound = 0;
    }
    start() {
      this._onLocal = () => this.schedule();
      this.model.on('local', this._onLocal);
      this._vis = () => {
        if (document.hidden) this.flush();
        else this.pollSoon(300);
      };
      document.addEventListener('visibilitychange', this._vis);
      this.pollSoon(this.pollMs);
      this.setStatus('saved');
    }
    stop() {
      this.stopped = true;
      clearTimeout(this.timer);
      clearTimeout(this.pollTimer);
      document.removeEventListener('visibilitychange', this._vis);
    }
    setStatus(s, detail = '') {
      this.status = s;
      this.detail = detail;
      this.hooks.onStatus && this.hooks.onStatus(s, detail);
    }
    schedule() {
      if (this.stopped || !this.model.isDirty()) return;
      if (!this.saving && this.status !== 'ratelimited' && this.status !== 'error' && this.status !== 'offline') this.setStatus('dirty');
      clearTimeout(this.timer);
      const now = Date.now();
      const at = Math.max(now + this.debounce, this.lastSave + this.minInterval, this.blockedUntil);
      this.timer = setTimeout(() => this.save(), at - now);
    }
    async flush() {
      if (!this.model.isDirty() || this.stopped) return;
      clearTimeout(this.timer);
      if (Date.now() < this.blockedUntil) {
        this.schedule();
        return;
      }
      await this.save();
    }
    applyRemote(remote, force) {
      if (!remote) return true;
      if (remote.epoch !== this.model.state.epoch) {
        this.pendingRemote = null;
        this.model.loadState(remote);
        this.hooks.onReset && this.hooks.onReset(remote);
        return false;
      }
      if (!force && this.hooks.isBusy && this.hooks.isBusy()) {
        this.pendingRemote = remote;
        return true;
      }
      this.pendingRemote = null;
      this.model.mergeRemote(remote);
      this.hooks.onRemote && this.hooks.onRemote(remote);
      return true;
    }
    resume() {
      if (this.pendingRemote) this.applyRemote(this.pendingRemote, false);
    }
    async save() {
      if (this.stopped) return;
      if (this.saving) return;
      if (this.hooks.isBusy && this.hooks.isBusy()) {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.save(), 700);
        return;
      }
      if (!this.model.isDirty()) {
        this.setStatus('saved');
        return;
      }
      this.saving = true;
      this.setStatus('saving');
      try {
        if (this.pendingRemote) this.applyRemote(this.pendingRemote, true);
        for (let attempt = 0; attempt < 4; attempt++) {
          const version = this.model.localVersion;
          const snapshot = this.model.snapshotForSave();
          try {
            await this.backend.save(snapshot);
            this.model.markSaved(version);
            this.lastSave = Date.now();
            this.lastSync = Date.now();
            break;
          } catch (e) {
            if (e.conflict && attempt < 3) {
              const remote = await this.backend.fetchLatest();
              if (!this.applyRemote(remote, true)) return;
              continue;
            }
            throw e;
          }
        }
        this.setStatus(this.model.isDirty() ? 'dirty' : 'saved');
      } catch (e) {
        this.handleError(e, 'save');
      } finally {
        this.saving = false;
        if (this.model.isDirty() && !this.stopped) this.schedule();
      }
    }
    pollSoon(ms) {
      clearTimeout(this.pollTimer);
      if (this.stopped) return;
      this.pollTimer = setTimeout(() => this.poll(), ms);
    }
    async poll() {
      if (this.stopped) return;
      const next = () => this.pollSoon(document.hidden ? 60000 : this.pollMs);
      if (this.saving || Date.now() < this.blockedUntil) return next();
      try {
        const remote = await this.backend.poll();
        this.notFound = 0;
        if (remote) this.applyRemote(remote, false);
        this.lastSync = Date.now();
        if (this.status === 'offline' || this.status === 'error' || this.status === 'ratelimited') this.setStatus(this.model.isDirty() ? 'dirty' : 'saved');
        else this.hooks.onStatus && this.hooks.onStatus(this.status, this.detail);
      } catch (e) {
        if (e.status === 404 && ++this.notFound >= 2) {
          this.stop();
          this.hooks.onGone && this.hooks.onGone();
          return;
        }
        if (e.status !== 404) this.handleError(e, 'poll');
      }
      next();
    }
    handleError(e, phase) {
      if (e.rateLimited) {
        this.blockedUntil = Date.now() + (e.retryAfter || 60000);
        this.minInterval = Math.min(Math.round(this.minInterval * 1.5), 90000);
        this.setStatus('ratelimited', Math.ceil((this.blockedUntil - Date.now()) / 1000) + ' s');
        return;
      }
      if (e.network) {
        this.blockedUntil = Date.now() + 5000;
        this.setStatus('offline');
        return;
      }
      console.error('Procesbord ' + phase + ':', e);
      this.blockedUntil = Date.now() + (e.status === 401 ? 60000 : 10000);
      this.setStatus('error', WB.github.describeError(e));
    }
  }
  S.Sync = Sync;
})();
