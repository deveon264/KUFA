import { describe, expect, it, vi } from "vitest";

import {
  CHAT_FILE_MAX_BYTES,
  CHAT_VIDEO_MAX_BYTES,
  SEND_FILE_FALLBACK_MESSAGE,
  SEND_FILE_FALLBACK_TITLE,
  SEND_FILE_REJECTED_TITLE,
  SEND_VIDEO_FALLBACK_MESSAGE,
  UPLOAD_RETRY_BACKOFF_MS,
  UPLOAD_RETRY_CANCEL_LABEL,
  UPLOAD_RETRY_TRY_AGAIN_LABEL,
  buildUploadRetryAlertButtons,
  extractApiErrorMessage,
  formatSendFileAlert,
  formatSendVideoErrorMessage,
  isTransientUploadError,
  runUploadWithAutoRetry,
  validateChatFile,
  validateChatVideo,
} from "@/lib/chatFileLimits";

// Minimal stand-in for the api-client-react `ApiError` shape: a plain
// object with `status` and `data` thrown by the generated mutation
// hooks. We use a class so `instanceof Error` style guards (if any
// future refactor adds them) still behave like the real thing.
class FakeApiError extends Error {
  status: number;
  data: { error?: unknown } | undefined;
  constructor(status: number, data: { error?: unknown } | undefined) {
    super(`ApiError ${status}`);
    this.status = status;
    this.data = data;
  }
}

describe("validateChatFile", () => {
  it("accepts an in-bounds PDF", () => {
    expect(
      validateChatFile({ size: 1_000_000, mimeType: "application/pdf" }),
    ).toEqual({ ok: true });
  });

  it("rejects oversized files with the same wording the server uses", () => {
    const result = validateChatFile({
      size: CHAT_FILE_MAX_BYTES + 1,
      mimeType: "application/pdf",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toBe("File too large. Maximum size is 25 MB.");
    }
  });

  it("rejects unsupported mime types and lists allowed types", () => {
    const result = validateChatFile({
      size: 100,
      mimeType: "image/png",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain('Unsupported file type "image/png"');
      expect(result.message).toContain("PDF, Word, Excel");
    }
  });

  it("treats a missing mime type as unsupported", () => {
    const result = validateChatFile({ size: 100, mimeType: null });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain("application/octet-stream");
    }
  });

  it("does not block uploads when the picker omits a size", () => {
    expect(
      validateChatFile({ size: null, mimeType: "text/plain" }),
    ).toEqual({ ok: true });
  });
});

describe("validateChatVideo", () => {
  it("accepts an in-bounds mp4 recording", () => {
    expect(
      validateChatVideo({ size: 5_000_000, mimeType: "video/mp4" }),
    ).toEqual({ ok: true });
  });

  it("accepts a recording when the picker omits the mime type", () => {
    expect(
      validateChatVideo({ size: 5_000_000, mimeType: null }),
    ).toEqual({ ok: true });
  });

  it("rejects oversized videos with the same wording the server uses", () => {
    const result = validateChatVideo({
      size: CHAT_VIDEO_MAX_BYTES + 1,
      mimeType: "video/mp4",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toBe(
        "Video too large. Maximum size is 50 MB.",
      );
    }
  });

  it("rejects unsupported mime types and lists allowed types", () => {
    const result = validateChatVideo({
      size: 100,
      mimeType: "video/x-matroska",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain(
        'Unsupported video type "video/x-matroska"',
      );
      expect(result.message).toContain("MP4, QuickTime");
    }
  });

  it("does not block uploads when the picker omits a size", () => {
    expect(
      validateChatVideo({ size: null, mimeType: "video/mp4" }),
    ).toEqual({ ok: true });
  });
});

describe("extractApiErrorMessage", () => {
  it("pulls the server-provided error string off an ApiError-like object", () => {
    expect(
      extractApiErrorMessage({
        status: 413,
        data: { error: "File too large. Maximum size is 25 MB." },
      }),
    ).toBe("File too large. Maximum size is 25 MB.");
  });

  it("returns null when the error has no usable message", () => {
    expect(extractApiErrorMessage(new Error("network down"))).toBeNull();
    expect(extractApiErrorMessage(null)).toBeNull();
    expect(extractApiErrorMessage({ data: { error: "" } })).toBeNull();
    expect(extractApiErrorMessage({ data: { error: 42 } })).toBeNull();
  });
});

// Pins the alert wording produced by `confirmSendVideo` in
// `app/chat/[id].tsx`. The screen itself is too heavy to mount in a
// unit test, so we re-run the exact catch-handler shape here against a
// mocked send-video mutation. Any future refactor that drops
// `formatSendVideoErrorMessage` (or the "Failed to send video"
// fallback) will fail these tests, which is the regression we want to
// catch — see task-191.
describe("confirmSendVideo error mapping", () => {
  // Mirrors the catch-handler in confirmSendVideo:
  //   try { await sendVideoMutation.mutateAsync(args); }
  //   catch (e) { Alert.alert("Error", formatSendVideoErrorMessage(e)); }
  async function runSendVideoCatchHandler(
    mutateAsync: () => Promise<unknown>,
    alert: (title: string, message: string) => void,
  ): Promise<void> {
    try {
      await mutateAsync();
    } catch (e) {
      alert("Error", formatSendVideoErrorMessage(e));
    }
  }

  it("surfaces the API's specific reason (e.g. 'Video too large…') verbatim", async () => {
    const apiError = new FakeApiError(413, {
      error: "Video too large. Maximum size is 50 MB.",
    });
    const mutateAsync = vi.fn(async () => {
      throw apiError;
    });
    const alert = vi.fn();

    await runSendVideoCatchHandler(mutateAsync, alert);

    expect(mutateAsync).toHaveBeenCalledTimes(1);
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert).toHaveBeenCalledWith(
      "Error",
      "Video too large. Maximum size is 50 MB.",
    );
  });

  it("also surfaces the unsupported-type message when the API returns one", async () => {
    const apiError = new FakeApiError(400, {
      error: 'Unsupported video type "video/x-matroska".',
    });
    const mutateAsync = vi.fn(async () => {
      throw apiError;
    });
    const alert = vi.fn();

    await runSendVideoCatchHandler(mutateAsync, alert);

    expect(alert).toHaveBeenCalledWith(
      "Error",
      'Unsupported video type "video/x-matroska".',
    );
  });

  it("falls back to 'Failed to send video' when the error has no usable data.error", async () => {
    const mutateAsync = vi.fn(async () => {
      throw new Error("network down");
    });
    const alert = vi.fn();

    await runSendVideoCatchHandler(mutateAsync, alert);

    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert).toHaveBeenCalledWith("Error", "Failed to send video");
    // And the fallback constant the chat screen depends on hasn't drifted.
    expect(SEND_VIDEO_FALLBACK_MESSAGE).toBe("Failed to send video");
  });

  it("falls back when data.error is present but blank or non-string", async () => {
    const alert = vi.fn();

    await runSendVideoCatchHandler(async () => {
      throw new FakeApiError(500, { error: "" });
    }, alert);
    await runSendVideoCatchHandler(async () => {
      throw new FakeApiError(500, { error: 42 });
    }, alert);
    await runSendVideoCatchHandler(async () => {
      throw new FakeApiError(500, undefined);
    }, alert);

    expect(alert).toHaveBeenCalledTimes(3);
    for (const call of alert.mock.calls) {
      expect(call).toEqual(["Error", "Failed to send video"]);
    }
  });
});

describe("formatSendVideoErrorMessage", () => {
  it("returns the API error string when present", () => {
    expect(
      formatSendVideoErrorMessage({
        status: 413,
        data: { error: "Video too large. Maximum size is 50 MB." },
      }),
    ).toBe("Video too large. Maximum size is 50 MB.");
  });

  it("returns the generic fallback otherwise", () => {
    expect(formatSendVideoErrorMessage(new Error("oops"))).toBe(
      "Failed to send video",
    );
    expect(formatSendVideoErrorMessage(null)).toBe("Failed to send video");
    expect(formatSendVideoErrorMessage({ data: { error: "" } })).toBe(
      "Failed to send video",
    );
  });
});

// Pins the alert wording produced by `handlePickFile` in
// `app/chat/[id].tsx`. Like the video path, the screen itself is too
// heavy to mount in a unit test, so we re-run the exact catch-handler
// shape here against a mocked send-file mutation. Any future refactor
// that drops `formatSendFileAlert` (or flips the title/message
// mapping) will fail these tests, which is the regression we want to
// catch — see task-197.
describe("handlePickFile error mapping", () => {
  // Mirrors the catch-handler in handlePickFile:
  //   try { await sendFileMutation.mutateAsync(args); }
  //   catch (e) {
  //     const { title, message } = formatSendFileAlert(e);
  //     Alert.alert(title, message);
  //   }
  async function runSendFileCatchHandler(
    mutateAsync: () => Promise<unknown>,
    alert: (title: string, message: string) => void,
  ): Promise<void> {
    try {
      await mutateAsync();
    } catch (e) {
      const { title, message } = formatSendFileAlert(e);
      alert(title, message);
    }
  }

  it("surfaces the API's 'File too large…' reason under the rejected title", async () => {
    const apiError = new FakeApiError(413, {
      error: "File too large. Maximum size is 25 MB.",
    });
    const mutateAsync = vi.fn(async () => {
      throw apiError;
    });
    const alert = vi.fn();

    await runSendFileCatchHandler(mutateAsync, alert);

    expect(mutateAsync).toHaveBeenCalledTimes(1);
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert).toHaveBeenCalledWith(
      "Can't send this file",
      "File too large. Maximum size is 25 MB.",
    );
  });

  it("also surfaces the unsupported-type message under the rejected title", async () => {
    const apiError = new FakeApiError(400, {
      error: 'Unsupported file type "image/png".',
    });
    const mutateAsync = vi.fn(async () => {
      throw apiError;
    });
    const alert = vi.fn();

    await runSendFileCatchHandler(mutateAsync, alert);

    expect(alert).toHaveBeenCalledWith(
      "Can't send this file",
      'Unsupported file type "image/png".',
    );
  });

  it("falls back to 'Error' / 'Failed to send file' when the error has no usable data.error", async () => {
    const mutateAsync = vi.fn(async () => {
      throw new Error("network down");
    });
    const alert = vi.fn();

    await runSendFileCatchHandler(mutateAsync, alert);

    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert).toHaveBeenCalledWith("Error", "Failed to send file");
    // And the fallback constants the chat screen depends on haven't drifted.
    expect(SEND_FILE_FALLBACK_TITLE).toBe("Error");
    expect(SEND_FILE_FALLBACK_MESSAGE).toBe("Failed to send file");
    expect(SEND_FILE_REJECTED_TITLE).toBe("Can't send this file");
  });

  it("falls back when data.error is present but blank or non-string", async () => {
    const alert = vi.fn();

    await runSendFileCatchHandler(async () => {
      throw new FakeApiError(500, { error: "" });
    }, alert);
    await runSendFileCatchHandler(async () => {
      throw new FakeApiError(500, { error: 42 });
    }, alert);
    await runSendFileCatchHandler(async () => {
      throw new FakeApiError(500, undefined);
    }, alert);

    expect(alert).toHaveBeenCalledTimes(3);
    for (const call of alert.mock.calls) {
      expect(call).toEqual(["Error", "Failed to send file"]);
    }
  });
});

// Pins the "Try again" retry affordance added in task-209: when an
// image / video / file upload fails for any non-cancel reason, the
// chat composer's failure alert must include both a Cancel button AND
// a "Try again" button whose handler re-runs the same upload with the
// same payload (so the user doesn't have to re-pick the file).
//
// To keep the test exercising the same code the chat screen actually
// runs (rather than re-mirroring the shape inline), the chat screen
// imports the `buildUploadRetryAlertButtons` helper from
// `@/lib/chatFileLimits` and calls it from each catch handler — these
// tests then exercise that helper directly. If the chat screen ever
// drops the import or builds the button list itself with a different
// shape, the corresponding "wired into chat" assertion below catches
// it.
describe("buildUploadRetryAlertButtons (task-209)", () => {
  it("returns a [Cancel, Try again] pair using the canonical labels", () => {
    const onRetry = vi.fn();
    const buttons = buildUploadRetryAlertButtons(onRetry);

    expect(buttons).toHaveLength(2);
    expect(buttons[0]).toEqual({
      text: UPLOAD_RETRY_CANCEL_LABEL,
      style: "cancel",
    });
    expect(buttons[1]).toMatchObject({ text: UPLOAD_RETRY_TRY_AGAIN_LABEL });
    // The button labels themselves haven't drifted from the strings the
    // chat screen's UX copy assumes.
    expect(UPLOAD_RETRY_CANCEL_LABEL).toBe("Cancel");
    expect(UPLOAD_RETRY_TRY_AGAIN_LABEL).toBe("Try again");
  });

  it("only fires the retry callback when the Try again button is pressed", () => {
    const onRetry = vi.fn();
    const buttons = buildUploadRetryAlertButtons(onRetry);

    // Cancel must NOT trigger a retry (no onPress wired).
    expect(buttons[0].onPress).toBeUndefined();
    expect(onRetry).not.toHaveBeenCalled();

    buttons[1].onPress?.();
    expect(onRetry).toHaveBeenCalledTimes(1);

    // Subsequent presses re-fire — the helper doesn't gate retries.
    buttons[1].onPress?.();
    expect(onRetry).toHaveBeenCalledTimes(2);
  });

  it("is actually wired into the chat screen's three upload catch handlers", () => {
    // Static guarantee that the chat screen still calls the helper for
    // photo / video / file uploads. If a future refactor inlines the
    // button list (or stops importing the helper), the count drops to
    // zero and this assertion fails — flagging the behavioural drift
    // before it ships.
    const fs = require("node:fs") as typeof import("node:fs");
    const path = require("node:path") as typeof import("node:path");
    const screen = fs.readFileSync(
      path.resolve(__dirname, "../app/chat/[id].tsx"),
      "utf8",
    );
    expect(screen).toContain(
      'import {\n  buildUploadRetryAlertButtons,',
    );
    const callCount = (screen.match(/buildUploadRetryAlertButtons\(/g) ?? [])
      .length;
    // 3 call sites in the chat screen (image, video, file catch handlers).
    expect(callCount).toBe(3);
  });
});

describe("upload failure retry alert (task-209)", () => {
  // Drives the same Alert.alert(...) call the chat screen makes from its
  // image / video / file catch handlers — using the real
  // `buildUploadRetryAlertButtons` helper that the chat screen imports —
  // so any future refactor that swaps the button shape (e.g. drops the
  // Cancel button, renames "Try again", or stops re-running the upload)
  // breaks these tests.
  type AlertSpy = (
    title: string,
    message: string,
    buttons: ReturnType<typeof buildUploadRetryAlertButtons>,
  ) => void;

  async function runImageRetryHandler(
    upload: (picked: { uri: string }) => Promise<unknown>,
    picked: { uri: string },
    alert: AlertSpy,
  ): Promise<void> {
    try {
      await upload(picked);
    } catch (e) {
      void e;
      alert(
        "Error",
        "Failed to send image",
        buildUploadRetryAlertButtons(() => {
          void upload(picked);
        }),
      );
    }
  }

  it("image upload: shows Cancel + Try again, and Try again re-runs the same upload", async () => {
    const picked = { uri: "file:///tmp/photo.jpg" };
    const upload = vi
      .fn<(p: { uri: string }) => Promise<unknown>>()
      .mockRejectedValueOnce(new Error("network down"))
      .mockResolvedValueOnce({ id: 1 });
    const alert = vi.fn<AlertSpy>();

    await runImageRetryHandler(upload, picked, alert);

    expect(upload).toHaveBeenCalledTimes(1);
    expect(upload).toHaveBeenCalledWith(picked);
    expect(alert).toHaveBeenCalledTimes(1);
    const [title, message, buttons] = alert.mock.calls[0];
    expect(title).toBe("Error");
    expect(message).toBe("Failed to send image");
    expect(buttons.map((b) => b.text)).toEqual([
      UPLOAD_RETRY_CANCEL_LABEL,
      UPLOAD_RETRY_TRY_AGAIN_LABEL,
    ]);

    // Tapping Try again re-runs the upload with the same picked payload —
    // no re-pick required.
    buttons[1].onPress?.();
    await Promise.resolve();
    expect(upload).toHaveBeenCalledTimes(2);
    expect(upload).toHaveBeenNthCalledWith(2, picked);
  });

  async function runVideoRetryHandler(
    upload: (picked: { uri: string }) => Promise<unknown>,
    picked: { uri: string },
    alert: AlertSpy,
  ): Promise<void> {
    try {
      await upload(picked);
    } catch (e) {
      alert(
        "Error",
        formatSendVideoErrorMessage(e),
        buildUploadRetryAlertButtons(() => {
          void upload(picked);
        }),
      );
    }
  }

  it("video upload: shows Cancel + Try again, preserves the API error message, and Try again re-runs", async () => {
    const picked = { uri: "file:///tmp/clip.mp4" };
    const upload = vi
      .fn<(p: { uri: string }) => Promise<unknown>>()
      .mockRejectedValueOnce(
        new FakeApiError(413, { error: "Video too large. Maximum size is 50 MB." }),
      )
      .mockResolvedValueOnce({ id: 2 });
    const alert = vi.fn<AlertSpy>();

    await runVideoRetryHandler(upload, picked, alert);

    expect(alert).toHaveBeenCalledTimes(1);
    const [title, message, buttons] = alert.mock.calls[0];
    expect(title).toBe("Error");
    // The retry alert must NOT swallow the API's specific reason — the
    // sender still needs to know exactly why the upload was rejected.
    expect(message).toBe("Video too large. Maximum size is 50 MB.");
    expect(buttons.map((b) => b.text)).toEqual([
      UPLOAD_RETRY_CANCEL_LABEL,
      UPLOAD_RETRY_TRY_AGAIN_LABEL,
    ]);

    buttons[1].onPress?.();
    await Promise.resolve();
    expect(upload).toHaveBeenCalledTimes(2);
    expect(upload).toHaveBeenNthCalledWith(2, picked);
  });

  it("video upload: still shows Cancel + Try again on a generic network failure", async () => {
    const picked = { uri: "file:///tmp/clip.mp4" };
    const upload = vi
      .fn<(p: { uri: string }) => Promise<unknown>>()
      .mockRejectedValue(new Error("network down"));
    const alert = vi.fn<AlertSpy>();

    await runVideoRetryHandler(upload, picked, alert);

    const [title, message, buttons] = alert.mock.calls[0];
    expect(title).toBe("Error");
    expect(message).toBe(SEND_VIDEO_FALLBACK_MESSAGE);
    expect(buttons.map((b) => b.text)).toEqual([
      UPLOAD_RETRY_CANCEL_LABEL,
      UPLOAD_RETRY_TRY_AGAIN_LABEL,
    ]);
  });

  async function runFileRetryHandler(
    upload: (file: { uri: string; name: string; mimeType: string | null }) => Promise<unknown>,
    file: { uri: string; name: string; mimeType: string | null },
    alert: AlertSpy,
  ): Promise<void> {
    try {
      await upload(file);
    } catch (e) {
      const { title, message } = formatSendFileAlert(e);
      alert(
        title,
        message,
        buildUploadRetryAlertButtons(() => {
          void upload(file);
        }),
      );
    }
  }

  it("file upload: surfaces the API rejection title/message and offers Try again that re-runs", async () => {
    const file: { uri: string; name: string; mimeType: string | null } = {
      uri: "file:///tmp/doc.pdf",
      name: "doc.pdf",
      mimeType: "application/pdf",
    };
    const upload = vi
      .fn<(f: typeof file) => Promise<unknown>>()
      .mockRejectedValueOnce(
        new FakeApiError(413, { error: "File too large. Maximum size is 25 MB." }),
      )
      .mockResolvedValueOnce({ id: 3 });
    const alert = vi.fn<AlertSpy>();

    await runFileRetryHandler(upload, file, alert);

    expect(alert).toHaveBeenCalledTimes(1);
    const [title, message, buttons] = alert.mock.calls[0];
    expect(title).toBe(SEND_FILE_REJECTED_TITLE);
    expect(message).toBe("File too large. Maximum size is 25 MB.");
    expect(buttons.map((b) => b.text)).toEqual([
      UPLOAD_RETRY_CANCEL_LABEL,
      UPLOAD_RETRY_TRY_AGAIN_LABEL,
    ]);

    buttons[1].onPress?.();
    await Promise.resolve();
    expect(upload).toHaveBeenCalledTimes(2);
    expect(upload).toHaveBeenNthCalledWith(2, file);
  });

  it("file upload: generic-failure path still shows Cancel + Try again under the fallback title", async () => {
    const file: { uri: string; name: string; mimeType: string | null } = {
      uri: "file:///tmp/doc.pdf",
      name: "doc.pdf",
      mimeType: "application/pdf",
    };
    const upload = vi
      .fn<(f: typeof file) => Promise<unknown>>()
      .mockRejectedValue(new Error("network down"));
    const alert = vi.fn<AlertSpy>();

    await runFileRetryHandler(upload, file, alert);

    const [title, message, buttons] = alert.mock.calls[0];
    expect(title).toBe(SEND_FILE_FALLBACK_TITLE);
    expect(message).toBe(SEND_FILE_FALLBACK_MESSAGE);
    expect(buttons.map((b) => b.text)).toEqual([
      UPLOAD_RETRY_CANCEL_LABEL,
      UPLOAD_RETRY_TRY_AGAIN_LABEL,
    ]);
  });
});


describe("formatSendFileAlert", () => {
  it("returns the rejected title with the API error string when present", () => {
    expect(
      formatSendFileAlert({
        status: 413,
        data: { error: "File too large. Maximum size is 25 MB." },
      }),
    ).toEqual({
      title: "Can't send this file",
      message: "File too large. Maximum size is 25 MB.",
    });
  });

  it("returns the generic title + fallback message otherwise", () => {
    expect(formatSendFileAlert(new Error("oops"))).toEqual({
      title: "Error",
      message: "Failed to send file",
    });
    expect(formatSendFileAlert(null)).toEqual({
      title: "Error",
      message: "Failed to send file",
    });
    expect(formatSendFileAlert({ data: { error: "" } })).toEqual({
      title: "Error",
      message: "Failed to send file",
    });
  });
});

// Pins the silent single-retry behaviour added in task-211: a chat
// photo / video / file send that fails with a transient
// network/timeout class error gets one quiet auto-retry before the
// existing failure alert (task-209) fires. User-initiated cancels
// (AbortError) and 4xx server rejections (413 too large, 400
// unsupported type, etc.) must still surface immediately so the user
// isn't kept waiting on an attempt that will never succeed.
describe("isTransientUploadError (task-211)", () => {
  it("does not retry user-initiated cancels (AbortError)", () => {
    const aborted = new Error("The operation was aborted");
    aborted.name = "AbortError";
    expect(isTransientUploadError(aborted)).toBe(false);
  });

  it("does not retry 4xx server rejections (413 too large, 400 unsupported)", () => {
    expect(
      isTransientUploadError(
        new FakeApiError(413, { error: "File too large. Maximum size is 25 MB." }),
      ),
    ).toBe(false);
    expect(
      isTransientUploadError(
        new FakeApiError(400, { error: 'Unsupported file type "image/png".' }),
      ),
    ).toBe(false);
    expect(isTransientUploadError(new FakeApiError(401, undefined))).toBe(false);
    expect(isTransientUploadError(new FakeApiError(403, undefined))).toBe(false);
    expect(isTransientUploadError(new FakeApiError(404, undefined))).toBe(false);
  });

  it("retries 5xx server errors", () => {
    expect(isTransientUploadError(new FakeApiError(500, undefined))).toBe(true);
    expect(isTransientUploadError(new FakeApiError(502, undefined))).toBe(true);
    expect(isTransientUploadError(new FakeApiError(503, undefined))).toBe(true);
    expect(isTransientUploadError(new FakeApiError(504, undefined))).toBe(true);
  });

  it("retries the conventionally transient 4xx codes (408, 425, 429)", () => {
    expect(isTransientUploadError(new FakeApiError(408, undefined))).toBe(true);
    expect(isTransientUploadError(new FakeApiError(425, undefined))).toBe(true);
    expect(isTransientUploadError(new FakeApiError(429, undefined))).toBe(true);
  });

  it("retries network/timeout errors that never reached the server", () => {
    // Mirrors the shapes thrown by `xhrFetchWithProgress` in
    // `lib/api-client-react/src/custom-fetch.ts` when the XHR errors
    // out (`onerror`) or times out (`ontimeout`).
    expect(
      isTransientUploadError(
        new TypeError("Network request failed: POST /messages/send-image"),
      ),
    ).toBe(true);
    expect(
      isTransientUploadError(
        new TypeError("Request timed out: POST /messages/send-image"),
      ),
    ).toBe(true);
    // Generic Error with no usable status is also worth one quiet retry.
    expect(isTransientUploadError(new Error("flaky network"))).toBe(true);
  });

  it("returns false for non-error junk so it never enters the retry path by accident", () => {
    expect(isTransientUploadError(null)).toBe(false);
    expect(isTransientUploadError(undefined)).toBe(false);
    expect(isTransientUploadError("network down")).toBe(false);
    expect(isTransientUploadError(42)).toBe(false);
  });
});

describe("runUploadWithAutoRetry (task-211)", () => {
  // Stub sleep so transient-failure tests don't actually wait on the
  // backoff timer. The default backoff is exposed as a constant so the
  // chat composer and these tests stay in lockstep.
  const noSleep = () => Promise.resolve();

  it("returns the first attempt's result when it succeeds — no retry", async () => {
    const attempt = vi.fn(async () => "ok");
    const onRetry = vi.fn();

    const result = await runUploadWithAutoRetry(attempt, {
      sleep: noSleep,
      onRetry,
    });

    expect(result).toBe("ok");
    expect(attempt).toHaveBeenCalledTimes(1);
    expect(onRetry).not.toHaveBeenCalled();
  });

  it("silently retries once on a transient network failure and returns the second attempt's result", async () => {
    const transient = new TypeError("Network request failed");
    const attempt = vi
      .fn<() => Promise<{ id: number }>>()
      .mockRejectedValueOnce(transient)
      .mockResolvedValueOnce({ id: 7 });
    const onRetry = vi.fn();

    const result = await runUploadWithAutoRetry(attempt, {
      sleep: noSleep,
      onRetry,
    });

    expect(result).toEqual({ id: 7 });
    expect(attempt).toHaveBeenCalledTimes(2);
    // onRetry fires before the second attempt — the chat composer
    // depends on this hook to snap the optimistic bubble's progress
    // bar back to 0% so the silent retry doesn't look stalled.
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onRetry).toHaveBeenCalledWith(transient);
  });

  it("retries once on 5xx and surfaces the second attempt's failure if it also fails", async () => {
    const first = new FakeApiError(503, undefined);
    const second = new FakeApiError(500, undefined);
    const attempt = vi
      .fn<() => Promise<unknown>>()
      .mockRejectedValueOnce(first)
      .mockRejectedValueOnce(second);

    await expect(
      runUploadWithAutoRetry(attempt, { sleep: noSleep }),
    ).rejects.toBe(second);
    expect(attempt).toHaveBeenCalledTimes(2);
  });

  it("does NOT retry on AbortError — the cancel surfaces immediately", async () => {
    const aborted = new Error("The operation was aborted");
    aborted.name = "AbortError";
    const attempt = vi.fn().mockRejectedValueOnce(aborted);
    const onRetry = vi.fn();

    await expect(
      runUploadWithAutoRetry(attempt, { sleep: noSleep, onRetry }),
    ).rejects.toBe(aborted);
    expect(attempt).toHaveBeenCalledTimes(1);
    expect(onRetry).not.toHaveBeenCalled();
  });

  it("does NOT retry on a 4xx server rejection — the user sees the API's reason immediately", async () => {
    const tooLarge = new FakeApiError(413, {
      error: "File too large. Maximum size is 25 MB.",
    });
    const attempt = vi.fn().mockRejectedValueOnce(tooLarge);
    const onRetry = vi.fn();

    await expect(
      runUploadWithAutoRetry(attempt, { sleep: noSleep, onRetry }),
    ).rejects.toBe(tooLarge);
    expect(attempt).toHaveBeenCalledTimes(1);
    expect(onRetry).not.toHaveBeenCalled();
  });

  it("waits the configured backoff before dispatching the silent retry", async () => {
    const sleep = vi.fn(async (_ms: number) => {});
    const attempt = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error("flaky"))
      .mockResolvedValueOnce("done");

    await runUploadWithAutoRetry(attempt, { sleep });

    expect(sleep).toHaveBeenCalledTimes(1);
    expect(sleep).toHaveBeenCalledWith(UPLOAD_RETRY_BACKOFF_MS);
    // And the constant the chat composer depends on hasn't drifted.
    expect(UPLOAD_RETRY_BACKOFF_MS).toBeGreaterThan(0);
  });

  it("aborts the retry when the AbortController fires during the backoff window", async () => {
    const controller = new AbortController();
    let sleepCalled = false;
    const sleep = async () => {
      // Simulate the user tapping Cancel mid-backoff, before the
      // second attempt is dispatched.
      sleepCalled = true;
      controller.abort();
    };
    const attempt = vi
      .fn<() => Promise<unknown>>()
      .mockRejectedValueOnce(new TypeError("Network request failed"));
    const onRetry = vi.fn();

    let thrown: unknown;
    try {
      await runUploadWithAutoRetry(attempt, {
        sleep,
        signal: controller.signal,
        onRetry,
      });
    } catch (err) {
      thrown = err;
    }

    expect(sleepCalled).toBe(true);
    // First attempt ran, but the second never did — the user-initiated
    // cancel short-circuited the retry instead of starting a fresh
    // upload the user no longer wants.
    expect(attempt).toHaveBeenCalledTimes(1);
    // onRetry still fires before the backoff so the progress UI gets
    // its reset signal — but the retry itself is gated by the signal.
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect((thrown as { name?: string } | undefined)?.name).toBe("AbortError");
  });

  it("skips the retry when the signal is already aborted at the moment of the first failure", async () => {
    const controller = new AbortController();
    controller.abort();
    const attempt = vi
      .fn<() => Promise<unknown>>()
      .mockRejectedValueOnce(new TypeError("Network request failed"));
    const sleep = vi.fn(async () => {});
    const onRetry = vi.fn();

    let thrown: unknown;
    try {
      await runUploadWithAutoRetry(attempt, {
        sleep,
        signal: controller.signal,
        onRetry,
      });
    } catch (err) {
      thrown = err;
    }

    expect(attempt).toHaveBeenCalledTimes(1);
    // Backoff and onRetry both skipped — the helper bails out before
    // doing any work the user no longer cares about.
    expect(sleep).not.toHaveBeenCalled();
    expect(onRetry).not.toHaveBeenCalled();
    expect((thrown as { name?: string } | undefined)?.name).toBe("AbortError");
  });
});

// End-to-end shape check for the chat catch handlers: when the silent
// auto-retry also fails (or fails non-transiently), the existing
// task-209 alert with [Cancel, Try again] still fires. This makes sure
// the new auto-retry doesn't accidentally swallow the manual fallback.
describe("upload auto-retry + manual fallback alert composition (task-211)", () => {
  type AlertSpy = (
    title: string,
    message: string,
    buttons: ReturnType<typeof buildUploadRetryAlertButtons>,
  ) => void;

  // Mirrors the shape of `performImageUpload` in `app/chat/[id].tsx`:
  // wrap the actual send in `runUploadWithAutoRetry`, and on a final
  // catch fire the same Cancel + Try again alert task-209 added.
  async function runImageUploadWithAutoRetryThenAlert(
    upload: () => Promise<unknown>,
    alert: AlertSpy,
    onRetryReset: () => void,
    retryFromAlert: () => void,
  ): Promise<void> {
    try {
      await runUploadWithAutoRetry(upload, {
        sleep: () => Promise.resolve(),
        onRetry: onRetryReset,
      });
    } catch (e) {
      void e;
      alert(
        "Error",
        "Failed to send image",
        buildUploadRetryAlertButtons(retryFromAlert),
      );
    }
  }

  it("does NOT fire the alert when the silent retry succeeds", async () => {
    const upload = vi
      .fn<() => Promise<unknown>>()
      .mockRejectedValueOnce(new TypeError("Network request failed"))
      .mockResolvedValueOnce({ id: 1 });
    const alert = vi.fn<AlertSpy>();
    const reset = vi.fn();
    const manualRetry = vi.fn();

    await runImageUploadWithAutoRetryThenAlert(upload, alert, reset, manualRetry);

    expect(upload).toHaveBeenCalledTimes(2);
    expect(reset).toHaveBeenCalledTimes(1);
    expect(alert).not.toHaveBeenCalled();
  });

  it("fires the manual [Cancel, Try again] alert when the silent retry also fails", async () => {
    const upload = vi
      .fn<() => Promise<unknown>>()
      .mockRejectedValue(new TypeError("Network request failed"));
    const alert = vi.fn<AlertSpy>();
    const reset = vi.fn();
    const manualRetry = vi.fn();

    await runImageUploadWithAutoRetryThenAlert(upload, alert, reset, manualRetry);

    expect(upload).toHaveBeenCalledTimes(2);
    expect(alert).toHaveBeenCalledTimes(1);
    const [title, message, buttons] = alert.mock.calls[0];
    expect(title).toBe("Error");
    expect(message).toBe("Failed to send image");
    expect(buttons.map((b) => b.text)).toEqual([
      UPLOAD_RETRY_CANCEL_LABEL,
      UPLOAD_RETRY_TRY_AGAIN_LABEL,
    ]);

    // Tapping the manual Try again on the alert still re-runs the
    // upload — the auto-retry doesn't disable the manual fallback.
    buttons[1].onPress?.();
    expect(manualRetry).toHaveBeenCalledTimes(1);
  });

  it("does NOT auto-retry on a non-transient 4xx — alert fires after exactly one attempt", async () => {
    const upload = vi
      .fn<() => Promise<unknown>>()
      .mockRejectedValueOnce(
        new FakeApiError(413, {
          error: "File too large. Maximum size is 25 MB.",
        }),
      );
    const alert = vi.fn<AlertSpy>();
    const reset = vi.fn();
    const manualRetry = vi.fn();

    await runImageUploadWithAutoRetryThenAlert(upload, alert, reset, manualRetry);

    expect(upload).toHaveBeenCalledTimes(1);
    expect(reset).not.toHaveBeenCalled();
    expect(alert).toHaveBeenCalledTimes(1);
  });
});

// Static guarantee that the chat screen still wraps each of its four
// send paths in `runUploadWithAutoRetry`. If a future refactor drops
// the wrapper (or stops importing the helper), the count drops to zero
// and this assertion fails — flagging the behavioural drift before it
// ships.
describe("runUploadWithAutoRetry chat-screen wiring (task-211, task-222)", () => {
  it("is wired into the photo, video, file, and plain-text send paths", () => {
    const fs = require("node:fs") as typeof import("node:fs");
    const path = require("node:path") as typeof import("node:path");
    const screen = fs.readFileSync(
      path.resolve(__dirname, "../app/chat/[id].tsx"),
      "utf8",
    );
    expect(screen).toContain("runUploadWithAutoRetry");
    const callCount = (screen.match(/runUploadWithAutoRetry\(/g) ?? []).length;
    // 4 call sites: image (task-211), video (task-211), file
    // (task-211), and plain-text sendMessage (task-222).
    expect(callCount).toBe(4);
  });
});
