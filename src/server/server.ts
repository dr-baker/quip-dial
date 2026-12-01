import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import { WebSocketServer, type WebSocket } from "ws";
import type { GameConfig, PromptPack } from "../shared/schemas.js";
import { logEvent } from "./logger.js";
import { detectLanAddress, normalizePublicBaseUrl } from "./network.js";
import { RoomManager } from "./room-manager.js";

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2"
};

const MAX_CONNECTIONS_PER_IP = 40;
const SHUTDOWN_FORCE_CLOSE_MS = 1500;

export interface QuipServerHandle {
  port: number;
  host: string;
  lanAddress: string;
  tvUrl: string;
  phoneUrl: string;
  close: () => Promise<void>;
}

function getClientIp(req: IncomingMessage, trustProxy: boolean): string {
  if (trustProxy) {
    const forwarded = req.headers["x-forwarded-for"];
    const first = Array.isArray(forwarded) ? forwarded[0] : forwarded?.split(",")[0];
    if (first && first.trim()) return first.trim();
  }
  return req.socket.remoteAddress ?? "127.0.0.1";
}

function isOriginAllowed(
  req: IncomingMessage,
  publicBaseUrl: string | null,
  lanAddress: string,
  trustProxy: boolean
): boolean {
  const origin = req.headers.origin;
  if (!origin) return true; // Non-browser clients, tests, curl.

  let originUrl: URL;
  try {
    originUrl = new URL(origin);
  } catch {
    return false;
  }

  const forwardedHost = trustProxy
    ? (Array.isArray(req.headers["x-forwarded-host"])
        ? req.headers["x-forwarded-host"][0]
        : req.headers["x-forwarded-host"])
    : undefined;
  const reqHost = (forwardedHost ?? req.headers.host ?? "").toLowerCase();
  if (reqHost && originUrl.host.toLowerCase() === reqHost) {
    return true;
  }

  if (publicBaseUrl) {
    try {
      const pub = new URL(publicBaseUrl);
      if (originUrl.host.toLowerCase() === pub.host.toLowerCase()) {
        return true;
      }
    } catch {
      // Ignore malformed publicBaseUrl.
    }
  }

  const hostname = originUrl.hostname.toLowerCase();
  if (hostname === "localhost" || hostname === "127.0.0.1" || hostname === lanAddress) {
    return true;
  }

  return false;
}

export async function startQuipServer(params: {
  config: GameConfig;
  packs: readonly PromptPack[];
  port: number;
  host: string;
  clientDistDir: string;
  enableTunnel?: boolean;
  publicBaseUrl?: string | null;
  trustProxy?: boolean;
  allowHostTunnelControl?: boolean;
}): Promise<QuipServerHandle> {
  const lanAddress = detectLanAddress();
  const distDir = resolve(params.clientDistDir);
  const indexHtmlPath = join(distDir, "index.html");
  const normalizedPublicBase = normalizePublicBaseUrl(params.publicBaseUrl);
  const trustProxy = Boolean(params.trustProxy);

  let roomManager: RoomManager | null = null;
  let actualPort = params.port;

  const handleHttp = (req: IncomingMessage, res: ServerResponse): void => {
    let reqUrl: URL;
    try {
      reqUrl = new URL(req.url ?? "/", "http://localhost");
    } catch {
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Bad Request");
      return;
    }
    const pathname = reqUrl.pathname;

    if (pathname === "/api/health") {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(
        JSON.stringify({
          ok: true,
          lanAddress,
          port: actualPort,
          packs: params.packs.length,
          publicBaseConfigured: Boolean(normalizedPublicBase)
        })
      );
      return;
    }

    const qrMatch = pathname.match(/^\/api\/rooms\/([a-zA-Z0-9]+)\/qr\.svg$/);
    if (qrMatch && roomManager) {
      void roomManager
        .getRoomQrSvg(qrMatch[1]!)
        .then((svg) => {
          if (!svg) {
            res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
            res.end("Room not found");
            return;
          }
          res.writeHead(200, {
            "Content-Type": "image/svg+xml; charset=utf-8",
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff"
          });
          res.end(svg);
        })
        .catch(() => {
          if (!res.headersSent) {
            res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
            res.end("Failed to render QR");
          }
        });
      return;
    }

    const roomMatch = pathname.match(/^\/api\/rooms\/([a-zA-Z0-9]+)$/);
    if (roomMatch && roomManager) {
      const summary = roomManager.getPublicRoomSummary(roomMatch[1]!);
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store"
      });
      res.end(JSON.stringify(summary));
      return;
    }

    if (existsSync(distDir)) {
      const safeRel = normalize(pathname).replace(/^(\.\.[/\\])+/, "");
      const candidate = join(distDir, safeRel === "/" ? "index.html" : safeRel);
      if (candidate.startsWith(distDir) && existsSync(candidate) && statSync(candidate).isFile()) {
        const mime = MIME_TYPES[extname(candidate)] ?? "application/octet-stream";
        res.writeHead(200, {
          "Content-Type": mime,
          "Cache-Control": pathname.startsWith("/assets/")
            ? "public, max-age=31536000, immutable"
            : "no-cache"
        });
        res.end(readFileSync(candidate));
        return;
      }

      if (existsSync(indexHtmlPath)) {
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-cache"
        });
        res.end(readFileSync(indexHtmlPath));
        return;
      }
    }

    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Client build not found. Run `npm run build` first.");
  };

  const server: Server = createServer(handleHttp);
  const ipConnectionCounts = new Map<string, number>();

  const wss = new WebSocketServer({
    server,
    path: "/ws",
    maxPayload: params.config.server.maxWsPayloadBytes,
    verifyClient: (info, done) => {
      if (!isOriginAllowed(info.req, normalizedPublicBase, lanAddress, trustProxy)) {
        done(false, 403, "Origin not allowed");
        return;
      }
      const ip = getClientIp(info.req, trustProxy);
      const count = ipConnectionCounts.get(ip) ?? 0;
      if (count >= MAX_CONNECTIONS_PER_IP) {
        done(false, 429, "Too many connections from this IP");
        return;
      }
      done(true);
    }
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(params.port, params.host, () => {
      server.off("error", rejectListen);
      resolveListen();
    });
  });

  const addr = server.address();
  actualPort = typeof addr === "object" && addr ? addr.port : params.port;

  const activeManager = new RoomManager({
    config: params.config,
    packs: params.packs,
    lanAddress,
    port: actualPort,
    publicBaseUrl: normalizedPublicBase,
    allowHostTunnelControl: Boolean(params.allowHostTunnelControl)
  });
  roomManager = activeManager;

  const aliveMap = new WeakMap<WebSocket, boolean>();

  wss.on("connection", (ws, req) => {
    const ip = getClientIp(req, trustProxy);
    ipConnectionCounts.set(ip, (ipConnectionCounts.get(ip) ?? 0) + 1);
    activeManager.registerSocketIp(ws, ip);
    aliveMap.set(ws, true);

    ws.on("pong", () => {
      aliveMap.set(ws, true);
    });

    ws.on("message", (data) => {
      aliveMap.set(ws, true);
      const raw = typeof data === "string" ? data : data.toString("utf8");
      void activeManager.handleMessage(ws, raw);
    });

    ws.on("close", () => {
      const nextCount = (ipConnectionCounts.get(ip) ?? 1) - 1;
      if (nextCount <= 0) {
        ipConnectionCounts.delete(ip);
      } else {
        ipConnectionCounts.set(ip, nextCount);
      }
      activeManager.handleDisconnect(ws);
    });

    ws.on("error", (err) => {
      logEvent("warn", "ws.socket_error", { message: err.message });
    });
  });

  const livenessInterval = setInterval(() => {
    for (const client of wss.clients) {
      if (aliveMap.get(client) === false) {
        client.terminate();
        continue;
      }
      aliveMap.set(client, false);
      if (client.readyState === client.OPEN) {
        client.ping();
      }
    }
  }, params.config.server.wsLivenessIntervalMs);
  livenessInterval.unref();

  activeManager.start(Boolean(params.enableTunnel));

  const tvUrl = normalizedPublicBase
    ? `${normalizedPublicBase}/host`
    : `http://localhost:${actualPort}/host`;
  const phoneUrl = normalizedPublicBase
    ? `${normalizedPublicBase}/play`
    : `http://${lanAddress}:${actualPort}/play`;

  logEvent("info", "server.listening", {
    host: params.host,
    port: actualPort,
    tvUrl,
    phoneUrl,
    publicBaseUrl: normalizedPublicBase
  });

  return {
    port: actualPort,
    host: params.host,
    lanAddress,
    tvUrl,
    phoneUrl,
    close: async () => {
      clearInterval(livenessInterval);
      activeManager.close();
      for (const client of wss.clients) {
        try {
          client.close(1001, "server_shutdown");
        } catch {
          client.terminate();
        }
      }
      await new Promise<void>((resolveClose) => {
        const forceTimer = setTimeout(() => {
          for (const client of wss.clients) {
            client.terminate();
          }
          resolveClose();
        }, SHUTDOWN_FORCE_CLOSE_MS);
        forceTimer.unref();

        wss.close(() => {
          server.close(() => {
            clearTimeout(forceTimer);
            resolveClose();
          });
        });
      });
    }
  };
}
