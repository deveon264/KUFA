export const LAUNCH_FREE_SHOP_LIMIT = 6;
export const LAUNCH_FREE_DURATION_DAYS = 90;

/**
 * Phase 5 — boost duration. Both shop boosts (`shop_boosts`) and product
 * boosts (`shop_product_boosts`) run for 7 days from when they're granted.
 * This is the canonical window length used by the (future) purchase flow,
 * the admin tools, and any QA seeding helper that needs to stamp a boost
 * window without re-deriving the math.
 */
export const BOOST_DURATION_DAYS = 7;
