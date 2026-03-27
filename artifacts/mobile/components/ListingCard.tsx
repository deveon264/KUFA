import React, { useState, useCallback } from "react";
import { StyleSheet, Text, View, Pressable, Platform } from "react-native";
import { Image } from "expo-image";
import { Feather } from "@expo/vector-icons";
import { router } from "expo-router";
import { useSaveListing, useUnsaveListing } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/context/AuthContext";
import Colors from "@/constants/colors";


const PRICE_TYPE_LABELS: Record<string, string> = {
  per_hour: "/hr",
  per_day: "/day",
  per_week: "/wk",
  per_month: "/mo",
};

interface ListingCardProps {
  listing: {
    id: number;
    title: string;
    price: number;
    priceType?: string | null;
    city: string;
    images: string[];
    isFeatured: boolean;
    isSold?: boolean;
    isSaved?: boolean;
    distance?: number | null;
    seller: { name: string; isVerified: boolean };
    createdAt: string;
  };
  onPress?: () => void;
}

export function ListingCard({ listing, onPress }: ListingCardProps) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [saved, setSaved] = useState(!!listing.isSaved);
  const saveMutation = useSaveListing();
  const unsaveMutation = useUnsaveListing();

  React.useEffect(() => {
    setSaved(!!listing.isSaved);
  }, [listing.isSaved]);

  const handlePress = () => {
    if (onPress) {
      onPress();
    } else {
      router.push({ pathname: "/listing/[id]", params: { id: listing.id.toString() } });
    }
  };

  const handleToggleSave = useCallback(async (e?: any) => {
    if (e?.stopPropagation) e.stopPropagation();
    if (!user) return;
    const prev = saved;
    setSaved(!prev);
    try {
      if (prev) {
        await unsaveMutation.mutateAsync({ listingId: listing.id });
      } else {
        await saveMutation.mutateAsync({ listingId: listing.id });
      }
      const newSaved = !prev;
      queryClient.setQueriesData({ queryKey: ["/api/listings"] }, (old: any) => {
        if (!old?.listings) return old;
        return {
          ...old,
          listings: old.listings.map((l: any) =>
            l.id === listing.id ? { ...l, isSaved: newSaved } : l
          ),
        };
      });
      queryClient.setQueriesData({ queryKey: [`/api/listings/${listing.id}`] }, (old: any) => {
        if (!old) return old;
        return { ...old, isSaved: newSaved };
      });
    } catch {
      setSaved(prev);
    }
  }, [saved, user, listing.id, saveMutation, unsaveMutation, queryClient]);

  const formatPrice = (price: number) => {
    const suffix = listing.priceType ? PRICE_TYPE_LABELS[listing.priceType] || "" : "";
    return `N$${price.toLocaleString()}${suffix}`;
  };

  const timeAgo = (dateStr: string) => {
    const diff = Date.now() - new Date(dateStr).getTime();
    const mins = Math.floor(diff / 60000);
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    const days = Math.floor(hrs / 24);
    if (days < 7) return `${days}d ago`;
    return `${Math.floor(days / 7)}w ago`;
  };

  return (
    <Pressable
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
      onPress={handlePress}
    >
      <View style={styles.imageContainer}>
        {listing.images.length > 0 ? (
          <Image
            source={{ uri: listing.images[0] }}
            style={styles.image}
            contentFit="cover"
            placeholder={require("@/assets/images/icon.png")}
            transition={200}
          />
        ) : (
          <View style={styles.placeholderImage}>
            <Feather name="image" size={32} color={Colors.dark.textMuted} />
          </View>
        )}
        {listing.isSold && (
          <View style={styles.soldOverlay}>
            <Text style={styles.soldOverlayText}>SOLD</Text>
          </View>
        )}
        {listing.isFeatured && !listing.isSold && (
          <View style={styles.featuredBadge}>
            <Feather name="star" size={10} color={Colors.dark.white} />
            <Text style={styles.featuredText}>Featured</Text>
          </View>
        )}
        {user && !listing.isSold && (
          <Pressable
            style={[styles.heartButton, saved && styles.heartButtonSaved]}
            onPress={(e) => { e.stopPropagation(); handleToggleSave(); }}
            hitSlop={12}
          >
            <Feather name="heart" size={16} color={Colors.dark.white} />
          </Pressable>
        )}
      </View>
      <View style={styles.info}>
        <Text style={styles.title} numberOfLines={1}>{listing.title}</Text>
        <Text style={styles.price}>{formatPrice(listing.price)}</Text>
        <View style={styles.metaRow}>
          <View style={styles.meta}>
            <Feather name="map-pin" size={10} color={Colors.dark.textMuted} />
            <Text style={styles.metaText} numberOfLines={1}>
              {listing.city}
            </Text>
          </View>
          <Text style={styles.time}>{timeAgo(listing.createdAt)}</Text>
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    flex: 1,
    backgroundColor: Colors.dark.card,
    borderRadius: 16,
    overflow: "hidden",
    marginBottom: 12,
    borderWidth: 0.5,
    borderColor: "#E0E0E0",
    ...(Platform.OS === "web"
      ? { boxShadow: "0 2px 12px rgba(0,0,0,0.08)" }
      : {
          shadowColor: "#000",
          shadowOffset: { width: 0, height: 2 },
          shadowOpacity: 0.08,
          shadowRadius: 12,
          elevation: 3,
        }),
  },
  pressed: {
    opacity: 0.9,
    transform: [{ scale: 0.98 }],
  },
  imageContainer: {
    width: "100%",
    aspectRatio: 1 / 0.8,
    backgroundColor: Colors.dark.surface,
  },
  image: {
    width: "100%",
    height: "100%",
  },
  placeholderImage: {
    width: "100%",
    height: "100%",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: Colors.dark.surface,
  },
  soldOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0,0,0,0.55)",
    alignItems: "center",
    justifyContent: "center",
    zIndex: 5,
  },
  soldOverlayText: {
    fontSize: 22,
    fontFamily: "Inter_700Bold",
    color: Colors.dark.white,
    letterSpacing: 4,
    borderWidth: 2,
    borderColor: Colors.dark.white,
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 4,
    transform: [{ rotate: "-12deg" }],
  },
  featuredBadge: {
    position: "absolute",
    top: 8,
    left: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: Colors.dark.primary,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  featuredText: {
    fontSize: 10,
    fontFamily: "Inter_600SemiBold",
    color: Colors.dark.white,
  },
  heartButton: {
    position: "absolute",
    top: 8,
    right: 8,
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: "rgba(0,0,0,0.3)",
    alignItems: "center",
    justifyContent: "center",
    zIndex: 10,
    backdropFilter: "blur(4px)",
  },
  heartButtonSaved: {
    backgroundColor: Colors.dark.error,
  },
  info: {
    padding: 12,
    gap: 4,
  },
  metaRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 4,
  },
  price: {
    fontSize: 15,
    fontFamily: "Inter_700Bold",
    color: Colors.dark.primary,
  },
  title: {
    fontSize: 15,
    fontFamily: "Inter_600SemiBold",
    color: Colors.dark.text,
    lineHeight: 20,
  },
  meta: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    flexShrink: 1,
  },
  metaText: {
    fontSize: 11,
    fontFamily: "Inter_400Regular",
    color: Colors.dark.textMuted,
    flexShrink: 1,
  },
  time: {
    fontSize: 11,
    fontFamily: "Inter_400Regular",
    color: Colors.dark.textMuted,
    flexShrink: 0,
  },
});
