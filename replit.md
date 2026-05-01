# Overview

The KUFA Marketplace App is a pnpm workspace monorepo designed to be a Namibian mobile marketplace for buying, selling, and services. It aims to provide a robust and user-friendly experience, similar to platforms like OLX and Facebook Marketplace, tailored for the local Namibian market. The project includes an Express 5 API server, an Expo (React Native) mobile application, and shared TypeScript libraries. Its core capabilities include user authentication, comprehensive listing management, secure messaging, saved listings, personalized recommendations, and reporting mechanisms.

# User Preferences

I want iterative development.
Ask before making major changes.
I prefer detailed explanations.
Do not make changes to the folder `Z`.
Do not make changes to the file `Y`.

# System Architecture

The project is structured as a pnpm workspace monorepo, using TypeScript for type safety across all components.

**Monorepo Structure:**
- `artifacts/`: Deployable applications (API server, mobile app).
- `lib/`: Shared libraries (API specification, React API client, Zod schemas, database).

**React Type Resolution:**
- `pnpm-workspace.yaml` pins `@types/react` and `@types/react-dom` via `overrides` so only one version (`^19.2.0`) resolves across the workspace; without this dedupe, expo's older transitive `@types/react@19.1.x` and the workspace's `^19.2.0` produce TS2322 "Two different types with this name exist" errors in mockup-sandbox UI components (calendar.tsx, spinner.tsx).
- `.npmrc` uses `public-hoist-pattern[]=@types/react` and `public-hoist-pattern[]=@types/react-dom` to make those type packages reachable from third-party libraries (e.g. `input-otp`, `recharts`) that import `react` types in their bundled `.d.ts` but don't declare `@types/react` as a peer/dep. Without this hoist, TypeScript fails to resolve `React.Context<RenderProps>` / `PureComponent` in those packages and falls back to `unknown`, breaking mockup-sandbox typecheck (input-otp.tsx, chart.tsx).

**Image Uploads / Object Storage (`artifacts/api-server`):**
- `POST /api/listings/upload-image` and `POST /api/users/me/profile-photo` stream the multipart upload buffer straight to Replit Object Storage (GCS) via `ObjectStorageService.uploadBuffer` in `src/lib/objectStorage.ts`, then return an absolute URL of the form `${proto}://${host}/api/storage/objects/uploads/<uuid>`. The previous `data:` URI behaviour was removed to keep DB rows and API responses small.
- `GET /api/storage/objects/*` (in `src/routes/storage.ts`) streams the object back from GCS with a long `Cache-Control` (`public, max-age=31536000, immutable`) — uploaded images are content-addressable by random UUID, so the URL never points at a different image.
- Existing `data:` URIs already in the DB are still rendered by the mobile client (see `Image source={{ uri }}` callsites that branch on `startsWith("data:")` / `"http"`), so no migration was required. The `/api/listings/:id/og-image` route also still handles both forms.
- `objectStorage.ts` and `objectAcl.ts` are copied verbatim from `.local/skills/object-storage/templates/` plus a `uploadBuffer` helper; do not edit the GCS sidecar auth block.

**Operational Scripts (`artifacts/api-server`):**
- `pnpm --filter @workspace/api-server run backfill:seller-ratings` re-runs `backfillAllSellerRatings()` from `src/lib/seller-rating.ts` on demand. The API server no longer runs this on boot, so if the user reports stale `users.rating` rows (e.g. after a manual DB fix or a missed review write), the agent should run this script from the workspace shell. It logs the number of rows updated and exits non-zero on failure.

**API Server Testing (`artifacts/api-server`):**
- `pnpm --filter @workspace/api-server run test` runs the vitest suite against an isolated `kufa_messages_test` PostgreSQL database that the global setup provisions (drop + create + `drizzle-kit push --force`) and tears down per run, so tests never touch the dev DB. The setup file points `DATABASE_URL` at the test DB before any module-load-time db connection is opened, and a sanity check inside `messages.test.ts` refuses to start if the URL ever falls back to the dev one. The realtime + push modules are mocked so `publishToUser` / `publishToUsers` calls can be asserted without spinning up a WebSocket server. The `api-server-test` validation workflow runs this on every validation run.

**API Codegen (`lib/api-spec`):**
- `pnpm --filter @workspace/api-spec run codegen` runs orval (pinned to exact `8.5.3` for reproducibility), then `tsc -b ../api-client-react --force` to refresh `lib/api-client-react/dist/*.d.ts`. The `.d.ts` rebuild is required because consumers (e.g. `artifacts/mobile`) read the typed surface via TS project references; if it is skipped, callers see stale, un-`Partial<>`'d signatures even though `src/generated/api.ts` has been refreshed.
- `orval.config.ts` pins `override.query.version: 5` for the `api-client-react` output; without it, orval inspects `lib/api-spec/package.json`, finds no `@tanstack/react-query` dep, and silently emits v4-style signatures (`UseQueryOptions` instead of `Partial<UseQueryOptions>`), which breaks every `useGet*` callsite in `artifacts/mobile`.
- A `codegen-stable` validation runs codegen and `git diff --exit-code -- lib/api-client-react/src/generated lib/api-zod/src/generated` to catch drift; commit regenerated files together so the check passes against `HEAD`.

**Shops Foundation (`lib/db/src/schema/shops.ts`, `shop-products.ts`, `shop-boosts.ts`, `shop-product-boosts.ts`):**
- Phase 1 of the Shops feature only ships data models and route scaffolding — no UI, no payments, no ranking changes. Tables: `shops`, `shop_products`, `shop_boosts`, `shop_product_boosts`. Each shop is owned by a single user (`shops.owner_id` → `users.id`); shop products live in their own `shop_products` table separate from the existing `listings` so the consumer-vs-shop split can evolve independently. Status enums are encoded as `text` columns with TS literal types (`SHOP_STATUSES`, `SHOP_SUBSCRIPTION_STATUSES`, `SHOP_PRODUCT_STATUSES` exported from the schema barrel).
- The "first 6 approved shops are free" launch promotion is encoded at the model layer: `shops.subscription_status` defaults to `none`, and on approval the (future) admin endpoint will flip it to `launch_free` with `subscription_starts_at` / `subscription_ends_at`. The pure helper `artifacts/api-server/src/lib/shop-launch-window.ts` exposes `qualifiesForLaunchFreeWindow(approvedShopCount)`, `computeLaunchFreeEndsAt(approvedAt)`, and `evaluateLaunchWindow(shop, now)` so Phase 5+ ranking/payments code can answer "is this shop currently inside its free window or its paid active window?" without hitting the DB. Constants: `LAUNCH_FREE_SHOP_LIMIT = 6`, `LAUNCH_FREE_DURATION_DAYS = 90`. Manually-set `subscription_status = "active"` overrides `launch_free` in `evaluateLaunchWindow`'s `source` field. Coverage in `shop-launch-window.test.ts`.
- API stubs in `artifacts/api-server/src/routes/shops.ts` and `shop-products.ts` are intentionally inert: `GET /api/shops` returns an empty page, `GET /api/shops/:id` and `GET /api/shops/me` return `501`, `POST /api/shops/:shopId/products` returns `501`. They exist so orval emits typed React Query hooks the mobile app will consume in Phase 2+; auth middleware (`authMiddleware` / `optionalAuth`) is already wired so later phases can drop in real handlers without re-registering routes.

**Shops Phase 3 — Owner-Scoped Product Catalog (`artifacts/api-server/src/routes/shop-products.ts`):**
- Live owner-scoped CRUD on `shop_products`: `GET /api/shop-products` (paginated list of caller's shop products), `POST /api/shop-products` (create), `GET/PATCH/DELETE /api/shop-products/:id`, plus `POST /api/shop-products/upload-image` (multipart, reuses the same `ObjectStorageService.uploadBuffer` + EXIF stripping pipeline as listings). Status enum is `draft | active | paused | sold_out`; `condition` is nullable.
- **Uniform approval gating**: every endpoint (list, create, upload, GET/PATCH/DELETE :id) requires the caller's shop to be `status = "approved"`. The shared helpers `loadOwnerApprovedShop` (list/create/upload) and `loadOwnerProductWithApprovedShop` (by-id) keep the policy in one place — non-owners get `404` (no existence leak), the rightful owner with a non-approved shop (e.g. an admin suspension) gets `403`. Coverage in `shop-products.test.ts` includes a 403 test for each by-id verb that flips the shop back to `pending` after seeding the row.
- **`shopId` query parameter on `GET /api/shop-products`**: optional, accepts `me` (default) or an integer. When provided as an integer it must match the caller's own shop id; pointing at someone else's shop returns `403` with a "Phase 4 reserves public browsing" message so the contract is locked in even though public reads aren't shipped yet. Bad values yield `400`.
- **Strict isolation from marketplace listings**: shop products live in their own table and are NEVER surfaced by `/api/listings`, `/api/listings/search`, `/api/listings/featured`, or `/api/saved`. This separation is enforced by code (no joins / unions across `listings` and `shop_products`) and proven by 4 dedicated isolation tests in `artifacts/api-server/src/test/shop-products.test.ts` (38 tests total). A comment near the listings query in `routes/listings.ts` documents the boundary so future contributors don't accidentally bridge it. Phase 4 will introduce public shop pages, featured surfaces, and recommendations that intentionally read from `shop_products`.
- Mobile UI in `artifacts/mobile/app/shop/`: `dashboard.tsx` renders a "Products" card with the full status breakdown (Total / Active / Drafts / Paused / Sold out, each from its own `useGetMyShopProducts` query). Three new screens registered in `_layout.tsx`:
  - `manage-products.tsx` — owner list with status filter tabs, swipe-left rows reveal Duplicate + Delete actions, floating "+" action button. Duplicate calls `useCreateShopProduct` with the source row's fields, `(copy)` appended to the title, and `status: "draft"` so the new SKU starts in review-only state.
  - `add-shop-product.tsx` — explicit status selector (Save as draft / Publish / Pause). Forms reuse `PhotoAdjustModal`, `CONDITION_LABELS`, `NAMIBIAN_CITIES`, and `useUploadShopProductImage`.
  - `edit-shop-product.tsx` — full status selector (Draft / Active / Paused / Sold out). Transitioning **into** `sold_out` from any other status pops a confirmation alert ("Mark as sold out?") before the PATCH fires, since sold-out hides the product from the public catalog. The post-save baseline is updated in place so a no-op second save doesn't re-prompt.

**Shops Phase 4 — Public Discovery Surface (`artifacts/api-server/src/routes/shops.ts`, `shop-products.ts`):**
- Public read endpoints (no auth required, but `optionalAuth` lets owners see their own non-active rows): `GET /api/shops` (paginated directory with `q`/`sort=recent|rating|distance`/`featured` and optional `lat`/`lng`), `GET /api/shops/:id` (full shop detail — banner, logo, bio, owner verification, stats, currently-active boost), `GET /api/shops/:id/products` (storefront catalog), `GET /api/shop-products/promoted` (carousel of currently-boosted shop products bounded to 12). `GET /api/shop-products/:id` is now public for `active` rows on `approved` shops; the original product owner can also fetch their own non-active row (the response surfaces the real `status`).
- **Visibility rules** locked in by 16 dedicated tests in `artifacts/api-server/src/test/shops-public.test.ts`: only `approved` shops surface publicly; only `active` products surface publicly; `featured=true` is bounded by the live boost window (`now ∈ [startsAt, endsAt]`); the public shop-product detail never leaks personal marketplace listings; `sort=distance` paginates correctly (every approved row appears exactly once across pages, distances are monotonically non-decreasing).
- **Distance sort** in `GET /api/shops` cannot push the haversine into Postgres without PostGIS, so it loads candidate rows and sorts in JS. The candidate set is soft-capped at 5000 — far beyond any realistic Phase 4 directory size — so pagination across the user-visible range stays complete. When the directory eventually crosses that order of magnitude this should be replaced with a PostGIS / `cube`-backed `ORDER BY` so we can paginate in SQL.
- **`ShopSummary.ownerId`** is exposed (optional) on the embedded shop block of every public shop-product response. The mobile app uses it for owner-self detection on the product detail screen (swaps the CTA bar to a single "Edit" shortcut for the product's owner).
- **No chat CTA is wired from shop screens in Phase 4.** The marketplace `conversations` table is keyed on `(receiverId, listingId)` and a shop / shop-product is not a `listing`, so a "Message shop" button would either route to a non-existent conversation id or fail at send time. Phase 4 deliberately ships the buyer-contact path through each product's own `contactPhone`: the Shop Product Detail screen exposes a Call + WhatsApp pair, and the Shop Detail screen exposes no chat CTA at all (only an "Manage shop" shortcut for the owner). Reintroducing a real shop-direct chat is left for a follow-up that adds a shop-scoped conversation flavor on the backend.
- Mobile UI: home tab adds two new carousels gated on `!selectedCategory` — **Featured Shops** between Categories+location and the existing Featured listings carousel (max 6, see-all → `/shops?featured=true`), and **Promoted Products** between Featured listings and Latest Listings (carousel of boosted shop products). Both carousels cache their last payload to AsyncStorage (`kufa_cached_featured_shops`, `kufa_cached_promoted_products`) for instant first-paint on cold starts. Existing Home content (Categories, location, Featured listings, Latest Listings) is unchanged.
- Three new public screens in `artifacts/mobile/app/`: `shops/index.tsx` (All Shops directory with search, recent/rating/distance sort chips and a Featured-only toggle; distance sort triggers a foreground location prompt), `shops/[id].tsx` (storefront with banner+logo, identity, stats card, owner-only Manage-shop CTA, bio, products grid using `PromotedProductCard variant="grid"`), and `shop-products/[id].tsx` (image gallery, title/price/condition/category/city, description, embedded shop pill → tap to storefront, Call + WhatsApp CTAs that target `product.contactPhone`, owner-self detection swaps the bar to a single Edit shortcut). Two reusable components: `components/ShopCard.tsx` (variant `carousel | grid`) and `components/PromotedProductCard.tsx` (with `showPromotedBadge` prop). A "Browse All Shops" entry was added to the Profile tab beneath the Switch to Shop / Open My Shop block.

**UI/UX Decisions (Mobile App - KUFA Marketplace):**
- **Theme & Branding:**
    - Teal/peach-orange gradient header (`["#4A9FA0", "#E8A76F"]`).
    - Supports both light and dark modes with distinct color palettes.
    - Theme toggling is available in the Profile screen and persisted via `AsyncStorage`.
    - A custom theming pattern using `useColors()` hook and `createStyles()` function ensures consistent color application.
    - All background/surface/border colors use semantic palette tokens; specific semantic colors (e.g., star gold, error red) are fixed across themes.
- **Navigation:** 5-tab layout (Home, Search, Saved, Messages, Profile) using `expo-router`.
- **Image Handling:** Profile photos and listing images are uploaded via multipart form to the API server, which streams them straight into Replit Object Storage; the API returns a `/api/storage/objects/uploads/<uuid>` URL that is stored in the DB and rendered with `expo-image`. Local images are compressed with `expo-image-manipulator` before upload. Existing rows that still hold `data:` URIs continue to render unchanged.

**Technical Implementations & Feature Specifications:**

**API Server (`artifacts/api-server`):**
- Built with Express 5 and TypeScript.
- **Authentication:** JWT-based using `bcryptjs` and `jsonwebtoken`.
- **Database:** PostgreSQL with Drizzle ORM.
- **Features:**
    - User management (profile, email change, account deletion with 60-day grace period).
    - Category and listing management (CRUD, search, filter, mark as sold).
    - Saved listings, messages/conversations, reports, reviews, notifications.
    - Password reset via 6-digit OTP.
    - Notification scheduler for recommendations and safety reminders (runs every 6 hours). Bulk fan-outs (recommendations, safety reminders) run in-process but **co-operatively yield to the event loop** between batches via `yieldToEventLoop()` (`artifacts/api-server/src/lib/push.ts`, a `setImmediate`-backed Promise) so a single scheduled run that builds tens of thousands of Expo messages does not starve concurrent API requests on the same Node process. Yield points: (1) between every 100-row `INSERT` chunk in `insertNotificationsBatched` (`artifacts/api-server/src/notification-scheduler.ts`), (2) every 500 notifications inside the message-build loop in `sendPushesForNotifications` (`artifacts/api-server/src/routes/notifications.ts`), and (3) before every 100-message Expo HTTP batch in `sendExpoPushMessages` (`artifacts/api-server/src/lib/push.ts`). This avoids the operational overhead of a separate scheduler/worker process while keeping API request latency stable during scheduled runs.
    - Blocking and reporting users.
- **API Endpoints:** A comprehensive set of RESTful endpoints for all core functionalities, including user, listing, messaging, and administrative tasks.

**Mobile App (`artifacts/mobile`):**
- Built with Expo (React Native).
- **Authentication:** Context-based with state stored in `AsyncStorage`.
- **API Communication:** Uses generated React Query hooks for all API interactions.
- **Key Screens:** Home, Search, Saved, Messages (with real-time updates via WebSockets, unread badges, and persistent last-read pointers), Profile, Settings, Listing Detail, Edit Listing, Auth, Post, Chat (with text, image, and video sharing), and Seller Profile.
- **Push Notifications:** Utilizes Expo Push notifications for new messages when the receiver is offline. Supports user-configurable "quiet hours" for notification suppression.

**System Design Choices:**
- **Monorepo:** Simplifies code sharing and dependency management.
- **TypeScript:** Ensures type safety across the codebase.
- **API Codegen:** Orval generates API clients and Zod schemas from an OpenAPI specification for consistency.
- **Performance Optimizations:** Includes image compression, optimized API responses, extensive database indexing, React Query for efficient data fetching (with stale-time, garbage collection, and optimistic updates), skeleton loading, and `expo-image` for caching.
- **Database Schema:** Comprehensive schema covering users, listings, messages, notifications, and more, including soft-delete for users.
- **Canonical Categories:** Managed via `lib/db/src/canonical-categories.ts` to ensure consistent ordering across the platform.
- **TypeScript Composite Projects:** Leverages `composite: true` and project references for efficient type checking.
- **CI/Validation:** Automated type-checking and lockfile integrity checks are performed on every push. A `schema-drift` validation (`pnpm --filter @workspace/scripts run check-schema-drift`, source `scripts/src/check-schema-drift.ts`) additionally guards against the drizzle schema in `lib/db/src/schema` diverging from the live `heliumdb`: it provisions a throwaway `kufa_schema_drift_check` database, runs `drizzle-kit push --force` against it, then `pg_dump --schema-only`s both that DB and the live one. The dumps are normalised (random `\restrict` token + version comments stripped, `CREATE TABLE` columns sorted alphabetically so historical column-add order doesn't false-positive) and compared; any difference fails the build with a unified diff. Re-sync with `pnpm --filter @workspace/db run push` (or `push-force` for destructive changes) to make the check pass.

# External Dependencies

- **Node.js:** v24
- **Package Manager:** pnpm
- **TypeScript:** v5.9
- **API Framework:** Express 5
- **Database:** PostgreSQL
- **ORM:** Drizzle ORM
- **Mobile Framework:** Expo (React Native)
- **Validation:** Zod (`zod/v4`), `drizzle-zod`
- **API Codegen:** Orval (from OpenAPI spec)
- **Authentication Libraries:** `bcryptjs`, `jsonwebtoken`
- **Image Manipulation (Mobile):** `expo-image-manipulator`, `expo-image`
- **Navigation (Mobile):** `expo-router`
- **State Management/API Client (Mobile):** React Query