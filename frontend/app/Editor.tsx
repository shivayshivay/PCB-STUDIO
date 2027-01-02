"use client";
import { useEffect, useRef, useState } from "react";
import { MousePointer2, Spline, Route, CircleDot, Type, Ruler, RotateCw, FlipHorizontal2, Trash2, Undo2, Redo2, Save, SaveAll, Download, Layers } from "lucide-react";
import Panels from "./Panels";
import { api, download } from "./api";
import dynamic from "next/dynamic";
import { PartThumb } from "./Thumbs";
import TestBench from "./TestBench";
const Virtual = dynamic(() => import("./Virtual"), { ssr: false });
import { autoroute } from "./autoroute";
const Viewer3D = dynamic(() => import("./Viewer3D"), { ssr: false, loading: () => <p>Loading 3D…</p> });

type Pt = [number, number];
type Issue = { source: string; severity: string; type: string; message: string; detail: string; target: string | null; ref: string; hint: string };
type Part = { id: string; name: string; reference: string; footprint: { pads: { n: string; shape: string; x: number; y: number; rot: number; w: number; h: number }[] }; pins: { number: string; name: string }[] };
type Comp = { uuid: string; ref: string; component_id: string; value?: string; x_mm: number; y_mm: number; rot_deg: number; side: "front" | "back"; sx: number; sy: number };
type Design = { revision: number; board: { width_mm: number; height_mm: number; radius_mm?: number }; components: Comp[]; no_connect: string[];
  nets: { name: string; pins: string[] }[]; tracks: { uuid: string; layer: string; width_mm: number; pin: string; points: Pt[] }[];
  vias: { uuid: string; x_mm: number; y_mm: number; size_mm: number; drill_mm: number }[]; texts: { uuid: string; x_mm: number; y_mm: number; layer: string; text: string }[] };
type CheckReport = { engine: string; issues: Issue[]; open_pins: { ref: string; component: string; pin: string; name: string }[];
  intentionally_unconnected: { ref: string; component: string; pin: string; name: string }[]; unrouted: Issue[];
  readiness: { name: string; passed: boolean; detail: string }[]; fabrication_ready: boolean };
type KiCadStatus = { available: boolean; path: string; version: string; error: string };

const id = () => Math.random().toString(36).slice(2) + Date.now().toString(36);
const LAYERS = ["F.Cu", "B.Cu", "F.SilkS", "B.SilkS", "Edge.Cuts"];
const TOOLS = [["select", "Select and move (V)", MousePointer2], ["wire", "Wire two pins (W)", Spline], ["track", "Track (X), Enter to finish", Route], ["via", "Via", CircleDot], ["text", "Silkscreen text", Type], ["measure", "Measure (M)", Ruler]] as const;

type Saved = { id: string; name: string; saved: boolean; width_mm: number; height_mm: number; created_at: string; updated_at: string };
export default function Editor({ project, onOpen }: { project: { id: string; name: string }; onOpen: (p: Saved) => void }) {
  const url = `/projects/${project.id}/design`;
  const [parts, setParts] = useState<Part[]>([]), [doc, setDoc] = useState<Design>();
  const [past, setPast] = useState<Design[]>([]), [future, setFuture] = useState<Design[]>([]);
  const [mode, setMode] = useState<"pcb" | "schematic" | "3d" | "test" | "virtual">("pcb"), [tool, setTool] = useState<string>("select");
  const [sel, setSel] = useState(""), [layer, setLayer] = useState("F.Cu"), [hidden, setHidden] = useState<string[]>([]);
  const [grid, setGrid] = useState(1.27), [width, setWidth] = useState(0.25), [label, setLabel] = useState("");
  const [view, setView] = useState({ x: -10, y: -10, w: 140 }), [cursor, setCursor] = useState<Pt>([0, 0]);
  const [route, setRoute] = useState<{ pin: string; points: Pt[] }>(), [from, setFrom] = useState(""), [ruler, setRuler] = useState<Pt[]>([]);
  const [drag, setDrag] = useState<{ id: string; x: number; y: number }>(), [q, setQ] = useState("");
  const [msg, setMsg] = useState(""), [saved, setSaved] = useState<Design>(), [saving, setSaving] = useState(false);
  const [report, setReport] = useState<{ doc: Design } & CheckReport>(), [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState(""), [seconds, setSeconds] = useState(0);
  const results = useRef<HTMLDivElement>(null), restored = useRef(false), reportKey = `check:${project.id}`;
  useEffect(() => { if (!checking) return; setSeconds(0); const t = setInterval(() => setSeconds(s => s + 1), 1000); return () => clearInterval(t); }, [checking]);
  // keep the last result across page reloads, only while the saved design is unchanged
  useEffect(() => {
    if (!doc || restored.current) return;
    restored.current = true;
    try { const old = JSON.parse(localStorage.getItem(reportKey) ?? "null"); if (old && old.revision === latest.current.rev) setReport({ ...old.report, doc }); } catch { /* ignore a bad cache */ }
  }, [doc]);
  const [kicadStatus, setKicadStatus] = useState<KiCadStatus>(), [kicadPath, setKicadPath] = useState(""), [settingKiCad, setSettingKiCad] = useState(false);
  const [exporting, setExporting] = useState("");
  const [help, setHelp] = useState<Record<number, string>>({}), [asking, setAsking] = useState(false);
  const explain = async (n: number, i: Issue) => {
    setAsking(true); setHelp(h => ({ ...h, [n]: "Waiting for Groq..." }));
    try { const r = await api<{ explanation: string; fix: string }>(`/projects/${project.id}/explain`, "POST", { source: i.source, type: i.type, message: i.message, detail: i.detail.slice(0, 600) }); setHelp(h => ({ ...h, [n]: `${r.explanation} Suggested fix (AI, unverified): ${r.fix}` })); }
    catch (e) { setHelp(h => ({ ...h, [n]: (e as Error).message })); }
    setAsking(false);
  };
  const clip = useRef<Comp>(undefined), latest = useRef<{ doc?: Design; saved?: Design; rev: number }>({ rev: 0 });
  latest.current.doc = doc; latest.current.saved = saved;

  useEffect(() => {
    const closeMenus = (event: Event) => {
      document.querySelectorAll<HTMLDetailsElement>("details.menu[open]").forEach(menu => {
        if (event.type === "keydown") {
          if ((event as KeyboardEvent).key === "Escape") menu.open = false;
        } else if (event.type === "pointerdown" && !menu.contains(event.target as Node)) {
          menu.open = false;
        }
      });
    };
    document.addEventListener("pointerdown", closeMenus);
    document.addEventListener("keydown", closeMenus);
    return () => {
      document.removeEventListener("pointerdown", closeMenus);
      document.removeEventListener("keydown", closeMenus);
    };
  }, []);

  useEffect(() => { (async () => {
    try {
      setParts(await api<Part[]>("/components"));
      const d = await api<Design>(url); latest.current.rev = d.revision; setDoc(d); setSaved(d);
    } catch (e) { setMsg((e as Error).message); }
  })(); return () => { const l = latest.current; if (l.doc && l.doc !== l.saved) api(url, "PUT", { ...l.doc, revision: l.rev }).catch(() => alert("Last change was not saved.")); }; }, []);

  const save = async () => {
    if (!doc || saving) return;
    setSaving(true);
    try { const r = await api<{ revision: number }>(url, "PUT", { ...doc, revision: latest.current.rev }); latest.current.rev = r.revision; setSaved(doc); setMsg(""); }
    catch (e) { setMsg("Not saved: " + (e as Error).message); }
    setSaving(false);
  };
  useEffect(() => { if (doc === saved || saving) return; const t = setTimeout(save, 1500); return () => clearTimeout(t); }, [doc, saved, saving]);
  useEffect(() => { const warn = (e: BeforeUnloadEvent) => { if (latest.current.doc !== latest.current.saved) e.preventDefault(); }; addEventListener("beforeunload", warn); return () => removeEventListener("beforeunload", warn); }, []);

  const check = async () => {
    setChecking(true); setMsg(""); setCheckError(""); setReport(undefined); setHelp({});
    try {
      const result = await api<CheckReport>(`/projects/${project.id}/check`, "POST");
      setReport({ doc: doc!, ...result });
      try { localStorage.setItem(reportKey, JSON.stringify({ revision: latest.current.rev, report: result })); } catch { /* storage full or blocked */ }
      setTimeout(() => results.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 100);
    } catch (e) {
      const text = (e as Error).message;
      setCheckError(text === "Not Found" ? "the backend is an old version without the check route. Update it and restart." : text);
    }
    setChecking(false);
  };
  const loadKiCadSettings = async () => {
    try { const result = await api<KiCadStatus>("/settings/kicad"); setKicadStatus(result); setKicadPath(result.path); }
    catch (e) { setMsg((e as Error).message); }
  };
  const saveKiCadSettings = async (path: string) => {
    setSettingKiCad(true); setMsg("");
    try { const result = await api<KiCadStatus>("/settings/kicad", "PUT", { path }); setKicadStatus(result); setKicadPath(result.path); }
    catch (e) { setMsg((e as Error).message); }
    setSettingKiCad(false);
  };
  const locate = (i: Issue) => {
    const c = doc!.components.find(c => c.uuid === i.target), next = i.source === "ERC" ? "schematic" : "pcb";
    setMode(next); setTool("select"); setSel(i.target ?? "");
    const t = doc!.tracks.find(t => t.uuid === i.target), v = doc!.vias.find(v => v.uuid === i.target);
    const at = c ? (next === "pcb" ? [c.x_mm, c.y_mm] : [c.sx, c.sy]) : t ? t.points[0] : v ? [v.x_mm, v.y_mm] : null;
    if (at) setView({ x: at[0] - 30, y: at[1] - 21, w: 60 });
  };
  const state = saving ? "Saving..." : msg.startsWith("Not saved") ? "Save failed" : doc === saved ? "All changes saved" : "Unsaved changes";
  useEffect(() => { document.body.dataset.saveFailed = state === "Save failed" ? "1" : ""; return () => { document.body.dataset.saveFailed = ""; }; }, [state]);
  const saveAs = async () => {
    const name = prompt("Save a copy as", `${project.name} copy`.slice(0, 80));
    if (!name?.trim()) return;
    try { onOpen(await api<Saved>("/projects/import", "POST", { name, design: doc })); }
    catch (e) { setMsg((e as Error).message); }
  };
  const get = async (kind: string, el: HTMLElement) => {
    el.closest("details")?.removeAttribute("open"); setMsg(""); setExporting(kind);
    try { await download(`/projects/${project.id}/export/${kind}`); }
    catch (e) { setMsg((e as Error).message); }
    finally { setExporting(""); }
  };
  const route2 = () => {
    const list = doc!.components.flatMap(c => pads(c).map(p => ({ ...p, thru: !!(p as { thru?: boolean }).thru, layer: c.side === "back" ? 1 : 0 })));
    const r = autoroute(doc!.board, list, doc!.nets, doc!.tracks, doc!.vias, id);
    if (r.tracks.length) commit({ ...doc!, tracks: [...doc!.tracks, ...r.tracks], vias: [...doc!.vias, ...r.vias] });
    setMsg(r.failed.length ? `Could not route ${r.failed.length} connection(s). Move parts apart and try again.` : r.tracks.length ? "Routed. Press Save, then run ERC/DRC." : "Nothing to route: every net already has tracks.");
  };
  const commit = (next: Design) => { setPast(p => [...p.slice(-99), doc!]); setFuture([]); setDoc(next); };
  const undo = () => { if (!past.length) return; setFuture(f => [doc!, ...f]); setDoc(past[past.length - 1]); setPast(past.slice(0, -1)); };
  const redo = () => { if (!future.length) return; setPast(p => [...p, doc!]); setDoc(future[0]); setFuture(future.slice(1)); };
  const snap = (v: number) => +(Math.round(v / grid) * grid).toFixed(3);
  const part = (c: Comp) => parts.find(p => p.id === c.component_id)!;

  const pads = (c: Comp) => part(c).footprint.pads.map(p => {
    const t = c.rot_deg * Math.PI / 180, px = c.side === "back" ? -p.x : p.x;
    return { ...p, key: `${c.uuid}:${p.n}`, ax: c.x_mm + px * Math.cos(t) + p.y * Math.sin(t), ay: c.y_mm - px * Math.sin(t) + p.y * Math.cos(t), angle: c.rot_deg + (c.side === "back" ? -p.rot : p.rot) };
  });
  const symbol = (c: Comp) => part(c).pins.map((p, i) => ({ ...p, key: `${c.uuid}:${p.number}`, ax: c.sx + (i % 2 ? 12 : -12), ay: c.sy + Math.floor(i / 2) * 5 }));
  const netOf = (key: string) => doc!.nets.find(n => n.pins.includes(key));
  const setNoConnect = (key: string, checked: boolean) => commit({ ...doc!, no_connect: checked
    ? [...new Set([...doc!.no_connect, key])] : doc!.no_connect.filter(pin => pin !== key) });

  const add = (p: Part, x: number, y: number) => {
    const used = doc!.components.filter(c => c.ref.replace(/\d+$/, "") === p.reference).map(c => +c.ref.slice(p.reference.length));
    const c: Comp = { uuid: id(), ref: p.reference + (Math.max(0, ...used) + 1), component_id: p.id, value: "", x_mm: snap(x), y_mm: snap(y), rot_deg: 0, side: "front", sx: snap(x), sy: snap(y) };
    commit({ ...doc!, components: [...doc!.components, c] }); setSel(c.uuid);
  };
  const edit = (change: (c: Comp) => Partial<Comp>) => { if (doc!.components.some(c => c.uuid === sel)) commit({ ...doc!, components: doc!.components.map(c => c.uuid === sel ? { ...c, ...change(c) } : c) }); };
  const remove = () => {
    if (!sel) return;
    const gone = (k: string) => k.startsWith(sel + ":");
    const nets = doc!.nets.map(n => ({ ...n, pins: n.pins.filter(k => !gone(k)) })).filter(n => n.pins.length > 1);
    const kept = new Set(nets.flatMap(n => n.pins));
    commit({ ...doc!, nets, no_connect: doc!.no_connect.filter(k => !gone(k)), components: doc!.components.filter(c => c.uuid !== sel), tracks: doc!.tracks.filter(t => t.uuid !== sel && kept.has(t.pin)), vias: doc!.vias.filter(v => v.uuid !== sel), texts: doc!.texts.filter(t => t.uuid !== sel) });
    setSel("");
  };
  const connect = (key: string) => {
    if (!from) return setFrom(key);
    if (key !== from) {
      const a = netOf(from), b = netOf(key);
      let n = 1; while (doc!.nets.some(x => x.name === `N${n}`)) n++;
      const merged = { name: a?.name ?? b?.name ?? `N${n}`, pins: [...new Set([...(a?.pins ?? [from]), ...(b?.pins ?? [key])])] };
      commit({ ...doc!, no_connect: doc!.no_connect.filter(pin => pin !== from && pin !== key), nets: [...doc!.nets.filter(x => x !== a && x !== b), merged] });
    }
    setFrom("");
  };
  const finish = (points: Pt[]) => { if (route && points.length > 1) commit({ ...doc!, tracks: [...doc!.tracks, { uuid: id(), layer, width_mm: width, pin: route.pin, points }] }); setRoute(undefined); };
  const pin = (key: string, at: Pt) => {
    if (tool === "wire") return connect(key);
    const net = netOf(key);
    if (!route) return net ? setRoute({ pin: key, points: [at] }) : setMsg("Wire this pin first. Tracks follow nets.");
    if (net !== netOf(route.pin)) return setMsg("Pad belongs to a different net.");
    finish([...route.points, at]);
  };

  const at = (e: React.MouseEvent<SVGSVGElement>): Pt => { const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(e.currentTarget.getScreenCTM()!.inverse()); return [p.x, p.y]; };
  const down = (e: React.MouseEvent<SVGSVGElement>) => {
    const [x, y] = at(e), pt: Pt = [snap(x), snap(y)], target = (e.target as Element).closest("[data-id]") as SVGElement | null;
    const key = (e.target as SVGElement).dataset.pin;
    setMsg("");
    if (key && (tool === "wire" || tool === "track")) { const p = doc!.components.flatMap((c): { key: string; ax: number; ay: number }[] => mode === "pcb" ? pads(c) : symbol(c)).find(p => p.key === key)!; return pin(key, [p.ax, p.ay]); }
    if (tool === "track" && route) return setRoute({ ...route, points: [...route.points, pt] });
    if (tool === "via" && mode === "pcb") return commit({ ...doc!, vias: [...doc!.vias, { uuid: id(), x_mm: pt[0], y_mm: pt[1], size_mm: 0.8, drill_mm: 0.4 }] });
    if (tool === "text" && mode === "pcb") return label.trim() ? commit({ ...doc!, texts: [...doc!.texts, { uuid: id(), x_mm: pt[0], y_mm: pt[1], layer: layer.startsWith("B") ? "B.SilkS" : "F.SilkS", text: label.trim() }] }) : setMsg("Type the text in the toolbar first.");
    if (tool === "measure") return setRuler(r => r.length === 1 ? [r[0], pt] : [pt]);
    if (tool === "select") { const i = target?.dataset.id ?? ""; setSel(i); if (doc!.components.some(c => c.uuid === i)) setDrag({ id: i, x, y }); }
  };
  const up = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!drag) return;
    const [x, y] = at(e), dx = x - drag.x, dy = y - drag.y; setDrag(undefined);
    if (Math.hypot(dx, dy) < grid / 2) return;
    edit(c => mode === "pcb" ? { x_mm: snap(c.x_mm + dx), y_mm: snap(c.y_mm + dy) } : { sx: snap(c.sx + dx), sy: snap(c.sy + dy) });
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!doc || (e.target as Element).matches("input,select")) return;
      const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
      if (mod && k === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); }
      else if (mod && k === "y") { e.preventDefault(); redo(); }
      else if (mod && k === "s") { e.preventDefault(); save(); }
      else if (mod && k === "c") clip.current = doc.components.find(c => c.uuid === sel);
      else if (mod && k === "v") { const c = clip.current; if (c) add(part(c), c.x_mm + 5, c.y_mm + 5); }
      else if (k === "delete" || k === "backspace") remove();
      else if (k === "r") edit(c => ({ rot_deg: (c.rot_deg + 90) % 360 }));
      else if (k === "escape") { setRoute(undefined); setFrom(""); setRuler([]); }
      else if (k === "enter" && route) finish(route.points);
      else if (k === "v") setTool("select"); else if (k === "w") setTool("wire"); else if (k === "x") setTool("track"); else if (k === "m") setTool("measure");
    };
    addEventListener("keydown", key); return () => removeEventListener("keydown", key);
  });

  if (!doc || !parts.length) return <p>{msg || "Loading design…"}</p>;
  const pcb = mode === "pcb", show = (l: string) => !hidden.includes(l);
  const selected = doc.components.find(c => c.uuid === sel);
  const inspect = (c: Comp) => { setMode("schematic"); setTool("select"); setSel(c.uuid); setView({ x: c.sx - 30, y: c.sy - 15, w: 60 }); };
  const openPins = doc.components.flatMap(c => part(c).pins.filter(p => !netOf(`${c.uuid}:${p.number}`)).map(p => ({ c, p, key: `${c.uuid}:${p.number}` })));
  const open = openPins.length;
  const poly = (p: Pt[]) => p.map(x => x.join(",")).join(" ");
  const setShape = (kind: string) => {
    const { width_mm: w, height_mm: h } = doc.board, s = Math.min(w, h);
    const board = kind === "rectangle" ? { width_mm: w, height_mm: h, radius_mm: 0 }
      : kind === "square" ? { width_mm: s, height_mm: s, radius_mm: 0 }
      : kind === "circle" ? { width_mm: s, height_mm: s, radius_mm: s / 2 }
      : kind === "oval" ? { width_mm: w, height_mm: h, radius_mm: s / 2 }
      : { width_mm: w, height_mm: h, radius_mm: Math.min(5, s / 4) };
    commit({ ...doc, board });
  };
  const resize = (k: "width_mm" | "height_mm", v: number) => { if (v > 0 && v <= 500) commit({ ...doc, board: { ...doc.board, [k]: v } }); };

  const errorCount = report?.issues.filter(i => i.severity === "error").length ?? 0;
  const checkLine = checking ? `ERC/DRC running: ${seconds} s.`
    : checkError ? `ERC/DRC could not run: ${checkError}`
    : report?.doc === doc ? `ERC/DRC finished: ${errorCount} error(s), ${report!.issues.length - errorCount} warning(s).`
    : report ? "Design changed. Press Run ERC/DRC again." : "ERC/DRC not run yet. Press Run ERC/DRC.";

  return <>
    <div className="bar">
      <b>{project.name}</b>
      <button title="Save project (Ctrl+S)" onClick={save}><Save />Save</button>
      <button title="Save project as a copy" onClick={saveAs}><SaveAll />Save as</button>
      <details className="menu"><summary title="Download project"><Download />Download</summary><div>
        {doc !== saved && <p className="mono" role="status">Press Save first. Downloads are off until your changes are saved.</p>}
        {([["json", "Export Project JSON"], ["manual", "Complete Engineering PDF (A4)"], ["bom-pdf", "Bill of Materials (PDF)"],
          ["bom", "Bill of Materials (CSV)"], ["gerbers", "Export PCB Manufacturing Files"],
          ["package", "Download Complete PCB Project Package"], ["kicad", "KiCad design files (.zip)"]] as const).map(([k, l]) =>
          <button key={k} disabled={doc !== saved || !!exporting} onClick={e => get(k, e.currentTarget)}>{exporting === k ? "Generating..." : l}</button>)}
        <details onToggle={e => e.currentTarget.open && loadKiCadSettings()}><summary>KiCad CLI settings</summary>
          {kicadStatus && <p className={kicadStatus.available ? "mono" : "err"} role="status">{kicadStatus.available ? `Detected ${kicadStatus.version}` : kicadStatus.error}</p>}
          <label>Exact kicad-cli.exe path<input aria-label="Exact KiCad CLI path" value={kicadPath} onChange={e => setKicadPath(e.target.value)} placeholder="C:\\Program Files\\KiCad\\9.0\\bin\\kicad-cli.exe" /></label>
          <button disabled={settingKiCad} onClick={() => saveKiCadSettings(kicadPath)}>{settingKiCad ? "Checking KiCad..." : "Validate and use path"}</button>
          <button disabled={settingKiCad} onClick={() => saveKiCadSettings("")}>Auto-detect KiCad</button>
          <p className="mono">The selected path is used by this backend process until it restarts. KICAD_CLI environment configuration takes priority.</p>
        </details>
      </div></details>
      <span className={state === "Save failed" ? "mono err" : "mono"} role="status" aria-label="Save status">{state}</span>
      <button title="Undo (Ctrl+Z)" disabled={!past.length} onClick={undo}><Undo2 size={15} /></button>
      <button title="Redo (Ctrl+Y)" disabled={!future.length} onClick={redo}><Redo2 size={15} /></button>
      {mode !== "3d" && mode !== "virtual" && TOOLS.filter(t => pcb || ["select", "wire", "measure"].includes(t[0])).map(([t, tip, Icon]) => <button key={t} title={tip} aria-pressed={tool === t} onClick={() => { setTool(t); setRoute(undefined); setFrom(""); }}><Icon size={15} /></button>)}
      <button title="Rotate (R)" disabled={!selected} onClick={() => edit(c => ({ rot_deg: (c.rot_deg + 90) % 360 }))}><RotateCw size={15} /></button>
      <button title="Flip to other side" disabled={!selected} onClick={() => edit(c => ({ side: c.side === "front" ? "back" : "front" }))}><FlipHorizontal2 size={15} /></button>
      <button title="Delete (Del)" disabled={!sel} onClick={remove}><Trash2 size={15} /></button>
      <button onClick={check} disabled={checking || doc !== saved} title={doc !== saved ? "Waiting for save" : "Run KiCad ERC and DRC"}>{checking ? "Checking" : "Run ERC/DRC"}</button>
      <button disabled={!doc.nets.length} onClick={route2}>Auto route</button>
      <select aria-label="View" value={mode} onChange={e => { setMode(e.target.value as "pcb"); setTool("select"); setRoute(undefined); setFrom(""); setRuler([]); setView({ x: -20, y: -20, w: 200 }); }}><option value="pcb">PCB</option><option value="schematic">Schematic</option><option value="3d">3D</option><option value="test">Test</option><option value="virtual">Virtual</option></select>
      <select aria-label="Grid" value={grid} onChange={e => setGrid(+e.target.value)}>{[0.25, 0.5, 1.27, 2.54].map(g => <option key={g} value={g}>{g} mm grid</option>)}</select>
      {tool === "track" && <label>Track mm<input type="number" step="0.05" min="0.1" max="10" value={width} onChange={e => setWidth(Math.min(10, Math.max(0.1, +e.target.value)))} /></label>}
      {tool === "text" && <input aria-label="Silkscreen text" placeholder="Text" maxLength={80} value={label} onChange={e => setLabel(e.target.value)} />}
    </div>
    <Panels pid={project.id} doc={doc} parts={parts} commit={commit} clean={doc === saved} restored={d => { latest.current.rev = d.revision; setPast(x => [...x, doc]); setFuture([]); setDoc(d); setSaved(d); setSel(""); }} />
    <div className="work">
      <section className="pane">
        <input aria-label="Search parts" placeholder="Search parts" value={q} onChange={e => setQ(e.target.value)} />
        {parts.filter(p => p.id.toLowerCase().includes(q.toLowerCase())).map(p => <button key={p.id} draggable onDragStart={e => e.dataTransfer.setData("text/plain", p.id)} onDoubleClick={() => add(p, doc.board.width_mm / 2, doc.board.height_mm / 2)} title="Drag to canvas or double-click"><PartThumb part={p} />{p.name}</button>)}
      </section>
      {mode === "virtual" ? <Virtual key={project.id} doc={doc} parts={parts as any} /> : mode === "test" ? <TestBench key={project.id} doc={doc} openPins={open} /> : mode === "3d" ? <Viewer3D doc={doc} parts={parts as any} sel={sel} onSelect={setSel} hidden={hidden} /> : <svg className="board canvas" viewBox={`${view.x} ${view.y} ${view.w} ${view.w * 0.7}`} onMouseDown={down} onMouseUp={up}
        onMouseMove={e => { const [x, y] = at(e); setCursor([snap(x), snap(y)]); if (e.buttons === 4) { const s = view.w / e.currentTarget.clientWidth; setView(v => ({ ...v, x: v.x - e.movementX * s, y: v.y - e.movementY * s })); } }}
        onWheel={e => { const [x, y] = at(e), f = Math.min(1000, Math.max(10, view.w * (e.deltaY > 0 ? 1.15 : 0.87))) / view.w; setView({ x: x - (x - view.x) * f, y: y - (y - view.y) * f, w: view.w * f }); }}
        onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); const p = parts.find(p => p.id === e.dataTransfer.getData("text/plain")); if (p) add(p, ...at(e)); }}>
        {pcb && show("Edge.Cuts") && <rect width={doc.board.width_mm} height={doc.board.height_mm} rx={doc.board.radius_mm ?? 0} fill="none" stroke="var(--cu)" strokeWidth={0.2} />}
        {pcb && doc.tracks.filter(t => show(t.layer)).map(t => <polyline key={t.uuid} data-id={t.uuid} points={poly(t.points)} fill="none" stroke={t.layer === "F.Cu" ? "#ff5a4f" : "#4da3ff"} strokeWidth={Math.max(t.width_mm, view.w / 350)} strokeLinecap="round" opacity={sel === t.uuid ? 1 : 0.8} />)}
        {doc.components.map(c => <g key={c.uuid} data-id={c.uuid}>
          {pcb ? pads(c).map((p, i) => <rect key={i} data-pin={netPin(c, p.n) ? p.key : undefined} x={p.ax - p.w / 2} y={p.ay - p.h / 2} width={p.w} height={p.h} rx={p.shape === "circle" || p.shape === "oval" ? Math.min(p.w, p.h) / 2 : 0} transform={`rotate(${-p.angle} ${p.ax} ${p.ay})`} fill={from === p.key ? "var(--text)" : c.side === "back" ? "var(--teal)" : "var(--cu)"} />)
            : <><rect x={c.sx - 9} y={c.sy - 4} width={18} height={Math.ceil(part(c).pins.length / 2) * 5 + 3} fill="var(--panel)" stroke="var(--dim)" strokeWidth={0.3} />
              {symbol(c).map((p, i) => <g key={p.key}><line x1={p.ax} y1={p.ay} x2={p.ax + (i % 2 ? -3 : 3)} y2={p.ay} stroke="var(--dim)" strokeWidth={0.3} /><circle data-pin={p.key} cx={p.ax} cy={p.ay} r={1.1} fill={from === p.key ? "var(--text)" : "var(--cu)"} /><text x={p.ax} y={p.ay - 1.4} fontSize={1.8} textAnchor="middle" fill="var(--dim)">{p.number}{p.name !== "~" ? " " + p.name : ""}</text></g>)}</>}
          {(!pcb || show(c.side === "back" ? "B.SilkS" : "F.SilkS")) && <text x={pcb ? c.x_mm : c.sx} y={(pcb ? c.y_mm : c.sy) - 5} fontSize={2.5} textAnchor="middle" fill={sel === c.uuid ? "var(--cu)" : "var(--text)"}>{c.ref}</text>}
        </g>)}
        {doc.nets.map(n => { const p = doc.components.flatMap((c): { key: string; ax: number; ay: number }[] => pcb ? pads(c) : symbol(c)).filter(p => n.pins.includes(p.key)); return <g key={n.name} pointerEvents="none">
          {p.slice(1).map((b, i) => <line key={i} x1={p[i].ax} y1={p[i].ay} x2={b.ax} y2={b.ay} stroke={pcb ? "var(--dim)" : "var(--teal)"} strokeWidth={pcb ? 0.1 : 0.35} strokeDasharray={pcb ? "0.6" : undefined} />)}</g>; })}
        {pcb && doc.vias.map(v => <g key={v.uuid} data-id={v.uuid}><circle cx={v.x_mm} cy={v.y_mm} r={v.size_mm / 2} fill="var(--dim)" /><circle cx={v.x_mm} cy={v.y_mm} r={v.drill_mm / 2} fill="var(--bg)" /></g>)}
        {pcb && doc.texts.filter(t => show(t.layer)).map(t => <text key={t.uuid} data-id={t.uuid} x={t.x_mm} y={t.y_mm} fontSize={2} fill={sel === t.uuid ? "var(--cu)" : "var(--text)"}>{t.text}</text>)}
        {route && <polyline points={poly([...route.points, cursor])} fill="none" stroke="var(--text)" strokeWidth={width} pointerEvents="none" />}
        {tool === "measure" && ruler.length > 0 && (() => { const b = ruler[1] ?? cursor; return <g pointerEvents="none"><polyline points={poly([ruler[0], b])} stroke="var(--text)" strokeWidth={0.2} /><text x={b[0]} y={b[1]} fontSize={2.5} fill="var(--text)">{Math.hypot(b[0] - ruler[0][0], b[1] - ruler[0][1]).toFixed(2)} mm</text></g>; })()}
      </svg>}
      <section>
        <h2>{selected ? selected.ref : "Board"}</h2>
        {selected ? <div className="mono">{selected.component_id}<br />X {selected.x_mm} Y {selected.y_mm} mm<br />Rotation {selected.rot_deg}°, {selected.side}<br />
          <label>Component value<input aria-label={`${selected.ref} value`} maxLength={80} value={selected.value ?? ""} onChange={e => edit(() => ({ value: e.target.value }))} /></label>
          {part(selected).pins.map(p => {
          const key = `${selected.uuid}:${p.number}`, net = netOf(key);
          return <label key={p.number} className="mono">{p.number} {p.name}: {net?.name ?? (doc.no_connect.includes(key) ? "intentional NC" : "open")}
            {!net && <input type="checkbox" aria-label={`${selected.ref} pin ${p.number} intentionally unconnected`} checked={doc.no_connect.includes(key)} onChange={e => setNoConnect(key, e.target.checked)} />}
          </label>;
        })}</div>
          : ([<label key="shape">Shape<select value="" onChange={e => setShape(e.target.value)}><option value="" disabled>Choose...</option>
              {["rectangle", "square", "circle", "oval", "rounded"].map(n => <option key={n} value={n}>{n}</option>)}</select></label>,
            <label key="radius">Corner radius (mm)<input key={doc.board.radius_mm ?? 0} type="number" min="0" max="250" defaultValue={doc.board.radius_mm ?? 0} onBlur={e => { const v = +e.target.value; if (v >= 0 && v <= 250 && v !== (doc.board.radius_mm ?? 0)) commit({ ...doc, board: { ...doc.board, radius_mm: v } }); }} /></label>]).concat((["width_mm", "height_mm"] as const).map(k => <label key={k}>{k === "width_mm" ? "Width" : "Height"} (mm)<input key={doc.board[k]} type="number" defaultValue={doc.board[k]} onBlur={e => +e.target.value !== doc.board[k] && resize(k, +e.target.value)} /></label>))}
        <h2 title="PCB layers"><Layers /> Layers</h2>{LAYERS.map(l => <div key={l} className="mono"><input type="checkbox" aria-label={`Show ${l}`} checked={show(l)} onChange={() => setHidden(h => show(l) ? [...h, l] : h.filter(x => x !== l))} /><button aria-pressed={layer === l} disabled={!l.endsWith("Cu")} onClick={() => setLayer(l)}>{l}</button></div>)}
      </section>
    </div>
    <div className={checkError ? "check-status err" : "check-status"} role="status" aria-label="ERC/DRC status"><b>{checkLine}</b>
      {checking && <span> This can take several minutes on some PCs. Keep this page open.</span>}
      {report?.doc === doc && <button onClick={() => results.current?.scrollIntoView({ behavior: "smooth" })}>Show results</button>}</div>
    <div ref={results} />
    <p className="mono" role="status">X {cursor[0]} Y {cursor[1]} mm, layer {layer}. {doc.components.length} parts, {doc.nets.length} nets, {doc.tracks.length} tracks, {open} open pins ({doc.no_connect.length} intentionally unconnected). {checkLine} {exporting ? "Generating export..." : ""} <span className="err">{msg}</span></p>
    {openPins.length > 0 && <details className="checks"><summary>Unconnected pin review ({openPins.length}; {openPins.filter(x => !doc.no_connect.includes(x.key)).length} need a connection or explicit no-connect)</summary>
      <p>This is a Studio connectivity list, not an ERC or DRC result. ERC findings come from KiCad checking the schematic; DRC findings come from KiCad checking the board. Tick no-connect only for pins you intend to leave unused.</p>
      {openPins.map(({ c, p, key }) => <p className="mono" key={key}><button onClick={() => inspect(c)} title={`Show ${c.ref} in the schematic`}>Inspect</button> {c.ref} {part(c).name}, pin {p.number}{p.name ? ` (${p.name})` : ""}, type {(p as { type?: string }).type?.replace(/_/g, " ") ?? "unknown"}{(p as { type?: string }).type === "no_connect" ? " (marked not-connected by the library)" : ""}: {doc.no_connect.includes(key) ? "intentionally unconnected" : "not assigned to a net"}
        {!netOf(key) && <label>Intentional no-connect <input type="checkbox" aria-label={`${c.ref} pin ${p.number} intentionally unconnected`} checked={doc.no_connect.includes(key)} onChange={e => setNoConnect(key, e.target.checked)} /></label>}
      </p>)}
    </details>}
    {report?.doc === doc && (() => {
      const errors = report.issues.filter(i => i.severity === "error").length, warnings = report.issues.length - errors;
      return <section className="checks" aria-label="Check results">
        <h2 className={errors ? "err" : warnings ? "warn" : "ok"}>{errors ? "Failed" : warnings ? "Completed with warnings" : "Validation ran"}: {errors} errors, {warnings} warnings <span className="mono">({report.engine})</span></h2>
        <h3 className={report.fabrication_ready ? "ok" : "warn"}>Manufacturing readiness: {report.fabrication_ready ? "Ready" : "Not ready"}</h3>
        {report.readiness.map(item => <p key={item.name} className={item.passed ? "mono" : "warn"}>{item.passed ? "☑" : "☐"} {item.name}{item.detail ? ` — ${item.detail}` : ""}</p>)}
        {report.unrouted.length > 0 && <p className="warn">Unrouted connections/missing tracks are listed in the KiCad DRC findings below.</p>}
        {report.issues.map((i, n) => <div key={n} className="finding"><button onClick={() => locate(i)}>
          <b className={i.severity === "error" ? "err" : "warn"}>{i.source} {i.severity}</b> <span className="mono">{i.ref}</span> {i.message}
          <span className="mono">{i.detail} {i.hint}</span></button>
          <button disabled={asking} onClick={() => explain(n, i)}>Explain with AI</button>{help[n] && <p role="status">{help[n]}</p>}</div>)}
      </section>;
    })()}
  </>;

  function netPin(c: Comp, n: string) { return part(c).pins.some(p => p.number === n); }
}
