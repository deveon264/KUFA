export interface UploadProgressEvent {
  /** Bytes already sent. */
  loaded: number;
  /**
   * Total bytes the runtime has agreed to upload. Falls back to 0 when the
   * platform reports a non-computable progress event (rare in React Native
   * with FormData, but possible).
   */
  total: number;
  /** loaded/total clamped to [0, 1]; 0 when total is unknown. */
  ratio: number;
}

export type CustomFetchOptions = RequestInit & {
  responseType?: "json" | "text" | "blob" | "auto";
  /**
   * Receive incremental upload-progress events while the request body is
   * being streamed. When present, the request is dispatched via
   * XMLHttpRequest instead of `fetch`, because `fetch` does not surface
   * upload progress in either browsers or React Native. `signal` (an
   * AbortSignal) still works the same way and aborts the underlying XHR.
   *
   * Used by the chat composer to show a real % progress bar on multipart
   * photo / video / file sends, instead of a indeterminate spinner.
   */
  onUploadProgress?: (event: UploadProgressEvent) => void;
};

export type ErrorType<T = unknown> = ApiError<T>;

export type BodyType<T> = T;

interface FetchConfig {
  baseUrl: string;
  getAuthToken?: () => string | null | Promise<string | null>;
}

let _config: FetchConfig = { baseUrl: "" };

export function configureFetch(config: Partial<FetchConfig>): void {
  _config = { ..._config, ...config };
}

const NO_BODY_STATUS = new Set([204, 205, 304]);
const DEFAULT_JSON_ACCEPT = "application/json, application/problem+json";

function isRequest(input: RequestInfo | URL): input is Request {
  return typeof Request !== "undefined" && input instanceof Request;
}

function resolveMethod(input: RequestInfo | URL, explicitMethod?: string): string {
  if (explicitMethod) return explicitMethod.toUpperCase();
  if (isRequest(input)) return input.method.toUpperCase();
  return "GET";
}

// Use loose check for URL — some runtimes (e.g. React Native) polyfill URL
// differently, so `instanceof URL` can fail.
function isUrl(input: RequestInfo | URL): input is URL {
  return typeof URL !== "undefined" && input instanceof URL;
}

function resolveUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (isUrl(input)) return input.toString();
  return input.url;
}

function mergeHeaders(...sources: Array<HeadersInit | undefined>): Headers {
  const headers = new Headers();

  for (const source of sources) {
    if (!source) continue;
    new Headers(source).forEach((value, key) => {
      headers.set(key, value);
    });
  }

  return headers;
}

function getMediaType(headers: Headers): string | null {
  const value = headers.get("content-type");
  return value ? value.split(";", 1)[0].trim().toLowerCase() : null;
}

function isJsonMediaType(mediaType: string | null): boolean {
  return mediaType === "application/json" || Boolean(mediaType?.endsWith("+json"));
}

function isTextMediaType(mediaType: string | null): boolean {
  return Boolean(
    mediaType &&
      (mediaType.startsWith("text/") ||
        mediaType === "application/xml" ||
        mediaType === "text/xml" ||
        mediaType.endsWith("+xml") ||
        mediaType === "application/x-www-form-urlencoded"),
  );
}

function hasNoBody(response: Response, method: string): boolean {
  if (method === "HEAD") return true;
  if (NO_BODY_STATUS.has(response.status)) return true;
  if (response.headers.get("content-length") === "0") return true;
  return false;
}

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function looksLikeJson(text: string): boolean {
  const trimmed = text.trimStart();
  return trimmed.startsWith("{") || trimmed.startsWith("[");
}

function getStringField(value: unknown, key: string): string | undefined {
  if (!value || typeof value !== "object") return undefined;

  const candidate = (value as Record<string, unknown>)[key];
  if (typeof candidate !== "string") return undefined;

  const trimmed = candidate.trim();
  return trimmed === "" ? undefined : trimmed;
}

function truncate(text: string, maxLength = 300): string {
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}

function buildErrorMessage(response: Response, data: unknown): string {
  const prefix = `HTTP ${response.status} ${response.statusText}`;

  if (typeof data === "string") {
    const text = data.trim();
    return text ? `${prefix}: ${truncate(text)}` : prefix;
  }

  const title = getStringField(data, "title");
  const detail = getStringField(data, "detail");
  const message =
    getStringField(data, "message") ??
    getStringField(data, "error_description") ??
    getStringField(data, "error");

  if (title && detail) return `${prefix}: ${title} — ${detail}`;
  if (detail) return `${prefix}: ${detail}`;
  if (message) return `${prefix}: ${message}`;
  if (title) return `${prefix}: ${title}`;

  return prefix;
}

export class ApiError<T = unknown> extends Error {
  readonly name = "ApiError";
  readonly status: number;
  readonly statusText: string;
  readonly data: T | null;
  readonly headers: Headers;
  readonly response: Response;
  readonly method: string;
  readonly url: string;

  constructor(
    response: Response,
    data: T | null,
    requestInfo: { method: string; url: string },
  ) {
    super(buildErrorMessage(response, data));
    Object.setPrototypeOf(this, new.target.prototype);

    this.status = response.status;
    this.statusText = response.statusText;
    this.data = data;
    this.headers = response.headers;
    this.response = response;
    this.method = requestInfo.method;
    this.url = response.url || requestInfo.url;
  }
}

export class ResponseParseError extends Error {
  readonly name = "ResponseParseError";
  readonly status: number;
  readonly statusText: string;
  readonly headers: Headers;
  readonly response: Response;
  readonly method: string;
  readonly url: string;
  readonly rawBody: string;
  readonly cause: unknown;

  constructor(
    response: Response,
    rawBody: string,
    cause: unknown,
    requestInfo: { method: string; url: string },
  ) {
    super(
      `Failed to parse response from ${requestInfo.method} ${response.url || requestInfo.url} ` +
        `(${response.status} ${response.statusText}) as JSON`,
    );
    Object.setPrototypeOf(this, new.target.prototype);

    this.status = response.status;
    this.statusText = response.statusText;
    this.headers = response.headers;
    this.response = response;
    this.method = requestInfo.method;
    this.url = response.url || requestInfo.url;
    this.rawBody = rawBody;
    this.cause = cause;
  }
}

async function parseJsonBody(
  response: Response,
  requestInfo: { method: string; url: string },
): Promise<unknown> {
  const raw = await response.text();
  const normalized = stripBom(raw);

  if (normalized.trim() === "") {
    return null;
  }

  try {
    return JSON.parse(normalized);
  } catch (cause) {
    throw new ResponseParseError(response, raw, cause, requestInfo);
  }
}

async function parseErrorBody(response: Response, method: string): Promise<unknown> {
  if (hasNoBody(response, method)) {
    return null;
  }

  const mediaType = getMediaType(response.headers);

  // Fall back to text when blob() is unavailable (e.g. some React Native builds).
  if (mediaType && !isJsonMediaType(mediaType) && !isTextMediaType(mediaType)) {
    return typeof response.blob === "function" ? response.blob() : response.text();
  }

  const raw = await response.text();
  const normalized = stripBom(raw);
  const trimmed = normalized.trim();

  if (trimmed === "") {
    return null;
  }

  if (isJsonMediaType(mediaType) || looksLikeJson(normalized)) {
    try {
      return JSON.parse(normalized);
    } catch {
      return raw;
    }
  }

  return raw;
}

function inferResponseType(response: Response): "json" | "text" | "blob" {
  const mediaType = getMediaType(response.headers);

  if (isJsonMediaType(mediaType)) return "json";
  if (isTextMediaType(mediaType)) return "text";
  if (mediaType == null) return "json";
  return "blob";
}

async function parseSuccessBody(
  response: Response,
  responseType: "json" | "text" | "blob" | "auto",
  requestInfo: { method: string; url: string },
): Promise<unknown> {
  if (hasNoBody(response, requestInfo.method)) {
    return null;
  }

  const effectiveType =
    responseType === "auto" ? inferResponseType(response) : responseType;

  switch (effectiveType) {
    case "json":
      return parseJsonBody(response, requestInfo);

    case "text": {
      const text = await response.text();
      return text === "" ? null : text;
    }

    case "blob":
      if (typeof response.blob !== "function") {
        throw new TypeError(
          "Blob responses are not supported in this runtime. " +
            "Use responseType \"json\" or \"text\" instead.",
        );
      }
      return response.blob();
  }
}

export async function customFetch<T = unknown>(
  input: RequestInfo | URL,
  options: CustomFetchOptions = {},
): Promise<T> {
  const {
    responseType = "auto",
    headers: headersInit,
    onUploadProgress,
    ...init
  } = options;

  const method = resolveMethod(input, init.method);

  if (init.body != null && (method === "GET" || method === "HEAD")) {
    throw new TypeError(`customFetch: ${method} requests cannot have a body.`);
  }

  const headers = mergeHeaders(isRequest(input) ? input.headers : undefined, headersInit);

  if (
    typeof init.body === "string" &&
    !headers.has("content-type") &&
    looksLikeJson(init.body)
  ) {
    headers.set("content-type", "application/json");
  }

  if (responseType === "json" && !headers.has("accept")) {
    headers.set("accept", DEFAULT_JSON_ACCEPT);
  }

  if (_config.getAuthToken && !headers.has("authorization")) {
    const token = await _config.getAuthToken();
    if (token) {
      headers.set("authorization", `Bearer ${token}`);
    }
  }

  let resolvedUrl = resolveUrl(input);
  if (_config.baseUrl && resolvedUrl.startsWith("/")) {
    resolvedUrl = `${_config.baseUrl}${resolvedUrl}`;
  }

  const requestInfo = { method, url: resolvedUrl };

  // `fetch` doesn't expose upload progress in either browsers or React
  // Native, so route through XHR whenever a caller actually wants byte-level
  // upload feedback (chat photo / video / file sends). This keeps the hot
  // GET path on `fetch` for HTTP/2 multiplexing and stream parsing.
  const response = onUploadProgress
    ? await xhrFetchWithProgress(
        resolvedUrl,
        { ...init, method, headers },
        onUploadProgress,
        requestInfo,
      )
    : await fetch(resolvedUrl, { ...init, method, headers });

  if (!response.ok) {
    const errorData = await parseErrorBody(response, method);
    throw new ApiError(response, errorData, requestInfo);
  }

  return (await parseSuccessBody(response, responseType, requestInfo)) as T;
}

// XMLHttpRequest fallback used only when a caller provides `onUploadProgress`.
//
// Behavioural divergence from `fetch` to keep in mind if you reuse this for
// other endpoints:
//   - `credentials` / cookie behavior is not honored — XHR uses
//     `withCredentials = false` here. Fine for our bearer-token APIs, would
//     need wiring if reused for cookie-authed requests.
//   - `mode`, `cache`, `redirect`, `referrer*`, `integrity`, `keepalive`
//     RequestInit fields have no XHR equivalent and are silently ignored.
//   - Streaming response bodies aren't supported (the full body is buffered
//     as text before resolving).
// In other words, this helper is purpose-built for multipart upload
// requests where you want byte-level progress; don't reach for it as a
// general fetch replacement.
function xhrFetchWithProgress(
  url: string,
  init: RequestInit & { headers: Headers },
  onUploadProgress: (event: UploadProgressEvent) => void,
  requestInfo: { method: string; url: string },
): Promise<Response> {
  return new Promise<Response>((resolve, reject) => {
    if (typeof XMLHttpRequest === "undefined") {
      reject(
        new TypeError(
          "onUploadProgress was set but XMLHttpRequest is not available in this runtime.",
        ),
      );
      return;
    }

    const xhr = new XMLHttpRequest();
    xhr.open(init.method ?? "GET", url, true);
    // `text` lets us reconstruct a real Response by passing the raw body
    // through. JSON parsing is handled by the existing parseSuccessBody /
    // parseErrorBody helpers downstream so XHR and fetch responses are
    // indistinguishable to callers.
    xhr.responseType = "text";

    init.headers.forEach((value, key) => {
      // Browsers forbid setting a few headers (host, content-length, etc.)
      // — skipping them silently keeps parity with what `fetch` would
      // assemble itself.
      try {
        xhr.setRequestHeader(key, value);
      } catch {
        /* noop */
      }
    });

    if (xhr.upload) {
      xhr.upload.onprogress = (event: ProgressEvent) => {
        const total = event.lengthComputable ? event.total : 0;
        const loaded = event.loaded;
        const ratio = total > 0 ? Math.min(1, Math.max(0, loaded / total)) : 0;
        try {
          onUploadProgress({ loaded, total, ratio });
        } catch (err) {
          // A throwing progress handler should never poison the upload
          // itself — log and keep going.
          console.warn("onUploadProgress handler threw:", err);
        }
      };
    }

    const signal = init.signal as AbortSignal | undefined;
    let onAbort: (() => void) | null = null;
    const cleanup = () => {
      if (signal && onAbort) {
        signal.removeEventListener("abort", onAbort);
        onAbort = null;
      }
    };

    xhr.onload = () => {
      cleanup();
      const responseHeaders = parseXhrHeaders(xhr.getAllResponseHeaders());
      try {
        const response = new Response(xhr.responseText ?? "", {
          status: xhr.status || 0,
          statusText: xhr.statusText || "",
          headers: responseHeaders,
        });
        resolve(response);
      } catch (err) {
        reject(err);
      }
    };

    xhr.onerror = () => {
      cleanup();
      reject(
        new TypeError(
          `Network request failed: ${requestInfo.method} ${requestInfo.url}`,
        ),
      );
    };

    xhr.ontimeout = () => {
      cleanup();
      reject(
        new TypeError(
          `Request timed out: ${requestInfo.method} ${requestInfo.url}`,
        ),
      );
    };

    xhr.onabort = () => {
      cleanup();
      // Mirror fetch's AbortError shape so callers can treat aborts the
      // same way regardless of which transport ran the request.
      const error = new Error("The operation was aborted");
      error.name = "AbortError";
      reject(error);
    };

    if (signal) {
      if (signal.aborted) {
        xhr.abort();
        return;
      }
      onAbort = () => {
        try {
          xhr.abort();
        } catch {
          /* noop */
        }
      };
      signal.addEventListener("abort", onAbort);
    }

    // FormData / Blob / string / ArrayBuffer all flow through XHR.send the
    // same way; null bodies are sent as no body, matching fetch.
    xhr.send((init.body ?? null) as XMLHttpRequestBodyInit | null);
  });
}

function parseXhrHeaders(raw: string | null): Headers {
  const headers = new Headers();
  if (!raw) return headers;

  for (const line of raw.split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    const value = line.slice(idx + 1).trim();
    if (key) {
      try {
        headers.append(key, value);
      } catch {
        /* skip invalid headers */
      }
    }
  }

  return headers;
}
