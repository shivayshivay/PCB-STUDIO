"use client";
import { useState } from "react";
import { Sparkles, History } from "lucide-react";
import { api } from "./api";

type Proposal = { board: { width_mm: number; height_mm: number; radius_mm?: number }; missing: string[]; components: { uuid: string; component_id: string; reason: string; x_mm: number; y_mm: number }[]; nets: { name: string; pins: string[] }[]; moves: { uuid: string; ref: string; x_mm: number; y_mm: number; reason: string }[]; explanation: string; warnings: string[] };

export default function Panels({ pid, doc, parts, commit, restored, clean }: { pid: string; doc: any; parts: { id: string; reference: string; footprint?: { pads: { x: number; y: number; w: number; h: number }[] } | null }[]; commit: (d: any) => void; restored: (d: any) => void; clean: boolean }) {
  const [prompt, setPrompt] = useState(""), [plan, setPlan] = useState<Proposal>(), [off, setOff] = useState<string[]>([]);
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [list, setList] = useState<{ id: string; created_at: string; components: number }[]>();
  const run = async (f: () => Promise<void>) => { setBusy(true); setError(""); try { await f(); } catch (e) { setError((e as Error).message); } setBusy(false); };
  const accept = () => {
    const components = doc.components.map((c: any) => { const m = plan!.moves.find(m => m.uuid === c.uuid && !off.includes("m" + m.uuid)); return m ? { ...c, x_mm: m.x_mm, y_mm: m.y_mm } : c; });
    for (const { reason, ...c } of plan!.components.filter(c => !off.includes(c.uuid))) {
      const prefix = parts.find(p => p.id === c.component_id)!.reference;
      const n = Math.max(0, ...components.filter(x => x.ref.replace(/\d+$/, "") === prefix).map(x => +x.ref.slice(prefix.length))) + 1;
      components.push({ ...c, ref: prefix + n, rot_deg: 0, side: "front", sx: c.x_mm * 2, sy: c.y_mm * 2 });
    }
    const kept = new Set(components.map((c: any) => c.uuid));
    let nets: { name: string; pins: string[] }[] = doc.nets;
    for (const n of plan!.nets) {
      const pins = n.pins.filter(p => kept.has(p.split(":")[0]));
      if (pins.length < 2) continue;
      const old = nets.find(x => x.pins.some(p => pins.includes(p)));
      let name = old?.name ?? n.name, i = 2;
      while (!old && nets.some(x => x.name === name)) name = `${n.name}_${i++}`;
      nets = [...nets.filter(x => x !== old), { name, pins: [...new Set([...(old?.pins ?? []), ...pins])] }];
    }
    const connected = new Set(nets.flatMap(n => n.pins));
    commit({ ...doc, board: plan!.board, components, nets, no_connect: (doc.no_connect ?? []).filter((pin: string) => !connected.has(pin)) }); setPlan(undefined);
  };
  return <div className="panels">
    <details><summary title="AI assistant (Groq)"><Sparkles />AI assistant</summary>
      <textarea aria-label="Describe the circuit" rows={3} maxLength={2000} placeholder="Describe a circuit, or ask about placement or connections" value={prompt} onChange={e => setPrompt(e.target.value)} />
      <button disabled={busy || prompt.length < 10} onClick={() => run(async () => { setPlan(await api<Proposal>(`/projects/${pid}/smart`, "POST", { prompt })); setOff([]); })}>{busy ? "Waiting for Groq..." : plan ? "Redo with my changes" : "Design it"}</button>
      {plan && <div><p>{plan.explanation}</p>
        <svg viewBox={`-3 -3 ${plan.board.width_mm + 6} ${plan.board.height_mm + 6}`} width="100%" role="img" aria-label="Proposed layout preview">
          <rect width={plan.board.width_mm} height={plan.board.height_mm} rx={plan.board.radius_mm ?? 0} fill="none" stroke="var(--cu)" strokeWidth="0.5" />
          {[...doc.components.map((c: any) => { const m = plan.moves.find(m => m.uuid === c.uuid && !off.includes("m" + m.uuid)); return { ...c, ...(m && { x_mm: m.x_mm, y_mm: m.y_mm }), isNew: false }; }),
            ...plan.components.filter(c => !off.includes(c.uuid)).map(c => ({ ...c, rot_deg: 0, isNew: true }))].map((c: any) =>
            <g key={c.uuid} transform={`translate(${c.x_mm} ${c.y_mm}) rotate(${-(c.rot_deg || 0)})`} fill={c.isNew ? "var(--cu)" : "var(--line)"}>
              {parts.find(p => p.id === c.component_id)?.footprint?.pads.map((p, i) => <rect key={i} x={p.x - p.w / 2} y={p.y - p.h / 2} width={p.w} height={p.h} />)}
              <text y="-2" fontSize="2.5" fill="var(--text)">{c.ref ?? c.component_id.split(":")[1]}</text></g>)}
        </svg><p className="warn">Unverified AI proposal. Check datasheets, then run ERC/DRC.</p>
        <p className="mono">Board {plan.board.width_mm} x {plan.board.height_mm} mm. {plan.components.length} parts, {plan.nets.length} nets. Tracks are not routed.</p>
        {plan.missing.length > 0 && <div className="warn"><b>Missing parts (not in library, design is incomplete):</b><ul>{plan.missing.map((m, i) => <li key={i}>{m}</li>)}</ul></div>}
        {plan.warnings.map((w, i) => <p className="warn" key={i}>{w}</p>)}
        {plan.components.map(c => <label key={c.uuid}><input type="checkbox" checked={!off.includes(c.uuid)} onChange={() => setOff(o => o.includes(c.uuid) ? o.filter(x => x !== c.uuid) : [...o, c.uuid])} />{c.component_id} {(c as any).value}: {c.reason}</label>)}
        {plan.nets.map(n => <p className="mono" key={n.name + n.pins[0]}>{n.name}: {n.pins.map(p => { const [u, num] = p.split(":"); return `${doc.components.find((c: any) => c.uuid === u)?.ref ?? plan.components.find(c => c.uuid === u)?.component_id.split(":")[1]}.${num}`; }).join(", ")}</p>)}
        {plan.moves.map(m => <label key={m.uuid}><input type="checkbox" checked={!off.includes("m" + m.uuid)} onChange={() => setOff(o => o.includes("m" + m.uuid) ? o.filter(x => x !== "m" + m.uuid) : [...o, "m" + m.uuid])} />Move {m.ref} to {m.x_mm}, {m.y_mm} mm: {m.reason}</label>)}
        <button className="primary" disabled={!plan.components.length && !plan.nets.length && !plan.moves.length} onClick={accept}>Approve and build</button><button onClick={() => setPlan(undefined)}>Reject</button></div>}
    </details>
    <details onToggle={e => e.currentTarget.open && run(async () => setList(await api(`/projects/${pid}/versions`)))}><summary title="Version history"><History />History</summary>
      {list?.length === 0 && <p className="mono">No earlier versions yet.</p>}
      {list?.map(v => <button key={v.id} disabled={!clean || busy} onClick={() => { if (confirm("Restore this version? Current design is kept in history.")) run(async () => { restored(await api(`/projects/${pid}/versions/${v.id}/restore`, "POST")); setList(await api(`/projects/${pid}/versions`)); }); }}>{new Date(v.created_at).toLocaleString()}, {v.components} parts</button>)}
    </details>
    <p className="err" role="alert">{error}</p>
  </div>;
}