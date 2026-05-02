import { Alert } from "react-native";
import * as DocumentPicker from "expo-document-picker";

/**
 * Subset of the upstream expo-document-picker asset shape that the rest of
 * the mobile app actually consumes. Pinning it here lets the picker helper
 * stay testable behind a dependency injection seam without dragging in the
 * native module's typings (which break under happy-dom).
 */
export interface PickedShopDocumentAsset {
  /** file:// or content:// URI on device, data: URI on web. */
  uri: string;
  /** Original filename — surfaced in the UI so the seller can verify they uploaded the right cert. */
  name: string;
  /** Bytes (`null` on platforms that refuse to expose the size pre-upload). */
  size: number | null;
  /** Sniffed/declared mime — `null` if neither the OS nor the picker reported one. */
  mimeType: string | null;
}

/**
 * Mime types the TIN-compliance certificate uploader will accept. The
 * server validates again on the wire (sniffs magic bytes), so this list is
 * purely about narrowing the system picker to relevant files — it is NOT a
 * security boundary.
 *
 * Kept in sync with `ALLOWED_DOCUMENT_MIMES` in
 * `artifacts/api-server/src/routes/shops.ts`.
 */
export const SHOP_DOCUMENT_ACCEPTED_MIMES: readonly string[] = [
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "image/jpeg",
  "image/png",
  "image/webp",
];

/**
 * Prompt the seller to attach their TIN compliance certificate. The system
 * file picker is filtered to PDF / Word / image types, but we ALSO check the
 * picked file's reported mime type and size client-side because:
 *   - some Android pickers (Documents UI) ignore the `type` filter, and
 *   - showing a friendly "this file is too big" alert is much nicer than
 *     letting the multipart POST get rejected with HTTP 413.
 *
 * Returns `null` on cancellation, an inline alert + `null` on validation
 * failure, or the picked asset on success. Never throws — failures are
 * surfaced through `deps.alert`.
 */
export async function pickShopDocumentAsset(
  deps: {
    pick?: typeof DocumentPicker.getDocumentAsync;
    alert?: (title: string, message?: string) => void;
    /** Bytes. Defaults to 2MB to match the server cap. */
    maxBytes?: number;
  } = {},
): Promise<PickedShopDocumentAsset | null> {
  const pick = deps.pick ?? DocumentPicker.getDocumentAsync;
  const alert = deps.alert ?? ((title, msg) => Alert.alert(title, msg));
  const maxBytes = deps.maxBytes ?? 2 * 1024 * 1024;

  const result = await pick({
    type: SHOP_DOCUMENT_ACCEPTED_MIMES as unknown as string[],
    multiple: false,
    copyToCacheDirectory: true,
  });

  if (result.canceled) return null;
  const asset = result.assets?.[0];
  if (!asset) return null;

  const mimeType = asset.mimeType ?? null;
  const size = typeof asset.size === "number" ? asset.size : null;

  // Some Android pickers honour the action chooser but ignore the mime
  // filter, so re-check here. Allow `null` mime through (we'll trust the
  // server's magic-byte sniff) — only block KNOWN-bad mime values.
  if (mimeType && !SHOP_DOCUMENT_ACCEPTED_MIMES.includes(mimeType)) {
    alert(
      "Unsupported file type",
      `Please upload a PDF, Word document, or photo of your certificate. (${mimeType} is not supported.)`,
    );
    return null;
  }

  if (size !== null && size > maxBytes) {
    const mb = (size / (1024 * 1024)).toFixed(1);
    alert(
      "File too large",
      `Your certificate is ${mb}MB. Please choose a file under ${(maxBytes / (1024 * 1024)).toFixed(0)}MB.`,
    );
    return null;
  }

  return {
    uri: asset.uri,
    name: asset.name,
    size,
    mimeType,
  };
}
