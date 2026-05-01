import { db } from "@workspace/db";
import { shopsTable } from "@workspace/db/schema";
import { eq } from "drizzle-orm";

/**
 * Turns a free-text shop name into a URL-safe slug. Pure: no DB access, so
 * it can be unit-tested directly. Returns "shop" if the input has no
 * slug-safe characters at all (rare but defends against names like "...").
 */
export function slugifyShopName(name: string): string {
  const slug = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return slug || "shop";
}

/**
 * Returns a slug guaranteed to be unique in the `shops` table by appending
 * `-2`, `-3`, ... when the base slug is taken. Used by `POST /shops/apply`
 * so two users can submit shops with the same display name without
 * colliding on the unique-slug constraint.
 *
 * Lookups are O(N) in the worst case (where N = number of name collisions);
 * in practice the second iteration almost always wins, so the cost is
 * negligible.
 */
export async function generateUniqueShopSlug(name: string): Promise<string> {
  const base = slugifyShopName(name);
  let candidate = base;
  let suffix = 2;
  // Cap attempts so a pathological collision can't spin forever.
  for (let i = 0; i < 50; i++) {
    const [existing] = await db
      .select({ id: shopsTable.id })
      .from(shopsTable)
      .where(eq(shopsTable.slug, candidate))
      .limit(1);
    if (!existing) return candidate;
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
  // Last-resort: fall back to a timestamped slug. Not pretty, but unique.
  return `${base}-${Date.now()}`;
}
