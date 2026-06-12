import React, { useCallback, useMemo } from "react";
import {
  ActivityIndicator,
  Alert,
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
import { useGetMyShopProducts } from "@workspace/api-client-react";

import type { ColorPalette } from "@/constants/colors";
import { useColors } from "@/context/ThemeContext";
import { useShop } from "@/context/ShopContext";

/**
 * Dashboard shell for an approved shop. Phase 3 will hang product CRUD off
 * here; for now we surface the subscription window, basic shop summary,
 * and entry points that hint at what's coming. Keeps the UX clear that
 * the shop is live without misleading the user about features that don't
 * exist yet.
 */
export default function ShopDashboardScreen() {
  const colors = useColors();
  const styles = createStyles(colors);
  const insets = useSafeAreaInsets();
  const { shop, refresh, isLoading, setTargetShopId } = useShop();
  const [refreshing, setRefreshing] = React.useState(false);

  // Task #264 — admins own multiple shops. The Manage flow pushes the
  // tapped shop's id as a route param so the dashboard refreshes,
  // edits, and status-redirect all stay scoped to THAT shop instead
  // of falling back to the owner's most recently created storefront.
  const { shopId: shopIdParam } = useLocalSearchParams<{ shopId?: string }>();
  const targetShopId = React.useMemo(() => {
    if (typeof shopIdParam !== "string") return null;
    const n = Number(shopIdParam);
    return Number.isInteger(n) && n > 0 ? n : null;
  }, [shopIdParam]);
  React.useEffect(() => {
    setTargetShopId(targetShopId);
    // Clear the global pin when leaving the Manage flow so other entry
    // points (Profile tab "Switch to Shop", auth-state refresh, etc.)
    // fall back to the historical "latest owned shop" default. The
    // seq-guard inside ShopContext.refresh() prevents the brief
    // unscoped refresh during a Manage→Manage hop from clobbering the
    // next scoped one.
    return () => setTargetShopId(null);
  }, [targetShopId, setTargetShopId]);

  // We pull the first page only; per-status counts come from separate
  // queries and the full list lives on the manage-products screen. Limit is
  // 1 because we just want each `total` badge, not the inventory rows.
  //
  // Scope every count to the managed shop's id (Task #256/#264). `shop` here
  // is already pinned to the storefront being managed, so counts always match
  // the dashboard header instead of leaking the owner's most-recent shop.
  const isApproved = shop?.status === "approved";
  const scopedShopId = shop?.id;
  const productsQuery = useGetMyShopProducts(
    { page: 1, limit: 1, shopId: scopedShopId },
    { query: { enabled: isApproved, staleTime: 30_000 } },
  );
  const activeQuery = useGetMyShopProducts(
    { page: 1, limit: 1, status: "active", shopId: scopedShopId },
    { query: { enabled: isApproved, staleTime: 30_000 } },
  );
  const draftQuery = useGetMyShopProducts(
    { page: 1, limit: 1, status: "draft", shopId: scopedShopId },
    { query: { enabled: isApproved, staleTime: 30_000 } },
  );
  const pausedQuery = useGetMyShopProducts(
    { page: 1, limit: 1, status: "paused", shopId: scopedShopId },
    { query: { enabled: isApproved, staleTime: 30_000 } },
  );
  const soldOutQuery = useGetMyShopProducts(
    { page: 1, limit: 1, status: "sold_out", shopId: scopedShopId },
    { query: { enabled: isApproved, staleTime: 30_000 } },
  );

  const productCounts = useMemo(
    () => ({
      total: productsQuery.data?.total ?? 0,
      active: activeQuery.data?.total ?? 0,
      drafts: draftQuery.data?.total ?? 0,
      paused: pausedQuery.data?.total ?? 0,
      soldOut: soldOutQuery.data?.total ?? 0,
    }),
    [
      productsQuery.data,
      activeQuery.data,
      draftQuery.data,
      pausedQuery.data,
      soldOutQuery.data,
    ],
  );
  const productsLoading =
    productsQuery.isLoading ||
    activeQuery.isLoading ||
    draftQuery.isLoading ||
    pausedQuery.isLoading ||
    soldOutQuery.isLoading;

  // Pull the refetch functions out into stable refs so the callbacks below
  // don't re-create on every query result update. React Query result objects
  // are reference-unstable across renders; depending on `productsQuery`
  // directly causes the focus effect to re-fire each time data changes,
  // which then triggers another refetch — a feedback loop. The `.refetch`
  // callbacks themselves are stable for a given query instance.
  const refetchProducts = productsQuery.refetch;
  const refetchActive = activeQuery.refetch;
  const refetchDraft = draftQuery.refetch;
  const refetchPaused = pausedQuery.refetch;
  const refetchSoldOut = soldOutQuery.refetch;

  useFocusEffect(
    useCallback(() => {
      void refresh();
      // The dashboard is the place users come back to after add/edit/delete,
      // so always refetch the totals to reflect their latest changes.
      void refetchProducts();
      void refetchActive();
      void refetchDraft();
      void refetchPaused();
      void refetchSoldOut();
    }, [
      refresh,
      refetchProducts,
      refetchActive,
      refetchDraft,
      refetchPaused,
      refetchSoldOut,
    ]),
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        refresh(),
        refetchProducts(),
        refetchActive(),
        refetchDraft(),
        refetchPaused(),
        refetchSoldOut(),
      ]);
    } finally {
      setRefreshing(false);
    }
  }, [
    refresh,
    refetchProducts,
    refetchActive,
    refetchDraft,
    refetchPaused,
    refetchSoldOut,
  ]);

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
        <Text style={styles.emptyText}>You don't have a shop yet.</Text>
        <Pressable
          style={styles.primaryBtn}
          onPress={() => router.replace("/shop/onboarding")}
        >
          <Text style={styles.primaryBtnText}>Open a shop</Text>
        </Pressable>
      </View>
    );
  }

  // Non-approved shops belong on the status screen, not the dashboard.
  if (shop.status !== "approved") {
    return <RedirectToStatus shopId={targetShopId} />;
  }

  const subEnds = shop.subscriptionEndsAt
    ? new Date(shop.subscriptionEndsAt)
    : null;
  const daysLeft = subEnds
    ? Math.max(
        0,
        Math.ceil((subEnds.getTime() - Date.now()) / (1000 * 60 * 60 * 24)),
      )
    : null;

  // Phase 5 — derive the banner copy + a flag for whether the public
  // surfaces are currently hiding this shop. The owner needs to understand
  // both why their shop has dropped off (`past_due` / `expired`) and what
  // their next action is (renew, when payments wire up).
  const subStatus = shop.subscriptionStatus;
  const inWindow =
    (subStatus === "launch_free" || subStatus === "active") &&
    subEnds !== null &&
    subEnds.getTime() > Date.now();
  // Task #246 — admin-owned approved shops bypass the Phase 5 subscription
  // gate on the server (`getEffectiveShopVisibility` returns visible with
  // source=admin_override), so the dashboard must mirror that bypass and
  // never label them "hidden from buyers" or push a "renew" CTA. The wire
  // field `ownerIsAdmin` is what the API stamps on every Shop response.
  const isAdminShop = shop.ownerIsAdmin === true && shop.status === "approved";
  const hiddenFromBuyers =
    !isAdminShop &&
    !inWindow &&
    (subStatus === "past_due" ||
      subStatus === "expired" ||
      subStatus === "none" ||
      subEnds === null ||
      (subEnds !== null && subEnds.getTime() <= Date.now()));

  let bannerLabel = "Shop status";
  let bannerTitle = `Live · @${shop.slug}`;
  let bannerSubtitle: string | null = null;
  let showRenewCta = false;

  if (isAdminShop) {
    // Admin-owned shop: visibility is unconditional (Task #246), so we show
    // the live badge with an "always visible" subtitle and never offer a
    // renew action — there is no subscription to renew for this shop.
    bannerSubtitle = "Admin shop · always visible";
  } else if (subStatus === "launch_free" && inWindow && daysLeft !== null) {
    bannerSubtitle = `Free intro period — ${daysLeft} day${
      daysLeft === 1 ? "" : "s"
    } left`;
  } else if (subStatus === "active" && inWindow) {
    bannerSubtitle = "Subscription · Active";
  } else if (subStatus === "past_due") {
    bannerLabel = "Action needed";
    bannerTitle = "Hidden from buyers";
    bannerSubtitle =
      "Payment past due — your shop is hidden from buyers until you renew.";
    showRenewCta = true;
  } else if (subStatus === "expired") {
    bannerLabel = "Action needed";
    bannerTitle = "Subscription expired";
    bannerSubtitle = "Renew to make your shop visible again.";
    showRenewCta = true;
  } else if (subStatus === "none") {
    bannerLabel = "Action needed";
    bannerTitle = "No active subscription";
    bannerSubtitle = "Start a subscription to make your shop visible.";
    showRenewCta = true;
  } else if (hiddenFromBuyers) {
    // launch_free / active but the window has elapsed.
    bannerLabel = "Action needed";
    bannerTitle = "Window ended";
    bannerSubtitle = "Renew to keep your shop visible to buyers.";
    showRenewCta = true;
  }

  const onRenewPress = () => {
    Alert.alert(
      "Coming soon",
      "Subscription renewal is launching soon. We'll notify you when it goes live.",
    );
  };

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
        contentContainerStyle={{ padding: 20, gap: 16, paddingBottom: insets.bottom + 32 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.primary}
            colors={[colors.primary]}
          />
        }
      >
        <LinearGradient
          colors={
            hiddenFromBuyers ? [colors.error, "#E8A76F"] : colors.gradient
          }
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.heroCard}
        >
          <Text style={styles.heroLabel}>{bannerLabel}</Text>
          <Text style={styles.heroTitle}>{bannerTitle}</Text>
          {bannerSubtitle && (
            <Text style={styles.heroSubtitle}>{bannerSubtitle}</Text>
          )}
          {showRenewCta && (
            <Pressable
              testID="shop-renew-cta"
              onPress={onRenewPress}
              style={styles.renewBtn}
            >
              <Text style={styles.renewBtnText}>Renew (coming soon)</Text>
            </Pressable>
          )}
        </LinearGradient>

        {/* Task #5 — surface the latest admin warning here too. Approved shops
            land on this dashboard (not /shop/status), so without this card a
            warned vendor would only see the warning in their notifications. */}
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

        <View style={styles.productsCard}>
          <View style={styles.productsHeaderRow}>
            <View style={styles.productsHeaderText}>
              <Feather name="box" size={20} color={colors.primary} />
              <Text style={styles.productsTitle}>Products</Text>
            </View>
            {productsLoading && (
              <ActivityIndicator size="small" color={colors.primary} />
            )}
          </View>
          <View style={styles.productsStatsRow}>
            <ProductStat
              label="Total"
              value={productCounts.total}
              colors={colors}
            />
            <ProductStat
              label="Active"
              value={productCounts.active}
              colors={colors}
              accent
            />
            <ProductStat
              label="Drafts"
              value={productCounts.drafts}
              colors={colors}
            />
            <ProductStat
              label="Paused"
              value={productCounts.paused}
              colors={colors}
            />
            <ProductStat
              label="Sold out"
              value={productCounts.soldOut}
              colors={colors}
            />
          </View>
          <View style={styles.productsButtonsRow}>
            <Pressable
              style={[styles.productsButton, styles.productsButtonPrimary]}
              onPress={() => router.push("/shop/manage-products")}
            >
              <Feather name="list" size={16} color={colors.white} />
              <Text style={styles.productsButtonPrimaryText}>
                Manage products
              </Text>
            </Pressable>
            <Pressable
              style={[styles.productsButton, styles.productsButtonSecondary]}
              onPress={() => router.push("/shop/add-shop-product")}
            >
              <Feather name="plus" size={16} color={colors.primary} />
              <Text style={styles.productsButtonSecondaryText}>Add new</Text>
            </Pressable>
          </View>
        </View>

        <View style={styles.actionGrid}>
          <ActionTile
            icon="bar-chart-2"
            label="Insights"
            sub="Sales & messages"
            onPress={() => router.push("/shop/insights")}
            colors={colors}
          />
          <ActionTile
            icon="edit-3"
            label="Edit shop"
            sub="Bio, branding, vendor"
            onPress={() => router.push("/shop/edit")}
            colors={colors}
          />
          <ActionTile
            icon="settings"
            label="Settings"
            sub="Notifications & more"
            onPress={() => router.push("/shop/settings")}
            colors={colors}
          />
        </View>

        {shop.ownerIsAdmin ? (
          <Pressable
            onPress={() => router.push("/shop/apply?fresh=1")}
            style={({ pressed }) => [
              styles.adminPill,
              pressed && { opacity: 0.7 },
            ]}
            accessibilityLabel="Apply for another shop (admin)"
          >
            <Feather name="plus-circle" size={16} color={colors.white} />
            <Text style={styles.adminPillText}>
              Admin: apply for another shop
            </Text>
            <Feather name="chevron-right" size={16} color={colors.white} />
          </Pressable>
        ) : null}

        <View style={styles.summaryCard}>
          <SummaryRow label="Bio" value={shop.bio || "—"} />
          <SummaryRow label="City" value={shop.city || "—"} />
          <SummaryRow label="Approved" value={fmtDate(shop.approvedAt)} />
        </View>
      </ScrollView>
    </View>
  );
}

function RedirectToStatus({ shopId }: { shopId: number | null }) {
  React.useEffect(() => {
    // Forward the pinned shop id so the status screen continues to
    // operate on the same storefront instead of snapping back to the
    // owner's most recent shop (Task #264).
    if (shopId !== null) {
      router.replace({
        pathname: "/shop/status",
        params: { shopId: shopId.toString() },
      });
    } else {
      router.replace("/shop/status");
    }
  }, [shopId]);
  return null;
}

function ActionTile({
  icon,
  label,
  sub,
  onPress,
  disabled,
  colors,
}: {
  icon: keyof typeof Feather.glyphMap;
  label: string;
  sub: string;
  onPress?: () => void;
  disabled?: boolean;
  colors: ColorPalette;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || !onPress}
      style={({ pressed }) => ({
        flexBasis: "48%",
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: 12,
        padding: 14,
        backgroundColor: colors.card,
        gap: 6,
        opacity: disabled ? 0.55 : pressed ? 0.7 : 1,
      })}
    >
      <Feather name={icon} size={20} color={colors.primary} />
      <Text
        style={{
          color: colors.text,
          fontFamily: "Inter_600SemiBold",
          fontSize: 14,
        }}
      >
        {label}
      </Text>
      <Text
        style={{ color: colors.textMuted, fontFamily: "Inter_400Regular", fontSize: 11 }}
      >
        {sub}
      </Text>
    </Pressable>
  );
}

function ProductStat({
  label,
  value,
  colors,
  accent,
}: {
  label: string;
  value: number;
  colors: ColorPalette;
  accent?: boolean;
}) {
  return (
    <View
      style={{
        flex: 1,
        alignItems: "center",
        paddingVertical: 8,
      }}
    >
      <Text
        style={{
          color: accent ? colors.primary : colors.text,
          fontFamily: "Inter_700Bold",
          fontSize: 22,
        }}
      >
        {value}
      </Text>
      <Text
        style={{
          color: colors.textMuted,
          fontFamily: "Inter_500Medium",
          fontSize: 11,
          textTransform: "uppercase",
          letterSpacing: 0.5,
          marginTop: 2,
        }}
      >
        {label}
      </Text>
    </View>
  );
}

function SummaryRow({ label, value }: { label: string; value: string }) {
  const colors = useColors();
  return (
    <View style={{ flexDirection: "row", paddingVertical: 6, gap: 12 }}>
      <Text style={{ color: colors.textMuted, width: 80, fontFamily: "Inter_400Regular", fontSize: 13 }}>
        {label}
      </Text>
      <Text style={{ flex: 1, color: colors.text, fontFamily: "Inter_500Medium", fontSize: 14 }}>
        {value}
      </Text>
    </View>
  );
}

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleDateString();
  } catch {
    return "—";
  }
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
    heroCard: { padding: 18, borderRadius: 14, gap: 4 },
    heroLabel: {
      color: "rgba(255,255,255,0.8)",
      fontFamily: "Inter_500Medium",
      fontSize: 12,
      textTransform: "uppercase",
      letterSpacing: 0.5,
    },
    heroTitle: { color: c.white, fontFamily: "Inter_700Bold", fontSize: 22 },
    heroSubtitle: {
      color: "rgba(255,255,255,0.85)",
      fontFamily: "Inter_400Regular",
      fontSize: 13,
      marginTop: 4,
    },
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
    renewBtn: {
      marginTop: 12,
      alignSelf: "flex-start",
      backgroundColor: "rgba(255,255,255,0.18)",
      borderColor: "rgba(255,255,255,0.55)",
      borderWidth: 1,
      paddingVertical: 8,
      paddingHorizontal: 14,
      borderRadius: 999,
    },
    renewBtnText: {
      color: c.white,
      fontFamily: "Inter_600SemiBold",
      fontSize: 13,
    },
    actionGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 12,
      justifyContent: "space-between",
    },
    adminPill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      backgroundColor: c.accent,
      borderRadius: 999,
      paddingHorizontal: 14,
      paddingVertical: 10,
    },
    adminPillText: {
      flex: 1,
      color: c.white,
      fontFamily: "Inter_700Bold",
      fontSize: 13,
    },
    summaryCard: {
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: 12,
      padding: 16,
      backgroundColor: c.card,
    },
    productsCard: {
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: 14,
      padding: 16,
      backgroundColor: c.card,
      gap: 12,
    },
    productsHeaderRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    productsHeaderText: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    productsTitle: {
      color: c.text,
      fontFamily: "Inter_600SemiBold",
      fontSize: 16,
    },
    productsStatsRow: {
      flexDirection: "row",
      borderTopWidth: 1,
      borderBottomWidth: 1,
      borderColor: c.border,
    },
    productsButtonsRow: {
      flexDirection: "row",
      gap: 10,
    },
    productsButton: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      paddingVertical: 12,
      borderRadius: 10,
    },
    productsButtonPrimary: {
      backgroundColor: c.primary,
    },
    productsButtonPrimaryText: {
      color: c.white,
      fontFamily: "Inter_600SemiBold",
      fontSize: 14,
    },
    productsButtonSecondary: {
      borderWidth: 1,
      borderColor: c.primary,
      backgroundColor: "transparent",
    },
    productsButtonSecondaryText: {
      color: c.primary,
      fontFamily: "Inter_600SemiBold",
      fontSize: 14,
    },
    primaryBtn: {
      backgroundColor: c.primary,
      paddingVertical: 14,
      paddingHorizontal: 24,
      borderRadius: 12,
      alignItems: "center",
    },
    primaryBtnText: { color: c.white, fontFamily: "Inter_600SemiBold", fontSize: 16 },
  });
