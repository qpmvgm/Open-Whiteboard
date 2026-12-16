/* MVGM Procesbord – vormen, kleuren en geometrie van verbindingen */
(function () {
  'use strict';
  const WB = (window.WB = window.WB || {});
  const G = (WB.shapes = {});

  /* ---------- kleuren ---------- */
  G.COLORS = {
    yellow: { fill: '#FFF2A8', stroke: '#D9B532', nl: 'geel' },
    orange: { fill: '#FFD9AE', stroke: '#E38A3B', nl: 'oranje' },
    red: { fill: '#FFC9C9', stroke: '#D65252', nl: 'rood' },
    pink: { fill: '#FAD2E6', stroke: '#D2669E', nl: 'roze' },
    purple: { fill: '#E1D8FB', stroke: '#8467D6', nl: 'paars' },
    blue: { fill: '#D3E4FF', stroke: '#3F7BD4', nl: 'blauw' },
    teal: { fill: '#CBEFE9', stroke: '#249684', nl: 'turquoise' },
    green: { fill: '#D2EFC8', stroke: '#459E40', nl: 'groen' },
    gray: { fill: '#E9EBEF', stroke: '#7E8796', nl: 'grijs' },
    white: { fill: '#FFFFFF', stroke: '#9AA3B1', nl: 'wit' },
    dark: { fill: '#2F3747', stroke: '#2F3747', nl: 'donker' },
  };
  G.COLOR_ORDER = ['yellow', 'orange', 'red', 'pink', 'purple', 'blue', 'teal', 'green', 'gray', 'white', 'dark'];
  G.LANE_COLORS = ['blue', 'green', 'purple', 'orange', 'teal', 'pink', 'yellow', 'gray'];
  const NL = {
    geel: 'yellow', yellow: 'yellow', oranje: 'orange', orange: 'orange', rood: 'red', red: 'red', roze: 'pink', pink: 'pink', paars: 'purple',
    purple: 'purple', violet: 'purple', blauw: 'blue', blue: 'blue', lichtblauw: 'blue', turquoise: 'teal', turkoois: 'teal', teal: 'teal',
    groen: 'green', green: 'green', grijs: 'gray', grey: 'gray', gray: 'gray', wit: 'white', white: 'white', donker: 'dark', zwart: 'dark',
    black: 'dark', dark: 'dark',
  };
  G.colorFromName = (n) => NL[String(n || '').trim().toLowerCase()] || null;
  G.color = (key) => G.COLORS[key] || G.COLORS.gray;
  G.textColor = (el) => {
    if (el.type === 'text') return !el.color || el.color === 'dark' ? '#1F2430' : G.color(el.color).stroke;
    return el.color === 'dark' ? '#FFFFFF' : '#1F2430';
  };
  G.lineColor = (key) => (!key || key === 'dark' ? '#3B4354' : G.color(key).stroke);

  /* ---------- soorten vormen ---------- */
  G.KINDS = {
    start: { label: 'Start', shape: 'pill', w: 160, h: 70, color: 'green' },
    end: { label: 'Einde', shape: 'pill', w: 160, h: 70, color: 'red' },
    step: { label: 'Processtap', shape: 'rect', w: 190, h: 90, color: 'blue' },
    decision: { label: 'Beslissing', shape: 'diamond', w: 180, h: 120, color: 'yellow' },
    document: { label: 'Document', shape: 'document', w: 180, h: 100, color: 'purple' },
    data: { label: 'Invoer / uitvoer', shape: 'parallelogram', w: 190, h: 86, color: 'teal' },
    system: { label: 'Systeem / database', shape: 'cylinder', w: 150, h: 110, color: 'gray' },
    ellipse: { label: 'Cirkel', shape: 'ellipse', w: 120, h: 120, color: 'orange' },
  };
  G.KIND_ORDER = ['start', 'step', 'decision', 'end', 'document', 'data', 'system', 'ellipse'];

  G.TOOLS = {
    sticky: { type: 'sticky', w: 180, h: 180, color: 'yellow', label: 'Notitie' },
    text: { type: 'text', w: 260, h: 44, color: 'dark', fs: 20, label: 'Tekst' },
    lane: { type: 'frame', style: 'lane', w: 1600, h: 260, color: 'blue', text: 'Nieuwe lane', label: 'Swimlane' },
  };
  G.isCreateTool = (t) => t in G.TOOLS || t in G.KINDS;

  // Nieuw element (zonder id/z) gecentreerd rond (cx, cy), of met een opgegeven rechthoek.
  G.newElement = function (tool, cx, cy, rect) {
    let el;
    if (G.KINDS[tool]) {
      const k = G.KINDS[tool];
      el = { type: 'shape', kind: tool, w: k.w, h: k.h, color: k.color, text: '', fs: 0 };
    } else {
      const t = G.TOOLS[tool];
      el = { type: t.type, w: t.w, h: t.h, color: t.color, text: t.text || '' };
      if (t.style) el.style = t.style;
      if (t.type === 'text') el.fs = t.fs;
      if (t.type === 'sticky') el.fs = 0;
    }
    if (rect) Object.assign(el, rect);
    else {
      el.x = Math.round(cx - el.w / 2);
      el.y = Math.round(cy - el.h / 2);
    }
    return el;
  };

  G.shapeOf = (el) => (el.type === 'shape' ? (G.KINDS[el.kind] || G.KINDS.step).shape : 'rect');

  /* ---------- paden van vormen ---------- */
  function roundRect(x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    return `M${x + r} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}V${y + h - r}A${r} ${r} 0 0 1 ${x + w - r} ${y + h}H${x + r}A${r} ${r} 0 0 1 ${x} ${y + h - r}V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`;
  }
  const skewOf = (w) => Math.min(28, w * 0.18);
  const waveOf = (h) => Math.min(16, h * 0.16);
  const capOf = (h) => Math.min(16, h * 0.16);

  G.shapePath = function (kind, w, h) {
    const s = (G.KINDS[kind] || G.KINDS.step).shape;
    const i = 1; // inset voor de lijndikte
    switch (s) {
      case 'pill':
        return roundRect(i, i, w - 2 * i, h - 2 * i, Math.min(w, h) / 2);
      case 'diamond':
        return `M${w / 2} ${i}L${w - i} ${h / 2}L${w / 2} ${h - i}L${i} ${h / 2}Z`;
      case 'parallelogram': {
        const k = skewOf(w);
        return `M${k} ${i}L${w - i} ${i}L${w - k} ${h - i}L${i} ${h - i}Z`;
      }
      case 'document': {
        const k = waveOf(h);
        return `M${i} ${i}H${w - i}V${h - k}C${w * 0.72} ${h - k * 2.4} ${w * 0.32} ${h + k * 0.6} ${i} ${h - k * 0.9}Z`;
      }
      case 'cylinder': {
        const r = capOf(h);
        return `M${i} ${r}A${w / 2 - i} ${r - i} 0 0 1 ${w - i} ${r}V${h - r}A${w / 2 - i} ${r - i} 0 0 1 ${i} ${h - r}Z`;
      }
      case 'ellipse':
        return `M${i} ${h / 2}A${w / 2 - i} ${h / 2 - i} 0 1 1 ${w - i} ${h / 2}A${w / 2 - i} ${h / 2 - i} 0 1 1 ${i} ${h / 2}Z`;
      default:
        return roundRect(i, i, w - 2 * i, h - 2 * i, 10);
    }
  };
  G.shapeExtra = function (kind, w, h) {
    const s = (G.KINDS[kind] || G.KINDS.step).shape;
    if (s === 'cylinder') {
      const r = capOf(h);
      return `M1 ${r}A${w / 2 - 1} ${r - 1} 0 0 0 ${w - 1} ${r}`;
    }
    return '';
  };

  // Binnenmarge voor tekst: [boven, rechts, onder, links]
  G.textPadding = function (el) {
    const { w, h } = el;
    if (el.type === 'sticky') return [14, 14, 14, 14];
    if (el.type === 'text') return [4, 6, 4, 6];
    switch (G.shapeOf(el)) {
      case 'pill':
        return [6, Math.min(h / 2.6, 30), 6, Math.min(h / 2.6, 30)];
      case 'diamond':
        return [h * 0.2, w * 0.2, h * 0.2, w * 0.2];
      case 'parallelogram': {
        const k = skewOf(w);
        return [6, k + 4, 6, k + 4];
      }
      case 'document':
        return [8, 10, waveOf(h) + 6, 10];
      case 'cylinder':
        return [capOf(h) * 2 + 2, 10, capOf(h) + 4, 10];
      case 'ellipse':
        return [h * 0.15, w * 0.15, h * 0.15, w * 0.15];
      default:
        return [8, 12, 8, 12];
    }
  };

  /* ---------- geometrie ---------- */
  G.center = (el) => ({ x: el.x + el.w / 2, y: el.y + el.h / 2 });
  G.DIRS = { t: { x: 0, y: -1 }, b: { x: 0, y: 1 }, l: { x: -1, y: 0 }, r: { x: 1, y: 0 } };
  G.SIDES = ['t', 'r', 'b', 'l'];

  G.anchor = function (el, side) {
    const { x, y, w, h } = el;
    const k = G.shapeOf(el) === 'parallelogram' ? skewOf(w) / 2 : 0;
    switch (side) {
      case 't':
        return { x: x + w / 2, y };
      case 'b':
        return { x: x + w / 2, y: y + h };
      case 'l':
        return { x: x + k, y: y + h / 2 };
      default:
        return { x: x + w - k, y: y + h / 2 };
    }
  };

  G.autoSide = function (el, p) {
    const c = G.center(el);
    const dx = (p.x - c.x) / Math.max(el.w, 1);
    const dy = (p.y - c.y) / Math.max(el.h, 1);
    if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? 'r' : 'l';
    return dy >= 0 ? 'b' : 't';
  };

  // Dichtstbijzijnde zijde als het punt binnen 'thr' van het ankerpunt ligt, anders 'auto'.
  G.sideNear = function (el, p, thr) {
    let best = 'auto';
    let bd = thr;
    for (const s of G.SIDES) {
      const a = G.anchor(el, s);
      const d = Math.hypot(a.x - p.x, a.y - p.y);
      if (d < bd) {
        bd = d;
        best = s;
      }
    }
    return best;
  };

  G.boundaryPoint = function (el, toward) {
    const c = G.center(el);
    const dx = toward.x - c.x;
    const dy = toward.y - c.y;
    if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) return c;
    const hw = el.w / 2;
    const hh = el.h / 2;
    let t;
    const s = G.shapeOf(el);
    if (s === 'ellipse') t = 1 / Math.sqrt((dx / hw) ** 2 + (dy / hh) ** 2);
    else if (s === 'diamond') t = 1 / (Math.abs(dx) / hw + Math.abs(dy) / hh);
    else t = Math.min(Math.abs(dx) > 0.01 ? hw / Math.abs(dx) : Infinity, Math.abs(dy) > 0.01 ? hh / Math.abs(dy) : Infinity);
    return { x: c.x + dx * t, y: c.y + dy * t };
  };

  function dominantDir(p, other) {
    const dx = other.x - p.x;
    const dy = other.y - p.y;
    if (Math.abs(dx) >= Math.abs(dy)) return { x: dx >= 0 ? 1 : -1, y: 0 };
    return { x: 0, y: dy >= 0 ? 1 : -1 };
  }

  function simplify(pts) {
    const out = [];
    for (const p of pts) {
      const last = out[out.length - 1];
      if (last && Math.abs(last.x - p.x) < 0.5 && Math.abs(last.y - p.y) < 0.5) continue;
      out.push(p);
    }
    for (let i = out.length - 2; i >= 1; i--) {
      const a = out[i - 1];
      const b = out[i];
      const c = out[i + 1];
      const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
      if (Math.abs(cross) < 0.5) out.splice(i, 1);
    }
    return out;
  }

  // Haakse route tussen punt a (richting da) en punt b (richting db)
  G.elbow = function (a, da, b, db) {
    const O = 20;
    const p1 = { x: a.x + da.x * O, y: a.y + da.y * O };
    const p2 = { x: b.x + db.x * O, y: b.y + db.y * O };
    const hA = da.x !== 0;
    const hB = db.x !== 0;
    const mid = [];
    if (hA && hB) {
      if (da.x !== db.x) {
        if ((p2.x - p1.x) * da.x >= 0) {
          const mx = (p1.x + p2.x) / 2;
          mid.push({ x: mx, y: p1.y }, { x: mx, y: p2.y });
        } else {
          const my = (p1.y + p2.y) / 2;
          mid.push({ x: p1.x, y: my }, { x: p2.x, y: my });
        }
      } else {
        const ex = da.x > 0 ? Math.max(p1.x, p2.x) : Math.min(p1.x, p2.x);
        mid.push({ x: ex, y: p1.y }, { x: ex, y: p2.y });
      }
    } else if (!hA && !hB) {
      if (da.y !== db.y) {
        if ((p2.y - p1.y) * da.y >= 0) {
          const my = (p1.y + p2.y) / 2;
          mid.push({ x: p1.x, y: my }, { x: p2.x, y: my });
        } else {
          const mx = (p1.x + p2.x) / 2;
          mid.push({ x: mx, y: p1.y }, { x: mx, y: p2.y });
        }
      } else {
        const ey = da.y > 0 ? Math.max(p1.y, p2.y) : Math.min(p1.y, p2.y);
        mid.push({ x: p1.x, y: ey }, { x: p2.x, y: ey });
      }
    } else if (hA) {
      const c1 = { x: p2.x, y: p1.y };
      const okA = (c1.x - p1.x) * da.x >= 0;
      const okB = (p2.y - c1.y) * -db.y >= 0;
      mid.push(okA && okB ? c1 : { x: p1.x, y: p2.y });
    } else {
      const c1 = { x: p1.x, y: p2.y };
      const okA = (c1.y - p1.y) * da.y >= 0;
      const okB = (p2.x - c1.x) * -db.x >= 0;
      mid.push(okA && okB ? c1 : { x: p2.x, y: p1.y });
    }
    return simplify([a, p1, ...mid, p2, b]);
  };

  G.roundedPath = function (pts, r) {
    if (!pts.length) return '';
    let d = `M${pts[0].x} ${pts[0].y}`;
    for (let i = 1; i < pts.length - 1; i++) {
      const p0 = pts[i - 1];
      const p = pts[i];
      const p1 = pts[i + 1];
      const l1 = Math.hypot(p.x - p0.x, p.y - p0.y);
      const l2 = Math.hypot(p1.x - p.x, p1.y - p.y);
      const rr = Math.min(r, l1 / 2, l2 / 2);
      const a = { x: p.x + ((p0.x - p.x) / (l1 || 1)) * rr, y: p.y + ((p0.y - p.y) / (l1 || 1)) * rr };
      const b = { x: p.x + ((p1.x - p.x) / (l2 || 1)) * rr, y: p.y + ((p1.y - p.y) / (l2 || 1)) * rr };
      d += `L${a.x} ${a.y}Q${p.x} ${p.y} ${b.x} ${b.y}`;
    }
    const last = pts[pts.length - 1];
    d += `L${last.x} ${last.y}`;
    return d;
  };

  function polyMid(pts) {
    let total = 0;
    for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    let half = total / 2;
    for (let i = 1; i < pts.length; i++) {
      const l = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      if (half <= l && l > 0) {
        const t = half / l;
        return { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * t };
      }
      half -= l;
    }
    return pts[0];
  }

  // Volledige geometrie van een verbinding; null als een gekoppelde vorm ontbreekt.
  G.connectorGeometry = function (c, els) {
    const from = c.from || {};
    const to = c.to || {};
    const A = from.id ? els[from.id] : null;
    const B = to.id ? els[to.id] : null;
    if ((from.id && !A) || (to.id && !B)) return null;
    if (!A && (from.x == null || from.y == null)) return null;
    if (!B && (to.x == null || to.y == null)) return null;
    const ca = A ? G.center(A) : { x: from.x, y: from.y };
    const cb = B ? G.center(B) : { x: to.x, y: to.y };
    const fixedA = A && from.side && from.side !== 'auto';
    const fixedB = B && to.side && to.side !== 'auto';
    const sideA = A ? (fixedA ? from.side : G.autoSide(A, fixedB ? G.anchor(B, to.side) : cb)) : null;
    const sideB = B ? (fixedB ? to.side : G.autoSide(B, fixedA ? G.anchor(A, from.side) : ca)) : null;
    let a;
    let b;
    let pts;
    let d;
    let mid;
    const route = c.route || 'elbow';
    if (route === 'straight') {
      const targetB = B ? (fixedB ? G.anchor(B, sideB) : cb) : cb;
      const targetA = A ? (fixedA ? G.anchor(A, sideA) : ca) : ca;
      a = A ? (fixedA ? G.anchor(A, sideA) : G.boundaryPoint(A, targetB)) : ca;
      b = B ? (fixedB ? G.anchor(B, sideB) : G.boundaryPoint(B, targetA)) : cb;
      pts = [a, b];
      d = `M${a.x} ${a.y}L${b.x} ${b.y}`;
      mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    } else {
      a = A ? G.anchor(A, sideA) : ca;
      b = B ? G.anchor(B, sideB) : cb;
      const da = A ? G.DIRS[sideA] : dominantDir(a, b);
      const db = B ? G.DIRS[sideB] : dominantDir(b, a);
      if (route === 'curve') {
        const dist = Math.hypot(b.x - a.x, b.y - a.y);
        const k = Math.max(30, Math.min(dist / 2, 160));
        const c1 = { x: a.x + da.x * k, y: a.y + da.y * k };
        const c2 = { x: b.x + db.x * k, y: b.y + db.y * k };
        d = `M${a.x} ${a.y}C${c1.x} ${c1.y} ${c2.x} ${c2.y} ${b.x} ${b.y}`;
        pts = [a, c1, c2, b];
        mid = { x: 0.125 * a.x + 0.375 * c1.x + 0.375 * c2.x + 0.125 * b.x, y: 0.125 * a.y + 0.375 * c1.y + 0.375 * c2.y + 0.125 * b.y };
      } else {
        pts = G.elbow(a, da, b, db);
        d = G.roundedPath(pts, 10);
        // Label op het laatste lange stuk: zo staan "Ja"/"Nee" van één beslissing niet op dezelfde lijn.
        mid = null;
        for (let i = pts.length - 1; i >= 1; i--) {
          const l = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
          if (l >= 44) {
            mid = { x: (pts[i].x + pts[i - 1].x) / 2, y: (pts[i].y + pts[i - 1].y) / 2 };
            break;
          }
        }
        if (!mid) mid = polyMid(pts);
      }
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const p of pts) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }
    return { d, pts, a, b, mid, bbox: { x: minX, y: minY, w: maxX - minX, h: maxY - minY } };
  };

  G.rectsOverlap = (a, b, m = 0) => a.x < b.x + b.w + m && a.x + a.w + m > b.x && a.y < b.y + b.h + m && a.y + a.h + m > b.y;
  G.rectContains = (r, p) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
})();
