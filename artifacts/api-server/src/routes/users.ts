import { Router, type IRouter } from "express";
import multer from "multer";
import { createNotification } from "./notifications";
import bcrypt from "bcryptjs";
import { db } from "@workspace/db";
import { usersTable, listingsTable, savedListingsTable, reviewsTable } from "@workspace/db/schema";
import { eq, and, count } from "drizzle-orm";
import { authMiddleware, type AuthRequest } from "../middlewares/auth";
import { ObjectStorageService } from "../lib/objectStorage";
import { sniffImageMimeType } from "../lib/imageType";
import { stripImageMetadata } from "../lib/imageMetadata";

const objectStorageService = new ObjectStorageService();

function buildPublicObjectPath(objectId: string): string {
  return `/api/storage/objects/uploads/${objectId}`;
}

function isUserDeleted(deletedAt: Date | null): boolean {
  return !!deletedAt;
}

const profilePhotoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

const router: IRouter = Router();

router.get("/users/me", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const [user] = await db.select().from(usersTable).where(eq(usersTable.id, req.userId!)).limit(1);
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    const [countResult] = await db.select({ value: count() }).from(listingsTable).where(and(eq(listingsTable.userId, user.id), eq(listingsTable.isActive, true)));
    const [savedCountResult] = await db.select({ value: count() }).from(savedListingsTable).where(eq(savedListingsTable.userId, user.id));
    const [reviewCountResult] = await db.select({ value: count() }).from(reviewsTable).where(eq(reviewsTable.sellerId, user.id));

    res.json({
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
      listingsCount: countResult.value,
      savedCount: savedCountResult.value,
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
    const [countResult] = await db.select({ value: count() }).from(listingsTable).where(and(eq(listingsTable.userId, user.id), eq(listingsTable.isActive, true)));
    const [savedCountResult] = await db.select({ value: count() }).from(savedListingsTable).where(eq(savedListingsTable.userId, user.id));
    const [reviewCountResult] = await db.select({ value: count() }).from(reviewsTable).where(eq(reviewsTable.sellerId, user.id));

    res.json({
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
      listingsCount: countResult.value,
      savedCount: savedCountResult.value,
      createdAt: user.createdAt.toISOString(),
    });
  } catch (error) {
    console.error("Update profile error:", error);
    res.status(500).json({ error: "Failed to update profile" });
  }
});

router.post(
  "/users/me/profile-photo",
  authMiddleware,
  profilePhotoUpload.single("image"),
  async (req: AuthRequest, res) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: "Image file is required" });
        return;
      }

      const sniffedMime = sniffImageMimeType(req.file.buffer);
      if (!sniffedMime) {
        res.status(400).json({
          error:
            "Unsupported image type. Allowed: JPEG, PNG, WebP, GIF, HEIC/HEIF.",
        });
        return;
      }

      const fileName = (req.body?.fileName as string | undefined) || req.file.originalname || "profile.jpg";

      // Scrub EXIF / XMP / GPS metadata before persisting. Profile
      // photos are typically taken on phones and would otherwise leak
      // the user's home coordinates to anyone who downloads them.
      const scrubbedBuffer = stripImageMetadata(req.file.buffer, sniffedMime);

      const { objectId } = await objectStorageService.uploadBuffer({
        buffer: scrubbedBuffer,
        contentType: sniffedMime,
      });

      res.json({ url: buildPublicObjectPath(objectId), fileName });
    } catch (error) {
      console.error("Upload profile photo error:", error);
      res.status(500).json({ error: "Failed to upload profile photo" });
    }
  },
);

router.get("/users/:id", async (req, res) => {
  try {
    const id = parseInt(req.params.id as string);
    const [user] = await db.select().from(usersTable).where(eq(usersTable.id, id)).limit(1);
    if (!user || isUserDeleted(user.deletedAt)) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    const [countResult] = await db.select({ value: count() }).from(listingsTable).where(and(eq(listingsTable.userId, user.id), eq(listingsTable.isActive, true)));
    const [reviewCountResult] = await db.select({ value: count() }).from(reviewsTable).where(eq(reviewsTable.sellerId, user.id));

    res.json({
      id: user.id,
      name: user.name,
      city: user.city,
      profilePhoto: user.profilePhoto,
      isVerified: user.isVerified,
      rating: user.rating,
      reviewCount: reviewCountResult.value,
      listingsCount: countResult.value,
      createdAt: user.createdAt.toISOString(),
    });
  } catch (error) {
    console.error("Get user error:", error);
    res.status(500).json({ error: "Failed to get user" });
  }
});

router.put("/users/email", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      res.status(400).json({ error: "Email and current password are required" });
      return;
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      res.status(400).json({ error: "Invalid email format" });
      return;
    }

    const [currentUser] = await db.select().from(usersTable).where(eq(usersTable.id, req.userId!)).limit(1);
    if (!currentUser) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    const validPassword = await bcrypt.compare(password, currentUser.passwordHash);
    if (!validPassword) {
      res.status(401).json({ error: "Incorrect password" });
      return;
    }

    const [existing] = await db.select().from(usersTable).where(eq(usersTable.email, email)).limit(1);
    if (existing && existing.id !== req.userId) {
      res.status(400).json({ error: "Email already in use by another account" });
      return;
    }

    await db.update(usersTable).set({ email }).where(eq(usersTable.id, req.userId!));

    await createNotification(
      req.userId!,
      "system",
      "Email address updated",
      `Your KUFA account email has been changed to ${email}. If you did not make this change, please contact support immediately.`,
    );

    res.json({ message: "Email updated successfully" });
  } catch (error) {
    console.error("Update email error:", error);
    res.status(500).json({ error: "Failed to update email" });
  }
});

router.put("/users/password", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const { currentPassword, newPassword } = req.body;

    if (!currentPassword || !newPassword) {
      res.status(400).json({ error: "Current password and new password are required" });
      return;
    }
    if (newPassword.length < 6) {
      res.status(400).json({ error: "New password must be at least 6 characters" });
      return;
    }

    const [currentUser] = await db.select().from(usersTable).where(eq(usersTable.id, req.userId!)).limit(1);
    if (!currentUser) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    const validPassword = await bcrypt.compare(currentPassword, currentUser.passwordHash);
    if (!validPassword) {
      res.status(401).json({ error: "Current password is incorrect" });
      return;
    }

    const newHash = await bcrypt.hash(newPassword, 10);
    await db.update(usersTable).set({ passwordHash: newHash }).where(eq(usersTable.id, req.userId!));

    await createNotification(
      req.userId!,
      "system",
      "Password changed",
      "Your KUFA account password has been changed. If you did not make this change, please contact support immediately.",
    );

    res.json({ message: "Password updated successfully" });
  } catch (error) {
    console.error("Update password error:", error);
    res.status(500).json({ error: "Failed to update password" });
  }
});

router.post("/users/delete-account", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const { password } = req.body;

    if (!password) {
      res.status(400).json({ error: "Password is required to delete account" });
      return;
    }

    const [user] = await db.select().from(usersTable).where(eq(usersTable.id, req.userId!)).limit(1);
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    const validPassword = await bcrypt.compare(password, user.passwordHash);
    if (!validPassword) {
      res.status(401).json({ error: "Incorrect password" });
      return;
    }

    await db.update(usersTable).set({ deletedAt: new Date() }).where(eq(usersTable.id, req.userId!));

    res.json({
      message: "Account deletion initiated. You have 90 days to cancel by logging back in.",
      deletedAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error("Delete account error:", error);
    res.status(500).json({ error: "Failed to delete account" });
  }
});

router.post("/users/cancel-deletion", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const [user] = await db.select().from(usersTable).where(eq(usersTable.id, req.userId!)).limit(1);
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    if (!user.deletedAt) {
      res.status(400).json({ error: "No pending deletion to cancel" });
      return;
    }

    await db.update(usersTable).set({ deletedAt: null }).where(eq(usersTable.id, req.userId!));

    res.json({ message: "Account deletion cancelled" });
  } catch (error) {
    console.error("Cancel deletion error:", error);
    res.status(500).json({ error: "Failed to cancel deletion" });
  }
});

export default router;
