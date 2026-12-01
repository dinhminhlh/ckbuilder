import { formatCkb } from "../game/amounts";
import { GAME } from "../game/config";
import { isFinal } from "../game/entry";
import { phaseOf } from "../game/phase";
import { moveFromPreimage } from "../game/rps";
import type { Round } from "../game/store";

/**
 * What the API shows of a round. The preimage (and with it the server's move) appears only once the stake is final, so
 * a player can never read the server's move before playing.
 */
export function roundView(round: Round, preimages: Record<string, string>, game: Pick<typeof GAME, "moveTimeoutMs"> = GAME) {
  const preimage = isFinal(round.stake.status) ? preimages[round.stake.paymentHash] : undefined;
  const heldAt = round.stake.heldAt ? Date.parse(round.stake.heldAt) : undefined;
  return {
    id: round.id,
    createdAt: round.createdAt,
    phase: phaseOf(round),
    stake: {
      status: round.stake.status,
      amountCKB: formatCkb(BigInt(round.stake.amount)),
      paymentHash: round.stake.paymentHash,
      invoice: round.stake.invoice,
      heldAt: round.stake.heldAt ?? null,
      moveDeadline: heldAt !== undefined && !round.playerMove ? new Date(heldAt + game.moveTimeoutMs).toISOString() : null,
      heldTlcExpiresAt: round.stake.heldTlcExpiry ? new Date(Number(round.stake.heldTlcExpiry)).toISOString() : null,
      resolvedAt: round.stake.resolvedAt ?? null,
    },
    playerMove: round.playerMove ?? null,
    playedAt: round.playedAt ?? null,
    playerSignature: round.playerSignature
      ? { address: round.playerSignature.address, signType: round.playerSignature.signType, verifiedAt: round.playerSignature.verifiedAt, message: round.playerSignature.message }
      : null,
    outcome: round.outcome ?? null,
    payouts: round.payouts.map((p) => ({
      status: p.status,
      amountCKB: formatCkb(BigInt(p.amount)),
      feeCKB: p.fee !== undefined ? formatCkb(BigInt(p.fee)) : null,
      paymentHash: p.paymentHash,
      failedError: p.failedError ?? null,
      sentAt: p.sentAt,
      resolvedAt: p.resolvedAt ?? null,
    })),
    reveal: preimage ? { preimage, serverMove: moveFromPreimage(preimage) } : null,
  };
}

export type RoundView = ReturnType<typeof roundView>;
