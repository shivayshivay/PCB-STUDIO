"use client";
import Login from "./Login";
import { FormEvent, useEffect, useState } from "react";
import { LayoutDashboard, Folder, Plus, Settings, LogOut, Pencil, Copy, Trash2, Star, Cpu, FolderOpen, Download, Upload } from "lucide-react";
import Library from "./Library";
import Editor from "./Editor";
import Appearance from "./Appearance";
import { api, download } from "./api";
import { ProjectThumb } from "./Thumbs";
import Overview from "./Overview";

type Me = { name: string; email: string };
type Project = { id: string; name: string; saved: boolean; width_mm: number; height_mm: number; created_at: string; updated_at: string };
type View = "dashboard" | "projects" | "new" | "library" | "settings";

const fields = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); return Object.fromEntries(new FormData(e.currentTarget)); };

function Outline({ w, h }: { w: number; h: number }) {
  const m = Math.max(w, h) * 0.12, r = Math.min(w, h) * 0.04;
  return <svg viewBox={`${-m} ${-m} ${w + 2 * m} ${h + 2 * m}`} role="img" aria-label={`Board outline ${w} by ${h} mm`}>
    <rect width={w} height={h} fill="none" stroke="var(--cu)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
    {[[2 * r, 2 * r], [w - 2 * r, 2 * r], [2 * r, h - 2 * r], [w - 2 * r, h - 2 * r]].map(([x, y], i) => <circle key={i} cx={x} cy={y} r={r} fill="none" stroke="var(--line)" vectorEffect="non-scaling-stroke" />)}
  </svg>;
}

export default function App() {
  const [me, setMe] = useState<Me | null>(), [list, setList] = useState<Project[]>([]);
  const [view, setView] = useState<View>("dashboard"), [query, setQuery] = useState("");
  const [open, setOpen] = useState<Project | null>(null);
  const [peek, setPeek] = useState<Project | null>(null);
  const [error, setError] = useState(""), [note, setNote] = useState("");

  const run = async (f: () => Promise<unknown>) => { setError(""); setNote(""); try { await f(); } catch (e) { setError((e as Error).message); } };
  const load = async () => setList(await api<Project[]>("/projects"));
  useEffect(() => { api<Me>("/me").then(u => { setMe(u); run(load); }).catch(() => setMe(null)); }, []);

  useEffect(() => {
    if (!me?.email) return;
    const stored = localStorage.getItem(`pcb-studio-theme:${me.email.toLowerCase()}`);
    const allowed = ["dark-blue", "modern-teal", "purple-glow", "elegant-amber", "emerald", "ruby", "ocean", "graphite", "light"];
    document.documentElement.dataset.theme = allowed.includes(stored || "") ? stored! : "dark-blue";
    const accent = localStorage.getItem(`pcb-studio-accent:${me.email.toLowerCase()}`) || "";
    for (const v of ["--cu", "--teal"]) document.documentElement.style.setProperty(v, accent);
  }, [me?.email]);

  if (me === undefined) return <main>Loading…</main>;
  if (!me) return <Login onSignedIn={u => { setError(""); setMe(u); run(load); }} />;

  const change = (path: string, method: string, body?: unknown) => run(async () => { await api(path, method, body); await load(); });
  const cards = (items: Project[]) => items.length ? <div className="grid">{items.map(p => <article className="card" key={p.id}>
    <ProjectThumb id={p.id} width={p.width_mm} height={p.height_mm} />
    <div><h2>{p.name}</h2>
      <p className="mono">{p.width_mm} × {p.height_mm} mm<br />Edited {new Date(p.updated_at).toLocaleString()}<br />Created {new Date(p.created_at).toLocaleDateString()}</p>
      <button onClick={() => setPeek(p)}>Preview</button>
      <button title="Open" onClick={() => { setOpen(p); setView("library"); }}><FolderOpen size={15} /></button>
      <button title={p.saved ? "Remove from saved" : "Save to list"} onClick={() => change(`/projects/${p.id}`, "PATCH", { saved: !p.saved })}><Star size={15} fill={p.saved ? "currentColor" : "none"} /></button>
      <button title="Rename" onClick={() => { const name = prompt("Project name", p.name); if (name?.trim()) change(`/projects/${p.id}`, "PATCH", { name }); }}><Pencil size={15} /></button>
      <button title="Download project" onClick={() => run(() => download(`/projects/${p.id}/export/json`))}><Download /></button>
      <button title="Duplicate" onClick={() => change(`/projects/${p.id}/duplicate`, "POST")}><Copy size={15} /></button>
      <button title="Delete" onClick={() => { if (confirm(`Delete "${p.name}"? This cannot be undone.`)) change(`/projects/${p.id}`, "DELETE"); }}><Trash2 size={15} /></button>
    </div></article>)}</div> : <p className="mono">No projects here.</p>;

  const size = typeof window === "undefined" ? [100, 80] : JSON.parse(localStorage.getItem("boardSize") ?? "[100,80]");
  const found = list.filter(p => p.name.toLowerCase().includes(query.toLowerCase()));
  const nav = [["dashboard", "Dashboard", LayoutDashboard], ["projects", "My projects", Folder], ["new", "New project", Plus], ["library", "Component library", Cpu], ["settings", "Settings", Settings]] as const;

  return <div className="shell">
    <nav>{nav.map(([id, label, Icon]) => <button key={id} aria-current={view === id} onClick={() => { if (document.body.dataset.saveFailed && !confirm("Latest changes are not saved. Leave the editor?")) return; if (id === "library") setOpen(null); setView(id); setError(""); setNote(""); }}><Icon size={16} />{label}</button>)}
      <button onClick={() => { window.location.href = "/demo"; }}>Demo</button><button onClick={() => run(async () => { await api("/auth/logout", "POST"); setMe(null); setList([]); setOpen(null); setView("dashboard"); })}><LogOut size={16} />Sign out</button></nav>
    <main>
      {peek && <Overview project={peek} onClose={() => setPeek(null)} onOpen={() => { setOpen(peek); setView("library"); setPeek(null); }} />}
      <p className="err" role="alert">{error}</p>
      {view === "dashboard" && <><h1>Welcome, {me.name}</h1>
        <button className="primary" onClick={() => setView("new")}><Plus size={16} />New project</button>
        <p className="mono">{list.length} projects, {list.filter(p => p.saved).length} saved</p>
        <h2>Recent</h2>{cards(list.slice(0, 4))}</>}
      {view === "projects" && <><h1>My projects</h1>
        <label className="file" title="Import project file"><Upload />Import project<input type="file" accept=".json" onChange={e => {
          const input = e.currentTarget, file = input.files?.[0];
          if (file) run(async () => { if (file.size > 2_000_000) throw new Error("File is too large"); await api("/projects/import", "POST", JSON.parse(await file.text())); await load(); });
          input.value = "";
        }} /></label>
        <input aria-label="Search projects" placeholder="Search projects" value={query} onChange={e => setQuery(e.target.value)} />
        <h2>Saved</h2>{cards(found.filter(p => p.saved))}<h2>All</h2>{cards(found)}</>}
      {view === "library" && (open ? <Editor key={open.id} project={open} onOpen={p => { setOpen(p); run(load); }} /> : <Library project={null} />)}
      {view === "new" && <><h1>New project</h1><form onSubmit={e => { const b = fields(e); run(async () => { await api("/projects", "POST", { name: b.name, width_mm: Number(b.w), height_mm: Number(b.h) }); await load(); setView("projects"); }); }}>
        <label>Name<input name="name" required maxLength={80} /></label>
        <label>Width (mm)<input name="w" type="number" min="1" max="500" step="0.1" defaultValue={size[0]} required /></label>
        <label>Height (mm)<input name="h" type="number" min="1" max="500" step="0.1" defaultValue={size[1]} required /></label>
        <button className="primary">Create project</button></form></>}
      {view === "settings" && <><h1>Settings</h1><p className="mono">{me.email}</p>
        <form onSubmit={e => { const b = fields(e); run(async () => { setMe(await api<Me>("/me", "PATCH", { name: b.name })); localStorage.setItem("boardSize", JSON.stringify([Number(b.w), Number(b.h)])); setNote("Settings saved"); }); }}>
          <label>Display name<input name="name" defaultValue={me.name} required /></label>
          <label>Default width (mm)<input name="w" type="number" min="1" max="500" step="0.1" defaultValue={size[0]} required /></label>
          <label>Default height (mm)<input name="h" type="number" min="1" max="500" step="0.1" defaultValue={size[1]} required /></label>
          <button className="primary">Save settings</button></form><p role="status">{note}</p>
        <Appearance userKey={me.email} /></>}
    </main>
  </div>;
}