"use client";
import { Component, ReactNode, Suspense, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useLoader } from "@react-three/fiber";
import { OrbitControls, Html } from "@react-three/drei";
import { Group, Shape } from "three";
import { VRMLLoader } from "three/examples/jsm/loaders/VRMLLoader.js";
import { simulate, isSwitch } from "./simulate";
import Bench from "./Bench";

type Comp = { uuid: string; ref: string; component_id: string; x_mm: number; y_mm: number; rot_deg: number; side: string };
type Model = { url: string; offset: number[]; scale: number[]; rotate: number[] };
type Part = { id: string; footprint: { pads: { x: number; y: number; w: number; h: number }[] }; model3d?: Model | null };
type Doc = { board: { width_mm: number; height_mm: number; radius_mm?: number }; components: Comp[]; nets: { name: string; pins: string[] }[];
  tracks: { uuid: string; pin: string; layer: string; width_mm: number; points: [number, number][] }[] };
const rad = Math.PI / 180;

class Safe extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}
function Body({ m }: { m: Model }) {
  const src = useLoader(VRMLLoader, m.url), obj = useMemo(() => src.clone(), [src]);
  return <group rotation={[-Math.PI / 2, 0, 0]}><group position={m.offset as [number, number, number]} rotation={[-m.rotate[0] * rad, -m.rotate[1] * rad, -m.rotate[2] * rad, "ZYX"]} scale={m.scale.map(s => s * 2.54) as [number, number, number]}><primitive object={obj} /></group></group>;
}

/** Glow for LEDs, sound rings for buzzer and speaker, spinning blade for a motor. */
function Effect({ id }: { id: string }) {
  const ref = useRef<Group>(null);
  useFrame(({ clock }) => {
    const g = ref.current; if (!g) return;
    if (id.startsWith("Motor:")) g.rotation.y = clock.elapsedTime * 12;
    else if (id !== "Device:LED") g.scale.setScalar(1 + (clock.elapsedTime * 1.5) % 1);
  });
  if (id === "Device:LED") return <group position={[0, 7, 0]}><pointLight color="#ff3b30" intensity={400} distance={60} /><mesh><sphereGeometry args={[3.4, 24, 16]} /><meshBasicMaterial color="#ff6a5f" transparent opacity={0.7} /></mesh></group>;
  if (id.startsWith("Motor:")) return <group ref={ref} position={[0, 12, 0]}><mesh><boxGeometry args={[14, 0.8, 2]} /><meshStandardMaterial color="#7fd0ff" /></mesh></group>;
  if (id === "Device:Buzzer" || id === "Device:Speaker") return <group ref={ref} position={[0, 12, 0]}><mesh rotation={[Math.PI / 2, 0, 0]}><torusGeometry args={[4, 0.25, 8, 40]} /><meshBasicMaterial color="#ffd166" /></mesh></group>;
  return <mesh position={[0, 8, 0]}><sphereGeometry args={[1, 12, 8]} /><meshBasicMaterial color="#54d68a" /></mesh>;
}

/** Dots moving along a live track. Shows that the track is in use, not real current speed. */
function Flow({ points }: { points: [number, number][] }) {
  const ref = useRef<Group>(null);
  const lengths = points.slice(1).map((p, i) => Math.hypot(p[0] - points[i][0], p[1] - points[i][1])), total = lengths.reduce((a, b) => a + b, 0);
  const count = Math.max(1, Math.floor(total / 5));
  useFrame(({ clock }) => ref.current?.children.forEach((dot, n) => {
    let d = (clock.elapsedTime * 8 + (n * total) / count) % total, i = 0;
    while (i < lengths.length - 1 && d > lengths[i]) d -= lengths[i++];
    const t = lengths[i] ? d / lengths[i] : 0, a = points[i], b = points[i + 1];
    dot.position.set(a[0] + (b[0] - a[0]) * t, 1.1, a[1] + (b[1] - a[1]) * t);
  }));
  return <group ref={ref}>{Array.from({ length: count }, (_, i) => <mesh key={i}><sphereGeometry args={[0.45, 8, 8]} /><meshBasicMaterial color="#ffe27a" /></mesh>)}</group>;
}

export default function Virtual({ doc, parts }: { doc: Doc; parts: Part[] }) {
  const [power, setPower] = useState(false), [on, setOn] = useState<string[]>([]);
  const [bench, setBench] = useState(true), [apart, setApart] = useState(false);
  const [plusPick, setPlus] = useState(""), [minusPick, setMinus] = useState("");
  const names = doc.nets.map(n => n.name);
  // battery pins first, then common net names
  const battery = doc.components.find(c => c.component_id.startsWith("Device:Battery"));
  const netAt = (pin: number) => battery && doc.nets.find(n => n.pins.includes(`${battery.uuid}:${pin}`))?.name;
  const plus = plusPick || netAt(1) || names.find(n => /^\+|vcc|vdd|vin|vbat|5v|12v|3v3/i.test(n)) || "";
  const minus = minusPick || netAt(2) || names.find(n => /gnd|vss|^-/i.test(n)) || "";
  const ready = names.includes(plus) && names.includes(minus) && plus !== minus;
  const run = power && ready ? simulate(doc.components, doc.nets, plus, minus, on) : undefined;
  const live = new Set(run?.results.filter(r => r.on).map(r => r.ref));
  const liveNets = new Set(live.size ? [plus, minus, ...doc.nets.filter(n => n.pins.some(p => doc.components.some(c => live.has(c.ref) && p.startsWith(c.uuid + ":")))).map(n => n.name)] : []);
  const toggle = (id: string) => setOn(s => s.includes(id) ? s.filter(x => x !== id) : [...s, id]);
  const { width_mm: w, height_mm: h, radius_mm = 0 } = doc.board;
  const outline = useMemo(() => {
    const s = new Shape(), r = Math.min(radius_mm, w / 2, h / 2);
    s.moveTo(r, 0); s.lineTo(w - r, 0); s.quadraticCurveTo(w, 0, w, r); s.lineTo(w, h - r); s.quadraticCurveTo(w, h, w - r, h);
    s.lineTo(r, h); s.quadraticCurveTo(0, h, 0, h - r); s.lineTo(0, r); s.quadraticCurveTo(0, 0, r, 0);
    return s;
  }, [w, h, radius_mm]);
  const pick = (label: string, value: string, set: (v: string) => void) => <label>{label} <select value={value} onChange={e => set(e.target.value)}><option value="">Choose net</option>{names.map(n => <option key={n}>{n}</option>)}</select></label>;
  const size = Math.max(w, h, 30);
  return <div style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: 6 }}>
    <div className="bar">
      <button aria-pressed={bench} onClick={() => setBench(true)}>Real view</button>
      <button aria-pressed={!bench} onClick={() => setBench(false)}>PCB board</button>
      {bench && <button aria-pressed={apart} onClick={() => setApart(!apart)}>{apart ? "Assemble" : "Exploded view"}</button>}
      <button aria-pressed={power} disabled={!ready} onClick={() => setPower(!power)}>{power ? "Power ON" : "Power OFF"}</button>
      {doc.components.filter(isSwitch).map(c => <button key={c.uuid} aria-pressed={on.includes(c.uuid)} onClick={() => toggle(c.uuid)}>{c.ref} {on.includes(c.uuid) ? "ON" : "OFF"}</button>)}
      {pick("Power +", plus, setPlus)}{pick("Ground", minus, setMinus)}
    </div>
    {bench ? <Bench comps={doc.components} nets={doc.nets} plus={plus} minus={minus} live={live} on={on} toggle={toggle} apart={apart} /> : <div style={{ height: "60vh", background: "#0d1015" }}>
      <Canvas camera={{ position: [size * 0.5, size * 1.1, size * 1.2], fov: 35, far: 5000 }}>
        <ambientLight intensity={run ? 0.8 : 1.3} /><directionalLight position={[40, 80, 30]} intensity={1.5} /><OrbitControls />
        <group position={[-w / 2, 0, -h / 2]}>
          <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, 0.8, 0]}><extrudeGeometry args={[outline, { depth: 1.6, bevelEnabled: false }]} /><meshStandardMaterial color="#12603a" roughness={0.7} /></mesh>
          {doc.tracks.filter(t => t.layer === "F.Cu").map(t => {
            const net = doc.nets.find(n => n.pins.includes(t.pin))?.name ?? "";
            return <group key={t.uuid}>{t.points.slice(1).map(([x, z], i) => { const [ax, az] = t.points[i]; return <mesh key={i} position={[(x + ax) / 2, 0.83, (z + az) / 2]} rotation={[0, -Math.atan2(z - az, x - ax), 0]}><boxGeometry args={[Math.hypot(x - ax, z - az), 0.06, t.width_mm]} /><meshStandardMaterial color={liveNets.has(net) ? "#d9b84a" : "#3f9a5c"} /></mesh>; })}
              {liveNets.has(net) && <Flow points={t.points} />}</group>;
          })}
          {doc.components.map(c => {
            const part = parts.find(p => p.id === c.component_id); if (!part) return null;
            const pads = part.footprint.pads, back = c.side === "back";
            const cx = pads.reduce((s, p) => s + p.x, 0) / (pads.length || 1), cz = pads.reduce((s, p) => s + p.y, 0) / (pads.length || 1);
            const sw = isSwitch(c), pressed = on.includes(c.uuid);
            const box = <mesh position={[cx, 1.5, cz]}><boxGeometry args={[5, 3, 4]} /><meshStandardMaterial color="#2b2b2b" /></mesh>;
            return <group key={c.uuid} position={[c.x_mm, back ? -0.8 : 0.8, c.y_mm]} rotation={[0, c.rot_deg * rad, 0]}>
              <group rotation={[0, 0, back ? Math.PI : 0]}
                onClick={e => { if (sw) { e.stopPropagation(); toggle(c.uuid); } }}
                onPointerOver={() => { if (sw) document.body.style.cursor = "pointer"; }} onPointerOut={() => { document.body.style.cursor = ""; }}>
                <group position={[0, sw && pressed ? -0.5 : 0, 0]}>{part.model3d ? <Safe fallback={box}><Suspense fallback={null}><Body m={part.model3d} /></Suspense></Safe> : box}</group>
                {sw && <mesh position={[cx, 6, cz]}><cylinderGeometry args={[2.6, 2.6, 1.2, 24]} /><meshStandardMaterial color={pressed ? "#34c26b" : "#c0392b"} emissive={pressed ? "#1d7a41" : "#000"} /></mesh>}
                {sw && <Html position={[cx, 9, cz]} center style={{ pointerEvents: "none", fontSize: 11, whiteSpace: "nowrap" }}>Tap {c.ref}</Html>}
                {live.has(c.ref) && <group position={[cx, 0, cz]}><Effect id={c.component_id} /></group>}
              </group>
            </group>;
          })}
        </group>
      </Canvas>
    </div>}
    {!ready && <p className="warn">Make a power net and a ground net (name them VCC and GND), or add a battery, then choose both above.</p>}
    {run?.short && <p className="err">SHORT: power touches ground. The board would be damaged.</p>}
    {power && run && <p className="mono">{run.results.length ? run.results.map(r => `${r.ref}: ${r.text}`).join(" · ") : "No light, sound or motor part to watch."}</p>}
    <p className="mono">Connection test only: it does not check voltage, current, heat or program code.</p>
  </div>;
}
