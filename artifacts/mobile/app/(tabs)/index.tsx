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
  Dimensions,
} from "react-native";
import { Image } from "expo-image";
import { Feather } from "@expo/vector-icons";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";
import * as Location from "expo-location";
import { useGetCategories, useGetListings } from "@workspace/api-client-react";

import Colors from "@/constants/colors";
import { API_BASE } from "@/constants/api";
import { useAuth } from "@/context/AuthContext";
import { SearchBar } from "@/components/SearchBar";
import { CategoryGrid } from "@/components/CategoryGrid";
import { ListingCard } from "@/components/ListingCard";

const { width } = Dimensions.get("window");

interface UserLocation {
  lat: number;
  lng: number;
}

export default function HomeScreen() {
  const insets = useSafeAreaInsets();
  const { token } = useAuth();
  const [search, setSearch] = useState("");
  const [userLocation, setUserLocation] = useState<UserLocation | null>(null);
  const [locationLoading, setLocationLoading] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState<{ id: number; name: string } | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const webTopInset = Platform.OS === "web" ? 67 : 0;

  const { data: rawCategories } = useGetCategories();
  const categories = rawCategories ?? [];

  const listingsParams = useMemo(() => {
    const params: Record<string, any> = { limit: 20, sort: "newest" };
    if (selectedCategory) {
      params.categoryId = selectedCategory.id;
    }
    if (userLocation) {
      params.lat = userLocation.lat;
      params.lng = userLocation.lng;
      params.sort = "distance";
    }
    return params;
  }, [selectedCategory, userLocation]);

  const { data: featuredData, refetch: refetchFeatured } = useGetListings(
    { featured: true, limit: 6 },
  );

  const { data: mainData, refetch: refetchMain, isLoading: loading, isFetching } = useGetListings(
    listingsParams,
    {
      query: {
        placeholderData: (prev: any) => prev,
      },
    },
  );

  const featuredListings = featuredData?.listings ?? [];
  const mainListings = mainData?.listings ?? [];

  const requestLocation = useCallback(async () => {
    setLocationLoading(true);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status === "granted") {
        const loc = await Location.getCurrentPositionAsync({});
        setUserLocation({
          lat: loc.coords.latitude,
          lng: loc.coords.longitude,
        });
      }
    } catch (e) {
      console.error("Location error:", e);
    } finally {
      setLocationLoading(false);
    }
  }, []);

  const locationRequested = useRef(false);
  useEffect(() => {
    if (!locationRequested.current) {
      locationRequested.current = true;
      (async () => {
        try {
          const { status } = await Location.getForegroundPermissionsAsync();
          if (status === "granted") {
            setLocationLoading(true);
            const loc = await Location.getCurrentPositionAsync({});
            setUserLocation({
              lat: loc.coords.latitude,
              lng: loc.coords.longitude,
            });
            setLocationLoading(false);
          }
        } catch (e) {
          console.error("Auto-location error:", e);
          setLocationLoading(false);
        }
      })();
    }
  }, []);

  useEffect(() => {
    if (!token) return;
    const fetchUnread = async () => {
      try {
        const res = await fetch(`${API_BASE}/notifications/unread-count`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.ok) {
          const data = await res.json();
          setUnreadCount(data.unreadCount || 0);
        }
      } catch {}
    };
    fetchUnread();
    const interval = setInterval(fetchUnread, 20000);
    return () => clearInterval(interval);
  }, [token]);

  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = async () => {
    setRefreshing(true);
    await Promise.all([refetchFeatured(), refetchMain()]);
    setRefreshing(false);
  };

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

  const renderScrollableContent = useCallback(() => (
    <View style={styles.headerContent}>
      <View style={styles.section}>
        <Text style={[styles.sectionTitle, { paddingHorizontal: 16 }]}>Categories</Text>
        <CategoryGrid
          categories={categories}
          onSelect={handleCategorySelect}
          selectedId={selectedCategory?.id}
        />
      </View>

      {locationLoading && !userLocation && (
        <View style={styles.locationPrompt}>
          <ActivityIndicator size="small" color={Colors.dark.accent} />
          <Text style={styles.locationText}>Finding nearby items...</Text>
        </View>
      )}

      {!userLocation && !locationLoading && (
        <Pressable style={styles.locationPrompt} onPress={requestLocation}>
          <Feather name="map-pin" size={16} color={Colors.dark.accent} />
          <Text style={styles.locationText}>Enable location for nearby items</Text>
        </Pressable>
      )}

      {userLocation && (
        <View style={styles.locationActiveRow}>
          <View style={styles.locationActiveLeft}>
            <Feather name="map-pin" size={14} color={Colors.dark.accent} />
            <Text style={styles.locationActiveText}>Sorting by distance</Text>
          </View>
          <Pressable onPress={() => setUserLocation(null)}>
            <Text style={styles.locationClear}>Clear</Text>
          </Pressable>
        </View>
      )}

      {!selectedCategory && featuredListings.length > 0 && (
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>Featured</Text>
            <Pressable onPress={() => router.push({ pathname: "/(tabs)/search", params: { featured: "true" } })}>
              <Text style={styles.seeAll}>See all</Text>
            </Pressable>
          </View>
          <FlatList
            horizontal
            data={featuredListings}
            keyExtractor={(item) => item.id.toString()}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: 16, gap: 12 }}
            renderItem={({ item }) => (
              <View style={{ width: (width - 48) / 2 }}>
                <ListingCard listing={item} />
              </View>
            )}
          />
        </View>
      )}

      <View style={styles.sectionHeader}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text style={[styles.sectionTitle, { paddingHorizontal: 16 }]}>{sectionTitle}</Text>
          {isFetching && !refreshing && (
            <ActivityIndicator size="small" color={Colors.dark.primary} />
          )}
        </View>
        {selectedCategory && (
          <Pressable onPress={clearCategory} style={styles.clearCategoryBtn}>
            <Feather name="x-circle" size={14} color={Colors.dark.textMuted} />
            <Text style={styles.clearCategoryText}>Clear filter</Text>
          </Pressable>
        )}
      </View>
    </View>
  ), [categories, selectedCategory, handleCategorySelect, locationLoading, userLocation, sectionTitle, isFetching, refreshing, clearCategory, requestLocation]);

  const isFirstLoad = loading && !mainData && !refreshing;

  if (isFirstLoad) {
    return (
      <View style={styles.container}>
        <LinearGradient
          colors={Colors.dark.gradient}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={[styles.stickyHeader, { paddingTop: insets.top + webTopInset + 2 }]}
        >
          <View style={styles.topBar}>
            <View style={styles.logoRow}>
              <Image
                source={require("@/assets/images/icon.png")}
                style={styles.logo}
                contentFit="contain"
              />
              <Text style={styles.appName}>KUFA</Text>
            </View>
            <Pressable style={styles.bellBtn} onPress={() => router.push("/notifications")}>
              <Feather name="bell" size={22} color={Colors.dark.white} />
            </Pressable>
          </View>
        </LinearGradient>
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
          <ActivityIndicator size="large" color={Colors.dark.primary} />
        </View>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <LinearGradient
        colors={Colors.dark.gradient}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={[styles.stickyHeader, { paddingTop: insets.top + webTopInset + 2 }]}
      >
        <View style={styles.topBar}>
          <View style={styles.logoRow}>
            <Image
              source={require("@/assets/images/icon.png")}
              style={styles.logo}
              contentFit="contain"
            />
            <Text style={styles.appName}>KUFA</Text>
          </View>
          <Pressable style={styles.bellBtn} onPress={() => router.push("/notifications")}>
            <Feather name="bell" size={22} color={Colors.dark.white} />
            {unreadCount > 0 && (
              <View style={styles.bellBadge}>
                <Text style={styles.bellBadgeText}>
                  {unreadCount > 9 ? "9+" : unreadCount}
                </Text>
              </View>
            )}
          </Pressable>
        </View>

        <View style={{ marginTop: 12, paddingBottom: 16 }}>
          <SearchBar
            value={search}
            onChangeText={setSearch}
            onSubmit={handleSearch}
            onFilterPress={() => router.push({ pathname: "/(tabs)/search", params: { openFilters: Date.now().toString() } })}
            placeholder="What are you looking for?"
          />
        </View>
      </LinearGradient>

      <FlatList
        data={mainListings}
        keyExtractor={(item) => item.id.toString()}
        numColumns={2}
        columnWrapperStyle={styles.row}
        ListHeaderComponent={renderScrollableContent}
        renderItem={({ item }) => <ListingCard listing={item} />}
        contentContainerStyle={{ paddingBottom: insets.bottom + 70 }}
        showsVerticalScrollIndicator={false}
        decelerationRate={0.9}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={Colors.dark.primary}
            colors={[Colors.dark.primary]}
          />
        }
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            <Feather name="package" size={48} color={Colors.dark.textMuted} />
            <Text style={styles.emptyText}>
              {selectedCategory ? `No ${selectedCategory.name} listings` : "No listings yet"}
            </Text>
            <Text style={styles.emptySubtext}>
              {selectedCategory ? "Try a different category" : "Be the first to post something!"}
            </Text>
          </View>
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.dark.background,
  },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  stickyHeader: {
    paddingBottom: 0,
    zIndex: 10,
  },
  headerContent: {},
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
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
    backgroundColor: "rgba(255,255,255,0.15)",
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
    borderColor: Colors.dark.white,
  },
  bellBadgeText: {
    fontSize: 9,
    fontFamily: "Inter_700Bold",
    color: Colors.dark.white,
  },
  logo: {
    width: 36,
    height: 36,
    borderRadius: 10,
  },
  appName: {
    fontSize: 22,
    fontFamily: "Inter_700Bold",
    color: Colors.dark.white,
    letterSpacing: 8,
  },
  section: {
    marginTop: 20,
    gap: 12,
    paddingHorizontal: 0,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    marginTop: 12,
  },
  sectionTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  sectionTitle: {
    fontSize: 18,
    fontFamily: "Inter_700Bold",
    color: Colors.dark.text,
  },
  seeAll: {
    fontSize: 13,
    fontFamily: "Inter_500Medium",
    color: Colors.dark.primary,
  },
  row: {
    paddingHorizontal: 16,
    gap: 16,
  },
  locationPrompt: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginHorizontal: 16,
    marginTop: 16,
    padding: 14,
    backgroundColor: "#F0F8F8",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#D0E8E8",
  },
  locationText: {
    fontSize: 14,
    fontFamily: "Inter_500Medium",
    color: Colors.dark.accent,
  },
  locationActiveRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginHorizontal: 16,
    marginTop: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: "#E8F5F5",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Colors.dark.accent,
  },
  locationActiveLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  locationActiveText: {
    fontSize: 13,
    fontFamily: "Inter_500Medium",
    color: Colors.dark.accent,
  },
  locationClear: {
    fontSize: 13,
    fontFamily: "Inter_600SemiBold",
    color: Colors.dark.primary,
  },
  clearCategoryBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 16,
    paddingVertical: 4,
    borderRadius: 14,
    marginRight: 16,
  },
  clearCategoryText: {
    fontSize: 13,
    fontFamily: "Inter_500Medium",
    color: Colors.dark.textMuted,
  },
  emptyContainer: {
    alignItems: "center",
    paddingVertical: 60,
    gap: 12,
  },
  emptyText: {
    fontSize: 18,
    fontFamily: "Inter_600SemiBold",
    color: Colors.dark.textSecondary,
  },
  emptySubtext: {
    fontSize: 14,
    fontFamily: "Inter_400Regular",
    color: Colors.dark.textMuted,
  },
});
