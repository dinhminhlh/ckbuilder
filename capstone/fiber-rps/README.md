# Fiber RPS

Rock-paper-scissors against a game server, paid over the [Fiber Network](https://github.com/nervosnetwork/fiber) on
**CKB Testnet**. The server commits to its move before the player chooses, and the payments make that commitment
binding. It has a web interface, a game API, and a command-line tool for the operator. A player can connect a CKB
wallet and sign each move, so the server cannot change the player's move either.

> **Testnet only, test CKB with no real value.** Part of the code comes from CKBolt under a license that does not
> allow use with mainnet funds.

## How a round works

1. **Commit.** The server picks its move and builds a 32-byte preimage: byte 0 is the move (1 rock, 2 paper,
   3 scissors) and bytes 1-31 are random. It opens a Fiber **hold invoice** for the 1 CKB stake that carries only
   `sha256(preimage)`. The hash reveals nothing about the move.
2. **Stake.** The player pays the invoice. The payment is **held**: it is locked in the channel but has not reached
   the server.
3. **Play.** The player sends one move. The server decides the round against its committed move.
4. **Settle.**

   | Player | Server does | Player's net |
   |---|---|---|
   | loses | settles the hold invoice (reveals the preimage, keeps the stake) | -1 CKB |
   | draws | cancels the hold invoice (stake returned) | 0 |
   | wins | cancels the hold invoice at once, then pays 1 CKB to the player's invoice | +1 CKB |

5. **Reveal.** The server publishes the preimage. The player's browser checks that its SHA-256 hash equals the
   invoice's payment hash and reads the server's move from byte 0.

Fairness:

- **The server cannot change its move:** the hash was fixed before the player chose.
- **The player cannot see the server's move:** the 31 random bytes hide it, and the API shows the preimage only after
  the stake is final.
- **If the server disappears,** it never receives the held stake, and the stake returns to the player when the TLC
  expires.
- **The server cannot change the player's move (with a wallet):** the player signs the round id, the commitment and
  the move with a CKB wallet. The server verifies the signature before accepting the move and keeps it with the round.
- **What the player still trusts the server for:** paying the winnings after a win. The server refuses new rounds it
  could not pay for (see below).

## CKB wallet

The page connects a CKB wallet through [CCC](https://github.com/ckb-devrel/ccc): JoyID, MetaMask, UniSat, OKX and
others, on CKB Testnet. The wallet does not pay. Stakes and winnings are Fiber payments, and a CKB wallet cannot pay a
Fiber invoice. The wallet is used to:

- show the player's Testnet address and balance;
- sign the move. The signed text is built by `src/game/move-message.ts`, which the browser and the server share:

  ```
  Fiber RPS move
  round: <round id>
  commitment: <payment hash>
  move: <rock|paper|scissors>
  network: CKB Testnet
  ```

  The server checks the signature with `ccc.Signer.verifyMessage` and refuses the move (`400`) if it does not match.
  The address is stored as the wallet reported it; the signature proves control of the key it was made with.

A player without a wallet can still play: the move is then unsigned.

## Layout

```
src/vendor/ckbolt/   Fiber JSON-RPC client from CKBolt (see NOTICE.md for what was changed)
src/game/rps.ts      moves, outcome, move commitment in the preimage
src/game/arena.ts    the round: stake, play, settle/refund/pay, reveal, sweep
src/game/entry.ts    held-stake rules (pure functions)
src/game/phase.ts    where a round stands, shared by the API, the UI and the sweeper
src/game/lab.ts      node checks, channel open/close; player.ts is the lab's demo player
src/server/          the game API (api.ts), its round view (view.ts) and the server process (main.ts)
src/cli.ts           command-line tool for the operator
src/game/wallet.ts   wallet signature checks; move-message.ts is the signed text (shared with the browser)
web/                 React interface (Vite): web/src/components, web/src/hooks/useWallet.ts
tests/               unit and API tests with an in-memory Fiber node
docs/                API reference and demo script
runtime/             local state, including unrevealed preimages (git-ignored)
```

## Run

Requirements:

- Node.js 20.18 or later.
- Two fnn **v0.9.1** nodes on CKB Testnet, with RPC on loopback: the game server at `127.0.0.1:8237` and the demo player
  at `127.0.0.1:8227`, with a channel between them. This lab reuses the two nodes from `Week 06` (see that week's
  README for starting them) and opens the channel with `npm run rps -- channel:open 500`.

```powershell
npm ci
npm run typecheck
npm test

npm start                 # builds the web UI, then serves the UI and the API on http://127.0.0.1:3010
```

For development, run `npm run api` and `npm run dev:web` (http://127.0.0.1:5173, which forwards `/api` to the API).

Options for `npm run api`, as environment variables:

| Variable | Default | Meaning |
|---|---|---|
| `RPS_API_PORT` | `3010` | API and UI port on 127.0.0.1 |
| `RPS_SERVER_RPC_PORT` | `8237` | the game server node's RPC port on 127.0.0.1 |
| `RPS_DEMO_PLAYER` | on | `0` hides the demo player buttons and endpoints |

### Playing

1. Open http://127.0.0.1:3010. Optionally press **Connect wallet** and pick a CKB Testnet wallet. Press
   **Start a round**.
2. Pay the stake invoice from a Fiber node with a route to the server node. It is shown as text and as a QR code. In
   the lab, **Pay with lab demo node** pays it from the Alice node.
3. When the page shows the stake as held, choose rock, paper or scissors within 10 minutes. With a wallet connected,
   the wallet asks you to sign the move first.
4. On a win, paste an invoice for exactly 1 CKB, or press **Claim with lab demo node**. You can also give the
   invoice before moving.
5. The page shows the revealed preimage and the hash computed by the browser.

`?round=<id>` in the address opens a round directly.

### Operator CLI

```powershell
npm run rps -- status
npm run rps -- round:show [round]
npm run rps -- sweep
```

Run `npm run rps` without arguments to list all commands, including the channel commands and a full round from the
command line. `--save <file.json>` also writes a command's result as evidence. `channel:open`, `channel:close`,
`player:pay`, `round:resolve` and `round:void` move Testnet funds. If one of them reports an unclear outcome, run
`channel:recheck`, `round:check` or `round:recheck-payout` instead of repeating it. The CLI and the API share one lock,
so they never write at the same time.

The API is documented in [docs/API.md](docs/API.md), and [docs/DEMO.md](docs/DEMO.md) is a script for a demo.

## Safety rules

Money:

- **Settling:** the server never settles unless the held TLC is really in the channel. fnn 0.9.1 can report an invoice
  as `Received` after its TLC has timed out.
- **Settle and refund:** a refund is refused after a settle attempt, and a round that was played cannot be voided.
- **Winnings:**
  - they are recorded before they are sent and paid at most once per round;
  - the invoice must be exactly 1 CKB, on Testnet (`Fibt`), with a payment hash not used before;
  - an unanswered send is only re-read with `get_payment`, never sent again by itself.
- **Liquidity:** a new round is refused unless the server's channels can pay the winnings of every round that may
  still win, plus the new one. At most 3 rounds may have an undecided stake
  at once; unclaimed wins do not count toward this limit, but their winnings stay reserved.

Time:

- **Hold timing:** no move is accepted when less than 3 h 10 min remain before the held TLC's expiry, about 30 minutes
  before fnn would fail it.
- **Move timeout:** after 10 minutes a held stake takes no move any more, and the next sweep refunds it.
- **Won rounds:** the stake is refunded at once, so it never waits on the player's invoice.

Recovery: every 30 seconds, and once at start-up, the server sweeps unfinished rounds. A sweep:

- refunds stakes that timed out or are about to expire;
- finishes played rounds whose settle or refund did not complete, for example after a crash;
- re-reads unresolved winnings.

The sweep never sends winnings.

Errors:

- **Node offline:** if the server's node does not answer, the API returns `503` with code `node_unreachable`, and
  `GET /api/info` reports the node offline. No round is created without the node.
- **Interrupted command:** the lock file holds the owner's PID. A lock left by a process that died is taken over
  instead of blocking the game.

Web:

- The API and the UI listen on loopback only.
- Writes need a JSON body, so a page on another site cannot submit one without a CORS preflight, which the API never
  grants.
- Requests with an unexpected `Host` header are refused, which blocks DNS rebinding.
- The UI is served with a Content Security Policy. Scripts may load only from the page itself. Network connections
  (`https:` and `wss:`) are allowed, because the wallet must reach the CKB Testnet RPC and the wallet services.

The interface follows the operating system's reduced-motion setting: with it on, the animations are turned off.

## Credits

The Fiber RPC client in `src/vendor/ckbolt/` and the notes on hold-invoice behaviour come from
[CKBolt](https://github.com/Tech-Expansion/CKBolt) by TEX Labs (Business Source License 1.1, see
`src/vendor/ckbolt/LICENSE`). Everything else was written for this project.
