import React, { useMemo } from "react";
import { Pressable, StyleSheet, Text, View, Platform } from "react-native";
import { Image } from "expo-image";
import { Feather, Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";

import { useColors, useTheme } from "@/context/ThemeContext";
import type { ColorPalette } from "@/constants/colors";
import { resolveImageUri } from "@/lib/imageUrl";

// Public shop card (mirrors ShopSummary from GET /shops). Used in carousels and grids.
export interface PublicShop {
  id: number;
  name: string;
  slug: string;
  logoUrl?: string | null;
  bannerUrl?: string | null;
  city?: string | null;
  rating?: number | null;
  reviewCount?: number;
  productCount?: number;
  distanceKm?: number | null;
  ownerVerified?: boolean;
}

// "3.2 km" for short hops, "12 km" once we're past the precise-feeling
// threshold. Keeps cards from showing "12.0 km" which reads noisier than
// the bare integer at that distance.
function formatDistance(km: number): string {
  if (km < 10) return `${km.toFixed(1)} km`;
  return `${Math.round(km)} km`;
}

interface ShopCardProps {
  shop: PublicShop;
  onPress?: () => void;
  variant?: "carousel" | "grid";
}

export function ShopCard({ shop, onPress, variant = "carousel" }: ShopCardProps) {
  const colors = useColors();
  const { isDark } = useTheme();
  const styles = useMemo(
    () => createStyles(colors, isDark, variant),
    [colors, isDark, variant],
  );
  const logoUri = resolveImageUri(shop.logoUrl ?? null);

  const handlePress = () => {
    if (onPress) {
      onPress();
      return;
    }
    router.push({
      pathname: "/shops/[id]",
      params: { id: shop.id.toString() },
    });
  };

  return (
    <Pressable
      onPress={handlePress}
      android_ripple={{ color: colors.borderLight }}
      style={({ pressed }) => [
        styles.card,
        pressed && Platform.OS === "ios" ? { opacity: 0.85 } : null,
      ]}
    >
      <View style={styles.logoWrap}>
        {logoUri ? (
          <Image source={{ uri: logoUri }} style={styles.logo} contentFit="cover" />
        ) : (
          <LinearGradient
            colors={isDark ? (["#4A8C8A", "#B8896A"] as const) : colors.gradient}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.logo}
          >
            <Feather name="shopping-bag" size={26} color={colors.white} />
          </LinearGradient>
        )}
        {shop.ownerVerified ? (
          <View style={styles.verifiedBadge}>
            <Ionicons name="checkmark-circle" size={16} color="#1E88E5" />
          </View>
        ) : null}
      </View>

      <Text numberOfLines={1} style={styles.name}>
        {shop.name}
      </Text>

      {shop.city || typeof shop.distanceKm === "number" ? (
        <View style={styles.metaRow}>
          <Feather name="map-pin" size={11} color={colors.textMuted} />
          <Text numberOfLines={1} style={styles.metaText}>
            {shop.city ?? ""}
          </Text>
          {typeof shop.distanceKm === "number" ? (
            <Text
              numberOfLines={1}
              style={styles.distanceText}
              accessibilityLabel={`${formatDistance(shop.distanceKm)} away from you`}
            >
              {shop.city ? "· " : ""}
              {formatDistance(shop.distanceKm)} away
            </Text>
          ) : null}
        </View>
      ) : null}

      <View style={styles.statsRow}>
        {typeof shop.rating === "number" && shop.rating > 0 ? (
          <View style={styles.statChip}>
            <Ionicons name="star" size={11} color="#F5A623" />
            <Text style={styles.statChipText}>{shop.rating.toFixed(1)}</Text>
            {typeof shop.reviewCount === "number" && shop.reviewCount > 0 ? (
              <Text style={styles.statChipMuted}>({shop.reviewCount})</Text>
            ) : null}
          </View>
        ) : (
          <View style={styles.statChip}>
            <Ionicons name="star-outline" size={11} color={colors.textMuted} />
            <Text style={styles.statChipMuted}>New</Text>
          </View>
        )}
        <Text style={styles.productCount}>
          {(shop.productCount ?? 0).toLocaleString()} item
          {(shop.productCount ?? 0) === 1 ? "" : "s"}
        </Text>
      </View>
    </Pressable>
  );
}

const createStyles = (c: ColorPalette, isDark: boolean, variant: "carousel" | "grid") =>
  StyleSheet.create({
    card: {
      backgroundColor: c.card,
      borderRadius: 14,
      padding: 12,
      borderWidth: 1,
      borderColor: c.borderLight,
      // The carousel form is sized by a wrapping View (so the home screen can
      // adjust width per breakpoint); the grid form fills its column slot.
      width: variant === "grid" ? "100%" : undefined,
    },
    logoWrap: {
      width: 56,
      height: 56,
      borderRadius: 14,
      marginBottom: 10,
      position: "relative",
    },
    logo: {
      width: 56,
      height: 56,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.borderLight,
    },
    verifiedBadge: {
      position: "absolute",
      bottom: -2,
      right: -2,
      backgroundColor: c.card,
      borderRadius: 10,
    },
    name: {
      fontSize: 14,
      fontFamily: "Inter_700Bold",
      color: c.text,
    },
    metaRow: {
      marginTop: 4,
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
    },
    metaText: {
      fontSize: 11,
      fontFamily: "Inter_400Regular",
      color: c.textMuted,
      flexShrink: 1,
    },
    distanceText: {
      fontSize: 11,
      fontFamily: "Inter_600SemiBold",
      color: c.text,
      flexShrink: 0,
    },
    statsRow: {
      marginTop: 8,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 6,
    },
    statChip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 3,
    },
    statChipText: {
      fontSize: 11,
      fontFamily: "Inter_600SemiBold",
      color: c.text,
    },
    statChipMuted: {
      fontSize: 11,
      fontFamily: "Inter_400Regular",
      color: c.textMuted,
    },
    productCount: {
      fontSize: 11,
      fontFamily: "Inter_500Medium",
      color: c.textMuted,
    },
  });
