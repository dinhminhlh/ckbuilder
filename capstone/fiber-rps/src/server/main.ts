import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { Arena } from "../game/arena";
import { API, GAME, NODES } from "../game/config";
import { DemoPlayer } from "../game/player";
import { JsonStore, withLock } from "../game/store";
import { FiberRpcClient } from "../vendor/ckbolt/fiber-rpc.client";
import { createApi } from "./api";

/**
 * The game server: the API, the built web UI (web/dist), and a sweeper that finishes abandoned rounds every
 * GAME.sweepIntervalMs and once at start-up (recovery after a restart).
 *
 * Environment (all optional):
 *   RPS_DEMO_PLAYER=0       hide the lab's demo player endpoints
 *   RPS_SERVER_RPC_PORT     the game server node's RPC port on 127.0.0.1 (default 8237)
 *   RPS_API_PORT            the API port on 127.0.0.1 (default 3010)
 */

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const runtime = resolve(root, "runtime");
const store = new JsonStore(resolve(runtime, "state.json"));
const deps = { load: () => store.load(), save: (s: Parameters<JsonStore["save"]>[0]) => store.save(s) };

const port = Number(process.env.RPS_API_PORT ?? API.port);
const serverRpcPort = Number(process.env.RPS_SERVER_RPC_PORT ?? new URL(NODES.server.url).port);
if (!Number.isInteger(port) || !Number.isInteger(serverRpcPort)) throw new Error("Ports must be integers.");

const server = new FiberRpcClient({ url: `http://127.0.0.1:${serverRpcPort}`, timeoutMs: GAME.rpcTimeoutMs });
const demoEnabled = process.env.RPS_DEMO_PLAYER !== "0";
const demoPlayer = demoEnabled ? new DemoPlayer(new FiberRpcClient({ url: NODES.player.url, timeoutMs: GAME.rpcTimeoutMs })) : undefined;
const arena = new Arena({ server, ...deps, pollTimeoutMs: 30_000 });

mkdirSync(runtime, { recursive: true });
const logFile = resolve(runtime, "api-events.jsonl");
/** Events never carry an unrevealed preimage: only ids, hashes, moves and statuses. */
const log = (event: Record<string, unknown>) => {
  const line = JSON.stringify({ at: new Date().toISOString(), ...event });
  appendFileSync(logFile, `${line}\n`);
  console.log(line);
};

const api = createApi({
  arena,
  server,
  ...deps,
  demoPlayer,
  // The same lock as the CLI: the CLI cannot write while the API is mid-write, and the other way round.
  exclusive: (work) => withLock(resolve(runtime, "cli.lock"), work),
  allowedHosts: [`127.0.0.1:${port}`, `localhost:${port}`, "127.0.0.1:5173", "localhost:5173"],
  log,
});

const dist = resolve(root, "web/dist");
const types: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png" };

const http = createServer(async (req, res) => {
  if (await api.handle(req, res)) return;
  if (req.method !== "GET" || !existsSync(dist)) {
    res.writeHead(404, { "content-type": "text/plain" }).end(existsSync(dist) ? "Not found" : "Build the UI first: npm run build:web");
    return;
  }
  const path = normalize(join(dist, decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname)));
  const file = path.startsWith(dist + sep) && existsSync(path) && statSync(path).isFile() ? path : join(dist, "index.html");
  res.writeHead(200, {
    "content-type": `${types[extname(file)] ?? "application/octet-stream"}; charset=utf-8`,
    "content-security-policy": "default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; connect-src 'self' https: wss:; frame-src https:; base-uri 'none'; form-action 'none'",
    "x-content-type-options": "nosniff",
  });
  res.end(readFileSync(file));
});

let sweeping = false;
async function sweep(reason: string) {
  if (sweeping) return; // a slow sweep is still running: skip this tick rather than queue another
  sweeping = true;
  try {
    const actions = await api.write(() => arena.sweep());
    for (const action of actions) log({ event: "sweep", reason, ...action });
  } catch (error) {
    log({ event: "sweep_failed", reason, error: error instanceof Error ? error.message : String(error) });
  } finally {
    sweeping = false;
  }
}

http.listen(port, API.host, () => {
  log({ event: "started", api: `http://${API.host}:${port}`, serverNode: `127.0.0.1:${serverRpcPort}`, demoPlayer: demoEnabled });
  void sweep("start-up");
  setInterval(() => void sweep("interval"), GAME.sweepIntervalMs).unref();
});
