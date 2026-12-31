"use client";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useLoader, useThree } from "@react-three/fiber";
import { OrbitControls, Edges } from "@react-three/drei";
import { PMREMGenerator, Vector3 } from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { VRMLLoader } from "three/examples/jsm/loaders/VRMLLoader.js";
import { Shape } from "three";

type Pad = { shape: string; x: number; y: number; rot: number; w: number; h: number; thru: boolean; drill: number };
type Model = { url: string; offset: number[]; scale: number[]; rotate: number[] };
type Part = { id: string; footprint: { pads: Pad[] }; model3d: Model | null };
type Design = { board: { width_mm: number; height_mm: number; radius_mm?: number };
  components: { uuid: string; ref: string; component_id: string; x_mm: number; y_mm: number; rot_deg: number; side: string }[];
  tracks: { uuid: string; layer: string; width_mm: number; points: [number, number][] }[];
  vias: { uuid: string; x_mm: number; y_mm: number; size_mm: number; drill_mm: number }[] };

const rad = Math.PI / 180, TOP = 0.8;
const Metal = () => <meshStandardMaterial color="#d8b25a" metalness={1} roughness={0.35} />;

function Room() {
  const { gl, scene } = useThree();
  useEffect(() => { const g = new PMREMGenerator(gl), t = g.fromScene(new RoomEnvironment(), 0.04).texture; scene.environment = t; return () => { t.dispose(); g.dispose(); }; }, [gl, scene]);
  return null;
}

function Body({ m }: { m: Model }) {
  const source = useLoader(VRMLLoader, m.url);
  const object = useMemo(() => source.clone(), [source]);
  const [rx, ry, rz] = m.rotate;
  return <group rotation={[-Math.PI / 2, 0, 0]}>
    <group position={m.offset as [number, number, number]} rotation={[-rx * rad, -ry * rad, -rz * rad, "ZYX"]} scale={m.scale.map(s => s * 2.54) as [number, number, number]}>
      <primitive object={object} />
    </group>
  </group>;
}

function Disc({ x, z, y, r, color }: { x: number; z: number; y: number; r: number; color?: string }) {
  return <mesh position={[x, y, z]}><cylinderGeometry args={[r, r, 0.04, 20]} />{color ? <meshBasicMaterial color={color} /> : <Metal />}</mesh>;
}

function Footprint({ pads, wire }: { pads: Pad[]; wire: boolean }) {
  return <>{pads.map((p, i) => (p.thru ? [1, -1] : [1]).map(side => <group key={`${i}${side}`}>
    {p.shape === "circle" ? <Disc x={p.x} z={p.y} y={side * 0.02} r={p.w / 2} />
      : <mesh position={[p.x, side * 0.02, p.y]} rotation={[0, p.rot * rad, 0]}><boxGeometry args={[p.w, 0.04, p.h]} /><Metal /></mesh>}
    {p.drill > 0 && !wire && <Disc x={p.x} z={p.y} y={side * 0.045} r={p.drill / 2} color="#14100a" />}
  </group>))}</>;
}

function Camera({ preset, size }: { preset: { name: string }; size: number }) {
  const camera = useThree(s => s.camera), controls = useRef<any>(null);
  useEffect(() => {
    const d = size * 2;
    const at = preset.name === "top" ? [0, d, 0.01] : preset.name === "bottom" ? [0, -d, 0.01] : preset.name === "front" ? [0, d * 0.25, d] : [d * 0.5, d * 0.7, d * 0.7];
    camera.position.copy(new Vector3(...at)); controls.current?.target.set(0, 0, 0); controls.current?.update();
  }, [preset, size, camera]);
  return <OrbitControls ref={controls} makeDefault />;
}

function boardShape(w: number, h: number, radius: number) {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2)), s = new Shape();
  s.moveTo(r, 0); s.lineTo(w - r, 0); s.absarc(w - r, r, r, -Math.PI / 2, 0, false);
  s.lineTo(w, h - r); s.absarc(w - r, h - r, r, 0, Math.PI / 2, false);
  s.lineTo(r, h); s.absarc(r, h - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(0, r); s.absarc(r, r, r, Math.PI, Math.PI * 1.5, false);
  return s;
}

export default function Viewer3D({ doc, parts, sel, onSelect, hidden }: { doc: Design; parts: Part[]; sel: string; onSelect: (id: string) => void; hidden: string[] }) {
  const [preset, setPreset] = useState({ name: "iso" }), [clear, setClear] = useState(false), [wire, setWire] = useState(false), [explode, setExplode] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const { width_mm: w, height_mm: h } = doc.board;
  const find = (id: string) => parts.find(p => p.id === id)!;
  const fallback = doc.components.filter(c => !find(c.component_id).model3d);
  return <div ref={box} className="viewer">
    <div className="bar">
      {["iso", "top", "bottom", "front"].map(n => <button key={n} onClick={() => setPreset({ name: n })}>{n === "iso" ? "Reset view" : n[0].toUpperCase() + n.slice(1)}</button>)}
      <button aria-pressed={clear} onClick={() => setClear(!clear)}>Transparent board</button>
      <button aria-pressed={wire} onClick={() => setWire(!wire)}>Wireframe board</button>
      <button onClick={() => document.fullscreenElement ? document.exitFullscreen() : box.current?.requestFullscreen()}>Full screen</button>
      <label>Explode<input type="range" min="0" max="30" value={explode} onChange={e => setExplode(+e.target.value)} /></label>
    </div>
    <div className="stage"><Canvas camera={{ fov: 35, near: 0.5, far: 5000 }} onPointerMissed={() => onSelect("")}>
      <Room /><directionalLight position={[60, 120, 40]} intensity={0.7} />
      <Camera preset={preset} size={Math.max(w, h, doc.components.length === 1 ? 8 : 30)} />
      <group position={[-w / 2, 0, -h / 2]}>
        <mesh position={[0, TOP, 0]} rotation={[Math.PI / 2, 0, 0]}><extrudeGeometry args={[boardShape(w, h, doc.board.radius_mm ?? 0), { depth: TOP * 2, bevelEnabled: false, curveSegments: 48 }]} />
          <meshPhysicalMaterial color="#08702e" roughness={0.38} clearcoat={0.7} clearcoatRoughness={0.3} transparent={clear} opacity={clear ? 0.35 : 1} depthWrite={!clear} wireframe={wire} /></mesh>
        {doc.tracks.filter(t => !hidden.includes(t.layer)).map(t => t.points.slice(1).map(([x, z], i) => {
          const [ax, az] = t.points[i], y = t.layer === "F.Cu" ? TOP + 0.015 : -TOP - 0.015;
          return <group key={t.uuid + i}>
            <mesh position={[(x + ax) / 2, y, (z + az) / 2]} rotation={[0, -Math.atan2(z - az, x - ax), 0]}><boxGeometry args={[Math.hypot(x - ax, z - az), 0.03, t.width_mm]} /><meshStandardMaterial color="#4fc24a" metalness={0.35} roughness={0.3} /></mesh>
            {[[x, z], [ax, az]].map(([px, pz], j) => <mesh key={j} position={[px, y, pz]}><cylinderGeometry args={[t.width_mm / 2, t.width_mm / 2, 0.03, 12]} /><meshStandardMaterial color="#4fc24a" metalness={0.35} roughness={0.3} /></mesh>)}
          </group>;
        }))}
        {doc.vias.map(v => [1, -1].map(s => <group key={v.uuid + s}><Disc x={v.x_mm} z={v.y_mm} y={s * (TOP + 0.04)} r={v.size_mm / 2} /><Disc x={v.x_mm} z={v.y_mm} y={s * (TOP + 0.07)} r={v.drill_mm / 2} color="#14100a" /></group>))}
        {doc.components.map(c => {
          const part = find(c.component_id), back = c.side === "back", pads = part.footprint.pads;
          const xs = pads.flatMap(p => [p.x - p.w / 2, p.x + p.w / 2]), zs = pads.flatMap(p => [p.y - p.h / 2, p.y + p.h / 2]);
          const size: [number, number, number] = [Math.max(...xs) - Math.min(...xs), 1.5, Math.max(...zs) - Math.min(...zs)];
          const mid: [number, number, number] = [(Math.max(...xs) + Math.min(...xs)) / 2, 0.75, (Math.max(...zs) + Math.min(...zs)) / 2];
          return <group key={c.uuid} position={[c.x_mm, back ? -TOP : TOP, c.y_mm]} rotation={[0, c.rot_deg * rad, 0]} onClick={e => { e.stopPropagation(); onSelect(c.uuid); }}>
            <group rotation={[0, 0, back ? Math.PI : 0]}>
              <Footprint pads={pads} wire={wire} />
              <group position={[0, explode, 0]}>
                {part.model3d && <Suspense fallback={null}><Body m={part.model3d} /></Suspense>}
                {(!part.model3d || sel === c.uuid) && <mesh position={mid}><boxGeometry args={size} /><meshBasicMaterial transparent opacity={part.model3d ? 0 : 0.35} color="#D6A34D" depthWrite={false} /><Edges color={sel === c.uuid ? "#ffffff" : "#D6A34D"} /></mesh>}
              </group>
            </group>
          </group>;
        })}
      </group>
    </Canvas></div>
    <p className="mono">{fallback.length ? `No 3D model, amber box shows pad area only (height not real): ${fallback.map(c => c.ref).join(", ")}` : "All placed parts use KiCad library models."}</p>
  </div>;
}
