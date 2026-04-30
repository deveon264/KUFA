# Overview

The KUFA Marketplace App is a pnpm workspace monorepo using TypeScript, designed to be a Namibian buy/sell/services mobile marketplace. Modeled after successful platforms like OLX and Facebook Marketplace, it aims to provide a robust and user-friendly experience for connecting buyers and sellers. The project encompasses an Express 5 API server, a mobile application built with Expo (React Native), and shared libraries.

**Business Vision & Market Potential:**
KUFA targets the Namibian market, offering a localized solution for online classifieds and services. The platform seeks to capture market share by providing a tailored user experience, focusing on local commerce, and implementing features common in leading marketplace apps.

**Key Capabilities:**
- User authentication (registration, login, password reset).
- Comprehensive listing management (create, read, update, delete, search, filter, mark as sold).
- Secure messaging and conversation system.
- Saved listings and personalized recommendations.
- User and listing reporting mechanisms.
- Account management including soft-delete functionality.
- Mobile-first design with a consistent theme and branding.

# User Preferences

I want iterative development.
Ask before making major changes.
I prefer detailed explanations.
Do not make changes to the folder `Z`.
Do not make changes to the file `Y`.

# System Architecture

The project is structured as a pnpm workspace monorepo, facilitating shared code and dependency management across packages.

**Monorepo Structure:**
- `artifacts/`: Contains deployable applications (`api-server`, `mobile`).
- `lib/`: Houses shared libraries (`api-spec`, `api-client-react`, `api-zod`, `db`).
- `scripts/`: Utility scripts.

**React Type Resolution:**
- `pnpm-workspace.yaml` pins `@types/react` and `@types/react-dom` via `overrides` so only one version (`^19.2.0`) resolves across the workspace; without this dedupe, expo's older transitive `@types/react@19.1.x` and the workspace's `^19.2.0` produce TS2322 "Two different types with this name exist" errors in mockup-sandbox UI components (calendar.tsx, spinner.tsx).
- `.npmrc` uses `public-hoist-pattern[]=@types/react` and `public-hoist-pattern[]=@types/react-dom` to make those type packages reachable from third-party libraries (e.g. `input-otp`, `recharts`) that import `react` types in their bundled `.d.ts` but don't declare `@types/react` as a peer/dep. Without this hoist, TypeScript fails to resolve `React.Context<RenderProps>` / `PureComponent` in those packages and falls back to `unknown`, breaking mockup-sandbox typecheck (input-otp.tsx, chart.tsx).

**API Server Testing (`artifacts/api-server`):**
- `pnpm --filter @workspace/api-server run test` runs the vitest suite against an isolated `kufa_messages_test` PostgreSQL database that the global setup provisions (drop + create + `drizzle-kit push --force`) and tears down per run, so tests never touch the dev DB. The setup file points `DATABASE_URL` at the test DB before any module-load-time db connection is opened, and a sanity check inside `messages.test.ts` refuses to start if the URL ever falls back to the dev one. The realtime + push modules are mocked so `publishToUser` / `publishToUsers` calls can be asserted without spinning up a WebSocket server. The `api-server-test` validation workflow runs this on every validation run.

**API Codegen (`lib/api-spec`):**
- `pnpm --filter @workspace/api-spec run codegen` runs orval (pinned to exact `8.5.3` for reproducibility), then `tsc -b ../api-client-react --force` to refresh `lib/api-client-react/dist/*.d.ts`. The `.d.ts` rebuild is required because consumers (e.g. `artifacts/mobile`) read the typed surface via TS project references; if it is skipped, callers see stale, un-`Partial<>`'d signatures even though `src/generated/api.ts` has been refreshed.
- `orval.config.ts` pins `override.query.version: 5` for the `api-client-react` output; without it, orval inspects `lib/api-spec/package.json`, finds no `@tanstack/react-query` dep, and silently emits v4-style signatures (`UseQueryOptions` instead of `Partial<UseQueryOptions>`), which breaks every `useGet*` callsite in `artifacts/mobile`.
- A `codegen-stable` validation runs codegen and `git diff --exit-code -- lib/api-client-react/src/generated lib/api-zod/src/generated` to catch drift; commit regenerated files together so the check passes against `HEAD`.

**UI/UX Decisions (Mobile App - KUFA Marketplace):**
- **Theme & Branding:**
    - Teal/peach-orange gradient header (`["#4A9FA0", "#E8A76F"]`).
    - Supports both light and dark modes with distinct color palettes.
    - Theme toggling is available in the Profile screen and persisted via `AsyncStorage`.
    - A custom theming pattern using `useColors()` hook and `createStyles()` function ensures consistent color application.
    - All background/surface/border colors use semantic palette tokens; specific semantic colors (e.g., star gold, error red) are fixed across themes.
- **Navigation:** 5-tab layout (Home, Search, Saved, Messages, Profile) using `expo-router`.
- **Image Handling:** Images are converted to base64 data URIs before storage, ensuring cross-platform compatibility and preventing local device URI persistence. Image compression is applied during upload using `expo-image-manipulator`.

**Technical Implementations & Feature Specifications:**

**API Server (`artifacts/api-server`):**
- Built with Express 5, using TypeScript.
- **Authentication:** JWT-based using `bcryptjs` and `jsonwebtoken`. Middleware handles JWT verification.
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
- **Authentication:** Context-based (`AuthContext.tsx`) with state stored in `AsyncStorage`.
- **API Communication:** Utilizes generated React Query hooks (`@workspace/api-client-react`) for all API interactions.
- **Screens:**
    - **Home:** Sticky gradient header, category grid, location-based sorting, featured carousel, main listings.
    - **Search:** Full-text search, sort chips, filter modal.
    - **Saved:** Grid of saved listings.
    - **Messages:** Conversation list with unread badges, swipe-right-to-pin, swipe-left-to-delete (soft-delete with 60-day retention), deleted chats screen with info banner. Tab-bar Messages icon uses generated `useGetUnreadCount` React Query hook (60s refetch fallback + AppState focus refetch). Conversation rows clear their unread badge optimistically on tap (also decrements the cached unread total). Chat screen invalidates unread-count + conversations cache once after first load and again on blur, so badges clear instantly when leaving a chat. Pinned chats sort to top.
    - **Persisted last-read pointer:** Per-(conversation, participant) read state lives in the `conversation_reads` table (`lib/db/src/schema/messages.ts`). `GET /messages/:conversationId` upserts the reader's pointer to the highest message id from the other party (taking `GREATEST` of existing + candidate so it never rolls backwards) and broadcasts a `message:read` WebSocket event only when the pointer actually advances. `GET /messages/conversations` returns `lastReadMessageId` (mine) and `otherLastReadMessageId` (theirs), and computes `unreadCount` as `count(messages where senderId = otherUser AND id > myLastReadId)`. `GET /messages/unread-count` uses the same pointer. The mobile `RealtimeProvider` (`artifacts/mobile/context/RealtimeContext.tsx`) seeds `lastReadByConversation` from `Conversation.otherLastReadMessageId` on cold start so the 'Seen' tick on outgoing messages is correct without waiting for a fresh `message:read` WebSocket event. The legacy per-message `messages.is_read` column has been dropped — Seen state is sourced exclusively from the pointer.
    - **Profile:** User stats, menu items, authentication prompt for guests.
    - **Settings:** Email change, account deletion.
    - **Listing Detail:** Image slider, seller info, owner edit options.
    - **Edit Listing:** Pre-filled form for updating owned listings.
    - **Auth:** Login/Register modal, 3-step Forgot Password.
    - **Post:** Create listing with image picker, category/condition selection.
    - **Chat:** Inverted message list, send/receive text, image/file/location/video (15s camera-only) sharing. Live updates arrive over a WebSocket channel (`/api/messages/ws`) wired up in `RealtimeProvider` (`artifacts/mobile/context/RealtimeContext.tsx`), which invalidates the relevant React Query keys on each `message:new` / `conversation:updated` event. The 60s `refetchInterval` is a fallback only.
    - **Push Notifications (Expo):** When a chat message is sent and the receiver has no live WebSocket connection (`hasActiveSocket()` in `lib/realtime.ts` returns false), `broadcastNewMessage` also fires an Expo Push notification via `lib/push.ts`. Tokens are stored in the `push_tokens` table and registered/unregistered via `POST /api/push-tokens` and `DELETE /api/push-tokens`. The mobile app obtains a token after login (`AuthContext` effect), persists it in `AsyncStorage` under `kufa_push_token`, and unregisters on logout. Tapping a notification deep-links to `/chat/[id]` via the listener in `components/PushNotificationHandler.tsx`. Tokens that Expo reports as `DeviceNotRegistered` / `InvalidCredentials` / `MismatchSenderId` are deleted from the DB. Only works on physical devices in dev/standalone builds, not in plain Expo Go on iOS.
    - **Quiet Hours:** Per-user push suppression window stored in `notification_quiet_hours` (`enabled`, `startMinute` 0..1439, `endMinute` 0..1439, `timezone` IANA string). Configured via `PUT /api/notification-preferences/quiet-hours` and returned alongside per-device category prefs from `GET /api/notification-preferences`. Evaluated by `isInQuietHoursWindow` in `artifacts/api-server/src/lib/notification-preferences.ts` using `Intl.DateTimeFormat` to convert "now" into the user's local minute-of-day; supports wrap-past-midnight ranges (start > end). `filterTokensAllowingPush` drops every device whose owning user is currently in quiet hours, but only for *mutable* categories — system/account category early-outs and is unaffected. In-app notification rows are still inserted during quiet hours so unread badges and the notifications list stay accurate; only the OS-level Expo push is silenced. The mobile UI in `app/notification-preferences.tsx` exposes a Switch + two `TimePickerModal`s (5-minute granularity, no extra deps) and auto-detects the device's IANA timezone via `Intl.DateTimeFormat().resolvedOptions().timeZone` whenever the user enables the window.
    - **Seller Profile:** Seller information and their listings.

**System Design Choices:**
- **Monorepo Approach:** Simplifies code sharing and dependency management between the API and mobile app.
- **TypeScript:** Ensures type safety across the entire codebase.
- **API Codegen:** Orval is used to generate API clients and Zod schemas from an OpenAPI specification, promoting consistency and reducing manual errors.
- **Performance Optimizations:**
    - Image compression for uploads.
    - Optimized API list responses (batchFormatListings).
    - Extensive database indexing for common query patterns.
    - React Query with stale-time, garbage collection, and disabled refetching on window focus/reconnect.
    - Optimistic updates for improved UI responsiveness in chat, save/unsave, and mark-sold features.
    - Skeleton loading components for a better perceived loading experience.
    - `expo-image` for efficient image caching.
- **Database Schema:** Includes tables for users (with soft-delete), categories, listings, conversations, messages, saved_listings, reports, boosted_listings, reviews, notifications, password_reset_codes, user_reports, and blocked_users.
- **Canonical Categories:** The single source of truth for the category list and home-page display order is `lib/db/src/canonical-categories.ts` (`CANONICAL_CATEGORIES`). The seeder (`artifacts/api-server/src/seed-categories.ts`) inserts/updates these by name and writes their array index into `categories.display_order`. The `GET /api/categories` endpoint orders by `display_order` then name, so the mobile home page renders categories in the correct order without any hardcoded list. Non-canonical categories default to `display_order = 9999` and appear last.
- **TypeScript Composite Projects:** Leverages `composite: true` and project references for efficient type checking and dependency graph management across packages.
- **CI/Validation:** A `typecheck` validation runs `pnpm run typecheck` on every push, type-checking the shared libs (`tsc --build`) and every artifact + scripts, and failing the build on any TypeScript error. A sibling `lockfile-check` validation runs `pnpm --filter @workspace/scripts run check-react-types-dedup`, which parses `pnpm-lock.yaml` and fails if more than one resolved version of `@types/react` or `@types/react-dom` appears (catches regressions if a future dependency upgrade reintroduces a duplicate or breaks the workspace `overrides` / `public-hoist-pattern` dedupe).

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
- **Build Tool:** esbuild
- **Authentication Libraries:** `bcryptjs`, `jsonwebtoken`
- **Rich Link Sharing:** Open Graph meta tags served at `/listing/:id` + image endpoint at `/api/listings/:id/og-image` (requires `EXPO_PUBLIC_DOMAIN` to be set for URL sharing; when deployed, WhatsApp/iMessage show rich previews with listing image, title, price, and KUFA branding)
- **Image Manipulation (Mobile):** `expo-image-manipulator`, `expo-image`
- **Navigation (Mobile):** `expo-router`
- **State Management/API Client (Mobile):** React Query