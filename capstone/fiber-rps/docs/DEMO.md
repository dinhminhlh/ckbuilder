# Demo script

A walkthrough of about 5 minutes, for a recording. It uses the lab setup:

- the Week 6 nodes, Bob (game server, RPC 8237) and Alice (demo player, RPC 8227);
- the channel between them.

## Before recording

```powershell
cd capstone\fiber-rps
npm run rps -- status        # both nodes on fnn 0.9.1, channel ChannelReady, pending_tlcs 0
npm test                     # all tests pass
npm start                    # UI and API on http://127.0.0.1:3010
```

Open http://127.0.0.1:3010. The header should say **Server node online**.

## Scenes

1. **The idea (30 s).** Show the rules on the start card. The server's move is hidden in a hold invoice, so it cannot
   change it, and the stake is held in the channel until the round is decided.
2. **Commit and stake (60 s).**
   - Press **Start a round**. Point at the commitment hash and the QR code.
   - Press **Pay with lab demo node**. Within a few seconds the stake shows as held, the step moves to
     **Move**, and a 10-minute countdown appears.
3. **Play (45 s).**
   - Before the round, press **Connect wallet** and pick a CKB Testnet wallet (for example JoyID). The top bar shows
     the address and balance.
   - Choose a move. The wallet asks you to sign the move text, which names the round, the commitment and the move.
   - After the "rock, paper, scissors" animation, the result appears with both moves. On a win, confetti.
   - The result card says the move was signed and that the server verified the signature.
4. **Money (60 s).**
   - **Loss:** the stake was settled.
   - **Draw:** the stake was returned.
   - **Win:** the stake was returned. Press **Claim with lab demo node**; the winnings show as paid with fee 0.
   - Play until a win has been shown; each round takes about 10 seconds.
5. **Fairness check (45 s).** Point at the **Verify** card: the preimage, the SHA-256 computed in the browser, and the commitment
   shown before the move. They match, and byte 0 gives the server's move.
6. **Recovery (45 s).** In a terminal, show `npm run rps -- round:show <id>` for a voided or restarted round from the
   Week 11 evidence, or the `runtime/api-events.jsonl` sweep lines.
7. **Balances (30 s).** Run `npm run rps -- status`. The channel balances changed by exactly the stakes and winnings,
   and no TLC is pending.

## After recording

Leave the API running until every round shows `finished`, `voided` or `expired`, then stop it with Ctrl+C. To close the
channel at the end of the course, run `npm run rps -- channel:close`. This is an on-chain transaction, and after it the
game cannot be played again without a new channel.
