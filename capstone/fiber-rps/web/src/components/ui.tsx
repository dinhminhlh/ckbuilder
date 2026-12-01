import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Move } from "../api";

export const MOVES: Move[] = ["rock", "paper", "scissors"];
export const MOVE_EMOJI: Record<Move, string> = { rock: "✊", paper: "✋", scissors: "✌️" };
export const MOVE_LABEL: Record<Move, string> = { rock: "Rock", paper: "Paper", scissors: "Scissors" };

export const shortHex = (hex: string, head = 8, tail = 6) => (hex.length > head + tail + 3 ? `${hex.slice(0, head)}…${hex.slice(-tail)}` : hex);
export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function Hand({ move, size = "md", className = "" }: { move: Move | null; size?: "sm" | "md" | "lg" | "xl"; className?: string }) {
  return (
    <span className={`hand hand-${size} ${className}`} role="img" aria-label={move ?? "hidden"}>
      {move ? MOVE_EMOJI[move] : "❔"}
    </span>
  );
}

/** A number that counts up to its value when it changes. */
export function CountUp({ value, decimals = 0 }: { value: number; decimals?: number }) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    const start = performance.now();
    const a = from.current;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce || a === value) {
      setShown(value);
      from.current = value;
      return;
    }
    let frame = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / 700);
      const eased = 1 - Math.pow(1 - k, 3);
      setShown(a + (value - a) * eased);
      if (k < 1) frame = requestAnimationFrame(step);
      else from.current = value;
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return <>{shown.toFixed(decimals)}</>;
}

export function CopyButton({ text, label = "Copy", className = "" }: { text: string; label?: string; className?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className={`btn btn-ghost btn-sm ${done ? "is-done" : ""} ${className}`}
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1600);
      }}
    >
      {done ? "✓ Copied" : label}
    </button>
  );
}

export function Card({ children, className = "", glow = false }: { children: ReactNode; className?: string; glow?: boolean }) {
  return <section className={`card ${glow ? "card-glow" : ""} ${className}`}>{children}</section>;
}

export function Spinner({ small = false }: { small?: boolean }) {
  return <span className={`spinner ${small ? "spinner-sm" : ""}`} aria-hidden />;
}

/** A deterministic gradient avatar for an address. */
export function AddressAvatar({ address, size = 28 }: { address: string; size?: number }) {
  let h = 0;
  for (const c of address) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const a = h % 360;
  const b = (a + 90 + ((h >> 8) % 120)) % 360;
  return <span className="avatar" style={{ width: size, height: size, background: `conic-gradient(from ${h % 360}deg, hsl(${a} 85% 60%), hsl(${b} 85% 55%), hsl(${a} 85% 60%))` }} aria-hidden />;
}

/** A circular countdown to `deadline`. */
export function CountdownRing({ deadline, totalMs }: { deadline: string; totalMs: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);
  const left = Math.max(0, Date.parse(deadline) - now);
  const frac = Math.min(1, left / totalMs);
  const r = 26;
  const c = 2 * Math.PI * r;
  const urgent = left < 60_000;
  return (
    <div className={`ring ${urgent ? "ring-urgent" : ""}`} title="Time left to move">
      <svg viewBox="0 0 64 64" width="64" height="64">
        <circle cx="32" cy="32" r={r} className="ring-track" />
        <circle cx="32" cy="32" r={r} className="ring-bar" strokeDasharray={c} strokeDashoffset={c * (1 - frac)} />
      </svg>
      <span className="ring-text">
        {Math.floor(left / 60_000)}:{String(Math.floor((left % 60_000) / 1000)).padStart(2, "0")}
      </span>
    </div>
  );
}
