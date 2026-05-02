/**
 * Pure helpers for the multi-step Open-a-Shop form (`app/shop/apply.tsx`).
 *
 * Lives outside the screen component so the same logic can be exercised by
 * unit tests without rendering the React Native tree. The screen imports
 * these and keeps its `useMemo` thin — see `canSubmit` / Review-step row.
 *
 * Task #238 introduced these as part of the vendor-registration overhaul:
 * the gating logic for the Submit button and the Review-step "Cert" label
 * are surface area users (and admins) actually rely on, so they get
 * dedicated tests instead of being buried inline.
 */

/**
 * Subset of the apply screen's `FormState` that the helpers actually read.
 * Keeping it as a structural type (rather than re-exporting `FormState`)
 * means tests don't have to construct UI-only fields.
 */
export interface ApplyFormShape {
  vendorFirstName: string;
  vendorLastName: string;
  vendorImageUrl: string;
  name: string;
  shopAddress: string;
  tinNumber: string;
  tinExpiresAt: string;
  tinCertUrl: string;
  tinCertFileName: string;
  agreedToTerms: boolean;
}

/**
 * Outstanding upload state. Submit must be blocked while either is busy so
 * the form doesn't post a stale `tinCertUrl` / `vendorImageUrl`.
 */
export interface ApplyUploadState {
  uploadingKind: string | null;
  uploadingDoc: boolean;
}

const TIN_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const NAME_MIN = 2;
const NAME_MAX = 80;
const ADDRESS_MIN = 4;
const TIN_NUMBER_MIN = 3;

/**
 * Mirror of the Compliance-step expiry validation. Returns `null` when the
 * date is acceptable (well-formed and strictly in the future), or a short
 * machine-distinguishable token otherwise. Exported so the screen and the
 * tests share a single source of truth.
 */
export function tinExpiryProblem(
  raw: string,
  now: Date = new Date(),
): "missing" | "format" | "invalid" | "past" | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return "missing";
  if (!TIN_DATE_RE.test(trimmed)) return "format";
  const parsed = new Date(`${trimmed}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) return "invalid";
  if (parsed.getTime() <= now.getTime()) return "past";
  return null;
}

/**
 * Decide whether the Submit button on the Review step should be enabled.
 *
 * Mirrors the logic in `apply.tsx` exactly, with one deliberate carve-out:
 * `vendorImageUrl` is **not** required. Per Task #238 the vendor head-shot
 * is encouraged but optional — the UI nudges the seller to upload one but
 * a missing photo must not block submission.
 *
 * Submit is disabled while any branding image or the TIN certificate is
 * mid-upload so the resulting POST never carries a stale URL.
 */
export function canSubmitApplyForm(
  form: ApplyFormShape,
  upload: ApplyUploadState,
  now: Date = new Date(),
): boolean {
  if (upload.uploadingKind !== null || upload.uploadingDoc) return false;

  const trimmedFirst = form.vendorFirstName.trim();
  const trimmedLast = form.vendorLastName.trim();
  if (trimmedFirst.length < 1 || trimmedLast.length < 1) return false;
  // vendorImageUrl intentionally NOT checked — see fn-doc.

  const trimmedName = form.name.trim();
  if (trimmedName.length < NAME_MIN || trimmedName.length > NAME_MAX) {
    return false;
  }

  if (form.shopAddress.trim().length < ADDRESS_MIN) return false;

  if (form.tinNumber.trim().length < TIN_NUMBER_MIN) return false;
  if (tinExpiryProblem(form.tinExpiresAt, now) !== null) return false;
  if (form.tinCertUrl.length === 0) return false;

  if (!form.agreedToTerms) return false;

  return true;
}

/**
 * Compute the Review-step "Cert" tile label. The seller should always see
 * the original filename of the certificate they uploaded so they can
 * verify they attached the right document at a glance — falling back to
 * "Uploaded certificate" if the picker did not surface a name (some
 * Android pickers don't), and a "—" placeholder for the empty state.
 */
export function getCertReviewLabel(
  form: Pick<ApplyFormShape, "tinCertUrl" | "tinCertFileName">,
): string {
  if (form.tinCertUrl.length === 0) return "—";
  const name = form.tinCertFileName.trim();
  return name.length > 0 ? name : "Uploaded certificate";
}
