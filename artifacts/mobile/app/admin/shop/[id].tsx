import React, { useCallback, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Image } from "expo-image";
import { Feather } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import * as WebBrowser from "expo-web-browser";
import { router, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useQueryClient } from "@tanstack/react-query";

import { useColors } from "@/context/ThemeContext";
import type { ColorPalette } from "@/constants/colors";
import { resolveImageUri } from "@/lib/imageUrl";
import ImageViewer from "@/components/ImageViewer";
import RejectShopModal from "@/components/RejectShopModal";
import WarnShopModal from "@/components/WarnShopModal";
import {
  getAdminListShopsQueryKey,
  useAdminApproveShop,
  useAdminDeleteShop,
  useAdminGetShopById,
  useAdminRejectShop,
  useAdminSuspendShop,
  useAdminWarnShop,
  type AdminShopDetail,
  type ShopReviewEvent,
  ShopReviewEventAction,
} from "@workspace/api-client-react";

/**
 * Admin shop-review detail (Task #239).
 *
 * Renders the full vendor / shop / branding / TIN / status snapshot the
 * reviewer needs, with a sticky Approve / Reject footer for terminal
 * pending shops. Approve is one-tap (no confirmation) because a wrongly
 * approved shop is recoverable via Suspend, while Reject opens a modal
 * because the reason is server-required and surfaces to the seller.
 */
export default function AdminShopDetailScreen() {
  const colors = useColors();
  const styles = createStyles(colors);
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const params = useLocalSearchParams<{ id?: string }>();
  const shopId = Number(params.id);
  const webTopInset = Platform.OS === "web" ? 67 : 0;

  const { data, isLoading, isError, refetch } = useAdminGetShopById(shopId, {
    query: { enabled: Number.isFinite(shopId) && shopId > 0 },
  });

  const approveMutation = useAdminApproveShop();
  const rejectMutation = useAdminRejectShop();
  const suspendMutation = useAdminSuspendShop();
  const warnMutation = useAdminWarnShop();
  const deleteMutation = useAdminDeleteShop();
  const [rejectModalVisible, setRejectModalVisible] = useState(false);
  const [warnModalVisible, setWarnModalVisible] = useState(false);
  const [previewImage, setPreviewImage] = useState<string | null>(null);

  // Any moderation action is in flight — disables every moderation control
  // so an admin can't, say, delete a shop mid-suspend.
  const moderationBusy =
    approveMutation.isPending ||
    rejectMutation.isPending ||
    suspendMutation.isPending ||
    warnMutation.isPending ||
    deleteMutation.isPending;

  // Both mutations invalidate every cached `useAdminListShops` query so
  // every tab's count badge and row list stays accurate after the
  // status flips. We invalidate by the prefix returned by the
  // generated `getAdminListShopsQueryKey()` helper, then also refetch
  // the detail so the UI reflects the new status without an extra
  // round trip.
  const invalidateAdminCaches = useCallback(() => {
    void queryClient.invalidateQueries({
      queryKey: getAdminListShopsQueryKey(),
    });
  }, [queryClient]);

  const submitApprove = useCallback(() => {
    if (approveMutation.isPending) return;
    approveMutation.mutate(
      { id: shopId },
      {
        onSuccess: () => {
          invalidateAdminCaches();
          void refetch();
          Alert.alert(
            "Shop approved",
            "The seller can now access their shop dashboard.",
            [{ text: "OK", onPress: () => router.back() }],
          );
        },
        onError: (err) => {
          Alert.alert(
            "Approve failed",
            err instanceof Error ? err.message : "Unable to approve this shop.",
          );
        },
      },
    );
  }, [approveMutation, invalidateAdminCaches, refetch, shopId]);

  const handleApprove = useCallback(() => {
    if (approveMutation.isPending) return;
    // Approve is destructive in the sense that it flips the shop into
    // a billable / publicly-visible state, so we gate it behind a
    // confirm dialog. Reject already requires a typed reason in its
    // own modal, so it doesn't need a second confirmation.
    Alert.alert(
      "Approve this shop?",
      "The seller will gain access to their dashboard and their shop will become visible to buyers.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Approve", style: "default", onPress: submitApprove },
      ],
    );
  }, [approveMutation.isPending, submitApprove]);

  const handleReject = useCallback(
    (reason: string) => {
      rejectMutation.mutate(
        { id: shopId, data: { reason } },
        {
          onSuccess: () => {
            setRejectModalVisible(false);
            invalidateAdminCaches();
            void refetch();
            Alert.alert(
              "Shop rejected",
              "The seller will see your reason on their status screen.",
              [{ text: "OK", onPress: () => router.back() }],
            );
          },
          onError: (err) => {
            Alert.alert(
              "Reject failed",
              err instanceof Error ? err.message : "Unable to reject this shop.",
            );
          },
        },
      );
    },
    [invalidateAdminCaches, refetch, rejectMutation, shopId],
  );

  // Task #5 — moderation actions on a non-pending shop. Unlike the pending
  // Approve/Reject footer (which navigates back), these keep the admin on the
  // detail screen and refetch so the moderation controls re-render for the new
  // status — except Delete, which removes the shop and pops back to the list.
  const handleWarn = useCallback(
    (message: string) => {
      if (moderationBusy) return;
      warnMutation.mutate(
        { id: shopId, data: { message } },
        {
          onSuccess: () => {
            setWarnModalVisible(false);
            invalidateAdminCaches();
            void refetch();
            Alert.alert(
              "Warning sent",
              "The vendor will see this warning in their notifications and on their shop status screen.",
            );
          },
          onError: (err) => {
            Alert.alert(
              "Warning failed",
              err instanceof Error ? err.message : "Unable to warn this shop.",
            );
          },
        },
      );
    },
    [invalidateAdminCaches, moderationBusy, refetch, shopId, warnMutation],
  );

  const submitHide = useCallback(() => {
    if (moderationBusy) return;
    suspendMutation.mutate(
      { id: shopId },
      {
        onSuccess: () => {
          invalidateAdminCaches();
          void refetch();
          Alert.alert(
            "Shop hidden",
            "The shop is suspended and no longer visible to buyers. You can re-publish it at any time.",
          );
        },
        onError: (err) => {
          Alert.alert(
            "Hide failed",
            err instanceof Error ? err.message : "Unable to hide this shop.",
          );
        },
      },
    );
  }, [invalidateAdminCaches, moderationBusy, refetch, shopId, suspendMutation]);

  const handleHide = useCallback(() => {
    if (moderationBusy) return;
    Alert.alert(
      "Hide this shop?",
      "The shop will be suspended and hidden from buyers until you re-publish it. The vendor keeps their data and products.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Hide", style: "destructive", onPress: submitHide },
      ],
    );
  }, [moderationBusy, submitHide]);

  // Re-publish (suspended → approved) and re-approve (rejected → approved)
  // both flow through the approve endpoint, which clears suspension. We stay
  // on-screen and refetch so the moderation controls update in place.
  const submitRepublish = useCallback(() => {
    if (moderationBusy) return;
    approveMutation.mutate(
      { id: shopId },
      {
        onSuccess: () => {
          invalidateAdminCaches();
          void refetch();
          Alert.alert(
            "Shop re-published",
            "The shop is approved and visible to buyers again.",
          );
        },
        onError: (err) => {
          Alert.alert(
            "Re-publish failed",
            err instanceof Error
              ? err.message
              : "Unable to re-publish this shop.",
          );
        },
      },
    );
  }, [approveMutation, invalidateAdminCaches, moderationBusy, refetch, shopId]);

  const handleRepublish = useCallback(() => {
    if (moderationBusy) return;
    Alert.alert(
      "Re-publish this shop?",
      "The shop will become approved and visible to buyers again.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Re-publish", style: "default", onPress: submitRepublish },
      ],
    );
  }, [moderationBusy, submitRepublish]);

  const submitDelete = useCallback(() => {
    if (moderationBusy) return;
    deleteMutation.mutate(
      { id: shopId },
      {
        onSuccess: () => {
          invalidateAdminCaches();
          Alert.alert(
            "Shop deleted",
            "The shop has been removed from KUFA.",
            [{ text: "OK", onPress: () => router.back() }],
          );
        },
        onError: (err) => {
          Alert.alert(
            "Delete failed",
            err instanceof Error ? err.message : "Unable to delete this shop.",
          );
        },
      },
    );
  }, [deleteMutation, invalidateAdminCaches, moderationBusy, shopId]);

  const handleDelete = useCallback(() => {
    if (moderationBusy) return;
    Alert.alert(
      "Delete this shop?",
      "This removes the shop from KUFA for buyers and the vendor. This can't be undone from the app.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Delete", style: "destructive", onPress: submitDelete },
      ],
    );
  }, [moderationBusy, submitDelete]);

  if (!Number.isFinite(shopId) || shopId <= 0) {
    return (
      <View style={[styles.container, styles.center]}>
        <Text style={styles.errorText}>Invalid shop id.</Text>
      </View>
    );
  }

  if (isLoading) {
    return (
      <View style={[styles.container, styles.center]}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  if (isError || !data) {
    return (
      <View style={[styles.container, styles.center, { padding: 24, gap: 12 }]}>
        <Text style={styles.errorText}>Couldn't load this shop.</Text>
        <Pressable style={styles.retryBtn} onPress={() => void refetch()}>
          <Text style={styles.retryBtnText}>Retry</Text>
        </Pressable>
      </View>
    );
  }

  const { shop, owner } = data;
  const showActions = shop.status === "pending";

  return (
    <View style={styles.container}>
      <LinearGradient
        colors={["#1F2937", "#334155"] as const}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={[styles.headerBar, { paddingTop: insets.top + webTopInset + 8 }]}
      >
        <Pressable onPress={() => router.back()} hitSlop={12} accessibilityRole="button" accessibilityLabel="Back">
          <Feather name="arrow-left" size={24} color="#FFFFFF" />
        </Pressable>
        <Text style={styles.headerTitle} numberOfLines={1}>
          {shop.name}
        </Text>
        <View style={{ width: 24 }} />
      </LinearGradient>

      <ScrollView
        contentContainerStyle={{
          padding: 16,
          paddingBottom: insets.bottom + (showActions ? 120 : 32),
          gap: 16,
        }}
      >
        <StatusBadge status={shop.status} colors={colors} />

        <Section title="Vendor" colors={colors}>
          <VendorBlock detail={data} colors={colors} onPreviewImage={setPreviewImage} />
        </Section>

        <Section title="Shop" colors={colors}>
          <Field label="Name" value={shop.name} colors={colors} />
          <Field label="Slug" value={shop.slug} mono colors={colors} />
          <Field label="Address" value={shop.shopAddress ?? null} colors={colors} />
          <Field label="City" value={shop.city ?? null} colors={colors} />
          <Field label="Bio" value={shop.bio ?? null} colors={colors} />
        </Section>

        <Section title="Branding" colors={colors}>
          <BrandingBlock
            logoUrl={shop.logoUrl}
            bannerUrl={shop.bannerUrl}
            colors={colors}
            onPreviewImage={setPreviewImage}
          />
        </Section>

        <Section title="TIN / Tax compliance" colors={colors}>
          <Field label="TIN" value={shop.tinNumber ?? null} mono colors={colors} />
          <TinExpiryField
            tinExpiresAt={shop.tinExpiresAt ?? null}
            colors={colors}
          />
          <TinCertField
            url={shop.tinCertUrl ?? null}
            mime={shop.tinCertMime ?? null}
            colors={colors}
            onPreviewImage={setPreviewImage}
          />
          <Field
            label="Terms accepted"
            value={
              shop.termsAcceptedAt
                ? new Date(shop.termsAcceptedAt).toLocaleString()
                : "Never"
            }
            colors={colors}
          />
        </Section>

        <Section title="Status" colors={colors}>
          <Field
            label="Submitted"
            value={new Date(shop.createdAt).toLocaleString()}
            colors={colors}
          />
          {shop.approvedAt ? (
            <Field
              label="Approved"
              value={new Date(shop.approvedAt).toLocaleString()}
              colors={colors}
            />
          ) : null}
          {shop.status === "rejected" ? (
            <Field
              label="Rejected"
              value={new Date(shop.updatedAt).toLocaleString()}
              colors={colors}
            />
          ) : null}
          {shop.status === "suspended" ? (
            <Field
              label="Suspended"
              value={new Date(shop.updatedAt).toLocaleString()}
              colors={colors}
            />
          ) : null}
          {shop.rejectionReason ? (
            <View style={styles.rejectionCard}>
              <Text style={styles.rejectionLabel}>
                {shop.status === "rejected"
                  ? "Rejection reason"
                  : "Previous rejection reason"}
              </Text>
              <Text style={styles.rejectionBody}>{shop.rejectionReason}</Text>
            </View>
          ) : null}
        </Section>

        {shop.status !== "pending" ? (
          <Section title="Moderation" colors={colors}>
            <View style={{ gap: 10 }}>
              <ModButton
                icon="alert-triangle"
                label="Warn vendor"
                tone="warn"
                onPress={() => setWarnModalVisible(true)}
                disabled={moderationBusy}
                colors={colors}
              />
              {shop.status === "approved" ? (
                <ModButton
                  icon="eye-off"
                  label="Hide shop"
                  tone="hide"
                  onPress={handleHide}
                  loading={suspendMutation.isPending}
                  disabled={moderationBusy}
                  colors={colors}
                />
              ) : null}
              {shop.status === "suspended" ? (
                <ModButton
                  icon="play-circle"
                  label="Re-publish shop"
                  tone="approve"
                  onPress={handleRepublish}
                  loading={approveMutation.isPending}
                  disabled={moderationBusy}
                  colors={colors}
                />
              ) : null}
              {shop.status === "rejected" ? (
                <ModButton
                  icon="check-circle"
                  label="Approve shop"
                  tone="approve"
                  onPress={handleRepublish}
                  loading={approveMutation.isPending}
                  disabled={moderationBusy}
                  colors={colors}
                />
              ) : null}
              <ModButton
                icon="trash-2"
                label="Delete shop"
                tone="danger"
                onPress={handleDelete}
                loading={deleteMutation.isPending}
                disabled={moderationBusy}
                colors={colors}
              />
            </View>
          </Section>
        ) : null}

        <Section title="Review history" colors={colors}>
          <ReviewHistoryBlock events={data.events} colors={colors} />
        </Section>
      </ScrollView>

      {showActions ? (
        <View
          style={[
            styles.footer,
            { paddingBottom: Math.max(insets.bottom, 12) + 8 },
          ]}
        >
          <Pressable
            onPress={() => setRejectModalVisible(true)}
            style={[styles.footerBtn, styles.footerBtnReject]}
            disabled={approveMutation.isPending || rejectMutation.isPending}
            accessibilityRole="button"
            accessibilityLabel="Reject shop"
          >
            <Feather name="x-circle" size={18} color={colors.error} />
            <Text style={[styles.footerBtnText, { color: colors.error }]}>
              Reject
            </Text>
          </Pressable>
          <Pressable
            onPress={handleApprove}
            style={[styles.footerBtn, styles.footerBtnApprove]}
            disabled={approveMutation.isPending || rejectMutation.isPending}
            accessibilityRole="button"
            accessibilityLabel="Approve shop"
          >
            {approveMutation.isPending ? (
              <ActivityIndicator color="#FFFFFF" size="small" />
            ) : (
              <>
                <Feather name="check-circle" size={18} color="#FFFFFF" />
                <Text style={[styles.footerBtnText, { color: "#FFFFFF" }]}>
                  Approve
                </Text>
              </>
            )}
          </Pressable>
        </View>
      ) : null}

      <RejectShopModal
        visible={rejectModalVisible}
        shopName={shop.name}
        submitting={rejectMutation.isPending}
        onCancel={() => setRejectModalVisible(false)}
        onSubmit={handleReject}
      />

      <WarnShopModal
        visible={warnModalVisible}
        shopName={shop.name}
        submitting={warnMutation.isPending}
        onCancel={() => setWarnModalVisible(false)}
        onSubmit={handleWarn}
      />

      {previewImage ? (
        <ImageViewer
          visible
          imageUrl={previewImage}
          onClose={() => setPreviewImage(null)}
        />
      ) : null}
    </View>
  );
}

function Section({
  title,
  children,
  colors,
}: {
  title: string;
  children: React.ReactNode;
  colors: ColorPalette;
}) {
  const styles = createStyles(colors);
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      <View style={styles.sectionBody}>{children}</View>
    </View>
  );
}

function Field({
  label,
  value,
  mono = false,
  colors,
}: {
  label: string;
  value: string | null;
  mono?: boolean;
  colors: ColorPalette;
}) {
  const styles = createStyles(colors);
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <Text
        style={[
          styles.fieldValue,
          mono && styles.fieldValueMono,
          !value && styles.fieldValueMuted,
        ]}
      >
        {value && value.length > 0 ? value : "—"}
      </Text>
    </View>
  );
}

function VendorBlock({
  detail,
  colors,
  onPreviewImage,
}: {
  detail: AdminShopDetail;
  colors: ColorPalette;
  onPreviewImage: (uri: string) => void;
}) {
  const styles = createStyles(colors);
  const { shop, owner } = detail;
  const vendorPhoto = resolveImageUri(shop.vendorImageUrl ?? owner.profilePhoto);
  const fullName =
    [shop.vendorFirstName, shop.vendorLastName].filter(Boolean).join(" ") ||
    owner.name;
  const accountCreated = new Date(owner.createdAt).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });

  return (
    <View style={{ gap: 12 }}>
      <View style={styles.vendorRow}>
        {vendorPhoto ? (
          <Pressable
            onPress={() => onPreviewImage(vendorPhoto)}
            accessibilityRole="button"
            accessibilityLabel="View vendor photo"
          >
            <Image
              source={{ uri: vendorPhoto }}
              style={styles.vendorImage}
              contentFit="cover"
            />
          </Pressable>
        ) : (
          <View style={[styles.vendorImage, styles.vendorImageFallback]}>
            <Feather name="user" size={28} color={NAVY_TEXT_MUTED} />
          </View>
        )}
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.vendorName}>{fullName}</Text>
          <Text style={styles.vendorMeta}>{owner.email}</Text>
          <Text style={styles.vendorMetaSmall}>
            Member since {accountCreated}
          </Text>
        </View>
      </View>
      <Field
        label="First name"
        value={shop.vendorFirstName ?? null}
        colors={colors}
      />
      <Field
        label="Last name"
        value={shop.vendorLastName ?? null}
        colors={colors}
      />
    </View>
  );
}

function BrandingBlock({
  logoUrl,
  bannerUrl,
  colors,
  onPreviewImage,
}: {
  logoUrl: string | null | undefined;
  bannerUrl: string | null | undefined;
  colors: ColorPalette;
  onPreviewImage: (uri: string) => void;
}) {
  const styles = createStyles(colors);
  const logo = resolveImageUri(logoUrl);
  const banner = resolveImageUri(bannerUrl);
  return (
    <View style={{ gap: 12 }}>
      <View>
        <Text style={styles.fieldLabel}>Banner</Text>
        {banner ? (
          <Pressable
            onPress={() => onPreviewImage(banner)}
            accessibilityRole="button"
            accessibilityLabel="View shop banner"
          >
            <Image
              source={{ uri: banner }}
              style={styles.banner}
              contentFit="cover"
            />
          </Pressable>
        ) : (
          <View style={[styles.banner, styles.imagePlaceholder]}>
            <Feather name="image" size={20} color={NAVY_TEXT_MUTED} />
            <Text style={styles.placeholderText}>No banner uploaded</Text>
          </View>
        )}
      </View>
      <View>
        <Text style={styles.fieldLabel}>Logo</Text>
        {logo ? (
          <Pressable
            onPress={() => onPreviewImage(logo)}
            accessibilityRole="button"
            accessibilityLabel="View shop logo"
          >
            <Image
              source={{ uri: logo }}
              style={styles.logo}
              contentFit="cover"
            />
          </Pressable>
        ) : (
          <View style={[styles.logo, styles.imagePlaceholder]}>
            <Feather name="image" size={18} color={NAVY_TEXT_MUTED} />
          </View>
        )}
      </View>
    </View>
  );
}

function TinExpiryField({
  tinExpiresAt,
  colors,
}: {
  tinExpiresAt: string | null;
  colors: ColorPalette;
}) {
  const styles = createStyles(colors);
  if (!tinExpiresAt) {
    return <Field label="Expires" value={null} colors={colors} />;
  }
  const expiry = new Date(tinExpiresAt);
  const expired = !Number.isNaN(expiry.getTime()) && expiry.getTime() < Date.now();
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>Expires</Text>
      <Text
        style={[
          styles.fieldValue,
          expired && { color: colors.error },
        ]}
      >
        {expiry.toLocaleDateString()}
        {expired ? "  (expired)" : ""}
      </Text>
    </View>
  );
}

function TinCertField({
  url,
  mime,
  colors,
  onPreviewImage,
}: {
  url: string | null;
  mime: string | null;
  colors: ColorPalette;
  onPreviewImage: (uri: string) => void;
}) {
  const styles = createStyles(colors);
  if (!url) {
    return <Field label="Certificate" value={null} colors={colors} />;
  }
  const resolved = resolveImageUri(url) ?? url;
  const isImage = (mime ?? "").startsWith("image/");

  const handleOpen = async () => {
    if (isImage) {
      onPreviewImage(resolved);
      return;
    }
    // PDF / DOC / etc. open in the system browser. WebBrowser falls
    // back to Linking on platforms where the in-app browser isn't
    // available (e.g. some web targets).
    try {
      await WebBrowser.openBrowserAsync(resolved);
    } catch {
      void Linking.openURL(resolved);
    }
  };

  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>Certificate</Text>
      <Pressable
        onPress={handleOpen}
        style={styles.certBtn}
        accessibilityRole="button"
        accessibilityLabel="Open TIN certificate"
      >
        <Feather
          name={isImage ? "image" : "file-text"}
          size={18}
          color={colors.accent}
        />
        <Text style={styles.certBtnText} numberOfLines={1}>
          {isImage ? "View image" : "Open document"}
        </Text>
        <Feather name="external-link" size={16} color={colors.textMuted} />
      </Pressable>
      {mime ? <Text style={styles.fieldValueMuted}>{mime}</Text> : null}
    </View>
  );
}

function StatusBadge({
  status,
  colors,
}: {
  status: string;
  colors: ColorPalette;
}) {
  const styles = createStyles(colors);
  const palette: Record<string, { bg: string; fg: string; label: string }> = {
    pending: { bg: "#FEF3C7", fg: "#92400E", label: "Pending review" },
    approved: { bg: "#DCFCE7", fg: "#166534", label: "Approved" },
    rejected: { bg: "#FEE2E2", fg: "#991B1B", label: "Rejected" },
    suspended: { bg: "#E0E7FF", fg: "#3730A3", label: "Suspended" },
  };
  const tone = palette[status] ?? {
    bg: colors.surfaceLight,
    fg: colors.text,
    label: status,
  };
  return (
    <View style={[styles.statusBadge, { backgroundColor: tone.bg }]}>
      <Text style={[styles.statusBadgeText, { color: tone.fg }]}>
        {tone.label}
      </Text>
    </View>
  );
}

// Task #5 — filled action button used in the Moderation section. Colors are
// fixed (light-on-color) regardless of theme so they read clearly on the
// navy moderation card in both light and dark mode.
const MOD_BUTTON_TONES: Record<
  "warn" | "hide" | "approve" | "danger",
  string
> = {
  warn: "#D97706",
  hide: "#4F46E5",
  approve: "#16A34A",
  danger: "#DC2626",
};

function ModButton({
  icon,
  label,
  tone,
  onPress,
  disabled = false,
  loading = false,
  colors,
}: {
  icon: React.ComponentProps<typeof Feather>["name"];
  label: string;
  tone: keyof typeof MOD_BUTTON_TONES;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
  colors: ColorPalette;
}) {
  const styles = createStyles(colors);
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={[
        styles.modBtn,
        { backgroundColor: MOD_BUTTON_TONES[tone] },
        disabled && styles.modBtnDisabled,
      ]}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      {loading ? (
        <ActivityIndicator color="#FFFFFF" size="small" />
      ) : (
        <>
          <Feather name={icon} size={18} color="#FFFFFF" />
          <Text style={styles.modBtnText}>{label}</Text>
        </>
      )}
    </Pressable>
  );
}

/**
 * Task #248 — renders the moderation audit trail returned by
 * `GET /admin/shops/:id`. Events arrive newest-first from the server.
 * When the actor's user row was deleted (FK is `set null`) we surface a
 * "Removed admin" label so the row still reads coherently.
 */
function ReviewHistoryBlock({
  events,
  colors,
}: {
  events: ShopReviewEvent[];
  colors: ColorPalette;
}) {
  const styles = createStyles(colors);
  if (!events || events.length === 0) {
    return (
      <Text style={styles.historyEmpty}>
        No moderation actions have been taken on this shop yet.
      </Text>
    );
  }
  return (
    <View style={{ gap: 12 }}>
      {events.map((event) => (
        <ReviewHistoryRow key={event.id} event={event} colors={colors} />
      ))}
    </View>
  );
}

function ReviewHistoryRow({
  event,
  colors,
}: {
  event: ShopReviewEvent;
  colors: ColorPalette;
}) {
  const styles = createStyles(colors);
  const tone = REVIEW_ACTION_TONES[event.action] ?? {
    bg: colors.surfaceLight,
    fg: colors.text,
    icon: "activity" as const,
    label: event.action,
  };
  const actorLabel = event.actorName ?? "Removed admin";
  const when = new Date(event.createdAt).toLocaleString();
  return (
    <View style={styles.historyRow}>
      <View style={[styles.historyIcon, { backgroundColor: tone.bg }]}>
        <Feather name={tone.icon} size={14} color={tone.fg} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={styles.historyLine}>
          <Text style={[styles.historyAction, { color: NAVY_TEXT }]}>
            {tone.label}
          </Text>
          <Text style={styles.historyMeta}>{` by ${actorLabel}`}</Text>
        </Text>
        <Text style={styles.historyMeta}>{when}</Text>
        {event.reason ? (
          <Text style={styles.historyReason}>{event.reason}</Text>
        ) : null}
      </View>
    </View>
  );
}

const REVIEW_ACTION_TONES: Record<
  ShopReviewEvent["action"],
  { bg: string; fg: string; icon: React.ComponentProps<typeof Feather>["name"]; label: string }
> = {
  [ShopReviewEventAction.approve]: {
    bg: "#DCFCE7",
    fg: "#166534",
    icon: "check-circle",
    label: "Approved",
  },
  [ShopReviewEventAction.reject]: {
    bg: "#FEE2E2",
    fg: "#991B1B",
    icon: "x-circle",
    label: "Rejected",
  },
  [ShopReviewEventAction.suspend]: {
    bg: "#E0E7FF",
    fg: "#3730A3",
    icon: "pause-circle",
    label: "Suspended",
  },
  [ShopReviewEventAction.unsuspend]: {
    bg: "#DCFCE7",
    fg: "#166534",
    icon: "play-circle",
    label: "Unsuspended",
  },
  [ShopReviewEventAction.warn]: {
    bg: "#FEF3C7",
    fg: "#92400E",
    icon: "alert-triangle",
    label: "Warned",
  },
  [ShopReviewEventAction.delete]: {
    bg: "#FEE2E2",
    fg: "#991B1B",
    icon: "trash-2",
    label: "Deleted",
  },
};

// Cards on this screen mirror the header's navy surface. Like the header,
// they use fixed light-on-navy colors regardless of the active theme so the
// whole screen reads as one cohesive navy surface in both light and dark mode.
const NAVY_CARD = "#1F2937";
const NAVY_CARD_BORDER = "#334155";
const NAVY_INNER_SURFACE = "#334155";
const NAVY_PLACEHOLDER_BORDER = "#475569";
const NAVY_TEXT = "#F8FAFC";
const NAVY_TEXT_SECONDARY = "#CBD5E1";
const NAVY_TEXT_MUTED = "#94A3B8";

const createStyles = (c: ColorPalette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: c.background },
    center: { alignItems: "center", justifyContent: "center" },
    headerBar: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 16,
      paddingBottom: 12,
    },
    headerTitle: {
      fontSize: 18,
      fontFamily: "Inter_700Bold",
      color: "#FFFFFF",
      maxWidth: 220,
    },
    section: {
      backgroundColor: NAVY_CARD,
      borderRadius: 14,
      padding: 16,
      gap: 8,
      borderWidth: 1,
      borderColor: NAVY_CARD_BORDER,
    },
    sectionTitle: {
      fontSize: 12,
      fontFamily: "Inter_700Bold",
      color: NAVY_TEXT_MUTED,
      textTransform: "uppercase",
      letterSpacing: 1.2,
    },
    sectionBody: { gap: 10 },
    field: { gap: 4 },
    fieldLabel: {
      fontSize: 12,
      color: NAVY_TEXT_MUTED,
      fontFamily: "Inter_500Medium",
    },
    fieldValue: {
      fontSize: 14,
      color: NAVY_TEXT,
      fontFamily: "Inter_500Medium",
    },
    fieldValueMono: {
      fontFamily:
        Platform.OS === "ios" ? "Menlo" : Platform.OS === "android" ? "monospace" : "monospace",
    },
    fieldValueMuted: {
      color: NAVY_TEXT_MUTED,
      fontSize: 12,
      fontFamily: "Inter_400Regular",
    },
    vendorRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
    },
    vendorImage: {
      width: 64,
      height: 64,
      borderRadius: 32,
      backgroundColor: NAVY_INNER_SURFACE,
    },
    vendorImageFallback: {
      alignItems: "center",
      justifyContent: "center",
    },
    vendorName: {
      fontSize: 16,
      fontFamily: "Inter_700Bold",
      color: NAVY_TEXT,
    },
    vendorMeta: {
      fontSize: 13,
      color: NAVY_TEXT_SECONDARY,
      fontFamily: "Inter_400Regular",
    },
    vendorMetaSmall: {
      fontSize: 12,
      color: NAVY_TEXT_MUTED,
      fontFamily: "Inter_400Regular",
    },
    banner: {
      width: "100%",
      height: 120,
      borderRadius: 10,
      backgroundColor: NAVY_INNER_SURFACE,
    },
    logo: {
      width: 80,
      height: 80,
      borderRadius: 14,
      backgroundColor: NAVY_INNER_SURFACE,
    },
    imagePlaceholder: {
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderStyle: "dashed",
      borderColor: NAVY_PLACEHOLDER_BORDER,
      gap: 6,
    },
    placeholderText: {
      fontSize: 12,
      color: NAVY_TEXT_MUTED,
      fontFamily: "Inter_400Regular",
    },
    certBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingVertical: 12,
      paddingHorizontal: 14,
      borderRadius: 10,
      backgroundColor: c.accentMuted,
    },
    certBtnText: {
      flex: 1,
      fontSize: 14,
      fontFamily: "Inter_600SemiBold",
      color: c.accent,
    },
    modBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingVertical: 13,
      borderRadius: 12,
    },
    modBtnText: {
      fontSize: 15,
      fontFamily: "Inter_600SemiBold",
      color: "#FFFFFF",
    },
    modBtnDisabled: {
      opacity: 0.5,
    },
    statusBadge: {
      alignSelf: "flex-start",
      paddingHorizontal: 14,
      paddingVertical: 6,
      borderRadius: 999,
    },
    statusBadgeText: {
      fontSize: 12,
      fontFamily: "Inter_700Bold",
      textTransform: "uppercase",
      letterSpacing: 0.8,
    },
    rejectionCard: {
      backgroundColor: "#FEE2E2",
      borderRadius: 12,
      padding: 14,
      gap: 4,
    },
    rejectionLabel: {
      fontSize: 11,
      fontFamily: "Inter_700Bold",
      color: "#991B1B",
      textTransform: "uppercase",
      letterSpacing: 0.8,
    },
    rejectionBody: {
      fontSize: 14,
      color: "#7F1D1D",
      fontFamily: "Inter_400Regular",
      lineHeight: 20,
    },
    historyEmpty: {
      fontSize: 13,
      color: NAVY_TEXT_MUTED,
      fontFamily: "Inter_400Regular",
      fontStyle: "italic",
    },
    historyRow: {
      flexDirection: "row",
      gap: 12,
      alignItems: "flex-start",
    },
    historyIcon: {
      width: 28,
      height: 28,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
    },
    historyLine: {
      fontSize: 14,
      lineHeight: 18,
    },
    historyAction: {
      fontSize: 14,
      fontFamily: "Inter_700Bold",
    },
    historyMeta: {
      fontSize: 12,
      color: NAVY_TEXT_MUTED,
      fontFamily: "Inter_400Regular",
    },
    historyReason: {
      marginTop: 4,
      fontSize: 13,
      color: NAVY_TEXT,
      fontFamily: "Inter_400Regular",
      lineHeight: 18,
    },
    footer: {
      position: "absolute",
      left: 0,
      right: 0,
      bottom: 0,
      flexDirection: "row",
      gap: 12,
      paddingHorizontal: 16,
      paddingTop: 12,
      backgroundColor: c.background,
      borderTopWidth: 1,
      borderTopColor: c.border,
    },
    footerBtn: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingVertical: 14,
      borderRadius: 12,
    },
    footerBtnReject: {
      backgroundColor: c.errorMuted,
      borderWidth: 1,
      borderColor: c.error,
    },
    footerBtnApprove: {
      backgroundColor: "#16A34A",
    },
    footerBtnText: {
      fontSize: 15,
      fontFamily: "Inter_700Bold",
    },
    errorText: {
      fontSize: 14,
      fontFamily: "Inter_500Medium",
      color: c.textSecondary,
      textAlign: "center",
    },
    retryBtn: {
      backgroundColor: c.primary,
      paddingHorizontal: 24,
      paddingVertical: 12,
      borderRadius: 10,
    },
    retryBtnText: {
      fontSize: 14,
      fontFamily: "Inter_600SemiBold",
      color: "#FFFFFF",
    },
  });
