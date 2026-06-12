---
name: recommendation scheduler testing
description: How to drive sendRecommendations() to a deterministic single-listing notification in tests.
---

`sendRecommendations()` (api-server notification-scheduler) picks the single-listing
vs batched-summary body purely by **how many listings in the user's interested
categories were created inside the 6-hour window** (and are active, and not owned
by the recipient).

**Rule:** to assert the single-listing body (the one that conditionally shows
`for N$<price>` vs omits price for null), the saved "interest" seed listing must be
aged **outside the 6h window** (set `createdAt` to e.g. 8h ago) so only the one
fresh listing matches. Otherwise the seed also counts as new → 2 matches → the
generic "N new listings you might like" summary fires and the price assertion fails.

**Why:** I assumed the saved seed wouldn't be counted as a recommendable listing; it
is, because the query just filters by category + window + active + `userId !== recipient`.

**How to apply:** any test exercising the single-listing recommendation branch must
control listing `createdAt` timestamps, not just category membership. The candidate
gate also requires a real `push_tokens` row for the recipient (getUserIdsWithPushTokens
is DB-backed); stub `sendPushesForNotifications` to avoid real push delivery.
