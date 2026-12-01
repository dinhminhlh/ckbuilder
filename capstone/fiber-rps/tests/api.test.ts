import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Arena } from "../src/game/arena";
import { GAME } from "../src/game/config";
import type { DemoPlayer } from "../src/game/player";
import { sha256Hash } from "../src/game/preimage";
import { verifyReveal, type Move } from "../src/game/rps";
import { ccc } from "@ckb-ccc/core";
import { moveMessage } from "../src/game/wallet";
import { createApi } from "../src/server/api";
import { FakeServerNode, memoryStore } from "./fake-fiber";

const NOW = Date.UTC(2026, 10, 24, 12);
const HOUR = 3_600_000;
const hash = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;

/** A real HTTP server around the API, with the fake node behind it. */
async function startApi(opts: { serverMove?: Move; demo?: Partial<DemoPlayer> } = {}) {
  const node = new FakeServerNode();
  const store = memoryStore();
  const arena = new Arena({ server: node, ...store, now: () => NOW, sleep: async () => {}, pollTimeoutMs: 0, pickServerMove: () => opts.serverMove ?? "rock" });
  const allowedHosts: string[] = [];
  const api = createApi({ arena, server: node, load: store.load, demoPlayer: opts.demo as DemoPlayer | undefined, allowedHosts });
  const http: Server = createServer(async (req, res) => {
    if (!(await api.handle(req, res))) res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  const { port } = http.address() as AddressInfo;
  allowedHosts.push(`127.0.0.1:${port}`);
  const base = `http://127.0.0.1:${port}`;
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, { method, headers: body === undefined ? {} : { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as any, text: "" };
  };
  return { node, store, arena, call, port, close: () => new Promise((r) => http.close(r)) };
}

describe("game API", () => {
  let ctx: Awaited<ReturnType<typeof startApi>>;
  before(async () => {
    ctx = await startApi({ serverMove: "paper" });
  });
  after(() => ctx.close());

  it("creates a round: the invoice and hash are shown, the move is not", async () => {
    const { status, body } = await ctx.call("POST", "/api/rounds", {});
    assert.equal(status, 200);
    assert.equal(body.phase, "awaiting_payment");
    assert.match(body.stake.paymentHash, /^0x[0-9a-f]{64}$/);
    assert.equal(body.reveal, null);
    const preimage = ctx.store.load().preimages[body.stake.paymentHash];
    const list = await ctx.call("GET", "/api/rounds");
    assert.ok(!JSON.stringify(list.body).includes(preimage.slice(2)), "the list never leaks an unrevealed preimage");
  });

  it("refuses a move before the stake is held (409), and a bad move (400)", async () => {
    const id = (await ctx.call("GET", "/api/rounds")).body.rounds[0].id;
    assert.equal((await ctx.call("POST", `/api/rounds/${id}/move`, { move: "rock" })).status, 409);
    assert.equal((await ctx.call("POST", `/api/rounds/${id}/move`, { move: "lizard" })).status, 400);
  });

  it("plays a lost round to the end and reveals a move that matches the commitment", async () => {
    const round = (await ctx.call("GET", "/api/rounds")).body.rounds[0];
    ctx.node.holdTlc(round.stake.paymentHash, NOW + 6 * HOUR);
    const held = await ctx.call("GET", `/api/rounds/${round.id}`);
    assert.equal(held.body.phase, "awaiting_move");
    assert.equal(held.body.reveal, null, "no reveal while the stake is held");
    assert.equal(held.body.stake.moveDeadline, new Date(NOW + GAME.moveTimeoutMs).toISOString());

    const played = await ctx.call("POST", `/api/rounds/${round.id}/move`, { move: "rock" });
    assert.equal(played.status, 200);
    assert.equal(played.body.outcome, "lose");
    assert.equal(played.body.phase, "finished");
    assert.equal(played.body.stake.status, "settled");
    assert.equal(played.body.reveal.serverMove, "paper");
    assert.equal(sha256Hash(played.body.reveal.preimage), round.stake.paymentHash);
    assert.equal(verifyReveal(round.stake.paymentHash, played.body.reveal.preimage), "paper");
  });

  it("refuses a second move on the same round", async () => {
    const id = (await ctx.call("GET", "/api/rounds")).body.rounds[0].id;
    assert.equal((await ctx.call("POST", `/api/rounds/${id}/move`, { move: "paper" })).status, 409);
  });
});

describe("game API: winnings", () => {
  it("refunds a won stake at once, then pays the invoice the player sends", async () => {
    const ctx = await startApi({ serverMove: "scissors" });
    try {
      const round = (await ctx.call("POST", "/api/rounds", {})).body;
      ctx.node.holdTlc(round.stake.paymentHash, NOW + 6 * HOUR);
      const played = await ctx.call("POST", `/api/rounds/${round.id}/move`, { move: "rock" });
      assert.equal(played.body.outcome, "win");
      assert.equal(played.body.phase, "awaiting_winnings_invoice");
      assert.equal(played.body.stake.status, "refunded");

      ctx.node.addPlayerInvoice("fibt-wrong", hash(1), GAME.winnings * 2n);
      const wrong = await ctx.call("POST", `/api/rounds/${round.id}/winnings`, { invoice: "fibt-wrong" });
      assert.equal(wrong.status, 409);
      assert.match(wrong.body.error, /exactly/);

      ctx.node.addPlayerInvoice("fibt-win", hash(2), GAME.winnings);
      ctx.node.autoComplete = "Success";
      const paid = await ctx.call("POST", `/api/rounds/${round.id}/winnings`, { invoice: "fibt-win" });
      assert.equal(paid.body.phase, "finished");
      assert.equal(paid.body.payouts[0].status, "paid");
      assert.equal((await ctx.call("POST", `/api/rounds/${round.id}/winnings`, { invoice: "fibt-win" })).body.payouts.length, 1);
      assert.equal(ctx.node.count("send_payment"), 1);
    } finally {
      await ctx.close();
    }
  });

  it("takes the winnings invoice together with the move", async () => {
    const ctx = await startApi({ serverMove: "rock" });
    try {
      const round = (await ctx.call("POST", "/api/rounds", {})).body;
      ctx.node.holdTlc(round.stake.paymentHash, NOW + 6 * HOUR);
      ctx.node.addPlayerInvoice("fibt-up-front", hash(3), GAME.winnings);
      ctx.node.autoComplete = "Success";
      const played = await ctx.call("POST", `/api/rounds/${round.id}/move`, { move: "paper", winningsInvoice: "fibt-up-front" });
      assert.equal(played.body.phase, "finished");
      assert.equal(played.body.payouts[0].status, "paid");
    } finally {
      await ctx.close();
    }
  });
});

describe("game API: errors", () => {
  it("answers 503 when the server node is down, and info says it is offline", async () => {
    const ctx = await startApi();
    try {
      ctx.node.offline = true;
      const created = await ctx.call("POST", "/api/rounds", {});
      assert.equal(created.status, 503);
      assert.equal(created.body.code, "node_unreachable");
      const info = await ctx.call("GET", "/api/info");
      assert.equal(info.status, 200);
      assert.equal(info.body.serverNode.online, false);
    } finally {
      await ctx.close();
    }
  });

  it("answers 503 when the server could not pay winnings, 404 for unknown rounds and a disabled demo", async () => {
    const ctx = await startApi();
    try {
      ctx.node.localBalance = 0n;
      const created = await ctx.call("POST", "/api/rounds", {});
      assert.equal(created.status, 503);
      assert.equal(created.body.code, "liquidity");
      assert.equal((await ctx.call("GET", "/api/rounds/round-nope")).status, 404);
      assert.equal((await ctx.call("POST", "/api/demo/rounds/round-nope/pay", {})).status, 404);
    } finally {
      await ctx.close();
    }
  });

  it("rejects a foreign Host header and a non-JSON POST", async () => {
    const ctx = await startApi();
    try {
      const status = await new Promise<number>((resolve, reject) => {
        const req = request({ host: "127.0.0.1", port: ctx.port, path: "/api/info", headers: { host: "evil.example:80" } }, (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        });
        req.on("error", reject);
        req.end();
      });
      assert.equal(status, 421);
      const form = await fetch(`http://127.0.0.1:${ctx.port}/api/rounds`, { method: "POST", headers: { "content-type": "text/plain" }, body: "{}" });
      assert.equal(form.status, 415);
      assert.equal(ctx.node.count("new_invoice"), 0);
    } finally {
      await ctx.close();
    }
  });

  it("uses the demo player only when enabled, and only for an unpaid stake", async () => {
    const payments: string[] = [];
    const ctx = await startApi({ demo: { payEntry: async (invoice: string) => (payments.push(invoice), { paymentHash: "0x", status: "Inflight" }) } });
    try {
      const round = (await ctx.call("POST", "/api/rounds", {})).body;
      assert.equal((await ctx.call("POST", `/api/demo/rounds/${round.id}/pay`, {})).status, 200);
      assert.deepEqual(payments, [round.stake.invoice]);
      ctx.node.holdTlc(round.stake.paymentHash, NOW + 6 * HOUR);
      await ctx.call("GET", `/api/rounds/${round.id}`);
      assert.equal((await ctx.call("POST", `/api/demo/rounds/${round.id}/pay`, {})).status, 409, "never pays a held stake twice");
      assert.equal(payments.length, 1);
    } finally {
      await ctx.close();
    }
  });
});

describe("game API: moves signed with a CKB wallet", () => {
  const signer = new ccc.SignerCkbPrivateKey(new ccc.ClientPublicTestnet(), `0x${"42".repeat(32)}`);

  it("verifies the signature against the round, the commitment and the move, then stores it", async () => {
    const ctx = await startApi({ serverMove: "rock" });
    try {
      const round = (await ctx.call("POST", "/api/rounds", {})).body;
      ctx.node.holdTlc(round.stake.paymentHash, NOW + 6 * HOUR);
      await ctx.call("GET", `/api/rounds/${round.id}`);
      const address = await signer.getRecommendedAddress();

      const wrongMove = await signer.signMessage(moveMessage(round.id, round.stake.paymentHash, "paper"));
      const refused = await ctx.call("POST", `/api/rounds/${round.id}/move`, { move: "scissors", wallet: { address, signature: wrongMove } });
      assert.equal(refused.status, 400, "a signature for another move is refused");
      assert.match(refused.body.error, /does not match/);
      assert.equal(ctx.arena.round(round.id).playerMove, undefined, "nothing was played");

      const signature = await signer.signMessage(moveMessage(round.id, round.stake.paymentHash, "scissors"));
      const played = await ctx.call("POST", `/api/rounds/${round.id}/move`, { move: "scissors", wallet: { address, signature } });
      assert.equal(played.status, 200);
      assert.equal(played.body.playerSignature.address, address);
      assert.equal(played.body.playerSignature.signType, "CkbSecp256k1");
      assert.equal(ctx.store.load().rounds[0].playerSignature?.signature, signature.signature);
    } finally {
      await ctx.close();
    }
  });

  it("refuses a mainnet address and still accepts an unsigned move", async () => {
    const ctx = await startApi({ serverMove: "rock" });
    try {
      const round = (await ctx.call("POST", "/api/rounds", {})).body;
      ctx.node.holdTlc(round.stake.paymentHash, NOW + 6 * HOUR);
      const signature = await signer.signMessage(moveMessage(round.id, round.stake.paymentHash, "rock"));
      const mainnet = await ctx.call("POST", `/api/rounds/${round.id}/move`, { move: "rock", wallet: { address: "ckb1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsqfkcv576ccddnn4quf2ga65xee2m26h7nq4sds0r", signature } });
      assert.equal(mainnet.status, 400);
      const plain = await ctx.call("POST", `/api/rounds/${round.id}/move`, { move: "rock" });
      assert.equal(plain.status, 200);
      assert.equal(plain.body.playerSignature, null);
    } finally {
      await ctx.close();
    }
  });
});
