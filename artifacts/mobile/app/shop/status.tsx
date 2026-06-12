import React, { useCallback } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Feather } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { ColorPalette } from "@/constants/colors";
import { useColors } from "@/context/ThemeContext";
import { useShop } from "@/context/ShopContext";

/**
 * Lightweight "what's happening with my application" screen. Shown when the
 * user has a shop in `pending` or `rejected` state — `dashboard` takes over
 * once it's `approved`. Pull-to-refresh hits /shops/me so admins approving
 * during the review window are reflected without a full app reload.
 */
export default function ShopStatusScreen() {
  const colors = useColors();
  const styles = createStyles(colors);
  const insets = useSafeAreaInsets();
  const { shop, isLoading, refresh, setTargetShopId } = useShop();
  const [refreshing, setRefreshing] = React.useState(false);

  // Task #264 — pinned shop id flows through dashboard → status so an
  // admin's pending/rejected storefront B isn't shadowed by their
  // most-recent storefront A on the status screen or the resubmit
  // wizard.
  const { shopId: shopIdParam } = useLocalSearchParams<{ shopId?: string }>();
  const targetShopId = React.useMemo(() => {
    if (typeof shopIdParam !== "string") return null;
    const n = Number(shopIdParam);
    return Number.isInteger(n) && n > 0 ? n : null;
  }, [shopIdParam]);
  React.useEffect(() => {
    setTargetShopId(targetShopId);
    // Clear on unmount — see dashboard.tsx for the rationale. Without
    // this, navigating from the Manage flow back to the Profile tab
    // would leave ShopContext pinned to the managed shop, mis-routing
    // the "Switch to Shop" CTA to the wrong storefront.
    return () => setTargetShopId(null);
  }, [targetShopId, setTargetShopId]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await refresh();
    } finally {
      setRefreshing(false);
    }
  }, [refresh]);

  // Re-fetch whenever the screen comes into focus so a user returning from
  // checking their email gets the latest status without manual pull.
  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );

  if (!shop) {
    if (isLoading) {
      return (
        <View style={[styles.container, styles.center]}>
          <ActivityIndicator color={colors.primary} />
        </View>
      );
    }
    return (
      <View style={[styles.container, styles.center, { padding: 24 }]}>
        <Text style={styles.emptyText}>No shop application found.</Text>
        <Pressable
          style={styles.primaryBtn}
          onPress={() => router.replace("/shop/onboarding")}
        >
          <Text style={styles.primaryBtnText}>Open a shop</Text>
        </Pressable>
      </View>
    );
  }

  const isApproved = shop.status === "approved";
  const isRejected = shop.status === "rejected";
  const isSuspended = shop.status === "suspended";

  return (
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
        <Pressable onPress={() => router.replace("/(tabs)/profile")} hitSlop={12}>
          <Feather name="arrow-left" size={24} color={colors.white} />
        </Pressable>
        <Text style={styles.headerTitle}>{shop.name}</Text>
        <View style={{ width: 24 }} />
      </LinearGradient>

      <ScrollView
        contentContainerStyle={{ padding: 20, gap: 16 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.primary}
            colors={[colors.primary]}
          />
        }
      >
        <View
          style={[
            styles.statusCard,
            {
              borderColor: isRejected
                ? colors.error
                : isApproved
                ? colors.accent
                : colors.primary,
            },
          ]}
        >
          <View style={styles.statusHeader}>
            <Feather
              name={
                isApproved
                  ? "check-circle"
                  : isRejected
                  ? "alert-triangle"
                  : isSuspended
                  ? "pause-circle"
                  : "clock"
              }
              size={22}
              color={
                isApproved
                  ? colors.accent
                  : isRejected
                  ? colors.error
                  : colors.primary
              }
            />
            <Text style={styles.statusTitle}>
              {isApproved
                ? "Shop approved"
                : isRejected
                ? "Changes needed"
                : isSuspended
                ? "Shop suspended"
                : "Awaiting review"}
            </Text>
          </View>
          <Text style={styles.statusBody}>
            {isApproved
              ? "You're live! Open your dashboard to start adding products and managing orders."
              : isRejected
              ? "Our team reviewed your shop and asked for some adjustments before it can go live."
              : isSuspended
              ? "Your shop has been suspended. Please contact support if you believe this was a mistake."
              : "Thanks for applying! Our team is reviewing your shop. This usually takes a day or two."}
          </Text>
          {isRejected && shop.rejectionReason && (
            <View style={styles.reasonBox}>
              <Text style={styles.reasonLabel}>Reviewer note</Text>
              <Text style={styles.reasonText}>{shop.rejectionReason}</Text>
            </View>
          )}
        </View>

        {/* Task #5 — surface the latest admin warning. A warning doesn't
            change the shop's status, so this card can appear alongside any
            status (most often an otherwise-healthy approved shop). */}
        {shop.lastWarningMessage ? (
          <View style={styles.warningCard}>
            <View style={styles.warningHeader}>
              <Feather name="alert-triangle" size={18} color="#B45309" />
              <Text style={styles.warningTitle}>Warning from KUFA</Text>
            </View>
            <Text style={styles.warningText}>{shop.lastWarningMessage}</Text>
            {shop.lastWarningAt ? (
              <Text style={styles.warningMeta}>
                {new Date(shop.lastWarningAt).toLocaleString()}
              </Text>
            ) : null}
          </View>
        ) : null}

        {isApproved && (
          <Pressable
            style={styles.primaryBtn}
            onPress={() =>
              router.replace(
                targetShopId !== null
                  ? {
                      pathname: "/shop/dashboard",
                      params: { shopId: targetShopId.toString() },
                    }
                  : "/shop/dashboard",
              )
            }
          >
            <Text style={styles.primaryBtnText}>Open Dashboard</Text>
          </Pressable>
        )}

        {(shop.status === "pending" || isRejected) && (
          <Pressable
            style={styles.primaryBtn}
            onPress={() =>
              router.push({
                pathname: "/shop/apply",
                // Task #264 — forward the pinned shop id so the
                // resubmit wizard PATCHes THIS shop, not the owner's
                // most-recent shop.
                params: {
                  resubmit: isRejected ? "1" : "0",
                  ...(targetShopId !== null
                    ? { shopId: targetShopId.toString() }
                    : {}),
                },
              })
            }
          >
            <Text style={styles.primaryBtnText}>
              {isRejected ? "Update and resubmit" : "Edit application"}
            </Text>
          </Pressable>
        )}

        <View style={styles.summaryCard}>
          <SummaryRow label="Name" value={shop.name} />
          <SummaryRow label="Bio" value={shop.bio || "—"} />
          <SummaryRow label="City" value={shop.city || "—"} />
          <SummaryRow label="Slug" value={shop.slug} />
        </View>

        <Pressable
          style={[styles.secondaryBtn, { marginBottom: insets.bottom + 24 }]}
          onPress={() => router.replace("/(tabs)/profile")}
        >
          <Text style={styles.secondaryBtnText}>Back to profile</Text>
        </Pressable>
      </ScrollView>
    </View>
  );
}

function SummaryRow({ label, value }: { label: string; value: string }) {
  const colors = useColors();
  return (
    <View style={{ flexDirection: "row", paddingVertical: 6, gap: 12 }}>
      <Text style={{ color: colors.textMuted, width: 60, fontFamily: "Inter_400Regular", fontSize: 13 }}>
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
    center: { alignItems: "center", justifyContent: "center" },
    headerBar: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 16,
      paddingBottom: 14,
    },
    headerTitle: { color: c.white, fontSize: 18, fontFamily: "Inter_600SemiBold" },
    emptyText: { color: c.textMuted, marginBottom: 12, fontFamily: "Inter_400Regular" },
    statusCard: {
      borderWidth: 1,
      borderRadius: 12,
      padding: 16,
      backgroundColor: c.surface,
      gap: 8,
    },
    statusHeader: { flexDirection: "row", alignItems: "center", gap: 10 },
    statusTitle: { color: c.text, fontFamily: "Inter_600SemiBold", fontSize: 16 },
    statusBody: { color: c.textMuted, fontFamily: "Inter_400Regular", fontSize: 14, lineHeight: 20 },
    reasonBox: {
      marginTop: 8,
      padding: 12,
      borderRadius: 8,
      backgroundColor: c.surfaceLight,
      gap: 4,
    },
    reasonLabel: {
      color: c.error,
      fontFamily: "Inter_600SemiBold",
      fontSize: 12,
      textTransform: "uppercase",
      letterSpacing: 0.5,
    },
    reasonText: { color: c.text, fontFamily: "Inter_400Regular", fontSize: 14, lineHeight: 20 },
    warningCard: {
      borderWidth: 1,
      borderColor: "#F59E0B",
      borderRadius: 12,
      padding: 16,
      backgroundColor: "#FFF7EB",
      gap: 6,
    },
    warningHeader: { flexDirection: "row", alignItems: "center", gap: 8 },
    warningTitle: {
      color: "#92400E",
      fontFamily: "Inter_600SemiBold",
      fontSize: 15,
    },
    warningText: {
      color: "#7C2D12",
      fontFamily: "Inter_400Regular",
      fontSize: 14,
      lineHeight: 20,
    },
    warningMeta: {
      color: "#B45309",
      fontFamily: "Inter_400Regular",
      fontSize: 12,
    },
    summaryCard: {
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: 12,
      padding: 16,
      backgroundColor: c.surface,
    },
    primaryBtn: {
      backgroundColor: c.primary,
      paddingVertical: 14,
      borderRadius: 12,
      alignItems: "center",
    },
    primaryBtnText: { color: c.white, fontFamily: "Inter_600SemiBold", fontSize: 16 },
    secondaryBtn: {
      borderWidth: 1,
      borderColor: c.border,
      paddingVertical: 12,
      borderRadius: 12,
      alignItems: "center",
    },
    secondaryBtnText: { color: c.text, fontFamily: "Inter_500Medium", fontSize: 15 },
  });
