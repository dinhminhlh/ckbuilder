# Game API

Base URL: `http://127.0.0.1:3010`. Every response is JSON.

## Requests

A request must:

- send a `Host` header of `127.0.0.1:3010` or `localhost:3010`, or one of the same two names on port 5173 (the Vite dev
  server);
- send `POST` requests with `content-type: application/json`. A body may be `{}`.

## Errors

An error has the form `{ "error": "<message>", "code": "<code>" }`:

| Status | Code | When |
|---|---|---|
| 400 | `request` | Invalid body, for example an unknown move |
| 404 | `not_found` or `request` | Unknown round, unknown endpoint, or demo player disabled |
| 409 | `rule` | A game rule refuses the action, for example a move before the stake is held, a second move, a move after `moveDeadline`, or winnings for a round that was not won |
| 415 / 421 | `request` | Not JSON / unexpected `Host` |
| 423 | `internal` | Another command, such as the CLI, holds the lock; try again shortly |
| 429 | `busy` | 3 rounds are in `awaiting_payment`, `awaiting_move` or `resolving` |
| 502 | `node_refused` | The Fiber node refused the call |
| 503 | `node_unreachable` | The game server's Fiber node did not answer |
| 503 | `liquidity` | The server could not pay the winnings of a new round |

## Round view

Every round endpoint returns this shape:

```jsonc
{
  "id": "round-20261124T144522-fe9f46",
  "createdAt": "2026-11-24T14:45:22.881Z",
  "phase": "finished",            // see below
  "stake": {
    "status": "refunded",         // awaiting_payment | held | held_expiring | tlc_missing | settled | refunded | expired
    "amountCKB": "1",
    "paymentHash": "0xfe9f46…",   // the server's commitment
    "invoice": "fibt1…",          // the stake hold invoice
    "heldAt": "…",                // when the stake was first seen held
    "moveDeadline": "…",          // heldAt + 10 min while no move is played, else null
    "heldTlcExpiresAt": "…",
    "resolvedAt": "…"
  },
  "playerMove": "scissors",
  "playerSignature": { "address": "ckt1…", "signType": "JoyId", "verifiedAt": "…", "message": "Fiber RPS move
…" },  // null if unsigned
  "playedAt": "…",
  "outcome": "win",               // from the player's side: win | lose | draw
  "payouts": [{ "status": "paid", "amountCKB": "1", "feeCKB": "0", "paymentHash": "0x805a…", "failedError": null, "sentAt": "…", "resolvedAt": "…" }],
  "reveal": { "preimage": "0x02…", "serverMove": "paper" }   // null until the stake is final
}
```

Phases:

| Phase | Meaning |
|---|---|
| `awaiting_payment` | The stake invoice is not paid yet |
| `awaiting_move` | The stake is held and the player may move |
| `resolving` | The move is in; the server is settling or refunding |
| `awaiting_winnings_invoice` | Won, stake refunded, the player has not given an invoice that could be paid |
| `paying_winnings` | The winnings were sent and the result is not known yet |
| `finished` | Lost, drew, or won and paid |
| `voided` | No move: the stake was refunded |
| `expired` | Nobody paid the stake in time |
| `needs_attention` | The held TLC disappeared. With no move, the sweeper voids the round; with a lost round, the stake can no longer be settled and an operator must look |

## Endpoints

| Method and path | Body | Does |
|---|---|---|
| `GET /api/info` | | Game settings and the server node's state; see below |
| `GET /api/rounds` | | All rounds, newest first, without refreshing them |
| `POST /api/rounds` | `{}` | Commits a server move and creates the stake hold invoice |
| `GET /api/rounds/:id` | | Re-reads the stake from the node and returns the round |
| `POST /api/rounds/:id/move` | `{ "move": "rock", "winningsInvoice"?: "fibt…", "wallet"?: { "address": "ckt1…", "signature": { "signature", "identity", "signType" } } }` | Plays once, then settles or refunds at once. `wallet` is optional; see below |
| `POST /api/rounds/:id/winnings` | `{ "invoice": "fibt…" }` | Pays a won round's winnings to this invoice. Safe to repeat: it pays at most once |
| `POST /api/rounds/:id/recheck` | `{}` | Re-reads unresolved winnings or the stake; sends nothing |
| `POST /api/demo/rounds/:id/pay` | `{}` | Lab only: the demo player node pays the stake. Refused unless the stake is unpaid |
| `POST /api/demo/rounds/:id/winnings-invoice` | `{}` | Lab only: an invoice from the demo player node, for the winnings |

`GET /api/info` always answers `200`. In its answer, `serverNode.online` is `false` (with `error`) when the node is
down; otherwise `serverNode` holds `pubkey`, `readyChannels`, `spendableCKB` and `receivableCKB`.

`POST /api/rounds/:id/move`:

- On a win, the `winningsInvoice` is used if it is given and valid. Otherwise the round waits in
  `awaiting_winnings_invoice`, and the stake has already been refunded.
- If settling fails after the move was saved, the answer still has status `200`, with `resolveError`, and the sweeper
  finishes the round.

### Signed moves

`wallet.signature` is the `ccc.Signature` returned by `signer.signMessage(text)` in CCC. `text` is
`moveMessage(roundId, paymentHash, move)` from `src/game/move-message.ts`.

- The server builds the text itself and verifies the signature with `ccc.Signer.verifyMessage`.
- A signature that does not match this round, this commitment and this move is refused with `400`, and nothing is
  played.
- `address` must be a CKB Testnet address (`ckt1…`).
