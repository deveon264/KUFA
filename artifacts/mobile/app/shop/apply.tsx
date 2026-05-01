import React, { useMemo, useState } from "react";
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
import { Feather } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { router, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { ColorPalette } from "@/constants/colors";
import { useColors } from "@/context/ThemeContext";
import { useShop } from "@/context/ShopContext";

const STEPS = ["Basics", "Branding", "Location", "Review"] as const;

type Step = (typeof STEPS)[number];

interface FormState {
  name: string;
  bio: string;
  logoUrl: string;
  bannerUrl: string;
  city: string;
}

const EMPTY_FORM: FormState = {
  name: "",
  bio: "",
  logoUrl: "",
  bannerUrl: "",
  city: "",
};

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

  const step: Step = STEPS[stepIdx];

  const trimmedName = form.name.trim();
  const nameError = useMemo(() => {
    if (trimmedName.length < 2) return "Name must be at least 2 characters";
    if (trimmedName.length > 80) return "Name must be at most 80 characters";
    return null;
  }, [trimmedName]);

  const canAdvance = useMemo(() => {
    if (step === "Basics") return !nameError;
    return true;
  }, [step, nameError]);

  const handleSubmit = async () => {
    if (nameError) {
      setStepIdx(0);
      return;
    }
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
              <Field
                colors={colors}
                label="Logo URL (optional)"
                value={form.logoUrl}
                onChangeText={(t) => setForm({ ...form, logoUrl: t })}
                placeholder="https://…"
                autoCapitalize="none"
                keyboardType="url"
              />
              <Field
                colors={colors}
                label="Banner URL (optional)"
                value={form.bannerUrl}
                onChangeText={(t) => setForm({ ...form, bannerUrl: t })}
                placeholder="https://…"
                autoCapitalize="none"
                keyboardType="url"
              />
              <Text style={styles.hintText}>
                Paste image links from any host for now. We'll add direct
                upload in a future update.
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
              <ReviewRow label="Logo" value={form.logoUrl.trim() || "—"} />
              <ReviewRow label="Banner" value={form.bannerUrl.trim() || "—"} />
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
