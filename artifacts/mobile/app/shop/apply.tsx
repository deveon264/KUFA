import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Image } from "expo-image";
import { Feather } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { router, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  useUploadShopImage,
  useUploadShopDocument,
} from "@workspace/api-client-react";

import type { ColorPalette } from "@/constants/colors";
import { useAuth } from "@/context/AuthContext";
import { useColors } from "@/context/ThemeContext";
import { useShop } from "@/context/ShopContext";
import { resolveImageUri } from "@/lib/imageUrl";
import { pickShopBrandingAsset } from "@/lib/pickShopBrandingAsset";
import { pickShopDocumentAsset } from "@/lib/pickShopDocumentAsset";
import {
  canSubmitApplyForm,
  getCertReviewLabel,
} from "@/lib/applyFormValidation";
import {
  clearShopApplyDraft,
  loadShopApplyDraft,
  saveShopApplyDraft,
} from "@/lib/shopApplyDraft";

const STEPS = ["Vendor", "Shop", "Branding", "Compliance", "Review"] as const;

type Step = (typeof STEPS)[number];

interface FormState {
  // Vendor identity (Task #238)
  vendorFirstName: string;
  vendorLastName: string;
  vendorImageUrl: string;
  // Shop basics
  name: string;
  bio: string;
  shopAddress: string;
  city: string;
  // Branding
  logoUrl: string;
  bannerUrl: string;
  // TIN compliance (Task #238)
  tinNumber: string;
  /** YYYY-MM-DD as the user types it. Coerced to ISO at submit time. */
  tinExpiresAt: string;
  tinCertUrl: string;
  tinCertMime: string;
  /** Picker hands back the original filename so the seller can verify the right cert is attached. */
  tinCertFileName: string;
  // T&C acceptance — re-affirmed on every submit
  agreedToTerms: boolean;
}

type ImageKind = "logo" | "banner" | "vendor";

const TIN_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Multi-step vendor registration. Used both for the initial application
 * (no shop yet) and to edit a `pending` or `rejected` shop. The mode is
 * inferred from the current shop in `ShopContext`, not from a route param,
 * so deep-linking to /shop/apply always Just Works regardless of state.
 *
 * Task #238 expanded this from 4 steps to 5: Vendor identity (first/last
 * name + headshot) → Shop basics + address → Branding → TIN compliance
 * → Review (with explicit T&C tick gating Submit).
 */
export default function ShopApplyScreen() {
  const colors = useColors();
  const styles = createStyles(colors);
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{
    resubmit?: string;
    fresh?: string;
    shopId?: string;
  }>();

  const { user } = useAuth();
  const { shop, apply, update, setTargetShopId } = useShop();

  // Task #264 — when status.tsx hands us a pinned shop id (admin
  // editing storefront A while owning multiple), scope ShopContext to
  // that shop so the PATCH flowing out of `update()` rewrites THAT
  // storefront, not the owner's most recently created one. ?fresh=1
  // never carries a shopId because that path POSTs a new shop.
  const targetShopIdParam = React.useMemo(() => {
    if (typeof params.shopId !== "string") return null;
    const n = Number(params.shopId);
    return Number.isInteger(n) && n > 0 ? n : null;
  }, [params.shopId]);
  React.useEffect(() => {
    setTargetShopId(targetShopIdParam);
    // Clear the pin on unmount so leaving the Manage flow restores the
    // default "latest owned shop" behaviour everywhere else. See
    // dashboard.tsx for the full rationale.
    return () => setTargetShopId(null);
  }, [targetShopIdParam, setTargetShopId]);
  // Task #256 — admins can own multiple shops. When the profile screen
  // routes here with ?fresh=1 we ignore the existing shop entirely and
  // run the screen as a brand-new application (blank form, POST instead
  // of PATCH, no rejection-reason banner). Without this, an admin whose
  // current shop is `pending` / `rejected` would silently overwrite that
  // shop instead of creating a second one.
  const isFresh = params.fresh === "1";
  const isEdit =
    !isFresh && (shop?.status === "pending" || shop?.status === "rejected");
  const isResubmit = !isFresh && shop?.status === "rejected";
  const rejectionReason = isResubmit ? shop?.rejectionReason ?? null : null;

  const [form, setForm] = useState<FormState>(() =>
    formStateFromShop(isFresh ? null : shop ?? null),
  );
  const [stepIdx, setStepIdx] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  // Per-slot upload state so the spinner only blocks the tile being
  // uploaded — picking a banner while a logo is mid-upload is fine.
  const [uploadingKind, setUploadingKind] = useState<ImageKind | null>(null);
  const [uploadingDoc, setUploadingDoc] = useState(false);

  const uploadImageMutation = useUploadShopImage();
  const uploadDocMutation = useUploadShopDocument();

  // Edit-mode hydration: ShopContext loads `shop` asynchronously, so the
  // initial useState above can run with `shop === undefined` and leave the
  // form blank. Once the shop arrives, copy its values in — but only once,
  // and only if the user hasn't started editing. Without this, a deep-link
  // to /shop/apply while the cache is still hydrating could submit empty
  // strings, silently wiping the existing shop record.
  const hydratedRef = useRef(false);
  useEffect(() => {
    if (hydratedRef.current) return;
    if (isFresh) return;
    if (!shop) return;
    setForm(formStateFromShop(shop));
    hydratedRef.current = true;
  }, [shop, isFresh]);

  // Task #257 — auto-save the in-progress wizard so a back-out / app
  // switch / kill no longer wipes typed input. We only persist on the
  // "new application" path (?fresh=1, or no server shop yet). Edit-mode
  // for a pending/rejected shop already hydrates from the server record
  // and shouldn't be shadowed by a stale local draft.
  const isDraftMode = isFresh || shop === null;
  const draftHydratedRef = useRef(false);
  useEffect(() => {
    if (draftHydratedRef.current) return;
    if (!user?.id) return;
    // Wait until ShopContext has settled (undefined = unknown). Once it's
    // either the shop record or `null`, we know which mode we're in.
    if (shop === undefined) return;
    if (!isDraftMode) {
      // We're editing an existing pending/rejected/approved shop. Any
      // stale local draft from a previous "fresh" attempt would shadow
      // the server record on a future fresh-mode visit, so wipe it now.
      void clearShopApplyDraft(user.id);
      draftHydratedRef.current = true;
      return;
    }
    let cancelled = false;
    (async () => {
      const draft = await loadShopApplyDraft(user.id);
      if (cancelled) return;
      if (draft) {
        setForm((prev) => ({ ...prev, ...(draft.form as Partial<FormState>) }));
        const safeStep = Math.min(
          Math.max(0, Math.floor(draft.stepIdx)),
          STEPS.length - 1,
        );
        setStepIdx(safeStep);
      }
      draftHydratedRef.current = true;
    })();
    return () => {
      cancelled = true;
    };
  }, [user?.id, shop, isDraftMode]);

  // Persist the draft on every form / step change (debounced) once we've
  // finished hydrating. Skipping the pre-hydration window prevents the
  // initial blank form from clobbering the saved draft.
  useEffect(() => {
    if (!draftHydratedRef.current) return;
    if (!user?.id) return;
    if (!isDraftMode) return;
    const userId = user.id;
    const handle = setTimeout(() => {
      void saveShopApplyDraft(userId, {
        form: form as unknown as Record<string, unknown>,
        stepIdx,
      });
    }, 300);
    return () => clearTimeout(handle);
  }, [form, stepIdx, user?.id, isDraftMode]);

  const step: Step = STEPS[stepIdx];

  // ─── Per-step validation ────────────────────────────────────────────────
  const trimmedFirst = form.vendorFirstName.trim();
  const trimmedLast = form.vendorLastName.trim();
  const trimmedName = form.name.trim();
  const trimmedAddress = form.shopAddress.trim();
  const trimmedTin = form.tinNumber.trim();

  const nameError = useMemo(() => {
    if (trimmedName.length < 2) return "Shop name must be at least 2 characters";
    if (trimmedName.length > 80) return "Shop name must be at most 80 characters";
    return null;
  }, [trimmedName]);

  const tinExpiryError = useMemo(() => {
    const raw = form.tinExpiresAt.trim();
    if (raw.length === 0) return "Required";
    if (!TIN_DATE_RE.test(raw)) return "Use the format YYYY-MM-DD";
    const parsed = new Date(`${raw}T00:00:00.000Z`);
    if (Number.isNaN(parsed.getTime())) return "That's not a real date";
    if (parsed.getTime() <= Date.now()) return "Expiry must be in the future";
    return null;
  }, [form.tinExpiresAt]);

  const stepValid = useMemo(() => {
    switch (step) {
      case "Vendor":
        // Vendor head-shot is OPTIONAL (encouraged but not required) per
        // Task #238 — the seller can advance past this step without one.
        return trimmedFirst.length >= 1 && trimmedLast.length >= 1;
      case "Shop":
        return !nameError && trimmedAddress.length >= 4;
      case "Branding":
        return uploadingKind === null;
      case "Compliance":
        return (
          trimmedTin.length >= 3 &&
          tinExpiryError === null &&
          form.tinCertUrl.length > 0 &&
          !uploadingDoc
        );
      case "Review":
        // Submit is gated separately by `canSubmit` below — Continue is
        // not used on the last step.
        return true;
    }
  }, [
    step,
    trimmedFirst,
    trimmedLast,
    nameError,
    trimmedAddress,
    uploadingKind,
    trimmedTin,
    tinExpiryError,
    form.tinCertUrl,
    uploadingDoc,
  ]);

  // Submit on the Review step requires every earlier-step rule (re-checked
  // in case the user back-navigated and emptied a field) and the explicit
  // T&C tick. The gating logic lives in `applyFormValidation` so it can be
  // unit-tested end-to-end without rendering this whole screen.
  const canSubmit = useMemo(
    () =>
      canSubmitApplyForm(form, {
        uploadingKind,
        uploadingDoc,
      }),
    [form, uploadingKind, uploadingDoc],
  );

  // ─── Image upload (vendor / logo / banner) ──────────────────────────────
  // Build a multipart-friendly Blob from a local image URI. Mirrors the
  // helper used by add-shop-product.tsx: data: URIs get a real Blob (web),
  // file:// / content:// URIs get the RN-style {uri,name,type} stub that
  // fetch + FormData know how to upload natively.
  const buildImagePart = async (uri: string): Promise<Blob> => {
    if (uri.startsWith("data:")) {
      const response = await fetch(uri);
      return await response.blob();
    }
    return {
      uri,
      name: "shop-image.jpg",
      type: "image/jpeg",
    } as unknown as Blob;
  };

  const pickImage = async (kind: ImageKind) => {
    if (uploadingKind !== null) return;
    const asset = await pickShopBrandingAsset(kind);
    if (!asset) return;

    setUploadingKind(kind);
    try {
      const blob = await buildImagePart(asset.uri);
      const uploaded = await uploadImageMutation.mutateAsync({
        data: {
          image: blob,
          fileName: `shop_${kind}_${Date.now()}.jpg`,
        },
      });
      setForm((prev) => ({
        ...prev,
        ...(kind === "logo"
          ? { logoUrl: uploaded.url }
          : kind === "banner"
            ? { bannerUrl: uploaded.url }
            : { vendorImageUrl: uploaded.url }),
      }));
    } catch (e: unknown) {
      const msg =
        e instanceof Error && e.message ? e.message : "Failed to upload image";
      Alert.alert("Upload failed", msg);
    } finally {
      setUploadingKind(null);
    }
  };

  const removeImage = (kind: ImageKind) => {
    setForm((prev) => ({
      ...prev,
      ...(kind === "logo"
        ? { logoUrl: "" }
        : kind === "banner"
          ? { bannerUrl: "" }
          : { vendorImageUrl: "" }),
    }));
  };

  // ─── Document upload (TIN compliance certificate) ───────────────────────
  const buildDocPart = async (
    uri: string,
    mimeType: string | null,
    fileName: string,
  ): Promise<Blob> => {
    if (uri.startsWith("data:")) {
      const response = await fetch(uri);
      return await response.blob();
    }
    return {
      uri,
      name: fileName,
      type: mimeType ?? "application/octet-stream",
    } as unknown as Blob;
  };

  const pickDocument = async () => {
    if (uploadingDoc) return;
    const asset = await pickShopDocumentAsset();
    if (!asset) return;

    setUploadingDoc(true);
    try {
      const blob = await buildDocPart(asset.uri, asset.mimeType, asset.name);
      // OpenAPI declares the multipart field as `file` (see
      // `UploadShopDocumentBody`); the response's sniffed mime is `mime`
      // (see `DocumentUploadResponse`). Both names come straight from
      // lib/api-spec/openapi.yaml — keep them in lockstep with the spec.
      const uploaded = await uploadDocMutation.mutateAsync({
        data: {
          file: blob,
          fileName: asset.name,
        },
      });
      setForm((prev) => ({
        ...prev,
        tinCertUrl: uploaded.url,
        tinCertMime: uploaded.mime ?? asset.mimeType ?? "",
        tinCertFileName: asset.name,
      }));
    } catch (e: unknown) {
      const msg =
        e instanceof Error && e.message
          ? e.message
          : "Failed to upload certificate";
      Alert.alert("Upload failed", msg);
    } finally {
      setUploadingDoc(false);
    }
  };

  const removeDocument = () => {
    setForm((prev) => ({
      ...prev,
      tinCertUrl: "",
      tinCertMime: "",
      tinCertFileName: "",
    }));
  };

  // ─── Submit ─────────────────────────────────────────────────────────────
  const handleSubmit = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    try {
      // Coerce YYYY-MM-DD → midnight-UTC ISO. Server validates again that
      // the timestamp is in the future.
      const tinExpiresAtIso = new Date(
        `${form.tinExpiresAt.trim()}T00:00:00.000Z`,
      ).toISOString();

      // Required vendor fields are sent as plain strings (not nullable);
      // free-form optional fields go through `nullify` so the server can
      // distinguish "user blanked this" from "user didn't touch it".
      const payload = {
        name: trimmedName,
        bio: nullify(form.bio),
        city: nullify(form.city),
        logoUrl: nullify(form.logoUrl),
        bannerUrl: nullify(form.bannerUrl),
        vendorFirstName: trimmedFirst,
        vendorLastName: trimmedLast,
        vendorImageUrl: form.vendorImageUrl,
        shopAddress: trimmedAddress,
        tinNumber: trimmedTin,
        tinExpiresAt: tinExpiresAtIso,
        tinCertUrl: form.tinCertUrl,
        tinCertMime: form.tinCertMime || null,
        agreedToTerms: true,
      };
      if (isEdit) {
        await update(payload);
      } else {
        await apply(payload);
        // Application went through — drop the on-device draft so a future
        // /shop/apply visit (e.g. an admin opening another fresh apply
        // flow) starts from a blank wizard instead of replaying stale
        // input. We only clear here, after the server confirmed success.
        if (user?.id) {
          await clearShopApplyDraft(user.id);
        }
      }
      // Task #264 — preserve the pinned shop id on the post-submit hop
      // so the status screen continues to operate on THIS shop instead
      // of falling back to the owner's most recently created one. New
      // applications (?fresh=1) have no pin; that path is unaffected.
      if (targetShopIdParam !== null) {
        router.replace({
          pathname: "/shop/status",
          params: { shopId: targetShopIdParam.toString() },
        });
      } else {
        router.replace("/shop/status");
      }
    } catch (e: unknown) {
      const msg =
        e instanceof Error && typeof e.message === "string" && e.message.length > 0
          ? e.message
          : "Something went wrong. Please try again.";
      Alert.alert(isEdit ? "Couldn't save changes" : "Application failed", msg);
    } finally {
      setSubmitting(false);
    }
  };

  const isLast = stepIdx === STEPS.length - 1;
  const continueDisabled = !stepValid;
  const submitDisabled = !canSubmit || submitting;

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <View style={styles.container}>
        <LinearGradient
          colors={colors.gradient}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={[
            styles.headerBar,
            { paddingTop: insets.top + (Platform.OS === "web" ? 67 : 0) + 8 },
          ]}
        >
          <Pressable
            onPress={() => (stepIdx === 0 ? router.back() : setStepIdx(stepIdx - 1))}
            hitSlop={12}
          >
            <Feather name="arrow-left" size={24} color={colors.white} />
          </Pressable>
          <Text style={styles.headerTitle}>
            {isEdit && params.resubmit === "1" ? "Resubmit shop" : "Open a Shop"}
          </Text>
          <View style={{ width: 24 }} />
        </LinearGradient>

        <View style={styles.progressRow}>
          {STEPS.map((s, i) => (
            <View key={s} style={styles.progressItem}>
              <View
                style={[
                  styles.dot,
                  i <= stepIdx && { backgroundColor: colors.primary },
                ]}
              />
              <Text
                style={[
                  styles.dotLabel,
                  i === stepIdx && { color: colors.text, fontFamily: "Inter_600SemiBold" },
                ]}
              >
                {s}
              </Text>
            </View>
          ))}
        </View>

        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ padding: 20, paddingBottom: 24 }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
        >
          {isResubmit && (
            <View style={styles.rejectionBanner}>
              <View style={styles.rejectionHeader}>
                <Feather name="alert-circle" size={18} color={colors.error} />
                <Text style={styles.rejectionTitle}>
                  Your previous application was rejected
                </Text>
              </View>
              <Text style={styles.rejectionBody}>
                {rejectionReason
                  ? rejectionReason
                  : "An admin asked you to update your application before it can be approved."}
              </Text>
              <Text style={styles.rejectionHint}>
                Please make the requested changes and resubmit. Your shop will go
                back to pending review.
              </Text>
            </View>
          )}

          {step === "Vendor" && (
            <View style={styles.fieldGroup}>
              <Text style={styles.sectionHint}>
                Tell buyers (and our review team) who's running the shop. This
                information stays visible on your storefront.
              </Text>
              <Field
                colors={colors}
                label="First name"
                value={form.vendorFirstName}
                onChangeText={(t) => setForm({ ...form, vendorFirstName: t })}
                placeholder="e.g. Alice"
                autoFocus
              />
              <Field
                colors={colors}
                label="Last name"
                value={form.vendorLastName}
                onChangeText={(t) => setForm({ ...form, vendorLastName: t })}
                placeholder="e.g. Mwananyemba"
              />
              <ImagePickerTile
                colors={colors}
                label="Vendor photo (optional)"
                kind="vendor"
                aspect="square"
                value={form.vendorImageUrl}
                uploading={uploadingKind === "vendor"}
                disabled={uploadingKind !== null && uploadingKind !== "vendor"}
                onPick={() => void pickImage("vendor")}
                onRemove={() => removeImage("vendor")}
              />
              <Text style={styles.hintText}>
                A head-shot helps buyers trust your shop, but you can skip it
                and add one later from your dashboard.
              </Text>
            </View>
          )}

          {step === "Shop" && (
            <View style={styles.fieldGroup}>
              <Field
                colors={colors}
                label="Shop name"
                value={form.name}
                onChangeText={(t) => setForm({ ...form, name: t })}
                placeholder="e.g. Curio Box"
              />
              {nameError && <Text style={styles.errorText}>{nameError}</Text>}
              <Field
                colors={colors}
                label="Short bio (optional)"
                value={form.bio}
                onChangeText={(t) => setForm({ ...form, bio: t })}
                placeholder="What do you sell? Up to a few sentences."
                multiline
                maxLength={1000}
              />
              <Field
                colors={colors}
                label="Shop address"
                value={form.shopAddress}
                onChangeText={(t) => setForm({ ...form, shopAddress: t })}
                placeholder="e.g. 5 Independence Ave, Windhoek"
                multiline
              />
              <Field
                colors={colors}
                label="City (optional)"
                value={form.city}
                onChangeText={(t) => setForm({ ...form, city: t })}
                placeholder="e.g. Windhoek"
              />
              <Text style={styles.hintText}>
                Buyers see your address and city on your shop page so they know
                where you ship from.
              </Text>
            </View>
          )}

          {step === "Branding" && (
            <View style={styles.fieldGroup}>
              <ImagePickerTile
                colors={colors}
                label="Logo (optional)"
                kind="logo"
                aspect="square"
                value={form.logoUrl}
                uploading={uploadingKind === "logo"}
                disabled={uploadingKind !== null && uploadingKind !== "logo"}
                onPick={() => void pickImage("logo")}
                onRemove={() => removeImage("logo")}
              />
              <ImagePickerTile
                colors={colors}
                label="Banner (optional)"
                kind="banner"
                aspect="wide"
                value={form.bannerUrl}
                uploading={uploadingKind === "banner"}
                disabled={uploadingKind !== null && uploadingKind !== "banner"}
                onPick={() => void pickImage("banner")}
                onRemove={() => removeImage("banner")}
              />
              <Text style={styles.hintText}>
                Pick from your camera roll. Logos look best square; banners look
                best wide. Both are optional — you can add them later from your
                shop dashboard.
              </Text>
            </View>
          )}

          {step === "Compliance" && (
            <View style={styles.fieldGroup}>
              <Text style={styles.sectionHint}>
                We need a valid Taxpayer Identification Number (TIN)
                compliance certificate on file for every shop. Your TIN and
                certificate are private — only KUFA admins can see them.
              </Text>
              <Field
                colors={colors}
                label="TIN"
                value={form.tinNumber}
                onChangeText={(t) => setForm({ ...form, tinNumber: t })}
                placeholder="e.g. TIN-77-2026"
                autoCapitalize="characters"
              />
              <Field
                colors={colors}
                label="Expiry date"
                value={form.tinExpiresAt}
                onChangeText={(t) => setForm({ ...form, tinExpiresAt: t })}
                placeholder="YYYY-MM-DD"
                autoCapitalize="none"
                keyboardType="numbers-and-punctuation"
              />
              {form.tinExpiresAt.length > 0 && tinExpiryError && (
                <Text style={styles.errorText}>{tinExpiryError}</Text>
              )}
              <DocumentTile
                colors={colors}
                label="Certificate (PDF, Word, or photo)"
                fileName={form.tinCertFileName}
                hasUploaded={form.tinCertUrl.length > 0}
                uploading={uploadingDoc}
                onPick={() => void pickDocument()}
                onRemove={removeDocument}
              />
            </View>
          )}

          {step === "Review" && (
            <View style={styles.reviewCard}>
              <ReviewRow label="Vendor" value={`${trimmedFirst} ${trimmedLast}`.trim() || "—"} />
              <ReviewImageRow
                colors={colors}
                label="Photo"
                value={form.vendorImageUrl}
                aspect="square"
              />
              <ReviewRow label="Shop" value={trimmedName || "—"} />
              <ReviewRow label="Bio" value={form.bio.trim() || "—"} />
              <ReviewRow label="Address" value={trimmedAddress || "—"} />
              <ReviewRow label="City" value={form.city.trim() || "—"} />
              <ReviewImageRow
                colors={colors}
                label="Logo"
                value={form.logoUrl}
                aspect="square"
              />
              <ReviewImageRow
                colors={colors}
                label="Banner"
                value={form.bannerUrl}
                aspect="wide"
              />
              <ReviewRow label="TIN" value={trimmedTin || "—"} />
              <ReviewRow
                label="Expires"
                value={form.tinExpiresAt.trim() || "—"}
              />
              <TinCertReviewTile
                colors={colors}
                url={form.tinCertUrl}
                fileName={form.tinCertFileName}
              />

              <Pressable
                accessibilityRole="checkbox"
                accessibilityLabel="I agree to the KUFA Vendor Terms and Conditions"
                accessibilityState={{ checked: form.agreedToTerms }}
                onPress={() =>
                  setForm((prev) => ({ ...prev, agreedToTerms: !prev.agreedToTerms }))
                }
                style={styles.termsRow}
              >
                <View
                  style={[
                    styles.checkbox,
                    form.agreedToTerms && {
                      backgroundColor: colors.primary,
                      borderColor: colors.primary,
                    },
                  ]}
                >
                  {form.agreedToTerms && (
                    <Feather name="check" size={14} color={colors.white} />
                  )}
                </View>
                <Text style={styles.termsText}>
                  I confirm the information above is accurate and I agree to the
                  KUFA Vendor Terms and Conditions.
                </Text>
              </Pressable>

              {!form.agreedToTerms && (
                // Inline hint mirrors why Submit is disabled. The checkbox
                // is the obvious gate, but on small screens (and for
                // screen-reader users) it's friendlier to spell out the
                // requirement instead of letting the disabled-button state
                // do all the talking.
                <Text
                  style={styles.termsHint}
                  accessibilityLiveRegion="polite"
                >
                  Tick the box above to enable Submit.
                </Text>
              )}

              <Text style={styles.reviewNote}>
                {isEdit
                  ? "Saving will resubmit your shop for admin review."
                  : "Submitting sends your application to our team for review."}
              </Text>
            </View>
          )}
        </ScrollView>

        <View
          style={[
            styles.footer,
            { paddingBottom: insets.bottom + (Platform.OS === "web" ? 34 : 0) + 12 },
          ]}
        >
          <Pressable
            disabled={isLast ? submitDisabled : continueDisabled}
            style={[
              styles.primaryBtn,
              (isLast ? submitDisabled : continueDisabled) && { opacity: 0.5 },
            ]}
            onPress={() => {
              if (isLast) {
                void handleSubmit();
              } else {
                setStepIdx(stepIdx + 1);
              }
            }}
          >
            {submitting ? (
              <ActivityIndicator color={colors.white} />
            ) : (
              <Text style={styles.primaryBtnText}>
                {isLast
                  ? isEdit
                    ? "Save and resubmit"
                    : "Submit application"
                  : "Continue"}
              </Text>
            )}
          </Pressable>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

/**
 * Pure helper: derive the editable form state from a `Shop` record (or
 * `null` / `undefined` for the new-application case). Extracted so the
 * initial useState and the post-hydration useEffect stay in sync.
 */
function formStateFromShop(
  shop: {
    name?: string | null;
    bio?: string | null;
    logoUrl?: string | null;
    bannerUrl?: string | null;
    city?: string | null;
    vendorFirstName?: string | null;
    vendorLastName?: string | null;
    vendorImageUrl?: string | null;
    shopAddress?: string | null;
    tinNumber?: string | null;
    tinExpiresAt?: string | null;
    tinCertUrl?: string | null;
    tinCertMime?: string | null;
  } | null,
): FormState {
  // Pull just the YYYY-MM-DD prefix from the server's ISO timestamp so the
  // text field round-trips cleanly (without re-displaying the time).
  const expiresPrefix = (shop?.tinExpiresAt ?? "").slice(0, 10);
  return {
    vendorFirstName: shop?.vendorFirstName ?? "",
    vendorLastName: shop?.vendorLastName ?? "",
    vendorImageUrl: shop?.vendorImageUrl ?? "",
    name: shop?.name ?? "",
    bio: shop?.bio ?? "",
    shopAddress: shop?.shopAddress ?? "",
    city: shop?.city ?? "",
    logoUrl: shop?.logoUrl ?? "",
    bannerUrl: shop?.bannerUrl ?? "",
    tinNumber: shop?.tinNumber ?? "",
    tinExpiresAt: expiresPrefix,
    tinCertUrl: shop?.tinCertUrl ?? "",
    tinCertMime: shop?.tinCertMime ?? "",
    tinCertFileName: "",
    // Always start unchecked. Even on resubmit, the user must re-affirm
    // they agree to the latest terms — that's the whole point of the gate.
    agreedToTerms: false,
  };
}

function nullify(s: string): string | null {
  const trimmed = s.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function Field({
  label,
  colors,
  ...inputProps
}: {
  label: string;
  colors: ColorPalette;
} & React.ComponentProps<typeof TextInput>) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ color: colors.text, fontFamily: "Inter_500Medium", fontSize: 13 }}>
        {label}
      </Text>
      <TextInput
        {...inputProps}
        placeholderTextColor={colors.textMuted}
        style={[
          {
            borderWidth: 1,
            borderColor: colors.border,
            borderRadius: 10,
            paddingHorizontal: 12,
            paddingVertical: 10,
            backgroundColor: colors.surface,
            color: colors.text,
            fontFamily: "Inter_400Regular",
            fontSize: 15,
          },
          inputProps.multiline && { minHeight: 90, textAlignVertical: "top" },
        ]}
      />
    </View>
  );
}

/**
 * Empty/filled tile for picking a logo, banner, or vendor image. Renders a
 * square (160×160) tile for logos & vendor headshots and a wide 16:9 tile
 * for banners so the cropper preview matches what buyers will see on the
 * storefront.
 */
function ImagePickerTile({
  colors,
  label,
  kind,
  aspect,
  value,
  uploading,
  disabled,
  onPick,
  onRemove,
}: {
  colors: ColorPalette;
  label: string;
  kind: ImageKind;
  aspect: "square" | "wide";
  value: string;
  uploading: boolean;
  disabled: boolean;
  onPick: () => void;
  onRemove: () => void;
}) {
  const tileStyle =
    aspect === "square"
      ? { width: 160, height: 160 }
      : { width: "100%" as const, aspectRatio: 3 };
  const display = resolveImageUri(value);
  const hasImage = !!display;
  // Tiny corner hint so sellers know what aspect ratio to crop their
  // image to before the picker opens. Rendered only on the empty
  // placeholder (the remove "x" takes the same corner once an image is
  // attached, and we hide it during the uploading overlay).
  const aspectLabel = aspect === "square" ? "aspect ratio 1:1" : "aspect ratio 3:1";

  return (
    <View style={{ gap: 8 }}>
      <Text style={{ color: colors.text, fontFamily: "Inter_500Medium", fontSize: 13 }}>
        {label}
      </Text>
      <View style={{ alignItems: aspect === "square" ? "flex-start" : "stretch" }}>
        <View
          style={[
            tileStyle,
            {
              borderRadius: 12,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.surface,
              overflow: "hidden",
              justifyContent: "center",
              alignItems: "center",
            },
          ]}
        >
          {hasImage ? (
            <>
              <Image
                source={{ uri: display! }}
                style={{ width: "100%", height: "100%" }}
                contentFit="cover"
              />
              {!uploading && (
                <Pressable
                  accessibilityLabel={`Remove ${kind}`}
                  onPress={onRemove}
                  style={{
                    position: "absolute",
                    top: 6,
                    right: 6,
                    width: 28,
                    height: 28,
                    borderRadius: 14,
                    backgroundColor: "rgba(0,0,0,0.55)",
                    justifyContent: "center",
                    alignItems: "center",
                  }}
                  hitSlop={8}
                >
                  <Feather name="x" size={16} color={colors.white} />
                </Pressable>
              )}
            </>
          ) : (
            <Pressable
              accessibilityLabel={`Add ${kind}`}
              onPress={onPick}
              disabled={disabled || uploading}
              style={{
                width: "100%",
                height: "100%",
                justifyContent: "center",
                alignItems: "center",
                gap: 6,
                opacity: disabled ? 0.5 : 1,
              }}
            >
              <Feather name="camera" size={28} color={colors.primary} />
              <Text
                style={{
                  color: colors.textMuted,
                  fontSize: 12,
                  fontFamily: "Inter_500Medium",
                }}
              >
                Tap to upload
              </Text>
            </Pressable>
          )}
          {!hasImage && !uploading && (
            <View
              pointerEvents="none"
              accessibilityLabel={`Recommended aspect ratio ${aspectLabel}`}
              style={{
                position: "absolute",
                top: 6,
                right: 6,
                paddingHorizontal: 6,
                paddingVertical: 2,
                borderRadius: 6,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: colors.background,
              }}
            >
              <Text
                style={{
                  color: colors.textMuted,
                  fontSize: 10,
                  fontFamily: "Inter_600SemiBold",
                  letterSpacing: 0.3,
                }}
              >
                {aspectLabel}
              </Text>
            </View>
          )}
          {uploading && (
            <View
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                backgroundColor: "rgba(0,0,0,0.35)",
                justifyContent: "center",
                alignItems: "center",
              }}
            >
              <ActivityIndicator color={colors.white} />
            </View>
          )}
        </View>
        {hasImage && !uploading && (
          <Pressable
            onPress={onPick}
            disabled={disabled}
            hitSlop={8}
            style={{ marginTop: 8 }}
          >
            <Text
              style={{
                color: colors.primary,
                fontSize: 13,
                fontFamily: "Inter_500Medium",
              }}
            >
              Replace
            </Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

/**
 * Empty/filled tile for the TIN compliance certificate. Unlike the image
 * tiles we don't preview the file (PDFs / DOCXs aren't trivially
 * renderable in RN), so we surface the original filename instead so the
 * seller can confirm the right cert is attached.
 */
function DocumentTile({
  colors,
  label,
  fileName,
  hasUploaded,
  uploading,
  onPick,
  onRemove,
}: {
  colors: ColorPalette;
  label: string;
  fileName: string;
  hasUploaded: boolean;
  uploading: boolean;
  onPick: () => void;
  onRemove: () => void;
}) {
  return (
    <View style={{ gap: 8 }}>
      <Text style={{ color: colors.text, fontFamily: "Inter_500Medium", fontSize: 13 }}>
        {label}
      </Text>
      {hasUploaded ? (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 12,
            padding: 12,
            borderWidth: 1,
            borderColor: colors.border,
            borderRadius: 10,
            backgroundColor: colors.surface,
          }}
        >
          <Feather name="paperclip" size={20} color={colors.primary} />
          <Text
            accessibilityLabel="Uploaded certificate filename"
            style={{
              flex: 1,
              color: colors.text,
              fontFamily: "Inter_500Medium",
              fontSize: 14,
            }}
            numberOfLines={1}
          >
            {fileName || "Certificate uploaded"}
          </Text>
          {uploading ? (
            <ActivityIndicator color={colors.primary} />
          ) : (
            <>
              <Pressable onPress={onPick} hitSlop={8}>
                <Text
                  style={{
                    color: colors.primary,
                    fontSize: 13,
                    fontFamily: "Inter_500Medium",
                  }}
                >
                  Replace
                </Text>
              </Pressable>
              <Pressable
                onPress={onRemove}
                hitSlop={8}
                accessibilityLabel="Remove certificate"
              >
                <Feather name="x" size={18} color={colors.textMuted} />
              </Pressable>
            </>
          )}
        </View>
      ) : (
        <Pressable
          accessibilityLabel="Attach TIN compliance certificate"
          onPress={onPick}
          disabled={uploading}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            padding: 14,
            borderWidth: 1,
            borderStyle: "dashed",
            borderColor: colors.border,
            borderRadius: 10,
            backgroundColor: colors.surface,
            opacity: uploading ? 0.6 : 1,
          }}
        >
          {uploading ? (
            <ActivityIndicator color={colors.primary} />
          ) : (
            <Feather name="upload" size={18} color={colors.primary} />
          )}
          <Text
            style={{
              color: colors.text,
              fontFamily: "Inter_500Medium",
              fontSize: 14,
            }}
          >
            {uploading ? "Uploading…" : "Tap to attach a file"}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

function ReviewRow({ label, value }: { label: string; value: string }) {
  const colors = useColors();
  return (
    <View style={{ flexDirection: "row", paddingVertical: 6, gap: 12 }}>
      <Text style={{ color: colors.textMuted, width: 70, fontFamily: "Inter_400Regular", fontSize: 13 }}>
        {label}
      </Text>
      <Text style={{ flex: 1, color: colors.text, fontFamily: "Inter_500Medium", fontSize: 14 }}>
        {value}
      </Text>
    </View>
  );
}

function ReviewImageRow({
  colors,
  label,
  value,
  aspect,
}: {
  colors: ColorPalette;
  label: string;
  value: string;
  aspect: "square" | "wide";
}) {
  const display = resolveImageUri(value);
  const tileStyle =
    aspect === "square"
      ? { width: 64, height: 64 }
      : { width: 120, aspectRatio: 3 };
  return (
    <View style={{ flexDirection: "row", paddingVertical: 6, gap: 12, alignItems: "center" }}>
      <Text style={{ color: colors.textMuted, width: 70, fontFamily: "Inter_400Regular", fontSize: 13 }}>
        {label}
      </Text>
      {display ? (
        <Image
          source={{ uri: display }}
          style={[tileStyle, { borderRadius: 8, backgroundColor: colors.surface }]}
          contentFit="cover"
        />
      ) : (
        <Text style={{ flex: 1, color: colors.text, fontFamily: "Inter_500Medium", fontSize: 14 }}>
          —
        </Text>
      )}
    </View>
  );
}

/**
 * Review-step row for the TIN certificate. Shows the original filename
 * (so the seller can verify the right document is attached at a glance)
 * and, when a certificate is present, makes the row tappable so they can
 * pop the file open in the system browser / PDF viewer to spot-check it
 * before submitting. Falls back to a "—" placeholder when nothing has
 * been uploaded yet.
 */
function TinCertReviewTile({
  colors,
  url,
  fileName,
}: {
  colors: ColorPalette;
  url: string;
  fileName: string;
}) {
  const styles = createStyles(colors);
  const label = getCertReviewLabel({ tinCertUrl: url, tinCertFileName: fileName });

  if (url.length === 0) {
    return <ReviewRow label="Cert" value={label} />;
  }

  const openCertificate = () => {
    const target = resolveImageUri(url) || url;
    void Linking.openURL(target).catch(() => {
      Alert.alert(
        "Couldn't open certificate",
        "We weren't able to open the uploaded file. You can re-attach it from the Compliance step.",
      );
    });
  };

  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`Open uploaded certificate ${label}`}
      onPress={openCertificate}
      style={styles.certTile}
    >
      <Feather name="file-text" size={18} color={colors.primary} />
      <View style={styles.certTileBody}>
        <Text style={styles.certTileLabel}>Cert</Text>
        <Text style={styles.certTileValue} numberOfLines={1}>
          {label}
        </Text>
      </View>
      <Feather name="external-link" size={14} color={colors.textMuted} />
    </Pressable>
  );
}

const createStyles = (c: ColorPalette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: c.background },
    headerBar: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 16,
      paddingBottom: 14,
    },
    headerTitle: { color: c.white, fontSize: 18, fontFamily: "Inter_600SemiBold" },
    progressRow: {
      flexDirection: "row",
      paddingHorizontal: 20,
      paddingVertical: 16,
      gap: 8,
    },
    progressItem: { flex: 1, alignItems: "center", gap: 6 },
    dot: {
      width: 8,
      height: 8,
      borderRadius: 4,
      backgroundColor: c.border,
    },
    dotLabel: { fontSize: 11, color: c.textMuted, fontFamily: "Inter_400Regular" },
    fieldGroup: { gap: 16 },
    sectionHint: {
      color: c.textMuted,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Inter_400Regular",
    },
    errorText: {
      color: c.error,
      fontSize: 12,
      fontFamily: "Inter_400Regular",
      marginTop: -8,
    },
    hintText: {
      color: c.textMuted,
      fontSize: 12,
      lineHeight: 16,
      fontFamily: "Inter_400Regular",
    },
    rejectionBanner: {
      borderWidth: 1,
      borderColor: c.error,
      borderRadius: 12,
      padding: 14,
      backgroundColor: c.surface,
      marginBottom: 16,
      gap: 6,
    },
    rejectionHeader: { flexDirection: "row", alignItems: "center", gap: 8 },
    rejectionTitle: {
      color: c.error,
      fontSize: 14,
      fontFamily: "Inter_600SemiBold",
    },
    rejectionBody: {
      color: c.text,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Inter_400Regular",
    },
    rejectionHint: {
      color: c.textMuted,
      fontSize: 12,
      lineHeight: 16,
      fontFamily: "Inter_400Regular",
    },
    reviewCard: {
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: 12,
      padding: 16,
      backgroundColor: c.surface,
    },
    certTile: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingVertical: 8,
    },
    certTileBody: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    certTileLabel: {
      color: c.textMuted,
      width: 58,
      fontFamily: "Inter_400Regular",
      fontSize: 13,
    },
    certTileValue: {
      flex: 1,
      color: c.text,
      fontFamily: "Inter_500Medium",
      fontSize: 14,
    },
    reviewNote: {
      marginTop: 16,
      color: c.textMuted,
      fontSize: 12,
      fontFamily: "Inter_400Regular",
      lineHeight: 18,
    },
    termsRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 10,
      marginTop: 18,
      paddingVertical: 6,
    },
    checkbox: {
      width: 20,
      height: 20,
      borderRadius: 4,
      borderWidth: 1.5,
      borderColor: c.border,
      backgroundColor: c.surface,
      justifyContent: "center",
      alignItems: "center",
      marginTop: 2,
    },
    termsText: {
      flex: 1,
      color: c.text,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Inter_400Regular",
    },
    termsHint: {
      marginTop: 8,
      marginLeft: 30,
      color: c.textMuted,
      fontSize: 12,
      lineHeight: 16,
      fontFamily: "Inter_400Regular",
    },
    footer: {
      borderTopWidth: 1,
      borderTopColor: c.border,
      paddingHorizontal: 20,
      paddingTop: 12,
    },
    primaryBtn: {
      backgroundColor: c.primary,
      paddingVertical: 14,
      borderRadius: 12,
      justifyContent: "center",
      alignItems: "center",
    },
    primaryBtnText: {
      color: c.white,
      fontSize: 16,
      fontFamily: "Inter_600SemiBold",
    },
  });
