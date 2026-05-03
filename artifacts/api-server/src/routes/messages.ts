import { Router, type IRouter } from "express";
import multer from "multer";
import { db } from "@workspace/db";
import { conversationsTable, messagesTable, usersTable, listingsTable, conversationPinsTable, conversationSoftDeletesTable, conversationReadsTable, reviewsTable, shopProductsTable, shopsTable } from "@workspace/db/schema";
import { eq, and, or, desc, lt, count, gt, ne, sql, isNull } from "drizzle-orm";
import { authMiddleware, type AuthRequest } from "../middlewares/auth";
import { publishToUser, publishToUsers, hasActiveSocket } from "../lib/realtime";
import { getRecipientTokensForUser, sendExpoPush } from "../lib/push";
import { filterTokensAllowingPush } from "../lib/notification-preferences";
import { ObjectStorageService } from "../lib/objectStorage";
import { sniffImageMimeType, ALLOWED_IMAGE_MIME_TYPES } from "../lib/imageType";
import { stripImageMetadata } from "../lib/imageMetadata";

const objectStorageService = new ObjectStorageService();

function buildPublicObjectPath(objectId: string): string {
  return `/api/storage/objects/uploads/${objectId}`;
}

// Marker fragment appended to chat-video object URLs so the mobile client can
// tell a video attachment apart from an image attachment without an extra
// schema column. HTTP fragments are stripped by clients before being sent
// back to the server, so the actual GET still resolves to the same object.
const VIDEO_URL_MARKER = "#video";

function buildChatVideoUrl(objectId: string): string {
  return `${buildPublicObjectPath(objectId)}${VIDEO_URL_MARKER}`;
}

// The chat composer ships photos to `/messages/send` as inline
// `data:image/<mime>;base64,<payload>` URIs (see `confirmSendImage` in the
// mobile app). Those bytes never pass through `/listings/upload-image`, so
// the EXIF/GPS scrub that route applies wouldn't otherwise run for chat
// images. To keep new chat photos GPS-free, decode the data URI here, sniff
// the actual mime by magic bytes, scrub EXIF/XMP/etc, and re-encode. If the
// payload is not a supported image (or the data URI is malformed), the
// original string is returned unchanged so non-image data URIs and any
// future variants pass through untouched.
const DATA_URI_RE = /^data:([a-zA-Z0-9.+/-]+);base64,([A-Za-z0-9+/=]+)$/;

function scrubInlineImageDataUri(value: string): string {
  const match = value.match(DATA_URI_RE);
  if (!match) return value;
  const declaredMime = match[1].toLowerCase();
  if (!declaredMime.startsWith("image/")) return value;
  let decoded: Buffer;
  try {
    decoded = Buffer.from(match[2], "base64");
  } catch {
    return value;
  }
  const sniffed = sniffImageMimeType(decoded);
  if (!sniffed) return value;
  const scrubbed = stripImageMetadata(decoded, sniffed);
  if (scrubbed.equals(decoded)) return value;
  return `data:${sniffed};base64,${scrubbed.toString("base64")}`;
}

// Upsert the persisted last-read pointer for (conversation, user). Always
// stores the maximum of the existing value and the new candidate so a stale
// request can't roll the pointer backwards.
async function upsertLastReadPointer(
  conversationId: number,
  userId: number,
  candidateMessageId: number,
): Promise<void> {
  if (!Number.isFinite(candidateMessageId) || candidateMessageId <= 0) return;
  await db
    .insert(conversationReadsTable)
    .values({
      conversationId,
      userId,
      lastReadMessageId: candidateMessageId,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [conversationReadsTable.conversationId, conversationReadsTable.userId],
      set: {
        lastReadMessageId: sql`GREATEST(${conversationReadsTable.lastReadMessageId}, ${candidateMessageId})`,
        updatedAt: new Date(),
      },
    });
}

/**
 * Validate that the caller's send request specifies EXACTLY one subject —
 * either a marketplace listing or a shop product. Returns a normalized
 * subject pair the caller can pass to `findOrCreateConversation`. Rejects
 * sends that supply both, neither, or an invalid id.
 */
type SendSubject =
  | { listingId: number; shopProductId: null }
  | { listingId: null; shopProductId: number };

function parseSendSubject(rawListingId: unknown, rawShopProductId: unknown):
  | { ok: true; subject: SendSubject }
  | { ok: false; error: string } {
  const listingId = rawListingId !== undefined && rawListingId !== null && rawListingId !== ""
    ? typeof rawListingId === "number" ? rawListingId : parseInt(String(rawListingId))
    : null;
  const shopProductId = rawShopProductId !== undefined && rawShopProductId !== null && rawShopProductId !== ""
    ? typeof rawShopProductId === "number" ? rawShopProductId : parseInt(String(rawShopProductId))
    : null;
  const validListing = listingId !== null && Number.isFinite(listingId) && listingId > 0;
  const validProduct = shopProductId !== null && Number.isFinite(shopProductId) && shopProductId > 0;
  if (validListing && validProduct) {
    return { ok: false, error: "Provide either listingId or shopProductId, not both" };
  }
  if (!validListing && !validProduct) {
    return { ok: false, error: "listingId or shopProductId is required" };
  }
  if (validListing) return { ok: true, subject: { listingId: listingId!, shopProductId: null } };
  return { ok: true, subject: { listingId: null, shopProductId: shopProductId! } };
}

/**
 * Locate or create the unique conversation for (subject, buyer, seller).
 * For marketplace listings the seller is `listing.userId`; for shop
 * products it's the shop owner. The receiver from the request is treated
 * as the OTHER party — we figure out which side the requester is on by
 * looking up the subject's true seller. Falls back to the receiver as
 * seller when the subject row has been deleted, matching the legacy
 * listing-only behavior so the chat still gets created and the user
 * isn't blocked from messaging.
 */
type FindOrCreateResult =
  | { ok: true; conversationId: number }
  | { ok: false; status: number; error: string };

async function findOrCreateConversation(args: {
  subject: SendSubject;
  requesterId: number;
  receiverId: number;
}): Promise<FindOrCreateResult> {
  const { subject, requesterId, receiverId } = args;
  const where = subject.listingId !== null
    ? eq(conversationsTable.listingId, subject.listingId)
    : eq(conversationsTable.shopProductId, subject.shopProductId);
  const existing = await db
    .select()
    .from(conversationsTable)
    .where(
      and(
        where,
        or(
          and(eq(conversationsTable.buyerId, requesterId), eq(conversationsTable.sellerId, receiverId)),
          and(eq(conversationsTable.buyerId, receiverId), eq(conversationsTable.sellerId, requesterId)),
        ),
      ),
    )
    .limit(1);
  if (existing.length > 0) return { ok: true, conversationId: existing[0].id };

  // Validate subject existence up-front so a missing/deleted listing or
  // shop product surfaces as a clean 404 instead of leaking out as a
  // generic 500 from a downstream FK violation.
  let trueSellerId: number | null = null;
  if (subject.listingId !== null) {
    const [listing] = await db.select().from(listingsTable).where(eq(listingsTable.id, subject.listingId)).limit(1);
    if (!listing) return { ok: false, status: 404, error: "Listing not found" };
    trueSellerId = listing.userId;
  } else {
    const [product] = await db.select().from(shopProductsTable).where(eq(shopProductsTable.id, subject.shopProductId)).limit(1);
    if (!product) return { ok: false, status: 404, error: "Shop product not found" };
    const [shop] = await db.select().from(shopsTable).where(eq(shopsTable.id, product.shopId)).limit(1);
    trueSellerId = shop?.ownerId ?? null;
  }
  const sellerId = trueSellerId ?? receiverId;
  const buyerId = sellerId === requesterId ? receiverId : requesterId;
  const [newConv] = await db
    .insert(conversationsTable)
    .values({
      listingId: subject.listingId,
      shopProductId: subject.shopProductId,
      buyerId,
      sellerId,
    })
    .returning();
  return { ok: true, conversationId: newConv.id };
}

function buildMessagePreview(text: string | null | undefined): string {
  if (!text) return "Sent you a message";
  const trimmed = text.trim();
  if (trimmed.length === 0) return "Sent you a message";
  if (trimmed.length <= 140) return trimmed;
  return `${trimmed.slice(0, 137)}…`;
}

/**
 * Compute the total number of unread messages for a user across all of
 * their conversations. Mirrors the logic used by `/messages/unread-count`
 * so the iOS/Android app icon badge stays in sync with what the user sees
 * in-app.
 */
async function computeUnreadMessageCount(userId: number): Promise<number> {
  // Single grouped query: join messages -> conversations the user takes part
  // in, left-join the user's read pointer, and count messages from the other
  // participant whose id is past the pointer (defaulting to 0 when no
  // pointer row exists yet). This avoids the previous N+1 fan-out where we
  // ran one COUNT per conversation, which made push send latency scale with
  // the recipient's conversation count.
  const [row] = await db
    .select({ value: count() })
    .from(messagesTable)
    .innerJoin(
      conversationsTable,
      eq(messagesTable.conversationId, conversationsTable.id),
    )
    .leftJoin(
      conversationReadsTable,
      and(
        eq(conversationReadsTable.conversationId, conversationsTable.id),
        eq(conversationReadsTable.userId, userId),
      ),
    )
    .where(
      and(
        or(
          eq(conversationsTable.buyerId, userId),
          eq(conversationsTable.sellerId, userId),
        ),
        ne(messagesTable.senderId, userId),
        gt(
          messagesTable.id,
          sql<number>`COALESCE(${conversationReadsTable.lastReadMessageId}, 0)`,
        ),
      ),
    );
  return Number(row?.value ?? 0);
}

async function sendMessagePush(
  receiverId: number,
  senderId: number,
  conversationId: number,
  messageId: number,
  messageText: string | null,
  precomputedBadge?: number,
) {
  try {
    // Honor each device's per-category preference for "messages"
    // pushes. A device that has muted "messages" still gets the in-app
    // conversation update via the websocket / unread count, just no
    // OS-level push on that device.
    const recipients = await getRecipientTokensForUser(receiverId);
    if (recipients.length === 0) return;
    const allowedRecipients = await filterTokensAllowingPush(
      recipients,
      "message:new",
    );
    if (allowedRecipients.length === 0) return;
    const tokens = allowedRecipients.map((r) => r.token);

    const [sender] = await db
      .select({ name: usersTable.name })
      .from(usersTable)
      .where(eq(usersTable.id, senderId))
      .limit(1);

    const senderName = sender?.name?.trim() || "New message";

    // Compute the receiver's current unread count and ship it as the push
    // payload's `badge` field so the OS-level app icon badge mirrors the
    // in-app unread total. Falls back to omitting the badge if the count
    // cannot be computed for any reason. The caller may pass a
    // precomputed value (e.g. when the realtime broadcaster already
    // computed it) to avoid querying twice.
    let badge: number | undefined = precomputedBadge;
    if (typeof badge !== "number") {
      try {
        badge = await computeUnreadMessageCount(receiverId);
      } catch (err) {
        console.error("[messages] failed to compute badge count:", err);
      }
    }

    await sendExpoPush(tokens, {
      title: senderName,
      body: buildMessagePreview(messageText),
      data: {
        type: "message:new",
        conversationId,
        senderId,
        receiverId,
        messageId,
      },
      channelId: "messages",
      ...(typeof badge === "number" ? { badge } : {}),
    });
  } catch (err) {
    console.error("[messages] push send failed:", err);
  }
}

const fileUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 100 * 1024 * 1024 },
});

// Image attachments are streamed to object storage and the message row only
// keeps a short URL pointing at the resulting object. The size cap mirrors
// the listings upload route so per-photo budgets stay consistent across the
// app. The MIME allowlist is enforced post-upload via magic-byte sniffing
// (see ALLOWED_IMAGE_MIME_TYPES + sniffImageMimeType) — multer's filter is
// not used here because the picker on iOS occasionally hands us
// `application/octet-stream` for HEIC files, which would falsely fail an
// up-front mime check before we ever read the actual bytes.
const IMAGE_MAX_BYTES = 25 * 1024 * 1024;

const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: IMAGE_MAX_BYTES },
});

// Wrap multer so an oversize image upload becomes a clean 4xx JSON instead
// of a generic 500. Mirrors `documentUploadMiddleware` / `videoUploadMiddleware`.
function imageUploadMiddleware(
  req: AuthRequest,
  res: import("express").Response,
  next: import("express").NextFunction,
) {
  imageUpload.single("image")(req, res, (err: unknown) => {
    if (!err) {
      next();
      return;
    }
    if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
      const limitMb = Math.round(IMAGE_MAX_BYTES / (1024 * 1024));
      res.status(413).json({
        error: `Image too large. Maximum size is ${limitMb} MB.`,
      });
      return;
    }
    next(err);
  });
}

// Video attachments are streamed to object storage and the message row only
// keeps a short URL pointing at the resulting object. We still cap raw byte
// size well below the generic 100 MB media limit and only accept a small
// allowlist of common video mime types so we never spend the upload bandwidth
// on something we'd reject anyway.
const VIDEO_MAX_BYTES = 50 * 1024 * 1024;

const ALLOWED_VIDEO_MIME_TYPES: ReadonlySet<string> = new Set([
  "video/mp4",
  "video/quicktime",
  "video/webm",
]);

class UnsupportedVideoTypeError extends Error {
  constructor(public readonly mimeType: string) {
    super(`Unsupported video mime type: ${mimeType}`);
    this.name = "UnsupportedVideoTypeError";
  }
}

const videoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: VIDEO_MAX_BYTES },
  fileFilter: (_req, file, cb) => {
    const mimeType = (file.mimetype || "").toLowerCase();
    if (ALLOWED_VIDEO_MIME_TYPES.has(mimeType)) {
      cb(null, true);
      return;
    }
    cb(new UnsupportedVideoTypeError(mimeType || "application/octet-stream"));
  },
});

// Wrap multer so size/type errors become clean 4xx JSON instead of bubbling
// up to the default Express error handler (which would otherwise return a
// 500 with no actionable message). Mirrors `documentUploadMiddleware` below.
function videoUploadMiddleware(
  req: AuthRequest,
  res: import("express").Response,
  next: import("express").NextFunction,
) {
  videoUpload.single("video")(req, res, (err: unknown) => {
    if (!err) {
      next();
      return;
    }
    if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
      const limitMb = Math.round(VIDEO_MAX_BYTES / (1024 * 1024));
      res.status(413).json({
        error: `Video too large. Maximum size is ${limitMb} MB.`,
      });
      return;
    }
    if (err instanceof UnsupportedVideoTypeError) {
      res.status(400).json({
        error: `Unsupported video type "${err.mimeType}". Allowed types: MP4, QuickTime (.mov), and WebM.`,
      });
      return;
    }
    next(err);
  });
}

// Document attachments are uploaded to object storage and only the public
// serve URL is persisted on the message row, but we still cap the upload
// size and gate on a small allowlist of safe document mime types so a
// runaway attachment can't blow through bandwidth or storage budgets.
const DOCUMENT_MAX_BYTES = 25 * 1024 * 1024;

const ALLOWED_DOCUMENT_MIME_TYPES: ReadonlySet<string> = new Set([
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.oasis.opendocument.text",
  "application/vnd.oasis.opendocument.spreadsheet",
  "application/vnd.oasis.opendocument.presentation",
  "application/rtf",
  "text/plain",
  "text/csv",
]);

class UnsupportedDocumentTypeError extends Error {
  constructor(public readonly mimeType: string) {
    super(`Unsupported document mime type: ${mimeType}`);
    this.name = "UnsupportedDocumentTypeError";
  }
}

const documentUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: DOCUMENT_MAX_BYTES },
  fileFilter: (_req, file, cb) => {
    const mimeType = (file.mimetype || "").toLowerCase();
    if (ALLOWED_DOCUMENT_MIME_TYPES.has(mimeType)) {
      cb(null, true);
      return;
    }
    cb(new UnsupportedDocumentTypeError(mimeType || "application/octet-stream"));
  },
});

// Wrap multer so size/type errors become clean 4xx JSON instead of bubbling
// up to the default Express error handler (which would otherwise return a
// 500 with no actionable message).
function documentUploadMiddleware(
  req: AuthRequest,
  res: import("express").Response,
  next: import("express").NextFunction,
) {
  documentUpload.single("file")(req, res, (err: unknown) => {
    if (!err) {
      next();
      return;
    }
    if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
      const limitMb = Math.round(DOCUMENT_MAX_BYTES / (1024 * 1024));
      res.status(413).json({
        error: `File too large. Maximum size is ${limitMb} MB.`,
      });
      return;
    }
    if (err instanceof UnsupportedDocumentTypeError) {
      res.status(400).json({
        error: `Unsupported file type "${err.mimeType}". Allowed types: PDF, Word, Excel, PowerPoint, OpenDocument, RTF, plain text, and CSV.`,
      });
      return;
    }
    next(err);
  });
}

const router: IRouter = Router();

async function broadcastNewMessage(
  conversationId: number,
  senderId: number,
  messageId: number,
  messageText: string | null,
) {
  try {
    const [conv] = await db
      .select()
      .from(conversationsTable)
      .where(eq(conversationsTable.id, conversationId))
      .limit(1);
    if (!conv) return;
    const receiverId = conv.buyerId === senderId ? conv.sellerId : conv.buyerId;

    // Compute the receiver's current total unread count once, so the
    // mobile client can keep the OS app icon badge in sync from the
    // realtime stream (no push fires when the receiver has a live
    // WebSocket, so the badge would otherwise lag behind in-app state).
    let receiverUnreadCount: number | undefined;
    try {
      receiverUnreadCount = await computeUnreadMessageCount(receiverId);
    } catch (err) {
      console.error("[messages] failed to compute receiver unread count:", err);
    }

    publishToUser(receiverId, {
      type: "message:new",
      conversationId,
      senderId,
      receiverId,
      messageId,
      ...(typeof receiverUnreadCount === "number"
        ? { receiverUnreadCount }
        : {}),
    });
    publishToUsers([conv.buyerId, conv.sellerId], {
      type: "conversation:updated",
      conversationId,
    });

    // Fire an OS-level push notification when the receiver doesn't have a
    // live WebSocket connection, so backgrounded/closed app users still
    // know they got a new message.
    if (!hasActiveSocket(receiverId)) {
      void sendMessagePush(
        receiverId,
        senderId,
        conversationId,
        messageId,
        messageText,
        receiverUnreadCount,
      );
    }
  } catch (err) {
    console.error("[messages] broadcast failed:", err);
  }
}

router.get("/messages/conversations", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const showDeleted = req.query.deleted === "true";

    const conversations = await db
      .select()
      .from(conversationsTable)
      .where(
        or(
          eq(conversationsTable.buyerId, req.userId!),
          eq(conversationsTable.sellerId, req.userId!)
        )
      );

    const softDeleteRows = await db
      .select()
      .from(conversationSoftDeletesTable)
      .where(eq(conversationSoftDeletesTable.userId, req.userId!));
    const softDeletedIds = new Set(softDeleteRows.map((r) => r.conversationId));

    const pinnedRows = await db
      .select()
      .from(conversationPinsTable)
      .where(eq(conversationPinsTable.userId, req.userId!));
    const pinnedIds = new Set(pinnedRows.map((r) => r.conversationId));

    const filtered = conversations.filter((conv) =>
      showDeleted ? softDeletedIds.has(conv.id) : !softDeletedIds.has(conv.id)
    );

    // Bulk-load read pointers for all (conversation, participant) pairs we
    // care about so unreadCount and the Seen-tick fallback are O(1) per row.
    const readRows = filtered.length === 0
      ? []
      : await db
          .select()
          .from(conversationReadsTable)
          .where(
            or(
              ...filtered.flatMap((c) => [
                and(
                  eq(conversationReadsTable.conversationId, c.id),
                  eq(conversationReadsTable.userId, c.buyerId),
                ),
                and(
                  eq(conversationReadsTable.conversationId, c.id),
                  eq(conversationReadsTable.userId, c.sellerId),
                ),
              ]),
            ),
          );
    const readByKey = new Map<string, number>();
    for (const r of readRows) {
      readByKey.set(`${r.conversationId}:${r.userId}`, r.lastReadMessageId);
    }

    const result = await Promise.all(
      filtered.map(async (conv) => {
        // A conversation is scoped to EITHER a listing OR a shop product
        // (enforced server-side by the `conversations_subject_xor` CHECK
        // constraint). Branch the subject lookup so shop-product threads
        // surface the product's title + first image instead of trying to
        // join an empty listing_id.
        let listingTitle: string | null = null;
        let listingImage: string | null = null;
        let shopProductTitle: string | null = null;
        let shopProductImage: string | null = null;
        let shopProductPrice: number | null = null;
        let shopProductShopName: string | null = null;
        if (conv.listingId !== null) {
          const [listing] = await db.select().from(listingsTable).where(eq(listingsTable.id, conv.listingId)).limit(1);
          listingTitle = listing?.title || "Deleted listing";
          listingImage = listing?.images?.[0] || null;
        } else if (conv.shopProductId !== null) {
          const [product] = await db.select().from(shopProductsTable).where(eq(shopProductsTable.id, conv.shopProductId)).limit(1);
          shopProductTitle = product?.title || "Deleted product";
          shopProductImage = product?.images?.[0] || null;
          shopProductPrice = product?.price ?? null;
          if (product?.shopId) {
            const [shop] = await db.select({ name: shopsTable.name }).from(shopsTable).where(eq(shopsTable.id, product.shopId)).limit(1);
            shopProductShopName = shop?.name ?? null;
          }
        }
        const otherUserId = conv.buyerId === req.userId ? conv.sellerId : conv.buyerId;
        const [otherUser] = await db.select().from(usersTable).where(eq(usersTable.id, otherUserId)).limit(1);
        const [otherUserReviewCountRow] = await db
          .select({ value: count() })
          .from(reviewsTable)
          .where(eq(reviewsTable.sellerId, otherUserId));

        const messages = await db
          .select()
          .from(messagesTable)
          .where(eq(messagesTable.conversationId, conv.id))
          .orderBy(desc(messagesTable.createdAt))
          .limit(1);

        const myLastReadId = readByKey.get(`${conv.id}:${req.userId}`) ?? 0;
        const otherLastReadId = readByKey.get(`${conv.id}:${otherUserId}`) ?? 0;

        const [unreadRow] = await db
          .select({ value: count() })
          .from(messagesTable)
          .where(
            and(
              eq(messagesTable.conversationId, conv.id),
              eq(messagesTable.senderId, otherUserId),
              gt(messagesTable.id, myLastReadId),
            ),
          );

        const deletedRow = softDeleteRows.find((r) => r.conversationId === conv.id);

        return {
          id: conv.id,
          listingId: conv.listingId,
          listingTitle,
          listingImage,
          shopProductId: conv.shopProductId,
          shopProductTitle,
          shopProductImage,
          shopProductPrice,
          shopProductShopName,
          isBuyer: conv.buyerId === req.userId,
          otherUser: {
            id: otherUser.id,
            name: otherUser.name,
            profilePhoto: otherUser.profilePhoto,
            isVerified: otherUser.isVerified,
            rating: otherUser.rating,
            reviewCount: Number(otherUserReviewCountRow?.value ?? 0),
          },
          lastMessage: messages[0]?.text || null,
          lastMessageAt: messages[0]?.createdAt?.toISOString() || null,
          unreadCount: Number(unreadRow?.value ?? 0),
          lastReadMessageId: myLastReadId,
          otherLastReadMessageId: otherLastReadId,
          isPinned: pinnedIds.has(conv.id),
          isDeleted: softDeletedIds.has(conv.id),
          deletedAt: deletedRow?.deletedAt?.toISOString() || null,
        };
      })
    );

    result.sort((a, b) => {
      if (!showDeleted) {
        if (a.isPinned && !b.isPinned) return -1;
        if (!a.isPinned && b.isPinned) return 1;
      }
      if (!a.lastMessageAt) return 1;
      if (!b.lastMessageAt) return -1;
      return new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime();
    });

    res.json(result);
  } catch (error) {
    console.error("Get conversations error:", error);
    res.status(500).json({ error: "Failed to get conversations" });
  }
});

router.post("/messages/conversations/:id/pin", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const convId = parseInt(req.params.id as string);
    if (isNaN(convId) || convId <= 0) {
      res.status(400).json({ error: "Invalid conversation ID" });
      return;
    }
    const [conv] = await db.select().from(conversationsTable).where(eq(conversationsTable.id, convId)).limit(1);
    if (!conv || (conv.buyerId !== req.userId && conv.sellerId !== req.userId)) {
      res.status(404).json({ error: "Conversation not found" });
      return;
    }
    const [existing] = await db.select().from(conversationPinsTable)
      .where(and(eq(conversationPinsTable.conversationId, convId), eq(conversationPinsTable.userId, req.userId!)))
      .limit(1);
    if (!existing) {
      await db.insert(conversationPinsTable).values({ conversationId: convId, userId: req.userId! });
      // Self-targeted broadcast so the caller's other signed-in devices
      // reorder the conversation list (pinned threads float to the top)
      // without waiting for the next refetch. Mirrors the read-pointer
      // multi-device sync added in task #144. Only fired when the pin
      // actually changed state to keep no-op replays silent.
      publishToUser(req.userId!, {
        type: "conversation:updated",
        conversationId: convId,
      });
    }
    res.json({ success: true });
  } catch (error) {
    console.error("Pin conversation error:", error);
    res.status(500).json({ error: "Failed to pin conversation" });
  }
});

router.delete("/messages/conversations/:id/pin", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const convId = parseInt(req.params.id as string);
    if (isNaN(convId) || convId <= 0) {
      res.status(400).json({ error: "Invalid conversation ID" });
      return;
    }
    const result = await db.delete(conversationPinsTable)
      .where(and(eq(conversationPinsTable.conversationId, convId), eq(conversationPinsTable.userId, req.userId!)));
    const removed = (result as unknown as { rowCount?: number }).rowCount ?? 0;
    if (removed > 0) {
      // Self-targeted broadcast so the caller's other signed-in devices
      // drop the pin (and re-sort the list) without polling. We only
      // emit when an actual row was deleted to avoid no-op chatter on
      // repeat unpin attempts.
      publishToUser(req.userId!, {
        type: "conversation:updated",
        conversationId: convId,
      });
    }
    res.json({ success: true });
  } catch (error) {
    console.error("Unpin conversation error:", error);
    res.status(500).json({ error: "Failed to unpin conversation" });
  }
});

router.post("/messages/conversations/:id/soft-delete", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const convId = parseInt(req.params.id as string);
    if (isNaN(convId) || convId <= 0) {
      res.status(400).json({ error: "Invalid conversation ID" });
      return;
    }
    const [conv] = await db.select().from(conversationsTable).where(eq(conversationsTable.id, convId)).limit(1);
    if (!conv || (conv.buyerId !== req.userId && conv.sellerId !== req.userId)) {
      res.status(404).json({ error: "Conversation not found" });
      return;
    }
    const [existing] = await db.select().from(conversationSoftDeletesTable)
      .where(and(eq(conversationSoftDeletesTable.conversationId, convId), eq(conversationSoftDeletesTable.userId, req.userId!)))
      .limit(1);
    if (!existing) {
      await db.insert(conversationSoftDeletesTable).values({ conversationId: convId, userId: req.userId! });
      // Tell the caller's other signed-in devices to drop this thread
      // from their active list (and surface it under "deleted") within
      // a second, instead of waiting for a refetch. Only fires on a
      // real state change to keep no-op replays silent.
      publishToUser(req.userId!, {
        type: "conversation:updated",
        conversationId: convId,
      });
    }
    res.json({ success: true });
  } catch (error) {
    console.error("Soft delete conversation error:", error);
    res.status(500).json({ error: "Failed to delete conversation" });
  }
});

router.delete("/messages/conversations/:id/soft-delete", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const convId = parseInt(req.params.id as string);
    if (isNaN(convId) || convId <= 0) {
      res.status(400).json({ error: "Invalid conversation ID" });
      return;
    }
    const result = await db.delete(conversationSoftDeletesTable)
      .where(and(eq(conversationSoftDeletesTable.conversationId, convId), eq(conversationSoftDeletesTable.userId, req.userId!)));
    const removed = (result as unknown as { rowCount?: number }).rowCount ?? 0;
    if (removed > 0) {
      // Self-targeted broadcast so the caller's other signed-in devices
      // bring the restored thread back into the active list within a
      // second. Only fires on a real state change to keep no-op replays
      // silent.
      publishToUser(req.userId!, {
        type: "conversation:updated",
        conversationId: convId,
      });
    }
    res.json({ success: true });
  } catch (error) {
    console.error("Restore conversation error:", error);
    res.status(500).json({ error: "Failed to restore conversation" });
  }
});

// Lightweight read-pointer advance: lets the mobile client report read state
// the moment a message scrolls into view, instead of waiting for the user to
// re-enter the conversation. Mirrors the GET handler's bookkeeping: clamps
// the supplied pointer to the highest message actually sent by the OTHER
// party, upserts the persisted pointer (monotonically), and re-broadcasts
// `message:read` so the sender's Seen tick advances message-by-message.
router.post(
  "/messages/conversations/:id/read",
  authMiddleware,
  async (req: AuthRequest, res) => {
    try {
      const conversationId = parseInt(req.params.id as string);
      if (isNaN(conversationId) || conversationId <= 0) {
        res.status(400).json({ error: "Invalid conversation ID" });
        return;
      }

      const rawLastReadId = (req.body ?? {}).lastReadMessageId;
      // Accept either a JSON number or a clean integer string. We reject
      // strings like "123abc" outright instead of letting parseInt silently
      // strip the suffix — a malformed pointer should surface as a 400.
      let lastReadMessageId = NaN;
      if (typeof rawLastReadId === "number") {
        lastReadMessageId = rawLastReadId;
      } else if (typeof rawLastReadId === "string" && /^-?\d+$/.test(rawLastReadId)) {
        lastReadMessageId = parseInt(rawLastReadId, 10);
      }
      if (!Number.isInteger(lastReadMessageId) || lastReadMessageId <= 0) {
        res.status(400).json({ error: "lastReadMessageId is required" });
        return;
      }

      const [conv] = await db
        .select()
        .from(conversationsTable)
        .where(eq(conversationsTable.id, conversationId))
        .limit(1);
      if (!conv || (conv.buyerId !== req.userId && conv.sellerId !== req.userId)) {
        res.status(404).json({ error: "Conversation not found" });
        return;
      }

      const otherUserId =
        conv.buyerId === req.userId ? conv.sellerId : conv.buyerId;

      // Look up the existing pointer so we know whether anything actually
      // changed and can return the post-upsert value to the caller.
      const [existing] = await db
        .select()
        .from(conversationReadsTable)
        .where(
          and(
            eq(conversationReadsTable.conversationId, conversationId),
            eq(conversationReadsTable.userId, req.userId!),
          ),
        )
        .limit(1);
      const previousLastReadId = existing?.lastReadMessageId ?? 0;

      // Clamp the supplied id to one that actually exists in this conversation
      // and was sent by the OTHER party. This prevents a buggy or hostile
      // client from advancing the pointer past messages the user has not
      // received yet, or marking their own messages as "read by themselves".
      const [maxOtherRow] = await db
        .select({ value: sql<number>`COALESCE(MAX(${messagesTable.id}), 0)` })
        .from(messagesTable)
        .where(
          and(
            eq(messagesTable.conversationId, conversationId),
            eq(messagesTable.senderId, otherUserId),
          ),
        );
      const maxOtherMessageId = Number(maxOtherRow?.value ?? 0);
      const clampedLastReadId = Math.min(lastReadMessageId, maxOtherMessageId);

      if (clampedLastReadId <= previousLastReadId) {
        // Nothing to do — pointer already at or past the requested id, or
        // the other party has not sent anything yet (clamp ceiling = 0).
        res.json({ success: true, lastReadMessageId: previousLastReadId });
        return;
      }

      await upsertLastReadPointer(conversationId, req.userId!, clampedLastReadId);

      // Notify the sender so their Seen tick updates instantly.
      publishToUser(otherUserId, {
        type: "message:read",
        conversationId,
        readerId: req.userId!,
        lastReadMessageId: clampedLastReadId,
      });
      // The receiver's own conversation list / unread badge also need to
      // refresh so other open surfaces stay consistent.
      publishToUser(req.userId!, {
        type: "conversation:updated",
        conversationId,
      });

      res.json({ success: true, lastReadMessageId: clampedLastReadId });
    } catch (error) {
      console.error("Mark conversation read error:", error);
      res.status(500).json({ error: "Failed to mark conversation as read" });
    }
  },
);

router.get("/messages/unread-count", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const totalUnread = await computeUnreadMessageCount(req.userId!);
    res.json({ unreadCount: totalUnread });
  } catch (error) {
    console.error("Get unread count error:", error);
    res.status(500).json({ error: "Failed to get unread count" });
  }
});

router.get("/messages/:conversationId", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const conversationId = parseInt(req.params.conversationId as string);

    const [conv] = await db.select().from(conversationsTable).where(eq(conversationsTable.id, conversationId)).limit(1);
    if (!conv || (conv.buyerId !== req.userId && conv.sellerId !== req.userId)) {
      res.status(404).json({ error: "Conversation not found" });
      return;
    }

    const messages = await db
      .select()
      .from(messagesTable)
      .where(eq(messagesTable.conversationId, conversationId))
      .orderBy(messagesTable.createdAt);

    const otherUserId = conv.buyerId === req.userId ? conv.sellerId : conv.buyerId;

    // The reader is now caught up to the highest message id from the OTHER
    // party in this conversation. Persist that pointer so the unread count
    // is durable across restarts and consistent with the in-memory state.
    let highestOtherMessageId = 0;
    for (const m of messages) {
      if (m.senderId === otherUserId && m.id > highestOtherMessageId) {
        highestOtherMessageId = m.id;
      }
    }

    // Look up the previous pointer so we only broadcast a `message:read`
    // event when the pointer actually advances. This avoids spamming the
    // sender every time the receiver reopens an already-read conversation.
    const [existingRead] = await db
      .select()
      .from(conversationReadsTable)
      .where(
        and(
          eq(conversationReadsTable.conversationId, conversationId),
          eq(conversationReadsTable.userId, req.userId!),
        ),
      )
      .limit(1);
    const previousLastReadId = existingRead?.lastReadMessageId ?? 0;

    if (highestOtherMessageId > 0) {
      await upsertLastReadPointer(conversationId, req.userId!, highestOtherMessageId);
    }

    if (highestOtherMessageId > previousLastReadId) {
      // Tell the original sender that their messages have been read.
      publishToUser(otherUserId, {
        type: "message:read",
        conversationId,
        readerId: req.userId!,
        lastReadMessageId: highestOtherMessageId,
      });
      // Also notify the reader's OWN other sessions so their conversation
      // list and unread-count badge update instantly across every signed-in
      // device — without waiting for the next poll tick or app focus
      // refetch. Mirrors the broadcast in the POST `.../read` handler.
      publishToUser(req.userId!, {
        type: "conversation:updated",
        conversationId,
      });
    }

    const messagesById = new Map(messages.map((m) => [m.id, m]));

    res.json(
      messages.map((m) => {
        const replyTo = m.replyToId ? messagesById.get(m.replyToId) : null;
        return {
          id: m.id,
          conversationId: m.conversationId,
          senderId: m.senderId,
          text: m.text,
          imageUrl: m.imageUrl || null,
          locationLat: m.locationLat || null,
          locationLng: m.locationLng || null,
          locationName: m.locationName || null,
          replyToId: m.replyToId || null,
          replyTo: replyTo
            ? { id: replyTo.id, senderId: replyTo.senderId, text: replyTo.text }
            : null,
          createdAt: m.createdAt.toISOString(),
        };
      })
    );
  } catch (error) {
    console.error("Get messages error:", error);
    res.status(500).json({ error: "Failed to get messages" });
  }
});

router.post("/messages/send", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const { conversationId, receiverId, listingId, shopProductId, text, imageUrl, locationLat, locationLng, locationName, replyToId } = req.body;

    if (!receiverId || !text) {
      res.status(400).json({ error: "receiverId and text are required" });
      return;
    }

    let convId = conversationId;

    if (convId) {
      const [existingConv] = await db.select().from(conversationsTable).where(eq(conversationsTable.id, convId)).limit(1);
      if (!existingConv || (existingConv.buyerId !== req.userId && existingConv.sellerId !== req.userId)) {
        res.status(403).json({ error: "Not authorized for this conversation" });
        return;
      }
    }

    if (!convId) {
      const subjectResult = parseSendSubject(listingId, shopProductId);
      if (!subjectResult.ok) {
        res.status(400).json({ error: subjectResult.error });
        return;
      }
      const convResult = await findOrCreateConversation({
        subject: subjectResult.subject,
        requesterId: req.userId!,
        receiverId,
      });
      if (!convResult.ok) {
        res.status(convResult.status).json({ error: convResult.error });
        return;
      }
      convId = convResult.conversationId;
    }

    let validReplyToId: number | null = null;
    if (replyToId) {
      const parsedReplyId = parseInt(replyToId);
      if (!isNaN(parsedReplyId)) {
        const [replyMsg] = await db.select().from(messagesTable)
          .where(and(eq(messagesTable.id, parsedReplyId), eq(messagesTable.conversationId, convId)))
          .limit(1);
        if (replyMsg) validReplyToId = parsedReplyId;
      }
    }

    // Strip EXIF/GPS from inline `data:image/...;base64,...` payloads
    // before they land in `messages.image_url`. The chat composer ships
    // photos this way, and the EXIF would otherwise leak the sender's home
    // GPS to the other participant. Non-image / non-data-URI values are
    // returned untouched (e.g. object-storage URLs from other code paths).
    const scrubbedImageUrl =
      typeof imageUrl === "string" && imageUrl.length > 0
        ? scrubInlineImageDataUri(imageUrl)
        : imageUrl || null;

    const [message] = await db.insert(messagesTable).values({
      conversationId: convId,
      senderId: req.userId!,
      text,
      imageUrl: scrubbedImageUrl || null,
      locationLat: locationLat || null,
      locationLng: locationLng || null,
      locationName: locationName || null,
      replyToId: validReplyToId,
    }).returning();

    let replyTo = null;
    if (message.replyToId) {
      const [orig] = await db.select().from(messagesTable).where(eq(messagesTable.id, message.replyToId)).limit(1);
      if (orig) replyTo = { id: orig.id, senderId: orig.senderId, text: orig.text };
    }

    res.status(201).json({
      id: message.id,
      conversationId: message.conversationId,
      senderId: message.senderId,
      text: message.text,
      imageUrl: message.imageUrl || null,
      locationLat: message.locationLat || null,
      locationLng: message.locationLng || null,
      locationName: message.locationName || null,
      replyToId: message.replyToId || null,
      replyTo,
      createdAt: message.createdAt.toISOString(),
    });

    void broadcastNewMessage(message.conversationId, message.senderId, message.id, message.text);
  } catch (error) {
    console.error("Send message error:", error);
    res.status(500).json({ error: "Failed to send message" });
  }
});

router.post(
  "/messages/send-image",
  authMiddleware,
  imageUploadMiddleware,
  async (req: AuthRequest, res) => {
    try {
      const { conversationId, receiverId, listingId, replyToId, text } = req.body;

      if (!req.file) {
        res.status(400).json({ error: "Image file is required" });
        return;
      }

      const parsedReceiverId = receiverId ? parseInt(receiverId) : null;

      // Validate identity / required IDs and conversation membership BEFORE
      // touching object storage so a malformed or unauthorized request can't
      // leave behind an orphan blob in the bucket. Mirrors the ordering used
      // by the send-video / send-file routes.
      if (!parsedReceiverId) {
        res.status(400).json({ error: "receiverId is required" });
        return;
      }

      let convId = conversationId ? parseInt(conversationId) : null;
      let parsedSubject: SendSubject | null = null;
      if (!convId) {
        const subjectResult = parseSendSubject(listingId, req.body.shopProductId);
        if (!subjectResult.ok) {
          res.status(400).json({ error: subjectResult.error });
          return;
        }
        parsedSubject = subjectResult.subject;
      }

      if (convId) {
        const [existingConv] = await db.select().from(conversationsTable).where(eq(conversationsTable.id, convId)).limit(1);
        if (!existingConv || (existingConv.buyerId !== req.userId && existingConv.sellerId !== req.userId)) {
          res.status(403).json({ error: "Not authorized for this conversation" });
          return;
        }
      }

      // Sniff the actual image bytes by magic header instead of trusting
      // the multipart `Content-Type`. This both rejects non-image uploads
      // (e.g. a renamed .exe with `image/jpeg` declared) and lets HEIC
      // photos through even when the picker hands us
      // `application/octet-stream` for them.
      const sniffedMime = sniffImageMimeType(req.file.buffer);
      if (!sniffedMime || !ALLOWED_IMAGE_MIME_TYPES.has(sniffedMime)) {
        res.status(400).json({
          error:
            "Unsupported image type. Allowed: JPEG, PNG, WebP, GIF, HEIC/HEIF.",
        });
        return;
      }

      // Strip EXIF / XMP / GPS metadata before the bytes leave this
      // process. Phone cameras embed home-address-precision GPS in
      // JPEG / HEIC EXIF; we don't want that to land in Object Storage
      // (mirrors the GPS-scrub previously applied inline to data URIs in
      // /messages/send via scrubInlineImageDataUri).
      const scrubbedBuffer = stripImageMetadata(req.file.buffer, sniffedMime);

      if (!convId && parsedSubject) {
        const convResult = await findOrCreateConversation({
          subject: parsedSubject,
          requesterId: req.userId!,
          receiverId: parsedReceiverId,
        });
        if (!convResult.ok) {
          res.status(convResult.status).json({ error: convResult.error });
          return;
        }
        convId = convResult.conversationId;
      }

      let validReplyToId: number | null = null;
      if (replyToId) {
        const parsedReplyId = parseInt(replyToId);
        if (!isNaN(parsedReplyId)) {
          const [replyMsg] = await db.select().from(messagesTable)
            .where(and(eq(messagesTable.id, parsedReplyId), eq(messagesTable.conversationId, convId!)))
            .limit(1);
          if (replyMsg) validReplyToId = parsedReplyId;
        }
      }

      // Push the (scrubbed) bytes to object storage and only persist the
      // public serve URL on the message row. This keeps `messages.image_url`
      // small (a ~50-character path instead of a 33%-inflated base64 blob)
      // so conversation fetches no longer transfer multi-MB data URIs over
      // the wire for photo threads — mirroring how send-file and send-video
      // already work.
      let imageUrl: string;
      try {
        const { objectId } = await objectStorageService.uploadBuffer({
          buffer: scrubbedBuffer,
          contentType: sniffedMime,
        });
        imageUrl = buildPublicObjectPath(objectId);
      } catch (err) {
        console.error("Send image: object storage upload failed:", err);
        res.status(500).json({ error: "Failed to upload image" });
        return;
      }

      const messageText =
        typeof text === "string" && text.trim().length > 0 ? text : "📷 Photo";

      const [message] = await db.insert(messagesTable).values({
        conversationId: convId!,
        senderId: req.userId!,
        text: messageText,
        imageUrl,
        replyToId: validReplyToId,
      }).returning();

      res.status(201).json({
        id: message.id,
        conversationId: message.conversationId,
        senderId: message.senderId,
        text: message.text,
        imageUrl: message.imageUrl || null,
        locationLat: null,
        locationLng: null,
        locationName: null,
        replyToId: message.replyToId || null,
        replyTo: null,
        createdAt: message.createdAt.toISOString(),
      });

      void broadcastNewMessage(message.conversationId, message.senderId, message.id, message.text);
    } catch (error) {
      console.error("Send image error:", error);
      res.status(500).json({ error: "Failed to send image" });
    }
  }
);

router.post(
  "/messages/send-video",
  authMiddleware,
  videoUploadMiddleware,
  async (req: AuthRequest, res) => {
    try {
      const { conversationId, receiverId, listingId, replyToId } = req.body;

      if (!req.file) {
        res.status(400).json({ error: "Video file is required" });
        return;
      }

      const parsedReceiverId = receiverId ? parseInt(receiverId) : null;

      // Validate identity / required IDs and conversation membership BEFORE
      // streaming the bytes to object storage so a malformed or unauthorized
      // request can't leave behind an orphan blob in the bucket.
      if (!parsedReceiverId) {
        res.status(400).json({ error: "receiverId is required" });
        return;
      }

      let convId = conversationId ? parseInt(conversationId) : null;
      let parsedSubject: SendSubject | null = null;
      if (!convId) {
        const subjectResult = parseSendSubject(listingId, req.body.shopProductId);
        if (!subjectResult.ok) {
          res.status(400).json({ error: subjectResult.error });
          return;
        }
        parsedSubject = subjectResult.subject;
      }

      if (convId) {
        const [existingConv] = await db.select().from(conversationsTable).where(eq(conversationsTable.id, convId)).limit(1);
        if (!existingConv || (existingConv.buyerId !== req.userId && existingConv.sellerId !== req.userId)) {
          res.status(403).json({ error: "Not authorized for this conversation" });
          return;
        }
      }

      // Resolve subject -> conversation BEFORE streaming bytes to object
      // storage so a non-existent listing/shop product or invalid subject
      // doesn't leave an orphan blob behind (mirrors the image/file send
      // ordering).
      if (!convId && parsedSubject) {
        const convResult = await findOrCreateConversation({
          subject: parsedSubject,
          requesterId: req.userId!,
          receiverId: parsedReceiverId,
        });
        if (!convResult.ok) {
          res.status(convResult.status).json({ error: convResult.error });
          return;
        }
        convId = convResult.conversationId;
      }

      const mimeType = req.file.mimetype || "video/mp4";
      let videoUrl: string;
      try {
        const { objectId } = await objectStorageService.uploadBuffer({
          buffer: req.file.buffer,
          contentType: mimeType,
        });
        videoUrl = buildChatVideoUrl(objectId);
      } catch (err) {
        console.error("Send video: object storage upload failed:", err);
        res.status(500).json({ error: "Failed to upload video" });
        return;
      }

      let validReplyToId: number | null = null;
      if (replyToId) {
        const parsedReplyId = parseInt(replyToId);
        if (!isNaN(parsedReplyId)) {
          const [replyMsg] = await db.select().from(messagesTable)
            .where(and(eq(messagesTable.id, parsedReplyId), eq(messagesTable.conversationId, convId!)))
            .limit(1);
          if (replyMsg) validReplyToId = parsedReplyId;
        }
      }

      const [message] = await db.insert(messagesTable).values({
        conversationId: convId!,
        senderId: req.userId!,
        text: "🎥 Video",
        imageUrl: videoUrl,
        replyToId: validReplyToId,
      }).returning();

      res.status(201).json({
        id: message.id,
        conversationId: message.conversationId,
        senderId: message.senderId,
        text: message.text,
        imageUrl: message.imageUrl || null,
        locationLat: null,
        locationLng: null,
        locationName: null,
        replyToId: message.replyToId || null,
        replyTo: null,
        createdAt: message.createdAt.toISOString(),
      });

      void broadcastNewMessage(message.conversationId, message.senderId, message.id, message.text);
    } catch (error) {
      console.error("Send video error:", error);
      res.status(500).json({ error: "Failed to send video" });
    }
  }
);

router.post(
  "/messages/send-file",
  authMiddleware,
  documentUploadMiddleware,
  async (req: AuthRequest, res) => {
    try {
      const { conversationId, receiverId, listingId, replyToId, fileName } = req.body;

      if (!req.file) {
        res.status(400).json({ error: "File is required" });
        return;
      }

      const mimeType = req.file.mimetype || "application/octet-stream";
      const name = fileName || req.file.originalname || "file";

      const parsedReceiverId = receiverId ? parseInt(receiverId) : null;

      if (!parsedReceiverId) {
        res.status(400).json({ error: "receiverId is required" });
        return;
      }

      let convId = conversationId ? parseInt(conversationId) : null;
      let parsedSubject: SendSubject | null = null;
      if (!convId) {
        const subjectResult = parseSendSubject(listingId, req.body.shopProductId);
        if (!subjectResult.ok) {
          res.status(400).json({ error: subjectResult.error });
          return;
        }
        parsedSubject = subjectResult.subject;
      }

      if (convId) {
        const [existingConv] = await db.select().from(conversationsTable).where(eq(conversationsTable.id, convId)).limit(1);
        if (!existingConv || (existingConv.buyerId !== req.userId && existingConv.sellerId !== req.userId)) {
          res.status(403).json({ error: "Not authorized for this conversation" });
          return;
        }
      }

      if (!convId && parsedSubject) {
        const convResult = await findOrCreateConversation({
          subject: parsedSubject,
          requesterId: req.userId!,
          receiverId: parsedReceiverId,
        });
        if (!convResult.ok) {
          res.status(convResult.status).json({ error: convResult.error });
          return;
        }
        convId = convResult.conversationId;
      }

      let validReplyToId: number | null = null;
      if (replyToId) {
        const parsedReplyId = parseInt(replyToId);
        if (!isNaN(parsedReplyId)) {
          const [replyMsg] = await db.select().from(messagesTable)
            .where(and(eq(messagesTable.id, parsedReplyId), eq(messagesTable.conversationId, convId!)))
            .limit(1);
          if (replyMsg) validReplyToId = parsedReplyId;
        }
      }

      // Push the bytes to object storage and only persist the public serve
      // URL on the message row. This keeps `messages.image_url` small (a
      // ~50-character path instead of a 33%-inflated base64 blob) so
      // conversation fetches no longer transfer multi-MB data URIs over
      // the wire for document threads. We deliberately upload AFTER the
      // request/conversation auth checks above so a rejected sender
      // doesn't leave orphaned bytes in the bucket.
      const { objectId } = await objectStorageService.uploadBuffer({
        buffer: req.file.buffer,
        contentType: mimeType,
      });
      const fileUrl = buildPublicObjectPath(objectId);

      const [message] = await db.insert(messagesTable).values({
        conversationId: convId!,
        senderId: req.userId!,
        text: `📎 File: ${name}`,
        imageUrl: fileUrl,
        replyToId: validReplyToId,
      }).returning();

      res.status(201).json({
        id: message.id,
        conversationId: message.conversationId,
        senderId: message.senderId,
        text: message.text,
        imageUrl: message.imageUrl || null,
        locationLat: null,
        locationLng: null,
        locationName: null,
        replyToId: message.replyToId || null,
        replyTo: null,
        createdAt: message.createdAt.toISOString(),
      });

      void broadcastNewMessage(message.conversationId, message.senderId, message.id, message.text);
    } catch (error) {
      console.error("Send file error:", error);
      res.status(500).json({ error: "Failed to send file" });
    }
  }
);

export default router;
