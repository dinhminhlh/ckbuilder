import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ccc } from "@ckb-ccc/connector-react";
import { App } from "./App";
import "./styles.css";

// CKB Testnet only: the wallet connector starts on the public Testnet client.
const testnet = new ccc.ClientPublicTestnet();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ccc.Provider defaultClient={testnet} name="Fiber RPS" hideMark>
      <App />
    </ccc.Provider>
  </StrictMode>,
);
