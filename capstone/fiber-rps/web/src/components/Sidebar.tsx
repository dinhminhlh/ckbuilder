import type { Info, RoundView } from "../api";
import { Card, CountUp, Hand, shortHex } from "./ui";

export function Stats({ rounds, info }: { rounds: RoundView[]; info: Info | null }) {
  const played = rounds.filter((r) => r.outcome && r.phase !== "needs_attention");
  const wins = played.filter((r) => r.outcome === "win").length;
  const losses = played.filter((r) => r.outcome === "lose").length;
  const draws = played.filter((r) => r.outcome === "draw").length;
  const stake = Number(info?.game.stakeCKB ?? 1);
  const prize = Number(info?.game.winningsCKB ?? 1);
  const net = wins * prize - losses * stake;
  const rate = played.length ? (wins / played.length) * 100 : 0;
  return (
    <Card className="stats">
      <h3 className="side-title">Player stats</h3>
      <div className="stat-grid">
        <div className="stat s-win">
          <span className="stat-num">
            <CountUp value={wins} />
          </span>
          <span className="stat-label">wins</span>
        </div>
        <div className="stat s-lose">
          <span className="stat-num">
            <CountUp value={losses} />
          </span>
          <span className="stat-label">losses</span>
        </div>
        <div className="stat s-draw">
          <span className="stat-num">
            <CountUp value={draws} />
          </span>
          <span className="stat-label">draws</span>
        </div>
      </div>
      <div className="stat-line">
        <span>Win rate</span>
        <div className="meter">
          <div className="meter-fill" style={{ width: `${rate}%` }} />
        </div>
        <b>
          <CountUp value={rate} />%
        </b>
      </div>
      <div className="stat-line">
        <span>Net result</span>
        <b className={net > 0 ? "ok" : net < 0 ? "bad" : ""}>
          {net > 0 ? "+" : ""}
          <CountUp value={net} /> CKB
        </b>
      </div>
    </Card>
  );
}

export function Liquidity({ info }: { info: Info | null }) {
  if (!info?.serverNode.online) return null;
  const pay = Number(info.serverNode.spendableCKB);
  const recv = Number(info.serverNode.receivableCKB);
  const total = pay + recv || 1;
  return (
    <Card className="liquidity">
      <h3 className="side-title">Fiber channel</h3>
      <div className="liq-bar">
        <div className="liq-server" style={{ width: `${(pay / total) * 100}%` }} />
        <div className="liq-player" style={{ width: `${(recv / total) * 100}%` }} />
      </div>
      <div className="liq-legend">
        <span>
          <i className="sw sw-server" /> Server <b>{pay.toLocaleString(undefined, { maximumFractionDigits: 2 })}</b> CKB
        </span>
        <span>
          <i className="sw sw-player" /> Player side <b>{recv.toLocaleString(undefined, { maximumFractionDigits: 2 })}</b> CKB
        </span>
      </div>
      <div className="muted tiny">
        {info.serverNode.readyChannels} ready channel · server node {shortHex(info.serverNode.pubkey, 8, 6)}
      </div>
    </Card>
  );
}

export function History({ rounds, currentId, onOpen }: { rounds: RoundView[]; currentId: string | null; onOpen: (id: string) => void }) {
  return (
    <Card className="history">
      <h3 className="side-title">
        Rounds <span className="count">{rounds.length}</span>
      </h3>
      {rounds.length === 0 ? (
        <p className="muted small">No rounds yet. Start one!</p>
      ) : (
        <ul className="hist">
          {rounds.slice(0, 30).map((r, i) => (
            <li key={r.id} style={{ animationDelay: `${Math.min(i, 10) * 35}ms` }}>
              <button className={`hist-row ${currentId === r.id ? "is-current" : ""}`} onClick={() => onOpen(r.id)}>
                <span className="hist-hands">
                  <Hand move={r.playerMove} size="sm" />
                  <span className="hist-vs">vs</span>
                  <Hand move={r.reveal?.serverMove ?? null} size="sm" />
                </span>
                <span className="hist-meta">
                  <span className="hist-time">{new Date(r.createdAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
                  {r.playerSignature && (
                    <span className="hist-signed" title={`Signed by ${r.playerSignature.address}`}>
                      ✍ signed
                    </span>
                  )}
                </span>
                <Outcome round={r} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Outcome({ round }: { round: RoundView }) {
  if (round.phase === "finished") {
    const o = round.outcome!;
    return <span className={`chip chip-${o}`}>{o === "win" ? "Won" : o === "lose" ? "Lost" : "Draw"}</span>;
  }
  const label: Record<string, string> = {
    awaiting_payment: "Unpaid",
    awaiting_move: "Your move",
    resolving: "Settling",
    awaiting_winnings_invoice: "Claim prize",
    paying_winnings: "Paying",
    voided: "Refunded",
    expired: "Expired",
    needs_attention: "Attention",
  };
  const live = ["awaiting_payment", "awaiting_move", "resolving", "awaiting_winnings_invoice", "paying_winnings"].includes(round.phase);
  return <span className={`chip ${live ? "chip-live" : "chip-muted"}`}>{label[round.phase] ?? round.phase}</span>;
}
