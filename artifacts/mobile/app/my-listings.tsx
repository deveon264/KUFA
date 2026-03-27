import React, { useCallback, useState } from "react";
import {
  StyleSheet,
  Text,
  View,
  FlatList,
  Pressable,
  Platform,
  ActivityIndicator,
  Alert,
  RefreshControl,
} from "react-native";
import { Image } from "expo-image";
import { Feather } from "@expo/vector-icons";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";
import { useGetListings } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";

import Colors from "@/constants/colors";
import { useAuth } from "@/context/AuthContext";
import { API_BASE } from "@/constants/api";

const PRICE_TYPE_LABELS: Record<string, string> = {
  per_hour: "/hr",
  per_day: "/day",
  per_week: "/wk",
  per_month: "/mo",
};

type ListingItem = {
  id: number;
  title: string;
  price: number;
  priceType?: string | null;
  city: string;
  images: string[];
  isFeatured: boolean;
  isSold?: boolean;
  categoryName: string;
  condition: string;
  createdAt: string;
};

export default function MyListingsScreen() {
  const insets = useSafeAreaInsets();
  const { user, token } = useAuth();
  const queryClient = useQueryClient();
  const webTopInset = Platform.OS === "web" ? 67 : 0;
  const webBottomInset = Platform.OS === "web" ? 34 : 0;

  const [refreshing, setRefreshing] = useState(false);
  const [loadingId, setLoadingId] = useState<number | null>(null);

  const { data: rawData, isLoading, refetch } = useGetListings(
    user ? { userId: user.id } : undefined,
    { query: { enabled: !!user && !!token, staleTime: 30000 } },
  );
  const listings = (rawData?.listings ?? []) as ListingItem[];

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  }, [refetch]);

  const formatPrice = (price: number, priceType?: string | null) => {
    const suffix = priceType ? PRICE_TYPE_LABELS[priceType] || "" : "";
    return `N$${price.toLocaleString()}${suffix}`;
  };

  const handleMarkSold = useCallback(async (listing: ListingItem) => {
    const nextSold = !listing.isSold;
    Alert.alert(
      nextSold ? "Mark as Sold?" : "Mark as Available?",
      nextSold
        ? "This listing will show a SOLD badge and buyers will know it's taken."
        : "This listing will be available again for buyers.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: nextSold ? "Mark Sold" : "Mark Available",
          onPress: async () => {
            setLoadingId(listing.id);
            try {
              const res = await fetch(`${API_BASE}/listings/${listing.id}/sold`, {
                method: "PATCH",
                headers: {
                  "Content-Type": "application/json",
                  Authorization: `Bearer ${token}`,
                },
                body: JSON.stringify({ isSold: nextSold }),
              });
              if (!res.ok) throw new Error("Failed");
              queryClient.setQueriesData({ queryKey: ["/api/listings"] }, (old: any) => {
                if (!old?.listings) return old;
                return {
                  ...old,
                  listings: old.listings.map((l: any) =>
                    l.id === listing.id ? { ...l, isSold: nextSold } : l
                  ),
                };
              });
            } catch {
              Alert.alert("Error", "Could not update listing. Please try again.");
            } finally {
              setLoadingId(null);
            }
          },
        },
      ]
    );
  }, [token, queryClient]);

  const handleDelete = useCallback((listing: ListingItem) => {
    Alert.alert(
      "Delete Listing",
      `Are you sure you want to delete "${listing.title}"? This cannot be undone.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            setLoadingId(listing.id);
            try {
              const res = await fetch(`${API_BASE}/listings/${listing.id}`, {
                method: "DELETE",
                headers: { Authorization: `Bearer ${token}` },
              });
              if (!res.ok) throw new Error("Failed");
              queryClient.setQueriesData({ queryKey: ["/api/listings"] }, (old: any) => {
                if (!old?.listings) return old;
                return { ...old, listings: old.listings.filter((l: any) => l.id !== listing.id) };
              });
              await refetch();
            } catch {
              Alert.alert("Error", "Could not delete listing. Please try again.");
            } finally {
              setLoadingId(null);
            }
          },
        },
      ]
    );
  }, [token, queryClient, refetch]);

  const renderItem = ({ item }: { item: ListingItem }) => {
    const isLoading = loadingId === item.id;
    return (
      <Pressable
        style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
        onPress={() => router.push({ pathname: "/listing/[id]", params: { id: item.id.toString() } })}
      >
        <View style={styles.imageWrap}>
          {item.images.length > 0 ? (
            <Image
              source={{ uri: item.images[0] }}
              style={styles.image}
              contentFit="cover"
              placeholder={require("@/assets/images/icon.png")}
              transition={200}
            />
          ) : (
            <View style={styles.imagePlaceholder}>
              <Feather name="image" size={24} color={Colors.dark.textMuted} />
            </View>
          )}
          {item.isSold && (
            <View style={styles.soldBadge}>
              <Text style={styles.soldBadgeText}>SOLD</Text>
            </View>
          )}
          {item.isFeatured && !item.isSold && (
            <View style={styles.featuredBadge}>
              <Feather name="star" size={9} color={Colors.dark.white} />
            </View>
          )}
        </View>

        <View style={styles.cardBody}>
          <View style={styles.cardInfo}>
            <Text style={styles.cardTitle} numberOfLines={2}>{item.title}</Text>
            <Text style={styles.cardPrice}>{formatPrice(item.price, item.priceType)}</Text>
            <View style={styles.cardMeta}>
              <Feather name="map-pin" size={11} color={Colors.dark.textMuted} />
              <Text style={styles.cardMetaText}>{item.city}</Text>
              <Text style={styles.cardMetaDot}>·</Text>
              <Text style={styles.cardMetaText}>{item.categoryName}</Text>
            </View>
          </View>

          <View style={styles.actions}>
            {isLoading ? (
              <ActivityIndicator size="small" color={Colors.dark.accent} />
            ) : (
              <>
                <Pressable
                  style={styles.actionBtn}
                  onPress={() => router.push({ pathname: "/edit-listing", params: { id: item.id.toString() } })}
                  hitSlop={8}
                >
                  <Feather name="edit-2" size={16} color={Colors.dark.accent} />
                  <Text style={[styles.actionText, { color: Colors.dark.accent }]}>Edit</Text>
                </Pressable>

                <Pressable
                  style={styles.actionBtn}
                  onPress={() => handleMarkSold(item)}
                  hitSlop={8}
                >
                  <Feather
                    name={item.isSold ? "refresh-ccw" : "check-circle"}
                    size={16}
                    color={item.isSold ? Colors.dark.textMuted : "#22C55E"}
                  />
                  <Text style={[styles.actionText, { color: item.isSold ? Colors.dark.textMuted : "#22C55E" }]}>
                    {item.isSold ? "Unmark" : "Sold"}
                  </Text>
                </Pressable>

                <Pressable
                  style={styles.actionBtn}
                  onPress={() => handleDelete(item)}
                  hitSlop={8}
                >
                  <Feather name="trash-2" size={16} color={Colors.dark.error} />
                  <Text style={[styles.actionText, { color: Colors.dark.error }]}>Delete</Text>
                </Pressable>
              </>
            )}
          </View>
        </View>
      </Pressable>
    );
  };

  const activeCount = listings.filter((l) => !l.isSold).length;
  const soldCount = listings.filter((l) => l.isSold).length;

  return (
    <View style={styles.container}>
      <LinearGradient
        colors={Colors.dark.gradient}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={[styles.header, { paddingTop: insets.top + webTopInset + 8 }]}
      >
        <Pressable onPress={() => router.back()} hitSlop={8}>
          <Feather name="arrow-left" size={24} color={Colors.dark.white} />
        </Pressable>
        <Text style={styles.headerTitle}>My Listings</Text>
        <Pressable onPress={() => router.push("/post")} hitSlop={8}>
          <Feather name="plus" size={24} color={Colors.dark.white} />
        </Pressable>
      </LinearGradient>

      {isLoading && !rawData ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={Colors.dark.primary} />
        </View>
      ) : listings.length === 0 ? (
        <View style={styles.center}>
          <Feather name="package" size={48} color={Colors.dark.textMuted} />
          <Text style={styles.emptyTitle}>No listings yet</Text>
          <Text style={styles.emptySubtitle}>Tap + to post your first listing</Text>
          <Pressable style={styles.postButton} onPress={() => router.push("/post")}>
            <Text style={styles.postButtonText}>Post a Listing</Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          data={listings}
          keyExtractor={(item) => item.id.toString()}
          contentContainerStyle={{
            padding: 16,
            paddingBottom: insets.bottom + webBottomInset + 20,
          }}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={Colors.dark.primary}
              colors={[Colors.dark.primary]}
            />
          }
          ListHeaderComponent={() => (
            <View style={styles.statsRow}>
              <View style={styles.statItem}>
                <Text style={styles.statValue}>{listings.length}</Text>
                <Text style={styles.statLabel}>Total</Text>
              </View>
              <View style={styles.statDivider} />
              <View style={styles.statItem}>
                <Text style={[styles.statValue, { color: Colors.dark.accent }]}>{activeCount}</Text>
                <Text style={styles.statLabel}>Active</Text>
              </View>
              <View style={styles.statDivider} />
              <View style={styles.statItem}>
                <Text style={[styles.statValue, { color: "#22C55E" }]}>{soldCount}</Text>
                <Text style={styles.statLabel}>Sold</Text>
              </View>
            </View>
          )}
          renderItem={renderItem}
          ItemSeparatorComponent={() => <View style={{ height: 12 }} />}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.dark.background,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  headerTitle: {
    fontSize: 20,
    fontFamily: "Inter_700Bold",
    color: Colors.dark.white,
  },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
    paddingHorizontal: 32,
  },
  emptyTitle: {
    fontSize: 20,
    fontFamily: "Inter_600SemiBold",
    color: Colors.dark.text,
    marginTop: 8,
  },
  emptySubtitle: {
    fontSize: 14,
    fontFamily: "Inter_400Regular",
    color: Colors.dark.textMuted,
    textAlign: "center",
  },
  postButton: {
    backgroundColor: Colors.dark.primary,
    paddingHorizontal: 32,
    paddingVertical: 12,
    borderRadius: 12,
    marginTop: 8,
  },
  postButtonText: {
    fontSize: 15,
    fontFamily: "Inter_600SemiBold",
    color: Colors.dark.background,
  },
  statsRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: Colors.dark.card,
    borderRadius: 14,
    padding: 16,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: "#E8E8E8",
  },
  statItem: {
    flex: 1,
    alignItems: "center",
  },
  statValue: {
    fontSize: 22,
    fontFamily: "Inter_700Bold",
    color: Colors.dark.text,
  },
  statLabel: {
    fontSize: 12,
    fontFamily: "Inter_400Regular",
    color: Colors.dark.textMuted,
    marginTop: 2,
  },
  statDivider: {
    width: 1,
    height: 36,
    backgroundColor: "#E0E0E0",
  },
  card: {
    flexDirection: "row",
    backgroundColor: Colors.dark.card,
    borderRadius: 14,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "#E0E0E0",
  },
  cardPressed: {
    opacity: 0.9,
  },
  imageWrap: {
    width: 110,
    height: 110,
    backgroundColor: Colors.dark.surface,
    position: "relative",
  },
  image: {
    width: "100%",
    height: "100%",
  },
  imagePlaceholder: {
    width: "100%",
    height: "100%",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: Colors.dark.surface,
  },
  soldBadge: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "rgba(0,0,0,0.5)",
    alignItems: "center",
    justifyContent: "center",
  },
  soldBadgeText: {
    fontSize: 14,
    fontFamily: "Inter_700Bold",
    color: Colors.dark.white,
    letterSpacing: 2,
    borderWidth: 1.5,
    borderColor: Colors.dark.white,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 3,
    transform: [{ rotate: "-12deg" }],
  },
  featuredBadge: {
    position: "absolute",
    top: 6,
    left: 6,
    backgroundColor: Colors.dark.primary,
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  cardBody: {
    flex: 1,
    padding: 12,
    justifyContent: "space-between",
  },
  cardInfo: {
    gap: 3,
  },
  cardTitle: {
    fontSize: 14,
    fontFamily: "Inter_600SemiBold",
    color: Colors.dark.text,
    lineHeight: 19,
  },
  cardPrice: {
    fontSize: 15,
    fontFamily: "Inter_700Bold",
    color: Colors.dark.primary,
  },
  cardMeta: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    flexWrap: "wrap",
  },
  cardMetaText: {
    fontSize: 11,
    fontFamily: "Inter_400Regular",
    color: Colors.dark.textMuted,
  },
  cardMetaDot: {
    fontSize: 11,
    color: Colors.dark.textMuted,
  },
  actions: {
    flexDirection: "row",
    gap: 12,
    alignItems: "center",
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: "#F0F0F0",
    marginTop: 6,
  },
  actionBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  actionText: {
    fontSize: 12,
    fontFamily: "Inter_500Medium",
  },
});
