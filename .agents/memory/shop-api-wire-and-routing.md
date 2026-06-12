---
name: Shop API serialization & vendor routing gotchas
description: Two silent-failure traps when adding shop fields or vendor-facing UI in the KUFA monorepo.
---

# formatShop is a hand-maintained serializer

`artifacts/api-server/src/routes/shops.ts` exposes shops to clients through a
hand-written `formatShop()` (and `formatShopSummary()`), not Drizzle row
spreads. Adding a column to `lib/db/src/schema/shops.ts` AND to the OpenAPI
`Shop` schema is NOT enough — you must also add the field to `formatShop` or the
client silently receives `undefined`.

**Why:** `res.json(formatShop(...))` accepts `any`, so `tsc` does not flag a
field that exists on the OpenAPI/generated type but is missing from the
serializer. The bug only surfaces at runtime as a missing value. (Hit this with
`lastWarningMessage`/`lastWarningAt`.)

**How to apply:** Any new wire-visible shop field = three edits in lockstep: DB
schema, OpenAPI `Shop` schema (+ codegen), and `formatShop`/`formatShopSummary`.
Note `deletedAt` is intentionally NOT on the wire (soft-delete is server-only).

# Approved shops never see /shop/status

Vendor routing sends an approved shop to `app/shop/dashboard.tsx`; only
non-approved shops land on `app/shop/status.tsx` (dashboard's
`RedirectToStatus` fires when `status !== "approved"`).

**Why:** A banner/notice added only to `status.tsx` is invisible to approved
vendors — the most common case for moderation warnings, subscription notices,
etc.

**How to apply:** Any vendor-facing shop banner/status info must be added to
BOTH `status.tsx` and `dashboard.tsx` (or routed deliberately), or it won't
reach approved-shop owners.
