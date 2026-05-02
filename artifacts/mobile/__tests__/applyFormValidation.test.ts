// Pins the gating logic for the Open-a-Shop / Resubmit form (Task #238):
//
//  1. Submit stays disabled until the seller ticks the T&C checkbox, even
//     when every other field is valid. This is the user-facing guarantee
//     that vendors actively agree to the latest terms each submission —
//     not silently inheriting consent from a previous attempt.
//  2. The Review-step "Cert" row shows the original filename of the
//     certificate the seller uploaded, so a glance at Review confirms the
//     right file is attached.
//
// Both behaviours funnel through pure helpers in
// `lib/applyFormValidation.ts`, so we can exercise them without rendering
// the screen's React tree (which drags in expo-image, expo-router and
// react-native-safe-area-context).

import { describe, it, expect } from "vitest";

import {
  canSubmitApplyForm,
  getCertReviewLabel,
  tinExpiryProblem,
  type ApplyFormShape,
  type ApplyUploadState,
} from "@/lib/applyFormValidation";

const NOW = new Date("2026-05-01T12:00:00.000Z");
const FUTURE_EXPIRY = "2027-05-01"; // 365 days after NOW
const PAST_EXPIRY = "2026-04-30"; // 1 day before NOW

const validForm: ApplyFormShape = {
  vendorFirstName: "Alice",
  vendorLastName: "Mwananyemba",
  vendorImageUrl: "", // intentionally empty — vendor image is OPTIONAL
  name: "Curio Box",
  shopAddress: "5 Independence Ave, Windhoek",
  tinNumber: "TIN-77-2026",
  tinExpiresAt: FUTURE_EXPIRY,
  tinCertUrl: "/api/storage/objects/uploads/abc-123",
  tinCertFileName: "tin-cert-2026.pdf",
  agreedToTerms: true,
};

const idleUpload: ApplyUploadState = {
  uploadingKind: null,
  uploadingDoc: false,
};

describe("canSubmitApplyForm — T&C gating (Task #238)", () => {
  it("returns true when every field is valid AND the T&C checkbox is ticked", () => {
    expect(canSubmitApplyForm(validForm, idleUpload, NOW)).toBe(true);
  });

  it("returns false when the T&C checkbox is unticked, even if every other field is valid", () => {
    // The single bit flipping `agreedToTerms` from true → false must flip
    // Submit from enabled → disabled. This is the headline guarantee of
    // the Review-step T&C gate.
    const unchecked = { ...validForm, agreedToTerms: false };
    expect(canSubmitApplyForm(unchecked, idleUpload, NOW)).toBe(false);
  });

  it("treats vendor image as OPTIONAL — submit stays enabled when no head-shot was uploaded", () => {
    // Encouraged but not required, per Task #238. A regression that
    // re-introduced `vendorImageUrl.length > 0` to the gate would block
    // valid registrations.
    expect(validForm.vendorImageUrl).toBe("");
    expect(canSubmitApplyForm(validForm, idleUpload, NOW)).toBe(true);
  });

  it("blocks submission while a branding image is uploading", () => {
    expect(
      canSubmitApplyForm(validForm, { uploadingKind: "logo", uploadingDoc: false }, NOW),
    ).toBe(false);
  });

  it("blocks submission while the TIN certificate is uploading", () => {
    expect(
      canSubmitApplyForm(validForm, { uploadingKind: null, uploadingDoc: true }, NOW),
    ).toBe(false);
  });

  it("blocks submission when required vendor / shop / TIN fields are missing or invalid", () => {
    expect(
      canSubmitApplyForm({ ...validForm, vendorFirstName: "" }, idleUpload, NOW),
    ).toBe(false);
    expect(
      canSubmitApplyForm({ ...validForm, name: "x" }, idleUpload, NOW),
    ).toBe(false);
    expect(
      canSubmitApplyForm({ ...validForm, shopAddress: "abc" }, idleUpload, NOW),
    ).toBe(false);
    expect(
      canSubmitApplyForm({ ...validForm, tinCertUrl: "" }, idleUpload, NOW),
    ).toBe(false);
    expect(
      canSubmitApplyForm({ ...validForm, tinExpiresAt: PAST_EXPIRY }, idleUpload, NOW),
    ).toBe(false);
  });
});

describe("getCertReviewLabel — Cert preview shows uploaded filename (Task #238)", () => {
  it("returns the original filename when a certificate has been uploaded", () => {
    // The seller should be able to glance at the Review step and confirm
    // the exact file they attached. Showing only "Uploaded" would hide
    // the case where the wrong file was picked.
    const label = getCertReviewLabel({
      tinCertUrl: "/api/storage/objects/uploads/abc-123",
      tinCertFileName: "tin-cert-2026.pdf",
    });
    expect(label).toBe("tin-cert-2026.pdf");
  });

  it("falls back to 'Uploaded certificate' when the picker did not surface a filename", () => {
    const label = getCertReviewLabel({
      tinCertUrl: "/api/storage/objects/uploads/abc-123",
      tinCertFileName: "",
    });
    expect(label).toBe("Uploaded certificate");
  });

  it("returns '—' when no certificate has been uploaded yet", () => {
    const label = getCertReviewLabel({ tinCertUrl: "", tinCertFileName: "" });
    expect(label).toBe("—");
  });
});

describe("tinExpiryProblem", () => {
  it("returns null when the date is well-formed and strictly in the future", () => {
    expect(tinExpiryProblem(FUTURE_EXPIRY, NOW)).toBeNull();
  });

  it("flags a past date with 'past'", () => {
    expect(tinExpiryProblem(PAST_EXPIRY, NOW)).toBe("past");
  });

  it("flags a missing date with 'missing'", () => {
    expect(tinExpiryProblem("   ", NOW)).toBe("missing");
  });

  it("flags a malformed date with 'format'", () => {
    expect(tinExpiryProblem("01/05/2027", NOW)).toBe("format");
  });
});
