import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { api, checkReveal, type Info, type Move, type RoundView } from "../api";
import type { WalletState } from "../hooks/useWallet";
import { useToast } from "./effects";
import { Card, CopyButton, CountdownRing, errorText, Hand, MOVE_EMOJI, MOVE_LABEL, MOVES, shortHex, Spinner } from "./ui";

export type Run = (label: string, work: () => Promise<RoundView | void>, okMessage?: string) => Promise<RoundView | void>;

const OPEN = new Set(["awaiting_payment", "awaiting_move", "resolving", "awaiting_winnings_invoice", "paying_winnings"]);
export const isOpen = (r: RoundView) => OPEN.has(r.phase);

/* ------------------------------------------------------------------------------------------------ Stepper */

const STEPS = ["Commit", "Stake", "Move", "Result", "Verify"];

function stepOf(round: RoundView | null): number {
  if (!round) return 0;
  if (round.phase === "awaiting_payment") return 1;
  if (round.phase === "awaiting_move") return 2;
  if (!round.reveal || OPEN.has(round.phase)) return 3;
  return 4;
}

export function Stepper({ round }: { round: RoundView | null }) {
  const step = stepOf(round);
  return (
    <ol className="stepper" aria-label="Round progress">
      <div className="stepper-bar" style={{ width: `${(step / (STEPS.length - 1)) * 100}%` }} />
      {STEPS.map((label, i) => (
        <li key={label} className={i < step ? "done" : i === step ? "now" : ""}>
          <span className="stepper-dot">{i < step ? "✓" : i + 1}</span>
          <span className="stepper-label">{label}</span>
        </li>
      ))}
    </ol>
  );
}

/* --------------------------------------------------------------------------------------------------- Idle */

export function Idle({ info, busy, onStart, walletConnected, onConnect }: { info: Info | null; busy: string | null; onStart: () => void; walletConnected: boolean; onConnect: () => void }) {
  const online = info?.serverNode.online === true;
  return (
    <Card className="stage idle" glow>
      <div className="hero-hands" aria-hidden>
        <Hand move="rock" size="xl" className="float f1" />
        <Hand move="paper" size="xl" className="float f2" />
        <Hand move="scissors" size="xl" className="float f3" />
      </div>
      <h1 className="hero-title">
        Play rock-paper-scissors.
        <br />
        <span className="grad-text">The server can't cheat.</span>
      </h1>
      <p className="hero-sub">
        The server locks its move inside a Fiber hold invoice before you choose. Your stake stays held in the payment channel until
        the round is decided, and your browser verifies the server's move afterwards.
      </p>
      <div className="hero-facts">
        <div>
          <strong>{info?.game.stakeCKB ?? "1"} CKB</strong>
          <span>stake</span>
        </div>
        <div>
          <strong>+{info?.game.winningsCKB ?? "1"} CKB</strong>
          <span>if you win</span>
        </div>
        <div>
          <strong>~2 s</strong>
          <span>per payment, off-chain</span>
        </div>
      </div>
      <div className="hero-actions">
        <button className="btn btn-primary btn-lg btn-shine" disabled={!online || busy !== null} onClick={onStart}>
          {busy === "new" ? <Spinner small /> : "▶"} Start a round
        </button>
        {!walletConnected && (
          <button className="btn btn-ghost btn-lg" onClick={onConnect}>
            ◈ Connect wallet to sign moves
          </button>
        )}
      </div>
      {!online && <p className="note note-warn">The game server's Fiber node must be online to start a round.</p>}
      <ol className="how">
        <li>
          <b>Commit.</b> The server hides its move in a secret; you see only its SHA-256 hash.
        </li>
        <li>
          <b>Stake.</b> You pay the hold invoice; the payment is locked, not yet the server's.
        </li>
        <li>
          <b>Move.</b> Choose. With a wallet connected, you sign it.
        </li>
        <li>
          <b>Settle.</b> Lose: the server takes the stake. Draw: it comes back. Win: it comes back with winnings.
        </li>
        <li>
          <b>Verify.</b> The secret is revealed and checked against the hash in your browser.
        </li>
      </ol>
    </Card>
  );
}

/* ---------------------------------------------------------------------------------------------- Commit */

function Commitment({ round }: { round: RoundView }) {
  return (
    <div className="commit">
      <div className="commit-head">
        <span className="lock" aria-hidden>
          🔒
        </span>
        <div>
          <div className="commit-title">Server's move is locked</div>
          <div className="muted tiny">Commitment = SHA-256(secret). The secret's first byte is the server's move.</div>
        </div>
        <CopyButton text={round.stake.paymentHash} label="Copy" className="ml-auto" />
      </div>
      <code className="mono hash typewriter" key={round.stake.paymentHash}>
        {round.stake.paymentHash}
      </code>
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------ Stake */

export function PayStake({ round, info, busy, run }: { round: RoundView; info: Info | null; busy: string | null; run: Run }) {
  const [qr, setQr] = useState("");
  useEffect(() => {
    QRCode.toDataURL(round.stake.invoice, { margin: 1, width: 240, errorCorrectionLevel: "L", color: { dark: "#0b1020", light: "#ffffff" } }).then(setQr, () => setQr(""));
  }, [round.stake.invoice]);
  return (
    <Card className="stage" glow>
      <StageHead round={round} title={`Pay the ${round.stake.amountCKB} CKB stake`} />
      <Commitment round={round} />
      <div className="pay">
        <div className="qr">
          {qr ? <img src={qr} alt="Stake invoice QR code" width={240} height={240} /> : <div className="qr-skeleton" />}
          <div className="qr-beam" aria-hidden />
        </div>
        <div className="pay-side">
          <p>
            Pay this <b>hold invoice</b> from your Fiber node. The payment is locked in the channel until the round is decided; it only
            reaches the server if you lose.
          </p>
          <textarea className="mono invoice" readOnly value={round.stake.invoice} rows={4} onFocus={(e) => e.currentTarget.select()} />
          <div className="row">
            <CopyButton text={round.stake.invoice} label="Copy invoice" />
            {info?.game.demoPlayer && (
              <button className="btn btn-primary" disabled={busy !== null} onClick={() => run("pay", async () => void (await api.demoPay(round.id)), "Stake sent from the demo player node")}>
                {busy === "pay" ? <Spinner small /> : "⚡"} Pay with lab demo node
              </button>
            )}
          </div>
          <div className="waiting">
            <span className="radar" aria-hidden />
            Waiting for your payment… this page updates by itself.
          </div>
        </div>
      </div>
    </Card>
  );
}

/* ------------------------------------------------------------------------------------------------- Move */

export function ChooseMove({ round, info, busy, wallet, onPlay }: { round: RoundView; info: Info | null; busy: string | null; wallet: WalletState; onPlay: (move: Move, invoice: string | undefined, sign: boolean) => void }) {
  const [hover, setHover] = useState<Move | null>(null);
  const [invoice, setInvoice] = useState("");
  const [sign, setSign] = useState(true);
  const signing = wallet.connected && sign;
  return (
    <Card className="stage" glow>
      <StageHead round={round} title="Your stake is held. Choose your move." right={round.stake.moveDeadline && <CountdownRing deadline={round.stake.moveDeadline} totalMs={(info?.game.moveTimeoutSeconds ?? 600) * 1000} />} />
      <Commitment round={round} />
      <div className="moves">
        {MOVES.map((m) => (
          <button
            key={m}
            className={`move-card move-${m} ${hover && hover !== m ? "dim" : ""}`}
            disabled={busy !== null}
            onMouseEnter={() => setHover(m)}
            onMouseLeave={() => setHover(null)}
            onFocus={() => setHover(m)}
            onBlur={() => setHover(null)}
            onClick={() => onPlay(m, invoice.trim() || undefined, signing)}
          >
            <span className="move-glow" aria-hidden />
            <span className="move-emoji">{MOVE_EMOJI[m]}</span>
            <span className="move-name">{MOVE_LABEL[m]}</span>
            <span className="move-beats">beats {MOVE_LABEL[m === "rock" ? "scissors" : m === "paper" ? "rock" : "paper"]}</span>
          </button>
        ))}
      </div>
      <div className="sign-row">
        {wallet.connected ? (
          <label className="switch">
            <input type="checkbox" checked={sign} onChange={(e) => setSign(e.target.checked)} />
            <span className="switch-track" />
            <span>
              Sign my move with <b>{wallet.name ?? "my wallet"}</b> <span className="muted">({shortHex(wallet.address ?? "", 7, 5)})</span>
            </span>
          </label>
        ) : (
          <span className="muted small">
            <button className="link" onClick={wallet.open}>
              Connect a CKB wallet
            </button>{" "}
            to sign your move, so the server cannot change it.
          </span>
        )}
      </div>
      <details className="details">
        <summary>Optional: give your winnings invoice now</summary>
        <p className="muted small">An invoice for exactly {info?.game.winningsCKB ?? "1"} CKB from your Fiber node. If you win it is paid at once; you can also give it after winning.</p>
        <textarea className="mono" rows={3} value={invoice} onChange={(e) => setInvoice(e.target.value)} placeholder="fibt1…" />
      </details>
      {busy === "move" && (
        <div className="overlay-busy">
          <Spinner /> {signing ? "Waiting for your wallet signature…" : "Sending your move…"}
        </div>
      )}
    </Card>
  );
}

/* --------------------------------------------------------------------------------------------- Showdown */

/** "Rock… paper… scissors…" before the result, only right after the player moved. */
export function Showdown({ round, info, busy, run, animate, onAnimated }: { round: RoundView; info: Info | null; busy: string | null; run: Run; animate: boolean; onAnimated: () => void }) {
  const [phase, setPhase] = useState<"shake" | "done">(animate ? "shake" : "done");
  const [chant, setChant] = useState(0);
  useEffect(() => {
    if (!animate) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) {
      setPhase("done");
      onAnimated();
      return;
    }
    const t1 = setTimeout(() => setChant(1), 600);
    const t2 = setTimeout(() => setChant(2), 1200);
    const t3 = setTimeout(() => {
      setPhase("done");
      onAnimated();
    }, 1800);
    return () => [t1, t2, t3].forEach(clearTimeout);
  }, [animate, onAnimated]);

  const outcome = round.outcome!;
  const server = round.reveal?.serverMove ?? null;
  const payout = round.payouts.at(-1);
  const done = phase === "done";
  const title = { win: "You win!", lose: "You lose", draw: "It's a draw" }[outcome];
  const money = {
    lose: `The server settled the hold invoice and kept your ${round.stake.amountCKB} CKB stake.`,
    draw: "The server cancelled the hold invoice. Your stake is back in your channel balance.",
    win: `Your stake is back, and the server pays you ${info?.game.winningsCKB ?? "1"} CKB.`,
  }[outcome];

  return (
    <Card className={`stage showdown ${done ? `is-${outcome}` : ""}`} glow>
      <StageHead round={round} title={done ? title : "Rock… Paper… Scissors…"} />
      <div className={`arena ${done ? "arena-done" : "arena-shake"}`}>
        <div className="side side-you">
          <div className="side-label">You</div>
          <div className={`fist ${done ? "flip-in" : "shake-l"}`}>{done ? <Hand move={round.playerMove} size="xl" /> : <Hand move="rock" size="xl" />}</div>
          <div className="side-move">{done ? MOVE_LABEL[round.playerMove!] : " "}</div>
        </div>
        <div className="vs">{done ? <span className={`badge-outcome b-${outcome}`}>{outcome === "win" ? "WIN" : outcome === "lose" ? "LOSE" : "DRAW"}</span> : <span className="chant">{["Rock", "Paper", "Scissors"][chant]}…</span>}</div>
        <div className="side side-server">
          <div className="side-label">Server</div>
          <div className={`fist mirror ${done ? "flip-in delay" : "shake-r"}`}>{done ? <Hand move={server} size="xl" /> : <Hand move="rock" size="xl" />}</div>
          <div className="side-move">{done ? (server ? MOVE_LABEL[server] : "revealed when final") : " "}</div>
        </div>
      </div>

      {done && (
        <div className="result-body fade-up">
          <p className={`money money-${outcome}`}>
            <span className="money-amount">{outcome === "win" ? `+${info?.game.winningsCKB ?? "1"}` : outcome === "lose" ? `−${round.stake.amountCKB}` : "±0"} CKB</span>
            <span>{money}</span>
          </p>
          {round.playerSignature && (
            <div className="signed">
              <span className="signed-icon">✍</span>
              Move signed by <code className="mono">{shortHex(round.playerSignature.address, 9, 6)}</code>
              <span className="muted">({round.playerSignature.signType}, verified by the server)</span>
            </div>
          )}
          {round.phase === "resolving" && (
            <div className="note">
              <Spinner small /> Finishing the stake…{round.resolveError && <span className="muted"> ({round.resolveError}; the server retries by itself)</span>}
            </div>
          )}
          {round.phase === "needs_attention" && <div className="note note-warn">The held stake disappeared before it could be settled. The operator will check this round.</div>}
          {round.phase === "awaiting_winnings_invoice" && <ClaimWinnings round={round} info={info} busy={busy} run={run} />}
          {round.phase === "paying_winnings" && (
            <div className="note">
              <Spinner small /> Winnings sent, waiting for the result…{" "}
              <button className="link" onClick={() => run("recheck", () => api.recheck(round.id))}>
                check now
              </button>
            </div>
          )}
          {payout?.status === "paid" && (
            <div className="paid pop">
              <span className="paid-icon">⚡</span>
              <div>
                <strong>Winnings paid: {payout.amountCKB} CKB</strong>
                <div className="muted tiny">
                  fee {payout.feeCKB ?? "0"} CKB · payment {shortHex(payout.paymentHash)}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

function ClaimWinnings({ round, info, busy, run }: { round: RoundView; info: Info | null; busy: string | null; run: Run }) {
  const [invoice, setInvoice] = useState("");
  const failed = round.payouts.at(-1)?.status === "failed" ? round.payouts.at(-1) : undefined;
  return (
    <div className="claim">
      <div className="claim-title">🏆 Claim your {info?.game.winningsCKB ?? "1"} CKB</div>
      <p className="muted small">Paste an invoice for exactly {info?.game.winningsCKB ?? "1"} CKB from your Fiber node.</p>
      {failed && <div className="note note-warn">The last payment failed ({failed.failedError}). Send a new invoice.</div>}
      <textarea className="mono" rows={3} value={invoice} onChange={(e) => setInvoice(e.target.value)} placeholder="fibt1…" />
      <div className="row">
        <button className="btn btn-primary btn-shine" disabled={busy !== null || !invoice.trim()} onClick={() => run("claim", () => api.winnings(round.id, invoice.trim()), "Winnings paid")}>
          {busy === "claim" ? <Spinner small /> : "⚡"} Claim winnings
        </button>
        {info?.game.demoPlayer && (
          <button
            className="btn btn-ghost"
            disabled={busy !== null}
            onClick={() =>
              run(
                "claim",
                async () => {
                  const { invoice: demo } = await api.demoWinningsInvoice(round.id);
                  return api.winnings(round.id, demo);
                },
                "Winnings paid to the demo player node",
              )
            }
          >
            Claim with lab demo node
          </button>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------ Verify */

export function Verify({ round }: { round: RoundView }) {
  const [check, setCheck] = useState<Awaited<ReturnType<typeof checkReveal>> | null>(null);
  const toast = useToast();
  useEffect(() => {
    if (!round.reveal) return;
    checkReveal(round.stake.paymentHash, round.reveal.preimage).then(setCheck, (e) => toast("error", "Could not check the reveal", errorText(e)));
  }, [round.reveal, round.stake.paymentHash, toast]);
  if (!round.reveal) return null;
  const pre = round.reveal.preimage;
  return (
    <Card className="verify fade-up">
      <div className="verify-head">
        <h3>Verify the server played fair</h3>
        {check && <span className={`stamp ${check.matches ? "stamp-ok" : "stamp-bad"}`}>{check.matches ? "✓ VERIFIED" : "✗ MISMATCH"}</span>}
      </div>
      <div className="vrow">
        <span className="vlabel">Revealed secret</span>
        <code className="mono hash">
          <span className="byte0" title="Byte 0: the server's move">
            {pre.slice(0, 4)}
          </span>
          {pre.slice(4)}
        </code>
      </div>
      <div className="vrow">
        <span className="vlabel">SHA-256 in your browser</span>
        <code className="mono hash">{check ? <HashCompare a={check.computedHash} b={round.stake.paymentHash} /> : "…"}</code>
      </div>
      <div className="vrow">
        <span className="vlabel">Commitment before your move</span>
        <code className="mono hash">{round.stake.paymentHash}</code>
      </div>
      {check && (
        <p className={check.matches ? "ok" : "bad"}>
          {check.matches ? (
            <>
              The hashes match. Byte 0 is <code className="mono">{pre.slice(2, 4)}</code> = <b>{check.move}</b> {check.move && MOVE_EMOJI[check.move]}: the server's move
              was fixed before you played.
            </>
          ) : (
            "The hashes do not match: this reveal is not the committed secret."
          )}
        </p>
      )}
    </Card>
  );
}

/** Characters appear one by one, each green where it matches the commitment. */
function HashCompare({ a, b }: { a: string; b: string }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return setN(a.length);
    setN(0);
    const t = setInterval(() => setN((k) => (k >= a.length ? (clearInterval(t), k) : k + 2)), 12);
    return () => clearInterval(t);
  }, [a]);
  return (
    <>
      {a
        .slice(0, n)
        .split("")
        .map((c, i) => (
          <span key={i} className={c === b[i] ? "hc-ok" : "hc-bad"}>
            {c}
          </span>
        ))}
    </>
  );
}

/* -------------------------------------------------------------------------------------------------- Misc */

function StageHead({ round, title, right }: { round: RoundView; title: string; right?: React.ReactNode }) {
  return (
    <div className="stage-head">
      <div>
        <div className="eyebrow">
          Round <code className="mono">{round.id.replace("round-", "")}</code>
        </div>
        <h2 key={title} className="stage-title fade-up">
          {title}
        </h2>
      </div>
      {right}
    </div>
  );
}

export function Closed({ round }: { round: RoundView }) {
  const text =
    round.phase === "voided"
      ? { icon: "↩", title: "Stake refunded", body: "No move was played in time, so the hold invoice was cancelled and the stake went back." }
      : round.phase === "expired"
        ? { icon: "⌛", title: "Invoice expired", body: "Nobody paid the stake in time. Nothing moved." }
        : { icon: "⚠", title: "Needs attention", body: "The held stake disappeared before a move. The operator will check this round." };
  return (
    <Card className="stage closed">
      <StageHead round={round} title={text.title} />
      <div className="closed-icon">{text.icon}</div>
      <p className="muted">{text.body}</p>
    </Card>
  );
}
