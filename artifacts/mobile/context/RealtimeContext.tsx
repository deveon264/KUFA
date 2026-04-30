import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import { AppState, AppStateStatus, Platform } from "react-native";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetMessagesQueryKey,
  getGetConversationsQueryKey,
  getGetUnreadCountQueryKey,
} from "@workspace/api-client-react";

import { useAuth } from "@/context/AuthContext";
import { API_BASE } from "@/constants/api";

type RealtimeStatus = "idle" | "connecting" | "open" | "closed";

interface RealtimeContextValue {
  status: RealtimeStatus;
}

const RealtimeContext = createContext<RealtimeContextValue>({ status: "idle" });

const RECONNECT_BASE_MS = 1_000;
const RECONNECT_MAX_MS = 30_000;
const PING_INTERVAL_MS = 25_000;

function buildWsUrl(token: string): string | null {
  // API_BASE looks like https://<domain>/api or just /api on web.
  // We want ws(s)://<host>/api/messages/ws?token=...
  let httpUrl: string;
  if (API_BASE.startsWith("http")) {
    httpUrl = `${API_BASE}/messages/ws`;
  } else if (Platform.OS === "web" && typeof window !== "undefined") {
    httpUrl = `${window.location.origin}${API_BASE}/messages/ws`;
  } else {
    return null;
  }
  const wsUrl = httpUrl.replace(/^http/, "ws");
  const sep = wsUrl.includes("?") ? "&" : "?";
  return `${wsUrl}${sep}token=${encodeURIComponent(token)}`;
}

export function RealtimeProvider({ children }: { children: React.ReactNode }) {
  const { token } = useAuth();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<RealtimeStatus>("idle");

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectAttemptsRef = useRef(0);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const tornDownRef = useRef(false);

  useEffect(() => {
    tornDownRef.current = false;

    if (!token) {
      setStatus("idle");
      return;
    }

    const clearReconnect = () => {
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
    };

    const clearPing = () => {
      if (pingTimerRef.current) {
        clearInterval(pingTimerRef.current);
        pingTimerRef.current = null;
      }
    };

    const connect = () => {
      if (tornDownRef.current) return;
      const url = buildWsUrl(token);
      if (!url) {
        setStatus("idle");
        return;
      }

      setStatus("connecting");
      let ws: WebSocket;
      try {
        ws = new WebSocket(url);
      } catch (err) {
        console.warn("[realtime] ws construct failed:", err);
        scheduleReconnect();
        return;
      }
      wsRef.current = ws;

      ws.onopen = () => {
        if (tornDownRef.current) {
          ws.close();
          return;
        }
        const wasReconnect = reconnectAttemptsRef.current > 0;
        reconnectAttemptsRef.current = 0;
        setStatus("open");
        clearPing();
        pingTimerRef.current = setInterval(() => {
          if (ws.readyState === ws.OPEN) {
            try {
              ws.send("ping");
            } catch {
              // ignore
            }
          }
        }, PING_INTERVAL_MS);

        if (wasReconnect) {
          // After a drop, invalidate active queries so any events that fired
          // while disconnected are pulled in immediately. This covers any
          // open chat screen (messages), the conversations list, and the
          // unread badge.
          queryClient.invalidateQueries({
            predicate: (query) => {
              const key = query.queryKey[0];
              return typeof key === "string" && key.startsWith("/api/messages/");
            },
          });
          queryClient.invalidateQueries({ queryKey: getGetConversationsQueryKey() });
          queryClient.invalidateQueries({ queryKey: getGetUnreadCountQueryKey() });
        }
      };

      ws.onmessage = (ev) => {
        let payload: unknown;
        try {
          payload = JSON.parse(typeof ev.data === "string" ? ev.data : "");
        } catch {
          return;
        }
        if (!payload || typeof payload !== "object") return;
        const msg = payload as { type?: string; conversationId?: number };
        if (msg.type === "message:new") {
          if (typeof msg.conversationId === "number") {
            queryClient.invalidateQueries({
              queryKey: getGetMessagesQueryKey(msg.conversationId),
            });
          }
          queryClient.invalidateQueries({ queryKey: getGetUnreadCountQueryKey() });
          queryClient.invalidateQueries({ queryKey: getGetConversationsQueryKey() });
        } else if (msg.type === "conversation:updated") {
          queryClient.invalidateQueries({ queryKey: getGetConversationsQueryKey() });
          queryClient.invalidateQueries({ queryKey: getGetUnreadCountQueryKey() });
        }
      };

      ws.onerror = () => {
        // onclose follows; let it handle reconnect.
      };

      ws.onclose = () => {
        clearPing();
        if (wsRef.current === ws) {
          wsRef.current = null;
        }
        if (tornDownRef.current) {
          setStatus("closed");
          return;
        }
        setStatus("closed");
        scheduleReconnect();
      };
    };

    const scheduleReconnect = () => {
      if (tornDownRef.current) return;
      clearReconnect();
      const attempt = reconnectAttemptsRef.current + 1;
      reconnectAttemptsRef.current = attempt;
      const delay = Math.min(
        RECONNECT_MAX_MS,
        RECONNECT_BASE_MS * Math.pow(2, Math.min(attempt - 1, 5)),
      );
      reconnectTimerRef.current = setTimeout(connect, delay);
    };

    connect();

    const handleAppStateChange = (state: AppStateStatus) => {
      if (state === "active") {
        const ws = wsRef.current;
        if (!ws || ws.readyState === ws.CLOSED || ws.readyState === ws.CLOSING) {
          reconnectAttemptsRef.current = 0;
          clearReconnect();
          connect();
        }
      }
    };
    const sub = AppState.addEventListener("change", handleAppStateChange);

    return () => {
      tornDownRef.current = true;
      sub.remove();
      clearReconnect();
      clearPing();
      const ws = wsRef.current;
      wsRef.current = null;
      if (ws) {
        try {
          ws.close();
        } catch {
          // ignore
        }
      }
    };
  }, [token, queryClient]);

  return (
    <RealtimeContext.Provider value={{ status }}>{children}</RealtimeContext.Provider>
  );
}

export function useRealtime() {
  return useContext(RealtimeContext);
}
