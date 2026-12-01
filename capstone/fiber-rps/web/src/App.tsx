import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, type Info, type Move, type RoundView } from "./api";
import { useWallet } from "./hooks/useWallet";
import { Confetti, ToastProvider, useToast } from "./components/effects";
import { History, Liquidity, Stats } from "./components/Sidebar";
import { ChooseMove, Closed, Idle, isOpen, PayStake, Showdown, Stepper, Verify, type Run } from "./components/Stage";
import { TopBar } from "./components/TopBar";
import { errorText } from "./components/ui";

export function App() {
  return (
    <ToastProvider>
      <Game />
    </ToastProvider>
  );
}

function Game() {
  const toast = useToast();
  const wallet = useWallet();
  const [info, setInfo] = useState<Info | null>(null);
  const [apiDown, setApiDown] = useState(false);
  const [rounds, setRounds] = useState<RoundView[]>([]);
  const [current, setCurrent] = useState<RoundView | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  /** The round whose showdown animation should play (just moved in this tab). */
  const [animateId, setAnimateId] = useState<string | null>(null);
  const [confetti, setConfetti] = useState(0);
  const [shake, setShake] = useState(false);
  const lastPhase = useRef<string | null>(null);

  const refreshInfo = useCallback(async () => {
    try {
      setInfo(await api.info());
      setApiDown(false);
    } catch {
      setApiDown(true);
    }
  }, []);
  const refreshRounds = useCallback(async () => {
    try {
      setRounds((await api.rounds()).rounds);
    } catch {
      /* the top bar shows the API is down */
    }
  }, []);

  useEffect(() => {
    void refreshInfo();
    void refreshRounds();
    const linked = new URLSearchParams(window.location.search).get("round");
    if (linked) api.round(linked).then(setCurrent, (e) => toast("error", "Could not open the round", errorText(e)));
    const t = setInterval(() => void refreshInfo(), 10_000);
    return () => clearInterval(t);
  }, [refreshInfo, refreshRounds, toast]);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (current) url.searchParams.set("round", current.id);
    else url.searchParams.delete("round");
    window.history.replaceState(null, "", url);
  }, [current?.id]);

  // Follow an open round: the stake, the sweeper and the winnings move without the page.
  useEffect(() => {
    if (!current || !isOpen(current)) return;
    const t = setInterval(async () => {
      try {
        const next = await api.round(current.id);
        setCurrent((prev) => (prev?.id === next.id ? next : prev));
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 423)) setApiDown(e instanceof ApiError && e.code === "api_unreachable");
      }
    }, 1_500);
    return () => clearInterval(t);
  }, [current]);

  // Announce phase changes once.
  useEffect(() => {
    if (!current) {
      lastPhase.current = null;
      return;
    }
    const key = `${current.id}:${current.phase}`;
    if (lastPhase.current === key) return;
    const prev = lastPhase.current;
    lastPhase.current = key;
    if (!prev || !prev.startsWith(current.id)) return;
    void refreshRounds();
    void refreshInfo();
    if (current.phase === "awaiting_move") toast("success", "Stake held", "Your payment is locked in the channel. Choose your move.");
    if (current.phase === "voided") toast("info", "Stake refunded", "No move in time: the hold invoice was cancelled.");
    if (current.phase === "expired") toast("warn", "Invoice expired", "Nobody paid the stake in time.");
    if (current.phase === "finished" && current.outcome === "win" && prev.endsWith("paying_winnings")) toast("success", "Winnings paid");
  }, [current, refreshRounds, refreshInfo, toast]);

  const run: Run = async (label, work, okMessage) => {
    setBusy(label);
    try {
      const result = await work();
      if (result) setCurrent(result);
      if (okMessage) toast("success", okMessage);
      void refreshRounds();
      void refreshInfo();
      return result;
    } catch (e) {
      toast("error", "Something went wrong", errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const play = async (move: Move, invoice: string | undefined, sign: boolean) => {
    if (!current) return;
    setBusy("move");
    try {
      let signed;
      if (sign) {
        try {
          signed = await wallet.signMove(current.id, current.stake.paymentHash, move);
        } catch (e) {
          toast("warn", "Move not sent", `The wallet did not sign: ${errorText(e)}`);
          return;
        }
      }
      const result = await api.move(current.id, move, invoice, signed);
      setAnimateId(result.id);
      setCurrent(result);
      void refreshRounds();
      void refreshInfo();
    } catch (e) {
      toast("error", "Move refused", errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const currentRef = useRef<RoundView | null>(null);
  currentRef.current = current;
  const onAnimated = useCallback(() => {
    setAnimateId(null);
    const outcome = currentRef.current?.outcome;
    if (outcome === "win") setConfetti(Date.now());
    if (outcome === "lose") {
      setShake(true);
      setTimeout(() => setShake(false), 600);
    }
  }, []);

  const startRound = () => run("new", api.newRound, undefined).then((r) => r && toast("info", "Round created", "The server's move is locked. Pay the stake to play."));

  return (
    <div className="app">
      <div className="bg" aria-hidden>
        <div className="orb o1" />
        <div className="orb o2" />
        <div className="orb o3" />
        <div className="grid-lines" />
      </div>
      <Confetti fire={confetti} />

      <TopBar info={info} apiDown={apiDown} wallet={wallet} />
      <div className="testnet-banner">
        <span>⚠</span> CKB Testnet only — test CKB has no real value. Fiber RPC client from CKBolt (BSL 1.1, test networks only).
      </div>

      <div className="layout">
        <main className={`main-col ${shake ? "screen-shake" : ""}`}>
          <Stepper round={current} />
          <div className="stage-wrap" key={current ? `${current.id}-${stageKey(current)}` : "idle"}>
            {!current && <Idle info={info} busy={busy} onStart={startRound} walletConnected={wallet.connected} onConnect={wallet.open} />}
            {current?.phase === "awaiting_payment" && <PayStake round={current} info={info} busy={busy} run={run} />}
            {current?.phase === "awaiting_move" && <ChooseMove round={current} info={info} busy={busy} wallet={wallet} onPlay={play} />}
            {current?.playerMove && current.outcome && (
              <Showdown round={current} info={info} busy={busy} run={run} animate={animateId === current.id} onAnimated={onAnimated} />
            )}
            {current && !current.playerMove && ["voided", "expired", "needs_attention"].includes(current.phase) && <Closed round={current} />}
          </div>
          {current?.reveal && animateId !== current.id && <Verify round={current} />}
          {current && !isOpen(current) && animateId !== current.id && (
            <div className="again fade-up">
              <button className="btn btn-primary btn-lg btn-shine" disabled={busy !== null || !info?.serverNode.online} onClick={startRound}>
                ↻ Play again
              </button>
              <button className="btn btn-ghost btn-lg" onClick={() => setCurrent(null)}>
                Back to lobby
              </button>
            </div>
          )}
        </main>

        <aside className="side-col">
          <Stats rounds={rounds} info={info} />
          <Liquidity info={info} />
          <History rounds={rounds} currentId={current?.id ?? null} onOpen={(id) => run("open", () => api.round(id))} />
        </aside>
      </div>

      <footer className="footer">
        Fiber RPS · CKB Testnet · hold-invoice commit-reveal ·{" "}
        <a href="https://github.com/Tech-Expansion/CKBolt" target="_blank" rel="noreferrer">
          CKBolt
        </a>{" "}
        RPC client
      </footer>
    </div>
  );
}

/** Stages that share a component keep one key, so polling does not replay the entrance animation. */
function stageKey(r: RoundView): string {
  if (r.playerMove) return "showdown";
  return r.phase;
}
