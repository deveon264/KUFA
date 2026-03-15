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
} from "react-native";
import { Feather } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLocalSearchParams } from "expo-router";

import Colors from "@/constants/colors";
import { API_BASE } from "@/constants/api";
import { useAuth } from "@/context/AuthContext";
import { SearchBar } from "@/components/SearchBar";
import { ListingCard } from "@/components/ListingCard";
import { NAMIBIAN_CITIES, CONDITION_LABELS, RADIUS_OPTIONS } from "@/constants/categories";

interface Listing {
  id: number;
  title: string;
  price: number;
  city: string;
  images: string[];
  isFeatured: boolean;
  isBoosted: boolean;
  isSaved: boolean;
  distance?: number | null;
  seller: { id: number; name: string; isVerified: boolean };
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

type SortOption = "newest" | "price_asc" | "price_desc";

export default function SearchScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ q?: string; categoryId?: string; featured?: string }>();
  const { token } = useAuth();

  const [search, setSearch] = useState(params.q || "");
  const [listings, setListings] = useState<Listing[]>([]);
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

  const webTopInset = Platform.OS === "web" ? 67 : 0;

  useEffect(() => {
    fetchCategories();
  }, []);

  useEffect(() => {
    setPage(1);
    fetchListings(1);
  }, [search, selectedCategory, selectedCity, selectedCondition, sortBy]);

  const fetchCategories = async () => {
    try {
      const res = await fetch(`${API_BASE}/categories`);
      const data = await res.json();
      setCategories(data);
    } catch (e) {
      console.error("Failed to load categories:", e);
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
        queryParams.set("sort", sortBy);
        queryParams.set("page", pageNum.toString());
        queryParams.set("limit", "20");

        const res = await fetch(`${API_BASE}/listings?${queryParams}`, { headers });
        if (!res.ok) throw new Error("Failed to fetch listings");
        const data = await res.json();

        if (pageNum === 1) {
          setListings(data.listings || []);
        } else {
          setListings((prev) => [...prev, ...(data.listings || [])]);
        }
        setTotalPages(data.totalPages || 1);
      } catch (e) {
        console.error("Search failed:", e);
      } finally {
        setLoading(false);
      }
    },
    [search, selectedCategory, selectedCity, selectedCondition, minPrice, maxPrice, sortBy, token]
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
  };

  const renderSortChips = () => {
    const sorts: { key: SortOption; label: string }[] = [
      { key: "newest", label: "Newest" },
      { key: "price_asc", label: "Price: Low" },
      { key: "price_desc", label: "Price: High" },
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
