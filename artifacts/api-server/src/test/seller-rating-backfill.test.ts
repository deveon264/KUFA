import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { eq, inArray } from "drizzle-orm";

// Pull in helpers + the lib under test through dynamic imports so that
// `setup-env.ts` has already swung DATABASE_URL over to the isolated
// `kufa_messages_test` database before `@workspace/db` is loaded.
const { db } = await import("@workspace/db");
const { reviewsTable, usersTable } = await import("@workspace/db/schema");
const { backfillAllSellerRatings } = await import("../lib/seller-rating");
const helpers = await import("./helpers");

const {
  resetMessagingTables,
  createUser,
  createListing,
  createConversation,
} = helpers;

beforeAll(() => {
  if (!process.env.DATABASE_URL?.includes("kufa_messages_test")) {
    throw new Error(
      `Test suite refused to start because DATABASE_URL is not the test database: ${process.env.DATABASE_URL}`,
    );
  }
});

beforeEach(async () => {
  await resetMessagingTables();
});

/**
 * `backfillAllSellerRatings()` is the on-call recovery hatch: when a
 * `users.rating` row drifts from the truth in `reviews` (e.g. after a
 * bad migration or a crashed write path), this helper is the only way
 * to put production back in sync without hand-writing SQL. These tests
 * lock in the contract that future schema/query changes can't quietly
 * break it.
 */
describe("backfillAllSellerRatings()", () => {
  it(
    "recomputes averages from `reviews`, nulls out sellers with no reviews, and is idempotent",
    async () => {
      // ── Arrange ──────────────────────────────────────────────────────
      // One reviewer (writes the reviews) and three sellers that cover
      // the three branches of the helper's GROUP BY:
      //   - sellerWithMany: multiple reviews → averaged + rounded
      //   - sellerWithOne:  single review    → exact value
      //   - sellerNoReviews: no reviews      → rating must become NULL
      const reviewer = await createUser("Reviewer");
      const sellerWithMany = await createUser("Seller A");
      const sellerWithOne = await createUser("Seller B");
      const sellerNoReviews = await createUser("Seller C");

      const listingA = await createListing(sellerWithMany.id);
      const listingB = await createListing(sellerWithOne.id);
      const convA = await createConversation(
        reviewer.id,
        sellerWithMany.id,
        listingA,
      );
      const convB = await createConversation(
        reviewer.id,
        sellerWithOne.id,
        listingB,
      );

      // Seller A: 4 + 5 + 3 → avg 4.0
      // Seller B: 2.5 → avg 2.5
      await db.insert(reviewsTable).values([
        {
          reviewerId: reviewer.id,
          sellerId: sellerWithMany.id,
          listingId: listingA,
          conversationId: convA,
          rating: 4,
          comment: null,
        },
        {
          reviewerId: reviewer.id,
          sellerId: sellerWithMany.id,
          listingId: listingA,
          conversationId: convA,
          rating: 5,
          comment: null,
        },
        {
          reviewerId: reviewer.id,
          sellerId: sellerWithMany.id,
          listingId: listingA,
          conversationId: convA,
          rating: 3,
          comment: null,
        },
        {
          reviewerId: reviewer.id,
          sellerId: sellerWithOne.id,
          listingId: listingB,
          conversationId: convB,
          rating: 2.5,
          comment: null,
        },
      ]);

      // Seed every seller's `users.rating` with a deliberately wrong
      // value so we can be sure the helper actually wrote — not just
      // that the values happen to look right because nothing changed.
      // Seller C (no reviews) starts non-null on purpose so the helper
      // is forced to clear it back to NULL.
      await db
        .update(usersTable)
        .set({ rating: 1 })
        .where(
          inArray(usersTable.id, [
            sellerWithMany.id,
            sellerWithOne.id,
            sellerNoReviews.id,
          ]),
        );

      // ── Act ──────────────────────────────────────────────────────────
      const updated = await backfillAllSellerRatings();

      // ── Assert (first pass) ──────────────────────────────────────────
      // Three rows should have changed: all three sellers. The reviewer
      // user starts with NULL and would end with NULL (no reviews where
      // they're the seller), so the `IS DISTINCT FROM` guard in the
      // helper's UPDATE keeps it out of the count.
      expect(updated).toBe(3);

      const ratings = await db
        .select({ id: usersTable.id, rating: usersTable.rating })
        .from(usersTable)
        .where(
          inArray(usersTable.id, [
            reviewer.id,
            sellerWithMany.id,
            sellerWithOne.id,
            sellerNoReviews.id,
          ]),
        );
      const ratingById = new Map(ratings.map((r) => [r.id, r.rating]));

      expect(ratingById.get(sellerWithMany.id)).toBeCloseTo(4.0, 2);
      expect(ratingById.get(sellerWithOne.id)).toBeCloseTo(2.5, 2);
      expect(ratingById.get(sellerNoReviews.id)).toBeNull();
      // Sanity: a non-seller user is left alone (still NULL).
      expect(ratingById.get(reviewer.id)).toBeNull();

      // ── Act + Assert (idempotency) ───────────────────────────────────
      // Running the helper again with no underlying changes must report
      // zero rows updated — that's what tells the on-call engineer the
      // recovery converged and they can stop running it.
      const updatedAgain = await backfillAllSellerRatings();
      expect(updatedAgain).toBe(0);

      // Values must obviously be unchanged after the no-op run.
      const after = await db
        .select({ id: usersTable.id, rating: usersTable.rating })
        .from(usersTable)
        .where(eq(usersTable.id, sellerWithMany.id));
      expect(after[0]?.rating).toBeCloseTo(4.0, 2);
    },
  );
});
