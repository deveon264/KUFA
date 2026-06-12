import React, { useMemo } from "react";
import { Pressable, StyleSheet, Text, View, Platform } from "react-native";
import { Image } from "expo-image";
import { Feather, Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";

import { useColors, useTheme } from "@/context/ThemeContext";
import type { ColorPalette } from "@/constants/colors";
import { resolveImageUri } from "@/lib/imageUrl";

export interface PublicShop {
  id: number;
  name: string;
  slug: string;
  logoUrl?: string | null;
  bannerUrl?: string | null;
  city?: string | null;
  shopAddress?: string | null;
  rating?: number | null;
  reviewCount?: number;
  productCount?: number;
  distanceKm?: number | null;
  ownerVerified?: boolean;
}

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
  const bannerUri = resolveImageUri(shop.bannerUrl ?? null);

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

  const ratingValue =
    typeof shop.rating === "number" && shop.rating > 0 ? shop.rating : null;
  const productCount = shop.productCount ?? 0;

  return (
    <Pressable
      onPress={handlePress}
      android_ripple={{ color: colors.borderLight }}
      style={({ pressed }) => [
        styles.card,
        pressed && Platform.OS === "ios" ? { opacity: 0.9 } : null,
      ]}
    >
      <View style={styles.banner}>
        {bannerUri ? (
          <Image source={{ uri: bannerUri }} style={styles.bannerImage} contentFit="cover" />
        ) : (
          <LinearGradient
            colors={isDark ? (["#4A8C8A", "#B8896A"] as const) : colors.gradient}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.bannerImage}
          >
            <Text style={styles.bannerFallbackText} numberOfLines={1}>
              {shop.name}
            </Text>
          </LinearGradient>
        )}
        <LinearGradient
          colors={["rgba(0,0,0,0)", isDark ? "rgba(0,0,0,0.45)" : "rgba(0,0,0,0.28)"]}
          start={{ x: 0, y: 0 }}
          end={{ x: 0, y: 1 }}
          style={styles.bannerScrim}
          pointerEvents="none"
        />
      </View>

      <View style={styles.body}>
        <View style={styles.headerRow}>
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
                <Feather name="shopping-bag" size={22} color={colors.white} />
              </LinearGradient>
            )}
            {shop.ownerVerified ? (
              <View style={styles.verifiedBadge}>
                <Ionicons name="checkmark-circle" size={14} color="#1E88E5" />
              </View>
            ) : null}
          </View>

          <View style={styles.headerText}>
            <Text numberOfLines={1} style={styles.name}>
              {shop.name}
            </Text>
            {shop.city || typeof shop.distanceKm === "number" ? (
              <View style={styles.metaRow}>
                <Feather name="map-pin" size={11} color={colors.primary} />
                <Text numberOfLines={1} style={styles.metaText}>
                  {shop.city ?? ""}
                  {typeof shop.distanceKm === "number"
                    ? `${shop.city ? " · " : ""}${formatDistance(shop.distanceKm)} away`
                    : ""}
                </Text>
              </View>
            ) : null}
            {shop.shopAddress && shop.shopAddress.trim() ? (
              <Text numberOfLines={1} style={styles.addressText}>
                {shop.shopAddress.trim()}
              </Text>
            ) : null}
          </View>
        </View>

        <View style={styles.statsRow}>
          <LinearGradient
            colors={colors.gradient}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={styles.statPill}
          >
            {ratingValue !== null ? (
              <>
                <Ionicons name="star" size={12} color={colors.white} />
                <Text style={styles.statPillText}>{ratingValue.toFixed(1)}</Text>
                {typeof shop.reviewCount === "number" && shop.reviewCount > 0 ? (
                  <Text style={styles.statPillMuted}>({shop.reviewCount})</Text>
                ) : null}
              </>
            ) : (
              <>
                <Ionicons name="star-outline" size={12} color={colors.white} />
                <Text style={styles.statPillMuted}>New</Text>
              </>
            )}
          </LinearGradient>
          <LinearGradient
            colors={colors.gradient}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={styles.statPill}
          >
            <Text style={styles.statPillAccent}>{productCount.toLocaleString()}</Text>
            <Text style={styles.statPillText}>
              {productCount === 1 ? "Product" : "Products"}
            </Text>
          </LinearGradient>
        </View>
      </View>
    </Pressable>
  );
}

const createStyles = (c: ColorPalette, isDark: boolean, variant: "carousel" | "grid") =>
  StyleSheet.create({
    card: {
      backgroundColor: c.card,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: c.pillBorder,
      overflow: "hidden",
      width: variant === "grid" ? "100%" : undefined,
    },
    banner: {
      width: "100%",
      height: 96,
      backgroundColor: c.borderLight,
      position: "relative",
    },
    bannerImage: {
      width: "100%",
      height: "100%",
      alignItems: "center",
      justifyContent: "center",
    },
    bannerScrim: {
      position: "absolute",
      left: 0,
      right: 0,
      bottom: 0,
      height: 56,
    },
    bannerFallbackText: {
      color: c.white,
      fontSize: 18,
      fontFamily: "Inter_700Bold",
      paddingHorizontal: 12,
    },
    body: {
      padding: 12,
      paddingTop: 12,
    },
    headerRow: {
      flexDirection: "row",
      alignItems: "flex-end",
      gap: 12,
      marginTop: -30,
    },
    logoWrap: {
      width: 60,
      height: 60,
      borderRadius: 30,
      position: "relative",
      borderWidth: 4,
      borderColor: c.card,
      backgroundColor: c.card,
    },
    logo: {
      width: "100%",
      height: "100%",
      borderRadius: 30,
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
    headerText: {
      flex: 1,
      paddingBottom: 4,
      minWidth: 0,
    },
    name: {
      fontSize: 15,
      fontFamily: "Inter_700Bold",
      color: c.text,
    },
    metaRow: {
      marginTop: 2,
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
    addressText: {
      marginTop: 1,
      fontSize: 11,
      fontFamily: "Inter_400Regular",
      color: c.textMuted,
    },
    statsRow: {
      marginTop: 12,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    statPill: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 4,
      borderRadius: 10,
      paddingVertical: 8,
      paddingHorizontal: 10,
    },
    statPillText: {
      fontSize: 12,
      fontFamily: "Inter_600SemiBold",
      color: c.white,
    },
    statPillMuted: {
      fontSize: 12,
      fontFamily: "Inter_400Regular",
      color: "rgba(255,255,255,0.85)",
    },
    statPillAccent: {
      fontSize: 13,
      fontFamily: "Inter_700Bold",
      color: c.white,
    },
  });
