import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import { Feather } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";
import * as Location from "expo-location";

import { useColors, useTheme } from "@/context/ThemeContext";
import type { ColorPalette } from "@/constants/colors";
import { useAuth } from "@/context/AuthContext";
import { ShopCard, type PublicShop } from "@/components/ShopCard";
import { useResponsiveColumns } from "@/hooks/useResponsiveColumns";
import { useGetShops, type GetShopsParams } from "@workspace/api-client-react";
import { getCityCoordinates } from "@/constants/city-coordinates";

type SortKey = "recent" | "rating" | "distance";

// "All Shops" public discovery screen with search, sort, featured-only filter.
export default function AllShopsScreen() {
  const colors = useColors();
  const { isDark } = useTheme();
  const styles = useMemo(() => createStyles(colors, isDark), [colors, isDark]);
  const insets = useSafeAreaInsets();
  const numColumns = useResponsiveColumns();
  const { width } = useWindowDimensions();
  const { user } = useAuth();
  const params = useLocalSearchParams<{ featured?: string }>();

  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<SortKey>("recent");
  const [onlyFeatured, setOnlyFeatured] = useState(params.featured === "true");
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<PublicShop[]>([]);
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);

  // Reset paging whenever a filter changes — a new query is a fresh feed.
  useEffect(() => {
    setItems([]);
    setPage(1);
    setHasMore(true);
  }, [search, sort, onlyFeatured, coords?.lat, coords?.lng]);

  const queryParams = useMemo<GetShopsParams>(() => {
    const p: GetShopsParams = {
      page,
      limit: 20,
      sort,
    };
    if (search.trim()) p.q = search.trim();
    if (onlyFeatured) p.featured = true;
    // Send coords whenever we have them — the backend includes a `distanceKm`
    // on every row regardless of sort, so cards can show "X km away" on the
    // Recent and Top Rated tabs too, not just on Nearest.
    if (coords) {
      p.lat = coords.lat;
      p.lng = coords.lng;
    }
    return p;
  }, [page, sort, search, onlyFeatured, coords]);

  const {
    data,
    refetch,
    isFetching,
    isLoading,
  } = useGetShops(queryParams, {
    query: { placeholderData: (prev) => prev },
  });

  // Append rather than replace so the FlatList grows as the user scrolls.
  // Featured mode short-circuits pagination (server returns at most 6) so
  // we still treat page 1 as the canonical reset.
  useEffect(() => {
    if (!data?.shops) return;
    if (page === 1) {
      setItems(data.shops as PublicShop[]);
    } else {
      setItems((prev) => {
        const seen = new Set(prev.map((s) => s.id));
        const next = (data.shops as PublicShop[]).filter((s) => !seen.has(s.id));
        return [...prev, ...next];
      });
    }
    setHasMore(page < (data.totalPages || 1) && !onlyFeatured);
    setLoadingMore(false);
  }, [data, page, onlyFeatured]);

  const requestLocationForDistance = useCallback(async () => {
    try {
      if (user?.city) {
        const cityCoords = getCityCoordinates(user.city);
        if (cityCoords) {
          setCoords({ lat: cityCoords.lat, lng: cityCoords.lng });
          return;
        }
      }
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status === "granted") {
        const loc = await Location.getCurrentPositionAsync({});
        setCoords({ lat: loc.coords.latitude, lng: loc.coords.longitude });
      } else {
        // Without coordinates we can't sort by distance; fall back to recent
        // so the feed isn't degenerate.
        setSort("recent");
      }
    } catch {
      setSort("recent");
    }
  }, [user?.city]);

  // If the signed-in user has set their city, derive coords silently on mount
  // so every card can show "X km away" without triggering a location prompt.
  // The prompt is reserved for an explicit "Nearest" tap, where it's expected.
  useEffect(() => {
    if (coords) return;
    if (!user?.city) return;
    const cityCoords = getCityCoordinates(user.city);
    if (cityCoords) {
      setCoords({ lat: cityCoords.lat, lng: cityCoords.lng });
    }
  }, [user?.city, coords]);

  const onSelectSort = useCallback(
    (next: SortKey) => {
      setSort(next);
      if (next === "distance" && !coords) {
        requestLocationForDistance();
      }
    },
    [coords, requestLocationForDistance],
  );

  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    setPage(1);
    setHasMore(true);
    await refetch();
    setRefreshing(false);
  }, [refetch]);

  const loadMore = useCallback(() => {
    if (loadingMore || !hasMore || isFetching) return;
    setLoadingMore(true);
    setPage((p) => p + 1);
  }, [loadingMore, hasMore, isFetching]);

  const cardWidth = useMemo(() => {
    // Match the "two-card" gutter math used by the home grid: 16px outer
    // padding on each side, 12px between columns.
    const horizontalPad = 32;
    const gutter = 12 * (numColumns - 1);
    return (width - horizontalPad - gutter) / numColumns;
  }, [width, numColumns]);

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <LinearGradient
        colors={colors.gradient}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={styles.header}
      >
        <View style={styles.headerRow}>
          <Pressable onPress={() => router.back()} style={styles.backBtn} hitSlop={8}>
            <Feather name="arrow-left" size={22} color={colors.white} />
          </Pressable>
          <Text style={styles.headerTitle}>All Shops</Text>
          <View style={{ width: 32 }} />
        </View>
      </LinearGradient>

      <View style={styles.searchRow}>
        <Feather name="search" size={16} color={colors.textMuted} />
        <TextInput
          style={styles.searchInput}
          value={search}
          onChangeText={setSearch}
          placeholder="Search shops by name"
          placeholderTextColor={colors.textMuted}
          returnKeyType="search"
          autoCorrect={false}
        />
        {search ? (
          <Pressable onPress={() => setSearch("")} hitSlop={8}>
            <Feather name="x" size={16} color={colors.textMuted} />
          </Pressable>
        ) : null}
      </View>

      <FilterBar
        sort={sort}
        onSelectSort={onSelectSort}
        onlyFeatured={onlyFeatured}
        onToggleFeatured={() => setOnlyFeatured((v) => !v)}
      />

      <FlatList
        key={`shops-grid-${numColumns}`}
        data={items}
        keyExtractor={(s) => s.id.toString()}
        numColumns={numColumns}
        columnWrapperStyle={numColumns > 1 ? styles.row : undefined}
        contentContainerStyle={[styles.listContent, { paddingBottom: insets.bottom + 24 }]}
        renderItem={({ item }) => (
          <View style={{ width: cardWidth }}>
            <ShopCard shop={item} variant="grid" />
          </View>
        )}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#F49B4D" />
        }
        onEndReached={loadMore}
        onEndReachedThreshold={0.5}
        ListEmptyComponent={
          isLoading ? (
            <View style={styles.empty}>
              <ActivityIndicator size="small" color="#F49B4D" />
            </View>
          ) : (
            <View style={styles.empty}>
              <Feather name="shopping-bag" size={40} color={colors.textMuted} />
              <Text style={styles.emptyText}>No shops match your filters</Text>
            </View>
          )
        }
        ListFooterComponent={
          loadingMore ? (
            <View style={{ paddingVertical: 20, alignItems: "center" }}>
              <ActivityIndicator size="small" color="#F49B4D" />
            </View>
          ) : null
        }
      />
    </View>
  );
}

function FilterBar({
  sort,
  onSelectSort,
  onlyFeatured,
  onToggleFeatured,
}: {
  sort: SortKey;
  onSelectSort: (next: SortKey) => void;
  onlyFeatured: boolean;
  onToggleFeatured: () => void;
}) {
  const colors = useColors();
  const { isDark } = useTheme();
  const styles = useMemo(() => createStyles(colors, isDark), [colors, isDark]);
  const sorts: { key: SortKey; label: string }[] = [
    { key: "recent", label: "Recent" },
    { key: "rating", label: "Top Rated" },
    { key: "distance", label: "Nearby" },
  ];
  return (
    <View style={styles.filterBar}>
      {sorts.map((s) => (
        <Pressable
          key={s.key}
          style={[styles.chip, sort === s.key && styles.chipActive]}
          onPress={() => onSelectSort(s.key)}
        >
          <Text style={[styles.chipText, sort === s.key && styles.chipTextActive]}>
            {s.label}
          </Text>
        </Pressable>
      ))}
      <Pressable
        style={[styles.chip, onlyFeatured && styles.chipActive]}
        onPress={onToggleFeatured}
      >
        <Feather
          name="zap"
          size={11}
          color={onlyFeatured ? "#fff" : colors.text}
          style={{ marginRight: 4 }}
        />
        <Text style={[styles.chipText, onlyFeatured && styles.chipTextActive]}>
          Featured
        </Text>
      </Pressable>
    </View>
  );
}

const createStyles = (c: ColorPalette, isDark: boolean) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: c.background,
    },
    header: {
      paddingTop: Platform.OS === "web" ? 12 : 4,
      paddingBottom: 12,
    },
    headerRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 16,
    },
    backBtn: {
      width: 32,
      height: 32,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 16,
    },
    headerTitle: {
      fontSize: 18,
      fontFamily: "Inter_700Bold",
      color: c.white,
    },
    searchRow: {
      marginTop: 12,
      marginHorizontal: 16,
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderRadius: 12,
      backgroundColor: c.card,
      borderWidth: 1,
      borderColor: c.borderLight,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    searchInput: {
      flex: 1,
      color: c.text,
      fontSize: 14,
      fontFamily: "Inter_400Regular",
      padding: 0,
    },
    filterBar: {
      flexDirection: "row",
      gap: 8,
      paddingHorizontal: 16,
      paddingVertical: 12,
      flexWrap: "wrap",
    },
    chip: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: c.borderLight,
      backgroundColor: c.card,
    },
    chipActive: {
      backgroundColor: "#F49B4D",
      borderColor: "#F49B4D",
    },
    chipText: {
      fontSize: 12,
      fontFamily: "Inter_500Medium",
      color: c.text,
    },
    chipTextActive: {
      color: "#fff",
      fontFamily: "Inter_700Bold",
    },
    listContent: {
      paddingHorizontal: 16,
      paddingTop: 4,
      gap: 12,
    },
    row: {
      gap: 12,
    },
    empty: {
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 60,
      gap: 8,
    },
    emptyText: {
      color: c.textMuted,
      fontSize: 14,
      fontFamily: "Inter_500Medium",
    },
  });
