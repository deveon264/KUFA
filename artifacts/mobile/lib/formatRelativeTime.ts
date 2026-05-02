/**
 * Format an ISO timestamp as a short, human-friendly relative time
 * ("just now", "5 min ago", "3 days ago", "Mar 14, 2024"). Used in the
 * admin shop review queue and detail screens so reviewers can quickly
 * see how stale a pending application is.
 *
 * Returns the literal string "—" for missing / unparseable input so
 * callers can drop the result straight into a list row without an
 * extra null check.
 */
export function formatRelativeTime(
  iso: string | null | undefined,
  now: Date = new Date(),
): string {
  if (!iso) return "—";
  const ts = new Date(iso);
  if (Number.isNaN(ts.getTime())) return "—";

  const diffMs = now.getTime() - ts.getTime();
  const diffSec = Math.round(diffMs / 1000);
  if (diffSec < 30) return "just now";

  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin} min ago`;

  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr} hr ago`;

  const diffDay = Math.round(diffHr / 24);
  if (diffDay < 7) return `${diffDay} day${diffDay === 1 ? "" : "s"} ago`;

  return ts.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

/**
 * Format an ISO timestamp as a fixed absolute date+time. Used on the
 * detail review screen where the precise submission/approval moment
 * matters. Returns the empty string for missing input so callers can
 * use ?? "—" patterns without double fallbacks.
 */
export function formatAbsoluteDateTime(
  iso: string | null | undefined,
): string {
  if (!iso) return "";
  const ts = new Date(iso);
  if (Number.isNaN(ts.getTime())) return "";
  return ts.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/**
 * Format an ISO date (no time) as a short absolute date — e.g. for
 * the TIN expiry row on the admin review screen.
 */
export function formatAbsoluteDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const ts = new Date(iso);
  if (Number.isNaN(ts.getTime())) return "";
  return ts.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}
