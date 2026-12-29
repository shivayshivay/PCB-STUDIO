"use client";

import { useEffect, useState } from "react";
import { Check, Palette, RotateCcw } from "lucide-react";

type ThemeId = "dark-blue" | "modern-teal" | "purple-glow" | "elegant-amber" | "emerald" | "ruby" | "ocean" | "graphite" | "light";
const themes: { id: ThemeId; name: string; description: string; accent: string }[] = [
  { id: "dark-blue", name: "Current Dark Blue", description: "The familiar dark engineering workspace.", accent: "#6C8CFF" },
  { id: "modern-teal", name: "Modern Teal", description: "Deep navy surfaces with crisp teal highlights.", accent: "#35D5C0" },
  { id: "purple-glow", name: "Purple Glow", description: "Charcoal surfaces with restrained violet accents.", accent: "#A78BFA" },
  { id: "elegant-amber", name: "Elegant Amber", description: "Warm charcoal panels with refined amber accents.", accent: "#E8A94B" },
  { id: "emerald", name: "Emerald", description: "Dark green with bright mint.", accent: "#4ADE80" },
  { id: "ruby", name: "Ruby", description: "Dark wine with rose accents.", accent: "#FF6B81" },
  { id: "ocean", name: "Ocean", description: "Deep blue with sky accents.", accent: "#38BDF8" },
  { id: "graphite", name: "Graphite", description: "Neutral black and grey.", accent: "#D4D4D4" },
  { id: "light", name: "Light", description: "Clean and bright.", accent: "#2563EB" },
];

const accents = ["#8b5cf6", "#2f80ff", "#22c55e", "#fb923c", "#ec4899", "#22c3ee"];
function paint(color: string) { for (const v of ["--cu", "--teal"]) document.documentElement.style.setProperty(v, color); }

function setTheme(id: ThemeId) {
  document.documentElement.dataset.theme = id;
  window.dispatchEvent(new CustomEvent("pcb-theme-change", { detail: id }));
}

export default function Appearance({ userKey }: { userKey: string }) {
  const storageKey = `pcb-studio-theme:${userKey.toLowerCase()}`;
  const [applied, setApplied] = useState<ThemeId>("dark-blue");
  const [preview, setPreview] = useState<ThemeId | null>(null);
  const [message, setMessage] = useState("");

  const accentKey = `pcb-studio-accent:${userKey.toLowerCase()}`;
  const [accent, setAccent] = useState("");
  useEffect(() => { const a = localStorage.getItem(accentKey) || ""; setAccent(a); paint(a); return () => paint(localStorage.getItem(accentKey) || ""); }, [accentKey]);
  const pick = (c: string) => { setAccent(c); paint(c); setMessage("Previewing accent colour. Press Apply to keep it."); };

  useEffect(() => {
    const stored = localStorage.getItem(storageKey) as ThemeId | null;
    const valid = themes.some(t => t.id === stored) ? stored! : "dark-blue";
    setApplied(valid);
    setTheme(valid);
  }, [storageKey]);

  const choosePreview = (id: ThemeId) => {
    setPreview(id);
    setTheme(id);
    setMessage("Previewing " + themes.find(t => t.id === id)?.name);
  };
  const apply = () => {
    const id = preview ?? applied;
    localStorage.setItem(storageKey, id);
    localStorage.setItem(accentKey, accent);
    setApplied(id);
    setPreview(null);
    setTheme(id);
    setMessage("Theme applied and saved for this account on this browser.");
  };
  const cancel = () => {
    setPreview(null);
    setTheme(applied);
    const a = localStorage.getItem(accentKey) || ""; setAccent(a); paint(a);
    setMessage("Previous theme restored.");
  };

  return <section className="appearance">
    <div className="appearance-heading"><div><h2><Palette size={17} /> Colour theme</h2><p className="mono">Preview a theme before applying it to the workspace.</p></div>
      <span className="theme-current">Applied: {themes.find(t => t.id === applied)?.name}</span></div>
    <h3>Live preview</h3>
    <div className="live" aria-hidden="true">
      <div className="live-nav"><b>PCB Design Studio</b><span className="on">Settings</span><span>Projects</span><span>Components</span></div>
      <div className="live-main"><h2>Welcome back!</h2><p>Design. Preview. Export.</p><span className="live-btn">Create new project</span></div>
    </div>
    <h3>Accent colour</h3>
    <div className="swatches">{accents.map(c => <button type="button" key={c} aria-label={`Accent ${c}`} aria-pressed={accent === c} style={{ background: c }} onClick={() => pick(c)} />)}
      <button type="button" onClick={() => pick("")}>Theme default</button></div>
    <div className="theme-grid">
      {themes.map(t => <article className={`theme-card theme-${t.id} ${(preview ?? applied) === t.id ? "is-selected" : ""}`} key={t.id}>
        <div className="theme-mini" aria-hidden="true">
          <div className="mini-nav"><i /><i /><i /><i /></div>
          <div className="mini-work"><div className="mini-toolbar"><i /><i /><i /></div><div className="mini-board"><span /><span /><span /><span /></div><div className="mini-side"><i /><i /><i /></div></div>
        </div>
        <div className="theme-card-copy"><div><strong>{t.name}</strong><p>{t.description}</p></div>
          {(preview ?? applied) === t.id && <span className="theme-check"><Check size={14} /> Selected</span>}
          <button type="button" onClick={() => choosePreview(t.id)} aria-pressed={(preview ?? applied) === t.id}>Preview</button>
        </div>
      </article>)}
    </div>
    <div className="theme-actions">
      <button type="button" className="primary" onClick={apply}>Apply theme</button>
      <button type="button" onClick={cancel}><RotateCcw size={15} /> Cancel / restore</button>
      <span className="mono" role="status">{message}</span>
    </div>
    <p className="mono">Your choice is stored separately for this signed-in account in this browser. PCB layer and object colours remain controlled by the engineering canvas.</p>
  </section>;
}