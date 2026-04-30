import type { Server as HttpServer, IncomingMessage } from "http";
import { WebSocketServer, WebSocket } from "ws";
import jwt from "jsonwebtoken";
import crypto from "crypto";

const REALTIME_PATH = "/api/messages/ws";
const HEARTBEAT_INTERVAL_MS = 30_000;

function getJwtSecret(): string {
  const envSecret = process.env.JWT_SECRET;
  if (envSecret) return envSecret;
  if (process.env.NODE_ENV === "production") {
    throw new Error("JWT_SECRET environment variable must be set in production");
  }
  return crypto
    .createHash("sha256")
    .update(process.env.DATABASE_URL || "dev-fallback")
    .digest("hex");
}

const JWT_SECRET = getJwtSecret();

export type RealtimeEvent =
  | {
      type: "message:new";
      conversationId: number;
      senderId: number;
      receiverId: number;
      messageId: number;
    }
  | {
      type: "conversation:updated";
      conversationId: number;
    };

interface AuthedSocket extends WebSocket {
  userId?: number;
  isAlive?: boolean;
}

const userSockets = new Map<number, Set<AuthedSocket>>();

function addSocket(userId: number, ws: AuthedSocket) {
  let bucket = userSockets.get(userId);
  if (!bucket) {
    bucket = new Set();
    userSockets.set(userId, bucket);
  }
  bucket.add(ws);
}

function removeSocket(userId: number, ws: AuthedSocket) {
  const bucket = userSockets.get(userId);
  if (!bucket) return;
  bucket.delete(ws);
  if (bucket.size === 0) {
    userSockets.delete(userId);
  }
}

function send(ws: AuthedSocket, event: RealtimeEvent) {
  if (ws.readyState !== ws.OPEN) return;
  try {
    ws.send(JSON.stringify(event));
  } catch (err) {
    console.error("[realtime] send failed:", err);
  }
}

export function publishToUser(userId: number, event: RealtimeEvent) {
  const bucket = userSockets.get(userId);
  if (!bucket || bucket.size === 0) return;
  for (const ws of bucket) {
    send(ws, event);
  }
}

/**
 * Returns true if the user currently has at least one open WebSocket
 * connection. Used to decide whether we still need to send an OS-level
 * push notification.
 */
export function hasActiveSocket(userId: number): boolean {
  const bucket = userSockets.get(userId);
  if (!bucket) return false;
  for (const ws of bucket) {
    if (ws.readyState === ws.OPEN) return true;
  }
  return false;
}

export function publishToUsers(userIds: Iterable<number>, event: RealtimeEvent) {
  const seen = new Set<number>();
  for (const id of userIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    publishToUser(id, event);
  }
}

function authenticate(req: IncomingMessage): number | null {
  try {
    const url = new URL(req.url || "", "http://localhost");
    let token = url.searchParams.get("token");
    if (!token) {
      const auth = req.headers["authorization"];
      if (typeof auth === "string" && auth.startsWith("Bearer ")) {
        token = auth.slice("Bearer ".length);
      }
    }
    if (!token) return null;
    const decoded = jwt.verify(token, JWT_SECRET) as { userId: number };
    return typeof decoded.userId === "number" ? decoded.userId : null;
  } catch {
    return null;
  }
}

export function setupRealtime(server: HttpServer) {
  const wss = new WebSocketServer({ noServer: true });

  server.on("upgrade", (req, socket, head) => {
    let pathname: string;
    try {
      pathname = new URL(req.url || "", "http://localhost").pathname;
    } catch {
      socket.destroy();
      return;
    }
    if (pathname !== REALTIME_PATH) {
      // Let other upgrade handlers (if any) deal with it; otherwise drop.
      socket.destroy();
      return;
    }

    const userId = authenticate(req);
    if (!userId) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      const authed = ws as AuthedSocket;
      authed.userId = userId;
      authed.isAlive = true;
      addSocket(userId, authed);

      authed.on("pong", () => {
        authed.isAlive = true;
      });

      authed.on("message", (raw) => {
        // Currently we only accept ping payloads from clients to keep the
        // socket warm. Anything else is ignored.
        try {
          const text = typeof raw === "string" ? raw : raw.toString("utf8");
          if (text === "ping") {
            authed.send("pong");
          }
        } catch {
          // ignore
        }
      });

      const cleanup = () => {
        removeSocket(userId, authed);
      };

      authed.on("close", cleanup);
      authed.on("error", cleanup);

      // Initial hello so the client knows the channel is live.
      try {
        authed.send(JSON.stringify({ type: "hello" }));
      } catch {
        // ignore
      }
    });
  });

  const heartbeat = setInterval(() => {
    for (const bucket of userSockets.values()) {
      for (const ws of bucket) {
        if (!ws.isAlive) {
          ws.terminate();
          continue;
        }
        ws.isAlive = false;
        try {
          ws.ping();
        } catch {
          // terminate on next pass if it stays unresponsive
        }
      }
    }
  }, HEARTBEAT_INTERVAL_MS);

  wss.on("close", () => {
    clearInterval(heartbeat);
  });

  console.log(`[realtime] WebSocket server listening on ${REALTIME_PATH}`);

  return wss;
}
