"use client";
import { useEffect, useState } from "react";
import { api } from "./api";

type Pad = { x: number; y: number; w: number; h: number; rot?: number; shape?: string };
type Model = { url: string; offset: number[]; scale: number[]; rotate: number[] };
type Part = { id: string; footprint: { pads: Pad[] } | null; model3d?: Model | null };
type Design = { board: { width_mm: number; height_mm: number; radius_mm?: number };
  components: { uuid: string; component_id: string; x_mm: number; y_mm: number; rot_deg?: number }[] };

const Pads = ({ pads }: { pads: Pad[] }) => <>{pads.map((p, i) => <rect key={i} x={p.x - p.w / 2} y={p.y - p.h / 2} width={p.w} height={p.h}
  rx={p.shape === "circle" || p.shape === "oval" ? Math.min(p.w, p.h) / 2 : 0} transform={`rotate(${-(p.rot ?? 0)} ${p.x} ${p.y})`} fill="var(--cu)" />)}</>;

const shots = new Map<string, Promise<string>>();
let gl: any;
// Picture of a part, rendered once from its own KiCad 3D model (one shared WebGL context).
function shoot(m: Model) {
  let shot = shots.get(m.url);
  if (!shot) shots.set(m.url, shot = (async () => {
    const THREE = await import("three");
    const { VRMLLoader } = await import("three/examples/jsm/loaders/VRMLLoader.js");
    const object = await new VRMLLoader().loadAsync(m.url), rad = Math.PI / 180, [rx, ry, rz] = m.rotate;
    const inner = new THREE.Group(), outer = new THREE.Group(), scene = new THREE.Scene();
    inner.position.set(m.offset[0], m.offset[1], m.offset[2]); inner.rotation.set(-rx * rad, -ry * rad, -rz * rad, "ZYX");
    inner.scale.set(m.scale[0] * 2.54, m.scale[1] * 2.54, m.scale[2] * 2.54); inner.add(object);
    outer.rotation.x = -Math.PI / 2; outer.add(inner);
    const light = new THREE.DirectionalLight(0xffffff, 2); light.position.set(2, 4, 3);
    scene.add(outer, new THREE.HemisphereLight(0xffffff, 0x445066, 2.2), light);
    const ball = new THREE.Box3().setFromObject(outer).getBoundingSphere(new THREE.Sphere());
    const camera = new THREE.PerspectiveCamera(28, 4 / 3, 0.1, 5000);
    camera.position.set(1, 0.9, 1.2).normalize().multiplyScalar(ball.radius / Math.sin(14 * rad) * 1.05).add(ball.center); camera.lookAt(ball.center);
    if (!gl) { gl = new THREE.WebGLRenderer({ antialias: true, alpha: true }); gl.setSize(320, 240); }
    gl.render(scene, camera);
    return gl.domElement.toDataURL() as string;
  })());
  return shot;
}

export function PartThumb({ part }: { part: Part }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    let stale = false; setSrc("");
    if (part.model3d) shoot(part.model3d).then(s => { if (!stale) setSrc(s); }).catch(() => {});
    return () => { stale = true; };
  }, [part.model3d?.url]);
  if (src) return <img className="thumb" src={src} alt="" />;
  const pads = part.footprint?.pads ?? [];
  if (!pads.length) return <span className="thumb" />;
  const x = Math.min(...pads.map(p => p.x - p.w)), y = Math.min(...pads.map(p => p.y - p.h));
  const w = Math.max(...pads.map(p => p.x + p.w)) - x, h = Math.max(...pads.map(p => p.y + p.h)) - y;
  // No 3D model: draw a generic package over the real pads.
  const bx = Math.min(...pads.map(p => p.x)) - 1, by = Math.min(...pads.map(p => p.y)) - 1;
  const bw = Math.max(...pads.map(p => p.x)) - bx + 1, bh = Math.max(...pads.map(p => p.y)) - by + 1, d = Math.min(bw, bh) * 0.35;
  return <svg className="thumb" viewBox={`${x} ${y - d} ${w} ${h + d}`} role="img" aria-label="Generic drawing">
    <Pads pads={pads} />
    <rect x={bx} y={by} width={bw} height={bh} rx={0.6} fill="#15171c" />
    <rect x={bx} y={by - d} width={bw} height={bh} rx={0.6} fill="#3a3f4b" stroke="#6b7280" strokeWidth={0.15} />
    <circle cx={bx + 1} cy={by - d + 1} r={0.45} fill="#cbd5e1" />
  </svg>;
}

let cache: Promise<Part[]> | undefined;
const allParts = () => cache ??= api<Part[]>("/components").catch(e => { cache = undefined; throw e; });

export function ProjectThumb({ id, width, height }: { id: string; width: number; height: number }) {
  const [data, setData] = useState<{ design: Design; parts: Part[] }>();
  useEffect(() => {
    let stale = false;
    Promise.all([api<Design>(`/projects/${id}/design`), allParts()]).then(([design, parts]) => { if (!stale) setData({ design, parts }); }).catch(() => {});
    return () => { stale = true; };
  }, [id]);
  const b = data?.design.board ?? { width_mm: width, height_mm: height, radius_mm: 0 }, m = Math.max(b.width_mm, b.height_mm) * 0.08;
  return <svg viewBox={`${-m} ${-m} ${b.width_mm + 2 * m} ${b.height_mm + 2 * m}`} role="img" aria-label={`Board preview ${b.width_mm} by ${b.height_mm} mm`}>
    <rect width={b.width_mm} height={b.height_mm} rx={b.radius_mm ?? 0} fill="#0f5a35" stroke="var(--cu)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
    {data?.design.components.map(c => <g key={c.uuid} transform={`translate(${c.x_mm} ${c.y_mm}) rotate(${-(c.rot_deg ?? 0)})`}>
      <Pads pads={data.parts.find(p => p.id === c.component_id)?.footprint?.pads ?? []} /></g>)}
  </svg>;
}
