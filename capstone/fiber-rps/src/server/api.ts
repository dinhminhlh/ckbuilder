import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { Arena, ArenaError } from "../game/arena";
import { formatCkb, fromHex } from "../game/amounts";
import { FIBER_VERSION, GAME, TESTNET_CURRENCY } from "../game/config";
import { isClosed, phaseOf } from "../game/phase";
import type { DemoPlayer } from "../game/player";
import { MOVES } from "../game/rps";
import type { ArenaState } from "../game/store";
import { FIBER_CHANNEL_READY_STATE, FIBER_RPC_METHOD } from "../vendor/ckbolt/fiber-rpc.constants";
import { FiberRpcError, FiberRpcTransportError } from "../vendor/ckbolt/fiber-rpc.errors";
import type { FiberRpc } from "../vendor/ckbolt/fiber-rpc.schemas";
import { signedMoveSchema, verifySignedMove } from "../game/wallet";
import { roundView } from "./view";

export interface ApiDeps {
  arena: Arena;
  server: FiberRpc;
  load(): ArenaState;
  /** The lab's demo player node; when absent, the demo endpoints answer 404. */
  demoPlayer?: DemoPlayer;
  /** Runs one write at a time; the CLI lock goes here in production. */
  exclusive?: <T>(work: () => Promise<T>) => Promise<T>;
  /** Host headers accepted (DNS-rebinding guard). */
  allowedHosts: string[];
  log?: (event: Record<string, unknown>) => void;
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const moveBody = z.object({ move: z.enum(MOVES), winningsInvoice: z.string().min(1).max(2000).optional(), wallet: signedMoveSchema.optional() });
const invoiceBody = z.object({ invoice: z.string().min(1).max(2000) });

/** Serialises async work: one game write at a time, in arrival order. */
export function serialQueue() {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(work: () => Promise<T>): Promise<T> => {
    const run = tail.then(work, work);
    tail = run.catch(() => undefined);
    return run;
  };
}

/**
 * The game API. Every route returns JSON. Writes are serialised and only accepted with a JSON body from an allowed
 * Host, so a web page on another site cannot drive the game (a cross-site JSON POST needs a preflight this API never
 * grants, and a rebinding DNS name fails the Host check).
 */
export function createApi(deps: ApiDeps) {
  const queue = serialQueue();
  const exclusive = deps.exclusive ?? (<T>(work: () => Promise<T>) => work());
  const write = <T>(work: () => Promise<T>) => queue(() => exclusive(work));
  const log = deps.log ?? (() => {});
  const view = (id: string) => roundView(deps.arena.round(id), deps.load().preimages);

  const routes: { method: string; path: RegExp; handle: (m: RegExpMatchArray, body: unknown) => Promise<unknown> }[] = [
    { method: "GET", path: /^\/api\/info$/, handle: () => info() },
    {
      method: "GET",
      path: /^\/api\/rounds$/,
      handle: async () => {
        const state = deps.load();
        return { rounds: state.rounds.map((r) => roundView(r, state.preimages)).reverse() };
      },
    },
    {
      method: "POST",
      path: /^\/api\/rounds$/,
      handle: () =>
        write(async () => {
          const round = await deps.arena.createRound();
          log({ event: "round_created", roundId: round.id, paymentHash: round.stake.paymentHash });
          return view(round.id);
        }),
    },
    {
      method: "GET",
      path: /^\/api\/rounds\/([\w-]+)$/,
      handle: ([, id]) =>
        write(async () => {
          if (!isClosed(phaseOf(deps.arena.round(id)))) await deps.arena.refreshStake(id);
          return view(id);
        }),
    },
    {
      method: "POST",
      path: /^\/api\/rounds\/([\w-]+)\/move$/,
      handle: ([, id], body) =>
        write(async () => {
          const { move, winningsInvoice, wallet } = parse(moveBody, body);
          const round = deps.arena.round(id);
          let signedBy;
          if (wallet) {
            try {
              signedBy = await verifySignedMove(wallet, round.id, round.stake.paymentHash, move);
            } catch (error) {
              throw new HttpError(400, message(error));
            }
          }
          const played = await deps.arena.play(id, move, signedBy);
          log({ event: "move", roundId: id, move, outcome: played.outcome, signedBy: signedBy?.address ?? null });
          // The move is saved. If finishing the round fails now, the sweeper finishes it later.
          let resolveError: string | null = null;
          try {
            await deps.arena.resolve(id, played.outcome === "win" ? winningsInvoice : undefined);
          } catch (error) {
            resolveError = message(error);
            log({ event: "resolve_deferred", roundId: id, error: resolveError });
          }
          return { ...view(id), resolveError };
        }),
    },
    {
      method: "POST",
      path: /^\/api\/rounds\/([\w-]+)\/winnings$/,
      handle: ([, id], body) =>
        write(async () => {
          const { invoice } = parse(invoiceBody, body);
          const round = deps.arena.round(id);
          if (round.outcome !== "win") throw new HttpError(409, "Only a won round pays winnings.");
          await deps.arena.resolve(id, invoice);
          const payout = deps.arena.round(id).payouts.at(-1);
          log({ event: "winnings", roundId: id, status: payout?.status, paymentHash: payout?.paymentHash });
          return view(id);
        }),
    },
    {
      method: "POST",
      path: /^\/api\/rounds\/([\w-]+)\/recheck$/,
      handle: ([, id]) =>
        write(async () => {
          const round = deps.arena.round(id);
          if (phaseOf(round) === "paying_winnings") await deps.arena.recheckPayout(id);
          else if (!isClosed(phaseOf(round))) await deps.arena.refreshStake(id);
          return view(id);
        }),
    },
    {
      method: "POST",
      path: /^\/api\/demo\/rounds\/([\w-]+)\/pay$/,
      handle: ([, id]) =>
        write(async () => {
          const round = deps.arena.round(id);
          if (round.stake.status !== "awaiting_payment") throw new HttpError(409, `The stake is ${round.stake.status}, not awaiting payment.`);
          const paid = await demo().payEntry(round.stake.invoice);
          log({ event: "demo_pay", roundId: id, status: paid.status });
          return paid;
        }),
    },
    {
      method: "POST",
      path: /^\/api\/demo\/rounds\/([\w-]+)\/winnings-invoice$/,
      handle: async ([, id]) => {
        deps.arena.round(id);
        return { invoice: await demo().winningsInvoice(id) };
      },
    },
  ];

  function demo(): DemoPlayer {
    if (!deps.demoPlayer) throw new HttpError(404, "The demo player is not enabled on this server.");
    return deps.demoPlayer;
  }

  async function info() {
    const game = {
      network: "CKB Testnet",
      currency: TESTNET_CURRENCY,
      fiberVersion: FIBER_VERSION,
      stakeCKB: formatCkb(GAME.stake),
      winningsCKB: formatCkb(GAME.winnings),
      moveTimeoutSeconds: GAME.moveTimeoutMs / 1000,
      maxOpenRounds: GAME.maxOpenRounds,
      demoPlayer: deps.demoPlayer !== undefined,
    };
    try {
      const [node, { channels }] = await Promise.all([
        deps.server.request(FIBER_RPC_METHOD.NODE_INFO),
        deps.server.request(FIBER_RPC_METHOD.LIST_CHANNELS, {}),
      ]);
      const ready = channels.filter((c) => c.state.state_name === FIBER_CHANNEL_READY_STATE);
      return {
        game,
        serverNode: {
          online: true,
          pubkey: node.pubkey,
          readyChannels: ready.length,
          spendableCKB: formatCkb(ready.reduce((sum, c) => sum + fromHex(c.local_balance), 0n)),
          receivableCKB: formatCkb(ready.reduce((sum, c) => sum + fromHex(c.remote_balance), 0n)),
        },
      };
    } catch (error) {
      return { game, serverNode: { online: false, error: message(error) } };
    }
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (!url.pathname.startsWith("/api/")) return false;
    try {
      if (!deps.allowedHosts.includes(req.headers.host ?? "")) throw new HttpError(421, "Unexpected Host header.");
      const candidates = routes.filter((r) => r.path.test(url.pathname));
      if (candidates.length === 0) throw new HttpError(404, "No such endpoint.");
      const route = candidates.find((r) => r.method === req.method);
      if (!route) throw new HttpError(405, "Method not allowed.");
      let body: unknown;
      if (req.method === "POST") {
        if (!(req.headers["content-type"] ?? "").startsWith("application/json")) throw new HttpError(415, "Send JSON.");
        body = await readJson(req);
      }
      send(res, 200, await route.handle(url.pathname.match(route.path)!, body));
    } catch (error) {
      const status = statusOf(error);
      if (status >= 500) log({ event: "error", path: url.pathname, error: message(error) });
      send(res, status, { error: message(error), code: codeOf(error) });
    }
    return true;
  }

  /** `write` lets the sweeper share the API's one-at-a-time queue and lock. */
  return { handle, write };
}

function statusOf(error: unknown): number {
  if (error instanceof HttpError) return error.status;
  if (error instanceof ArenaError) return { rule: 409, not_found: 404, busy: 429, liquidity: 503 }[error.code];
  if (error instanceof FiberRpcTransportError) return 503;
  if (error instanceof FiberRpcError) return 502;
  if (error instanceof Error && error.message.startsWith("Another command is running")) return 423;
  return 500;
}

function codeOf(error: unknown): string {
  if (error instanceof ArenaError) return error.code;
  if (error instanceof FiberRpcTransportError) return "node_unreachable";
  if (error instanceof FiberRpcError) return "node_refused";
  if (error instanceof HttpError) return "request";
  return "internal";
}

function message(error: unknown): string {
  if (error instanceof FiberRpcTransportError) return `The game server's Fiber node did not answer (${error.message}).`;
  if (error instanceof FiberRpcError) return `The Fiber node refused: ${error.rpcMessage}`;
  return error instanceof Error ? error.message : String(error);
}

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) throw new HttpError(400, result.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "));
  return result.data;
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 16_384) throw new HttpError(413, "Body too large.");
    chunks.push(chunk as Buffer);
  }
  if (size === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "Body is not valid JSON.");
  }
}

function send(res: ServerResponse, status: number, value: unknown) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
  res.end(JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
}
