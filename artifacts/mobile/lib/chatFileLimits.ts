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

// Generic last-resort message shown when a chat file send fails and
// the API didn't surface a specific reason. Kept as a named export so
// the chat composer and its tests share the exact same string — see
// `handlePickFile` in `app/chat/[id].tsx` and the matching tests in
// `__tests__/chatFileLimits.test.ts`.
export const SEND_FILE_FALLBACK_MESSAGE = "Failed to send file";

// Title shown above the alert body when the API surfaced a specific
// reason the file was rejected (413 too large / 400 unsupported type).
// Kept distinct from the generic "Error" title so the wording matches
// the pre-upload validation alert in `handlePickFile`.
export const SEND_FILE_REJECTED_TITLE = "Can't send this file";

// Generic title used when the send failed for a reason we can't show
// to the user (network down, unknown server error, etc.).
export const SEND_FILE_FALLBACK_TITLE = "Error";

export interface SendFileAlert {
  title: string;
  message: string;
}

// Maps a thrown send-file error to the alert title + body the chat
// screen should show. When the server returned a usable `data.error`
// string (e.g. 413 "File too large…", 400 "Unsupported file type…")
// we surface it verbatim under the "Can't send this file" title so
// the sender knows exactly why the upload was rejected. Otherwise we
// fall back to a generic "Error" / "Failed to send file" pair.
export function formatSendFileAlert(err: unknown): SendFileAlert {
  const serverMessage = extractApiErrorMessage(err);
  if (serverMessage) {
    return { title: SEND_FILE_REJECTED_TITLE, message: serverMessage };
  }
  return {
    title: SEND_FILE_FALLBACK_TITLE,
    message: SEND_FILE_FALLBACK_MESSAGE,
  };
}

// Button labels used in the upload-failure retry alert added in
// task-209. Kept as named exports so the chat composer and its tests
// share the exact same strings.
export const UPLOAD_RETRY_CANCEL_LABEL = "Cancel";
export const UPLOAD_RETRY_TRY_AGAIN_LABEL = "Try again";

// Minimal subset of react-native's `AlertButton` shape — we keep our
// own type here so this helper (and its tests) don't need to import
// react-native, which would pull the whole RN runtime into the unit
// test environment.
export interface UploadRetryAlertButton {
  text: string;
  style?: "default" | "cancel" | "destructive";
  onPress?: () => void;
}

// Builds the `[Cancel, Try again]` button pair the chat composer hands
// to `Alert.alert` when a photo / video / file upload fails for a
// non-cancel reason. The chat screen's `performImageUpload`,
// `performVideoUpload`, and `performFileUpload` catch handlers all call
// this so the button shape (and labels) stay in lockstep across all
// three media types — and so the tests can exercise the exact same
// helper the screen uses without re-mounting the chat component.
export function buildUploadRetryAlertButtons(
  onRetry: () => void,
): UploadRetryAlertButton[] {
  return [
    { text: UPLOAD_RETRY_CANCEL_LABEL, style: "cancel" },
    { text: UPLOAD_RETRY_TRY_AGAIN_LABEL, onPress: onRetry },
  ];
}

// Backoff (in milliseconds) the auto-retry helper sleeps between the
// first failed attempt and the silent second attempt. Short enough that
// the user doesn't notice a stall on the optimistic bubble's progress
// bar, long enough to give a flapping cell connection time to recover.
// Kept as a named export so the chat composer and tests share the same
// constant — see `runUploadWithAutoRetry` below.
export const UPLOAD_RETRY_BACKOFF_MS = 750;

// Decides whether a thrown send-image / send-video / send-file error
// looks transient enough to silently retry once before bothering the
// sender with the failure alert (task-211).
//
// Returns false (do NOT retry) for:
//   - User-initiated cancels (`AbortError` — the upload's own
//     AbortController was aborted).
//   - Server rejections with a 4xx status (e.g. 413 too large, 400
//     unsupported type, 401/403 auth, 404 missing) — the same payload
//     will be rejected again, so a retry just wastes bandwidth and
//     delays the sender's "this won't work" feedback.
//
// Returns true (retry once) for:
//   - 5xx server errors and the small set of transient 4xx codes
//     (408 request timeout, 425 too early, 429 too many requests).
//   - Errors with no usable status field at all — these come from the
//     XHR transport in `lib/api-client-react/src/custom-fetch.ts` and
//     mean the request never reached the server (DNS failure, network
//     dropped mid-stream, request timeout). These are exactly the
//     "flaky network" failures the auto-retry exists to paper over.
export function isTransientUploadError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;

  const name = (err as { name?: unknown }).name;
  if (name === "AbortError") return false;

  const status = (err as { status?: unknown }).status;
  if (typeof status === "number" && Number.isFinite(status) && status > 0) {
    if (status >= 500) return true;
    // Narrow set of 4xx codes that are conventionally retryable.
    if (status === 408 || status === 425 || status === 429) return true;
    return false;
  }

  return true;
}

export interface RunUploadWithAutoRetryOptions {
  /** Override the default backoff window (ms) between attempts. */
  backoffMs?: number;
  /** Test seam — replaces the default `setTimeout` sleep. */
  sleep?: (ms: number) => Promise<void>;
  /**
   * Called right after a transient first-attempt failure, before the
   * silent retry is dispatched. The chat composer uses this to reset
   * the optimistic bubble's progress bar to 0 so the second attempt
   * doesn't appear to start at the first attempt's stalled percentage.
   */
  onRetry?: (err: unknown) => void;
  /**
   * Optional abort signal — when the upload's AbortController is
   * aborted between attempts (the user tapped Cancel during the
   * backoff window), the retry is skipped and an AbortError is
   * surfaced instead of dispatching a second request the user no
   * longer wants.
   */
  signal?: AbortSignal;
}

function makeAbortError(): Error {
  const aborted = new Error("The operation was aborted");
  aborted.name = "AbortError";
  return aborted;
}

// Wraps a single chat upload attempt with one transparent retry on
// transient network/timeout failures. The chat composer plugs this in
// front of `sendImageMessage` / `sendVideoMessage` / `sendFileMessage`
// so a glitchy mobile network gets a quiet second chance before the
// user-facing failure alert fires (task-211).
//
// Behaviour:
//   - On success first try: resolves with the result, no extra work.
//   - On a non-transient first-try failure (cancel or 4xx server
//     rejection): rethrows immediately, no retry. The existing alert
//     path handles the user-facing message.
//   - On a transient first-try failure: invokes `onRetry` (so the
//     caller can reset progress UI), sleeps `backoffMs`, then runs
//     the attempt again exactly once. The second attempt's outcome
//     (success or failure) is what callers see.
//   - If the AbortController fires before the retry is dispatched,
//     the helper short-circuits with an AbortError instead of
//     starting a second request the user already cancelled.
export async function runUploadWithAutoRetry<T>(
  attempt: () => Promise<T>,
  options: RunUploadWithAutoRetryOptions = {},
): Promise<T> {
  try {
    return await attempt();
  } catch (err) {
    if (!isTransientUploadError(err)) throw err;
    if (options.signal?.aborted) throw makeAbortError();

    options.onRetry?.(err);

    const backoffMs = options.backoffMs ?? UPLOAD_RETRY_BACKOFF_MS;
    if (backoffMs > 0) {
      const sleep =
        options.sleep ??
        ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
      await sleep(backoffMs);
    }

    if (options.signal?.aborted) throw makeAbortError();

    return await attempt();
  }
}
