import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Arena, ArenaError } from "../src/game/arena";
import { GAME } from "../src/game/config";
import { sha256Hash } from "../src/game/preimage";
import { phaseOf } from "../src/game/phase";
import { moveFromPreimage, verifyReveal, type Move } from "../src/game/rps";
import { FakeServerNode, memoryStore } from "./fake-fiber";

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 10, 24, 12);
const hash = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;

function setup(serverMove: Move = "rock") {
  const node = new FakeServerNode();
  const store = memoryStore();
  let now = NOW;
  const arena = new Arena({
    server: node,
    ...store,
    now: () => now,
    sleep: async (ms) => {
      now += ms;
    },
    pollTimeoutMs: 5_000,
    pickServerMove: () => serverMove,
  });
  return { node, store, arena };
}

/** Like `held`, with a clock the test moves forward. */
async function heldWithClock(serverMove: Move = "rock") {
  const node = new FakeServerNode();
  const store = memoryStore();
  let now = NOW;
  const arena = new Arena({ server: node, ...store, now: () => now, sleep: async (ms) => void (now += ms), pollTimeoutMs: 5_000, pickServerMove: () => serverMove });
  const round = await arena.createRound();
  node.holdTlc(round.stake.paymentHash, NOW + 6 * HOUR);
  return { node, store, arena, round, clock: { advance: (ms: number) => void (now += ms) } };
}

/** A round whose stake is paid and held. */
async function held(serverMove: Move = "rock") {
  const ctx = setup(serverMove);
  const round = await ctx.arena.createRound();
  ctx.node.holdTlc(round.stake.paymentHash, NOW + 6 * HOUR);
  return { ...ctx, round };
}

describe("stake and commitment", () => {
  it("commits the server's move in a SHA-256 hold invoice, preimage saved first", async () => {
    const { node, store, arena } = setup("paper");
    const round = await arena.createRound();
    const call = node.calls.find((c) => c.method === "new_invoice")!.params as Record<string, string>;
    assert.equal(call.hash_algorithm, "sha256");
    assert.equal(call.payment_hash, round.stake.paymentHash);
    assert.equal(call.payment_preimage, undefined, "a hold invoice must not carry the preimage");
    assert.equal(BigInt(call.final_expiry_delta), BigInt(GAME.entryFinalExpiryDeltaMs));
    assert.equal(BigInt(call.amount), GAME.stake);
    const preimage = store.load().preimages[round.stake.paymentHash];
    assert.equal(sha256Hash(preimage), round.stake.paymentHash);
    assert.equal(moveFromPreimage(preimage), "paper");
  });

  it("takes no move before the stake is held, and only one move", async () => {
    const { node, arena } = setup();
    const round = await arena.createRound();
    await assert.rejects(arena.play(round.id, "rock"), /awaiting_payment/);
    node.holdTlc(round.stake.paymentHash, NOW + 6 * HOUR);
    await arena.play(round.id, "paper");
    await assert.rejects(arena.play(round.id, "scissors"), /already has the move paper/);
  });

  it("takes no move when the hold is close to expiry; the round can be voided", async () => {
    const { node, arena } = setup();
    const round = await arena.createRound();
    node.holdTlc(round.stake.paymentHash, NOW + GAME.minHoldRemainingMs - 1);
    await assert.rejects(arena.play(round.id, "rock"), /held_expiring/);
    assert.equal((await arena.voidRound(round.id)).stake.status, "refunded");
  });

  it("reveals nothing before the stake is final", async () => {
    const { arena, round } = await held();
    await arena.play(round.id, "rock");
    assert.throws(() => arena.reveal(round.id), /Nothing to reveal while the stake is held/);
  });
});

describe("resolving a round", () => {
  it("lose: settles the stake and the reveal proves the server's move", async () => {
    const { node, arena, round } = await held("paper");
    const played = await arena.play(round.id, "rock");
    assert.equal(played.outcome, "lose");
    const resolved = await arena.resolve(round.id);
    assert.equal(resolved.stake.status, "settled");
    assert.equal(node.count("cancel_invoice"), 0);
    assert.equal(node.count("send_payment"), 0);
    const revealed = arena.reveal(round.id);
    assert.equal(verifyReveal(round.stake.paymentHash, revealed.preimage), "paper");
  });

  it("draw: refunds the stake and pays nothing", async () => {
    const { node, arena, round } = await held("scissors");
    assert.equal((await arena.play(round.id, "scissors")).outcome, "draw");
    const resolved = await arena.resolve(round.id);
    assert.equal(resolved.stake.status, "refunded");
    assert.equal(node.count("settle_invoice"), 0);
    assert.equal(node.count("send_payment"), 0);
  });

  it("win: refunds the stake, then pays the winnings once", async () => {
    const { node, arena, round } = await held("scissors");
    assert.equal((await arena.play(round.id, "rock")).outcome, "win");
    const waiting = await arena.resolve(round.id);
    assert.equal(waiting.stake.status, "refunded", "the stake goes back even before the player gives an invoice");
    assert.equal(phaseOf(waiting), "awaiting_winnings_invoice");
    assert.equal(node.count("send_payment"), 0);

    node.addPlayerInvoice("fibt-win", hash(1), GAME.winnings);
    node.autoComplete = "Success";
    const resolved = await arena.resolve(round.id, "fibt-win");
    assert.equal(resolved.stake.status, "refunded");
    assert.equal(resolved.payouts[0].status, "paid");
    assert.equal(phaseOf(resolved), "finished");
    assert.equal(node.count("settle_invoice"), 0);
    assert.equal(node.count("cancel_invoice"), 1);

    node.addPlayerInvoice("fibt-win-2", hash(2), GAME.winnings);
    await arena.resolve(round.id, "fibt-win-2");
    assert.equal(node.count("send_payment"), 1, "running resolve again pays nothing more");
  });

  it("win: checks the winnings invoice (amount, network, reused hash)", async () => {
    const { node, arena, round } = await held("rock");
    await arena.play(round.id, "paper");
    node.addPlayerInvoice("too-much", hash(3), GAME.winnings + 1n);
    node.addPlayerInvoice("mainnet", hash(4), GAME.winnings, "Fibb");
    node.addPlayerInvoice("stake-hash", round.stake.paymentHash, GAME.winnings);
    await assert.rejects(arena.resolve(round.id, "too-much"), /exactly/);
    await assert.rejects(arena.resolve(round.id, "mainnet"), /Fibt/);
    await assert.rejects(arena.resolve(round.id, "stake-hash"), /already used/);
    assert.equal(node.count("send_payment"), 0);
  });

  it("win: an unanswered payout is rechecked, never resent", async () => {
    const { node, arena, round } = await held("paper");
    await arena.play(round.id, "scissors");
    node.sendMode = "transport";
    node.addPlayerInvoice("fibt-win", hash(5), GAME.winnings);
    const resolved = await arena.resolve(round.id, "fibt-win");
    assert.equal(resolved.payouts[0].status, "unknown");

    node.addPlayerInvoice("fibt-win-2", hash(6), GAME.winnings);
    await arena.resolve(round.id, "fibt-win-2");
    assert.equal(node.count("send_payment"), 1);

    node.finishPayment(hash(5), "Success");
    assert.equal((await arena.recheckPayout(round.id)).status, "paid");
  });

  it("win: a refused payout with no session fails, and a new invoice can be paid", async () => {
    const { node, arena, round } = await held("scissors");
    await arena.play(round.id, "rock");
    node.sendMode = "refuse";
    node.addPlayerInvoice("fibt-a", hash(7), GAME.winnings);
    assert.equal((await arena.resolve(round.id, "fibt-a")).payouts[0].status, "failed");

    node.sendMode = "ok";
    node.autoComplete = "Success";
    node.addPlayerInvoice("fibt-b", hash(8), GAME.winnings);
    assert.equal((await arena.resolve(round.id, "fibt-b")).payouts[1].status, "paid");
  });

  it("never settles when the invoice says Received but the TLC is gone", async () => {
    const { node, arena, round } = await held("paper");
    await arena.play(round.id, "rock");
    node.dropTlc(round.stake.paymentHash);
    await assert.rejects(arena.resolve(round.id), /tlc_missing/);
    assert.equal(node.count("settle_invoice"), 0);
  });

  it("cannot void a played round, and cannot refund after a settle attempt", async () => {
    const { node, arena, round } = await held("paper");
    await arena.play(round.id, "rock");
    await assert.rejects(arena.voidRound(round.id), /already played/);
    await arena.resolve(round.id);
    const error = await arena.voidRound(round.id).catch((e: unknown) => e);
    assert.ok(error instanceof ArenaError);
    assert.equal(node.count("cancel_invoice"), 0);
  });
});

describe("opening rounds", () => {
  it("refuses a round the server could not pay winnings for", async () => {
    const { node, arena } = setup();
    node.localBalance = GAME.winnings - 1n;
    await assert.rejects(arena.createRound(), (e: unknown) => e instanceof ArenaError && e.code === "liquidity");
    assert.equal(node.count("new_invoice"), 0);
  });

  it("counts winnings that open rounds may still need", async () => {
    const { node, arena } = setup();
    node.localBalance = 2n * GAME.winnings;
    await arena.createRound();
    await arena.createRound();
    await assert.rejects(arena.createRound(), /may owe/);
  });

  it("limits how many rounds are open at once", async () => {
    const { arena } = setup();
    for (let i = 0; i < GAME.maxOpenRounds; i++) await arena.createRound();
    await assert.rejects(arena.createRound(), (e: unknown) => e instanceof ArenaError && e.code === "busy");
  });

  it("does not let unclaimed wins fill the open-round limit, but still reserves their winnings", async () => {
    const { node, arena } = setup("scissors");
    for (let i = 0; i < GAME.maxOpenRounds; i++) {
      const round = await arena.createRound();
      node.holdTlc(round.stake.paymentHash, NOW + 6 * HOUR);
      await arena.play(round.id, "rock");
      assert.equal(phaseOf(await arena.resolve(round.id)), "awaiting_winnings_invoice");
    }
    node.localBalance = BigInt(GAME.maxOpenRounds) * GAME.winnings;
    await assert.rejects(arena.createRound(), (e: unknown) => e instanceof ArenaError && e.code === "liquidity");
    node.localBalance += GAME.winnings;
    await arena.createRound();
  });
});

describe("sweeping unfinished rounds", () => {
  it("takes no move after the move deadline, even before the sweeper has run", async () => {
    const { arena, round, clock } = await heldWithClock();
    await arena.refreshStake(round.id);
    clock.advance(GAME.moveTimeoutMs);
    await assert.rejects(arena.play(round.id, "paper"), /time to move is over/);
    assert.equal(arena.round(round.id).playerMove, undefined);
    await arena.sweep();
    assert.equal(phaseOf(arena.round(round.id)), "voided");
  });

  it("finishes a won or drawn round whose TLC vanished after the move", async () => {
    for (const [move, phase] of [["paper", "awaiting_winnings_invoice"], ["rock", "finished"]] as const) {
      const { node, arena, round } = await held("rock");
      await arena.play(round.id, move);
      node.dropTlc(round.stake.paymentHash);
      await arena.sweep();
      assert.equal(phaseOf(arena.round(round.id)), phase);
      assert.equal(node.count("settle_invoice"), 0);
    }
  });

  it("refunds a held stake when the player does not move in time", async () => {
    const { node, arena, round, clock } = await heldWithClock();
    await arena.sweep();
    assert.equal(arena.round(round.id).stake.status, "held", "still within the move time");
    clock.advance(GAME.moveTimeoutMs);
    const actions = await arena.sweep();
    assert.equal(actions[0].action, "voided");
    assert.equal(phaseOf(arena.round(round.id)), "voided");
    assert.equal(node.count("settle_invoice"), 0);
  });

  it("marks an unpaid stake expired and leaves it alone", async () => {
    const { node, arena } = setup();
    const round = await arena.createRound();
    node.expireInvoice(round.stake.paymentHash);
    await arena.sweep();
    assert.equal(phaseOf(arena.round(round.id)), "expired");
    assert.deepEqual(await arena.sweep(), [], "a closed round is not touched again");
  });

  it("cancels an unpaid stake invoice that fnn still reads Open after its expiry", async () => {
    const node = new FakeServerNode();
    const store = memoryStore();
    let now = NOW;
    const arena = new Arena({ server: node, ...store, now: () => now, sleep: async () => {}, pollTimeoutMs: 0 });
    const round = await arena.createRound();
    now += GAME.entryInvoiceExpirySeconds * 1000;
    await arena.sweep();
    assert.equal(node.count("cancel_invoice"), 0, "within the grace period nothing is cancelled");
    now += 2 * 60_000;
    const actions = await arena.sweep();
    assert.equal(actions[0].action, "voided");
    assert.equal(node.count("cancel_invoice"), 1);
    assert.equal(phaseOf(arena.round(round.id)), "expired");
  });

  it("finishes a played round after a restart (the move was saved, the settle never ran)", async () => {
    const { node, store, round } = await held("rock");
    const first = new Arena({ server: node, ...store, now: () => NOW, sleep: async () => {}, pickServerMove: () => "rock" });
    await first.play(round.id, "scissors"); // the server stops here
    const restarted = new Arena({ server: node, ...store, now: () => NOW, sleep: async () => {} });
    const actions = await restarted.sweep();
    assert.equal(actions[0].action, "resolved");
    assert.equal(restarted.round(round.id).stake.status, "settled");
  });

  it("refunds a won stake and rechecks unresolved winnings, but never sends winnings itself", async () => {
    const { node, arena, round } = await held("paper");
    await arena.play(round.id, "scissors");
    await arena.sweep();
    assert.equal(phaseOf(arena.round(round.id)), "awaiting_winnings_invoice");
    node.sendMode = "transport";
    node.addPlayerInvoice("fibt-win", hash(9), GAME.winnings);
    await arena.resolve(round.id, "fibt-win");
    assert.equal(phaseOf(arena.round(round.id)), "paying_winnings");
    node.finishPayment(hash(9), "Success");
    const actions = await arena.sweep();
    assert.equal(actions[0].action, "payout_rechecked");
    assert.equal(phaseOf(arena.round(round.id)), "finished");
    assert.equal(node.count("send_payment"), 1);
  });

  it("voids a round whose TLC vanished before a move, and reports one it cannot settle", async () => {
    const a = await held();
    a.node.dropTlc(a.round.stake.paymentHash);
    await a.arena.sweep();
    assert.equal(phaseOf(a.arena.round(a.round.id)), "voided");

    const b = await held("paper");
    await b.arena.play(b.round.id, "rock");
    b.node.dropTlc(b.round.stake.paymentHash);
    await b.arena.sweep();
    assert.equal(phaseOf(b.arena.round(b.round.id)), "needs_attention");
    assert.equal(b.node.count("settle_invoice"), 0);
  });
});
