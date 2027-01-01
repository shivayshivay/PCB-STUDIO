"use client";
import dynamic from "next/dynamic";
import { useState } from "react";
import { simulate } from "../simulate";

const Virtual = dynamic(() => import("../Virtual"), { ssr: false });
const NAME = "Demo: Light switch";
const NEEDED = ["Switch:SW_Push", "Device:R", "Device:LED", "Connector:Conn_01x04_Pin"];

// A finished board: power connector, push button, resistor, LED.
const part = (uuid: string, ref: string, component_id: string, x: number, y: number, sx: number) => ({ uuid, ref, component_id, x_mm: x, y_mm: y, rot_deg: 0, side: "front", sx, sy: 30 });
const track = (uuid: string, pin: string, points: number[][]) => ({ uuid, pin, points: points as [number, number][], layer: "F.Cu", width_mm: 0.5 });
const DEMO = {
  board: { width_mm: 60, height_mm: 35 },
  components: [part("j", "J1", NEEDED[3], 8, 15, 30), part("s", "SW1", NEEDED[0], 18, 15, 70), part("r", "R1", NEEDED[1], 32, 19.5, 110), part("d", "D1", NEEDED[2], 50, 19.5, 150)],
  nets: [{ name: "VCC", pins: ["j:1", "s:1"] }, { name: "SW", pins: ["s:2", "r:1"] }, { name: "LED", pins: ["r:2", "d:2"] }, { name: "GND", pins: ["d:1", "j:2"] }],
  tracks: [track("t1", "j:1", [[8, 15], [18, 15], [24.5, 15]]), track("t2", "s:2", [[18, 19.5], [24.5, 19.5], [32, 19.5]]),
    track("t3", "r:2", [[42.16, 19.5], [42.16, 14], [52.54, 14], [52.54, 19.5]]), track("t4", "d:1", [[50, 19.5], [50, 27], [12, 27], [12, 17.54], [8, 17.54]])],
  vias: [], texts: [], no_connect: ["j:3", "j:4"],
};

async function api(path: string, method = "GET", body?: unknown) {
  const r = await fetch("/api" + path, { method, headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  if (!r.ok) {
    const d = await r.json().catch(() => null);
    throw new Error(r.status === 401 ? "Not signed in" : typeof d?.detail === "string" ? d.detail : r.status === 503 ? "This server cannot run KiCad, so this check is not available here. It is a server setup issue, not a mistake in the board." : `Server error (HTTP ${r.status})`);
  }
  return r;
}

type Row = { label: string; state: "wait" | "pass" | "fail"; note: string };

export default function Demo() {
  const [rows, setRows] = useState<Row[]>([]), [running, setRunning] = useState(false);
  const [parts, setParts] = useState<any[]>();

  const run = async () => {
    setRunning(true); setRows([]); setParts(undefined);
    const step = async (label: string, job: () => Promise<string>) => {
      setRows(r => [...r, { label, state: "wait", note: "Working…" }]);
      const done = (state: Row["state"], note: string) => setRows(r => r.map(x => (x.label === label ? { label, state, note } : x)));
      try { done("pass", await job()); return true; } catch (e) { done("fail", (e as Error).message); return false; }
    };
    let catalog: any[] = [], base = "";
    const ok =
      (await step("1. You are signed in", async () => (await (await api("/me")).json()).email)) &&
      (await step("2. Parts library loads", async () => {
        catalog = await (await api("/components")).json();
        const missing = NEEDED.filter(id => !catalog.some(p => p.id === id));
        if (missing.length) throw new Error("Missing parts: " + missing.join(", "));
        return `${catalog.length} parts available`;
      })) &&
      (await step("3. Demo project is created and saved", async () => {
        const list = await (await api("/projects")).json();
        const project = list.find((p: any) => p.name === NAME) ?? await (await api("/projects", "POST", { name: NAME })).json();
        base = `/projects/${project.id}`;
        const old = await (await api(`${base}/design`)).json();
        await api(`${base}/design`, "PUT", { ...old, ...DEMO, board: { ...old.board, ...DEMO.board } });
        const saved = await (await api(`${base}/design`)).json();
        if (saved.components.length !== 4 || saved.tracks.length !== 4) throw new Error("The saved design does not match");
        return `Find it later under My projects as "${NAME}"`;
      }));
    if (ok) {
      setParts(catalog);
      await step("4. Light is off, and turns on with the button", async () => {
        const lit = (pressed: string[]) => simulate(DEMO.components, DEMO.nets, "VCC", "GND", pressed).results.find(r => r.ref === "D1")?.on;
        if (lit([]) || !lit(["s"])) throw new Error("The circuit test gave a wrong result");
        return "Correct. Try it yourself on the board below.";
      });
      await step("5. Design rule check (KiCad)", async () => {
        const report = await (await api(`${base}/check`, "POST")).json();
        const errors = report.issues.filter((i: any) => i.severity === "error");
        if (errors.length) throw new Error(`${errors.length} error(s): ${errors[0].message}`);
        return `${report.engine}: no errors`;
      });
      const files = [["json", "Project file"], ["bom", "Parts list (CSV)"], ["bom-pdf", "Parts list (PDF)"], ["manual", "Manual (PDF)"], ["kicad", "KiCad files"], ["gerbers", "Factory files"], ["package", "Complete package"]];
      let n = 6;
      for (const [kind, title] of files)
        await step(`${n++}. Download: ${title}`, async () => {
          const blob = await (await api(`${base}/export/${kind}`)).blob();
          if (!blob.size) throw new Error("The file is empty");
          return `${(blob.size / 1024).toFixed(1)} KB created`;
        });
    }
    setRunning(false);
  };

  const passed = rows.filter(r => r.state === "pass").length, failed = rows.filter(r => r.state === "fail");
  return <main style={{ maxWidth: 900, margin: "0 auto", padding: 20 }}>
    <a href="/" style={{ color: "var(--teal)" }}>Back to the app</a>
    <h1>Demo: check that everything works</h1>
    <p>You do not need to know anything about circuit boards. Sign in on the main page, then press the button. The app builds a small board with a light and a switch, then checks itself.</p>
    <button className="primary" disabled={running} onClick={run}>{running ? "Checking…" : "Start demo check"}</button>
    <ul style={{ listStyle: "none", padding: 0 }} aria-live="polite">
      {rows.map(r => <li key={r.label} style={{ borderBottom: "1px solid var(--line)", padding: "6px 0" }}>
        <b style={{ color: r.state === "pass" ? "#54A879" : r.state === "fail" ? "#e06c6c" : "var(--dim)" }}>{r.state === "pass" ? "PASS" : r.state === "fail" ? "FAIL" : "…"}</b> {r.label}
        <div style={{ color: "var(--dim)" }}>{r.note}</div></li>)}
    </ul>
    {!running && rows.length > 0 && <h2>{failed.length ? `${passed} passed, ${failed.length} failed` : `All ${passed} checks passed`}</h2>}
    {failed.some(r => r.note === "Not signed in") && <p><a href="/" style={{ color: "var(--teal)" }}>Sign in first</a>, then come back to this page.</p>}
    {parts && <section>
      <h2>Try the light</h2>
      <ol><li>Switch the power on with the first button above the board.</li><li>Tap the switch <b>SW1</b> on the board. The light turns on.</li><li>Tap it again. The light turns off.</li></ol>
      <Virtual doc={DEMO} parts={parts} />
    </section>}
  </main>;
}
