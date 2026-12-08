# CKB Weekly Report - Week 11

**Planned period:** 08 December 2026
**Report published:** 8 December 2026

---

## 1. Week 11 Overview

Week 11 of the final project, **Fiber RPS**, makes the game hold up when something goes wrong: a player who pays and
walks away, a stake that is never paid, a server crash in the middle of a round, a Fiber node that is down, or too many
rounds at once. Four cases were run against the real Fiber nodes on CKB Testnet. The node-down case used an RPC port
with no node behind it, so the real nodes kept running. Each case is also covered by an automated test.

**Completed in Week 11:**

- A **sweeper** in the game server. It runs every 30 seconds and once at start-up, and it:
  - refunds a held stake with no move after 10 minutes;
  - refunds a stake that is close to its fnn expiry, or whose TLC disappeared before a move;
  - cancels a stake invoice that fnn still reads `Open` 2 minutes after its expiry;
  - finishes a played round whose settle or refund did not complete;
  - re-reads unresolved winnings, without ever sending them.
- **Restart recovery:** the start-up sweep finishes interrupted rounds from the saved state.
- **Lock recovery:** the shared CLI/API lock file holds its owner's PID, so a lock left by a crashed process is taken
  over instead of blocking the game.
- **Limits:** at most 3 open rounds (see section 4 for what counts as open), and no new round the server could not pay winnings for.
- **Clearer status:** `npm run rps -- status` now counts only TLCs that still hold money. TLCs that fnn already removed
  but still lists are shown separately as `removed_tlcs_awaiting_cleanup`.
- **Operator command:** `npm run rps -- sweep` runs the sweeper by hand.
- **Review on 8 December:** three more problems found and fixed (section 4).
- 45 automated tests, all passing.

**Work attribution:** The code, tests and Testnet runs were completed with AI coding assistance.

---

## 2. Error Scenarios on Testnet

All runs used the game API (Week 10) against the game server node (Bob, RPC 8237) and the demo player node (Alice,
RPC 8227) on CKB Testnet, on 24 November 2026.

| # | Scenario | How it was run | Result |
|---|---|---|---|
| 1 | The player pays and never moves | Round `...9c9910`: stake paid by the demo player and held at 14:46:06 UTC, no move sent | At 14:56:31 the sweeper refunded the stake ("no move within the time limit"). The player's node reports the payment `Failed: InvoiceCancelled`, so the stake went back. |
| 2 | Nobody pays the stake | Round `...4a0406`: created at 14:46:07, never paid; the invoice expires after 15 minutes | fnn reported the invoice `Expired`. The sweeper marked the round `expired` at 15:01:31. Nothing moved. |
| 3 | The server stops between saving the move and settling | Round `...03c0b9`: stake held, then the API was stopped. The move (scissors) was saved with the CLI while the API was down, and nothing settled the round. | On restart, the start-up sweep settled the stake at 14:47:02 (loss: the server's revealed move was rock). |
| 4 | Too many open rounds | With rounds 1-3 open, a fourth `POST /api/rounds` | `429 busy`: "3 rounds are still open (limit 3)". No invoice was created. |
| 5 | The server's Fiber node is down | A second API instance on port 3011, pointed at RPC port 8299 where no node listens. The real nodes kept running. | `GET /api/info` reports `online: false` with the connection error. `POST /api/rounds` returns `503 node_unreachable` before saving anything. Its sweeps logged the error for each open round and changed nothing. |

Two safety cases were not run on Testnet:

- **Too little channel balance for the winnings:** triggering it would mean draining the channel. It is covered by
  tests in `arena.test.ts` and `api.test.ts`.
- **A crashed lock owner:** covered by a test in `units.test.ts`.

The stake-invoice fallback in the sweeper did not trigger live, because fnn 0.9.1 moved the expired invoice to `Expired`
by itself. It is covered by a test.

The code kept changing while these runs were made, and the 8 December fixes in section 4 came later. The scenarios were
not run again on Testnet with the final code; the automated tests cover it.

### Channel After the Scenarios

State on 24 November 2026, 15:01 UTC:

| | Server | Player |
|---|---|---|
| After Week 10 | 402.4 CKB | 399.6 CKB |
| After Week 11 | 403.4 CKB | 398.6 CKB |

The only change is the 1 CKB stake from scenario 3, which the player lost. Scenarios 1 and 2 moved nothing. No TLC holds
money. One TLC from scenario 1 is already removed (`RemoveAckConfirmed`) and is still listed by fnn until the next
channel update.

All 12 rounds played up to then were closed: 10 `finished`, 1 `voided` (scenario 1) and 1 `expired` (scenario 2).

---

## 3. Automated Tests

| `npm test` run | Tests | Suites | Passed | Failed |
|---|---|---|---|---|
| 24 November 2026, with the scenarios | 40 | 13 | 40 | 0 |
| 8 December 2026, after the review fixes | 45 | 14 | 45 | 0 |

The 5 new tests are 2 for wallet signatures (Week 12) and 3 for the review fixes.

| File | Covers |
|---|---|
| `tests/units.test.ts` | Amounts, preimage hashing, the RPS table and move encoding, stake classification, the CKBolt client's errors, the command lock (including takeover of a dead owner's lock) |
| `tests/arena.test.ts` | Commitment, move rules, loss, draw and win, winnings checks, lost and refused payouts, a vanished TLC, opening limits and liquidity (including unclaimed wins), the move deadline, and the sweeper:<ul><li>move timeout;</li><li>an expired invoice;</li><li>an invoice still `Open` after its expiry;</li><li>restart recovery;</li><li>winnings recheck;</li><li>a vanished TLC with and without a move.</li></ul> |
| `tests/api.test.ts` | The HTTP API with an in-memory node: full rounds, no early reveal, errors and the request guards |

---

## 4. Review Fixes and Feature Freeze

A code review on 8 December 2026 found three problems. Each was first reproduced with a failing test, then fixed:

| Problem | Fix |
|---|---|
| A won round whose player never claimed the winnings stayed open for good. Three of them blocked every new round. | Only rounds with an undecided stake count toward the limit of 3. Unclaimed winnings stay reserved in the liquidity check. |
| If the held TLC disappeared after a winning or drawing move, the round was stuck and the winnings could not be claimed. | The sweeper now completes the refund, and a winner can claim. |
| A move was still accepted after the 10-minute deadline, until the next sweep. | The move is refused once the deadline has passed. |

No Testnet round was played for these fixes.

No new features are planned for the game rules and the payment flow. Since the 24 November runs, the project also
gained two additions that do not change how stakes and winnings move:

- optional CKB wallet signatures on moves;
- a redesigned web interface.

Both are described in the Week 12 report.

---

## 5. Evidence

| File | Content |
|---|---|
| [01-no-move-1-created.json](evidence/01-no-move-1-created.json), [01-no-move-2-held.json](evidence/01-no-move-2-held.json), [01-no-move-3-voided-by-sweeper.json](evidence/01-no-move-3-voided-by-sweeper.json), [01-no-move-4-player-payment.json](evidence/01-no-move-4-player-payment.json) | Scenario 1: created, held with its move deadline, voided by the sweeper, and `InvoiceCancelled` on the player's node |
| [02-unpaid-1-created.json](evidence/02-unpaid-1-created.json), [02-unpaid-2-expired.json](evidence/02-unpaid-2-expired.json) | Scenario 2 |
| [03-restart-1-created.json](evidence/03-restart-1-created.json), [03-restart-2-move-saved-api-down.json](evidence/03-restart-2-move-saved-api-down.json), [03-restart-3-after-start-up-sweep.json](evidence/03-restart-3-after-start-up-sweep.json) | Scenario 3 |
| [04-open-round-limit.json](evidence/04-open-round-limit.json) | Scenario 4: the 429 answer |
| [05-node-offline.json](evidence/05-node-offline.json) | Scenario 5: `info` and `POST /api/rounds` with the node unreachable |
| [06-automated-tests.json](evidence/06-automated-tests.json) | Test run of 24 November: summary and the names of passing tests and suites |
| [07-api-event-log-excerpt.jsonl](evidence/07-api-event-log-excerpt.jsonl) | The API's own log: start-ups and every sweep action for these scenarios |
| [08-status-final.json](evidence/08-status-final.json) | Nodes and channel after the scenarios |
| [09-automated-tests-after-review.json](evidence/09-automated-tests-after-review.json) | Test run of 8 December, after the review fixes |

Files 01-05, 07 and 08 hold live answers and logs from 24 November 2026. A preimage appears only once its round is final.
