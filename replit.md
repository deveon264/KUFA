# Workspace

## Overview

pnpm workspace monorepo using TypeScript. Each package manages its own dependencies.

## Stack

- **Monorepo tool**: pnpm workspaces
- **Node.js version**: 24
- **Package manager**: pnpm
- **TypeScript version**: 5.9
- **API framework**: Express 5
- **Database**: PostgreSQL + Drizzle ORM
- **Mobile**: Expo (React Native) — web preview
- **Validation**: Zod (`zod/v4`), `drizzle-zod`
- **API codegen**: Orval (from OpenAPI spec)
- **Build**: esbuild (CJS bundle)

## Structure

```text
artifacts-monorepo/
├── artifacts/              # Deployable applications
│   ├── api-server/         # Express API server (port 8080)
│   └── mobile/             # Expo (React Native) marketplace app
├── lib/                    # Shared libraries
│   ├── api-spec/           # OpenAPI spec + Orval codegen config
│   ├── api-client-react/   # Generated React Query hooks
│   ├── api-zod/            # Generated Zod schemas from OpenAPI
│   └── db/                 # Drizzle ORM schema + DB connection
├── scripts/                # Utility scripts
├── pnpm-workspace.yaml     # pnpm workspace config
├── tsconfig.base.json      # Shared TS options
├── tsconfig.json           # Root TS project references
└── package.json            # Root package
```

## KUFA Marketplace App

**KUFA** is a Namibian buy/sell/services marketplace mobile app modeled after OLX and Facebook Marketplace.

### Theme & Branding
- Teal/peach-orange gradient header: `["#4A9FA0", "#E8A76F"]`
- **Light mode**: bg `#FFFFFF`, card `#F7F7F7`, primary `#E8A76F`, accent `#4A9FA0`, text `#2D2D2D`
- **Dark mode**: bg `#1A1D2E`, card `#252840`, primary `#E8A76F`, accent `#4A9FA0`, text `#F0F0F0`, tabBar `#1A1D2E`
- Theme toggle: Profile screen → Dark Mode toggle, persisted via AsyncStorage
- **Theme pattern**: `useColors()` hook + `createStyles(c: ColorPalette)` function + `React.useMemo(() => createStyles(colors), [colors])`
- **Key files**: `constants/colors.ts` (palettes), `context/ThemeContext.tsx` (provider+hooks), `app/_layout.tsx` (ThemeProvider wrapper)
- Sub-components that reference colors must call `useColors()` themselves (not inherit from parent scope)
- **Palette tokens**: `background`, `surface`, `surfaceLight`, `card`, `border`, `borderLight`, `primary`, `primaryDark`, `primaryMuted`, `accent`, `accentMuted`, `text`, `textSecondary`, `textMuted`, `error`, `errorMuted`, `warning`, `white`, `black`, `overlay`, `gradient`, `gradientAccent`, `tabBar`, `statusBar`, `inputBg`, `inputBorder`
- All background/surface/border colors use palette tokens — no hardcoded hex in styles (semantic colors like star gold `#F5A623`, error red `#EF4444` are intentionally fixed across themes)
- Logo at `artifacts/mobile/assets/images/icon.png`
- Namibian Dollar (N$) currency formatting

### Backend (artifacts/api-server)
- **Auth**: JWT-based (bcryptjs + jsonwebtoken), register/login/reset password
- **Middleware**: `src/middlewares/auth.ts` — JWT verification, attaches `req.userId`
- **Routes**: auth, users (profile, email change, account deletion), categories, listings (CRUD+search+filter), saved, messages/conversations, reports, reviews, notifications
- **Database tables**: users (with deletedAt for soft-delete), categories, listings (with isSold flag), conversations, messages, saved_listings, reports, boosted_listings, reviews, notifications, password_reset_codes, user_reports, blocked_users
- **Block/Report/Delete**: `POST /api/users/:id/block` (block user), `DELETE /api/users/:id/block` (unblock), `POST /api/users/:id/report` (report user with reason+description), `DELETE /api/messages/conversations/:id` (delete conversation). Schema in `lib/db/src/schema/reports.ts`.
- **Mark as Sold**: `PATCH /api/listings/:id/sold` — toggle sold/available status; sold listings show SOLD badge overlay
- **Forgot Password**: `POST /api/auth/forgot-password` — generates 6-digit OTP (15-min TTL), `POST /api/auth/reset-password` — validates OTP + resets password
- **Notification Scheduler** (`src/notification-scheduler.ts`): setInterval-based (every 6 hours) — sends smart recommendations based on saved listing categories + weekly safety reminders. Starts on server boot.
- **Account Deletion**: Soft-delete with 60-day grace period. Login within 60 days auto-cancels deletion. Deleted users' profiles and listings hidden from other users.
- **Categories (seeded)**: Electronics, Vehicles, Property, Jobs, Phones, Smartwatches, Food, Drinks, Furniture, Clothing, Accessories, Home Appliances, Services, Gaming, Fitness, Books, Equipment, Kids Stuff, Animals, Plants, Other

### Mobile App (artifacts/mobile)
- **Image Upload Pattern**: All images (listings + profile photos) are converted to base64 data URIs before saving — `resizeImage()` → `convertToBase64()` → store `data:image/jpeg;base64,...` in DB. Local device URIs (`file://`, `ph://`, `content://`) are never persisted. Display guards check URI prefix before rendering (fallback to gradient placeholder for invalid URIs).
- **Navigation**: 5-tab layout (Home, Search, Saved, Messages, Profile) via expo-router; Messages tab shows red unread badge
- **Unread Badge**: `_layout.tsx` polls `/api/messages/unread-count` every 15s for badge count
- **Auth**: Context-based (`context/AuthContext.tsx`), stored in AsyncStorage
- **API Base**: `constants/api.ts` uses `EXPO_PUBLIC_DOMAIN` env var
- **Screens**:
  - Home: Sticky gradient header (logo + search bar + List button), categories grid with tap-to-filter (highlights selected, filters listings inline), location-based sorting (nearest first), featured carousel, main listings grid
  - Search: Full-text search, sort chips, filter modal (category, city, condition)
  - Saved: Saved listings grid (auth required)
  - Messages: Conversations list with unread badges, swipe-left-to-archive, archived chats view (auth required)
  - Profile: User stats, menu items, auth prompt for unauthenticated users
  - Settings: Change email (with password confirmation), delete account (two-step confirmation + 60-day grace period)
  - Listing Detail: Image slider with full-screen pinch-zoom viewer, price, share button, seller card with verified badge, owner edit button
  - Edit Listing: Pre-filled form to update own listings (price, images, description, title, condition, category, city)
  - Auth: Login/Register modal with form validation + Forgot Password (3-step: email → code → new password)
  - Post: Create listing with image picker, category/condition chips, city selector (condition nullable — hidden for Jobs/Services/Other)
  - Chat: Inverted message list, real-time polling (5s), send/receive messages, image/file/location/video sharing (video recording max 15s, camera-only — no gallery upload)
  - Seller Profile: Seller info + their listings

### API Endpoints
- `POST /api/auth/register` — register with name, email, password, phone, city
- `POST /api/auth/login` — login, returns JWT + user
- `GET /api/categories` — list all categories
- `GET /api/listings` — search/filter listings (query: search, categoryId, city, condition, sort[newest/price_asc/price_desc/distance], lat, lng, radius, page)
- `GET /api/listings/:id` — single listing detail
- `POST /api/listings` — create listing (auth required)
- `PUT /api/listings/:id` — update listing (auth required, owner only)
- `DELETE /api/listings/:id` — delete listing (auth required, owner only)
- `GET /api/saved` — list saved items (auth required)
- `POST /api/saved/:listingId` — save item (auth required)
- `DELETE /api/saved/:listingId` — unsave item (auth required)
- `GET /api/messages/conversations` — list conversations (auth required)
- `GET /api/messages/:conversationId` — get messages (auth required)
- `POST /api/messages/send` — send message (auth required, supports replyToId)
- `GET /api/messages/unread-count` — total unread message count (auth required)
- `POST /api/messages/conversations/:id/archive` — archive a conversation (auth required)
- `DELETE /api/messages/conversations/:id/archive` — unarchive a conversation (auth required)
- `GET /api/users/:id` — get user profile (404 if deleted)
- `GET /api/users/me` — get authenticated user profile
- `PUT /api/users/email` — change email (auth + password required)
- `POST /api/users/delete-account` — initiate account deletion (auth + password required, 60-day grace)
- `POST /api/users/cancel-deletion` — cancel pending deletion (auth required)
- `POST /api/reports` — report a listing (auth required)
- `GET /api/notifications` — list user notifications (auth required)
- `GET /api/notifications/unread-count` — unread notification count (auth required)
- `PATCH /api/notifications/:id/read` — mark single notification read (auth required)
- `POST /api/notifications/read-all` — mark all notifications read (auth required)
- `POST /api/notifications/admin/send` — admin broadcast (auth + isAdmin required; target: all/user/city/category)
- `GET /api/reviews/seller/:sellerId` — get reviews for a seller
- `POST /api/reviews` — create a review (auth required, buyer only)
- `GET /api/reviews/can-review/:listingId/:sellerId` — check if user can review

### Performance Optimizations
- **Image compression**: `expo-image-manipulator` resizes images to max 1000px width + JPEG 0.7 quality before base64 conversion (both post.tsx and edit-listing.tsx)
- **API list optimization**: `batchFormatListings` returns only the first image per listing in list endpoints (full images returned by getListingById)
- **Database indexes**: 12 indexes on listings (is_active, created_at, category_id, city, user_id, price, composite active+created), messages (conversation_id+created_at), conversations (buyer_id, seller_id), saved_listings (user_id), notifications (user_id+created_at)
- **React Query**: staleTime 30s, gcTime 5min, retry 1, refetchOnWindowFocus disabled, refetchOnReconnect disabled
- **Optimistic updates**: Chat messages + save/unsave + mark-sold use queryClient.setQueryData for instant UI
- **Skeleton loading**: `SkeletonCard` / `SkeletonGrid` components replace spinner on home and search initial load
- **expo-image**: Built-in disk/memory caching with transitions and placeholders

## TypeScript & Composite Projects

Every package extends `tsconfig.base.json` which sets `composite: true`. The root `tsconfig.json` lists all packages as project references. This means:

- **Always typecheck from the root** — run `pnpm run typecheck` (which runs `tsc --build --emitDeclarationOnly`). This builds the full dependency graph so that cross-package imports resolve correctly. Running `tsc` inside a single package will fail if its dependencies haven't been built yet.
- **`emitDeclarationOnly`** — we only emit `.d.ts` files during typecheck; actual JS bundling is handled by esbuild/tsx/vite...etc, not `tsc`.
- **Project references** — when package A depends on package B, A's `tsconfig.json` must list B in its `references` array. `tsc --build` uses this to determine build order and skip up-to-date packages.

## Root Scripts

- `pnpm run build` — runs `typecheck` first, then recursively runs `build` in all packages that define it
- `pnpm run typecheck` — runs `tsc --build --emitDeclarationOnly` using project references

## Packages

### `artifacts/api-server` (`@workspace/api-server`)

Express 5 API server. Routes live in `src/routes/` and use `@workspace/api-zod` for request and response validation and `@workspace/db` for persistence.

- Entry: `src/index.ts` — reads `PORT`, starts Express
- App setup: `src/app.ts` — mounts CORS, JSON/urlencoded parsing, routes at `/api`
- Routes: `src/routes/index.ts` mounts sub-routers
- Depends on: `@workspace/db`, `@workspace/api-zod`
- `pnpm --filter @workspace/api-server run dev` — run the dev server
- `pnpm --filter @workspace/api-server run build` — production esbuild bundle (`dist/index.cjs`)

### `lib/db` (`@workspace/db`)

Database layer using Drizzle ORM with PostgreSQL. Exports a Drizzle client instance and schema models.

- `src/index.ts` — creates a `Pool` + Drizzle instance, exports schema
- `src/schema/index.ts` — barrel re-export of all models
- Schema tables: users, categories, listings, conversations, messages, savedListings, reports, boostedListings
- `drizzle.config.ts` — Drizzle Kit config (requires `DATABASE_URL`)
- Exports: `.` (pool, db, schema), `./schema` (schema only)

Production migrations are handled by Replit when publishing. In development, we just use `pnpm --filter @workspace/db run push`, and we fallback to `pnpm --filter @workspace/db run push-force`.

### `lib/api-spec` (`@workspace/api-spec`)

Owns the OpenAPI 3.1 spec (`openapi.yaml`) and the Orval config (`orval.config.ts`). Running codegen produces output into two sibling packages:

1. `lib/api-client-react/src/generated/` — React Query hooks + fetch client
2. `lib/api-zod/src/generated/` — Zod schemas

Run codegen: `pnpm --filter @workspace/api-spec run codegen`

### `lib/api-zod` (`@workspace/api-zod`)

Generated Zod schemas from the OpenAPI spec. Used by `api-server` for response validation.

### `lib/api-client-react` (`@workspace/api-client-react`)

Generated React Query hooks and fetch client from the OpenAPI spec.

- **All mobile screens now use React Query hooks** instead of direct `fetch` calls:
  - Home, Search, Saved, Messages: `useGetListings`, `useGetCategories`, `useGetConversations`, `useGetSavedListings`
  - Listing Detail: `useGetListingById`, `useSaveListing`, `useUnsaveListing`
  - Post: `useGetCategories`, `useCreateListing`
  - Chat: `useGetMessages` (with 5s `refetchInterval`), `useSendMessage` (with deduped optimistic updates via `useQueryClient`)
  - Seller Profile: `useGetUserById`, `useGetListings`
- `configureFetch()` must be called at app startup (in `_layout.tsx`) with `baseUrl` and `getAuthToken`
- Mutation hooks use `{ data: body }` wrapper pattern (orval convention)
- Query options use `{ query: { enabled, ... } }` nesting

### `scripts` (`@workspace/scripts`)

Utility scripts package. Each script is a `.ts` file in `src/` with a corresponding npm script in `package.json`. Run scripts via `pnpm --filter @workspace/scripts run <script>`. Scripts can import any workspace package (e.g., `@workspace/db`) by adding it as a dependency in `scripts/package.json`.
