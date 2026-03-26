import { Router, type IRouter } from "express";
import { createNotification } from "./notifications";
import bcrypt from "bcryptjs";
import { db } from "@workspace/db";
import { usersTable, listingsTable, savedListingsTable } from "@workspace/db/schema";
import { eq, count } from "drizzle-orm";
import { generateToken, authMiddleware, type AuthRequest } from "../middlewares/auth";

function isAccountPermanentlyDeleted(deletedAt: Date | null): boolean {
  if (!deletedAt) return false;
  const sixtyDaysMs = 60 * 24 * 60 * 60 * 1000;
  return Date.now() - deletedAt.getTime() > sixtyDaysMs;
}

const router: IRouter = Router();

router.post("/auth/register", async (req, res) => {
  try {
    const { name, email, password, phone, city } = req.body;

    if (!name || !email || !password || !phone) {
      res.status(400).json({ error: "Name, email, password, and phone are required" });
      return;
    }

    const existing = await db.select().from(usersTable).where(eq(usersTable.email, email)).limit(1);
    if (existing.length > 0) {
      res.status(400).json({ error: "Email already registered" });
      return;
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const [user] = await db.insert(usersTable).values({
      name,
      email,
      passwordHash,
      phone,
      city: city || null,
    }).returning();

    const token = generateToken(user.id);

    await createNotification(
      user.id,
      "system",
      "Welcome to KUFA! 🎉",
      "You're all set to buy, sell, and advertise services across Namibia. Start by browsing listings or posting your own.",
    );
    await createNotification(
      user.id,
      "safety",
      "Safety tip: Meet in public",
      "When meeting a buyer or seller in person, always choose a busy public place — a shopping centre, petrol station forecourt, or similar. Never share your phone number via chat; keep all communication inside the KUFA app.",
    );
    await createNotification(
      user.id,
      "system",
      "How ratings work",
      "Once you receive 3 or more ratings from buyers, your average star rating will appear publicly on your profile. Ratings help build trust — the more you sell, the stronger your reputation.",
    );

    res.status(201).json({
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        city: user.city,
        profilePhoto: user.profilePhoto,
        isVerified: user.isVerified,
        rating: user.rating,
        listingsCount: 0,
        savedCount: 0,
        createdAt: user.createdAt.toISOString(),
      },
    });
  } catch (error) {
    console.error("Register error:", error);
    res.status(500).json({ error: "Registration failed" });
  }
});

router.post("/auth/login", async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      res.status(400).json({ error: "Email and password are required" });
      return;
    }

    const [user] = await db.select().from(usersTable).where(eq(usersTable.email, email)).limit(1);
    if (!user) {
      res.status(401).json({ error: "Invalid email or password" });
      return;
    }

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) {
      res.status(401).json({ error: "Invalid email or password" });
      return;
    }

    if (isAccountPermanentlyDeleted(user.deletedAt)) {
      res.status(410).json({ error: "This account has been permanently deleted." });
      return;
    }

    let deletionCancelled = false;
    if (user.deletedAt) {
      await db.update(usersTable).set({ deletedAt: null }).where(eq(usersTable.id, user.id));
      deletionCancelled = true;
    }

    const token = generateToken(user.id);

    const [listingsCountResult] = await db
      .select({ value: count() })
      .from(listingsTable)
      .where(eq(listingsTable.userId, user.id));
    const [savedCountResult] = await db
      .select({ value: count() })
      .from(savedListingsTable)
      .where(eq(savedListingsTable.userId, user.id));

    res.json({
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        city: user.city,
        profilePhoto: user.profilePhoto,
        isVerified: user.isVerified,
        rating: user.rating,
        listingsCount: listingsCountResult.value,
        savedCount: savedCountResult.value,
        createdAt: user.createdAt.toISOString(),
      },
      deletionCancelled,
    });
  } catch (error) {
    console.error("Login error:", error);
    res.status(500).json({ error: "Login failed" });
  }
});

router.post("/auth/logout", authMiddleware, (_req: AuthRequest, res) => {
  res.json({ message: "Logged out successfully" });
});

router.post("/auth/reset-password", async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) {
      res.status(400).json({ error: "Email is required" });
      return;
    }

    res.json({ message: "If an account exists with that email, a reset link has been sent." });
  } catch (error) {
    console.error("Reset password error:", error);
    res.status(500).json({ error: "Password reset failed" });
  }
});

export default router;
