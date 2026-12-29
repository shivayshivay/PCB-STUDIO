"use client";
import { useEffect, useRef, useState } from "react";
export const TIP_DELAY = 3000;

export default function Tooltip() {
  const [tip, setTip] = useState<{ text: string; el: Element }>();
  const [pos, setPos] = useState({ left: -999, top: 0 });
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let timer = 0, active: Element | null = null;
    const hide = () => { clearTimeout(timer); active = null; setTip(undefined); };
    const arm = (target: EventTarget | null) => {
      const el = (target as Element | null)?.closest?.("button,a,summary,select,input,[data-tip]") as HTMLElement | null;
      if (el === active) return;
      hide();
      if (!el) return;
      if (el.title) { el.dataset.tip = el.title; if (!el.textContent?.trim()) el.setAttribute("aria-label", el.title); el.removeAttribute("title"); } // no native duplicate
      const text = el.dataset.tip || el.getAttribute("aria-label") || (el.matches("button,a,summary") ? el.textContent?.trim() : "");
      if (!text) return;
      active = el;
      timer = window.setTimeout(() => { if (el.isConnected) { setPos({ left: -999, top: 0 }); setTip({ text, el }); } }, TIP_DELAY);
    };
    const over = (e: PointerEvent) => { if (e.pointerType !== "touch") arm(e.target); };
    const out = (e: PointerEvent) => { if (active && !active.contains(e.relatedTarget as Node)) hide(); };
    const focus = (e: FocusEvent) => { if ((e.target as Element).matches(":focus-visible")) arm(e.target); };
    const events: [string, any][] = [["pointerover", over], ["pointerout", out], ["focusin", focus], ["focusout", hide], ["pointerdown", hide], ["keydown", (e: KeyboardEvent) => e.key === "Escape" && hide()], ["dragstart", hide], ["scroll", hide]];
    events.forEach(([n, f]) => document.addEventListener(n, f, true));
    return () => { hide(); events.forEach(([n, f]) => document.removeEventListener(n, f, true)); };
  }, []);
  useEffect(() => {
    if (!tip || !box.current) return;
    const a = tip.el.getBoundingClientRect(), t = box.current.getBoundingClientRect();
    setPos({ left: Math.max(6, Math.min(a.left + a.width / 2 - t.width / 2, innerWidth - t.width - 6)), top: a.bottom + t.height + 8 > innerHeight ? a.top - t.height - 6 : a.bottom + 6 });
  }, [tip]);
  return tip ? <div ref={box} role="tooltip" className="tip" style={pos}>{tip.text}</div> : null;
}
