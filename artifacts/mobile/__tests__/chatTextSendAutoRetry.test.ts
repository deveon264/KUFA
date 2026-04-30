import { describe, expect, it, vi } from "vitest";

import {
  isTransientUploadError,
  runUploadWithAutoRetry,
} from "@/lib/chatFileLimits";

// Pins task-222: plain text sends in `sendMessage` (artifacts/mobile/
// app/chat/[id].tsx) get one transparent retry on transient
// network/server errors before the optimistic bubble flips to the red
// "failed" state added in task-215. This is the parallel of the media
// auto-retry from task-211 — same helper (`runUploadWithAutoRetry`),
// same transient-classification rules (`isTransientUploadError`), but
// driving the JSON `sendMessageMutation.mutateAsync` call instead of
// the multipart `sendImageMessage` / `sendVideoMessage` /
// `sendFileMessage` calls.
//
// The chat screen itself is far too heavy to mount in a unit test, so
// (matching the existing `chatUploadFailedBubble.test.ts` pattern) we
// mirror the relevant bits of `sendMessage` here against the SAME
// helpers the screen imports. A separate static "still wired into the
// screen" assertion lives in `chatFileLimits.test.ts` (the
// `runUploadWithAutoRetry chat-screen wiring` describe block) and
// catches future refactors that drop or rename this touch-point.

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
}

type PendingUpload = {
  kind: "text";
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

  function insertTextTemp(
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
      kind: "text",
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
    insertTextTemp,
    replaceTempMessage,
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

function makeTextTemp(tempId: number, convId: number | null): ChatMessage {
  return {
    id: tempId,
    conversationId: convId ?? 0,
    text: "hello",
  };
}

// Mirrors the text-only branch of `sendMessage` post-task-222: insert
// the optimistic temp + pendingUploads entry, then run the actual
// `sendMessageMutation.mutateAsync` call through `runUploadWithAutoRetry`
// (passing the controller's signal so a cancel between attempts skips
// the retry), and on a final failure flip the bubble to "failed" via
// `markUploadFailed`. Test seam `sleep` short-circuits the backoff so
// the suite stays fast.
async function runTextSend(
  state: ChatState,
  send: () => Promise<ChatMessage>,
  ctx: SendCtx,
): Promise<{ success: boolean; error?: unknown }> {
  state.insertTextTemp(ctx.convId, ctx.tempMsg, ctx.controller);
  try {
    const real = await runUploadWithAutoRetry(send, {
      signal: ctx.controller.signal,
      sleep: async () => {},
    });
    // Mirrors the success branch of `sendMessage`: the resolved conv
    // id is whichever is non-null between the captured `currentConvId`
    // and the server-returned `msg.conversationId` — so a brand-new
    // chat (ctx.convId === null) still gets `replaceTempMessage`
    // called, just keyed off the freshly-allocated server id.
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

describe("text-send auto-retry (task-222)", () => {
  describe("transient errors get one quiet retry before flipping the bubble to failed", () => {
    it("network error on the first attempt → silent retry → second attempt succeeds → bubble swapped for the real message, never marked failed", async () => {
      const state = makeChatState();
      const tempId = -1700000010000;
      const convId = 50;
      const ctx: SendCtx = {
        tempId,
        convId,
        controller: new AbortController(),
        tempMsg: makeTextTemp(tempId, convId),
      };
      const realMsg: ChatMessage = {
        id: 9001,
        conversationId: convId,
        text: "hello",
      };
      const send = vi
        .fn<() => Promise<ChatMessage>>()
        .mockRejectedValueOnce(new Error("network down"))
        .mockResolvedValueOnce(realMsg);

      const result = await runTextSend(state, send, ctx);

      // Two attempts: the first failed, the second succeeded.
      expect(send).toHaveBeenCalledTimes(2);
      expect(result.success).toBe(true);

      // The optimistic bubble was swapped for the real one — and
      // CRITICALLY `markUploadFailed` was never called, so the user
      // never saw the red bubble (the entire point of task-222).
      const list = state.cache.get(convId) ?? [];
      expect(list.find((m) => m.id === realMsg.id)).toBeDefined();
      expect(list.find((m) => m.id === tempId)).toBeUndefined();
      expect(tempId in state.pendingUploads).toBe(false);
    });

    it("5xx server error on the first attempt → silent retry → second attempt succeeds → no failed bubble", async () => {
      const state = makeChatState();
      const tempId = -1700000010001;
      const convId = 51;
      const ctx: SendCtx = {
        tempId,
        convId,
        controller: new AbortController(),
        tempMsg: makeTextTemp(tempId, convId),
      };
      const realMsg: ChatMessage = {
        id: 9002,
        conversationId: convId,
        text: "hello",
      };
      const send = vi
        .fn<() => Promise<ChatMessage>>()
        .mockRejectedValueOnce(new FakeApiError(503))
        .mockResolvedValueOnce(realMsg);

      const result = await runTextSend(state, send, ctx);

      expect(send).toHaveBeenCalledTimes(2);
      expect(result.success).toBe(true);
      expect(state.pendingUploads).toEqual({});
      expect(state.cache.get(convId)?.some((m) => m.id === realMsg.id)).toBe(
        true,
      );
    });

    it("two transient failures in a row → only the SECOND failure flips the bubble to 'failed'", async () => {
      const state = makeChatState();
      const tempId = -1700000010002;
      const convId = 52;
      const ctx: SendCtx = {
        tempId,
        convId,
        controller: new AbortController(),
        tempMsg: makeTextTemp(tempId, convId),
      };
      const send = vi
        .fn<() => Promise<ChatMessage>>()
        .mockRejectedValueOnce(new Error("network down"))
        .mockRejectedValueOnce(new FakeApiError(502));

      const result = await runTextSend(state, send, ctx);

      // Both attempts ran; the second one is what the user actually sees.
      expect(send).toHaveBeenCalledTimes(2);
      expect(result.success).toBe(false);

      // The optimistic bubble stays in place (so the sender notices)
      // and the pendingUploads entry flips to "failed" with the
      // generic-but-stable message the chat screen uses.
      expect(state.cache.get(convId)?.some((m) => m.id === tempId)).toBe(true);
      const entry = state.pendingUploads[tempId];
      expect(entry).toBeDefined();
      expect(entry.status).toBe("failed");
      expect(entry.errorMessage).toBe("Failed to send message");
      expect(entry.kind).toBe("text");
    });
  });

  describe("4xx (user-caused) failures surface the red bubble immediately — no silent retry", () => {
    it("400 validation error → ONE attempt, bubble flips to failed straight away", async () => {
      const state = makeChatState();
      const tempId = -1700000011000;
      const convId = 60;
      const ctx: SendCtx = {
        tempId,
        convId,
        controller: new AbortController(),
        tempMsg: makeTextTemp(tempId, convId),
      };
      const send = vi
        .fn<() => Promise<ChatMessage>>()
        .mockRejectedValueOnce(
          new FakeApiError(400, { error: "Message text required" }),
        );

      const result = await runTextSend(state, send, ctx);

      // The whole point of the 4xx carve-out: a single attempt, no
      // silent retry. Retrying a 400 would just waste a round-trip
      // and delay the visible failure.
      expect(send).toHaveBeenCalledTimes(1);
      expect(result.success).toBe(false);
      expect(state.pendingUploads[tempId].status).toBe("failed");
    });

    it("403 blocked-by-recipient → no retry, bubble flips to failed immediately", async () => {
      const state = makeChatState();
      const tempId = -1700000011001;
      const convId = 61;
      const ctx: SendCtx = {
        tempId,
        convId,
        controller: new AbortController(),
        tempMsg: makeTextTemp(tempId, convId),
      };
      const send = vi
        .fn<() => Promise<ChatMessage>>()
        .mockRejectedValueOnce(
          new FakeApiError(403, {
            error: "You can't message this user",
          }),
        );

      const result = await runTextSend(state, send, ctx);

      expect(send).toHaveBeenCalledTimes(1);
      expect(result.success).toBe(false);
      expect(state.pendingUploads[tempId].status).toBe("failed");
    });

    it("404 missing listing/conversation → no retry, bubble flips to failed immediately", async () => {
      const state = makeChatState();
      const tempId = -1700000011002;
      const convId = 62;
      const ctx: SendCtx = {
        tempId,
        convId,
        controller: new AbortController(),
        tempMsg: makeTextTemp(tempId, convId),
      };
      const send = vi
        .fn<() => Promise<ChatMessage>>()
        .mockRejectedValueOnce(new FakeApiError(404));

      const result = await runTextSend(state, send, ctx);

      expect(send).toHaveBeenCalledTimes(1);
      expect(result.success).toBe(false);
      expect(state.pendingUploads[tempId].status).toBe("failed");
    });
  });

  describe("transient classification matches the media flow exactly", () => {
    // Cross-checks the classifier the helper consults so a future
    // tweak to `isTransientUploadError` (or the helper itself)
    // doesn't silently change which text-send failures the screen
    // retries vs. surfaces. The shared classifier is what guarantees
    // text and media flows stay in lockstep.
    it("treats 5xx and the conventional retryable 4xx codes (408 / 425 / 429) as transient", () => {
      expect(isTransientUploadError(new FakeApiError(500))).toBe(true);
      expect(isTransientUploadError(new FakeApiError(502))).toBe(true);
      expect(isTransientUploadError(new FakeApiError(503))).toBe(true);
      expect(isTransientUploadError(new FakeApiError(504))).toBe(true);
      expect(isTransientUploadError(new FakeApiError(408))).toBe(true);
      expect(isTransientUploadError(new FakeApiError(425))).toBe(true);
      expect(isTransientUploadError(new FakeApiError(429))).toBe(true);
    });

    it("treats network errors (no usable status field) as transient — these are exactly the flaky-mobile failures task-222 papers over", () => {
      expect(isTransientUploadError(new Error("network down"))).toBe(true);
      expect(isTransientUploadError(new TypeError("Failed to fetch"))).toBe(
        true,
      );
    });

    it("treats user-caused 4xx codes as NOT transient — the red bubble must show immediately", () => {
      expect(isTransientUploadError(new FakeApiError(400))).toBe(false);
      expect(isTransientUploadError(new FakeApiError(401))).toBe(false);
      expect(isTransientUploadError(new FakeApiError(403))).toBe(false);
      expect(isTransientUploadError(new FakeApiError(404))).toBe(false);
      expect(isTransientUploadError(new FakeApiError(413))).toBe(false);
      expect(isTransientUploadError(new FakeApiError(422))).toBe(false);
    });

    it("treats AbortError as NOT transient — a cancel must look like a cancel", () => {
      expect(isTransientUploadError(new FakeAbortError())).toBe(false);
    });
  });

  describe("brand-new conversation (convId === null) still gets the same retry treatment", () => {
    // The chat screen parks the optimistic temp in
    // `pendingNewConvMessages` instead of the react-query cache when
    // the conversation doesn't exist yet (id === "new"). The retry
    // wrapper must still fire so a flaky first message doesn't
    // immediately scare the sender with a red bubble before the
    // server's even had a chance to allocate the conversation.
    it("transient first attempt → silent retry → second attempt succeeds, no failed entry", async () => {
      const state = makeChatState();
      const tempId = -1700000012000;
      const ctx: SendCtx = {
        tempId,
        convId: null,
        controller: new AbortController(),
        tempMsg: makeTextTemp(tempId, null),
      };
      const realMsg: ChatMessage = {
        id: 9100,
        conversationId: 999,
        text: "hello",
      };
      const send = vi
        .fn<() => Promise<ChatMessage>>()
        .mockRejectedValueOnce(new Error("network down"))
        .mockResolvedValueOnce(realMsg);

      const result = await runTextSend(state, send, ctx);

      expect(send).toHaveBeenCalledTimes(2);
      expect(result.success).toBe(true);
      expect(tempId in state.pendingUploads).toBe(false);
    });

    it("two transient failures → bubble flips to failed (still in pendingUploads, not silently dropped)", async () => {
      const state = makeChatState();
      const tempId = -1700000012001;
      const ctx: SendCtx = {
        tempId,
        convId: null,
        controller: new AbortController(),
        tempMsg: makeTextTemp(tempId, null),
      };
      const send = vi
        .fn<() => Promise<ChatMessage>>()
        .mockRejectedValueOnce(new Error("network down"))
        .mockRejectedValueOnce(new Error("still down"));

      const result = await runTextSend(state, send, ctx);

      expect(send).toHaveBeenCalledTimes(2);
      expect(result.success).toBe(false);
      // Even with no convId, the temp is still in pendingNewConv and
      // its pendingUploads entry has flipped to failed — so the
      // bubble keeps rendering the red indicator for the brand-new
      // chat case too (matches the failed-bubble UX from task-215).
      expect(state.pendingNewConv.some((m) => m.id === tempId)).toBe(true);
      expect(state.pendingUploads[tempId].status).toBe("failed");
    });
  });

  describe("aborted between attempts skips the retry", () => {
    // Defensive: text sends don't expose a cancel affordance today,
    // but the controller's signal is still passed to the helper so a
    // future "cancel a pending text send" feature drops in cleanly.
    // Pin the behavior now so it doesn't drift if/when the UI is
    // added.
    it("first attempt fails transiently → controller is aborted before backoff resolves → second attempt is NOT dispatched", async () => {
      const state = makeChatState();
      const tempId = -1700000013000;
      const convId = 70;
      const controller = new AbortController();
      const ctx: SendCtx = {
        tempId,
        convId,
        controller,
        tempMsg: makeTextTemp(tempId, convId),
      };
      const send = vi
        .fn<() => Promise<ChatMessage>>()
        .mockRejectedValueOnce(new Error("network down"))
        .mockResolvedValueOnce({
          id: 9200,
          conversationId: convId,
          text: "hello",
        });

      // Run a manual sequence so we can abort during the simulated
      // backoff between attempts. We use the `sleep` test seam from
      // `runUploadWithAutoRetry` to abort right when the first
      // attempt's failure is being processed.
      state.insertTextTemp(ctx.convId, ctx.tempMsg, controller);
      let result: { success: boolean; error?: unknown };
      try {
        await runUploadWithAutoRetry(send, {
          signal: controller.signal,
          sleep: async () => {
            controller.abort();
          },
        });
        result = { success: true };
      } catch (e) {
        state.markUploadFailed(ctx.tempId, "Failed to send message");
        result = { success: false, error: e };
      }

      // Only the first attempt ran; the abort between attempts
      // short-circuited the retry.
      expect(send).toHaveBeenCalledTimes(1);
      expect(result.success).toBe(false);
    });
  });
});
