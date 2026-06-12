import React, { useCallback, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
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
import { Swipeable } from "react-native-gesture-handler";
import { useQueryClient } from "@tanstack/react-query";
import {
  useGetMyShopProducts,
  useDeleteShopProduct,
  useCreateShopProduct,
  getGetMyShopProductsQueryKey,
  type GetMyShopProductsParams,
  type ShopProduct,
} from "@workspace/api-client-react";

import type { ColorPalette } from "@/constants/colors";
import { useColors } from "@/context/ThemeContext";
import { useShop } from "@/context/ShopContext";
import { resolveImageUri } from "@/lib/imageUrl";

type StatusFilter = "all" | NonNullable<GetMyShopProductsParams["status"]>;

const STATUS_TABS: { key: StatusFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "active", label: "Active" },
  { key: "draft", label: "Draft" },
  { key: "paused", label: "Paused" },
  { key: "sold_out", label: "Sold out" },
];

/**
 * Owner-scoped list of the caller's shop products. Tabs filter by status,
 * tapping a row jumps into the edit screen, swipe-left reveals delete /
 * duplicate, and the floating "+" button opens the add-product flow.
 */
export default function ManageProductsScreen() {
  const colors = useColors();
  const styles = createStyles(colors);
  const insets = useSafeAreaInsets();
  const { shop } = useShop();
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [refreshing, setRefreshing] = useState(false);
  const [busyProductId, setBusyProductId] = useState<number | null>(null);

  // Scope the list to the managed shop's id (Task #256/#264) so a multi-shop
  // owner sees the catalog of the storefront shown in the dashboard header,
  // not their most-recently created shop. `shop` is already pinned via the
  // Manage flow's targetShopId.
  const scopedShopId = shop?.id;
  const queryParams = useMemo<GetMyShopProductsParams>(() => {
    const params: GetMyShopProductsParams = {
      page: 1,
      limit: 50,
      shopId: scopedShopId,
    };
    if (statusFilter !== "all") params.status = statusFilter;
    return params;
  }, [statusFilter, scopedShopId]);

  const { data, isLoading, refetch, isError } = useGetMyShopProducts(
    queryParams,
    { query: { enabled: !!shop, staleTime: 10_000 } },
  );

  const deleteMutation = useDeleteShopProduct();
  const createMutation = useCreateShopProduct();

  // Invalidate every status-filtered variant (and the dashboard's count
  // queries) after a destructive/duplicating mutation. The dashboard reads
  // total/active/draft/paused/sold_out via the same query key prefix, so
  // dropping the prefix is enough.
  const invalidateProductLists = useCallback(() => {
    void queryClient.invalidateQueries({
      queryKey: getGetMyShopProductsQueryKey().slice(0, 1),
    });
  }, [queryClient]);

  useFocusEffect(
    useCallback(() => {
      void refetch();
    }, [refetch]),
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await refetch();
    } finally {
      setRefreshing(false);
    }
  }, [refetch]);

  const handleDelete = useCallback(
    (product: ShopProduct) => {
      Alert.alert(
        "Delete product?",
        `"${product.title}" will be permanently removed from your shop.`,
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Delete",
            style: "destructive",
            onPress: async () => {
              setBusyProductId(product.id);
              try {
                await deleteMutation.mutateAsync({ id: product.id });
                invalidateProductLists();
              } catch (err) {
                console.error("delete shop product failed", err);
                Alert.alert(
                  "Couldn't delete",
                  "We couldn't delete that product. Please try again.",
                );
              } finally {
                setBusyProductId(null);
              }
            },
          },
        ],
      );
    },
    [deleteMutation, invalidateProductLists],
  );

  const handleDuplicate = useCallback(
    async (product: ShopProduct) => {
      setBusyProductId(product.id);
      try {
        await createMutation.mutateAsync({
          // Scope the copy to the managed shop so the duplicate lands on the
          // same storefront, not the owner's most-recent shop.
          params: scopedShopId !== undefined ? { shopId: scopedShopId } : undefined,
          data: {
            title: `${product.title} (copy)`.slice(0, 200),
            description: product.description,
            price: Number(product.price),
            categoryId: product.categoryId,
            condition: product.condition ?? null,
            city: product.city,
            lat: product.lat ?? null,
            lng: product.lng ?? null,
            images: product.images ?? [],
            priceType: product.priceType ?? null,
            contactPhone: product.contactPhone,
            // Duplicates always start as drafts so the owner can review the
            // copy before exposing it. Mirrors the Web Marketplace pattern
            // and avoids accidentally double-posting an active SKU.
            status: "draft",
          },
        });
        invalidateProductLists();
      } catch (err) {
        console.error("duplicate shop product failed", err);
        Alert.alert(
          "Couldn't duplicate",
          "We couldn't duplicate that product. Please try again.",
        );
      } finally {
        setBusyProductId(null);
      }
    },
    [createMutation, invalidateProductLists],
  );

  const products = data?.products ?? [];

  const webTopInset = Platform.OS === "web" ? 67 : 0;

  return (
    <View style={styles.container}>
      <LinearGradient
        colors={colors.gradient}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={[styles.headerBar, { paddingTop: insets.top + webTopInset + 8 }]}
      >
        <Pressable onPress={() => router.back()} hitSlop={12}>
          <Feather name="arrow-left" size={24} color={colors.white} />
        </Pressable>
        <Text style={styles.headerTitle}>Products</Text>
        {/* Header right slot kept empty — primary "Add" entry point is the
            floating action button below so it stays reachable while
            scrolling. */}
        <View style={{ width: 24 }} />
      </LinearGradient>

      <View style={styles.tabsRow}>
        {STATUS_TABS.map((tab) => {
          const active = statusFilter === tab.key;
          return (
            <Pressable
              key={tab.key}
              style={[styles.tab, active && styles.tabActive]}
              onPress={() => setStatusFilter(tab.key)}
            >
              <Text style={[styles.tabText, active && styles.tabTextActive]}>
                {tab.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {isLoading && !data ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : isError ? (
        <View style={[styles.center, { padding: 24 }]}>
          <Text style={styles.emptyText}>
            We couldn't load your products. Pull down to try again.
          </Text>
        </View>
      ) : (
        <FlatList
          data={products}
          keyExtractor={(p) => String(p.id)}
          contentContainerStyle={{
            padding: 16,
            // Leave room for the FAB so the last row isn't covered.
            paddingBottom: insets.bottom + 96,
            gap: 12,
          }}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={colors.primary}
              colors={[colors.primary]}
            />
          }
          renderItem={({ item }) => (
            <SwipeableProductRow
              product={item}
              colors={colors}
              busy={busyProductId === item.id}
              onDelete={handleDelete}
              onDuplicate={handleDuplicate}
            />
          )}
          ListEmptyComponent={
            <View style={styles.emptyWrap}>
              <Feather name="box" size={48} color={colors.textMuted} />
              <Text style={styles.emptyTitle}>
                {statusFilter === "all"
                  ? "No products yet"
                  : `No ${STATUS_TABS.find((t) => t.key === statusFilter)?.label.toLowerCase()} products`}
              </Text>
              <Text style={styles.emptyText}>
                {statusFilter === "all"
                  ? "Add your first product to start selling from your shop."
                  : "Try a different filter, or add a new product."}
              </Text>
              {statusFilter === "all" && (
                <Pressable
                  style={styles.emptyButton}
                  onPress={() => router.push("/shop/add-shop-product")}
                >
                  <Feather name="plus" size={16} color={colors.white} />
                  <Text style={styles.emptyButtonText}>Add product</Text>
                </Pressable>
              )}
            </View>
          }
        />
      )}

      {/* Floating action button — the primary way to add a new product. */}
      <Pressable
        accessibilityLabel="Add product"
        style={({ pressed }) => [
          styles.fab,
          { bottom: insets.bottom + 24 },
          pressed && { transform: [{ scale: 0.96 }], opacity: 0.92 },
        ]}
        onPress={() => router.push("/shop/add-shop-product")}
      >
        <Feather name="plus" size={26} color={colors.white} />
      </Pressable>
    </View>
  );
}

function SwipeableProductRow({
  product,
  colors,
  busy,
  onDelete,
  onDuplicate,
}: {
  product: ShopProduct;
  colors: ColorPalette;
  busy: boolean;
  onDelete: (p: ShopProduct) => void;
  onDuplicate: (p: ShopProduct) => void;
}) {
  const swipeRef = useRef<Swipeable>(null);
  const isSwipingRef = useRef(false);

  const renderRightActions = (
    _progress: Animated.AnimatedInterpolation<number>,
    dragX: Animated.AnimatedInterpolation<number>,
  ) => {
    // Two stacked actions, each ~88px wide, revealed as the user drags left.
    const opacity = dragX.interpolate({
      inputRange: [-176, -50, 0],
      outputRange: [1, 0.4, 0],
      extrapolate: "clamp",
    });
    return (
      <Animated.View style={{ flexDirection: "row", opacity }}>
        <Pressable
          style={[swipeStyles(colors).action, { backgroundColor: colors.accent }]}
          onPress={() => {
            swipeRef.current?.close();
            onDuplicate(product);
          }}
        >
          <Feather name="copy" size={20} color={colors.white} />
          <Text style={swipeStyles(colors).actionText}>Duplicate</Text>
        </Pressable>
        <Pressable
          style={[swipeStyles(colors).action, { backgroundColor: colors.error }]}
          onPress={() => {
            swipeRef.current?.close();
            onDelete(product);
          }}
        >
          <Feather name="trash-2" size={20} color={colors.white} />
          <Text style={swipeStyles(colors).actionText}>Delete</Text>
        </Pressable>
      </Animated.View>
    );
  };

  return (
    <Swipeable
      ref={swipeRef}
      renderRightActions={renderRightActions}
      overshootRight={false}
      friction={2}
      rightThreshold={48}
      onSwipeableWillOpen={() => {
        isSwipingRef.current = true;
      }}
      onSwipeableClose={() => {
        isSwipingRef.current = false;
      }}
    >
      <ProductRow
        product={product}
        colors={colors}
        busy={busy}
        onPress={() => {
          if (isSwipingRef.current) return;
          router.push({
            pathname: "/shop/edit-shop-product",
            params: { id: String(product.id) },
          });
        }}
      />
    </Swipeable>
  );
}

function ProductRow({
  product,
  colors,
  busy,
  onPress,
}: {
  product: ShopProduct;
  colors: ColorPalette;
  busy: boolean;
  onPress: () => void;
}) {
  const firstImage = product.images?.[0]
    ? resolveImageUri(product.images[0])
    : null;
  const statusMeta = STATUS_META[product.status] ?? STATUS_META.draft;

  return (
    <Pressable
      style={({ pressed }) => [
        rowStyles(colors).row,
        pressed && { opacity: 0.85 },
        busy && { opacity: 0.5 },
      ]}
      onPress={onPress}
      disabled={busy}
    >
      {firstImage ? (
        <Image source={{ uri: firstImage }} style={rowStyles(colors).image} contentFit="cover" />
      ) : (
        <View style={[rowStyles(colors).image, rowStyles(colors).imagePlaceholder]}>
          <Feather name="image" size={20} color={colors.textMuted} />
        </View>
      )}
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={rowStyles(colors).title} numberOfLines={1}>
          {product.title}
        </Text>
        <Text style={rowStyles(colors).price}>
          N$ {Number(product.price).toLocaleString()}
        </Text>
        <View
          style={[
            rowStyles(colors).statusBadge,
            { backgroundColor: statusMeta.bg(colors) },
          ]}
        >
          <Text
            style={[
              rowStyles(colors).statusText,
              { color: statusMeta.fg(colors) },
            ]}
          >
            {statusMeta.label}
          </Text>
        </View>
      </View>
      {busy ? (
        <ActivityIndicator color={colors.primary} />
      ) : (
        <Feather name="chevron-right" size={20} color={colors.textMuted} />
      )}
    </Pressable>
  );
}

const STATUS_META: Record<
  ShopProduct["status"],
  {
    label: string;
    bg: (c: ColorPalette) => string;
    fg: (c: ColorPalette) => string;
  }
> = {
  draft: {
    label: "Draft",
    bg: (c) => c.surfaceLight,
    fg: (c) => c.textMuted,
  },
  active: {
    label: "Active",
    bg: (c) => c.accentMuted,
    fg: (c) => c.accent,
  },
  paused: {
    label: "Paused",
    bg: (c) => c.surfaceLight,
    fg: (c) => c.textSecondary,
  },
  sold_out: {
    label: "Sold out",
    bg: (c) => c.surfaceLight,
    fg: (c) => c.textMuted,
  },
};

const createStyles = (c: ColorPalette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: c.background },
    center: { flex: 1, alignItems: "center", justifyContent: "center" },
    headerBar: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 16,
      paddingBottom: 14,
    },
    headerTitle: { color: c.white, fontSize: 18, fontFamily: "Inter_600SemiBold" },
    tabsRow: {
      flexDirection: "row",
      gap: 8,
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderBottomWidth: 1,
      borderBottomColor: c.border,
      backgroundColor: c.background,
      flexWrap: "wrap",
    },
    tab: {
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: c.border,
      backgroundColor: c.surface,
    },
    tabActive: {
      backgroundColor: c.accentMuted,
      borderColor: c.accent,
    },
    tabText: {
      color: c.textSecondary,
      fontFamily: "Inter_500Medium",
      fontSize: 12,
    },
    tabTextActive: {
      color: c.accent,
      fontFamily: "Inter_600SemiBold",
    },
    emptyWrap: {
      alignItems: "center",
      gap: 10,
      padding: 32,
    },
    emptyTitle: {
      color: c.text,
      fontSize: 16,
      fontFamily: "Inter_600SemiBold",
      marginTop: 8,
    },
    emptyText: {
      color: c.textMuted,
      fontFamily: "Inter_400Regular",
      fontSize: 13,
      textAlign: "center",
    },
    emptyButton: {
      marginTop: 12,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      backgroundColor: c.primary,
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderRadius: 10,
    },
    emptyButtonText: {
      color: c.white,
      fontFamily: "Inter_600SemiBold",
      fontSize: 14,
    },
    fab: {
      position: "absolute",
      right: 20,
      width: 56,
      height: 56,
      borderRadius: 28,
      backgroundColor: c.primary,
      alignItems: "center",
      justifyContent: "center",
      shadowColor: "#000",
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 0.18,
      shadowRadius: 6,
      elevation: 6,
    },
  });

const rowStyles = (c: ColorPalette) =>
  StyleSheet.create({
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      padding: 12,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: c.border,
      backgroundColor: c.surface,
    },
    image: {
      width: 64,
      height: 64,
      borderRadius: 10,
      backgroundColor: c.surfaceLight,
    },
    imagePlaceholder: {
      alignItems: "center",
      justifyContent: "center",
    },
    title: {
      color: c.text,
      fontFamily: "Inter_600SemiBold",
      fontSize: 15,
    },
    price: {
      color: c.accent,
      fontFamily: "Inter_600SemiBold",
      fontSize: 14,
    },
    statusBadge: {
      alignSelf: "flex-start",
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 8,
      marginTop: 2,
    },
    statusText: {
      fontFamily: "Inter_600SemiBold",
      fontSize: 11,
      textTransform: "uppercase",
      letterSpacing: 0.5,
    },
  });

const swipeStyles = (c: ColorPalette) =>
  StyleSheet.create({
    action: {
      width: 88,
      // Match the row's vertical footprint so the actions feel attached
      // (the row's 64px image + 24px padding ≈ 88px). RN's Swipeable will
      // stretch to fill height; this sets the horizontal slot.
      alignItems: "center",
      justifyContent: "center",
      gap: 4,
    },
    actionText: {
      color: c.white,
      fontFamily: "Inter_600SemiBold",
      fontSize: 11,
      textTransform: "uppercase",
      letterSpacing: 0.4,
    },
  });
