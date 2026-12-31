"use client";
import { useState } from "react";
import { Comp, Net, isSwitch, simulate } from "./simulate";

type Issue = { bad: boolean; what: string; then: string; fix: string };
type Props = { doc: { components: Comp[]; nets: Net[]; tracks: { pin: string }[] }; openPins: number };

export default function TestBench({ doc, openPins }: Props) {
  const [plusPick, setPlus] = useState(""), [minusPick, setMinus] = useState(""), [pressed, setPressed] = useState<string[]>([]);
  const names = doc.nets.map(n => n.name);
  const plus = names.includes(plusPick) ? plusPick : names.find(n => /^\+|vcc|vdd|vin|vbat|5v|12v|3v3/i.test(n)) ?? "";
  const minus = names.includes(minusPick) ? minusPick : names.find(n => /gnd|vss|^-/i.test(n)) ?? "";
  const ready = plus && minus && plus !== minus;
  const run = ready ? simulate(doc.components, doc.nets, plus, minus, pressed) : undefined;
  const swapped = ready ? simulate(doc.components, doc.nets, minus, plus, pressed) : undefined;
  const press = (id: string, down: boolean) => setPressed(p => down ? [...new Set([...p, id])] : p.filter(x => x !== id));
  const single = doc.nets.filter(n => n.pins.length < 2);
  const noCopper = doc.nets.filter(n => n.pins.length > 1 && !doc.tracks.some(t => n.pins.includes(t.pin)));
  const switches = doc.components.filter(isSwitch);
  const issues: Issue[] = [];
  const add = (bad: boolean, what: string, then: string, fix: string) => issues.push({ bad, what, then, fix });
  if (!ready) add(true, "Power and ground not set.", "Board gets no power. Nothing works.", "Use the wire tool (W) to make two nets, then choose them above. Name them VCC and GND if possible.");
  if (run?.short) add(true, "Power is joined straight to ground (short).", "Heat, blown fuse, damaged supply or fire.", "Remove the wire or part that joins the two nets. Check the held switch.");
  run?.results.forEach(r => {
    if (r.text.includes("no resistor")) add(true, `${r.ref} has no resistor.`, "LED draws too much current and burns.", "Put a resistor in series, for example 330 ohm to 1k at 5 V.");
    else if (!r.on && swapped?.results.find(x => x.ref === r.ref)?.on && r.text === "off") add(true, `${r.ref} is backwards.`, "It never lights.", "Swap its two connections: pin 2 (A) to power side, pin 1 (K) to ground side.");
    else if (!r.on) add(false, `${r.ref} gets no power now.`, "It stays off.", "If it has a button, hold it. Otherwise wire it between power and ground.");
  });
  const used = new Set(doc.nets.flatMap(n => n.pins));
  const loose = doc.components.filter(c => ![...used].some(k => k.startsWith(c.uuid + ":")));
  if (loose.length) add(true, `Not connected at all: ${loose.map(c => c.ref).join(", ")}.`, "These parts do nothing.", "Wire their pins with the wire tool (W), or delete them.");
  if (openPins) add(false, `${openPins} pins are open.`, "A needed open pin makes a chip or module fail or act randomly.", "Check each datasheet. Wire needed pins; mark unused ones unconnected.");
  if (single.length) add(true, `Nets with one pin: ${single.map(n => n.name).join(", ")}.`, "Signal goes nowhere.", "Wire a second pin to the net.");
  if (noCopper.length) add(true, `No copper track: ${noCopper.map(n => n.name).join(", ")}.`, "A made board would not connect these pins.", "Choose the track tool (X), click pin to pin, press Enter.");
  const pick = (label: string, value: string, set: (v: string) => void) => <label>{label}<select value={value} onChange={e => set(e.target.value)}>
    <option value="">Choose net</option>{names.map(n => <option key={n}>{n}</option>)}</select></label>;
  return <section className="panels">
    <div>
      <h2>Live connection test</h2>
      <p className="mono">Checks connections only. It does not check voltage, current, heat or program code.</p>
      <div className="bar">{pick("Power +", plus, setPlus)}{pick("Ground", minus, setMinus)}</div>
      {!run ? <p className="warn">Wire power and ground, then choose both nets.</p> : <>
        {run.short && <p className="err">SHORT: power touches ground.</p>}
        <div className="bar">{switches.map(c => <button key={c.uuid} aria-pressed={pressed.includes(c.uuid)}
          onPointerDown={() => press(c.uuid, true)} onPointerUp={() => press(c.uuid, false)} onPointerLeave={() => press(c.uuid, false)} onPointerCancel={() => press(c.uuid, false)}
          onKeyDown={e => { if (e.key === " " || e.key === "Enter") press(c.uuid, true); }} onKeyUp={() => press(c.uuid, false)} onBlur={() => press(c.uuid, false)}>Hold {c.ref}</button>)}</div>
        {!switches.length && <p className="mono">No push buttons on this board.</p>}
        <ul>{run.results.map(r => <li key={r.ref}><span style={{ color: r.on ? "var(--cu)" : "var(--dim)" }}>{r.on ? "●" : "○"}</span> {r.ref}: {r.text}</li>)}</ul>
        {!run.results.length && <p className="mono">No LED, buzzer, speaker or chip to watch.</p>}
      </>}
      <h3>{issues.some(i => i.bad) ? `FAIL: ${issues.filter(i => i.bad).length} problem(s)` : "No connection problem found"}</h3>
      {issues.map((i, n) => <div key={n} className="warn"><p><b className={i.bad ? "err" : undefined}>{i.bad ? "Problem" : "Note"}: {i.what}</b></p><p>What happens: {i.then}</p><p>Fix: {i.fix}</p></div>)}
    </div>
  </section>;
}
