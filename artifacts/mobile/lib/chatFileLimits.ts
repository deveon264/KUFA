export const CHAT_FILE_MAX_BYTES = 25 * 1024 * 1024;

export const CHAT_FILE_MAX_MB = Math.round(
  CHAT_FILE_MAX_BYTES / (1024 * 1024),
);

export const CHAT_FILE_ALLOWED_MIME_TYPES: ReadonlySet<string> = new Set([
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

export const CHAT_FILE_ALLOWED_TYPES_LABEL =
  "PDF, Word, Excel, PowerPoint, OpenDocument, RTF, plain text, and CSV";

export type ChatFileValidation =
  | { ok: true }
  | { ok: false; message: string };

export interface ChatFileLike {
  size?: number | null;
  mimeType?: string | null;
}

export function validateChatFile(file: ChatFileLike): ChatFileValidation {
  const size = typeof file.size === "number" ? file.size : null;
  if (size !== null && size > CHAT_FILE_MAX_BYTES) {
    return {
      ok: false,
      message: `File too large. Maximum size is ${CHAT_FILE_MAX_MB} MB.`,
    };
  }

  const mimeType = (file.mimeType || "").toLowerCase();
  if (!mimeType || !CHAT_FILE_ALLOWED_MIME_TYPES.has(mimeType)) {
    const shown = mimeType || "application/octet-stream";
    return {
      ok: false,
      message: `Unsupported file type "${shown}". Allowed types: ${CHAT_FILE_ALLOWED_TYPES_LABEL}.`,
    };
  }

  return { ok: true };
}

export const CHAT_VIDEO_MAX_BYTES = 50 * 1024 * 1024;

export const CHAT_VIDEO_MAX_MB = Math.round(
  CHAT_VIDEO_MAX_BYTES / (1024 * 1024),
);

export const CHAT_VIDEO_ALLOWED_MIME_TYPES: ReadonlySet<string> = new Set([
  "video/mp4",
  "video/quicktime",
  "video/webm",
]);

export const CHAT_VIDEO_ALLOWED_TYPES_LABEL =
  "MP4, QuickTime (.mov), and WebM";

export function validateChatVideo(file: ChatFileLike): ChatFileValidation {
  const size = typeof file.size === "number" ? file.size : null;
  if (size !== null && size > CHAT_VIDEO_MAX_BYTES) {
    return {
      ok: false,
      message: `Video too large. Maximum size is ${CHAT_VIDEO_MAX_MB} MB.`,
    };
  }

  // Unlike documents, the picker often omits a mime type for camera
  // recordings, and the upload itself is always tagged as video/mp4 on the
  // wire. Only reject when we have a concrete mime that the server is known
  // to refuse, so we don't block legitimate recordings just because the
  // OS didn't surface a type.
  const mimeType = (file.mimeType || "").toLowerCase();
  if (mimeType && !CHAT_VIDEO_ALLOWED_MIME_TYPES.has(mimeType)) {
    return {
      ok: false,
      message: `Unsupported video type "${mimeType}". Allowed types: ${CHAT_VIDEO_ALLOWED_TYPES_LABEL}.`,
    };
  }

  return { ok: true };
}

export function extractApiErrorMessage(err: unknown): string | null {
  if (!err || typeof err !== "object") return null;
  const data = (err as { data?: unknown }).data;
  if (data && typeof data === "object" && "error" in data) {
    const message = (data as { error?: unknown }).error;
    if (typeof message === "string" && message.trim().length > 0) {
      return message;
    }
  }
  return null;
}

// Generic last-resort message shown when a chat video send fails and the
// API didn't surface a specific reason. Kept as a named export so the
// chat composer and its tests share the exact same string — see
// `confirmSendVideo` in `app/chat/[id].tsx` and the matching tests in
// `__tests__/chatFileLimits.test.ts`.
export const SEND_VIDEO_FALLBACK_MESSAGE = "Failed to send video";

// Maps a thrown send-video error to the alert body the chat screen
// should show. When the server returned a usable `data.error` string
// (e.g. 413 "Video too large…", 400 "Unsupported video type…") we
// surface it verbatim so the sender knows exactly why the upload was
// rejected. Otherwise we fall back to the generic message above.
export function formatSendVideoErrorMessage(err: unknown): string {
  return extractApiErrorMessage(err) ?? SEND_VIDEO_FALLBACK_MESSAGE;
}
