// Simple 2-layer grid router: 0.25 mm track, 0.2 mm clearance, 0.8/0.4 mm via.
export type RPad = { key: string; ax: number; ay: number; w: number; h: number; angle: number; thru: boolean; layer: number };
type Board = { width_mm: number; height_mm: number; radius_mm?: number };
type Track = { uuid: string; layer: string; width_mm: number; pin: string; points: [number, number][] };
type Via = { uuid: string; x_mm: number; y_mm: number; size_mm: number; drill_mm: number };
const G = 0.25, W = 0.25, CLEAR = 0.2, VIA = 0.8, LAYERS = ["F.Cu", "B.Cu"];

export function autoroute(board: Board, pads: RPad[], nets: { name: string; pins: string[] }[], tracks: Track[], vias: Via[], id: () => string) {
  const cols = Math.floor(board.width_mm / G) + 1, rows = Math.floor(board.height_mm / G) + 1, size = cols * rows;
  const owner = new Int32Array(size * 2), onPad = new Uint8Array(size); // owner: 0 free, n+1 net, -1 blocked
  const netOf = new Map<string, number>(); nets.forEach((n, i) => n.pins.forEach(k => netOf.set(k, i + 1)));
  const mark = (l: number, x: number, y: number, net: number) => { const i = l * size + y * cols + x; owner[i] = owner[i] === 0 || owner[i] === net ? net : -1; };
  const area = (x0: number, y0: number, x1: number, y1: number, fn: (x: number, y: number) => void) => {
    for (let y = Math.max(0, Math.ceil(y0 / G)); y <= Math.min(rows - 1, Math.floor(y1 / G)); y++)
      for (let x = Math.max(0, Math.ceil(x0 / G)); x <= Math.min(cols - 1, Math.floor(x1 / G)); x++) fn(x, y);
  };
  const r = Math.min(board.radius_mm ?? 0, board.width_mm / 2, board.height_mm / 2), edge = 0.3 + W / 2;
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const px = x * G, py = y * G, cx = Math.min(Math.max(px, r), board.width_mm - r), cy = Math.min(Math.max(py, r), board.height_mm - r);
    const out = px < edge || py < edge || px > board.width_mm - edge || py > board.height_mm - edge || (r > 0 && Math.hypot(px - cx, py - cy) > Math.max(0, r - edge));
    if (out) owner[y * cols + x] = owner[size + y * cols + x] = -1;
  }
  for (const p of pads) {
    const a = p.angle * Math.PI / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
    const hw = (p.w * c + p.h * s) / 2, hh = (p.w * s + p.h * c) / 2, grow = CLEAR + W / 2, net = netOf.get(p.key) ?? -1;
    area(p.ax - hw - grow, p.ay - hh - grow, p.ax + hw + grow, p.ay + hh + grow, (x, y) => { for (const l of p.thru ? [0, 1] : [p.layer]) mark(l, x, y, net); });
    area(p.ax - hw - VIA / 2, p.ay - hh - VIA / 2, p.ax + hw + VIA / 2, p.ay + hh + VIA / 2, (x, y) => { onPad[y * cols + x] = 1; });
  }
  const paint = (l: number, a: [number, number], b: [number, number], net: number, half: number) => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.ceil(len / (G / 2)) || 1, grow = half + CLEAR + W / 2;
    for (let i = 0; i <= n; i++) {
      const px = a[0] + (b[0] - a[0]) * i / n, py = a[1] + (b[1] - a[1]) * i / n;
      area(px - grow, py - grow, px + grow, py + grow, (x, y) => { if (Math.hypot(x * G - px, y * G - py) < grow) mark(l, x, y, net); });
    }
  };
  for (const t of tracks) t.points.slice(1).forEach((b, i) => paint(LAYERS.indexOf(t.layer), t.points[i], b, netOf.get(t.pin) ?? -1, t.width_mm / 2));
  for (const v of vias) for (const l of [0, 1]) paint(l, [v.x_mm, v.y_mm], [v.x_mm, v.y_mm], -1, v.size_mm / 2);

  const newTracks: Track[] = [], newVias: Via[] = [], failed: string[] = [];
  const cell = (p: RPad) => Math.round(p.ay / G) * cols + Math.round(p.ax / G);
  const viaFits = (i: number, net: number) => {
    const x = i % cols, y = Math.floor(i / cols), k = Math.ceil((VIA - W) / 2 / G);
    if (onPad[i]) return false;
    for (let dy = -k; dy <= k; dy++) for (let dx = -k; dx <= k; dx++) for (const l of [0, 1]) {
      const o = owner[l * size + (y + dy) * cols + x + dx]; if (o !== 0 && o !== net) return false;
    }
    return true;
  };
  nets.forEach((n, index) => {
    const net = index + 1, list = n.pins.map(k => pads.find(p => p.key === k)).filter(p => !!p) as RPad[];
    if (list.length < 2 || tracks.some(t => n.pins.includes(t.pin))) return;
    const exact = new Map<number, RPad>(), tree = new Set<number>();
    const join = (p: RPad) => { for (const l of p.thru ? [0, 1] : [p.layer]) { exact.set(l * size + cell(p), p); tree.add(l * size + cell(p)); } };
    join(list[0]);
    for (const goal of list.slice(1)) {
      const targets = new Set((goal.thru ? [0, 1] : [goal.layer]).map(l => l * size + cell(goal)));
      const cost = new Int32Array(size * 2).fill(2147483647), from = new Int32Array(size * 2).fill(-1), buckets: number[][] = [[]];
      tree.forEach(i => { cost[i] = 0; buckets[0].push(i); });
      let found = -1;
      const push = (next: number, at: number, c: number) => { if (c < cost[next]) { cost[next] = c; from[next] = at; (buckets[c] ??= []).push(next); } };
      for (let c = 0; c < buckets.length && found < 0; c++) for (const at of buckets[c] ?? []) {
        if (cost[at] !== c) continue;
        if (targets.has(at)) { found = at; break; }
        const l = at < size ? 0 : 1, i = at - l * size, x = i % cols, y = Math.floor(i / cols);
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
          if (x + dx < 0 || y + dy < 0 || x + dx >= cols || y + dy >= rows) continue;
          const next = l * size + (y + dy) * cols + x + dx;
          if (owner[next] === 0 || owner[next] === net) push(next, at, c + (dx && dy ? 14 : 10));
        }
        if (viaFits(i, net)) push((1 - l) * size + i, at, c + 120);
      }
      if (found < 0) { failed.push(`${n.name}: ${goal.key}`); continue; }
      const path = [found]; while (from[path[0]] >= 0) path.unshift(from[path[0]]);
      const xy = (i: number): [number, number] => [(i % size % cols) * G, Math.floor(i % size / cols) * G];
      let run: [number, number][] = [], layer = path[0] < size ? 0 : 1;
      const flush = () => {
        const pts = run.filter((p, k) => !k || k === run.length - 1 || Math.abs((p[0] - run[k - 1][0]) * (run[k + 1][1] - p[1]) - (p[1] - run[k - 1][1]) * (run[k + 1][0] - p[0])) > 1e-9);
        if (pts.length > 1) { newTracks.push({ uuid: id(), layer: LAYERS[layer], width_mm: W, pin: goal.key, points: pts }); pts.slice(1).forEach((b, k) => paint(layer, pts[k], b, net, W / 2)); }
      };
      const start = exact.get(path[0]); if (start) run.push([start.ax, start.ay]);
      for (const at of path) {
        const l = at < size ? 0 : 1;
        if (l !== layer) {
          const [x, y] = xy(at); flush(); layer = l; run = [];
          newVias.push({ uuid: id(), x_mm: x, y_mm: y, size_mm: VIA, drill_mm: 0.4 });
          for (const k of [0, 1]) paint(k, [x, y], [x, y], net, VIA / 2);
        }
        run.push(xy(at)); tree.add(at);
      }
      run.push([goal.ax, goal.ay]); flush(); join(goal);
    }
  });
  return { tracks: newTracks, vias: newVias, failed };
}
