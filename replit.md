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

**UI/UX Decisions (Mobile App):**
- **Theme & Branding:** Features a teal/peach-orange gradient header and supports both light and dark modes. A custom theming pattern ensures consistent color application using semantic palette tokens.
- **Navigation:** Employs a 5-tab layout (Home, Search, Saved, Messages, Profile) via `expo-router`.
- **Image Handling:** Images are converted to base64 data URIs and compressed using `expo-image-manipulator` during upload.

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
- **CI/Validation:** Automated type-checking and lockfile integrity checks are performed on every push.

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