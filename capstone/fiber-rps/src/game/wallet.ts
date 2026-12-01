import { ccc } from "@ckb-ccc/core";
import { z } from "zod";
import { moveMessage } from "./move-message";
import type { Move } from "./rps";

export { moveMessage };

/**
 * A player may sign their move with a CKB wallet (through CCC: JoyID, MetaMask, UniSat, OKX, ...). The signed text
 * names the round, the server's commitment and the move, so:
 * - the server cannot claim the player chose another move;
 * - a signature for one round cannot be replayed on another.
 * The wallet does not pay: stakes and winnings still go over Fiber.
 */

export const signedMoveSchema = z.object({
  address: z.string().regex(/^ckt1[02-9ac-hj-np-z]{20,1000}$/, "a CKB Testnet address (ckt1...)"),
  signature: z.object({
    signature: z.string().min(1).max(4000),
    identity: z.string().min(1).max(4000),
    signType: z.enum(["BtcEcdsa", "EvmPersonal", "JoyId", "NostrEvent", "CkbSecp256k1", "DogeEcdsa"]),
  }),
});

export type SignedMoveInput = z.infer<typeof signedMoveSchema>;

export interface PlayerSignature {
  /** As the wallet reported it. The signature proves control of `identity`, which is what the wallet signs with. */
  address: string;
  signType: string;
  identity: string;
  signature: string;
  message: string;
  verifiedAt: string;
}

/** Checks the signature against the message the server builds itself. Throws when it does not verify. */
export async function verifySignedMove(input: SignedMoveInput, roundId: string, paymentHash: string, move: Move, now = new Date()): Promise<PlayerSignature> {
  const message = moveMessage(roundId, paymentHash, move);
  let valid = false;
  try {
    valid = await ccc.Signer.verifyMessage(message, input.signature as ccc.Signature);
  } catch {
    valid = false;
  }
  if (!valid) throw new Error("The wallet signature does not match this round and move.");
  return { address: input.address, ...input.signature, message, verifiedAt: now.toISOString() };
}
