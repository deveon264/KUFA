import React from "react";
import { StyleSheet, Text, View, Pressable, Dimensions } from "react-native";
import { Image } from "expo-image";
import { Feather } from "@expo/vector-icons";
import { router } from "expo-router";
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
        {listing.isFeatured && (
          <View style={styles.featuredBadge}>
            <Feather name="star" size={10} color={Colors.dark.background} />
            <Text style={styles.featuredText}>Featured</Text>
          </View>
        )}
      </View>
      <View style={styles.info}>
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
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    width: CARD_WIDTH,
    backgroundColor: Colors.dark.card,
    borderRadius: 12,
    overflow: "hidden",
    marginBottom: 12,
    borderWidth: 0.75,
    borderColor: "#D0D0D0",
  },
  pressed: {
    opacity: 0.85,
    transform: [{ scale: 0.98 }],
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
  info: {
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
