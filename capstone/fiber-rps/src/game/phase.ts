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
  | "needs_attention"; // the held TLC disappeared before the round was settled: an operator must look

export function phaseOf(round: Round): Phase {
  const stake = round.stake.status;
  if (stake === "tlc_missing") return "needs_attention";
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

/** Winnings the server may still have to pay for this round. */
export const mayOweWinnings = (round: Round): boolean => {
  const phase = phaseOf(round);
  if (isClosed(phase) || phase === "needs_attention") return false;
  return round.outcome === undefined || round.outcome === "win";
};
