"use client";
import { useEffect, useRef, useState } from "react";
import { MousePointer2, Spline, Route, CircleDot, Type, Ruler, RotateCw, FlipHorizontal2, Trash2, Undo2, Redo2, Save } from "lucide-react";
import { api } from "./api";
import dynamic from "next/dynamic";
const Viewer3D = dynamic(() => import("./Viewer3D"), { ssr: false, loading: () => <p>Loading 3D…</p> });

type Pt = [number, number];
type Part = { id: string; name: string; reference: string; footprint: { pads: { n: string; shape: string; x: number; y: number; rot: number; w: number; h: number }[] }; pins: { number: string; name: string }[] };
type Comp = { uuid: string; ref: string; component_id: string; x_mm: number; y_mm: number; rot_deg: number; side: "front" | "back"; sx: number; sy: number };
type Design = { revision: number; board: { width_mm: number; height_mm: number }; components: Comp[];
  nets: { name: string; pins: string[] }[]; tracks: { uuid: string; layer: string; width_mm: number; pin: string; points: Pt[] }[];
  vias: { uuid: string; x_mm: number; y_mm: number; size_mm: number; drill_mm: number }[]; texts: { uuid: string; x_mm: number; y_mm: number; layer: string; text: string }[] };

const id = () => Math.random().toString(36).slice(2) + Date.now().toString(36);
const LAYERS = ["F.Cu", "B.Cu", "F.SilkS", "B.SilkS", "Edge.Cuts"];
const TOOLS = [["select", "Select and move (V)", MousePointer2], ["wire", "Wire two pins (W)", Spline], ["track", "Track (X), Enter to finish", Route], ["via", "Via", CircleDot], ["text", "Silkscreen text", Type], ["measure", "Measure (M)", Ruler]] as const;

export default function Editor({ project }: { project: { id: string; name: string } }) {
  const url = `/projects/${project.id}/design`;
  const [parts, setParts] = useState<Part[]>([]), [doc, setDoc] = useState<Design>();
  const [past, setPast] = useState<Design[]>([]), [future, setFuture] = useState<Design[]>([]);
  const [mode, setMode] = useState<"pcb" | "schematic" | "3d">("pcb"), [tool, setTool] = useState<string>("select");
  const [sel, setSel] = useState(""), [layer, setLayer] = useState("F.Cu"), [hidden, setHidden] = useState<string[]>([]);
  const [grid, setGrid] = useState(1.27), [width, setWidth] = useState(0.25), [label, setLabel] = useState("");
  const [view, setView] = useState({ x: -10, y: -10, w: 140 }), [cursor, setCursor] = useState<Pt>([0, 0]);
  const [route, setRoute] = useState<{ pin: string; points: Pt[] }>(), [from, setFrom] = useState(""), [ruler, setRuler] = useState<Pt[]>([]);
  const [drag, setDrag] = useState<{ id: string; x: number; y: number }>(), [q, setQ] = useState("");
  const [aiIdea, setAiIdea] = useState(""), [aiBusy, setAiBusy] = useState(false);
  const [msg, setMsg] = useState(""), [saved, setSaved] = useState<Design>(), [saving, setSaving] = useState(false);
  const clip = useRef<Comp>(undefined), latest = useRef<{ doc?: Design; saved?: Design; rev: number }>({ rev: 0 });
  latest.current.doc = doc; latest.current.saved = saved;

  useEffect(() => { (async () => {
    try {
      setParts(await api<Part[]>("/components"));
      const d = await api<Design>(url); latest.current.rev = d.revision; setDoc(d); setSaved(d);
    } catch (e) { setMsg((e as Error).message); }
  })(); return () => { const l = latest.current; if (l.doc && l.doc !== l.saved) api(url, "PUT", { ...l.doc, revision: l.rev }).catch(() => alert("Last change was not saved.")); }; }, []);

  const generateFromIdea = async () => {
    if (aiIdea.trim().length < 12 || aiBusy) return;
    if (!confirm("Generate an AI PCB draft? Applying it will replace the current components, nets, tracks, vias and texts in this project. You can undo the change immediately.")) return;
    setAiBusy(true); setMsg("AI is analyzing your idea and building a PCB draft…");
    try {
      const result = await api<{ summary: string; assumptions: string[]; warnings: string[]; design: Design }>(`/projects/${project.id}/ai-design`, "POST", { idea: aiIdea.trim() });
      commit(result.design);
      setSel(""); setMode("pcb"); setTool("select");
      const details = [result.summary, ...result.assumptions.map(x => "Assumption: " + x), ...result.warnings.map(x => "Warning: " + x), "Draft includes component placement and logical nets. Tracks are not autorouted; run ERC/DRC and route before fabrication."].join("\n");
      setMsg(details);
    } catch (error) {
      setMsg("AI design failed: " + (error as Error).message);
    } finally { setAiBusy(false); }
  };

  const save = async () => {
    if (!doc || saving) return;
    setSaving(true);
    try { const r = await api<{ revision: number }>(url, "PUT", { ...doc, revision: latest.current.rev }); latest.current.rev = r.revision; setSaved(doc); setMsg(""); }
    catch (e) { setMsg("Not saved: " + (e as Error).message); }
    setSaving(false);
  };
  useEffect(() => { if (doc === saved || saving) return; const t = setTimeout(save, 1500); return () => clearTimeout(t); }, [doc, saved, saving]);
  useEffect(() => { const warn = (e: BeforeUnloadEvent) => { if (latest.current.doc !== latest.current.saved) e.preventDefault(); }; addEventListener("beforeunload", warn); return () => removeEventListener("beforeunload", warn); }, []);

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

  const add = (p: Part, x: number, y: number) => {
    const used = doc!.components.filter(c => c.ref.replace(/\d+$/, "") === p.reference).map(c => +c.ref.slice(p.reference.length));
    const c: Comp = { uuid: id(), ref: p.reference + (Math.max(0, ...used) + 1), component_id: p.id, x_mm: snap(x), y_mm: snap(y), rot_deg: 0, side: "front", sx: snap(x), sy: snap(y) };
    commit({ ...doc!, components: [...doc!.components, c] }); setSel(c.uuid);
  };
  const edit = (change: (c: Comp) => Partial<Comp>) => { if (doc!.components.some(c => c.uuid === sel)) commit({ ...doc!, components: doc!.components.map(c => c.uuid === sel ? { ...c, ...change(c) } : c) }); };
  const remove = () => {
    if (!sel) return;
    const gone = (k: string) => k.startsWith(sel + ":");
    const nets = doc!.nets.map(n => ({ ...n, pins: n.pins.filter(k => !gone(k)) })).filter(n => n.pins.length > 1);
    const kept = new Set(nets.flatMap(n => n.pins));
    commit({ ...doc!, nets, components: doc!.components.filter(c => c.uuid !== sel), tracks: doc!.tracks.filter(t => t.uuid !== sel && kept.has(t.pin)), vias: doc!.vias.filter(v => v.uuid !== sel), texts: doc!.texts.filter(t => t.uuid !== sel) });
    setSel("");
  };
  const connect = (key: string) => {
    if (!from) return setFrom(key);
    if (key !== from) {
      const a = netOf(from), b = netOf(key);
      let n = 1; while (doc!.nets.some(x => x.name === `N${n}`)) n++;
      const merged = { name: a?.name ?? b?.name ?? `N${n}`, pins: [...new Set([...(a?.pins ?? [from]), ...(b?.pins ?? [key])])] };
      commit({ ...doc!, nets: [...doc!.nets.filter(x => x !== a && x !== b), merged] });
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
  const open = doc.components.flatMap(c => part(c).pins.map(p => `${c.uuid}:${p.number}`)).filter(k => !netOf(k)).length;
  const poly = (p: Pt[]) => p.map(x => x.join(",")).join(" ");
  const resize = (k: "width_mm" | "height_mm", v: number) => { if (v > 0 && v <= 500) commit({ ...doc, board: { ...doc.board, [k]: v } }); };

  return <>
    <div className="bar">
      <b>{project.name}</b>
      <button title="Save (Ctrl+S)" onClick={save}><Save size={15} />{saving ? "Saving" : doc === saved ? "Saved" : "Save"}</button>
      <button title="Undo (Ctrl+Z)" disabled={!past.length} onClick={undo}><Undo2 size={15} /></button>
      <button title="Redo (Ctrl+Y)" disabled={!future.length} onClick={redo}><Redo2 size={15} /></button>
      {mode !== "3d" && TOOLS.filter(t => pcb || ["select", "wire", "measure"].includes(t[0])).map(([t, tip, Icon]) => <button key={t} title={tip} aria-pressed={tool === t} onClick={() => { setTool(t); setRoute(undefined); setFrom(""); }}><Icon size={15} /></button>)}
      <button title="Rotate (R)" disabled={!selected} onClick={() => edit(c => ({ rot_deg: (c.rot_deg + 90) % 360 }))}><RotateCw size={15} /></button>
      <button title="Flip to other side" disabled={!selected} onClick={() => edit(c => ({ side: c.side === "front" ? "back" : "front" }))}><FlipHorizontal2 size={15} /></button>
      <button title="Delete (Del)" disabled={!sel} onClick={remove}><Trash2 size={15} /></button>
      <select aria-label="View" value={mode} onChange={e => { setMode(e.target.value as "pcb"); setTool("select"); setRoute(undefined); setFrom(""); setRuler([]); setView({ x: -20, y: -20, w: 200 }); }}><option value="pcb">PCB</option><option value="schematic">Schematic</option><option value="3d">3D</option></select>
      <select aria-label="Grid" value={grid} onChange={e => setGrid(+e.target.value)}>{[0.25, 0.5, 1.27, 2.54].map(g => <option key={g} value={g}>{g} mm grid</option>)}</select>
      {tool === "track" && <label>Track mm<input type="number" step="0.05" min="0.1" max="10" value={width} onChange={e => setWidth(Math.min(10, Math.max(0.1, +e.target.value)))} /></label>}
      {tool === "text" && <input aria-label="Silkscreen text" placeholder="Text" maxLength={80} value={label} onChange={e => setLabel(e.target.value)} />}
    </div>
    <section className="ai-design-panel">
      <label htmlFor="ai-pcb-idea"><b>Build PCB from an idea</b></label>
      <textarea id="ai-pcb-idea" value={aiIdea} onChange={e => setAiIdea(e.target.value)} maxLength={6000}
        placeholder="Describe what your circuit should do, its input voltage, outputs, sensors, connectors, size and any preferred components…" rows={3} />
      <button className="primary" disabled={aiBusy || aiIdea.trim().length < 12} onClick={generateFromIdea}>
        {aiBusy ? "Generating PCB draft…" : "Generate PCB with AI"}
      </button>
      <small>AI uses the installed component library. Review all connections and ratings; this draft is not fabrication-ready until routed and checked.</small>
    </section>
    <div className="work">
      <section className="pane">
        <input aria-label="Search parts" placeholder="Search parts" value={q} onChange={e => setQ(e.target.value)} />
        {parts.filter(p => p.id.toLowerCase().includes(q.toLowerCase())).map(p => <button key={p.id} draggable onDragStart={e => e.dataTransfer.setData("text/plain", p.id)} onDoubleClick={() => add(p, doc.board.width_mm / 2, doc.board.height_mm / 2)} title="Drag to canvas or double-click">{p.name}</button>)}
      </section>
      {mode === "3d" ? <Viewer3D doc={doc} parts={parts as any} sel={sel} onSelect={setSel} hidden={hidden} /> : <svg className="board canvas" viewBox={`${view.x} ${view.y} ${view.w} ${view.w * 0.7}`} onMouseDown={down} onMouseUp={up}
        onMouseMove={e => { const [x, y] = at(e); setCursor([snap(x), snap(y)]); if (e.buttons === 4) { const s = view.w / e.currentTarget.clientWidth; setView(v => ({ ...v, x: v.x - e.movementX * s, y: v.y - e.movementY * s })); } }}
        onWheel={e => { const [x, y] = at(e), f = Math.min(1000, Math.max(10, view.w * (e.deltaY > 0 ? 1.15 : 0.87))) / view.w; setView({ x: x - (x - view.x) * f, y: y - (y - view.y) * f, w: view.w * f }); }}
        onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); const p = parts.find(p => p.id === e.dataTransfer.getData("text/plain")); if (p) add(p, ...at(e)); }}>
        {pcb && show("Edge.Cuts") && <rect width={doc.board.width_mm} height={doc.board.height_mm} fill="none" stroke="var(--cu)" strokeWidth={0.2} />}
        {pcb && doc.tracks.filter(t => show(t.layer)).map(t => <polyline key={t.uuid} data-id={t.uuid} points={poly(t.points)} fill="none" stroke={t.layer === "F.Cu" ? "var(--err)" : "var(--teal)"} strokeWidth={t.width_mm} strokeLinecap="round" opacity={sel === t.uuid ? 1 : 0.8} />)}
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
        {selected ? <p className="mono">{selected.component_id}<br />X {selected.x_mm} Y {selected.y_mm} mm<br />Rotation {selected.rot_deg}°, {selected.side}<br />{part(selected).pins.map(p => <span key={p.number}>{p.number} {p.name}: {netOf(`${selected.uuid}:${p.number}`)?.name ?? "open"}<br /></span>)}</p>
          : (["width_mm", "height_mm"] as const).map(k => <label key={k}>{k === "width_mm" ? "Width" : "Height"} (mm)<input key={doc.board[k]} type="number" defaultValue={doc.board[k]} onBlur={e => +e.target.value !== doc.board[k] && resize(k, +e.target.value)} /></label>)}
        <h2>Layers</h2>{LAYERS.map(l => <div key={l} className="mono"><input type="checkbox" aria-label={`Show ${l}`} checked={show(l)} onChange={() => setHidden(h => show(l) ? [...h, l] : h.filter(x => x !== l))} /><button aria-pressed={layer === l} disabled={!l.endsWith("Cu")} onClick={() => setLayer(l)}>{l}</button></div>)}
      </section>
    </div>
    <p className="mono" role="status">X {cursor[0]} Y {cursor[1]} mm, layer {layer}. {doc.components.length} parts, {doc.nets.length} nets, {doc.tracks.length} tracks, {open} open pins. ERC/DRC not run. <span className="err">{msg}</span></p>
  </>;

  function netPin(c: Comp, n: string) { return part(c).pins.some(p => p.number === n); }
}
