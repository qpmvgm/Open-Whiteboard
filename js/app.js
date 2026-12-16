/* MVGM Procesbord – schermen, menu's en dialogen */
(function () {
  'use strict';
  const WB = window.WB;
  const U = WB.util;
  const S = WB.storage;
  const C = WB.crypto;
  const AI = WB.ai;
  const h = U.h;
  const $ = (id) => document.getElementById(id);

  const LS_NAME = 'mvgm-procesbord-naam';
  const LS_REPO = 'mvgm-procesbord-repo';
  const LS_WHEEL = 'mvgm-procesbord-scrollwiel';
  const SS_SESSION = 'mvgm-procesbord-sessie';

  const TOOLS = [
    ['select', 'Selecteren', 'V'],
    ['hand', 'Verschuiven', 'H of spatie'],
    '-',
    ['sticky', 'Notitie', 'N'],
    ['text', 'Tekst', 'T'],
    '-',
    ['start', 'Start', 'O'],
    ['step', 'Processtap', 'R'],
    ['decision', 'Beslissing', 'D'],
    ['end', 'Einde', 'E'],
    ['document', 'Document', ''],
    ['data', 'Invoer / uitvoer', ''],
    ['system', 'Systeem / database', ''],
    '-',
    ['connector', 'Verbinding', 'L'],
    ['lane', 'Swimlane (rol of afdeling)', 'F'],
  ];

  const HINTS = {
    select: 'Dubbelklik op een lege plek voor een notitie · Sleep vanaf een blauw punt om te verbinden · Tab maakt de volgende stap',
    hand: 'Sleep om het bord te verschuiven · Esc om te stoppen',
    connector: 'Sleep van vorm naar vorm om ze te verbinden · Esc om te stoppen',
    create: 'Klik om te plaatsen of sleep voor een eigen formaat · Esc om te stoppen',
  };

  const App = {
    init() {
      this.model = new WB.Model();
      this.canvas = new WB.Canvas($('board-root'), this.model, {
        onIdle: () => this.sync && this.sync.resume(),
        onTool: (t) => this.updateTool(t),
        onRender: () => this.updateEmptyHint(),
        onView: (v) => this.onView(v),
        onSaveNow: () => this.saveNow(),
        onPasteAI: (text) => this.openImportDialog(text),
      });
      this.canvas.active = false;
      this.canvas.wheelMode = U.ls.get(LS_WHEEL, 'auto');
      this.model.on('change', () => this.updateUndo());
      this.model.on('title', () => this.syncTitle());
      this.buildToolbar();
      this.bindUI();
      this.updateWheelButton();

      $('login-name').value = U.ls.get(LS_NAME, '') || '';
      const m = /[#&]bord=([^&]+)/.exec(location.hash);
      if (m) {
        $('login-code').value = decodeURIComponent(m[1]);
        history.replaceState(null, '', location.pathname + location.search);
      }
      if (S.isLocalFile()) this.loginMessage('Je opent de app als lokaal bestand. Probeer de demo, of zet de site op GitHub Pages om met een bordcode te werken.', 'info');
      const sess = U.ss.get(SS_SESSION);
      if (sess && sess.demo) this.openDemo(sess.name);
      else if (sess && sess.code && sess.name) {
        $('login-code').value = sess.code;
        $('login-name').value = sess.name;
        this.login(sess.code, sess.name, true);
      } else (($('login-code').value && $('login-name').value) ? $('login-submit') : $('login-code').value ? $('login-name') : $('login-code')).focus();
    },

    /* ================= inloggen ================= */
    loginMessage(text, type = 'error') {
      const el = $('login-msg');
      el.textContent = text || '';
      el.className = 'login-msg ' + (text ? type : '');
    },
    setLoginBusy(busy, text) {
      $('login-submit').disabled = !!busy;
      $('login-submit').textContent = busy ? text || 'Bezig…' : 'Bord openen';
    },
    async login(code, name, silent) {
      this.loginMessage('');
      name = String(name || '').trim();
      if (!C.normalizeCode(code)) return this.loginMessage('Vul de bordcode in.');
      if (!name) {
        $('login-name').focus();
        return this.loginMessage('Vul je naam in, zodat collega\'s zien wie iets heeft aangepast.');
      }
      this.setLoginBusy(true, 'Code controleren…');
      try {
        const backend = await S.openWithCode(code);
        this.setLoginBusy(true, 'Bord laden…');
        await this.openBoard(backend, { code, name });
      } catch (e) {
        if (!e.unknown) console.error(e);
        this.loginMessage(e.status ? WB.github.describeError(e) : e.message);
        if (silent) U.ss.del(SS_SESSION);
      } finally {
        this.setLoginBusy(false);
      }
    },
    async openDemo(name) {
      name = String(name || $('login-name').value || '').trim() || 'Gast';
      await this.openBoard(new S.LocalBackend(), { name, demo: true });
    },
    async openBoard(backend, { code, name, demo }) {
      const state = await backend.load();
      U.ls.set(LS_NAME, name);
      this.backend = backend;
      this.code = code || null;
      this.name = name;
      this.model.user = name;
      this.model.loadState(state);
      U.ss.set(SS_SESSION, demo ? { demo: true, name } : { code, name });
      this.viewKey = 'mvgm-procesbord-weergave-' + (backend.kind === 'local' ? 'demo' : backend.lookupId);
      $('login').classList.add('hidden');
      $('app').classList.remove('hidden');
      document.body.classList.toggle('is-demo', backend.kind === 'local');
      this.canvas.active = true;
      this.canvas.render();
      const v = U.ls.get(this.viewKey);
      if (v && typeof v.z === 'number') {
        this.canvas.view = v;
        this.canvas.applyView();
      } else this.canvas.fit();
      this.canvas.vp.focus({ preventScroll: true });
      this.syncTitle();
      $('user-avatar').textContent = U.initials(name);
      $('user-chip').title = name;
      this.sync = new S.Sync(backend, this.model, {
        isBusy: () => this.canvas.isBusy(),
        onStatus: (st, d) => this.renderStatus(st, d),
        onReset: (r) => {
          U.toast(`Het bord is leeggemaakt${r.savedBy ? ' door ' + r.savedBy : ''}.`, 'warn', 6000);
          this.canvas.fit();
        },
        onGone: () => this.boardGone(),
      });
      this.sync.start();
      this.updateUndo();
      window.onbeforeunload = (e) => {
        if (this.model.isDirty()) {
          this.sync.flush();
          e.preventDefault();
          e.returnValue = '';
          return '';
        }
        return undefined;
      };
      if (backend.kind === 'local') U.toast('Demo: dit bord staat alleen in deze browser.', 'info', 5000);
    },
    async logout(force) {
      if (this.sync) {
        await this.sync.flush();
        if (this.model.isDirty() && !force) {
          const ok = await U.confirm({ title: 'Nog niet alles is opgeslagen', message: 'Sommige wijzigingen zijn nog niet naar GitHub gestuurd. Toch afsluiten?', confirmLabel: 'Toch afsluiten', danger: true });
          if (!ok) return;
        }
        this.sync.stop();
      }
      window.onbeforeunload = null;
      U.ss.del(SS_SESSION);
      location.reload();
    },
    boardGone() {
      window.onbeforeunload = null;
      U.ss.del(SS_SESSION);
      U.modal({
        title: 'Bord niet meer beschikbaar',
        dismissable: false,
        body: h('p', null, 'Dit bord is verwijderd of is niet meer bereikbaar op GitHub.'),
        buttons: [{ label: 'Naar het beginscherm', kind: 'primary', onClick: () => location.reload() }],
      });
    },

    /* ================= status, titel, werkbalk ================= */
    renderStatus(st, detail) {
      const pill = $('sync-pill');
      const local = this.backend && this.backend.kind === 'local';
      const map = {
        saved: [local ? 'Lokaal opgeslagen' : 'Opgeslagen', 'ok'],
        dirty: ['Wijzigingen…', 'pending'],
        saving: ['Opslaan…', 'pending'],
        ratelimited: ['Even wachten', 'warn'],
        offline: ['Geen verbinding', 'warn'],
        error: ['Opslaan mislukt', 'err'],
      };
      const [label, cls] = map[st] || map.saved;
      pill.className = 'sync-pill ' + cls;
      pill.querySelector('.sync-label').textContent = label;
      const lines = [];
      if (st === 'dirty') lines.push('Wijzigingen worden gebundeld en binnen ±20 seconden opgeslagen. Klik of druk Ctrl+S om nu op te slaan.');
      if (st === 'ratelimited') lines.push('GitHub-limiet bereikt. Opslaan wordt automatisch hervat over ' + detail + '. Je kunt gewoon doorwerken.');
      if (st === 'offline') lines.push('Geen verbinding met GitHub. Je wijzigingen blijven bewaard en worden opgeslagen zodra er weer verbinding is.');
      if (st === 'error') lines.push(detail || 'Opslaan mislukt.');
      if (this.sync) lines.push('Laatst gesynchroniseerd: ' + U.fmtTime(this.sync.lastSync));
      if (this.model.state.savedBy) lines.push('Laatst opgeslagen door: ' + this.model.state.savedBy);
      pill.title = lines.join('\n');
    },
    saveNow() {
      if (!this.sync) return;
      if (!this.model.isDirty()) {
        U.toast('Alles is al opgeslagen.', 'ok', 2000);
        return;
      }
      this.sync.flush();
    },
    syncTitle() {
      const t = this.model.state.title || '';
      const inp = $('board-title');
      if (document.activeElement !== inp) inp.value = t;
      document.title = (t ? t + ' · ' : '') + 'MVGM Procesbord';
    },
    updateUndo() {
      $('btn-undo').disabled = !this.model.canUndo();
      $('btn-redo').disabled = !this.model.canRedo();
    },
    updateEmptyHint() {
      const empty = this.model.isEmpty() && this.canvas.active;
      $('empty-hint').classList.toggle('hidden', !empty);
    },
    onView(v) {
      $('zoom-label').textContent = Math.round(v.z * 100) + '%';
      clearTimeout(this._viewT);
      this._viewT = setTimeout(() => this.viewKey && U.ls.set(this.viewKey, { x: Math.round(v.x), y: Math.round(v.y), z: v.z }), 400);
    },
    buildToolbar() {
      const tb = $('toolbar');
      for (const t of TOOLS) {
        if (t === '-') {
          tb.append(h('div', { class: 'tb-sep' }));
          continue;
        }
        const [id, label, key] = t;
        const b = h('button', { type: 'button', class: 'tb-btn', 'data-tool': id, 'aria-label': label, 'data-tip': label + (key ? ` (${key})` : '') }, U.icon(id, 22));
        b.addEventListener('click', () => {
          this.canvas.setTool(this.canvas.tool === id && id !== 'select' ? 'select' : id);
          this.canvas.vp.focus({ preventScroll: true });
        });
        tb.append(b);
      }
      tb.append(h('div', { class: 'tb-sep' }));
      const undo = h('button', { type: 'button', class: 'tb-btn', id: 'btn-undo', 'aria-label': 'Ongedaan maken', 'data-tip': 'Ongedaan maken (Ctrl+Z)' }, U.icon('undo', 20));
      undo.addEventListener('click', () => this.canvas.undo());
      const redo = h('button', { type: 'button', class: 'tb-btn', id: 'btn-redo', 'aria-label': 'Opnieuw', 'data-tip': 'Opnieuw (Ctrl+Y)' }, U.icon('redo', 20));
      redo.addEventListener('click', () => this.canvas.redo());
      tb.append(undo, redo);
      this.updateTool('select');
    },
    updateTool(t) {
      document.querySelectorAll('#toolbar [data-tool]').forEach((b) => b.classList.toggle('active', b.dataset.tool === t));
      const kind = WB.shapes.isCreateTool(t) ? 'create' : t;
      $('hint').textContent = HINTS[kind] || HINTS.select;
    },
    updateWheelButton() {
      const m = this.canvas.wheelMode;
      const b = $('btn-wheel');
      b.title = 'Scrollwiel: ' + (m === 'zoom' ? 'zoomen' : m === 'pan' ? 'verschuiven' : 'automatisch (muis zoomt, touchpad schuift)') + '. Klik om te wisselen.';
      b.classList.toggle('active', m !== 'auto');
    },

    /* ================= knoppen ================= */
    bindUI() {
      $('login-form').addEventListener('submit', (e) => {
        e.preventDefault();
        this.login($('login-code').value, $('login-name').value);
      });
      $('login-eye').addEventListener('click', () => {
        const i = $('login-code');
        i.type = i.type === 'password' ? 'text' : 'password';
      });
      $('btn-demo').addEventListener('click', () => this.openDemo($('login-name').value));
      $('btn-admin-new').addEventListener('click', () => this.openCreateDialog());
      $('btn-admin-token').addEventListener('click', () => this.openTokenDialog());

      const title = $('board-title');
      title.addEventListener('change', () => this.model.setTitle(title.value.trim()));
      title.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === 'Escape') {
          if (e.key === 'Escape') title.value = this.model.state.title || '';
          title.blur();
          this.canvas.vp.focus({ preventScroll: true });
        }
      });
      $('sync-pill').addEventListener('click', () => this.saveNow());

      $('btn-ai').addEventListener('click', (e) =>
        U.menu(e.currentTarget, [
          { header: 'AI-assistent' },
          { label: 'AI-prompt maken', sub: 'Template om in te vullen met AI', icon: 'sparkle', onClick: () => this.openPromptDialog() },
          { label: 'AI-resultaat inladen', sub: 'JSON-antwoord van de AI op het bord zetten', icon: 'upload', onClick: () => this.openImportDialog() },
        ])
      );
      $('btn-export').addEventListener('click', (e) =>
        U.menu(e.currentTarget, [
          { label: 'Afdrukken of opslaan als PDF', icon: 'print', onClick: () => this.print() },
          { label: 'Back-up downloaden (.json)', icon: 'download', onClick: () => this.downloadBackup() },
          { label: 'Bord in AI-formaat downloaden', icon: 'json', onClick: () => this.downloadAIFormat() },
          '-',
          { label: 'Back-up of bestand inladen…', icon: 'upload', onClick: () => this.importFile() },
        ])
      );
      $('btn-share').addEventListener('click', () => this.openShareDialog());
      $('btn-more').addEventListener('click', (e) => {
        const local = this.backend && this.backend.kind === 'local';
        U.menu(
          e.currentTarget,
          [
            { label: 'Sneltoetsen', icon: 'keyboard', onClick: () => this.openShortcuts() },
            { label: 'Hulp', icon: 'help', onClick: () => this.openHelp() },
            '-',
            { label: 'Bord leegmaken…', sub: local ? 'Alles op het demobord wissen' : 'Wist alles, ook de geschiedenis op GitHub', icon: 'eraser', danger: true, onClick: () => this.openClearDialog() },
            local ? null : { label: 'Bord verwijderen…', sub: 'Bord en code helemaal opheffen', icon: 'trash', danger: true, onClick: () => this.openDeleteDialog() },
            '-',
            { label: 'Afsluiten', icon: 'logout', onClick: () => this.logout() },
          ].filter(Boolean),
          { align: 'right' }
        );
      });
      $('user-chip').addEventListener('click', (e) =>
        U.menu(
          e.currentTarget,
          [
            { header: this.name || '' },
            {
              label: 'Naam wijzigen',
              onClick: async () => {
                const v = await U.prompt({ title: 'Je naam', label: 'Zo zien collega\'s wie iets heeft aangepast', value: this.name });
                if (v && v.trim()) {
                  this.name = v.trim();
                  this.model.user = this.name;
                  U.ls.set(LS_NAME, this.name);
                  const sess = U.ss.get(SS_SESSION) || {};
                  sess.name = this.name;
                  U.ss.set(SS_SESSION, sess);
                  $('user-avatar').textContent = U.initials(this.name);
                  $('user-chip').title = this.name;
                }
              },
            },
            { label: 'Afsluiten', icon: 'logout', onClick: () => this.logout() },
          ],
          { align: 'right' }
        )
      );

      $('btn-zoom-out').addEventListener('click', () => this.canvas.zoomBy(1 / 1.25));
      $('btn-zoom-in').addEventListener('click', () => this.canvas.zoomBy(1.25));
      $('btn-fit').addEventListener('click', () => this.canvas.fit());
      $('zoom-label').addEventListener('click', (e) =>
        U.menu(e.currentTarget, [
          { label: 'Alles in beeld', kbd: 'Shift+1', onClick: () => this.canvas.fit() },
          { label: '50%', onClick: () => this.canvas.zoomTo(0.5) },
          { label: '100%', kbd: 'Ctrl+0', onClick: () => this.canvas.zoomTo(1) },
          { label: '150%', onClick: () => this.canvas.zoomTo(1.5) },
        ])
      );
      $('btn-wheel').addEventListener('click', () => {
        const order = ['auto', 'zoom', 'pan'];
        const next = order[(order.indexOf(this.canvas.wheelMode) + 1) % order.length];
        this.canvas.wheelMode = next;
        U.ls.set(LS_WHEEL, next);
        this.updateWheelButton();
        U.toast('Scrollwiel: ' + (next === 'zoom' ? 'zoomen' : next === 'pan' ? 'verschuiven (Ctrl + scroll = zoomen)' : 'automatisch'), 'info', 2500);
      });
      // tooltips voor de gereedschapsknoppen
      let tip = null;
      document.addEventListener('mouseover', (e) => {
        const t = e.target.closest && e.target.closest('[data-tip]');
        if (tip) {
          tip.remove();
          tip = null;
        }
        if (!t) return;
        const r = t.getBoundingClientRect();
        tip = h('div', { class: 'tip' }, t.getAttribute('data-tip'));
        document.body.append(tip);
        tip.style.left = r.right + 10 + 'px';
        tip.style.top = r.top + r.height / 2 - tip.offsetHeight / 2 + 'px';
      });
      document.addEventListener('pointerdown', () => {
        if (tip) {
          tip.remove();
          tip = null;
        }
      });
      $('empty-ai').addEventListener('click', () => this.openPromptDialog());
      $('empty-import').addEventListener('click', () => this.openImportDialog());
      $('empty-lane').addEventListener('click', () => this.addStarterLanes());
    },

    addStarterLanes() {
      const c = this.canvas.centerWorld();
      const names = ['Rol 1', 'Rol 2', 'Rol 3'];
      let z = this.model.nextZ();
      const ups = names.map((n, i) => ({ id: U.uid(), type: 'frame', style: 'lane', text: n, color: WB.shapes.LANE_COLORS[i], x: Math.round(c.x - 800), y: Math.round(c.y - 390 + i * 260), w: 1600, h: 260, z: z++ }));
      this.model.apply({ upsert: ups });
      this.canvas.fit();
      U.toast('Dubbelklik op een lane-naam om deze te wijzigen.', 'info', 4000);
    },

    /* ================= export / import ================= */
    fileBase() {
      return 'procesbord-' + U.slug(this.model.state.title || (this.backend && this.backend.name) || 'bord') + '-' + U.fmtDate(Date.now());
    },
    downloadBackup() {
      const data = { app: 'mvgm-procesbord', type: 'backup', version: 1, title: this.model.state.title || '', exportedAt: new Date().toISOString(), elements: this.model.all() };
      U.download(this.fileBase() + '.json', JSON.stringify(data, null, 2));
    },
    downloadAIFormat() {
      U.download(this.fileBase() + '-ai.json', JSON.stringify(AI.exportBoard(this.model), null, 2));
    },
    async importFile() {
      const f = await U.pickFile('.json,.txt,.md,application/json,text/plain');
      if (!f) return;
      let text;
      try {
        text = await U.readFile(f);
      } catch (e) {
        U.toast(e.message, 'err');
        return;
      }
      let obj = null;
      try {
        obj = JSON.parse(text);
      } catch (e) {
        obj = null;
      }
      if (obj && obj.type === 'backup' && Array.isArray(obj.elements)) {
        this.restoreBackup(obj);
        return;
      }
      this.openImportDialog(text);
    },
    restoreBackup(obj) {
      const body = h(
        'div',
        null,
        h('p', null, `Back-up "${obj.title || 'zonder titel'}" met ${obj.elements.length} elementen.`),
        h('p', { class: 'muted' }, 'Je kunt dit daarna ongedaan maken met Ctrl+Z.')
      );
      const run = (replace) => {
        const map = new Map(obj.elements.map((e) => [e.id, U.uid()]));
        const ups = [];
        for (const o of obj.elements) {
          const n = U.clone(o);
          n.id = map.get(o.id);
          delete n.t;
          delete n.by;
          if (n.type === 'connector') {
            let ok = true;
            for (const end of ['from', 'to']) {
              if (n[end] && n[end].id) {
                if (map.has(n[end].id)) n[end] = { id: map.get(n[end].id), side: n[end].side || 'auto' };
                else ok = false;
              }
            }
            if (!ok) continue;
          }
          ups.push(n);
        }
        const remove = replace ? this.model.all().map((e) => e.id) : [];
        if (!replace && !this.model.isEmpty()) {
          const b = this.canvas.boundsOf(this.model.all());
          const nb = this.canvas.boundsOf([]);
          void nb;
          const minX = Math.min(...ups.filter((u) => u.type !== 'connector').map((u) => u.x));
          const dx = b.x + b.w + 300 - minX;
          for (const u of ups) {
            if (u.type === 'connector') {
              for (const end of ['from', 'to']) if (u[end] && !u[end].id) u[end].x += dx;
            } else u.x += dx;
          }
        }
        this.model.apply({ upsert: ups, remove });
        if (replace && obj.title) this.model.setTitle(obj.title);
        this.canvas.fit();
        U.toast('Back-up ingeladen.', 'ok');
      };
      U.modal({
        title: 'Back-up inladen',
        body,
        buttons: [
          { label: 'Annuleren', onClick: (m) => m.close() },
          { label: 'Naast huidig bord zetten', onClick: (m) => { m.close(); run(false); } },
          { label: 'Bord vervangen', kind: 'primary', onClick: (m) => { m.close(); run(true); } },
        ],
      });
    },
    print() {
      document.body.classList.add('printing');
      const restore = this.canvas.printPrep(1040, 700);
      const done = () => {
        document.body.classList.remove('printing');
        restore();
        window.removeEventListener('afterprint', done);
      };
      window.addEventListener('afterprint', done);
      setTimeout(() => window.print(), 80);
    },

    /* ================= AI: prompt maken ================= */
    openPromptDialog() {
      let key = this.model.isEmpty() ? 'nieuw' : 'aanvullen';
      const values = {};
      const tplBox = h('div', { class: 'tpl-grid', role: 'radiogroup', 'aria-label': 'Soort opdracht' });
      const fieldsBox = h('div', { class: 'tpl-fields' });
      const boardChk = h('input', { type: 'checkbox', id: 'ai-board' });
      const boardLbl = h('label', { class: 'check', for: 'ai-board' }, boardChk, h('span', null, 'Huidig bord meesturen (zodat de AI kan aanvullen of bewerken)'));
      const out = h('textarea', { class: 'prompt-out', readonly: true, rows: 12, 'aria-label': 'Gemaakte prompt' });
      const outBox = h('div', { class: 'prompt-box hidden' }, h('div', { class: 'field-label' }, 'Je prompt'), out);
      const steps = h(
        'ol',
        { class: 'steps' },
        h('li', null, 'Kies het soort opdracht en vul in wat je weet (alles is optioneel).'),
        h('li', null, 'Kopieer de prompt en plak hem in de AI-tool die binnen MVGM is toegestaan.'),
        h('li', null, 'Kopieer het JSON-antwoord van de AI en kies ', h('b', null, 'AI → AI-resultaat inladen'), '.')
      );
      const renderTpls = () => {
        tplBox.innerHTML = '';
        for (const [k, t] of Object.entries(AI.TEMPLATES)) {
          const b = h('button', { type: 'button', class: 'tpl-card' + (k === key ? ' active' : ''), role: 'radio', 'aria-checked': k === key ? 'true' : 'false' }, h('b', null, t.titel), h('span', null, t.uitleg));
          b.addEventListener('click', () => {
            readValues();
            key = k;
            renderTpls();
            renderFields();
            regen();
          });
          tplBox.append(b);
        }
      };
      const readValues = () => fieldsBox.querySelectorAll('[data-key]').forEach((i) => (values[i.dataset.key] = i.value));
      const renderFields = () => {
        const t = AI.TEMPLATES[key];
        fieldsBox.innerHTML = '';
        for (const f of t.velden) {
          const inp = f.multi ? h('textarea', { rows: f.big ? 7 : 3, 'data-key': f.key, placeholder: f.ph || '' }) : h('input', { type: 'text', 'data-key': f.key, placeholder: f.ph || '' });
          inp.value = values[f.key] || '';
          inp.addEventListener('input', () => {
            values[f.key] = inp.value;
            regen();
          });
          fieldsBox.append(h('label', { class: 'field' }, h('span', null, f.label), inp));
        }
        const empty = this.model.isEmpty();
        boardChk.checked = t.board && !empty;
        boardChk.disabled = empty;
      };
      boardChk.addEventListener('change', () => regen());
      let generated = false;
      const regen = () => {
        if (!generated) return;
        out.value = AI.buildPrompt(key, values, boardChk.checked, this.model);
      };
      const body = h('div', { class: 'ai-dialog' }, steps, tplBox, fieldsBox, boardLbl, outBox);
      renderTpls();
      renderFields();
      const m = U.modal({ title: 'AI-prompt maken', width: 760, body, className: 'wide' });
      const showResult = () => {
        generated = true;
        readValues();
        regen();
        outBox.classList.remove('hidden');
        m.setButtons([
          { label: 'Sluiten', onClick: (mm) => mm.close() },
          { spacer: true },
          { label: 'Downloaden (.md)', onClick: () => U.download('ai-prompt-' + U.slug(values.procesnaam || this.model.state.title || key) + '.md', out.value, 'text/markdown') },
          {
            label: 'Kopiëren',
            kind: 'primary',
            onClick: async (mm, btn) => {
              const ok = await U.copyText(out.value);
              btn.textContent = ok ? 'Gekopieerd ✓' : 'Kopiëren mislukt';
              setTimeout(() => (btn.textContent = 'Kopiëren'), 2000);
            },
          },
        ]);
        out.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      };
      m.setButtons([
        { label: 'Annuleren', onClick: (mm) => mm.close() },
        { label: 'Prompt maken', kind: 'primary', onClick: showResult },
      ]);
    },

    /* ================= AI: resultaat inladen ================= */
    openImportDialog(prefill) {
      const ta = h('textarea', { class: 'import-in', rows: 10, placeholder: 'Plak hier het antwoord van de AI (het JSON-blok, of het hele antwoord).', spellcheck: 'false' });
      ta.value = prefill || '';
      const fileBtn = h('button', { type: 'button', class: 'btn sm' }, U.icon('upload', 16), 'Bestand kiezen…');
      const result = h('div', { class: 'import-result' });
      let parsed = null;
      let mode = 'replace';
      const removeChk = h('input', { type: 'checkbox', id: 'imp-remove', checked: true });
      const check = () => {
        result.innerHTML = '';
        parsed = null;
        if (!ta.value.trim()) {
          m.setButtons(buttons(false));
          return;
        }
        try {
          parsed = AI.parse(ta.value);
        } catch (e) {
          result.append(h('div', { class: 'callout err' }, e.message));
          m.setButtons(buttons(false));
          return;
        }
        mode = AI.suggestMode(this.model, parsed);
        const nSteps = parsed.stappen.filter((s) => s.type !== 'notitie').length;
        const nNotes = parsed.stappen.length - nSteps;
        result.append(
          h(
            'div',
            { class: 'callout ok' },
            h('b', null, parsed.titel || 'AI-resultaat'),
            ` · ${parsed.lanes.length} lanes · ${nSteps} stappen · ${nNotes} notities · ${parsed.verbindingen.length} verbindingen`
          )
        );
        if (parsed.warnings.length) {
          result.append(h('details', { class: 'warns' }, h('summary', null, `${parsed.warnings.length} opmerking(en) bij het inlezen`), h('ul', null, parsed.warnings.slice(0, 30).map((w) => h('li', null, w)))));
        }
        const opts = [
          ['replace', 'Bord vervangen', 'Alles op het bord wordt vervangen door het AI-resultaat, netjes opgemaakt in swimlanes.'],
          ['update', 'Bijwerken, posities behouden', 'Bestaande onderdelen (zelfde id) blijven staan waar ze staan; teksten worden bijgewerkt en nieuwe onderdelen worden ernaast geplaatst.'],
          ['add', 'Naast het huidige bord zetten', 'Het AI-resultaat komt als nieuwe procesplaat rechts van wat er al staat.'],
        ];
        const radios = h('div', { class: 'mode-list', role: 'radiogroup' });
        for (const [k, t, d] of opts) {
          if (this.model.isEmpty() && k !== 'replace') continue;
          const r = h('input', { type: 'radio', name: 'imp-mode', value: k, id: 'imp-' + k, checked: k === mode });
          r.addEventListener('change', () => {
            mode = k;
            removeRow.classList.toggle('hidden', mode !== 'update');
          });
          radios.append(h('label', { class: 'mode-opt', for: 'imp-' + k }, r, h('span', null, h('b', null, t), h('small', null, d))));
        }
        const removeRow = h('label', { class: 'check' + (mode === 'update' ? '' : ' hidden'), for: 'imp-remove' }, removeChk, h('span', null, 'Onderdelen die niet meer in het AI-resultaat staan, van het bord halen'));
        if (!this.model.isEmpty()) result.append(h('div', { class: 'field-label' }, 'Hoe wil je het inladen?'), radios, removeRow);
        m.setButtons(buttons(true));
      };
      const buttons = (ok) => [
        { label: 'Annuleren', onClick: (mm) => mm.close() },
        {
          label: 'Op het bord zetten',
          kind: 'primary',
          disabled: !ok,
          onClick: (mm) => {
            if (!parsed) return;
            const plan = AI.plan(this.model, parsed, mode, { removeMissing: removeChk.checked });
            this.model.apply({ upsert: plan.upsert, remove: plan.remove });
            if (parsed.titel && (!this.model.state.title || mode === 'replace')) this.model.setTitle(parsed.titel);
            mm.close();
            this.canvas.render();
            this.canvas.fit();
            const s = plan.summary;
            U.toast(`AI-resultaat ingeladen: ${s.nieuw} nieuw, ${s.gewijzigd} gewijzigd${s.verwijderd ? ', ' + s.verwijderd + ' verwijderd' : ''}. Ongedaan maken: Ctrl+Z.`, 'ok', 6000);
          },
        },
      ];
      let t;
      ta.addEventListener('input', () => {
        clearTimeout(t);
        t = setTimeout(check, 300);
      });
      fileBtn.addEventListener('click', async () => {
        const f = await U.pickFile('.json,.txt,.md,application/json,text/plain');
        if (!f) return;
        ta.value = await U.readFile(f);
        check();
      });
      const body = h(
        'div',
        { class: 'ai-dialog' },
        h('p', { class: 'muted' }, 'Plak het antwoord van de AI. De app zoekt zelf het JSON-blok op, ook als er tekst omheen staat.'),
        ta,
        h('div', { class: 'row' }, fileBtn),
        result
      );
      const m = U.modal({ title: 'AI-resultaat inladen', width: 680, body, buttons: buttons(false) });
      if (prefill) check();
    },

    /* ================= delen ================= */
    openShareDialog() {
      if (this.backend.kind === 'local') {
        U.modal({
          title: 'Delen',
          body: h('p', null, 'Dit is het demobord. Het staat alleen in deze browser en kan niet worden gedeeld. Maak een echt bord aan via het beginscherm (Nieuw bord aanmaken).'),
          buttons: [{ label: 'Sluiten', kind: 'primary', onClick: (m) => m.close() }],
        });
        return;
      }
      const code = this.code;
      const codeEl = h('input', { type: 'password', class: 'code-input', readonly: true, value: code });
      const eye = h('button', { type: 'button', class: 'icon-btn', title: 'Code tonen of verbergen', 'aria-label': 'Code tonen of verbergen' }, U.icon('eye', 18));
      eye.addEventListener('click', () => (codeEl.type = codeEl.type === 'password' ? 'text' : 'password'));
      const link = location.origin + location.pathname + '#bord=' + encodeURIComponent(code);
      U.modal({
        title: 'Bord delen',
        width: 520,
        body: h(
          'div',
          null,
          h('p', null, 'Collega\'s openen dit bord met de bordcode. Iedereen met de code kan het bord bekijken én bewerken.'),
          h('div', { class: 'field-label' }, 'Bordcode'),
          h('div', { class: 'code-row' }, codeEl, eye),
          h('p', { class: 'muted' }, 'Deel de code alleen met collega\'s, bij voorkeur via een intern kanaal (bijv. Teams). De link bevat de code ook.')
        ),
        buttons: [
          { label: 'Sluiten', onClick: (m) => m.close() },
          { spacer: true },
          { label: 'Kopieer link', onClick: async (m, b) => { b.textContent = (await U.copyText(link)) ? 'Link gekopieerd ✓' : 'Mislukt'; } },
          { label: 'Kopieer code', kind: 'primary', onClick: async (m, b) => { b.textContent = (await U.copyText(code)) ? 'Code gekopieerd ✓' : 'Mislukt'; } },
        ],
      });
    },

    /* ================= legen en verwijderen ================= */
    async waitForIdleSync() {
      if (!this.sync) return;
      clearTimeout(this.sync.timer);
      for (let i = 0; i < 50 && this.sync.saving; i++) await new Promise((r) => setTimeout(r, 200));
    },
    openClearDialog() {
      const local = this.backend.kind === 'local';
      const word = 'LEEGMAKEN';
      const inp = h('input', { type: 'text', autocomplete: 'off', placeholder: word, 'aria-label': 'Typ ' + word });
      const status = h('div', { class: 'muted' });
      const body = h(
        'div',
        null,
        h(
          'p',
          null,
          local
            ? 'Alle elementen op het demobord worden gewist.'
            : 'Alle elementen op dit bord worden verwijderd. Ook de volledige wijzigingsgeschiedenis van dit bord wordt van GitHub gewist: de data-branch wordt vervangen door één lege versie. De bordcode blijft geldig.'
        ),
        local ? null : h('p', { class: 'muted' }, 'Collega\'s die het bord open hebben, zien het binnen ongeveer 10 seconden leeg worden.'),
        h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn sm', onclick: () => this.downloadBackup() }, U.icon('download', 16), 'Eerst een back-up downloaden')),
        h('label', { class: 'field' }, h('span', null, `Typ ${word} om te bevestigen`), inp),
        status
      );
      const m = U.modal({
        title: 'Bord leegmaken',
        width: 520,
        body,
        buttons: [
          { label: 'Annuleren', onClick: (mm) => mm.close() },
          {
            label: 'Bord leegmaken',
            kind: 'danger',
            id: 'btn-do-clear',
            disabled: true,
            onClick: async (mm) => {
              mm.setBusy(true);
              status.textContent = 'Bezig met leegmaken…';
              try {
                await this.waitForIdleSync();
                const st = WB.emptyState(this.model.state.title);
                st.savedBy = this.name;
                st.savedAt = Date.now();
                await this.backend.reset(st);
                this.model.loadState(st);
                this.sync.lastSave = Date.now();
                this.sync.setStatus('saved');
                mm.close();
                U.toast(local ? 'Het demobord is leeggemaakt.' : 'Het bord is leeggemaakt en de geschiedenis is van GitHub gewist.', 'ok', 5000);
              } catch (e) {
                console.error(e);
                status.textContent = '';
                status.append(h('div', { class: 'callout err' }, e.status != null ? WB.github.describeError(e) : e.message));
                mm.setBusy(false);
              }
            },
          },
        ],
      });
      inp.addEventListener('input', () => {
        m.foot.querySelector('#btn-do-clear').disabled = inp.value.trim().toUpperCase() !== word;
      });
    },
    openDeleteDialog() {
      const name = this.backend.name;
      const inp = h('input', { type: 'text', autocomplete: 'off', 'aria-label': 'Naam van het bord' });
      const status = h('div');
      const body = h(
        'div',
        null,
        h('p', null, 'Het bord wordt helemaal opgeheven: de inhoud, de wijzigingsgeschiedenis en de bordcode. Dit kan niet ongedaan worden gemaakt.'),
        h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn sm', onclick: () => this.downloadBackup() }, U.icon('download', 16), 'Eerst een back-up downloaden')),
        h('label', { class: 'field' }, h('span', null, `Typ de naam van het bord om te bevestigen: "${name}"`), inp),
        status
      );
      const m = U.modal({
        title: 'Bord verwijderen',
        width: 520,
        body,
        buttons: [
          { label: 'Annuleren', onClick: (mm) => mm.close() },
          {
            label: 'Definitief verwijderen',
            kind: 'danger',
            id: 'btn-do-delete',
            disabled: true,
            onClick: async (mm) => {
              mm.setBusy(true);
              try {
                await this.waitForIdleSync();
                this.sync.stop();
                await this.backend.destroy();
                window.onbeforeunload = null;
                U.ss.del(SS_SESSION);
                mm.close();
                U.modal({
                  title: 'Bord verwijderd',
                  dismissable: false,
                  body: h('p', null, 'Het bord en de code zijn opgeheven. Het kan ongeveer een minuut duren voordat de bordenlijst op de site is bijgewerkt.'),
                  buttons: [{ label: 'Naar het beginscherm', kind: 'primary', onClick: () => location.reload() }],
                });
              } catch (e) {
                console.error(e);
                status.innerHTML = '';
                status.append(h('div', { class: 'callout err' }, e.status != null ? WB.github.describeError(e) : e.message));
                mm.setBusy(false);
                this.sync.stopped = false;
                this.sync.start();
              }
            },
          },
        ],
      });
      inp.addEventListener('input', () => {
        m.foot.querySelector('#btn-do-delete').disabled = inp.value.trim() !== name;
      });
    },

    /* ================= beheer: nieuw bord / token ================= */
    tokenHelp() {
      return h(
        'details',
        { class: 'help-box' },
        h('summary', null, 'Hoe maak ik een token?'),
        h(
          'ol',
          null,
          h('li', null, 'Ga op GitHub naar ', h('a', { href: 'https://github.com/settings/personal-access-tokens/new', target: '_blank', rel: 'noopener' }, 'Settings → Developer settings → Fine-grained tokens'), '.'),
          h('li', null, 'Kies bij "Resource owner" de eigenaar van de repository (bijv. de organisatie).'),
          h('li', null, 'Kies "Only select repositories" en selecteer alleen deze repository.'),
          h('li', null, 'Zet bij "Repository permissions" ', h('b', null, 'Contents'), ' op ', h('b', null, 'Read and write'), '. Meer is niet nodig.'),
          h('li', null, 'Kies een vervaldatum, maak de token en plak hem hieronder. Na het verlopen vernieuw je hem via "Token vernieuwen".')
        )
      );
    },
    openCreateDialog() {
      const det = S.detectRepo();
      const saved = U.ls.get(LS_REPO, {}) || {};
      const f = {
        owner: h('input', { type: 'text', value: det.owner || saved.owner || '', placeholder: 'bijv. mvgm-organisatie', autocomplete: 'off' }),
        repo: h('input', { type: 'text', value: det.repo || saved.repo || '', placeholder: 'bijv. procesbord', autocomplete: 'off' }),
        branch: h('input', { type: 'text', value: saved.branch || '', placeholder: 'leeg = standaardbranch', autocomplete: 'off' }),
        token: h('input', { type: 'password', placeholder: 'github_pat_…', autocomplete: 'off' }),
        name: h('input', { type: 'text', placeholder: 'bijv. Werkgroep huurderscommunicatie', maxlength: 80 }),
        code: h('input', { type: 'text', value: C.generateCode(), autocomplete: 'off', class: 'mono' }),
        me: h('input', { type: 'text', value: $('login-name').value || U.ls.get(LS_NAME, '') || '' }),
      };
      const strength = h('small', { class: 'muted' });
      const upd = () => {
        const s = C.codeStrength(f.code.value);
        strength.textContent = s === 'sterk' ? 'Sterke code.' : s === 'redelijk' ? 'Redelijke code; langer is veiliger.' : 'Te kort: gebruik minimaal 10 tekens.';
        strength.className = s === 'zwak' ? 'warn-text' : 'muted';
      };
      f.code.addEventListener('input', upd);
      upd();
      const regen = h('button', { type: 'button', class: 'btn sm', onclick: () => { f.code.value = C.generateCode(); upd(); } }, 'Nieuwe code');
      const status = h('div', { class: 'status-line' });
      const field = (label, input, extra) => h('label', { class: 'field' }, h('span', null, label), input, extra || null);
      const body = h(
        'div',
        { class: 'form-grid' },
        h('p', { class: 'muted span2' }, 'Alleen voor de beheerder. De token wordt versleuteld met de bordcode opgeslagen; collega\'s hebben alleen de code nodig.'),
        field('GitHub-eigenaar', f.owner),
        field('Repository', f.repo),
        field('Branch van de site (optioneel)', f.branch),
        field('Je naam', f.me),
        h('div', { class: 'span2' }, field('Fine-grained token (Contents: Read and write)', f.token), this.tokenHelp()),
        h('div', { class: 'span2' }, field('Naam van het bord', f.name)),
        h('div', { class: 'span2' }, h('label', { class: 'field' }, h('span', null, 'Bordcode'), h('div', { class: 'code-row' }, f.code, regen)), strength),
        h('div', { class: 'span2' }, status)
      );
      const m = U.modal({ title: 'Nieuw bord aanmaken', width: 680, body, className: 'wide' });
      m.setButtons([
        { label: 'Annuleren', onClick: (mm) => mm.close() },
        {
          label: 'Bord aanmaken',
          kind: 'primary',
          onClick: async (mm) => {
            const vals = Object.fromEntries(Object.entries(f).map(([k, i]) => [k, i.value.trim()]));
            status.innerHTML = '';
            const fail = (msg) => status.append(h('div', { class: 'callout err' }, msg));
            if (!vals.owner || !vals.repo) return fail('Vul de GitHub-eigenaar en de repository in.');
            if (!vals.token) return fail('Vul de token in.');
            if (!vals.name) return fail('Geef het bord een naam.');
            if (!vals.me) return fail('Vul je naam in.');
            if (C.normalizeCode(vals.code).length < 10) return fail('De bordcode moet minimaal 10 letters of cijfers hebben.');
            U.ls.set(LS_REPO, { owner: vals.owner, repo: vals.repo, branch: vals.branch });
            mm.setBusy(true);
            const prog = h('div', { class: 'muted' }, 'Bezig…');
            status.append(prog);
            try {
              const backend = await S.createBoard(
                { owner: vals.owner, repo: vals.repo, siteBranch: vals.branch, token: vals.token, name: vals.name, code: vals.code, createdBy: vals.me },
                (t) => (prog.textContent = t)
              );
              f.token.value = '';
              mm.close();
              this.showCreated(backend, vals);
            } catch (e) {
              console.error(e);
              status.innerHTML = '';
              fail(e.status != null ? WB.github.describeError(e) : e.message);
              mm.setBusy(false);
            }
          },
        },
      ]);
    },
    showCreated(backend, vals) {
      const codeBox = h('div', { class: 'big-code' }, vals.code);
      U.modal({
        title: 'Bord aangemaakt',
        width: 520,
        dismissable: false,
        body: h(
          'div',
          null,
          h('p', null, `Het bord "${vals.name}" staat klaar. Deel deze code met je collega's:`),
          codeBox,
          h('p', { class: 'muted' }, 'Bewaar de code goed: zonder code is het bord niet te openen, ook niet door de beheerder. Collega\'s kunnen het bord over ongeveer een minuut openen (GitHub Pages moet de bordenlijst nog bijwerken).')
        ),
        buttons: [
          { label: 'Kopieer code', onClick: async (m, b) => { b.textContent = (await U.copyText(vals.code)) ? 'Gekopieerd ✓' : 'Mislukt'; } },
          { spacer: true },
          {
            label: 'Bord openen',
            kind: 'primary',
            onClick: async (m) => {
              m.close();
              $('login-name').value = vals.me;
              await this.openBoard(backend, { code: vals.code, name: vals.me });
            },
          },
        ],
      });
    },
    openTokenDialog() {
      const code = h('input', { type: 'password', autocomplete: 'off', value: $('login-code').value || '' });
      const token = h('input', { type: 'password', placeholder: 'github_pat_…', autocomplete: 'off' });
      const status = h('div', { class: 'status-line' });
      const body = h(
        'div',
        null,
        h('p', { class: 'muted' }, 'Is de GitHub-token verlopen of ingetrokken? Vul de bordcode en een nieuwe token in. Doe dit per bord.'),
        h('label', { class: 'field' }, h('span', null, 'Bordcode'), code),
        h('label', { class: 'field' }, h('span', null, 'Nieuwe fine-grained token'), token),
        this.tokenHelp(),
        status
      );
      U.modal({
        title: 'Token vernieuwen',
        width: 560,
        body,
        buttons: [
          { label: 'Annuleren', onClick: (m) => m.close() },
          {
            label: 'Token vervangen',
            kind: 'primary',
            onClick: async (m) => {
              status.innerHTML = '';
              if (!code.value.trim() || !token.value.trim()) {
                status.append(h('div', { class: 'callout err' }, 'Vul de bordcode en de nieuwe token in.'));
                return;
              }
              m.setBusy(true);
              const prog = h('div', { class: 'muted' }, 'Bezig…');
              status.append(prog);
              try {
                const name = await S.replaceToken({ code: code.value, token: token.value.trim() }, (t) => (prog.textContent = t));
                m.close();
                U.toast(`Token vervangen voor "${name}". Trek de oude token in op GitHub.`, 'ok', 7000);
              } catch (e) {
                console.error(e);
                status.innerHTML = '';
                status.append(h('div', { class: 'callout err' }, e.status != null ? WB.github.describeError(e) : e.message));
                m.setBusy(false);
              }
            },
          },
        ],
      });
    },

    /* ================= hulp ================= */
    openShortcuts() {
      const rows = [
        ['V / H', 'Selecteren / verschuiven'],
        ['N / T', 'Notitie / tekst'],
        ['O / R / D / E', 'Start / processtap / beslissing / einde'],
        ['L', 'Verbinding'],
        ['F', 'Swimlane'],
        ['Dubbelklik', 'Tekst bewerken, of notitie op lege plek'],
        ['Enter', 'Geselecteerd element bewerken'],
        ['Tab / Shift+Tab', 'Volgende stap rechts / onder, al verbonden'],
        ['Esc', 'Stoppen met bewerken of gereedschap'],
        ['Ctrl+Z / Ctrl+Y', 'Ongedaan maken / opnieuw'],
        ['Ctrl+C / Ctrl+V / Ctrl+D', 'Kopiëren / plakken / dupliceren'],
        ['Delete', 'Verwijderen'],
        ['Pijltjes (Shift)', 'Verplaatsen per 1 (10) pixels'],
        ['Spatie + slepen', 'Bord verschuiven'],
        ['Ctrl + scroll', 'Zoomen'],
        ['Shift+1 / Shift+2', 'Alles / selectie in beeld'],
        ['Ctrl+S', 'Nu opslaan'],
        ['Alt tijdens slepen', 'Uitlijnhulp uitzetten'],
      ];
      U.modal({
        title: 'Sneltoetsen',
        width: 520,
        body: h('table', { class: 'kbd-table' }, rows.map(([k, d]) => h('tr', null, h('td', null, h('kbd', null, k)), h('td', null, d)))),
        buttons: [{ label: 'Sluiten', kind: 'primary', onClick: (m) => m.close() }],
      });
    },
    openHelp() {
      U.modal({
        title: 'Zo werkt het procesbord',
        width: 600,
        body: h(
          'div',
          { class: 'help' },
          h('h3', null, 'Samen werken'),
          h('p', null, 'Wijzigingen worden automatisch gebundeld opgeslagen (ongeveer elke 20 seconden) en collega\'s zien ze binnen ongeveer 10 seconden daarna. Werken twee mensen tegelijk aan hetzelfde element, dan wint de laatste wijziging.'),
          h('h3', null, 'Een proces tekenen'),
          h('ul', null,
            h('li', null, 'Zet swimlanes neer voor de rollen of afdelingen (F).'),
            h('li', null, 'Kies Start (O), plaats hem en typ de tekst. Druk op Tab voor de volgende, al verbonden stap.'),
            h('li', null, 'Beweeg over een vorm en sleep vanaf een blauw punt naar een andere vorm om te verbinden. Laat je los op een lege plek, dan komt er een nieuwe stap.'),
            h('li', null, 'Dubbelklik op een verbinding om er een label op te zetten, bijv. "Ja" of "Nee".')
          ),
          h('h3', null, 'Met AI'),
          h('p', null, 'Kies AI → AI-prompt maken. Plak de prompt in de AI-tool die binnen MVGM is toegestaan en plak het antwoord terug via AI → AI-resultaat inladen. Zet geen persoonsgegevens in de prompt.'),
          h('h3', null, 'Privacy'),
          h('p', null, 'De inhoud wordt in de browser versleuteld met de bordcode voordat hij naar GitHub gaat. Zonder code is de inhoud niet leesbaar.')
        ),
        buttons: [{ label: 'Sluiten', kind: 'primary', onClick: (m) => m.close() }],
      });
    },
  };

  WB.App = App;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => App.init());
  else App.init();
})();
