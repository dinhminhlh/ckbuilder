import { isFinal } from "./entry";
import type { Round } from "./store";

/**
 * Where a round stands, from the player's point of view. Derived from the saved round only (pure), so the API, the UI
 * and the sweeper agree on it.
 */
export type Phase =
  | "awaiting_payment" // stake invoice not paid yet
  | "awaiting_move" // stake held, the player may move
  | "resolving" // played; the stake is not settled or refunded yet
  | "awaiting_winnings_invoice" // won, stake refunded, the player has not given an invoice that could be paid
  | "paying_winnings" // winnings sent, result not known yet
  | "finished" // lost, drew, or won and was paid
  | "voided" // no move: stake refunded
  | "expired" // nobody paid the stake in time
  | "needs_attention"; // the held TLC disappeared before a move or before a lost stake was settled

export function phaseOf(round: Round): Phase {
  const stake = round.stake.status;
  // A won or drawn stake goes back anyway, so a vanished TLC does not stop the round: the refund can still complete.
  if (stake === "tlc_missing") return round.outcome === "win" || round.outcome === "draw" ? "resolving" : "needs_attention";
  if (!round.playerMove) {
    if (stake === "awaiting_payment") return "awaiting_payment";
    if (stake === "held" || stake === "held_expiring") return "awaiting_move";
    // Cancelled without ever being held: nobody paid, so it expired rather than being refunded.
    if (stake === "expired" || (stake === "refunded" && !round.stake.heldAt)) return "expired";
    return "voided";
  }
  if (!isFinal(stake)) return "resolving";
  if (round.outcome !== "win") return "finished";
  const last = round.payouts.at(-1);
  if (last?.status === "paid") return "finished";
  if (last && (last.status === "sending" || last.status === "unknown")) return "paying_winnings";
  return "awaiting_winnings_invoice";
}

/** No further action, by anyone, can change the round. */
export const isClosed = (phase: Phase): boolean => phase === "finished" || phase === "voided" || phase === "expired";

/**
 * Counts toward the open-round limit: the stake is not decided yet. A won round waiting for the player's invoice does
 * not count, or players who never claim would block the game; its winnings stay reserved by `mayOweWinnings`.
 */
export const occupiesSlot = (phase: Phase): boolean => phase === "awaiting_payment" || phase === "awaiting_move" || phase === "resolving";

/** Winnings the server may still have to pay for this round. */
export const mayOweWinnings = (round: Round): boolean => {
  const phase = phaseOf(round);
  if (isClosed(phase) || phase === "needs_attention") return false;
  return round.outcome === undefined || round.outcome === "win";
};
