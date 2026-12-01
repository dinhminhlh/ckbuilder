import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";

/* ------------------------------------------------------------------------------------------------- Toasts */

type ToastKind = "info" | "success" | "error" | "warn";
interface Toast {
  id: number;
  kind: ToastKind;
  title: string;
  body?: string;
  leaving?: boolean;
}

const ToastContext = createContext<(kind: ToastKind, title: string, body?: string) => void>(() => {});
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const next = useRef(1);
  const dismiss = useCallback((id: number) => {
    setToasts((all) => all.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
    setTimeout(() => setToasts((all) => all.filter((t) => t.id !== id)), 280);
  }, []);
  const push = useCallback(
    (kind: ToastKind, title: string, body?: string) => {
      const id = next.current++;
      setToasts((all) => [...all.slice(-3), { id, kind, title, body }]);
      setTimeout(() => dismiss(id), kind === "error" ? 7000 : 4200);
    },
    [dismiss],
  );
  const icon = { info: "ℹ", success: "✓", error: "!", warn: "⚠" };
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.kind} ${t.leaving ? "toast-leave" : ""}`} role={t.kind === "error" ? "alert" : "status"}>
            <span className="toast-icon">{icon[t.kind]}</span>
            <div className="toast-text">
              <strong>{t.title}</strong>
              {t.body && <span>{t.body}</span>}
            </div>
            <button className="toast-close" onClick={() => dismiss(t.id)} aria-label="Dismiss">
              ×
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

/* ----------------------------------------------------------------------------------------------- Confetti */

interface Piece {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  vr: number;
  w: number;
  h: number;
  color: string;
}

const COLORS = ["#7c5cff", "#22d3ee", "#34d399", "#fbbf24", "#f472b6", "#a78bfa"];

/** Fires a burst of confetti over the page each time `fire` changes to a new truthy value. */
export function Confetti({ fire }: { fire: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!fire || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const el = canvas.current!;
    const ctx = el.getContext("2d")!;
    const dpr = window.devicePixelRatio || 1;
    el.width = window.innerWidth * dpr;
    el.height = window.innerHeight * dpr;
    ctx.scale(dpr, dpr);
    const pieces: Piece[] = Array.from({ length: 180 }, (_, i) => {
      const fromLeft = i % 2 === 0;
      return {
        x: fromLeft ? window.innerWidth * 0.2 : window.innerWidth * 0.8,
        y: window.innerHeight * 0.55,
        vx: (fromLeft ? 1 : -1) * (3 + Math.random() * 7),
        vy: -(9 + Math.random() * 9),
        r: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 0.3,
        w: 6 + Math.random() * 6,
        h: 8 + Math.random() * 10,
        color: COLORS[i % COLORS.length],
      };
    });
    let frame = 0;
    const start = performance.now();
    const draw = (t: number) => {
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      const age = (t - start) / 1000;
      for (const p of pieces) {
        p.vy += 0.32;
        p.vx *= 0.99;
        p.x += p.vx;
        p.y += p.vy;
        p.r += p.vr;
        ctx.save();
        ctx.globalAlpha = Math.max(0, 1 - age / 3.2);
        ctx.translate(p.x, p.y);
        ctx.rotate(p.r);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.r * 2)));
        ctx.restore();
      }
      if (age < 3.3) frame = requestAnimationFrame(draw);
      else ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [fire]);
  return <canvas ref={canvas} className="confetti" aria-hidden />;
}
