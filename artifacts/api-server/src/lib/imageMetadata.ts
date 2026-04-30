import type { AllowedImageMime } from "./imageType";

/**
 * Strip EXIF / XMP / other identifying metadata from an uploaded image
 * without re-encoding the pixel data.
 *
 * Phone cameras embed GPS coordinates, capture timestamps, device
 * serial numbers and lens info in JPEG / HEIC EXIF (and often XMP).
 * Anyone who downloads the image from KUFA can read those tags and
 * learn the seller's home address. We scrub them server-side before
 * the bytes ever reach Object Storage.
 *
 * Supported inputs: image/jpeg, image/png, image/webp, image/heic.
 * Anything else (e.g. image/gif) is returned unchanged — the caller
 * is responsible for restricting the accepted MIME set.
 *
 * If the buffer is malformed in a way the stripper cannot understand,
 * the original buffer is returned unchanged. The MIME sniffer in
 * `imageType.ts` has already vouched for the magic bytes, so this
 * only happens for genuinely truncated / garbage payloads.
 */
export function stripImageMetadata(
  buf: Buffer,
  mime: AllowedImageMime,
): Buffer {
  switch (mime) {
    case "image/jpeg":
      return stripJpeg(buf);
    case "image/png":
      return stripPng(buf);
    case "image/webp":
      return stripWebp(buf);
    case "image/heic":
      return stripHeic(buf);
    case "image/gif":
      return buf;
    default:
      return buf;
  }
}

// ---------------------------------------------------------------------------
// JPEG
// ---------------------------------------------------------------------------

/**
 * Walk the JPEG marker stream and drop every APPn (FF E0..FF EF) and
 * COM (FF FE) segment. EXIF lives in APP1, XMP lives in APP1, IPTC /
 * Photoshop in APP13, ICC in APP2, MakerNotes inside EXIF, etc. —
 * stripping the entire APPn range is the safest, format-stable way
 * to scrub PII without touching the image entropy data.
 */
function stripJpeg(buf: Buffer): Buffer {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return buf;

  const out: Buffer[] = [Buffer.from([0xff, 0xd8])];
  let i = 2;

  while (i < buf.length) {
    if (buf[i] !== 0xff) return buf;
    while (i < buf.length && buf[i] === 0xff) i++;
    if (i >= buf.length) break;

    const marker = buf[i];
    i++;

    if (marker === 0xd9) {
      out.push(Buffer.from([0xff, 0xd9]));
      break;
    }
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      out.push(Buffer.from([0xff, marker]));
      continue;
    }

    if (i + 2 > buf.length) return buf;
    const segLen = buf.readUInt16BE(i);
    if (segLen < 2 || i + segLen > buf.length) return buf;
    const segStart = i;
    const segEnd = i + segLen;

    if (marker === 0xda) {
      out.push(Buffer.from([0xff, marker]));
      out.push(buf.slice(segStart, segEnd));
      i = segEnd;

      let j = i;
      while (j < buf.length) {
        if (buf[j] === 0xff && j + 1 < buf.length) {
          const next = buf[j + 1];
          if (next === 0x00 || next === 0xff) {
            j += 2;
            continue;
          }
          if (next >= 0xd0 && next <= 0xd7) {
            j += 2;
            continue;
          }
          break;
        }
        j++;
      }
      out.push(buf.slice(i, j));
      i = j;
      continue;
    }

    if ((marker >= 0xe0 && marker <= 0xef) || marker === 0xfe) {
      i = segEnd;
      continue;
    }

    out.push(Buffer.from([0xff, marker]));
    out.push(buf.slice(segStart, segEnd));
    i = segEnd;
  }

  return Buffer.concat(out);
}

// ---------------------------------------------------------------------------
// PNG
// ---------------------------------------------------------------------------

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * Drop PNG metadata chunks: tEXt / zTXt / iTXt (free-form text and XMP),
 * eXIf (PNG-embedded EXIF), and tIME (last-modified timestamp). Every
 * other chunk is preserved so colour, transparency and animation data
 * survive untouched.
 */
function stripPng(buf: Buffer): Buffer {
  if (buf.length < 8 || !buf.slice(0, 8).equals(PNG_SIGNATURE)) return buf;

  const STRIP = new Set(["tEXt", "zTXt", "iTXt", "eXIf", "tIME"]);
  const out: Buffer[] = [buf.slice(0, 8)];
  let i = 8;
  while (i + 8 <= buf.length) {
    const len = buf.readUInt32BE(i);
    const type = buf.slice(i + 4, i + 8).toString("ascii");
    const chunkEnd = i + 8 + len + 4;
    if (chunkEnd > buf.length) return buf;
    if (!STRIP.has(type)) {
      out.push(buf.slice(i, chunkEnd));
    }
    i = chunkEnd;
    if (type === "IEND") break;
  }
  return Buffer.concat(out);
}

// ---------------------------------------------------------------------------
// WebP
// ---------------------------------------------------------------------------

/**
 * WebP is a RIFF container. EXIF lives in an "EXIF" chunk, XMP in an
 * "XMP " chunk. Drop both, then patch the RIFF size header to reflect
 * the new total. If a VP8X header is present we also clear its EXIF
 * and XMP flag bits so well-behaved decoders don't go looking for the
 * chunks we just removed.
 */
function stripWebp(buf: Buffer): Buffer {
  if (buf.length < 12) return buf;
  if (buf.slice(0, 4).toString("ascii") !== "RIFF") return buf;
  if (buf.slice(8, 12).toString("ascii") !== "WEBP") return buf;

  const STRIP = new Set(["EXIF", "XMP "]);
  const out: Buffer[] = [Buffer.from(buf.slice(0, 12))];
  let payloadSize = 4;
  let i = 12;

  while (i + 8 <= buf.length) {
    const type = buf.slice(i, i + 4).toString("ascii");
    const size = buf.readUInt32LE(i + 4);
    let chunkEnd = i + 8 + size;
    if (size % 2 === 1) chunkEnd++;
    if (chunkEnd > buf.length) return buf;

    if (!STRIP.has(type)) {
      const chunk = Buffer.from(buf.slice(i, chunkEnd));
      if (type === "VP8X" && size >= 1) {
        // Clear EXIF (bit 3) and XMP (bit 2) flags in the VP8X
        // feature byte so decoders don't expect chunks we removed.
        chunk[8] = chunk[8] & ~0b00001100;
      }
      out.push(chunk);
      payloadSize += chunkEnd - i;
    }
    i = chunkEnd;
  }

  const result = Buffer.concat(out);
  result.writeUInt32LE(payloadSize, 4);
  return result;
}

// ---------------------------------------------------------------------------
// HEIC
// ---------------------------------------------------------------------------

interface Box {
  type: string;
  start: number;
  headerEnd: number;
  end: number;
}

function readBoxes(buf: Buffer, start: number, end: number): Box[] {
  const boxes: Box[] = [];
  let i = start;
  while (i + 8 <= end) {
    let size = buf.readUInt32BE(i);
    const type = buf.slice(i + 4, i + 8).toString("ascii");
    let headerEnd = i + 8;
    if (size === 1) {
      if (i + 16 > end) break;
      const hi = buf.readUInt32BE(i + 8);
      const lo = buf.readUInt32BE(i + 12);
      size = hi * 0x100000000 + lo;
      headerEnd = i + 16;
    } else if (size === 0) {
      size = end - i;
    }
    if (size < headerEnd - i || i + size > end) break;
    boxes.push({ type, start: i, headerEnd, end: i + size });
    i += size;
  }
  return boxes;
}

interface ItemInfo {
  itemId: number;
  itemType: string;
  contentType: string | null;
}

function parseIinf(buf: Buffer, box: Box): ItemInfo[] {
  const items: ItemInfo[] = [];
  let p = box.headerEnd;
  if (p + 4 > box.end) return items;
  const fullVersion = buf[p];
  p += 4; // version + flags
  let count: number;
  if (fullVersion === 0) {
    if (p + 2 > box.end) return items;
    count = buf.readUInt16BE(p);
    p += 2;
  } else {
    if (p + 4 > box.end) return items;
    count = buf.readUInt32BE(p);
    p += 4;
  }

  const children = readBoxes(buf, p, box.end);
  for (const child of children) {
    if (child.type !== "infe") continue;
    let q = child.headerEnd;
    if (q + 4 > child.end) continue;
    const infeVersion = buf[q];
    q += 4;
    if (infeVersion >= 2) {
      // version 2: 16-bit item_id, 16-bit protection, 32-bit item_type, then strings
      // version 3: 32-bit item_id (rare). Treat 3+ same way for item_type read.
      let itemId: number;
      if (infeVersion === 2) {
        if (q + 2 > child.end) continue;
        itemId = buf.readUInt16BE(q);
        q += 2;
      } else {
        if (q + 4 > child.end) continue;
        itemId = buf.readUInt32BE(q);
        q += 4;
      }
      q += 2; // item_protection_index
      if (q + 4 > child.end) continue;
      const itemType = buf.slice(q, q + 4).toString("ascii");
      q += 4;
      // item_name (null-terminated UTF-8)
      const nameEnd = buf.indexOf(0, q);
      if (nameEnd === -1 || nameEnd >= child.end) {
        items.push({ itemId, itemType, contentType: null });
        continue;
      }
      q = nameEnd + 1;
      let contentType: string | null = null;
      if (itemType === "mime" && q < child.end) {
        const ctEnd = buf.indexOf(0, q);
        if (ctEnd !== -1 && ctEnd < child.end) {
          contentType = buf.slice(q, ctEnd).toString("utf8");
        }
      }
      items.push({ itemId, itemType, contentType });
    }
    void count;
  }
  return items;
}

interface ItemExtent {
  offset: number;
  length: number;
}

interface ItemLocation {
  itemId: number;
  baseOffset: number;
  extents: ItemExtent[];
}

function readUInt(buf: Buffer, offset: number, sizeBytes: number): number {
  if (sizeBytes === 0) return 0;
  if (sizeBytes === 1) return buf.readUInt8(offset);
  if (sizeBytes === 2) return buf.readUInt16BE(offset);
  if (sizeBytes === 4) return buf.readUInt32BE(offset);
  if (sizeBytes === 8) {
    const hi = buf.readUInt32BE(offset);
    const lo = buf.readUInt32BE(offset + 4);
    return hi * 0x100000000 + lo;
  }
  return 0;
}

function parseIloc(buf: Buffer, box: Box): ItemLocation[] {
  const locations: ItemLocation[] = [];
  let p = box.headerEnd;
  if (p + 4 > box.end) return locations;
  const version = buf[p];
  p += 4; // version + flags
  if (p + 2 > box.end) return locations;
  const sizeNibble = buf[p];
  const size2 = buf[p + 1];
  const offsetSize = (sizeNibble >> 4) & 0x0f;
  const lengthSize = sizeNibble & 0x0f;
  const baseOffsetSize = (size2 >> 4) & 0x0f;
  const indexSize = version >= 1 ? size2 & 0x0f : 0;
  p += 2;

  let itemCount: number;
  if (version < 2) {
    if (p + 2 > box.end) return locations;
    itemCount = buf.readUInt16BE(p);
    p += 2;
  } else {
    if (p + 4 > box.end) return locations;
    itemCount = buf.readUInt32BE(p);
    p += 4;
  }

  for (let it = 0; it < itemCount; it++) {
    let itemId: number;
    if (version < 2) {
      if (p + 2 > box.end) return locations;
      itemId = buf.readUInt16BE(p);
      p += 2;
    } else {
      if (p + 4 > box.end) return locations;
      itemId = buf.readUInt32BE(p);
      p += 4;
    }
    if (version >= 1) {
      p += 2; // construction_method + reserved
    }
    p += 2; // data_reference_index
    const baseOffset = readUInt(buf, p, baseOffsetSize);
    p += baseOffsetSize;
    if (p + 2 > box.end) return locations;
    const extentCount = buf.readUInt16BE(p);
    p += 2;
    const extents: ItemExtent[] = [];
    for (let e = 0; e < extentCount; e++) {
      if (version >= 1) {
        p += indexSize;
      }
      const extOffset = readUInt(buf, p, offsetSize);
      p += offsetSize;
      const extLength = readUInt(buf, p, lengthSize);
      p += lengthSize;
      extents.push({ offset: extOffset, length: extLength });
    }
    locations.push({ itemId, baseOffset, extents });
  }

  return locations;
}

/**
 * HEIC is an ISO Base Media File Format container. EXIF and XMP are
 * stored as "items" referenced from the meta box: an entry in `iinf`
 * declares the item's type, a matching entry in `iloc` points at the
 * payload bytes living inside `mdat`. To strip metadata we:
 *
 *   1. find every EXIF item (`item_type == "Exif"`) and every XMP
 *      item (`item_type == "mime"` with `application/rdf+xml`),
 *   2. look up their byte ranges in `iloc`,
 *   3. zero those bytes in place.
 *
 * We do NOT remove the item references themselves — that would force
 * a rewrite of `iloc` / `iinf` and shift every downstream offset.
 * Zeroing the payload leaves a structurally valid HEIC whose EXIF /
 * XMP items decode to empty data, which strips the PII while keeping
 * the file decodable.
 */
function stripHeic(buf: Buffer): Buffer {
  const top = readBoxes(buf, 0, buf.length);
  const meta = top.find((b) => b.type === "meta");
  if (!meta) return buf;

  // meta box has a 4-byte version+flags header before its children.
  const metaChildrenStart = meta.headerEnd + 4;
  if (metaChildrenStart > meta.end) return buf;
  const metaChildren = readBoxes(buf, metaChildrenStart, meta.end);

  const iinf = metaChildren.find((b) => b.type === "iinf");
  const iloc = metaChildren.find((b) => b.type === "iloc");
  if (!iinf || !iloc) return buf;

  const items = parseIinf(buf, iinf);
  const sensitiveItemIds = new Set<number>();
  for (const item of items) {
    if (item.itemType === "Exif") {
      sensitiveItemIds.add(item.itemId);
    } else if (
      item.itemType === "mime" &&
      item.contentType === "application/rdf+xml"
    ) {
      sensitiveItemIds.add(item.itemId);
    }
  }
  if (sensitiveItemIds.size === 0) return buf;

  const locations = parseIloc(buf, iloc);
  const out = Buffer.from(buf);
  for (const loc of locations) {
    if (!sensitiveItemIds.has(loc.itemId)) continue;
    for (const extent of loc.extents) {
      const start = loc.baseOffset + extent.offset;
      const end = start + extent.length;
      if (start >= 0 && end <= out.length && end > start) {
        out.fill(0, start, end);
      }
    }
  }
  return out;
}
