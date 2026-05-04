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
import { Image } from "expo-image";
import { Feather } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { router, useFocusEffect } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  useGetMyOwnedShops,
  type Shop,
} from "@workspace/api-client-react";

import type { ColorPalette } from "@/constants/colors";
import { useColors, useTheme } from "@/context/ThemeContext";
import { resolveImageUri } from "@/lib/imageUrl";

/**
 * Task #265 — bottom-sheet-style picker for admins (Task #256) who own
 * multiple storefronts. Profile-tab "Switch to Shop" routes here when
 * the owned-shop count is ≥2; tapping a row replaces into the same
 * Manage flow the public-profile "Manage shop" button uses (Task #264),
 * pinning the chosen shop's id so the dashboard / status screen opens
 * THAT storefront, not the owner's most recently created one.
 *
 * Single-shop owners never reach this screen — profile.tsx skips it
 * outright when `ownedShops.length <= 1` so the existing "Open My Shop"
 * shortcut keeps its single-tap UX (the task explicitly asks for "no
 * extra hop" for them).
 */
export default function ShopPickerScreen() {
  const colors = useColors();
  const { isDark } = useTheme();
  const styles = createStyles(colors, isDark);
  const insets = useSafeAreaInsets();
  const webTopInset = Platform.OS === "web" ? 67 : 0;
  const webBottomInset = Platform.OS === "web" ? 34 : 0;

  const query = useGetMyOwnedShops({ query: { staleTime: 15_000 } });
  const refetchOwnedShops = query.refetch;
  const [refreshing, setRefreshing] = React.useState(false);

  // Re-fetch whenever the screen returns into focus so a freshly-applied
  // storefront from `?fresh=1` shows up without the user having to pull
  // to refresh manually. Depend on `refetch` (a stable function ref from
  // React Query), NOT on the whole `query` object — query-result objects
  // are not referentially stable, so depending on them would re-arm the
  // focus effect on every render and trigger an infinite refetch loop.
  useFocusEffect(
    useCallback(() => {
      void refetchOwnedShops();
    }, [refetchOwnedShops]),
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await refetchOwnedShops();
    } finally {
      setRefreshing(false);
    }
  }, [refetchOwnedShops]);

  const shops = query.data?.shops ?? [];

  const handlePick = useCallback((shop: Shop) => {
    // Mirror the public-profile Manage button (artifacts/mobile/app/shops/[id].tsx).
    // Always route through `/shop/dashboard` — the dashboard screen
    // forwards to `/shop/status` when the shop isn't approved yet
    // (RedirectToStatus), preserving the pinned shopId throughout.
    router.replace({
      pathname: "/shop/dashboard",
      params: { shopId: shop.id.toString() },
    });
  }, []);

  // Single-shop owners must not see the picker (Task #265 — "no extra
  // hop"). Profile.tsx routes every admin into this screen so the
  // first-tap loading-race never falls back to "latest shop"; we
  // resolve the count here and replace into the right destination as
  // soon as the owned-list arrives. Zero-shop admins get the same
  // onboarding entry the legacy non-admin flow uses.
  React.useEffect(() => {
    if (!query.isSuccess) return;
    if (shops.length === 1) {
      router.replace({
        pathname: "/shop/dashboard",
        params: { shopId: shops[0].id.toString() },
      });
    } else if (shops.length === 0) {
      router.replace("/shop/onboarding");
    }
  }, [query.isSuccess, shops]);

  return (
    <View style={styles.container}>
      <LinearGradient
        colors={colors.gradient}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={[styles.headerBar, { paddingTop: insets.top + webTopInset + 8 }]}
      >
        <Pressable onPress={() => router.back()} hitSlop={8}>
          <Feather name="arrow-left" size={24} color={colors.white} />
        </Pressable>
        <Text style={styles.headerTitle}>Choose a Shop</Text>
        <View style={{ width: 24 }} />
      </LinearGradient>

      <ScrollView
        contentContainerStyle={{
          paddingBottom: insets.bottom + webBottomInset + 24,
          paddingTop: 16,
        }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.primary}
            colors={[colors.primary]}
          />
        }
      >
        {query.isLoading && shops.length === 0 ? (
          <View style={styles.center}>
            <ActivityIndicator color={colors.primary} />
          </View>
        ) : shops.length === 0 ? (
          <View style={styles.emptyWrap}>
            <Feather name="briefcase" size={36} color={colors.textMuted} />
            <Text style={styles.emptyTitle}>No shops yet</Text>
            <Text style={styles.emptySub}>
              Apply to open your first storefront from the Profile tab.
            </Text>
          </View>
        ) : (
          <View style={styles.list}>
            <Text style={styles.sectionLabel}>
              You own {shops.length} shop{shops.length === 1 ? "" : "s"}.
              Tap one to open its dashboard.
            </Text>
            {shops.map((shop) => {
              const logo = resolveImageUri(shop.logoUrl);
              return (
                <Pressable
                  key={shop.id}
                  style={styles.row}
                  onPress={() => handlePick(shop)}
                >
                  {logo ? (
                    <Image source={{ uri: logo }} style={styles.logo} />
                  ) : (
                    <View style={[styles.logo, styles.logoPlaceholder]}>
                      <Feather name="briefcase" size={20} color={colors.white} />
                    </View>
                  )}
                  <View style={styles.rowText}>
                    <Text style={styles.rowName} numberOfLines={1}>
                      {shop.name}
                    </Text>
                    <Text style={styles.rowSub} numberOfLines={1}>
                      {shop.city ?? "No city set"}
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.statusBadge,
                      {
                        backgroundColor:
                          shop.status === "approved"
                            ? colors.primary
                            : shop.status === "rejected" ||
                              shop.status === "suspended"
                            ? colors.error
                            : colors.surfaceLight,
                        borderColor:
                          shop.status === "approved" ||
                          shop.status === "rejected" ||
                          shop.status === "suspended"
                            ? "transparent"
                            : colors.border,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.statusBadgeText,
                        {
                          color:
                            shop.status === "approved" ||
                            shop.status === "rejected" ||
                            shop.status === "suspended"
                              ? colors.white
                              : colors.text,
                        },
                      ]}
                    >
                      {shop.status}
                    </Text>
                  </View>
                  <Feather
                    name="chevron-right"
                    size={18}
                    color={colors.textMuted}
                  />
                </Pressable>
              );
            })}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const createStyles = (c: ColorPalette, isDark: boolean) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: c.background,
    },
    headerBar: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 16,
      paddingBottom: 12,
    },
    headerTitle: {
      fontSize: 20,
      fontFamily: "Inter_700Bold",
      color: c.white,
    },
    center: {
      paddingVertical: 64,
      alignItems: "center",
    },
    emptyWrap: {
      paddingVertical: 64,
      paddingHorizontal: 32,
      alignItems: "center",
      gap: 8,
    },
    emptyTitle: {
      fontSize: 17,
      fontFamily: "Inter_600SemiBold",
      color: c.text,
    },
    emptySub: {
      fontSize: 14,
      fontFamily: "Inter_400Regular",
      color: c.textSecondary,
      textAlign: "center",
    },
    list: {
      marginHorizontal: 16,
      borderRadius: 16,
      overflow: "hidden",
      backgroundColor: isDark ? "#242928" : c.white,
    },
    sectionLabel: {
      fontSize: 13,
      fontFamily: "Inter_500Medium",
      color: c.textSecondary,
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderBottomWidth: 1,
      borderBottomColor: c.border,
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      padding: 12,
      borderBottomWidth: 1,
      borderBottomColor: c.border,
    },
    logo: {
      width: 44,
      height: 44,
      borderRadius: 22,
    },
    logoPlaceholder: {
      backgroundColor: c.primary,
      alignItems: "center",
      justifyContent: "center",
    },
    rowText: {
      flex: 1,
      gap: 2,
    },
    rowName: {
      fontSize: 15,
      fontFamily: "Inter_600SemiBold",
      color: c.text,
    },
    rowSub: {
      fontSize: 12,
      fontFamily: "Inter_400Regular",
      color: c.textMuted,
    },
    statusBadge: {
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 12,
      borderWidth: 1,
    },
    statusBadgeText: {
      fontSize: 11,
      fontFamily: "Inter_600SemiBold",
      textTransform: "capitalize",
    },
  });
