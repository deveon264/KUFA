# Test fixtures

## `sample-with-gps.heic`

A real HEIC image (652 bytes) with embedded EXIF GPS metadata. Used by
`storage-upload.test.ts` to verify `stripImageMetadata` correctly zeroes
the EXIF item byte range in a real-world HEIC container layout (with
`hdlr`, `pitm`, `iloc`, `iinf`, `iprp`/`ipco`, `iref` boxes — not just
the minimum that the synthetic fixture covers).

### Provenance

Generated locally with ImageMagick (libheif 1.19.8) by:

1. Building a 16x16 red JPEG and injecting an `Exif\0\0` APP1 segment
   carrying a GPS IFD with recognisable rationals
   (`GPSLatitude = 37/1, 25/1, 2043/100`, `GPSLongitude = 122/1, 5/1, 594/100`).
2. Running `magick with-exif.jpg sample-with-gps.heic` so libheif
   re-encodes the pixels as HEVC and lifts the EXIF block into a HEIC
   `Exif` item referenced from `meta`/`iinf`/`iloc`.

The resulting file:

- Has `ftyp` brand `heic` (compatible: `mif1`, `heic`, `miaf`).
- Contains two items: `hvc1` (the picture) and `Exif` (the metadata).
- Stores the EXIF payload at file offset `0x202`, length `0x8a` (138
  bytes), per the `iloc` table inside `meta`.
- Includes the recognisable GPS marker bytes
  (`25 88 04 00` for the GPSInfo IFD pointer, `fb 07 00 00` for the
  latitude-seconds numerator `2043`).

The pixel content is deliberately trivial so the file stays tiny; the
test cares about the EXIF byte range, not the image content.
