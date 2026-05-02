import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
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
import * as ImagePicker from "expo-image-picker";
import { useUploadShopImage } from "@workspace/api-client-react";

import type { ColorPalette } from "@/constants/colors";
import { useColors } from "@/context/ThemeContext";
import { useShop } from "@/context/ShopContext";
import { resolveImageUri } from "@/lib/imageUrl";

const STEPS = ["Basics", "Branding", "Location", "Review"] as const;

type Step = (typeof STEPS)[number];

interface FormState {
  name: string;
  bio: string;
  logoUrl: string;
  bannerUrl: string;
  city: string;
}

type ImageKind = "logo" | "banner";

/**
 * Multi-step shop application form. Used both for the initial application
 * (no shop yet) and to edit a `pending` or `rejected` shop. The mode is
 * inferred from the current shop in `ShopContext`, not from a route param,
 * so deep-linking to /shop/apply always Just Works regardless of state.
 */
export default function ShopApplyScreen() {
  const colors = useColors();
  const styles = createStyles(colors);
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ resubmit?: string }>();

  const { shop, apply, update } = useShop();
  const isEdit = shop?.status === "pending" || shop?.status === "rejected";
  const isResubmit = shop?.status === "rejected";
  const rejectionReason = isResubmit ? shop?.rejectionReason ?? null : null;

  const [form, setForm] = useState<FormState>(() => ({
    name: shop?.name ?? "",
    bio: shop?.bio ?? "",
    logoUrl: shop?.logoUrl ?? "",
    bannerUrl: shop?.bannerUrl ?? "",
    city: shop?.city ?? "",
  }));
  const [stepIdx, setStepIdx] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  // Per-slot upload state so the spinner only blocks the tile being
  // uploaded — picking a banner while a logo is mid-upload is fine.
  const [uploadingKind, setUploadingKind] = useState<ImageKind | null>(null);

  const uploadMutation = useUploadShopImage();

  // Edit-mode hydration: ShopContext loads `shop` asynchronously, so the
  // initial useState above can run with `shop === undefined` and leave the
  // form blank. Once the shop arrives, copy its values in — but only once,
  // and only if the user hasn't started editing. Without this, a deep-link
  // to /shop/apply while the cache is still hydrating could submit
  // `logoUrl: null`, silently wiping the existing branding on save.
  const hydratedRef = useRef(false);
  useEffect(() => {
    if (hydratedRef.current) return;
    if (!shop) return;
    setForm({
      name: shop.name ?? "",
      bio: shop.bio ?? "",
      logoUrl: shop.logoUrl ?? "",
      bannerUrl: shop.bannerUrl ?? "",
      city: shop.city ?? "",
    });
    hydratedRef.current = true;
  }, [shop]);

  const step: Step = STEPS[stepIdx];

  const trimmedName = form.name.trim();
  const nameError = useMemo(() => {
    if (trimmedName.length < 2) return "Name must be at least 2 characters";
    if (trimmedName.length > 80) return "Name must be at most 80 characters";
    return null;
  }, [trimmedName]);

  const canAdvance = useMemo(() => {
    if (step === "Basics") return !nameError;
    if (step === "Branding") return uploadingKind === null;
    return true;
  }, [step, nameError, uploadingKind]);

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
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsMultipleSelection: false,
      // Logos are square, banners are 3:1 (wide). We let the picker enforce
      // the aspect so what the seller sees in the cropper matches what buyers
      // see on the storefront banner strip.
      allowsEditing: true,
      aspect: kind === "logo" ? [1, 1] : [3, 1],
      quality: 0.85,
    });
    if (result.canceled || result.assets.length === 0) return;
    const asset = result.assets[0];

    setUploadingKind(kind);
    try {
      const blob = await buildImagePart(asset.uri);
      const uploaded = await uploadMutation.mutateAsync({
        data: {
          image: blob,
          fileName: `shop_${kind}_${Date.now()}.jpg`,
        },
      });
      setForm((prev) => ({
        ...prev,
        ...(kind === "logo"
          ? { logoUrl: uploaded.url }
          : { bannerUrl: uploaded.url }),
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
      ...(kind === "logo" ? { logoUrl: "" } : { bannerUrl: "" }),
    }));
  };

  const handleSubmit = async () => {
    if (nameError) {
      setStepIdx(0);
      return;
    }
    // Defence-in-depth: even though `canAdvance` blocks the Continue button
    // during an in-flight upload on the Branding step, refuse to submit if
    // any upload is still pending so we never race-write a blank URL into
    // the shop record.
    if (uploadingKind !== null) return;
    setSubmitting(true);
    try {
      const payload = {
        name: trimmedName,
        bio: form.bio.trim() || null,
        city: form.city.trim() || null,
        logoUrl: form.logoUrl.trim() || null,
        bannerUrl: form.bannerUrl.trim() || null,
      };
      if (isEdit) {
        await update(payload);
      } else {
        await apply({ ...payload, name: trimmedName });
      }
      router.replace("/shop/status");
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
          {step === "Basics" && (
            <View style={styles.fieldGroup}>
              <Field
                colors={colors}
                label="Shop name"
                value={form.name}
                onChangeText={(t) => setForm({ ...form, name: t })}
                placeholder="e.g. Curio Box"
                autoFocus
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

          {step === "Location" && (
            <View style={styles.fieldGroup}>
              <Field
                colors={colors}
                label="City (optional)"
                value={form.city}
                onChangeText={(t) => setForm({ ...form, city: t })}
                placeholder="e.g. Windhoek"
              />
              <Text style={styles.hintText}>
                Buyers see your city on your shop page so they know where you
                ship from.
              </Text>
            </View>
          )}

          {step === "Review" && (
            <View style={styles.reviewCard}>
              <ReviewRow label="Name" value={trimmedName} />
              <ReviewRow label="Bio" value={form.bio.trim() || "—"} />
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
            disabled={!canAdvance || submitting}
            style={[
              styles.primaryBtn,
              (!canAdvance || submitting) && { opacity: 0.5 },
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
 * Empty/filled tile for picking a logo or banner image. Renders a square
 * (160×160) tile for logos and a wide 16:9 tile for banners so the cropper
 * preview matches what buyers will see on the storefront.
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
      gap: 12,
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
    reviewCard: {
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: 12,
      padding: 16,
      backgroundColor: c.surface,
    },
    reviewNote: {
      marginTop: 16,
      color: c.textMuted,
      fontSize: 12,
      fontFamily: "Inter_400Regular",
      lineHeight: 18,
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
      alignItems: "center",
    },
    primaryBtnText: {
      color: c.white,
      fontFamily: "Inter_600SemiBold",
      fontSize: 16,
    },
    rejectionBanner: {
      borderWidth: 1,
      borderColor: c.error,
      backgroundColor: c.errorMuted,
      borderRadius: 12,
      padding: 14,
      marginBottom: 20,
      gap: 8,
    },
    rejectionHeader: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    rejectionTitle: {
      color: c.error,
      fontSize: 14,
      fontFamily: "Inter_600SemiBold",
      flexShrink: 1,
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
  });
