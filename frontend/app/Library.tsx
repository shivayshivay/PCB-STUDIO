"use client";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { api } from "./api";
import { PartThumb } from "./Thumbs";

const Viewer3D = dynamic(() => import("./Viewer3D"), { ssr: false });
type Pad = { n: string; shape: string; x: number; y: number; rot: number; w: number; h: number; thru: boolean; drill: number };
type Part = { id: string; name: string; category: string; description: string; keywords: string; datasheet: string; source: string; model3d: any;
  pins: { number: string; name: string; type: string }[]; footprint: { ref: string; pads: Pad[] } | null };
type Project = { id: string; name: string; width_mm: number; height_mm: number };

function PinDiagram({ pins }: { pins: Part["pins"] }) {
  const half = Math.ceil(pins.length / 2), h = half * 16 + 16;
  return <svg viewBox={`0 0 260 ${h}`} width="100%" role="img" aria-label="Pin diagram">
    <rect x="70" y="4" width="120" height={h - 8} fill="none" stroke="var(--text)" />
    {pins.map((p, i) => { const left = i < half, y = 20 + (left ? i : i - half) * 16; return <g key={p.number} fontSize="9" fill="var(--text)">
      <line x1={left ? 45 : 190} x2={left ? 70 : 215} y1={y} y2={y} stroke="var(--cu)" />
      <text x={left ? 42 : 218} y={y + 3} textAnchor={left ? "end" : "start"}>{p.number}</text>
      <text x={left ? 74 : 186} y={y + 3} textAnchor={left ? "start" : "end"}>{p.name === "~" ? "" : p.name.slice(0, 10)}</text></g>; })}
  </svg>;
}

const span = (pads: Pad[], a: "x" | "y") => (Math.max(...pads.map(p => p[a])) - Math.min(...pads.map(p => p[a]))).toFixed(2);

function scene(part: Part) {
  const pads = part.footprint!.pads;
  const x = Math.min(...pads.map(p => p.x - p.w / 2)) - 3, y = Math.min(...pads.map(p => p.y - p.h / 2)) - 3;
  const w = Math.max(...pads.map(p => p.x + p.w / 2)) - x + 3, h = Math.max(...pads.map(p => p.y + p.h / 2)) - y + 3;
  return { board: { width_mm: w, height_mm: h }, tracks: [], vias: [],
    components: [{ uuid: "preview", ref: "", component_id: part.id, x_mm: -x, y_mm: -y, rot_deg: 0, side: "front" }] };
}

export default function Library(_: { project: null }) {
  const [all, setAll] = useState<Part[]>([]), [projects, setProjects] = useState<Project[]>([]);
  const [q, setQ] = useState(""), [category, setCategory] = useState(""), [id, setId] = useState(""), [target, setTarget] = useState("");
  const [three, setThree] = useState(false), [note, setNote] = useState("");
  useEffect(() => {
    api<Part[]>("/components").then(setAll).catch(e => setNote(e.message));
    api<Project[]>("/projects").then(setProjects).catch(e => setNote(e.message));
  }, []);
  const words = q.toLowerCase().split(/\s+/);
  const found = all.filter(p => (!category || p.category === category) && words.every(w => `${p.id} ${p.name} ${p.description} ${p.keywords}`.toLowerCase().includes(w)));
  const part = all.find(p => p.id === id) ?? found[0];
  const add = async () => {
    const t = projects.find(p => p.id === target);
    if (!t || !part) return;
    try { await api(`/projects/${t.id}/components`, "POST", { component_id: part.id, x_mm: t.width_mm / 2, y_mm: t.height_mm / 2 }); setNote(`Added ${part.name} to ${t.name}`); }
    catch (e) { setNote((e as Error).message); }
  };
  return <><h1>Components</h1><p className="mono" role="status">{note}</p>
    <div className="lib"><section>
      <input aria-label="Search components" placeholder="Search parts" value={q} onChange={e => setQ(e.target.value)} />
      <div className="chips">{["", ...new Set(all.map(p => p.category))].map(c => <button key={c} aria-pressed={category === c} onClick={() => setCategory(c)}>{c.replace(/_/g, " ") || "All"}</button>)}</div>
      <div className="parts">{found.map(p => <button key={p.id} aria-current={part?.id === p.id} onClick={() => { setId(p.id); setThree(false); setNote(""); }}><PartThumb part={p} />{p.name}</button>)}</div>
      {!found.length && <p className="mono">No matching parts.</p>}
    </section>
    {part && <aside className="detail">
      {part.model3d && <div className="bar"><button aria-pressed={!three} onClick={() => setThree(false)}>Picture</button><button aria-pressed={three} onClick={() => setThree(true)}>Rotate 3D</button></div>}
      {three && part.model3d ? <Viewer3D key={part.id} doc={scene(part)} parts={[part as any]} sel="" onSelect={() => {}} hidden={[]} /> : <PartThumb key={part.id} part={part} />}
      {!part.model3d && <p className="mono">No 3D model, showing footprint.</p>}
      <h2>{part.name}</h2><p>{part.description}</p>
      {part.footprint && <p className="mono">{part.footprint.pads.some(p => p.thru) ? "Through-hole" : "Surface mount"}, {part.pins.length} pins<br />{part.footprint.ref}</p>}
      <select aria-label="Project" value={target} onChange={e => setTarget(e.target.value)}><option value="">Choose project</option>{projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
      <button className="primary" disabled={!target || !part.footprint} onClick={add}><Plus size={15} />Add to design</button>
      {part.datasheet.startsWith("http") && <p><a href={part.datasheet} target="_blank" rel="noreferrer">Datasheet</a></p>}
      <h3>Pins</h3><PinDiagram pins={part.pins} />
    </aside>}
    </div></>;
}