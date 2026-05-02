import { Router, type IRouter } from "express";
import { createNotification } from "./notifications";
import bcrypt from "bcryptjs";
import { db } from "@workspace/db";
import { usersTable, listingsTable, savedListingsTable, passwordResetCodesTable, reviewsTable } from "@workspace/db/schema";
import { eq, count, and, gt } from "drizzle-orm";
import { generateToken, authMiddleware, type AuthRequest } from "../middlewares/auth";

function isAccountPermanentlyDeleted(deletedAt: Date | null): boolean {
  if (!deletedAt) return false;
  const ninetyDaysMs = 90 * 24 * 60 * 60 * 1000;
  return Date.now() - deletedAt.getTime() > ninetyDaysMs;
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
      "Once you receive your first rating from a buyer, your average star rating will appear publicly on your profile and on every listing you post. Ratings help build trust — the more you sell, the stronger your reputation.",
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
        isAdmin: user.isAdmin,
        rating: user.rating,
        reviewCount: 0,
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

    // Note: We intentionally do NOT auto-clear `deletedAt` here. The mobile
    // client is expected to call POST /users/cancel-deletion when it sees
    // `pendingDeletion: true` in this response, so it can confirm the
    // cancellation and surface a friendly banner to the user. If the client
    // never makes that call (e.g. network drops between login and confirm),
    // the next successful login will re-prompt the same flow.
    const pendingDeletion = !!user.deletedAt;
    const deletionScheduledAt = user.deletedAt ? user.deletedAt.toISOString() : undefined;

    const token = generateToken(user.id);

    const [listingsCountResult] = await db
      .select({ value: count() })
      .from(listingsTable)
      .where(and(eq(listingsTable.userId, user.id), eq(listingsTable.isActive, true)));
    const [savedCountResult] = await db
      .select({ value: count() })
      .from(savedListingsTable)
      .where(eq(savedListingsTable.userId, user.id));
    const [reviewCountResult] = await db
      .select({ value: count() })
      .from(reviewsTable)
      .where(eq(reviewsTable.sellerId, user.id));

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
        isAdmin: user.isAdmin,
        rating: user.rating,
        reviewCount: reviewCountResult.value,
        listingsCount: listingsCountResult.value,
        savedCount: savedCountResult.value,
        createdAt: user.createdAt.toISOString(),
      },
      pendingDeletion,
      ...(deletionScheduledAt ? { deletionScheduledAt } : {}),
    });
  } catch (error) {
    console.error("Login error:", error);
    res.status(500).json({ error: "Login failed" });
  }
});

router.post("/auth/logout", authMiddleware, (_req: AuthRequest, res) => {
  res.json({ message: "Logged out successfully" });
});

router.post("/auth/forgot-password", async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) {
      res.status(400).json({ error: "Email is required" });
      return;
    }

    const [user] = await db
      .select({ id: usersTable.id, name: usersTable.name })
      .from(usersTable)
      .where(and(eq(usersTable.email, email.trim().toLowerCase()), eq(usersTable.isAdmin, false)))
      .limit(1);

    if (!user) {
      res.json({ message: "If an account exists with that email, a reset code has been sent." });
      return;
    }

    await db
      .update(passwordResetCodesTable)
      .set({ used: true })
      .where(eq(passwordResetCodesTable.userId, user.id));

    const code = String(Math.floor(100000 + Math.random() * 900000));
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

    await db.insert(passwordResetCodesTable).values({ userId: user.id, code, expiresAt });

    console.log(`[PasswordReset] Code for ${email}: ${code}`);

    res.json({ code, message: "A reset code has been generated." });
  } catch (error) {
    console.error("Forgot password error:", error);
    res.status(500).json({ error: "Failed to generate reset code" });
  }
});

router.post("/auth/reset-password", async (req, res) => {
  try {
    const { email, code, newPassword } = req.body;
    if (!email || !code || !newPassword) {
      res.status(400).json({ error: "Email, code, and new password are required" });
      return;
    }
    if (newPassword.length < 6) {
      res.status(400).json({ error: "Password must be at least 6 characters" });
      return;
    }

    const [user] = await db
      .select({ id: usersTable.id })
      .from(usersTable)
      .where(eq(usersTable.email, email.trim().toLowerCase()))
      .limit(1);

    if (!user) {
      res.status(400).json({ error: "Invalid reset code" });
      return;
    }

    const [resetCode] = await db
      .select()
      .from(passwordResetCodesTable)
      .where(
        and(
          eq(passwordResetCodesTable.userId, user.id),
          eq(passwordResetCodesTable.code, code.trim()),
          eq(passwordResetCodesTable.used, false),
          gt(passwordResetCodesTable.expiresAt, new Date()),
        )
      )
      .limit(1);

    if (!resetCode) {
      res.status(400).json({ error: "Invalid or expired reset code" });
      return;
    }

    const newHash = await bcrypt.hash(newPassword, 10);
    await db.update(usersTable).set({ passwordHash: newHash }).where(eq(usersTable.id, user.id));
    await db.update(passwordResetCodesTable).set({ used: true }).where(eq(passwordResetCodesTable.id, resetCode.id));

    await createNotification(
      user.id,
      "system",
      "Password reset successful",
      "Your KUFA account password has been reset. If you did not request this, please contact support immediately.",
    );

    res.json({ message: "Password reset successfully" });
  } catch (error) {
    console.error("Reset password error:", error);
    res.status(500).json({ error: "Password reset failed" });
  }
});

export default router;
