"use client";
import { FormEvent, useRef, useState } from "react";
import { ArrowRight, Cpu, Eye, EyeOff, LoaderCircle, Lock, Mail, Microchip, Sparkles, User, Zap } from "lucide-react";
import { api } from "./api";
import "./login.css";

type Me = { name: string; email: string };

export default function Login({ onSignedIn }: { onSignedIn: (me: Me) => void }) {
  const [signup, setSignup] = useState(false), [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const sending = useRef(false); // blocks a second submit before React re-renders

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (sending.current) return;
    sending.current = true; setBusy(true); setError("");
    const body = Object.fromEntries(new FormData(e.currentTarget));
    try { onSignedIn(await api<Me>(signup ? "/auth/register" : "/auth/login", "POST", body)); }
    catch (x) { setError((x as Error).message); }
    sending.current = false; setBusy(false);
  };

  return <main className="lg">
    <section className="lg-brand">
      <svg className="lg-arc" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="M82 0 C 58 30, 58 70, 80 100" /></svg>
      <div className="lg-copy">
        <div className="lg-logo"><Cpu aria-hidden="true" /><span>PCB Design<br />Studio</span></div>
        <p className="lg-tag">Design. Simulate. Innovate.</p>
        <p className="lg-text">Your complete PCB design platform powered by KiCad and AI.</p>
        <ul className="lg-features">
          <li><Zap aria-hidden="true" /><b>Fast</b>Design</li>
          <li><Microchip aria-hidden="true" /><b>KiCad</b>Integration</li>
          <li><Sparkles aria-hidden="true" /><b>AI-Powered</b>Assistance</li>
        </ul>
        <p className="lg-foot">Build Better Circuits &bull; Faster</p>
      </div>
      <img className="lg-board" src="/login-board.webp" width={1115} height={830} alt="3D render of an assembled circuit board" />
    </section>

    <section className="lg-card">
      <h1>{signup ? "Create Account" : "Welcome Back"}</h1>
      <p className="lg-sub">{signup ? "Set up your design workspace" : "Sign in to continue to your workspace"}</p>
      <form key={signup ? "up" : "in"} onSubmit={submit}>
        {signup && <label className="lg-field"><User aria-hidden="true" /><input name="name" aria-label="Name" placeholder="Name" autoComplete="name" required maxLength={80} /></label>}
        <label className="lg-field"><Mail aria-hidden="true" /><input name="email" type="email" aria-label="Email Address" placeholder="Email Address" autoComplete="email" required /></label>
        <div className="lg-field"><Lock aria-hidden="true" />
          <input name="password" type={show ? "text" : "password"} aria-label="Password" placeholder="Password" autoComplete={signup ? "new-password" : "current-password"} required minLength={8} maxLength={72} />
          <button type="button" className="lg-eye" aria-label={show ? "Hide password" : "Show password"} aria-pressed={show} onClick={() => setShow(!show)}>{show ? <Eye /> : <EyeOff />}</button>
        </div>
        <label className="lg-check"><input type="checkbox" checked={show} onChange={e => setShow(e.target.checked)} />Show Password</label>
        <p className="lg-error" role="alert">{error}</p>
        <button className="lg-submit" disabled={busy}>
          {busy ? <><LoaderCircle className="lg-spin" aria-hidden="true" />{signup ? "Creating account" : "Signing in"}</> : <>{signup ? "Create account" : "Sign In"}<ArrowRight aria-hidden="true" /></>}
        </button>
      </form>
      <p className="lg-switch">{signup ? "Already have an account?" : "Don't have an account?"}{" "}
        <button type="button" disabled={busy} onClick={() => { setSignup(!signup); setError(""); setShow(false); }}>{signup ? "Sign In" : "Sign Up"}</button></p>
    </section>
  </main>;
}
