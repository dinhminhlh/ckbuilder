# CKB Weekly Report - Week 10

**Planned period:** 1-7 December 2026
**Work completed:** 24 November 2026, ahead of the plan
**Report published:** 1 December 2026

---

## 1. Week 10 Overview

Week 10 of the final project, **Fiber RPS**, adds a game API and a web interface to the payment and fairness core from
Week 9. A player can now play a full round in the browser:

- see the server's commitment;
- pay the stake from a QR code;
- choose a move;
- claim winnings;
- check the server's revealed move.

**Completed in Week 10:**

- A game API over `node:http` on 127.0.0.1:3010 (no web framework). It serves the built web UI too.
- A React interface (Vite), following the four steps of a round: stake, move, result, verify.
- The fairness check runs in the browser: the page computes SHA-256 of the revealed preimage with the Web Crypto API
  and compares it with the commitment it showed before the move.
- Rule changes in the game core:
  - a won round's stake is refunded at once, even before the player gives a winnings invoice;
  - a new round is refused when the server could not pay its winnings.
- Ten API tests that start a real HTTP server in front of an in-memory Fiber node.
- Five rounds played through the API on CKB Testnet: two losses, two wins with winnings paid, and one draw.

**Work attribution:** The code, tests and Testnet runs were completed with AI coding assistance. The Fiber RPC client is
reused from CKBolt, as described in the Week 9 report.

---

## 2. Game API

| Endpoint | Purpose |
|---|---|
| `GET /api/info` | Game settings; whether the server node is online, with its channel balances |
| `GET /api/rounds`, `GET /api/rounds/:id` | Rounds; a single round is re-read from the node first |
| `POST /api/rounds` | Commit a server move and create the stake hold invoice |
| `POST /api/rounds/:id/move` | Play once; the round is settled or refunded in the same call |
| `POST /api/rounds/:id/winnings` | Pay a won round's winnings to the player's invoice (at most once) |
| `POST /api/demo/rounds/:id/pay`, `.../winnings-invoice` | Lab only: the demo player node pays or makes an invoice |

Design points:

- **No early reveal:** the preimage, and with it the server's move, is in a response only once the stake is final. An
  API test checks that the list of rounds never contains an unrevealed preimage.
- **One write at a time:** writes go through a queue, and they take the same lock file as the operator CLI, so the CLI
  and the API never write together.
- **Loopback only:** writes must be JSON, so another web page cannot submit one without a CORS preflight, and requests
  with an unexpected `Host` header are refused (DNS rebinding).
- **Clear errors:** each error gets an HTTP status and a code, for example `409` for a game rule, `503 node_unreachable`
  when the Fiber node does not answer, and `503 liquidity` when the server could not pay the winnings.

The full reference is in [`capstone/fiber-rps/docs/API.md`](../capstone/fiber-rps/docs/API.md).

---

## 3. Web Interface

The page polls the round every 2 seconds while the round is open, so the stake, the result and the winnings update
without reloading.

| Step | What the player sees |
|---|---|
| 1. Stake | The commitment hash, the stake invoice as text and QR code, a copy button, and in the lab a button to pay from the demo player node |
| 2. Move | Rock, paper and scissors buttons, a countdown to the move deadline, and an optional field for a winnings invoice |
| 3. Result | Both moves, the outcome and what happened to the money; on a win, a form for the winnings invoice |
| 4. Verify | The revealed preimage, the SHA-256 computed in the browser, and the commitment shown before the move, with the decoded server move |

A table lists all rounds. `?round=<id>` opens a round directly.

This section and the screenshots below show the interface as it was built in Week 10. The interface was redesigned
later, and optional CKB wallet signatures on moves were added. Those changes are described in the Week 12 report, so the
current code in `capstone/fiber-rps/web` looks different. The API above is unchanged, apart from an optional `wallet`
field on the move request.

---

## 4. Testnet Results

The API ran against the two Fiber v0.9.1 nodes on CKB Testnet from Week 9: the game server (Bob, RPC 8237) and the demo
player (Alice, RPC 8227). They share the channel `0x26b7343c...ad70c5`. Every step below was an API call, as the web
page makes it.

| Round | Player | Server (revealed) | Result | Stake payment hash | Money |
|---|---|---|---|---|---|
| A | rock | paper | lose | `0xbd1d055f...4fb697` | Settled |
| B | paper | scissors | lose | `0x4f4c7f6a...596228` | Settled |
| C | scissors | paper | win | `0xfe9f46aa...721b7d` | Stake refunded, then 1 CKB winnings paid (`0x805a9a36...25f0e8`, fee 0) |
| D | rock | scissors | win | `0xe074ba5c...782844` | Stake refunded, then 1 CKB winnings paid (`0xc38bacb8...80f1b8`, fee 0) |
| E | paper | paper | draw | `0xf7712778...c6100a` | Refunded |

- In rounds C and D the `move` call returned `awaiting_winnings_invoice` with the stake already `refunded`. The
  winnings were paid by a second call with an invoice from the demo player node.
- For each round the revealed preimage hashes to the stake's payment hash, and its first byte gives the server move
  shown.
- The channel stood at 402.4 CKB (server) and 399.6 CKB (player) before the rounds and after them, as expected:
  +2 from the losses and -2 for the winnings. `06-info-after-rounds.json` records the balances after the rounds.

---

## 5. Tests

`npm test` ran 40 tests on 24 November 2026, and all passed. On 1 December 2026, the current code ran 42 tests, all
passing: the two extra tests cover the later wallet signatures. The Week 10 additions are:

| File | Tests |
|---|---|
| `tests/api.test.ts` | 10 API tests, which cover:<ul><li>a round from creation to reveal;</li><li>no preimage in any response before the stake is final;</li><li>a move refused before payment, a second move refused, and a bad move;</li><li>winnings with a wrong amount refused and paid at most once;</li><li>a winnings invoice given with the move;</li><li>an offline node, missing liquidity and unknown rounds;</li><li>a foreign `Host` header and a non-JSON POST;</li><li>a demo player that never pays twice.</li></ul> |
| `tests/arena.test.ts` | Refund-first winnings, liquidity checks and the open-round limit |

The other tests cover the Week 11 work and are listed in that week's report.

---

## 6. Evidence

| File | Content |
|---|---|
| `evidence/0N-roundX-1-created.json` | The round as created: commitment and stake invoice, no reveal |
| `evidence/0N-roundX-2-demo-pay.json` | The demo player's payment call |
| `evidence/0N-roundX-3-stake-held.json` | The stake held, with the move deadline |
| `evidence/0N-roundX-4-move.json` | The move, the outcome, the stake status and the reveal |
| `evidence/03-roundC-5-winnings.json`, `04-roundD-5-winnings.json` | Winnings paid |
| [06-info-after-rounds.json](evidence/06-info-after-rounds.json) | `GET /api/info` after the rounds |
| [07-rounds-list.json](evidence/07-rounds-list.json) | `GET /api/rounds` after the rounds |

The JSON files hold live API answers from 24 November 2026.

### Screenshots

The screenshots are of the web UI served by the API, taken with headless Microsoft Edge on 24 November 2026. They show
real rounds from this report and from the Week 11 tests. Times are in UTC+7.

| Screenshot | Shows |
|---|---|
| [01-start.png](evidence/screenshots/01-start.png) | Start page, server node online, the list of rounds |
| [02-round-win-paid.png](evidence/screenshots/02-round-win-paid.png) | Round C: a win, winnings paid, and the reveal checked in the browser |
| [03-stake-invoice-qr.png](evidence/screenshots/03-stake-invoice-qr.png) | Step 1: the stake invoice with QR code (a Week 11 round left unpaid on purpose) |
| [04-choose-move.png](evidence/screenshots/04-choose-move.png) | Step 2: stake held, move buttons and countdown (a Week 11 round left without a move on purpose) |
| [05-round-lose.png](evidence/screenshots/05-round-lose.png) | Round A: a loss |
| [06-round-draw.png](evidence/screenshots/06-round-draw.png) | Round E: a draw |

![A won round with the reveal check](evidence/screenshots/02-round-win-paid.png)

![Stake invoice with QR code](evidence/screenshots/03-stake-invoice-qr.png)

---

## 7. Not Yet Done

- Neon's confirmation of the project scope.
- Paying the stake from a Fiber node outside this lab. The UI accepts any node with a route to the server node, but
  only the lab's demo player node was used.
