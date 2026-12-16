/* MVGM Procesbord – AI-prompttemplates, inlezen van AI-antwoorden en automatische layout */
(function () {
  'use strict';
  const WB = (window.WB = window.WB || {});
  const U = WB.util;
  const G = WB.shapes;
  const AI = (WB.ai = {});

  AI.FORMAT = 'mvgm-procesbord/v1';
  AI.TYPES = ['start', 'stap', 'beslissing', 'document', 'data', 'systeem', 'einde', 'notitie', 'tekst'];
  const KIND_TO_TYPE = { start: 'start', end: 'einde', step: 'stap', decision: 'beslissing', document: 'document', data: 'data', system: 'systeem', ellipse: 'stap' };
  const TYPE_TO_KIND = { start: 'start', einde: 'end', stap: 'step', beslissing: 'decision', document: 'document', data: 'data', systeem: 'system' };
  const TYPE_SYNONYMS = {
    start: 'start', begin: 'start', trigger: 'start', startpunt: 'start',
    stap: 'stap', processtap: 'stap', proces: 'stap', actie: 'stap', activiteit: 'stap', taak: 'stap', step: 'stap', task: 'stap', activity: 'stap', process: 'stap',
    beslissing: 'beslissing', besluit: 'beslissing', keuze: 'beslissing', vraag: 'beslissing', controle: 'beslissing', decision: 'beslissing', gateway: 'beslissing',
    document: 'document', doc: 'document', formulier: 'document', brief: 'document', rapport: 'document',
    data: 'data', invoer: 'data', uitvoer: 'data', input: 'data', output: 'data', gegevens: 'data',
    systeem: 'systeem', applicatie: 'systeem', database: 'systeem', system: 'systeem', app: 'systeem',
    einde: 'einde', eind: 'einde', eindpunt: 'einde', end: 'einde', stop: 'einde', resultaat: 'einde',
    notitie: 'notitie', note: 'notitie', opmerking: 'notitie', knelpunt: 'notitie', idee: 'notitie', sticky: 'notitie', postit: 'notitie', aanname: 'notitie',
    tekst: 'tekst', text: 'tekst', titel: 'tekst', kop: 'tekst',
  };
  const SIZES = { start: [160, 66], einde: [160, 66], stap: [190, 88], beslissing: [176, 112], document: [180, 96], data: [190, 84], systeem: [150, 106], notitie: [170, 150], tekst: [240, 44] };

  /* ================= huidig bord → AI-formaat ================= */
  AI.exportBoard = function (model) {
    const all = model.all();
    const frames = all.filter((e) => e.type === 'frame').sort((a, b) => a.y - b.y || a.x - b.x);
    const nodes = all.filter((e) => e.type === 'shape' || e.type === 'sticky' || e.type === 'text');
    const laneOf = (n) => {
      const c = G.center(n);
      let best = null;
      for (const f of frames) if (G.rectContains(f, c) && (!best || f.w * f.h < best.w * best.h)) best = f;
      return best;
    };
    const steps = nodes.filter((n) => n.type === 'shape');
    const nearestStep = (n) => {
      const c = G.center(n);
      let best = null;
      let bd = 450;
      for (const s of steps) {
        const d = Math.hypot(G.center(s).x - c.x, G.center(s).y - c.y);
        if (d < bd) {
          bd = d;
          best = s;
        }
      }
      return best;
    };
    const sorted = [...nodes].sort((a, b) => a.x - b.x || a.y - b.y);
    const stappen = sorted.map((n) => {
      const o = { id: n.id };
      if (n.type === 'sticky') o.type = 'notitie';
      else if (n.type === 'text') o.type = 'tekst';
      else o.type = KIND_TO_TYPE[n.kind] || 'stap';
      o.tekst = n.text || '';
      const lane = laneOf(n);
      if (lane && n.type !== 'sticky') o.lane = lane.id;
      const def = n.type === 'sticky' ? null : n.type === 'shape' ? (G.KINDS[n.kind] || {}).color : 'dark';
      if (n.type === 'sticky') {
        o.kleur = G.color(n.color).nl;
        const near = nearestStep(n);
        if (near) o.bij = near.id;
      } else if (n.color && n.color !== def) o.kleur = G.color(n.color).nl;
      return o;
    });
    const ids = new Set(nodes.map((n) => n.id));
    const verbindingen = all
      .filter((e) => e.type === 'connector' && e.from && e.to && ids.has(e.from.id) && ids.has(e.to.id))
      .map((c) => {
        const o = { van: c.from.id, naar: c.to.id };
        if (c.label) o.label = c.label;
        return o;
      });
    return { formaat: AI.FORMAT, titel: model.state.title || '', lanes: frames.map((f) => ({ id: f.id, naam: f.text || '' })), stappen, verbindingen };
  };

  /* ================= AI-antwoord inlezen ================= */
  function balanced(t, start) {
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let i = start; i < t.length; i++) {
      const ch = t[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) return t.slice(start, i + 1);
      }
    }
    return t.slice(start);
  }
  function lenientParse(s) {
    try {
      return JSON.parse(s);
    } catch (e1) {
      const fixed = s
        .replace(/[“”„‟″]/g, '"')
        .replace(/^\s*\/\/.*$/gm, '')
        .replace(/,\s*([}\]])/g, '$1');
      return JSON.parse(fixed);
    }
  }

  AI.parse = function (text) {
    if (!text || !String(text).trim()) throw new Error('Er is nog geen tekst geplakt.');
    const t = String(text).replace(/^﻿/, '');
    const candidates = [];
    const fence = /```[a-zA-Z]*\s*\n?([\s\S]*?)```/g;
    let m;
    while ((m = fence.exec(t))) if (m[1].includes('{')) candidates.push(m[1].trim());
    const first = t.indexOf('{');
    if (first >= 0) candidates.push(balanced(t, first));
    let lastErr = null;
    for (const c of candidates) {
      try {
        const obj = lenientParse(c);
        if (obj && typeof obj === 'object') return AI.normalize(obj);
      } catch (e) {
        lastErr = e;
      }
    }
    if (lastErr && lastErr.userMessage) throw lastErr;
    throw new Error(
      'Het AI-antwoord bevat geen geldige JSON. Vraag de AI: "Geef alleen het JSON-codeblok volgens het afgesproken formaat." ' + (lastErr ? '(Details: ' + lastErr.message + ')' : '')
    );
  };

  const pick = (o, ...keys) => {
    for (const k of keys) if (o && o[k] != null && o[k] !== '') return o[k];
    return undefined;
  };

  AI.normalize = function (obj) {
    const warnings = [];
    if (Array.isArray(obj)) obj = { stappen: obj };
    const rawSteps = pick(obj, 'stappen', 'steps', 'nodes', 'elementen', 'elements');
    if (!Array.isArray(rawSteps) || !rawSteps.length) {
      const e = new Error('In het AI-antwoord staan geen "stappen". Controleer of je het hele JSON-blok hebt gekopieerd.');
      e.userMessage = true;
      throw e;
    }
    const rawLanes = pick(obj, 'lanes', 'swimlanes', 'rollen', 'zwembanen') || [];
    const rawConns = pick(obj, 'verbindingen', 'connections', 'edges', 'links', 'pijlen', 'flows') || [];
    const lanes = [];
    const laneIds = new Set();
    const laneByName = new Map();
    (Array.isArray(rawLanes) ? rawLanes : []).forEach((l, i) => {
      if (typeof l === 'string') l = { naam: l };
      let id = String(pick(l, 'id') ?? 'L' + (i + 1));
      while (laneIds.has(id)) id += '_';
      const naam = String(pick(l, 'naam', 'name', 'titel', 'title', 'rol', 'role') ?? id).trim();
      laneIds.add(id);
      lanes.push({ id, naam });
      laneByName.set(naam.toLowerCase(), id);
    });
    const resolveLane = (v) => {
      if (v == null || v === '') return null;
      v = String(v).trim();
      if (laneIds.has(v)) return v;
      const byName = laneByName.get(v.toLowerCase());
      if (byName) return byName;
      const id = 'L_' + U.slug(v);
      if (!laneIds.has(id)) {
        lanes.push({ id, naam: v });
        laneIds.add(id);
        laneByName.set(v.toLowerCase(), id);
      }
      return id;
    };
    const ids = new Set();
    const stappen = [];
    rawSteps.forEach((st, i) => {
      if (typeof st === 'string') st = { tekst: st };
      if (!st || typeof st !== 'object') return;
      let id = String(pick(st, 'id') ?? 's' + (i + 1));
      if (ids.has(id)) {
        let k = 2;
        while (ids.has(id + '_' + k)) k++;
        warnings.push(`Dubbele id "${id}" hernoemd naar "${id}_${k}".`);
        id = id + '_' + k;
      }
      ids.add(id);
      const rawType = String(pick(st, 'type', 'soort', 'kind', 'vorm') ?? 'stap')
        .trim()
        .toLowerCase()
        .replace(/[^a-z]/g, '');
      let type = TYPE_SYNONYMS[rawType];
      if (!type) {
        warnings.push(`Onbekend type "${rawType}" bij ${id}; behandeld als "stap".`);
        type = 'stap';
      }
      const o = { id, type, tekst: String(pick(st, 'tekst', 'text', 'label', 'naam', 'name', 'titel', 'omschrijving') ?? '').trim() };
      const lane = resolveLane(pick(st, 'lane', 'rol', 'swimlane', 'role', 'afdeling'));
      if (lane) o.lane = lane;
      const kleur = pick(st, 'kleur', 'color', 'colour');
      if (kleur) {
        const c = G.colorFromName(kleur);
        if (c) o.kleur = c;
        else warnings.push(`Onbekende kleur "${kleur}" bij ${id} genegeerd.`);
      }
      const bij = pick(st, 'bij', 'at', 'koppeling', 'gekoppeld_aan', 'attachedTo', 'stap');
      if (bij != null && typeof bij !== 'object') o.bij = String(bij);
      stappen.push(o);
    });
    for (const st of stappen) {
      if (st.bij && !ids.has(st.bij)) {
        warnings.push(`Notitie ${st.id} verwijst naar onbekende stap "${st.bij}".`);
        delete st.bij;
      }
    }
    const verbindingen = [];
    const seen = new Set();
    (Array.isArray(rawConns) ? rawConns : []).forEach((c) => {
      if (!c || typeof c !== 'object') return;
      const van = String(pick(c, 'van', 'from', 'source', 'bron') ?? '');
      const naar = String(pick(c, 'naar', 'to', 'target', 'doel') ?? '');
      if (!ids.has(van) || !ids.has(naar)) {
        warnings.push(`Verbinding ${van || '?'} → ${naar || '?'} overgeslagen: onbekende stap.`);
        return;
      }
      if (van === naar) return;
      const label = pick(c, 'label', 'tekst', 'text', 'voorwaarde', 'condition');
      const key = van + '>' + naar + '>' + (label || '');
      if (seen.has(key)) return;
      seen.add(key);
      const o = { van, naar };
      if (label) o.label = String(label);
      verbindingen.push(o);
    });
    return { titel: String(pick(obj, 'titel', 'title', 'naam', 'name') ?? '').trim(), lanes, stappen, verbindingen, warnings };
  };

  /* ================= automatische layout ================= */
  AI.layout = function (data) {
    const flow = data.stappen.filter((s) => s.type !== 'notitie');
    const notes = data.stappen.filter((s) => s.type === 'notitie');
    const index = new Map(flow.map((s, i) => [s.id, i]));
    const edges = data.verbindingen.filter((c) => index.has(c.van) && index.has(c.naar));
    const out = new Map(flow.map((s) => [s.id, []]));
    const incoming = new Map(flow.map((s) => [s.id, 0]));
    for (const c of edges) {
      out.get(c.van).push(c.naar);
      incoming.set(c.naar, incoming.get(c.naar) + 1);
    }
    // terugkoppelingen (lussen) herkennen met diepte-eerst zoeken
    const state = new Map();
    const back = new Set();
    const order = [...flow].sort((a, b) => {
      const ra = a.type === 'start' ? 0 : incoming.get(a.id) === 0 ? 1 : 2;
      const rb = b.type === 'start' ? 0 : incoming.get(b.id) === 0 ? 1 : 2;
      return ra - rb || index.get(a.id) - index.get(b.id);
    });
    const dfs = (u) => {
      state.set(u, 1);
      for (const v of out.get(u)) {
        if (state.get(v) === 1) back.add(u + '>' + v);
        else if (!state.get(v)) dfs(v);
      }
      state.set(u, 2);
    };
    for (const s of order) if (!state.get(s.id)) dfs(s.id);
    // kolom (rang) = langste pad vanaf het begin
    const fwd = edges.filter((c) => !back.has(c.van + '>' + c.naar));
    const indeg = new Map(flow.map((s) => [s.id, 0]));
    const fout = new Map(flow.map((s) => [s.id, []]));
    for (const c of fwd) {
      indeg.set(c.naar, indeg.get(c.naar) + 1);
      fout.get(c.van).push(c.naar);
    }
    const rank = new Map(flow.map((s) => [s.id, 0]));
    const queue = flow.filter((s) => indeg.get(s.id) === 0).map((s) => s.id);
    while (queue.length) {
      const u = queue.shift();
      for (const v of fout.get(u)) {
        rank.set(v, Math.max(rank.get(v), rank.get(u) + 1));
        indeg.set(v, indeg.get(v) - 1);
        if (indeg.get(v) === 0) queue.push(v);
      }
    }
    // losse stappen zonder verbindingen achter elkaar zetten
    const connected = new Set();
    for (const c of edges) {
      connected.add(c.van);
      connected.add(c.naar);
    }
    let prev = -1;
    for (const s of flow) {
      if (!connected.has(s.id)) rank.set(s.id, prev + 1);
      prev = rank.get(s.id);
    }
    // lanes
    const hasLanes = data.lanes.length > 0 || flow.some((s) => s.lane);
    const lanes = data.lanes.map((l) => ({ ...l }));
    if (hasLanes && flow.some((s) => !s.lane || !lanes.find((l) => l.id === s.lane))) {
      if (!lanes.find((l) => l.id === '__overig')) lanes.push({ id: '__overig', naam: 'Overig' });
    }
    const laneOf = (s) => (hasLanes ? (lanes.find((l) => l.id === s.lane) ? s.lane : '__overig') : '__geen');
    const laneList = hasLanes ? lanes : [{ id: '__geen', naam: '' }];
    const usedLanes = laneList.filter((l) => l.id !== '__overig' || flow.some((s) => laneOf(s) === '__overig'));
    const cells = new Map();
    for (const s of flow) {
      const key = laneOf(s) + '|' + rank.get(s.id);
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push(s);
    }
    const maxRank = Math.max(0, ...flow.map((s) => rank.get(s.id)));
    const COL_W = 290;
    const ROW_H = 150;
    const HEADER = 48;
    const PAD_Y = 34;
    const x0 = hasLanes ? HEADER + 50 : 0;
    const nodes = new Map();
    const laneRects = [];
    let y = 0;
    for (const lane of usedLanes) {
      let rows = 1;
      for (let r = 0; r <= maxRank; r++) rows = Math.max(rows, (cells.get(lane.id + '|' + r) || []).length);
      const laneH = rows * ROW_H + PAD_Y * 2 - 20;
      for (let r = 0; r <= maxRank; r++) {
        const list = cells.get(lane.id + '|' + r) || [];
        list.forEach((s, k) => {
          const [w, hh] = SIZES[s.type] || SIZES.stap;
          const cx = x0 + r * COL_W + 100;
          const cy = y + laneH / 2 + (k - (list.length - 1) / 2) * ROW_H;
          nodes.set(s.id, { x: Math.round(cx - w / 2), y: Math.round(cy - hh / 2), w, h: hh });
        });
      }
      laneRects.push({ id: lane.id, naam: lane.naam, x: 0, y, w: x0 + (maxRank + 1) * COL_W + 30, h: laneH });
      y += laneH;
    }
    // notities onder de lanes, in de kolom van de stap waar ze bij horen
    const notesY = y + 50;
    const perCol = new Map();
    let extraCol = maxRank + 1;
    for (const n of notes) {
      const [w, hh] = SIZES.notitie;
      const col = n.bij && rank.has(n.bij) ? rank.get(n.bij) : extraCol++;
      const k = perCol.get(col) || 0;
      perCol.set(col, k + 1);
      nodes.set(n.id, { x: Math.round(x0 + col * COL_W + 100 - w / 2), y: Math.round(notesY + k * (hh + 20)), w, h: hh });
    }
    if (!hasLanes) laneRects.length = 0;
    // aansluitpunten van de verbindingen
    const laneY = new Map(laneRects.map((l) => [l.id, l]));
    const sides = new Map();
    const byFrom = new Map();
    for (const c of edges) {
      if (!byFrom.has(c.van)) byFrom.set(c.van, []);
      byFrom.get(c.van).push(c);
    }
    for (const c of edges) {
      const a = nodes.get(c.van);
      const b = nodes.get(c.naar);
      const ru = rank.get(c.van);
      const rv = rank.get(c.naar);
      const sameLane = laneOf(flow[index.get(c.van)]) === laneOf(flow[index.get(c.naar)]);
      let from = 'auto';
      let to = 'auto';
      if (back.has(c.van + '>' + c.naar) || rv <= ru) {
        if (sameLane) {
          from = 'b';
          to = 'b';
        }
      } else {
        from = 'r';
        to = 'l';
        const src = flow[index.get(c.van)];
        const siblings = (byFrom.get(c.van) || []).filter((x) => !back.has(x.van + '>' + x.naar) && rank.get(x.naar) > ru);
        if (src.type === 'beslissing' && siblings.length > 1) {
          const ac = a.y + a.h / 2;
          const best = siblings.reduce((m, x) => {
            const d = Math.abs(nodes.get(x.naar).y + nodes.get(x.naar).h / 2 - ac);
            return d < m.d ? { d, c: x } : m;
          }, { d: Infinity, c: null });
          if (best.c !== c) {
            const bc = b.y + b.h / 2;
            const down = bc > ac;
            // alleen via onder/boven als daar geen andere vorm in de weg staat
            const cx = a.x + a.w / 2;
            const y1 = down ? a.y + a.h : bc;
            const y2 = down ? bc : a.y;
            let blocked = false;
            for (const r of nodes.values()) {
              if (r === a || r === b) continue;
              if (cx > r.x - 12 && cx < r.x + r.w + 12 && r.y + r.h > y1 && r.y < y2) blocked = true;
            }
            if (!blocked) from = down ? 'b' : 't';
          }
        }
      }
      sides.set(c, { from, to });
    }
    void laneY;
    return { lanes: laneRects, nodes, sides };
  };

  /* ================= plan maken: wat verandert er op het bord ================= */
  function makeNode(s, rect, id, z) {
    const base = { id, x: rect.x, y: rect.y, w: rect.w, h: rect.h, text: s.tekst || '', z };
    if (s.type === 'notitie') return { ...base, type: 'sticky', color: s.kleur || 'yellow', fs: 0 };
    if (s.type === 'tekst') return { ...base, type: 'text', color: s.kleur || 'dark', fs: 20 };
    const kind = TYPE_TO_KIND[s.type] || 'step';
    return { ...base, type: 'shape', kind, color: s.kleur || G.KINDS[kind].color, fs: 0 };
  }
  function makeConn(fromId, toId, sides, label, z) {
    return {
      id: U.uid(),
      type: 'connector',
      from: { id: fromId, side: (sides && sides.from) || 'auto' },
      to: { id: toId, side: (sides && sides.to) || 'auto' },
      route: 'elbow',
      arrow: 'end',
      color: 'dark',
      label: label || '',
      z,
    };
  }
  const isNodeEl = (e) => e.type === 'shape' || e.type === 'sticky' || e.type === 'text';

  function contentBounds(els) {
    if (!els.length) return null;
    let x1 = Infinity;
    let y1 = Infinity;
    let x2 = -Infinity;
    let y2 = -Infinity;
    for (const e of els) {
      if (e.type === 'connector') continue;
      x1 = Math.min(x1, e.x);
      y1 = Math.min(y1, e.y);
      x2 = Math.max(x2, e.x + e.w);
      y2 = Math.max(y2, e.y + e.h);
    }
    return x1 === Infinity ? null : { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
  }

  // Bepaalt welke modus logisch is als standaard
  AI.suggestMode = function (model, data) {
    if (model.isEmpty()) return 'replace';
    const existing = data.stappen.filter((s) => model.get(s.id)).length;
    return existing >= Math.max(1, data.stappen.length * 0.3) ? 'update' : 'add';
  };

  AI.plan = function (model, data, mode, opts = {}) {
    const now = model.all();
    const byId = new Map(now.map((e) => [e.id, e]));
    const upsert = [];
    const remove = [];
    let z = model.nextZ();
    const summary = { nieuw: 0, gewijzigd: 0, verwijderd: 0, lanes: 0, verbindingen: 0 };

    if (mode === 'replace' || mode === 'add') {
      const L = AI.layout(data);
      const b = contentBounds(now);
      let ox = 0;
      let oy = 0;
      if (mode === 'add' && b) {
        ox = Math.round(b.x + b.w + 260);
        oy = Math.round(b.y);
      } else if (mode === 'replace') {
        for (const e of now) remove.push(e.id);
        summary.verwijderd = now.filter((e) => e.type !== 'connector').length;
        if (b) {
          ox = Math.round(b.x);
          oy = Math.round(b.y);
        }
      }
      const idMap = new Map();
      L.lanes.forEach((ln, i) => {
        const id = U.uid();
        idMap.set(ln.id, id);
        upsert.push({ id, type: 'frame', style: 'lane', text: ln.naam, color: G.LANE_COLORS[i % G.LANE_COLORS.length], x: ln.x + ox, y: ln.y + oy, w: ln.w, h: ln.h, z: z++ });
        summary.lanes++;
      });
      for (const s of data.stappen) {
        const r = L.nodes.get(s.id);
        if (!r) continue;
        const id = U.uid();
        idMap.set(s.id, id);
        upsert.push(makeNode(s, { x: r.x + ox, y: r.y + oy, w: r.w, h: r.h }, id, z++));
        summary.nieuw++;
      }
      for (const c of data.verbindingen) {
        if (!idMap.has(c.van) || !idMap.has(c.naar)) continue;
        upsert.push(makeConn(idMap.get(c.van), idMap.get(c.naar), L.sides.get(c), c.label, z++));
        summary.verbindingen++;
      }
      return { upsert, remove, summary };
    }

    /* ---- bijwerken met behoud van posities ---- */
    const frames = now.filter((e) => e.type === 'frame');
    const nodes = now.filter(isNodeEl);
    const conns = now.filter((e) => e.type === 'connector');
    const b0 = contentBounds(now);
    const changed = new Map();
    const touch = (el) => changed.set(el.id, el);
    const laneMap = new Map();
    const matchedFrames = new Set();
    let laneBottom = frames.length ? Math.max(...frames.map((f) => f.y + f.h)) : b0 ? b0.y + b0.h + 80 : 0;
    const laneX = frames.length ? Math.min(...frames.map((f) => f.x)) : b0 ? b0.x - 110 : 0;
    const laneW = frames.length ? Math.max(...frames.map((f) => f.w)) : b0 ? b0.w + 200 : 1600;
    data.lanes.forEach((ln) => {
      let f = byId.get(ln.id);
      if (!f || f.type !== 'frame') f = frames.find((fr) => !matchedFrames.has(fr.id) && (fr.text || '').trim().toLowerCase() === ln.naam.trim().toLowerCase());
      if (f) {
        matchedFrames.add(f.id);
        const n = U.clone(f);
        if ((n.text || '') !== ln.naam) {
          n.text = ln.naam;
          touch(n);
          summary.gewijzigd++;
        }
        laneMap.set(ln.id, n);
      } else {
        const n = { id: U.uid(), type: 'frame', style: 'lane', text: ln.naam, color: G.LANE_COLORS[(frames.length + summary.lanes) % G.LANE_COLORS.length], x: laneX, y: laneBottom, w: laneW, h: 200, z: z++ };
        laneBottom += 200;
        laneMap.set(ln.id, n);
        touch(n);
        summary.lanes++;
      }
    });
    const nodeMap = new Map();
    const fresh = [];
    for (const s of data.stappen) {
      const ex = byId.get(s.id);
      if (ex && isNodeEl(ex)) {
        const n = U.clone(ex);
        let ch = false;
        const curType = n.type === 'sticky' ? 'notitie' : n.type === 'text' ? 'tekst' : KIND_TO_TYPE[n.kind] || 'stap';
        if (curType !== s.type) {
          const t = makeNode(s, n, n.id, n.z);
          Object.assign(n, { type: t.type, kind: t.kind, color: t.color, fs: t.fs });
          if (t.type !== 'shape') delete n.kind;
          ch = true;
        }
        if ((n.text || '') !== s.tekst) {
          n.text = s.tekst;
          ch = true;
        }
        if (s.kleur && n.color !== s.kleur) {
          n.color = s.kleur;
          ch = true;
        }
        if (s.lane && laneMap.has(s.lane) && s.type !== 'notitie') {
          const f = laneMap.get(s.lane);
          const cy = n.y + n.h / 2;
          if (cy < f.y || cy > f.y + f.h) {
            n.y = Math.round(f.y + f.h / 2 - n.h / 2);
            ch = true;
          }
        }
        nodeMap.set(s.id, n);
        if (ch) {
          touch(n);
          summary.gewijzigd++;
        }
      } else fresh.push(s);
    }
    // nieuwe elementen plaatsen naast hun voorganger
    const occupied = [...nodeMap.values()];
    for (const e of nodes) if (!nodeMap.has(e.id)) occupied.push(e);
    let rightEdge = b0 ? b0.x + b0.w : 0;
    const placed = new Set();
    let progress = true;
    const queue = [...fresh];
    const preds = (s) => data.verbindingen.filter((c) => c.naar === s.id && nodeMap.has(c.van)).map((c) => nodeMap.get(c.van));
    const succs = (s) => data.verbindingen.filter((c) => c.van === s.id && nodeMap.has(c.naar)).map((c) => nodeMap.get(c.naar));
    while (queue.length) {
      let idx = progress ? queue.findIndex((s) => preds(s).length || (s.type === 'notitie' && s.bij && nodeMap.has(s.bij))) : 0;
      if (idx < 0) {
        progress = false;
        idx = 0;
      }
      const s = queue.splice(idx, 1)[0];
      const [w, hh] = SIZES[s.type] || SIZES.stap;
      const lane = s.lane && laneMap.get(s.lane);
      let cx;
      let cy;
      let dir = 'down';
      const p = preds(s)[0];
      const q = succs(s)[0];
      if (s.type === 'notitie' && s.bij && nodeMap.has(s.bij)) {
        const t = nodeMap.get(s.bij);
        cx = t.x + t.w / 2 + 30;
        cy = t.y - hh / 2 - 40;
        dir = 'up';
      } else if (p) {
        cx = p.x + p.w + 90 + w / 2;
        cy = lane ? lane.y + lane.h / 2 : p.y + p.h / 2;
      } else if (q) {
        cx = q.x - 90 - w / 2;
        cy = lane ? lane.y + lane.h / 2 : q.y + q.h / 2;
      } else {
        cx = rightEdge + 160 + w / 2;
        cy = lane ? lane.y + lane.h / 2 : (b0 ? b0.y : 0) + hh / 2;
        rightEdge += w + 60;
      }
      const r = { x: Math.round(cx - w / 2), y: Math.round(cy - hh / 2), w, h: hh };
      let guard = 0;
      while (occupied.some((o) => G.rectsOverlap(r, o, 16)) && guard++ < 40) {
        if (dir === 'up') r.x += w + 24;
        else r.y += hh + 24;
      }
      const n = makeNode(s, r, U.uid(), z++);
      nodeMap.set(s.id, n);
      occupied.push(n);
      placed.add(n.id);
      touch(n);
      summary.nieuw++;
      if (r.x + r.w > rightEdge) rightEdge = r.x + r.w;
    }
    // verbindingen
    const keep = new Set();
    for (const c of data.verbindingen) {
      const a = nodeMap.get(c.van);
      const bb = nodeMap.get(c.naar);
      if (!a || !bb) continue;
      const ex = conns.find((k) => !keep.has(k.id) && k.from && k.to && k.from.id === a.id && k.to.id === bb.id);
      if (ex) {
        keep.add(ex.id);
        if ((ex.label || '') !== (c.label || '')) {
          const n = U.clone(ex);
          n.label = c.label || '';
          touch(n);
        }
      } else {
        const n = makeConn(a.id, bb.id, null, c.label, z++);
        keep.add(n.id);
        touch(n);
        summary.verbindingen++;
      }
    }
    if (opts.removeMissing) {
      const aiIds = new Set(data.stappen.map((s) => s.id));
      const removedNodes = new Set();
      for (const n of nodes) {
        if (!aiIds.has(n.id)) {
          remove.push(n.id);
          removedNodes.add(n.id);
          summary.verwijderd++;
        }
      }
      for (const k of conns) {
        if (keep.has(k.id)) continue;
        const attachedRemoved = (k.from && removedNodes.has(k.from.id)) || (k.to && removedNodes.has(k.to.id));
        const betweenNodes = k.from && k.to && k.from.id && k.to.id;
        if (attachedRemoved || betweenNodes) remove.push(k.id);
      }
      if (data.lanes.length) {
        for (const f of frames) {
          if (!matchedFrames.has(f.id)) {
            remove.push(f.id);
            summary.verwijderd++;
          }
        }
      }
    }
    // lanes zo breed maken dat alles erin past
    const lanesNow = [...laneMap.values()];
    if (lanesNow.length) {
      const removedSet = new Set(remove);
      let maxRight = 0;
      const allNodes = [...nodeMap.values(), ...nodes.filter((n) => !nodeMap.has(n.id) && !removedSet.has(n.id))];
      for (const n of allNodes) if (lanesNow.some((f) => G.rectContains(f, G.center(n)) || n.x + n.w > f.x)) maxRight = Math.max(maxRight, n.x + n.w);
      for (const f of lanesNow) {
        const need = Math.round(maxRight + 60 - f.x);
        if (need > f.w) {
          f.w = need;
          touch(f);
        }
      }
    }
    for (const el of changed.values()) upsert.push(el);
    return { upsert, remove, summary };
  };

  /* ================= prompttemplates ================= */
  AI.TEMPLATES = {
    nieuw: {
      titel: 'Nieuw proces in kaart brengen',
      uitleg: 'De AI maakt een eerste procesplaat op basis van wat jullie weten.',
      board: false,
      opdracht:
        'Breng het proces hieronder in kaart als complete procesplaat: van de trigger tot het eindresultaat, met per stap de verantwoordelijke rol, de beslismomenten en de belangrijkste uitzonderingen. Voeg bekende knelpunten toe als notities.',
      velden: [
        { key: 'procesnaam', label: 'Procesnaam', ph: 'bijv. Afhandeling reparatieverzoek huurder' },
        { key: 'doel', label: 'Doel van het proces' },
        { key: 'trigger', label: 'Start / trigger', ph: 'Wat zet het proces in gang?' },
        { key: 'resultaat', label: 'Eindresultaat', ph: 'Wanneer is het proces klaar?' },
        { key: 'rollen', label: 'Betrokken rollen of afdelingen (worden swimlanes)', ph: 'bijv. Huurder, Klantcontact, Technisch beheer, Leverancier' },
        { key: 'systemen', label: 'Gebruikte systemen' },
        { key: 'knelpunten', label: 'Bekende knelpunten', multi: true },
        { key: 'context', label: 'Overige context of ruwe beschrijving', multi: true },
      ],
    },
    aanvullen: {
      titel: 'Huidig bord aanvullen of verbeteren',
      uitleg: 'Het huidige bord gaat mee. De AI past het aan en geeft het volledige bord terug.',
      board: true,
      opdracht:
        'Hieronder staat onze huidige procesplaat. Pas deze aan op basis van de wensen van het team. Geef daarna de VOLLEDIGE bijgewerkte procesplaat terug, dus ook alle onderdelen die niet veranderen.',
      velden: [{ key: 'wensen', label: 'Wat moet er veranderen of worden aangevuld?', multi: true, ph: 'bijv. Voeg de goedkeuring door de eigenaar toe na de offerte.' }],
    },
    analyse: {
      titel: 'Knelpunten en verbeterkansen analyseren',
      uitleg: 'Het huidige bord gaat mee. De AI voegt notities toe en laat de stappen staan.',
      board: true,
      opdracht:
        'Analyseer de huidige procesplaat hieronder. Zoek naar knelpunten, risico\'s, wachttijden, dubbel werk, onnodige overdrachten, ontbrekende controles (compliance) en kansen voor automatisering. Laat lanes, stappen en verbindingen ongewijzigd (zelfde id\'s en teksten) en voeg je bevindingen toe als notities die met "bij" aan de betreffende stap gekoppeld zijn. Geef de VOLLEDIGE procesplaat terug, inclusief je nieuwe notities.',
      velden: [{ key: 'focus', label: 'Waar moet de analyse vooral op letten? (optioneel)', multi: true }],
    },
    tekst: {
      titel: 'Werkinstructie of notulen omzetten',
      uitleg: 'Plak een werkinstructie, notulen of e-mail; de AI maakt er een procesplaat van.',
      board: false,
      opdracht:
        'Zet de brontekst hieronder (bijvoorbeeld een werkinstructie, notulen of e-mail) om in een procesplaat. Haal de rollen, stappen, beslismomenten en uitzonderingen uit de tekst. Zet onduidelijkheden als notitie op de plaat.',
      velden: [{ key: 'bron', label: 'Brontekst', multi: true, big: true, ph: 'Plak hier de tekst. Haal persoonsgegevens eerst weg.' }],
    },
  };

  const EXAMPLE = {
    formaat: AI.FORMAT,
    titel: 'Afhandeling reparatieverzoek (voorbeeld)',
    lanes: [
      { id: 'L1', naam: 'Huurder' },
      { id: 'L2', naam: 'Klantcontact' },
      { id: 'L3', naam: 'Technisch beheer' },
    ],
    stappen: [
      { id: 's1', type: 'start', tekst: 'Huurder meldt defect', lane: 'L1' },
      { id: 's2', type: 'stap', tekst: 'Registreer melding', lane: 'L2' },
      { id: 's3', type: 'beslissing', tekst: 'Spoedeisend?', lane: 'L2' },
      { id: 's4', type: 'stap', tekst: 'Plan direct monteur in', lane: 'L3' },
      { id: 's5', type: 'stap', tekst: 'Plan regulier onderhoud', lane: 'L3' },
      { id: 's6', type: 'einde', tekst: 'Reparatie afgerond', lane: 'L3' },
      { id: 'n1', type: 'notitie', tekst: 'Knelpunt: melding komt soms dubbel binnen', bij: 's2', kleur: 'rood' },
    ],
    verbindingen: [
      { van: 's1', naar: 's2' },
      { van: 's2', naar: 's3' },
      { van: 's3', naar: 's4', label: 'Ja' },
      { van: 's3', naar: 's5', label: 'Nee' },
      { van: 's4', naar: 's6' },
      { van: 's5', naar: 's6' },
    ],
  };

  AI.buildPrompt = function (key, values, includeBoard, model) {
    const tpl = AI.TEMPLATES[key];
    const lines = [];
    const date = new Date().toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' });
    lines.push(`# AI-opdracht · MVGM Procesbord — ${tpl.titel}`);
    lines.push('');
    lines.push(`_Gemaakt op ${date}. Plak deze tekst in de AI-assistent die binnen MVGM is toegestaan. Vul eerst de velden met [VUL IN] aan, of laat de AI ernaar vragen._`);
    lines.push('');
    lines.push(
      'Je bent een ervaren procesanalist in vastgoedmanagement (MVGM). Je helpt een team om een werkproces overzichtelijk in kaart te brengen als procesplaat met swimlanes. Jouw antwoord wordt automatisch ingelezen in ons digitale whiteboard. Het formaat moet daarom precies kloppen.'
    );
    lines.push('');
    lines.push('## Opdracht');
    lines.push(tpl.opdracht);
    lines.push('');
    lines.push('## Informatie van het team');
    for (const v of tpl.velden) {
      const val = String((values && values[v.key]) || '').trim();
      if (v.multi && val.includes('\n')) {
        lines.push(`**${v.label}:**`);
        lines.push(val);
      } else lines.push(`- **${v.label}:** ${val || '[VUL IN]'}`);
    }
    if (includeBoard && model) {
      lines.push('');
      lines.push('## Huidige procesplaat (JSON)');
      lines.push('```json');
      lines.push(JSON.stringify(AI.exportBoard(model), null, 2));
      lines.push('```');
    }
    lines.push('');
    lines.push('## Werkwijze');
    lines.push('1. Bepaal de rollen of afdelingen; dat worden de lanes (in een logische volgorde, bijvoorbeeld externe partijen bovenaan).');
    lines.push('2. Zet de stappen in chronologische volgorde en verbind ze met "verbindingen".');
    lines.push('3. Voeg beslismomenten, uitzonderingen en terugkoppelingen toe.');
    lines.push('4. Controleer dat elke stap vanaf een start bereikbaar is en uitkomt bij een einde.');
    lines.push('');
    lines.push('## Regels voor je antwoord');
    lines.push('- Antwoord met precies één JSON-codeblok (```json … ```) in het formaat hieronder. Na het codeblok mag je maximaal 5 korte open vragen of aannames noemen; geef verder geen tekst.');
    lines.push('- Gebruik voor "type" alleen: start, stap, beslissing, document, data, systeem, einde, notitie, tekst.');
    lines.push('- Elke stap (behalve notities) krijgt een "lane": het id van de rol of afdeling die de stap uitvoert.');
    lines.push('- Een proces heeft minimaal één "start" en één "einde".');
    lines.push('- Een beslissing is een korte vraag (bijv. "Akkoord?") met minimaal twee uitgaande verbindingen die een "label" hebben (bijv. "Ja" en "Nee").');
    lines.push('- Houd teksten kort (maximaal ±8 woorden). Begin een stap met een werkwoord, bijv. "Controleer factuur".');
    if (includeBoard) {
      lines.push('- Behoud de id\'s van bestaande lanes en stappen precies zoals ze zijn, ook als je de tekst aanpast. Laat onderdelen die moeten vervallen weg.');
      lines.push('- Geef nieuwe onderdelen een nieuwe, unieke id (bijv. "n1", "n2").');
    } else lines.push('- Geef elk onderdeel een unieke id (bijv. "s1", "s2", "n1").');
    lines.push('- Notities (type "notitie") koppel je met "bij" aan het id van een stap. Kleur: "rood" = knelpunt of risico, "groen" = verbeteridee, "geel" = vraag of aanname, "blauw" = toelichting.');
    lines.push('- Ontbreekt informatie? Verzin geen feiten: maak een redelijke aanname en zet die in een gele notitie die begint met "Aanname:".');
    lines.push('- Neem geen persoonsgegevens op (zoals namen van huurders of medewerkers, adressen of contractnummers). Gebruik rollen.');
    lines.push('- Optionele kleuren: geel, oranje, rood, roze, paars, blauw, turquoise, groen, grijs, wit.');
    lines.push('');
    lines.push('## Betekenis van de types');
    lines.push('| type | gebruik |');
    lines.push('|---|---|');
    lines.push('| start | startpunt of trigger van het proces |');
    lines.push('| stap | een activiteit die iemand uitvoert |');
    lines.push('| beslissing | een keuze of controle met meerdere uitkomsten |');
    lines.push('| document | een document, formulier of brief |');
    lines.push('| data | invoer of uitvoer van gegevens |');
    lines.push('| systeem | een applicatie of database |');
    lines.push('| einde | eindpunt of resultaat |');
    lines.push('| notitie | opmerking, knelpunt, verbeteridee of aanname |');
    lines.push('| tekst | losse kop of toelichting |');
    lines.push('');
    lines.push('## Antwoordformaat');
    lines.push('Dit voorbeeld laat alleen het formaat zien; de inhoud is fictief.');
    lines.push('```json');
    lines.push(JSON.stringify(EXAMPLE, null, 2));
    lines.push('```');
    return lines.join('\n');
  };
})();
