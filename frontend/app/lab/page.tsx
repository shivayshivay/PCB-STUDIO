"use client";
import { Component, ReactNode, Suspense, useEffect, useMemo, useState } from "react";
import { Canvas, useLoader } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import { VRMLLoader } from "three/examples/jsm/loaders/VRMLLoader.js";
import { Comp, Net, simulate, kind } from "./sim";
import "./lab.css";

type Part = { id: string; name: string; category: string; model3d?: { url: string; offset: number[]; scale: number[]; rotate: number[] } | null };
type Design = { board: { width_mm: number; height_mm: number }; components: Comp[]; nets: Net[] };
const get = async <T,>(u: string): Promise<T> => { const r = await fetch("/api" + u); if (!r.ok) throw new Error(r.status === 401 ? "Sign in on the main page first, then reload." : `Request failed (HTTP ${r.status})`); return r.json(); };
const rad = Math.PI / 180;

// Typical construction only. Not a measured or chemical analysis of a specific part.
function inside(id: string): string[] {
  if (id.includes("Speaker")) return ["Paper or polymer cone", "Copper voice coil", "Ferrite or neodymium magnet", "Steel frame"];
  if (id.includes("Battery")) return ["Anode, cathode and electrolyte (chemistry depends on cell type)", "Separator film", "Steel or polymer case"];
  if (id.startsWith("Motor:")) return ["Copper windings", "Permanent magnets", "Laminated steel rotor", "Shaft and bearings"];
  if (id === "Device:R") return ["Ceramic rod", "Carbon or metal film", "Metal end caps and leads", "Epoxy coating"];
  if (id === "Device:LED") return ["Semiconductor die", "Bond wire", "Lead frame", "Epoxy lens"];
  if (id.startsWith("Device:C")) return ["Metal electrodes", "Dielectric", "Leads and coating"];
  return ["Body (plastic or ceramic)", "Metal pins or leads", "Internal element: see the datasheet"];
}

/** A missing model file must not take down the page. */
class Safe extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

function Model({ m }: { m: NonNullable<Part["model3d"]> }) {
  const src = useLoader(VRMLLoader, m.url), obj = useMemo(() => src.clone(), [src]);
  return <group rotation={[-Math.PI / 2, 0, 0]}><group position={m.offset as [number, number, number]} rotation={[-m.rotate[0] * rad, -m.rotate[1] * rad, -m.rotate[2] * rad, "ZYX"]} scale={m.scale.map(s => s * 2.54) as [number, number, number]}><primitive object={obj} /></group></group>;
}

/** Visible output device drawn on the case lid. A representation, not the exact product. */
function Output({ id, on }: { id: string; on: boolean }) {
  if (id === "Device:Speaker") return <group><mesh><cylinderGeometry args={[9, 9, 2, 32]} /><meshStandardMaterial color="#222" /></mesh><mesh position={[0, 1.5, 0]} rotation={[Math.PI, 0, 0]}><coneGeometry args={[7, 2, 32, 1, true]} /><meshStandardMaterial color="#555" side={2} /></mesh></group>;
  if (id === "Device:LED") return <mesh><sphereGeometry args={[2.5, 24, 16]} /><meshStandardMaterial color="#e33" emissive="#f22" emissiveIntensity={on ? 2 : 0} /></mesh>;
  if (id.startsWith("Motor:")) return <group><mesh><cylinderGeometry args={[6, 6, 8, 24]} /><meshStandardMaterial color="#999" metalness={0.8} /></mesh><mesh position={[0, 7, 0]}><cylinderGeometry args={[1, 1, 8, 12]} /><meshStandardMaterial color={on ? "#3c6" : "#ccc"} /></mesh></group>;
  return null;
}

const Box = ({ on }: { on: boolean }) => <mesh position={[0, 2, 0]}><boxGeometry args={[6, 4, 5]} /><meshStandardMaterial color={on ? "#d99b45" : "#2b2b2b"} /></mesh>;

export default function Lab() {
  const [projects, setProjects] = useState<{ id: string; name: string }[]>([]), [parts, setParts] = useState<Part[]>([]);
  const [doc, setDoc] = useState<Design>(), [error, setError] = useState("");
  const [mode, setMode] = useState<"ready" | "manual">("ready"), [step, setStep] = useState(0), [explode, setExplode] = useState(0);
  const [sel, setSel] = useState<Comp>(), [closed, setClosed] = useState(new Set<string>()), [volts, setVolts] = useState<Record<string, number>>({});
  const [test, setTest] = useState(false);
  const fail = (e: Error) => setError(e.message);
  useEffect(() => { get<typeof projects>("/projects").then(setProjects).catch(fail); get<Part[]>("/components").then(setParts).catch(fail); }, []);
  const open = (id: string) => { setDoc(undefined); setSel(undefined); setStep(0); setTest(false); setClosed(new Set()); if (id) get<Design>(`/projects/${id}/design`).then(setDoc).catch(fail); };
  const sim = test && doc ? simulate(doc.components, doc.nets, closed, volts) : undefined;
  const w = doc?.board.width_mm ?? 60, h = doc?.board.height_mm ?? 40;
  const shown = doc ? (mode === "manual" ? doc.components.slice(0, step) : doc.components) : [];
  const complete = !!doc && shown.length === doc.components.length;
  const lid = 24 + explode * 2;
  return <main className="lab">
    <aside>
      <a href="/">Back to Studio</a><h1>Product Lab</h1>
      <select aria-label="Project" onChange={e => open(e.target.value)}><option value="">Choose a project</option>{projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
      <p role="alert">{error}</p>
      <div><button aria-pressed={mode === "ready"} onClick={() => setMode("ready")}>Ready product (AI build)</button><button aria-pressed={mode === "manual"} onClick={() => { setMode("manual"); setStep(0); }}>Assemble manually</button></div>
      {mode === "manual" && doc && <div><button disabled={complete} onClick={() => setStep(step + 1)}>{complete ? "Assembly complete" : `Fit ${doc.components[step]?.ref}`}</button><button disabled={!step} onClick={() => setStep(step - 1)}>Remove last</button><p>{shown.length} of {doc.components.length} parts fitted. Case closes when all are fitted.</p></div>}
      <label>Take apart<input type="range" min="0" max="20" value={explode} onChange={e => setExplode(+e.target.value)} /></label>
      <button disabled={!doc} aria-pressed={test} onClick={() => setTest(!test)}>Virtual test</button>
      {sim && <section>
        {doc!.components.filter(c => kind(c.component_id) === "switch").map(c => <label key={c.uuid}><input type="checkbox" checked={closed.has(c.uuid)} onChange={() => { const n = new Set(closed); n.has(c.uuid) ? n.delete(c.uuid) : n.add(c.uuid); setClosed(n); }} />{c.ref} switch on</label>)}
        {doc!.components.filter(c => kind(c.component_id) === "source").map(c => <label key={c.uuid}>{c.ref} volts<input type="number" min="0" max="48" step="0.1" value={volts[c.uuid] ?? (c.component_id === "Device:Battery_Cell" ? 3.7 : 9)} onChange={e => setVolts({ ...volts, [c.uuid]: +e.target.value })} /></label>)}
        {!sim.results.some(r => kind(doc!.components.find(c => c.uuid === r.uuid)!.component_id) === "source") && <p className="warn">No battery or solar cell: nothing powers the circuit.</p>}
        {sim.results.map(r => <p key={r.uuid}><b>{r.ref}</b> {r.state}, {Math.abs(r.volts).toFixed(2)} V, {(Math.abs(r.amps) * 1000).toFixed(1)} mA{r.warn && <span className="warn"> {r.warn}</span>}</p>)}
        {sim.skipped.length > 0 && <p className="warn">Not simulated (treated as not connected): {sim.skipped.join(", ")}</p>}
        <small>Approximate DC estimate. Confirm on real hardware.</small>
      </section>}
      {sel && <section><h2>{sel.ref}: {parts.find(p => p.id === sel.component_id)?.name}</h2><p>Typically made of:</p><ul>{inside(sel.component_id).map(x => <li key={x}>{x}</li>)}</ul></section>}
    </aside>
    <Canvas camera={{ position: [w * 1.5, w * 1.35, w * 1.8], fov: 35, far: 5000 }}>
      <color attach="background" args={["#14171c"]} /><ambientLight intensity={1.4} /><directionalLight position={[40, 80, 30]} intensity={1.8} /><OrbitControls />
      {doc && <group position={[-w / 2, 0, -h / 2]}>
        <group position={[0, -explode * 1.5, 0]}>
          <mesh position={[w / 2, -5, h / 2]}><boxGeometry args={[w + 8, 2, h + 8]} /><meshStandardMaterial color="#39424f" /></mesh>
          {[[-3, h / 2, 2, h + 8], [w + 3, h / 2, 2, h + 8], [w / 2, -3, w + 8, 2], [w / 2, h + 3, w + 8, 2]].map(([x, z, a, b], i) => <mesh key={i} position={[x, 3, z]}><boxGeometry args={[a, 16, b]} /><meshStandardMaterial color="#39424f" transparent opacity={explode || !complete ? 0.25 : 0.95} /></mesh>)}
        </group>
        <mesh position={[w / 2, 0, h / 2]}><boxGeometry args={[w, 1.6, h]} /><meshStandardMaterial color="#14603a" /></mesh>
        {shown.map(c => { const p = parts.find(x => x.id === c.component_id), r = sim?.results.find(x => x.uuid === c.uuid); return <group key={c.uuid} position={[c.x_mm, 0.8 + explode, c.y_mm]} rotation={[0, c.rot_deg * rad, 0]} onClick={e => { e.stopPropagation(); setSel(c); }}>
          {p?.model3d ? <Safe fallback={<Box on={sel?.uuid === c.uuid} />}><Suspense fallback={null}><Model m={p.model3d} /></Suspense></Safe> : <Box on={sel?.uuid === c.uuid} />}
          <group position={[0, lid - explode, 0]}><Output id={c.component_id} on={r?.state === "lit" || r?.state === "spinning"} /></group>
        </group>; })}
        {complete && <mesh position={[w / 2, lid - 12 + explode, h / 2]}><boxGeometry args={[w + 8, 2, h + 8]} /><meshStandardMaterial color="#4a5565" transparent opacity={explode ? 0.2 : 0.85} /></mesh>}
      </group>}
    </Canvas>
  </main>;
}
