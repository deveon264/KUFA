import React, { useState, useCallback } from "react";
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

  const webTopInset = Platform.OS === "web" ? 67 : 0;

  const { data: rawCategories } = useGetCategories();
  const categories = rawCategories ?? [];

  const { data: featuredData, refetch: refetchFeatured } = useGetListings(
    { featured: true, limit: 6 },
  );

  const { data: newestData, refetch: refetchNewest, isLoading: loading } = useGetListings(
    { sort: "newest" as const, limit: 10 },
  );

  const { data: nearbyData, refetch: refetchNearby } = useGetListings(
    userLocation ? { lat: userLocation.lat, lng: userLocation.lng, radius: 25, limit: 6 } : undefined,
    { query: { enabled: !!userLocation } },
  );

  const featuredListings = featuredData?.listings ?? [];
  const newestListings = newestData?.listings ?? [];
  const nearbyListings = nearbyData?.listings ?? [];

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

  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = async () => {
    setRefreshing(true);
    await Promise.all([refetchFeatured(), refetchNewest(), ...(userLocation ? [refetchNearby()] : [])]);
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
        colors={Colors.dark.gradient}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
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
        <Text style={[styles.sectionTitle, { paddingHorizontal: 16 }]}>Categories</Text>
        <CategoryGrid
          categories={categories}
          onSelect={(cat) =>
            router.push({ pathname: "/(tabs)/search", params: { categoryId: cat.id.toString() } })
          }
        />
      </View>

      {nearbyListings.length > 0 && (
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <View style={styles.sectionTitleRow}>
              <Feather name="map-pin" size={16} color={Colors.dark.primary} />
              <Text style={styles.sectionTitle}>Nearby Items</Text>
            </View>
            <Pressable
              onPress={() => {
                if (userLocation) {
                  router.push({
                    pathname: "/(tabs)/search",
                    params: {
                      lat: userLocation.lat.toString(),
                      lng: userLocation.lng.toString(),
                      radius: "25",
                    },
                  });
                }
              }}
            >
              <Text style={styles.seeAll}>See all</Text>
            </Pressable>
          </View>
          <FlatList
            horizontal
            data={nearbyListings}
            keyExtractor={(item) => `nearby-${item.id}`}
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

      {locationLoading && nearbyListings.length === 0 && (
        <View style={styles.locationPrompt}>
          <ActivityIndicator size="small" color={Colors.dark.primary} />
          <Text style={styles.locationText}>Finding nearby items...</Text>
        </View>
      )}

      {!userLocation && !locationLoading && (
        <Pressable style={styles.locationPrompt} onPress={requestLocation}>
          <Feather name="map-pin" size={16} color={Colors.dark.primary} />
          <Text style={styles.locationText}>Enable location for nearby items</Text>
        </Pressable>
      )}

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
        decelerationRate="fast"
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
    fontSize: 22,
    fontFamily: "Inter_700Bold",
    color: Colors.dark.white,
    letterSpacing: 8,
  },
  postButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: Colors.dark.white,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
  },
  postButtonText: {
    fontSize: 14,
    fontFamily: "Inter_600SemiBold",
    color: Colors.dark.primary,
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
});
