import { useCallback, useEffect, useState } from "react";
import { ccc } from "@ckb-ccc/connector-react";
import { moveMessage } from "../../../src/game/move-message";
import type { Move, SignedMove } from "../api";

export interface WalletState {
  connected: boolean;
  name: string | null;
  icon: string | null;
  address: string | null;
  balanceCKB: string | null;
  testnet: boolean;
  open: () => void;
  disconnect: () => void;
  refresh: () => void;
  /** Signs the move message for a round. Rejects if the user cancels in the wallet. */
  signMove: (roundId: string, paymentHash: string, move: Move) => Promise<SignedMove>;
}

/** The connected CKB wallet (through CCC), on CKB Testnet. */
export function useWallet(): WalletState {
  const { open, disconnect, wallet } = ccc.useCcc();
  const signer = ccc.useSigner();
  const [address, setAddress] = useState<string | null>(null);
  const [balanceCKB, setBalance] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let live = true;
    if (!signer) {
      setAddress(null);
      setBalance(null);
      return;
    }
    (async () => {
      try {
        const addr = await signer.getRecommendedAddress();
        if (live) setAddress(addr);
        const balance = await signer.getBalance();
        if (live) setBalance(ccc.fixedPointToString(balance));
      } catch {
        if (live) setBalance(null);
      }
    })();
    return () => {
      live = false;
    };
  }, [signer, tick]);

  const signMove = useCallback(
    async (roundId: string, paymentHash: string, move: Move): Promise<SignedMove> => {
      if (!signer || !address) throw new Error("Connect a wallet first.");
      const signature = await signer.signMessage(moveMessage(roundId, paymentHash, move));
      return { address, signature: { signature: signature.signature, identity: signature.identity, signType: signature.signType } };
    },
    [signer, address],
  );

  return {
    connected: signer !== undefined && address !== null,
    name: wallet?.name ?? null,
    icon: wallet?.icon ?? null,
    address,
    balanceCKB,
    testnet: address ? address.startsWith("ckt1") : true,
    open,
    disconnect,
    refresh: () => setTick((t) => t + 1),
    signMove,
  };
}
