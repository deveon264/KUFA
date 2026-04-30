import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AppState, AppStateStatus } from "react-native";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetMessagesQueryKey,
  getGetConversationsQueryKey,
  getGetUnreadCountQueryKey,
  useGetConversations,
  useGetUnreadCount,
} from "@workspace/api-client-react";
import type { Conversation } from "@workspace/api-client-react";

import { useAuth } from "@/context/AuthContext";
import { buildWsUrl } from "@/lib/wsUrl";
import { setAppBadge } from "@/lib/pushNotifications";

type RealtimeStatus = "idle" | "connecting" | "open" | "closed";

interface RealtimeContextValue {
  status: RealtimeStatus;
  // Typing state per conversation: set of remote user IDs currently typing.
  typingByConversation: Record<number, number[]>;
  // Highest message id known to be read by the other party, per conversation.
  lastReadByConversation: Record<number, number>;
  sendTyping: (conversationId: number, isTyping: boolean) => void;
}

const RealtimeContext = createContext<RealtimeContextValue>({
  status: "idle",
  typingByConversation: {},
  lastReadByConversation: {},
  sendTyping: () => {},
});

const RECONNECT_BASE_MS = 1_000;
const RECONNECT_MAX_MS = 30_000;
const PING_INTERVAL_MS = 25_000;
// If we haven't seen a typing:stop within this window, auto-clear the indicator.
const TYPING_STALE_MS = 6_000;

export function RealtimeProvider({ children }: { children: React.ReactNode }) {
  const { token } = useAuth();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<RealtimeStatus>("idle");
  const [typingByConversation, setTypingByConversation] = useState<
    Record<number, number[]>
  >({});
  const [lastReadByConversation, setLastReadByConversation] = useState<
    Record<number, number>
  >({});

  // Subscribe to the conversations query so we can seed the in-memory
  // lastReadByConversation map from the persisted server pointer
  // (`otherLastReadMessageId`). This makes the 'Seen' tick on outgoing
  // messages render correctly on cold start, before any new
  // `message:read` WebSocket event arrives. It also unifies the source
  // of truth: live events still overlay this seed, but the seed
  // guarantees we never start from 0 after an app restart.
  const { data: conversationsData } = useGetConversations<Conversation[]>(
    undefined,
    { query: { enabled: Boolean(token) } },
  );

  // Subscribe to the unread-count query so we can mirror its value to the
  // OS app icon badge whenever it changes. This is the safety net that
  // catches every path that updates the unread count — message:new,
  // conversation:updated, manual refetches, polling — so the badge stays
  // accurate while the app is open and connected, even though no push
  // (which carries the `badge` field) fires in that case.
  const { data: unreadData } = useGetUnreadCount({
    query: { enabled: Boolean(token) },
  });
  const lastSyncedBadgeRef = useRef<number | null>(null);
  useEffect(() => {
    if (!token) return;
    const count = unreadData?.unreadCount;
    if (typeof count !== "number") return;
    if (lastSyncedBadgeRef.current === count) return;
    lastSyncedBadgeRef.current = count;
    void setAppBadge(count);
  }, [token, unreadData?.unreadCount]);

  useEffect(() => {
    if (!conversationsData || conversationsData.length === 0) return;
    setLastReadByConversation((prev) => {
      let mutated = false;
      const next = { ...prev };
      for (const conv of conversationsData) {
        const persisted = conv.otherLastReadMessageId ?? 0;
        const current = next[conv.id] ?? 0;
        if (persisted > current) {
          next[conv.id] = persisted;
          mutated = true;
        }
      }
      return mutated ? next : prev;
    });
  }, [conversationsData]);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectAttemptsRef = useRef(0);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const tornDownRef = useRef(false);
  // Per-(conversationId, userId) timer that auto-clears a stale typing
  // indicator if no typing:stop arrives.
  const typingClearTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(
    new Map(),
  );

  const clearTypingFor = useCallback((conversationId: number, userId: number) => {
    setTypingByConversation((prev) => {
      const list = prev[conversationId];
      if (!list || !list.includes(userId)) return prev;
      const next = list.filter((id) => id !== userId);
      const copy = { ...prev };
      if (next.length === 0) {
        delete copy[conversationId];
      } else {
        copy[conversationId] = next;
      }
      return copy;
    });
  }, []);

  const setTypingFor = useCallback(
    (conversationId: number, userId: number) => {
      setTypingByConversation((prev) => {
        const list = prev[conversationId] || [];
        if (list.includes(userId)) return prev;
        return { ...prev, [conversationId]: [...list, userId] };
      });
      const key = `${conversationId}:${userId}`;
      const existing = typingClearTimersRef.current.get(key);
      if (existing) clearTimeout(existing);
      const timer = setTimeout(() => {
        typingClearTimersRef.current.delete(key);
        clearTypingFor(conversationId, userId);
      }, TYPING_STALE_MS);
      typingClearTimersRef.current.set(key, timer);
    },
    [clearTypingFor],
  );

  const cancelTypingTimer = useCallback(
    (conversationId: number, userId: number) => {
      const key = `${conversationId}:${userId}`;
      const t = typingClearTimersRef.current.get(key);
      if (t) {
        clearTimeout(t);
        typingClearTimersRef.current.delete(key);
      }
    },
    [],
  );

  const sendTyping = useCallback(
    (conversationId: number, isTyping: boolean) => {
      const ws = wsRef.current;
      if (!ws || ws.readyState !== ws.OPEN) return;
      try {
        ws.send(
          JSON.stringify({
            type: isTyping ? "typing:start" : "typing:stop",
            conversationId,
          }),
        );
      } catch {
        // ignore — socket will reconnect and the indicator is non-critical
      }
    },
    [],
  );

  useEffect(() => {
    tornDownRef.current = false;

    if (!token) {
      setStatus("idle");
      // On logout / token loss, drop any stale realtime-derived state so the
      // next signed-in user does not inherit indicators from the previous one.
      setTypingByConversation({});
      setLastReadByConversation({});
      for (const t of typingClearTimersRef.current.values()) {
        clearTimeout(t);
      }
      typingClearTimersRef.current.clear();
      // Forget the previously synced badge value so the next signed-in
      // user's first unread-count read re-applies the badge instead of
      // being suppressed by the stale ref.
      lastSyncedBadgeRef.current = null;
      void setAppBadge(0);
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
        const msg = payload as {
          type?: string;
          conversationId?: number;
          userId?: number;
          readerId?: number;
          lastReadMessageId?: number;
          receiverUnreadCount?: number;
        };
        if (msg.type === "message:new") {
          if (typeof msg.conversationId === "number") {
            queryClient.invalidateQueries({
              queryKey: getGetMessagesQueryKey(msg.conversationId),
            });
          }
          // Server includes the receiver's freshly-computed total unread
          // count on the `message:new` payload. Apply it to the OS app
          // icon badge immediately so the badge updates the instant the
          // event arrives, without waiting for the unread-count query to
          // refetch. The query subscription above is the safety net.
          if (typeof msg.receiverUnreadCount === "number") {
            lastSyncedBadgeRef.current = msg.receiverUnreadCount;
            void setAppBadge(msg.receiverUnreadCount);
          }
          queryClient.invalidateQueries({ queryKey: getGetUnreadCountQueryKey() });
          queryClient.invalidateQueries({ queryKey: getGetConversationsQueryKey() });
        } else if (msg.type === "conversation:updated") {
          queryClient.invalidateQueries({ queryKey: getGetConversationsQueryKey() });
          queryClient.invalidateQueries({ queryKey: getGetUnreadCountQueryKey() });
        } else if (msg.type === "typing:start") {
          if (
            typeof msg.conversationId === "number" &&
            typeof msg.userId === "number"
          ) {
            setTypingFor(msg.conversationId, msg.userId);
          }
        } else if (msg.type === "typing:stop") {
          if (
            typeof msg.conversationId === "number" &&
            typeof msg.userId === "number"
          ) {
            cancelTypingTimer(msg.conversationId, msg.userId);
            clearTypingFor(msg.conversationId, msg.userId);
          }
        } else if (msg.type === "message:read") {
          if (
            typeof msg.conversationId === "number" &&
            typeof msg.lastReadMessageId === "number"
          ) {
            const convId = msg.conversationId;
            const lastReadId = msg.lastReadMessageId;
            setLastReadByConversation((prev) => {
              const current = prev[convId] || 0;
              if (lastReadId <= current) return prev;
              return { ...prev, [convId]: lastReadId };
            });
          }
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
      const timers = typingClearTimersRef.current;
      timers.forEach((t) => clearTimeout(t));
      timers.clear();
    };
  }, [token, queryClient, setTypingFor, clearTypingFor, cancelTypingTimer]);

  const value = useMemo<RealtimeContextValue>(
    () => ({
      status,
      typingByConversation,
      lastReadByConversation,
      sendTyping,
    }),
    [status, typingByConversation, lastReadByConversation, sendTyping],
  );

  return (
    <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>
  );
}

export function useRealtime() {
  return useContext(RealtimeContext);
}

export function useConversationTyping(conversationId: number | null): number[] {
  const { typingByConversation } = useRealtime();
  if (conversationId == null) return [];
  return typingByConversation[conversationId] || [];
}

export function useConversationLastRead(conversationId: number | null): number {
  const { lastReadByConversation } = useRealtime();
  if (conversationId == null) return 0;
  return lastReadByConversation[conversationId] || 0;
}
