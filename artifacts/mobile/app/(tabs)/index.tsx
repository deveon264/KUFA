import React, { useState, useCallback, useMemo, useEffect, useRef } from "react";
import {
  StyleSheet,
  Text,
  View,
  FlatList,
  Pressable,
  RefreshControl,
  Platform,
  ActivityIndicator,
  useWindowDimensions,
  Animated,
} from "react-native";
import { Image } from "expo-image";
import { Feather } from "@expo/vector-icons";
import { router, useNavigation, useFocusEffect } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";
import * as Location from "expo-location";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  useGetCategories,
  useGetListings,
  useGetNotificationsUnreadCount,
  useGetShops,
  useGetPromotedShopProducts,
} from "@workspace/api-client-react";
import { keepPreviousData } from "@tanstack/react-query";

import { useColors, useTheme } from "@/context/ThemeContext";
import type { ColorPalette } from "@/constants/colors";
import { useAuth } from "@/context/AuthContext";
import { SearchBar } from "@/components/SearchBar";
import { CategoryGrid } from "@/components/CategoryGrid";
import { ListingCard } from "@/components/ListingCard";
import { SkeletonGrid } from "@/components/SkeletonCard";
import { ShopCard, type PublicShop } from "@/components/ShopCard";
import { PromotedProductCard, type PromotedProduct } from "@/components/PromotedProductCard";
import { getCityCoordinates } from "@/constants/city-coordinates";
import { useResponsiveColumns } from "@/hooks/useResponsiveColumns";

interface UserLocation {
  lat: number;
  lng: number;
}

export default function HomeScreen() {
  const insets = useSafeAreaInsets();
  const colors = useColors();
  const { isDark } = useTheme();
  const styles = useMemo(() => createStyles(colors, isDark), [colors, isDark]);
  const { width } = useWindowDimensions();
  const numColumns = useResponsiveColumns();
  const { token, user, deletionCancelledNotice, deletionScheduledAt, dismissDeletionCancelledNotice } = useAuth();

  const deletionWindowMessage = useMemo(() => {
    if (!deletionScheduledAt) return null;
    const requestedAt = new Date(deletionScheduledAt);
    if (Number.isNaN(requestedAt.getTime())) return null;
    const DELETION_GRACE_DAYS = 90;
    const permanentAt = new Date(requestedAt.getTime() + DELETION_GRACE_DAYS * 86400000);
    const msRemaining = permanentAt.getTime() - Date.now();
    const formattedDate = permanentAt.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
    if (msRemaining <= 0) {
      return `Originally scheduled to be permanently deleted on ${formattedDate}.`;
    }
    const daysRemaining = Math.max(1, Math.ceil(msRemaining / 86400000));
    const dayWord = daysRemaining === 1 ? "day" : "days";
    return `Was set to be permanently deleted in ${daysRemaining} ${dayWord} (${formattedDate}).`;
  }, [deletionScheduledAt]);
  const [search, setSearch] = useState("");
  const [userLocation, setUserLocation] = useState<UserLocation | null>(null);
  const [locationSource, setLocationSource] = useState<"city" | "gps" | null>(null);
  const [locationLoading, setLocationLoading] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState<{ id: number; name: string } | null>(null);
  const { data: unreadCountData } = useGetNotificationsUnreadCount({
    query: {
      enabled: !!token,
      refetchInterval: 20_000,
    },
  });
  const unreadCount = unreadCountData?.unreadCount ?? 0;
  const [cachedListings, setCachedListings] = useState<any[] | null>(null);
  const [cachedFeatured, setCachedFeatured] = useState<any[] | null>(null);
  const [cachedFeaturedShops, setCachedFeaturedShops] = useState<PublicShop[] | null>(null);
  const [cachedPromotedProducts, setCachedPromotedProducts] = useState<PromotedProduct[] | null>(null);
  const cacheLoaded = useRef(false);
  const [page, setPage] = useState(1);
  const [allListings, setAllListings] = useState<any[]>([]);
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const webTopInset = Platform.OS === "web" ? 67 : 0;

  useEffect(() => {
    if (cacheLoaded.current) return;
    cacheLoaded.current = true;
    (async () => {
      try {
        const [mainStr, featStr, shopsStr, promoStr] = await Promise.all([
          AsyncStorage.getItem("kufa_cached_listings"),
          AsyncStorage.getItem("kufa_cached_featured"),
          AsyncStorage.getItem("kufa_cached_featured_shops"),
          AsyncStorage.getItem("kufa_cached_promoted_products"),
        ]);
        if (mainStr) setCachedListings(JSON.parse(mainStr));
        if (featStr) setCachedFeatured(JSON.parse(featStr));
        if (shopsStr) setCachedFeaturedShops(JSON.parse(shopsStr));
        if (promoStr) setCachedPromotedProducts(JSON.parse(promoStr));
      } catch {}
    })();
  }, []);

  const flatListRef = useRef<FlatList>(null);
  const isAtTop = useRef(true);
  const navigation = useNavigation();
  const lastScrollY = useRef(0);
  const headerVisible = useRef(true);
  const headerAnim = useRef(new Animated.Value(0)).current;

  const TOP_BAR_HEIGHT = 40;
  const headerTranslateY = headerAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, -TOP_BAR_HEIGHT],
  });
  const topBarOpacity = headerAnim.interpolate({
    inputRange: [0, 0.6],
    outputRange: [1, 0],
    extrapolate: "clamp",
  });

  const handleScroll = useCallback((event: any) => {
    const currentY = event.nativeEvent.contentOffset.y;
    const diff = currentY - lastScrollY.current;
    isAtTop.current = currentY <= 10;

    if (currentY <= 10) {
      if (!headerVisible.current) {
        headerVisible.current = true;
        Animated.timing(headerAnim, { toValue: 0, duration: 200, useNativeDriver: Platform.OS !== "web" }).start();
      }
    } else if (diff > 4 && headerVisible.current) {
      headerVisible.current = false;
      Animated.timing(headerAnim, { toValue: 1, duration: 200, useNativeDriver: Platform.OS !== "web" }).start();
    } else if (diff < -4 && !headerVisible.current) {
      headerVisible.current = true;
      Animated.timing(headerAnim, { toValue: 0, duration: 200, useNativeDriver: Platform.OS !== "web" }).start();
    }

    lastScrollY.current = currentY;
  }, [headerAnim]);

  const { data: rawCategories } = useGetCategories();
  const categories = useMemo(() => rawCategories ?? [], [rawCategories]);

  useEffect(() => {
    setPage(1);
    setHasMore(true);
    setAllListings([]);
    setLoadingMore(false);
  }, [selectedCategory, userLocation]);

  const listingsParams = useMemo(() => {
    const params: Record<string, any> = { limit: 20, sort: "newest", page };
    if (selectedCategory) {
      params.categoryId = selectedCategory.id;
    }
    if (userLocation) {
      params.lat = userLocation.lat;
      params.lng = userLocation.lng;
      params.sort = "distance";
    }
    return params;
  }, [selectedCategory, userLocation, page]);

  const { data: featuredData, refetch: refetchFeatured } = useGetListings(
    { featured: true, limit: 6 },
    {
      query: {
        placeholderData: keepPreviousData,
      },
    },
  );

  const { data: featuredShopsData, refetch: refetchFeaturedShops } = useGetShops(
    { featured: true },
    {
      query: {
        placeholderData: keepPreviousData,
      },
    },
  );

  const { data: promotedProductsData, refetch: refetchPromoted } =
    useGetPromotedShopProducts(undefined, {
      query: {
        placeholderData: keepPreviousData,
      },
    });

  const { data: mainData, refetch: refetchMain, isLoading: loading, isFetching } = useGetListings(
    listingsParams,
    {
      query: {
        placeholderData: keepPreviousData,
      },
    },
  );

  useEffect(() => {
    const unsubscribe = navigation.addListener("tabPress" as any, (e: any) => {
      headerVisible.current = true;
      Animated.timing(headerAnim, { toValue: 0, duration: 200, useNativeDriver: Platform.OS !== "web" }).start();

      flatListRef.current?.scrollToOffset({ offset: 0, animated: true });
      setPage(1);
      setHasMore(true);
      refetchFeatured();
      refetchMain();
      refetchFeaturedShops();
      refetchPromoted();
    });
    return unsubscribe;
  }, [navigation, refetchFeatured, refetchMain, refetchFeaturedShops, refetchPromoted]);

  const focusFirstRender = useRef(true);
  useFocusEffect(
    useCallback(() => {
      if (focusFirstRender.current) {
        focusFirstRender.current = false;
        return;
      }
      setPage(1);
      setHasMore(true);
      refetchFeatured();
      refetchMain();
    }, [refetchFeatured, refetchMain])
  );

  const featuredListings = useMemo(
    () => featuredData?.listings ?? [],
    [featuredData],
  );
  const mainListings = useMemo(
    () => mainData?.listings ?? [],
    [mainData],
  );
  const featuredShops = useMemo(
    () => featuredShopsData?.shops ?? [],
    [featuredShopsData],
  );
  const promotedProducts = useMemo(
    () => promotedProductsData?.products ?? [],
    [promotedProductsData],
  );

  const isDefaultFeed = !selectedCategory && !userLocation;

  useEffect(() => {
    if (mainData?.listings && mainData.listings.length > 0) {
      if (page === 1) {
        setAllListings(mainData.listings);
      } else {
        setAllListings(prev => {
          const existingIds = new Set(prev.map((l: any) => l.id));
          const newItems = mainData.listings.filter((l: any) => !existingIds.has(l.id));
          return [...prev, ...newItems];
        });
      }
      setHasMore(page < (mainData.totalPages || 1));
      setLoadingMore(false);
    } else if (mainData && page === 1) {
      setAllListings([]);
      setHasMore(false);
      setLoadingMore(false);
    }
  }, [mainData, page]);

  useEffect(() => {
    if (allListings.length > 0 && isDefaultFeed && page === 1) {
      AsyncStorage.setItem("kufa_cached_listings", JSON.stringify(allListings.slice(0, 20))).catch(() => {});
    }
    if (allListings.length > 0) setCachedListings(null);
  }, [allListings, isDefaultFeed, page]);

  useEffect(() => {
    if (featuredListings.length > 0) {
      AsyncStorage.setItem("kufa_cached_featured", JSON.stringify(featuredListings.slice(0, 6))).catch(() => {});
      setCachedFeatured(null);
    }
  }, [featuredListings]);

  useEffect(() => {
    if (featuredShops.length > 0) {
      AsyncStorage.setItem(
        "kufa_cached_featured_shops",
        JSON.stringify(featuredShops.slice(0, 6)),
      ).catch(() => {});
      setCachedFeaturedShops(null);
    }
  }, [featuredShops]);

  useEffect(() => {
    if (promotedProducts.length > 0) {
      AsyncStorage.setItem(
        "kufa_cached_promoted_products",
        JSON.stringify(promotedProducts.slice(0, 10)),
      ).catch(() => {});
      setCachedPromotedProducts(null);
    }
  }, [promotedProducts]);

  const displayListings = useMemo(
    () =>
      allListings.length > 0
        ? allListings
        : isDefaultFeed && !mainData
          ? (cachedListings ?? [])
          : [],
    [allListings, isDefaultFeed, mainData, cachedListings],
  );
  const displayFeatured = useMemo(
    () => (featuredListings.length > 0 ? featuredListings : (cachedFeatured ?? [])),
    [featuredListings, cachedFeatured],
  );
  const displayFeaturedShops = useMemo(
    () => (featuredShops.length > 0 ? featuredShops : (cachedFeaturedShops ?? [])),
    [featuredShops, cachedFeaturedShops],
  );
  const displayPromotedProducts = useMemo(
    () =>
      promotedProducts.length > 0 ? promotedProducts : (cachedPromotedProducts ?? []),
    [promotedProducts, cachedPromotedProducts],
  );

  const requestLocation = useCallback(async () => {
    setLocationLoading(true);
    try {
      if (user?.city) {
        const cityCoords = getCityCoordinates(user.city);
        if (cityCoords) {
          setUserLocation({ lat: cityCoords.lat, lng: cityCoords.lng });
          setLocationSource("city");
          setLocationLoading(false);
          return;
        }
      }

      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status === "granted") {
        const loc = await Location.getCurrentPositionAsync({});
        setUserLocation({
          lat: loc.coords.latitude,
          lng: loc.coords.longitude,
        });
        setLocationSource("gps");
      }
    } catch (e) {
      console.error("Location error:", e);
    } finally {
      setLocationLoading(false);
    }
  }, [user?.city]);

  


  const [refreshing, setRefreshing] = useState(false);
  const refreshingRef = useRef(false);
  const onRefresh = useCallback(async () => {
    if (refreshingRef.current) return;
    refreshingRef.current = true;
    setRefreshing(true);
    setPage(1);
    setHasMore(true);
    await Promise.all([
      refetchFeatured(),
      refetchMain(),
      refetchFeaturedShops(),
      refetchPromoted(),
    ]);
    setRefreshing(false);
    refreshingRef.current = false;
  }, [refetchFeatured, refetchMain, refetchFeaturedShops, refetchPromoted]);

  const loadMore = useCallback(() => {
    if (!loadingMore && hasMore && !loading && !isFetching) {
      setLoadingMore(true);
      setPage(p => p + 1);
    }
  }, [loadingMore, hasMore, loading, isFetching]);

  const handleSearch = () => {
    if (search.trim()) {
      router.push({ pathname: "/(tabs)/search", params: { q: search.trim(), _t: Date.now().toString() } });
    }
  };

  const handleCategorySelect = useCallback((cat: { id: number; name: string }) => {
    if (selectedCategory?.id === cat.id) {
      setSelectedCategory(null);
    } else {
      setSelectedCategory(cat);
    }
  }, [selectedCategory]);

  const clearCategory = useCallback(() => {
    setSelectedCategory(null);
  }, []);

  const sectionTitle = useMemo(() => {
    if (selectedCategory && userLocation) {
      return `${selectedCategory.name} — Nearest First`;
    }
    if (selectedCategory) {
      return selectedCategory.name;
    }
    if (userLocation) {
      return "Nearest to You";
    }
    return "Latest Listings";
  }, [selectedCategory, userLocation]);

  // IMPORTANT: this is a JSX *element* (useMemo), not a *function* component
  // (useCallback). React Native's FlatList will unmount + remount the entire
  // header tree whenever `ListHeaderComponent` is passed as a function whose
  // identity changes (because that looks like "different component type" to
  // the reconciler). With an element, RN reconciles in place, so the inner
  // horizontal "Featured Shops" FlatList — and the expo-image banners/logos
  // it owns — survive every re-render of the parent. That's what kills the
  // banner/logo flicker on the home screen.
  const scrollableHeader = useMemo(() => (
    <View style={styles.headerContent}>
      {deletionCancelledNotice && (
        <View style={styles.deletionBanner} accessibilityRole="alert">
          <View style={styles.deletionBannerIcon}>
            <Feather name="check-circle" size={18} color="#1E7F4F" />
          </View>
          <View style={styles.deletionBannerText}>
            <Text style={styles.deletionBannerTitle}>Welcome back!</Text>
            <Text style={styles.deletionBannerSubtitle}>
              Your account deletion has been cancelled. Your account and listings are safe.
            </Text>
            {deletionWindowMessage && (
              <Text style={styles.deletionBannerMeta}>{deletionWindowMessage}</Text>
            )}
          </View>
          <Pressable
            onPress={dismissDeletionCancelledNotice}
            hitSlop={8}
            accessibilityLabel="Dismiss"
            style={styles.deletionBannerClose}
          >
            <Feather name="x" size={16} color="#1E7F4F" />
          </Pressable>
        </View>
      )}

      <View style={styles.section}>
        <Text style={[styles.sectionTitle, { paddingHorizontal: 16 }]}>Categories</Text>
        <CategoryGrid
          categories={categories}
          onSelect={handleCategorySelect}
          selectedId={selectedCategory?.id}
        />
      </View>

      {!selectedCategory && displayFeaturedShops.length > 0 && (
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>Featured Shops</Text>
            <Pressable onPress={() => router.push("/shops")}>
              <Text style={styles.seeAll}>See all</Text>
            </Pressable>
          </View>
          <FlatList
            horizontal
            data={displayFeaturedShops}
            keyExtractor={(item: PublicShop) => item.id.toString()}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: 16, gap: 12 }}
            renderItem={({ item }: { item: PublicShop }) => (
              <View style={{ width: Math.min(width * 0.78, 320) }}>
                <ShopCard shop={item} />
              </View>
            )}
          />
        </View>
      )}

      {locationLoading && !userLocation && (
        <View style={[styles.locationPrompt, { backgroundColor: colors.card }]}>
          <ActivityIndicator size="small" color="#F49B4D" />
          <Text style={[styles.locationText, { color: colors.accent }]}>Finding nearby items...</Text>
        </View>
      )}

      {!userLocation && !locationLoading && (
        <Pressable style={[styles.locationPrompt, { backgroundColor: colors.card }]} onPress={requestLocation}>
          <Feather name="map-pin" size={16} color={colors.accent} />
          <Text style={[styles.locationText, { color: colors.accent }]}>Enable location for nearby items</Text>
        </Pressable>
      )}

      {userLocation && (
        <View style={styles.locationActiveRow}>
          <View style={styles.locationActiveLeft}>
            <Feather name="map-pin" size={14} color={colors.accent} />
            <Text style={styles.locationActiveText}>
              {locationSource === "city" && user?.city ? `Listings Near ${user.city}` : "Listings Near you"}
            </Text>
          </View>
          <Pressable
            style={styles.locationClearChip}
            onPress={() => { setUserLocation(null); setLocationSource(null); }}
            hitSlop={6}
          >
            <Text style={styles.locationClear}>Clear</Text>
          </Pressable>
        </View>
      )}

      {!selectedCategory && displayFeatured.length > 0 && (
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>Featured</Text>
            <Pressable onPress={() => router.push({ pathname: "/(tabs)/search", params: { featured: "true" } })}>
              <Text style={styles.seeAll}>See all</Text>
            </Pressable>
          </View>
          <FlatList
            horizontal
            data={displayFeatured}
            keyExtractor={(item) => item.id.toString()}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: 16, gap: 12 }}
            renderItem={({ item }) => (
              <View style={{ width: (width - 24 - (numColumns - 1) * 12) / numColumns }}>
                <ListingCard listing={item} />
              </View>
            )}
          />
        </View>
      )}

      {!selectedCategory && displayPromotedProducts.length > 0 && (
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>Promoted</Text>
            <Pressable onPress={() => router.push("/shops")}>
              <Text style={styles.seeAll}>Browse shops</Text>
            </Pressable>
          </View>
          <FlatList
            horizontal
            data={displayPromotedProducts}
            keyExtractor={(item: PromotedProduct) => item.id.toString()}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: 16, gap: 12 }}
            renderItem={({ item }: { item: PromotedProduct }) => <PromotedProductCard product={item} />}
          />
        </View>
      )}

      <View style={styles.sectionHeader}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text style={styles.sectionTitle}>{sectionTitle}</Text>
          {isFetching && !refreshing && (
            <ActivityIndicator size="small" color="#F49B4D" />
          )}
        </View>
        {selectedCategory && (
          <Pressable onPress={clearCategory} style={styles.clearCategoryBtn}>
            <Text style={styles.clearCategoryText}>Clear filter</Text>
          </Pressable>
        )}
      </View>
    </View>
  ), [colors, styles, categories, selectedCategory, handleCategorySelect, locationLoading, userLocation, sectionTitle, isFetching, refreshing, clearCategory, requestLocation, displayFeatured, displayFeaturedShops, displayPromotedProducts, width, numColumns, deletionCancelledNotice, deletionWindowMessage, dismissDeletionCancelledNotice, locationSource, user?.city]);

  const isFirstLoad = loading && !mainData && !refreshing && displayListings.length === 0;

  if (isFirstLoad) {
    return (
      <View style={styles.container}>
        <LinearGradient
          colors={colors.gradient}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={[styles.stickyHeader, { paddingTop: insets.top + webTopInset }]}
        >
          <View style={styles.topBar}>
            <View style={styles.logoRow}>
              <Image
                source={require("@/assets/images/header-logo.png")}
                style={styles.logo}
                contentFit="contain"
              />
              <Text style={styles.appName}>KUFA</Text>
            </View>
            <Pressable style={styles.bellBtn} onPress={() => router.push(user ? "/notifications" : "/auth")}>
              <Feather name="bell" size={22} color={colors.white} />
            </Pressable>
          </View>
          <View style={{ marginTop: 6, paddingBottom: 8 }}>
            <SearchBar
              value=""
              onChangeText={() => {}}
              onSubmit={() => {}}
              onFilterPress={() => {}}
              placeholder="What are you looking for?"
            />
          </View>
        </LinearGradient>
        <View style={styles.headerContent}>
          <View style={styles.section}>
            <Text style={[styles.sectionTitle, { paddingHorizontal: 16 }]}>Categories</Text>
            {categories.length > 0 ? (
              <CategoryGrid categories={categories} onSelect={() => {}} />
            ) : (
              <View style={{ height: 80 }} />
            )}
          </View>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>Latest Listings</Text>
          </View>
        </View>
        <SkeletonGrid count={6} />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <Animated.View style={{ transform: [{ translateY: headerTranslateY }], zIndex: 10 }}>
        <LinearGradient
          colors={colors.gradient}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={[styles.stickyHeader, { paddingTop: insets.top + webTopInset }]}
        >
          <Animated.View style={[styles.topBar, { opacity: topBarOpacity }]}>
            <View style={styles.logoRow}>
              <Image
                source={require("@/assets/images/header-logo.png")}
                style={styles.logo}
                contentFit="contain"
              />
              <Text style={styles.appName}>KUFA</Text>
            </View>
            <Pressable style={styles.bellBtn} onPress={() => router.push(user ? "/notifications" : "/auth")}>
              <Feather name="bell" size={22} color={colors.white} />
              {unreadCount > 0 && (
                <View style={styles.bellBadge}>
                  <Text style={styles.bellBadgeText}>
                    {unreadCount > 9 ? "9+" : unreadCount}
                  </Text>
                </View>
              )}
            </Pressable>
          </Animated.View>

          <View style={{ marginTop: 8, paddingBottom: 8 }}>
            <SearchBar
              value={search}
              onChangeText={setSearch}
              onSubmit={handleSearch}
              onFilterPress={() => router.push({ pathname: "/(tabs)/search", params: { openFilters: Date.now().toString() } })}
              placeholder="What are you looking for?"
            />
          </View>
        </LinearGradient>
      </Animated.View>

      <Animated.FlatList
        key={`grid-${numColumns}`}
        ref={flatListRef}
        data={displayListings}
        keyExtractor={(item: any) => item.id.toString()}
        numColumns={numColumns}
        columnWrapperStyle={styles.row}
        ListHeaderComponent={scrollableHeader}
        renderItem={({ item }: any) => <ListingCard listing={item} />}
        contentContainerStyle={{ paddingBottom: insets.bottom + 70 }}
        style={[{ transform: [{ translateY: headerTranslateY }], marginBottom: -TOP_BAR_HEIGHT }]}
        showsVerticalScrollIndicator={false}
        decelerationRate={0.9}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
        onScroll={handleScroll}
        scrollEventThrottle={8}
        onEndReached={loadMore}
        onEndReachedThreshold={0.5}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor="#F49B4D"
            colors={["#F49B4D"]}
          />
        }
        ListFooterComponent={
          (loadingMore || (isFetching && page > 1)) ? (
            <View style={{ paddingVertical: 20, alignItems: "center" }}>
              <ActivityIndicator size="small" color="#F49B4D" />
            </View>
          ) : null
        }
        ListEmptyComponent={
          loading ? (
            <SkeletonGrid count={4} />
          ) : (
            <View style={styles.emptyContainer}>
              <Feather name="package" size={48} color={colors.textMuted} />
              <Text style={styles.emptyText}>
                {selectedCategory ? `No ${selectedCategory.name} listings` : "No listings yet"}
              </Text>
              <Text style={styles.emptySubtext}>
                {selectedCategory ? "Try a different category" : "Be the first to post something!"}
              </Text>
            </View>
          )
        }
      />
    </View>
  );
}

const createStyles = (c: ColorPalette, isDark: boolean) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: c.background,
  },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  stickyHeader: {
    paddingBottom: 0,
  },
  headerContent: {},
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    height: 40,
  },
  logoRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  bellBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
    ...(isDark ? {
      backgroundColor: "rgba(58,67,64,0.6)",
      borderWidth: 1,
      borderColor: "rgba(255,255,255,0.15)",
    } : {
      backgroundColor: "rgba(255,255,255,0.15)",
    }),
  },
  bellBadge: {
    position: "absolute",
    top: -4,
    right: -4,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: "#FF4444",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 3,
    borderWidth: 1.5,
    borderColor: c.white,
  },
  bellBadgeText: {
    fontSize: 9,
    fontFamily: "Inter_700Bold",
    color: c.white,
  },
  logo: {
    width: 36,
    height: 36,
    borderRadius: 10,
  },
  appName: {
    fontSize: 22,
    fontFamily: "Inter_700Bold",
    color: c.white,
    letterSpacing: 8,
  },
  section: {
    marginTop: 16,
    gap: 10,
    paddingHorizontal: 0,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    marginTop: 16,
    marginBottom: 6,
  },
  sectionTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  sectionTitle: {
    fontSize: 17,
    fontFamily: "Inter_700Bold",
    color: c.text,
    letterSpacing: 0.2,
  },
  seeAll: {
    fontSize: 13,
    fontFamily: "Inter_600SemiBold",
    color: c.accent,
  },
  row: {
    paddingHorizontal: 12,
    gap: 12,
  },
  locationPrompt: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginHorizontal: 16,
    marginTop: 12,
    padding: 14,
    backgroundColor: c.card,
    borderRadius: 14,
  },
  locationText: {
    fontSize: 14,
    fontFamily: "Inter_500Medium",
    color: c.accent,
  },
  locationActiveRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginHorizontal: 16,
    marginTop: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: c.card,
    borderRadius: 12,
  },
  locationActiveLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  locationActiveText: {
    fontSize: 13,
    fontFamily: "Inter_500Medium",
    color: c.accent,
  },
  locationClearChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: "rgba(255,59,48,0.12)",
    borderWidth: 1,
    borderColor: "rgba(255,59,48,0.45)",
  },
  locationClear: {
    fontSize: 12,
    fontFamily: "Inter_600SemiBold",
    color: "#FF3B30",
  },
  clearCategoryBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: "rgba(255,59,48,0.12)",
    borderWidth: 1,
    borderColor: "rgba(255,59,48,0.45)",
  },
  clearCategoryText: {
    fontSize: 12,
    fontFamily: "Inter_600SemiBold",
    color: "#FF3B30",
  },
  emptyContainer: {
    alignItems: "center",
    paddingVertical: 60,
    gap: 12,
  },
  emptyText: {
    fontSize: 17,
    fontFamily: "Inter_600SemiBold",
    color: c.textSecondary,
  },
  emptySubtext: {
    fontSize: 14,
    fontFamily: "Inter_400Regular",
    color: c.textMuted,
  },
  deletionBanner: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    marginHorizontal: 16,
    marginTop: 12,
    padding: 12,
    borderRadius: 14,
    backgroundColor: isDark ? "rgba(30,127,79,0.18)" : "rgba(30,127,79,0.10)",
    borderWidth: 1,
    borderColor: isDark ? "rgba(30,127,79,0.45)" : "rgba(30,127,79,0.25)",
  },
  deletionBannerIcon: {
    marginTop: 2,
  },
  deletionBannerText: {
    flex: 1,
    gap: 2,
  },
  deletionBannerTitle: {
    fontSize: 14,
    fontFamily: "Inter_700Bold",
    color: isDark ? "#7CD3A4" : "#1E7F4F",
  },
  deletionBannerSubtitle: {
    fontSize: 13,
    lineHeight: 18,
    fontFamily: "Inter_400Regular",
    color: isDark ? "#BCE5CC" : "#26603F",
  },
  deletionBannerMeta: {
    marginTop: 4,
    fontSize: 12,
    lineHeight: 16,
    fontFamily: "Inter_400Regular",
    color: isDark ? "#9CCFB4" : "#3A7A57",
  },
  deletionBannerClose: {
    width: 24,
    height: 24,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 12,
  },
});
