import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { usersTable, listingsTable } from "@workspace/db/schema";
import { eq, count } from "drizzle-orm";
import { authMiddleware, type AuthRequest } from "../middlewares/auth";

const router: IRouter = Router();

router.get("/users/me", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const [user] = await db.select().from(usersTable).where(eq(usersTable.id, req.userId!)).limit(1);
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    const [countResult] = await db.select({ value: count() }).from(listingsTable).where(eq(listingsTable.userId, user.id));

    res.json({
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      city: user.city,
      profilePhoto: user.profilePhoto,
      isVerified: user.isVerified,
      rating: user.rating,
      listingsCount: countResult.value,
      createdAt: user.createdAt.toISOString(),
    });
  } catch (error) {
    console.error("Get profile error:", error);
    res.status(500).json({ error: "Failed to get profile" });
  }
});

router.put("/users/me", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const { name, phone, city, profilePhoto } = req.body;

    const updateData: Record<string, unknown> = {};
    if (name) updateData.name = name;
    if (phone) updateData.phone = phone;
    if (city !== undefined) updateData.city = city;
    if (profilePhoto !== undefined) updateData.profilePhoto = profilePhoto;

    const [user] = await db.update(usersTable).set(updateData).where(eq(usersTable.id, req.userId!)).returning();
    const [countResult] = await db.select({ value: count() }).from(listingsTable).where(eq(listingsTable.userId, user.id));

    res.json({
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      city: user.city,
      profilePhoto: user.profilePhoto,
      isVerified: user.isVerified,
      rating: user.rating,
      listingsCount: countResult.value,
      createdAt: user.createdAt.toISOString(),
    });
  } catch (error) {
    console.error("Update profile error:", error);
    res.status(500).json({ error: "Failed to update profile" });
  }
});

router.get("/users/:id", async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const [user] = await db.select().from(usersTable).where(eq(usersTable.id, id)).limit(1);
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    const [countResult] = await db.select({ value: count() }).from(listingsTable).where(eq(listingsTable.userId, user.id));

    res.json({
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      city: user.city,
      profilePhoto: user.profilePhoto,
      isVerified: user.isVerified,
      rating: user.rating,
      listingsCount: countResult.value,
      createdAt: user.createdAt.toISOString(),
    });
  } catch (error) {
    console.error("Get user error:", error);
    res.status(500).json({ error: "Failed to get user" });
  }
});

export default router;
