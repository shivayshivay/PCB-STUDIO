"use client";
import { useMemo } from "react";
import { Canvas } from "@react-three/fiber";
import { OrbitControls, Html, RoundedBox } from "@react-three/drei";
import { CanvasTexture, CatmullRomCurve3, RepeatWrapping, SRGBColorSpace, Vector3 } from "three";

type Comp = { uuid: string; ref: string; component_id: string; value?: string };
type Props = { comps: Comp[]; nets: { name: string; pins: string[] }[]; plus: string; minus: string; live: Set<string>; on: string[]; toggle: (id: string) => void; apart: boolean };
type V = [number, number, number];

function wood() {
  const c = document.createElement("canvas"); c.width = c.height = 1024;
  const g = c.getContext("2d")!; g.fillStyle = "#b9875a"; g.fillRect(0, 0, 1024, 1024);
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 520; i++) {
    const y = rnd() * 1024; g.strokeStyle = rnd() > 0.5 ? `rgba(92,52,26,${rnd() * 0.25})` : `rgba(225,180,130,${rnd() * 0.22})`;
    g.lineWidth = 1 + rnd() * 4; g.beginPath(); g.moveTo(0, y); g.bezierCurveTo(300, y + rnd() * 30 - 15, 700, y + rnd() * 30 - 15, 1024, y + rnd() * 16 - 8); g.stroke();
  }
  const t = new CanvasTexture(c); t.wrapS = t.wrapT = RepeatWrapping; t.repeat.set(1, 1); t.colorSpace = SRGBColorSpace; return t;
}

const Metal = ({ color = "#d7dbe0" }) => <meshStandardMaterial color={color} metalness={0.75} roughness={0.28} />;
const Plastic = ({ color }: { color: string }) => <meshStandardMaterial color={color} roughness={0.35} />;
const Cyl = ({ at, r, h, children, top }: { at: V; r: number; h: number; top?: number; children: React.ReactNode }) =>
  <mesh position={at} castShadow><cylinderGeometry args={[top ?? r, r, h, 40]} />{children}</mesh>;
const Label = ({ at, text }: { at: V; text: string }) =>
  <Html position={at} center zIndexRange={[5, 0]} style={{ pointerEvents: "none" }}><div style={{ background: "#4a3f6b", color: "#fff", border: "1.5px solid #fff", borderRadius: 7, padding: "2px 8px", font: "600 12px sans-serif", whiteSpace: "nowrap" }}>{text}</div></Html>;
const Wire = ({ points, color }: { points: V[]; color: string }) => {
  const curve = useMemo(() => new CatmullRomCurve3(points.map(p => new Vector3(...p)), false, "centripetal"), [JSON.stringify(points)]);
  return <mesh castShadow><tubeGeometry args={[curve, 80, 0.55, 14, false]} /><meshStandardMaterial color={color} roughness={0.4} /></mesh>;
};

const kind = (id: string) => /Battery/.test(id) ? "battery" : /^Switch:/.test(id) ? "switch" : id === "Device:LED" ? "led" : id === "Device:R" ? "resistor"
  : /Speaker|Buzzer/.test(id) ? "sound" : id.startsWith("Motor:") || id === "Device:Lamp" ? "motor" : "chip";
const NAMES: Record<string, string> = { switch: "Push Button", led: "LED (Light)", resistor: "Resistor", sound: "Speaker", motor: "Motor", chip: "Part" };

/** Where each pin's wire ends, relative to the part. */
function terminal(k: string, pin: string, pins: string[]): V {
  if (k === "led") return pin === "2" ? [-1.6, 3, 0] : [1.6, 2, 0];
  if (k === "switch") return [pin === "1" ? -6 : 6, 1.2, 0];
  if (k === "resistor") return [pin === "1" ? -7 : 7, 3, 0];
  if (k === "sound" || k === "motor") return [pin === "1" ? -6.5 : 6.5, 1.5, 0];
  const i = Math.max(0, pins.indexOf(pin)); return [(i - (pins.length - 1) / 2) * 2, 1, 5];
}

function PartModel({ c, k, lit, pressed, apart }: { c: Comp; k: string; lit: boolean; pressed: boolean; apart: boolean }) {
  if (k === "switch") return <group>
    <RoundedBox args={[10, 5, 10]} radius={0.8} position={[0, 3, 0]} castShadow><Plastic color="#17181b" /></RoundedBox>
    {[[-3.6, -3.6], [3.6, -3.6], [-3.6, 3.6], [3.6, 3.6]].map(([x, z], i) => <Cyl key={i} at={[x, 5.7, z]} r={0.7} h={0.5}><Metal color="#555" /></Cyl>)}
    <Cyl at={[0, 6, 0]} r={3} h={1}><Plastic color="#0c0c0e" /></Cyl><Cyl at={[0, 7.2, 0]} r={1.1} h={2.4}><Metal /></Cyl>
    {[-5.5, 5.5].map(x => <mesh key={x} position={[x, 1.6, 0]} castShadow><boxGeometry args={[1, 3, 2]} /><Metal /></mesh>)}
    <group position={[0, apart ? 8 : pressed ? -0.9 : 0, 0]}><Cyl at={[0, 9, 0]} r={3.6} top={3.3} h={2.8}><Plastic color="#d81f1f" /></Cyl></group>
  </group>;
  if (k === "led") return <group>
    {[-1.6, 1.6].map(x => <Cyl key={x} at={[x, 5, 0]} r={0.28} h={10}><Metal /></Cyl>)}
    <Cyl at={[0, 10.3, 0]} r={3.5} h={0.9}><meshStandardMaterial color="#c81414" emissive="#ff2a1a" emissiveIntensity={lit ? 1.2 : 0} /></Cyl>
    {[<cylinderGeometry key="c" args={[3, 3, 4, 40]} />, <sphereGeometry key="s" args={[3, 40, 20, 0, Math.PI * 2, 0, Math.PI / 2]} />].map((shape, i) =>
      <mesh key={i} position={[0, i ? 14.75 : 12.75, 0]} castShadow>{shape}<meshPhysicalMaterial color="#e01818" roughness={0.12} clearcoat={1} transparent opacity={0.88} emissive="#ff2a1a" emissiveIntensity={lit ? 2.2 : 0} /></mesh>)}
    {lit && <><pointLight position={[0, 14, 0]} color="#ff3a24" intensity={900} distance={70} />
      {[4.6, 6.5].map((r, i) => <mesh key={r} position={[0, 13.5, 0]}><sphereGeometry args={[r, 32, 16]} /><meshBasicMaterial color="#ff5a3c" transparent opacity={i ? 0.08 : 0.18} depthWrite={false} /></mesh>)}</>}
  </group>;
  if (k === "resistor") return <group position={[0, 3, 0]}>
    <group rotation={[0, 0, Math.PI / 2]}><Cyl at={[0, 0, 0]} r={0.28} h={14}><Metal /></Cyl><Cyl at={[0, 0, 0]} r={1.7} h={7}><Plastic color="#d9b98a" /></Cyl>
      {["#e87b17", "#e87b17", "#6b3a16", "#c9a227"].map((col, i) => <Cyl key={i} at={[0, [2.2, 1, -0.2, -2.3][i], 0]} r={1.76} h={0.55}><Plastic color={col} /></Cyl>)}</group>
  </group>;
  if (k === "sound") return <group><Cyl at={[0, 2.5, 0]} r={7} h={5}><Plastic color="#1c1d21" /></Cyl><Cyl at={[0, 5.2, 0]} r={5.5} h={0.4}><Metal color="#60656d" /></Cyl><Cyl at={[0, 5.5, 0]} r={1.8} h={0.5}><Plastic color={lit ? "#ffc84a" : "#222"} /></Cyl></group>;
  if (k === "motor") return <group><Cyl at={[0, 5, 0]} r={5.5} h={10}><Metal color="#aeb4bb" /></Cyl><Cyl at={[0, 11.5, 0]} r={0.8} h={3}><Metal /></Cyl><mesh position={[0, 13, 0]} castShadow><boxGeometry args={[12, 0.6, 2]} /><Plastic color={lit ? "#39c46c" : "#3a78c2"} /></mesh></group>;
  return <group><RoundedBox args={[11, 3, 8]} radius={0.4} position={[0, 2, 0]} castShadow><Plastic color="#222428" /></RoundedBox></group>;
}

const Battery = ({ apart }: { apart: boolean }) => <group>
  <RoundedBox args={[13, 20, 9]} radius={1.2} position={[0, 10, 0]} castShadow><meshStandardMaterial color="#14110f" roughness={0.3} metalness={0.25} /></RoundedBox>
  <RoundedBox args={[13.1, 5.5, 9.1]} radius={1.2} position={[0, 22, 0]} castShadow><Metal color="#c8813c" /></RoundedBox>
  <group position={[0, apart ? 3 : 0, 0]}><Cyl at={[2.6, 25.5, 0]} r={1.8} h={1.8}><Metal /></Cyl><mesh position={[-2.8, 25.4, 0]} castShadow><cylinderGeometry args={[2.3, 2.3, 1.6, 6]} /><Metal /></mesh></group>
  <Html transform position={[0, 11, 4.7]} distanceFactor={38} zIndexRange={[4, 0]} style={{ pointerEvents: "none" }}><div style={{ color: "#eee", font: "800 22px sans-serif", textAlign: "center", lineHeight: 1 }}>9V<br /><span style={{ fontSize: 10 }}>BATTERY</span></div></Html>
</group>;

export default function Bench({ comps, nets, plus, minus, live, on, toggle, apart }: Props) {
  const texture = useMemo(wood, []);
  const pinsOf = (c: Comp) => nets.flatMap(n => n.pins).filter(p => p.startsWith(c.uuid + ":")).map(p => p.slice(c.uuid.length + 1)).sort();
  const battery = comps.find(c => kind(c.component_id) === "battery");
  // power connectors are replaced by the battery; order the rest along the circuit from + to -
  const rest = comps.filter(c => c !== battery && !/^Connector/.test(c.component_id));
  const depth = new Map<string, number>(); let front = [plus];
  const seen = new Set(front);
  for (let d = 0; front.length; d++) {
    const next: string[] = [];
    for (const c of rest) if (!depth.has(c.uuid) && nets.some(n => front.includes(n.name) && n.pins.some(p => p.startsWith(c.uuid + ":")))) {
      depth.set(c.uuid, d);
      nets.forEach(n => { if (n.name !== minus && !seen.has(n.name) && n.pins.some(p => p.startsWith(c.uuid + ":"))) { seen.add(n.name); next.push(n.name); } });
    }
    front = next;
  }
  rest.sort((a, b) => (depth.get(a.uuid) ?? 99) - (depth.get(b.uuid) ?? 99));
  const gap = 24, width = Math.max(1, rest.length) * gap;
  const pos = new Map<string, V>(rest.map((c, i) => [c.uuid, [-width / 2 + 16 + i * gap, 0, i % 2 ? 6 : -8]]));
  const bx = -width / 2 - 12;
  const ends = (name: string): V[] => {
    const list: V[] = (nets.find(n => n.name === name)?.pins ?? []).flatMap(p => {
      const [u, pin] = p.split(":"), c = rest.find(x => x.uuid === u), at = pos.get(u);
      if (!c || !at) return [];
      const t = terminal(kind(c.component_id), pin, pinsOf(c));
      return [[at[0] + t[0], at[1] + t[1], at[2] + t[2]] as V];
    }).sort((a, b) => a[0] - b[0]);
    if (name === plus) list.unshift([bx + 2.6, apart ? 30 : 26.5, 0]);
    if (name === minus) list.unshift([bx + 6.5, 3, 2]);
    return list;
  };
  let red = false, black = false;
  const dist = width + 42, cx = (bx + width / 2) / 2;
  return <div style={{ height: "62vh", borderRadius: 8, overflow: "hidden" }}>
    <Canvas shadows camera={{ position: [cx, dist * 0.65, dist * 1.05], fov: 35, far: 5000 }}>
      <color attach="background" args={["#cfa57c"]} />
      <hemisphereLight args={["#ffffff", "#7a5230", 1.5]} />
      <directionalLight position={[35, 70, 40]} intensity={2} castShadow shadow-mapSize={[2048, 2048]} shadow-camera-left={-90} shadow-camera-right={90} shadow-camera-top={90} shadow-camera-bottom={-90} />
      <OrbitControls target={[cx, 8, 0]} maxPolarAngle={Math.PI / 2.1} />
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.05, 0]} receiveShadow><planeGeometry args={[520, 520]} /><meshStandardMaterial map={texture} roughness={0.65} /></mesh>
      <group position={[bx, 0, 0]}><Battery apart={apart} /><Label at={[0, 32, 0]} text="9V Battery" /></group>
      {rest.map(c => {
        const k = kind(c.component_id), at = pos.get(c.uuid)!;
        return <group key={c.uuid} position={at}
          onClick={e => { if (k === "switch") { e.stopPropagation(); toggle(c.uuid); } }}
          onPointerOver={() => { if (k === "switch") document.body.style.cursor = "pointer"; }} onPointerOut={() => { document.body.style.cursor = ""; }}>
          <PartModel c={c} k={k} lit={live.has(c.ref)} pressed={on.includes(c.uuid)} apart={apart} />
          <Label at={[0, k === "led" ? 22 : k === "switch" ? (apart ? 24 : 16) : 12, 0]} text={`${NAMES[k]} ${c.ref}${k === "switch" ? " (tap)" : ""}`} />
        </group>;
      })}
      {nets.map(n => {
        const list = ends(n.name); if (list.length < 2) return null;
        const color = n.name === minus ? "#151515" : "#cc1616";
        return list.slice(1).map((b, i) => {
          const a = list[i];
          const lift = apart ? 2.2 : 0, dx = Math.sign(b[0] - a[0]) * lift;
          const from: V = [a[0] + dx, a[1], a[2] + lift], to: V = [b[0] - dx, b[1], b[2] + lift];
          const mid: V = [(from[0] + to[0]) / 2, n.name === minus ? 0.6 : Math.max(2, (from[1] + to[1]) / 2 + 3), (from[2] + to[2]) / 2 + (n.name === minus ? 20 : 2)];
          const path: V[] = n.name === minus ? [from, [from[0] + 5, 0.6, from[2] + 13], mid, [to[0] - 4, 0.6, to[2] + 13], to] : [from, [from[0] + 2, from[1] + 3, from[2]], mid, [to[0] - 3, to[1] + 0.5, to[2]], to];
          const showLabel = i === 0 && (n.name === plus ? !red && (red = true) : n.name === minus ? !black && (black = true) : false);
          return <group key={n.name + i}><Wire points={path} color={color} />{showLabel && <Label at={n.name === plus ? [mid[0] - 4, mid[1] - 5, mid[2] + 6] : [mid[0], mid[1] + 3, mid[2]]} text={n.name === plus ? "Red Wire (+)" : "Black Wire (−)"} />}</group>;
        });
      })}
    </Canvas>
  </div>;
}
