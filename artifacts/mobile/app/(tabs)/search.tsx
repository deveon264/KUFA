import React, { useState, useEffect, useCallback } from "react";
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
} from "react-native";
import { Feather } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLocalSearchParams } from "expo-router";
import * as Location from "expo-location";

import Colors from "@/constants/colors";
import { API_BASE } from "@/constants/api";
import { useAuth } from "@/context/AuthContext";
import { SearchBar } from "@/components/SearchBar";
import { ListingCard } from "@/components/ListingCard";
import { NAMIBIAN_CITIES, CONDITION_LABELS, RADIUS_OPTIONS } from "@/constants/categories";

interface ListingSeller {
  id: number;
  name: string;
  isVerified: boolean;
  profilePhoto?: string | null;
  rating?: number | null;
}

interface ListingItem {
  id: number;
  title: string;
  price: number;
  city: string;
  images: string[];
  isFeatured: boolean;
  isBoosted: boolean;
  isSaved: boolean;
  distance?: number | null;
  seller: ListingSeller;
  createdAt: string;
  categoryName: string;
  description: string;
  categoryId: number;
  condition: string;
  contactPhone: string;
}

interface Category {
  id: number;
  name: string;
  icon: string;
  listingsCount: number;
}

type SortOption = "newest" | "price_asc" | "price_desc" | "distance";

export default function SearchScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{
    q?: string;
    categoryId?: string;
    featured?: string;
    lat?: string;
    lng?: string;
    radius?: string;
  }>();
  const { token } = useAuth();

  const [search, setSearch] = useState(params.q || "");
  const [listings, setListings] = useState<ListingItem[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(false);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);

  const [selectedCategory, setSelectedCategory] = useState<number | undefined>(
    params.categoryId ? parseInt(params.categoryId) : undefined
  );
  const [selectedCity, setSelectedCity] = useState<string | undefined>();
  const [selectedCondition, setSelectedCondition] = useState<string | undefined>();
  const [minPrice, setMinPrice] = useState("");
  const [maxPrice, setMaxPrice] = useState("");
  const [sortBy, setSortBy] = useState<SortOption>("newest");
  const [showFilters, setShowFilters] = useState(false);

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

  useEffect(() => {
    fetchCategories();
  }, []);

  useEffect(() => {
    setPage(1);
    fetchListings(1);
  }, [search, selectedCategory, selectedCity, selectedCondition, sortBy, minPrice, maxPrice, nearbyMode, radius]);

  const fetchCategories = async () => {
    try {
      const res = await fetch(`${API_BASE}/categories`);
      if (res.ok) {
        const data = await res.json();
        setCategories(data);
      }
    } catch (e) {
      console.error("Failed to load categories:", e);
    }
  };

  const enableNearbyMode = async () => {
    try {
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

  const fetchListings = useCallback(
    async (pageNum: number) => {
      setLoading(true);
      try {
        const headers: Record<string, string> = {};
        if (token) headers.Authorization = `Bearer ${token}`;

        const queryParams = new URLSearchParams();
        if (search) queryParams.set("search", search);
        if (selectedCategory) queryParams.set("categoryId", selectedCategory.toString());
        if (selectedCity) queryParams.set("city", selectedCity);
        if (selectedCondition) queryParams.set("condition", selectedCondition);
        if (minPrice) queryParams.set("minPrice", minPrice);
        if (maxPrice) queryParams.set("maxPrice", maxPrice);
        if (nearbyMode && userLat !== null && userLng !== null) {
          queryParams.set("lat", userLat.toString());
          queryParams.set("lng", userLng.toString());
          queryParams.set("radius", radius.toString());
        }
        queryParams.set("sort", sortBy === "distance" ? "newest" : sortBy);
        queryParams.set("page", pageNum.toString());
        queryParams.set("limit", "20");

        const res = await fetch(`${API_BASE}/listings?${queryParams}`, { headers });
        if (!res.ok) throw new Error("Failed to fetch listings");
        const data = await res.json();

        let fetchedListings: ListingItem[] = data.listings || [];
        if (sortBy === "distance" && nearbyMode) {
          fetchedListings = fetchedListings.sort((a: ListingItem, b: ListingItem) => {
            if (a.distance === null) return 1;
            if (b.distance === null) return -1;
            return (a.distance ?? 0) - (b.distance ?? 0);
          });
        }

        if (pageNum === 1) {
          setListings(fetchedListings);
        } else {
          setListings((prev) => [...prev, ...fetchedListings]);
        }
        setTotalPages(data.totalPages || 1);
      } catch (e) {
        console.error("Search failed:", e);
      } finally {
        setLoading(false);
      }
    },
    [search, selectedCategory, selectedCity, selectedCondition, minPrice, maxPrice, sortBy, token, nearbyMode, userLat, userLng, radius]
  );

  const loadMore = () => {
    if (page < totalPages && !loading) {
      const nextPage = page + 1;
      setPage(nextPage);
      fetchListings(nextPage);
    }
  };

  const applyFilters = () => {
    setShowFilters(false);
    setPage(1);
    fetchListings(1);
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

  const renderSortChips = () => {
    const sorts: { key: SortOption; label: string }[] = [
      { key: "newest", label: "Newest" },
      { key: "price_asc", label: "Price: Low" },
      { key: "price_desc", label: "Price: High" },
      ...(nearbyMode ? [{ key: "distance" as SortOption, label: "Nearest" }] : []),
    ];
    return (
      <View style={styles.chipRow}>
        {sorts.map((s) => (
          <Pressable
            key={s.key}
            style={[styles.chip, sortBy === s.key && styles.chipActive]}
            onPress={() => setSortBy(s.key)}
          >
            <Text style={[styles.chipText, sortBy === s.key && styles.chipTextActive]}>
              {s.label}
            </Text>
          </Pressable>
        ))}
      </View>
    );
  };

  const activeFilterCount = [
    selectedCategory,
    selectedCity,
    selectedCondition,
    minPrice,
    maxPrice,
    nearbyMode,
  ].filter(Boolean).length;

  return (
    <View style={styles.container}>
      <View style={[styles.header, { paddingTop: insets.top + webTopInset + 12 }]}>
        <SearchBar
          value={search}
          onChangeText={setSearch}
          onSubmit={() => {
            setPage(1);
            fetchListings(1);
          }}
          onFilterPress={() => setShowFilters(true)}
          placeholder="Search listings..."
        />
        <View style={{ marginTop: 12 }}>
          {renderSortChips()}
        </View>
        {activeFilterCount > 0 && (
          <View style={styles.activeFilters}>
            <Text style={styles.activeFilterText}>
              {activeFilterCount} filter{activeFilterCount > 1 ? "s" : ""} active
            </Text>
            <Pressable onPress={clearFilters}>
              <Text style={styles.clearFiltersLink}>Clear all</Text>
            </Pressable>
          </View>
        )}
      </View>

      <FlatList
        data={listings}
        keyExtractor={(item) => item.id.toString()}
        numColumns={2}
        columnWrapperStyle={styles.row}
        renderItem={({ item }) => <ListingCard listing={item} />}
        contentContainerStyle={{ paddingTop: 8, paddingBottom: insets.bottom + 70 }}
        showsVerticalScrollIndicator={false}
        onEndReached={loadMore}
        onEndReachedThreshold={0.3}
        ListFooterComponent={
          loading ? <ActivityIndicator style={{ padding: 20 }} color={Colors.dark.primary} /> : null
        }
        ListEmptyComponent={
          !loading ? (
            <View style={styles.emptyContainer}>
              <Feather name="search" size={48} color={Colors.dark.textMuted} />
              <Text style={styles.emptyText}>No results found</Text>
              <Text style={styles.emptySubtext}>Try different search terms or filters</Text>
            </View>
          ) : null
        }
      />

      <Modal visible={showFilters} animationType="slide" transparent>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, { paddingBottom: insets.bottom + 16 }]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Filters</Text>
              <Pressable onPress={() => setShowFilters(false)}>
                <Feather name="x" size={24} color={Colors.dark.text} />
              </Pressable>
            </View>

            <ScrollView style={styles.filterScroll} showsVerticalScrollIndicator={false}>
              <Text style={styles.filterLabel}>Price Range (N$)</Text>
              <View style={styles.priceRow}>
                <View style={styles.priceInputWrap}>
                  <TextInput
                    style={styles.priceInput}
                    value={minPrice}
                    onChangeText={setMinPrice}
                    placeholder="Min"
                    placeholderTextColor={Colors.dark.textMuted}
                    keyboardType="numeric"
                  />
                </View>
                <Text style={styles.priceDash}>—</Text>
                <View style={styles.priceInputWrap}>
                  <TextInput
                    style={styles.priceInput}
                    value={maxPrice}
                    onChangeText={setMaxPrice}
                    placeholder="Max"
                    placeholderTextColor={Colors.dark.textMuted}
                    keyboardType="numeric"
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
                <Feather
                  name="map-pin"
                  size={16}
                  color={nearbyMode ? Colors.dark.background : Colors.dark.primary}
                />
                <Text
                  style={[
                    styles.locationToggleText,
                    nearbyMode && styles.locationToggleTextActive,
                  ]}
                >
                  {nearbyMode ? "Near me enabled" : "Use my location"}
                </Text>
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

              <Text style={styles.filterLabel}>Condition</Text>
              <View style={styles.filterChipRow}>
                {Object.entries(CONDITION_LABELS).map(([key, label]) => (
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
                      {label}
                    </Text>
                  </Pressable>
                ))}
              </View>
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
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.dark.background,
  },
  header: {
    paddingBottom: 12,
    backgroundColor: Colors.dark.background,
  },
  row: {
    paddingHorizontal: 16,
    justifyContent: "space-between",
  },
  chipRow: {
    flexDirection: "row",
    paddingHorizontal: 16,
    gap: 8,
  },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 20,
    backgroundColor: Colors.dark.surface,
    borderWidth: 1,
    borderColor: Colors.dark.border,
  },
  chipActive: {
    backgroundColor: Colors.dark.primaryMuted,
    borderColor: Colors.dark.primary,
  },
  chipText: {
    fontSize: 13,
    fontFamily: "Inter_500Medium",
    color: Colors.dark.textSecondary,
  },
  chipTextActive: {
    color: Colors.dark.primary,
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
    color: Colors.dark.textMuted,
  },
  clearFiltersLink: {
    fontSize: 12,
    fontFamily: "Inter_500Medium",
    color: Colors.dark.primary,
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
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.5)",
    justifyContent: "flex-end",
  },
  modalContent: {
    backgroundColor: Colors.dark.background,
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
    borderBottomColor: Colors.dark.border,
  },
  modalTitle: {
    fontSize: 18,
    fontFamily: "Inter_700Bold",
    color: Colors.dark.text,
  },
  filterScroll: {
    padding: 16,
  },
  filterLabel: {
    fontSize: 14,
    fontFamily: "Inter_600SemiBold",
    color: Colors.dark.textSecondary,
    marginBottom: 8,
    marginTop: 16,
  },
  filterChipRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: Colors.dark.surface,
    borderWidth: 1,
    borderColor: Colors.dark.border,
  },
  priceRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  priceInputWrap: {
    flex: 1,
    backgroundColor: Colors.dark.surface,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Colors.dark.border,
    paddingHorizontal: 12,
    height: 44,
    justifyContent: "center",
  },
  priceInput: {
    fontSize: 15,
    fontFamily: "Inter_400Regular",
    color: Colors.dark.text,
  },
  priceDash: {
    fontSize: 16,
    color: Colors.dark.textMuted,
  },
  locationToggle: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    padding: 12,
    borderRadius: 12,
    backgroundColor: Colors.dark.surface,
    borderWidth: 1,
    borderColor: Colors.dark.border,
  },
  locationToggleActive: {
    backgroundColor: Colors.dark.primary,
    borderColor: Colors.dark.primary,
  },
  locationToggleText: {
    fontSize: 14,
    fontFamily: "Inter_500Medium",
    color: Colors.dark.primary,
  },
  locationToggleTextActive: {
    color: Colors.dark.background,
  },
  radiusSection: {
    marginTop: 10,
    gap: 8,
  },
  radiusLabel: {
    fontSize: 13,
    fontFamily: "Inter_500Medium",
    color: Colors.dark.textMuted,
  },
  filterActions: {
    flexDirection: "row",
    padding: 16,
    gap: 12,
    borderTopWidth: 1,
    borderTopColor: Colors.dark.border,
  },
  clearButton: {
    flex: 1,
    paddingVertical: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.dark.border,
    alignItems: "center",
  },
  clearButtonText: {
    fontSize: 15,
    fontFamily: "Inter_600SemiBold",
    color: Colors.dark.textSecondary,
  },
  applyButton: {
    flex: 1,
    paddingVertical: 14,
    borderRadius: 12,
    backgroundColor: Colors.dark.primary,
    alignItems: "center",
  },
  applyButtonText: {
    fontSize: 15,
    fontFamily: "Inter_600SemiBold",
    color: Colors.dark.background,
  },
});
