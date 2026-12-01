import { useCallback, useEffect, useRef, useState } from "react";
import type { ClientMessage } from "../../shared/schemas.js";
import type { ServerMessage } from "../../shared/types.js";

export type ConnectionStatus = "connecting" | "open" | "reconnecting" | "replaced";

const SESSION_REPLACED_CLOSE_CODE = 4001;

function buildWsUrl(): string {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}/ws`;
}

export function usePartySocket(params: {
  onMessage: (msg: ServerMessage) => void;
  onOpen?: (send: (msg: ClientMessage) => boolean) => void;
  enabled?: boolean;
}): {
  status: ConnectionStatus;
  send: (msg: ClientMessage) => boolean;
  serverOffsetMs: number;
  seedServerNow: (serverNow: number) => void;
  reconnectNow: () => void;
} {
  const enabled = params.enabled ?? true;
  const [status, setStatus] = useState<ConnectionStatus>(enabled ? "connecting" : "open");
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const wsRef = useRef<WebSocket | null>(null);
  const onMessageRef = useRef(params.onMessage);
  const onOpenRef = useRef(params.onOpen);
  const reconnectAttemptRef = useRef(0);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const connectionGenRef = useRef(0);
  const hasRttSyncRef = useRef(false);
  const connectFnRef = useRef<(() => void) | null>(null);

  onMessageRef.current = params.onMessage;
  onOpenRef.current = params.onOpen;

  const send = useCallback((msg: ClientMessage): boolean => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
      return true;
    }
    return false;
  }, []);

  const seedServerNow = useCallback((serverNow: number) => {
    if (hasRttSyncRef.current) return;
    setServerOffsetMs(serverNow - Date.now());
  }, []);

  const reconnectNow = useCallback(() => {
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    reconnectAttemptRef.current = 0;
    setStatus("connecting");
    connectFnRef.current?.();
  }, []);

  useEffect(() => {
    if (!enabled) return;

    const sendPing = (ws: WebSocket) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "ping", clientSentAt: Date.now() } satisfies ClientMessage));
      }
    };

    const connect = () => {
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      const prevWs = wsRef.current;
      const gen = connectionGenRef.current + 1;
      connectionGenRef.current = gen;
      if (prevWs && prevWs.readyState <= WebSocket.OPEN) {
        prevWs.close();
      }

      const ws = new WebSocket(buildWsUrl());
      wsRef.current = ws;

      ws.addEventListener("open", () => {
        if (connectionGenRef.current !== gen) {
          ws.close();
          return;
        }
        reconnectAttemptRef.current = 0;
        setStatus("open");
        sendPing(ws);
        onOpenRef.current?.((msg) => {
          if (connectionGenRef.current === gen && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify(msg));
            return true;
          }
          return false;
        });
      });

      ws.addEventListener("message", (event) => {
        if (connectionGenRef.current !== gen) return;
        if (typeof event.data !== "string") return;
        try {
          const parsed = JSON.parse(event.data) as ServerMessage;
          if (parsed.type === "pong") {
            const now = Date.now();
            const rtt =
              typeof parsed.clientSentAt === "number" ? Math.max(0, now - parsed.clientSentAt) : 0;
            const sample = parsed.serverNow + rtt / 2 - now;
            setServerOffsetMs((prev) => (hasRttSyncRef.current ? prev * 0.7 + sample * 0.3 : sample));
            hasRttSyncRef.current = true;
          }
          onMessageRef.current(parsed);
        } catch {
          // Ignore malformed frames.
        }
      });

      ws.addEventListener("close", (ev) => {
        if (connectionGenRef.current !== gen) return;
        if (ev.code === SESSION_REPLACED_CLOSE_CODE) {
          setStatus("replaced");
          return;
        }
        setStatus("reconnecting");
        const base = Math.min(5000, 450 * 2 ** reconnectAttemptRef.current);
        const jitter = base * (0.8 + Math.random() * 0.4);
        reconnectAttemptRef.current += 1;
        retryTimerRef.current = setTimeout(() => {
          if (connectionGenRef.current === gen) {
            connect();
          }
        }, Math.round(jitter));
      });

      ws.addEventListener("error", () => {
        if (connectionGenRef.current !== gen) return;
        ws.close();
      });
    };

    connectFnRef.current = connect;
    connect();

    const heartbeat = setInterval(() => {
      const ws = wsRef.current;
      if (ws) sendPing(ws);
    }, 15000);

    return () => {
      connectionGenRef.current += 1;
      clearInterval(heartbeat);
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      const ownedWs = wsRef.current;
      wsRef.current = null;
      if (ownedWs && ownedWs.readyState <= WebSocket.OPEN) {
        ownedWs.close();
      }
    };
  }, [enabled]);

  return { status, send, serverOffsetMs, seedServerNow, reconnectNow };
}
