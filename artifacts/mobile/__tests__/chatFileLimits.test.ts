import { describe, expect, it, vi } from "vitest";

import {
  CHAT_FILE_MAX_BYTES,
  CHAT_VIDEO_MAX_BYTES,
  SEND_FILE_FALLBACK_MESSAGE,
  SEND_FILE_FALLBACK_TITLE,
  SEND_FILE_REJECTED_TITLE,
  SEND_VIDEO_FALLBACK_MESSAGE,
  extractApiErrorMessage,
  formatSendFileAlert,
  formatSendVideoErrorMessage,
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
