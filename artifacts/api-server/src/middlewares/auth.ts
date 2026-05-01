import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import crypto from "crypto";

function getJwtSecret(): string {
  const envSecret = process.env.JWT_SECRET;
  if (envSecret) return envSecret;

  if (process.env.NODE_ENV === "production") {
    throw new Error("JWT_SECRET environment variable must be set in production");
  }

  return crypto.createHash("sha256").update(process.env.DATABASE_URL || "dev-fallback").digest("hex");
}

const JWT_SECRET = getJwtSecret();

export interface AuthRequest extends Request {
  userId?: number;
}

export function authMiddleware(req: AuthRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }

  const token = authHeader.split(" ")[1];
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as { userId: number };
    req.userId = decoded.userId;
    next();
  } catch {
    res.status(401).json({ error: "Invalid or expired token" });
  }
}

export function optionalAuth(req: AuthRequest, _res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    const token = authHeader.split(" ")[1];
    try {
      const decoded = jwt.verify(token, JWT_SECRET) as { userId: number };
      req.userId = decoded.userId;
    } catch {
      // ignore invalid token for optional auth
    }
  }
  next();
}

export function generateToken(userId: number): string {
  return jwt.sign({ userId }, JWT_SECRET, { expiresIn: "30d" });
}

/**
 * Express middleware that 403s any request whose authenticated user is not
 * an admin. Must be chained AFTER `authMiddleware` so `req.userId` is set.
 *
 * Implemented as middleware (rather than the inline DB check used in older
 * routes) because the Phase 2 admin shop endpoints are a small, repeated
 * surface — keeping the gate in one place avoids drift if the rule ever
 * changes (e.g. switching to a role table).
 */
export async function adminMiddleware(
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) {
  if (!req.userId) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }
  try {
    // Lazy-import drizzle bits so this middleware has no top-level DB
    // dependency for unit tests that import only `authMiddleware`.
    const { db } = await import("@workspace/db");
    const { usersTable } = await import("@workspace/db/schema");
    const { eq } = await import("drizzle-orm");
    const [admin] = await db
      .select({ isAdmin: usersTable.isAdmin })
      .from(usersTable)
      .where(eq(usersTable.id, req.userId))
      .limit(1);
    if (!admin?.isAdmin) {
      res.status(403).json({ error: "Admin access required" });
      return;
    }
    next();
  } catch (err) {
    console.error("admin check failed:", err);
    res.status(500).json({ error: "Failed to verify admin access" });
  }
}
