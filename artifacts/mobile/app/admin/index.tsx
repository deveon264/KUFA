import React, { useCallback, useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Image } from "expo-image";
import { Feather } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { router, useFocusEffect } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useColors } from "@/context/ThemeContext";
import type { ColorPalette } from "@/constants/colors";
import { resolveImageUri } from "@/lib/imageUrl";
import {
  AdminListShopsStatus,
  useAdminListShops,
  type AdminListShopsStatus as AdminListShopsStatusValue,
  type Shop,
} from "@workspace/api-client-react";

const PAGE_SIZE = 20;

type TabId = AdminListShopsStatusValue;

const TABS: ReadonlyArray<{ id: TabId; label: string }> = [
  { id: AdminListShopsStatus.pending, label: "Pending" },
  { id: AdminListShopsStatus.approved, label: "Approved" },
  { id: AdminListShopsStatus.rejected, label: "Rejected" },
  { id: AdminListShopsStatus.suspended, label: "Suspended" },
];

/**
 * Admin shop-review home (Task #239).
 *
 * Four tabs map 1:1 to the `Shop.status` enum so admins can triage by
 * lifecycle bucket. Each tab uses the same paginated `useAdminListShops`
 * hook with a different `status` filter, which means React Query caches
 * each bucket independently — switching tabs is instant after the first
 * load, and the count badge for each tab comes from the bucket's own
 * `total` so badges stay accurate without extra requests.
 */
export default function AdminShopsScreen() {
  const colors = useColors();
  const styles = createStyles(colors);
  const insets = useSafeAreaInsets();
  const webTopInset = Platform.OS === "web" ? 67 : 0;
  const webBottomInset = Platform.OS === "web" ? 34 : 0;

  const [activeTab, setActiveTab] = useState<TabId>(AdminListShopsStatus.pending);

  return (
    <View style={styles.container}>
      <LinearGradient
        // Distinct slate palette for the admin surface — the task brief
        // calls for a clearly different chrome from the buyer-facing
        // orange/teal so reviewers always know they're in admin tools.
        colors={["#1F2937", "#334155"] as const}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={[styles.headerBar, { paddingTop: insets.top + webTopInset + 8 }]}
      >
        <Pressable
          onPress={() => router.replace("/(tabs)/profile")}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel="Back"
        >
          <Feather name="arrow-left" size={24} color="#FFFFFF" />
        </Pressable>
        <View style={styles.headerTitleWrap}>
          <Text style={styles.headerOverline}>Admin</Text>
          <Text style={styles.headerTitle}>Shop Reviews</Text>
        </View>
        <View style={{ width: 24 }} />
      </LinearGradient>

      <View style={styles.tabsRow}>
        {TABS.map((tab) => (
          <AdminTabButton
            key={tab.id}
            tab={tab}
            active={tab.id === activeTab}
            onPress={() => setActiveTab(tab.id)}
            colors={colors}
          />
        ))}
      </View>

      <AdminShopList
        key={activeTab}
        status={activeTab}
        bottomInset={insets.bottom + webBottomInset + 24}
        colors={colors}
      />
    </View>
  );
}

interface AdminTabButtonProps {
  tab: { id: TabId; label: string };
  active: boolean;
  onPress: () => void;
  colors: ColorPalette;
}

/**
 * Header tab pill. The count badge is a small `useAdminListShops` query
 * scoped to a single row (limit=1) so we get the bucket's `total`
 * without paying for a full first page on every tab the user hasn't
 * opened yet.
 */
function AdminTabButton({ tab, active, onPress, colors }: AdminTabButtonProps) {
  const styles = createStyles(colors);
  const { data } = useAdminListShops({ status: tab.id, page: 1, limit: 1 });
  const count = data?.total ?? 0;

  return (
    <Pressable
      onPress={onPress}
      style={[styles.tabBtn, active && styles.tabBtnActive]}
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
    >
      <Text style={[styles.tabText, active && styles.tabTextActive]}>
        {tab.label}
      </Text>
      <View style={[styles.tabBadge, active && styles.tabBadgeActive]}>
        <Text style={[styles.tabBadgeText, active && styles.tabBadgeTextActive]}>
          {count}
        </Text>
      </View>
    </Pressable>
  );
}

interface AdminShopListProps {
  status: TabId;
  bottomInset: number;
  colors: ColorPalette;
}

/**
 * Paginated shop list for the active tab. We accumulate pages into a
 * local array (rather than relying on React Query's infinite query
 * variant) so we can cleanly invalidate on focus / pull-to-refresh and
 * reset back to page 1 when the user switches tabs (handled by the
 * parent's `key={activeTab}` remount).
 */
function AdminShopList({ status, bottomInset, colors }: AdminShopListProps) {
  const styles = createStyles(colors);
  const [page, setPage] = useState(1);
  const [accumulated, setAccumulated] = useState<Shop[]>([]);
  const [refreshing, setRefreshing] = useState(false);

  const { data, isLoading, isFetching, refetch } = useAdminListShops({
    status,
    page,
    limit: PAGE_SIZE,
  });

  // Stitch pages together. Resetting on `data?.page === 1` lets a
  // pull-to-refresh (which sets page back to 1 and refetches) cleanly
  // replace the accumulated list without leaving stale rows behind.
  React.useEffect(() => {
    if (!data) return;
    if (data.page === 1) {
      setAccumulated(data.shops);
    } else {
      setAccumulated((prev) => {
        const seen = new Set(prev.map((s) => s.id));
        const next = data.shops.filter((s) => !seen.has(s.id));
        return [...prev, ...next];
      });
    }
  }, [data]);

  // Re-fetch on focus so an admin returning from a detail screen sees
  // their just-approved / just-rejected row leave the bucket without a
  // manual pull. We only invalidate page 1 (the cheapest call) and let
  // the effect above handle replacing accumulated rows.
  useFocusEffect(
    useCallback(() => {
      setPage(1);
      void refetch();
    }, [refetch]),
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      setPage(1);
      await refetch();
    } finally {
      setRefreshing(false);
    }
  }, [refetch]);

  const totalPages = data?.totalPages ?? 1;
  const canLoadMore = page < totalPages && !isFetching;

  const handleEndReached = useCallback(() => {
    if (canLoadMore) {
      setPage((p) => p + 1);
    }
  }, [canLoadMore]);

  const renderItem = useCallback(
    ({ item }: { item: Shop }) => (
      <AdminShopRow shop={item} colors={colors} />
    ),
    [colors],
  );

  if (isLoading && accumulated.length === 0) {
    return (
      <View style={[styles.flex1, styles.center]}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  return (
    <FlatList
      data={accumulated}
      keyExtractor={(item) => String(item.id)}
      renderItem={renderItem}
      contentContainerStyle={{ padding: 16, paddingBottom: bottomInset }}
      ItemSeparatorComponent={() => <View style={{ height: 12 }} />}
      onEndReachedThreshold={0.4}
      onEndReached={handleEndReached}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={onRefresh}
          tintColor={colors.primary}
          colors={[colors.primary]}
        />
      }
      ListEmptyComponent={
        <View style={[styles.center, { padding: 40 }]}>
          <Feather name="inbox" size={36} color={colors.textMuted} />
          <Text style={styles.emptyText}>No shops in this bucket.</Text>
        </View>
      }
      ListFooterComponent={
        isFetching && accumulated.length > 0 ? (
          <View style={{ paddingVertical: 16 }}>
            <ActivityIndicator color={colors.primary} />
          </View>
        ) : null
      }
    />
  );
}

interface AdminShopRowProps {
  shop: Shop;
  colors: ColorPalette;
}

function AdminShopRow({ shop, colors }: AdminShopRowProps) {
  const styles = createStyles(colors);
  const logoUri = resolveImageUri(shop.logoUrl);
  const vendorName =
    [shop.vendorFirstName, shop.vendorLastName].filter(Boolean).join(" ") ||
    shop.ownerName ||
    "Unknown applicant";

  return (
    <Pressable
      // expo-router typed routes haven't been regenerated for /admin/shop
      // yet — typegen runs on `expo start`. Cast keeps strict typecheck
      // happy without disabling typed routes for the whole project.
      onPress={() => router.push(`/admin/shop/${shop.id}` as never)}
      style={styles.shopRowPressable}
      accessibilityRole="button"
      accessibilityLabel={`Review shop ${shop.name}`}
    >
      <LinearGradient
        // Match the admin header chrome exactly so review rows read as part
        // of the same surface — same slate gradient + light text, applied in
        // both themes (the header is theme-independent navy too).
        colors={["#1F2937", "#334155"] as const}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={styles.shopRow}
      >
        {logoUri ? (
          <Image source={{ uri: logoUri }} style={styles.shopLogo} contentFit="cover" />
        ) : (
          <View style={[styles.shopLogo, styles.shopLogoFallback]}>
            <Feather name="briefcase" size={20} color="#94A3B8" />
          </View>
        )}
        <View style={styles.shopRowBody}>
          <Text style={styles.shopName} numberOfLines={1}>
            {shop.name}
          </Text>
          <Text style={styles.shopSub} numberOfLines={1}>
            {vendorName}
            {shop.city ? ` • ${shop.city}` : ""}
          </Text>
          <Text style={styles.shopMeta}>
            Submitted {formatRelativeTime(shop.createdAt)}
          </Text>
        </View>
        <Feather name="chevron-right" size={20} color="#94A3B8" />
      </LinearGradient>
    </Pressable>
  );
}

/**
 * Compact relative-time formatter — "3 days ago", "2 hours ago", etc.
 * The admin triage queue cares about how stale a submission is far more
 * than the exact wall-clock date, so the row uses this instead of
 * `toLocaleDateString`.
 */
function formatRelativeTime(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "—";
  const diffMs = Date.now() - then;
  const seconds = Math.max(0, Math.round(diffMs / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days} day${days === 1 ? "" : "s"} ago`;
  const months = Math.round(days / 30);
  if (months < 12) return `${months} month${months === 1 ? "" : "s"} ago`;
  const years = Math.round(months / 12);
  return `${years} year${years === 1 ? "" : "s"} ago`;
}

const createStyles = (c: ColorPalette) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: c.background,
    },
    flex1: { flex: 1 },
    center: { alignItems: "center", justifyContent: "center" },
    headerBar: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 16,
      paddingBottom: 12,
    },
    headerTitleWrap: {
      alignItems: "center",
    },
    headerOverline: {
      fontSize: 11,
      fontFamily: "Inter_600SemiBold",
      color: "#94A3B8",
      letterSpacing: 1.2,
      textTransform: "uppercase",
    },
    headerTitle: {
      fontSize: 18,
      fontFamily: "Inter_700Bold",
      color: "#FFFFFF",
    },
    tabsRow: {
      flexDirection: "row",
      paddingHorizontal: 12,
      paddingTop: 12,
      gap: 8,
    },
    tabBtn: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      paddingVertical: 8,
      paddingHorizontal: 8,
      borderRadius: 999,
      backgroundColor: c.surfaceLight,
    },
    tabBtnActive: {
      backgroundColor: "#1F2937",
    },
    tabText: {
      fontSize: 12,
      fontFamily: "Inter_600SemiBold",
      color: c.text,
    },
    tabTextActive: {
      color: "#FFFFFF",
    },
    tabBadge: {
      backgroundColor: c.background,
      borderRadius: 999,
      paddingHorizontal: 8,
      paddingVertical: 2,
      minWidth: 22,
      alignItems: "center",
    },
    tabBadgeActive: {
      backgroundColor: "#475569",
    },
    tabBadgeText: {
      fontSize: 11,
      fontFamily: "Inter_700Bold",
      color: c.text,
    },
    tabBadgeTextActive: {
      color: "#FFFFFF",
    },
    shopRowPressable: {
      borderRadius: 14,
      overflow: "hidden",
    },
    shopRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      padding: 12,
    },
    shopLogo: {
      width: 52,
      height: 52,
      borderRadius: 12,
      backgroundColor: "rgba(255, 255, 255, 0.08)",
    },
    shopLogoFallback: {
      alignItems: "center",
      justifyContent: "center",
    },
    shopRowBody: { flex: 1, gap: 2 },
    shopName: {
      fontSize: 15,
      fontFamily: "Inter_600SemiBold",
      color: "#FFFFFF",
    },
    shopSub: {
      fontSize: 13,
      fontFamily: "Inter_400Regular",
      color: "#CBD5E1",
    },
    shopMeta: {
      fontSize: 12,
      fontFamily: "Inter_400Regular",
      color: "#94A3B8",
    },
    emptyText: {
      marginTop: 12,
      fontSize: 14,
      color: c.textMuted,
      fontFamily: "Inter_500Medium",
    },
  });
