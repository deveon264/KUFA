import React, { useState, useCallback, useMemo } from "react";
import { StyleSheet, Text, View, Pressable, Platform } from "react-native";
import { Image } from "expo-image";
import { Feather, Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { useSaveListing, useUnsaveListing } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/context/AuthContext";
import { useColors, useTheme } from "@/context/ThemeContext";
import type { ColorPalette } from "@/constants/colors";
import { resolveImageUri } from "@/lib/imageUrl";


const PRICE_TYPE_LABELS: Record<string, string> = {
  per_hour: "/hr",
  per_day: "/day",
  per_week: "/wk",
  per_month: "/mo",
  per_kg: "/kg",
  per_gram: "/g",
  per_portion: "/portion",
  per_plate: "/plate",
};

interface ListingCardProps {
  listing: {
    id: number;
    title: string;
    price: number | null;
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
  const colors = useColors();
  const { isDark } = useTheme();
  const styles = useMemo(() => createStyles(colors, isDark), [colors, isDark]);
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
    const next = !prev;
    setSaved(next);
    queryClient.setQueriesData({ queryKey: ["/api/listings"] }, (old: any) => {
      if (!old?.listings) return old;
      return {
        ...old,
        listings: old.listings.map((l: any) =>
          l.id === listing.id ? { ...l, isSaved: next } : l
        ),
      };
    });
    queryClient.setQueryData([`/api/listings/${listing.id}`], (old: any) => {
      if (!old) return old;
      return { ...old, isSaved: next };
    });
    try {
      if (prev) {
        await unsaveMutation.mutateAsync({ listingId: listing.id });
      } else {
        await saveMutation.mutateAsync({ listingId: listing.id });
      }
      queryClient.invalidateQueries({ queryKey: ["/api/saved"] });
    } catch {
      setSaved(prev);
      queryClient.setQueriesData({ queryKey: ["/api/listings"] }, (old: any) => {
        if (!old?.listings) return old;
        return {
          ...old,
          listings: old.listings.map((l: any) =>
            l.id === listing.id ? { ...l, isSaved: prev } : l
          ),
        };
      });
      queryClient.setQueryData([`/api/listings/${listing.id}`], (old: any) => {
        if (!old) return old;
        return { ...old, isSaved: prev };
      });
    }
  }, [saved, user, listing.id, saveMutation, unsaveMutation, queryClient]);

  const formatPrice = (price: number) => {
    const suffix = listing.priceType ? PRICE_TYPE_LABELS[listing.priceType] || "" : "";
    return `N$${price.toLocaleString()}${suffix}`;
  };

  const hasPrice = listing.price != null;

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

  const firstImage = listing.images.length > 0 ? resolveImageUri(listing.images[0]) : null;

  return (
    <Pressable
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
      onPress={handlePress}
    >
      <View style={styles.imageContainer}>
        {firstImage ? (
          <Image
            source={{ uri: firstImage }}
            style={styles.image}
            contentFit="cover"
            placeholder={require("@/assets/images/icon.png")}
            transition={200}
            cachePolicy="memory-disk"
            recyclingKey={`listing-${listing.id}`}
          />
        ) : (
          <View style={styles.placeholderImage}>
            <Feather name="image" size={32} color={colors.textMuted} />
          </View>
        )}
        {listing.isSold && (
          <View style={styles.soldOverlay}>
            <Text style={styles.soldOverlayText}>SOLD</Text>
          </View>
        )}
        {listing.isFeatured && !listing.isSold && (
          <View style={styles.featuredBadge}>
            <Feather name="star" size={10} color={colors.white} />
            <Text style={styles.featuredText}>Featured</Text>
          </View>
        )}
        {!listing.isSold && (
          <Pressable
            style={styles.heartButton}
            onPress={(e) => {
              e.stopPropagation();
              if (!user) {
                router.push("/auth");
                return;
              }
              handleToggleSave();
            }}
            hitSlop={12}
          >
            <Ionicons
              name={saved ? "heart" : "heart-outline"}
              size={18}
              color={saved ? (isDark ? "#F3AA74" : "#EF4444") : "#FFFFFF"}
            />
          </Pressable>
        )}
      </View>
      <View style={styles.info}>
        <Text style={styles.title} numberOfLines={1}>{listing.title}</Text>
        {hasPrice ? (
          <Text style={styles.price}>{formatPrice(listing.price as number)}</Text>
        ) : (
          <View style={styles.lostFoundTag}>
            <Feather name="map-pin" size={10} color={colors.accent} />
            <Text style={styles.lostFoundTagText}>Lost &amp; Found</Text>
          </View>
        )}
        <View style={styles.metaRow}>
          <View style={styles.meta}>
            <Feather name="map-pin" size={10} color={colors.textMuted} />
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

const createStyles = (c: ColorPalette, isDark = false) =>
  StyleSheet.create({
    card: {
      flex: 1,
      backgroundColor: c.card,
      borderRadius: 16,
      overflow: "hidden",
      marginBottom: 12,
      borderWidth: 0.5,
      borderColor: c.border,
      ...(Platform.OS === "web"
        ? { boxShadow: "0 3px 14px rgba(0,0,0,0.12)" }
        : {
            shadowColor: "#000",
            shadowOffset: { width: 0, height: 3 },
            shadowOpacity: 0.12,
            shadowRadius: 14,
            elevation: 3,
          }),
    },
    pressed: {
      opacity: 0.9,
      transform: [{ scale: 0.98 }],
    },
    imageContainer: {
      width: "100%",
      aspectRatio: 1 / 0.9,
      backgroundColor: c.surface,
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
      backgroundColor: isDark ? "#242928" : c.surface,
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
      color: c.white,
      letterSpacing: 4,
      borderWidth: 2,
      borderColor: c.white,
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
      backgroundColor: c.primary,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 8,
    },
    featuredText: {
      fontSize: 10,
      fontFamily: "Inter_600SemiBold",
      color: c.white,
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
    },
    info: {
      paddingHorizontal: 12,
      paddingTop: 8,
      paddingBottom: 8,
      gap: 1,
    },
    metaRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginTop: 2,
    },
    price: {
      fontSize: 15,
      fontFamily: "Inter_700Bold",
      color: c.primary,
    },
    lostFoundTag: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      alignSelf: "flex-start",
      backgroundColor: c.accentMuted,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 8,
      marginTop: 1,
    },
    lostFoundTagText: {
      fontSize: 12,
      fontFamily: "Inter_700Bold",
      color: c.accent,
    },
    title: {
      fontSize: 15,
      fontFamily: "Inter_600SemiBold",
      color: c.text,
      lineHeight: 18,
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
      color: c.textMuted,
      flexShrink: 1,
    },
    time: {
      fontSize: 11,
      fontFamily: "Inter_400Regular",
      color: c.textMuted,
      flexShrink: 0,
    },
  });
