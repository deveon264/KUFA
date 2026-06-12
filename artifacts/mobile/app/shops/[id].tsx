import React, { useCallback, useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { Image } from "expo-image";
import { Feather, Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";

import { useColors, useTheme } from "@/context/ThemeContext";
import type { ColorPalette } from "@/constants/colors";
import { useAuth } from "@/context/AuthContext";
import { useResponsiveColumns } from "@/hooks/useResponsiveColumns";
import {
  getGetShopByIdQueryKey,
  useGetShopById,
  useGetShopProducts,
  type Shop,
  type ShopProduct,
} from "@workspace/api-client-react";
import { resolveImageUri } from "@/lib/imageUrl";
import { PromotedProductCard } from "@/components/PromotedProductCard";
import { ShopBioEditor } from "@/components/ShopBioEditor";
import { useQueryClient } from "@tanstack/react-query";

// Public storefront for a single approved shop. Owner sees a "Manage shop"
// CTA; shoppers contact the shop via per-product Call/WhatsApp on the
// product detail screen.
export default function ShopDetailScreen() {
  const colors = useColors();
  const { isDark } = useTheme();
  const styles = useMemo(() => createStyles(colors, isDark), [colors, isDark]);
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const numColumns = useResponsiveColumns();
  const { user } = useAuth();
  const params = useLocalSearchParams<{ id: string }>();
  const shopId = Number(params.id ?? 0);
  const queryClient = useQueryClient();
  const [bioEditorOpen, setBioEditorOpen] = useState(false);

  const {
    data: shop,
    isLoading: shopLoading,
    refetch: refetchShop,
    error: shopError,
  } = useGetShopById(shopId, { query: { enabled: shopId > 0 } });

  const [page, setPage] = useState(1);
  const [items, setItems] = useState<ShopProduct[]>([]);
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  const {
    data: productsData,
    isLoading: productsLoading,
    refetch: refetchProducts,
    isFetching: productsFetching,
  } = useGetShopProducts(
    shopId,
    { page, limit: 20 },
    {
      query: { enabled: shopId > 0, placeholderData: (prev) => prev },
    },
  );

  React.useEffect(() => {
    if (!productsData?.products) return;
    if (page === 1) {
      setItems(productsData.products);
    } else {
      setItems((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        const next = productsData.products.filter((p) => !seen.has(p.id));
        return [...prev, ...next];
      });
    }
    setHasMore(page < (productsData.totalPages || 1));
    setLoadingMore(false);
  }, [productsData, page]);

  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    setPage(1);
    setHasMore(true);
    await Promise.all([refetchShop(), refetchProducts()]);
    setRefreshing(false);
  }, [refetchShop, refetchProducts]);

  const loadMore = useCallback(() => {
    if (loadingMore || !hasMore || productsFetching) return;
    setLoadingMore(true);
    setPage((p) => p + 1);
  }, [loadingMore, hasMore, productsFetching]);

  if (shopLoading && !shop) {
    return (
      <View style={[styles.container, styles.center]}>
        <ActivityIndicator size="large" color="#F49B4D" />
      </View>
    );
  }

  if (!shop || shopError) {
    return (
      <View style={styles.container}>
        <Header onBack={() => router.back()} title="Shop" />
        <View style={[styles.center, { flex: 1, padding: 24 }]}>
          <Feather name="shopping-bag" size={48} color={colors.textMuted} />
          <Text style={styles.errorText}>This shop is unavailable</Text>
          <Text style={styles.errorSub}>
            It may have been removed, paused, or is awaiting approval.
          </Text>
        </View>
      </View>
    );
  }

  const bannerUri = resolveImageUri(shop.bannerUrl ?? null);
  const logoUri = resolveImageUri(shop.logoUrl ?? null);
  const ownerPhotoUri = resolveImageUri(shop.ownerProfilePhoto ?? null);
  const memberSince = shop.memberSince
    ? new Date(shop.memberSince).toLocaleDateString("en-US", {
        month: "long",
        year: "numeric",
      })
    : null;

  const isOwner = !!user && user.id === shop.ownerId;

  const cardWidth = (width - 32 - (numColumns - 1) * 12) / numColumns;

  const Hero = (
    <View>
      <View style={styles.bannerWrap}>
        {bannerUri ? (
          <Image source={{ uri: bannerUri }} style={styles.banner} contentFit="cover" />
        ) : (
          <LinearGradient
            colors={isDark ? (["#3D5A4A", "#1F2A22"] as const) : colors.gradient}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.banner}
          />
        )}
        <View style={styles.logoOverlay}>
          {logoUri ? (
            <Image source={{ uri: logoUri }} style={styles.logo} contentFit="cover" />
          ) : (
            <View style={[styles.logo, styles.logoPlaceholder]}>
              <Feather name="shopping-bag" size={28} color={colors.white} />
            </View>
          )}
        </View>
      </View>

      <View style={styles.identityBlock}>
        <View style={styles.nameRow}>
          <Text style={styles.shopName} numberOfLines={2}>
            {shop.name}
          </Text>
          {shop.ownerVerified ? (
            <Ionicons name="checkmark-circle" size={18} color="#1E88E5" />
          ) : null}
        </View>

        <View style={styles.metaRow}>
          {shop.city ? (
            <View style={styles.metaItem}>
              <Feather name="map-pin" size={12} color={colors.textMuted} />
              <Text style={styles.metaText}>{shop.city}</Text>
            </View>
          ) : null}
          {shop.shopAddress && shop.shopAddress.trim() ? (
            <View style={styles.metaItem}>
              <Feather name="home" size={12} color={colors.textMuted} />
              <Text style={styles.metaText}>{shop.shopAddress}</Text>
            </View>
          ) : null}
          {memberSince ? (
            <View style={styles.metaItem}>
              <Feather name="clock" size={12} color={colors.textMuted} />
              <Text style={styles.metaText}>Since {memberSince}</Text>
            </View>
          ) : null}
        </View>

        <View style={styles.statsCard}>
          <View style={styles.statBlock}>
            {typeof shop.rating === "number" && shop.rating > 0 ? (
              <>
                <View style={styles.statValueRow}>
                  <Text style={styles.statValue}>{shop.rating.toFixed(1)}</Text>
                  <Ionicons name="star" size={14} color="#F5A623" />
                </View>
                <Text style={styles.statLabel}>
                  {shop.reviewCount} review{shop.reviewCount === 1 ? "" : "s"}
                </Text>
              </>
            ) : (
              <>
                <Text style={styles.statValue}>New</Text>
                <Text style={styles.statLabel}>No reviews yet</Text>
              </>
            )}
          </View>
          <View style={styles.statDivider} />
          <View style={styles.statBlock}>
            <Text style={styles.statValue}>{shop.productCount}</Text>
            <Text style={styles.statLabel}>
              Product{shop.productCount === 1 ? "" : "s"}
            </Text>
          </View>
          <View style={styles.statDivider} />
          <Pressable
            style={styles.statBlock}
            onPress={() => router.push({ pathname: "/seller/[id]", params: { id: shop.ownerId.toString() } })}
          >
            <View style={styles.ownerRow}>
              {ownerPhotoUri ? (
                <Image source={{ uri: ownerPhotoUri }} style={styles.ownerAvatar} />
              ) : (
                <View style={[styles.ownerAvatar, styles.ownerAvatarPlaceholder]}>
                  <Feather name="user" size={11} color={colors.white} />
                </View>
              )}
            </View>
            <Text style={styles.statLabel} numberOfLines={1}>
              {shop.ownerName}
            </Text>
          </Pressable>
        </View>

        {/* Owners get a quick link back to their dashboard. Non-owners
            don't get a chat CTA at the shop level — see the file header
            for why; per-product Call / WhatsApp lives on the product
            detail screen. */}
        {isOwner ? (
          <View style={styles.ctaRow}>
            <Pressable
              style={[styles.ctaPrimary, { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.pillBorder }]}
              onPress={() =>
                router.push({
                  pathname: "/shop/dashboard",
                  // Task #264 — admins own multiple shops; pin the
                  // tapped shop's id so the dashboard (and the
                  // status redirect) opens THIS storefront, not the
                  // owner's most recently created one.
                  params: { shopId: shop.id.toString() },
                })
              }
            >
              <Feather name="settings" size={16} color={colors.text} />
              <Text style={[styles.ctaPrimaryText, { color: colors.text }]}>Manage shop</Text>
            </Pressable>
          </View>
        ) : null}

        {shop.bio ? (
          isOwner ? (
            <Pressable
              style={styles.bioBlock}
              onPress={() => setBioEditorOpen(true)}
              accessibilityLabel="Edit shop bio"
            >
              <Text style={styles.bioText}>{shop.bio}</Text>
              <View style={styles.bioEditBadge}>
                <Feather name="edit-2" size={12} color={colors.textMuted} />
              </View>
            </Pressable>
          ) : (
            <View style={styles.bioBlock}>
              <Text style={styles.bioText}>{shop.bio}</Text>
            </View>
          )
        ) : isOwner ? (
          <Pressable
            style={[styles.bioBlock, styles.bioBlockEmpty]}
            onPress={() => setBioEditorOpen(true)}
            accessibilityLabel="Add shop bio"
          >
            <Feather name="edit-2" size={14} color={colors.textMuted} />
            <Text style={styles.bioEmptyText}>
              Add a bio so buyers know what your shop sells.
            </Text>
          </Pressable>
        ) : null}

        <Text style={styles.sectionTitle}>Products</Text>
      </View>
    </View>
  );

  return (
    <View style={styles.container}>
      <LinearGradient
        colors={colors.gradient}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={[styles.navBar, { paddingTop: insets.top + 8 }]}
      >
        <Pressable onPress={() => router.back()} style={styles.backButton} hitSlop={8}>
          <Feather name="arrow-left" size={22} color={colors.white} />
        </Pressable>
        <Text style={styles.navTitle} numberOfLines={1}>
          {shop.name}
        </Text>
        <View style={{ width: 36 }} />
      </LinearGradient>

      <FlatList
        key={`shop-products-${numColumns}`}
        data={items}
        keyExtractor={(it) => it.id.toString()}
        numColumns={numColumns}
        columnWrapperStyle={numColumns > 1 ? styles.row : undefined}
        ListHeaderComponent={Hero}
        contentContainerStyle={{ paddingBottom: insets.bottom + 24, paddingHorizontal: 16, gap: 12 }}
        renderItem={({ item }) => (
          <View style={{ width: cardWidth }}>
            <PromotedProductCard
              variant="grid"
              showPromotedBadge={false}
              product={{
                id: item.id,
                shopId: shop.id,
                title: item.title,
                price: item.price,
                priceType: item.priceType ?? null,
                city: item.city,
                images: item.images ?? [],
                shop: { id: shop.id, name: shop.name, logoUrl: shop.logoUrl ?? null },
              }}
            />
          </View>
        )}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#F49B4D" />
        }
        onEndReached={loadMore}
        onEndReachedThreshold={0.5}
        ListEmptyComponent={
          productsLoading ? (
            <View style={{ paddingVertical: 30, alignItems: "center" }}>
              <ActivityIndicator size="small" color="#F49B4D" />
            </View>
          ) : (
            <View style={{ paddingVertical: 30, alignItems: "center", gap: 8 }}>
              <Feather name="package" size={36} color={colors.textMuted} />
              <Text style={styles.emptyText}>No products yet</Text>
            </View>
          )
        }
        ListFooterComponent={
          loadingMore ? (
            <View style={{ paddingVertical: 16, alignItems: "center" }}>
              <ActivityIndicator size="small" color="#F49B4D" />
            </View>
          ) : null
        }
      />

      {isOwner ? (
        <ShopBioEditor
          visible={bioEditorOpen}
          initialBio={shop.bio ?? null}
          onClose={() => setBioEditorOpen(false)}
          onSaved={(newBio) => {
            queryClient.setQueryData<Shop | undefined>(
              getGetShopByIdQueryKey(shopId),
              (prev) => (prev ? { ...prev, bio: newBio } : prev),
            );
            void refetchShop();
            setBioEditorOpen(false);
          }}
        />
      ) : null}
    </View>
  );
}

function Header({ onBack, title }: { onBack: () => void; title: string }) {
  const colors = useColors();
  const { isDark } = useTheme();
  const styles = useMemo(() => createStyles(colors, isDark), [colors, isDark]);
  const insets = useSafeAreaInsets();
  return (
    <LinearGradient
      colors={colors.gradient}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 0 }}
      style={[styles.navBar, { paddingTop: insets.top + 8 }]}
    >
      <Pressable onPress={onBack} style={styles.backButton}>
        <Feather name="arrow-left" size={22} color={colors.white} />
      </Pressable>
      <Text style={styles.navTitle}>{title}</Text>
      <View style={{ width: 36 }} />
    </LinearGradient>
  );
}

const createStyles = (c: ColorPalette, isDark: boolean) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: c.background,
    },
    center: {
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
    },
    errorText: {
      fontSize: 16,
      fontFamily: "Inter_700Bold",
      color: c.text,
      marginTop: 8,
    },
    errorSub: {
      fontSize: 13,
      color: c.textMuted,
      textAlign: "center",
      fontFamily: "Inter_400Regular",
    },
    navBar: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 16,
      paddingBottom: 12,
    },
    backButton: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
    },
    navTitle: {
      flex: 1,
      textAlign: "center",
      fontSize: 17,
      fontFamily: "Inter_600SemiBold",
      color: c.white,
    },
    bannerWrap: {
      width: "100%",
      height: 140,
      backgroundColor: c.borderLight,
      position: "relative",
      marginBottom: 40,
    },
    banner: {
      width: "100%",
      height: "100%",
    },
    logoOverlay: {
      position: "absolute",
      bottom: -32,
      left: 16,
      width: 72,
      height: 72,
      borderRadius: 16,
      borderWidth: 3,
      borderColor: c.background,
      backgroundColor: c.background,
      overflow: "hidden",
    },
    logo: {
      width: "100%",
      height: "100%",
    },
    logoPlaceholder: {
      backgroundColor: isDark ? "#4A8C8A" : "#3D5A4A",
      alignItems: "center",
      justifyContent: "center",
    },
    identityBlock: {
      paddingHorizontal: 16,
      paddingTop: 4,
      gap: 12,
    },
    nameRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    shopName: {
      fontSize: 22,
      fontFamily: "Inter_700Bold",
      color: c.text,
      flexShrink: 1,
    },
    metaRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 12,
    },
    metaItem: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
    },
    metaText: {
      fontSize: 12,
      fontFamily: "Inter_400Regular",
      color: c.textMuted,
    },
    statsCard: {
      flexDirection: "row",
      backgroundColor: isDark ? "#242827" : c.surface,
      borderRadius: 14,
      padding: 12,
      borderWidth: 1,
      borderColor: c.border,
      marginTop: 4,
    },
    statBlock: {
      flex: 1,
      alignItems: "center",
      gap: 4,
    },
    statValueRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
    },
    statValue: {
      fontSize: 16,
      fontFamily: "Inter_700Bold",
      color: c.text,
    },
    statLabel: {
      fontSize: 11,
      fontFamily: "Inter_400Regular",
      color: c.textMuted,
      textAlign: "center",
    },
    statDivider: {
      width: 1,
      backgroundColor: c.border,
    },
    ownerRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
    },
    ownerAvatar: {
      width: 18,
      height: 18,
      borderRadius: 9,
    },
    ownerAvatarPlaceholder: {
      backgroundColor: isDark ? "#4A8C8A" : "#3D5A4A",
      alignItems: "center",
      justifyContent: "center",
    },
    ctaRow: {
      flexDirection: "row",
      gap: 8,
      marginTop: 4,
    },
    ctaPrimary: {
      flex: 1,
      backgroundColor: "#F49B4D",
      paddingVertical: 12,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      flexDirection: "row",
      gap: 8,
    },
    ctaPrimaryText: {
      color: "#fff",
      fontSize: 14,
      fontFamily: "Inter_700Bold",
    },
    bioBlock: {
      backgroundColor: c.card,
      borderRadius: 12,
      padding: 12,
      borderWidth: 1,
      borderColor: c.pillBorder,
      paddingRight: 32,
    },
    bioBlockEmpty: {
      backgroundColor: "transparent",
      borderStyle: "dashed",
      borderColor: c.border,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingRight: 12,
    },
    bioText: {
      color: c.text,
      fontSize: 13,
      fontFamily: "Inter_400Regular",
      lineHeight: 19,
    },
    bioEditBadge: {
      position: "absolute",
      top: 8,
      right: 8,
      padding: 4,
    },
    bioEmptyText: {
      flex: 1,
      color: c.textMuted,
      fontSize: 13,
      fontFamily: "Inter_500Medium",
    },
    sectionTitle: {
      fontSize: 18,
      fontFamily: "Inter_700Bold",
      color: c.text,
      marginTop: 8,
    },
    row: {
      gap: 12,
      paddingHorizontal: 0,
    },
    emptyText: {
      color: c.textMuted,
      fontSize: 14,
      fontFamily: "Inter_500Medium",
    },
  });
