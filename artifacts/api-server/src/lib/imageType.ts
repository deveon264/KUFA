export type AllowedImageMime =
  | "image/jpeg"
  | "image/png"
  | "image/webp"
  | "image/gif"
  | "image/heic";

export const ALLOWED_IMAGE_MIME_TYPES: ReadonlySet<AllowedImageMime> = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/heic",
]);

// HEIC ISO BMFF brand codes. These all map to image/heic (the spec allow-list).
// AVIF (avif/avis) and generic HEIF containers are intentionally NOT included.
const HEIC_BRANDS: ReadonlySet<string> = new Set([
  "heic",
  "heix",
  "hevc",
  "hevx",
  "heim",
  "heis",
  "hevm",
  "hevs",
]);

function startsWithBytes(buf: Buffer, bytes: number[], offset = 0): boolean {
  if (buf.length < offset + bytes.length) return false;
  for (let i = 0; i < bytes.length; i++) {
    if (buf[offset + i] !== bytes[i]) return false;
  }
  return true;
}

export function sniffImageMimeType(buf: Buffer): AllowedImageMime | null {
  if (!buf || buf.length < 12) return null;

  // JPEG: FF D8 FF
  if (startsWithBytes(buf, [0xff, 0xd8, 0xff])) {
    return "image/jpeg";
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (startsWithBytes(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return "image/png";
  }

  // GIF: "GIF87a" or "GIF89a"
  if (
    startsWithBytes(buf, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) ||
    startsWithBytes(buf, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
  ) {
    return "image/gif";
  }

  // WEBP: "RIFF" .... "WEBP"
  if (
    startsWithBytes(buf, [0x52, 0x49, 0x46, 0x46]) &&
    startsWithBytes(buf, [0x57, 0x45, 0x42, 0x50], 8)
  ) {
    return "image/webp";
  }

  // HEIC: ISO BMFF container with "ftyp" at offset 4 and a HEIC brand at 8..12
  if (startsWithBytes(buf, [0x66, 0x74, 0x79, 0x70], 4)) {
    const brand = buf.slice(8, 12).toString("ascii").toLowerCase();
    if (HEIC_BRANDS.has(brand)) {
      return "image/heic";
    }
  }

  return null;
}
