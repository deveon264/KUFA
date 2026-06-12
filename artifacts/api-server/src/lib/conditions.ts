import { CreateListingBody } from "@workspace/api-zod";

/**
 * Single source of truth for the `condition` enum used across the API.
 *
 * The values are derived from the generated zod schema for
 * `CreateListingBody.condition`, which itself is generated from
 * `lib/api-spec/openapi.yaml`. That keeps the spec, the generated zod, and
 * the runtime guards in lockstep — adding or removing a value in the spec
 * automatically propagates here on the next codegen run, so the listings
 * and shop-products routes can never drift apart again.
 */
export const ALLOWED_CONDITIONS =
  CreateListingBody.shape.condition.unwrap().options;

export type AllowedCondition = (typeof ALLOWED_CONDITIONS)[number];

const ALLOWED_CONDITIONS_SET: ReadonlySet<string> = new Set<string>(
  ALLOWED_CONDITIONS,
);

/**
 * Returns true if `value` is one of the documented condition strings.
 * Use this for query-parameter style guards where the caller wants to
 * decide on its own response shape.
 */
export function isAllowedCondition(value: unknown): value is AllowedCondition {
  return typeof value === "string" && ALLOWED_CONDITIONS_SET.has(value);
}

/**
 * The standard 400 error message: "condition must be one of new, good, ...".
 * Both routes return the same wording so clients (and our tests) can match
 * a single string.
 */
export function conditionErrorMessage(): string {
  return `condition must be one of ${ALLOWED_CONDITIONS.join(", ")}`;
}

/**
 * Sentinel returned by {@link validateConditionInput} when the caller passed
 * a value that is neither absent, blank/null, nor one of the allowed
 * strings. Routes translate this into a 400 with {@link conditionErrorMessage}.
 */
export const INVALID_CONDITION = "__INVALID__" as const;

/**
 * Normalises an inbound `condition` field for the listings/shop-products
 * write paths.
 *
 *   - `undefined`         → `undefined`  (caller should leave the column untouched)
 *   - `null` or `""`      → `null`       (caller should clear the column)
 *   - one of ALLOWED_     → that string
 *   - anything else       → `INVALID_CONDITION` sentinel; caller responds 400
 */
export function validateConditionInput(
  value: unknown,
): AllowedCondition | null | undefined | typeof INVALID_CONDITION {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  if (!isAllowedCondition(value)) return INVALID_CONDITION;
  return value;
}
