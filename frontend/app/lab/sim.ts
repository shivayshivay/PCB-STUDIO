// Approximate DC solver (nodal analysis). Ideal-style part models, not SPICE.
export type Comp = { uuid: string; ref: string; component_id: string; value?: string; x_mm: number; y_mm: number; rot_deg: number; side: string };
export type Net = { name: string; pins: string[] };
export type Result = { ref: string; uuid: string; volts: number; amps: number; state: string; warn?: string };

export function ohms(v?: string): number | null {
  const m = v?.replace(/ohms?|Ω/gi, "").trim().match(/^([\d.]+)\s*([kKM]?)$/);
  return m ? +m[1] * (m[2] === "M" ? 1e6 : m[2] ? 1e3 : 1) : null;
}
const LOADS: Record<string, number> = { "Device:Speaker": 8, "Device:Buzzer": 300, "Motor:Motor_DC": 20, "Motor:Fan": 80, "Device:Lamp": 60 };
const short = (id: string) => id.split(":")[1];

export function kind(id: string) {
  if (/^Device:Battery|^Device:Solar/.test(id)) return "source";
  if (/^Device:LED$|^Diode:|^Device:D_Schottky$/.test(id)) return "diode";
  if (/^Device:(R|Fuse|Polyfuse)$/.test(id)) return "resistor";
  if (/^Switch:SW_(SPST|Push)$/.test(id)) return "switch";
  return id in LOADS ? "load" : "none";
}

function solve(A: number[][], b: number[]) {
  const n = b.length;
  for (let i = 0; i < n; i++) {
    let p = i; for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]];
    for (let r = i + 1; r < n; r++) { const f = A[r][i] / A[i][i]; if (!f) continue; for (let c = i; c < n; c++) A[r][c] -= f * A[i][c]; b[r] -= f * b[i]; }
  }
  const x = Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) { let s = b[i]; for (let c = i + 1; c < n; c++) s -= A[i][c] * x[c]; x[i] = s / A[i][i]; }
  return x;
}

export function simulate(comps: Comp[], nets: Net[], closed: Set<string>, volts: Record<string, number>) {
  const node = new Map<string, number>(); let n = 0;
  nets.forEach(net => { net.pins.forEach(p => node.set(p, n)); n++; });
  const at = (c: Comp, pin: string) => { const k = `${c.uuid}:${pin}`; if (!node.has(k)) node.set(k, n++); return node.get(k)!; };
  const parts = comps.filter(c => kind(c.component_id) !== "none").map(c => {
    const k = kind(c.component_id), id = c.component_id;
    // KiCad diodes: pin 1 cathode, pin 2 anode. Sources: pin 1 positive.
    const a = at(c, k === "diode" ? "2" : "1"), b = at(c, k === "diode" ? "1" : "2");
    let r = LOADS[id] ?? 0.05, assumed = false;
    if (id === "Device:R") { const o = ohms(c.value); r = o ?? 1000; assumed = o === null; }
    const vf = id === "Device:LED" ? 2 : 0.7;
    const e = volts[c.uuid] ?? (id === "Device:Battery_Cell" ? 3.7 : 9);
    return { c, k, a, b, r: Math.max(r, 0.01), vf, e, assumed, on: false };
  });
  let v: number[] = [];
  for (let pass = 0; pass < 40; pass++) {
    const G = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1e-9 : 0))), I = Array(n).fill(0);
    const add = (a: number, b: number, g: number, emf = 0) => { G[a][a] += g; G[b][b] += g; G[a][b] -= g; G[b][a] -= g; I[a] += g * emf; I[b] -= g * emf; };
    for (const p of parts) {
      if (p.k === "source") add(p.a, p.b, 1 / 0.5, p.e);
      else if (p.k === "diode") { if (p.on) add(p.a, p.b, 1 / 15, p.vf); }
      else if (p.k !== "switch" || closed.has(p.c.uuid)) add(p.a, p.b, 1 / (p.k === "switch" ? 0.05 : p.r));
    }
    v = solve(G, I);
    let changed = false;
    for (const p of parts) if (p.k === "diode") { const on = v[p.a] - v[p.b] > p.vf - (p.on ? 1e-6 : 0); if (on !== p.on) { p.on = on; changed = true; } }
    if (!changed) break;
  }
  const results: Result[] = parts.map(p => {
    const u = v[p.a] - v[p.b];
    const amps = p.k === "source" ? (p.e - u) / 0.5 : p.k === "diode" ? (p.on ? (u - p.vf) / 15 : 0) : p.k === "switch" ? (closed.has(p.c.uuid) ? u / 0.05 : 0) : u / p.r;
    const live = Math.abs(amps) > 0.001;
    let state = live ? "powered" : "off", warn: string | undefined;
    if (p.k === "switch") state = closed.has(p.c.uuid) ? "closed" : "open";
    if (p.c.component_id === "Device:LED") state = live ? "lit" : "off";
    if (p.c.component_id.startsWith("Motor:") && live) state = "spinning";
    if (p.c.component_id === "Device:Speaker" && live) state = "DC only: no sound without an audio signal";
    if (p.k === "source" && Math.abs(amps) > 2) warn = "Very high current: probable short circuit";
    if (p.c.component_id === "Device:LED" && amps > 0.025) warn = "LED current too high: add or raise the resistor";
    if (p.c.component_id === "Device:R" && u * amps > 0.25) warn = "Above 0.25 W resistor rating";
    if (p.c.component_id === "Device:Fuse" && Math.abs(amps) > 1) warn = "Above 1 A: fuse would blow";
    if (p.assumed) warn = (warn ? warn + ". " : "") + "No value set, 1k assumed";
    return { ref: p.c.ref, uuid: p.c.uuid, volts: u, amps, state, warn };
  });
  const skipped = comps.filter(c => kind(c.component_id) === "none").map(c => `${c.ref} ${short(c.component_id)}`);
  return { results, skipped };
}
