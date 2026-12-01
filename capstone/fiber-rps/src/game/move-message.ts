/**
 * The text a player signs with a CKB wallet to commit to a move. Shared by the server (src/game/wallet.ts) and the
 * browser (web/src), so both build exactly the same message. No imports: the web build includes this file directly.
 */
export type MoveName = "rock" | "paper" | "scissors";

export function moveMessage(roundId: string, paymentHash: string, move: MoveName): string {
  return ["Fiber RPS move", `round: ${roundId}`, `commitment: ${paymentHash}`, `move: ${move}`, "network: CKB Testnet"].join("\n");
}
