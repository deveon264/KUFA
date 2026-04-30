import { describe, expect, it, vi } from "vitest";

import {
  formatSendFileAlert,
  formatSendVideoErrorMessage,
} from "@/lib/chatFileLimits";

// Pins the optimistic-bubble lifecycle for image / video / file chat
// uploads added in task-213: on a non-cancel error the temp bubble
// must STAY in the chat cache with its `pendingUploads` entry flipped
// to `status: "failed"` (so the sender notices the message didn't go
// through), while a user-initiated cancel (`AbortError`) silently
// removes the bubble (so it's not indistinguishable from a real send
// failure). Also pins the Retry / Delete sheet opened by tapping the
// failed indicator: Delete drops the bubble; Retry currently leaves it
// in place.
//
// The chat screen itself (`app/chat/[id].tsx`) is far too heavy to
// mount in a unit test, so we mirror the inline `useCallback` bodies
// for `removeTempMessage`, `markUploadFailed`, and
// `presentFailedUploadOptions`, plus the catch-block shape inside
// `performImageUpload` / `performVideoUpload` / `performFileUpload`,
// against the SAME `formatSend*` helpers the screen imports. A handful
// of static "still wired into the screen" assertions at the end catch
// future refactors that drop or rename those touch-points.

class FakeApiError extends Error {
  status: number;
  data: { error?: unknown } | undefined;
  constructor(status: number, data: { error?: unknown } | undefined) {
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
  senderId: number;
  text: string;
  imageUrl?: string | null;
  createdAt: string;
}

type PendingUpload = {
  kind: "image" | "video" | "file";
  progress: number;
  controller: AbortController;
  status: "uploading" | "failed";
  errorMessage?: string;
};

type AlertButton = {
  text: string;
  style?: "default" | "cancel" | "destructive";
  onPress?: () => void;
};

type AlertSpy = (
  title: string,
  message: string,
  buttons?: AlertButton[],
) => void;

// Mirrors `isAbortError` in `app/chat/[id].tsx`.
const isAbortError = (err: unknown): boolean => {
  if (!err || typeof err !== "object") return false;
  return (err as { name?: unknown }).name === "AbortError";
};

// Mirrors the chat screen's per-conversation message cache + the two
// optimistic-bubble holders (`pendingNewConvMessages` for the brand-new
// chat case and `pendingUploads` for in-flight bytes). Same shape and
// same mutations as the inline `useCallback`s in `app/chat/[id].tsx`.
function makeChatState() {
  const cache = new Map<number, ChatMessage[]>();
  const pendingNewConv: ChatMessage[] = [];
  const pendingUploads: Record<number, PendingUpload> = {};

  function insertTemp(
    convId: number | null,
    msg: ChatMessage,
    kind: "image" | "video" | "file",
    controller: AbortController,
  ): void {
    if (convId) {
      const list = cache.get(convId) ?? [];
      cache.set(convId, [...list, msg]);
    } else {
      pendingNewConv.push(msg);
    }
    pendingUploads[msg.id] = {
      kind,
      progress: 0,
      controller,
      status: "uploading",
    };
  }

  function removeTempMessage(
    targetConvId: number | null,
    tempId: number,
  ): void {
    if (targetConvId) {
      const list = cache.get(targetConvId);
      if (list) {
        const next = list.filter((m) => m.id !== tempId);
        if (next.length !== list.length) cache.set(targetConvId, next);
      }
    }
    const idx = pendingNewConv.findIndex((m) => m.id === tempId);
    if (idx !== -1) pendingNewConv.splice(idx, 1);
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

  function presentFailedUploadOptions(
    alert: AlertSpy,
    tempId: number,
    targetConvId: number | null,
    errorMessage?: string,
  ): void {
    alert("Upload failed", errorMessage || "This message couldn't be sent.", [
      {
        text: "Retry",
        onPress: () => {
          // Stub — the actual retry-from-bubble flow is tracked
          // separately. Tapping Retry today must NOT remove the bubble
          // (the user can still see the failed message) and must NOT
          // re-run the upload.
        },
      },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => removeTempMessage(targetConvId, tempId),
      },
      { text: "Cancel", style: "cancel" },
    ]);
  }

  return {
    cache,
    pendingNewConv,
    pendingUploads,
    insertTemp,
    removeTempMessage,
    markUploadFailed,
    presentFailedUploadOptions,
  };
}

type ChatState = ReturnType<typeof makeChatState>;

interface UploadCtx {
  tempId: number;
  convId: number | null;
  controller: AbortController;
  tempMsg: ChatMessage;
}

function makeTempMessage(tempId: number, convId: number | null): ChatMessage {
  return {
    id: tempId,
    conversationId: convId ?? 0,
    senderId: 42,
    text: "📷 Photo",
    imageUrl: "file:///tmp/x",
    createdAt: new Date(0).toISOString(),
  };
}

// Mirrors the catch-block in `performImageUpload`. Image uploads use
// the static "Failed to send image" message — there's no API-error
// reformatting on this path (only video and file get that).
async function runImageUpload(
  state: ChatState,
  upload: () => Promise<unknown>,
  ctx: UploadCtx,
  alert: AlertSpy,
): Promise<void> {
  state.insertTemp(ctx.convId, ctx.tempMsg, "image", ctx.controller);
  try {
    await upload();
  } catch (e) {
    if (isAbortError(e)) {
      state.removeTempMessage(ctx.convId, ctx.tempId);
    } else {
      const errorMessage = "Failed to send image";
      if (ctx.convId) {
        state.markUploadFailed(ctx.tempId, errorMessage);
      } else {
        state.removeTempMessage(ctx.convId, ctx.tempId);
      }
      alert("Error", errorMessage);
    }
  }
}

// Mirrors the catch-block in `performVideoUpload`. The screen uses
// `formatSendVideoErrorMessage(e)` so the API's specific reason
// ("Video too large…", "Unsupported video type…") flows through to
// both the alert AND the failed-bubble's stored `errorMessage`.
async function runVideoUpload(
  state: ChatState,
  upload: () => Promise<unknown>,
  ctx: UploadCtx,
  alert: AlertSpy,
): Promise<void> {
  state.insertTemp(ctx.convId, ctx.tempMsg, "video", ctx.controller);
  try {
    await upload();
  } catch (e) {
    if (isAbortError(e)) {
      state.removeTempMessage(ctx.convId, ctx.tempId);
    } else {
      const errorMessage = formatSendVideoErrorMessage(e);
      if (ctx.convId) {
        state.markUploadFailed(ctx.tempId, errorMessage);
      } else {
        state.removeTempMessage(ctx.convId, ctx.tempId);
      }
      alert("Error", errorMessage);
    }
  }
}

// Mirrors the catch-block in `performFileUpload`. File uploads use
// `formatSendFileAlert(e)` which returns a {title, message} pair —
// the bubble's stored `errorMessage` is the `message` half (the
// title only goes to the OS alert).
async function runFileUpload(
  state: ChatState,
  upload: () => Promise<unknown>,
  ctx: UploadCtx,
  alert: AlertSpy,
): Promise<void> {
  state.insertTemp(ctx.convId, ctx.tempMsg, "file", ctx.controller);
  try {
    await upload();
  } catch (e) {
    if (isAbortError(e)) {
      state.removeTempMessage(ctx.convId, ctx.tempId);
    } else {
      const { title, message } = formatSendFileAlert(e);
      if (ctx.convId) {
        state.markUploadFailed(ctx.tempId, message);
      } else {
        state.removeTempMessage(ctx.convId, ctx.tempId);
      }
      alert(title, message);
    }
  }
}

describe("failed-upload bubble lifecycle (task-213)", () => {
  describe("non-cancel error keeps the temp bubble visible with status: failed", () => {
    it("image: bubble stays in cache, pendingUploads[tempId] flips to failed with the error message", async () => {
      const state = makeChatState();
      const tempId = -1700000000000;
      const convId = 99;
      const ctx: UploadCtx = {
        tempId,
        convId,
        controller: new AbortController(),
        tempMsg: makeTempMessage(tempId, convId),
      };
      const alert = vi.fn<AlertSpy>();
      const upload = vi.fn(async () => {
        throw new Error("network down");
      });

      await runImageUpload(state, upload, ctx, alert);

      // The optimistic bubble must STILL be in the chat cache — this
      // is the whole point of task-213. Silently removing it would be
      // indistinguishable from a user-initiated cancel.
      const list = state.cache.get(convId) ?? [];
      expect(list.find((m) => m.id === tempId)).toBeDefined();

      // …and the pending entry must have flipped from "uploading" to
      // "failed", with the static "Failed to send image" message
      // populated so the bubble's overlay can render the red error
      // surface and the action sheet can show a meaningful reason.
      const entry = state.pendingUploads[tempId];
      expect(entry).toBeDefined();
      expect(entry.status).toBe("failed");
      expect(entry.errorMessage).toBe("Failed to send image");
      expect(entry.progress).toBe(0);
      expect(entry.kind).toBe("image");

      // The Alert.alert(...) for the immediate "Try again" prompt
      // (task-209) still fires — the failed bubble doesn't replace
      // it, it complements it.
      expect(alert).toHaveBeenCalledWith("Error", "Failed to send image");
    });

    it("video: bubble stays in cache, errorMessage carries the API's specific 'Video too large…' reason", async () => {
      const state = makeChatState();
      const tempId = -1700000000001;
      const convId = 7;
      const ctx: UploadCtx = {
        tempId,
        convId,
        controller: new AbortController(),
        tempMsg: makeTempMessage(tempId, convId),
      };
      const alert = vi.fn<AlertSpy>();
      const upload = vi.fn(async () => {
        throw new FakeApiError(413, {
          error: "Video too large. Maximum size is 50 MB.",
        });
      });

      await runVideoUpload(state, upload, ctx, alert);

      // Bubble stays.
      expect(state.cache.get(convId)?.some((m) => m.id === tempId)).toBe(true);

      // The bubble's stored errorMessage must be the API-formatted
      // string (NOT the generic fallback) so the action sheet can
      // surface "Video too large. Maximum size is 50 MB." to the
      // sender — this pins the screen's use of
      // `formatSendVideoErrorMessage` on the failed-bubble path too,
      // not just on the alert.
      const entry = state.pendingUploads[tempId];
      expect(entry.status).toBe("failed");
      expect(entry.errorMessage).toBe("Video too large. Maximum size is 50 MB.");
      expect(entry.kind).toBe("video");

      expect(alert).toHaveBeenCalledWith(
        "Error",
        "Video too large. Maximum size is 50 MB.",
      );
    });

    it("video: a generic error falls back to 'Failed to send video' and still flips status to failed", async () => {
      const state = makeChatState();
      const tempId = -1700000000002;
      const convId = 8;
      const ctx: UploadCtx = {
        tempId,
        convId,
        controller: new AbortController(),
        tempMsg: makeTempMessage(tempId, convId),
      };
      const alert = vi.fn<AlertSpy>();
      const upload = vi.fn(async () => {
        throw new Error("network down");
      });

      await runVideoUpload(state, upload, ctx, alert);

      const entry = state.pendingUploads[tempId];
      expect(entry.status).toBe("failed");
      expect(entry.errorMessage).toBe("Failed to send video");
      expect(state.cache.get(convId)?.some((m) => m.id === tempId)).toBe(true);
      expect(alert).toHaveBeenCalledWith("Error", "Failed to send video");
    });

    it("file: bubble stays, errorMessage is the API rejection reason under the 'Can't send this file' title", async () => {
      const state = makeChatState();
      const tempId = -1700000000003;
      const convId = 13;
      const ctx: UploadCtx = {
        tempId,
        convId,
        controller: new AbortController(),
        tempMsg: makeTempMessage(tempId, convId),
      };
      const alert = vi.fn<AlertSpy>();
      const upload = vi.fn(async () => {
        throw new FakeApiError(413, {
          error: "File too large. Maximum size is 25 MB.",
        });
      });

      await runFileUpload(state, upload, ctx, alert);

      // Bubble stays.
      expect(state.cache.get(convId)?.some((m) => m.id === tempId)).toBe(true);

      const entry = state.pendingUploads[tempId];
      expect(entry.status).toBe("failed");
      // Only the message half is stored on the bubble — the title
      // ("Can't send this file") is alert-only, the bubble itself uses
      // the message verbatim.
      expect(entry.errorMessage).toBe("File too large. Maximum size is 25 MB.");
      expect(entry.kind).toBe("file");

      expect(alert).toHaveBeenCalledWith(
        "Can't send this file",
        "File too large. Maximum size is 25 MB.",
      );
    });

    it("file: a generic error falls back to 'Error' / 'Failed to send file' and still flips status to failed", async () => {
      const state = makeChatState();
      const tempId = -1700000000004;
      const convId = 14;
      const ctx: UploadCtx = {
        tempId,
        convId,
        controller: new AbortController(),
        tempMsg: makeTempMessage(tempId, convId),
      };
      const alert = vi.fn<AlertSpy>();
      const upload = vi.fn(async () => {
        throw new Error("network down");
      });

      await runFileUpload(state, upload, ctx, alert);

      const entry = state.pendingUploads[tempId];
      expect(entry.status).toBe("failed");
      expect(entry.errorMessage).toBe("Failed to send file");
      expect(state.cache.get(convId)?.some((m) => m.id === tempId)).toBe(true);
      expect(alert).toHaveBeenCalledWith("Error", "Failed to send file");
    });
  });

  describe("AbortError (user-initiated cancel) silently removes the bubble", () => {
    it("image: removes the temp from the cache, removes the pendingUploads entry, fires no alert", async () => {
      const state = makeChatState();
      const tempId = -1700000001000;
      const convId = 21;
      const ctx: UploadCtx = {
        tempId,
        convId,
        controller: new AbortController(),
        tempMsg: makeTempMessage(tempId, convId),
      };
      const alert = vi.fn<AlertSpy>();
      const upload = vi.fn(async () => {
        throw new FakeAbortError();
      });

      await runImageUpload(state, upload, ctx, alert);

      // Bubble removed.
      expect(state.cache.get(convId)?.some((m) => m.id === tempId)).toBe(false);
      // Pending entry removed.
      expect(tempId in state.pendingUploads).toBe(false);
      // Critically: NO error alert — a cancel must look like a cancel,
      // not a failure.
      expect(alert).not.toHaveBeenCalled();
    });

    it("video: same silent-cleanup behavior on AbortError", async () => {
      const state = makeChatState();
      const tempId = -1700000001001;
      const convId = 22;
      const ctx: UploadCtx = {
        tempId,
        convId,
        controller: new AbortController(),
        tempMsg: makeTempMessage(tempId, convId),
      };
      const alert = vi.fn<AlertSpy>();
      const upload = vi.fn(async () => {
        throw new FakeAbortError();
      });

      await runVideoUpload(state, upload, ctx, alert);

      expect(state.cache.get(convId)?.some((m) => m.id === tempId)).toBe(false);
      expect(tempId in state.pendingUploads).toBe(false);
      expect(alert).not.toHaveBeenCalled();
    });

    it("file: same silent-cleanup behavior on AbortError", async () => {
      const state = makeChatState();
      const tempId = -1700000001002;
      const convId = 23;
      const ctx: UploadCtx = {
        tempId,
        convId,
        controller: new AbortController(),
        tempMsg: makeTempMessage(tempId, convId),
      };
      const alert = vi.fn<AlertSpy>();
      const upload = vi.fn(async () => {
        throw new FakeAbortError();
      });

      await runFileUpload(state, upload, ctx, alert);

      expect(state.cache.get(convId)?.some((m) => m.id === tempId)).toBe(false);
      expect(tempId in state.pendingUploads).toBe(false);
      expect(alert).not.toHaveBeenCalled();
    });
  });

  describe("brand-new conversation (convId === null) cleans up the orphan instead of marking failed", () => {
    // No conv yet → no real bubble surface to mark, so the screen
    // explicitly takes the "remove + show alert" path. We pin that
    // here so a future refactor doesn't accidentally markUploadFailed
    // on an entry that was never going to render a failed indicator.
    it("image: drops the temp from pendingNewConv and pendingUploads, alert still fires", async () => {
      const state = makeChatState();
      const tempId = -1700000002000;
      const ctx: UploadCtx = {
        tempId,
        convId: null,
        controller: new AbortController(),
        tempMsg: makeTempMessage(tempId, null),
      };
      const alert = vi.fn<AlertSpy>();
      const upload = vi.fn(async () => {
        throw new Error("network down");
      });

      await runImageUpload(state, upload, ctx, alert);

      expect(state.pendingNewConv.some((m) => m.id === tempId)).toBe(false);
      expect(tempId in state.pendingUploads).toBe(false);
      expect(alert).toHaveBeenCalledWith("Error", "Failed to send image");
    });

    it("video: drops the temp from pendingNewConv and pendingUploads, alert still fires", async () => {
      const state = makeChatState();
      const tempId = -1700000002001;
      const ctx: UploadCtx = {
        tempId,
        convId: null,
        controller: new AbortController(),
        tempMsg: makeTempMessage(tempId, null),
      };
      const alert = vi.fn<AlertSpy>();
      const upload = vi.fn(async () => {
        throw new FakeApiError(413, {
          error: "Video too large. Maximum size is 50 MB.",
        });
      });

      await runVideoUpload(state, upload, ctx, alert);

      expect(state.pendingNewConv.some((m) => m.id === tempId)).toBe(false);
      expect(tempId in state.pendingUploads).toBe(false);
      expect(alert).toHaveBeenCalledWith(
        "Error",
        "Video too large. Maximum size is 50 MB.",
      );
    });

    it("file: drops the temp from pendingNewConv and pendingUploads, alert still fires under the rejection title", async () => {
      const state = makeChatState();
      const tempId = -1700000002002;
      const ctx: UploadCtx = {
        tempId,
        convId: null,
        controller: new AbortController(),
        tempMsg: makeTempMessage(tempId, null),
      };
      const alert = vi.fn<AlertSpy>();
      const upload = vi.fn(async () => {
        throw new FakeApiError(400, {
          error: 'Unsupported file type "image/png".',
        });
      });

      await runFileUpload(state, upload, ctx, alert);

      expect(state.pendingNewConv.some((m) => m.id === tempId)).toBe(false);
      expect(tempId in state.pendingUploads).toBe(false);
      expect(alert).toHaveBeenCalledWith(
        "Can't send this file",
        'Unsupported file type "image/png".',
      );
    });
  });

  describe("markUploadFailed never touches the chat cache", () => {
    // Regression guard: a future refactor could very easily collapse
    // markUploadFailed and removeTempMessage into a single helper.
    // That would silently break task-213 because the bubble would
    // disappear instead of staying on screen with the red indicator.
    it("only mutates the matching pendingUploads entry, leaves the cache and pendingNewConv untouched", () => {
      const state = makeChatState();
      const tempId = -1700000003000;
      const convId = 31;
      const controller = new AbortController();
      const tempMsg = makeTempMessage(tempId, convId);
      state.insertTemp(convId, tempMsg, "image", controller);
      const otherTempId = -1700000003001;
      const otherTempMsg = makeTempMessage(otherTempId, convId);
      state.insertTemp(convId, otherTempMsg, "image", new AbortController());

      state.markUploadFailed(tempId, "Failed to send image");

      // Both bubbles still in the cache.
      expect(state.cache.get(convId)?.map((m) => m.id)).toEqual([
        tempId,
        otherTempId,
      ]);
      // Target entry flipped, sibling entry untouched.
      expect(state.pendingUploads[tempId].status).toBe("failed");
      expect(state.pendingUploads[tempId].errorMessage).toBe(
        "Failed to send image",
      );
      expect(state.pendingUploads[otherTempId].status).toBe("uploading");
    });

    it("is a no-op when the tempId no longer has a pending entry", () => {
      const state = makeChatState();
      // Calling without a prior insertTemp must not synthesize an
      // entry — silently ignoring stale callbacks (e.g. after a real
      // success replaced the bubble) is the desired behavior.
      state.markUploadFailed(-1700000003999, "stale");
      expect(state.pendingUploads).toEqual({});
    });
  });
});

describe("presentFailedUploadOptions Retry / Delete sheet (task-213)", () => {
  it("opens an 'Upload failed' alert with Retry, Delete and Cancel buttons in that order", () => {
    const state = makeChatState();
    const tempId = -1700000004000;
    const convId = 41;
    state.insertTemp(
      convId,
      makeTempMessage(tempId, convId),
      "image",
      new AbortController(),
    );
    state.markUploadFailed(tempId, "Failed to send image");

    const alert = vi.fn<AlertSpy>();
    state.presentFailedUploadOptions(
      alert,
      tempId,
      convId,
      "Failed to send image",
    );

    expect(alert).toHaveBeenCalledTimes(1);
    const [title, message, buttons] = alert.mock.calls[0];
    expect(title).toBe("Upload failed");
    expect(message).toBe("Failed to send image");
    expect(buttons?.map((b) => b.text)).toEqual(["Retry", "Delete", "Cancel"]);
    // Delete must be marked destructive so the OS renders it in red,
    // and Cancel must be the OS-recognised cancel slot.
    expect(buttons?.[1].style).toBe("destructive");
    expect(buttons?.[2].style).toBe("cancel");
  });

  it("falls back to a generic message when no error string is available", () => {
    const state = makeChatState();
    const alert = vi.fn<AlertSpy>();
    state.presentFailedUploadOptions(alert, -1700000004001, 42);
    expect(alert).toHaveBeenCalledWith(
      "Upload failed",
      "This message couldn't be sent.",
      expect.any(Array),
    );
    // And an empty-string error doesn't slip through as the visible
    // message — same fallback.
    state.presentFailedUploadOptions(alert, -1700000004002, 42, "");
    expect(alert).toHaveBeenLastCalledWith(
      "Upload failed",
      "This message couldn't be sent.",
      expect.any(Array),
    );
  });

  it("Delete removes the failed bubble from the cache AND clears the pendingUploads entry", () => {
    const state = makeChatState();
    const tempId = -1700000004100;
    const convId = 51;
    state.insertTemp(
      convId,
      makeTempMessage(tempId, convId),
      "video",
      new AbortController(),
    );
    state.markUploadFailed(tempId, "Failed to send video");
    // Sanity: bubble + entry exist before Delete.
    expect(state.cache.get(convId)?.some((m) => m.id === tempId)).toBe(true);
    expect(state.pendingUploads[tempId].status).toBe("failed");

    const alert = vi.fn<AlertSpy>();
    state.presentFailedUploadOptions(
      alert,
      tempId,
      convId,
      "Failed to send video",
    );
    const buttons = alert.mock.calls[0][2] ?? [];
    const deleteBtn = buttons.find((b) => b.text === "Delete");
    expect(deleteBtn).toBeDefined();
    deleteBtn?.onPress?.();

    expect(state.cache.get(convId)?.some((m) => m.id === tempId)).toBe(false);
    expect(tempId in state.pendingUploads).toBe(false);
  });

  it("Delete also removes a brand-new-conversation temp from pendingNewConv", () => {
    const state = makeChatState();
    const tempId = -1700000004101;
    state.insertTemp(
      null,
      makeTempMessage(tempId, null),
      "file",
      new AbortController(),
    );
    state.markUploadFailed(tempId, "Failed to send file");
    expect(state.pendingNewConv.some((m) => m.id === tempId)).toBe(true);

    const alert = vi.fn<AlertSpy>();
    state.presentFailedUploadOptions(
      alert,
      tempId,
      null,
      "Failed to send file",
    );
    const buttons = alert.mock.calls[0][2] ?? [];
    buttons.find((b) => b.text === "Delete")?.onPress?.();

    expect(state.pendingNewConv.some((m) => m.id === tempId)).toBe(false);
    expect(tempId in state.pendingUploads).toBe(false);
  });

  it("Retry leaves the failed bubble + pendingUploads entry exactly as they were (today's stub behavior)", () => {
    // The Retry handler is currently a stub — it must not silently
    // remove the bubble (that would be Delete's job) and it must not
    // flip status back to "uploading" (no real retry has fired yet).
    // This pins the stub so a future "actually wire up retry" change
    // is a deliberate edit, not an accidental side-effect.
    const state = makeChatState();
    const tempId = -1700000004200;
    const convId = 61;
    state.insertTemp(
      convId,
      makeTempMessage(tempId, convId),
      "image",
      new AbortController(),
    );
    state.markUploadFailed(tempId, "Failed to send image");
    const beforeEntry = { ...state.pendingUploads[tempId] };
    const beforeList = state.cache.get(convId)?.slice() ?? [];

    const alert = vi.fn<AlertSpy>();
    state.presentFailedUploadOptions(
      alert,
      tempId,
      convId,
      "Failed to send image",
    );
    const buttons = alert.mock.calls[0][2] ?? [];
    const retryBtn = buttons.find((b) => b.text === "Retry");
    expect(retryBtn).toBeDefined();
    retryBtn?.onPress?.();

    // Bubble untouched.
    expect(state.cache.get(convId)).toEqual(beforeList);
    // Pending entry untouched (status still failed, errorMessage
    // preserved, kind preserved).
    expect(state.pendingUploads[tempId]).toEqual(beforeEntry);
  });
});

// Static guarantees that the chat screen still wires the failed-bubble
// behavior together. The behavioral mirrors above only catch drift if
// the screen keeps calling the same shaped helpers — these grep-style
// checks catch the case where someone deletes the helpers entirely or
// renames them without updating the alert/UI plumbing.
describe("failed-upload bubble UX is still wired into the chat screen (task-213)", () => {
  // Read the screen source once and reuse across assertions.
  const fs = require("node:fs") as typeof import("node:fs");
  const path = require("node:path") as typeof import("node:path");
  const screen = fs.readFileSync(
    path.resolve(__dirname, "../app/chat/[id].tsx"),
    "utf8",
  );

  it("declares the PendingUpload type with both 'uploading' and 'failed' statuses", () => {
    // If a future refactor drops the failed status from the union the
    // bubble lifecycle collapses back to silent-disappear. Keep the
    // type in the screen so the renderer's `status === 'failed'`
    // branch keeps compiling.
    expect(screen).toMatch(/status:\s*"uploading"\s*\|\s*"failed"/);
    expect(screen).toMatch(/errorMessage\?:\s*string/);
  });

  it("defines markUploadFailed and calls it from the image, video, and file catch handlers", () => {
    expect(screen).toContain("const markUploadFailed = useCallback");
    // 3 call sites total: one per upload kind. Mirrors the
    // `buildUploadRetryAlertButtons` count check elsewhere in the
    // suite.
    const calls = screen.match(/markUploadFailed\([\w.]+,\s*[\w.]+\)/g) ?? [];
    expect(calls.length).toBe(3);
  });

  it("defines presentFailedUploadOptions with Retry / Delete / Cancel buttons and an 'Upload failed' title", () => {
    expect(screen).toContain(
      "const presentFailedUploadOptions = useCallback",
    );
    // All three labels appear inside the helper — not strictly the
    // same as parsing the AST, but enough to flag a future rewrite
    // that drops Retry or Delete.
    const helperRegion = screen.slice(
      screen.indexOf("const presentFailedUploadOptions = useCallback"),
      screen.indexOf("const replaceTempMessage = useCallback"),
    );
    expect(helperRegion).toContain('"Upload failed"');
    expect(helperRegion).toContain('text: "Retry"');
    expect(helperRegion).toContain('text: "Delete"');
    expect(helperRegion).toContain('text: "Cancel"');
    expect(helperRegion).toContain('style: "destructive"');
    expect(helperRegion).toContain('style: "cancel"');
    // Delete must call removeTempMessage — that's what actually drops
    // the bubble from the cache.
    expect(helperRegion).toMatch(/removeTempMessage\(targetConvId,\s*tempId\)/);
  });

  it("MediaUploadOverlay and FileUploadInline both render a 'failed' branch wired to onErrorPress", () => {
    // Catches a refactor that removes the red indicator even if the
    // state is still being flipped to "failed" under the hood.
    expect(screen).toContain('if (status === "failed")');
    expect(screen).toContain("onErrorPress");
    expect(screen).toContain("Failed to send");
  });

  it("the overlay/inline failure UIs are wired to presentFailedUploadOptions in the message renderer", () => {
    // 3 call sites in the renderer (image overlay, file inline, video
    // overlay). If this drops to zero, the bubble's red indicator
    // becomes a dead button.
    const calls = screen.match(/presentFailedUploadOptions\(/g) ?? [];
    expect(calls.length).toBeGreaterThanOrEqual(3);
  });
});
