/** The game API as the browser sees it. Types mirror src/server/view.ts and src/server/api.ts. */

export type Move = "rock" | "paper" | "scissors";
export type Outcome = "win" | "lose" | "draw";
export type Phase =
  | "awaiting_payment"
  | "awaiting_move"
  | "resolving"
  | "awaiting_winnings_invoice"
  | "paying_winnings"
  | "finished"
  | "voided"
  | "expired"
  | "needs_attention";

export interface RoundView {
  id: string;
  createdAt: string;
  phase: Phase;
  stake: {
    status: string;
    amountCKB: string;
    paymentHash: string;
    invoice: string;
    heldAt: string | null;
    moveDeadline: string | null;
    heldTlcExpiresAt: string | null;
    resolvedAt: string | null;
  };
  playerMove: Move | null;
  playedAt: string | null;
  playerSignature: { address: string; signType: string; verifiedAt: string; message: string } | null;
  outcome: Outcome | null;
  payouts: { status: string; amountCKB: string; feeCKB: string | null; paymentHash: string; failedError: string | null; sentAt: string; resolvedAt: string | null }[];
  reveal: { preimage: string; serverMove: Move } | null;
  resolveError?: string | null;
}

export interface Info {
  game: {
    network: string;
    currency: string;
    fiberVersion: string;
    stakeCKB: string;
    winningsCKB: string;
    moveTimeoutSeconds: number;
    maxOpenRounds: number;
    demoPlayer: boolean;
  };
  serverNode: { online: true; pubkey: string; readyChannels: number; spendableCKB: string; receivableCKB: string } | { online: false; error: string };
}

/** A move signed with a CKB wallet: the API verifies it against the round, the commitment and the move. */
export interface SignedMove {
  address: string;
  signature: { signature: string; identity: string; signType: string };
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: method === "POST" ? { "content-type": "application/json" } : {},
      body: method === "POST" ? JSON.stringify(body ?? {}) : undefined,
    });
  } catch {
    throw new ApiError(0, "api_unreachable", "The game API is not reachable. Is `npm run api` running?");
  }
  const data = (await res.json().catch(() => ({}))) as T & { error?: string; code?: string };
  if (!res.ok) throw new ApiError(res.status, data.code ?? "error", data.error ?? `HTTP ${res.status}`);
  return data;
}

export const api = {
  info: () => call<Info>("GET", "/api/info"),
  rounds: () => call<{ rounds: RoundView[] }>("GET", "/api/rounds"),
  newRound: () => call<RoundView>("POST", "/api/rounds"),
  round: (id: string) => call<RoundView>("GET", `/api/rounds/${id}`),
  move: (id: string, move: Move, winningsInvoice?: string, wallet?: SignedMove) => call<RoundView>("POST", `/api/rounds/${id}/move`, { move, winningsInvoice, wallet }),
  winnings: (id: string, invoice: string) => call<RoundView>("POST", `/api/rounds/${id}/winnings`, { invoice }),
  recheck: (id: string) => call<RoundView>("POST", `/api/rounds/${id}/recheck`),
  demoPay: (id: string) => call<{ paymentHash: string; status: string }>("POST", `/api/demo/rounds/${id}/pay`),
  demoWinningsInvoice: (id: string) => call<{ invoice: string }>("POST", `/api/demo/rounds/${id}/winnings-invoice`),
};

/** The player's own check of a reveal, done in the browser: sha256(preimage) must equal the payment hash. */
export async function checkReveal(paymentHash: string, preimage: string): Promise<{ computedHash: string; matches: boolean; move: Move | null }> {
  const hex = preimage.replace(/^0x/, "");
  if (!/^[0-9a-f]{64}$/i.test(hex)) return { computedHash: "", matches: false, move: null };
  const bytes = new Uint8Array(hex.match(/../g)!.map((b) => parseInt(b, 16)));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const computedHash = `0x${Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("")}`;
  const move = ({ 1: "rock", 2: "paper", 3: "scissors" } as const)[bytes[0] as 1 | 2 | 3] ?? null;
  return { computedHash, matches: computedHash === paymentHash.toLowerCase(), move };
}
