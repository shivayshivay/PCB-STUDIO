"use client";
import { useState } from "react";
import { Comp, Net, isSwitch, simulate } from "./simulate";

type Props = { doc: { components: Comp[]; nets: Net[]; tracks: { pin: string }[] }; openPins: number };

export default function TestBench({ doc, openPins }: Props) {
  const [show, setShow] = useState(false), [plusPick, setPlus] = useState(""), [minusPick, setMinus] = useState(""), [pressed, setPressed] = useState<string[]>([]);
  const names = doc.nets.map(n => n.name);
  const plus = names.includes(plusPick) ? plusPick : names.find(n => /^\+|vcc|vdd|vin|vbat|5v|12v|3v3/i.test(n)) ?? "";
  const minus = names.includes(minusPick) ? minusPick : names.find(n => /gnd|vss|^-/i.test(n)) ?? "";
  const ready = plus && minus && plus !== minus;
  const run = ready ? simulate(doc.components, doc.nets, plus, minus, pressed) : undefined;
  const press = (id: string, down: boolean) => setPressed(p => down ? [...new Set([...p, id])] : p.filter(x => x !== id));
  const single = doc.nets.filter(n => n.pins.length < 2);
  const noCopper = doc.nets.filter(n => n.pins.length > 1 && !doc.tracks.some(t => n.pins.includes(t.pin)));
  const switches = doc.components.filter(isSwitch);
  const pick = (label: string, value: string, set: (v: string) => void) => <label>{label}<select value={value} onChange={e => set(e.target.value)}>
    <option value="">Choose net</option>{names.map(n => <option key={n}>{n}</option>)}</select></label>;
  return <section className="panels">
    <button aria-expanded={show} onClick={() => { setShow(!show); setPressed([]); }}>Test board</button>
    {show && <div>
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
      <p className="mono">Open pins: {openPins}. Nets with one pin: {single.length}. Nets with no track drawn: {noCopper.length}.</p>
    </div>}
  </section>;
}