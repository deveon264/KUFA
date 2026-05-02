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

**UI/UX Decisions (Mobile App - KUFA Marketplace):**
- **Theme & Branding:** Teal/peach-orange gradient header. Supports both light and dark modes with distinct color palettes, theme toggling, and consistent color application via `useColors()` and `createStyles()`.
- **Navigation:** 5-tab layout (Home, Search, Saved, Messages, Profile) using `expo-router`.
- **Image Handling:** Images are uploaded via multipart form to the API server, streamed to Replit Object Storage, and served via a generated URL. Local images are compressed with `expo-image-manipulator` before upload.

**Technical Implementations & Feature Specifications:**
- **API Server (`artifacts/api-server`):** Built with Express 5 and TypeScript. Uses JWT for authentication, PostgreSQL with Drizzle ORM. Features include user management, listing management, saved listings, messages/conversations, reports, reviews, notifications, password reset, and user blocking/reporting. Performance is optimized with co-operative yielding to the event loop for bulk notification fan-outs to prevent API starvation.
- **Mobile App (`artifacts/mobile`):** Built with Expo (React Native). Uses context-based authentication with state in `AsyncStorage`. API communication is handled via generated React Query hooks. Key screens include Home, Search, Saved, Messages (with real-time updates and unread badges), Profile, Settings, Listing Detail, Edit Listing, Auth, Post, Chat (with multimedia sharing), and Seller Profile. Utilizes Expo Push notifications with user-configurable "quiet hours."
- **API Codegen (`lib/api-spec`):** Orval generates API clients and Zod schemas from an OpenAPI specification, ensuring consistency and type safety. `orval.config.ts` pins `override.query.version: 5` for `api-client-react` output.
- **Image Uploads / Object Storage (`artifacts/api-server`):** Multipart upload buffers are streamed directly to Replit Object Storage (GCS), returning an absolute URL. `GET /api/storage/objects/*` streams objects from GCS with long `Cache-Control`.
- **Shops Foundation (`lib/db/src/schema/shops.ts`):** Implements data models and route scaffolding for a Shops feature (Phase 1), including `shops`, `shop_products`, `shop_boosts`, and `shop_product_boosts` tables. Shop products are separate from existing listings. A launch promotion logic ("first 6 approved shops are free") is encoded at the model layer. API stubs are intentionally inert for future development.
- **Shops Phase 3 — Owner-Scoped Product Catalog:** Live owner-scoped CRUD operations on `shop_products`, including image uploads. Endpoints enforce uniform approval gating for shops. `shopId` query parameter on `GET /api/shop-products` allows filtering by owner's shop. Shop products are strictly isolated from marketplace listings. Mobile UI includes a "Products" dashboard, `manage-products.tsx`, `add-shop-product.tsx`, and `edit-shop-product.tsx` screens.
- **Shops Phase 4 — Public Discovery Surface:** Introduces public read endpoints for shops and shop products, including paginated directories, shop details, storefront catalogs, and promoted products. Visibility rules ensure only approved shops and active products are public. Distance sorting for shops is implemented client-side with a soft cap. Mobile UI adds "Featured Shops" and "Promoted Products" carousels, and new screens for shops directory, shop details, and shop product details. Contact is via `contactPhone`, not chat.

**System Design Choices:**
- **Monorepo:** Simplifies code sharing and dependency management.
- **TypeScript:** Ensures type safety across the codebase.
- **Performance Optimizations:** Includes image compression, optimized API responses, extensive database indexing, React Query for efficient data fetching, skeleton loading, and `expo-image` for caching.
- **Database Schema:** Comprehensive schema covering users, listings, messages, notifications, and more, including soft-delete for users.
- **Canonical Categories:** Managed via `lib/db/src/canonical-categories.ts` for consistent ordering.
- **TypeScript Composite Projects:** Leverages `composite: true` and project references for efficient type checking.
- **CI/Validation:** Automated type-checking, lockfile integrity checks, and schema drift detection are performed on every push.

# External Dependencies

- **Node.js:** v24
- **Package Manager:** pnpm
- **TypeScript:** v5.9
- **API Framework:** Express 5
- **Database:** PostgreSQL
- **ORM:** Drizzle ORM
- **Mobile Framework:** Expo (React Native)
- **Validation:** Zod (`zod/v4`), `drizzle-zod`
- **API Codegen:** Orval
- **Authentication Libraries:** `bcryptjs`, `jsonwebtoken`
- **Image Manipulation (Mobile):** `expo-image-manipulator`, `expo-image`
- **Navigation (Mobile):** `expo-router`
- **State Management/API Client (Mobile):** React Query