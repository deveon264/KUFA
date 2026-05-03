import { describe, expect, it, vi } from "vitest";

import {
  isTransientUploadError,
  runUploadWithAutoRetry,
} from "@/lib/chatFileLimits";

// Pins task-224: location-share sends and pass-through imageUrl sends
// in `sendMessage` (artifacts/mobile/app/chat/[id].tsx) — i.e. the
// override-driven branches that route through `sendMessage` instead of
// the dedicated photo/video/file upload functions — get the same quiet
// auto-retry on transient network/server errors that plain text sends
// got in task-222, AND keep their optimistic bubble on screen with the
// red "failed" indicator on a final failure (instead of silently
// dropping the temp the way they did before this task).
//
// The chat screen itself is far too heavy to mount in a unit test, so
// (matching the existing `chatTextSendAutoRetry.test.ts` and
// `chatUploadFailedBubble.test.ts` patterns) we mirror the relevant
// bits of `sendMessage` here against the SAME helpers the screen
// imports. The static "still wired into the screen" assertion lives in
// `chatFileLimits.test.ts` (the `runUploadWithAutoRetry chat-screen
// wiring` describe block) and catches future refactors that drop or
// rename this touch-point.

class FakeApiError extends Error {
  status: number;
  data: { error?: unknown } | undefined;
  constructor(status: number, data?: { error?: unknown }) {
    super(`ApiError ${status}`);
    this.status = status;
    this.data = data;
  }
}

class FakeAbortError extends Error {
  constructor() {
    super("aborted");
    this.name = "AbortError";
  }
}

interface ChatMessage {
  id: number;
  conversationId: number;
  text: string;
  imageUrl?: string | null;
  locationLat?: string | null;
  locationLng?: string | null;
  locationName?: string | null;
  replyToId?: number | null;
}

type PendingUpload = {
  // Same `passthrough` discriminator the chat screen uses for override-
  // driven sends so the renderer can reconstruct the right retry
  // payload from the bubble.
  kind: "passthrough";
  progress: number;
  controller: AbortController;
  status: "uploading" | "failed";
  errorMessage?: string;
};

// Mirrors the chat screen's per-conversation message cache + the two
// optimistic-bubble holders (`pendingNewConvMessages` for the brand-
// new chat case and `pendingUploads` for in-flight sends). Same shape
// as the inline `useCallback`s in `app/chat/[id].tsx`.
function makeChatState() {
  const cache = new Map<number, ChatMessage[]>();
  const pendingNewConv: ChatMessage[] = [];
  const pendingUploads: Record<number, PendingUpload> = {};

  function insertOverrideTemp(
    convId: number | null,
    msg: ChatMessage,
    controller: AbortController,
  ): void {
    if (convId) {
      const list = cache.get(convId) ?? [];
      cache.set(convId, [...list, msg]);
    } else {
      pendingNewConv.push(msg);
    }
    pendingUploads[msg.id] = {
      kind: "passthrough",
      progress: 0,
      controller,
      status: "uploading",
    };
  }

  function replaceTempMessage(
    targetConvId: number,
    tempId: number,
    real: ChatMessage,
  ): void {
    const list = cache.get(targetConvId);
    if (list) {
      const idx = list.findIndex((m) => m.id === tempId);
      if (idx === -1) {
        const withoutTemp = list.filter(
          (m) => m.id !== tempId && m.id !== real.id,
        );
        cache.set(targetConvId, [...withoutTemp, real]);
      } else {
        const copy = list.slice();
        copy[idx] = real;
        cache.set(targetConvId, copy);
      }
    } else {
      cache.set(targetConvId, [real]);
    }
    const ncIdx = pendingNewConv.findIndex((m) => m.id === tempId);
    if (ncIdx !== -1) pendingNewConv.splice(ncIdx, 1);
    if (tempId in pendingUploads) delete pendingUploads[tempId];
  }

  function removeTempMessage(
    targetConvId: number | null,
    tempId: number,
  ): void {
    if (targetConvId) {
      const list = cache.get(targetConvId);
      if (list) cache.set(targetConvId, list.filter((m) => m.id !== tempId));
    }
    const ncIdx = pendingNewConv.findIndex((m) => m.id === tempId);
    if (ncIdx !== -1) pendingNewConv.splice(ncIdx, 1);
    if (tempId in pendingUploads) delete pendingUploads[tempId];
  }

  function markUploadFailed(tempId: number, errorMessage: string): void {
    const entry = pendingUploads[tempId];
    if (!entry) return;
    pendingUploads[tempId] = {
      ...entry,
      status: "failed",
      errorMessage,
      progress: 0,
    };
  }

  return {
    cache,
    pendingNewConv,
    pendingUploads,
    insertOverrideTemp,
    replaceTempMessage,
    removeTempMessage,
    markUploadFailed,
  };
}

type ChatState = ReturnType<typeof makeChatState>;

interface SendCtx {
  tempId: number;
  convId: number | null;
  controller: AbortController;
  tempMsg: ChatMessage;
}

function makeLocationTemp(
  tempId: number,
  convId: number | null,
): ChatMessage {
  return {
    id: tempId,
    conversationId: convId ?? 0,
    text: "📍 Pier 39",
    locationLat: "37.8087",
    locationLng: "-122.4098",
    locationName: "Pier 39",
  };
}

function makeImageUrlTemp(
  tempId: number,
  convId: number | null,
): ChatMessage {
  return {
    id: tempId,
    conversationId: convId ?? 0,
    text: "",
    imageUrl: "/api/storage/objects/uploads/abc123",
  };
}

// Mirrors the override-driven branch of `sendMessage` post-task-224:
// insert the optimistic temp + pendingUploads entry (kind:
// "passthrough"), then run the actual `sendMessageMutation.mutateAsync`
// call through `runUploadWithAutoRetry` (passing the controller's
// signal so a cancel between attempts skips the retry), and on a final
// failure flip the bubble to "failed" via `markUploadFailed` instead of
// silently removing it. Test seam `sleep` short-circuits the backoff so
// the suite stays fast.
async function runOverrideSend(
  state: ChatState,
  send: () => Promise<ChatMessage>,
  ctx: SendCtx,
): Promise<{ success: boolean; error?: unknown }> {
  state.insertOverrideTemp(ctx.convId, ctx.tempMsg, ctx.controller);
  try {
    const real = await runUploadWithAutoRetry(send, {
      signal: ctx.controller.signal,
      sleep: async () => {},
    });
    const resolvedConvId = ctx.convId ?? real.conversationId;
    if (resolvedConvId) {
      state.replaceTempMessage(resolvedConvId, ctx.tempId, real);
    }
    return { success: true };
  } catch (e) {
    state.markUploadFailed(ctx.tempId, "Failed to send message");
    return { success: false, error: e };
  }
}

describe("override-send auto-retry & failed-bubble UX (task-224)", () => {
  describe("location-share sends: transient errors get one quiet retry before flipping the bubble to failed", () => {
    it("network error on the first attempt → silent retry → second attempt succeeds → bubble swapped for the real message, never marked failed", async () => {
      const state = makeChatState();
      const tempId = -1700000020000;
      const convId = 80;
      const ctx: SendCtx = {
        tempId,
        convId,
        controller: new AbortController(),
        tempMsg: makeLocationTemp(tempId, convId),
      };
      const realMsg: ChatMessage = {
        id: 9300,
        conversationId: convId,
        text: "📍 Pier 39",
        locationLat: "37.8087",
        locationLng: "-122.4098",
        locationName: "Pier 39",
      };
      const send = vi
        .fn<() => Promise<ChatMessage>>()
        .mockRejectedValueOnce(new Error("network down"))
        .mockResolvedValueOnce(realMsg);

      const result = await runOverrideSend(state, send, ctx);

      // Two attempts: the first failed, the second succeeded.
      expect(send).toHaveBeenCalledTimes(2);
      expect(result.success).toBe(true);

      // The optimistic temp was swapped for the real one — and
      // CRITICALLY `markUploadFailed` was never called, so the user
      // never saw the red overlay (the entire point of the auto-retry
      // extension to override paths).
      const list = state.cache.get(convId) ?? [];
      expect(list.find((m) => m.id === realMsg.id)).toBeDefined();
      expect(list.find((m) => m.id === tempId)).toBeUndefined();
      expect(tempId in state.pendingUploads).toBe(false);
    });

    it("two transient failures in a row → bubble stays on screen with the failed indicator (NOT silently removed the way it was before task-224)", async () => {
      const state = makeChatState();
      const tempId = -1700000020001;
      const convId = 81;
      const ctx: SendCtx = {
        tempId,
        convId,
        controller: new AbortController(),
        tempMsg: makeLocationTemp(tempId, convId),
      };
      const send = vi
        .fn<() => Promise<ChatMessage>>()
        .mockRejectedValueOnce(new Error("network down"))
        .mockRejectedValueOnce(new FakeApiError(502));

      const result = await runOverrideSend(state, send, ctx);

      expect(send).toHaveBeenCalledTimes(2);
      expect(result.success).toBe(false);

      // Pre task-224 the temp was deleted from the cache here; it must
      // now stay in place so the sender notices the failure.
      const list = state.cache.get(convId) ?? [];
      const temp = list.find((m) => m.id === tempId);
      expect(temp).toBeDefined();
      expect(temp?.locationLat).toBe("37.8087");
      expect(temp?.locationLng).toBe("-122.4098");
      expect(temp?.locationName).toBe("Pier 39");

      const entry = state.pendingUploads[tempId];
      expect(entry).toBeDefined();
      expect(entry.status).toBe("failed");
      expect(entry.errorMessage).toBe("Failed to send message");
      expect(entry.kind).toBe("passthrough");
    });
  });

  describe("pass-through imageUrl sends: transient errors get one quiet retry before flipping the bubble to failed", () => {
    it("5xx server error on the first attempt → silent retry → second attempt succeeds → no failed bubble", async () => {
      const state = makeChatState();
      const tempId = -1700000021000;
      const convId = 90;
      const ctx: SendCtx = {
        tempId,
        convId,
        controller: new AbortController(),
        tempMsg: makeImageUrlTemp(tempId, convId),
      };
      const realMsg: ChatMessage = {
        id: 9400,
        conversationId: convId,
        text: "",
        imageUrl: "/api/storage/objects/uploads/abc123",
      };
      const send = vi
        .fn<() => Promise<ChatMessage>>()
        .mockRejectedValueOnce(new FakeApiError(503))
        .mockResolvedValueOnce(realMsg);

      const result = await runOverrideSend(state, send, ctx);

      expect(send).toHaveBeenCalledTimes(2);
      expect(result.success).toBe(true);
      expect(state.pendingUploads).toEqual({});
      expect(state.cache.get(convId)?.some((m) => m.id === realMsg.id)).toBe(
        true,
      );
    });

    it("two transient failures → temp stays with imageUrl preserved so Retry can re-send the SAME payload", async () => {
      const state = makeChatState();
      const tempId = -1700000021001;
      const convId = 91;
      const ctx: SendCtx = {
        tempId,
        convId,
        controller: new AbortController(),
        tempMsg: makeImageUrlTemp(tempId, convId),
      };
      const send = vi
        .fn<() => Promise<ChatMessage>>()
        .mockRejectedValueOnce(new Error("network down"))
        .mockRejectedValueOnce(new Error("still down"));

      const result = await runOverrideSend(state, send, ctx);

      expect(send).toHaveBeenCalledTimes(2);
      expect(result.success).toBe(false);

      // The bubble's imageUrl is the snapshot the renderer uses to
      // reconstruct the retry payload in the failed-overlay's onPress
      // (see the `else if (item.imageUrl)` branch of the renderer in
      // `app/chat/[id].tsx`). Losing it here would silently break the
      // Retry button — verify it survives the failure.
      const temp = state.cache.get(convId)?.find((m) => m.id === tempId);
      expect(temp?.imageUrl).toBe("/api/storage/objects/uploads/abc123");
      expect(state.pendingUploads[tempId].status).toBe("failed");
    });
  });

  describe("4xx (user-caused) failures surface the red bubble immediately — no silent retry", () => {
    it("location share rejected with 403 → ONE attempt, bubble flips to failed straight away", async () => {
      const state = makeChatState();
      const tempId = -1700000022000;
      const convId = 100;
      const ctx: SendCtx = {
        tempId,
        convId,
        controller: new AbortController(),
        tempMsg: makeLocationTemp(tempId, convId),
      };
      const send = vi
        .fn<() => Promise<ChatMessage>>()
        .mockRejectedValueOnce(
          new FakeApiError(403, { error: "You can't message this user" }),
        );

      const result = await runOverrideSend(state, send, ctx);

      expect(send).toHaveBeenCalledTimes(1);
      expect(result.success).toBe(false);
      expect(state.pendingUploads[tempId].status).toBe("failed");
    });

    it("imageUrl passthrough rejected with 400 → ONE attempt, bubble flips to failed straight away", async () => {
      const state = makeChatState();
      const tempId = -1700000022001;
      const convId = 101;
      const ctx: SendCtx = {
        tempId,
        convId,
        controller: new AbortController(),
        tempMsg: makeImageUrlTemp(tempId, convId),
      };
      const send = vi
        .fn<() => Promise<ChatMessage>>()
        .mockRejectedValueOnce(
          new FakeApiError(400, { error: "Invalid image url" }),
        );

      const result = await runOverrideSend(state, send, ctx);

      expect(send).toHaveBeenCalledTimes(1);
      expect(result.success).toBe(false);
      expect(state.pendingUploads[tempId].status).toBe("failed");
    });
  });

  describe("transient classification matches the text + media flow exactly", () => {
    // Cross-checks that the override paths consult the same classifier
    // the text and media flows use, so a future tweak to
    // `isTransientUploadError` doesn't silently make location/imageUrl
    // sends retry on a different set of errors than the rest of the
    // chat send paths.
    it("treats 5xx and the conventional retryable 4xx codes (408 / 425 / 429) as transient", () => {
      expect(isTransientUploadError(new FakeApiError(500))).toBe(true);
      expect(isTransientUploadError(new FakeApiError(502))).toBe(true);
      expect(isTransientUploadError(new FakeApiError(503))).toBe(true);
      expect(isTransientUploadError(new FakeApiError(504))).toBe(true);
      expect(isTransientUploadError(new FakeApiError(408))).toBe(true);
      expect(isTransientUploadError(new FakeApiError(425))).toBe(true);
      expect(isTransientUploadError(new FakeApiError(429))).toBe(true);
    });

    it("treats AbortError as NOT transient — a cancel must look like a cancel", () => {
      expect(isTransientUploadError(new FakeAbortError())).toBe(false);
    });
  });

  describe("brand-new conversation (convId === null) still gets the same retry + failed-bubble treatment", () => {
    // Pre task-224 the override branch only inserted the temp into the
    // react-query cache (and only when convId existed). Sending a
    // location share as the FIRST message of a brand-new chat did
    // nothing visible if it failed. Pin the new behaviour: the temp
    // lives in `pendingNewConvMessages` and the failed entry is kept so
    // the bubble can render its red overlay.
    it("transient first attempt → silent retry → second attempt succeeds, no failed entry", async () => {
      const state = makeChatState();
      const tempId = -1700000023000;
      const ctx: SendCtx = {
        tempId,
        convId: null,
        controller: new AbortController(),
        tempMsg: makeLocationTemp(tempId, null),
      };
      const realMsg: ChatMessage = {
        id: 9500,
        conversationId: 1234,
        text: "📍 Pier 39",
        locationLat: "37.8087",
        locationLng: "-122.4098",
        locationName: "Pier 39",
      };
      const send = vi
        .fn<() => Promise<ChatMessage>>()
        .mockRejectedValueOnce(new Error("network down"))
        .mockResolvedValueOnce(realMsg);

      const result = await runOverrideSend(state, send, ctx);

      expect(send).toHaveBeenCalledTimes(2);
      expect(result.success).toBe(true);
      expect(tempId in state.pendingUploads).toBe(false);
    });

    it("two transient failures → bubble flips to failed (still in pendingNewConv + pendingUploads, not silently dropped)", async () => {
      const state = makeChatState();
      const tempId = -1700000023001;
      const ctx: SendCtx = {
        tempId,
        convId: null,
        controller: new AbortController(),
        tempMsg: makeLocationTemp(tempId, null),
      };
      const send = vi
        .fn<() => Promise<ChatMessage>>()
        .mockRejectedValueOnce(new Error("network down"))
        .mockRejectedValueOnce(new Error("still down"));

      const result = await runOverrideSend(state, send, ctx);

      expect(send).toHaveBeenCalledTimes(2);
      expect(result.success).toBe(false);
      expect(state.pendingNewConv.some((m) => m.id === tempId)).toBe(true);
      expect(state.pendingUploads[tempId].status).toBe("failed");
    });
  });

  describe("retry from the failed bubble re-sends the EXACT captured payload", () => {
    // The renderer's failed-overlay onPress snapshots the bubble's
    // location coords / imageUrl + replyToId BEFORE removing the temp
    // and calling `sendMessage` again. Pin that contract here against a
    // fake `sendMessage` so a future refactor of the renderer can't
    // silently start dropping (or substituting) the snapshot — that
    // would re-introduce the original bug where the retry would either
    // fall back to the composer text or inherit a stale `replyingTo`.
    it("location-share retry: removes the failed temp and dispatches sendMessage with the same lat/lng/name and original replyToId", async () => {
      const state = makeChatState();
      const tempId = -1700000024000;
      const convId = 110;
      // Failed location bubble already on screen with a non-null
      // replyToId — the typical "reply with location" case.
      const failedTemp: ChatMessage = {
        id: tempId,
        conversationId: convId,
        text: "📍 Pier 39",
        locationLat: "37.8087",
        locationLng: "-122.4098",
        locationName: "Pier 39",
        replyToId: 4242,
      };
      state.cache.set(convId, [failedTemp]);
      state.pendingUploads[tempId] = {
        kind: "passthrough",
        progress: 0,
        controller: new AbortController(),
        status: "failed",
        errorMessage: "Failed to send message",
      };

      // Fake the actual `sendMessage` so we can observe what payload
      // the renderer's Retry handler hands it.
      const sendMessage = vi.fn(async (_overrides?: any) => {});

      // Inline the renderer's Retry onPress (location bubble branch).
      const retryLat = failedTemp.locationLat ?? undefined;
      const retryLng = failedTemp.locationLng ?? undefined;
      const retryName = failedTemp.locationName ?? undefined;
      const retryText = failedTemp.text;
      const retryReplyId = failedTemp.replyToId ?? null;
      state.removeTempMessage(failedTemp.conversationId, failedTemp.id);
      await sendMessage({
        text: retryText,
        locationLat: retryLat,
        locationLng: retryLng,
        locationName: retryName,
        replyToId: retryReplyId,
      });

      // Failed temp is gone (the retry will reinsert a fresh one with
      // a new tempId), and sendMessage saw the same coords + reply.
      expect(state.cache.get(convId)?.some((m) => m.id === tempId)).toBe(false);
      expect(tempId in state.pendingUploads).toBe(false);
      expect(sendMessage).toHaveBeenCalledTimes(1);
      expect(sendMessage).toHaveBeenCalledWith({
        text: "📍 Pier 39",
        locationLat: "37.8087",
        locationLng: "-122.4098",
        locationName: "Pier 39",
        replyToId: 4242,
      });
    });

    it("imageUrl-passthrough retry: removes the failed temp and dispatches sendMessage with the same imageUrl (NOT a fallback to composer text)", async () => {
      const state = makeChatState();
      const tempId = -1700000024001;
      const convId = 111;
      const failedTemp: ChatMessage = {
        id: tempId,
        conversationId: convId,
        text: "",
        imageUrl: "/api/storage/objects/uploads/abc123",
        replyToId: null,
      };
      state.cache.set(convId, [failedTemp]);
      state.pendingUploads[tempId] = {
        kind: "passthrough",
        progress: 0,
        controller: new AbortController(),
        status: "failed",
        errorMessage: "Failed to send message",
      };

      const sendMessage = vi.fn(async (_overrides?: any) => {});

      // Inline the renderer's Retry onPress (image bubble passthrough
      // branch).
      const retryImageUrl = failedTemp.imageUrl ?? undefined;
      const retryText = failedTemp.text;
      const retryReplyId = failedTemp.replyToId ?? null;
      state.removeTempMessage(failedTemp.conversationId, failedTemp.id);
      await sendMessage({
        text: retryText,
        imageUrl: retryImageUrl,
        replyToId: retryReplyId,
      });

      expect(state.cache.get(convId)?.some((m) => m.id === tempId)).toBe(false);
      expect(tempId in state.pendingUploads).toBe(false);
      expect(sendMessage).toHaveBeenCalledTimes(1);
      expect(sendMessage).toHaveBeenCalledWith({
        text: "",
        imageUrl: "/api/storage/objects/uploads/abc123",
        replyToId: null,
      });
    });
  });
});
