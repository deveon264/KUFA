import React, { useState, useEffect, useCallback } from "react";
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

import Colors from "@/constants/colors";
import { API_BASE } from "@/constants/api";
import { useAuth } from "@/context/AuthContext";
import { SearchBar } from "@/components/SearchBar";
import { CategoryGrid } from "@/components/CategoryGrid";
import { ListingCard } from "@/components/ListingCard";

const { width } = Dimensions.get("window");

interface Category {
  id: number;
  name: string;
  icon: string;
  listingsCount: number;
}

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
  seller: { id: number; name: string; isVerified: boolean; profilePhoto?: string | null; rating?: number | null };
  createdAt: string;
  categoryName: string;
  description: string;
  categoryId: number;
  condition: string;
  contactPhone: string;
  lat?: number | null;
  lng?: number | null;
}

export default function HomeScreen() {
  const insets = useSafeAreaInsets();
  const { token } = useAuth();
  const [search, setSearch] = useState("");
  const [categories, setCategories] = useState<Category[]>([]);
  const [featuredListings, setFeaturedListings] = useState<Listing[]>([]);
  const [newestListings, setNewestListings] = useState<Listing[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [loading, setLoading] = useState(true);

  const webTopInset = Platform.OS === "web" ? 67 : 0;

  const fetchData = useCallback(async () => {
    try {
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;

      const [catRes, featuredRes, newestRes] = await Promise.all([
        fetch(`${API_BASE}/categories`),
        fetch(`${API_BASE}/listings?featured=true&limit=6`, { headers }),
        fetch(`${API_BASE}/listings?sort=newest&limit=10`, { headers }),
      ]);

      if (catRes.ok) {
        setCategories(await catRes.json());
      }
      if (featuredRes.ok) {
        const featuredData = await featuredRes.json();
        setFeaturedListings(featuredData.listings || []);
      }
      if (newestRes.ok) {
        const newestData = await newestRes.json();
        setNewestListings(newestData.listings || []);
      }
    } catch (e) {
      console.error("Failed to load home data:", e);
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const onRefresh = async () => {
    setRefreshing(true);
    await fetchData();
    setRefreshing(false);
  };

  const handleSearch = () => {
    if (search.trim()) {
      router.push({ pathname: "/search", params: { q: search.trim() } });
    }
  };

  const renderHeader = () => (
    <View style={styles.headerContent}>
      <LinearGradient
        colors={[Colors.dark.background, Colors.dark.surface]}
        style={styles.headerGradient}
      >
        <View style={[styles.topBar, { paddingTop: insets.top + webTopInset + 8 }]}>
          <View style={styles.logoRow}>
            <Image
              source={require("@/assets/images/icon.png")}
              style={styles.logo}
              contentFit="contain"
            />
            <Text style={styles.appName}>KUFA</Text>
          </View>
          <Pressable
            style={styles.postButton}
            onPress={() => {
              if (!token) {
                router.push("/auth");
              } else {
                router.push("/post");
              }
            }}
          >
            <Feather name="plus" size={20} color={Colors.dark.background} />
            <Text style={styles.postButtonText}>Sell</Text>
          </Pressable>
        </View>

        <View style={{ marginTop: 16 }}>
          <SearchBar
            value={search}
            onChangeText={setSearch}
            onSubmit={handleSearch}
            placeholder="What are you looking for?"
          />
        </View>
      </LinearGradient>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Categories</Text>
        <CategoryGrid
          categories={categories}
          onSelect={(cat) =>
            router.push({ pathname: "/(tabs)/search", params: { categoryId: cat.id.toString() } })
          }
        />
      </View>

      {featuredListings.length > 0 && (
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
        <Text style={[styles.sectionTitle, { paddingHorizontal: 16 }]}>Latest Listings</Text>
      </View>
    </View>
  );

  if (loading) {
    return (
      <View style={[styles.container, styles.center]}>
        <ActivityIndicator size="large" color={Colors.dark.primary} />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <FlatList
        data={newestListings}
        keyExtractor={(item) => item.id.toString()}
        numColumns={2}
        columnWrapperStyle={styles.row}
        ListHeaderComponent={renderHeader}
        renderItem={({ item }) => <ListingCard listing={item} />}
        contentContainerStyle={{ paddingBottom: insets.bottom + 70 }}
        showsVerticalScrollIndicator={false}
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
            <Text style={styles.emptyText}>No listings yet</Text>
            <Text style={styles.emptySubtext}>Be the first to post something!</Text>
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
    alignItems: "center",
    justifyContent: "center",
  },
  headerContent: {},
  headerGradient: {
    paddingBottom: 20,
  },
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
  logo: {
    width: 36,
    height: 36,
    borderRadius: 10,
  },
  appName: {
    fontSize: 24,
    fontFamily: "Inter_700Bold",
    color: Colors.dark.primary,
    letterSpacing: 1,
  },
  postButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: Colors.dark.primary,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
  },
  postButtonText: {
    fontSize: 14,
    fontFamily: "Inter_600SemiBold",
    color: Colors.dark.background,
  },
  section: {
    marginTop: 20,
    gap: 12,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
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
    justifyContent: "space-between",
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
