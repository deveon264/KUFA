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
import { router, useFocusEffect } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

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
  const { shop, refresh, isLoading } = useShop();
  const [refreshing, setRefreshing] = React.useState(false);

  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await refresh();
    } finally {
      setRefreshing(false);
    }
  }, [refresh]);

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
    return <RedirectToStatus />;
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
          colors={colors.gradient}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.heroCard}
        >
          <Text style={styles.heroLabel}>Shop status</Text>
          <Text style={styles.heroTitle}>Live · @{shop.slug}</Text>
          {shop.subscriptionStatus === "launch_free" && daysLeft !== null && (
            <Text style={styles.heroSubtitle}>
              Launch-free window · {daysLeft} day{daysLeft === 1 ? "" : "s"} left
            </Text>
          )}
          {shop.subscriptionStatus === "active" && (
            <Text style={styles.heroSubtitle}>Subscription · Active</Text>
          )}
          {shop.subscriptionStatus === "none" && (
            <Text style={styles.heroSubtitle}>No active subscription yet</Text>
          )}
        </LinearGradient>

        <View style={styles.actionGrid}>
          <ActionTile
            icon="box"
            label="Products"
            sub="Coming in Phase 3"
            disabled
            colors={colors}
          />
          <ActionTile
            icon="bar-chart-2"
            label="Insights"
            sub="Coming soon"
            disabled
            colors={colors}
          />
          <ActionTile
            icon="edit-3"
            label="Edit shop"
            sub="After Phase 3 unlock"
            disabled
            colors={colors}
          />
          <ActionTile
            icon="settings"
            label="Settings"
            sub="Coming soon"
            disabled
            colors={colors}
          />
        </View>

        <View style={styles.summaryCard}>
          <SummaryRow label="Bio" value={shop.bio || "—"} />
          <SummaryRow label="City" value={shop.city || "—"} />
          <SummaryRow label="Approved" value={fmtDate(shop.approvedAt)} />
        </View>
      </ScrollView>
    </View>
  );
}

function RedirectToStatus() {
  React.useEffect(() => {
    router.replace("/shop/status");
  }, []);
  return null;
}

function ActionTile({
  icon,
  label,
  sub,
  disabled,
  colors,
}: {
  icon: keyof typeof Feather.glyphMap;
  label: string;
  sub: string;
  disabled?: boolean;
  colors: ColorPalette;
}) {
  return (
    <View
      style={{
        flexBasis: "48%",
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: 12,
        padding: 14,
        backgroundColor: colors.surface,
        gap: 6,
        opacity: disabled ? 0.55 : 1,
      }}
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
    actionGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 12,
      justifyContent: "space-between",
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
      paddingHorizontal: 24,
      borderRadius: 12,
      alignItems: "center",
    },
    primaryBtnText: { color: c.white, fontFamily: "Inter_600SemiBold", fontSize: 16 },
  });
