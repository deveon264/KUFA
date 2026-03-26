import React from "react";
import { StyleSheet, Text, View, Pressable, Dimensions, Platform } from "react-native";
import { Image } from "expo-image";
import { Feather } from "@expo/vector-icons";
import { router } from "expo-router";
import { BlurView } from "expo-blur";
import Colors from "@/constants/colors";

const { width: screenWidth } = Dimensions.get("window");
const CARD_WIDTH = (screenWidth - 48) / 2;

interface ListingCardProps {
  listing: {
    id: number;
    title: string;
    price: number;
    city: string;
    images: string[];
    isFeatured: boolean;
    distance?: number | null;
    seller: { name: string; isVerified: boolean };
    createdAt: string;
  };
  onPress?: () => void;
}

export function ListingCard({ listing, onPress }: ListingCardProps) {
  const handlePress = () => {
    if (onPress) {
      onPress();
    } else {
      router.push({ pathname: "/listing/[id]", params: { id: listing.id.toString() } });
    }
  };

  const formatPrice = (price: number) => {
    return `N$${price.toLocaleString()}`;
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
      style={({ pressed }) => [styles.cardWrapper, pressed && styles.pressed]}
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
        {listing.isFeatured && (
          <View style={styles.featuredBadge}>
            <Feather name="star" size={10} color={Colors.dark.background} />
            <Text style={styles.featuredText}>Featured</Text>
          </View>
        )}
      </View>

      <BlurView tint="light" intensity={55} style={styles.glassInfo}>
        <View style={styles.infoInner}>
          <View>
            <Text style={styles.title} numberOfLines={2}>{listing.title}</Text>
            <Text style={styles.price}>{formatPrice(listing.price)}</Text>
          </View>
          <View style={styles.metaRow}>
            <View style={styles.meta}>
              <Feather name="map-pin" size={11} color={Colors.dark.textMuted} />
              <Text style={styles.metaText} numberOfLines={1}>
                {listing.city}
                {listing.distance != null ? ` · ${listing.distance}km` : ""}
              </Text>
            </View>
            <Text style={styles.time}>{timeAgo(listing.createdAt)}</Text>
          </View>
        </View>
      </BlurView>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  cardWrapper: {
    width: CARD_WIDTH,
    borderRadius: 14,
    overflow: "hidden",
    marginBottom: 12,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.85)",
    backgroundColor: "rgba(240, 247, 252, 0.6)",
    shadowColor: "#4A9FA0",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.13,
    shadowRadius: 10,
    elevation: 4,
  },
  pressed: {
    opacity: 0.82,
    transform: [{ scale: 0.97 }],
  },
  imageContainer: {
    width: "100%",
    height: CARD_WIDTH * 0.85,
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
  featuredBadge: {
    position: "absolute",
    top: 8,
    left: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    backgroundColor: Colors.dark.primary,
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 4,
  },
  featuredText: {
    fontSize: 10,
    fontFamily: "Inter_600SemiBold",
    color: Colors.dark.white,
  },
  glassInfo: {
    borderTopWidth: 1,
    borderTopColor: "rgba(255, 255, 255, 0.9)",
    backgroundColor: "rgba(245, 251, 255, 0.55)",
  },
  infoInner: {
    padding: 10,
    minHeight: 100,
    justifyContent: "space-between",
  },
  metaRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  price: {
    fontSize: 14,
    fontFamily: "Inter_600SemiBold",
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
    gap: 4,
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
