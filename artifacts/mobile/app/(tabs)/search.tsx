import React, { useState, useMemo, useEffect } from "react";
import {
  StyleSheet,
  Text,
  View,
  FlatList,
  Pressable,
  ActivityIndicator,
  Modal,
  ScrollView,
  Platform,
  TextInput,
  RefreshControl,
} from "react-native";
import { Feather } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import * as Location from "expo-location";
import { useGetCategories, useGetListings } from "@workspace/api-client-react";
import type { GetListingsParams } from "@workspace/api-client-react";

import { useColors, useTheme } from "@/context/ThemeContext";
import type { ColorPalette } from "@/constants/colors";
import { SearchBar } from "@/components/SearchBar";
import { ListingCard } from "@/components/ListingCard";
import { SkeletonGrid } from "@/components/SkeletonCard";
import { NumericDoneAccessory, NUMERIC_ACCESSORY_ID } from "@/components/NumericDoneAccessory";
import {
  NAMIBIAN_CITIES,
  CONDITION_LABELS,
  RADIUS_OPTIONS,
  getConditionsForCategory,
} from "@/constants/categories";
import { getCityCoordinates } from "@/constants/city-coordinates";
import { useAuth } from "@/context/AuthContext";
import { useResponsiveColumns } from "@/hooks/useResponsiveColumns";

type SortOption = "newest" | "price_asc" | "price_desc" | "distance";

export default function SearchScreen() {
  const colors = useColors();
  const { isDark } = useTheme();
  const styles = createStyles(colors, isDark);
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { user } = useAuth();
  const numColumns = useResponsiveColumns();
  const params = useLocalSearchParams<{
    q?: string;
    categoryId?: string;
    featured?: string;
    lat?: string;
    lng?: string;
    radius?: string;
    openFilters?: string;
    _t?: string;
  }>();

  const [search, setSearch] = useState(params.q || "");
  const [page, setPage] = useState(1);

  const [selectedCategory, setSelectedCategory] = useState<number | undefined>(
    params.categoryId ? parseInt(params.categoryId) : undefined
  );
  const [selectedCity, setSelectedCity] = useState<string | undefined>();
  const [selectedCondition, setSelectedCondition] = useState<string | undefined>();
  const [minPrice, setMinPrice] = useState("");
  const [maxPrice, setMaxPrice] = useState("");
  const [sortBy, setSortBy] = useState<SortOption>("newest");
  const [showFilters, setShowFilters] = useState(params.openFilters === "true");

  useEffect(() => {
    if (params.q) {
      setSearch(params.q);
      setPage(1);
    }
  }, [params.q]);

  useEffect(() => {
    if (params.openFilters) {
      setShowFilters(true);
    }
  }, [params.openFilters]);

  useEffect(() => {
    if (params.categoryId) {
      setSelectedCategory(parseInt(params.categoryId));
      setPage(1);
    }
  }, [params.categoryId]);

  const [userLat, setUserLat] = useState<number | null>(
    params.lat ? parseFloat(params.lat) : null
  );
  const [userLng, setUserLng] = useState<number | null>(
    params.lng ? parseFloat(params.lng) : null
  );
  const [radius, setRadius] = useState<number>(
    params.radius ? parseInt(params.radius) : 25
  );
  const [nearbyMode, setNearbyMode] = useState<boolean>(!!params.lat);

  const webTopInset = Platform.OS === "web" ? 67 : 0;

  const { data: rawCategories } = useGetCategories();
  const categories = rawCategories ?? [];

  const selectedCategoryName = selectedCategory
    ? categories.find((c) => c.id === selectedCategory)?.name
    : undefined;
  const allowedConditions = getConditionsForCategory(selectedCategoryName);

  // When the user picks a category that no longer permits the current
  // condition filter (e.g. switching from Electronics → Food while
  // "Good" is selected), drop the stale selection so the filter chip
  // doesn't silently keep narrowing the result set with an invisible
  // value.
  useEffect(() => {
    if (
      selectedCategory &&
      selectedCondition &&
      !allowedConditions.includes(selectedCondition)
    ) {
      setSelectedCondition(undefined);
      setPage(1);
    }
  }, [selectedCategory, selectedCondition, allowedConditions]);

  const queryParams = useMemo((): GetListingsParams => {
    const p: GetListingsParams = {
      page,
      limit: 20,
      sort: sortBy as GetListingsParams["sort"],
    };
    if (search) p.search = search;
    if (selectedCategory) p.categoryId = selectedCategory;
    if (selectedCity) p.city = selectedCity;
    if (selectedCondition) p.condition = selectedCondition as GetListingsParams["condition"];
    if (minPrice) p.minPrice = parseInt(minPrice);
    if (maxPrice) p.maxPrice = parseInt(maxPrice);
    if (nearbyMode && userLat !== null && userLng !== null) {
      p.lat = userLat;
      p.lng = userLng;
      p.radius = radius;
      p.sort = "distance";
    }
    return p;
  }, [search, selectedCategory, selectedCity, selectedCondition, minPrice, maxPrice, sortBy, page, nearbyMode, userLat, userLng, radius]);

  const { data, isLoading: loading, refetch } = useGetListings(queryParams);
  const [refreshing, setRefreshing] = useState(false);

  const rawListings = data?.listings ?? [];

  const [accumulatedListings, setAccumulatedListings] = useState<(typeof rawListings)[number][]>([]);

  React.useEffect(() => {
    const listings = data?.listings;
    if (!listings) return;
    if (page === 1) {
      setAccumulatedListings(listings);
    } else if (listings.length > 0) {
      setAccumulatedListings((prev) => {
        const existingIds = new Set(prev.map((l) => l.id));
        const newItems = listings.filter((l) => !existingIds.has(l.id));
        return [...prev, ...newItems];
      });
    }
  }, [data, page]);

  const listings = accumulatedListings;

  const totalPages = data?.totalPages ?? 1;

  const enableNearbyMode = async () => {
    try {
      if (user?.city) {
        const cityCoords = getCityCoordinates(user.city);
        if (cityCoords) {
          setUserLat(cityCoords.lat);
          setUserLng(cityCoords.lng);
          setNearbyMode(true);
          setSortBy("distance");
          return;
        }
      }

      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status === "granted") {
        const loc = await Location.getCurrentPositionAsync({});
        setUserLat(loc.coords.latitude);
        setUserLng(loc.coords.longitude);
        setNearbyMode(true);
        setSortBy("distance");
      }
    } catch (e) {
      console.error("Location error:", e);
    }
  };

  const loadMore = () => {
    if (page < totalPages && !loading) {
      setPage((p) => p + 1);
    }
  };

  const applyFilters = () => {
    setShowFilters(false);
    setPage(1);
  };

  const clearFilters = () => {
    setSelectedCategory(undefined);
    setSelectedCity(undefined);
    setSelectedCondition(undefined);
    setMinPrice("");
    setMaxPrice("");
    setSortBy("newest");
    setNearbyMode(false);
    setRadius(25);
  };

  const activeFilterCount = [
    selectedCategory,
    selectedCity,
    selectedCondition,
    minPrice,
    maxPrice,
    nearbyMode,
    sortBy !== "newest" ? sortBy : "",
  ].filter(Boolean).length;

  return (
    <View style={styles.container}>
      <LinearGradient
        colors={colors.gradient}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={[styles.headerGradient, { paddingTop: insets.top + webTopInset + 8 }]}
      >
        <View style={styles.headerTop}>
          <Pressable onPress={() => router.back()}>
            <Feather name="arrow-left" size={24} color={colors.white} />
          </Pressable>
          <Text style={styles.headerTitle}>Search</Text>
          <View style={{ width: 24 }} />
        </View>
        
        <View style={styles.headerContent}>
          <SearchBar
            value={search}
            onChangeText={(text) => { setSearch(text); setPage(1); }}
            onSubmit={() => setPage(1)}
            onFilterPress={() => setShowFilters(true)}
            placeholder="Search KUFA..."
          />
          {activeFilterCount > 0 && (
            <View style={styles.activeFilters}>
              <Text style={styles.activeFilterText}>
                {activeFilterCount} filter{activeFilterCount > 1 ? "s" : ""} active
              </Text>
              <Pressable onPress={clearFilters} style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}>
                <Text style={styles.clearFiltersLink}>Clear all</Text>
              </Pressable>
            </View>
          )}
        </View>
      </LinearGradient>

      <FlatList
        key={`grid-${numColumns}`}
        data={listings}
        keyExtractor={(item) => item.id.toString()}
        numColumns={numColumns}
        columnWrapperStyle={styles.row}
        renderItem={({ item }) => <ListingCard listing={item} />}
        keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingTop: 8, paddingBottom: insets.bottom + 70 }}
        showsVerticalScrollIndicator={false}
        onEndReached={loadMore}
        onEndReachedThreshold={0.3}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              setPage(1);
              await refetch();
              setRefreshing(false);
            }}
            tintColor="#F49B4D"
            colors={["#F49B4D"]}
          />
        }
        ListFooterComponent={
          loading ? <ActivityIndicator style={{ padding: 20 }} color="#F49B4D" /> : null
        }
        ListEmptyComponent={
          loading ? (
            <SkeletonGrid count={6} />
          ) : (
            <View style={styles.emptyContainer}>
              <Feather name="search" size={48} color={colors.textMuted} />
              <Text style={styles.emptyText}>No results found</Text>
              <Text style={styles.emptySubtext}>Try different search terms or filters</Text>
            </View>
          )
        }
      />

      <Modal visible={showFilters} animationType="slide" transparent>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, { paddingBottom: insets.bottom + 16 }]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Filters</Text>
              <Pressable onPress={() => setShowFilters(false)}>
                <Feather name="x" size={24} color={colors.text} />
              </Pressable>
            </View>

            <ScrollView
              style={styles.filterScroll}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
            >
              <Text style={styles.filterLabel}>Sort By</Text>
              <View style={styles.filterChipRow}>
                {([
                  { key: "price_asc" as SortOption, label: "Price: Low" },
                  { key: "price_desc" as SortOption, label: "Price: High" },
                  ...(nearbyMode ? [{ key: "distance" as SortOption, label: "Nearest" }] : []),
                ]).map((s) => (
                  <Pressable
                    key={s.key}
                    style={[styles.filterChip, sortBy === s.key && styles.chipActive]}
                    onPress={() => { setSortBy(sortBy === s.key ? "newest" : s.key); setPage(1); }}
                  >
                    <Text style={[styles.chipText, sortBy === s.key && styles.chipTextActive]}>
                      {s.label}
                    </Text>
                  </Pressable>
                ))}
              </View>

              <Text style={styles.filterLabel}>Price Range (N$)</Text>
              <View style={styles.priceRow}>
                <View style={styles.priceInputWrap}>
                  <TextInput
                    style={styles.priceInput}
                    value={minPrice}
                    onChangeText={setMinPrice}
                    placeholder="Min"
                    placeholderTextColor={colors.textMuted}
                    keyboardType="numeric"
                    inputAccessoryViewID={NUMERIC_ACCESSORY_ID}
                  />
                </View>
                <Text style={styles.priceDash}>—</Text>
                <View style={styles.priceInputWrap}>
                  <TextInput
                    style={styles.priceInput}
                    value={maxPrice}
                    onChangeText={setMaxPrice}
                    placeholder="Max"
                    placeholderTextColor={colors.textMuted}
                    keyboardType="numeric"
                    inputAccessoryViewID={NUMERIC_ACCESSORY_ID}
                  />
                </View>
              </View>

              <Text style={styles.filterLabel}>Location</Text>
              <Pressable
                style={[styles.locationToggle, nearbyMode && styles.locationToggleActive]}
                onPress={() => {
                  if (nearbyMode) {
                    setNearbyMode(false);
                  } else {
                    enableNearbyMode();
                  }
                }}
              >
                <View style={styles.locationToggleMain}>
                  <Feather
                    name="map-pin"
                    size={16}
                    color={nearbyMode ? (isDark ? "#242928" : colors.background) : (isDark ? "#6db5c7" : colors.primary)}
                  />
                  <Text
                    style={[
                      styles.locationToggleText,
                      nearbyMode && styles.locationToggleTextActive,
                    ]}
                  >
                    {nearbyMode ? "Near me enabled" : "Use my location"}
                  </Text>
                </View>
                {nearbyMode && (
                  <Pressable
                    style={styles.locationClearChip}
                    onPress={(e) => {
                      e.stopPropagation();
                      setNearbyMode(false);
                    }}
                    hitSlop={6}
                  >
                    <Text style={styles.locationClearChipText}>Clear</Text>
                  </Pressable>
                )}
              </Pressable>

              {nearbyMode && (
                <View style={styles.radiusSection}>
                  <Text style={styles.radiusLabel}>Radius: {radius} km</Text>
                  <View style={styles.filterChipRow}>
                    {RADIUS_OPTIONS.map((r) => (
                      <Pressable
                        key={r}
                        style={[styles.filterChip, radius === r && styles.chipActive]}
                        onPress={() => setRadius(r)}
                      >
                        <Text
                          style={[styles.chipText, radius === r && styles.chipTextActive]}
                        >
                          {r} km
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                </View>
              )}

              <Text style={styles.filterLabel}>Category</Text>
              <View style={styles.filterChipRow}>
                {categories.map((cat) => (
                  <Pressable
                    key={cat.id}
                    style={[styles.filterChip, selectedCategory === cat.id && styles.chipActive]}
                    onPress={() =>
                      setSelectedCategory(selectedCategory === cat.id ? undefined : cat.id)
                    }
                  >
                    <Text
                      style={[
                        styles.chipText,
                        selectedCategory === cat.id && styles.chipTextActive,
                      ]}
                    >
                      {cat.name}
                    </Text>
                  </Pressable>
                ))}
              </View>

              <Text style={styles.filterLabel}>City</Text>
              <View style={styles.filterChipRow}>
                {NAMIBIAN_CITIES.map((city) => (
                  <Pressable
                    key={city}
                    style={[styles.filterChip, selectedCity === city && styles.chipActive]}
                    onPress={() => setSelectedCity(selectedCity === city ? undefined : city)}
                  >
                    <Text
                      style={[styles.chipText, selectedCity === city && styles.chipTextActive]}
                    >
                      {city}
                    </Text>
                  </Pressable>
                ))}
              </View>

              {allowedConditions.length > 0 && (
                <>
                  <Text style={styles.filterLabel}>Condition</Text>
                  <View style={styles.filterChipRow}>
                    {allowedConditions.map((key) => (
                      <Pressable
                        key={key}
                        style={[styles.filterChip, selectedCondition === key && styles.chipActive]}
                        onPress={() =>
                          setSelectedCondition(selectedCondition === key ? undefined : key)
                        }
                      >
                        <Text
                          style={[
                            styles.chipText,
                            selectedCondition === key && styles.chipTextActive,
                          ]}
                        >
                          {CONDITION_LABELS[key] ?? key}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                </>
              )}
            </ScrollView>

            <View style={styles.filterActions}>
              <Pressable style={styles.clearButton} onPress={clearFilters}>
                <Text style={styles.clearButtonText}>Clear All</Text>
              </Pressable>
              <Pressable style={styles.applyButton} onPress={applyFilters}>
                <Text style={styles.applyButtonText}>Apply Filters</Text>
              </Pressable>
            </View>
          </View>
        </View>
        <NumericDoneAccessory />
      </Modal>
    </View>
  );
}

const createStyles = (c: ColorPalette, isDark = false) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: c.background,
  },
  headerGradient: {
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  headerTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 12,
  },
  headerTitle: {
    fontSize: 20,
    fontFamily: "Inter_700Bold",
    color: c.white,
  },
  headerContent: {
    gap: 12,
  },
  header: {
    paddingBottom: 12,
    backgroundColor: c.background,
  },
  row: {
    paddingHorizontal: 12,
    gap: 12,
  },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: isDark ? "#242928" : c.surfaceLight,
    borderWidth: 1.5,
    borderColor: isDark ? "#3a4340" : c.inputBorder,
  },
  chipActive: {
    backgroundColor: c.accentMuted,
    borderColor: c.accent,
    borderWidth: 1.5,
  },
  chipText: {
    fontSize: 13,
    fontFamily: "Inter_500Medium",
    color: c.textSecondary,
  },
  chipTextActive: {
    color: c.text,
    fontFamily: "Inter_600SemiBold",
  },
  activeFilters: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 16,
    marginTop: 8,
  },
  activeFilterText: {
    fontSize: 12,
    fontFamily: "Inter_500Medium",
    color: c.white,
  },
  clearFiltersLink: {
    fontSize: 12,
    fontFamily: "Inter_600SemiBold",
    color: "#EF4444",
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 7,
    overflow: "hidden" as const,
    ...(isDark ? {
      backgroundColor: "rgba(58,67,64,0.6)",
      borderWidth: 1,
      borderColor: "rgba(255,255,255,0.15)",
    } : {
      backgroundColor: "rgba(255,255,255,0.2)",
      borderWidth: 1,
      borderColor: "rgba(255,255,255,0.5)",
    }),
  },
  emptyContainer: {
    alignItems: "center",
    paddingVertical: 60,
    gap: 12,
  },
  emptyText: {
    fontSize: 18,
    fontFamily: "Inter_600SemiBold",
    color: c.textSecondary,
  },
  emptySubtext: {
    fontSize: 14,
    fontFamily: "Inter_400Regular",
    color: c.textMuted,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.5)",
    justifyContent: "flex-end",
  },
  modalContent: {
    backgroundColor: isDark ? "#1a1f1e" : c.white,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    maxHeight: "80%",
  },
  modalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: isDark ? "#3a4340" : c.border,
  },
  modalTitle: {
    fontSize: 18,
    fontFamily: "Inter_700Bold",
    color: c.text,
  },
  filterScroll: {
    padding: 16,
  },
  filterLabel: {
    fontSize: 14,
    fontFamily: "Inter_600SemiBold",
    color: isDark ? "#cecfcf" : c.textSecondary,
    marginBottom: 8,
    marginTop: 16,
  },
  filterChipRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 12,
  },
  filterChip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: isDark ? "#242928" : c.surfaceLight,
    borderWidth: 1.5,
    borderColor: c.inputBorder,
  },
  priceRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  priceInputWrap: {
    flex: 1,
    backgroundColor: isDark ? "#242928" : c.surface,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: isDark ? "#3a4340" : c.border,
    paddingHorizontal: 12,
    height: 44,
    justifyContent: "center",
  },
  priceInput: {
    fontSize: 15,
    fontFamily: "Inter_400Regular",
    color: c.text,
  },
  priceDash: {
    fontSize: 16,
    color: c.textMuted,
  },
  locationToggle: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    padding: 12,
    borderRadius: 12,
    backgroundColor: isDark ? "#242928" : c.surface,
    borderWidth: 1,
    borderColor: isDark ? "#3a4340" : c.border,
  },
  locationToggleActive: {
    backgroundColor: isDark ? "#6db5c7" : c.primary,
    borderColor: isDark ? "#6db5c7" : c.primary,
  },
  locationToggleMain: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flex: 1,
  },
  locationToggleText: {
    fontSize: 14,
    fontFamily: "Inter_500Medium",
    color: isDark ? "#6db5c7" : c.primary,
  },
  locationToggleTextActive: {
    color: isDark ? "#242928" : c.background,
  },
  locationClearChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: "rgba(255,255,255,0.25)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.45)",
  },
  locationClearChipText: {
    fontSize: 12,
    fontFamily: "Inter_600SemiBold",
    color: "#FF3B30",
  },
  radiusSection: {
    marginTop: 10,
    gap: 8,
  },
  radiusLabel: {
    fontSize: 13,
    fontFamily: "Inter_500Medium",
    color: isDark ? "#cecfcf" : c.textMuted,
  },
  filterActions: {
    flexDirection: "row",
    padding: 16,
    gap: 12,
    borderTopWidth: 1,
    borderTopColor: isDark ? "#3a4340" : c.border,
  },
  clearButton: {
    flex: 1,
    paddingVertical: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: isDark ? "#3a4340" : c.border,
    alignItems: "center",
    backgroundColor: isDark ? "#242928" : undefined,
  },
  clearButtonText: {
    fontSize: 15,
    fontFamily: "Inter_600SemiBold",
    color: "#FF3B30",
  },
  applyButton: {
    flex: 1,
    paddingVertical: 14,
    borderRadius: 12,
    backgroundColor: c.primary,
    alignItems: "center",
  },
  applyButtonText: {
    fontSize: 15,
    fontFamily: "Inter_600SemiBold",
    color: c.background,
  },
});
