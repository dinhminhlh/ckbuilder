import { useEffect, useRef, useState } from "react";
import type { Info } from "../api";
import type { WalletState } from "../hooks/useWallet";
import { AddressAvatar, CopyButton, shortHex } from "./ui";

export function TopBar({ info, apiDown, wallet }: { info: Info | null; apiDown: boolean; wallet: WalletState }) {
  const online = info?.serverNode.online === true;
  const status = apiDown ? "API offline" : !info ? "Connecting…" : online ? "Server node online" : "Server node offline";
  return (
    <header className="topbar">
      <div className="brand">
        <div className="brand-mark" aria-hidden>
          <span>✊</span>
          <span>✋</span>
          <span>✌️</span>
        </div>
        <div>
          <div className="brand-name">
            Fiber <span className="grad-text">RPS</span>
          </div>
          <div className="brand-sub">Provably fair rock-paper-scissors on Fiber</div>
        </div>
      </div>

      <div className="topbar-right">
        <div className="pill pill-net" title="All payments use CKB Testnet. Test CKB has no real value.">
          <span className="pill-dot dot-amber" />
          CKB Testnet
        </div>
        <div className={`pill ${online ? "pill-ok" : "pill-bad"}`} title={info && !info.serverNode.online ? info.serverNode.error : undefined}>
          <span className={`pill-dot ${online ? "dot-live" : "dot-red"}`} />
          {status}
          {info && <span className="pill-meta">fnn {info.game.fiberVersion}</span>}
        </div>
        <WalletButton wallet={wallet} />
      </div>
    </header>
  );
}

function WalletButton({ wallet }: { wallet: WalletState }) {
  const [menu, setMenu] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => box.current && !box.current.contains(e.target as Node) && setMenu(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  if (!wallet.connected || !wallet.address) {
    return (
      <button className="btn btn-primary btn-wallet" onClick={wallet.open}>
        <span className="wallet-glyph" aria-hidden>
          ◈
        </span>
        Connect wallet
      </button>
    );
  }
  return (
    <div className="wallet" ref={box}>
      <button className={`wallet-chip ${menu ? "is-open" : ""}`} onClick={() => setMenu((m) => !m)}>
        {wallet.icon ? <img src={wallet.icon} alt="" className="wallet-icon" /> : <AddressAvatar address={wallet.address} size={22} />}
        <span className="wallet-addr">{shortHex(wallet.address, 7, 5)}</span>
        <span className="wallet-bal">{wallet.balanceCKB !== null ? `${Number(wallet.balanceCKB).toLocaleString(undefined, { maximumFractionDigits: 2 })} CKB` : "…"}</span>
        <span className="chev" aria-hidden>
          ▾
        </span>
      </button>
      {menu && (
        <div className="wallet-menu">
          <div className="wallet-menu-head">
            <AddressAvatar address={wallet.address} size={40} />
            <div>
              <div className="muted small">{wallet.name ?? "Wallet"} · CKB Testnet</div>
              <div className="wallet-menu-bal">{wallet.balanceCKB ?? "…"} CKB</div>
            </div>
          </div>
          {!wallet.testnet && <div className="note note-warn">This address is not a Testnet address. Switch the wallet to CKB Testnet.</div>}
          <code className="mono wallet-menu-addr">{wallet.address}</code>
          <div className="wallet-menu-actions">
            <CopyButton text={wallet.address} label="Copy address" />
            <a className="btn btn-ghost btn-sm" href={`https://testnet.explorer.nervos.org/address/${wallet.address}`} target="_blank" rel="noreferrer">
              Explorer ↗
            </a>
            <button className="btn btn-ghost btn-sm" onClick={wallet.refresh}>
              Refresh
            </button>
          </div>
          <p className="muted tiny">Your wallet signs your moves, so the server cannot change them. Stakes and winnings are paid over Fiber.</p>
          <button
            className="btn btn-danger btn-sm btn-block"
            onClick={() => {
              setMenu(false);
              wallet.disconnect();
            }}
          >
            Disconnect
          </button>
        </div>
      )}
    </div>
  );
}
