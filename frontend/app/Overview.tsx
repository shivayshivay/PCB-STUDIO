"use client";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { api } from "./api";
import { ProjectThumb } from "./Thumbs";

const Viewer3D = dynamic(() => import("./Viewer3D"), { ssr: false, loading: () => <p>Loading 3D…</p> });
type Project = { id: string; name: string; saved: boolean; width_mm: number; height_mm: number; updated_at: string };

export default function Overview({ project, onClose, onOpen }: { project: Project; onClose: () => void; onOpen: () => void }) {
  const [data, setData] = useState<{ d: any; parts: any[] }>();
  const [three, setThree] = useState(false), [error, setError] = useState("");
  useEffect(() => {
    Promise.all([api<any>(`/projects/${project.id}/design`), api<any[]>("/components")]).then(([d, parts]) => setData({ d, parts })).catch(e => setError(e.message));
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    addEventListener("keydown", esc); return () => removeEventListener("keydown", esc);
  }, [project.id]);
  const d = data?.d;
  const pins = d ? d.components.reduce((n: number, c: any) => n + (data!.parts.find(p => p.id === c.component_id)?.pins.length ?? 0), 0) : 0;
  const done = d ? d.nets.reduce((n: number, x: any) => n + x.pins.length, 0) + d.no_connect.length : 0;
  const percent = pins ? Math.round(100 * done / pins) : 0;
  return <div className="shade" onClick={onClose}><div className="sheet" role="dialog" aria-label={`${project.name} preview`} onClick={e => e.stopPropagation()}>
    <div className="bar"><h1>{project.name}</h1><span className="mono">{project.saved ? "Saved" : "Not marked saved"}, edited {new Date(project.updated_at).toLocaleString()}</span>
      <button onClick={onClose}>Close</button><button className="primary" onClick={onOpen}>Open project</button></div>
    <p className="err">{error}</p>
    {d && <div className="body">
      <div><p><b>{d.components.length}</b> components</p><p><b>{d.nets.length}</b> nets</p><p><b>2</b> copper layers</p>
        <p>Pins handled: <b>{percent}%</b></p><progress max={100} value={percent} />
        <p className="mono">{d.components.length ? "✓" : "○"} Components placed<br />{d.nets.length ? "✓" : "○"} Nets started<br />{d.tracks.length ? "✓" : "○"} Tracks started<br />○ Run ERC/DRC in editor to check</p></div>
      <div><div className="bar"><button aria-pressed={!three} onClick={() => setThree(false)}>2D view</button><button aria-pressed={three} onClick={() => setThree(true)}>3D view</button></div>
        {three ? <Viewer3D doc={d} parts={data!.parts} sel="" onSelect={() => {}} hidden={[]} /> : <ProjectThumb id={project.id} width={project.width_mm} height={project.height_mm} />}</div>
    </div>}
  </div></div>;
}