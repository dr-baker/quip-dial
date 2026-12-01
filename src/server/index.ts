import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { GAME_CONFIG } from "../generated/config.js";
import { PROMPT_PACKS } from "../generated/packs.js";
import { GameConfigSchema, type GameConfig } from "../shared/schemas.js";
import { logEvent } from "./logger.js";
import { normalizePublicBaseUrl } from "./network.js";
import { startQuipServer } from "./server.js";

interface CliOptions {
  port: number;
  host: string;
  openBrowser: boolean;
  enableTunnel: boolean;
  configPath: string | null;
  publicBaseUrl: string | null;
  trustProxy: boolean;
}

function parseCliArgs(argv: readonly string[], defaultPort: number): CliOptions {
  const envPort = process.env.PORT ? Number.parseInt(process.env.PORT, 10) : Number.NaN;
  let port = Number.isFinite(envPort) && envPort > 0 ? envPort : defaultPort;
  let host = process.env.HOST?.trim() || "0.0.0.0";
  let openBrowser = false;
  let enableTunnel = false;
  let configPath: string | null = null;
  let publicBaseUrl = normalizePublicBaseUrl(process.env.PUBLIC_BASE_URL);
  let trustProxy = process.env.TRUST_PROXY === "1" || process.env.TRUST_PROXY === "true";

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--port" && argv[i + 1]) {
      const parsed = Number.parseInt(argv[i + 1]!, 10);
      if (Number.isFinite(parsed) && parsed > 0) port = parsed;
      i += 1;
    } else if (arg === "--host" && argv[i + 1]) {
      host = argv[i + 1]!;
      i += 1;
    } else if (arg === "--open") {
      openBrowser = true;
    } else if (arg === "--tunnel") {
      enableTunnel = true;
    } else if (arg === "--public-url" && argv[i + 1]) {
      publicBaseUrl = normalizePublicBaseUrl(argv[i + 1]!);
      i += 1;
    } else if (arg === "--trust-proxy") {
      trustProxy = true;
    } else if (arg === "--config" && argv[i + 1]) {
      configPath = argv[i + 1]!;
      i += 1;
    }
  }

  return { port, host, openBrowser, enableTunnel, configPath, publicBaseUrl, trustProxy };
}

function loadConfig(configPath: string | null): GameConfig {
  if (!configPath) return GAME_CONFIG;
  const raw = readFileSync(resolve(configPath), "utf8");
  return GameConfigSchema.parse(JSON.parse(raw));
}

function openUrlInBrowser(url: string): void {
  const command =
    process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
  const child = spawn(command, args, { stdio: "ignore", detached: true });
  child.unref();
}

async function main(): Promise<void> {
  const opts = parseCliArgs(process.argv.slice(2), GAME_CONFIG.server.defaultPort);
  const config = loadConfig(opts.configPath);
  const clientDistDir = resolve(process.cwd(), "dist", "client");

  const handle = await startQuipServer({
    config,
    packs: PROMPT_PACKS,
    port: opts.port,
    host: opts.host,
    clientDistDir,
    enableTunnel: opts.enableTunnel,
    publicBaseUrl: opts.publicBaseUrl,
    trustProxy: opts.trustProxy,
    allowHostTunnelControl: !opts.publicBaseUrl
  });

  process.stdout.write(
    [
      "",
      "  Quip Dial is live!",
      `  TV / Cast Screen : ${handle.tvUrl}`,
      `  Phone Join Link  : ${handle.phoneUrl}`,
      "  Tip: Cast this browser tab to your TV via AirPlay, HDMI, or Chrome Cast.",
      ""
    ].join("\n")
  );

  if (opts.openBrowser) {
    openUrlInBrowser(handle.tvUrl);
  }

  const shutdown = async () => {
    logEvent("info", "server.shutdown");
    await handle.close();
    process.exit(0);
  };

  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());
}

void main();
