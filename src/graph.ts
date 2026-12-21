// Graphs of related entries, drawn from the bge-m3 "related" lists.
//
// Entry page: a local graph (the entry, its related entries, and theirs) is laid out here in the
// Worker and served as a finished SVG, so it shows with no JS and no layout jump. graph.js then
// hands the same positions to d3-force in the browser for dragging and a gentle settle.
//
// Calendar page: the global graph (~150 nodes) is too big to lay out inside the free plan's
// 10 ms CPU limit, so the Worker only ships its data and graph.js lays it out in the browser.

import { escapeHtml, truncate } from "./render";
import { Entry, Related } from "./journal";

export type GraphNode = { id: string; label: string; date: string; depth: number };
export type GraphEdge = [number, number, number]; // node index a, node index b, similarity

const LABEL_MAX = 18;

function edgesAmong(ids: string[], related: Related): GraphEdge[] {
  const index = new Map(ids.map((id, i) => [id, i]));
  const best = new Map<string, GraphEdge>();
  for (const id of ids) {
    const a = index.get(id)!;
    for (const [other, score] of related[id] || []) {
      const b = index.get(other);
      if (b === undefined || b === a) continue;
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      const seen = best.get(key);
      if (!seen || score > seen[2]) best.set(key, a < b ? [a, b, score] : [b, a, score]);
    }
  }
  return [...best.values()];
}

// --- Layout ------------------------------------------------------------------
// A small force layout for a few dozen nodes: direct O(n²) repulsion is cheaper here than
// d3-force's per-tick quadtree. Deterministic (no randomness), so a page always draws the same.

const TICKS = 200;

function layout(n: number, edges: GraphEdge[], fixedCenter: boolean): { x: Float64Array; y: Float64Array } {
  const x = new Float64Array(n);
  const y = new Float64Array(n);
  const vx = new Float64Array(n);
  const vy = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const r = 10 * Math.sqrt(0.5 + i);
    const a = i * Math.PI * (3 - Math.sqrt(5));
    x[i] = r * Math.cos(a);
    y[i] = r * Math.sin(a);
  }
  const deg = new Float64Array(n);
  for (const [a, b] of edges) {
    deg[a]++;
    deg[b]++;
  }

  let alpha = 1;
  const decay = 1 - Math.pow(0.001, 1 / TICKS);
  for (let t = 0; t < TICKS; t++) {
    alpha -= alpha * decay;
    for (const [a, b, score] of edges) {
      const dist = 70 - 40 * score; // more similar, shorter link
      let dx = x[b] + vx[b] - x[a] - vx[a];
      let dy = y[b] + vy[b] - y[a] - vy[a];
      let l = Math.hypot(dx, dy) || 1e-6;
      l = ((l - dist) / l) * alpha / Math.min(deg[a], deg[b]);
      dx *= l;
      dy *= l;
      const bias = deg[a] / (deg[a] + deg[b]);
      vx[b] -= dx * bias;
      vy[b] -= dy * bias;
      vx[a] += dx * (1 - bias);
      vy[a] += dy * (1 - bias);
    }
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const dx = x[j] - x[i];
        const dy = y[j] - y[i];
        const d2 = Math.max(dx * dx + dy * dy, 1);
        const w = (-160 * alpha) / d2;
        vx[i] += dx * w;
        vy[i] += dy * w;
        vx[j] -= dx * w;
        vy[j] -= dy * w;
      }
    }
    for (let i = 0; i < n; i++) {
      vx[i] *= 0.6;
      vy[i] *= 0.6;
      x[i] += vx[i];
      y[i] += vy[i];
    }
    // Keep the entry itself in the middle.
    const ox = fixedCenter ? x[0] : 0;
    const oy = fixedCenter ? y[0] : 0;
    for (let i = 0; i < n; i++) {
      x[i] -= ox;
      y[i] -= oy;
    }
  }
  return { x, y };
}

// --- Local graph (entry page) -----------------------------------------------

export const LOCAL_W = 800;
export const LOCAL_H = 340;
const PAD = 34;

export function localGraph(center: Entry, related: Related, byId: Map<string, Entry>, label: (e: Entry) => string): string {
  const depth = new Map<string, number>([[center.id, 0]]);
  for (const [a] of related[center.id] || []) if (byId.has(a) && !depth.has(a)) depth.set(a, 1);
  for (const [a, d] of [...depth]) {
    if (d !== 1) continue;
    for (const [b] of related[a] || []) if (byId.has(b) && !depth.has(b)) depth.set(b, 2);
  }
  if (depth.size < 2) return "";

  const ids = [...depth.keys()];
  const nodes: GraphNode[] = ids.map((id) => {
    const e = byId.get(id)!;
    return { id, label: truncate(label(e), LABEL_MAX), date: e.date, depth: depth.get(id)! };
  });
  const edges = edgesAmong(ids, related);
  const { x, y } = layout(ids.length, edges, true);

  // Turn the drawing so its long axis runs across the wide frame (principal axis of the points),
  // then fit its bounding box into the view box, keeping the aspect ratio.
  const n = ids.length;
  let mx = 0;
  let my = 0;
  for (let i = 0; i < n; i++) {
    mx += x[i] / n;
    my += y[i] / n;
  }
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    const dx = x[i] - mx;
    const dy = y[i] - my;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  const angle = -0.5 * Math.atan2(2 * sxy, sxx - syy);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const rx = new Float64Array(n);
  const ry = new Float64Array(n);
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let i = 0; i < n; i++) {
    rx[i] = x[i] * cos - y[i] * sin;
    ry[i] = x[i] * sin + y[i] * cos;
    x0 = Math.min(x0, rx[i]);
    x1 = Math.max(x1, rx[i]);
    y0 = Math.min(y0, ry[i]);
    y1 = Math.max(y1, ry[i]);
  }
  const scale = Math.min((LOCAL_W - PAD * 2) / Math.max(x1 - x0, 1e-6), (LOCAL_H - PAD * 2) / Math.max(y1 - y0, 1e-6), 5);
  const ox = (LOCAL_W - (x1 - x0) * scale) / 2 - x0 * scale;
  const oy = (LOCAL_H - (y1 - y0) * scale) / 2 - y0 * scale;
  const px = (i: number) => Math.round((ox + rx[i] * scale) * 10) / 10;
  const py = (i: number) => Math.round((oy + ry[i] * scale) * 10) / 10;

  const lines = edges
    .map(([a, b, s]) => {
      const d = Math.max(nodes[a].depth, nodes[b].depth);
      return `<line class="g-edge d${d}" data-a="${a}" data-b="${b}" x1="${px(a)}" y1="${py(a)}" x2="${px(b)}" y2="${py(b)}" style="--s:${s.toFixed(2)}"/>`;
    })
    .join("");
  const dots = nodes
    .map(
      (n, i) =>
        `<a class="g-node d${n.depth}" href="/entry/${escapeHtml(n.id)}" data-i="${i}" transform="translate(${px(i)} ${py(i)})"${n.depth === 0 ? ' aria-current="page"' : ""}>` +
        `<title>${escapeHtml(`${n.date} ${n.label}`)}</title>` +
        `<circle r="${n.depth === 0 ? 7 : n.depth === 1 ? 5 : 3.5}"/>` +
        `<text class="g-label" y="${n.depth === 0 ? -13 : -10}">${escapeHtml(n.label)}</text>` +
        `</a>`
    )
    .join("");

  const data = JSON.stringify({ edges: edges.map(([a, b, s]) => [a, b, Math.round(s * 100) / 100]) });
  return (
    `<figure class="graph graph-local">` +
    `<svg viewBox="0 0 ${LOCAL_W} ${LOCAL_H}" role="img" aria-label="${escapeHtml(label(center))}">` +
    `<g class="g-edges">${lines}</g><g class="g-nodes">${dots}</g></svg>` +
    `<script type="application/json" class="graph-data">${data.replace(/</g, "\\u003c")}</script>` +
    `</figure>`
  );
}

// --- Global graph (calendar page): data only, laid out by graph.js -------------

export const GLOBAL_W = 800;
export const GLOBAL_H = 600;

export function globalGraph(entries: Entry[], related: Related, label: (e: Entry) => string): string {
  const ids = entries.filter((e) => related[e.id]?.length).map((e) => e.id);
  if (ids.length < 2) return "";
  const byId = new Map(entries.map((e) => [e.id, e]));
  const nodes = ids.map((id) => {
    const e = byId.get(id)!;
    return [id, truncate(label(e), LABEL_MAX), e.date];
  });
  const edges = edgesAmong(ids, related).map(([a, b, s]) => [a, b, Math.round(s * 100) / 100]);
  const data = JSON.stringify({ nodes, edges });
  // Empty until graph.js lays it out; the page hides the section when JS is off.
  return (
    `<figure class="graph graph-global">` +
    `<svg viewBox="0 0 ${GLOBAL_W} ${GLOBAL_H}" role="img" aria-label="日志关联"><g class="g-edges"></g><g class="g-nodes"></g></svg>` +
    `<script type="application/json" class="graph-data">${data.replace(/</g, "\\u003c")}</script>` +
    `</figure>`
  );
}
