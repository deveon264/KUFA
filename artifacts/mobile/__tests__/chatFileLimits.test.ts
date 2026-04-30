import { describe, expect, it } from "vitest";

import {
  CHAT_FILE_MAX_BYTES,
  extractApiErrorMessage,
  validateChatFile,
} from "@/lib/chatFileLimits";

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
